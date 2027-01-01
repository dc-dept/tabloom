# 匯入與貼上

改這個功能前先看。寫的是從程式看不出來的事：為什麼這樣做、哪裡容易弄錯。

- 匯入：Excel 由 `shared/import/xlsx.ts` 自己解析，沒有相依套件。
- Excel 裡的圖片（`shared/import/sheetPictures.ts`）：先把圖片當成格子的文字放進去，再交給 `tidy`，所以橫著排、合併的格子都不用另外處理；匯入前才縮小、換成正式的代號（`readyPictures`），同一份檔案再匯入一次才比得出沒有改。
- 一次搬好幾份 Excel（[excel.md](../excel.md)，`BooksDialog.tsx`）：`shared/import/givens.ts` 讀檔，`xlsxLinks.ts` 讀公式、名稱、表格、樞紐與外部檔案，`excelFormula.ts` 把往下拉的公式整理成同一種寫法；`lineage.ts` 的 `trace` 判斷誰是來源、誰餵給誰，每個判斷都要用檔案裡的結果重算驗證，新增認得的寫法時也要這樣做；`moving.ts` 的 `planMoving` 依人的選擇決定怎麼搬，產生送給伺服器的內容；`server/import/books.ts` 在一個交易裡建好，`undoBooks` 只刪沒有人動過的。`trace` 與 `planMoving` 都不碰資料庫，用 `ux/books.ts` 的 `book` 做模擬檔案就能測。比對兩份清單是不是同一份用 `samelist.ts` 的 `compareLists`。
- 雜亂的檔案（`shared/import/tidy.ts`、`shared/row/values.ts`）：`tidy` 從工作表找出清單（欄位名稱、合併、小計、組名、另一份表格），匯入與貼上共用；`values.ts` 看懂一格的各種寫法（民國日期、金額、打勾），伺服器的 `normalizeCell` 也用它。放不進清單的內容一定要寫進 `notes`，畫面由 `ReadNotes.tsx` 列出來；猜的整理要能用 `keep` 改回來。`ux/messy/` 是虛構的雜亂檔案與標準答案，`node ux/messy/run.ts` 量讀對的比例。遇到讀錯的檔案，先在 `cases.ts` 加一份同樣亂法的虛構檔案再改。 緊接在重複欄位名稱上面的一列一律是那一段的標題，不看長短；只寫了一格、其他筆第一欄都有內容的列不往下補。原本隱藏的列記在新的一欄「原本隱藏」。
- 一格寫了好幾個值（`shared/import/pieces.ts`、`SplitCells.tsx`）：`findTogether` 在 `tidyValues` 之後找出「93/95」「92（通過）」這種欄位並建議分開，`arrange` 照使用者的決定排成各自的欄位；好幾欄都是同一種寫法時，連欄名一起攤成一筆一筆。`readPieces` 照一組欄位的寫法拆開一格，剛好一種切法說得通才算，其他一律不猜，貼上也用同一個。原本寫的留在最後的「原本內容」。日期、分數、單位、編號、頁碼不建議拆，「9/12」這種看不出來的先問；調整判斷時先在 `test/pieces.test.ts` 的「本來就是一個值的不拆」加一例。一次搬好幾份與貼上還沒有接。
- 「貼上資料」也收檔案（`PasteView.tsx` 的 `onFiles`）：一份交給 `ImportDialog`（`start`），好幾份交給 `BooksDialog`，不另外讀檔。檔案的欄位有一半以上對得上打開時那張表（`near`），就先選那張表。
- 匯入時分開的那幾欄由 `groupsOf`（`shared/import/pieces.ts`）記成一組，存進表格的 `sets`；攤平的寬表另外畫一張「寬表」並先打開。資料先寫入才記，記不起來也不影響匯入。
- 用新的檔案更新（`import.ts` 的 `findSame`）：依一個欄位找出同一筆，只改不一樣的格子，空白與格式不符的格子保留原樣，整批可以復原。「同一筆」的定義在 `sameKey`，貼上資料也用同一個。
- 貼上資料（`PasteView.tsx`、`server/row/compare.ts`、`shared/import/match.ts`）：建議放進哪張表，逐筆分出新增、修改、一樣與很像的，寫入時走 `/paste`。空白不蓋掉原本的內容，比對後被別人改過的列會跳過（`expect`）。同一筆的判斷和匯入共用 `sameKey` 與 `KEY_NAME`，另外支援由好幾個欄位組成的唯一規則。沒有 Tab 的文字（LINE、信件、PDF、Markdown、舊系統的報表）由 `shared/import/plain.ts` 找出清單在哪幾行、怎麼分欄，看不出來時才當成一段文字。目前不用 AI，一段文章拆不出欄位；要不要用 AI、用哪個模型由使用者決定。
- 直接貼在表格上時，第一列剛好都是欄位名稱就當成標題；順序不一樣的帶到貼上的畫面，照名稱對。
- 貼上時，名稱帶「實際、實盤、盤點」的不會自動對到帳面、預算這種欄位（`match.ts` 的 `ACTUAL`），否則原本的數字會被蓋掉。
- 匯入比對（`MergeList.tsx`）：只改到一兩個短欄位時每一欄對齊，和原本差很多的那筆整列標底色。
- 匯入與貼上時補名單（`import.ts` 的 `findNewNames`、`addNewNames`，畫面是 `Advice.tsx` 的 `NewNamesNote`）：連結的名稱由 `lookUp` 對應，不分大小寫，同名有好幾筆時不猜；對不到名稱時再用對方的編號找（`rows.ts` 的 `codesOf`，和 `connect.ts` 同一套），因為別的系統匯出的常常只有編號。能不能只用名稱新增由 `canAddName` 決定。加進別張表的編號放在結果的 `linked`，記到那張表的復原紀錄。直接貼在表格上時，`changes.ts` 先查出名單裡沒有的，其他格照樣貼上；`Grid.tsx` 的 `unplaced` 標出沒貼上的格子，訊息上的按鈕把名稱加進去再填回，中途自己填過的不蓋掉。
- 代號（`shared/import/csv.ts` 的 `CODE_NAME`）：分機、工號這類欄位匯入時是文字，已經是數字的也不加千分位。代表一筆資料的欄位由 `catalog.ts` 的 `labelFieldOf` 決定，姓名、名稱優先於排在前面的代號。
- 貼上建立新表時，一欄打的都是別張表的名稱或編號就先說會接起來（`PasteView.tsx` 的 `known`）：名稱優先；編號由 `compare.ts` 的 `codes` 找，可以有好幾欄（料件結構的上層與下層），哪些欄位算編號和 `connect.ts` 同一套（`codesOf`）；只有數字的欄位名稱也要像編號才算，數量 1、2、3 會剛好一樣。接起來以後把編號也帶出來，不然只剩名稱。
- 名單上少了誰（`PasteView.tsx` 的 `gone`）：貼 5 筆以上、少於一半的資料不在名單上時才問，5,000 筆以上的表不核對。
- 建立新表時的類型由 `shared/import/csv.ts` 的 `kindsForNew` 決定：名稱像分類、內容只有幾種的當成單選；比對既有的表仍用 `guessKinds`。
- 下載（`shared/import/writeXlsx.ts`）：伺服器給 CSV，瀏覽器轉成 Excel 檔；超過 30 MB 時留成 CSV。
- 貼上沒有標題的清單（`match.ts` 的 `matchFields`）：先看內容的樣子（手機、市話、編號、人名、年份）和表裡現在的內容像不像，只有一個欄位說得通才放；再照表格的順序對兩旁的。兩個日期、兩個人名分不出來時留空，讓使用者選。
- CSV 有幾列多一格或少一格（`shared/import/mend.ts`）：看內容放回像的欄位並寫進 `notes`，貼上 PDF 少一格也用同一套。「64,000」沒加引號的先由 `joinThousands` 接回來：以欄位名稱那一列的格數為準，所以每一筆都多一格也看得出來。
- 放進既有的表以前（`match.ts` 的 `fillIn`，匯入、貼上、直接貼在表格上共用）：補年份與編號的 0，日和月整欄一起看，並用 `tidy.ts` 的 `losses` 說出不會存的單位與時間、猜的日期與負數。
- 會議紀錄（`shared/import/minutes.ts`）：大部分的行都寫了人和期限才算，在 `plain.ts` 的 `readText` 裡比一般的分欄先試。
- 匯入新版檔案（`MergeList.tsx`）：檢查時回傳 `merge.touched`、`changes`、`fresh`，最多各列 300 筆；拿掉勾的列用 `skip` 送出，伺服器一開始就濾掉。
- 每月更新同一份檔案：表格名稱由 `tidy.ts` 的 `tableTitle` 拿掉月份；欄位改了名稱或順序時，用 `/match` 看內容是不是大多在某張表裡；「分組」這種一再出現的欄位不拿來認同一筆（`import.ts` 的 `findExisting`、`compare.ts` 的 `known`）；沒有地方放的欄位一定要說，按一下由 `widen.ts` 加上（每月一欄的會接進明細表）。比對時回傳 `merge.seen`（每一筆當時內容的記號），寫入時送回來，看過之後被別人改、刪、先加的就不寫入，回傳 `moved` 並重新比對。
- 貼上與匯入建立新表前（`shared/import/doubts.ts`、`Doubts.tsx`）：只差寫法的合併成一種，編號與內容都相同的只留一筆；編號相同但內容不同的只說出來，不替人決定。
- 沒有編號、整筆一模一樣的只指出來，不先勾：可能真的是兩筆；一半以上都重複的是流水帳，不提。還看不出是分類的短文字欄也比寫法，編號與長的說明不比。
- 「懶得讀也看得懂」的標準在 [loop.md](../loop.md)，量的程式是 `ux/glance.ts`、`ux/glance-run.ts`。照它改的：一次搬好幾份還有問題沒選時先收起圖（`BooksDialog.tsx`）；手機的表格上方只剩兩排：換畫面放在名稱旁邊（`tablePlaces.tsx` 的 `tucked`），「選取」和狀態同一排，負責人與建議在清單最後；視窗裡打過字時，第一次按 Esc 先問（`ui.tsx` 的 `typed`）。關係圖、時間軸與日曆、邀請同事由各自的 PR 重做。
- 匯入後留下原檔（`importRoutes.ts` 的 `keep`）：畫面先把檔案傳到 `/originals`，匯入成功才連到新增與改到的那幾筆。留不下來（超過容量、斷線）不擋匯入，只在訊息說原檔沒有留著。一次搬好幾份 Excel 的還沒有留原檔。
