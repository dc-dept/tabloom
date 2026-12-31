# 在 Kubernetes 上執行 tabloom

給大家試用的測試區：同一份映像檔、自己的網域與資料庫，每天清晨重建示範資料，不放真實資料。已在本機的 k3s（套用 restricted Pod Security）測過，**還沒有**部署到公司的叢集，也還沒有接上實際的 Harbor、Argo CD 或密鑰系統。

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
oidc:
  issuer: https://keycloak.example.com/realms/example
ca:
  configMap: company-ca
```

其他選項與說明在 [values.yaml](values.yaml)。

## Secret

chart 只讀取名稱為 `tabloom`（可用 `secretName` 修改）的 Secret，不管它由哪個系統產生。前三項都用 `openssl rand -hex 32` 產生；密碼會放進連線網址，所以不要有特殊符號。

| 鍵 | 內容 |
| --- | --- |
| `TABLOOM_SECRET` | 更換後，已保存的資料庫密碼要重新輸入 |
| `SETTINGS_PASSWORD` | tabloom 自己的設定資料庫 |
| `DATA_PASSWORD` | 放示範資料的資料庫 |
| `OIDC_CLIENT_SECRET` | 設定 `oidc.issuer` 時才需要 |

兩個資料庫密碼只在資料庫第一次啟動時設定，之後改 Secret 不會跟著改。

## 公司帳號登入

登入服務（例如 Keycloak）的 client 要允許 `https://<網域>/api/auth/oidc/callback`，其他設定見 [README](../../README.md)。測試區和正式站各用一個 client。

## 放在子路徑或不用 Ingress

和其他服務共用網域時設定 `path`，例如 `/tabloom/`，`TABLOOM_URL`、`PLAYGROUND_URL` 與 Ingress 都會用它。轉給 Service 之前要先拿掉這一段，做法依 ingress 種類不同，用 `ingress.annotations` 設定（例如 Traefik 的 StripPrefix）。共用網域要注意的事見 [README](../../README.md)。登入服務的 callback 是 `https://<網域>/tabloom/api/auth/oidc/callback`。

叢集用其他方式處理入口（例如 Istio 的 VirtualService）時，設 `ingress.enabled: false`，自己把流量轉到名稱是 `<release 名稱>` 的 Service，連接埠 80。

## 運作方式

- 自動更新：CronJob 每 5 分鐘以同一個標籤啟動一個 Pod，把它拉到的映像檔版本寫進 Deployment。只需要讀取 Pod 與修改這個 Deployment 的權限。平台已有 Argo CD Image Updater 時，可以設 `autoUpdate.enabled: false` 改用它。
- 新版本就緒後才停掉舊版本；起不來時舊版本繼續服務。
- 第一位管理員的設定連結在 `kubectl logs deploy/<release 名稱>`。
- 沒有備份：內容每天重建，資料庫遺失時重新安裝即可。正式站用 [VM 的安裝方式](../../docs/deploy.md)。
- 改用別處的 PostgreSQL：設定 `postgres.enabled: false`，Secret 放 `DATABASE_URL`（tabloom 的設定）與 `DATA_URL`（示範資料，帳號要有 `CREATEROLE`），不需要兩個密碼。資料不會自動搬移。

## 還沒確認

- Harbor 能不能代理或同步 `ghcr.io/dc-dept/tabloom`（標籤 `main` 與 `postgres-17`），以及多久會看到新版本。
- 內部 GitLab 的 repo 結構與規則，以及是否允許 CronJob 修改 Deployment。
- 密鑰由哪個系統寫入 Secret。
- ingress class、憑證、storage class。
