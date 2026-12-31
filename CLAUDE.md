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

每次合併都要更新 `docs/handoff.md` 與 [docs/roadmap.md](docs/roadmap.md) 的狀態，做到一半的也要常常推送，因為工作可能隨時換人接手。

## 開發

```sh
npm ci && npm run build
npm run typecheck
npm test        # 需要 tabloom_test 資料庫，帳號要有 CREATEROLE
npm run ux      # 需要 tabloom_ux 資料庫、先執行 npm run build；用 CHROME_PATH 指定瀏覽器
```

Node 直接執行 TypeScript，所以 import 要寫 `.ts`，不能用 enum 或參數屬性。
