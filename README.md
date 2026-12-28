# tabloom

weave your tables into working apps.

不用寫 SQL 就能操作 PostgreSQL 的介面。每張表格都是資料庫裡真正的資料表，欄位也是真正的型別與外鍵，其他工具可以直接使用同一份資料；在 tabloom 之外建立的表格也能打開。

能做什麼、接下來會做什麼，見[功能清單](docs/roadmap.md)。

## 執行

需要 Node.js 22.18 以上與 PostgreSQL 16 以上。

```sh
docker compose up -d       # 沒有現成的 PostgreSQL 時
cp .env.example .env       # 填入 TABLOOM_SECRET 與 ADMIN_EMAIL
npm install
npm run build
npm start                  # http://localhost:3000
```

第一次啟動時，終端機會印出第一位管理員設定密碼的連結。之後可以加入示範資料：

```sh
npm run seed -- 你的email
```

開發時用 `npm run dev`（http://localhost:5173），前後端都會自動重新載入。

## 帳號與權限

- 系統管理員從「使用者」產生邀請連結；同一個功能也用來重設密碼。
- 任何使用者都可以加入資料庫連線，並成為它的管理者，再加入其他成員。
- 邀請同事時選「可以看」或「可以改」，tabloom 會替對方建立專屬的 PostgreSQL 角色（`tabloom_…`），移除成員時一併刪除。加入連線的帳號要有 `CREATEROLE`；沒有的話，同事要輸入自己的 PostgreSQL 帳號。
- 每位成員用**自己的 PostgreSQL 帳號**連線。看得到哪些表格與欄位、能不能修改，都由資料庫的權限決定。
- 資料庫密碼用 `TABLOOM_SECRET` 加密後存在設定資料庫。

給其他人使用前：

- 用反向代理提供 https，保留原本的 `Host` 標頭，並設定 `TABLOOM_URL=https://…`。
- 設定 `DATABASE_HOSTS`，否則使用者可以讓伺服器連線到內部網路的任何主機。
- 公司自己的憑證機構用 `NODE_EXTRA_CA_CERTS` 指定，不必關閉憑證驗證。

## 試用站

合併到 `main` 且檢查通過後，GitHub Actions 會把打包好的映像檔發布到 `ghcr.io/dc-dept/tabloom:main`。試用站的 VM 每 5 分鐘檢查一次並自己更新，不需要開放任何連入的部署管道。新版本先在旁邊啟動，正常才會換上。

VM 需要 Ubuntu 24.04、開放連入 443，並能連出到（都是 port 443）：

| 主機 | 用途 |
| --- | --- |
| `github.com` | 第一次安裝時下載設定 |
| `ghcr.io`、`pkg-containers.githubusercontent.com` | 所有映像檔（tabloom、PostgreSQL、Caddy） |
| Ubuntu 套件庫 | 安裝 Docker |

```sh
git clone https://github.com/dc-dept/tabloom
sudo ./tabloom/deploy/install.sh
```

安裝時會詢問網域、管理員 email、proxy 與憑證，最後印出設定管理員密碼的連結。設定與密鑰都只存在 VM 的 `/opt/tabloom/.env`。

- `TRIAL=true` 時，第一位管理員設定密碼後會自動得到示範資料庫，而且只能連線到試用站自己的資料庫。不要放真實資料。
- 公司 proxy 會替換憑證時，先把公司的根憑證（`.crt`）放到 `/usr/local/share/ca-certificates/`，執行 `sudo update-ca-certificates`，再安裝。
- 換憑證：更新 `/opt/tabloom/certs/` 的 `cert.pem` 與 `key.pem`，再執行一次 `install.sh`。
- `deploy/` 的修改不會自動套用：在 VM 上 `git pull` 後再執行一次 `install.sh`。
- 更新紀錄：`journalctl -u tabloom-update`。
- 重置示範資料：刪除三張示範表格、移除「示範資料庫」連線，再執行 `sudo docker restart tabloom-tabloom-1`。

## 匯入、匯出與復原

- 匯出的 CSV 就是畫面上的篩選、排序與欄位。可能被試算表當成公式的文字前面會加上 `'`，匯入時會還原。
- 匯入可以建立新表格，或加到既有的表格；一次最多 50,000 筆、10 MB，支援 Excel（.xlsx、.xlsm）與 CSV（UTF-8、Big5）。寫入前會先列出不符合欄位類型的內容，任何一筆違反資料庫的限制就全部不寫入。
- Excel 檔在瀏覽器裡讀取，一次匯入一張工作表。公式用上次存檔時的結果，百分比匯入成小數（50% 是 0.5），上下合併的儲存格會補到每一列；隱藏的工作表不會列出，舊版 .xls 與設了開啟密碼的檔案要先另存成 .xlsx。
- 刪除的資料會用 `TABLOOM_SECRET` 加密，在設定資料庫保留 7 天，只有刪除的人能復原。刪除整個表格或欄位則無法復原。

## 測試

```sh
npm run typecheck
npm test
```

測試需要一個 `tabloom_test` 資料庫，或用 `TEST_DATABASE_URL` 指定；帳號要有 `CREATEROLE`。測試會清空其中的 `tabloom` 與 `tabloom_test` schema。

`npm run ux` 用瀏覽器走過新手任務，需要另外一個 `tabloom_ux` 資料庫（每次都會清空）與 Chrome。開發方式見 [docs/loop.md](docs/loop.md)。

## 結構

| 路徑 | 內容 |
| --- | --- |
| `shared/types.ts` | 前後端共用的型別、各欄位類型可用的篩選條件 |
| `shared/csv.ts` | CSV 的解析、輸出與欄位類型判斷 |
| `shared/xlsx.ts` | 讀取 Excel 活頁簿 |
| `server/auth.ts` | 登入、邀請、停用帳號 |
| `server/roles.ts` | 替成員建立、授權與刪除 PostgreSQL 角色 |
| `server/databases.ts` | 資料庫連線、成員、加密保存的密碼 |
| `server/meta.ts` | 每個資料庫的欄位顯示設定與檢視 |
| `server/catalog.ts` | 從 PostgreSQL 系統目錄讀出表格、欄位、連結 |
| `server/schema.ts` | 建立與修改表格、欄位；轉換類型 |
| `server/rows.ts` | 查詢、修改與匯出資料 |
| `server/import.ts` | 檢查並匯入檔案的內容 |
| `server/trash.ts` | 刪除與復原資料 |
| `server/demo.ts` | 示範資料 |
| `server/trial.ts` | 試用站的自動設定 |
| `server/changes.ts` | 可以復原的批次修改、貼上 |
| `web/src/` | React 介面 |
| `ux/` | 新手任務、最短路徑測試、盲測工具 |

表格結構以使用者的 PostgreSQL 為準。它表達不了的設定（單選的選項、多行文字、檢視）存在 tabloom 自己的設定資料庫，不寫進使用者的資料庫。
