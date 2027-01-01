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
- 任何使用者都可以加入資料庫連線，並成為它的管理者，再加入其他成員。給很多部門用時，可以改成[依業務申請、由系統管理員核准後自動配發](docs/provision.md)。
- 邀請同事時選「可以看」或「可以改」，tabloom 會替對方建立專屬的 PostgreSQL 角色（`tabloom_…`），移除成員時一併刪除。加入連線的帳號要有 `CREATEROLE`；沒有的話，同事要輸入自己的 PostgreSQL 帳號。
- 每位同事看得到哪幾筆、哪幾欄都可以分別設定，由 PostgreSQL 的資料列權限與欄位權限把關，對方直接連資料庫也讀不到。遮住一部分的欄位（例如 0912-***-678），資料庫擋下的是原文；遮住以後的樣子是 tabloom 產生的，所以直接連資料庫時整欄都讀不到。這些設定同樣需要 `CREATEROLE`。
- 「可以改」的同事與群組也能建立新表，誰建立的就由誰負責調整。他們的帳號在資料庫裡不能建立東西：由 tabloom 確認後，用管理者的帳號代為執行，表格也由管理者的帳號擁有。
- 更新到這一版之後，原本「可以改」的同事與群組會多出建立新表的能力，看得到的內容不變；不想給的話，請改成「可以看」。「可以改，也能建立新表」併進「可以改」，不必重新設定。
- 加入連線的帳號**不要用超級使用者**（例如 `postgres`，或 Docker 映像檔的 `POSTGRES_USER`）。它能讀寫整台伺服器，出問題時影響也最大。另外建立一個只管這個資料庫的帳號：

  ```sql
  create role tabloom_admin login createrole password '…';
  create database mydata owner tabloom_admin;
  -- 資料庫已經存在時改用這一行；裡面既有的表格也要用 alter table … owner to 轉給它，才能在 tabloom 調整欄位。
  -- alter database mydata owner to tabloom_admin;
  ```

  已經邀請過同事才要換帳號時，先用**原本的帳號**在 `psql` 連到那個資料庫執行下面兩段（`public` 換成你的 schema），再到 tabloom 更換連線的帳號。同一台伺服器有好幾個資料庫都用 tabloom 時，只留下這個資料庫的角色：

  ```sql
  -- 讓新帳號能管理 tabloom 替同事與其他程式建立的角色
  select format('grant %I to tabloom_admin with admin option', rolname)
    from pg_roles where rolname ~ '^tabloom_.*_[0-9a-f]{8}$' \gexec
  -- 移除原本的帳號替這些角色設的預設權限；更換後由新帳號重新設定
  select format('alter default privileges in schema public revoke all on %s from %I', kind, rolname)
    from pg_roles, unnest(array['tables', 'sequences']) as kind where rolname ~ '^tabloom_.*_[0-9a-f]{8}$' \gexec
  ```
- 每位成員用**自己的 PostgreSQL 帳號**連線。看得到哪些表格與欄位、能不能修改，都由資料庫的權限決定。
- 資料庫密碼用 `TABLOOM_SECRET` 加密後存在設定資料庫。

### 用公司帳號登入

支援標準的 OpenID Connect，例如 Keycloak。在 `.env` 設定三項後重新啟動，登入頁就會出現「用公司帳號登入」：

```sh
OIDC_ISSUER=https://sso.example.com/realms/example   # Keycloak 是「/realms/名稱」，不是管理介面的網址
OIDC_CLIENT_ID=tabloom
OIDC_CLIENT_SECRET=…
```

在 Keycloak 建立一個 client 給 tabloom：

- 類型選 OpenID Connect，開啟 Client authentication 與 Standard flow，其他登入方式都關閉。
- Valid redirect URIs 只填 `TABLOOM_URL` 加上 `/api/auth/oidc/callback`，例如 `https://tabloom.example.com/api/auth/oidc/callback`。
- 密鑰在 Credentials 頁。tabloom 不需要 Keycloak 的管理員帳號。
- 想讓登入頁和 tabloom 長得一樣，見 [deploy/keycloak](deploy/keycloak/README.md)，只影響這個 client。

登入後的規則：

- 第一次登入會自動建立帳號，或連結到同一個 email 的既有帳號。登入本身看不到任何資料，要由資料庫的管理者邀請。
- 只相信登入服務標示為已驗證的 email，否則別人可以填入你的 email 來取得你的帳號。帳號從 AD 或 LDAP 同步時常常沒有標示，畫面會說「沒有可以確認的 email」：請在 Keycloak 的 LDAP 設定開啟 Trust Email，或者在確定使用者**不能自己修改 email** 時設定 `OIDC_TRUST_EMAIL=true`。
- 之後認的是登入服務給的固定識別碼，所以 email 重新發給別人時，新的人不會接手舊帳號。確定是同一個人而要重新連結時，在設定資料庫執行 `update tabloom.users set oidc_issuer = null, oidc_subject = null where email = '…'`。
- 要把資料一次分享給整個部門，按左下角自己的 email →「群組」。登入服務會提供部門時，設定 `OIDC_GROUPS_CLAIM` 為那個欄位的名稱（例如 `groups`；Keycloak 要在 client 加上 Group Membership 的 mapper），群組就能跟著公司帳號，換部門的人下次登入就跟著換，超過 14 天沒登入的人不再算在裡面。沒有的話，由系統管理員在同一個地方加人，或用「部門調整」貼上整份名單。登入服務一下子少給或多給很多人的部門時，tabloom 會先照舊，等系統管理員確認。
- 分享時要用姓名找全公司的同事，請 Keycloak 的管理員給查詢的權限並設定 `DIRECTORY=keycloak`，說明見 [docs/people.md](docs/people.md)。
- 公司帳號每天要重新登入一次，所以在公司停用的人最多一天後就不能再使用。要立刻停用，請在「使用者」按停用。
- 在 tabloom 按登出，也會登出 Keycloak，下次可以換另一個帳號。Keycloak 的 Valid post logout redirect URIs 留空或填 `+` 就可以；填了別的網址，登出時會出現「Invalid redirect uri」。
- 原本的密碼登入仍然保留。第一位管理員先用設定連結設好密碼，登入服務故障時才進得去。

給其他人使用前：

- 用反向代理提供 https，保留原本的 `Host` 標頭，並設定 `TABLOOM_URL=https://…`。
- 要和其他服務共用網域時，可以放在子路徑：`TABLOOM_URL=https://apps.example.com/tabloom/`。反向代理要拿掉 `/tabloom` 再轉給 tabloom，並把沒有結尾斜線的 `/tabloom` 轉到 `/tabloom/`；登入服務的回呼網址也要含路徑。同一個網域的服務由瀏覽器當成同一個網站：cookie 只送給這個路徑，但別的服務的網頁仍然可以用登入的人的身分呼叫 tabloom。所以只和信任的服務放在一起，有真實資料時用自己的網域。
- 設定 `DATABASE_HOSTS`，否則使用者可以讓伺服器連線到內部網路的任何主機。
- 自動化要通知內部的系統時，用 `WEBHOOK_HOSTS` 列出主機，見[通知其他系統](#通知其他系統webhook)；留空時只能通知公開的 https 網址。
- 公司自己的憑證機構（資料庫或登入服務）用 `NODE_EXTRA_CA_CERTS` 指定，要在啟動前的環境變數設定，寫在 `.env` 裡無效。不必關閉憑證驗證。

## 問問看

用一句話問資料，例如「27 吋以上、可以壁掛的有哪些」「上個月每個業務各接了多少」「A 和 B 差多少」。tabloom 把問題轉成篩選條件，再用提問的人自己的權限查詢，所以列出來的一定是表格裡真的有的資料。用了哪些條件、哪些內容沒有用到都會寫出來。

不必設定就能用：內建的規則會比對欄位名稱、選項與內容。同事的說法和表格不同時，在表格的說明裡寫「已下單也叫：成交、接單」，之後兩種說法都聽得懂。放在有 AI 助手的[應用程式平台](docs/platform.md)時，可以改成只問平台的助手，畫面就不放「問問看」。說法比較隨意時，可以改由 AI 模型理解問題，在 `.env` 設定：

```sh
AI_URL=https://ai.example.com/v1    # 相容 OpenAI 格式的服務，會呼叫底下的 /chat/completions
AI_MODEL=…
AI_KEY=…                            # 服務不需要時留空
AI_TIMEOUT=20                       # 最多等幾秒，超過就用內建的規則
```

- 送給模型的只有問題本身，以及提問的人看得到的表格、欄位與選項的名稱，不會送出任何一筆資料。問題裡可能寫到客戶名稱，所以請用公司允許的服務。
- 模型的答案會和內建規則的比對，結果不一樣時，畫面會列出另一種讀法。
- 打開之前，先用 `ux/ask/compare.ts` 比較成績，確定比只用內建的規則準。
- 模型只負責轉換條件。它編出不存在的欄位或選項時不會照做，會列在「沒有用到」；連不上時自動改用內建的規則。

## 用說的改資料

語音只是代替鍵盤：說出聽到什麼，照字面改，名稱、欄位與選項都要是表格裡真的有的，聽不準就不改。改的時候用說話那個人自己的權限。按著才聽，放開就停。

辨識的模型可以換接，在 `.env` 設定；沒有設定就不出現語音按鈕，甘特圖上打一句話照樣能改：

```sh
VOICE_URL=https://voice.example.com/v1   # 相容 OpenAI 的服務，會呼叫底下的 /audio/transcriptions
VOICE_MODEL=…
VOICE_KEY=…                              # 服務不需要時留空
VOICE_TIMEOUT=20                         # 最多等幾秒
```

- 送到這個服務的是按著說的那一句（最長 30 秒的 WAV），以及畫面上的名稱、欄位與選項，專有名詞才聽得準。tabloom 不存聲音，也不記錄說了什麼。
- 不使用瀏覽器內建的語音辨識：它預設會把聲音送到瀏覽器廠商的雲端。
- 瀏覽器只在 https 的網址開放麥克風。放在別的網站的框架裡時，外層還要允許 `microphone`。

## 把大家寫的內容整理成欄位

從一欄自由填寫的文字（例如報修的描述），多出「問題類型、急迫程度」這幾欄，之後就能篩選、分組和畫圖。tabloom 自己不接 AI 模型，由你平常用的 AI 來看：

1. 在表格的「⋯」選「把內容整理成欄位」，寫下要哪幾欄、各有哪些選項。
2. 按「複製給 AI 的話」，貼給你的 AI（先照下一節連上）。它看完每一筆的原文，把結果和依據送回來。
3. 按「看結果」，對的填上，不對的退回去重看。原文不會變，看不出來的留空白，你自己改過的不會被蓋掉。

新增的資料與原文改過的，會列出還有幾筆待填，再請 AI 填一次就好。它讀得到的是那一欄的原文，所以真實資料請只交給公司允許的 AI。

## 定時送出報告

管理者在報告的畫面，或「要處理的」裡的每週整理，按「定時送出」，就能每週或每月自動送出摘要與連結：

- **Teams 頻道**：頻道裡的人不一定有權限，所以內容用管理者的權限產生，存之前先看得到會送出什麼；之後別人也不能改那份報告的內容。網址加密保存，只接受 Microsoft 的網域，伺服器要能連到外部網路。
- **email**：只能寄給這個資料庫的成員，每個人收到的是用他自己的權限產生的內容。架設的人要先在 `.env` 設定公司的郵件伺服器，再重新啟動：

```sh
MAIL_HOST=smtp.example.com
MAIL_PORT=587                     # 25、587，或一開始就加密的 465
MAIL_FROM=tabloom@example.com
MAIL_USER=…                       # 不需要登入時留空；要登入時一定會加密
MAIL_PASSWORD=…
```

沒有設定時只是不能選 email。公司自己的憑證機構用 `NODE_EXTRA_CA_CERTS` 指定。tabloom 停機時錯過的，啟動後補送最近的一次。

## 讓 AI 助理與其他系統使用資料

在資料庫名稱旁的「⋯」建立金鑰，有兩種：

| | 讓我的 AI 幫忙 | 給其他程式或 AI 使用 |
| --- | --- | --- |
| 誰能建立 | 每個人，給自己的 AI 助理用 | 管理者，給大家共用的系統用 |
| 看得到什麼 | 選好的表格，而且本人也看得到的；本人的權限變了就跟著變 | 選好的表格，可以再限制哪幾筆、哪幾欄；不分是誰在問 |
| 能做什麼 | 預設只能查。本人可以勾選「新增與修改資料」與「建立新表」 | 只能查 |
| 多久失效 | 30 天、90 天或一年；重設密碼或帳號停用時馬上失效 | 刪除為止 |

- **AI 助理**：MCP（Streamable HTTP），網址是 `/mcp`。
- **其他系統**：HTTP，說明檔是 `/api/v1/openapi.json`，可以直接匯入支援 OpenAPI 的工具。個人金鑰能做的比較多，要用 `/api/v1/openapi.json?can=write,create,history`。

兩種都用 `Authorization: Bearer 金鑰`，每把金鑰每分鐘最多 300 次：

```sh
curl https://tabloom.example.com/api/v1/tables -H "Authorization: Bearer $KEY"
```

個人金鑰寫入的內容會記成「某人透過某個 AI」，可以復原。預設每次寫入前都先請本人在 tabloom 看過並同意。本人可以自己打開「一般的表直接寫入」，寫好會告訴他，不對就按「改回去」；重要的表、AI 不確定的、數字差很多的、一次很多筆的，還是先等本人同意。它也能看「要處理的」裡可能有錯的資料（`list_doubts`），查過依據後逐項提建議（`suggest_fixes`）；建議不會寫入，由本人決定。要新增欄位、改名、換類型或加選項時（`change_fields`），它會給本人一個連結，本人看過會影響誰、按「對」才改。刪除資料（`remove_rows`）、救回最近 7 天刪掉的（`restore_rows`）與分享給同事（`share_with`，只有管理者）也是給連結、本人按了才算。不管怎麼勾選，都不能刪除欄位，也不能改同事看得到什麼。

個人金鑰還能查一張表在兩個時間之間新增、修改、刪除了哪些（`list_changes`），範圍和本人在畫面上看得到的修改紀錄一樣。不經過 tabloom、直接寫進資料庫的修改沒有紀錄，回覆的 `notCovered` 會說明。共用的金鑰只查得到現在的內容。

欄位名稱看不出意思時，在 tabloom 寫上說明，AI 就不會猜錯。

要寫程式長期從 tabloom 讀資料時，先看[和其他系統的介面約定](docs/contract.md)：保證哪些格式、怎麼升版、兩邊怎麼測。

## 從其他系統送意見進來

系統管理員在「大家的意見」的「從外面送進來」建立金鑰。這把金鑰只能送意見，以及查自己送的那幾則，看不到任何資料，每小時最多 60 則。`shots` 是截圖的 base64，最多 3 張，每張 2 MB；`from` 是提的人。`shots` 與 `from` 都可以不寫。

```sh
curl https://tabloom.example.com/api/v1/feedback -H "Authorization: Bearer $KEY" -H 'content-type: application/json' \
  -d '{"text": "找不到下載的按鈕", "from": "小林"}'          # 回傳 {"id": "12", "state": "new"}
curl https://tabloom.example.com/api/v1/feedback/12 -H "Authorization: Bearer $KEY"
```

`state` 是 `new`（收到了）、`planned`（會改）、`done`（改好了）或 `declined`（這次不改），`reply` 是管理員的回覆。放在公司的應用程式平台時不用金鑰，平台上的程式帶著使用者的身分呼叫就好，意見算那個人提的。

## 通知其他系統（webhook）

在表格的「更多 ⋯」選「自動通知、自動新增」，管理者可以勾「通知其他系統」：某一筆變成符合條件時，把選好的欄位用 `POST` 送到對方的網址。

```json
{ "type": "row.matched", "timestamp": "2026-12-29T08:00:00.000Z",
  "data": { "automation": "已到貨", "table": "採購申請", "id": "12",
    "values": { "品項": "投影機", "數量": "2", "廠商": { "id": "3", "name": "山海精機" }, "標籤": ["急件"] } } }
```

- 每一筆各送一次。數字是文字，才不會失去精確度；欄位改名時，這裡的名稱也會跟著變。`type` 是 `test` 的是管理者按的測試。
- 回覆 2xx 才算收到，10 秒內要回覆。連不上、408、429 與 5xx 會在 1 分鐘、5 分鐘、30 分鐘、2 小時、12 小時後再試；其他的不再試，由管理者按「重送」。不跟著轉址。
- 簽章照 [Standard Webhooks](https://www.standardwebhooks.com/)：`webhook-id`、`webhook-timestamp`、`webhook-signature` 三個標頭，密鑰（`whsec_…`）在「送出的紀錄與簽章」複製。對方可以用現成的套件驗證。重送時 `webhook-id` 不變，用它分辨是不是收過。
- `WEBHOOK_HOSTS` 是逗號分隔的主機，例如 `app.example.com,.lab.example.com,10.0.0.5:8080`；以 `.` 開頭表示整個網域，沒寫連接埠時只開放 80 與 443。列出的主機可以是內部位址，也可以用 http。沒有列出的只能是公開的 https 網址，才不會被用來探測內部網路。伺服器直接連線，不經過 proxy。

## 正式站

在內網的一台 Ubuntu 24.04 上安裝，包含 https、自動更新、備份與還原，步驟見[正式站](docs/deploy.md)。要給大家試用的測試區放在 Kubernetes，見 [Helm chart](deploy/chart/README.md)。公司有自己的應用程式平台、由平台負責登入時，見[放在公司的應用程式平台](docs/platform.md)。

合併到 `main` 且檢查通過後，GitHub Actions 會把打包好的映像檔發布到 `ghcr.io/dc-dept/tabloom:main`。設定 `TRIAL=true` 時，第一位管理員會自動得到示範資料庫，而且只能連線到同一台的資料庫，不要放真實資料。

### 測試區

讓很多人隨意試用時，在試用站（`TRIAL=true`）加上 `PLAYGROUND_URL`，內容和 `TABLOOM_URL` 一模一樣：

- 每個人登入就自動加入共用的示範資料，可以改，也能建立新表。畫面上方寫明這裡是測試區。
- 每天清晨 4 點後整份重建，時區照 `TZ`，沒有設定時是台北。最近半小時有人在改就等他停下來；當時沒有開機，開機後補做。管理員也可以按「現在重建」。不要每天重建時加上 `PLAYGROUND_DAILY=false`，就只在管理員按的時候重建。
- 要由部署的人換上新的示範資料時，設定 `PLAYGROUND_RENEW=2026-12-31T20:00:00+08:00`（寫現在的時間）再重新啟動：示範資料在那之前放的就重建一次，之後重新啟動不會再做。會直接清掉大家改的內容，換之前先說一聲。
- **示範資料庫裡的全部表格都會清掉**，包括同事自己建立的，以及修改紀錄、留言、自動化、金鑰與每個人的限制。帳號、群組、成員與他們的權限不變；另外加入的資料庫不受影響。
- 重建前的表格與畫面留在「示範資料庫（重建前）」，只有負責人看得到，只留最近一次。
- 第一次開啟時不會馬上重建，從下一個清晨開始。已經有人在用的試用站，開啟前先請大家把要留的內容拿走。

正式區不要設定。`PLAYGROUND_URL` 和 `TABLOOM_URL` 不一樣時，伺服器會當作正式區：沒有自動加入，也沒有重建的 API。所以把設定抄到另一個網址不會誤開。

## 匯入、匯出與復原

- 「貼上資料」一次最多 1,000 列，也看得懂 LINE、信件、PDF 與 Markdown 複製來的清單。寫入前會和表格現有的內容比對：空白的格子不會蓋掉原本的內容，比對後才被別人改過的資料會跳過，寫入後可以整批復原。
- 匯出的 CSV 就是畫面上的篩選、排序與欄位。可能被試算表當成公式的文字前面會加上 `'`，匯入時會還原。
- 匯入可以建立新表格，或加到既有的表格；一次最多 50,000 筆、10 MB（有圖片的 .xlsx 可以到 100 MB，裡面的圖片會一起放進同一筆），支援 Excel（.xlsx、.xlsm、舊版 .xls）、LibreOffice（.ods）與 CSV（UTF-8、Big5）。寫入前會先列出不符合欄位類型的內容，任何一筆違反資料庫的限制就全部不寫入。
- Excel 檔在瀏覽器裡讀取，一次匯入一張工作表。公式用上次存檔時的結果，百分比匯入成小數（50% 是 0.5），上下合併的儲存格會補到每一列；設了開啟密碼的檔案要先取消密碼。
- 每筆資料的修改紀錄同樣加密，在設定資料庫保留一年，只有讀得到那筆資料與欄位的人看得到。其他程式直接寫進資料庫的修改不會留下紀錄。
- 刪除的資料會用 `TABLOOM_SECRET` 加密，在設定資料庫保留 7 天，只有刪除的人與管理者能復原。刪除整個表格或欄位則無法復原。
- 「回看某一天的樣子」用修改紀錄從現在往回推，能看一年內任何一天結束時的整張表，只能看、不能改。為了這個用途，刪除的內容也會加密留在修改紀錄裡一年，只有管理者與刪除的人看得到。

## 測試

```sh
npm run typecheck
npm test
```

測試需要一個 `tabloom_test` 資料庫，或用 `TEST_DATABASE_URL` 指定；帳號要有 `CREATEROLE`。測試會清空其中的 `tabloom` 與 `tabloom_test` schema。

`npm run ux` 用瀏覽器走過新手任務，需要另外一個 `tabloom_ux` 資料庫（每次都會清空）與 Chrome。設定 `KEYCLOAK_URL` 時也會測試公司帳號登入：要用拋棄式的 Keycloak（`start-dev`，管理員帳密都是 `admin`），測試會在裡面建立假帳號。自動檢查每次都會執行。開發方式見 [docs/loop.md](docs/loop.md)。

表格結構以使用者的 PostgreSQL 為準。它表達不了的設定（單選的選項、多行文字、檢視）存在 tabloom 自己的設定資料庫，不寫進使用者的資料庫。
