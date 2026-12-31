# 依業務申請與配發資料庫

正式給很多部門用時，一般人不必知道主機與密碼：依業務申請，系統管理員核准後，tabloom 自動開好一區交給他負責。

## 怎麼切

大家共用一個 PostgreSQL 的 database，每個業務一個 schema（使用者決定，2026-12-30）。

- 每一區有自己的帳號，擁有那個 schema，也由它替同事建立帳號。各區互相讀不到內容。
- schema 的名稱是固定的編號，例如 `ws_0007`。部門、業務、用途與負責人都記在 tabloom，改名或部門重組時不必動資料庫。用別的工具看時，schema 的說明（COMMENT）寫著業務名稱。
- 系統管理員在「平台總覽」看得到每一區的部門、用途、負責人與編號，可以依部門篩選，也可以用編號找。
- 直接連到資料庫的帳號看得到其他區的表格名稱與業務名稱，讀不到內容，所以名稱裡不要寫機密。
- 整個 database 一起備份。只還原某一區時，先還原到別的地方，再搬那一個 schema 回來。
- 跨部門一起查還沒有做。

## 設定

1. 請資料庫管理者準備一個只給 tabloom 用的 database（PostgreSQL 16 以上），以及一個帳號：

   ```sql
   create role tabloom_maker login createrole password '…';
   create database work;
   grant create on database work to tabloom_maker;
   -- 選用：同一台上其他系統的帳號就連不進來，也看不到表格名稱
   grant connect on database work to tabloom_maker with grant option;
   revoke connect on database work from public;
   ```

   不需要超級使用者，也不需要能建立 database。

2. 在 tabloom 設定後重新啟動：

   ```sh
   PROVISION_URL=postgres://tabloom_maker:密碼@db.example.com:5432/work
   ```

   密碼也可以不寫在裡面，改放在 `PGPASSWORD`。主機會自動加進 `DATABASE_HOSTS`。沒有加密連線時，網址最後加上 `?sslmode=disable`；憑證不能驗證時用 `?sslmode=require`。

設定之後，一般人不能再自己填連線，只有系統管理員可以。以前加入的資料庫照舊。

只想改成申請、由管理員自己填連線時，不設定 `PROVISION_URL`，改設 `DATABASE_REQUESTS=true`。核准時會檢查填的帳號能不能建立表格與同事的帳號。

## 不再需要時

負責人照「停用 → 封存 → 刪除全部資料」一步一步做。刪除之後，空的 schema 與帳號會一起收回；裡面還有 tabloom 沒看到的東西時就留著，原因寫在伺服器的紀錄。配發的資料庫不能只移除連線，因為密碼只有 tabloom 知道。

## 換成別的做法

由誰開、開在哪裡，都在 `server/database/provision.ts` 的 `Provisioner`：`create` 開好一區，回傳連線與帳號；`discard` 收回空的一區。改由別的服務的 API 來開時，另外寫一個就好，申請與核准都不用改。
