# 正式站

在公司內網的一台 VM 上安裝 tabloom，資料也存在同一台。之後可以再把資料搬到公司的 PostgreSQL 服務。

照順序做：請 IT 準備 → 安裝 → 換上公司的憑證 → 加入資料庫 → 確認備份。以下的網域與主機都是範例。

## 1. 請 IT 準備

| 項目 | 需要的內容 |
| --- | --- |
| VM | Ubuntu 24.04，2 vCPU、4 GB 記憶體、40 GB 磁碟，一直開著 |
| 網域 | 內網的 DNS 名稱，指到這台 VM，例如 `tabloom.example.com` |
| 憑證 | 這個網域的憑證與私鑰，`.pfx` 或 PEM 都可以，要包含中繼憑證 |
| 連入 | 同事的電腦連到 443；管理的人用 SSH 連入 |
| 連出（443） | `github.com`、`ghcr.io`、`pkg-containers.githubusercontent.com`，以及 Ubuntu 套件庫；要經過 proxy 的話，請提供位址 |
| 公司帳號登入 | VM 連得到公司的登入服務 |
| 備份的位置 | 另一台機器上的資料夾，掛載到這台 VM，例如 `/mnt/backup`，只有管理的人讀得到 |
| 內部網段 | 確認公司沒有使用 `172.17.0.0/16` 到 `172.19.0.0/16`；有的話見[網段衝突](#遇到問題) |

公司的 proxy 或登入服務使用公司自己的憑證機構時，先把公司的根憑證（`.crt`）放到 VM 的 `/usr/local/share/ca-certificates/`，再執行 `sudo update-ca-certificates`。

VM 要多大，看最大的一張表有幾筆。以每人每 4 秒做一件事（比平常密集）測試：2 vCPU、資料庫裝在同一台時，10 萬筆夠 50 人同時使用，連續 8 小時有 99.6% 的操作在 1 秒內、沒有錯誤；100 人時平均 99%，但 CPU 已經用滿，忙的時候會變慢，建議 4 vCPU。100 萬筆時 5 人很順，12 人開始變慢；要給更多人用，就加 vCPU。

## 2. 安裝

用 SSH 登入 VM 後執行。要經過 proxy 才能下載時，先執行 `export https_proxy=http://proxy.example.com:8080`。

```sh
git clone https://github.com/dc-dept/tabloom
sudo ./tabloom/deploy/install.sh
```

回答網域、管理員 email 與 proxy 三個問題，幾分鐘後會印出設定管理員密碼的連結。用瀏覽器打開它，設好密碼。這時還是暫時的憑證，所以瀏覽器會出現警告。

連結 3 天內有效；過期時執行 `sudo tabloom restart` 會印出新的。

## 3. 換上公司的憑證

把憑證傳到 VM，依照拿到的格式執行其中一行：

```sh
sudo tabloom cert tabloom.pfx          # 會詢問 .pfx 的密碼
sudo tabloom cert cert.pem key.pem     # cert.pem 裡先放伺服器的憑證，再放中繼憑證
```

網域不符、過期或私鑰不是同一組時不會換上。憑證到期前用同一個指令更換；到期日在 `sudo tabloom status`，請記在行事曆上。

## 4. 加入資料庫

```sh
sudo tabloom connection
```

會印出一行 `postgres://` 開頭的連線字串，裡面有密碼，不要傳給別人。登入 tabloom，按「加入資料庫」，把整行貼到「主機」，其他欄位會自動填好，再取一個名稱。接著就能貼上名冊、邀請同事。

這是一般帳號，不是超級使用者，也讀不到 tabloom 自己的設定。這個資料庫只有 tabloom 連得到，所以「給其他程式的帳號」要等資料搬到公司的 PostgreSQL 服務後才能使用。

### 讓各部門自己申請

要給很多部門用時，改成依業務申請、由系統管理員核准，核准後自動開好，見[依業務申請與配發資料庫](provision.md)。

### 用公司帳號登入

先在登入服務建立 client，做法見 [README](../README.md#用公司帳號登入)，再把三項填進設定檔：

```sh
sudo nano /opt/tabloom/.env     # 填 OIDC_ISSUER、OIDC_CLIENT_ID、OIDC_CLIENT_SECRET，保留單引號
sudo tabloom restart
```

成功時會印出「可以用公司帳號登入」。

## 5. 確認備份

每天凌晨 2:30 自動備份，保留 30 天，存在 `/opt/tabloom/backups`。每次備份都會解開來檢查是否完整。

檔案完整不代表還原得回來，所以每週自動做一次還原演練：在旁邊啟動一個沒有網路的 PostgreSQL，把備份還原進去，每一張表都讀過一遍。失敗時管理員在畫面上會看到，日期在「平台總覽」。要馬上做一次，執行 `sudo tabloom drill`，不影響正在用的資料。

**VM 壞掉時，只存在這台 VM 的備份也會一起消失。** 在 `/opt/tabloom/.env` 把 `BACKUP_COPY` 設成 IT 掛載的資料夾，例如 `BACKUP_COPY='/mnt/backup'`，再執行：

```sh
sudo tabloom backup
```

出現「已複製到」才算完成。沒有掛載成功時會失敗，不會假裝有備份。備份檔裡有全部的資料與密鑰，要和資料庫一樣小心保管。

傳上來的檔案預設放在設定資料庫，跟著上面的備份走。設定了 `FILES_S3_*`（物件儲存）時，檔案不在這份備份裡，要請管物件儲存的人另外備份；還原時兩邊要用差不多時間的。每人能放多少用 `FILE_QUOTA_MB` 設定，預設 500 MB。

## 平常怎麼管理

| 想做的事 | 指令 |
| --- | --- |
| 看網站、備份、憑證與磁碟的狀況 | `sudo tabloom status` |
| 馬上備份 | `sudo tabloom backup` |
| 確認最近的備份真的能還原 | `sudo tabloom drill` |
| 馬上更新 | `sudo tabloom update` |
| 新版本有問題，換回上一版 | `sudo tabloom rollback` |
| 看上次自動備份與更新的紀錄 | `journalctl -u tabloom-nightly` |

- **更新：** 每晚備份成功後，自動換上通過檢查的新版本。更新的幾秒內使用者會多等一下，不會看到錯誤。新版本啟動不了時會繼續使用原本的。備份失敗時不更新。
- **換回上一版**後會暫停自動更新，執行 `sudo tabloom update` 才恢復。
- **重新開機：** VM 重新開機後會自己啟動，不需要做任何事。
- **`deploy/` 的修改**不會自動套用：在 VM 的 `tabloom` 資料夾執行 `git pull`，再執行一次 `sudo ./deploy/install.sh`，設定與資料都會保留。

備份失敗、磁碟快滿（剩不到 5 GB）或憑證兩週內到期時，管理員登入 tabloom 會看到提醒；VM 整台停掉時不會，所以仍然建議每週看一次 `sudo tabloom status`。

## 還原

只改錯幾筆資料時，先用 tabloom 裡的復原、修改紀錄或「救回資料」。要整個回到某一天：

```sh
sudo ls /opt/tabloom/backups
sudo tabloom restore /opt/tabloom/backups/tabloom-20270115-023000.tar
```

會先檢查檔案，再請你輸入 `yes`。那次備份之後的所有修改都會消失，但還原前的內容會保留在 `/opt/tabloom/before-restore-…`；還原失敗時會自己換回去。

還原後大家要重新登入。那次備份之後停用的帳號、收回的權限，以及刪除或停用的金鑰**不會恢復**：能決定的人打開 tabloom 會看到清單，要恢復的才勾。資料庫的管理者看到自己那幾個資料庫的，帳號與系統管理員由系統管理員決定。

**VM 壞掉時：** 在新的 VM 做完第 2 步，不必加入資料庫，直接用備份檔執行 `sudo tabloom restore`。帳號、資料、同事的權限與修改紀錄都會回來。新的 VM 沒有還原前的權限可以比，所以所有金鑰、給其他程式的帳號與會送到外面的通知都先停著，管理員打開 tabloom 勾選才恢復，每個人的 AI 金鑰要自己再開一把；人的權限照備份當時，請先看過有沒有已經離職的。接著重做第 3 步，並重新填寫公司帳號登入與 `BACKUP_COPY`。

第一次上線前，以及之後每半年，找一台測試用的 VM 照這個做法還原一次，確認備份真的能用。

## 搬到公司的 PostgreSQL 服務

請資料庫的管理者準備 PostgreSQL 16 以上，並執行：

```sql
create role tabloom_admin login createrole password '…';
create database roster owner tabloom_admin;
```

帳號名稱一定要是 `tabloom_admin`，也一定要有 `CREATEROLE`，否則 tabloom 不能替同事建立帳號。資料庫要是空的，VM 要連得到它。

有些服務在資料庫前面多一層連線池（PgBouncer，連接埠常是 6432），請管理者給**直接連到資料庫**的位址，搬移時一定要用它。平常也用它最好；只能經過連線池時 tabloom 也能用，但連線池要設定 `auth_query`，才認得 tabloom 替同事建立的帳號，而且有人在下載大表時，那張表格暫時不能調整欄位。

表格有十萬筆以上時，請管理者把 `autovacuum_vacuum_scale_factor` 設成 `0.01`（預設是 `0.2`）。PostgreSQL 才會常常整理改過的資料；用預設值時，一直有人修改的大表會慢慢變慢。

1. 選沒有人使用的時間，在 VM 執行 `sudo tabloom move`，依序回答主機、連接埠、資料庫名稱、密碼與加密方式。會先備份，任何一步失敗都會繼續使用原本的資料庫。
2. 用管理者登入 tabloom，在資料庫的選單按「更換我的資料庫帳號」，輸入 `tabloom_admin` 與新的密碼。完成前打不開資料。

同事的帳號、權限與畫面設定都會保留，不必重新邀請。搬移前要知道：

- 7 天內刪除的資料不能再救回，要救的先救。
- 刪過欄位的表格，搬移前的修改紀錄不再顯示；其他表格的會保留。
- 只搬第 4 步的那個資料庫。tabloom 自己的設定仍然在 VM 上，所以 VM 的備份要繼續做；搬走的資料改由公司的 PostgreSQL 服務備份。

要搬回來，用搬移前的那一份備份還原。搬移後的修改不會跟著回來。

## 遇到問題

- **下載不到映像檔：** 請 IT 確認第 1 步的連出清單。出現 `certificate` 相關的錯誤時，是 VM 還不信任公司的根憑證，做法在第 1 步的最後。
- **連不上公司帳號的登入服務：** `sudo tabloom restart` 會印出原因。
- **部分同事連不到，或 VM 連不到公司的某些主機：** 可能是 Docker 的網段和公司的衝突。安裝前請 IT 給兩段沒有使用的網段，建立 `/etc/docker/daemon.json`，例如 `{"bip": "10.200.0.1/24", "default-address-pools": [{"base": "10.200.16.0/20", "size": 24}]}`。已經安裝過的話，另外執行 `sudo docker compose --project-directory /opt/tabloom down`、`sudo systemctl restart docker` 與 `sudo tabloom update`，資料會保留。
- **磁碟快滿了：** 確認沒問題後，刪除 `/opt/tabloom/before-restore-…`。

## 修改安裝方式時

`deploy/test.sh` 從安裝走到還原與搬移，自動檢查每次都會執行。它會刪除 `/opt/tabloom`，只能在用完即丟的機器上執行。
