import type { AutomationConfig, EditableKind, FieldSet, Formula, Look, Mark, NewRule, Rollup, Total, ViewConfig, ViewKind } from '../types.ts'

/**
 * 範本：一按就建好表格、欄位、範例資料與各種畫面。
 * 這個 repo 是公開的，所以內容全部是編造的，不能拿真的清單來改。
 */

/** 範例的內容；日期一律從建立的那天算，提醒與日曆打開就看得到東西。 */
export type SampleValue = string | number | boolean | null
  /** 第幾個工作天，0 是今天，負的是以前。 */
  | { day: number; /** 有時間的，例如「09:30」。 */ at?: string }
  /** 今年到今天為止，走到幾分之幾的那一天；用在只算今年的統計。 */
  | { year: number; /** 去年的同一段時間。 */ ago?: 1 }
  /** 建立的人自己。 */
  | 'me'
  /** 圖片，是 server/samples 裡的檔名。 */
  | { photo: string }
  /** 附件，file 是 server/samples 裡的檔名，name 是格子裡看到的名稱。 */
  | { file: string; name: string }
  /** 連到別張表的哪幾筆，寫那一筆的第一欄。 */
  | { to: string[] }

export interface TemplateField { name: string; kind: EditableKind; options?: string[]; /** 從哪張表挑選。 */ from?: string; note?: string; look?: Look }
export interface TemplateView { kind: ViewKind; name: string; config: Partial<ViewConfig> }
/** 拿這張表來試一種功能；有 view 就是在那個畫面上試。 */
export type TryKind = '畫面' | '欄位與計算' | '提醒與把關'
export const TRY_KINDS: TryKind[] = ['畫面', '欄位與計算', '提醒與把關']
/** 畫面上用哪一張小圖。 */
export type Pic = 'gantt' | 'lanes' | 'kanban' | 'calendar' | 'gallery' | 'bars' | 'line' | 'pivot' | 'report' | 'form' | 'across' | 'group' | 'remind' | 'mark' | 'calc' | 'link' | 'wide' | 'clip' | 'doc' | 'stars' | 'approve' | 'bell' | 'chat' | 'block'
export interface Try { kind: TryKind; pic: Pic; what: string; view?: string; how: string }
export interface TemplateTable {
  name: string
  note: string
  fields: TemplateField[]
  /** 照 fields 的順序；第一欄用來讓別張表找到這一筆，不能重複。 */
  rows: SampleValue[][]
  rules?: NewRule[]
  marks?: Mark[]
  /** 寬表裡可以寫在同一格的欄位。 */
  sets?: FieldSet[]
  totals?: Record<string, Total>
  /** 算出來的欄位要插在中間時才寫。 */
  order?: string[]
  /** 報告裡的 view 寫的是檢視的名稱。 */
  views: TemplateView[]
  tries?: Try[]
  /** 「1月」到「12月」這幾欄，每一格存成另一張表的一筆。 */
  months?: { name: string; value: string }
  /** 每幾天請建立的人確認一次內容。 */
  check?: number
  /** 改這幾欄要先經過建立的人同意；waiting 是一件同事已經送出、在等的。 */
  gate?: { fields: string[]; waiting: { row: string; field: string; to: string | number } }
  /** 只在 tabloom 裡通知與新增，不能有會送到外面的。 */
  automations?: { name: string; config: Omit<AutomationConfig, 'zone' | 'send'> }[]
  comments?: { row: string; text: string }[]
  /** 一位同事說這一筆有錯，也填好了對的。 */
  wrong?: { row: string; field: string; to: string; note: string }
}
/** 算出來的欄位，照順序建立。 */
export type Computed = { table: string; look?: Look } & ({ link: string; lookup: string[] } | { name: string; formula: Formula } | { name: string; rollup: Rollup })
export interface Template {
  id: string
  name: string
  pic: Pic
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
const MONTHS = Array.from({ length: 12 }, (_, i) => `${i + 1}月`)
const lastYear = (part: number) => ({ year: part, ago: 1 as const })
/** 從範本建立的表都這樣開頭，才不會和正式的資料混在一起；清掉範例時可以一起拿掉。 */
export const SAMPLE_PREFIX = '範本-'
const [BLUE, ORANGE, TEAL, YELLOW, , GREEN, , RED] = [0, 1, 2, 3, 4, 5, 6, 7]

const equipment: Template = {
  id: 'equipment', pic: 'lanes', name: '設備借用與校驗', group: '東西與場地',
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
        { name: '說明書', kind: 'text', note: '文件留在原本的系統，這裡只放連結。先打名稱，空一格，再貼上網址。' },
        { name: '上次校驗', kind: 'date', note: '不用校驗的設備留空白。' },
        { name: '幾個月校驗一次', kind: 'number' },
      ],
      rows: [
        ['示波器 A', 'EQ-001', '量測儀器', '二樓實驗室', '操作說明書 https://example.com/docs/eq-001', day(-254), 12],
        ['示波器 B', 'EQ-002', '量測儀器', '二樓實驗室', '操作說明書 https://example.com/docs/eq-002', day(-266), 12],
        ['數位電表', 'EQ-003', '量測儀器', '二樓實驗室', '快速上手 https://example.com/docs/eq-003', day(-40), 6],
        ['展示用筆電', 'EQ-004', '筆電', '一樓櫃台', '開機與登入步驟 https://example.com/docs/eq-004', null, null],
        ['攜帶投影機', 'EQ-005', '會議設備', '一樓櫃台', '接線圖 https://example.com/docs/eq-005', null, null],
        ['電動起子組', 'EQ-006', '工具', '倉庫', null, null, null],
      ],
      rules: [{ kind: 'unique', fields: ['財產編號'] }],
      marks: [{ field: '下次校驗', op: 'past', color: RED, row: false }],
      views: [
        { kind: 'grid', name: '快到校驗日', config: { filters: [{ field: '下次校驗', op: 'within', value: '30' }], sorts: [{ field: '下次校驗', desc: false }], remind: true } },
        { kind: 'chart', name: '各類有幾台', config: { by: '類別', chart: { shape: 'pie' } } },
      ],
      check: 30,
      tries: [
        { kind: '提醒與把關', what: '到期提醒', pic: 'remind', view: '快到校驗日', how: '把一台的「上次校驗」改成今天，它就離開清單。' },
        { kind: '提醒與把關', what: '定期確認內容', pic: 'approve', how: '每個月請負責人確認一次。按表名旁邊的「負責」就能改。' },
        { kind: '欄位與計算', what: '連到別的系統的文件', pic: 'doc', how: '點「說明書」的名稱，就在原本的系統打開。' },
        { kind: '欄位與計算', what: '從這一筆走到那一筆', pic: 'link', how: '打開一台設備，往下看它借出過的每一次。' },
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
      tries: [
        { kind: '提醒與把關', what: '擋下重複借用', pic: 'block', how: '新增一筆，設備選「示波器 A」，存不進去。' },
        { kind: '提醒與把關', what: '過期自動標紅', pic: 'mark', view: '還沒還的', how: '填上「歸還日」，紅色就消失。' },
        { kind: '畫面', what: '日曆', pic: 'calendar', view: '借用日曆', how: '拖長條改日期。' },
        { kind: '畫面', what: '一台一列的時間軸', pic: 'lanes', view: '每台的借用時間', how: '一台一列，空的日期點一下就能借。' },
        { kind: '畫面', what: '填寫表單', pic: 'form', view: '借用登記', how: '填一筆送出，回「還沒還的」就看得到。' },
        { kind: '欄位與計算', what: '自動寫好要傳的話', pic: 'chat', how: '複製「提醒的話」，直接傳給對方。' },
        { kind: '欄位與計算', what: '到今天幾天', pic: 'calc', how: '還沒還的，「借了幾天」每天自己加。' },
      ],
      rows: [
        ['王小明', to('示波器 A'), day(-6), day(-1), null, '電源板測試'],
        ['李小華', to('展示用筆電'), day(-3), day(2), null, '客戶展示'],
        ['陳大文', to('攜帶投影機'), day(-1), day(9), null, '教育訓練'],
        ['林雅婷', to('數位電表'), day(-15), day(-10), day(-11), '線路檢查'],
        ['王小明', to('電動起子組'), day(-12), day(-9), day(-9), '組裝展示架'],
        ['張志偉', to('展示用筆電'), day(-20), day(-16), day(-16), '外部簡報'],
      ],
      order: ['id', '借用人', '設備', '提醒的話', '借了幾天', '借出日', '預計歸還', '歸還日', '用途'],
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
    { table: '設備借用', name: '借了幾天', formula: { first: '借出日', steps: [{ op: 'to', field: '歸還日', untilToday: '' }] } },
    { table: '設備借用', name: '提醒的話', formula: { first: '借用人', steps: [], text: { parts: [{ field: '借用人' }, { text: ' 您好，您借的「' }, { field: '設備' }, { text: '」請在 ' }, { field: '預計歸還' }, { text: ' 以前歸還，謝謝。' }], timeZone: '' } } },
  ],
}

const rooms: Template = {
  id: 'rooms', pic: 'calendar', name: '會議室與排班', group: '東西與場地',
  about: '誰訂了哪一間、今天誰值班，大家看同一份。',
  gives: ['同一間同一個時段不能訂兩次', '排班格上拖一下就換班', '一份表單讓同事自己訂'],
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
      tries: [
        { kind: '提醒與把關', what: '擋下撞期', pic: 'block', view: '預約會議室', how: '選已經有人訂的時間，會說撞到哪一場。' },
        { kind: '畫面', what: '今天的清單', pic: 'remind', view: '今天的預約', how: '明天打開，就是明天的。' },
      ],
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
      tries: [{ kind: '畫面', what: '排班格', pic: 'wide', view: '排班格', how: '把一個人拖到別天，或點空格填人。' }],
      views: [
        { kind: 'wide', name: '排班格', config: { wide: { rows: ['班別'], column: '日期', cells: ['值班人'], every: 'day', span: 'week', blocks: true } } },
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
  id: 'projects', pic: 'gantt', name: '專案進度', group: '專案與錢',
  about: '每個專案做到哪裡、誰負責、什麼快到期，開會前不用再一個一個問。',
  gives: ['甘特圖上看先後、里程碑，和原定計畫差幾天', '拖曳卡片就能改狀態，完成幾成自動算', '快到期的會提醒'],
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
        { kind: 'across', name: '專案與工作一起看', config: { across: { match: 'all', filters: [], sorts: [{ field: 'a', desc: false }, { field: 'c', desc: false }], rows: [{ table: '專案工作', link: '專案', back: true }], columns: [
          { id: 'a', path: [], field: '專案名稱' }, { id: 'b', path: [], field: '目標' },
          ...([['工作內容', 'd'], ['狀態', 'e'], ['負責人', 'f'], ['截止日', 'c']] as const).map(([field, id]) => ({ id, path: [{ table: '專案工作', link: '專案', back: true as const }], field, title: field })),
        ] } } },
      ],
      tries: [
        { kind: '畫面', what: '跨表畫面', pic: 'across', view: '專案與工作一起看', how: '兩張表合成一張看。' },
        { kind: '欄位與計算', what: '統計別張表', pic: 'link', how: '把一件工作改成完成，「完成幾成」跟著變。' },
      ],
    },
    {
      name: '專案工作', note: '專案底下的每一件工作。',
      fields: [
        { name: '工作內容', kind: 'text' }, { name: '專案', kind: 'link', from: '專案清單' },
        { name: '狀態', kind: 'select', options: ['還沒開始', '進行中', '卡住了', '完成'], look: { colors: { 還沒開始: YELLOW, 進行中: BLUE, 卡住了: RED, 完成: GREEN } } },
        { name: '負責人', kind: 'person', note: '從成員裡挑；還沒邀請同事時只有你自己。' }, { name: '開始日', kind: 'date' }, { name: '截止日', kind: 'date' },
        { name: '要等哪幾件', kind: 'links', from: '專案工作', note: '前面這幾件做完才能開始，甘特圖上會畫箭頭。' },
        { name: '里程碑', kind: 'checkbox', note: '重要的日子，甘特圖上畫成 ◆。' },
        { name: '屬於哪個大項', kind: 'link', from: '專案工作', note: '大項自己不用填日期，照底下的小項算。' },
        { name: '原定開始日', kind: 'date' }, { name: '原定完成日', kind: 'date', note: '一開始談好的日期，用來看現在晚了幾天。' }, { name: '備註', kind: 'text' },
        { name: '跟著開始', kind: 'links', from: '專案工作', note: '和這幾件一起開始，甘特圖上從頭連到頭。' }, { name: '跟著做完', kind: 'links', from: '專案工作', note: '和這幾件一起做完，甘特圖上從尾連到尾。' },
      ],
      rows: [
        ['內容準備', to('官網改版'), '進行中', 'me', null, null, null, false, null, null, null, '大項，日期照底下的小項算', null, null],
        ['整理舊網站內容', to('官網改版'), '完成', 'me', day(-20), day(-14), null, false, to('內容準備'), day(-20), day(-14), null, null, null],
        ['拍產品照片', to('官網改版'), '卡住了', null, day(-3), day(4), to('整理舊網站內容'), false, to('內容準備'), day(-6), day(0), '等樣品寄到', null, null],
        ['製作與上線', to('官網改版'), '進行中', 'me', null, null, null, false, null, null, null, '大項，日期照底下的小項算', null, null],
        ['畫新版首頁', to('官網改版'), '進行中', 'me', day(-8), day(2), to('整理舊網站內容'), false, to('製作與上線'), day(-10), day(0), null, null, null],
        ['套用到每一頁', to('官網改版'), '還沒開始', null, day(5), day(14), to('畫新版首頁', '拍產品照片'), false, to('製作與上線'), day(1), day(10), null, null, null],
        ['上線前測試', to('官網改版'), '還沒開始', null, day(15), day(22), to('套用到每一頁'), false, to('製作與上線'), day(11), day(18), null, null, null],
        ['新官網上線', to('官網改版'), '還沒開始', 'me', day(23), day(23), to('上線前測試'), true, to('製作與上線'), day(19), day(19), '里程碑', null, null],
        ['量新倉庫尺寸', to('倉庫搬遷'), '完成', null, day(-10), day(-7), null, false, null, null, null, null, null, null],
        ['訂貨架', to('倉庫搬遷'), '進行中', 'me', day(-5), day(-1), to('量新倉庫尺寸'), false, null, null, null, '廠商說會晚兩天', null, null],
        ['搬貨與盤點', to('倉庫搬遷'), '還沒開始', null, day(6), day(10), to('訂貨架'), false, null, null, null, null, null, null],
        ['選攤位', to('年度展覽'), '還沒開始', 'me', day(3), day(8), null, false, null, null, null, null, null, null],
        ['做展覽海報', to('年度展覽'), '還沒開始', null, day(7), day(13), null, false, null, null, null, null, to('選攤位'), null],
      ],
      automations: [{ name: '工作卡住了就通知負責人', config: { match: 'all', filters: [{ field: '狀態', op: 'is', value: '卡住了' }], notify: { fields: ['負責人'], people: [] } } }],
      comments: [{ row: '拍產品照片', text: '範例留言：樣品改成下星期寄到，拍照先往後排。' }],
      tries: [
        { kind: '畫面', what: '甘特圖', pic: 'gantt', view: '甘特圖', how: '照「能做的 11 件事」一件一件試，做到了會打勾。' },
        { kind: '畫面', what: '看板', pic: 'kanban', view: '看板', how: '拖卡片到另一欄，狀態就改了。' },
        { kind: '提醒與把關', what: '自動通知同事', pic: 'bell', how: '同事把你負責的工作改成「卡住了」，你就會收到通知。' },
        { kind: '提醒與把關', what: '留言與提到同事', pic: 'chat', how: '打開「拍產品照片」，拉到最下面。輸入 @ 提到同事。' },
        { kind: '畫面', what: '只看我的', pic: 'remind', view: '我的工作', how: '每個人打開，都只看到自己負責的。' },
        { kind: '畫面', what: '報告', pic: 'report', view: '進度報告', how: '數字、圖和清單在同一頁。' },
      ],
      marks: [{ field: '截止日', op: 'past', and: [{ field: '狀態', op: 'isNot', value: '完成' }], color: RED, row: false }],
      views: [
        { kind: 'kanban', name: '看板', config: { by: '狀態' } },
        { kind: 'timeline', name: '甘特圖', config: { first: true, by: '開始日', timeline: { end: '截止日', color: '狀態', wait: '要等哪幾件', waitStart: '跟著開始', waitEnd: '跟著做完', part: '屬於哪個大項', mark: '里程碑', planStart: '原定開始日', planEnd: '原定完成日' } } },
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
  id: 'budget', pic: 'bars', name: '預算與實際支出', group: '專案與錢',
  about: '每一項預算花了多少、還剩多少，登記支出就自動算好。',
  gives: ['還剩多少、用了幾成自動算', '快超過的標成橘色，超過的標成紅色', '快到付款期限時提醒'],
  words: '費用 花費 金額 請款 付款 帳 成本 經費 每月 寬表',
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
      gate: { fields: ['年度預算'], waiting: { row: '參展', field: '年度預算', to: 450000 } },
      tries: [
        { kind: '提醒與把關', what: '修改要先經過同意', pic: 'approve', how: '左邊「要處理的」有一件在等，按同意或退回。' },
        { kind: '欄位與計算', what: '自動計算', pic: 'calc', how: '改「年度預算」，後面幾欄馬上重算。' },
        { kind: '畫面', what: '圖表比較兩個數字', pic: 'bars', view: '預算和實際', how: '點一條，列出底下是哪幾筆。' },
      ],
      totals: { 年度預算: 'sum', 今年已支出: 'sum', 還剩多少: 'sum' },
      marks: [{ field: '用了幾成', op: 'gt', value: '100', color: RED, row: false }, { field: '用了幾成', op: 'gte', value: '80', color: ORANGE, row: false }],
      order: ['id', '預算名稱', '部門', '年度預算', '今年已支出', '還剩多少', '用了幾成', '狀況', '說明'],
      views: [
        { kind: 'chart', name: '預算和實際', config: { by: '預算名稱', chart: { shape: 'column', total: { op: 'sum', field: '年度預算' }, also: ['今年已支出'], whole: true } } },
      ],
    },
    {
      name: '支出紀錄', note: '每花一筆就登記一筆，選好是哪一項預算。',
      fields: [
        { name: '買了什麼', kind: 'text' }, { name: '預算項目', kind: 'link', from: '預算項目' }, { name: '日期', kind: 'date' }, { name: '金額', kind: 'number', look: { prefix: 'NT$' } },
        { name: '廠商', kind: 'text' }, { name: '狀態', kind: 'select', options: ['待請款', '請款中', '已付款'], look: { colors: { 待請款: YELLOW, 請款中: BLUE, 已付款: GREEN } } }, { name: '付款期限', kind: 'date', look: { style: 'roc' } },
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
        ['去年的文具', to('辦公用品'), lastYear(0.2), 21000, '日日文具', '已付款', null],
        ['去年的展覽攤位', to('參展'), lastYear(0.5), 260000, '山海會展', '已付款', null],
        ['去年的測試治具', to('測試材料'), lastYear(0.8), 96000, '山海精機', '已付款', null],
        ['備用感測器', to('測試材料'), { year: 0.95 }, 61000, '山海精機', '待請款', day(-1)],
      ],
      totals: { 金額: 'sum' },
      tries: [
        { kind: '欄位與計算', what: '帶出別張表的內容', pic: 'link', how: '換一個預算項目，「部門」跟著換。' },
        { kind: '畫面', what: '和去年同月比', pic: 'bars', view: '每月花多少', how: '今年和去年並排。' },
        { kind: '欄位與計算', what: '民國年', pic: 'calc', how: '「付款期限」顯示成民國年。' },
        { kind: '畫面', what: '目標與超標', pic: 'report', view: '預算報告', how: '「今年已支出」設了上限，超過會標出來。' },
      ],
      views: [
        { kind: 'grid', name: '快到付款期限', config: { filters: [{ field: '付款期限', op: 'within', value: '7' }, { field: '狀態', op: 'isNot', value: '已付款' }], sorts: [{ field: '付款期限', desc: false }], remind: true } },
        { kind: 'kanban', name: '請款進度', config: { by: '狀態' } },
        { kind: 'calendar', name: '支出日曆', config: { by: '日期', timeline: { color: '狀態' } } },
        { kind: 'chart', name: '每月花多少', config: { by: '日期', chart: { shape: 'column', every: 'month', years: true, total: { op: 'sum', field: '金額' } } } },
        { kind: 'chart', name: '各部門花多少', config: { by: '部門', chart: { shape: 'pie', total: { op: 'sum', field: '金額' } } } },
        { kind: 'form', name: '登記支出', config: { form: { intro: '一筆支出填一次。', fields: ['買了什麼', '預算項目', '日期', '金額', '廠商', '付款期限'], required: ['買了什麼', '預算項目', '日期', '金額'] } } },
        { kind: 'overview', name: '預算報告', config: { tiles: [
          { table: '預算項目', total: { op: 'sum', field: '年度預算' }, title: '今年的預算' }, { table: '支出紀錄', total: { op: 'sum', field: '金額' }, during: { field: '日期', value: '今年' }, title: '今年已支出', goal: { kind: 'most', value: 930000 } }, { table: '支出紀錄', view: '快到付款期限', title: '7 天內要付款', unit: '筆' },
          { table: '預算項目', view: '預算和實際', wide: true }, { table: '支出紀錄', view: '每月花多少' }, { table: '支出紀錄', view: '各部門花多少' }] } },
      ],
    },
    {
      name: '每月預算', note: '一個部門一列，1 月到 12 月照樣一格一格填。',
      fields: [{ name: '部門與項目', kind: 'text' }, ...MONTHS.map((name) => ({ name, kind: 'number' as const })), { name: '備註', kind: 'text' }],
      rows: [
        ['行政：辦公用品', ...MONTHS.map(() => 5000), null], ['業務：客戶拜訪', ...MONTHS.map((_, i) => (i % 3 ? 8000 : 14000)), '每季第一個月拜訪比較多'],
        ['研發：測試材料', ...MONTHS.map((_, i) => (i < 6 ? 20000 : 12000)), null],
      ],
      months: { name: '每月預算的每一格', value: '金額' },
      views: [],
      tries: [{ kind: '欄位與計算', what: '照寬表填寫', pic: 'wide', how: '一個月一欄，像 Excel 一樣填或貼上。' }],
    },
  ],
  computed: [
    { table: '支出紀錄', link: '預算項目', lookup: ['部門'] },
    { table: '預算項目', name: '今年已支出', rollup: { table: '支出紀錄', link: '預算項目', total: { op: 'sum', field: '金額' }, during: { field: '日期', value: '今年', timeZone: '' } }, look: { prefix: 'NT$' } },
    { table: '預算項目', name: '還剩多少', formula: { first: '年度預算', steps: [{ op: '-', field: '今年已支出' }] }, look: { prefix: 'NT$' } },
    { table: '預算項目', name: '用了幾成', formula: { first: '今年已支出', steps: [{ op: '/', field: '年度預算' }, { op: '*', number: '100' }] }, look: { style: 'percent', decimals: 0 } },
    { table: '預算項目', name: '狀況', formula: { first: '用了幾成', steps: [], bands: [{ from: '100', label: '超支' }, { from: '80', label: '快用完' }], below: '還夠用' }, look: { colors: { 超支: RED, 快用完: ORANGE, 還夠用: GREEN } } },
  ],
}

const releases: Template = {
  id: 'releases', pic: 'link', name: '釋出與料號對照', group: '產品與生產',
  about: '哪個料號用哪一版韌體、最新是哪一版、哪個客戶還在用舊版，查一次就知道。',
  gives: ['每個產品組合現在用哪一版，一眼看到', '客戶還在用停用的版本會提醒', '釋出的進度排成看板', '快到釋出日還沒核可的會提醒'],
  words: 'FW 韌體 版本 版次 現行版本 產品組合 客戶用版 換版 release 軟體 發行 BOM 料件',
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
      tries: [{ kind: '欄位與計算', what: '一筆連到好幾筆', pic: 'link', how: '「適用料號」可以挑好幾個。' }],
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
    {
      name: '產品組合', note: '每一種搭配一筆。換版時只要改「現行版本」，釋出日會跟著變。',
      fields: [
        { name: '組合', kind: 'text' }, { name: '料號', kind: 'link', from: '料號清單' }, { name: '搭配的零件', kind: 'text' }, { name: '容量', kind: 'select', options: ['64 GB', '128 GB', '256 GB'] },
        { name: '現行版本', kind: 'link', from: '釋出紀錄', note: '現在出貨用的版本。' }, { name: '上一版', kind: 'link', from: '釋出紀錄' }, { name: '備註', kind: 'text' },
      ],
      rows: [
        ['標準型 64 GB', to('DEMO-TC100-A'), '範例記憶體 A', '64 GB', to('TC100 v1.1.0'), to('TC100 v1.0.0'), null], ['標準型 128 GB', to('DEMO-TC100-A'), '範例記憶體 B', '128 GB', to('TC100 v1.1.0'), to('TC100 v1.0.0'), null],
        ['戶外型 128 GB', to('DEMO-TC100-B'), '範例記憶體 B', '128 GB', to('TC100 v1.1.0'), to('TC100 v1.0.0'), '等 v1.1.1 核可後換版'], ['閘道器 256 GB', to('DEMO-GW5'), '範例記憶體 C', '256 GB', null, null, '還在測試，沒有正式版'],
      ],
      rules: [{ kind: 'unique', fields: ['組合'] }],
      order: ['組合', '料號', '現行版本', '釋出日', '容量', '搭配的零件', '上一版', '備註'],
      views: [{ kind: 'grid', name: '依容量', config: { group: '容量' } }, { kind: 'grid', name: '還沒有正式版', config: { filters: [{ field: '現行版本', op: 'empty' }] } }],
    },
    {
      name: '客戶用版', note: '哪個客戶、哪個組合、用哪一版，各一筆。',
      fields: [
        { name: '紀錄', kind: 'text' }, { name: '客戶', kind: 'text' }, { name: '組合', kind: 'link', from: '產品組合' }, { name: '用哪一版', kind: 'link', from: '釋出紀錄' }, { name: '換版日', kind: 'date' }, { name: '備註', kind: 'text' },
      ],
      rows: [
        ['U-001', '範例客戶甲', to('標準型 64 GB'), to('TC100 v1.1.0'), day(-30), null], ['U-002', '範例客戶甲', to('戶外型 128 GB'), to('TC100 v1.0.0'), day(-100), '下個月一起換'],
        ['U-003', '範例客戶乙', to('標準型 128 GB'), to('TC100 v1.1.0'), day(-20), null], ['U-004', '範例客戶丙', to('標準型 64 GB'), to('TC100 v1.0.0'), day(-110), null],
      ],
      rules: [{ kind: 'unique', fields: ['紀錄'] }, { kind: 'unique', fields: ['客戶', '組合'] }],
      order: ['紀錄', '客戶', '組合', '用哪一版', '狀態', '現行版本', '換版日', '備註'],
      views: [
        { kind: 'grid', name: '還在用停用的版本', config: { order: ['紀錄', '客戶', '組合', '用哪一版', '狀態', '現行版本', '換版日'], filters: [{ field: '狀態', op: 'is', value: '已停用' }], sorts: [{ field: '換版日', desc: false }], remind: true } },
        { kind: 'grid', name: '依版本', config: { group: '用哪一版' } },
      ],
      tries: [{ kind: '提醒與把關', what: '誰還在用舊的', pic: 'remind', view: '還在用停用的版本', how: '把「用哪一版」改成新版，這一筆就從這裡消失。' }],
    },
  ],
  computed: [
    { table: '料號清單', name: '釋出過幾版', rollup: { table: '釋出紀錄', link: '適用料號' } },
    { table: '料號清單', name: '最近釋出日', rollup: { table: '釋出紀錄', link: '適用料號', total: { op: 'max', field: '釋出日' }, only: { field: '狀態', value: '已釋出' } } },
    { table: '產品組合', link: '現行版本', lookup: ['釋出日'] },
    { table: '客戶用版', link: '用哪一版', lookup: ['狀態'] },
    { table: '客戶用版', link: '組合', lookup: ['現行版本'] },
  ],
}

const specs: Template = {
  id: 'specs', pic: 'gallery', name: '車輛與產品規格表', group: '產品與生產',
  about: '每一款的照片和規格放在同一張表，要比較、要印型錄都從這裡拿。',
  gives: ['照片排成型錄，點一張就看到完整規格', '續航、售價直接畫圖比較', '快到上市日還沒定案的會提醒'],
  words: '車子 汽車 型錄 目錄 圖片 照片 樣品 SPEC 比較 款式 型號 顏色',
  limits: '別的產品也能用，欄位名稱直接改。',
  tables: [
    {
      name: '車款規格', note: '一款一筆，照片放最能代表這一款的那張。',
      fields: [
        { name: '車款', kind: 'text' }, { name: '照片', kind: 'image' }, { name: '車型', kind: 'select', options: ['掀背', '休旅', '跑車', '廂型'] },
        { name: '狀態', kind: 'select', options: ['規劃中', '即將上市', '販售中', '停售'], look: { colors: { 規劃中: YELLOW, 即將上市: BLUE, 販售中: GREEN, 停售: RED } } },
        { name: '售價', kind: 'number', look: { prefix: 'NT$', decimals: 0 } }, { name: '續航（公里）', kind: 'number' }, { name: '座位數', kind: 'number' }, { name: '車長（公釐）', kind: 'number' },
        { name: '上市日', kind: 'date', note: '還沒上市的填預計日期。' }, { name: '試乘評分', kind: 'number', look: { style: 'stars' } }, { name: '規格書', kind: 'file' }, { name: '特色', kind: 'longtext' },
      ],
      rows: [
        ['小葉 100', photo('hatch-green'), '掀背', '販售中', 790000, 380, 5, 3980, day(-180), 4, { file: 'spec.pdf', name: '小葉 100 規格書（範例）.pdf' }, '好停車，後座可以全部放平。'],
        ['山行 300', photo('suv-blue'), '休旅', '販售中', 1280000, 520, 5, 4620, day(-90), 5, null, '四輪驅動，後車廂電動開關。'],
        ['疾風 S', photo('coupe-red'), '跑車', '即將上市', 1690000, 460, 4, 4450, day(10), null, null, '零到一百公里 4.8 秒。'],
        ['好載 L', photo('van-white'), '廂型', '規劃中', 1150000, 310, 3, 5140, day(60), null, null, '側門開口加寬，棧板可以直接推進去。'],
      ],
      order: ['id', '車款', '照片', '規格書', '試乘評分', '車型', '狀態', '售價', '續航（公里）', '座位數', '車長（公釐）', '上市日', '特色'],
      rules: [{ kind: 'unique', fields: ['車款'] }],
      tries: [
        { kind: '畫面', what: '圖庫與圖片', pic: 'gallery', view: '圖片型錄', how: '點照片放大，打開一筆可以貼上新的圖片。' },
        { kind: '欄位與計算', what: '附件', pic: 'clip', how: '點檔名下載，把檔案拖進格子就加上。' },
        { kind: '欄位與計算', what: '星等', pic: 'stars', how: '「試乘評分」填 1 到 5。' },
      ],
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
  id: 'production', pic: 'pivot', name: '生產現場紀錄', group: '產品與生產',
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
      tries: [
        { kind: '畫面', what: '分成幾排的看板', pic: 'kanban', view: '工單看板', how: '拖卡片到別格，產線和狀態一起改。' },
        { kind: '畫面', what: '分組與加總', pic: 'group', view: '依產線與狀態', how: '點組名收起來。' },
        { kind: '畫面', what: '樞紐分析', pic: 'pivot', view: '產線對照狀態', how: '點一個數字，列出是哪幾張工單。' },
        { kind: '欄位與計算', what: '進度條', pic: 'calc', how: '改「做好幾個」，進度條跟著變。' },
      ],
      views: [
        { kind: 'kanban', name: '工單看板', config: { by: '狀態', timeline: { lane: '產線' } } },
        { kind: 'timeline', name: '產線排程', config: { by: '開工日', timeline: { end: '交期', lane: '產線', color: '狀態' } } },
        { kind: 'grid', name: '依產線與狀態', config: { group: '產線', subgroup: '狀態' } },
        { kind: 'chart', name: '產線對照狀態', config: { by: '產線', chart: { shape: 'table', split: '狀態' } } },
        { kind: 'grid', name: '快到交期', config: { filters: [{ field: '交期', op: 'within', value: '7' }, { field: '狀態', op: 'isNot', value: '已完工' }], sorts: [{ field: '交期', desc: false }], remind: true } },
      ],
    },
    {
      name: '檢驗紀錄', note: '每次檢驗一筆，不良率自動算。',
      fields: [
        { name: '檢驗項目', kind: 'text' }, { name: '工單', kind: 'link', from: '工單' }, { name: '檢驗日', kind: 'date' }, { name: '抽檢數', kind: 'number' }, { name: '不良數', kind: 'number' },
        { name: '判定', kind: 'select', options: ['合格', '特採', '退回'], look: { colors: { 合格: GREEN, 特採: ORANGE, 退回: RED } } }, { name: '檢驗人', kind: 'text' }, { name: '怎麼處理', kind: 'longtext', note: '特採或退回時才要寫。' },
      ],
      rows: [
        ['外觀檢查', to('WO-0101'), day(-4), 50, 0, '合格', '林雅婷', null], ['通電測試', to('WO-0101'), day(-2), 50, 2, '特採', '林雅婷', '客戶同意先收，下一批改善。'], ['外觀檢查', to('WO-0102'), day(-1), 80, 1, '合格', '張志偉', null],
        ['精度測試', to('WO-0099'), day(-5), 60, 5, '退回', '張志偉', '整批退回重測。'], ['出貨檢查', to('WO-0100'), day(-9), 30, 0, '合格', '林雅婷', null],
      ],
      automations: [{ name: '檢驗退回就開一筆異常', config: { match: 'all', filters: [{ field: '判定', op: 'is', value: '退回' }], create: { table: '異常紀錄', values: [{ field: '發生什麼事', from: '檢驗項目' }, { field: '工單', from: '工單' }, { field: '發生日', days: 0 }, { field: '狀態', value: '處理中' }, { field: '處理期限', days: 3 }] } } }],
      tries: [
        { kind: '畫面', what: '表單依答案換題目', pic: 'form', view: '填檢驗結果', how: '「判定」選退回，才會多問「怎麼處理」。' },
        { kind: '提醒與把關', what: '自動新增下一筆', pic: 'bell', how: '把「判定」改成退回，「異常紀錄」自動多一筆。' },
        { kind: '提醒與把關', what: '不良率超標標紅', pic: 'mark', how: '改「不良數」，超過 2% 變紅。' },
      ],
      marks: [{ field: '不良率', op: 'gt', value: '2', color: RED, row: false }],
      order: ['id', '檢驗項目', '工單', '檢驗日', '抽檢數', '不良數', '不良率', '判定', '檢驗人', '怎麼處理'],
      views: [
        { kind: 'form', name: '填檢驗結果', config: { form: { intro: '', fields: ['工單', '檢驗項目', '檢驗日', '抽檢數', '不良數', '判定', '怎麼處理', '檢驗人'], required: ['工單', '檢驗項目', '檢驗日', '抽檢數', '不良數', '判定'],
          when: { 怎麼處理: { field: '判定', op: 'is', values: ['特採', '退回'] } }, must: { 怎麼處理: { field: '判定', op: 'is', values: ['特採', '退回'] } } } } },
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
      name: '每日產量', note: '一條產線一天一筆，不用填好幾欄日期。',
      fields: [{ name: '產線', kind: 'text' }, { name: '日期', kind: 'date' }, { name: '預計', kind: 'number' }, { name: '實際', kind: 'number' }],
      // 今天的還沒填，看得出哪幾格要補。
      rows: ([['一線', 120], ['二線', 200], ['三線', 80]] as const).flatMap(([line, plan]) => [-6, 4, -15, 2, null].map((gap, i) => [line, day(i - 4), plan, gap === null ? null : plan + gap])),
      rules: [{ kind: 'unique', fields: ['產線', '日期'] }],
      tries: [{ kind: '畫面', what: '寬表', pic: 'wide', view: '各線產量', how: '直接在格子裡打字，或從 Excel 貼上一整塊。' }],
      views: [
        { kind: 'wide', name: '各線產量', config: { wide: { rows: ['產線'], column: '日期', cells: ['實際'], every: 'day', sums: true } } },
        { kind: 'chart', name: '每天的產量', config: { by: '日期', chart: { shape: 'line', every: 'day', split: '產線', total: { op: 'sum', field: '實際' } } } },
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
  id: 'crm', pic: 'kanban', name: '客戶與商機', group: '客戶與聯絡人',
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
      views: [
        { kind: 'grid', name: '我的客戶', config: { filters: [{ field: '負責業務', op: 'isMe' }] } },
        { kind: 'across', name: '客戶總覽', config: { across: { match: 'all', filters: [], sorts: [{ field: 'c', desc: true }], rows: [], columns: [
          { id: 'a', path: [], field: '客戶名稱' }, { id: 'b', path: [], field: '窗口' },
          { id: 'c', path: [{ table: '商機', link: '客戶', back: true }], field: '預估金額', op: 'sum', title: '商機金額' },
          { id: 'd', path: [{ table: '拜訪紀錄', link: '客戶', back: true }], op: 'count', title: '拜訪幾次' },
          { id: 'e', path: [{ table: '拜訪紀錄', link: '客戶', back: true }], field: '日期', op: 'max', title: '最近拜訪' },
        ] } } },
      ],
      tries: [{ kind: '畫面', what: '跨三張表統計', pic: 'across', view: '客戶總覽', how: '金額和次數來自另外兩張表。' }],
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
  id: 'cards', pic: 'form', name: '名片管理', group: '客戶與聯絡人',
  about: '收到的名片不再躺在抽屜裡：原圖留著，也記得在哪裡認識的、上次聊了什麼。',
  gives: ['打幾個字或看名片圖就找到人', '同一家公司的人排在一起', '該再聯絡的人會提醒'],
  words: '聯絡人 通訊錄 人脈 電話 公司 Email 廠商窗口',
  limits: 'tabloom 自己不會讀名片上的字：把照片交給有連到這裡的 AI 助理，它讀好放進來，你看過才寫入。沒有 AI 助理就自己打字，或從 Excel 貼上。',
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
        { name: '姓名', kind: 'text' }, { name: '公司', kind: 'link', from: '往來公司' }, { name: '部門', kind: 'text' }, { name: '職稱', kind: 'text' }, { name: '手機', kind: 'text' }, { name: '電話', kind: 'text' }, { name: 'Email', kind: 'text' },
        { name: '名片圖', kind: 'image' }, { name: '背面', kind: 'image' }, { name: '其他資訊', kind: 'longtext', note: '名片上印了、但沒有自己一欄的，例如傳真、LINE。' },
        { name: '標籤', kind: 'multi', options: ['決策者', '技術', '採購', '展覽認識'] }, { name: '在哪裡認識', kind: 'text' }, { name: '取得日期', kind: 'date' }, { name: '備註', kind: 'longtext' },
      ],
      rows: [
        ['王小明', to('山海精機'), '業務部', '業務經理', '0900-000-101', '02-5550-1201', 'ming@shanhai.example', photo('card-ming'), null, '分機 216', '採購\n決策者', '年度展覽', day(-30), '喜歡先看樣品。'], ['李小華', to('山海精機'), '技術部', '工程師', '0900-000-102', null, 'hua@shanhai.example', photo('card-hua'), null, null, '技術', '工廠參觀', day(-28), null],
        ['陳大文', to('日日選物'), null, '店長', '0900-000-103', null, 'wen@daily.example', photo('card-wen'), null, null, '決策者', '客戶介紹', day(-14), null], ['林雅婷', to('青田學苑'), null, '課程主任', '0900-000-104', null, 'ting@qingtian.example', photo('card-ting'), null, null, '決策者\n展覽認識', '年度展覽', day(-5), '下個月有新課程。'], ['張志偉', to('青田學苑'), null, '講師', '0900-000-105', null, 'wei@qingtian.example', photo('card-wei'), null, null, '技術\n展覽認識', '年度展覽', day(-5), null],
      ],
      views: [
        { kind: 'gallery', name: '看名片找人', config: { by: '名片圖', first: true } },
        { kind: 'grid', name: '這個月新增', config: { filters: [{ field: '取得日期', op: 'during', value: '這個月' }], sorts: [{ field: '取得日期', desc: true }] } },
        { kind: 'grid', name: '依公司', config: { group: '公司' } },
        { kind: 'calendar', name: '什麼時候認識的', config: { by: '取得日期' } },
        { kind: 'form', name: '新增一張名片', config: { form: { intro: '收到名片時先記下來。', fields: ['名片圖', '姓名', '公司', '部門', '職稱', '手機', '電話', 'Email', '在哪裡認識', '取得日期'], required: ['姓名'] } } },
      ],
    },
    {
      name: '往來紀錄', note: '聊過什麼、什麼時候再聯絡。',
      fields: [{ name: '聊了什麼', kind: 'text' }, { name: '對象', kind: 'link', from: '名片' }, { name: '日期', kind: 'date' }, { name: '下次聯絡', kind: 'date' }, { name: '已經聯絡', kind: 'checkbox', note: '打勾後就不再提醒。' }],
      rows: [['寄樣品', to('王小明'), day(-12), day(2), false], ['討論合作課程', to('林雅婷'), day(-3), day(0), false], ['確認門市尺寸', to('陳大文'), day(-10), day(-6), true]],
      views: [
        { kind: 'grid', name: '該聯絡了', config: { filters: [{ field: '下次聯絡', op: 'within', value: '3' }, { field: '已經聯絡', op: 'isFalse' }], sorts: [{ field: '下次聯絡', desc: false }], remind: true } },
        { kind: 'calendar', name: '聯絡日曆', config: { by: '下次聯絡' } },
        { kind: 'overview', name: '人脈報告', config: { tiles: [{ table: '名片', title: '名片', unit: '張' }, { table: '名片', view: '這個月新增', title: '這個月新增', unit: '張' }, { table: '往來公司', title: '公司', unit: '家' }, { table: '往來紀錄', view: '該聯絡了', title: '該聯絡了', unit: '位' }, { table: '往來紀錄', view: '該聯絡了', list: true, title: '該聯絡的人' }] } },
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
  id: 'contacts', pic: 'group', name: '專案聯絡人', group: '客戶與聯絡人',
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
      wrong: { row: '陳大文', field: '電話', to: '02-5550-0123', note: '範例：上週換了新號碼' },
      tries: [{ kind: '提醒與把關', what: '同事說哪裡有錯', pic: 'approve', how: '打開「陳大文」，按最上面的「照這樣改」，電話就改好了。' }],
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

const stock: Template = {
  id: 'stock', pic: 'mark', name: '庫存與領用', group: '東西與場地',
  about: '進貨和領用各記一筆，還剩多少自動算，快沒了會提醒。',
  gives: ['剩多少自動算，不用再盤一次', '低於安全存量的會提醒', '每一筆之後還剩多少都看得到'],
  words: '倉庫 耗材 備品 零件 進貨 出庫 補貨 盤點 安全存量 零用金',
  tables: [
    {
      name: '庫存品項', note: '每一種東西一筆。剩多少由「進出紀錄」自動算出來。',
      fields: [{ name: '品名', kind: 'text' }, { name: '單位', kind: 'select', options: ['個', '包', '盒', '卷'] }, { name: '放在哪裡', kind: 'text' }, { name: '安全存量', kind: 'number', note: '低於這個數量就該補貨。' }],
      rows: [['A4 影印紙', '包', '一樓倉庫', 20], ['碳粉匣', '個', '一樓倉庫', 4], ['封箱膠帶', '卷', '包裝區', 12], ['防靜電手套', '盒', '包裝區', 5]],
      rules: [{ kind: 'unique', fields: ['品名'] }],
      order: ['id', '品名', '剩多少', '安全存量', '單位', '放在哪裡', '進貨合計', '領用合計'],
      marks: [{ field: '剩多少', op: 'lt', than: { field: '安全存量' }, color: RED, row: false }],
      views: [
        { kind: 'grid', name: '該補貨了', config: { filters: [{ field: '剩多少', op: 'lt', than: { field: '安全存量' } }], sorts: [{ field: '剩多少', desc: false }], remind: true } },
        { kind: 'chart', name: '剩多少和安全存量', config: { by: '品名', chart: { shape: 'bar', total: { op: 'sum', field: '剩多少' }, also: ['安全存量'], whole: true } } },
      ],
      tries: [{ kind: '提醒與把關', what: '低於安全存量提醒', pic: 'remind', view: '該補貨了', how: '加一筆進貨，它就離開清單。' }],
    },
    {
      name: '進出紀錄', note: '每次進貨或領用一筆，數量填在對應的那一欄。',
      fields: [{ name: '說明', kind: 'text' }, { name: '品項', kind: 'link', from: '庫存品項' }, { name: '日期', kind: 'date', look: { style: 'weekday' } }, { name: '進貨', kind: 'number' }, { name: '領用', kind: 'number' }, { name: '誰經手', kind: 'text' }],
      rows: [
        ['影印紙進貨', to('A4 影印紙'), day(-20), 50, null, '王小明'], ['碳粉匣進貨', to('碳粉匣'), day(-19), 6, null, '王小明'], ['膠帶進貨', to('封箱膠帶'), day(-18), 36, null, '李小華'], ['手套進貨', to('防靜電手套'), day(-18), 10, null, '李小華'],
        ['會議資料', to('A4 影印紙'), day(-12), null, 14, '陳大文'], ['二樓印表機', to('碳粉匣'), day(-9), null, 3, '林雅婷'], ['出貨包裝', to('封箱膠帶'), day(-7), null, 15, '張志偉'],
        ['教育訓練講義', to('A4 影印紙'), day(-3), null, 22, '陳大文'], ['產線領用', to('防靜電手套'), day(-1), null, 3, '張志偉'],
      ],
      views: [
        { kind: 'form', name: '登記領用', config: { form: { intro: '拿走之前填一下。', fields: ['品項', '日期', '領用', '誰經手', '說明'], required: ['品項', '日期', '領用', '誰經手'] } } },
        { kind: 'calendar', name: '進出日曆', config: { by: '日期', timeline: { color: '品項' } } },
        { kind: 'chart', name: '每週領用多少', config: { by: '日期', chart: { shape: 'line', every: 'week', total: { op: 'sum', field: '領用' }, split: '品項' } } },
        { kind: 'overview', name: '庫存報告', config: { tiles: [
          { table: '庫存品項', title: '品項', unit: '種' }, { table: '庫存品項', view: '該補貨了', title: '該補貨了', unit: '種' }, { table: '進出紀錄', total: { op: 'sum', field: '領用' }, during: { field: '日期', value: '這個月' }, title: '這個月領用' },
          { table: '庫存品項', view: '剩多少和安全存量' }, { table: '進出紀錄', view: '每週領用多少' }, { table: '庫存品項', view: '該補貨了', list: true, title: '該補貨的品項' }] } },
      ],
      tries: [
        { kind: '欄位與計算', what: '一筆一筆累加', pic: 'calc', how: '改中間一筆，後面的「當時還剩」都重算。' },
        { kind: '畫面', what: '折線圖', pic: 'line', view: '每週領用多少', how: '一個品項一條線。' },
      ],
    },
  ],
  computed: [
    { table: '庫存品項', name: '進貨合計', rollup: { table: '進出紀錄', link: '品項', total: { op: 'sum', field: '進貨' } } },
    { table: '庫存品項', name: '領用合計', rollup: { table: '進出紀錄', link: '品項', total: { op: 'sum', field: '領用' } } },
    { table: '庫存品項', name: '剩多少', formula: { first: '進貨合計', steps: [{ op: '-', field: '領用合計' }] } },
    { table: '進出紀錄', name: '當時還剩', formula: { first: '進貨', steps: [{ op: '-', field: '領用' }], running: { by: '日期', each: '品項' } } },
  ],
}

const finder: Template = {
  id: 'finder', pic: 'chat', name: '找窗口與表單', group: '窗口與協作',
  about: '這件事該找誰、要填哪張表單、要準備什麼，新人也查得到。',
  gives: ['用平常的說法就找得到窗口和表單', '窗口請假時，馬上看到今天找哪位代理人', '找不到的留下問題，補上之後大家都查得到'],
  words: '負責人 部門 分機 代理人 申請單 常見問題 問答 FAQ 流程 名冊 誰負責 新人',
  tables: [
    {
      name: '窗口名冊', note: '每位窗口一筆。換人時只要改這裡，「常見事情」會跟著變。',
      fields: [
        { name: '窗口', kind: 'text' }, { name: '單位', kind: 'select', options: ['行政', '人事', '資訊', '採購', '業務支援'] }, { name: '負責什麼', kind: 'text' },
        { name: '代理人', kind: 'link', from: '窗口名冊', note: '窗口請假時找這一位。' }, { name: '今天不在', kind: 'checkbox', note: '請假、出差時打勾，回來再拿掉。' }, { name: '分機', kind: 'text' }, { name: 'Email', kind: 'text' },
      ],
      rows: [
        ['王小明', '行政', '門禁、座位、郵件包裹', to('李小華'), false, '0101', 'ming@office.example'], ['李小華', '行政', '會議室、訪客、公務車', to('王小明'), true, '0102', 'hua@office.example'],
        ['陳大文', '資訊', '電腦、帳號、軟體安裝', to('張志偉'), false, '0201', 'wen@office.example'], ['張志偉', '資訊', '網路與檔案權限', to('陳大文'), false, '0202', 'wei@office.example'],
        ['林雅婷', '人事', '請假、在職證明、教育訓練', null, false, '0301', 'ting@office.example'], ['黃美玲', '採購', '詢價、下單、廠商資料', null, false, '0401', 'ling@office.example'],
      ],
      rules: [{ kind: 'unique', fields: ['窗口'] }],
      views: [{ kind: 'kanban', name: '依單位', config: { by: '單位' } }, { kind: 'grid', name: '今天不在的窗口', config: { filters: [{ field: '今天不在', op: 'isTrue' }] } }, { kind: 'grid', name: '還沒有代理人', config: { filters: [{ field: '代理人', op: 'empty' }] } }],
    },
    {
      name: '常見事情', note: '大家常問的每一件事一筆：找誰、填哪張表單、準備什麼。',
      fields: [
        { name: '想做什麼', kind: 'text' }, { name: '大家也會這樣說', kind: 'text', note: '同一件事的其他說法，搜尋時也找得到。' },
        { name: '類別', kind: 'select', options: ['辦公室', '電腦與帳號', '人事', '採購'] }, { name: '找誰', kind: 'link', from: '窗口名冊' },
        { name: '要填的表單', kind: 'text' }, { name: '要準備什麼', kind: 'longtext' }, { name: '大約幾天', kind: 'number', look: { unit: '天' } },
        { name: '下次確認', kind: 'date', note: '到了這一天，看一下內容還對不對。' },
      ],
      rows: [
        ['門禁卡不見了', '識別證 補卡 進不了門', '辦公室', to('王小明'), '門禁卡補發單', '先請窗口停用舊卡，再填單。', 1, day(40)],
        ['幫訪客登記', '客戶來訪 停車 換證', '辦公室', to('李小華'), '訪客登記表', '訪客姓名、到訪時間、車號。', 1, day(25)],
        ['借公務車', '用車 出差 開車', '辦公室', to('李小華'), '公務車申請單', '目的地、時間、駕駛人。', 1, day(3)],
        ['安裝軟體', '灌軟體 授權 程式', '電腦與帳號', to('陳大文'), '軟體安裝申請單', '軟體名稱、用途、要用多久。', 3, day(2)],
        ['開資料夾權限', '共用資料夾 看不到檔案', '電腦與帳號', to('張志偉'), '權限申請單', '資料夾名稱、需要看還是要改、主管同意。', 2, day(30)],
        ['申請在職證明', '工作證明 貸款 簽證', '人事', to('林雅婷'), '證明文件申請單', '用途、中文或英文、份數。', 3, day(-1)],
        ['新增一家廠商', '供應商 建檔 新廠商', '採購', to('黃美玲'), '廠商資料表', '公司登記資料、聯絡人、匯款資料。', 5, day(50)],
        ['換辦公椅找誰', null, '辦公室', null, null, null, null, null],
        ['借投影機要填什麼', null, null, null, null, null, null, null],
      ],
      rules: [{ kind: 'unique', fields: ['想做什麼'] }],
      order: ['想做什麼', '大家也會這樣說', '類別', '找誰', '今天不在', '代理人', '分機', '要填的表單', '要準備什麼', '大約幾天', '下次確認'],
      marks: [{ field: '今天不在', op: 'isTrue', color: ORANGE, row: true }],
      views: [
        { kind: 'grid', name: '依類別', config: { group: '類別', order: ['想做什麼', '找誰', '今天不在', '代理人', '分機', '要填的表單', '大家也會這樣說', '類別'], filters: [{ field: '找誰', op: 'notEmpty' }] } },
        { kind: 'grid', name: '今天要找代理人的事', config: { filters: [{ field: '今天不在', op: 'isTrue' }], order: ['想做什麼', '代理人', '找誰', '今天不在', '要填的表單'] } },
        { kind: 'grid', name: '還沒有答案', config: { filters: [{ field: '找誰', op: 'empty' }] } },
        { kind: 'grid', name: '該確認還對不對', config: { filters: [{ field: '下次確認', op: 'within', value: '7' }], sorts: [{ field: '下次確認', desc: false }], remind: true } },
        { kind: 'calendar', name: '確認日曆', config: { by: '下次確認' } },
        { kind: 'form', name: '找不到，留下問題', config: { form: { intro: '寫下你想做的事，補上窗口後大家都查得到。', fields: ['想做什麼', '類別'], required: ['想做什麼'] } } },
        { kind: 'overview', name: '窗口報告', config: { tiles: [
          { table: '常見事情', view: '依類別', title: '查得到的事', unit: '件' }, { table: '常見事情', view: '還沒有答案', title: '還沒有答案', unit: '件' }, { table: '窗口名冊', view: '還沒有代理人', title: '沒有代理人', unit: '位' },
          { table: '常見事情', view: '還沒有答案', list: true, title: '還沒有答案的問題' }, { table: '常見事情', view: '該確認還對不對', list: true, title: '該確認還對不對' }] } },
      ],
      tries: [
        { kind: '欄位與計算', what: '用平常的說法找', pic: 'chat', how: '在上方搜尋「識別證」，會找到「門禁卡不見了」。' },
        { kind: '欄位與計算', what: '窗口請假就看到代理人', pic: 'link', view: '依類別', how: '到「窗口名冊」勾選「今天不在」，他負責的事會變成橘色，照「代理人」去找。' },
        { kind: '畫面', what: '收集沒有答案的問題', pic: 'form', view: '還沒有答案', how: '補上「找誰」，這一題就從這裡消失。' },
      ],
    },
  ],
  computed: [
    { table: '常見事情', link: '找誰', lookup: ['今天不在', '代理人', '分機'] },
    { table: '窗口名冊', name: '負責幾件事', rollup: { table: '常見事情', link: '找誰' } },
  ],
}

const meetings: Template = {
  id: 'meetings', pic: 'remind', name: '會議結論與待辦', group: '窗口與協作',
  about: '開完會決定了什麼、誰要做、做到哪裡，下次開會前不用再翻信。',
  gives: ['每場會議的結論和待辦放在一起', '快到期和還沒回報的會提醒', '每個人打開就看到自己的待辦'],
  words: '會議記錄 會議紀錄 決議 追蹤 催辦 行動項目 action item 負責人 期限 週會 問題 處理',
  tables: [
    {
      name: '會議紀錄', note: '每場會議一筆，待辦寫在「會議待辦」。',
      fields: [{ name: '會議', kind: 'text' }, { name: '日期', kind: 'date' }, { name: '主持人', kind: 'person' }, { name: '參加的人', kind: 'text' }, { name: '結論', kind: 'longtext' }],
      rows: [
        ['產品週會 第 1 次', day(-10), 'me', '王小明、李小華、陳大文', '樣品改用新包裝，兩週內確認價格。'],
        ['產品週會 第 2 次', day(-5), 'me', '王小明、李小華', '包裝定案，先做一百份試賣。'],
        ['客訴檢討會', day(-3), null, '陳大文、林雅婷', '出貨前多一次外觀檢查。'],
      ],
      rules: [{ kind: 'unique', fields: ['會議'] }],
      views: [{ kind: 'calendar', name: '會議日曆', config: { by: '日期' } }],
    },
    {
      name: '會議待辦', note: '一件事一筆，負責的人自己更新狀態和處理情形。',
      fields: [
        { name: '要做什麼', kind: 'text' }, { name: '哪一場會議', kind: 'link', from: '會議紀錄' }, { name: '負責人', kind: 'person' }, { name: '期限', kind: 'date' },
        { name: '狀態', kind: 'select', options: ['還沒開始', '處理中', '需要協助', '完成'], look: { colors: { 還沒開始: YELLOW, 處理中: BLUE, 需要協助: RED, 完成: GREEN } } },
        { name: '處理情形', kind: 'longtext', note: '現在做到哪裡、卡在哪裡。' }, { name: '交辦的人', kind: 'person' },
      ],
      rows: [
        ['問三家包裝價格', to('產品週會 第 1 次'), 'me', day(-4), '完成', '三家都回覆了，選第二家。', 'me'],
        ['確認新包裝尺寸', to('產品週會 第 1 次'), null, day(-2), '需要協助', '等樣品寄到才能量。', 'me'],
        ['準備一百份試賣品', to('產品週會 第 2 次'), 'me', day(3), '處理中', '材料已經訂了。', 'me'],
        ['寫試賣說明', to('產品週會 第 2 次'), 'me', day(5), '還沒開始', null, 'me'],
        ['列出外觀檢查項目', to('客訴檢討會'), null, day(1), '處理中', null, 'me'],
        ['回覆客戶處理結果', to('客訴檢討會'), 'me', day(0), '處理中', '草稿寫好了，等主管看過。', 'me'],
        ['更新出貨流程', to('客訴檢討會'), null, day(12), '還沒開始', null, null],
      ],
      automations: [{ name: '需要協助就通知交辦的人', config: { match: 'all', filters: [{ field: '狀態', op: 'is', value: '需要協助' }], notify: { fields: ['交辦的人'], people: [] } } }],
      marks: [{ field: '期限', op: 'past', and: [{ field: '狀態', op: 'isNot', value: '完成' }], color: RED, row: false }],
      views: [
        { kind: 'kanban', name: '待辦看板', config: { by: '狀態' } },
        { kind: 'grid', name: '我的待辦', config: { filters: [{ field: '負責人', op: 'isMe' }, { field: '狀態', op: 'isNot', value: '完成' }], sorts: [{ field: '期限', desc: false }] } },
        { kind: 'grid', name: '快到期的待辦', config: { filters: [{ field: '期限', op: 'within', value: '3' }, { field: '狀態', op: 'isNot', value: '完成' }], sorts: [{ field: '期限', desc: false }], remind: true } },
        { kind: 'grid', name: '還沒回報', config: { filters: [{ field: '處理情形', op: 'empty' }, { field: '狀態', op: 'isNot', value: '完成' }], sorts: [{ field: '期限', desc: false }], remind: true } },
        { kind: 'grid', name: '依會議', config: { group: '哪一場會議' } },
        { kind: 'calendar', name: '期限日曆', config: { by: '期限', timeline: { color: '狀態' } } },
        { kind: 'chart', name: '每場會議的待辦', config: { by: '哪一場會議', chart: { shape: 'bar', split: '狀態' } } },
        { kind: 'overview', name: '待辦報告', config: { note: '下次開會先看這一頁。', tiles: [
          { table: '會議待辦', view: '快到期的待辦', title: '3 天內到期', unit: '件' }, { table: '會議待辦', view: '還沒回報', title: '還沒回報', unit: '件' },
          { table: '會議待辦', view: '每場會議的待辦' }, { table: '會議待辦', view: '快到期的待辦', list: true, title: '快到期的待辦' }] } },
      ],
      tries: [{ kind: '提醒與把關', what: '提醒還沒填的', pic: 'remind', view: '還沒回報', how: '「處理情形」空白的都在這裡，填了就消失。' }],
    },
  ],
  computed: [
    { table: '會議紀錄', name: '待辦', rollup: { table: '會議待辦', link: '哪一場會議' } },
    { table: '會議紀錄', name: '已完成', rollup: { table: '會議待辦', link: '哪一場會議', only: { field: '狀態', value: '完成' } } },
  ],
}

const chase: Template = {
  id: 'chase', pic: 'remind', name: '收件與回填催辦', group: '窗口與協作',
  about: '問題或資料發給好幾個人，誰還沒回、空了幾天，一眼就看到。',
  gives: ['超過 3 天沒回的自動挑出來提醒', '每個人打開就看到自己要回的', '每件事回了幾份、還差幾份自動算'],
  words: '回填 催繳 催辦 收件 回覆 處置 問題清單 調查 追蹤 逾期 未回 回收 彙整 issue',
  tables: [
    {
      name: '要收的事', note: '發出去要大家回覆的每一件事一筆，例如一次盤點、一批問題。',
      fields: [{ name: '事項', kind: 'text' }, { name: '類別', kind: 'select', options: ['問題處置', '資料更新', '意見調查'] }, { name: '發起人', kind: 'person' }, { name: '截止日', kind: 'date' }, { name: '說明', kind: 'longtext' }],
      rows: [
        ['第一批試產問題', '問題處置', 'me', day(2), '每一題寫出原因和怎麼處理。'], ['辦公設備年度盤點', '資料更新', 'me', day(6), '確認數量和放在哪裡，不對的直接改。'], ['春季課程想上什麼', '意見調查', null, day(15), '寫一到三個主題就好。'],
      ],
      rules: [{ kind: 'unique', fields: ['事項'] }],
      order: ['事項', '類別', '要回幾份', '已經回了', '還差幾份', '截止日', '發起人', '說明'],
      views: [{ kind: 'calendar', name: '截止日曆', config: { by: '截止日', timeline: { color: '類別' } } }],
    },
    {
      name: '回填清單', note: '一個人要回的一件事一筆；填好「回覆內容」和「回覆日」就算回了。',
      fields: [
        { name: '編號', kind: 'text' }, { name: '要回什麼', kind: 'text' }, { name: '事項', kind: 'link', from: '要收的事' }, { name: '單位', kind: 'select', options: ['研發', '品保', '生產', '行政'] }, { name: '負責人', kind: 'person' },
        { name: '狀態', kind: 'select', options: ['還沒回', '需要協助', '已回覆'], look: { colors: { 還沒回: YELLOW, 需要協助: RED, 已回覆: GREEN } } },
        { name: '發出日', kind: 'date' }, { name: '回覆內容', kind: 'longtext', note: '原因、處置或更新後的內容。' }, { name: '回覆日', kind: 'date' }, { name: '交辦的人', kind: 'person' },
      ],
      rows: [
        ['R-001', '外殼接縫不平', to('第一批試產問題'), '研發', 'me', '還沒回', day(-6), null, null, 'me'], ['R-002', '螺絲鎖不緊', to('第一批試產問題'), '生產', null, '已回覆', day(-6), '扭力設定偏低，已經調高並重鎖。', day(-4), 'me'],
        ['R-003', '標籤貼歪', to('第一批試產問題'), '品保', null, '還沒回', day(-5), null, null, 'me'], ['R-004', '開機太慢', to('第一批試產問題'), '研發', 'me', '還沒回', day(-1), null, null, 'me'],
        ['R-005', '二樓會議室設備', to('辦公設備年度盤點'), '行政', 'me', '已回覆', day(-8), '投影機 2 台、白板 1 面，位置正確。', day(-7), 'me'], ['R-006', '實驗室設備', to('辦公設備年度盤點'), '研發', null, '需要協助', day(-8), null, null, 'me'],
        ['R-007', '倉庫設備', to('辦公設備年度盤點'), '生產', null, '還沒回', day(-2), null, null, 'me'], ['R-008', '品保想上的課', to('春季課程想上什麼'), '品保', null, '還沒回', day(0), null, null, null],
      ],
      rules: [{ kind: 'unique', fields: ['編號'] }],
      order: ['編號', '要回什麼', '事項', '單位', '負責人', '狀態', '等了幾天', '最晚哪天回', '回覆內容', '回覆日', '發出日', '交辦的人'],
      marks: [{ field: '最晚哪天回', op: 'past', and: [{ field: '狀態', op: 'isNot', value: '已回覆' }], color: RED, row: false }],
      automations: [{ name: '需要協助就通知交辦的人', config: { match: 'all', filters: [{ field: '狀態', op: 'is', value: '需要協助' }], notify: { fields: ['交辦的人'], people: [] } } }],
      views: [
        { kind: 'grid', name: '超過 3 天沒回', config: { order: ['編號', '要回什麼', '負責人', '等了幾天', '狀態', '單位', '事項'], filters: [{ field: '最晚哪天回', op: 'past' }, { field: '狀態', op: 'isNot', value: '已回覆' }], sorts: [{ field: '等了幾天', desc: true }], remind: true } },
        { kind: 'grid', name: '我要回的', config: { filters: [{ field: '負責人', op: 'isMe' }, { field: '狀態', op: 'isNot', value: '已回覆' }], sorts: [{ field: '發出日', desc: false }] } },
        { kind: 'kanban', name: '回覆看板', config: { by: '狀態' } },
        { kind: 'grid', name: '依事項', config: { group: '事項' } },
        { kind: 'chart', name: '哪個單位還沒回', config: { by: '單位', chart: { shape: 'bar', split: '狀態' } } },
        { kind: 'form', name: '新增一件要回的', config: { form: { intro: '要請同事回覆的事，一件填一次。', fields: ['編號', '要回什麼', '事項', '單位', '負責人', '發出日'], required: ['編號', '要回什麼', '事項', '發出日'] } } },
        { kind: 'overview', name: '催辦報告', config: { note: '先看誰等最久。', tiles: [
          { table: '回填清單', view: '超過 3 天沒回', title: '超過 3 天沒回', unit: '件' }, { table: '回填清單', view: '我要回的', title: '我要回的', unit: '件' },
          { table: '回填清單', view: '哪個單位還沒回' }, { table: '回填清單', view: '超過 3 天沒回', list: true, title: '等最久的' }] } },
      ],
      tries: [{ kind: '提醒與把關', what: '挑出太久沒回的', pic: 'remind', view: '超過 3 天沒回', how: '把一件改成「已回覆」，它就從這裡消失，「要收的事」也少差一份。' }],
    },
  ],
  computed: [
    { table: '要收的事', name: '要回幾份', rollup: { table: '回填清單', link: '事項' } },
    { table: '要收的事', name: '已經回了', rollup: { table: '回填清單', link: '事項', only: { field: '狀態', value: '已回覆' } } },
    { table: '要收的事', name: '還差幾份', formula: { first: '要回幾份', steps: [{ op: '-', field: '已經回了' }] } },
    { table: '回填清單', name: '最晚哪天回', formula: { first: '發出日', steps: [{ op: '+', number: '3' }] } },
    { table: '回填清單', name: '等了幾天', formula: { first: '發出日', steps: [{ op: 'to', field: '回覆日', untilToday: '' }] }, look: { unit: '天' } },
  ],
}

const events: Template = {
  id: 'events', pic: 'form', name: '活動籌備與報名', group: '窗口與協作',
  about: '籌備工作、報名、座位和報到都在同一個地方，還剩幾個名額自動算。',
  gives: ['大家填表單報名，還剩幾個名額自動算', '每個人看得到自己報了哪幾場，要改自己改', '拖曳名字就能排座位', '當天點一下就完成報到'],
  words: '聚餐 尾牙 家庭日 課程 訓練 講座 簽到 報到 座位 桌次 名單 籌辦 檢查表 餐點',
  limits: '名額滿了仍然可以報名，要自己關掉表單或通知對方。',
  tables: [
    {
      name: '活動清單', note: '每場活動一筆，報名人數由「報名名單」自動算出來。',
      fields: [
        { name: '活動', kind: 'text' }, { name: '日期', kind: 'date' }, { name: '地點', kind: 'text' }, { name: '名額', kind: 'number', look: { unit: '人' } }, { name: '主辦人', kind: 'person' },
        { name: '狀態', kind: 'select', options: ['籌備中', '報名中', '已結束'], look: { colors: { 籌備中: YELLOW, 報名中: BLUE, 已結束: GREEN } } },
      ],
      rows: [['部門聚餐', day(8), '虛構餐廳二樓', 20, 'me', '報名中'], ['新人訓練', day(15), '大會議室', 12, 'me', '報名中'], ['家庭日', day(40), '河濱公園', 80, null, '籌備中']],
      rules: [{ kind: 'unique', fields: ['活動'] }],
      order: ['活動', '日期', '地點', '名額', '報名人數', '還剩幾個名額', '狀態', '主辦人'],
      views: [{ kind: 'calendar', name: '活動日曆', config: { by: '日期', timeline: { color: '狀態' } } }],
    },
    {
      name: '籌備工作', note: '每場活動要準備的事，一件一筆。',
      fields: [{ name: '要準備什麼', kind: 'text' }, { name: '活動', kind: 'link', from: '活動清單' }, { name: '負責人', kind: 'person' }, { name: '期限', kind: 'date' }, { name: '完成', kind: 'checkbox' }, { name: '備註', kind: 'text' }],
      rows: [
        ['訂餐廳', to('部門聚餐'), 'me', day(-5), true, '已付訂金'], ['確認素食人數', to('部門聚餐'), 'me', day(3), false, null], ['排座位', to('部門聚餐'), null, day(5), false, null],
        ['印講義', to('新人訓練'), null, day(10), false, null], ['邀請講師', to('新人訓練'), 'me', day(-1), false, '等對方回覆'], ['借場地', to('家庭日'), null, day(15), false, null],
      ],
      marks: [{ field: '期限', op: 'past', and: [{ field: '完成', op: 'isFalse' }], color: RED, row: false }],
      views: [
        { kind: 'grid', name: '快到期的籌備', config: { filters: [{ field: '期限', op: 'within', value: '5' }, { field: '完成', op: 'isFalse' }], sorts: [{ field: '期限', desc: false }], remind: true } },
        { kind: 'grid', name: '依活動', config: { group: '活動' } },
      ],
    },
    {
      name: '報名名單', note: '一個人報名一場活動一筆，同一場不能重複報名。',
      fields: [
        { name: '姓名', kind: 'text' }, { name: '活動', kind: 'link', from: '活動清單' }, { name: '單位', kind: 'text' }, { name: '共幾人', kind: 'number', note: '包含自己。' },
        { name: '餐點', kind: 'select', options: ['葷食', '素食', '不用餐'] }, { name: '本人', kind: 'person', note: '報名的同事；填了才會出現在他的「我的報名」。' }, { name: '桌次', kind: 'select', options: ['第一桌', '第二桌', '第三桌'] }, { name: '報名日', kind: 'date' }, { name: '已報到', kind: 'checkbox' },
      ],
      rows: [
        ['王小明', to('部門聚餐'), '業務', 1, '葷食', 'me', '第一桌', day(-4), false], ['李小華', to('部門聚餐'), '業務', 2, '素食', null, '第一桌', day(-4), false], ['陳大文', to('部門聚餐'), '研發', 1, '葷食', null, '第二桌', day(-3), false],
        ['林雅婷', to('部門聚餐'), '行政', 3, '葷食', null, '第二桌', day(-2), false], ['張志偉', to('部門聚餐'), '研發', 1, '素食', null, null, day(-1), false],
        ['黃美玲', to('新人訓練'), '採購', 1, '葷食', null, null, day(-2), false], ['吳家豪', to('新人訓練'), '研發', 1, '不用餐', null, null, day(-1), false],
      ],
      rules: [{ kind: 'unique', fields: ['活動', '姓名'] }],
      views: [
        { kind: 'form', name: '我要報名', config: { form: { intro: '選好活動、填上名字就完成報名。', fields: ['活動', '姓名', '單位', '共幾人', '餐點'], required: ['活動', '姓名', '共幾人'] } } },
        { kind: 'grid', name: '我的報名', config: { filters: [{ field: '本人', op: 'isMe' }] } },
        { kind: 'kanban', name: '排座位', config: { by: '桌次' } },
        { kind: 'grid', name: '還沒報到', config: { filters: [{ field: '已報到', op: 'isFalse' }], group: '活動' } },
        { kind: 'chart', name: '餐點要幾份', config: { by: '餐點', chart: { shape: 'bar', split: '活動', total: { op: 'sum', field: '共幾人' } } } },
        { kind: 'overview', name: '活動報告', config: { tiles: [
          { table: '報名名單', title: '報名人數', unit: '人', total: { op: 'sum', field: '共幾人' } }, { table: '籌備工作', view: '快到期的籌備', title: '快到期的籌備', unit: '件' },
          { table: '報名名單', view: '餐點要幾份' }, { table: '籌備工作', view: '快到期的籌備', list: true, title: '快到期的籌備' }] } },
      ],
      tries: [
        { kind: '畫面', what: '拖曳排座位', pic: 'kanban', view: '排座位', how: '把名字拖到另一桌。' },
        { kind: '提醒與把關', what: '擋下重複報名', pic: 'block', view: '我要報名', how: '用「王小明」再報名一次「部門聚餐」試試。' },
      ],
    },
  ],
  computed: [
    { table: '活動清單', name: '報名人數', rollup: { table: '報名名單', link: '活動', total: { op: 'sum', field: '共幾人' } } },
    { table: '活動清單', name: '還剩幾個名額', formula: { first: '名額', steps: [{ op: '-', field: '報名人數' }] } },
  ],
}

const quotes: Template = {
  id: 'quotes', pic: 'bars', name: '報價與比價', group: '專案與錢',
  about: '同一個東西問了哪幾家、誰最便宜、報價到哪天，不用再翻信找。',
  gives: ['每一項的最低價自動挑出來', '每一家貴多少、總共多少自動算', '報價快失效時提醒'],
  words: '詢價 比價 單價 價格 廠商 供應商 採購 議價 交期 歷史價格 報價單',
  tables: [
    {
      name: '詢價項目', note: '要買的每一項一筆，最低單價由「廠商報價」自動算出來。',
      fields: [
        { name: '項目', kind: 'text' }, { name: '規格', kind: 'text' }, { name: '數量', kind: 'number' }, { name: '需要日', kind: 'date' },
        { name: '狀態', kind: 'select', options: ['詢價中', '比價中', '已決定'], look: { colors: { 詢價中: YELLOW, 比價中: BLUE, 已決定: GREEN } } },
      ],
      rows: [['外箱', '40 × 30 × 25 公分', 1000, day(20), '比價中'], ['標籤貼紙', '5 × 3 公分，防水', 5000, day(12), '已決定'], ['工作桌', '150 × 75 公分', 8, day(30), '詢價中']],
      rules: [{ kind: 'unique', fields: ['項目'] }],
      views: [{ kind: 'kanban', name: '詢價進度', config: { by: '狀態' } }],
    },
    {
      name: '廠商報價', note: '一家報一次價一筆，舊的留著就是歷史價格。',
      fields: [
        { name: '報價編號', kind: 'text' }, { name: '項目', kind: 'link', from: '詢價項目' }, { name: '廠商', kind: 'select', options: ['山海包材', '順路紙業', '青田家具', '日日印刷'] },
        { name: '單價', kind: 'number', look: { prefix: 'NT$' }, note: '未稅。' }, { name: '交期', kind: 'number', look: { unit: '天' } }, { name: '報價日', kind: 'date' }, { name: '有效到', kind: 'date' },
        { name: '選這家', kind: 'checkbox' }, { name: '備註', kind: 'text' },
      ],
      rows: [
        ['Q-001', to('外箱'), '山海包材', 18, 7, day(-6), day(4), false, '滿一千個免運'], ['Q-002', to('外箱'), '順路紙業', 16.5, 12, day(-5), day(15), false, null], ['Q-003', to('外箱'), '日日印刷', 21, 5, day(-3), day(20), false, '可以印標誌'],
        ['Q-004', to('標籤貼紙'), '日日印刷', 1.2, 6, day(-12), day(10), true, null], ['Q-005', to('標籤貼紙'), '山海包材', 1.5, 4, day(-11), day(9), false, null],
        ['Q-006', to('工作桌'), '青田家具', 3200, 14, day(-2), day(2), false, '含安裝'], ['Q-007', to('工作桌'), '順路紙業', 3650, 10, day(-1), day(25), false, null],
      ],
      rules: [{ kind: 'unique', fields: ['報價編號'] }],
      marks: [{ field: '比最低貴', op: 'is', value: '0', color: GREEN, row: true }],
      order: ['報價編號', '項目', '廠商', '單價', '比最低貴', '總價', '交期', '有效到', '選這家', '備註', '報價日', '數量', '最低單價'],
      views: [
        { kind: 'grid', name: '每一項的最低價', config: { order: ['報價編號', '項目', '廠商', '單價', '比最低貴', '總價', '交期', '有效到', '選這家'], filters: [{ field: '比最低貴', op: 'is', value: '0' }] } },
        { kind: 'grid', name: '依項目比價', config: { order: ['報價編號', '項目', '廠商', '單價', '比最低貴', '總價', '交期', '有效到', '選這家'], group: '項目', sorts: [{ field: '單價', desc: false }] } },
        { kind: 'grid', name: '報價快失效', config: { filters: [{ field: '有效到', op: 'within', value: '5' }, { field: '選這家', op: 'isFalse' }], sorts: [{ field: '有效到', desc: false }], remind: true } },
        { kind: 'calendar', name: '有效期日曆', config: { by: '有效到' } },
        { kind: 'chart', name: '每一項最少要花多少', config: { by: '項目', chart: { shape: 'bar', total: { op: 'min', field: '總價' } } } },
        { kind: 'form', name: '登記一筆報價', config: { form: { intro: '收到報價時記一筆。', fields: ['報價編號', '項目', '廠商', '單價', '交期', '報價日', '有效到', '備註'], required: ['報價編號', '項目', '廠商', '單價'] } } },
        { kind: 'overview', name: '比價報告', config: { tiles: [
          { table: '詢價項目', title: '詢價項目', unit: '項' }, { table: '廠商報價', view: '報價快失效', title: '快失效的報價', unit: '筆' },
          { table: '廠商報價', view: '每一項最少要花多少', wide: true }, { table: '廠商報價', view: '每一項的最低價', list: true, title: '每一項的最低價' }] } },
      ],
      tries: [{ kind: '欄位與計算', what: '挑出最低價', pic: 'mark', view: '依項目比價', how: '最低的那一列是綠色。改一個單價，馬上重新比。' }],
    },
  ],
  computed: [
    { table: '詢價項目', name: '幾家報價', rollup: { table: '廠商報價', link: '項目' } },
    { table: '詢價項目', name: '最低單價', rollup: { table: '廠商報價', link: '項目', total: { op: 'min', field: '單價' } }, look: { prefix: 'NT$' } },
    { table: '廠商報價', link: '項目', lookup: ['數量', '最低單價'] },
    { table: '廠商報價', name: '總價', formula: { first: '單價', steps: [{ op: '*', field: '數量' }] }, look: { prefix: 'NT$' } },
    { table: '廠商報價', name: '比最低貴', formula: { first: '單價', steps: [{ op: '-', field: '最低單價' }] }, look: { prefix: 'NT$' } },
  ],
}

const structure: Template = {
  id: 'bom', pic: 'link', name: '料件與用料表', group: '產品與生產',
  about: '成品用了哪些料、每一層用多少，一路看到最底層；也能反查一個料用在哪些成品。',
  gives: ['要做 50 台，馬上知道每種零件要幾個', '一個零件缺貨，查得到會影響哪些成品', '每個料件都有圖片'],
  words: 'BOM 物料清單 多階用料 展開 結構 零件 半成品 成品 組件 料號 用量 反查 泵',
  limits: '不算損耗率與替代料，也不扣庫存。',
  tables: [
    {
      name: '料件', note: '成品、半成品、零件和原料都在這裡，一種一筆。',
      fields: [
        { name: '品名', kind: 'text' }, { name: '料號', kind: 'text' }, { name: '圖片', kind: 'image' }, { name: '類別', kind: 'select', options: ['成品', '半成品', '零件', '原料'], look: { colors: { 成品: GREEN, 半成品: BLUE, 零件: YELLOW, 原料: TEAL } } },
        { name: '單位', kind: 'select', options: ['台', '組', '個', '支', '片', '公斤'] }, { name: '規格', kind: 'text' }, { name: '定版日', kind: 'date' },
      ],
      rows: [
        ['離心泵 A', 'PUMP-A', photo('part-pump'), '成品', '台', '揚程 20 公尺', day(-60)],
        ['增壓泵 B', 'PUMP-B', photo('part-pump'), '成品', '台', '揚程 35 公尺', day(-20)],
        ['轉子組', 'SA-10', photo('part-impeller'), '半成品', '組', null, day(-60)],
        ['主軸組', 'SA-11', photo('part-shaft'), '半成品', '組', null, day(-60)],
        ['殼體組', 'SA-20', photo('part-casing'), '半成品', '組', null, day(-58)],
        ['底座組', 'SA-30', null, '半成品', '組', null, day(-58)],
        ['葉輪', 'PT-101', photo('part-impeller'), '零件', '個', '不鏽鋼，外徑 160', day(-62)],
        ['主軸', 'PT-102', photo('part-shaft'), '零件', '支', '直徑 25', day(-62)],
        ['軸承', 'PT-103', photo('part-bearing'), '零件', '個', '內徑 25', day(-62)],
        ['泵殼', 'PT-201', photo('part-casing'), '零件', '個', '鑄鐵', day(-61)],
        ['六角螺栓', 'PT-901', photo('part-bolt'), '零件', '個', 'M10 × 40', day(-62)],
        ['底板', 'PT-301', null, '零件', '片', '厚 12', day(-61)],
        ['潤滑脂', 'MT-001', null, '原料', '公斤', '耐溫 120 度', day(-62)],
      ],
      rules: [{ kind: 'unique', fields: ['品名'] }, { kind: 'unique', fields: ['料號'] }],
      views: [
        { kind: 'gallery', name: '看圖找料件', config: { by: '圖片' } },
        { kind: 'kanban', name: '依類別', config: { by: '類別' } },
        { kind: 'calendar', name: '定版日曆', config: { by: '定版日' } },
        { kind: 'chart', name: '每一類有幾種', config: { by: '類別', chart: { shape: 'bar' } } },
        { kind: 'overview', name: '料件報告', config: { tiles: [{ table: '料件', title: '料件', unit: '種' }, { table: '用料表', title: '用料', unit: '筆' }, { table: '料件', view: '每一類有幾種', wide: true }] } },
      ],
      tries: [{ kind: '欄位與計算', what: '一層一層展開', pic: 'link', how: '打開「離心泵 A」，按「一層一層展開」。改成做 50 台，合計馬上跟著變。' }],
    },
    {
      name: '用料表', note: '一筆是一個上層用了一種料。繞一圈又用到自己的存不進去。',
      fields: [{ name: '項次', kind: 'text' }, { name: '上層', kind: 'link', from: '料件', note: '用料的那一邊，成品或半成品。' }, { name: '用料', kind: 'link', from: '料件', note: '被用到的那一邊。' }, { name: '用量', kind: 'number', note: '一個上層用幾個。' }, { name: '備註', kind: 'text' }],
      rows: [
        ['01', to('離心泵 A'), to('轉子組'), 1, null],
        ['02', to('離心泵 A'), to('殼體組'), 1, null],
        ['03', to('離心泵 A'), to('底座組'), 1, null],
        ['04', to('增壓泵 B'), to('轉子組'), 2, null],
        ['05', to('增壓泵 B'), to('殼體組'), 1, null],
        ['06', to('增壓泵 B'), to('底座組'), 1, null],
        ['07', to('轉子組'), to('主軸組'), 1, null],
        ['08', to('轉子組'), to('葉輪'), 2, null],
        ['09', to('主軸組'), to('主軸'), 1, null],
        ['10', to('主軸組'), to('軸承'), 2, null],
        ['11', to('主軸組'), to('潤滑脂'), 0.05, null],
        ['12', to('殼體組'), to('泵殼'), 1, null],
        ['13', to('殼體組'), to('六角螺栓'), 8, null],
        ['14', to('底座組'), to('底板'), 1, null],
        ['15', to('底座組'), to('六角螺栓'), 4, null],
      ],
      rules: [{ kind: 'unique', fields: ['上層', '用料'] }],
      views: [{ kind: 'grid', name: '依上層', config: { group: '上層' } }],
    },
  ],
  computed: [{ table: '料件', name: '用在幾種上層', rollup: { table: '用料表', link: '用料' } }],
}

export const TEMPLATES: Template[] = [equipment, stock, rooms, finder, meetings, chase, events, projects, budget, quotes, crm, cards, contacts, releases, specs, structure, production]
export const TEMPLATE_GROUPS = [...new Set(TEMPLATES.map((t) => t.group))]

export interface TryAt extends Try { template: Template; table: TemplateTable }
/** 可以試的功能，照功能找範本時用。 */
export const TRIES: TryAt[] = TEMPLATES.flatMap((template) => template.tables.flatMap((table) => (table.tries ?? []).map((t) => ({ ...t, template, table }))))
/** 拿掉開頭與同名時加的數字，回到範本裡寫的名稱。 */
export const bareName = (name: string) => (name.startsWith(SAMPLE_PREFIX) ? name.slice(SAMPLE_PREFIX.length) : name).replace(/ \d+$/, '')

/** 主要的表：最後一張有報告的，建立後先打開它。 */
export const mainTable = (t: Template) => t.tables.find((x) => x.views.some((v) => v.kind === 'overview')) ?? t.tables[0]!

/** 範例的日期一律落在平日，不會有人在星期日開會。 */
export function sampleDay(today: string, n: number) {
  const at = new Date(`${today}T00:00:00Z`), off = () => at.getUTCDay() === 0 || at.getUTCDay() === 6, move = (d: number) => at.setUTCDate(at.getUTCDate() + d)
  while (off()) move(n < 0 ? -1 : 1)
  for (let left = Math.abs(n); left > 0;) { move(Math.sign(n)); if (!off()) left-- }
  return at.toISOString().slice(0, 10)
}
/** 去年的往前 364 天，星期幾才會一樣。 */
export function sampleYearDay(today: string, part: number, ago = 0) {
  const start = Date.parse(`${today.slice(0, 4)}-01-01`)
  return new Date(start + Math.floor((Date.parse(today) - start) / 86_400_000 * part) * 86_400_000 - ago * 364 * 86_400_000).toISOString().slice(0, 10)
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
export interface Samples { template: string; tables: SampleTable[]; /** 還有誰改過這幾張表，最近的在前面；不包括自己。 */ others: string[] }
/** 回到範本原樣之後：made 是新的，gone 是原本那幾張的編號，按復原時換回來。 */
export interface Again { made: string[]; gone: string[] }
