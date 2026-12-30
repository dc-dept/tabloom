# 交接

最後更新：2026-12-30。每次合併都要更新這一頁。

## 已完成

使用者看得到的功能見[功能清單](roadmap.md)，這裡只寫接手時需要知道的做法。

- 畫面的樣子（使用者從三個方向選了「白紙」，2026-12-30）：顏色、邊距與圓角都用 `style.css` 最上面的變數，不要寫死；一頁只有一個實心的主要按鈕，次要的是灰底，工具是只有字。左側欄由 `App.tsx` 的 `.side-*` 組成，新增表格的四種方式收在 `SideMenu`，其他放在左下角的帳號選單。首頁是 `Home.tsx` 加 `Today.tsx`；狀態的快速切換是 `StatusTabs.tsx`；存好的畫面由 `ViewTabs.tsx` 排成一行，手機上收成表名旁邊的一顆按鈕。視窗一律用 `Dialog`，手機上會鋪滿畫面，標題固定在上面、按鈕固定在下面。
- 說明文字（`ui.tsx`）：一律用 `Hint`，平常只看得到第一句，其餘按「ⓘ」才出現；表格上方的訊息包進 `Notices`，一次一則；數量用 `Tallies`。`test/words.test.ts` 擋下超過 36 字的第一句，`ux/looks.test.ts` 擋下說明超過 45 字的畫面。畫面自己的設定用 `ViewTools` 放進工具列同一行，不要另外開一排。
- 甘特圖上打名稱：沒有名稱欄的表，`Timeline.tsx` 的 `titling` 在小卡片上先給一格，存的時候才加上「名稱」欄。
- 匯入：Excel 由 `shared/xlsx.ts` 自己解析，沒有相依套件。
- 圖片（`shared/pictures.ts`、`server/pictures.ts`、`web/src/pictures.tsx`）：格子裡只存代號 `tabloom:image/<SHA-256>` 或網址（原圖加小圖一起算），PostgreSQL 裡是一般的 `text`；圖檔放在設定資料庫的 `tabloom.images`，不在使用者的資料庫裡加東西。代號不是鑰匙：每次打開都由 `server/seen.ts` 用讀取者自己的連線確認，他現在看得到的某一格（或修改紀錄）真的放著它才給，看不到和不存在的回答一樣。寫進來的代號也要是他現在看得到的、自己上傳過的（`tabloom.uploads`），或那一筆以前放過的，不然記得代號的人自己寫進一格就又打得開（`checkRefs`，在 `app.ts` 的 preHandler 與 `personal`；文字欄換成圖片時整欄再查一次（`checkColumn`），因為文字可能是伺服器接出來的；紀錄（`held`）與最近刪除（`refs`）記著當時是不是圖片或附件欄位，不是的就打不開、放不回來；新的寫入方式若不走 `/api/databases/:db/…`，要自己呼叫）。畫圖或列附件的新畫面，用 `<At table row>` 包起來說明在哪一筆，畫舊內容時加 `past`，不然換掉的打不開。瀏覽器只在這一頁記著小圖一分鐘。復原、回看與複製都不用另外處理。讀圖一律用 `Photo` 或 `Thumb`（平台上登入靠標頭，`<img src>` 帶不過去）。顯示一格的新畫面，記得代號要畫成圖，寫成文字時用 `withoutRefs`。
- 附件（`shared/files.ts`、`server/files.ts`、`web/src/attachments.tsx`）：做法和圖片一樣，一行一個 `tabloom:file/<SHA-256>/<檔名>`，檔案放在 `tabloom.files`。檔案可能是網頁或帶著程式，所以一律用不明格式、只能存檔的方式送出，不要改成在瀏覽器裡直接打開。搜尋、篩選與下載用的是 `textExpr` 取出的檔名。
- Excel 裡的圖片（`shared/sheetPictures.ts`）：先把圖片當成格子的文字放進去，再交給 `tidy`，所以橫著排、合併的格子都不用另外處理；匯入前才縮小、換成正式的代號（`readyPictures`），同一份檔案再匯入一次才比得出沒有改。
- 雜亂的檔案（`shared/tidy.ts`、`shared/values.ts`）：`tidy` 從工作表找出清單（欄位名稱、合併、小計、組名、另一份表格），匯入與貼上共用；`values.ts` 看懂一格的各種寫法（民國日期、金額、打勾），伺服器的 `normalizeCell` 也用它。放不進清單的內容一定要寫進 `notes`，畫面由 `ReadNotes.tsx` 列出來；猜的整理要能用 `keep` 改回來。`ux/messy/` 是虛構的雜亂檔案與標準答案，`node ux/messy/run.ts` 量讀對的比例。遇到讀錯的檔案，先在 `cases.ts` 加一份同樣亂法的虛構檔案再改。 緊接在重複欄位名稱上面的一列一律是那一段的標題，不看長短；只寫了一格、其他筆第一欄都有內容的列不往下補。原本隱藏的列記在新的一欄「原本隱藏」。
- 表單（`FormView.tsx`）給成員填；管理者可以開放給每個登入的人（檢視設定的 `anyone`，`server/forms.ts`）。沒受邀的人只拿得到名稱、說明與問題（`OpenForm`），由管理者的連線代為新增，紀錄上寫填的人；`anyone` 存的是管理者同意過的題目、類型與選項，後來由別人加的要再同意才給出去。連結、人員，以及有不能重複、外鍵這類規定的欄位（算出來的欄位要連它依據的一起看）會交出或猜得出內容，所以不能問；使用者自己在資料庫寫的觸發程序看不出來，擋不了。改這裡時先看 `test/forms.test.ts`。開放給沒有帳號的人之前，先問使用者。
- 會變化的表單（`shared/formRules.ts`，設定畫面是 `FormRules.tsx`）：表單設定的 `when` 是符合時才問，`must` 是符合時才必填，畫面與伺服器都用 `questionsNow` 判斷，要接簽核這類新的填寫入口時也用它。伺服器由 `forms.ts` 的 `checkAnswers` 檢查並回傳真正要存的內容：藏起來的題目送了也不存；成員從表單送出時帶著 `form`，走同一個檢查。被藏起來的當作沒有答案，接在它後面的也藏起來；決定別題的一定排在前面；資料庫規定要填的一直都問。條件也會寫出欄位與選項的名稱，所以給沒受邀的人以前由 `rulesFor` 只留下同意過的，給看不到那一欄的同事以前由 `seenOnly` 拿掉。欄位與選項改名、刪除、拆表時跟著換（`renameRules`、`renameAnswers`）。
- 排版（欄寬、順序、合計）調整後直接存；「全部資料」的排版存在 `tabloom.views` 的 `base`。
- 修改紀錄（`server/history.ts`）：每筆資料一年內的修改，加密保存，用讀取者的權限過濾。編號可能先後給兩筆資料用：新增、改編號、復原時，以前那一筆的紀錄移到負的 `table_oid`，讀取時再用 `#starts` 只取現在這一筆開始之後的；新增讀取紀錄的地方也要這樣做。測試在 `test/reuse.test.ts`。
- 回看某一天的樣子（`server/asof.ts`、`PastDialog.tsx`、`history.ts` 的 `since`）：從現在的內容往回走每一步（`rewind`），只讀取。為此，刪除時把整筆內容存進修改紀錄（`Entry.before`）；連到它的欄位跟著變空白或接回來時記成 `link`，不算有人改過，其他讀取紀錄的地方都不列；匯入的編號後來給別筆用時移到 `past`。每一步存的「改完的內容」和下一步的「原本的內容」接不起來，就是中間有沒記到的修改，那一格標成不確定（`unsure`）。看得到整張表的管理者才讀得到以前用過同一個編號的另一筆（負的 `table_oid`）與別人刪除的內容；只看得到一部分的人只算現在看得到的，也不告訴他少了什麼。新增會改資料的路徑時一樣要經過 `history.save`，否則回看會不對；`test/asof.test.ts` 拿每個時間點和當時真正的內容比對。直接寫進資料庫的修改要用觸發程序才補得齊，會在使用者的資料庫裡加東西，還沒有做，要先問使用者。
- 人員欄位（`person`，PostgreSQL 裡是 Email 文字，選項取自成員）與提醒（檢視設定的 `remind`，`countReminders`、`Reminders.tsx`）。篩選多了「幾天內到期」與「是我自己」，今天是哪一天由瀏覽器告訴伺服器。
- 公司帳號登入（`server/oidc.ts`，OpenID Connect，用 `openid-client`）：設定 `OIDC_*` 才啟用，說明在 README。已用 Keycloak 26 跑過完整流程；`test/oidc.test.ts` 用最小的登入服務測試偽造與異常的回應；`ux/sign-in.test.ts` 在自動檢查裡用拋棄式的 Keycloak 與假帳號走完整流程。
- 放在公司的應用程式平台（`server/platform.ts`、`web/src/hosted.ts`，說明在 [platform.md](platform.md)）：設定 `PLATFORM` 才啟用，沒有設定時行為完全不變。畫面的網址因此一律用相對路徑（`api/…`，不是 `/api/…`），給人的連結用 `HOME`；會含有資料內容的瀏覽器儲存一律用 `privateStorage`，不要直接用 `sessionStorage`。`/mcp` 每個參數都要有型別與說明，`test/platform.test.ts` 會檢查。`ux/hosted.test.ts` 用假的平台走一遍。平台的負責人是這次登入的管理員，寫在登入代碼的開頭（`owner.`），不存進 `users.admin`，換人後才收得回來。還沒開放表格給 AI 的人，`list_tables` 回空的清單與開放的方法（`Caller.closed`），不算出錯。自帶的 PostgreSQL 在 `deploy/hosted/`（映像檔 `:hosted-db`），備份與還原由 `server/backup.ts` 呼叫裡面的 `backup.make()`、`backup.restore()`；`node deploy/hosted/test.ts` 用假的平台從頭走到搬移。 映像檔裡拿掉執行時用不到的工具（npm、yarn、gosu），不要在容器裡用它們。
- 避免重複與撞期（`server/rules.ts`、`RulesDialog.tsx`）：唯一索引與排除限制，開啟前先列出現有的衝突，擋下時說出和哪一筆衝突。
- 改名與刪除的入口：表格在 `TableDialogs.tsx`，左邊的「⋯」和「更多」共用；畫面在 `ViewTabs.tsx` 的 `options`。刪掉的畫面按「復原」時用原本的編號重新建立（`createView` 的 `was`），才會回到放它的報告裡；報告會送到頻道時只有管理者能放回來。
- 刪除表格（`server/gone.ts`、`GoneDialog.tsx`）：不是馬上刪，而是換成「已刪除：名稱 編號」，並在 `base` 檢視的 `config.deleted` 記下來；`catalog.ts` 讀結構時當作沒有這張表，所以其他地方不必另外處理。直接用 `tabloom.*` 設定表列出表名的新功能要自己略過它。要連刪除的一起看（重新授權、救回）用 `Catalog.load` 的 `whole`。過 7 天由 `purgeTables` 真的刪除。測試在 `test/gone.test.ts`。
- 查詢的情境：能不能更動共用的檢視、提醒與排版由 `canArrange` 決定，只能看的人只剩搜尋、篩選等；手機最下面一排有首頁、最近的兩張表與「所有表格」。
- 用新的檔案更新（`import.ts` 的 `findSame`）：依一個欄位找出同一筆，只改不一樣的格子，空白與格式不符的格子保留原樣，整批可以復原。「同一筆」的定義在 `sameKey`，貼上資料也用同一個。
- 給其他程式的帳號（`tabloom.accounts`、`roles.ts`、`AccountsDialog.tsx`）：密碼只顯示一次、不保存，可以更換。直接寫入不經過 tabloom，沒有修改紀錄。
- 給 AI 助理與其他系統的唯讀入口（`server/data.ts`、`server/mcp.ts`）：查詢的內容寫在 `data.ts`，MCP（`/mcp`）與 HTTP（`/api/v1`，說明檔是 `openapi.json`）只是兩種接法，新增功能時改一個地方。每把金鑰（`tabloom.keys`）有自己的 PostgreSQL 角色，只有選到的表格有 SELECT，所以看得到什麼由資料庫決定；配對表格要兩邊都選到才開放，新增的表格不會自動開放。金鑰只存雜湊值，每把每分鐘最多 300 次。金鑰代表一個系統而不是提問的人，所以同事的資料列限制不適用於它，畫面上有寫明。條件寫錯時回覆可以用哪些，AI 才能自己改正，不能悄悄忽略。MCP 自己實作、不保存連線狀態，2026-07-28 版與之前的版本（`initialize`）都支援，測試用官方的客戶端連線；對方只支援舊版也能用。另外在臨時站實際連過（2026-12-28）：Python `mcp` 1.8、1.30、2.4，TypeScript SDK 1.10、1.32 與 2.x，FastMCP 2.14、4.2，LangChain、OpenAI Agents、Vercel AI SDK、兩種 Go SDK、`mcp-remote` 與 Inspector；說明檔用 FastMCP、openapi-generator（Java、C#、Python）、openapi-python-client、Postman 轉換器匯入過。給對方看的參數格式只用基本寫法（OpenAPI 3.0、每格一種 type、不用自由取名的物件），收的時候才寬鬆，修改 `queryInput` 時要維持。「連結欄位.對方的欄位」是臨時當成帶出來的欄位（`withLinked`），所以權限與平常相同。每次結果的第一格是 `summary`，用一句話說明查的是什麼、共幾筆、這次列出幾筆，要維持在最前面：助理曾把別題的結果當成這一題的。相差幾天（`days`）與「連結欄位.對方的欄位」一樣，只是這次查詢臨時加的欄位（`temporary`，搜尋文字時不看），所以篩選、分組、平均都直接能用；依複選或連到好幾筆的欄位分組時用 `canSpread` 展開，一筆算進每一組，總筆數另外算；「從來沒有」用 `related`，名稱寫錯會變成每一筆都沒有，所以那裡的條件不管有沒有結果都要檢查。給所有人看的說明檔不能舉真的表格名稱當例子。
- 個人金鑰（`server/assistant.ts`、`MyKeysDialog.tsx`）：每個人替自己的 AI 開的金鑰（`tabloom.member_keys`），開頭是 `tabloom_me_`。不另外建立 PostgreSQL 角色，而是每次都用本人的連線，所以權限變小、停用、離開都馬上生效；重設密碼或停用時，`auth.ts` 的 `#lockOut` 會刪掉他的金鑰；選好的表格由 `Catalog.load` 的 `only` 濾掉其他的，查詢另外放在唯讀的交易。寫入分兩步：先用濾過的結構看懂內容（`readItems`），再用本人完整的結構寫入，所以說明裡可能出現金鑰看不到的名稱，要經過 `plain` 換掉。一小時 `FREE_ROWS` 筆的額度是同一個人所有金鑰合計，在 `reserve` 裡先鎖住成員那一列再計算，超過的整批加密存在 `tabloom.key_changes` 等本人確認；每一筆可以附 `doubt`（哪裡不確定）與 `source`（抄下的原文），數字或日期不在原文裡就退回請 AI 改正（`backed`）；AI 附上整份原文（`original`）時，`unusedLines` 找出同一把金鑰前後半小時內都沒有用到的句子，告訴 AI 也給本人看；有疑問或 `suspicious` 找到的不管幾筆都要確認，畫面先不勾。確認時可以只勾幾筆（`skip`，留成另一批等待）、當場改內容（`edit`）；確認、復原只認登入的本人，金鑰自己不能用。選好的表格存的是編號，搬到外部資料庫時由 `deploy/tabloom` 換掉。只選寬表時，明細表由 `loadTables` 的 `parts` 留下用到的欄位、只能查，和公用金鑰的 `shareCells` 要一致。畫面每 8 秒問一次（`web/src/ai.ts`，沒有金鑰就不問），等確認的顯示在提醒、那張表的上方與「要處理的」，AI 直接改好的會更新開著的表並能復原。沒有刪除、改欄位、改權限的功能，要加之前先問使用者。
- AI 查某段時間改了什麼（`server/changed.ts`、`history.ts` 的 `between`、`trash.ts` 的 `names`，工具是 `list_changes`）：只有個人金鑰能用，看得到的和本人在畫面上的修改紀錄、最近刪除一樣；共用金鑰只看得到現在的內容，要開放先問使用者。只改了看不到的欄位時整筆不提。刪除的：看得到整張表的人知道有幾筆，自己刪的或管理者才知道是哪一筆，只看得到一部分的人連筆數都不說。編號可能被重新使用，刪除或重新新增以前的紀錄不算在現在這一筆上。查不到的（直接寫進資料庫、調整結構、超過一年）一律寫在 `notCovered`。
- AI 查可疑的資料（`server/advice.ts`、`Todo.tsx` 的 `Tip`）：`list_doubts` 用本人的權限跑 `suspects.find`，只含金鑰選好的表格；`suggest_fixes` 只存建議（`tabloom.advice`，加密，30 天後刪除），不改資料，所以不算進筆數的額度，每一項都要本人按。代號沿用可疑項目的 `key`，內容改過就對不上、不再出現。改法一定要寫依據在哪一筆，伺服器會核對：依據裡找不到建議的內容（`unseen`）、寫的是別的編號（`stray`）時畫面會提醒。建議的文字抄了依據的內容，所以本人打開時現查，依據或有錯的那幾筆只要有一筆看不到，整個建議就不給。
- 表格與欄位的說明（`NotesDialog.tsx`、`schema.ts` 的 `saveNotes`）：存成 PostgreSQL 的 COMMENT，直接連線的工具也讀得到。系統目錄所有連得進資料庫的帳號都讀得到，所以說明和表格、欄位的名稱一樣，不能寫機密；從 tabloom 則只看得到自己看得到的表格的說明。會重新建立欄位的功能（改算式、改成連結、拆表）要記得把說明帶過去。
- 範本（`shared/templates.ts`、`server/templates.ts`、`web/src/Templates.tsx`）：一個範本是好幾張表，連同算出來的欄位、規則、檢視與報告在同一個交易裡建立。內容全部是編造的，日期從建立那天算起，提醒和日曆才看得到東西；照片在 `server/samples/`。哪幾筆是範例記在 `base` 檢視的 `config.sample`（同一次建立的 `group` 相同），畫面靠它顯示「看完了，換成自己的」；清掉就是一般的刪除，所以能復原。改過的先問，自己的資料連到的範例留著，免得那一格變空白。加新的範本只要改 `shared/templates.ts`，`test/templates.test.ts` 會檢查每個檢視都建得起來、打開就有東西。
- 範本要示範每一種功能：新增功能時，在最適合的範本加一筆 `tries`（名稱、小圖、在哪個檢視、一句話怎麼試），挑選視窗、首頁和表格上方會自己列出來；小圖畫在 `web/src/Sketch.tsx`。建立的表都以 `SAMPLE_PREFIX`（「範本-」）開頭。範例裡的留言與等同意的修改在表格建好之後才放（`server/app.ts` 的 `talk`）。會送到外面的功能不能放進範本。
- 貼上資料（`PasteView.tsx`、`server/compare.ts`、`shared/match.ts`）：建議放進哪張表，逐筆分出新增、修改、一樣與很像的，寫入時走 `/paste`。空白不蓋掉原本的內容，比對後被別人改過的列會跳過（`expect`）。同一筆的判斷和匯入共用 `sameKey` 與 `KEY_NAME`，另外支援由好幾個欄位組成的唯一規則。沒有 Tab 的文字（LINE、信件、PDF、Markdown、舊系統的報表）由 `shared/plain.ts` 找出清單在哪幾行、怎麼分欄，看不出來時才當成一段文字。目前不用 AI，一段文章拆不出欄位；要不要用 AI、用哪個模型由使用者決定。
- 分組可以分兩層、收合、只看數字（`rows.ts` 的 `listGroups`）：分頁時展開的組占它的筆數，收合的組占一列（`items`）。「只看數字」存在檢視裡，個別展開或收合只影響自己的畫面。
- 每個人看到不同的資料（`server/limits.ts`、`LimitDialog.tsx`、`Filters.tsx`）：用 PostgreSQL 的資料列權限（RLS）。受限制的表格有一條所有人適用的 `tabloom_everyone`，再替每個受限制的角色加一條只會縮小範圍的 `tabloom_rows_…`；最後一個限制移除時，表格恢復原狀。條件也存在 `tabloom.limits`，畫面才顯示得出來。只適用於 tabloom 建立帳號的同事。整張表藏起來（`RowLimit.hidden`）是收回那個角色對表格與相關配對表格的權限；改變權限時 `grant` 會略過藏起來的表格。連到看不到的表格的欄位，`catalog.ts` 直接不列出來；直接連線仍讀得到那一欄的編號，因為權限是整張表一起給的。
- 每一欄看得到、遮住還是看不到（`limits.ts` 的 `showColumns`、`keepColumns`，`server/masks.ts`，`shared/mask.ts`）：設定在 `RowLimit.columns`。看不到與遮住的，資料庫都一樣不給：收回整張表，再用 PostgreSQL 的欄位權限只開放其他欄，不開放刪除。遮住的樣子由 tabloom 用管理者的連線讀原文、產生後才送出，只做給本人自己讀得到的那幾筆。遮住的欄位放在 `Table.masked`，不在 `fields` 裡，所以搜尋、篩選、排序、統計、問問看都當它不存在；新增會列出欄位的地方不必另外擋，要顯示時才去讀 `masked`（前端由 `api.ts` 的 `withMasked` 放回去，類型是 `masked`）。貼上或匯入時收不下的欄位一定要說出來（`TableView.tsx` 的 `notPasted`、`PasteView` 與 `ImportDialog` 的 `covered`）。會動到結構的路徑都由 `keepColumns` 收尾：改名跟著換，新的欄位先藏起來。代表名稱的欄位被藏或遮住時（`Table.unnamed`），連過來的只顯示編號。「看得到全部」要用 `seesAll` 判斷，不要只看 `limit`。
- 一條規則（不能重複、不能重疊、資料庫的 CHECK）同時用到看得到與看不到的欄位時，能修改的人試幾次就猜得出內容，所以 `checkRulesClosed` 會擋下，之後才加規則也會。
- 移除的同事加回來、金鑰拿掉的表格選回來時沿用原本的限制（`server/past.ts`、`tabloom.past_limits`）：用當時每一欄的代號對回現在的名稱，對不上、條件裡的選項或連結名稱改過（`Meta.outdate`）就整張先藏起來。紀錄認的是表格的編號，不是名稱。同事不在時新增的表格與欄位也先藏起來；藏起來的欄位不見了（例如拆到別張表）或移除時連不上資料庫，就全部先藏起來。改名稱或選項的新功能都要呼叫 `outdate`。
- 把欄位改成連結並「把找不到的加到」另一張表時，`previewConnect` 的 `seenBy` 列出誰會因此看到原本看不到的內容（`limits.ts` 的 `newlySeen`）；畫面要先勾選「我知道」，伺服器也會核對名單。`PUT /keys/:id` 沒有提到的表格照原本的，要全部開放得給空的條件。
- 共用金鑰的限制和同事走同一套（`Managed.user` 是 `key:編號`），存在 `tabloom.keys.limits`。
- 欄位權限只用 PostgreSQL 內建的功能，不需要超級使用者或擴充套件；但和資料列權限一樣，每位同事與每把金鑰要有自己的角色，所以連線的帳號要有 `CREATEROLE`。
- 代表名稱的欄位（`labelFieldOf`）和權限（`server/deciding.ts`）：用連結當條件時，規則看的是設定當時的那一欄。調整結構會讓代表的欄位換成另一欄時，`keepDeciding` 會擋下。
- 能建立新表的同事（權限 `create`）：他的角色在資料庫裡和「可以改」一樣，不擁有表格也不能建立，否則他可以在表格上放觸發程序，讓管理者寫入時用管理者的權限執行。結構的修改一律經過 `app.ts` 的 `alter`／`create`：先用他看得到的結構檢查（`own`），再用管理者的連線執行。新增會動到結構的 API 時也要走這裡。誰能調整哪張表記在 `tabloom.managers`，連同表格編號。`databases.ts` 的 `#reclaim` 在啟動後第一次使用時，把較早版本由同事擁有的表格收回並清掉會自動執行的內容。
- 自動計算（`server/formulas.ts`、`FormulaEditor.tsx`）：PostgreSQL 的產生欄位，算式另外存在 `tabloom.fields`（kind 是 `formula`）才能顯示與修改。由前往後逐步計算。產生欄位不能用另一個產生欄位，所以用到算出來的欄位時把它的算式展開（`toSql`）；PostgreSQL 16 不能直接改算式，所以修改時連同用到它的算式一起重新建立，並記下原本的欄位順序。「相差幾天」的步驟有 `untilToday`（時區）時，那一天空白就算到今天，也是讀取時才算（`isDaily`）。步驟的 `unit` 是月或年：加減幾個月停在月底，「到」是滿幾個月、滿幾年。
- 算式的 `needAll`：有一格空白就不算。相減用到「實盤、實際、抄表」這種欄位時預設打開（`names.ts` 的 `MEASURED`、`gapOf`）。以前存的算式沒有這個設定，空白照樣當成 0。
- 算式還有五種寫法（`shared/types.ts` 的 `Formula`，畫面在 `FormulaEditor.tsx` 的 `Shares`、`Grades`、`Runs`）：`percent` 是只算這一欄的百分之幾；`bands` 把數字分成等級，結果是選項固定的單選，可以用挑的篩選；`running` 照日期一筆一筆累加，產生欄位看不到別筆，所以一律讀取時才算（`rows.ts` 的 `liveFormula`，全部只算一次再用編號查）。有 `running` 的表沒有另外排序時照那個日期排，合計選「加總」時顯示的是最後一筆。
- 照比例分攤（`Formula.share`）和 `running` 一樣要看別筆才算得出來，所以讀取時才算，分母是整張表；四捨五入差的那一點算在數字最大的那一筆，加起來一定等於總數。只看得到部分資料的人算不出整張表的分母，那一欄顯示空白。
- 照順序編號（`lots.ts`、`BulkDialog.tsx`）：桌次、組別、梯次這種「每幾筆一號」是填進去的內容，不是算式，所以有人取消要再編一次；可以先把同部門的排在一起。編完接著看每組各幾份的小表是 `CrossDialog.tsx`。
- 登記繳清（`names.ts` 的 `owing`、`settledBy`）：算出「還要補多少」的算式最後一步減掉的那一欄就是已繳，按一下把差的補進去。存之前一定重讀那一筆（`TableView.tsx` 的 `payOff`、`changeChosen`）：畫面上的「還差多少」存好以前是舊的，照著加會多記一次錢；和按下時看到的不一樣就不記，請他再確認。`Formula.text` 的 `over` 是那一欄大於 0 才寫，繳清的人不會有催繳。
- 提示列上的按鈕晚一點才按，那時欄位可能剛加好；要用 `gainNow.current`，不要用當下的 `gain`，否則新欄位會被當成不存在。
- 組成一段文字（`Formula.text`，畫面是 `FormulaEditor.tsx` 的 `TextEditor`）：存成一段一段的 `parts`，畫面上寫成【欄位】，欄位改名時只換 `field`。一律讀取時才組，日期、數字照畫面上的寫法；`needAll` 是用到的欄位有空白就整段不寫，免得送出少了名字的通知。
- 不管哪一年的月份（`types.ts` 的 `ANNUALS`、`annualMonth`）：是 `during` 的另一種值，例如「這個月（每年）」，找壽星和週年用。同一欄排序時改成照幾月幾號排（`rows.ts` 的 `sorted`）。
- 還剩幾個名額（`amount.ts` 的 `seatsIn`、`ROOM_NAME`、`isRoom`）：是「名額」減掉統計的筆數，兩欄一起加。欄位名稱在問「還剩」時才這樣建議，也可以改成只數有幾筆。
- 直接貼在表格上時，第一列剛好都是欄位名稱就當成標題；順序不一樣的帶到貼上的畫面，照名稱對。
- 貼上時，名稱帶「實際、實盤、盤點」的不會自動對到帳面、預算這種欄位（`match.ts` 的 `ACTUAL`），否則原本的數字會被蓋掉。
- 表格裡改完不馬上重排：打字、貼上、清除、往下填與復原都留在原位只換內容（`TableView.tsx` 的 `settle`、`recount`），多了、少了或換了分組才重新讀取；`Grid.tsx` 選到的格子跟著那一筆的代號走，那一筆不在畫面上了就放開。
- 時間軸沒有結束日時（`Timeline.tsx` 的 `addEnd`）：按一下就加上「結束日」欄位並選好；從空白拖出好幾天、或直接拉長一天的橫條時，先在卡片上問（`BarCard` 的 `more`），按了才改結構。
- 新增畫面的選單（`ViewMenu.tsx`、`fits.ts`）：`fitOf` 算出每種畫面用到與還差的欄位，`picksOf` 列出「還沒還的」「該還了」；只看欄位，不讀資料。新增一種檢視時在 `fitOf` 補上它需要什麼。怎樣算還沒做完由 `openOnly` 決定，提醒的視窗也用它：打勾、狀態，或做完那天才填的日期（空白就是還沒）；提醒看的那個日期不能又當成做完的日子。`NewViewDialog` 先選好的日期和選單標的一樣，都來自 `startOf`、`endOf`。
- 先看到的畫面：檢視設定的 `first`，一張表只有一個。每個人看過一次就記在他的帳號（`place.ts` 的 `useLastViews`），之後停在自己上次看的地方。
- 寬螢幕：表格把右邊多的寬度分給各欄（`Grid.tsx` 的 `shareOut`，最多兩倍、長的說明三倍；手動調過的不動，拖曳時其他欄不變），圖表、對照表、看板用滿寬度；一行一行讀的畫面（首頁、要處理的、找所有表格、問問看）放中間，寬度是 `style.css` 的 `--page`，首頁在 1500 以上分成左右兩欄。`ux/looks.test.ts` 另外用 2560 寬走一遍，內容偏左就失敗（`lopsided`）。
- 寬螢幕的字（`theme.ts`）：視窗 2200 以上時全部放大 1.15 倍。
- 表格最左邊那一欄（`Grid.tsx` 的 `LEAD`，和 `style.css` 的 `scroll-padding` 要一樣）：平常是編號，滑過或選到那一列才換成「打開」；編號疊在按鈕上，所以要 `pointer-events: none`。
- 「這張表還能幫你」（`TableView.tsx` 的 `offers`）：電腦放在最下面那一列的右邊，手機放在卡片後面，都不擠開資料。黑色訊息因此往上移，右邊開著一筆資料時留在表格那一邊，才不會蓋住按鈕。
- 圖表的設定收在「調整」（`Chart.tsx` 的 `data-folded`），改過、不是預設的留在外面（`data-set`）。手機的看板一次只看一欄，上面那排標出現在是哪一欄。
- 匯入比對（`MergeList.tsx`）：只改到一兩個短欄位時每一欄對齊，和原本差很多的那筆整列標底色。
- 欄寬（`Grid.tsx` 的 `tightOf`）：只差一點就放得下時才收窄，手動調過的不動；「＋ 新增欄位」固定在右邊，放不下時縮成「＋」，才不會蓋住最後一欄。
- 算式用到帶出來或統計的欄位（例如數量 × 單價）時沒有資料庫欄位，讀取時由 `valueExpr` 現算（`Field.live`）。`near` 只用到帶出來的，統計可以再加總它；`far` 用到統計的結果，也可以再被統計，繞圈由 `chain.ts` 擋下。`catalog.ts` 依「帶出 → near → 統計 → far」的順序補上，再排回原本的位置。「算出金額」的建議在 `web/src/amount.ts`。
- 接著編的號碼（`web/src/serial.ts`、`server/serial.ts`）：畫面先猜下一號，每一種（例如部門）開頭都不同時分開編（`groupedOf`，`Change.number` 是一份清單），寫入時由伺服器排隊決定，被用掉就從最後一號接著編。
- 帶出連結對象的內容（`lookup`）：只存在設定資料庫，查詢時由 `rows.ts` 的 `valueExpr` 現查對方，所以看不看得到由對方表格的權限決定。寫 SQL 時不要直接用 `r.欄位`，要用 `valueExpr`。同名的檢查在 `checkFree`，因為 PostgreSQL 不知道有這個欄位。
- 統計連過來的資料（`rollup`，`schema.ts` 的 `saveRollup`）：也只存在設定資料庫，用 `valueExpr` 現查，只算得到讀的人看得到的資料。內容在別張表的欄位（帶出、統計）用 `isBorrowed` 辨認，兩種可以互相疊用：`valueExpr` 一層一層往下組子查詢（別名 `k`、`m` 輪流用），`server/chain.ts` 的 `checkNoLoop` 擋下繞圈與超過 8 層；別張表還在用的帶出、統計欄位不能刪（`checkNotShown`）。看不到中間那一層的人，上面的欄位整個不出現。
- 工具列（`Toolbar.tsx`）：電腦上沒在用的上色、提醒、下載、列印收進一顆按鈕，名稱直接寫在按鈕上；正在用的上色與提醒、復原留在外面。教學用 `[data-guide~=…]` 找按鈕。選單分組用 `MenuGroup`，選檔案用 `FilePick`（`ui.tsx`）。
- 表格有沒有改過（`fresh.ts`）：會帶出哪些表是記起來的，改了結構要用 `touch(db, true)` 一起丟掉，剛建立的表也要馬上讀到；不然十秒後才讀到，會把自己做的說成「有新的內容」。
- 手機上名稱夠短的表格，標題放進最上面那一排（`TableView.tsx` 的 `nameWidth`、`data-short`）；名稱長的仍然自己一排。完成訊息的位置跟著避開分頁。
- 新的樣式名稱先搜尋 `style.css` 有沒有人用，撞名不會讓測試失敗。
- 連到多筆（kind 是 `links`，`schema.ts` 的 `addLinks`）：配對存在使用者資料庫裡標準的配對表格（兩個外鍵），名稱記在 `tabloom.fields`，`catalog.ts` 讀到後就不把它列成一般表格。編號與名稱在前後端之間用換行隔開，順序由 `sortIds` 固定，比對與復原才不會出錯。刪除時 `trash.ts` 會連配對一起保留。看不到的連結不會被別人的修改刪掉（`saveLinks`）。配對表格也有資料列權限，兩邊都看得到才看得到那一對（`limits.ts` 的 `limitPairing`），設定限制與新增欄位時都會更新。挑一筆改成挑好幾筆在 `linkToMany`，改回去在 `linkToOne`，還有挑了好幾個的就拒絕並列出來；都會換成新的欄位，原本那一欄的編號記在 `was`，之前刪除的資料與修改紀錄才接得回來。
- 跨表畫面（檢視的 kind 是 `across`，設定在 `config.across`；`shared/across.ts`、`server/across.ts`，畫面是 `Across.tsx`、`AcrossFields.tsx`）：只存怎麼走、挑哪幾欄，內容每次用讀的人自己的連線現讀，所以中間哪一筆看不到，後面就接不上。一列只沿著一條路展開，其他會變成好幾筆的只能統計。合計與統計一律先 `distinct` 出是哪幾筆再算，不要改成直接在接好的列上加總，否則同一筆會重複算。讀檢視時 `seenAcross` 拿掉這個人看不到的部分，存的時候 `keepUnseenAcross` 把他看不到的放回去；伺服器遇到走不通的設定一律回同一句話，不說是哪一欄。條件、排序與分組的 `field` 是欄位的代號，不是名稱。`test/across.test.ts` 用隨機的設定和逐筆走過的答案比對。每張表十萬筆時，走到第七層並加總約 1 秒。
- 拆成另一張表（`server/split.ts`、`SplitDialog.tsx`）：新表是一般的表格，原本的表改成外鍵，搬走的欄位用 `lookup` 帶回來並沿用原名，所以檢視都還能用。連結放在新表的名稱欄位上（`labelFieldOf`），不一定是使用者選的那一欄。`checkMovable` 先擋下會壞掉的：算式、規則、看板、別張表的帶出與統計、資料庫的限制條件，以及有人只看得到部分資料（否則新表會露出其他列）。新表的權限由 `sameAccess` 照抄原本的表，所以不必放 `Audience`。拆開後清掉瀏覽器裡的復原紀錄（`forgetFor`），只留「整次復原」一步：內容不一致的由 `Clashes.tsx` 逐一挑，會變的格子連同欄位設定與表單一起交給瀏覽器保管（`SplitBack`），`undoSplit` 收回新表並寫回來；新表加了別的內容就不收，超過兩萬格不提供。
- 把打字的欄位改成連結（`server/connect.ts`、`FieldDialog.tsx` 的 `Matched`）：用對方的名稱欄位（`labelField`）對應，同名的不猜。換成新的一欄而不是原地改型別，否則以前的修改紀錄會把文字當成編號。同事調整自己的表時，由管理者的帳號執行，所以 `app.ts` 先確認他看得到對方全部的資料。
- 改成用挑的時對不到的（`FieldDialog.tsx` 的 `Matched`）：很像的由 `similarFinder` 猜，剛好一筆才建議；「先存好挑過的」只是把打的字改成名單上的寫法（`onTidied`），欄位還沒變，可以復原。
- 一格寫了好幾個名稱（`connect.ts` 的 `SEPARATOR`、`many`）：拆開後各自對應，建立配對表格（`addLinks`）；不在清單的篩選條件由 `keepLinkFilters` 移除。
- 改回自己打字（`disconnectField`）：把對方的名稱與帶出來的內容寫成真的欄位，對方那張表不動。回傳的 `LinkBack` 記著每一筆原本挑了誰，按「復原」時由 `reconnectField` 接回去，會弄丟內容就擋下。有人看不到對方全部資料時不能改，否則會露出內容。拆成另一張表的反悔也走這裡。
- 照寬表填寫（`shared/spread.ts`、`server/spread.ts`、`SpreadDialog.tsx`）：「1月、2月…」改存成明細表的列（`unique(連結, 月份)`，月份是每月 1 日的日期），原本的欄位變成 `Field.cell`，只存在設定資料庫。`isBorrowed` 對它是真的，但可以修改；讀用 `valueExpr`，寫只走 `rows.ts` 的 `saveCells`：空白就刪掉那一筆（有別的資料連著時只清空），0 照樣存。剛好等於各月加總的欄位改成 `rollup`。`key` 是原本欄位的編號，修改紀錄與最近刪除靠它對上。在寬表改的只記在寬表那一列，明細表的一筆讀紀錄時再到寬表把那一格的找出來（`history.ts` 的 `#wide`）。
- 明細表的權限跟著寬表（`limits.ts` 的 `limitDetails`）：看不到的列有另一條規則（`tabloom_cells_`），整張藏起來時一起收回，重新開放時一起還回去。金鑰只選寬表時，明細只開放用到的欄位（`roles.ts` 的 `shareCells`）。明細表不能另外限制，也不能再攤開。
- 名稱改了，條件跟著改（`server/follow.ts`）：篩選、提醒、上色與權限的條件存的是名稱，所以選項改名、名單上的名稱改了、把幾種寫法併成一種（`Change.same`）之後都要一起換。併進原本就有的名稱時，條件兩個都留著，復原後才找得到。改名前後，受限的同事看到的必須是同一批，會變的由 `guardNames` 在提交前擋下；新增會改資料的路徑時，要呼叫 `writeLogged`，或把 `guard` 交給 `applyChange`。條件裡的內容真的不在了，由 `gone.ts` 說明。
- 建表時的引導（`Advice.tsx`）：欄位名稱對應到哪張表由 `tableNamed` 決定，只是像的由 `tableLike` 找，`GET /hint`（`hintFor`）看別張表同樣的欄位對得上才預選；打字的欄位改成用挑的時，`namesIn` 算出每張表對得上幾個。「先不要」記在 `tabloom.prefs`（`prefs.ts`，每個人自己的習慣都放這裡）；匯入後的問題來自 `GET /tables/:table/advice`（`suggestConnect`、`suggestSplits`），`TableView.tsx` 一次只問第一個還沒回答的。從問題打開 `SplitDialog` 時（`start`）先給看結果，設定收起來。
- 匯入與貼上時補名單（`import.ts` 的 `findNewNames`、`addNewNames`，畫面是 `Advice.tsx` 的 `NewNamesNote`）：連結的名稱由 `lookUp` 對應，不分大小寫，同名有好幾筆時不猜。能不能只用名稱新增由 `canAddName` 決定。加進別張表的編號放在結果的 `linked`，記到那張表的復原紀錄。直接貼在表格上時，`changes.ts` 先查出名單裡沒有的，其他格照樣貼上；`Grid.tsx` 的 `unplaced` 標出沒貼上的格子，訊息上的按鈕把名稱加進去再填回，中途自己填過的不蓋掉。
- 訊息旁邊接著可以做的事（`TableView.tsx` 的 `Next`）：連結或按一下就完成的動作，例如改成用挑的之後在對方那張表加上統計（`countIn`）。
- 當場新增（`ValueInput.tsx` 的 `LinkedTables`）：等這次打的字找完才出現，免得重複加；只看得到對方部分資料的人不能用。對方還有必填的欄位時打開 `NewLinked.tsx`，它放在格子或表單裡面，所以按鍵、點擊與失去焦點都要擋住不往外傳。存之前再查一次有沒有同名的。
- 相關的資料（`RecordPanel.tsx`）：替這一筆新增別張表的資料時，在同一個位置打開另一個 `RecordPanel`，連結先填好；記在那張表的復原紀錄（`recordFor`）。有還沒存的修改時，連結開在新的分頁。
- 關係圖（`Relations.tsx`、拖曳與縮放在 `RelationDiagram.tsx`、排列在 `diagram.ts`，自己排的位置用表格的編號記在 `tabloom.prefs`，從資料庫名稱旁的「⋯」打開）：只用已經讀到的結構，看不到的表格與連結不會出現。建議來自 `suggestSplits`，每張表只看前一萬筆。
  - 被挑的表放左邊（或上面），箭頭一律指向被挑的，表名下面那一行（`LinkedRow`）也一樣。很深時改成由上往下排（`arrange` 的 `room`），列出欄位時不換方向。同兩張表用好幾欄連只畫一條線（`Line`），下面的清單仍逐欄列出。
- 刪除連著的資料：`TableView.tsx` 的 `askRemove` 先問 `/attached/read`（`rows.ts` 的 `attachedTo`），有連著的才打開 `RemoveDialog.tsx`。一起刪走 `Change.also`，和原本那一筆在同一個交易；`applyChange` 會確認勾的那幾筆現在還連著，改連到別筆的就整批不刪。先保留被連的那一筆、再刪連過來的（`trash.remove` 的 `between`），分開救回時先救哪一邊都接得回來。兩張表都要能復原（`restorable`）才讓人一起刪，所以有看不到的資料連著時不能用。刪除要先經過同意的表不能一起刪。測試在 `test/together.test.ts`。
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
- 貼上沒有標題的清單（`match.ts` 的 `matchFields`）：先看內容的樣子（手機、市話、編號、人名、年份）和表裡現在的內容像不像，只有一個欄位說得通才放；再照表格的順序對兩旁的。兩個日期、兩個人名分不出來時留空，讓使用者選。
- 欄位名稱是不是同一件事（`shared/meaning.ts`）：把名稱拆成幾個意思再比，「進價(元)」就是「進貨價」，「金額」不是「單價」。遇到沒對上的說法加進 `WORDS`；多了就變成另一件事的字放在 `APART`。寧可沒對上，也不要放錯。
- 只寫「3/5」的日期（`shared/years.ts`）：整份放在一起看，星期幾對得上的、標題寫的、離今天最近的依序決定，補了哪一年一定要說。匯入、貼上、直接貼在表格上、文字改成日期都用它；生日不補。
- CSV 有幾列多一格或少一格（`shared/mend.ts`）：看內容放回像的欄位並寫進 `notes`，貼上 PDF 少一格也用同一套。「64,000」沒加引號的先由 `joinThousands` 接回來：以欄位名稱那一列的格數為準，所以每一筆都多一格也看得出來。
- 對到的那一筆像不像同一筆（`shared/identity.ts`）：`unlike` 看同名的人電話與 Email 是不是都不同、同編號的名稱是不是連一個字都不同；像別人的先問，匯入時預設不更新（`merge.doubts`）。店家搬家或換窗口時電話和地址會一起換，所以只有看起來是人的才這樣判斷。`addZeros` 依表裡編號的長度補回 Excel 去掉的 0。編號或 Email 對不到、表裡卻有同名的，`findNamed` 也會提醒。
- 放進既有的表以前（`match.ts` 的 `fillIn`，匯入、貼上、直接貼在表格上共用）：補年份與編號的 0，日和月整欄一起看，並用 `tidy.ts` 的 `losses` 說出不會存的單位與時間、猜的日期與負數。
- 沒寫年份的日期（`shared/years.ts`）：購入、借出這種已經發生的（`isPast`），不會補成以後。
- 日期時間（`ValueInput.tsx` 的 `parseDateTime`）：直接打字，一律 24 小時制，也看得懂「12/1 下午3點」。
- 還能幫你（`gains.ts` 的 `gainsOf`）：依欄位列出還沒用過的好處，顯示在表格上方、欄位的選單，以及剛新增欄位時的訊息；`KIND_GIVES` 是新增欄位時的說明。新增檢視或功能時在這裡加一項。關掉後記在那個瀏覽器。
- 送出 tabloom 的訊息一律走 `server/deliver.ts` 的 `Sender`（Teams 與 email 共用一種 `Message`，都是純文字，附重試），要送別的東西時沿用它，不要另外呼叫 `fetch` 或郵件套件。Teams 的頻道存在 `tabloom.channels`，網址加密、只接受 Microsoft 的網域，存之前先送一則確定收得到。email 用 `nodemailer`，伺服器由 `MAIL_*` 設定，沒有設定時 `Sender.mails` 是 false。
- 定時送出報告（`server/deliveries.ts`、`digest.ts`、`DeliveryDialog.tsx`）：每份報告（`view_id`）或每週整理（空的）最多一個設定，只有管理者能設定。頻道的內容用管理者的權限產生，所以會送到頻道的報告與裡面用到的檢視，別人不能改內容、名稱、說明與排序（`toChannel`）；管理者帳號停用時頻道先不送，成員移出時也從收件名單拿掉；新增會影響報告數字的檢視設定時，要加進 `app.ts` 的 `reported`。email 只寄給成員，每個人用自己的權限各自產生、各寄一封。`sent_on` 是最近一次輪到的日期，停機錯過的補送一次，並以那一天當作今天。畫面與摘要共用 `shared/report.ts` 的標題與說法，改報告的算法時兩邊都要改。測試用假的郵件伺服器 `ux/smtp.ts`。
- 送到 Teams（`server/teams.ts`、`TeamsDialog.tsx`）：每分鐘看一次哪些提醒輪到了，用管理者的帳號查詢，送到 Teams「工作流程」給的網址。頻道裡的人不一定有權限，所以只有管理者能設定；設定後，別人也不能改那個檢視的條件。網址加密保存，只接受 Microsoft 的網域。伺服器要能連到外部網路。還沒用真的 Teams 試過。
- 做完排下一次（`next.ts`、`NextDialog.tsx`）：只看欄位名稱與內容，沒有另外的設定。`repeating` 找出下次、上次與週期的欄位；`gapOf` 先讀週期，再看上次與下次差多久；到期日這類續約的從原本的日期接下去。寫入走 `history.apply`。
- 自動化（`server/automate.ts`、`AutomationDialog.tsx`，測試在 `test/automate.test.ts`）：某一筆從不符合**變成**符合條件時，通知同事、在另一張表新增一筆，或通知其他系統。在修改提交之後才做（`app.ts` 的 `automate`；新增會寫入資料的路由時，要在 `applyChange` 或 `history.save` 之後呼叫），做不成只記在那個自動化上，不影響剛才的修改。比較前後時用修改紀錄裡原本的內容重算條件，兩邊都在 SQL 裡算。一律用設定的人自己的連線，他離開或不再看得到全部資料就停下來；別人再儲存一次就換成他的權限。
  - 新增要先經過同意的表：設定的人或改資料的人有一位不能直接新增，就先送給負責人（`#asker`），用改資料的人的名義送，設定的人才能同意；同意後 `automation_runs` 裡的 `ask:編號` 換成新增的那一筆。等著同意的修改不會觸發，同意寫入後由 `carryOut` 呼叫 `automate`。停用期間 webhook 留著不送（`READY`）。
  - 不會停不下來：自動新增的可以再觸發別的，但同一串裡每個自動化只做一次，另外有筆數上限（`MOST_*`）。改回去又改一次時，上次新增的還在、也沒有人改過，就不再新增（`tabloom.automation_runs`）。
  - 不外洩：儲存時用 `whoSees` 找出誰會因此看到更多（連結的名稱、算式用到的欄位與條件都算，只要看得到新增到的那張表），管理者同意後才存（`seenBy`），執行前再核對一次；通知（`tabloom.notices`）只存是哪一筆，用收到的人的權限現讀；看不到條件欄位或新增到哪張表的人，訊息裡不提。
  - 表格、欄位與選項改名時跟著改（`meta.ts` 的 `#eachAutomation`），刪除時停下來並寫原因，不會少一個條件繼續做。
  - 之後的簽核可以沿用觸發、通知與新增；這裡沒有替它決定流程。
- 通知其他系統（webhook，`server/hooks.ts`）：只有管理者能設定網址與送出的欄位，執行時也要還是管理者。簽章照 Standard Webhooks；內容加密排進 `tabloom.hook_sends`，送到就清掉，沒送到的留 30 天可以重送（同一個 `webhook-id`）。防止被用來探測內網：沒寫在 `WEBHOOK_HOSTS` 的只能是公開的 https（443），連線當下才查位址並檢查，不跟著轉址，也不顯示對方回了什麼。
- 和同一筆的另一欄比（`Filter.than`）：`comparable` 決定能比哪些欄位，伺服器（`filterSql`）與畫面（`look.ts` 的 `matches`）結果要一樣，`test/look.test.ts` 會核對。欄位改名、刪除時由 `meta.ts` 的 `uses` 一起處理。每個人看得到哪些資料的條件不能這樣比。「問問看」的 `than` 多一個 `link`，只用來查詢。
- 還剩多少（`names.ts` 的 `usualRollup`、`FLOOR`、`isInOut`）：有「安全存量」這類欄位的表，統計時預設加總數量；還沒連起來的表由 `FieldDialog.tsx` 的 `joinable` 找出來，新增欄位時一起連好。
- 一次改一批（`BulkDialog.tsx`、`adjust.ts`）：都改成一樣，或照各自原本的數字、日期加減；用整數計算，四捨五入和 Excel 相同。勾選在 `TableView.tsx` 的 `far` 記著別頁的資料，換搜尋或篩選就清掉。改掉的正是臨時篩選的內容時，條件換成「剛改的這幾筆」（主鍵的 `oneOf`，只有主鍵可以這樣用），勾選也留著，才不會剩一張空表；存好的畫面不動。加減和改成一樣可以一起做，也能順手新增一欄做記號。
- 一格寫了兩件事（`parts.ts`、`PartDialog.tsx`）：`waysFor` 從內容猜怎麼拆（括號、斜線、空白），拆不開的整個留在第一段並先列出來。只在畫面上拆，寫入走一般的新增欄位與 `history.apply`，所以可以復原。
- 會議紀錄（`shared/minutes.ts`）：大部分的行都寫了人和期限才算，在 `plain.ts` 的 `readText` 裡比一般的分欄先試。
- 稱呼一筆資料（`format.ts` 的 `rowTitle`、`titleField`）：只有備註是文字的表（值班表）改用挑的那一欄加日期。
- 換成別人（`HandOver.tsx`）：從「找所有表格」或篩選裡打開；只有一張表時可以設從哪一天起。
- 統計只算某一種（`Rollup.only`）：條件由 `rows.ts` 的 `rollupWhere` 組成；欄位或選項改名時在 `schema.ts` 跟著改。
- 同名的手打欄位（`connect.ts` 的 `twins`）：改成用挑的時，不一樣的另外留成「（原本填的）」，一樣的才刪掉。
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
- 換人管理（`databases.ts` 的 `handOver`，使用者決定，2026-12-29）：原本的連線改用新管理者的編號重新加密存放，密碼不會送到畫面；他以前的限制與 tabloom 替他建的帳號一併刪掉。原管理者換成新建的「可以改」帳號；資料庫帳號沒有 CREATEROLE 時，他要自己輸入帳號。還沒開啟邀請的人不能接手。密碼本身沒有換，所以做完會提醒請資料庫管理者換掉。
- 這筆有錯（`tabloom.reports`、`server/reports.ts`、`Reports.tsx`）：只存哪一筆與他寫的話，資料每次用查詢的人的權限現讀。只有 `canKeep` 的人看得到大家說的、能結案；說的人看得到自己那幾件，處理好後留兩週。看不到那一筆的人送出與結案都回 404。
- 留言與提到同事（`tabloom.comments`、`tabloom.comment_readers`、`server/comments.ts`、`Comments.tsx`）：內容加密。留言是自由寫的，可能抄了某一欄的內容，所以看得到那一筆還不夠：`shown` 記下寫的人當時看得到哪幾欄（遮住或只看得到一部分的也算），讀的人每一欄都要看得到完整的內容（`whole`：連過去、帶出來、統計與算式連它依據的一起看）才讀得到；寫的人確認過沒有寫到，才能另外開放給某一個人（`cleared`）。只看設定，不比對現在的內容，否則改掉連結或清空那一格就讀得到以前的留言。欄位用代號認（`keysOf`，連同它依據的別張表的欄位，要和 `whole` 一致），刪除後只有寫的時候就沒有任何限制的人（`free`）讀得到。看不到的留言不列，也不說有幾則。留言跟著那一筆走：`history.save` 與 `saveImport` 會呼叫 `followRows`，改編號時跟著換、刪除時記下時間、復原時接回來，編號給了別筆就永遠收起來（`gone`）；新增會改資料的路徑時一樣要經過 `history.save`。一筆從看不到變成看得到時，以前的留言也跟著看得到，和修改紀錄一樣。提到我的只出現在左邊的「提醒」，打開看過就消失，不另外送 Teams，避免變成兩套通知。自動通知（`tabloom.notices`）也在同一份提醒裡（`useDuties`），首頁列的也是它。透過群組使用的人共用一個角色，`people` 每個群組只問其中一位；他們不算在 `free` 裡，欄位刪除後就讀不到以前的留言。停用之後讀得到，不能再加、再刪。測試在 `test/comments.test.ts`。
- 修改要先經過同意（`tabloom.gates`、`tabloom.proposals`、`server/gates.ts`、`server/proposals.ts`、`Gate.tsx`）：
  - 等同意的圖片與附件：送出時記下圖片與附件欄位裡的代號（`refs`），同意時只寫得進這些（`checkAsked`）。要同意的人先打得開：畫面用 `At` 的 `asked` 說是哪一件，伺服器由 `showing` 確認。
  - 真正擋下的是資料庫。`syncGates` 在有設定的表上放觸發程序 `tabloom_gate`，看登入的角色（`session_user`）決定放不放行，擋下時的代號是 `TB001`；擁有資料表的角色與可以同意的人放行。成員、權限、表格或欄位變動之後都要再同步一次（`keeping`、`share`、限制存檔）。連到好幾筆的配對表與攤開的明細表跟著原本那張表一起擋；有任何一欄要同意，刪除與編號就一定要同意，不然刪掉再新增就繞過了。
  - 伺服器先把要同意的格子挑出來（`cat.held`）：是陣列時收下來送出，其他格子照常寫入；是 null 時整個動作不做，並請對方直接在表格上改。新的寫入路徑預設是 null，要支援送出才設成陣列。送出前用管理者的連線試寫一次再還原（`rehearse`），漏填、重複這類問題馬上說得出來。
  - 要改成什麼加密存著，只有送的人和可以同意的人讀得到；其他人只知道哪一格在等。同意時用同意的人的帳號寫入，修改紀錄寫送的人，`via` 是「同意的人的 email 同意」（`AGREED`）。送出後那一格又被改過，一起同意時不動，要個別看過現在的內容（`seen`）才蓋掉。自己送的不能自己同意。
  - 透過群組使用的人共用一個 PostgreSQL 角色，資料庫分不出是誰：所以他們不能同意，要同意的人先個別邀請；要先問的對象選的是整個群組（`only` 裡寫 `team:編號`），以前選了一個人、後來他改成透過群組使用時，整個群組都要先問。誰要先問在 `readGates` 一起算好（`held`），`catalog.ts` 每次請求照它判斷，觸發程序在名單變動時（`databases.sync`）才重新設定。
  - 畫面上每個動作原本說「改好了」的訊息，由 `PROPOSED` 事件統一換成「已送出」（`TableView.tsx` 的 `say`），新增要同意時 `api.insert` 回傳的 `id` 是 null。
- 填過的表單（`FormView.tsx` 的 `FilledForms`）：只在瀏覽器記名稱與連結，依 email 分開，不記填了什麼。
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
- 問問看接上模型時（`ask.ts`）：`settle` 用提問者的權限確認名稱存在，寫法不同就換掉，找不到就說出來；`rules` 同時讀一次，結果不同時放進 `other`，畫面列出另一種讀法。兩邊相同時幾乎沒有答錯，這是把「自信地答錯」壓低的主要方法，不要拿掉。模型的錯誤只記狀態與代碼，不能記問題的內容。 模型寫反表格與連結、漏寫 `link` 時由 `checkModel` 補回來；模型說沒看懂、而規則整句看懂換單位或和已下單比時，用規則的。備註裡沒有人寫過的詞算沒有記錄，不列成 0 筆。
- 問問看裡的花、用、賣、剩（`askRules.ts` 的 `readSpent`、`readSold`、`readVerbs`）：動詞決定要看哪個數字，答案沒有用到那個數字時一定放進 `unsure`。沒看懂的由 `restate` 換成表格上的說法再讀一次，讀得完整才採用，所以不影響原本答得出來的；新的說法優先加在這裡。欄位名稱裡剛好有某個選項時（「現行主板」裡的「主板」），由 `outsideNames` 擋下，不當成條件。「用了幾趴」是 `per` 加上 `unit: '%'`，「平均一個月多少」是 `each`（除以有填的月數）。
- 問問看裡的生日（`ask.ts` 的 `yearly`）不管哪一年，換成「這個月（每年）」這種條件，規則和模型都會經過；只能照月份找，問某一天或某個星期時列出那個月的，並把那段話放進 `unsure`。「下星期要還的」（`askRules.ts` 的 `owed`）只看應該還、繳的那天，沒有這種欄位就說沒看懂。
- 系統導讀（步驟在 `chapters.ts`，走的方式在 `Tour.tsx`，由 `App.tsx` 的 `startTour`、`tourVisit`、`endTour` 帶著走）：共十章，章節名稱在 `shared/tour.ts`。第一次進來自動帶第一章，之後從「怎麼用」最上面接著看或挑一章；沒有權限的章節與步驟不列。走完的章節記在 `users.display` 的 `toured`（代號陣列，空的是跳過），跟著帳號。從連結來看某一筆或某個畫面的人先不打擾，回到首頁才帶。
- 動手練習（關卡在 `shared/practice.ts`，假資料與判斷在 `server/practice.ts`，畫面是 `Practice.tsx`）：導讀只帶人看，練習讓人真的動手，兩個入口的說法要分得出來。九關由淺入深，第九關從三個情境抽一個。有沒有做對由伺服器看資料判斷（`TESTS`），用什麼方法做到都算；過了的步驟不會退回。練習的表名稱以「練習-」開頭，記在 `base` 檢視的 `config.sample.practice`，`catalog.ts` 的 `forMe` 只給本人看；清掉、換一關或 30 天沒接著練就刪除（`purgePractice`）。進度存在 `users.display.practice`，沒有動設定資料庫的結構。步驟不寫長句子：`way` 畫成一串按鈕，`nextMove.ts` 找出現在該按哪裡並圈起來，所以按鈕改名時 `way` 也要跟著改，`ux/practice.test.ts` 只按圈起來的地方走完每一關，對不上就會失敗。
  - 每一步寫要去哪裡（`go`）、依序按哪些（`open`）、圈哪裡（`at`），會真的打開那個畫面。**`open` 只能放「打開」的按鈕，不能放會存檔、送出或下載的**；`ux/tour.test.ts` 會比對走完前後整個資料庫都沒變。
  - 新增功能時，在 `chapters.ts` 合適的章節加一步。改了按鈕的文字或樣式名稱，找不到的步驟會被略過，測試就會失敗。
  - 其他操作測試預設當作看過，要測第一次進來時用 `open` 的 `tour`；加上 `TOUR_SHOTS=目錄` 會存下每一步的截圖。
- 教學的盤查情境在 `ux/guides.ts`，每個問題的測試在 `ux/guides.test.ts`。
- 問問看的考題在 `ux/ask/`：編造的四張表、每批 300 題與 SQL 標準答案。`node ux/ask/score.ts round14` 評分，`test/askBank.test.ts` 防止看過的題目退步。**看過的題目不能代表準不準**：要知道準不準，找沒看過程式的人（或 Agent）換新的人設出一批，看第一次作答的成績，記在 [loop.md](loop.md#問問看答得準不準)。目標是連續兩輪第一次作答 95% 以上、自信地答錯 0。 題庫測試每 8 批一項、各自限時，最後一項合起來算比例，加新的一批時不必改時間。 檔名是 `fresh` 開頭的是還沒看過的題目，不在測試裡，也不要照它改提示或規則；`compare.ts fresh40`、`score.ts fresh40` 可以量，要拿來改進時再改名成 `round`。

- 找所有表格（`server/find.ts`、`Find.tsx`，Ctrl+K）：每張表各查一次，用的是讀的人自己的帳號與他看得到的結構，所以筆數與建議不會透露看不到的資料。找不到時依序放寬：讀音一樣或只差符號（`sounds.ts` 的同音表）、差一個字、少看一個詞。放寬的結果一定要說明，不能看起來像真的找到。回應裡不要重複使用者打的字，少看的詞用第幾個表示，權限測試才分得出是不是外洩。
- 縮小範圍（`find.ts` 的 `narrow`、`NarrowBar.tsx`）：先抽 5,000 筆挑出最能分開資料的三個欄位，再對全部資料算一次筆數，所以按下去的筆數一定相同。
- 大量資料的試用環境：`node ux/big.ts` 建立範本（二十張表、24 萬筆虛構資料，約 5 秒），任務是 `ux/try.ts` 裡「大量：」開頭的。

- 要處理的（`Todo.tsx`、`server/suspects.ts`，網址 `#資料庫?todo=1`）：把提醒、同事回報、該確認的表、可疑的資料與別人改了什麼放在同一頁，只列能修改的表。可疑的資料不必設定：每張表抽 5,000 筆看出規律（範圍、樣子、先後、有沒有填），再對全部資料查一次例外。例外超過 1% 或 200 筆就當作本來就是這樣，不報；寧可漏掉也不要亂報，否則維護的人很快就不看了。建議分成確定的（`sure`，能整批照改）和猜的，畫面上的說法不同。
- 連到一格（`place.ts` 的 `linkTo`，網址 `?row=編號&field=欄位`）：打開那一筆，表格換到它所在的那一頁（查詢的 `at`，由 `rows.ts` 的 `pageOf` 照目前的排序算），並在表格與右邊的單筆資料捲到那一格、標出來。說到某一格內容的新連結都要帶欄位。
- 「這是對的」存在 `tabloom.settled`，只存依內容算出來的代號，內容改了就會重新檢查；搬移資料庫時表格編號會換，`deploy/move.sh`（`tabloom move` 與 `deploy/hosted/move.sh` 共用）已經一起處理。上次看過別人改了什麼的時間在 `tabloom.seen`。「要問人的」只記在瀏覽器。
- 從怎麼改的看出改錯的（`server/slips.ts`，在 `suspects.find` 最後執行）：最近兩週的修改（`history.lately`）裡被清空、差 10 倍、兩個人各自堅持不同內容、新增一天後還漏填的，成為可疑資料的四種 `kind`（`cleared`、`zeros`、`tug`、`missing`），所以標成對的、AI 查與建議都沿用原本的做法。平常就會這樣改的不報：一欄有三筆以上改來改去是流程（借出、歸還）；日期漏填不報，因為歸還日本來就是之後才填。清空與漏填的代號和「沒有填」相同。AI 建議改回原本的內容時，依據就是修改紀錄，不必另外寫 `see`。
- 每週整理（`history.week`、`Weekly.tsx`）：不用排程也不存結果，打開時用本人的權限從修改紀錄現算，所以永遠和資料一致，一年內的每一週都看得到；看到哪一週記在 `tabloom.prefs` 的 `weekly`。內容全部由規則整理，沒有用 AI 模型。
- 改可疑資料的判斷時，用 `ux/big.ts` 的 `MISTAKES` 量漏掉幾筆，再對沒有錯的資料量誤報。

- 首頁（`Home.tsx`）：網址只有資料庫時顯示，只有一張表時直接打開那張表。要做的事由 `useDuties` 算，和左邊的提醒共用；等你同意的、申請使用的與被退回的另外列在最前面，因為有人在等；常用的表依 `prefs` 的 `view:` 最後打開的時間排，不必另外記。常問的問題（`question:`，最多 20 個）只存問題與查的是哪張表，每次重新問；改過條件的不能存，否則下次的答案會和看到的不一樣。畫面測試的 `world.open` 預設先離開首頁，要測首頁時加 `home: true`。
- 釘選與最近看過（`Shelf.tsx`、`server/pins.ts`）：釘選存在 `tabloom.pins`，只存是哪一筆，內容每次用本人的權限現讀；最近看過的（最多 12 筆）和每張表停在哪個畫面記在 `tabloom.prefs`，跟著帳號，換一台電腦也在，瀏覽器裡不留。搬移資料庫時 `deploy/move.sh` 會換編號；`prefs` 的代號後面接表格編號時，那裡也要加。
- 左側清單的分組與釘選表格（`SideTables.tsx`）：分組存在 `tabloom.table_groups`，一張表一列，沒有另外存「有哪些組」，所以整組都看不到的人不會知道有這一組，最後一張拿走後組就不見了。名稱以「範本-」開頭、沒有存過分組的，自動算在「範本」（`meta.ts` 的 `groups`）；`name` 空白是特地拿出來的。改分組要 `canArrange`；改組名只改自己看得到的那幾張。釘選的表格（`table:編號`）與收起來的組（`folded`）在 `tabloom.prefs`，只影響自己。和釘選單筆資料（`Shelf.tsx`）是兩回事：表格是圖釘，資料是 ★。
- 匯入新版檔案（`MergeList.tsx`）：檢查時回傳 `merge.touched`、`changes`、`fresh`，最多各列 300 筆；拿掉勾的列用 `skip` 送出，伺服器一開始就濾掉。
- 每月更新同一份檔案：表格名稱由 `tidy.ts` 的 `tableTitle` 拿掉月份；欄位改了名稱或順序時，用 `/match` 看內容是不是大多在某張表裡；「分組」這種一再出現的欄位不拿來認同一筆（`import.ts` 的 `findExisting`、`compare.ts` 的 `known`）；沒有地方放的欄位一定要說，按一下由 `widen.ts` 加上（每月一欄的會接進明細表）。比對時回傳 `merge.seen`（每一筆當時內容的記號），寫入時送回來，看過之後被別人改、刪、先加的就不寫入，回傳 `moved` 並重新比對。

- 圖表（`Chart.tsx`，伺服器是 `rows.ts` 的 `chart()`）：自己畫 SVG，沒有圖表套件。伺服器只回傳每一格的筆數與數字；點圖上的一塊時用 `picks` 查那些資料，條件由伺服器組成，所以時區與空白都和畫圖時一致。日期的每一格用使用者的時區切。並排比（`also`）在瀏覽器分開問每個數字再併起來；預設另外問一次「都有填的」來比，`whole` 才全部算。`NewViewDialog.tsx` 直接用 `Chart` 的 `onSmall` 畫預覽。
- 報告（`Overview.tsx`，種類是 `overview`）：內容存在檢視設定的 `tiles`，每一塊只記表格、檢視的編號與要算什麼，打開時才讀資料，所以每個人看到的都受自己的權限限制。存檔時由 `app.ts` 的 `keepUnseen` 留住這個人看不到的那幾塊。表格或欄位改名、刪除時由 `meta.ts` 的 `#eachTile` 一起改。列印要等每一塊都讀完（`data-printing`、`data-print`）。
- 報告的每一格（`Tile`）可以有自己的 `during`；整份換時間時以整份的為準。`numbers` 決定圖旁邊要不要列數字。數字卡看一個月或一季時，有去年的資料就自動多比一行。
- 貼上與匯入建立新表前（`shared/doubts.ts`、`Doubts.tsx`）：只差寫法的合併成一種，編號與內容都相同的只留一筆；編號相同但內容不同的只說出來，不替人決定。
- 時間範圍（條件 `during`，`shared/types.ts` 的 `PERIODS` 與 `periodRange`）：「這個月」「上個星期」這類條件，今天是哪一天由瀏覽器告訴伺服器。報告的數字用 `during` 只算一段時間，再用前一段的日期查一次來比較。問問看內建的規則還沒用到它。
- 印出畫面（`printing.ts`）：先換成紙的寬度、等圖片與清單讀完再列印。報告先開 `ReportPrint.tsx`：把畫面複製到一個框裡，套上列印用的樣式，自己算從哪裡換頁；印成一頁時用 `zoom`，瀏覽器印的每一列會高一點，所以留 6% 的空間。`layouts.ts` 有寫 `paper` 的檢視才有列印按鈕。
- 在圖與報告上改資料：各畫面用 `layout.ts` 的 `onEdit`（一次改好幾筆、一次復原）。報告與圖表要先按「改資料」才能改；一塊對到一筆時直接改，好幾筆加總的由 `EditRows.tsx` 列出來改。`PlanDialog.tsx` 從空白的圖建立計畫表。
- 甘特圖的先後、大項、里程碑、原定日期都是這張表自己的欄位（`TimelineConfig` 的 `wait`、`part`、`mark`、`planStart`、`planEnd`），由 `PlanMarks.tsx` 打開時才加上。大項的起訖照小項算，不寫回資料庫；延後時由 `pushed()` 推算後面要跟著動哪些。`WaitsDialog.tsx` 一次設好每件要等誰，會繞回自己的先擋下來。
- 時間軸（`Timeline.tsx`）與圖庫（`Gallery.tsx`）：和看板、日曆一樣登記在 `layouts.ts`。拖曳的共用程式在 `track.ts`，手機上按住再拖的在 `hold.ts`（自動測試與盲測用 `ux/person.ts` 的 `fingerDrag` 模擬手指）。甘特圖改日期前先用 `outdated()` 重讀一次，會牽動的有變就不存、說明是誰改了哪一件；新增改日期的方式時也要經過它。手機往下捲時由 `tuck.ts` 收起搜尋與篩選。圖表並排比時，`Slot.even` 標出整格都來自填齊的資料，只有這種格子能拿來比。日曆與時間軸改日期後，由 `Calendar.tsx` 的 `alsoBusy()` 查同一個人那幾天的其他事。報告「整份改看別段時間」只存在自己的畫面，不寫進設定；圖表用 `within` 收這個條件，才不受「符合任一項」影響。手機上報告的清單靠 `td` 的 `data-label` 排成一筆一段，改資料的面板固定在畫面下半。圖庫的圖片由瀏覽器直接向網址讀取，伺服器不經手。
- 顏色（`COLORS`、`style.css` 的 `[data-hue]`）：八種顏色的順序檢查過色盲看不看得出來，不要換順序。使用者自己選過的標籤畫成實心（`data-strong`），沒選過的是淡色。
- 每個人的顯示方式與公司風格（`shared/theme.ts`、`web/src/theme.ts`、`LooksDialogs.tsx`、`server/brand.ts`）：前者存在 `tabloom.users.display`，不分資料庫；後者只有一列（`tabloom.brand`），登入前就看得到，實際的名稱與標誌只在畫面上設定，不進 repo。主色由 `accentsOf` 調到淺色與深色底上都有 4.5 倍對比；過期、刪除的顏色固定，不跟著主色。`style.css` 的字級照常寫 px，建置時由 `vite.config.ts` 乘上 `--fs`；列高與留白用 `--row`、`--pad`。改版面後用 `LOOKS_DISPLAY` 跑 `ux/looks.test.ts`，看特大與緊湊時有沒有擠壞。
- 顯示方式與依條件上色（`shared/look.ts`、`LookDialog.tsx`、`MarksDialog.tsx`）：存在「全部資料」那一列設定（`base`）的 `looks` 與 `marks`，每個檢視都相同；一個顏色可以有好幾個條件（`and`，用 `markFilters` 一起取出來），少了任何一個就整個拿掉，不然會標到不該標的；欄位改名、刪除、選項改名時在 `meta.ts` 一起改。上色在瀏覽器裡判斷（`matches`），結果要和伺服器的 `filterSql` 一樣，`test/look.test.ts` 會逐一比對，新增條件時兩邊都要加。

- 分享給群組（管理群組的入口在帳號選單的「系統管理」，不是系統管理員的負責人在分享時看到該找誰，名單來自 `members` 的 `admins`；分享與限制都記群組的編號，所以改名不影響；`tabloom.groups`、`shares`，`server/groups.ts`、`databases.ts` 的 `sync` 與 `#arrange`）：一個群組在一個資料庫只有一個 PostgreSQL 角色，成員共用，所以有人加入或離開時不必改資料庫。每次請求都重新確認他還在群組裡、沒有被移除、沒有過期，`sync` 只是把名單與個人的 AI 金鑰整理成一致。限制設在群組上，代號是 `group:編號`，和金鑰的 `key:編號` 走同一套；因為不是一個人，不能用「是他本人」當條件。個別設定優先於群組；從群組改成個別時沿用群組的限制，不會變寬。管理者移除的人記在 `tabloom.blocked`，不會因為在群組裡又看得到。離開群組、停止分享時，群組當時的限制也記進 `past_limits`（停止的分享記在 `team:編號`）：先在同一個交易裡記成全部藏起來，再換成真正的限制，所以之後加回來不會突然看到更多。跟著公司帳號的群組讀 `OIDC_GROUPS_CLAIM`，只在登入時更新，14 天沒登入就不算。
- 申請使用（`server/requests.ts`、`web/src/Sharing.tsx`）：打開不能看的資料庫連結就能申請，由管理者決定；不告訴申請的人資料庫名稱與管理者是誰，但看得出這個編號有沒有資料庫。
- 權限的測試（`test/leaks.test.ts`）：用每一種成員的身分把每個 API 都試一遍，再用他的資料庫帳號直接連線；AI 與其他系統的查詢金鑰也一樣。看不到的內容都含「密」、看不到的名稱都含「薪」，回應裡出現就是外洩。新增 API 時要在 `ATTEMPTS` 加上怎麼試，否則測試會失敗。
- 共用的設定給出去之前先經過 `meta.ts` 的 `seenOnly`，拿掉讀的人看不到的欄位；存回來時用 `keepUnseen`、`keepUnseenLayout` 補回。調整結構一律由 `app.ts` 的 `alter` 先檢查 `own`，因為有些調整只改設定資料庫，PostgreSQL 不會擋；用管理者帳號執行時，錯誤說明裡若有他看不到的名稱會換掉。
- 刪除資料前，`limits.ts` 的 `touchesUnseen` 分別用管理者與對方的身分數「連過來的資料」，數字不同就擋下，因為那些看不到的資料會被清空連結或跟著刪除。只在 API 擋；直接連線的帳號仍受 PostgreSQL 外鍵的規則影響。
- 正式站（`deploy/`，說明在 [deploy.md](deploy.md)）：一台 VM，用 `tabloom` 指令管理。備份是整個資料庫伺服器的檔案（`pg_basebackup`），不是匯出 SQL：修改紀錄、救回資料與 `tabloom.managers` 都用 PostgreSQL 內部的表格與欄位編號，匯出再匯入會變。所以搬到外部的 `move` 要另外換編號，新增用到編號的設定時也要改那裡。`deploy/test.sh` 在自動檢查裡實際走過全部流程，還沒在公司的 VM 上安裝過。

- 速度（`load/`）：`load/setup.ts` 經由 API 建立 10 萬筆的設備表與 50 位同事，`npm run load` 模擬大家同時使用並核對改過的內容，`load/one.ts` 看單一操作要多久。標準是 95% 的操作在 1 秒內、沒有錯誤。資料庫唯讀或硬碟滿了時仍然能看，原因寫在 `errors.ts` 的 `explainPgError`。「找所有表格」、縮小的建議、釘選與「要處理的」也在裡面；50 人同時用時，前三項 95% 在 0.11 秒內，「要處理的」看完四張表約 1.2 秒。只能對用完即丟的環境執行。比對文字用 `rows.ts` 的 `hasText`，不要直接用 `ilike`（10 萬筆時慢 7 倍以上）；連結的名稱用 `textMatches` 先找出對方是哪幾筆，不要每一筆各查一次。
- 表格結構（`server/structure.ts`）：每個動作都要讀結構，所以先問「系統目錄有沒有變」，沒變就沿用上次讀到的；400 張表時快四倍。`catalog.ts` 的 SQL 用到新的系統目錄時，`MARK` 也要加上它，並在 `test/structure.test.ts` 加一種改法。讀到的內容由大家共用，不能修改。
- 列出資料（`rows.ts` 的 `page`）先在裡層排序、切出一頁，外層才組出每一欄；每筆要另外查的內容不要放進裡層。整組共用的名稱用 `groupOrder`，每一組只查一次。
- 連線數（`server/budget.ts`）：每位同事各用自己的連線，所以每台資料庫伺服器共用一個上限：它自己允許的六成（隨附的資料庫允許 200 條，也就是 120 條）。滿了的時候，手上已有連線的人先等自己的，才去關別人的。拿連線一律經過 `pool.connect` 或 `pool.query`，不要另外開。
- 連線池（`server/db.ts` 的 `prepare`）：資料庫前面可能有 PgBouncer，每個交易會換一條連線。不能依賴留在連線上的東西（`set`、`with hold` 的 cursor、暫存表格、`pg_advisory_lock`），只用交易內的；真的需要時用 `isPooled` 分開處理。要自己開交易時用 `begin`，才會有時限。
- 資料庫多久整理一次（`deploy/compose.yaml` 的 `autovacuum_vacuum_scale_factor`）：改過的資料還沒整理時，`count(*)` 要讀整張表，十萬筆從 9 ms 變成幾十到幾百 ms。100 人同時使用時，用預設值平均 94% 的操作在 1 秒內，改成 0.01 後是 99%。
- 調整結構一律用 `db.ts` 的 `restructure`：等不到表格兩秒就放棄，否則後面的人會全部一起等。下載的內容由資料庫先存好就提交，網路慢的人不會擋住別人；對方停住 60 秒就中斷。
- 更新或重新啟動 tabloom 時不會有人看到錯誤：Caddy 連不上時最多等 30 秒再送出，tabloom 收到停止的通知後先做完手上的要求。
- 資料庫可能在另一台機器，每問一次都要等網路來回，所以不要在迴圈裡逐筆查詢或寫入；很多筆用 `rows.ts` 的 `getRows`、`writeRows` 與 `insertRows`。
- 連線可能忽然沒有回應又不通知（網路或主機斷線）。`db.ts` 讓每一句最多等 35 秒，放棄後丟掉那條連線；停住的交易由資料庫在兩分鐘後自己還原。
- 畫面出錯由 `web/src/Boundary.tsx` 接住，左邊的選單要留著；新增整頁的畫面時放在 `App.tsx` 的 `<Boundary>` 裡。
- 同事改的內容由 `server/fresh.ts` 與 `web/src/fresh.ts` 帶出來：正在看的表每 1.5 秒問一次記號有沒有變（左邊的提醒 10 秒，報告 5 秒；伺服器回得慢或 5 分鐘沒操作就放慢），伺服器每 3 秒最多查一次資料庫，大家共用。正在操作時不移動位置，只換內容並請他自己按更新。新增會改資料的 API 時，網址不是 `rows`、`changes`、`paste`、`import` 結尾的，要在 `app.ts` 的 `onSend` 加上，否則最多晚十幾秒才看得到。
- 同事正在哪一格（`server/presence.ts`、`web/src/together.ts`、`Peers.tsx`）：和上面同一個請求（`POST /fresh`），順便說自己在哪、問別人在哪，所以不需要長連線，前面有哪一種代理伺服器都能用。只留在伺服器的記憶體裡，25 秒沒消息就當作離開；要同時跑好幾份伺服器時得換地方存。只說給看得到那一格的人：欄位看讀的人的結構（`fresh.ts` 的 `sights`，留 60 秒），資料列用他自己的帳號問資料庫，否則只說他也在看這張表。新增會改變誰看得到什麼的 API 時，網址要符合 `app.ts` 的 `SIGHT`，否則最多晚 60 秒才算數。只能看的人不說自己在哪一格。同一格一起打字不做。100 人、10 萬筆時 95% 的操作在 0.14 秒內（`load/run.ts`）。
- 每次備份後 `deploy/tabloom` 把結果寫到 VM 的 `state/host.json`，`server/host.ts` 讀它與磁碟剩多少，有問題時管理員在畫面上看到提醒（`HostNotice.tsx`）。空間不夠時不備份，免得塞滿資料庫的磁碟。
- 還原（`deploy/tabloom` 的 `restore`）會清空 `tabloom.sessions`，備份當時的登入不能再用；別的還原方式也要這樣做。
- `load/backup.sh` 在用完即丟的正式站環境走一次備份與還原，並逐張表比對。
- 每位同事看得到哪些資料的條件，是設定當時產生的 SQL。這個版本之前設定的仍然正確但比較慢，重新儲存一次就會換成快的寫法。
- 每個資料庫由誰負責、停用到刪除（`server/registry.ts` 的 `Registrar`、`shared/registry.ts`，畫面是 `Platform.tsx`、`AboutDialog.tsx`、`LifeNotice.tsx`，測試在 `test/registry.test.ts` 與 `ux/life.test.ts`）：
  - 負責人就是 `databases.owner_id`，代理人（`deputy_id`）只能確認「還要留著」；負責人的帳號停用後，他可以自己按接手（`Databases.takeOver`，`POST /owner/take`），原本的負責人同時不再是成員。沒有代理人時，要由系統管理員先恢復負責人的帳號。這是使用者選的做法。系統管理員在平台總覽只看得到管理用的資訊，沒有表格名稱與內容，也不能替負責人決定。圖片與附件存在 tabloom 裡，大小另外算（`stored`）；以後多一種存檔案的表，要加進 `registry.ts` 的 `SELECT`。
  - 使用中 → 停用（`readonly`）→ 封存（`archived`）→ 刪除，每一步都由負責人按，系統只問、不自動做。天數在 `tabloom.policy`。
  - 停用由 PostgreSQL 擋：`databases.connect` 換成唯讀的連線，`Meta.frozen` 讓每張表的 `can` 都是 false；直接連線的帳號改成只能讀，封存時不能登入。要在停用、封存後管理帳號與權限時用 `#admin()`，不要用它改資料；開放新入口的功能要先呼叫 `inUse`。
  - 刪除（`dropTables`）要封存滿期限、不在保存期限內、名稱與表名都對。封存時記下交易編號與有哪些表（`databases.sealed`），刪除時鎖住表格再比：之後有人寫過任何一筆、換過表、分割表有一部分在別處、同一份資料用別的名稱或主機加入，都一張也不刪。封存後才改保存規定的，期限重新算。整段和取回、換人負責排同一隊，並鎖住設定裡那一筆。已知的限制：封存後別的程式只刪除列、清空整張表或加欄位時，要等每小時的檢查才看得出來。
  - 停用與新增帳號、換人負責在 `databases.ts` 的 `#inLine` 排隊，會新增資料庫帳號的新功能也要放進去。用自己資料庫帳號的成員直接連線時擋不住，畫面會列出是誰。
  - `registrar.check()` 每小時看一次大小、連線與寫入筆數。沒有人從 tabloom 打開、筆數卻變多，就是別的程式寫的。`opened` 記誰用過，畫面自己一直在問的 API 要加進 `QUIET`，否則沒人用的資料庫會看起來一直有人用。
- 還原演練（`deploy/tabloom` 的 `drill`）：每週把最近的備份還原到沒有網路的 PostgreSQL，讀過每一張表，結果寫在 `state/host.json`。`deploy/test.sh` 會實際跑一次。

## 進行中

動手練習（分支 `claude/project-thread-yhckid`，疊在系統導讀的 PR 195 上）：九關都能走完。寬表檢視（PR 215）合併後，在第五關加一步「自己挑怎麼排成寬表」；過關的獎勵可以接 PR 198 的小苗。

修掃讀試用（遮住說明）卡住的地方，目標是好用 4.5，電腦已到 4.50，手機 4.33（分支 `claude/project-thread-zk6dmy`）。美感的評分和同類產品的宣傳截圖相當（[docs/loop.md](loop.md#好不好看)），使用者選的標準是不低於同類產品：最新畫面和 Baserow 官方截圖混在一起給新的評審打分，第六次還差一點（好看 3.81 比 3.97，一致 4.22 比 4.25）。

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
- **所有修改都經過 `history`**（`web/src/history.ts` 與 `/changes`），才能復原，也才會留下修改紀錄。匯入每次只記一筆（`history.ts` 的 `saveImport`，`row_id` 是空的）：檔名、新增了哪些編號、改到的記在哪幾筆，連續的編號只記開頭與個數，所以五萬筆也不會變慢；整批改回是 `/history/revert`，一格一格判斷，沒改回的格子會說是哪一筆的哪一欄。新增會改動資料的功能時也要經過這裡。
- **複選是 `text[]`**，在前後端之間用換行隔開的文字傳遞，比對與復原才能和其他欄位一樣處理。
- **規則存在 PostgreSQL**，其他程式寫入時也擋得住。tabloom 建立的用名稱開頭 `tabloom_rule_` 辨認，內容從系統目錄讀回。時段規則把對象轉成單一數字的範圍，就不必安裝 `btree_gist`。
- **篩選先只影響自己**，存成檢視才會共用。
- 識別名稱一律從系統目錄取得並經過 `quote`，值一律用參數傳遞。
