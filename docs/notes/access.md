# 誰看得到、誰能改

改這個功能前先看。寫的是從程式看不出來的事：為什麼這樣做、哪裡容易弄錯。

- 給其他程式的帳號（`tabloom.accounts`、`roles.ts`、`AccountsDialog.tsx`）：密碼只顯示一次、不保存，可以更換。直接寫入不經過 tabloom，沒有修改紀錄。
- 每個人看到不同的資料（`server/access/limits.ts`、`LimitDialog.tsx`、`Filters.tsx`）：用 PostgreSQL 的資料列權限（RLS）。受限制的表格有一條所有人適用的 `tabloom_everyone`，再替每個受限制的角色加一條只會縮小範圍的 `tabloom_rows_…`；最後一個限制移除時，表格恢復原狀。條件也存在 `tabloom.limits`，畫面才顯示得出來。只適用於 tabloom 建立帳號的同事。整張表藏起來（`RowLimit.hidden`）是收回那個角色對表格與相關配對表格的權限；改變權限時 `grant` 會略過藏起來的表格。連到看不到的表格的欄位，`catalog.ts` 直接不列出來；直接連線仍讀得到那一欄的編號，因為權限是整張表一起給的。
- 只算到一部分的數字（`shared/access/seen.ts`）：看得到的不是全部時，合計、統計欄位和拿它再算的都要說「只算你看得到的」。新增會顯示數字的地方（圖、報告、寄出去的摘要、列印）時用 `table.limit` 與 `isPart`、`partsOf` 判斷；圖和報告用到看不到的欄位時，`View.less` 為真。
- 每一欄看得到、遮住還是看不到（`limits.ts` 的 `showColumns`、`keepColumns`，`server/access/masks.ts`，`shared/access/mask.ts`）：設定在 `RowLimit.columns`。看不到與遮住的，資料庫都一樣不給：收回整張表，再用 PostgreSQL 的欄位權限只開放其他欄，不開放刪除。遮住的樣子由 tabloom 用管理者的連線讀原文、產生後才送出，只做給本人自己讀得到的那幾筆。遮住的欄位放在 `Table.masked`，不在 `fields` 裡，所以搜尋、篩選、排序、統計、問問看都當它不存在；新增會列出欄位的地方不必另外擋，要顯示時才去讀 `masked`（前端由 `api.ts` 的 `withMasked` 放回去，類型是 `masked`）。貼上或匯入時收不下的欄位一定要說出來（`TableBody.tsx` 的 `notPasted`、`PasteView` 與 `ImportDialog` 的 `covered`）。會動到結構的路徑都由 `keepColumns` 收尾：改名跟著換，新的欄位先藏起來。代表名稱的欄位被藏或遮住時（`Table.unnamed`），連過來的只顯示編號。「看得到全部」要用 `seesAll` 判斷，不要只看 `limit`。
- 一條規則（不能重複、不能重疊、資料庫的 CHECK）同時用到看得到與看不到的欄位時，能修改的人試幾次就猜得出內容，所以 `checkRulesClosed` 會擋下，之後才加規則也會。
- 「隱藏」只是畫面不列出，「不給某些人看」才是權限，測試時每個人都先按錯，所以兩個一定放在一起（`WhoSees.tsx`，用 `useWhoSees` 從任何地方打開；存的仍然是 `RowLimit.columns`）。設定完用 `SeenAs.tsx` 畫出對方看到的樣子，不要只用文字說。
- 移除的同事加回來、金鑰拿掉的表格選回來時沿用原本的限制（`server/access/past.ts`、`tabloom.past_limits`）：用當時每一欄的代號對回現在的名稱，對不上、條件裡的選項或連結名稱改過（`Meta.outdate`）就整張先藏起來。紀錄認的是表格的編號，不是名稱。同事不在時新增的表格與欄位也先藏起來；藏起來的欄位不見了（例如拆到別張表）或移除時連不上資料庫，就全部先藏起來。改名稱或選項的新功能都要呼叫 `outdate`。
- 把欄位改成連結並「把找不到的加到」另一張表時，`previewConnect` 的 `seenBy` 列出誰會因此看到原本看不到的內容（`limits.ts` 的 `newlySeen`）；畫面要先勾選「我知道」，伺服器也會核對名單。`PUT /keys/:id` 沒有提到的表格照原本的，要全部開放得給空的條件。
- 共用金鑰的限制和同事走同一套（`Managed.user` 是 `key:編號`），存在 `tabloom.keys.limits`。
- 欄位權限只用 PostgreSQL 內建的功能，不需要超級使用者或擴充套件；但和資料列權限一樣，每位同事與每把金鑰要有自己的角色，所以連線的帳號要有 `CREATEROLE`。
- 代表名稱的欄位（`labelFieldOf`）和權限（`server/access/deciding.ts`）：用連結當條件時，規則看的是設定當時的那一欄。調整結構會讓代表的欄位換成另一欄時，`keepDeciding` 會擋下。
- 明細表的權限跟著寬表（`limits.ts` 的 `limitDetails`）：看不到的列有另一條規則（`tabloom_cells_`），整張藏起來時一起收回，重新開放時一起還回去。金鑰只選寬表時，明細只開放用到的欄位（`roles.ts` 的 `shareCells`）。明細表不能另外限制，也不能再攤開。
- 建立新表時選誰看得到（`Audience.tsx`，API 的 `hiddenFrom`）：在 `server/editing.ts` 的 `create` 裡和建表同一個交易，所以不會有短暫露出。只有管理者能選，直接當正式時預設都看得到。新增其他建立表格的入口時也要放上 `Audience`，它會先問要當草稿還是正式。
- 草稿與正式（`server/access/drafts.ts`、`tabloom.drafts`、`StageDialog.tsx`）：沒有紀錄的表就是正式，所以以前的表、直接在資料庫建立的表都不變。草稿由資料庫擋：`settle` 收回沒受邀的角色對這張表的所有權限，共用金鑰與程式帳號也一樣，變成正式時照原本的限制開放。`Meta.limits` 讀到的是現在的樣子（草稿時沒受邀的人是看不到），要存、要搬或要改寫限制時一定用 `savedLimits`，否則會把「草稿看不到」存成永久的限制。群組共用一個角色，只邀請其中一位時，角色有權限、其他人由 `Catalog` 擋掉；群組的帳號不會離開伺服器。成員、群組或限制有變動後都要呼叫 `#syncDrafts`。寬表的明細表跟著寬表。API 不寫 `draft` 就是正式，畫面和 AI 建立的預設是草稿。
- 放著的草稿（`drafts.ts` 的 `staleDrafts`、`remindDrafts`，畫面在 `App.tsx` 的 `asks` 與 `StageDialog.tsx`）：放 7 天問負責的人，再 14 天還沒決定也問管理者，平台總覽只有張數（風險 `drafts`）。只提醒，**絕不自動公開或刪除**（使用者決定，2026-12-30）。信裡的連結是 `?stage=1`，只打開「要不要變成正式」，按了才變。`tabloom.drafts` 的 `since` 是從哪天開始算（說「還在準備」或換人負責時重算），`mailed` 是寄到第幾次，所以每一次只寄一封。草稿只能交給看得到它的人。
- 表的負責人決定誰看得到（`server/access/sharing.ts`、`Sees.tsx`、`WhoSees.tsx`，測試在 `test/keepers.test.ts` 與 `ux/sees.test.ts`；誰決定什麼在 [permissions.md](../permissions.md)）：
  - 改一張表給誰看，**只有 `sharing.open` 一個入口**：直接分享、同意申請、調部門後不再給看都走它，之後 AI 或其他系統要分享也從這裡進。它在同一個交易裡再確認一次負責人沒有換，負責人看不到的欄位照原本的留著（對方原本整張看不到時，那幾欄就繼續藏），錯誤說明不會寫出他看不到的名稱。
  - 誰是負責人用 `gates.ts` 的 `tableKeepers`，比能同意修改的人嚴：要有 `tabloom.managers` 的紀錄。畫面看 `Table.keeps`（由他決定）與 `Table.shares`（能直接分享，可以用 `TABLE_OWNERS_SHARE` 關掉）。
  - 申請記在申請的人的 `prefs`（`see:表格編號`），「還要給看」記在 `access_events`（`what` 是 `still`），所以沒有改設定資料庫。透過群組進來的人一起用一個帳號，同意就是整組都看得到，畫面要寫出來。
  - 全公司本來就看得到的表（`everyone.ts`）：每個使用中的帳號都是成員、由 tabloom 管理帳號、沒有任何限制，連過去的表也一樣，差一個人都不算。負責人設定的表單、Teams 與定時報告在檢視的 `config.keeper` 留記號，不給畫面看，每次送出前再確認。
- 修改要先經過同意（`tabloom.gates`、`tabloom.proposals`、`server/access/gates.ts`、`server/access/proposals.ts`、`Gate.tsx`）：
  - 畫面上叫「這張表有多重要」（使用者決定，2027-01-01）：沒有設定的是「一般」，直接改、改完通知負責人；有設定的是「重要」。「重要」就是 `tabloom.gates` 有這張表，沒有另外存等級，也不要再做第二套權限。當天也決定不做「每張表各自設定誰能改」，因為看得到、改不到的組合太多，記不住。
  - 等同意的提醒（`askMail.ts`）：`context.ts` 每分鐘看一次，寄給 `readGates` 算出來可以同意的每一位；上次寄到哪裡記在 `prefs` 的 `gate:mail`，寄不出去一小時後再試。信裡只寫哪張表、誰送了幾件。
  - 等同意的圖片與附件：送出時記下圖片與附件欄位裡的代號（`refs`），同意時只寫得進這些（`checkAsked`）。要同意的人先打得開：畫面用 `At` 的 `asked` 說是哪一件，伺服器由 `showing` 確認。
  - 誰能同意只有一份：`gates.ts` 的 `approversOf`（一張表，一般的也問得到）與 `readGates`（全部重要的表）。順序是資料庫的管理者、這張表的負責人、負責人指定的代理人。負責人和畫面上寫的同一位（`isKeeper`），換人之後原本那位就不算。別的功能要問「這張表是不是重要」用 `importantTables`，不要自己查 `tabloom.gates`。
  - 有多重要、哪幾欄要同意、代理人是誰，由負責人或管理者決定（`requireLead`；使用者的原則：不要讓管理者變成瓶頸，2027-01-01），只有「只有某幾位要先同意」限管理者，因為會列出群組與只能看的人。負責人在資料庫裡不能改結構，所以確認過之後用管理者的帳號放觸發程序。代理人存在 `tabloom.gates` 的 `people`，不能再指定別人。這和資料庫的 `deputy_id` 不同：那是管理者的帳號停用時接手整個資料庫的人，不能同意修改。
  - 重要的表只有負責人和管理者能換人負責，不然能改的人可以先把自己設成負責人再同意；負責人離開之後，代理人可以自己接。一般的表照舊，能改的人都能換。
  - 真正擋下的是資料庫。`syncGates` 在有設定的表上放觸發程序 `tabloom_gate`，看登入的角色（`session_user`）決定放不放行，擋下時的代號是 `TB001`；擁有資料表的角色與可以同意的人放行。成員、權限、表格或欄位變動之後都要再同步一次（`keeping`、`share`、限制存檔）。連到好幾筆的配對表與攤開的明細表跟著原本那張表一起擋；有任何一欄要同意，刪除與編號就一定要同意，不然刪掉再新增就繞過了。
  - 伺服器先把要同意的格子挑出來（`cat.held`）：是陣列時收下來送出，其他格子照常寫入；是 null 時整個動作不做，並請對方直接在表格上改。新的寫入路徑預設是 null，要支援送出才設成陣列。送出前用管理者的連線試寫一次再還原（`rehearse`），漏填、重複這類問題馬上說得出來。
  - 要改成什麼加密存著，只有送的人和可以同意的人讀得到；其他人只知道哪一格在等。同意時用同意的人的帳號寫入，修改紀錄寫送的人，`via` 是「同意的人的 email 同意」（`AGREED`）。送出後那一格又被改過，一起同意時不動，要個別看過現在的內容（`seen`）才蓋掉。自己送的不能自己同意。
  - 透過群組使用的人共用一個 PostgreSQL 角色，資料庫分不出是誰，所以觸發程序永遠擋那個角色，不放進名單（`Approver.shared`）。負責人或代理人是其中一位時，按同意由 tabloom 認人（`proposals.take`），再用管理者的連線換成群組的角色寫入（`deep.ts` 的 `agreedBy`）：讀寫範圍仍然是群組的，`tabloom.agreed` 只放行那一張表，連帶動到別張重要的表照樣擋。這個設定只抵銷 `tabloom.acting` 那一道，登入的帳號本身不能改時還是擋，所以自己連線寫上去也沒有用。他自己改的也會停下來，由他自己按同意。要先問的對象選的是整個群組（`only` 裡寫 `team:編號`），以前選了一個人、後來他改成透過群組使用時，整個群組都要先問。誰要先問在 `readGates` 一起算好（`held`），`catalog.ts` 每次請求照它判斷，觸發程序在名單變動時（`databases.sync`）才重新設定。
  - 畫面上每個動作原本說「改好了」的訊息，由 `PROPOSED` 事件統一換成「已送出」（`TableView.tsx` 的 `say`），新增要同意時 `api.insert` 回傳的 `id` 是 null。
- 權限的測試（`test/leaks.test.ts`）：用每一種成員的身分把每個 API 都試一遍，再用他的資料庫帳號直接連線；AI 與其他系統的查詢金鑰也一樣。看不到的內容都含「密」、看不到的名稱都含「薪」，回應裡出現就是外洩。新增 API 時要在 `ATTEMPTS` 加上怎麼試，否則測試會失敗。
- 共用的設定給出去之前先經過 `meta.ts` 的 `seenOnly`，拿掉讀的人看不到的欄位；存回來時用 `keepUnseen`、`keepUnseenLayout` 補回。調整結構一律由 `server/editing.ts` 的 `alter` 先檢查 `own`，因為有些調整只改設定資料庫，PostgreSQL 不會擋；用管理者帳號執行時，錯誤說明裡若有他看不到的名稱會換掉。
- 刪除會動到他看不到的資料時，由系統用管理者的帳號備份（[row.md](row.md) 的「連帶動到的」）。備份不了的（`restorable` 是 false）才由 `limits.ts` 的 `touchesUnseen` 分別用管理者與對方的身分數「連過來的資料」，數字不同就擋下。只在 API 擋；直接連線的帳號仍受 PostgreSQL 外鍵的規則影響。
- 每位同事看得到哪些資料的條件，是設定當時產生的 SQL。這個版本之前設定的仍然正確但比較慢，重新儲存一次就會換成快的寫法。
