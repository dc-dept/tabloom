# 帳號與同事

改這個功能前先看。寫的是從程式看不出來的事：為什麼這樣做、哪裡容易弄錯。

- 公司帳號登入（`server/account/oidc.ts`，OpenID Connect，用 `openid-client`）：設定 `OIDC_*` 才啟用，說明在 README。已用 Keycloak 26 跑過完整流程；`test/oidc.test.ts` 用最小的登入服務測試偽造與異常的回應；`ux/sign-in.test.ts` 在自動檢查裡用拋棄式的 Keycloak 與假帳號走完整流程。
- 每個人的顯示方式與公司風格（`shared/account/theme.ts`、`web/src/account/theme.ts`、`LooksDialogs.tsx`、`server/account/brand.ts`）：前者存在 `tabloom.users.display`，不分資料庫；後者只有一列（`tabloom.brand`），登入前就看得到，實際的名稱與標誌只在畫面上設定，不進 repo。主色由 `accentsOf` 調到淺色與深色底上都有 4.5 倍對比；過期、刪除的顏色固定，不跟著主色。`style.css` 的字級照常寫 px，建置時由 `vite.config.ts` 乘上 `--fs`；列高與留白用 `--row`、`--pad`。改版面後用 `LOOKS_DISPLAY` 跑 `ux/looks.test.ts`，看特大與緊湊時有沒有擠壞。
- 用姓名找同事（`shared/account/people.ts` 讀名單與比對、`server/account/people.ts` 查與權限、`server/account/directory.ts` 問 Keycloak、`web/src/account/PeopleInput.tsx`，說明見 [people.md](../people.md)）：要填人的新畫面一律用 `PeopleInput`，不要再做收 email 的文字框；送出時取 `emailsOf`，用 `unsettled` 把沒處理好的留在格子裡。姓名存在 `tabloom.people`，不是帳號；`listed` 是名冊來的，清掉名冊時才刪。查詢只給能分享的人，`names` 只回同一個資料庫的人，新增查人的方法時不要放寬。邀請視窗分成三頁（`DatabaseDialogs.tsx` 的 `part`），名單上每人一行，其他收在「更多」。
- 查公司目錄時不要讓 Keycloak 匯入一大堆帳號（`server/account/directory.ts`）：它接 AD 並開著 Import Users 時，連只是列出使用者都會寫進它的資料庫。所以不列全部、不分頁往下讀、不在背景查，太短的字由 `longEnough` 擋下，看狀態只問 `/users/count`。26.3.3 用虛構的 LDAP 重現過；`test/people.test.ts` 會擋下沒有條件或超過 20 位的查詢。
- 群組的代號（`shared/account/groups.ts`、`tabloom.groups.code`，不分大小寫不重複）：和 `claim`（跟著公司帳號的部門）是兩回事，只用來找。`PeopleInput` 給了 `groups` 才選得到整組，標籤的 `person` 是空的，送出時分別取 `emailsOf` 與 `groupsOf`。
- 分享給群組（管理群組的入口在帳號選單的「系統管理」，不是系統管理員的負責人在分享時看到該找誰，名單來自 `members` 的 `admins`；分享與限制都記群組的編號，所以改名不影響；`tabloom.groups`、`shares`，`server/account/groups.ts`、`databases.ts` 的 `sync` 與 `#arrange`）：一個群組在一個資料庫只有一個 PostgreSQL 角色，成員共用，所以有人加入或離開時不必改資料庫。每次請求都重新確認他還在群組裡、沒有被移除、沒有過期，`sync` 只是把名單與個人的 AI 金鑰整理成一致。限制設在群組上，代號是 `group:編號`，和金鑰的 `key:編號` 走同一套；因為不是一個人，不能用「是他本人」當條件。個別設定優先於群組；從群組改成個別時沿用群組的限制，不會變寬。管理者移除的人記在 `tabloom.blocked`，不會因為在群組裡又看得到。離開群組、停止分享時，群組當時的限制也記進 `past_limits`（停止的分享記在 `team:編號`）：先在同一個交易裡記成全部藏起來，再換成真正的限制，所以之後加回來不會突然看到更多。跟著公司帳號的群組讀 `OIDC_GROUPS_CLAIM`，只在登入時更新，14 天沒登入就不算。
- 貼上的 email 由 `shared/account/emails.ts` 的 `readEmails` 分成正確與寫錯的，寫錯的一定要說出來。沒有資料可以看的人，為什麼、可以找誰，由 `/api/access/whom` 回答（`review.ts` 的 `whom`），只說本人用過、期限到了的資料庫；`less` 是單獨給的「可以改」到期、只剩部門給的「可以看」。停用前的 `dutiesOf` 列出表名，但系統管理員自己看不到的只說有幾張。
- 組織異動（`server/account/org.ts`、`review.ts`、`trail.ts`、`shared/account/org.ts`，畫面是 `OrgDialog.tsx`、`AccessReview.tsx`）：
  - 變動紀錄 `tabloom.access_events` 由設定資料庫的觸發程序寫，所以不管從哪裡改都不會漏；「是誰、為什麼」用 `because()` 與 `withDoing()` 帶進交易（`db.ts` 的 `transaction` 會呼叫 `sign`，直接用 `pool.query` 改權限的由 `trace` 包成交易）。新增和權限有關的表時，加進 `trail.ts` 的 `WATCHED` 與觸發程序。條件裡可能有資料，只記表名；系統管理員看的那份連表名都不給。
  - 離開群組要和 `flagMoved` 在同一個交易：它記下 `members.asked_at`，14 天後（`databases.ts` 的 `GRACE`、`OVERDUE`）那份權限就不算，不必等整理。使用者決定的規則（2026-12-30）：先留 14 天，沒確認就停。回到原本的部門時 `unflag` 會取消。
  - 登入帶來的部門經過 `arrive`：同一個部門一天內少了 3 人以上且超過一成，或多了 5 人以上且超過一半，後面的人先照舊（`users.company_held`），等系統管理員確認。照舊的不會因為一直登入而延長，最慢 14 天失效。
  - 貼上名單與合併拆分的預覽是真的做一次再復原（`rehearse`），所以和套用的結果一定一樣；套用時核對 `seen`，中間有人改過就要重看。合併拆分先在每個資料庫準備好新的角色（`copyShare`），有一個連不上就整個不做。「先留給原本的人」是名稱有「（調整前）」、`leftover_at` 有值的群組，只會減少，不能加人。
  - 哪些人在群組裡一律讀 `tabloom.group_people`，不要直接讀 `group_members`，過渡期限只有那裡有算。
- 同事正在哪一格（`server/account/presence.ts`、`web/src/account/together.ts`、`Peers.tsx`）：和上面同一個請求（`POST /fresh`），順便說自己在哪、問別人在哪，所以不需要長連線，前面有哪一種代理伺服器都能用。只留在伺服器的記憶體裡，25 秒沒消息就當作離開；要同時跑好幾份伺服器時得換地方存。只說給看得到那一格的人：欄位看讀的人的結構（`fresh.ts` 的 `sights`，留 60 秒），資料列用他自己的帳號問資料庫，否則只說他也在看這張表。新增會改變誰看得到什麼的 API 時，網址要符合 `server/app.ts` 的 `SIGHT`，否則最多晚 60 秒才算數。只能看的人不說自己在哪一格。同一格一起打字不做。100 人、10 萬筆時 95% 的操作在 0.14 秒內（`load/run.ts`）。
