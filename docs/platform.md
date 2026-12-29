# 放在公司的應用程式平台

有些公司有自己的平台：交出一份容器映像檔，平台就幫忙執行、登入，並放在它網站的某個路徑底下。tabloom 可以放進這種平台，只要多設定 `PLATFORM`。沒有設定時，一切和平常一樣。

## 平台要做到

- 把某個路徑底下的請求轉給容器，並拿掉路徑的開頭。**只有平台連得到容器**，因為 tabloom 不再檢查主機名稱與來源。
- 打開 tabloom 時，網址帶一張一次性的票；tabloom 用服務的身分（OAuth 2.0 client credentials）向平台換成 `{ username, ad: { email }, roles }`。`roles` 有 `owner` 的人是 tabloom 的系統管理員。
- 平台的 AI 替某個人呼叫 `/mcp` 或 `/api/v1` 時，把他的票放在一個標頭，登入服務可以查這張票是誰的（token introspection）。

## 設定

```sh
TABLOOM_URL=https://portal.example.com/open/tabloom/   # 同事打開的網址，含路徑
HOST=0.0.0.0
PLATFORM={"launch":"ticket","userToken":"x-user","requestId":"x-request-id","errorPrefix":"apps.tabloom.","errorSource":"apps","authority":"SSO_URL","clientId":"SSO_ID","clientSecret":"SSO_SECRET","issuer":"SSO_ISSUER","redeem":"REDEEM_URL"}
```

| 名稱 | 內容 |
| --- | --- |
| `launch` | 票放在網址的哪個參數，換身分時也用這個名稱送出 |
| `userToken` | 使用者的票放在哪個標頭 |
| `requestId` | 平台給每個請求的編號放在哪個標頭，錯誤時原樣帶回 |
| `errorPrefix`、`errorSource` | 錯誤代碼的開頭，以及 `source` 的內容 |
| `authority`、`clientId`、`clientSecret`、`redeem` | **環境變數的名稱**，不是內容：登入服務的網址、tabloom 在那裡的帳密、換票的網址 |
| `issuer` | 選填，也是環境變數的名稱：票上應該寫的發行者 |

`DATABASE_URL`、`TABLOOM_SECRET` 與 `DATABASE_HOSTS` 和平常一樣。不能同時使用 `OIDC_*` 或 `TRIAL`。健康檢查用 `/health`，不必登入，也不查資料庫。映像檔用一般使用者（1000）執行，不需要寫入磁碟。

## 和平常不同的地方

- 不能用密碼或邀請連結進來。邀請同事時不產生連結，請他從平台打開。
- 平台上的應用程式都在同一個網站，讀得到彼此的 cookie 與瀏覽器儲存空間。所以登入的代碼、草稿與最近看過的資料只留在畫面的記憶體，重新整理就沒有了。
- 這只能擋住順手讀取。同一個網站的應用程式仍然可能操作彼此的畫面，所以平台上要是有不能信任的應用程式，不要放機密的資料。
- 平台的 AI 不用金鑰，但只能用本人在「讓我的 AI 幫忙」勾選過的表格與動作；勾過好幾次時用最新而且還沒到期的。沒有勾選就什麼都不能做。
- 大家共用的查詢金鑰不能用，因為平台不轉送 `Authorization`。其他系統請改用直接連到資料庫的帳號。
