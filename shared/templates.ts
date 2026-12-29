import type { EditableKind, Formula, Look, Mark, NewRule, Rollup, Total, ViewConfig, ViewKind } from './types.ts'

/**
 * 範本：一按就建好表格、欄位、範例資料與各種畫面。
 * 這個 repo 是公開的，所以內容全部是編造的，不能拿真的清單來改。
 */

/** 範例的內容；日期一律從建立的那天算，提醒與日曆打開就看得到東西。 */
export type SampleValue = string | number | boolean | null
  /** 第幾個工作天，0 是今天，負的是以前。 */
  | { day: number; /** 有時間的，例如「09:30」。 */ at?: string }
  /** 今年到今天為止，走到幾分之幾的那一天；用在只算今年的統計。 */
  | { year: number }
  /** 建立的人自己。 */
  | 'me'
  /** 圖片，是 server/samples 裡的檔名。 */
  | { photo: string }
  /** 連到別張表的哪幾筆，寫那一筆的第一欄。 */
  | { to: string[] }

export interface TemplateField { name: string; kind: EditableKind; options?: string[]; /** 從哪張表挑選。 */ from?: string; note?: string; look?: Look }
export interface TemplateView { kind: ViewKind; name: string; config: Partial<ViewConfig> }
export interface TemplateTable {
  name: string
  note: string
  fields: TemplateField[]
  /** 照 fields 的順序；第一欄用來讓別張表找到這一筆，不能重複。 */
  rows: SampleValue[][]
  rules?: NewRule[]
  marks?: Mark[]
  totals?: Record<string, Total>
  /** 算出來的欄位要插在中間時才寫。 */
  order?: string[]
  /** 報告裡的 view 寫的是檢視的名稱。 */
  views: TemplateView[]
}
/** 算出來的欄位，照順序建立。 */
export type Computed = { table: string; look?: Look } & ({ link: string; lookup: string[] } | { name: string; formula: Formula } | { name: string; rollup: Rollup })
export interface Template {
  id: string
  name: string
  group: string
  /** 適合誰、解決什麼。 */
  about: string
  /** 打開就能做的事，用使用者的話說。 */
  gives: string[]
  /** 搜尋時也找得到的說法。 */
  words: string
  /** 做不到、容易誤會的。 */
  limits?: string
  tables: TemplateTable[]
  computed: Computed[]
}

const day = (n: number, at?: string) => ({ day: n, ...(at && { at }) })
const to = (...names: string[]) => ({ to: names })
const photo = (name: string) => ({ photo: name })
const [BLUE, ORANGE, TEAL, YELLOW, , GREEN, , RED] = [0, 1, 2, 3, 4, 5, 6, 7]

const equipment: Template = {
  id: 'equipment', name: '設備借用與校驗', group: '東西與場地',
  about: '設備在誰手上、哪天要還、哪台該校驗、保養，不用再翻登記本。',
  gives: ['還沒還的不能再借給別人', '快到歸還日、校驗日時提醒', '日曆上看得到每台什麼時候被借走'],
  words: '儀器 工具 筆電 資產 財產 保養 歸還 借出 校正 登記',
  tables: [
    {
      name: '設備清單', note: '每一台可以借的設備，以及多久要校驗一次。',
      fields: [
        { name: '設備名稱', kind: 'text' },
        { name: '財產編號', kind: 'text', note: '貼在設備上的編號，不能重複。' },
        { name: '類別', kind: 'select', options: ['量測儀器', '筆電', '會議設備', '工具'] },
        { name: '放在哪裡', kind: 'text' },
        { name: '上次校驗', kind: 'date', note: '不用校驗的設備留空白。' },
        { name: '幾個月校驗一次', kind: 'number' },
      ],
      rows: [
        ['示波器 A', 'EQ-001', '量測儀器', '二樓實驗室', day(-254), 12],
        ['示波器 B', 'EQ-002', '量測儀器', '二樓實驗室', day(-266), 12],
        ['數位電表', 'EQ-003', '量測儀器', '二樓實驗室', day(-40), 6],
        ['展示用筆電', 'EQ-004', '筆電', '一樓櫃台', null, null],
        ['攜帶投影機', 'EQ-005', '會議設備', '一樓櫃台', null, null],
        ['電動起子組', 'EQ-006', '工具', '倉庫', null, null],
      ],
      rules: [{ kind: 'unique', fields: ['財產編號'] }],
      marks: [{ field: '下次校驗', op: 'past', color: RED, row: false }],
      views: [
        { kind: 'grid', name: '快到校驗日', config: { filters: [{ field: '下次校驗', op: 'within', value: '30' }], sorts: [{ field: '下次校驗', desc: false }], remind: true } },
        { kind: 'chart', name: '各類有幾台', config: { by: '類別', chart: { shape: 'pie' } } },
      ],
    },
    {
      name: '設備借用', note: '一次借用一筆。還回來時填上「歸還日」。',
      fields: [
        { name: '借用人', kind: 'text' },
        { name: '設備', kind: 'link', from: '設備清單' },
        { name: '借出日', kind: 'date' },
        { name: '預計歸還', kind: 'date' },
        { name: '歸還日', kind: 'date', note: '空白就是還沒還。' },
        { name: '用途', kind: 'text' },
      ],
      rows: [
        ['王小明', to('示波器 A'), day(-6), day(-1), null, '電源板測試'],
        ['李小華', to('展示用筆電'), day(-3), day(2), null, '客戶展示'],
        ['陳大文', to('攜帶投影機'), day(-1), day(9), null, '教育訓練'],
        ['林雅婷', to('數位電表'), day(-15), day(-10), day(-11), '線路檢查'],
        ['王小明', to('電動起子組'), day(-12), day(-9), day(-9), '組裝展示架'],
        ['張志偉', to('展示用筆電'), day(-20), day(-16), day(-16), '外部簡報'],
      ],
      rules: [{ kind: 'overlap', resource: '設備', start: '借出日', end: '歸還日', open: true }],
      marks: [{ field: '預計歸還', op: 'past', and: [{ field: '歸還日', op: 'empty' }], color: RED, row: false }],
      views: [
        { kind: 'grid', name: '該還了', config: { filters: [{ field: '歸還日', op: 'empty' }, { field: '預計歸還', op: 'within', value: '3' }], sorts: [{ field: '預計歸還', desc: false }], remind: true } },
        { kind: 'grid', name: '還沒還的', config: { filters: [{ field: '歸還日', op: 'empty' }], sorts: [{ field: '預計歸還', desc: false }] } },
        { kind: 'calendar', name: '借用日曆', config: { by: '借出日', timeline: { end: '預計歸還' } } },
        { kind: 'timeline', name: '每台的借用時間', config: { by: '借出日', timeline: { end: '預計歸還', lane: '設備' } } },
        { kind: 'form', name: '借用登記', config: { form: { intro: '借走之前填一下，還沒還的設備會被擋下來。', fields: ['借用人', '設備', '借出日', '預計歸還', '用途'], required: ['借用人', '設備', '借出日', '預計歸還'] } } },
        { kind: 'chart', name: '每台被借幾次', config: { by: '設備', chart: { shape: 'bar' } } },
        { kind: 'overview', name: '設備報告', config: { note: '現在有幾台在外面、哪些該還，一頁看完。', tiles: [
          { table: '設備借用', view: '還沒還的', title: '還在外面', unit: '台' }, { table: '設備借用', view: '該還了', title: '該還了', unit: '台' }, { table: '設備清單', view: '快到校驗日', title: '30 天內要校驗', unit: '台' },
          { table: '設備借用', view: '每台被借幾次' }, { table: '設備清單', view: '各類有幾台' }, { table: '設備借用', view: '還沒還的', list: true, title: '還沒還的' }] } },
      ],
    },
  ],
  computed: [
    { table: '設備清單', name: '下次校驗', formula: { first: '上次校驗', steps: [{ op: '+', field: '幾個月校驗一次', unit: 'month' }], needAll: true } },
    { table: '設備清單', name: '借過幾次', rollup: { table: '設備借用', link: '設備' } },
  ],
}

const rooms: Template = {
  id: 'rooms', name: '會議室與排班', group: '東西與場地',
  about: '誰訂了哪一間、今天誰值班，大家看同一份。',
  gives: ['同一間同一個時段不能訂兩次', '日曆上直接看預約與值班', '一份表單讓同事自己訂'],
  words: '預約 訂會議室 輪班 值班 班表 場地 行事曆 時段',
  tables: [
    {
      name: '會議室', note: '可以預約的會議室。',
      fields: [
        { name: '會議室名稱', kind: 'text' }, { name: '位置', kind: 'text' }, { name: '可坐幾人', kind: 'number' },
        { name: '有哪些設備', kind: 'multi', options: ['投影機', '電視', '白板', '視訊鏡頭'] },
      ],
      rows: [
        ['大會議室', '一樓', 20, '投影機\n白板\n視訊鏡頭'],
        ['小會議室', '二樓', 6, '電視\n白板'],
        ['訓練教室', '三樓', 40, '投影機\n白板'],
      ],
      views: [],
    },
    {
      name: '會議室預約', note: '一次預約一筆，同一間的時段不能重疊。',
      fields: [
        { name: '會議主題', kind: 'text' }, { name: '會議室', kind: 'link', from: '會議室' },
        { name: '開始', kind: 'datetime' }, { name: '結束', kind: 'datetime' }, { name: '預約人', kind: 'text' }, { name: '幾個人', kind: 'number' },
      ],
      rows: [
        ['每週進度會議', to('小會議室'), day(0, '09:30'), day(0, '10:30'), '王小明', 5],
        ['新人訓練', to('訓練教室'), day(1, '13:30'), day(1, '16:30'), '林雅婷', 18],
        ['客戶來訪', to('大會議室'), day(1, '10:00'), day(1, '12:00'), '李小華', 8],
        ['部門月會', to('大會議室'), day(3, '14:00'), day(3, '15:30'), '陳大文', 16],
        ['設計討論', to('小會議室'), day(3, '10:00'), day(3, '11:00'), '張志偉', 4],
        ['每週進度會議', to('小會議室'), day(5, '09:30'), day(5, '10:30'), '王小明', 5],
      ],
      rules: [{ kind: 'overlap', resource: '會議室', start: '開始', end: '結束' }],
      views: [
        { kind: 'calendar', name: '預約日曆', config: { by: '開始', timeline: { end: '結束', color: '會議室' } } },
        { kind: 'grid', name: '今天的預約', config: { filters: [{ field: '開始', op: 'during', value: '今天' }], sorts: [{ field: '開始', desc: false }] } },
        { kind: 'timeline', name: '每間的時段', config: { by: '開始', timeline: { end: '結束', lane: '會議室' } } },
        { kind: 'form', name: '預約會議室', config: { form: { intro: '選好會議室與時間。那個時段已經有人訂時，會告訴你是誰。', fields: ['會議主題', '會議室', '開始', '結束', '預約人', '幾個人'], required: ['會議主題', '會議室', '開始', '結束', '預約人'] } } },
        { kind: 'chart', name: '每間用了幾次', config: { by: '會議室', chart: { shape: 'bar' } } },
      ],
    },
    {
      name: '值班表', note: '每天每個班別由誰值班。',
      fields: [
        { name: '值班人', kind: 'text' }, { name: '日期', kind: 'date', look: { style: 'weekday' } },
        { name: '班別', kind: 'select', options: ['早班', '晚班'], look: { colors: { 早班: YELLOW, 晚班: BLUE } } }, { name: '備註', kind: 'text' },
      ],
      rows: [
        ['王小明', day(0), '早班', null], ['李小華', day(0), '晚班', null], ['陳大文', day(1), '早班', null], ['林雅婷', day(1), '晚班', null],
        ['張志偉', day(2), '早班', null], ['王小明', day(2), '晚班', '和李小華換班'], ['李小華', day(3), '早班', null], ['陳大文', day(3), '晚班', null],
        ['林雅婷', day(4), '早班', null], ['張志偉', day(4), '晚班', null],
      ],
      rules: [{ kind: 'unique', fields: ['日期', '班別'] }],
      views: [
        { kind: 'calendar', name: '值班日曆', config: { by: '日期', timeline: { color: '班別' } } },
        { kind: 'grid', name: '這個星期', config: { filters: [{ field: '日期', op: 'during', value: '這個星期' }], sorts: [{ field: '日期', desc: false }] } },
        { kind: 'chart', name: '每人值幾次', config: { by: '值班人', chart: { shape: 'column', split: '班別' } } },
        { kind: 'overview', name: '場地與值班', config: { tiles: [
          { table: '會議室預約', view: '今天的預約', title: '今天的預約', unit: '場' }, { table: '值班表', view: '這個星期', title: '這個星期的班', unit: '班' },
          { table: '會議室預約', view: '每間用了幾次' }, { table: '值班表', view: '每人值幾次' }, { table: '會議室預約', view: '今天的預約', list: true, title: '今天的會議' }] } },
      ],
    },
  ],
  computed: [
    { table: '會議室', name: '這個月被訂幾次', rollup: { table: '會議室預約', link: '會議室', during: { field: '開始', value: '這個月', timeZone: '' } } },
  ],
}

const projects: Template = {
  id: 'projects', name: '專案進度', group: '專案與錢',
  about: '每個專案做到哪裡、誰負責、什麼快到期，開會前不用再一個一個問。',
  gives: ['拖曳卡片就能改狀態', '完成幾成自動算', '時間軸看先後，快到期的提醒負責人'],
  words: '工作 任務 待辦 進度 甘特圖 看板 里程碑 負責人',
  tables: [
    {
      name: '專案清單', note: '每個專案一筆，進度由「專案工作」自動算出來。',
      fields: [
        { name: '專案名稱', kind: 'text' },
        { name: '狀態', kind: 'select', options: ['規劃中', '進行中', '暫停', '已結案'], look: { colors: { 規劃中: YELLOW, 進行中: BLUE, 暫停: RED, 已結案: GREEN } } },
        { name: '負責人', kind: 'person' }, { name: '開始日', kind: 'date' }, { name: '截止日', kind: 'date' }, { name: '目標', kind: 'longtext' },
      ],
      rows: [
        ['官網改版', '進行中', 'me', day(-20), day(25), '讓客戶在首頁三步內找到產品。'],
        ['倉庫搬遷', '進行中', null, day(-10), day(12), '搬到新倉庫，出貨不能中斷。'],
        ['年度展覽', '規劃中', 'me', day(3), day(45), '攤位、展品與人員安排。'],
      ],
      views: [
        { kind: 'timeline', name: '專案時間軸', config: { by: '開始日', timeline: { end: '截止日', color: '狀態' } } },
      ],
    },
    {
      name: '專案工作', note: '專案底下的每一件工作。',
      fields: [
        { name: '工作內容', kind: 'text' }, { name: '專案', kind: 'link', from: '專案清單' },
        { name: '狀態', kind: 'select', options: ['還沒開始', '進行中', '卡住了', '完成'], look: { colors: { 還沒開始: YELLOW, 進行中: BLUE, 卡住了: RED, 完成: GREEN } } },
        { name: '負責人', kind: 'person', note: '從成員裡挑；還沒邀請同事時只有你自己。' }, { name: '開始日', kind: 'date' }, { name: '截止日', kind: 'date' }, { name: '備註', kind: 'text' },
      ],
      rows: [
        ['整理舊網站內容', to('官網改版'), '完成', 'me', day(-20), day(-14), null],
        ['畫新版首頁', to('官網改版'), '進行中', 'me', day(-8), day(2), null],
        ['拍產品照片', to('官網改版'), '卡住了', null, day(-3), day(4), '等樣品寄到'],
        ['上線前測試', to('官網改版'), '還沒開始', null, day(15), day(22), null],
        ['量新倉庫尺寸', to('倉庫搬遷'), '完成', null, day(-10), day(-7), null],
        ['訂貨架', to('倉庫搬遷'), '進行中', 'me', day(-5), day(-1), '廠商說會晚兩天'],
        ['搬貨與盤點', to('倉庫搬遷'), '還沒開始', null, day(6), day(10), null],
        ['選攤位', to('年度展覽'), '還沒開始', 'me', day(3), day(8), null],
      ],
      marks: [{ field: '截止日', op: 'past', and: [{ field: '狀態', op: 'isNot', value: '完成' }], color: RED, row: false }],
      views: [
        { kind: 'kanban', name: '看板', config: { by: '狀態' } },
        { kind: 'timeline', name: '時間軸', config: { by: '開始日', timeline: { end: '截止日', color: '狀態' } } },
        { kind: 'calendar', name: '截止日曆', config: { by: '截止日', timeline: { color: '狀態' } } },
        { kind: 'grid', name: '快到期', config: { filters: [{ field: '截止日', op: 'within', value: '7' }, { field: '狀態', op: 'isNot', value: '完成' }], sorts: [{ field: '截止日', desc: false }], remind: true } },
        { kind: 'grid', name: '我的工作', config: { filters: [{ field: '負責人', op: 'isMe' }, { field: '狀態', op: 'isNot', value: '完成' }], sorts: [{ field: '截止日', desc: false }] } },
        { kind: 'chart', name: '各專案的工作', config: { by: '專案', chart: { shape: 'bar', split: '狀態' } } },
        { kind: 'overview', name: '進度報告', config: { note: '開會時直接打開這一頁。', tiles: [
          { table: '專案工作', view: '快到期', title: '7 天內到期', unit: '件' }, { table: '專案清單', title: '專案', unit: '個' },
          { table: '專案工作', view: '各專案的工作' }, { table: '專案工作', view: '快到期', list: true, title: '快到期的工作' }] } },
      ],
    },
  ],
  computed: [
    { table: '專案清單', name: '工作數', rollup: { table: '專案工作', link: '專案' } },
    { table: '專案清單', name: '已完成', rollup: { table: '專案工作', link: '專案', only: { field: '狀態', value: '完成' } } },
    { table: '專案清單', name: '完成幾成', formula: { first: '已完成', steps: [{ op: '/', field: '工作數' }, { op: '*', number: '100' }] }, look: { style: 'bar', decimals: 0 } },
  ],
}

const budget: Template = {
  id: 'budget', name: '預算與實際支出', group: '專案與錢',
  about: '每一項預算花了多少、還剩多少，登記支出就自動算好。',
  gives: ['還剩多少、用了幾成自動算', '快超過的標成橘色，超過的標成紅色', '快到付款期限時提醒'],
  words: '費用 花費 金額 請款 付款 帳 零用金 成本 經費',
  tables: [
    {
      name: '預算項目', note: '今年的每一項預算。已支出只算今年的。',
      fields: [
        { name: '預算名稱', kind: 'text' }, { name: '部門', kind: 'select', options: ['行政', '業務', '研發'] },
        { name: '年度預算', kind: 'number', look: { prefix: 'NT$' } }, { name: '說明', kind: 'text' },
      ],
      rows: [
        ['辦公用品', '行政', 60000, '文具、紙張、耗材'], ['教育訓練', '行政', 150000, '外部課程與講師'], ['參展', '業務', 400000, '攤位、佈置與運費'],
        ['客戶拜訪', '業務', 120000, '交通與住宿'], ['測試材料', '研發', 200000, null],
      ],
      totals: { 年度預算: 'sum', 今年已支出: 'sum', 還剩多少: 'sum' },
      marks: [{ field: '用了幾成', op: 'gt', value: '100', color: RED, row: false }, { field: '用了幾成', op: 'gte', value: '80', color: ORANGE, row: false }],
      order: ['id', '預算名稱', '部門', '年度預算', '今年已支出', '還剩多少', '用了幾成', '說明'],
      views: [
        { kind: 'chart', name: '預算和實際', config: { by: '預算名稱', chart: { shape: 'column', total: { op: 'sum', field: '年度預算' }, also: ['今年已支出'], whole: true } } },
      ],
    },
    {
      name: '支出紀錄', note: '每花一筆就登記一筆，選好是哪一項預算。',
      fields: [
        { name: '買了什麼', kind: 'text' }, { name: '預算項目', kind: 'link', from: '預算項目' }, { name: '日期', kind: 'date' }, { name: '金額', kind: 'number', look: { prefix: 'NT$' } },
        { name: '廠商', kind: 'text' }, { name: '狀態', kind: 'select', options: ['待請款', '請款中', '已付款'], look: { colors: { 待請款: YELLOW, 請款中: BLUE, 已付款: GREEN } } }, { name: '付款期限', kind: 'date' },
      ],
      rows: [
        ['影印紙 20 箱', to('辦公用品'), { year: 0.1 }, 18000, '日日文具', '已付款', null],
        ['碳粉匣', to('辦公用品'), { year: 0.55 }, 32500, '日日文具', '已付款', null],
        ['簡報技巧課程', to('教育訓練'), { year: 0.3 }, 45000, '青田學苑', '已付款', null],
        ['展覽攤位訂金', to('參展'), { year: 0.4 }, 120000, '山海會展', '已付款', null],
        ['攤位佈置', to('參展'), { year: 0.8 }, 185000, '山海會展', '請款中', day(3)],
        ['展品運費', to('參展'), { year: 0.9 }, 38000, '順路物流', '待請款', day(9)],
        ['南部客戶拜訪', to('客戶拜訪'), { year: 0.6 }, 64000, null, '已付款', null],
        ['測試治具', to('測試材料'), { year: 0.7 }, 148000, '山海精機', '已付款', null],
        ['備用感測器', to('測試材料'), { year: 0.95 }, 61000, '山海精機', '待請款', day(-1)],
      ],
      totals: { 金額: 'sum' },
      views: [
        { kind: 'grid', name: '快到付款期限', config: { filters: [{ field: '付款期限', op: 'within', value: '7' }, { field: '狀態', op: 'isNot', value: '已付款' }], sorts: [{ field: '付款期限', desc: false }], remind: true } },
        { kind: 'kanban', name: '請款進度', config: { by: '狀態' } },
        { kind: 'calendar', name: '支出日曆', config: { by: '日期', timeline: { color: '狀態' } } },
        { kind: 'chart', name: '每月花多少', config: { by: '日期', chart: { shape: 'column', every: 'month', total: { op: 'sum', field: '金額' } } } },
        { kind: 'chart', name: '各部門花多少', config: { by: '部門', chart: { shape: 'pie', total: { op: 'sum', field: '金額' } } } },
        { kind: 'form', name: '登記支出', config: { form: { intro: '一筆支出填一次。', fields: ['買了什麼', '預算項目', '日期', '金額', '廠商', '付款期限'], required: ['買了什麼', '預算項目', '日期', '金額'] } } },
        { kind: 'overview', name: '預算報告', config: { tiles: [
          { table: '預算項目', total: { op: 'sum', field: '年度預算' }, title: '今年的預算' }, { table: '支出紀錄', total: { op: 'sum', field: '金額' }, during: { field: '日期', value: '今年' }, title: '今年已支出' }, { table: '支出紀錄', view: '快到付款期限', title: '7 天內要付款', unit: '筆' },
          { table: '預算項目', view: '預算和實際', wide: true }, { table: '支出紀錄', view: '每月花多少' }, { table: '支出紀錄', view: '各部門花多少' }] } },
      ],
    },
  ],
  computed: [
    { table: '支出紀錄', link: '預算項目', lookup: ['部門'] },
    { table: '預算項目', name: '今年已支出', rollup: { table: '支出紀錄', link: '預算項目', total: { op: 'sum', field: '金額' }, during: { field: '日期', value: '今年', timeZone: '' } }, look: { prefix: 'NT$' } },
    { table: '預算項目', name: '還剩多少', formula: { first: '年度預算', steps: [{ op: '-', field: '今年已支出' }] }, look: { prefix: 'NT$' } },
    { table: '預算項目', name: '用了幾成', formula: { first: '今年已支出', steps: [{ op: '/', field: '年度預算' }, { op: '*', number: '100' }] }, look: { style: 'percent', decimals: 0 } },
  ],
}

const releases: Template = {
  id: 'releases', name: '釋出與料號對照', group: '產品與生產',
  about: '哪個料號用哪一版韌體、最新是哪一版，查一次就知道。',
  gives: ['打開一個料號就看到用過的每一版', '釋出的進度排成看板', '快到釋出日還沒核可的會提醒'],
  words: 'FW 韌體 版本 版次 release 軟體 發行 BOM 料件',
  tables: [
    {
      name: '料號清單', note: '每個料號一筆，不能重複。',
      fields: [
        { name: '料號', kind: 'text' }, { name: '產品說明', kind: 'text' }, { name: '產品線', kind: 'select', options: ['溫控主機', '感測器', '閘道器'] },
        { name: '狀態', kind: 'select', options: ['試產', '量產', '停產'], look: { colors: { 試產: YELLOW, 量產: GREEN, 停產: RED } } },
      ],
      rows: [
        ['DEMO-TC100-A', '溫控主機 標準型', '溫控主機', '量產'], ['DEMO-TC100-B', '溫控主機 戶外型', '溫控主機', '量產'],
        ['DEMO-SN20', '無線溫度感測器', '感測器', '量產'], ['DEMO-SN10', '有線溫度感測器', '感測器', '停產'], ['DEMO-GW5', '資料閘道器', '閘道器', '試產'],
      ],
      rules: [{ kind: 'unique', fields: ['料號'] }],
      views: [{ kind: 'kanban', name: '依狀態', config: { by: '狀態' } }],
    },
    {
      name: '釋出紀錄', note: '每次釋出一筆，適用的料號可以挑好幾個。',
      fields: [
        { name: '版本', kind: 'text' }, { name: '適用料號', kind: 'links', from: '料號清單' },
        { name: '類型', kind: 'select', options: ['正式版', '修正版', '測試版'] },
        { name: '狀態', kind: 'select', options: ['測試中', '待核可', '已釋出', '已停用'], look: { colors: { 測試中: BLUE, 待核可: ORANGE, 已釋出: GREEN, 已停用: RED } } },
        { name: '釋出日', kind: 'date', note: '還沒釋出的填預計日期。' }, { name: '負責人', kind: 'person' }, { name: '改了什麼', kind: 'longtext' },
      ],
      rows: [
        ['TC100 v1.0.0', to('DEMO-TC100-A', 'DEMO-TC100-B'), '正式版', '已停用', day(-120), 'me', '第一個正式版本。'],
        ['TC100 v1.1.0', to('DEMO-TC100-A', 'DEMO-TC100-B'), '正式版', '已釋出', day(-45), 'me', '新增排程溫度。'],
        ['TC100 v1.1.1', to('DEMO-TC100-B'), '修正版', '待核可', day(2), 'me', '修正低溫時顯示錯誤。'],
        ['SN20 v2.3.0', to('DEMO-SN20'), '正式版', '已釋出', day(-22), null, '電池壽命延長。'],
        ['SN10 v1.8.2', to('DEMO-SN10'), '修正版', '已釋出', day(-90), null, '停產前最後一版。'],
        ['GW5 v0.9.0', to('DEMO-GW5'), '測試版', '測試中', day(8), 'me', '第一次整合測試。'],
      ],
      rules: [{ kind: 'unique', fields: ['版本'] }],
      views: [
        { kind: 'kanban', name: '釋出進度', config: { by: '狀態' } },
        { kind: 'calendar', name: '釋出日曆', config: { by: '釋出日', timeline: { color: '狀態' } } },
        { kind: 'grid', name: '快到釋出日', config: { filters: [{ field: '釋出日', op: 'within', value: '7' }, { field: '狀態', op: 'oneOf', value: '測試中、待核可' }], sorts: [{ field: '釋出日', desc: false }], remind: true } },
        { kind: 'grid', name: '現在用的版本', config: { filters: [{ field: '狀態', op: 'is', value: '已釋出' }], sorts: [{ field: '釋出日', desc: true }] } },
        { kind: 'chart', name: '每月釋出幾版', config: { by: '釋出日', chart: { shape: 'column', every: 'month', split: '類型' } } },
        { kind: 'overview', name: '版本報告', config: { tiles: [
          { table: '釋出紀錄', view: '現在用的版本', title: '使用中的版本', unit: '版' }, { table: '釋出紀錄', view: '快到釋出日', title: '7 天內要釋出', unit: '版' }, { table: '料號清單', title: '料號', unit: '個' },
          { table: '釋出紀錄', view: '每月釋出幾版', wide: true }, { table: '釋出紀錄', view: '現在用的版本', list: true, title: '使用中的版本' }] } },
      ],
    },
  ],
  computed: [
    { table: '料號清單', name: '釋出過幾版', rollup: { table: '釋出紀錄', link: '適用料號' } },
    { table: '料號清單', name: '最近釋出日', rollup: { table: '釋出紀錄', link: '適用料號', total: { op: 'max', field: '釋出日' }, only: { field: '狀態', value: '已釋出' } } },
  ],
}

const specs: Template = {
  id: 'specs', name: '車輛與產品規格表', group: '產品與生產',
  about: '每一款的照片和規格放在同一張表，要比較、要印型錄都從這裡拿。',
  gives: ['照片排成型錄，點一張就看到完整規格', '續航、售價直接畫圖比較', '快到上市日還沒定案的會提醒'],
  words: '車子 汽車 型錄 目錄 圖片 照片 樣品 SPEC 比較 款式 型號 顏色',
  limits: '換成別的產品時，欄位名稱直接改就好，例如把「續航（公里）」改成「重量」。',
  tables: [
    {
      name: '車款規格', note: '一款一筆，照片放最能代表這一款的那張。',
      fields: [
        { name: '車款', kind: 'text' }, { name: '照片', kind: 'image' }, { name: '車型', kind: 'select', options: ['掀背', '休旅', '跑車', '廂型'] },
        { name: '狀態', kind: 'select', options: ['規劃中', '即將上市', '販售中', '停售'], look: { colors: { 規劃中: YELLOW, 即將上市: BLUE, 販售中: GREEN, 停售: RED } } },
        { name: '售價', kind: 'number', look: { prefix: 'NT$', decimals: 0 } }, { name: '續航（公里）', kind: 'number' }, { name: '座位數', kind: 'number' }, { name: '車長（公釐）', kind: 'number' },
        { name: '上市日', kind: 'date', note: '還沒上市的填預計日期。' }, { name: '特色', kind: 'longtext' },
      ],
      rows: [
        ['小葉 100', photo('hatch-green'), '掀背', '販售中', 790000, 380, 5, 3980, day(-180), '好停車，後座可以全部放平。'],
        ['山行 300', photo('suv-blue'), '休旅', '販售中', 1280000, 520, 5, 4620, day(-90), '四輪驅動，後車廂電動開關。'],
        ['疾風 S', photo('coupe-red'), '跑車', '即將上市', 1690000, 460, 4, 4450, day(10), '零到一百公里 4.8 秒。'],
        ['好載 L', photo('van-white'), '廂型', '規劃中', 1150000, 310, 3, 5140, day(60), '側門開口加寬，棧板可以直接推進去。'],
      ],
      rules: [{ kind: 'unique', fields: ['車款'] }],
      views: [
        { kind: 'gallery', name: '圖片型錄', config: { by: '照片', first: true } },
        { kind: 'grid', name: '快到上市日', config: { filters: [{ field: '上市日', op: 'within', value: '30' }, { field: '狀態', op: 'oneOf', value: '規劃中、即將上市' }], sorts: [{ field: '上市日', desc: false }], remind: true } },
        { kind: 'calendar', name: '上市日曆', config: { by: '上市日', timeline: { color: '狀態' } } },
        { kind: 'chart', name: '續航比較', config: { by: '車款', chart: { shape: 'bar', total: { op: 'max', field: '續航（公里）' } } } },
        { kind: 'chart', name: '售價比較', config: { by: '車款', chart: { shape: 'column', total: { op: 'max', field: '售價' } } } },
        { kind: 'overview', name: '規格報告', config: { tiles: [
          { table: '車款規格', title: '車款', unit: '款' }, { table: '車款規格', view: '快到上市日', title: '30 天內上市', unit: '款' }, { table: '車色與照片', title: '車色', unit: '種' },
          { table: '車款規格', view: '續航比較' }, { table: '車款規格', view: '售價比較' }] } },
      ],
    },
    {
      name: '車色與照片', note: '一款車有好幾種顏色時，一種顏色一筆。',
      fields: [{ name: '名稱', kind: 'text' }, { name: '車款', kind: 'link', from: '車款規格' }, { name: '照片', kind: 'image' }, { name: '顏色', kind: 'text' }, { name: '加價', kind: 'number', look: { prefix: 'NT$', decimals: 0 } }],
      rows: [
        ['小葉 100 森林綠', to('小葉 100'), photo('hatch-green'), '森林綠', 0], ['小葉 100 檸檬黃', to('小葉 100'), photo('hatch-yellow'), '檸檬黃', 8000],
        ['山行 300 海灣藍', to('山行 300'), photo('suv-blue'), '海灣藍', 0], ['山行 300 雪白', to('山行 300'), photo('suv-white'), '雪白', 12000],
        ['疾風 S 磚紅', to('疾風 S'), photo('coupe-red'), '磚紅', 0], ['疾風 S 石墨灰', to('疾風 S'), photo('coupe-gray'), '石墨灰', 0],
        ['好載 L 米白', to('好載 L'), photo('van-white'), '米白', 0], ['好載 L 橘', to('好載 L'), photo('van-orange'), '橘', 6000],
      ],
      views: [{ kind: 'gallery', name: '每種顏色', config: { by: '照片', first: true } }],
    },
  ],
  computed: [{ table: '車款規格', name: '有幾種顏色', rollup: { table: '車色與照片', link: '車款' } }],
}

const production: Template = {
  id: 'production', name: '生產現場紀錄', group: '產品與生產',
  about: '工單、檢驗、異常和機台保養放在一起，異常追得到是哪張工單。',
  gives: ['每張工單做到幾成、出過幾次異常', '不良率自動算，超過 2% 標紅', '異常和保養快到期時提醒'],
  words: 'MES 工單 檢驗 品管 QC 異常 不良 保養 機台 產線 製造',
  limits: '資料由人填寫。不會連到機台，也不會擋下還沒檢驗的工單。',
  tables: [
    {
      name: '工單', note: '每張工單一筆。',
      fields: [
        { name: '工單編號', kind: 'text' }, { name: '產品', kind: 'text' }, { name: '產線', kind: 'select', options: ['一線', '二線', '三線'] },
        { name: '狀態', kind: 'select', options: ['待開工', '生產中', '暫停', '已完工'], look: { colors: { 待開工: YELLOW, 生產中: BLUE, 暫停: RED, 已完工: GREEN } } },
        { name: '要做幾個', kind: 'number' }, { name: '做好幾個', kind: 'number' }, { name: '開工日', kind: 'date' }, { name: '交期', kind: 'date' },
      ],
      rows: [
        ['WO-0101', '溫控主機', '一線', '生產中', 500, 320, day(-6), day(3)], ['WO-0102', '溫度感測器', '二線', '生產中', 1200, 300, day(-2), day(6)],
        ['WO-0103', '資料閘道器', '一線', '待開工', 200, 0, day(4), day(12)], ['WO-0100', '溫控主機', '一線', '已完工', 300, 300, day(-18), day(-8)], ['WO-0099', '溫度感測器', '三線', '暫停', 800, 450, day(-9), day(1)],
      ],
      rules: [{ kind: 'unique', fields: ['工單編號'] }],
      views: [
        { kind: 'kanban', name: '工單看板', config: { by: '狀態' } },
        { kind: 'timeline', name: '產線排程', config: { by: '開工日', timeline: { end: '交期', lane: '產線', color: '狀態' } } },
        { kind: 'grid', name: '快到交期', config: { filters: [{ field: '交期', op: 'within', value: '7' }, { field: '狀態', op: 'isNot', value: '已完工' }], sorts: [{ field: '交期', desc: false }], remind: true } },
      ],
    },
    {
      name: '檢驗紀錄', note: '每次檢驗一筆，不良率自動算。',
      fields: [
        { name: '檢驗項目', kind: 'text' }, { name: '工單', kind: 'link', from: '工單' }, { name: '檢驗日', kind: 'date' }, { name: '抽檢數', kind: 'number' }, { name: '不良數', kind: 'number' },
        { name: '判定', kind: 'select', options: ['合格', '特採', '退回'], look: { colors: { 合格: GREEN, 特採: ORANGE, 退回: RED } } }, { name: '檢驗人', kind: 'text' },
      ],
      rows: [
        ['外觀檢查', to('WO-0101'), day(-4), 50, 0, '合格', '林雅婷'], ['通電測試', to('WO-0101'), day(-2), 50, 2, '特採', '林雅婷'], ['外觀檢查', to('WO-0102'), day(-1), 80, 1, '合格', '張志偉'],
        ['精度測試', to('WO-0099'), day(-5), 60, 5, '退回', '張志偉'], ['出貨檢查', to('WO-0100'), day(-9), 30, 0, '合格', '林雅婷'],
      ],
      marks: [{ field: '不良率', op: 'gt', value: '2', color: RED, row: false }],
      order: ['id', '檢驗項目', '工單', '檢驗日', '抽檢數', '不良數', '不良率', '判定', '檢驗人'],
      views: [
        { kind: 'form', name: '填檢驗結果', config: { form: { intro: '', fields: ['工單', '檢驗項目', '檢驗日', '抽檢數', '不良數', '判定', '檢驗人'], required: ['工單', '檢驗項目', '檢驗日', '抽檢數', '不良數', '判定'] } } },
        { kind: 'chart', name: '判定結果', config: { by: '判定', chart: { shape: 'pie' } } },
      ],
    },
    {
      name: '異常紀錄', note: '每個異常一筆，追到結案為止。',
      fields: [
        { name: '發生什麼事', kind: 'text' }, { name: '工單', kind: 'link', from: '工單' }, { name: '類別', kind: 'select', options: ['材料', '機台', '人員', '方法'] }, { name: '發生日', kind: 'date' },
        { name: '狀態', kind: 'select', options: ['處理中', '待確認', '已結案'], look: { colors: { 處理中: RED, 待確認: ORANGE, 已結案: GREEN } } }, { name: '負責人', kind: 'person' }, { name: '處理期限', kind: 'date' }, { name: '原因', kind: 'longtext' }, { name: '對策', kind: 'longtext' },
      ],
      rows: [
        ['感測器讀數偏高', to('WO-0099'), '材料', day(-5), '處理中', 'me', day(1), '懷疑這批元件有問題，等供應商回覆。', null],
        ['通電後螢幕閃爍', to('WO-0101'), '方法', day(-2), '待確認', null, day(4), '排線沒有插到底。', '加上「聽到喀一聲」的檢查。'],
        ['貼標機卡紙', to('WO-0100'), '機台', day(-13), '已結案', null, day(-10), '滾輪磨損。', '更換滾輪。'],
      ],
      views: [
        { kind: 'kanban', name: '異常看板', config: { by: '狀態' } },
        { kind: 'grid', name: '快到處理期限', config: { filters: [{ field: '處理期限', op: 'within', value: '3' }, { field: '狀態', op: 'isNot', value: '已結案' }], sorts: [{ field: '處理期限', desc: false }], remind: true } },
        { kind: 'chart', name: '哪一類最多', config: { by: '類別', chart: { shape: 'bar' } } },
        { kind: 'overview', name: '現場報告', config: { tiles: [
          { table: '工單', view: '快到交期', title: '7 天內要交', unit: '張' }, { table: '異常紀錄', view: '快到處理期限', title: '該處理的異常', unit: '件' }, { table: '機台保養', view: '快到保養日', title: '快要保養', unit: '台' },
          { table: '檢驗紀錄', view: '判定結果' }, { table: '異常紀錄', view: '哪一類最多' }, { table: '工單', view: '快到交期', list: true, title: '快到交期的工單' }] } },
      ],
    },
    {
      name: '機台保養', note: '保養完，把「上次保養」改成那一天，下次的日期會自動往後排。',
      fields: [{ name: '機台', kind: 'text' }, { name: '產線', kind: 'select', options: ['一線', '二線', '三線'] }, { name: '保養項目', kind: 'text' }, { name: '上次保養', kind: 'date' }, { name: '幾個月保養一次', kind: 'number' }],
      rows: [['貼標機 1', '一線', '清潔與潤滑', day(-20), 1], ['組裝機 1', '一線', '更換皮帶', day(-60), 6], ['測試機 2', '二線', '接點檢查', day(-68), 3], ['包裝機', '三線', '清潔與潤滑', day(-10), 1]],
      marks: [{ field: '下次保養', op: 'past', color: RED, row: false }],
      views: [
        { kind: 'grid', name: '快到保養日', config: { filters: [{ field: '下次保養', op: 'within', value: '7' }], sorts: [{ field: '下次保養', desc: false }], remind: true } },
        { kind: 'calendar', name: '保養日曆', config: { by: '下次保養', timeline: { color: '產線' } } },
      ],
    },
  ],
  computed: [
    { table: '機台保養', name: '下次保養', formula: { first: '上次保養', steps: [{ op: '+', field: '幾個月保養一次', unit: 'month' }], needAll: true } },
    { table: '檢驗紀錄', name: '不良率', formula: { first: '不良數', steps: [{ op: '/', field: '抽檢數' }, { op: '*', number: '100' }], needAll: true }, look: { style: 'percent', decimals: 1 } },
    { table: '工單', name: '完成幾成', formula: { first: '做好幾個', steps: [{ op: '/', field: '要做幾個' }, { op: '*', number: '100' }], needAll: true }, look: { style: 'bar', decimals: 0 } },
    { table: '工單', name: '異常幾次', rollup: { table: '異常紀錄', link: '工單' } },
  ],
}

const crm: Template = {
  id: 'crm', name: '客戶與商機', group: '客戶與聯絡人',
  about: '每個客戶談到哪裡、上次聊了什麼、什麼時候該再聯絡。',
  gives: ['商機排成看板，拖曳就換階段', '該再聯絡的客戶會提醒', '每個階段一共多少錢自動算'],
  words: 'CRM 業務 銷售 拜訪 報價 訂單 客戶管理 成交',
  limits: '不會自動寄信，也不會收信進來。',
  tables: [
    {
      name: '客戶清單', note: '每家客戶一筆。打開一家就看到它的商機與拜訪紀錄。',
      fields: [
        { name: '客戶名稱', kind: 'text' }, { name: '產業', kind: 'select', options: ['製造', '零售', '醫療', '教育'] }, { name: '等級', kind: 'select', options: ['重要', '一般', '開發中'], look: { colors: { 重要: ORANGE, 一般: BLUE, 開發中: YELLOW } } },
        { name: '負責業務', kind: 'person' }, { name: '窗口', kind: 'text' }, { name: '電話', kind: 'text' },
      ],
      rows: [['山海精機', '製造', '重要', 'me', '王小明', '02-5550-0101'], ['日日選物', '零售', '一般', 'me', '李小華', '02-5550-0102'], ['安和診所', '醫療', '開發中', null, '陳大文', '04-5550-0103'], ['青田學苑', '教育', '一般', null, '林雅婷', '07-5550-0104']],
      rules: [{ kind: 'unique', fields: ['客戶名稱'] }],
      views: [{ kind: 'grid', name: '我的客戶', config: { filters: [{ field: '負責業務', op: 'isMe' }] } }],
    },
    {
      name: '商機', note: '每個可能成交的案子一筆。',
      fields: [
        { name: '商機名稱', kind: 'text' }, { name: '客戶', kind: 'link', from: '客戶清單' },
        { name: '階段', kind: 'select', options: ['初步接觸', '需求確認', '已報價', '議價中', '成交', '沒有成交'], look: { colors: { 初步接觸: YELLOW, 需求確認: BLUE, 已報價: TEAL, 議價中: ORANGE, 成交: GREEN, 沒有成交: RED } } },
        { name: '預估金額', kind: 'number', look: { prefix: 'NT$' } }, { name: '預計成交日', kind: 'date' }, { name: '負責業務', kind: 'person' }, { name: '下一步', kind: 'text' },
      ],
      rows: [
        ['產線看板導入', to('山海精機'), '議價中', 480000, day(4), 'me', '回覆折扣'], ['保養合約續約', to('山海精機'), '成交', 210000, day(-12), 'me', null], ['會員系統更新', to('日日選物'), '已報價', 320000, day(14), 'me', '下週確認規格'],
        ['預約系統', to('安和診所'), '需求確認', 150000, day(30), null, '約院方訪談'], ['線上課程平台', to('青田學苑'), '初步接觸', 650000, day(50), null, '寄介紹資料'], ['教室設備', to('青田學苑'), '沒有成交', 90000, day(-20), null, null],
      ],
      totals: { 預估金額: 'sum' },
      views: [
        { kind: 'kanban', name: '商機看板', config: { by: '階段' } },
        { kind: 'grid', name: '快到成交日', config: { filters: [{ field: '預計成交日', op: 'within', value: '14' }, { field: '階段', op: 'oneOf', value: '初步接觸、需求確認、已報價、議價中' }], sorts: [{ field: '預計成交日', desc: false }] } },
        { kind: 'grid', name: '還在談的', config: { filters: [{ field: '階段', op: 'oneOf', value: '初步接觸、需求確認、已報價、議價中' }], sorts: [{ field: '預計成交日', desc: false }] } },
        { kind: 'chart', name: '每個階段多少錢', config: { by: '階段', chart: { shape: 'column', total: { op: 'sum', field: '預估金額' } } } },
      ],
    },
    {
      name: '拜訪紀錄', note: '每次拜訪、通話或開會一筆。',
      fields: [
        { name: '談了什麼', kind: 'text' }, { name: '客戶', kind: 'link', from: '客戶清單' }, { name: '日期', kind: 'date' }, { name: '方式', kind: 'select', options: ['拜訪', '電話', '視訊', '來訪'] },
        { name: '重點', kind: 'longtext' }, { name: '下次聯絡', kind: 'date' }, { name: '已經聯絡', kind: 'checkbox', note: '打勾後就不再提醒。' },
      ],
      rows: [
        ['討論折扣與交期', to('山海精機'), day(-3), '拜訪', '對方希望分兩期付款。', day(1), false], ['確認會員資料欄位', to('日日選物'), day(-6), '視訊', '需要匯入舊會員。', day(-1), false],
        ['第一次介紹', to('安和診所'), day(-8), '電話', '院方想先看示範。', day(6), false], ['參觀教室', to('青田學苑'), day(-25), '拜訪', '設備預算延到明年。', day(-15), true],
      ],
      views: [
        { kind: 'grid', name: '該聯絡了', config: { filters: [{ field: '下次聯絡', op: 'within', value: '3' }, { field: '已經聯絡', op: 'isFalse' }], sorts: [{ field: '下次聯絡', desc: false }], remind: true } },
        { kind: 'calendar', name: '聯絡日曆', config: { by: '下次聯絡', timeline: { color: '方式' } } },
        { kind: 'form', name: '記一次拜訪', config: { form: { intro: '回來的路上用手機填就好。', fields: ['客戶', '日期', '方式', '談了什麼', '重點', '下次聯絡'], required: ['客戶', '日期', '談了什麼'] } } },
        { kind: 'overview', name: '業務報告', config: { tiles: [
          { table: '商機', view: '還在談的', total: { op: 'sum', field: '預估金額' }, title: '還在談的金額' }, { table: '商機', view: '快到成交日', title: '14 天內要成交', unit: '件' }, { table: '拜訪紀錄', view: '該聯絡了', title: '該聯絡了', unit: '家' },
          { table: '商機', view: '每個階段多少錢', wide: true }, { table: '拜訪紀錄', view: '該聯絡了', list: true, title: '該聯絡的客戶' }] } },
      ],
    },
  ],
  computed: [
    { table: '客戶清單', name: '最近聯絡', rollup: { table: '拜訪紀錄', link: '客戶', total: { op: 'max', field: '日期' } } },
    { table: '客戶清單', name: '成交金額', rollup: { table: '商機', link: '客戶', total: { op: 'sum', field: '預估金額' }, only: { field: '階段', value: '成交' } }, look: { prefix: 'NT$' } },
  ],
}

const cards: Template = {
  id: 'cards', name: '名片管理', group: '客戶與聯絡人',
  about: '收到的名片不再躺在抽屜裡，記得是在哪裡認識的、上次聊了什麼。',
  gives: ['打幾個字就找到人', '同一家公司的人排在一起', '該再聯絡的人會提醒'],
  words: '聯絡人 通訊錄 人脈 電話 公司 Email 廠商窗口',
  limits: '要自己打字或從 Excel 貼上，還不能拍照讀名片。',
  tables: [
    {
      name: '往來公司', note: '名片上的公司，每家一筆。',
      fields: [{ name: '公司名稱', kind: 'text' }, { name: '類別', kind: 'select', options: ['客戶', '供應商', '合作夥伴', '其他'] }, { name: '地址', kind: 'text' }, { name: '網站', kind: 'text' }],
      rows: [['山海精機', '供應商', '虛構市範例路 1 號', 'https://shanhai.example'], ['日日選物', '客戶', '虛構市範例路 25 號', 'https://daily.example'], ['青田學苑', '合作夥伴', '虛構市學苑街 8 號', 'https://qingtian.example']],
      rules: [{ kind: 'unique', fields: ['公司名稱'] }],
      views: [],
    },
    {
      name: '名片', note: '每張名片一筆。',
      fields: [
        { name: '姓名', kind: 'text' }, { name: '公司', kind: 'link', from: '往來公司' }, { name: '職稱', kind: 'text' }, { name: '手機', kind: 'text' }, { name: 'Email', kind: 'text' },
        { name: '標籤', kind: 'multi', options: ['決策者', '技術', '採購', '展覽認識'] }, { name: '在哪裡認識', kind: 'text' }, { name: '交換日期', kind: 'date' }, { name: '備註', kind: 'longtext' },
      ],
      rows: [
        ['王小明', to('山海精機'), '業務經理', '0900-000-101', 'ming@shanhai.example', '採購\n決策者', '年度展覽', day(-30), '喜歡先看樣品。'], ['李小華', to('山海精機'), '工程師', '0900-000-102', 'hua@shanhai.example', '技術', '工廠參觀', day(-28), null],
        ['陳大文', to('日日選物'), '店長', '0900-000-103', 'wen@daily.example', '決策者', '客戶介紹', day(-14), null], ['林雅婷', to('青田學苑'), '課程主任', '0900-000-104', 'ting@qingtian.example', '決策者\n展覽認識', '年度展覽', day(-5), '下個月有新課程。'], ['張志偉', to('青田學苑'), '講師', '0900-000-105', 'wei@qingtian.example', '技術\n展覽認識', '年度展覽', day(-5), null],
      ],
      views: [
        { kind: 'grid', name: '依公司', config: { group: '公司' } },
        { kind: 'calendar', name: '什麼時候認識的', config: { by: '交換日期' } },
        { kind: 'form', name: '新增一張名片', config: { form: { intro: '收到名片時先記下來。', fields: ['姓名', '公司', '職稱', '手機', 'Email', '在哪裡認識', '交換日期'], required: ['姓名'] } } },
      ],
    },
    {
      name: '往來紀錄', note: '聊過什麼、什麼時候再聯絡。',
      fields: [{ name: '聊了什麼', kind: 'text' }, { name: '對象', kind: 'link', from: '名片' }, { name: '日期', kind: 'date' }, { name: '下次聯絡', kind: 'date' }, { name: '已經聯絡', kind: 'checkbox', note: '打勾後就不再提醒。' }],
      rows: [['寄樣品', to('王小明'), day(-12), day(2), false], ['討論合作課程', to('林雅婷'), day(-3), day(0), false], ['確認門市尺寸', to('陳大文'), day(-10), day(-6), true]],
      views: [
        { kind: 'grid', name: '該聯絡了', config: { filters: [{ field: '下次聯絡', op: 'within', value: '3' }, { field: '已經聯絡', op: 'isFalse' }], sorts: [{ field: '下次聯絡', desc: false }], remind: true } },
        { kind: 'calendar', name: '聯絡日曆', config: { by: '下次聯絡' } },
        { kind: 'overview', name: '人脈報告', config: { tiles: [{ table: '名片', title: '名片', unit: '張' }, { table: '往來公司', title: '公司', unit: '家' }, { table: '往來紀錄', view: '該聯絡了', title: '該聯絡了', unit: '位' }, { table: '往來紀錄', view: '該聯絡了', list: true, title: '該聯絡的人' }] } },
      ],
    },
  ],
  computed: [
    { table: '往來公司', name: '有幾張名片', rollup: { table: '名片', link: '公司' } },
    { table: '往來紀錄', link: '對象', lookup: ['手機'] },
    { table: '名片', name: '最近聯絡', rollup: { table: '往來紀錄', link: '對象', total: { op: 'max', field: '日期' } } },
  ],
}

const contacts: Template = {
  id: 'contacts', name: '專案聯絡人', group: '客戶與聯絡人',
  about: '每個專案該找誰、他負責什麼，新接手的人也查得到。',
  gives: ['從專案看有哪些人，從人看有哪些專案', '同一個人不用重複登記', '這個月還沒聯絡的一次列出來'],
  words: '窗口 通訊錄 分機 廠商 名冊 誰負責',
  tables: [
    {
      name: '合作專案', note: '需要對外聯絡的專案。',
      fields: [{ name: '專案名稱', kind: 'text' }, { name: '狀態', kind: 'select', options: ['進行中', '準備中', '已結束'], look: { colors: { 進行中: BLUE, 準備中: YELLOW, 已結束: GREEN } } }, { name: '我方負責人', kind: 'person' }, { name: '開始日', kind: 'date' }, { name: '結束日', kind: 'date' }],
      rows: [['新門市裝潢', '進行中', 'me', day(-15), day(20)], ['倉庫搬遷', '進行中', null, day(-5), day(15)], ['年度展覽', '準備中', 'me', day(10), day(45)]],
      views: [{ kind: 'timeline', name: '專案時間軸', config: { by: '開始日', timeline: { end: '結束日', color: '狀態' } } }],
    },
    {
      name: '專案聯絡人', note: '一個人一筆，參與好幾個專案就挑好幾個。',
      fields: [
        { name: '姓名', kind: 'text' }, { name: '公司', kind: 'text' }, { name: '負責什麼', kind: 'select', options: ['決策', '日常窗口', '技術', '採購', '請款'] }, { name: '參與的專案', kind: 'links', from: '合作專案' },
        { name: '電話', kind: 'text' }, { name: 'Email', kind: 'text' }, { name: '最近聯絡', kind: 'date' }, { name: '備註', kind: 'text' },
      ],
      rows: [
        ['王小明', '山海裝潢', '日常窗口', to('新門市裝潢', '年度展覽'), '02-5550-0111', 'ming@shanhai.example', day(-2), null], ['李小華', '山海裝潢', '請款', to('新門市裝潢'), '02-5550-0112', 'hua@shanhai.example', day(-35), '月底前要送單據'],
        ['陳大文', '順路物流', '日常窗口', to('倉庫搬遷'), '02-5550-0113', 'wen@road.example', day(-1), null], ['林雅婷', '順路物流', '決策', to('倉庫搬遷'), '02-5550-0114', 'ting@road.example', day(-40), null], ['張志偉', '會展中心', '日常窗口', to('年度展覽'), '02-5550-0115', 'wei@expo.example', day(-30), '早上比較好找'],
      ],
      views: [
        { kind: 'kanban', name: '依負責的事', config: { by: '負責什麼' } },
        { kind: 'grid', name: '依公司', config: { group: '公司' } },
        { kind: 'grid', name: '這個月還沒聯絡', config: { filters: [{ field: '最近聯絡', op: 'notDuring', value: '這個月' }], sorts: [{ field: '最近聯絡', desc: false }] } },
        { kind: 'calendar', name: '聯絡日曆', config: { by: '最近聯絡' } },
        { kind: 'overview', name: '聯絡人報告', config: { tiles: [{ table: '專案聯絡人', title: '聯絡人', unit: '位' }, { table: '合作專案', title: '專案', unit: '個' }, { table: '專案聯絡人', view: '這個月還沒聯絡', title: '這個月還沒聯絡', unit: '位' }, { table: '專案聯絡人', view: '這個月還沒聯絡', list: true, title: '這個月還沒聯絡的人' }] } },
      ],
    },
  ],
  computed: [{ table: '合作專案', name: '有幾位聯絡人', rollup: { table: '專案聯絡人', link: '參與的專案' } }],
}

export const TEMPLATES: Template[] = [equipment, rooms, projects, budget, crm, cards, contacts, releases, specs, production]
export const TEMPLATE_GROUPS = [...new Set(TEMPLATES.map((t) => t.group))]

/** 主要的表：最後一張有報告的，建立後先打開它。 */
export const mainTable = (t: Template) => t.tables.find((x) => x.views.some((v) => v.kind === 'overview')) ?? t.tables[0]!

/** 範例的日期一律落在平日，不會有人在星期日開會。 */
export function sampleDay(today: string, n: number) {
  const at = new Date(`${today}T00:00:00Z`), off = () => at.getUTCDay() === 0 || at.getUTCDay() === 6, move = (d: number) => at.setUTCDate(at.getUTCDate() + d)
  while (off()) move(n < 0 ? -1 : 1)
  for (let left = Math.abs(n); left > 0;) { move(Math.sign(n)); if (!off()) left-- }
  return at.toISOString().slice(0, 10)
}
export function sampleYearDay(today: string, part: number) {
  const start = Date.parse(`${today.slice(0, 4)}-01-01`)
  return new Date(start + Math.floor((Date.parse(today) - start) / 86_400_000 * part) * 86_400_000).toISOString().slice(0, 10)
}

/** 這張表裡的範例；group 相同的是同一次建立的。 */
export interface SampleTable {
  name: string
  /** 還在的範例，不包含 busy。 */
  ids: string[]
  /** 範例裡改過內容的，可能已經換成真的資料。 */
  edited: { id: string; label: string | null }[]
  /** 自己填的資料用到的範例，刪掉會讓那一格變空白，所以留著。 */
  busy: { id: string; label: string | null }[]
  /** 自己加的有幾筆。 */
  own: number
}
/** 照可以刪除的順序：連到別人的在前面。 */
export interface Samples { template: string; tables: SampleTable[] }
