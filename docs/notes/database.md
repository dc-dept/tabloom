# 資料庫

改這個功能前先看。寫的是從程式看不出來的事：為什麼這樣做、哪裡容易弄錯。

- 欄位等級的建議（`shared/database/grade.ts`）：一般、敏感、機密三級，還沒接到畫面。預設公開與黑白名單的定案、做的時候要守住的事、施工順序都在 [permissions.md](../permissions.md)，改權限之前先看。
- 能改的人都能建立新表（個人與群組的 `edit`；以前另外一級 `create` 在啟動時轉成 `edit`）：他的角色在資料庫裡不擁有表格也不能建立，否則他可以在表格上放觸發程序，讓管理者寫入時用管理者的權限執行。結構的修改一律經過 `server/editing.ts` 的 `alter`／`create`：先用他看得到的結構檢查（`own`），再用管理者的連線執行。新增會動到結構的 API 時也要走這裡。誰能調整哪張表記在 `tabloom.managers`，連同表格編號；`user_id` 是本人，透過群組使用的人也是，雖然整個群組共用一個角色。`managers` 裡有的，一定能改、也沒有被限制：改成只能看、離開、換到只能看或看不到它的群組，或群組對那張表有了限制時（`#handBack`、`saveLimit`），那幾列就刪掉，改由管理者負責。只看得到部分資料或有期限的人也能建立，看不到的表格不能連過去，到期後由管理者接手；個人金鑰要本人另外勾選，以前開的不會多出來；共用金鑰與給程式的帳號不能建立。`databases.ts` 的 `#reclaim` 在啟動後第一次使用時，把較早版本由同事擁有的表格收回並清掉會自動執行的內容。
- 換人管理（`databases.ts` 的 `handOver`，使用者決定，2026-12-29）：原本的連線改用新管理者的編號重新加密存放，密碼不會送到畫面；他以前的限制與 tabloom 替他建的帳號一併刪掉。原管理者換成新建的「可以改」帳號；資料庫帳號沒有 CREATEROLE 時，他要自己輸入帳號。還沒開啟邀請的人不能接手。密碼本身沒有換，所以做完會提醒請資料庫管理者換掉。
- 申請使用（`server/database/requests.ts`、`web/src/access/Sharing.tsx`）：打開不能看的資料庫連結就能申請，由管理者決定；不告訴申請的人資料庫名稱與管理者是誰，但看得出這個編號有沒有資料庫。
- 依業務申請與配發（`server/database/orders.ts`、`server/database/provision.ts`、`web/src/database/Orders.tsx`，說明在 [provision.md](../provision.md)）：設定 `PROVISION_URL` 或 `DATABASE_REQUESTS` 才啟用，沒有設定時照舊。`Orders` 只管誰要什麼，由 `Provisioner` 開好一區，再用 `databases.add` 加入，負責人是申請的人。schema 與帳號同名（`ws_編號`），名稱不放部門或用途；部門是 `databases.dept`。是不是配發的看 `tabloom.orders.database_id`（`Database.given`）。開好後，開區的帳號會收回自己的成員身分，平常讀不到內容。`discard` 不加 cascade，裡面還有東西就整個不動。
- 每個資料庫由誰負責、停用到刪除（`server/database/registry.ts` 的 `Registrar`、`shared/database/registry.ts`，畫面是 `Platform.tsx`、`AboutDialog.tsx`、`LifeNotice.tsx`，測試在 `test/registry.test.ts` 與 `ux/life.test.ts`）：
  - 負責人就是 `databases.owner_id`，代理人（`deputy_id`）只能確認「還要留著」；負責人的帳號停用後，他可以自己按接手（`Databases.takeOver`，`POST /owner/take`），原本的負責人同時不再是成員。沒有代理人時，要由系統管理員先恢復負責人的帳號。這是使用者選的做法。系統管理員在平台總覽只看得到管理用的資訊，沒有表格名稱與內容，也不能替負責人決定。圖片與附件存在 tabloom 裡，大小另外算（`stored`）；以後多一種存檔案的表，要加進 `registry.ts` 的 `SELECT`。
  - 使用中 → 停用（`readonly`）→ 封存（`archived`）→ 刪除，每一步都由負責人按，系統只問、不自動做。天數在 `tabloom.policy`。
  - 停用由 PostgreSQL 擋：`databases.connect` 換成唯讀的連線，`Meta.frozen` 讓每張表的 `can` 都是 false；直接連線的帳號改成只能讀，封存時不能登入。要在停用、封存後管理帳號與權限時用 `#admin()`，不要用它改資料；開放新入口的功能要先呼叫 `inUse`。
  - 刪除（`dropTables`）要封存滿期限、不在保存期限內、名稱與表名都對。封存時記下交易編號與有哪些表（`databases.sealed`），刪除時鎖住表格再比：之後有人寫過任何一筆、換過表、分割表有一部分在別處、同一份資料用別的名稱或主機加入，都一張也不刪。封存後才改保存規定的，期限重新算。整段和取回、換人負責排同一隊，並鎖住設定裡那一筆。已知的限制：封存後別的程式只刪除列、清空整張表或加欄位時，要等每小時的檢查才看得出來。
  - 停用與新增帳號、換人負責在 `databases.ts` 的 `#inLine` 排隊，會新增資料庫帳號的新功能也要放進去。用自己資料庫帳號的成員直接連線時擋不住，畫面會列出是誰。
  - `registrar.check()` 每小時看一次大小、連線與寫入筆數。沒有人從 tabloom 打開、筆數卻變多，就是別的程式寫的。`opened` 記誰用過，畫面自己一直在問的 API 要加進 `QUIET`，否則沒人用的資料庫會看起來一直有人用。
