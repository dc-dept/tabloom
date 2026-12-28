import type { Field } from '../../shared/types.ts'

// 從欄位名稱猜用途，只用來先選好預設值與給建議，猜錯了使用者可以改。
export const STARTS = /開始|起|借出|到職|進場|start|from/i
export const ENDS = /結束|完成|完工|歸還|截止|到期|預計|迄|離場|end|due|until/i
export const PICTURES = /圖片|圖檔|^圖$|照片|相片|封面|image|photo|picture/i
/** 同一個人、同一間會議室的事，時間才會撞在一起。 */
export const WHO = /負責|承辦|擔當|執行|人員|窗口|同事|師傅|廠商|借用人|會議室|場地|設備|車/
/** 每一筆自己的總額；單價、數量加起來多半不是要問的。 */
export const isTotal = (f: Field) => /金額|費|總|小計|合計|支出|收入|營收|花/.test(f.name) && !/單價|數量/.test(f.name)
/** 加起來有意思的數字；評分、年份加起來沒有意思。 */
/** 狀態裡代表「不用再管」的那一種。 */
export const DONE = /^(已?完成|已?結案|已?結束|已處理|已歸還|已修好|已付款|已關閉)$/
export const isMoney = (f: Field) => f.kind === 'number' && (!!f.look?.prefix || /費|金額|價|預算|成本|支出|收入|營收|花|數量|時數|薪/.test(f.name))
/** 還沒發生、拿來和實際比的數字，例如「預算」。 */
export const PLANNED = /預算|預估|預計|目標|計[畫劃]|原[定訂本]|去年|上期/
/** 事情發生的那一天；預定、到期與生日說不出資料是哪一段期間。 */
export const happened = (fields: Field[]) => fields.find((f) => (f.kind === 'date' || f.kind === 'datetime') && !ENDS.test(f.name) && !/下次|下一次|下回|有效|續約|上次|生日|到職|建立|確認/.test(f.name))
