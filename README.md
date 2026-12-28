# tabloom

weave your tables into working apps.

不用寫 SQL 就能操作 PostgreSQL 的介面。每張表格都是資料庫裡真正的資料表，欄位也是真正的型別與外鍵，其他工具可以直接使用同一份資料；在 tabloom 之外建立的表格也能打開。

目前是原型：**沒有登入與權限**，伺服器只接受本機連線。不要直接接上正式資料庫。

## 執行

需要 Node.js 22.18 以上與 PostgreSQL 16 以上。

```sh
docker compose up -d       # 沒有現成的 PostgreSQL 時
cp .env.example .env       # 需要時修改 DATABASE_URL
npm install
npm run build
npm run seed               # 選用：加入示範資料（只在沒有表格時）
npm start                  # http://localhost:3000
```

開發時用 `npm run dev`（http://localhost:5173），前後端都會自動重新載入。

## 測試

```sh
npm run typecheck
npm test
```

測試需要一個 `tabloom_test` 資料庫，或用 `TEST_DATABASE_URL` 指定；只會清空其中的 `tabloom_test` schema。

## 結構

| 路徑 | 內容 |
| --- | --- |
| `shared/types.ts` | 前後端共用的型別、各欄位類型可用的篩選條件 |
| `server/catalog.ts` | 從 PostgreSQL 系統目錄讀出表格、欄位、連結 |
| `server/schema.ts` | 建立與修改表格、欄位；轉換類型 |
| `server/rows.ts` | 查詢與修改資料 |
| `web/src/` | React 介面 |

表格結構以 PostgreSQL 為準。PostgreSQL 表達不了的設定（單選的選項、多行文字、檢視）存在同一個資料庫的 `tabloom_meta` schema，啟動時自動建立。
