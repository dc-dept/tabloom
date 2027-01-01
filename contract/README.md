# 介面約定的範例

[和其他系統的介面約定](../docs/contract.md)的範例回應，全部是虛構的內容。`v1/` 是 `/api/v1`，一個檔案一種情況。

| 欄位 | 內容 |
| --- | --- |
| `about` | 這是什麼情況 |
| `request` | 怎麼呼叫；`path` 接在 `/api/v1` 後面，中文要做網址編碼 |
| `key` | 用另一種金鑰才會這樣，例如到期的；`lists`、`company` 是要附名單的那兩把；沒有寫就是一般的 |
| `status`、`headers` | 狀態碼，以及要看的標頭 |
| `body` | 回應裡約定保證的部分 |

讀資料的系統拿來測自己的讀取程式時：

- 實際的回應還有別的內容，這裡沒有列，程式要能略過。
- `error`、`how`、`when`、`cannot`、`partial`、`mustSay`、`problems`、`confidentialNote` 是給人看的說明，文字會改，不要比對。
- `nextOffset`、`notices`、`sets`、`rules`、`options`、`alsoCalled`、`cannot`、`partial`、`groups`、`mustSay`、`keyExpires`、`everyone`、`except` 沒有時整個不出現，不是 `null`。
- 名單與版本的編號在這裡寫成「名單 1」「版本」，實際是一串英文數字，權限或人變了就不同；只用來比對。回報的 `day` 換成當天才收。
- 網址裡的 `tabloom.example.com` 與資料庫編號 `3` 是假的。
- 用固定的 commit，並記下是哪一個。

tabloom 這邊由 `test/contract.test.ts` 建立一樣的資料、實際呼叫後比對。對不上時先看約定的[要改的時候](../docs/contract.md#要改的時候)，不要直接改範例。
