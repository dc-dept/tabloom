# 在 Kubernetes 上執行 tabloom

**狀態：暫停，還沒有合併到 `main`。** 已在本機的 k3s（套用 restricted Pod Security）測過，還沒有接上公司的 Harbor、Argo CD 或密鑰系統。

一個 Ingress 加上 ClusterIP Service，不會占用額外的 IP。公司的值（網域、映像檔庫）不要寫在這個公開的 repo，放在 Argo CD 讀取的內部 repo：把整個 chart 複製過去，或用 `helm template` 產生純 YAML，再依內部規則調整。

```yaml
# 內部 repo 的 values.yaml
host: tabloom.example.com
adminEmail: admin@example.com
image:
  repository: harbor.example.com/ghcr/dc-dept/tabloom
ingress:
  className: nginx
  tlsSecret: tabloom-tls
```

## Secret

chart 只讀取名稱為 `tabloom`（可用 `secretName` 修改）的 Secret，不管它由哪個系統產生：

| 鍵 | 內容 |
| --- | --- |
| `TABLOOM_SECRET` | `openssl rand -hex 32`；更換後，已保存的資料庫密碼要重新輸入 |
| `DATABASE_URL` | `postgres://tabloom:<密碼>@<release 名稱>-db:5432/tabloom` |
| `POSTGRES_PASSWORD` | 與 `DATABASE_URL` 相同的密碼；使用外部資料庫時不需要 |

## 運作方式

- 自動更新：CronJob 每 5 分鐘以同一個標籤啟動一個 Pod，把它拉到的映像檔版本寫進 Deployment。只需要讀取 Pod 與修改這個 Deployment 的權限。平台已有 Argo CD Image Updater 時，可以設 `autoUpdate.enabled: false` 改用它。
- 新版本就緒後才停掉舊版本；起不來時舊版本繼續服務。
- 第一位管理員的設定連結在 `kubectl logs deploy/<release 名稱>`。
- 改用 DBaaS：更新 `DATABASE_URL`，設定 `postgres.enabled: false`、`trial: false` 與 `databaseHosts`。只改設定，資料不會自動搬移。

## 還沒確認

- Harbor 能不能代理或同步 `ghcr.io/dc-dept/tabloom`（標籤 `main` 與 `postgres-17`），以及多久會看到新版本。
- 內部 GitLab 的 repo 結構與規則，以及是否允許 CronJob 修改 Deployment。
- 密鑰由哪個系統寫入 Secret。
- ingress class、憑證、storage class。
