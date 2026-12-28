# 交接

最後更新：2026-12-29。每次合併都要更新這一頁。

## 已完成

使用者看得到的功能見[功能清單](roadmap.md)，這裡只寫接手時需要知道的做法。

- 匯入：Excel 由 `shared/xlsx.ts` 自己解析，沒有相依套件。
- 雜亂的檔案（`shared/tidy.ts`、`shared/values.ts`）：`tidy` 從工作表找出清單（欄位名稱、合併、小計、組名、另一份表格），匯入與貼上共用；`values.ts` 看懂一格的各種寫法（民國日期、金額、打勾），伺服器的 `normalizeCell` 也用它。放不進清單的內容一定要寫進 `notes`，畫面由 `ReadNotes.tsx` 列出來；猜的整理要能用 `keep` 改回來。`ux/messy/` 是虛構的雜亂檔案與標準答案，`node ux/messy/run.ts` 量讀對的比例。遇到讀錯的檔案，先在 `cases.ts` 加一份同樣亂法的虛構檔案再改。
- 表單（`FormView.tsx`）只給已登入的成員；開放給沒有帳號的人之前，先問使用者。
- 排版（欄寬、順序、合計）調整後直接存；「全部資料」的排版存在 `tabloom.views` 的 `base`。
- 修改紀錄（`server/history.ts`）：每筆資料一年內的修改，加密保存，用讀取者的權限過濾。
- 人員欄位（`person`，PostgreSQL 裡是 Email 文字，選項取自成員）與提醒（檢視設定的 `remind`，`countReminders`、`Reminders.tsx`）。篩選多了「幾天內到期」與「是我自己」，今天是哪一天由瀏覽器告訴伺服器。
- 公司帳號登入（`server/oidc.ts`，OpenID Connect，用 `openid-client`）：設定 `OIDC_*` 才啟用，說明在 README。已用 Keycloak 26 跑過完整流程；`test/oidc.test.ts` 用最小的登入服務測試偽造與異常的回應；`ux/sign-in.test.ts` 在自動檢查裡用拋棄式的 Keycloak 與假帳號走完整流程。
- 避免重複與撞期（`server/rules.ts`、`RulesDialog.tsx`）：唯一索引與排除限制，開啟前先列出現有的衝突，擋下時說出和哪一筆衝突。
- 查詢的情境：能不能更動共用的檢視、提醒與排版由 `canArrange` 決定，只能看的人只剩搜尋、篩選等；手機的表格清單收在「☰ 所有表格」。
- 用新的檔案更新（`import.ts` 的 `findSame`）：依一個欄位找出同一筆，只改不一樣的格子，空白與格式不符的格子保留原樣，整批可以復原。「同一筆」的定義在 `sameKey`，貼上資料也用同一個。
- 給其他程式的帳號（`tabloom.accounts`、`roles.ts`、`AccountsDialog.tsx`）：密碼只顯示一次、不保存，可以更換。直接寫入不經過 tabloom，沒有修改紀錄。
- 給 AI 助理與其他系統的唯讀入口（`server/data.ts`、`server/mcp.ts`）：查詢的內容寫在 `data.ts`，MCP（`/mcp`）與 HTTP（`/api/v1`，說明檔是 `openapi.json`）只是兩種接法，新增功能時改一個地方。每把金鑰（`tabloom.keys`）有自己的 PostgreSQL 角色，只有選到的表格有 SELECT，所以看得到什麼由資料庫決定；配對表格要兩邊都選到才開放，新增的表格不會自動開放。金鑰只存雜湊值，每把每分鐘最多 300 次。金鑰代表一個系統而不是提問的人，所以同事的資料列限制不適用於它，畫面上有寫明。條件寫錯時回覆可以用哪些，AI 才能自己改正，不能悄悄忽略。MCP 自己實作、不保存連線狀態，2026-07-28 版與之前的版本（`initialize`）都支援，測試用官方的客戶端連線；對方只支援舊版也能用。另外在臨時站實際連過（2026-12-28）：Python `mcp` 1.8、1.30、2.4，TypeScript SDK 1.10、1.32 與 2.x，FastMCP 2.14、4.2，LangChain、OpenAI Agents、Vercel AI SDK、兩種 Go SDK、`mcp-remote` 與 Inspector；說明檔用 FastMCP、openapi-generator（Java、C#、Python）、openapi-python-client、Postman 轉換器匯入過。給對方看的參數格式只用基本寫法（OpenAPI 3.0、每格一種 type、不用自由取名的物件），收的時候才寬鬆，修改 `queryInput` 時要維持。「連結欄位.對方的欄位」是臨時當成帶出來的欄位（`withLinked`），所以權限與平常相同。每次結果的第一格是 `summary`，用一句話說明查的是什麼、共幾筆、這次列出幾筆，要維持在最前面：助理曾把別題的結果當成這一題的。
- 個人金鑰（`server/assistant.ts`、`MyKeysDialog.tsx`）：每個人替自己的 AI 開的金鑰（`tabloom.member_keys`），開頭是 `tabloom_me_`。不另外建立 PostgreSQL 角色，而是每次都用本人的連線，所以權限變小、停用、離開都馬上生效；重設密碼或停用時，`auth.ts` 的 `#lockOut` 會刪掉他的金鑰；選好的表格由 `Catalog.load` 的 `only` 濾掉其他的，查詢另外放在唯讀的交易。寫入分兩步：先用濾過的結構看懂內容（`readItems`），再用本人完整的結構寫入，所以說明裡可能出現金鑰看不到的名稱，要經過 `plain` 換掉。一小時 `FREE_ROWS` 筆的額度是同一個人所有金鑰合計，在 `reserve` 裡先鎖住成員那一列再計算，超過的整批加密存在 `tabloom.key_changes` 等本人確認；確認、復原只認登入的本人，金鑰自己不能用。選好的表格存的是編號，搬到外部資料庫時由 `deploy/tabloom` 換掉。只選寬表時，明細表由 `loadTables` 的 `parts` 留下用到的欄位、只能查，和公用金鑰的 `shareCells` 要一致。畫面每 8 秒問一次（`web/src/ai.ts`，沒有金鑰就不問），等確認的顯示在提醒、那張表的上方與「要處理的」，AI 直接改好的會更新開著的表並能復原。沒有刪除、改欄位、改權限的功能，要加之前先問使用者。
- 表格與欄位的說明（`NotesDialog.tsx`、`schema.ts` 的 `saveNotes`）：存成 PostgreSQL 的 COMMENT，直接連線的工具也讀得到。系統目錄所有連得進資料庫的帳號都讀得到，所以說明和表格、欄位的名稱一樣，不能寫機密；從 tabloom 則只看得到自己看得到的表格的說明。會重新建立欄位的功能（改算式、改成連結、拆表）要記得把說明帶過去。
- 貼上資料（`PasteView.tsx`、`server/compare.ts`、`shared/match.ts`）：建議放進哪張表，逐筆分出新增、修改、一樣與很像的，寫入時走 `/paste`。空白不蓋掉原本的內容，比對後被別人改過的列會跳過（`expect`）。同一筆的判斷和匯入共用 `sameKey` 與 `KEY_NAME`，另外支援由好幾個欄位組成的唯一規則。沒有 Tab 的文字（LINE、信件、PDF、Markdown、舊系統的報表）由 `shared/plain.ts` 找出清單在哪幾行、怎麼分欄，看不出來時才當成一段文字。目前不用 AI，一段文章拆不出欄位；要不要用 AI、用哪個模型由使用者決定。
- 分組可以分兩層、收合、只看數字（`rows.ts` 的 `listGroups`）：分頁時展開的組占它的筆數，收合的組占一列（`items`）。「只看數字」存在檢視裡，個別展開或收合只影響自己的畫面。
- 每個人看到不同的資料（`server/limits.ts`、`LimitDialog.tsx`、`Filters.tsx`）：用 PostgreSQL 的資料列權限（RLS）。受限制的表格有一條所有人適用的 `tabloom_everyone`，再替每個受限制的角色加一條只會縮小範圍的 `tabloom_rows_…`；最後一個限制移除時，表格恢復原狀。條件也存在 `tabloom.limits`，畫面才顯示得出來。只適用於 tabloom 建立帳號的同事。整張表藏起來（`RowLimit.hidden`）是收回那個角色對表格與相關配對表格的權限；改變權限時 `grant` 會略過藏起來的表格。連到看不到的表格的欄位，`catalog.ts` 直接不列出來；直接連線仍讀得到那一欄的編號，因為權限是整張表一起給的。
- 代表名稱的欄位（`labelFieldOf`）和權限（`server/deciding.ts`）：用連結當條件時，規則看的是設定當時的那一欄。調整結構會讓代表的欄位換成另一欄時，`keepDeciding` 會擋下。
- 能建立新表的同事（權限 `create`）：他的角色在資料庫裡和「可以改」一樣，不擁有表格也不能建立，否則他可以在表格上放觸發程序，讓管理者寫入時用管理者的權限執行。結構的修改一律經過 `app.ts` 的 `alter`／`create`：先用他看得到的結構檢查（`own`），再用管理者的連線執行。新增會動到結構的 API 時也要走這裡。誰能調整哪張表記在 `tabloom.managers`，連同表格編號。`databases.ts` 的 `#reclaim` 在啟動後第一次使用時，把較早版本由同事擁有的表格收回並清掉會自動執行的內容。
- 自動計算（`server/formulas.ts`、`FormulaEditor.tsx`）：PostgreSQL 的產生欄位，算式另外存在 `tabloom.fields`（kind 是 `formula`）才能顯示與修改。由前往後逐步計算。產生欄位不能用另一個產生欄位，所以用到算出來的欄位時把它的算式展開（`toSql`）；PostgreSQL 16 不能直接改算式，所以修改時連同用到它的算式一起重新建立，並記下原本的欄位順序。
- 算式用到帶出來或統計的欄位（例如數量 × 單價）時沒有資料庫欄位，讀取時由 `valueExpr` 現算（`Field.live`）。`near` 只用到帶出來的，統計可以再加總它；`far` 用到統計的結果，不能再被統計，才不會繞圈。`catalog.ts` 依「帶出 → near → 統計 → far」的順序補上，再排回原本的位置。「算出金額」的建議在 `web/src/amount.ts`。
- 接著編的號碼（`web/src/serial.ts`、`server/serial.ts`）：畫面先猜下一號，寫入時由伺服器排隊決定，被用掉就從最後一號接著編。
- 帶出連結對象的內容（`lookup`）：只存在設定資料庫，查詢時由 `rows.ts` 的 `valueExpr` 現查對方，所以看不看得到由對方表格的權限決定。寫 SQL 時不要直接用 `r.欄位`，要用 `valueExpr`。同名的檢查在 `checkFree`，因為 PostgreSQL 不知道有這個欄位。
- 統計連過來的資料（`rollup`，`schema.ts` 的 `saveRollup`）：也只存在設定資料庫，用 `valueExpr` 現查，只算得到讀的人看得到的資料。內容在別張表的欄位（帶出、統計）用 `isBorrowed` 辨認，兩種不能互相疊用。

- 連到多筆（kind 是 `links`，`schema.ts` 的 `addLinks`）：配對存在使用者資料庫裡標準的配對表格（兩個外鍵），名稱記在 `tabloom.fields`，`catalog.ts` 讀到後就不把它列成一般表格。編號與名稱在前後端之間用換行隔開，順序由 `sortIds` 固定，比對與復原才不會出錯。刪除時 `trash.ts` 會連配對一起保留。看不到的連結不會被別人的修改刪掉（`saveLinks`）。配對表格也有資料列權限，兩邊都看得到才看得到那一對（`limits.ts` 的 `limitPairing`），設定限制與新增欄位時都會更新。挑一筆改成挑好幾筆在 `linkToMany`，改回去在 `linkToOne`，還有挑了好幾個的就拒絕並列出來；都會換成新的欄位，原本那一欄的編號記在 `was`，之前刪除的資料與修改紀錄才接得回來。
- 拆成另一張表（`server/split.ts`、`SplitDialog.tsx`）：新表是一般的表格，原本的表改成外鍵，搬走的欄位用 `lookup` 帶回來並沿用原名，所以檢視都還能用。連結放在新表的名稱欄位上（`labelFieldOf`），不一定是使用者選的那一欄。`checkMovable` 先擋下會壞掉的：算式、規則、看板、別張表的帶出與統計、資料庫的限制條件，以及有人只看得到部分資料（否則新表會露出其他列）。新表的權限由 `sameAccess` 照抄原本的表，所以不必放 `Audience`。拆開後清掉瀏覽器裡的復原紀錄（`forgetFor`），只留「整次復原」一步：內容不一致的由 `Clashes.tsx` 逐一挑，會變的格子連同欄位設定與表單一起交給瀏覽器保管（`SplitBack`），`undoSplit` 收回新表並寫回來；新表加了別的內容就不收，超過兩萬格不提供。
- 把打字的欄位改成連結（`server/connect.ts`、`FieldDialog.tsx` 的 `Matched`）：用對方的名稱欄位（`labelField`）對應，同名的不猜。換成新的一欄而不是原地改型別，否則以前的修改紀錄會把文字當成編號。同事調整自己的表時，由管理者的帳號執行，所以 `app.ts` 先確認他看得到對方全部的資料。
- 一格寫了好幾個名稱（`connect.ts` 的 `SEPARATOR`、`many`）：拆開後各自對應，建立配對表格（`addLinks`）；不在清單的篩選條件由 `keepLinkFilters` 移除。
- 改回自己打字（`disconnectField`）：把對方的名稱與帶出來的內容寫成真的欄位，對方那張表不動。有人看不到對方全部資料時不能改，否則會露出內容。拆成另一張表的反悔也走這裡。
- 照寬表填寫（`shared/spread.ts`、`server/spread.ts`、`SpreadDialog.tsx`）：「1月、2月…」改存成明細表的列（`unique(連結, 月份)`，月份是每月 1 日的日期），原本的欄位變成 `Field.cell`，只存在設定資料庫。`isBorrowed` 對它是真的，但可以修改；讀用 `valueExpr`，寫只走 `rows.ts` 的 `saveCells`：空白就刪掉那一筆（有別的資料連著時只清空），0 照樣存。剛好等於各月加總的欄位改成 `rollup`。`key` 是原本欄位的編號，修改紀錄與最近刪除靠它對上。
- 明細表的權限跟著寬表（`limits.ts` 的 `limitDetails`）：看不到的列有另一條規則（`tabloom_cells_`），整張藏起來時一起收回，重新開放時一起還回去。金鑰只選寬表時，明細只開放用到的欄位（`roles.ts` 的 `shareCells`）。明細表不能另外限制，也不能再攤開。
- 名稱改了，條件跟著改（`server/follow.ts`）：篩選、提醒、上色與權限的條件存的是名稱，所以選項改名、名單上的名稱改了、把幾種寫法併成一種（`Change.same`）之後都要一起換。併進原本就有的名稱時，條件兩個都留著，復原後才找得到。改名前後，受限的同事看到的必須是同一批，會變的由 `guardNames` 在提交前擋下；新增會改資料的路徑時，要呼叫 `writeLogged`，或把 `guard` 交給 `applyChange`。條件裡的內容真的不在了，由 `gone.ts` 說明。
- 建表時的引導（`Advice.tsx`）：欄位名稱對應到哪張表由 `tableNamed` 決定，只是像的由 `tableLike` 找，會問但不預選；匯入後的問題來自 `GET /tables/:table/advice`（`suggestConnect`、`suggestSplits`），`TableView.tsx` 一次只問第一個還沒回答的。從問題打開 `SplitDialog` 時（`start`）先給看結果，設定收起來。
- 匯入與貼上時補名單（`import.ts` 的 `findNewNames`、`addNewNames`，畫面是 `Advice.tsx` 的 `NewNamesNote`）：連結的名稱由 `lookUp` 對應，不分大小寫，同名有好幾筆時不猜。能不能只用名稱新增由 `canAddName` 決定。加進別張表的編號放在結果的 `linked`，記到那張表的復原紀錄。直接貼在表格上時，`changes.ts` 先查出名單裡沒有的，其他格照樣貼上；`Grid.tsx` 的 `unplaced` 標出沒貼上的格子，訊息上的按鈕把名稱加進去再填回，中途自己填過的不蓋掉。
- 訊息旁邊接著可以做的事（`TableView.tsx` 的 `Next`）：連結或按一下就完成的動作，例如改成用挑的之後在對方那張表加上統計（`countIn`）。
- 當場新增（`ValueInput.tsx` 的 `LinkedTables`）：等這次打的字找完才出現，免得重複加；只看得到對方部分資料的人不能用。
- 相關的資料（`RecordPanel.tsx`）：替這一筆新增別張表的資料時，在同一個位置打開另一個 `RecordPanel`，連結先填好；記在那張表的復原紀錄（`recordFor`）。有還沒存的修改時，連結開在新的分頁。
- 關係圖（`Relations.tsx`、排列在 `diagram.ts`，從資料庫名稱旁的「⋯」打開）：只用已經讀到的結構，看不到的表格與連結不會出現。建議來自 `suggestSplits`，每張表只看前一萬筆。
- 剛按下儲存就換到別張表：`api.ts` 的 `saving` 記著還沒存完的修改，新打開的表格等它們存完再查一次，筆數才不會少算。
- 連結欄位也能用「是」「不是」篩選，比對的是對方的名稱。
- 手機（`Cards.tsx`、`phone.ts`）：畫面窄時一筆一張卡片，點開用 `RecordPanel` 修改；「改看表格」記在那支手機上。`Grid.tsx` 新增的功能，要想一下卡片需不需要。
- 建立新表時選誰看得到（`Audience.tsx`，API 的 `hiddenFrom`）：在 `app.ts` 的 `create` 裡和建表同一個交易，所以不會有短暫露出。只有管理者能選，預設都看得到。新增其他建立表格的入口時也要放上 `Audience`。
- 代號（`shared/csv.ts` 的 `CODE_NAME`）：分機、工號這類欄位匯入時是文字，已經是數字的也不加千分位。代表一筆資料的欄位由 `catalog.ts` 的 `labelFieldOf` 決定，姓名、名稱優先於排在前面的代號。
- 尋找與取代（`ReplaceDialog.tsx`）：用圖表的 API 列出一欄有哪些內容，寫入走 `history.apply` 並帶 `expect`，所以能復原、不會蓋掉別人剛改的。
- 最近改了什麼（`RecentDialog.tsx`、`history.ts` 的 `recent`）：最近 300 次修改與新增（`added`，一分鐘內接著新增的在畫面上放在一起），和單筆的紀錄共用 `#read` 過濾權限；之後又改過的（`latest` 是 false）不能勾。
- 名單上少了誰（`PasteView.tsx` 的 `gone`）：貼 5 筆以上、少於一半的資料不在名單上時才問，5,000 筆以上的表不核對。
- 建立新表時的類型由 `shared/csv.ts` 的 `kindsForNew` 決定：名稱像分類、內容只有幾種的當成單選；比對既有的表仍用 `guessKinds`。
- 能替整張表負責的人（`canKeep`）：能改、而且看得到全部。只看得到部分資料的人不能請大家確認，也不能說內容都對。
- 列印（`PrintSheet.tsx`）：先問要不要分開、換頁、簽名，再另外畫一張只有表格的紙，列印時用 `@media print` 藏起其他部分，最多 2,000 筆。
- 下載（`shared/writeXlsx.ts`）：伺服器給 CSV，瀏覽器轉成 Excel 檔；超過 30 MB 時留成 CSV。
- 某一筆的連結（`place.ts` 的 `linkTo`）：`#資料庫/表格?row=主鍵`，看不看得到由對方的權限決定。
- 固定的欄位（`Grid.tsx` 的 `frozenTo`）：第二欄是代表名稱時，連同第一欄一起留住。
- 欄位名稱的選單（`Grid.tsx` 的 `headMenu`）：排序、篩選、分組、隱藏、改類型、防重複都從這裡走得到。篩選等設定展開在工具列下面（`Popover` 的 `stay`），不蓋住資料。
- 貼上沒有標題的清單（`match.ts` 的 `matchFields`）：有一欄從內容認得出來時，兩旁的欄位照表格的順序對上。
- 日期時間（`ValueInput.tsx` 的 `parseDateTime`）：直接打字，一律 24 小時制，也看得懂「12/1 下午3點」。
- 還能幫你（`gains.ts` 的 `gainsOf`）：依欄位列出還沒用過的好處，顯示在表格上方、欄位的選單，以及剛新增欄位時的訊息；`KIND_GIVES` 是新增欄位時的說明。新增檢視或功能時在這裡加一項。關掉後記在那個瀏覽器。
- 送到 Teams（`server/teams.ts`、`TeamsDialog.tsx`）：每分鐘看一次哪些提醒輪到了，用管理者的帳號查詢，送到 Teams「工作流程」給的網址。頻道裡的人不一定有權限，所以只有管理者能設定；設定後，別人也不能改那個檢視的條件。網址加密保存，只接受 Microsoft 的網域。伺服器要能連到外部網路。還沒用真的 Teams 試過。
- 做完排下一次（`next.ts`、`NextDialog.tsx`）：只看欄位名稱與內容，沒有另外的設定。`repeating` 找出下次、上次與週期的欄位；`gapOf` 先讀週期，再看上次與下次差多久；到期日這類續約的從原本的日期接下去。寫入走 `history.apply`。
- 和同一筆的另一欄比（`Filter.than`）：`comparable` 決定能比哪些欄位，伺服器（`filterSql`）與畫面（`look.ts` 的 `matches`）結果要一樣，`test/look.test.ts` 會核對。欄位改名、刪除時由 `meta.ts` 的 `uses` 一起處理。每個人看得到哪些資料的條件不能這樣比。「問問看」的 `than` 多一個 `link`，只用來查詢。
- 還剩多少（`names.ts` 的 `usualRollup`、`FLOOR`、`isInOut`）：有「安全存量」這類欄位的表，統計時預設加總數量；還沒連起來的表由 `FieldDialog.tsx` 的 `joinable` 找出來，新增欄位時一起連好。
- 一次改一批（`BulkDialog.tsx`、`adjust.ts`）：都改成一樣，或照各自原本的數字、日期加減；用整數計算，四捨五入和 Excel 相同。勾選在 `TableView.tsx` 的 `far` 記著別頁的資料，換搜尋或篩選就清掉。改掉的正是篩選或搜尋的內容時，臨時的條件會拿掉，才不會剩一張空表。
- 統計只算一段時間（`Rollup.during`）：時區存在欄位設定裡，每次查詢時用那個時區的今天算出起訖。日期欄位改名時跟著改，刪除時統計欄位一起拿掉
- 接著編號（`web/src/serial.ts`）：從最近 200 筆看出規律，看不出來就不猜；只看得到部分資料的人不提供。存之前再查一次編到幾號
- 填到一半的內容（`web/src/drafts.ts`）：放在這個分頁的 sessionStorage，換人登入就清掉。`RecordPanel` 每次修改都存一份，`TableView` 上方提醒還有哪一筆沒儲存
- 斷線與同時修改（`web/src/unsaved.ts`、`TableView.tsx` 的 `enqueue`）：只有 `Unreachable` 會自動重送；新增重送前先看是不是已經存到了。每次修改都帶 `expect`，不符就問
- 合併成一筆（`server/merge.ts`、`MergeDialog.tsx`）：`Change.others` 是別張表跟著改的部分，和刪除、修改在同一個交易裡。又刪又改時先刪再改，留下的那一筆才能接手不能重複的內容；復原的順序相反。
- 複製成新的（`CopyDialog.tsx`）：把今年的幾筆當底做成明年的，走貼上的 API，所以是新增、可以復原；上一輪的結果（狀態、完成日期）預設不帶過去。
- 復原（`history.ts` 的 `changeText`）：按之前滑過去看得到會退掉哪一步，按完說出退了什麼，也能反悔。每張表各自一份，退不到別張表的修改。
- 和別筆一樣（`TableView.tsx` 的 `warnTwin`）：只看名稱像代號的欄位（`CODE_NAME`），而且改之前完全沒有重複才說，不擋下存檔。要擋下用唯一規則。
- 只給自己看的畫面（`tabloom.views.owner`）：`catalog.ts` 只列出大家的與自己的，`meta.view` 對別人的回 404。看得到表格就能存，表單除外。改成大家都看得到要有 `canArrange`，報告裡放的圖會一起。欄位改名時仍然會更新每個人的。
- 提醒的檢視不記成「上次看的檢視」（`App.tsx`），否則處理完再按表格名稱會看到空的表。
- 定期確認（`tabloom.checks`、`CheckDialog.tsx`）：每張表一筆約定。負責的人離開後自動換管理者負責。到期由畫面依上次確認的時間計算，不另外排程。
- 請每個人確認自己的資料（`server/asks.ts`、`AskDialog.tsx`）：用「人員」或名稱是 email 的文字欄位找到本人（`canBeAsked`）。只能看的人填好對的內容（`changes`，連到別張表的欄位除外）或寫下哪裡不對，存在 `tabloom.answers`，不會改到資料；維護的人按「照他說的改」才走 `history.apply` 寫入，所以能復原；能改的人直接改，存好就算確認過。每張表同時只有一次，重新開始會清掉上一次的回覆。不用登入就能回覆的連結屬於對外公開，要先問使用者。
- 使用狀況（`shared/usage.ts` 列出統計的項目、`server/usage.ts`、`web/src/usage.ts`）：畫面只回報打開與停留，完成與失敗由伺服器依請求自己數（`DONE`）。使用者編號只在記憶體裡停留到寫入為止，存下來的只有每天、哪一類使用者、哪個功能、幾次。對話框加上 `use` 就會統計打開的次數。
- 站內說明（`Help.tsx`）：依權限只列做得到的事，步驟旁的按鈕用 `data-guide` 找到畫面上的位置並標出來。新增或改名功能時一起改這裡，`ux/paths.test.ts` 會用三種身分、電腦與手機檢查每一項都指得到。選單用 `MenuItem`，名稱說不清楚的加一行說明。範例是編好的一份清單（`PasteView.tsx` 的 `EXAMPLE`），走一般的貼上流程建立新表，沒有另外的伺服器程式。
- 版面檢查（`ux/looks.ts`）：用放滿內容的示範資料走過電腦與手機的主要畫面，東西超出畫面、超出方塊、輸入格太窄、主要按鈕要捲動才看得到、列印出選單都會擋下。新增畫面時加進 `VIEWS`；刻意做成左右滑動的地方加進 `slides`；`looks.test.ts` 的 `KNOWN` 是還沒修好的問題，修好就刪掉那一行。CI 另外和 main 比同一組畫面（`compare-looks.ts`），在檢查結果的摘要列出哪些不一樣，前後對照圖在 `looks` 附件，不擋合併。
- 資料對不對（`ux/trust.test.ts`）：在畫面上清掉、貼上、往下填、刪除再復原，兩個人同時改，以及表格、圖表、報告、統計、問問看的合計，都直接查資料庫核對。會動到存檔、復原或計算的修改先看這裡。

- 問問看（`server/ask.ts`、`Ask.tsx`）：問題轉成一份查詢（`AskPlan`：條件、排序取前幾筆、計算、分組、兩邊比較），由 `askRun.ts` 用提問的人自己的權限執行，所以答案不會是編的，也看不到權限以外的內容。轉換的方法有兩種，結果的形狀相同：內建的規則（`askRules.ts` 看表格、`askWords.ts` 放一般的說法），以及設定 `AI_*` 時的模型（`askModel`，只送名稱、不送資料，回覆要經過 `checkModel`）。沒有用到的內容一定要放進 `unsure`；只有說明前因後果的句子能放進 `aside`，畫面會寫「沒有拿來查」。新增規則時不能悄悄略過。表格沒有記錄的事，寧可說看不懂。
- 問問看一次問兩個數字（`AskCalc.also`）或相減（`minus`）時，只算兩個都有填的，沒算進來的筆數放在 `skipped`，畫面會寫出來；規則由 `askRules.ts` 的 `readPair` 先換成只問一個數字再讀。
- 問問看的條件說的是連過來的資料時（這一季沒下單、買過這個沒買過那個、已下單的量和庫存比），由 `askRules.ts` 的 `readLinked` 讀；合計比大小放在 `AskFilter.sum`／`than`，相減與倍數放在 `AskCalc.against`。答案換單位（`AskCalc.unit`）由 `readUnit` 讀，可換的單位在 `askWords.ts` 的 `UNITS`。
- 問問看比對內容時（`askRules.ts` 的 `mayBeInside`、`mayContain`）先看有沒有那幾個字，再整理大小寫與標點來比；連結欄位先依連到哪一筆分組（`rows.ts` 的 `countedText`）。十萬筆的表約 0.2–0.45 秒，新加的比對也要先篩過。
- 問問看的別的說法寫在表格與欄位的說明裡（「也叫：A、B」「已下單也叫：成交」，`askRules.ts` 的 `aliases` 與 `translate`）：讀問題之前先換成表格上的名稱，所以模型也用得到，但說明本身不送出去。好幾張表同分時回傳 `which` 反問。
- 問問看接上模型時（`ask.ts`）：`settle` 用提問者的權限確認名稱存在，寫法不同就換掉，找不到就說出來；`rules` 同時讀一次，結果不同時放進 `other`，畫面列出另一種讀法。兩邊相同時幾乎沒有答錯，這是把「自信地答錯」壓低的主要方法，不要拿掉。模型的錯誤只記狀態與代碼，不能記問題的內容。
- 問問看的考題在 `ux/ask/`：編造的四張表、每批 300 題與 SQL 標準答案。`node ux/ask/score.ts round14` 評分，`test/askBank.test.ts` 防止看過的題目退步。**看過的題目不能代表準不準**：要知道準不準，找沒看過程式的人（或 Agent）換新的人設出一批，看第一次作答的成績，記在 [loop.md](loop.md#問問看答得準不準)。目標是連續兩輪第一次作答 95% 以上、自信地答錯 0。

- 找所有表格（`server/find.ts`、`Find.tsx`，Ctrl+K）：每張表各查一次，用的是讀的人自己的帳號與他看得到的結構，所以筆數與建議不會透露看不到的資料。找不到時依序放寬：讀音一樣或只差符號（`sounds.ts` 的同音表）、差一個字、少看一個詞。放寬的結果一定要說明，不能看起來像真的找到。回應裡不要重複使用者打的字，少看的詞用第幾個表示，權限測試才分得出是不是外洩。
- 縮小範圍（`find.ts` 的 `narrow`、`NarrowBar.tsx`）：先抽 5,000 筆挑出最能分開資料的三個欄位，再對全部資料算一次筆數，所以按下去的筆數一定相同。
- 大量資料的試用環境：`node ux/big.ts` 建立範本（二十張表、24 萬筆虛構資料，約 5 秒），任務是 `ux/try.ts` 裡「大量：」開頭的。

- 要處理的（`Todo.tsx`、`server/suspects.ts`，網址 `#資料庫?todo=1`）：把提醒、同事回報、該確認的表、可疑的資料與別人改了什麼放在同一頁，只列能修改的表。可疑的資料不必設定：每張表抽 5,000 筆看出規律（範圍、樣子、先後、有沒有填），再對全部資料查一次例外。例外超過 1% 或 200 筆就當作本來就是這樣，不報；寧可漏掉也不要亂報，否則維護的人很快就不看了。建議分成確定的（`sure`，能整批照改）和猜的，畫面上的說法不同。
- 「這是對的」存在 `tabloom.settled`，只存依內容算出來的代號，內容改了就會重新檢查；搬移資料庫時表格編號會換，`deploy/tabloom` 的 `move` 已經一起處理。上次看過別人改了什麼的時間在 `tabloom.seen`。「要問人的」只記在瀏覽器。
- 改可疑資料的判斷時，用 `ux/big.ts` 的 `MISTAKES` 量漏掉幾筆，再對沒有錯的資料量誤報。

- 釘選與最近看過（`Shelf.tsx`、`server/pins.ts`）：釘選存在 `tabloom.pins`，只存是哪一筆，內容每次用本人的權限現讀；最近看過的只記在瀏覽器，登出時清掉。搬移資料庫時 `deploy/tabloom` 會換編號。
- 匯入新版檔案（`MergeList.tsx`）：檢查時回傳 `merge.touched`、`changes`、`fresh`，最多各列 300 筆；拿掉勾的列用 `skip` 送出，伺服器一開始就濾掉。

- 圖表（`Chart.tsx`，伺服器是 `rows.ts` 的 `chart()`）：自己畫 SVG，沒有圖表套件。伺服器只回傳每一格的筆數與數字；點圖上的一塊時用 `picks` 查那些資料，條件由伺服器組成，所以時區與空白都和畫圖時一致。日期的每一格用使用者的時區切。並排比（`also`）在瀏覽器分開問每個數字再併起來；預設另外問一次「都有填的」來比，`whole` 才全部算。`NewViewDialog.tsx` 直接用 `Chart` 的 `onSmall` 畫預覽。
- 報告（`Overview.tsx`，種類是 `overview`）：內容存在檢視設定的 `tiles`，每一塊只記表格、檢視的編號與要算什麼，打開時才讀資料，所以每個人看到的都受自己的權限限制。存檔時由 `app.ts` 的 `keepUnseen` 留住這個人看不到的那幾塊。表格或欄位改名、刪除時由 `meta.ts` 的 `#eachTile` 一起改。列印要等每一塊都讀完（`data-printing`、`data-print`）。
- 報告的每一格（`Tile`）可以有自己的 `during`；整份換時間時以整份的為準。`numbers` 決定圖旁邊要不要列數字。數字卡看一個月或一季時，有去年的資料就自動多比一行。
- 貼上與匯入建立新表前（`shared/doubts.ts`、`Doubts.tsx`）：只差寫法的合併成一種，編號與內容都相同的只留一筆；編號相同但內容不同的只說出來，不替人決定。
- 時間範圍（條件 `during`，`shared/types.ts` 的 `PERIODS` 與 `periodRange`）：「這個月」「上個星期」這類條件，今天是哪一天由瀏覽器告訴伺服器。報告的數字用 `during` 只算一段時間，再用前一段的日期查一次來比較。問問看內建的規則還沒用到它。
- 印出畫面（`printing.ts`）：先換成紙的寬度、等圖片與清單讀完再列印。`layouts.ts` 有寫 `paper` 的檢視才有列印按鈕。
- 在圖與報告上改資料：各畫面用 `layout.ts` 的 `onEdit`（一次改好幾筆、一次復原）。報告與圖表要先按「改資料」才能改；一塊對到一筆時直接改，好幾筆加總的由 `EditRows.tsx` 列出來改。`PlanDialog.tsx` 從空白的圖建立計畫表。
- 甘特圖的先後、大項、里程碑、原定日期都是這張表自己的欄位（`TimelineConfig` 的 `wait`、`part`、`mark`、`planStart`、`planEnd`），由 `PlanMarks.tsx` 打開時才加上。大項的起訖照小項算，不寫回資料庫；延後時由 `pushed()` 推算後面要跟著動哪些。`WaitsDialog.tsx` 一次設好每件要等誰，會繞回自己的先擋下來。
- 時間軸（`Timeline.tsx`）與圖庫（`Gallery.tsx`）：和看板、日曆一樣登記在 `layouts.ts`。拖曳的共用程式在 `track.ts`，手機上按住再拖的在 `hold.ts`（自動測試與盲測用 `ux/person.ts` 的 `fingerDrag` 模擬手指）。甘特圖改日期前先用 `outdated()` 重讀一次，會牽動的有變就不存、說明是誰改了哪一件；新增改日期的方式時也要經過它。手機往下捲時由 `tuck.ts` 收起搜尋與篩選。圖表並排比時，`Slot.even` 標出整格都來自填齊的資料，只有這種格子能拿來比。日曆與時間軸改日期後，由 `Calendar.tsx` 的 `alsoBusy()` 查同一個人那幾天的其他事。報告「整份改看別段時間」只存在自己的畫面，不寫進設定；圖表用 `within` 收這個條件，才不受「符合任一項」影響。手機上報告的清單靠 `td` 的 `data-label` 排成一筆一段，改資料的面板固定在畫面下半。圖庫的圖片由瀏覽器直接向網址讀取，伺服器不經手。
- 顏色（`COLORS`、`style.css` 的 `[data-hue]`）：八種顏色的順序檢查過色盲看不看得出來，不要換順序。使用者自己選過的標籤畫成實心（`data-strong`），沒選過的是淡色。
- 顯示方式與依條件上色（`shared/look.ts`、`LookDialog.tsx`、`MarksDialog.tsx`）：存在「全部資料」那一列設定（`base`）的 `looks` 與 `marks`，每個檢視都相同；欄位改名、刪除、選項改名時在 `meta.ts` 一起改。上色在瀏覽器裡判斷（`matches`），結果要和伺服器的 `filterSql` 一樣，`test/look.test.ts` 會逐一比對，新增條件時兩邊都要加。

- 權限的測試（`test/leaks.test.ts`）：用每一種成員的身分把每個 API 都試一遍，再用他的資料庫帳號直接連線；AI 與其他系統的查詢金鑰也一樣。看不到的內容都含「密」、看不到的名稱都含「薪」，回應裡出現就是外洩。新增 API 時要在 `ATTEMPTS` 加上怎麼試，否則測試會失敗。
- 共用的設定給出去之前先經過 `meta.ts` 的 `seenOnly`，拿掉讀的人看不到的欄位；存回來時用 `keepUnseen`、`keepUnseenLayout` 補回。調整結構一律由 `app.ts` 的 `alter` 先檢查 `own`，因為有些調整只改設定資料庫，PostgreSQL 不會擋；用管理者帳號執行時，錯誤說明裡若有他看不到的名稱會換掉。
- 刪除資料前，`limits.ts` 的 `touchesUnseen` 分別用管理者與對方的身分數「連過來的資料」，數字不同就擋下，因為那些看不到的資料會被清空連結或跟著刪除。只在 API 擋；直接連線的帳號仍受 PostgreSQL 外鍵的規則影響。
- 正式站（`deploy/`，說明在 [deploy.md](deploy.md)）：一台 VM，用 `tabloom` 指令管理。備份是整個資料庫伺服器的檔案（`pg_basebackup`），不是匯出 SQL：修改紀錄、救回資料與 `tabloom.managers` 都用 PostgreSQL 內部的表格與欄位編號，匯出再匯入會變。所以搬到外部的 `move` 要另外換編號，新增用到編號的設定時也要改那裡。`deploy/test.sh` 在自動檢查裡實際走過全部流程，還沒在公司的 VM 上安裝過。

- 速度（`load/`）：`load/setup.ts` 經由 API 建立 10 萬筆的設備表與 50 位同事，`npm run load` 模擬大家同時使用並核對改過的內容，`load/one.ts` 看單一操作要多久。標準是 95% 的操作在 1 秒內、沒有錯誤。「找所有表格」、縮小的建議、釘選與「要處理的」也在裡面；50 人同時用時，前三項 95% 在 0.11 秒內，「要處理的」看完四張表約 1.2 秒。只能對用完即丟的環境執行。比對文字用 `rows.ts` 的 `hasText`，不要直接用 `ilike`（10 萬筆時慢 7 倍以上）；連結的名稱用 `textMatches` 先找出對方是哪幾筆，不要每一筆各查一次。
- 列出資料（`rows.ts` 的 `page`）先在裡層排序、切出一頁，外層才組出每一欄；每筆要另外查的內容不要放進裡層。整組共用的名稱用 `groupOrder`，每一組只查一次。
- 連線數（`server/budget.ts`）：每位同事各用自己的連線，所以每台資料庫伺服器共用一個上限：它自己允許的六成（隨附的資料庫允許 200 條，也就是 120 條）。滿了的時候，手上已有連線的人先等自己的，才去關別人的。拿連線一律經過 `pool.connect` 或 `pool.query`，不要另外開。
- 調整結構一律用 `db.ts` 的 `restructure`：等不到表格兩秒就放棄，否則後面的人會全部一起等。下載的內容由資料庫先存好就提交，網路慢的人不會擋住別人；對方停住 60 秒就中斷。
- 更新或重新啟動 tabloom 時不會有人看到錯誤：Caddy 連不上時最多等 30 秒再送出，tabloom 收到停止的通知後先做完手上的要求。
- 資料庫可能在另一台機器，每問一次都要等網路來回，所以不要在迴圈裡逐筆查詢或寫入；很多筆用 `rows.ts` 的 `getRows`、`writeRows` 與 `insertRows`。
- 連線可能忽然沒有回應又不通知（網路或主機斷線）。`db.ts` 讓每一句最多等 35 秒，放棄後丟掉那條連線；停住的交易由資料庫在兩分鐘後自己還原。
- 畫面出錯由 `web/src/Boundary.tsx` 接住，左邊的選單要留著；新增整頁的畫面時放在 `App.tsx` 的 `<Boundary>` 裡。
- 同事改的內容由 `server/fresh.ts` 與 `web/src/fresh.ts` 帶出來：畫面每 10 秒問一次記號有沒有變，伺服器每 3 秒最多查一次資料庫，大家共用。正在操作時不移動位置，只換內容並請他自己按更新。新增會改資料的 API 時，網址不是 `rows`、`changes`、`paste`、`import` 結尾的，要在 `app.ts` 的 `onSend` 加上，否則最多晚十幾秒才看得到。
- `load/backup.sh` 在用完即丟的正式站環境走一次備份與還原，並逐張表比對。
- 每位同事看得到哪些資料的條件，是設定當時產生的 SQL。這個版本之前設定的仍然正確但比較慢，重新儲存一次就會換成快的寫法。

## 進行中

10 個完整情境與更難的情境都已經連續兩輪達標（[docs/loop.md](loop.md) 有每一輪的成績）。圖表、上色、報告、圖庫與時間軸由另一個分支進行。

## 接下來

[功能清單](roadmap.md)的「接下來」；沒有項目時，從「已知的小問題」挑，或依 [loop.md](loop.md) 決定的方向找下一個靠人維護的情境。

## 重要決定

- **AI 能做什麼由開金鑰的本人決定**（使用者決定，2026-12-28）：查、新增、修改與建立新表，不超過本人的權限；刪除資料、改現有的欄位與改權限不開放。大家共用的金鑰仍然只能讀；要讓它依提問的人過濾資料，需要 AI 平台把提問者的登入身分傳過來，先問使用者。
- **不要露出公司名稱與 email。** 合併前確認 GitHub 帳號已開啟隱藏 email，pull request 說明不加寫有帳號的署名行。
- **表格是真的。** 每張表格是 PostgreSQL 的資料表，欄位用原生型別，連結是外鍵，連到好幾筆是標準的配對表格。不在使用者的資料庫裡加任何額外的東西；顯示設定、檢視與最近刪除的資料都放在 tabloom 自己的設定資料庫（`tabloom` schema）。
- **結構每次現讀。** 每個請求都從系統目錄讀取，所以在 tabloom 之外的修改會直接反映。
- **權限由 PostgreSQL 決定。** 成員用自己的角色連線，介面只負責隱藏不能用的操作。tabloom 建立的角色只有 `server/roles.ts` 授與的權限；收不回修改權限時會拒絕設成「可以看」。
- **公司帳號只決定你是誰。** 帳號用登入服務的 `issuer` 與 `subject` 認人，不用 email；第一次連結才看 email，而且必須是驗證過的。登入不會得到任何資料庫。
- **刪除的資料加密保存**，只有刪除的人能復原，避免繞過權限。
- **所有修改都經過 `history`**（`web/src/history.ts` 與 `/changes`），才能復原，也才會留下修改紀錄。匯入時新增的資料不留逐筆紀錄，更新的會留。新增會改動資料的功能時也要經過這裡。
- **複選是 `text[]`**，在前後端之間用換行隔開的文字傳遞，比對與復原才能和其他欄位一樣處理。
- **規則存在 PostgreSQL**，其他程式寫入時也擋得住。tabloom 建立的用名稱開頭 `tabloom_rule_` 辨認，內容從系統目錄讀回。時段規則把對象轉成單一數字的範圍，就不必安裝 `btree_gist`。
- **篩選先只影響自己**，存成檢視才會共用。
- 識別名稱一律從系統目錄取得並經過 `quote`，值一律用參數傳遞。
