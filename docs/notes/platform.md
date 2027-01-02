# 平台總覽、意見與版本

改這個功能前先看。寫的是從程式看不出來的事：為什麼這樣做、哪裡容易弄錯。

- 放在公司的應用程式平台（`server/platform/platform.ts`、`web/src/platform/hosted.ts`，說明在 [platform.md](../platform.md)）：設定 `PLATFORM` 才啟用，沒有設定時行為完全不變。畫面的網址因此一律用相對路徑（`api/…`，不是 `/api/…`），給人的連結用 `HOME`；會含有資料內容的瀏覽器儲存一律用 `privateStorage`，不要直接用 `sessionStorage`。`/mcp` 每個參數都要有型別與說明，`test/platform.test.ts` 會檢查。`ux/hosted.test.ts` 用假的平台走一遍。平台的浮動按鈕在右下角：`main.tsx` 在 `<html>` 加上 `data-hosted`，`style.css` 最後面的 `--corner` 讓開它；新增會捲到底或把按鈕放在右下角的畫面時，要加進那幾條。平台的負責人是這次登入的管理員，寫在登入代碼的開頭（`owner.`），不存進 `users.admin`，換人後才收得回來。還沒開放表格給 AI 的人，`list_tables` 回空的清單與開放的方法（`Caller.closed`），不算出錯。自帶的 PostgreSQL 在 `deploy/hosted/`（映像檔 `:hosted-db`），備份與還原由 `server/platform/backup.ts` 呼叫裡面的 `backup.make()`、`backup.restore()`；`node deploy/hosted/test.ts` 用假的平台從頭走到搬移。 映像檔裡拿掉執行時用不到的工具（npm、yarn、gosu），不要在容器裡用它們。
- 使用狀況（`shared/platform/usage.ts` 列出統計的項目、`server/platform/usage.ts`、`web/src/platform/usage.ts`）：畫面只回報打開與停留，完成與失敗由伺服器依請求自己數（`DONE`）。使用者編號只在記憶體裡停留到寫入為止，存下來的只有每天、哪一類使用者、哪個功能、幾次。對話框加上 `use` 就會統計打開的次數。請求的 `x-doing` 帶著現在開著哪些功能與那一次打開的隨機編號，所以同一次打開做完幾步只算一次；沒有打開視窗就做的（例如留言），打開也算一次，「做完」不會比「打開」多。加新的功能時，`TASKS`、`DONE` 與 `test/usage.test.ts` 的 `DOES` 三個都要寫，少一個測試就不會過。搜尋包含表格、寬表、跨表、首頁與找所有表格，邊打字邊找算一次。
- 有沒有發揮作用（`server/platform/success.ts`、`Success.tsx`，在平台總覽）：有人管、有人用、問題有解決三張圖，只看整體，不能拿來比較個人，也還沒有訂目標（使用者決定，2026-12-30：先試用兩週看實際數字）。有人管：每小時檢查資料庫時算好張數，放進 `tabloom.sizes` 的 `facts.care`；負責人的算法和 `care.ts`、`Meta.checks` 要一致，範例與約定「不用確認」的不算。以後有草稿、封存的表或測試區，也要在 `caredFor` 排除。有人用：`members.used_on` 只記每個人最後一天，所以寫入時就把這週（星期一開始）的人數記進 `tabloom.weekly`，只有人數；個人金鑰與平台的 AI 由 `registrar.opened` 算到本人，共用金鑰不知道是誰，不算；這週才加入的不算回來；不到 `FEW` 位時伺服器就不送出人數，每個資料庫「7 天內幾人用過」也一樣。問題有解決：直接從 `tabloom.reports` 算，看過決定不改的與範本編造的不算。
- 問問看只留給沒有平台助手的地方，不再增加新的問法。平台上設定 `PLATFORM` 的 `expert` 之後，畫面用 `hosted.ts` 的 `EXPERT` 收起所有問問看的入口（左邊、首頁的常問、找所有表格、導覽、說明）；新的入口也要看它。API 還在，只是畫面不放。預設不設定，要等平台助手的試問通過才打開。
- 有新版時請人更新（`shared/platform/version.ts`、`web/src/platform/version.ts`、`NewVersion.tsx`）：打包時把畫面的雜湊值、時間與 commit 寫進 `index.html`，開著的畫面每分鐘與切回來時問 `/api/version`，連續兩次不一樣才出現提示，不自動重新整理；只改了伺服器時不提示。按更新前先等修改存完，還在畫面上、沒有存的字（`unfinished`）先提醒；`.record-field[data-field]` 的有草稿，不擋。放在平台裡只重新整理裡面那一塊，登入代碼與草稿經過 `history.state` 帶過去，打開後馬上清掉（`hosted.ts` 的 `reloadHere`）。伺服器看不懂舊頁面送來的內容時，`api.ts` 改說要更新。整個程式是一個檔案，舊頁面不會再載入別的程式檔；以後拆成好幾個檔案時，要處理舊檔案已經不在的情況。測試在 `ux/new-version.test.ts` 與 `ux/hosted.test.ts`。
- 放在子路徑（`server/site.ts`）：給別人的網址、轉址與 cookie 的路徑一律用 `siteOf`、`within` 產生，畫面用 `HOME`，不要自己拼 `location.origin` 或 `new URL('/…', url)`。路由本身不含路徑，由前面的反向代理拿掉。chart 用 `path` 與 `ingress.enabled`。
- 每次備份後 `deploy/tabloom` 把結果寫到 VM 的 `state/host.json`，`server/platform/host.ts` 讀它與磁碟剩多少，有問題時管理員在畫面上看到提醒（`HostNotice.tsx`）。空間不夠時不備份，免得塞滿資料庫的磁碟。
- 大家的意見（`shared/platform/feedback.ts`、`server/platform/feedback.ts`，畫面是 `FeedbackDialog.tsx`、`InboxDialog.tsx`、`Shots.tsx`，流程與判斷準則在 [feedback.md](../feedback.md)）：沒有附上 email 的不記是誰，次數限制只在記憶體裡數。圈的與塗的在瀏覽器裡畫進圖才送出，伺服器拿不到塗掉的內容；截圖只有系統管理員與本人看得到，處理完 30 天後刪除。`/api/v1/feedback` 認自己的金鑰（`tabloom_in_`，只能送意見與查自己送的回覆），放在平台時改認平台給的身分，不必先開放表格給 AI。整理給開發的文字不附截圖與提的人，內文由管理員看過才複製；要自動送到公司外面以前，先問使用者。 給意見時附上的那一句由 `contextOf` 組成，只有畫面與功能的名稱；畫面和伺服器用同一個，送出的就是他看到的。設定 `WISHES` 時（`server/platform/wishes.ts`，說明在 [platform.md](../platform.md#把意見放到專門收需求的服務)），留名而且沒有截圖的改放到平台上收需求的服務當草稿，tabloom 不存；失敗時改存在 tabloom。截畫面不用瀏覽器的分享視窗（`capture.ts`）：把畫面抄一份畫成圖，介面的字在程式檔裡找得到的才留著，找不到的、有數字的都蓋住；新加的地方要露出名稱時改 `SHAPE`，一定是內容的改 `CONTENT`，不該入鏡的加 `data-feedback`。還沒送出的畫面在 `collect.ts`，只在記憶體裡。布在哪裡由 `SITE_NAME` 決定，每個站部署時要各自填。改好的畫面存成第 9 張（`AFTER`）。目前只用假的服務測過（`test/wishes.test.ts`、`ux/wishes.test.ts`），還沒接過真的。
- 意見整理成待辦（`server/platform/sorting.ts`，畫面是 `web/src/platform/Todos.tsx`，說明在 [feedback.md](../feedback.md#讓-ai-整理成待辦)）：不接模型，由管理員的 AI 用 MCP 的 `sort_feedback` 讀與送回。能不能用每次由 `Sorting.allowed` 現查；平台不帶使用者來看工具清單時，有人打開就列出來，用的時候才擋。待辦的 `state` 由 `FeedbackBox.answer` 一起改（底下每一則都得到同一個答案時），不要另外寫；「等決定」是看底下有沒有 `new` 的意見，不是看待辦的 `state`。`title` 之後可能給同事看，不寫人名與資料內容。`apart_from` 記下管理員拿出來過的，AI 不能再放回同一張。
- 大家提的與感謝（`server/platform/ideas.ts`，畫面是 `web/src/platform/Ideas.tsx`）：看得到哪幾件只由 `VISIBLE` 決定，感謝誰只由 `THANKED` 決定，不要在別的地方另外判斷。回傳給一般人的只能有標題、分類、進度、人數與做出來後的名字，原文與回覆不能加進來（`test/ideas.test.ts` 會擋）。`feedback_todos.shown` 是空的時候，決定過才給看。
- 意見做好的獎勵（`feedback.ts` 的 `earned`，由 `/answer` 交給 `sprouts.wished`）：代號一律用提的人在這件事裡最早的那一則（`feedback:代號`），不要改用待辦的代號；待辦會合併、拆開、事後才加，換了代號同一件就會給兩次。

## 還原後的權限

原則：還原之後，沒有人看得到比還原前更多的東西，除非能決定的人勾了。做法在 `server/platform/restored.ts`，畫面在 `web/src/platform/Restored.tsx`。

- 還原的程式（`deploy/tabloom`、`deploy/hosted/`）在換上備份之前，用 `tabloom.access_now()` 把當時的權限拿出來，放進備份裡的 `tabloom.restored_now`。tabloom 啟動時先比對、收回，才開始接受連線。
- 表名與欄位改過名時，`tabloom.renames` 記著，比對限制時換回備份當時的名字。
- 備份之後標成機密的欄位會補標回來，不列出來問；還原時只補回，不替人取消。分享給誰的 AI 步驟，備份之後收回的也直接收回；負責的人決定過要收起來的敏感欄位照還原前的，只會更嚴；全公司的敏感資料原則也照還原前的。
- 對群組收起來的欄位同樣只補回、不問，因為恢復的人不一定是這張表的負責人；要打開到「誰看得到」。群組看得到哪幾筆才問，恢復時敏感的欄位會再收一次。
- 備份之後刪掉的 AI 步驟，內容回得來，但先停用、不再分享；停用的照樣停用。
- 調部門後等負責人確認的期限（`asked_at`）與表的負責人照還原前的。還原後查不到離開部門的紀錄，所以 `unflag` 找不到紀錄時照樣等人確認。
- 一個資料庫整理失敗（例如連不到）時，只有那一個先不開放，每分鐘再試；整理過的記在 `restores.now.done`，不會把已經勾回來的又收回。
- 沒有還原前的可以比（新的機器，或 `system_identifier` 不同）時，人的權限沒辦法判斷，所以照備份並提醒系統管理員；金鑰、給其他程式的帳號、通知其他系統的自動化與定時送出都先停著。
- 新增存放權限或金鑰的設定表時，`test/restored.test.ts` 會要求說好要不要比對。
- 還原後換不回原本的管理者時，只會列出來提醒。個人的 AI 金鑰、意見的金鑰與邀請，備份之後刪掉的就一直刪掉，不會列出來；沒有還原前的可以比時全部刪掉，由本人再開。
- 真的備份與還原在 `deploy/hosted/test.ts` 與 `deploy/test.sh` 檢查。
