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
| `issuer` | 選填，也是環境變數的名稱：票上應該寫的發行者。寫了就一定要有內容，否則不會啟動；平台沒有提供時，把這一項拿掉 |

`DATABASE_URL`、`TABLOOM_SECRET` 與 `DATABASE_HOSTS` 和平常一樣。不能同時使用 `OIDC_*` 或 `TRIAL`。健康檢查用 `/health`，不必登入，也不查資料庫。映像檔用一般使用者（1000）執行，不需要寫入磁碟。

## 怎麼認人

- 換身分的回答有 `access_token` 時，tabloom 會問登入服務那張票是誰的，用裡面的 `sub` 認人。帳號重新發給新人時 `sub` 不同，所以不會接手舊的帳號。
- 登入服務沒有給 `sub` 時只能用帳號（`username`）認人，這時 email 一定要和第一次登入時一樣；不一樣就不能登入，也停止他開放給 AI 的範圍。確定是同一個人換了 email 時，在設定資料庫執行 `update tabloom.users set email = '新的' where email = '舊的'`；是新的人時，先在「使用者」停用舊帳號，再執行 `update tabloom.users set oidc_issuer = null, oidc_subject = null where email = '舊的'`。
- 只有帳號可以認人時，AI 帶來的票看不出 email。帳號重新發給別人、而新的人還沒打開過 tabloom 之前，他的 AI 用得到前一位開放的範圍。所以有人離職時，請在「使用者」停用他。
- 不檢查票是發給哪個程式的，因為平台的 AI 用的票本來就不是發給 tabloom 的。
- 只用 `ad` 的 `email` 或 `mail`，不用 UPN。

## 和平常不同的地方

- 不能用密碼或邀請連結進來。邀請同事時不產生連結，請他從平台打開。
- 平台上的應用程式都在同一個網站，讀得到彼此的 cookie 與瀏覽器儲存空間。所以登入的代碼、草稿與最近看過的資料只留在畫面的記憶體，重新整理就沒有了。
- 這只能擋住順手讀取。同一個網站的應用程式仍然可能操作彼此的畫面，所以平台上要是有不能信任的應用程式，不要放機密的資料。
- 平台的 AI 不用金鑰，但只能用本人在「讓我的 AI 幫忙」勾選的表格與動作。每個人只有一份，重新開放就取代以前的；沒有開放或已經到期，就什麼都不能做。
- 平台的負責人只有那一次登入是系統管理員，換人之後，前一位最多一天後就不是了，所以在「使用者」裡不會標成管理員。要固定當管理員的人，用 `ADMIN_EMAIL` 或在「使用者」裡加入。
- 大家共用的查詢金鑰不能用，因為平台不轉送 `Authorization`。其他系統請改用直接連到資料庫的帳號。
