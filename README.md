# tabloom

weave your tables into working apps.

不用寫 SQL 就能操作 PostgreSQL 的介面。每張表格都是資料庫裡真正的資料表，欄位也是真正的型別與外鍵，其他工具可以直接使用同一份資料；在 tabloom 之外建立的表格也能打開。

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
- 每位成員用**自己的 PostgreSQL 帳號**連線。看得到哪些表格與欄位、能不能修改，都由資料庫的權限決定。
- 資料庫密碼用 `TABLOOM_SECRET` 加密後存在設定資料庫。

給其他人使用前：

- 用反向代理提供 https，保留原本的 `Host` 標頭，並設定 `TABLOOM_URL=https://…`。
- 設定 `DATABASE_HOSTS`，否則使用者可以讓伺服器連線到內部網路的任何主機。
- 公司自己的憑證機構用 `NODE_EXTRA_CA_CERTS` 指定，不必關閉憑證驗證。

## 測試

```sh
npm run typecheck
npm test
```

測試需要一個 `tabloom_test` 資料庫，或用 `TEST_DATABASE_URL` 指定；帳號要有 `CREATEROLE`。測試會清空其中的 `tabloom` 與 `tabloom_test` schema。

## 結構

| 路徑 | 內容 |
| --- | --- |
| `shared/types.ts` | 前後端共用的型別、各欄位類型可用的篩選條件 |
| `server/auth.ts` | 登入、邀請、停用帳號 |
| `server/databases.ts` | 資料庫連線、成員、加密保存的密碼 |
| `server/meta.ts` | 每個資料庫的欄位顯示設定與檢視 |
| `server/catalog.ts` | 從 PostgreSQL 系統目錄讀出表格、欄位、連結 |
| `server/schema.ts` | 建立與修改表格、欄位；轉換類型 |
| `server/rows.ts` | 查詢與修改資料 |
| `web/src/` | React 介面 |

表格結構以使用者的 PostgreSQL 為準。它表達不了的設定（單選的選項、多行文字、檢視）存在 tabloom 自己的設定資料庫，不寫進使用者的資料庫。
