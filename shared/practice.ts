import type { SampleValue } from './templates.ts'
import type { FieldKind } from './types.ts'

/**
 * 動手練習：從頭到尾都是「辦一場活動」，由淺入深九關。
 * 導讀（tour.ts）只帶人看；這裡讓人真的動手，做對了沒有由伺服器看資料判斷（server/practice.ts），不管用什麼方法做到。
 * 這個 repo 是公開的，內容全部是編造的。
 */
export const PRACTICE_PREFIX = '練習-', PRACTICE_GROUP = '練習'
/** 這麼多天沒有接著練，練習的表格就自動清掉。 */
export const PRACTICE_DAYS = 30

/** 畫面上要按的一樣東西，旁邊畫成按鈕的樣子，畫面上也圈出來；at 是只看字找不到時的位置。 */
export interface Press { press: string; at?: string; /** at 找到好幾個時，寫著這幾個字的那一個。 */ has?: string; /** 還沒按過的時候，先按它再做後面的。 */ first?: true; /** 後面那一項填在這裡，畫在同一行。 */ fill?: true; /** 看得到這個就是已經做過了，不再圈。 */ until?: string; /** 改成別的就好，不管改成什麼。 */ change?: true; /** 存好的畫面，寫著這幾個字的那一個。 */ tab?: true; /** 把這一格清空。 */ clear?: true }
/** 某一格：這一列的第一欄寫 row，在 field 那一欄。 */
export interface Cell { cell: string; field: string; /** 好幾列都是 cell 時，還寫著這個的那一列。 */ has?: string }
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
  /** 做這一步要用的檔案。 */
  give?: 'sheet' | 'photo'
  /** 只有資料庫的管理者做得到，其他人沒有這一步。 */
  owner?: true
  /** 要在它做完之後才算。 */
  after?: string
}
export interface PracticeLevel { no: number; name: string; steps: PracticeStep[] }

const press = (text: string, at?: string): Press => ({ press: text, ...(at && { at }) }), act = (text: string, at?: string, has?: string): Act => ({ act: text, ...(at && { at }), ...(has && { has }) }), cell = (row: string, field: string): Cell => ({ cell: row, field })
/** 視窗裡的一格：在 label 填或選 value。 */
const fill = (label: string, value: string): Move[] => [{ press: label, fill: true }, act(value)]
/** 圖表上面「依哪個欄位」那一格。 */
const BY = (field: string): Move[] => [{ press: '依', at: '[aria-label=依哪個欄位分類]', fill: true }, act(field)]
const column = (name: string) => `.grid thead [data-field="${name}"] button`, head = (name: string) => press(name, column(name))
const ADD_FIELD = press('＋ 新增欄位', '[data-guide~=add-field]'), DRAW = press('＋ 圖表、日曆…', '[data-guide~=views]'), until = (seen: string): Press => ({ ...DRAW, until: seen }), MORE = press('更多 ⋯', '[aria-label=表格選項]'), ADD = press('＋ 新增一筆', '[data-guide~=add]'), TOOLS = press('上色、提醒、下載…', '[data-guide~=remind]')

/** 「＋ 圖表、日曆…」裡的一種。 */
const layout = (name: string): Press => ({ ...press(name, '.layouts button'), has: name })
/** 選欄位；until 出現就是選好了。 */
const pick = (field: string, until?: string): Act => ({ ...act(field, '.field-choices button', field), ...(until && { until }) })
/** 篩選的第幾個條件。 */
const nth = (n: number) => `:nth-child(${n} of .condition)`, when = (n: number, field: string, op: string): Move[] => [pick(field, nth(n)), { press: '條件', at: `${nth(n)} select[aria-label=條件]`, fill: true }, act(op)]
/** 單選的第幾個選項；前一個填好，再按一次「＋ 新增選項」。 */
const option = (n: number, name: string) => act(name, `[placeholder="選項 ${n}"]`), another = (n: number): Press => ({ press: '＋ 新增選項', until: `[placeholder="選項 ${n}"]` })

/** 把一個選項改名。 */
const renamed = (from: string, to: string): Move[] => [{ press: from, at: `dialog input[value="${from}"]`, fill: true, change: true }, act(to)]
/** 手機上「依哪個欄位」收在這裡面。 */
const TOOL: Press = { press: '其他工具', until: '[aria-label=依哪個欄位分類]' }
const BAR: Move[] = [until('.chart-page'), layout('圖表'), press('用這張表的其他欄位'), ...fill('依哪個欄位分類', '項目'), ...fill('算什麼', '上限：加總'), press('改資料')]

export const STAGES = [{ name: '入門：把一張表顧好', from: 1 }, { name: '進階：連起來，換個樣子看', from: 4 }, { name: '高手：自動把關，交給大家', from: 7 }] as const

export const LEVELS: PracticeLevel[] = [
  { no: 1, name: '填一張表', steps: [
    { id: 'import', give: 'sheet', goal: '把 Excel 變成一張表', way: [press('＋ 新增表格', '.side-menu[data-use=new-table] > button, .bottombar button:last-child'), press('匯入 Excel 或 CSV'), act('放進練習檔', '.file-pick'), press('檢查')] },
    { id: 'edit', at: '活動待辦', goal: '「訂便當」換成林小華負責', way: [cell('訂便當', '負責人'), act('林小華'), act('Enter')] },
    { id: 'undo', at: '活動待辦', after: 'edit', goal: '改錯了，變回來', way: [press('復原', '[data-guide~=undo]')] },
    { id: 'add', at: '活動待辦', goal: '加一筆「準備麥克風」', way: [ADD, act('準備麥克風'), act('Enter')], phone: [ADD, ...fill('工作', '準備麥克風')] },
  ] },
  { no: 2, name: '做成清單', steps: [
    { id: 'choice', at: '活動待辦', goal: '「狀態」改成用選的', way: [head('狀態'), press('改名稱、類型或選項'), ...fill('類型', '單選')] },
    { id: 'options', at: '活動待辦', goal: '加一欄「優先」：高、中、低', way: [ADD_FIELD, ...fill('名稱', '優先'), ...fill('類型', '單選'), option(1, '高'), another(2), option(2, '中'), another(3), option(3, '低')] },
    { id: 'date', at: '活動待辦', goal: '「到期日」只能填日期', way: [head('到期日'), press('改名稱、類型或選項'), ...fill('類型', '日期')] },
    { id: 'form', at: '活動待辦', goal: '做表單，「負責人」一定要填', way: [DRAW, layout('表單'), act('☑ 負責人', 'dialog label', '負責人'), act('☑ 必填', '[aria-label="「負責人」必填"]')] },
    { id: 'fill', at: '活動待辦', after: 'form', goal: '填一筆，故意漏掉負責人', way: [{ press: '表單', tab: true, until: '.form-sheet' }, press('送出'), act('被提醒'), act('補上再送')] },
    { id: 'photo', at: '場地', give: 'photo', goal: '替「大禮堂」放照片', way: [ADD_FIELD, ...fill('名稱', '照片'), ...fill('類型', '圖片'), cell('大禮堂', '照片')] },
  ] },
  { no: 3, name: '找資料', steps: [
    { id: 'search', at: '活動待辦', goal: '林小華還沒完成的，都勾「要追」', way: [{ press: '搜尋', at: '.search', first: true, fill: true }, act('林小華'), ...['寄邀請信', '佈置場地', '寫活動紀錄'].map((t) => cell(t, '要追'))] },
    { id: 'filter', at: '活動待辦', goal: '只看 7 天內到期、還沒完成的', way: [{ press: '清空搜尋', at: '.search', first: true, clear: true }, press('篩選', '[data-guide~=filter]'), ...when(1, '到期日', '幾天內到期'), { press: '＋ 再加一個條件', until: `.field-choices, ${nth(2)}` }, ...when(2, '狀態', '不是'), act('完成', '.choices li', '完成'), press('把這個畫面存起來'), ...fill('名稱', '快到期')] },
    { id: 'soon', at: '活動待辦', goal: '這幾筆都勾「這週做」', way: ['設計海報', '寄邀請信', '訂便當', '印議程', '借投影機'].map((t) => cell(t, '這週做')) },
    { id: 'sort', at: '活動待辦', goal: '最晚到期的，備註寫「可以延後」', way: [{ press: '全部資料', first: true, tab: true }, { ...press('排序', '[data-guide~=sort]'), first: true, until: '[data-guide~=sort] [data-active=true], [data-guide~=sort][data-active=true], .condition.sort' }, pick('到期日', '.condition.sort'), { press: '方向', at: 'select[aria-label=方向]', fill: true }, act('從晚到早'), cell('寫活動紀錄', '備註'), act('可以延後')] },
  ] },
  { no: 4, name: '兩張表相連', steps: [
    { id: 'connect', at: '活動待辦', goal: '「負責人」改從同事名單挑', way: [head('負責人'), press('改成從另一張表挑選')] },
    { id: 'lookup', at: '活動待辦', after: 'connect', goal: '旁邊自動帶出「分機」', way: [head('負責人'), press('帶出「負責人」的其他內容'), press('分機')] },
    { id: 'follow', at: '同事名單', after: 'lookup', goal: '王小明的分機換成 2345', way: [cell('王小明', '分機'), act('2345')] },
    { id: 'count', at: '同事名單', after: 'connect', goal: '算出每人負責幾件', way: [ADD_FIELD, ...fill('名稱', '幾件'), ...fill('類型', '統計「練習-活動待辦」')] },
  ] },
  { no: 5, name: '用寬表填', steps: [
    { id: 'spread', at: '活動預算', goal: '六個月改成一格存一筆', way: [head('1月'), press('和別的欄位一起，改成一格存一筆'), press('2月'), press('3月'), press('4月'), press('5月'), press('6月')] },
    { id: 'cells', at: '活動預算', after: 'spread', goal: '照樣填寬表：餐費 3 月、4 月', way: [cell('餐費', '3月'), act('12000'), cell('餐費', '4月'), act('15000')] },
    { id: 'total', at: '活動預算', goal: '「3月」下面自動合計', way: [{ press: '＋ 合計', at: '[aria-label="「3月」的合計"]', fill: true }, act('加總')] },
    { id: 'detail', at: '明細', after: 'spread', goal: '底下是一筆一筆：印刷 4 月多打一個 0', way: [{ ...cell('印刷', '金額'), has: '80,000' }, act('8000')] },
  ] },
  { no: 6, name: '在圖上改資料', steps: [
    { id: 'kanban', at: '活動待辦', goal: '看板：「訂便當」拖到完成', way: [until('.kanban'), layout('看板'), act('拖「訂便當」', '.kanban .card', '訂便當')], phone: [until('.kanban'), layout('看板'), act('按「訂便當」', '.kanban .card', '訂便當'), { ...press('完成', '.panel button'), has: '完成' }] },
    { id: 'gantt', at: '活動待辦', goal: '甘特圖：「佈置場地」拉長幾天', way: [until('.timeline'), layout('時間軸'), act('拖右邊', '.time-bar', '佈置場地')], phone: [until('.timeline'), layout('時間軸'), act('按「佈置場地」', '.time-bar', '佈置場地'), { press: '到期日', fill: true, change: true }, act('往後幾天')] },
    { id: 'bar', at: '活動預算', goal: '長條圖：「餐費」上限拖過 50000', way: [...BAR, { ...act('拖「餐費」', '.chart-page .chart svg g', '餐費'), on: '.fill, path[data-series]' }], phone: [...BAR, { ...act('按住「餐費」往右拖', '.chart-page .chart svg g', '餐費'), on: '.fill, path[data-series]' }] },
    { id: 'pie', at: '明細', goal: '圓餅圖：錢花在哪個項目', way: [until('.chart-page'), layout('圖表'), ...BY('項目'), press('圓餅'), press('更新')], phone: [until('.chart-page'), layout('圖表'), TOOL, ...BY('項目'), press('圓餅'), press('更新')] },
    { id: 'slice', at: '明細', after: 'pie', goal: '點「場地」，2 月改成 20000', way: [press('場地'), act('2 月那張', '.pick .card', '2026/02'), ...fill('金額', '20000')] },
    { id: 'table', at: '明細', goal: '對照表：每個項目、每個月', way: [{ press: '對照表', first: true }, ...BY('月份'), press('調整'), ...fill('橫的放', '項目'), press('另外存成新的'), ...fill('名稱', '項目和月份')], phone: [{ press: '對照表', first: true }, TOOL, ...BY('月份'), press('調整'), ...fill('橫的放', '項目'), press('另外存成新的'), ...fill('名稱', '項目和月份')] },
    { id: 'gallery', at: '場地', goal: '圖庫：每個場地一張照片', way: [until('.gallery'), layout('圖庫')] },
  ] },
  { no: 7, name: '自動計算和把關', steps: [
    { id: 'formula', at: '活動採購', goal: '「金額」自動算：數量 × 單價', way: [ADD_FIELD, ...fill('名稱', '金額')] },
    { id: 'remind', at: '活動待辦', goal: '快到期自動提醒', way: [TOOLS, press('提醒', '[data-use=remind]')] },
    { id: 'loan', at: '設備借用', goal: '沒還的設備，不能再借', way: [MORE, press('避免重複或撞期'), press('重疊的時段'), ...fill('結束', '歸還日')] },
    { id: 'lend', at: '設備借用', after: 'loan', goal: '投影機再借給李大同', way: [act('借借看，會被擋'), cell('王小明', '歸還日'), act('今天歸還'), ADD], phone: [cell('王小明', '歸還日'), act('今天'), ADD, ...fill('借用人', '李大同'), ...fill('設備', '投影機')] },
    { id: 'room', at: '會議室預約', goal: '同一間會議室，時段不能重複', way: [MORE, press('避免重複或撞期'), press('重疊的時段')] },
  ] },
  { no: 8, name: '和同事一起用', steps: [
    { id: 'talk', at: '活動待辦', goal: '在「佈置場地」留言', way: [press('佈置場地', '[aria-label="打開「佈置場地」"]'), { press: '留言', until: '[aria-label=寫留言]' }, act('寫一句', '[aria-label=寫留言]'), press('送出')] },
    { id: 'share', at: '活動待辦', goal: '依負責人分組，存給大家看', way: [press('分組', '[data-guide~=group]'), pick('負責人'), press('把這個畫面存起來'), ...fill('名稱', '依負責人')] },
    { id: 'gate', at: '活動預算', owner: true, goal: '改「上限」要先經過你', way: [MORE, press('修改要先經過同意'), press('只有這幾欄'), press('上限')] },
    { id: 'agree', owner: true, after: 'gate', goal: '同事想改「餐費」，看過再同意', way: [press('要處理的', '[data-guide~=todo]'), press('同意')], phone: [press('所有表格', '.bottombar button:last-child'), press('要處理的', '[data-guide~=todo]'), press('同意')] },
    { id: 'export', at: '活動待辦', goal: '下載成 Excel', way: [press('上色、提醒、下載…', '[data-guide~=download]'), press('下載 Excel 檔')] },
  ] },
  { no: 9, name: '綜合挑戰', steps: [] },
]

/** 第九關的情境，抽一個或自己挑；每個都混合前面好幾關的做法，只看結果。from 是想不起來時回去看哪一關。 */
export interface Scene { id: string; name: string; story: string; steps: (PracticeStep & { from: number })[] }
export const SCENES: Scene[] = [
  { id: 'lending', name: '設備借用', story: '投影機被借給了兩個人，把它管好。', steps: [
    { id: 'pick', at: '借用登記', from: 4, goal: '設備從「設備清單」裡挑', way: [head('設備'), press('改成從另一張表挑選')] },
    { id: 'back', at: '借用登記', from: 7, goal: '王小明今天還了，沒還的不能再借', way: [cell('王小明', '歸還日'), act('今天'), MORE, press('避免重複或撞期'), press('重疊的時段'), ...fill('結束', '歸還日')] },
    { id: 'due', at: '借用登記', from: 7, goal: '快到「預計歸還」自動提醒', way: [TOOLS, press('提醒', '[data-use=remind]')] },
    { id: 'often', at: '設備清單', from: 4, goal: '看出每台設備借過幾次', way: [ADD_FIELD, ...fill('類型', '統計「練習-借用登記」')] },
    { id: 'when', at: '借用登記', from: 6, goal: '一張圖看出哪天借了什麼', way: [until('.calendar'), layout('日曆')] },
  ] },
  { id: 'project', name: '專案進度', story: '狀態每個人寫的都不一樣，主管又想看進度。', steps: [
    { id: 'state', at: '專案工作', from: 2, goal: '「狀態」只剩未開始、進行中、完成', way: [head('狀態'), press('改名稱、類型或選項'), ...fill('類型', '單選'), ...renamed('已完成', '完成'), ...renamed('還在做', '進行中'), ...renamed('還沒開始', '未開始')] },
    { id: 'who', at: '專案工作', from: 4, goal: '負責人從名單挑，旁邊有分機', way: [head('負責人'), press('改成從另一張表挑選'), press('帶出「負責人」的其他內容'), press('分機')] },
    { id: 'cost', at: '專案工作', from: 7, goal: '自動算費用：時數 × 每小時費用', way: [ADD_FIELD, ...fill('名稱', '總費用'), ...fill('類型', '自動計算')] },
    { id: 'plan', at: '專案工作', from: 6, goal: '甘特圖：「印海報」延後', way: [until('.timeline'), layout('時間軸'), act('拖「印海報」', '.time-bar', '印海報')], phone: [until('.timeline'), layout('時間軸'), act('按「印海報」', '.time-bar', '印海報'), { press: '開始', fill: true, change: true }, act('往後幾天')] },
    { id: 'mine', at: '專案工作', from: 3, goal: '存一個畫面，只看沒完成的', way: [{ press: '全部資料', first: true, tab: true }, press('篩選', '[data-guide~=filter]'), ...when(1, '狀態', '不是'), act('完成', '.choices li', '完成'), press('把這個畫面存起來'), ...fill('名稱', '快到期')] },
  ] },
  { id: 'budget', name: '每月預算', story: '主管想知道錢花在哪裡，還說有一格怪怪的。', steps: [
    { id: 'long', at: '講座預算', from: 5, goal: '六個月改成一格存一筆', way: [head('1月'), press('和別的欄位一起，改成一格存一筆'), press('2月'), press('3月'), press('4月'), press('5月'), press('6月')] },
    { id: 'typo', at: '講座預算', from: 3, goal: '有一格多打一個 0，改好', way: [cell('印刷', '3月'), act('3000')] },
    { id: 'most', from: 6, at: '明細', goal: '一張圖看出哪個項目花最多', way: [until('.chart-page'), layout('圖表'), ...BY('項目'), press('更新')], phone: [until('.chart-page'), layout('圖表'), TOOL, ...BY('項目'), press('更新')] },
    { id: 'month', from: 6, at: '明細', goal: '一張圖看出每個月花多少', way: [DRAW, layout('圖表')] },
    { id: 'left', at: '講座預算', from: 7, goal: '自動算還剩多少：上限 − 已簽約', way: [ADD_FIELD, ...fill('名稱', '還剩')] },
  ] },
]
export const sceneOf = (id: string | undefined) => SCENES.find((s) => s.id === id)
/** 這一關這個人要做的每一步。 */
export const stepsOf = (level: number, scene: string | undefined, owner: boolean): PracticeStep[] =>
  (level === LEVELS.length ? sceneOf(scene)?.steps ?? [] : LEVELS[level - 1]?.steps ?? []).filter((s) => owner || !s.owner)

/** 每一關在哪張表開始。 */
export const startAt = (level: number, scene?: string) => stepsOf(level, scene, true)[0]?.at

/** 正在練的那一關。steps 是做到的；tables 是每張練習的表現在的名稱。 */
export interface PracticeNow { level: number; scene?: string; steps: string[]; tables: Record<string, string> }
/** done 是過了哪幾關，scenes 是第九關做完哪幾個情境。owner 是不是這個資料庫的管理者。 */
export interface Practice { done: number[]; scenes: string[]; now: PracticeNow | null; owner: boolean; /** 第一關的練習檔叫什麼，匯入後就是表格的名稱。 */ sheet: string }

// ---- 第一關要匯入的檔案；之後每一關的「活動待辦」都是同一份 ----

const day = (n: number): SampleValue => ({ day: n })
/** 工作、負責人、狀態、開始、到期日、備註。 */
export const TASKS: [string, string, string, SampleValue, SampleValue, string][] = [
  ['借場地', '王小明', '完成', day(-12), day(-6), '大禮堂，可坐 120 人'],
  ['確認講者', '林小華', '完成', day(-10), day(-4), ''],
  ['設計海報', '張美玲', '進行中', day(-5), day(2), ''],
  ['寄邀請信', '林小華', '進行中', day(-2), day(1), '名單在共用資料夾'],
  ['訂便當', '王小明', '未開始', day(1), day(3), '素食要另外算'],
  ['印議程', '張美玲', '未開始', day(2), day(4), ''],
  ['借投影機', '李大同', '進行中', day(-1), day(2), ''],
  ['佈置場地', '林小華', '未開始', day(12), day(14), '前一天下午可以進場'],
  ['彩排', '王小明', '未開始', day(14), day(15), ''],
  ['簽到桌', '李大同', '未開始', day(13), day(16), ''],
  ['拍照', '張美玲', '未開始', day(16), day(17), ''],
  ['寫活動紀錄', '林小華', '未開始', day(17), day(24), ''],
]
export const TASK_FIELDS: [string, FieldKind][] = [['工作', 'text'], ['負責人', 'text'], ['狀態', 'text'], ['開始', 'date'], ['到期日', 'date'], ['備註', 'text']]
