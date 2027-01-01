# tabloom

不懂資料庫的人也能用的 PostgreSQL 介面。

**有人說「繼續」，或沒有給其他指示時：**

1. `git fetch origin main`，讀 `origin/main` 上的 [docs/handoff.md](docs/handoff.md)。
2. 「進行中」有分支就先接著做完；沒有的話，從 `main` 開新分支，做「接下來」的第一項。
3. 依照 [docs/loop.md](docs/loop.md) 一輪一輪往前走，不必等人確認。

## 規則

- 用繁體中文回覆；介面文字與註解也用繁體中文。
- 使用者不當審查者。每次修改開 pull request，CI 通過就自己合併到 `main`，不直接推 `main`。
- 分支：`main` 隨時都能用。一個功能一個分支，從最新的 `main` 開始，做完就合併，不要放太久；合併時壓成一個 commit。同一時間只能有一個分支修改 tabloom 自己的設定資料庫（`server/settings.ts`）。
- 不要自行刪除任何分支。
- 後端資料庫只用 PostgreSQL（16 以上）。先用示範資料開發，之後才連接使用者自己的 PostgreSQL 服務。
- 這個 repo 是公開的：程式碼、commit、PR、文件都不能出現公司名稱、內部系統、email、帳號或密碼。
- 試用環境準備從使用者電腦的 WSL 搬到內網的 Kubernetes（[deploy/chart](deploy/chart/README.md)），部署到公司的叢集之前先問使用者；正式站準備裝在內網的一台 VM（[docs/deploy.md](docs/deploy.md)）。
- 參考其他專案時，只能讀 Baserow（MIT，不含 `premium/`、`enterprise/`）與 Grist（Apache 2.0）的原始碼。Teable、Mathesar、NocoDB、undb 只看文件和實際操作，不讀原始碼。
- 每次修改合併前，對照 [docs/principles.md](docs/principles.md) 的七條開發原則。
- 做畫面前先看 [docs/design.md](docs/design.md)。
- 會改變方向的事先問使用者，清單在 [docs/loop.md](docs/loop.md#什麼時候停)。

每次合併都要更新 `docs/handoff.md` 的進度；做到一半的也要常常推送，因為工作可能隨時換人接手。使用者看得到的功能有變，才改 [docs/roadmap.md](docs/roadmap.md)。

接手的人需要知道、但從程式看不出來的事，寫在 `docs/notes/<功能>.md`（[資料夾對照](#程式放在哪裡)），不寫進 `docs/handoff.md`。改哪個功能，就先看那一頁。試用與評分的成績寫在 `docs/scores.md`。

## 程式放在哪裡

`server/`、`shared/`、`web/src/` 用同一組資料夾名稱，同一個功能的三邊放在同名的資料夾。最外層只留啟動、連線與共用的基礎；新檔案放進資料夾，不放最外層。

| 資料夾 | 放什麼 |
| --- | --- |
| `account` | 登入、同事、部門、群組、個人與公司的顯示方式、誰也在看 |
| `access` | 誰看得到、草稿與正式、修改要先同意、權限紀錄 |
| `database` | 資料庫連線、負責人、申請與停用 |
| `table` | 表格、欄位、關聯、公式、不能重複、拆表與搬表 |
| `row` | 一筆一筆的資料：修改、紀錄、復原、搜尋、圖片與附件 |
| `import` | 匯入、貼上、讀各種檔案 |
| `view` | 表格、看板、日曆、時間軸、圖表、報告、跨表、寬表、表單 |
| `ask` | 問問看與用說的 |
| `measure` | 數字的算法：一個數字只有一份，相減、相除，用本人的權限算 |
| `ai` | AI 助理與程式的金鑰、MCP、來源與核對 |
| `notify` | 提醒、自動化、訂閱、留言、定時送出 |
| `care` | 要處理的、可疑的資料、回報、接手、沒人用的表 |
| `platform` | 平台總覽、使用狀況、意見、備份、版本 |
| `learn` | 範本、導讀、練習、測試區、示範資料、小苗、節慶 |
| `ui` | 只有畫面有：每個功能都會用到的零件 |

API 寫在 `server/<資料夾>/*Routes.ts`，由 `server/app.ts` 接起來。每個檔案從 `Context` 拿自己要用的：`context.ts` 是啟動時建立的物件，`editing.ts` 是讀取與修改表格共用的做法，`formats.ts` 是好幾個功能都用到的格式檢查。`test/layout.test.ts` 會擋下放錯地方的。

每個 API 的網址、要送什麼與回傳什麼，寫在 `shared/<功能>/api.ts`，畫面（`web/src/api.ts`）與伺服器都從那裡取型別，只改一邊就通不過型別檢查。伺服器另外用 `schema` 檢查實際收到的內容。給外部程式用的 `/api/v1`、`/mcp` 不在這裡。

欄位類型（名稱、符號、PostgreSQL 型別、能不能分組…）只寫在 `shared/table/kinds.ts`，伺服器、畫面、設定資料庫與給 AI 看的說明都從那裡取。

測試仍放在 `test/` 與 `ux/`，檔名和功能相同。

## 開發

```sh
npm ci && npm run build
npm run typecheck
npm test        # 需要 tabloom_test 資料庫，帳號要有 CREATEROLE
npm run ux      # 需要 tabloom_ux 資料庫、先執行 npm run build；用 CHROME_PATH 指定瀏覽器
```

Node 直接執行 TypeScript，所以 import 要寫 `.ts`，不能用 enum 或參數屬性。
