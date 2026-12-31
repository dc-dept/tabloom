import type { SampleValue } from './templates.ts'
import type { FieldKind } from '../types.ts'

/**
 * 動手練習：從頭到尾是同一個故事，由淺入深十關。北斗是一顆虛構的 SSD 控制晶片，從填一筆測試，練到回答客戶。
 * 示範資料（server/learn/demoStory.ts）說的是同一個故事，但這裡的表比較小，也只有自己看得到。
 * 導讀（tour.ts）只帶人看；這裡讓人真的動手，做對了沒有由伺服器看資料判斷（server/learn/practice.ts），不管用什麼方法做到。
 * 這個 repo 是公開的，客戶、人名、數字都是編造的。
 */
export const PRACTICE_PREFIX = '練習-', PRACTICE_GROUP = '練習'
/** 這麼多天沒有接著練，練習的表格就自動清掉。 */
export const PRACTICE_DAYS = 30

/** 畫面上要按的一樣東西，旁邊畫成按鈕的樣子，畫面上也圈出來；at 是只看字找不到時的位置。 */
export interface Press { press: string; /** 找不到時，也可能是這幾個字。 */ or?: string; /** 只找這一個，找不到就不圈。 */ only?: true; at?: string; /** at 找到好幾個時，寫著這幾個字的那一個。 */ has?: string; /** 還沒按過的時候，先按它再做後面的。 */ first?: true; /** 後面那一項填在這裡，畫在同一行。 */ fill?: true; /** 看得到這個就是已經做過了，不再圈。 */ until?: string; /** 改成別的就好，不管改成什麼。 */ change?: true; /** 存好的畫面，寫著這幾個字的那一個。 */ tab?: true; /** 把這一格清空。 */ clear?: true }
/** 某一格：這一列的第一欄寫 row，在 field 那一欄。 */
export interface Cell { cell: string; field: string; /** 沒說改成什麼，和原來不一樣就算改好。 */ change?: true; /** 好幾列都是 cell 時，還寫著這個的那一列。 */ has?: string }
/** 自己打的字、選的項目，或拖曳。 */
export interface Act { act: string; at?: string; /** 寫著這幾個字的那一個。 */ has?: string; /** 要按的是它裡面的這個。 */ on?: string; until?: string }
export type Move = Press | Cell | Act

export interface PracticeStep {
  id: string
  /** 在哪一張表上做；沒有寫就是還沒有表格。 */
  at?: string
  /** 要做到什麼。 */
  goal: string
  /** 依序做哪些，畫成一串按鈕；人不會細讀長句子，所以不寫成文字。 */
  way: Move[]
  /** 手機上的做法不一樣時。 */
  phone?: Move[]
  /** 存好的畫面要剛好篩成這樣；少了哪一項就說出來。 */
  keep?: Record<string, string>
  /** 做這一步要用的檔案。 */
  give?: true
  /** 這一步演誰；換人時才寫。 */
  as?: 'PM' | '業務'
  /** 只有資料庫的管理者做得到，其他人沒有這一步。 */
  owner?: true
  /** 要在它做完之後才算。 */
  after?: string
}
export interface PracticeLevel { no: number; name: string; /** 這一關要回答的問題。 */ story: string; steps: PracticeStep[] }

const press = (text: string, at?: string, has?: string): Press => ({ press: text, ...(at && { at }), ...(has && { has }) }), act = (text: string, at?: string, has?: string): Act => ({ act: text, ...(at && { at }), ...(has && { has }) }), cell = (row: string, field: string): Cell => ({ cell: row, field })
/** 視窗裡的一格：在 label 填或選 value。 */
const fill = (label: string, value: string): Move[] => [{ press: label, fill: true }, act(value)]
const column = (name: string) => `.grid thead [data-field="${name}"] button`, head = (name: string) => press(name, column(name))
const ADD_FIELD = press('＋ 新增欄位', '[data-guide~=add-field]'), DRAW = press('＋ 圖表、日曆…', '[data-guide~=views]'), until = (seen: string): Press => ({ ...DRAW, until: seen }), MORE = press('更多 ⋯', '[aria-label=表格選項]'), ADD = press('＋ 新增一筆', '[data-guide~=add]')

/** 「＋ 圖表、日曆…」裡的一種。 */
const layout = (name: string): Press => ({ ...press(name, '.layouts button'), has: name })
/** 選欄位；until 出現就是選好了。 */
const pick = (field: string, until?: string): Act => ({ ...act(field, '.field-choices button', field), ...(until && { until }) })
/** 按「篩選」；都篩好了就不再圈，改圈後面的「存起來」。 */
const filterBy = (keep: Record<string, string>): Press => ({ ...press('篩選'), at: '[data-guide~=filter]', until: `[data-guide~=filter]${Object.entries(keep).map(([f, v]) => `[data-chosen*="${f}：${v}"]`).join('')}` })
/** 存成新的畫面；已經存過、只是少了一項的，更新它就好。 */
const KEEP: Press = { press: '把這個畫面存起來', or: '更新「' }
/** 表單上的一題。 */
const ask = (name: string) => `.form-sheet [data-question="${name}"]`
/** 篩選的第幾個條件。 */
const nth = (n: number) => `:nth-child(${n} of .condition)`, when = (n: number, field: string, op: string): Move[] => [pick(field, nth(n)), { press: '條件', at: `${nth(n)} select[aria-label=條件]`, fill: true }, act(op)]

/** 把一個選項改名；改成一樣的就合併。 */
const renamed = (from: string, to: string): Move[] => [{ press: from, at: `dialog input[value="${from}"]`, fill: true, change: true }, act(to)]
/** 甘特圖上的那一條。 */
const bar = (name: string) => `.time-bar:has(button[aria-label^="${name}"])`
/** 寬表的一格：第幾列、第幾格。 */
const wide = (name: string, at: string, value: string): Move[] => [{ press: name, at: `.wide-page [data-cell="${at}"]`, fill: true, first: true }, act(value)]
/** 手機上點一格，會打開一張小卡片，一段一段填。 */
const tapWide = (name: string, at: string, ...parts: [string, string][]): Move[] => [{ press: name, at: `.wide-page [data-cell="${at}"]`, until: '.cell-panel' }, ...parts.flatMap(([f, v]) => fill(f, v)), press('完成', '.cell-panel-do button', '完成')]

/** 退回練習的那一件；同一頁也有別張表等同意的，不能圈到那裡去。 */
const MINE_ONLY = '.todo-card[data-practice="對外說法"]'
const REFUSE: Move[] = [{ press: '退回', at: `${MINE_ONLY} .ask-actions button:last-child`, until: `${MINE_ONLY} .report-form` }, { press: '為什麼退回', at: `${MINE_ONLY} .report-form label`, fill: true }, act('最差只有 91.8'), press('退回給', `${MINE_ONLY} .report-form .primary`)]

export const STAGES = [{ name: '入門：把一張表顧好', from: 1 }, { name: '進階：連起來，換個樣子看', from: 4 }, { name: '高手：自動把關，交給大家', from: 7 }, { name: '綜合挑戰：自己想怎麼做', from: 9 }] as const
/** 從這一關開始要自己想，問了才指。 */
export const CHALLENGE = 9

export const LEVELS: PracticeLevel[] = [
  { no: 1, name: '填一張表', story: '測試做完了，把 Excel 變成一張表。', steps: [
    { id: 'import', give: true, goal: '把 Excel 變成一張表', way: [press('＋ 新增表格', '.side-menu[data-use=new-table] > button, .bottombar button:last-child'), press('匯入 Excel 或 CSV'), act('放進練習檔', '.file-pick'), press('檢查')] },
    { id: 'slip', at: '測試紀錄', goal: '先故意改錯：84.3 改成 0', way: [cell('SP-032 第 1 次', '實測值'), act('0'), act('Enter')] },
    { id: 'undo', at: '測試紀錄', after: 'slip', goal: '改錯了，變回來', way: [press('復原', '[data-guide~=undo]')] },
    { id: 'edit', at: '測試紀錄', goal: '45 少打小數點，改成 4.5', way: [cell('SP-039 第 2 次', '實測值'), act('4.5'), act('Enter')] },
    { id: 'add', at: '測試紀錄', goal: '加上「SP-032 第 3 次」：84.6', way: [ADD, act('SP-032 第 3 次'), act('Enter'), cell('SP-032 第 3 次', '實測值'), act('84.6')], phone: [ADD, ...fill('測試', 'SP-032 第 3 次'), ...fill('實測值', '84.6')] },
  ] },
  { no: 2, name: '做成清單', story: '每個人寫的結果都不一樣，怎麼統計？', steps: [
    { id: 'choice', at: '測試紀錄', goal: '「結果」改成用選的', way: [head('結果'), press('改名稱、類型或選項'), ...fill('類型', '單選')] },
    { id: 'merge', at: '測試紀錄', after: 'choice', goal: '七種寫法，只留「達標」和「未達標」', way: [head('結果'), press('改名稱、類型或選項'), ...['OK', '過了', 'pass'].flatMap((o) => renamed(o, '達標')), ...['NG', '沒過'].flatMap((o) => renamed(o, '未達標'))] },
    { id: 'form', at: '測試紀錄', after: 'merge', goal: '做表單，未達標一定要寫原因', way: [DRAW, layout('表單'), { press: '依答案決定', at: '[aria-label="「原因」依答案決定"]', until: '.form-rule' }, ...fill('一定要填嗎', '看「結果」的答案'), press('未達標', '.form-rule .ideas button', '未達標')] },
    { id: 'fill', at: '測試紀錄', after: 'form', goal: '填一筆未達標，故意不寫原因', way: [{ press: '表單', tab: true, until: '.form-sheet' }, { press: '測試', at: `${ask('測試')} > label`, fill: true }, act('SP-041 第 4 次'), { press: '結果', at: `${ask('結果')} > label`, until: '.form-sheet .choices' }, act('未達標', '.form-sheet .choices li', '未達標'), { ...press('送出', '.form-actions .primary'), until: `${ask('原因')}[data-wrong=true]` }, { press: '原因', at: `${ask('原因')} > label`, fill: true }, act('背景整理太久'), press('送出', '.form-actions .primary')] },
  ] },
  { no: 3, name: '找資料', story: '主管問：哪些還沒達標，卡在誰？', steps: [
    { id: 'filter', at: '規格', goal: '只看未達標的，存成「開會用」', keep: { 結果: '未達標' }, way: [filterBy({ 結果: '未達標' }), ...when(1, '結果', '是'), act('未達標', '.choices li', '未達標'), KEEP, ...fill('名稱', '開會用')] },
    { id: 'group', at: '規格', after: 'filter', goal: '「開會用」照負責人分開', way: [{ press: '開會用', first: true, tab: true }, { ...press('分組', '[data-guide~=group]'), until: '[data-guide~=group][data-chosen="負責人"]' }, pick('負責人'), press('更新「開會用」')] },
    { id: 'who', at: '規格', goal: '吳思齊卡最多，他的兩條都勾「優先」', way: ['SP-032', 'SP-041'].map((s) => cell(s, '優先')) },
  ] },
  { no: 4, name: '兩張表相連', story: '客戶這條需求，現在做到哪裡？', steps: [
    { id: 'need', at: '規格', goal: '「需求」改成從需求表挑', way: [head('需求'), press('改成從另一張表挑選')] },
    { id: 'spec', at: '工作單', goal: '「規格」改成從規格表挑', way: [head('規格'), press('改成從另一張表挑選')] },
    { id: 'miss', at: '工作單', after: 'spec', goal: '「FW-140」漏填規格，補上 SP-032', way: [cell('FW-140', '規格'), act('SP-032')] },
    { id: 'count', at: '需求', after: 'need', goal: '自動數出每條需求達標幾條', way: [ADD_FIELD, ...fill('名稱', '達標幾條'), ...fill('類型', '統計「練習-規格」'), ...fill('算哪一種的', '只算「達標」的')] },
  ] },
  { no: 5, name: '用寬表填', story: '哪個容量在高溫時會變慢？', steps: [
    { id: 'wide', at: '高溫速度', goal: '排成寬表，寫入和讀取寫在同一格', way: [until('.wide-page'), layout('寬表'), { press: '＋ 把幾欄寫在同一格', until: '.set-form, .wide-set' }] },
    { id: 'mark', at: '高溫速度', after: 'wide', goal: '寫入低於 90 就變色', way: [press('怎麼排'), press('調整', '.wide-set .link'), { press: '＋ 設標準', at: '.set-parts li:first-child .set-part .link', until: '.set-parts .mark' }, { press: '條件', at: '.set-parts select[aria-label=條件]', fill: true }, act('小於'), { press: '多少', at: '.set-parts .against input', fill: true }, act('90')] },
    { id: 'cells', at: '高溫速度', after: 'wide', goal: '補上 45°C、8TB：寫入 84、讀取 93', way: wide('45°C，8TB', '2-7', '84/93'), phone: tapWide('45°C，8TB', '2-7', ['寫入%', '84'], ['讀取%', '93']) },
    { id: 'fix', at: '高溫速度', after: 'wide', goal: '25°C、2TB 的 9.8 改成 98', way: wide('25°C，2TB', '0-3', '98'), phone: tapWide('25°C，2TB', '0-3', ['寫入%', '98']) },
    { id: 'turn', at: '高溫速度', after: 'wide', goal: '換個排法：每一列改成容量', way: [{ press: '各溫度的寫入%', first: true, tab: true }, { press: '怎麼排', until: '.draft' }, { press: '每一列', at: '.wide-setup select[aria-label=每一列]', fill: true }, act('容量'), press('更新「各溫度的寫入%」')] },
  ] },
  { no: 6, name: '在圖上改資料', story: '韌體晚一週，還趕得上送樣嗎？', steps: [
    { id: 'gantt', at: '工作單', goal: '甘特圖：「過熱降速」拉長一週', way: [until('.timeline'), layout('時間軸'), act('拖右邊', bar('過熱降速'))], phone: [until('.timeline'), layout('時間軸'), act('按「過熱降速」', bar('過熱降速')), { press: '預計完成日', fill: true, change: true }, act('往後一週')] },
    { id: 'order', at: '工作單', after: 'gantt', goal: '「連續寫入測試」排到它後面', way: [until('.timeline'), layout('時間軸'), act('整條往右拖', bar('連續寫入測試'))], phone: [until('.timeline'), layout('時間軸'), act('按「連續寫入測試」', bar('連續寫入測試')), { press: '開始日', fill: true, change: true }, act('過熱降速完成之後'), { ...cell('連續寫入測試', '預計完成日'), change: true }, act('也往後一週')] },
    { id: 'bar', at: '變更單', goal: '長條圖：哪張變更單等最久', way: [until('.chart-page'), layout('圖表'), press('用這張表的其他欄位'), ...fill('依哪個欄位分類', '單號'), ...fill('算什麼', '等了幾天：加總')] },
  ] },
  { no: 7, name: '自動計算和把關', story: '新韌體測完了，真的達標了嗎？', steps: [
    { id: 'old', at: '測試紀錄', goal: '舊韌體的三筆，勾「不採用」', way: [1, 2, 3].map((n) => cell(`SP-032 第 ${n} 次`, '不採用')) },
    { id: 'worst', at: '規格', goal: '自動找出最差的一次', way: [ADD_FIELD, ...fill('名稱', '最差實測'), ...fill('類型', '統計「練習-測試紀錄」'), ...fill('統計什麼', '實測值：最小'), ...fill('算哪一種的', '只算沒有勾選的')] },
    { id: 'margin', at: '規格', after: 'worst', goal: '自動算餘裕：最差實測 − 目標', way: [ADD_FIELD, ...fill('名稱', '餘裕'), ...fill('類型', '自動計算'), { press: '從哪個欄位開始算', at: '[aria-label=從哪個欄位開始算]', fill: true }, act('最差實測'), { press: '怎麼算', at: '[aria-label="第 1 步怎麼算"]', fill: true }, act('減去'), { press: '用什麼算', at: '[aria-label="第 1 步用什麼算"]', fill: true }, act('目標'), press('有一格空白就先不算')] },
    { id: 'judge', at: '規格', after: 'margin', goal: '餘裕 0 以上，自動寫「達標」', way: [ADD_FIELD, ...fill('名稱', '判定'), ...fill('類型', '自動計算'), press('照數字分等級'), press('✕ 多的', '[aria-label="移除第 3 級"]'), press('✕ 多的', '[aria-label="移除第 2 級"]'), { press: '看哪一欄', at: '[aria-label=看哪一欄的數字]', fill: true }, act('餘裕'), { press: '從幾開始', at: '[aria-label="第 1 級從幾開始"]', fill: true }, act('0'), { press: '叫什麼', at: '[aria-label="第 1 級叫什麼"]', fill: true }, act('達標'), { press: '其他的', at: '[aria-label=其他的叫什麼]', fill: true }, act('未達標')] },
    { id: 'twice', at: '測試紀錄', goal: '同一次測試，不能登記兩遍', way: [MORE, press('避免重複或撞期'), press('重複的資料', '.rule-kinds label'), press('測試', '.same label', '測試')] },
  ] },
  { no: 8, name: '和同事一起用', story: '哪個數字可以給業務看？', steps: [
    { id: 'spare', as: 'PM', at: '對外說法', goal: '最差 91.8，留 0.8 的餘裕', way: [cell('過熱不降速', '餘裕'), act('0.8')] },
    { id: 'say', as: 'PM', at: '對外說法', after: 'spare', goal: '寫下業務能說的話，改成「可以對外」', way: [cell('過熱不降速', '對外說法'), act('45°C 維持 91% 以上'), cell('過熱不降速', '狀態'), act('可以對外')] },
    { id: 'reply', as: '業務', at: '對外說法', after: 'say', goal: '找出海豚雲端今天能回的，存起來', keep: { 客戶: '海豚雲端', 狀態: '可以對外' }, way: [filterBy({ 客戶: '海豚雲端', 狀態: '可以對外' }), ...when(1, '客戶', '是'), act('海豚雲端', '.choices li', '海豚雲端'), { press: '＋ 再加一個條件', first: true, until: `.field-choices, ${nth(2)}, [data-guide~=filter][data-chosen*="狀態："]` }, ...when(2, '狀態', '是'), act('可以對外', '.choices li', '可以對外'), KEEP, ...fill('名稱', '可以回客戶的')] },
    { id: 'refuse', as: 'PM', owner: true, after: 'say', goal: '有人想寫成 93%，退回去', way: [press('要處理的', '[data-guide~=todo]'), ...REFUSE], phone: [press('所有表格', '.bottombar button:last-child'), press('要處理的', '[data-guide~=todo]'), ...REFUSE] },
  ] },
  { no: 9, name: '客戶改口了', story: '客戶改口：45°C 改成 50°C。怎麼回？', steps: [
    { id: 'ask', as: '業務', at: '客戶改需求', goal: '登記：過熱不降速，改成 50°C', way: [ADD, act('過熱不降速'), act('Enter'), cell('過熱不降速', '改成什麼'), act('50°C')], phone: [ADD, ...fill('改了什麼', '過熱不降速'), ...fill('改成什麼', '50°C')] },
    { id: 'mark', as: 'PM', at: '規格', goal: 'CR-012 的四條規格，都勾「要重新確認」', way: ['SP-031', 'SP-032', 'SP-033', 'SP-034'].map((s) => cell(s, '要重新確認')) },
    { id: 'plan', as: 'PM', at: '工作單', goal: '「過熱降速」延後一週，「連續寫入測試」排在它後面', way: [{ ...cell('過熱降速', '預計完成日'), change: true }, act('往後一週'), { ...cell('連續寫入測試', '開始日'), change: true }, act('過熱降速完成之後'), { ...cell('連續寫入測試', '預計完成日'), change: true }, act('也往後一週')] },
    { id: 'answer', as: 'PM', at: '對外說法', goal: '更新說法：45°C 照舊，50°C 還在驗證', way: [cell('過熱不降速', '對外說法'), act('45°C 維持 91% 以上，50°C 還在驗證')] },
  ] },
  { no: 10, name: '把舊資料搬進來', story: '以前記在四份 Excel 裡，怎麼搬才不會漏？', steps: [
    { id: 'move', give: true, goal: '四份一起搬，客戶名單以業務的為準', way: [press('＋ 新增表格', '.side-menu[data-use=new-table] > button, .bottombar button:last-child'), press('匯入 Excel 或 CSV'), act('四份一起放進來', '.file-pick'), press('用「業務的客戶名單」', '.segments button', `用「${PRACTICE_PREFIX}業務`)] },
    { id: 'list', at: '客戶名單', after: 'move', goal: '核對：山貓伺服器歸周以恆，一共 5 家', way: [cell('山貓伺服器', '業務'), act('周以恆')] },
    { id: 'need', at: '客戶需求', after: 'move', goal: '「客戶」改成從客戶名單挑', way: [head('客戶'), press('改成從另一張表挑選')] },
    { id: 'run', at: '測試紀錄', after: 'move', goal: '「需求」改成從客戶需求挑', way: [head('需求'), press('改成從另一張表挑選')] },
    { id: 'merge', at: '測試紀錄', after: 'move', goal: '應該 14 筆，搬進來 15 筆：合併登記兩次的', way: [press('勾起同樣的兩筆', '.grid input[aria-label="選取「閒置更省電 第 2 次」"]:not(:checked)'), press('合併成一筆', '.selected-rows button', '合併成一筆')], phone: [{ press: '選取', at: '.pick-line .link', until: '.grid tbody input[type=checkbox]' }, press('勾起同樣的兩筆', '.grid input[aria-label="選取「閒置更省電 第 2 次」"]:not(:checked)'), press('合併成一筆', '.selected-rows button', '合併成一筆')] },
    { id: 'guard', at: '測試紀錄', after: 'merge', goal: '正式用之前：同一次測試，不能登記兩遍', way: [MORE, press('避免重複或撞期'), press('重複的資料', '.rule-kinds label'), press('測試', '.same label', '測試')] },
  ] },
]
/** 這一關這個人要做的每一步。 */
export const stepsOf = (level: number, owner: boolean): PracticeStep[] => (LEVELS[level - 1]?.steps ?? []).filter((s) => owner || !s.owner)

/** 每一關在哪張表開始。 */
export const startAt = (level: number) => stepsOf(level, true)[0]?.at

/** 正在練的那一關。steps 是做到的；tables 是每張練習的表現在的名稱。 */
export interface PracticeNow { level: number; steps: string[]; tables: Record<string, string> }
/** done 是過了哪幾關。owner 是不是這個資料庫的管理者。 */
export interface Practice { done: number[]; now: PracticeNow | null; owner: boolean; /** 這一關的練習檔各叫什麼，匯入後就是表格的名稱；順序和 FILES 一樣。 */ sheets: string[] }

// ---- 第一關要匯入的檔案；之後的「測試紀錄」都從這一份來 ----

const day = (n: number): SampleValue => ({ day: n })
/** 漏掉的那一筆，和少打小數點的那一筆，由第一關補好。 */
export const MISSING = 'SP-032 第 3 次', TYPO = 'SP-039 第 2 次'
/** 測試、規格、實測值、單位、結果、測試日、原因。 */
export const RUNS: [string, string, number, string, string, SampleValue, string][] = ([
  ['SP-031', '瓦', -14, [[7.4, 'OK'], [7.5, 'OK'], [7.4, '過了']]],
  ['SP-032', '%', -14, [[84.3, 'NG'], [84, '沒過'], [84.6, 'NG']]],
  ['SP-033', '°C', -13, [[1.2, 'pass'], [1.4, 'pass'], [1.3, '達標']]],
  ['SP-034', '%', -12, [[84.1, '沒過'], [83.8, 'NG'], [84.4, '未達標']]],
  ['SP-038', '秒', -9, [[0.38, 'OK'], [0.4, '過了'], [0.39, '達標']]],
  ['SP-039', '秒', -7, [[4.6, 'NG'], [4.5, '未達標'], [4.7, '沒過']]],
  ['SP-041', '微秒', -4, [[412, 'NG'], [398, 'NG'], [405, '未達標']]],
] as [string, string, number, [number, string][]][]).flatMap(([spec, unit, at, runs]) => runs.map(([value, result], i): [string, string, number, string, string, SampleValue, string] => [`${spec} 第 ${i + 1} 次`, spec, value, unit, result, day(at), '']))
export const RUN_FIELDS: [string, FieldKind][] = [['測試', 'text'], ['規格', 'text'], ['實測值', 'number'], ['單位', 'text'], ['結果', 'text'], ['測試日', 'date'], ['原因', 'text']]
/** 下載的練習檔：少一筆，錯一格。 */
export const SHEET = RUNS.filter(([name]) => name !== MISSING).map((t) => (t[0] === TYPO ? t.with(2, 45) : t) as typeof t)

// ---- 第十關要搬的四份舊檔案 ----

/** 客戶、行業、業務。兩份名單各有一家對方沒有的，山貓伺服器換了業務，只有業務那份改了。 */
const MINE: string[][] = [['海豚雲端', '雲端服務', '林予安'], ['山貓伺服器', '伺服器品牌', '林予安'], ['白鷺儲存', '儲存設備', '林予安'], ['赤松電信', '電信機房', '周以恆']]
const THEIRS: string[][] = [['海豚雲端', '雲端服務', '林予安'], ['山貓伺服器', '伺服器品牌', '周以恆'], ['白鷺儲存', '儲存設備', '林予安'], ['銀杏醫療', '醫療設備', '許若晴']]
const ASKED: string[][] = [['斷電不掉資料', '海豚雲端'], ['閒置更省電', '海豚雲端'], ['過熱不降速', '海豚雲端'], ['寫入更耐久', '白鷺儲存'], ['開機更快', '山貓伺服器'], ['讀取延遲更穩', '赤松電信'], ['資料加密', '銀杏醫療']]
/** 登記了兩次的那一筆。 */
export const TWICE = '閒置更省電 第 2 次'
const TESTED: string[][] = ASKED.flatMap(([need], i) => [1, 2].map((n) => [`${need} 第 ${n} 次`, need!, ['蔡明哲', '吳思齊', '黃亭瑜'][(i + n) % 3]!, i < 2 || n === 1 && i > 4 ? '達標' : '未達標'])).flatMap((t) => (t[0] === TWICE ? [t, t] : [t]))

/** 練習檔：匯入後是哪一張表，用欄位和第一欄認出來。 */
export interface GivenFile { name: string; part: string; fields: [string, FieldKind][]; rows: SampleValue[][] }
const plainFields = (...names: string[]): [string, FieldKind][] => names.map((n) => [n, 'text'])
export const FILES: Record<number, GivenFile[]> = {
  1: [{ name: '測試紀錄', part: '測試紀錄', fields: RUN_FIELDS, rows: SHEET }],
  10: [
    { name: '我的客戶名單', part: '客戶名單', fields: plainFields('客戶', '行業', '業務'), rows: MINE },
    { name: '業務的客戶名單', part: '客戶名單', fields: plainFields('客戶', '行業', '業務'), rows: THEIRS },
    { name: '客戶需求', part: '客戶需求', fields: plainFields('需求', '客戶'), rows: ASKED },
    { name: '測試紀錄', part: '測試紀錄', fields: plainFields('測試', '需求', '測試人', '結果'), rows: TESTED },
  ],
}
