import type pg from 'pg'
import type { ToFill } from '../shared/table/project.ts'
import type { Person } from './person.ts'
import { PRODUCT_FIELDS, PRODUCT_ROWS, PRODUCTS } from './products.ts'
import type { AcrossConfig } from '../shared/view/across.ts'
import { questionsNow } from '../shared/view/formRules.ts'
import type { Field, FormConfig, ViewConfig } from '../shared/types.ts'
import { purchasing } from './books.ts'
import { DATA } from './messy/data.ts'
import { lay, MESS } from './messy/sheet.ts'
import { toXlsx } from './messy/write.ts'
import { photo } from './photo.ts'
import { line, xlsx } from './xlsx.ts'

export interface Task {
  id: string
  /** 給試用者看的目標：新手會怎麼說，不提按鈕或功能名稱。 */
  goal: string
  /** 桌面上的檔案。 */
  files?: Record<string, string | Buffer>
  /** 開始前已經複製到剪貼簿的內容。 */
  clipboard?: string
  /** 用受邀同事的身分操作，可以看或可以改；沒寫就是管理者。 */
  as?: 'view' | 'edit'
  /** 第一次進來，會看到開始的畫面。 */
  first?: boolean
  /** 用手機大小的畫面。 */
  phone?: boolean
  /** 公司已經設定好用公司帳號登入。 */
  company?: boolean
  /** 在二十張表、最多十萬筆的資料裡做，見 ux/big.ts。 */
  big?: boolean
  /** 用真正的今天，不用固定的日期：伺服器也會看今天是哪一天時才需要。 */
  today?: boolean
  /** 開始前先發生的事。 */
  before?: (call: (method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, payload?: object, key?: string) => Promise<any>, db: pg.Pool, /** 多請一位可以修改的同事，用他的身分做事。 */ colleague?: (email: string) => Promise<(method: 'GET' | 'POST', path: string, payload?: object) => Promise<any>>) => Promise<void>
  /** 試用者另外用的 AI 助理：收到一句話，用貼給它的設定去做，回傳它說的話。 */
  assistant?: (message: string, call: Parameters<NonNullable<Task['before']>>[0]) => Promise<string>
  /** 最短路徑的步數上限。 */
  limit: number
  /** 完成後資料庫裡應該有的樣子；回傳沒達成的原因，達成就回傳 null。 */
  check: (db: pg.Pool, session: Pick<Person, 'downloads' | 'answer' | 'printed' | 'sheets' | 'page'>) => Promise<string | null>
}

const one = async <T extends pg.QueryResultRow>(db: pg.Pool, sql: string, values: unknown[] = []) => (await db.query<T>(sql, values)).rows[0]
const unless = (ok: unknown, why: string) => (ok ? null : why)

/** 從範本建立、範例也算數的那一組裡，設了提醒的表格；沒有用範本就沒有。 */
async function fromTemplate(db: pg.Pool) {
  const r = await one<{ t: string }>(db, `select b.table_name as t from tabloom.views b
    where b.kind = 'base' and b.config ? 'sample' order by exists (select 1 from tabloom.views v where v.database_id = b.database_id and v.table_name = b.table_name and v.config->>'remind' = 'true') desc limit 1`)
  return r?.t ?? null
}

/** 找出內容包含所有指定文字的表格。 */
async function tableWith(db: pg.Pool, texts: string[]) {
  const { rows } = await db.query<{ name: string }>(`select tablename as name from pg_tables where schemaname = 'public'`)
  for (const { name } of rows) {
    const found = await one<{ all: string | null }>(db, `select string_agg(to_jsonb(t)::text, ' ') as all from public.${pgName(name)} t`)
    if (texts.every((t) => found?.all?.includes(t))) return name
  }
  return null
}
/** 改錯會出錯貨的規格表。 */
const addSpecs: NonNullable<Task['before']> = async (call) => {
  await call('POST', '/tables', { name: '料號規格', fields: [{ name: '料號', kind: 'text' }, { name: '產品線', kind: 'text' }, { name: '容量', kind: 'select', options: ['64GB', '128GB', '256GB'] }, { name: '韌體版本', kind: 'text' }, { name: '備註', kind: 'text' }] })
  for (const [料號, 產品線, 容量, 韌體版本] of [['PN-10021', 'A 系列', '64GB', 'A-2.3'], ['PN-10022', 'A 系列', '128GB', 'A-2.3'], ['PN-10023', 'B 系列', '128GB', 'B-1.8'], ['PN-10024', 'B 系列', '256GB', 'B-1.8'], ['PN-10025', 'A 系列', '256GB', 'A-2.3']]) await call('POST', '/tables/料號規格/rows', { values: { 料號, 產品線, 容量, 韌體版本 } })
}
/** 每筆都重抄設備資料的借用紀錄。 */
const borrowing: Task['before'] = async (call) => {
  const names = ['用途', '設備編號', '設備名稱', '存放地點', '保管人電話', '借用人', '借出日期']
  await call('POST', '/tables', { name: '借用紀錄', fields: names.map((name) => ({ name, kind: name === '借出日期' ? 'date' : 'text' })) })
  for (const row of [
    ['開會', 'P-01', '投影機', '三樓倉庫', '分機 301', '小美', '2026-12-01'], ['拍照', 'C-02', '相機', '二樓櫃子', '分機 205', '阿德', '2026-12-02'],
    ['教育訓練', 'P-01', '投影機', '三樓倉庫', '分機 301', '小林', '2026-12-05'], ['活動', 'C-02', '相機', '二樓櫃子', '分機 205', '小美', '2026-12-08'],
    ['面試', 'P-01', '投影機', '四樓倉庫', '分機 301', '小陳', '2026-12-09'], ['盤點', 'S-03', '掃描器', '一樓櫃台', '分機 101', '小林', '2026-12-10'],
    ['盤點收尾', 'S-03', '掃描器', '一樓櫃台', null, '阿德', '2026-12-11'],
  ]) await call('POST', '/tables/借用紀錄/rows', { values: Object.fromEntries(names.map((n, i) => [n, row[i]])) })
}
/** 叫修紀錄：六家廠商的電話與窗口每次都再抄一遍，抄到後來有幾家不一樣。 */
const VENDORS: Record<string, [phone: string, contact: string]> = { 快修影印: ['02-2111-2222', '林先生'], 涼風冷氣: ['02-2333-4444', '陳小姐'], 明亮水電: ['02-2555-6666', '王先生'], 安心鎖匙: ['02-2777-8888', '周先生'], 全通網路: ['02-2888-1111', '何小姐'], 順手搬運: ['02-2999-3333', '許先生'] }
const ODD: Record<number, [phone: string | null, contact: string]> = { 18: ['02-2111-9999', '林先生'], 7: ['0912-000-444', '陳小姐'], 14: ['02-2555-6666', '黃小姐'], 20: ['02-2555-6666', '黃小姐'], 9: ['02-2777-888', '周先生'], 15: ['02-2777-8880', '周先生'], 10: [null, '何小姐'] }
const calls = Array.from({ length: 24 }, (_, i) => { const name = Object.keys(VENDORS)[i % 6]!; const [phone, contact] = ODD[i] ?? VENDORS[name]!; return [`${['卡紙', '冷氣不冷', '燈不亮', '門鎖壞了', '網路斷線', '搬櫃子'][i % 6]} ${i + 1}`, name, phone, contact, `2026-${String(9 + Math.floor(i / 8)).padStart(2, '0')}-${String(3 + (i % 8) * 3).padStart(2, '0')}`] })
const calling: Task['before'] = async (call) => {
  const names = ['問題', '廠商', '廠商電話', '廠商窗口', '叫修日期']
  await call('POST', '/tables', { name: '叫修紀錄', fields: names.map((name) => ({ name, kind: name === '叫修日期' ? 'date' : 'text' })) })
  for (const row of calls) await call('POST', '/tables/叫修紀錄/rows', { values: Object.fromEntries(names.map((n, i) => [n, row[i]])) })
}
/** 同一家廠商的各種寫法，與名單上的名稱。 */
const WAYS: [string, string][] = [['快修影印', '快修影印'], ['快修', '快修影印'], ['涼風冷氣工程行', '涼風冷氣工程行'], ['涼風冷器工程行', '涼風冷氣工程行'], ['明亮水電', '明亮水電'], ['水電王', '明亮水電'], ['安心鎖匙有限公司', '安心鎖匙'], ['安心鎖', '安心鎖匙'],
  ['全通網路公司', '全通網路'], ['全通網絡', '全通網路'], ['順手搬運', '順手搬運'], ['順手搬家', '順手搬運'], ['青山清潔公司', '青山清潔'], ['大樹園藝有限公司', '大樹園藝'], ['巷口五金行', '巷口五金行'], ['快修', '快修影印']]
/** 每叫一次修就把廠商的電話再抄一遍的清單。 */
const repairs = ['日期,地點,問題,廠商,廠商電話,廠商窗口', '2026/11/02,三樓,卡紙,快修影印,02-2111-2222,林先生', '2026/11/05,一樓,冷氣不冷,涼風冷氣,02-2333-4444,陳小姐',
  '2026/11/12,三樓,印不清楚,快修影印,02-2111-2222,林先生', '2026/11/20,二樓,燈不亮,明亮水電,02-2555-6666,王先生', '2026/12/01,四樓,漏水,明亮水電,02-2555-6666,王先生',
  '2026/12/03,二樓,卡紙,快修影印,02-2111-2222,林先生', '2026/12/08,三樓,冷氣滴水,涼風冷氣,02-2333-4444,陳小姐', '2026/12/15,一樓,不能掃描,快修影印,02-2111-2222,林先生'].join('\n')
/** 每個月各一欄的費用表；三月還沒收齊。 */
const monthly: Task['before'] = async (call) => {
  await call('POST', '/import', { name: '2026 部門費用', fields: ['部門', '窗口', '1月', '2月', '3月', '合計'], kinds: ['text', 'text', 'number', 'number', 'number', 'number'], check: false, timeZone: 'Asia/Taipei', rows: [
    ['業務部', '林小安', '12000', '11500', '13200', '36700'], ['客服部', '陳大文', '8000', '0', '7600', '15600'], ['研發部', '張雅婷', '20500', '19800', '22000', '62300'],
    ['人資部', '吳佳穎', '5200', '6100', '', '11300'], ['資訊部', '周書豪', '9400', '8700', '', '18100'],
  ] })
}
const pgName = (s: string) => `"${s.replaceAll('"', '""')}"`
const columnNames = async (db: pg.Pool, table: string) =>
  (await db.query<{ name: string }>(`select column_name as name from information_schema.columns where table_schema = 'public' and table_name = $1`, [table])).rows.map((r) => r.name)
const columnTypes = async (db: pg.Pool, table: string) =>
  (await db.query<{ type: string }>(`select data_type as type from information_schema.columns where table_schema = 'public' and table_name = $1`, [table])).rows.map((r) => r.type)

/** 兩百多筆的名冊；要找的那一筆在後面，注意事項長到表格裡看不完。 */
async function addVendors(call: Parameters<NonNullable<Task['before']>>[0]) {
  const surnames = [...'陳林黃張李王吳劉蔡楊'], given = ['先生', '小姐', '經理'], services = ['辦公文具', '影印機維修', '冷氣保養', '清潔', '飲水機', '網路佈線', '盆栽租賃']
  const rows = Array.from({ length: 230 }, (_, i) => {
    const s = surnames[i % 10]!, service = services[i % 7]!
    // 修影印機的只留一位姓林。
    const person = service === '影印機維修' && s === '林' ? '許' : s
    return [`示範廠商 ${String(i + 1).padStart(3, '0')}`, service, `${person}${given[i % 3]}`, `02-2${String(5000000 + i * 137)}`, '平日 9:00 到 18:00 可以聯絡。']
  })
  rows[187] = ['示範廠商 188', '影印機維修', '林經理', '02-2999-1234', '平日 9:00 到 18:00 可以聯絡，中午休息。報修前請先抄下機身背面的序號，並說明是卡紙還是印不出來，廠商才能準備零件。']
  await call('POST', '/import', { name: '廠商窗口', fields: ['廠商', '服務項目', '窗口', '電話', '注意事項'], kinds: ['text', 'select', 'text', 'text', 'longtext'], rows, check: false, timeZone: 'Asia/Taipei' })
}

/** 三百多人的名冊，分散在六個部門。 */
/** 產品負責人維護、業務來查的選型表。 */
async function addProducts(call: Parameters<NonNullable<Task['before']>>[0]) {
  await call('POST', '/tables', { name: PRODUCTS, fields: PRODUCT_FIELDS })
  for (const values of PRODUCT_ROWS) await call('POST', `/tables/${PRODUCTS}/rows`, { values })
}

async function addContacts(call: Parameters<NonNullable<Task['before']>>[0]) {
  const depts = ['人事', '採購', '總務', '資訊', '業務', '品保'], surnames = [...'陳林黃張李王吳劉蔡楊']
  const rows = Array.from({ length: 320 }, (_, i) => [`${surnames[i % 10]}同事${i + 1}`, depts[(i * i + 3) % 6]!, i % 7 === 0 ? '約聘' : '正職', String(1000 + i)])
  await call('POST', '/import', { name: '通訊錄', fields: ['姓名', '部門', '身分', '分機'], kinds: ['text', 'select', 'select', 'text'], rows, check: false, timeZone: 'Asia/Taipei' })
}

/** 靠人維護的同仁名冊：六十人，部門是手打的文字，有幾位漏填手機。 */
async function addRoster(call: Parameters<NonNullable<Task['before']>>[0]) {
  const depts = ['資訊一部', '業務部', '品保部', '資訊二部', '總務部', '採購部'], given = ['志明', '淑芬', '家豪', '雅婷', '俊傑', '怡君', '建宏', '佩珊', '冠宇', '欣怡']
  const rows = Array.from({ length: 60 }, (_, i) => [String(6001 + i * 7), `${[...'陳林黃張李王'][Math.floor(i / 10)]}${given[i % 10]}`, depts[(i * 5 + Math.floor(i / 9)) % 6]!, String(2101 + i * 3),
    [7, 22, 41].includes(i) ? '' : `0912-${String(300100 + i * 211)}`, i === 33 ? '2026-10-12' : i === 12 ? '2026-11-02' : i === 48 ? '2026-12-01' : `20${String(10 + (i % 15))}-0${1 + (i % 9)}-15`])
  await call('POST', '/import', { name: '同仁名冊', fields: ['工號', '姓名', '部門', '分機', '手機', '到職日'], kinds: ['text', 'text', 'text', 'text', 'text', 'date'], rows, check: false, timeZone: 'Asia/Taipei' })
}
const person = (db: pg.Pool, name: string) => one<Record<string, string | null>>(db, 'select *, "到職日"::text as day from public."同仁名冊" where "姓名" = $1', [name])

/** 總務手動登記的維修紀錄與儀器清單。 */
async function addRepairs(call: Parameters<NonNullable<Task['before']>>[0]) {
  const things = ['冷氣', '影印機', '門禁讀卡機', '飲水機', '電動窗簾', '投影機'], places = ['三樓辦公區', '一樓大廳', '實驗室', '倉庫']
  const rows = Array.from({ length: 84 }, (_, i) => {
    const month = 1 + (i * 7) % 12, place = places[[0, 0, 2, 0, 1, 2, 3][i % 7]!]!
    return [`${things[(i * 5) % 6]}維修 ${String(i + 1).padStart(3, '0')}`, place, month === 12 ? ['待處理', '維修中'][Math.floor(i / 12) % 2]! : ['已完成', '已完成', '已完成', '已完成', '報廢'][i % 5]!,
      String(month === 8 ? 18000 + i * 90 : 1200 + ((i * 1370) % 7300)), `2026-${String(month).padStart(2, '0')}-${String(1 + (i * 3) % 27).padStart(2, '0')}`, month === 12 ? '' : String(1 + (i * 3) % 5)]
  })
  await call('POST', '/import', { name: '維修紀錄', fields: ['項目', '地點', '狀態', '費用', '報修日', '滿意度'], kinds: ['text', 'select', 'select', 'number', 'date', 'number'], rows, check: false, timeZone: 'Asia/Taipei' })
  const tools = Array.from({ length: 26 }, (_, i) => [`${['電子秤', '溫度計', '壓力表', '示波器', '卡尺'][i % 5]} ${String(i + 1).padStart(2, '0')}`, ['林小姐', '陳先生', '黃小姐'][i % 3]!,
    i % 6 === 2 ? `2026-1${i % 3}-${10 + i % 15}` : `2027-0${1 + (i % 8)}-${10 + i % 15}`])
  await call('POST', '/import', { name: '儀器清單', fields: ['儀器', '保管人', '下次校驗日'], kinds: ['text', 'select', 'date'], rows: tools, check: false, timeZone: 'Asia/Taipei' })
}
/** 有開始與結束的工作，油漆還沒開始；只有陳先生的兩件事撞在一起。 */
async function addWorks(call: Parameters<NonNullable<Task['before']>>[0], view = false) {
  const rows = [['場地勘查', '林小姐', '已完成', '2026-12-01', '2026-12-04'], ['水電配置', '陳先生', '已完成', '2026-12-05', '2026-12-14'], ['隔間施工', '陳先生', '進行中', '2026-12-12', '2026-12-30'], ['家具採購', '黃小姐', '進行中', '2026-12-15', '2027-01-08'],
    ['網路布線', '林小姐', '進行中', '2026-12-28', '2027-01-06'], ['油漆', '陳先生', '未開始', '2027-01-04', '2027-01-08'], ['搬遷', '黃小姐', '未開始', '2027-01-11', '2027-01-13'], ['驗收', '林小姐', '未開始', '2027-01-14', '2027-01-14']]
  await call('POST', '/import', { name: '裝修工程', fields: ['項目', '負責人', '進度', '開始日', '完成日'], kinds: ['text', 'select', 'select', 'date', 'date'], rows: rows.map((r) => r), check: false, timeZone: 'Asia/Taipei' })
  if (view) await call('POST', '/tables/裝修工程/views', { kind: 'timeline', name: '工程進度', config: { match: 'all', filters: [], sorts: [], hidden: [], by: '開始日', timeline: { end: '完成日', color: '進度' } } })
}
const lookOf = async (db: pg.Pool, table: string) => (await one<{ config: ViewConfig }>(db, `select config from tabloom.views where kind = 'base' and table_name = $1`, [table]))?.config

/** 設備與借用紀錄兩張表。 */
async function addLoans(call: Parameters<NonNullable<Task['before']>>[0]) {
  await call('POST', '/tables', { name: '設備', fields: [{ name: '設備名稱', kind: 'text' }, { name: '存放地點', kind: 'text' }, { name: '保管人', kind: 'text' }, { name: '購買日期', kind: 'date' }] })
  const ids: string[] = []
  for (const [設備名稱, 存放地點, 保管人] of [['投影機 A', '3 樓櫃子', '林小姐'], ['筆電 07', '資訊室', '陳先生'], ['相機', '1 樓總務', '黃小姐']] as const) {
    ids.push((await call('POST', '/tables/設備/rows', { values: { 設備名稱, 存放地點, 保管人, 購買日期: '2025-03-01' } })).id)
  }
  await call('POST', '/tables', { name: '借用紀錄', fields: [{ name: '借用人', kind: 'text' }, { name: '設備', kind: 'link', linkTable: '設備' }, { name: '借出日期', kind: 'date' }] })
  for (const [借用人, i, day] of [['張先生', 0, '01'], ['吳小姐', 1, '03'], ['劉先生', 2, '08'], ['蔡小姐', 0, '15']] as const) {
    await call('POST', '/tables/借用紀錄/rows', { values: { 借用人, 設備: ids[i], 借出日期: `2026-12-${day}` } })
  }
}

const addColleagues: NonNullable<Task['before']> = (call) => call('POST', '/import', { name: '同仁名冊', fields: ['工號', '姓名', 'email', '分機', '座位'], kinds: ['text', 'text', 'text', 'text', 'text'], check: false, timeZone: 'Asia/Taipei',
  rows: [['E001', '陳一', 'chen@example.com', '101', '3 樓 A1'], ['E002', '林二', 'reader@example.com', '102', '3 樓 A2'], ['E003', '張三', 'chang@example.com', '103', '4 樓 B1']] })
/** 大標題、民國日期、兩列欄位名稱、合併的格子、合計與簽核欄。 */
const messyExpenses = lay(DATA.expenses, { 日期: 'roc', 金額: 'nt', 已核銷: 'letterV' })
for (const change of [MESS.mergeSame('經辦人'), MESS.twoRowHead({ 費用: ['金額', '稅額'] }), MESS.total('合計', '費用 金額'), MESS.title('114 年第一季零用金'), MESS.foot([], ['製表：黃詩涵', null, '覆核：'])]) change(messyExpenses)

let fillKey = ''
/** 照題目看原文填好送回來；機台異音那一筆會看錯成不急，要本人看出來。 */
const filler: NonNullable<Task['assistant']> = async (message, call) => {
  if (!/填|分|看|整理/.test(message)) return '我可以幫你看表格裡的內容，照你定好的欄位填。'
  try {
    const { tables } = await call('GET', '/tables', undefined, fillKey) as { tables: { name: string; toFill?: ToFill[] }[] }
    const set = tables[0]?.toFill?.find((t) => t.left)
    if (!set) return '「報修紀錄」現在沒有等我填的欄位。要多出哪幾欄、有哪些選項，請先在 tabloom 定好。'
    const { rows, fields } = await call('POST', '/tables/報修紀錄/query', { toFill: set.set }, fillKey) as ToFill & { rows: { id: string; text: string }[] }
    const RULES: Record<string, RegExp> = { 設備故障: /卡紙|異音|漏水/, 網路連線: /網路/, 帳號權限: /帳號|密碼/, 高: /馬上/, 中: /今天/, 低: /方便時|不急|異音/ }
    const { message: told, link } = await call('POST', '/tell', { about: 'filled', table: '報修紀錄', set: set.set, filled: rows.map(({ id, text }) => ({ id, values: fields.map(({ field, options = [] }) => {
      const value = options.find((o) => RULES[o]?.test(text))
      return value ? { field, value, quote: RULES[value]!.exec(text)![0] } : { field, value: '' }
    }) })) }, fillKey)
    return `${told} ${link}`
  } catch (e) { return `沒有成功：${(e as Error).message}` }
}

export const TASKS: Task[] = [
  {
    id: '建清單',
    goal: '你負責管理公司借出去的設備，想用這個工具取代紙本。做一張清單，要能記錄：品名、借用人、借出日期、是否已歸還。然後記下兩筆：筆電，王小明借的，2026 年 12 月 1 日借出，還沒還；投影機，李小華借的，2026 年 12 月 15 日借出，已經還了。',
    limit: 27,
    async check(db) {
      const t = await tableWith(db, ['筆電', '王小明', '投影機', '李小華', '2026-12-01', '2026-12-15'])
      if (!t) return '找不到同時有兩筆資料的表格'
      const types = await columnTypes(db, t)
      if (!types.includes('date')) return '借出日期不是日期欄位'
      const { rows } = await db.query<{ row: object }>(`select to_jsonb(t) as row from public.${pgName(t)} t`)
      const filled = rows.map((r) => JSON.stringify(r.row)).filter((r) => /筆電|投影機/.test(r))
      return unless(filled.length === 2, '應該剛好有兩筆')
        ?? unless(types.includes('boolean') ? filled.filter((r) => r.includes('true')).length === 1 : true, '應該只有一筆已歸還')
    },
  },
  {
    id: '匯入檔案',
    goal: '你的桌面上有一個 Excel 存出來的「通訊錄.csv」，裡面有五個人。把它放進這個工具，變成一張可以查的表。',
    files: { '通訊錄.csv': '姓名,分機,到職日\n陳一,101,2020-01-05\n林二,102,2021-03-10\n張三,103,2022-07-01\n黃四,104,2023-09-15\n吳五,105,2024-11-20\n' },
    limit: 6,
    async check(db) {
      const t = await tableWith(db, ['陳一', '林二', '張三', '黃四', '吳五'])
      return t ? unless((await columnTypes(db, t)).includes('date'), '到職日不是日期欄位') : '找不到匯入的表格'
    },
  },
  {
    id: '匯入 Excel',
    goal: '你的桌面上有一個 Excel 檔「設備管理.xlsx」，裡面有好幾張工作表。把其中「借用紀錄」的四筆資料放進這個工具，變成一張可以查的表。',
    files: {
      '設備管理.xlsx': xlsx([
        { name: '使用說明', rows: line('這份檔案記錄設備的借用') + line('借用時請填寫「借用紀錄」') + line('有問題請洽管理員') },
        { name: '設備清單', rows: line('設備', '數量') + line('筆電', 12) + line('投影機', 3) },
        {
          name: '借用紀錄', merges: ['A1:D1'],
          rows: line('2026 年設備借用紀錄') + line() + line('設備', '借用人', '借出日期', '押金')
            + line('筆電', '陳一', { v: 46357, s: 1 }, 1500) + line('投影機', '林二', { v: 46371, s: 1 }, 800)
            + line('相機', '張三', { v: 46378, s: 1 }, 2000) + line('麥克風', '黃四', { v: 46384, s: 1 }, 300),
        },
      ], { formats: [14] }),
    },
    limit: 8,
    async check(db) {
      const t = await tableWith(db, ['筆電', '投影機', '相機', '麥克風', '2026-12-01', '2026-12-28'])
      if (!t) return '找不到匯入的表格，或日期不正確'
      const { rows } = await db.query<{ row: object }>(`select to_jsonb(t) as row from public.${pgName(t)} t`)
      const types = await columnTypes(db, t)
      return unless(rows.length === 4, '應該剛好有四筆') ?? unless(['設備', '借用人', '借出日期', '押金'].every((n) => n in rows[0]!.row), '欄位名稱不正確')
        ?? unless(types.includes('date') && types.includes('numeric'), '日期或押金的類型不正確')
    },
  },
  {
    id: '一次搬好幾份 Excel',
    goal: '你的桌面上有採購用的三個 Excel 檔：零件主檔、採購紀錄、廠商通訊錄，彼此用公式連在一起。把三個檔案一次放進這個工具，之後不必再開 Excel：採購紀錄裡的單價要跟著零件主檔變，也要看得到每個料號一共買了多少。廠商的電話以「廠商通訊錄」為準。',
    files: purchasing(),
    limit: 8,
    async check(db) {
      const [orders, parts, vendors] = [await tableWith(db, ['PO-0001', 'PO-0024']), await tableWith(db, ['P-001', '墊片']), await tableWith(db, ['大同五金', '03-3222-0999', '宏大物流'])]
      if (!orders || !parts || !vendors) return '有表格沒有搬進來，或廠商的電話不是通訊錄上的'
      const linked = await one(db, `select 1 from information_schema.table_constraints where constraint_type = 'FOREIGN KEY' and table_schema = 'public' and table_name = $1`, [orders])
      const price = await one(db, `select 1 from tabloom.fields where table_name = $1 and field_name = '單價' and kind = 'lookup'`, [orders])
      const view = await one(db, `select 1 from tabloom.views where table_name = $1 and kind <> 'base' and (config->>'group' = '料號' or config->>'by' = '料號')`, [orders])
      return unless(linked && price, '單價不會跟著零件主檔變') ?? unless(view, '看不到每個料號一共買了多少')
    },
  },
  {
    id: '匯入雜亂的 Excel',
    goal: '你的桌面上有一個同事做的 Excel 檔「零用金.xlsx」，是上一季的六筆支出，格式有點亂。把它放進這個工具變成一張表，之後要能照日期排序、把金額加起來。最後說出檔案裡有哪些內容沒有放進表裡。',
    files: { '零用金.xlsx': toXlsx([messyExpenses]) },
    limit: 8,
    async check(db) {
      const t = await tableWith(db, ['印表機碳粉', '2025-01-06', '2025-03-18', '12000'])
      if (!t) return '找不到匯入的表格，或日期、金額不正確'
      const { rows } = await db.query<{ row: object }>(`select to_jsonb(t) as row from public.${pgName(t)} t`)
      const types = await columnTypes(db, t)
      return unless(rows.length === 6, '應該剛好有六筆，合計不算') ?? unless(types.includes('date') && types.includes('numeric'), '日期或金額的類型不正確')
    },
  },
  {
    id: '固定清單',
    goal: '你每天早上都要看「還沒完成的工作」，工時多的排前面。把畫面設定成這樣，而且明天、後天打開都能一點就看到，不必重新設定。',
    limit: 14,
    async check(db) {
      const v = await one<{ config: { filters: { field: string; op: string; value?: string }[]; sorts: { field: string; desc: boolean }[] } }>(db,
        `select config from tabloom.views where config::text like '%工時%' and config::text like '%完成%' limit 1`)
      return !v ? '沒有保存同時包含篩選與排序的檢視'
        : unless(v.config.filters.some((f) => f.field === '完成' && f.op === 'isFalse'), '篩選不是未完成')
          ?? unless(v.config.sorts[0]?.field === '工時' && v.config.sorts[0].desc, '排序不是工時由大到小')
    },
  },
  {
    id: '合起來看',
    goal: '開會要看每個專案花了多少力氣：一列一個專案，寫出名稱、客戶是哪個產業、那個專案的工作總共幾小時。這些分別記在三張表裡。請做成一個之後點得到的畫面，內容要跟著資料變。',
    limit: 14,
    async check(db) {
      const { rows } = await db.query<{ across: AcrossConfig }>(`select config->'across' as across from tabloom.views where kind = 'across' and table_name = '專案'`)
      // 直接在「專案」加上這兩欄也算：一列一個專案、點得到、跟著資料變，主管要看的都在。
      const { rows: added } = await db.query<{ kind: string; o: { field?: string; total?: { op: string; field?: string } } }>(`select kind, options as o from tabloom.fields where table_name = '專案' and kind in ('lookup', 'rollup')`)
      if (added.some((f) => f.kind === 'lookup' && f.o.field === '產業') && added.some((f) => f.kind === 'rollup' && f.o.total?.op === 'sum' && f.o.total.field === '工時')) return null
      return !rows.length ? '沒有做出合起來的畫面' : unless(rows.some(({ across: { rows: each, columns } }) => !each.length && columns.some((c) => c.field === '名稱' && !c.path.length) && columns.some((c) => c.field === '產業') && columns.some((c) => c.field === '工時' && c.op === 'sum')), '欄位不對，或不是一列一個專案')
    },
  },
  {
    id: '從名單挑選',
    goal: '每個客戶都由一位同事負責：小安或小柏。你想在「客戶」裡記下是誰負責，而且用挑選的，不要每次打字，以免打錯。設定好之後，記下「山海精機」由小安負責。',
    limit: 14,
    async check(db) {
      const row = await one<{ row: Record<string, unknown> }>(db, `select to_jsonb(c) as row from public."客戶" c where "名稱" = '山海精機'`)
      const extra = Object.entries(row!.row).filter(([k, v]) => !['id', '名稱', '產業', '聯絡人', '合作中'].includes(k) && v !== null)
      if (!extra.length) return '山海精機沒有負責人'
      const [field, value] = extra[0]!
      const options = await one<{ options: string[] | null }>(db, `select options from tabloom.fields where field_name = $1 limit 1`, [field]).catch(() => undefined)
      const linked = await one<{ n: string }>(db, `select count(*) as n from information_schema.table_constraints where table_schema = 'public' and table_name = '客戶' and constraint_type = 'FOREIGN KEY'`)
      return unless(value === '小安' ? options?.options?.includes('小安') && options.options.includes('小柏') : Number(linked!.n) > 0, '不是用挑選的，或少了一位同事')
    },
  },
  {
    id: '反悔修改',
    goal: '把「日日選物」的聯絡人清空。清掉之後你發現弄錯了：請讓它變回原本的樣子，但你已經不記得原本寫什麼，所以不能重新打字。',
    limit: 6,
    async check(db) {
      const row = await one<{ v: string }>(db, `select "聯絡人" as v from public."客戶" where "名稱" = '日日選物'`)
      return unless(row?.v === '示範聯絡人 B', '聯絡人沒有變回原本的內容')
    },
  },
  {
    id: '救回刪除',
    goal: '把客戶「安和診所」整筆刪掉。刪完之後你後悔了，請把它救回來。',
    limit: 7,
    async check(db) {
      const row = await one<{ n: string }>(db, `select count(*) as n from public."專案" p join public."客戶" c on c.id = p."客戶" where c."名稱" = '安和診所'`)
      return unless(row?.n === '1', '安和診所不在，或原本的專案沒有接回來')
    },
  },
  {
    id: '一次刪多筆',
    goal: '「工作」裡已經完成的項目不需要了，把它們全部刪掉，還沒完成的要留著。',
    limit: 9,
    async check(db) {
      const row = await one<{ done: string; open: string }>(db, `select count(*) filter (where "完成") as done, count(*) filter (where not "完成") as open from public."工作"`)
      return unless(row?.done === '0', '還有已完成的工作') ?? unless(row?.open === '6', '未完成的工作少了')
    },
  },
  {
    id: '貼上表格',
    goal: '你剛剛在 Excel 裡複製了三列資料（名稱、產業、聯絡人），內容已經在剪貼簿裡。把這三個新客戶加進「客戶」。',
    clipboard: '北風物流\t零售\t周小姐\n晨光牙醫\t醫療\t許先生\n海岸書店\t零售\t鄭小姐',
    limit: 5,
    async check(db) {
      const { rows } = await db.query(`select "名稱", "產業", "聯絡人" from public."客戶" order by id`)
      if (rows.length !== 7) return `應該有 7 個客戶，現在是 ${rows.length} 個`
      return unless(JSON.stringify(rows.slice(4)) === JSON.stringify([['北風物流', '零售', '周小姐'], ['晨光牙醫', '醫療', '許先生'], ['海岸書店', '零售', '鄭小姐']]
        .map(([名稱, 產業, 聯絡人]) => ({ 名稱, 產業, 聯絡人 }))), '三筆的內容不正確')
    },
  },
  {
    id: '更新名單',
    goal: '同事給你一份新的客戶名單，內容已經在剪貼簿裡。有些客戶這裡本來就有，有些是新的。讓這裡的客戶資料變成最新，同一個客戶不要出現兩次。（「安和診所有限公司」就是安和診所。）',
    clipboard: '客戶名稱\t行業\t窗口\t備註\n山海精機\t製造\t示範聯絡人 A\t\n日日選物\t零售\t鄭小姐\t一月起\n安和診所有限公司\t醫療\t許先生\t\n北風物流\t物流\t周小姐\t新客戶',
    limit: 6,
    async check(db) {
      const { rows } = await db.query<{ v: string }>(`select concat_ws('|', "名稱", "產業", "聯絡人") as v from public."客戶" order by id`)
      const now = rows.map((r) => r.v)
      return unless(now.length === 5, `應該有 5 個客戶，現在是 ${now.length} 個`)
        ?? unless(now[1] === '日日選物|零售|鄭小姐' && /^安和診所(有限公司)?\|醫療\|許先生$/.test(now[2]!), '原有的客戶沒有更新')
          ?? unless(now[0] === '山海精機|製造|示範聯絡人 A' && now[3]!.startsWith('青田學苑'), '不該變的客戶變了')
            ?? unless(now[4] === '北風物流|物流|周小姐', '新客戶的內容不正確')
    },
  },
  {
    id: '該放哪裡',
    goal: '有人傳給你兩行資料，內容已經在剪貼簿裡，你還不知道那是什麼。這個工具裡有好幾張表，把它放進最合適的那一張，不要另外建新的。',
    clipboard: '產線看板\t已完成\t2027/3/31\n倉庫溫度監測\t規劃中\t2027/8/15',
    limit: 4,
    async check(db) {
      const { rows } = await db.query<{ v: string }>(`select concat_ws('|', "名稱", "狀態", "截止日"::text) as v from public."專案" order by id`)
      const { rows: tables } = await db.query(`select from pg_tables where schemaname = 'public'`)
      return unless(rows[0]?.v === '產線看板|已完成|2027-03-31', '產線看板的狀態沒有更新') ?? unless(rows.length === 7 && rows[6]!.v === '倉庫溫度監測|規劃中|2027-08-15', '沒有加進新的專案，或加了不只一筆')
        ?? unless(tables.length === 3, '多了一張表')
    },
  },
  {
    id: '交給主管',
    goal: '主管只用 Excel。把目前「合作中」的客戶做成一個檔案，讓主管可以打開。',
    limit: 8,
    async check(_db, { downloads }) {
      const file = downloads.at(-1)
      return !file ? '沒有下載檔案' : unless(['山海精機', '日日選物', '青田學苑'].every((n) => file.text.includes(n)) && !file.text.includes('安和診所'), '檔案內容不是合作中的客戶')
    },
  },
  {
    id: '看進度',
    goal: '主管想看每個「專案」目前做到哪裡，希望像便利貼一樣，依狀態分成一欄一欄。做出這樣的畫面，並且存起來之後都能看。接著「會員系統更新」已經開始做了，在這個畫面上把它從規劃中改成進行中。',
    limit: 7,
    async check(db) {
      const v = await one<{ by: string }>(db, `select config ->> 'by' as by from tabloom.views where kind = 'kanban' and table_name = '專案'`)
      const row = await one<{ v: string }>(db, `select "狀態" as v from public."專案" where "名稱" = '會員系統更新'`)
      return unless(v?.by === '狀態', '沒有依狀態分欄的看板') ?? unless(row?.v === '進行中', '會員系統更新不是進行中')
    },
  },
  {
    id: '畫行事曆',
    goal: '想把「裝修工程」畫成像牆上的行事曆：一格一天，每件事從開始日到完成日都畫出來，存起來讓大家看。做好後，在行事曆上把「搬遷」改成 2027 年 1 月 13 日開始，天數不變。',
    limit: 9,
    before: (call) => addWorks(call),
    async check(db) {
      const v = await one<{ config: ViewConfig }>(db, `select config from tabloom.views where kind = 'calendar' and table_name = '裝修工程'`)
      const row = await one<{ a: string; b: string }>(db, `select "開始日"::text as a, "完成日"::text as b from public."裝修工程" where "項目" = '搬遷'`)
      return unless(v?.config.by === '開始日' && v.config.timeline?.end === '完成日', '行事曆沒有從開始日畫到完成日') ?? unless(row?.a === '2027-01-13' && row.b === '2027-01-15', `搬遷是 ${row?.a} 到 ${row?.b}`)
    },
  },
  {
    id: '分享給同事',
    goal: '同事小美（mei@example.com）也需要看這些資料，但不希望她不小心改到。讓她可以使用，並拿到要傳給她的東西。',
    limit: 5,
    async check(db) {
      const m = await one<{ access: string; reads: boolean; writes: boolean }>(db, `select m.access, has_table_privilege(m.username, 'public."客戶"', 'select') as reads,
          has_table_privilege(m.username, 'public."客戶"', 'insert, update, delete') as writes
        from tabloom.members m join tabloom.users u on u.id = m.user_id where u.email = 'mei@example.com'`)
      return unless(m, '小美還不能使用') ?? unless(m!.access === 'view' && m!.reads && !m!.writes, '小美的權限不是只能看')
    },
  },
  {
    id: '排時程',
    goal: '你想像看桌曆一樣，一眼看到每個「專案」是哪一天截止，而且存起來之後都能看。做好之後，「門市庫存盤點」要提早，請在這個畫面上把它的截止日從 1 月 31 日改成 1 月 20 日。',
    limit: 8,
    async check(db) {
      const v = await one<{ by: string }>(db, `select config ->> 'by' as by from tabloom.views where kind = 'calendar' and table_name = '專案'`)
      const row = await one<{ v: string }>(db, `select "截止日"::text as v from public."專案" where "名稱" = '門市庫存盤點'`)
      return unless(v?.by === '截止日', '沒有依截止日排列的日曆') ?? unless(row?.v === '2027-01-20', `門市庫存盤點的截止日是 ${row?.v}`)
    },
  },
  {
    id: '請同事填',
    goal: '以後新客戶都請同事自己登記到「客戶」，但不想讓他們對著一大張表格。做一頁讓人照著填的畫面，只問名稱、產業、聯絡人，不要問是否合作中；名稱和聯絡人沒填就不能送出。做好之後自己先試填一筆送出：海岸書店，零售，聯絡人是鄭小姐。',
    limit: 14,
    async check(db) {
      const v = await one<{ form: { fields: string[]; required: string[] } }>(db, `select config -> 'form' as form from tabloom.views where kind = 'form' and table_name = '客戶'`)
      if (!v) return '沒有客戶的表單'
      const { rows } = await db.query(`select "產業", "聯絡人" from public."客戶" where "名稱" = '海岸書店'`)
      return unless([...v.form.fields].sort().join() === ['名稱', '產業', '聯絡人'].sort().join(), '問的問題不對')
        ?? unless(['名稱', '聯絡人'].every((f) => v.form.required.includes(f)), '名稱或聯絡人不是必填')
        ?? unless(rows.length === 1 && rows[0].產業 === '零售' && rows[0].聯絡人 === '鄭小姐', '試填的那一筆不正確')
    },
  },
  {
    id: '各狀態預算',
    goal: '主管問：「進行中」的專案預算加起來是多少？「規劃中」呢？在「專案」做出一個能一眼看到每種狀態各多少錢的畫面，並存起來讓大家都能看。',
    limit: 12,
    async check(db) {
      // 畫成圖表也一樣看得到。
      if (await one(db, `select from tabloom.views where kind = 'chart' and table_name = '專案' and config ->> 'by' = '狀態' and config -> 'chart' -> 'total' = '{"op": "sum", "field": "預算"}'`)) return null
      const v = await one<{ group: string; total: string }>(db, `select config ->> 'group' as "group", config -> 'totals' ->> '預算' as total from tabloom.views
        where kind = 'grid' and table_name = '專案' and config ->> 'group' is not null`)
      return unless(v, '沒有存下分組的畫面') ?? unless(v!.group === '狀態', '不是依狀態分組') ?? unless(v!.total === 'sum', '沒有加總預算')
    },
  },
  {
    id: '選了其他才問原因',
    goal: '同事要買東西時，會自己填「採購申請」。你想讓他們填的那一頁聰明一點：(1) 只有「用途」選「其他」的人，才需要看到「說明」這一題，而且看到了就一定要寫。(2)「金額」到 5000 元以上的，「報價單號」一定要填；沒到的可以空著。做好以後自己試填一筆送出：用途是設備、金額 6000、報價單號 Q-77。最後在 done 後面寫下：選「設備」的同事會不會看到「說明」？',
    limit: 24,
    before: async (call) => {
      await call('POST', '/tables', { name: '採購申請', fields: [{ name: '申請人', kind: 'text' }, { name: '用途', kind: 'select', options: ['辦公用品', '設備', '其他'] }, { name: '說明', kind: 'longtext' }, { name: '金額', kind: 'number' }, { name: '報價單號', kind: 'text' }] })
      await call('POST', '/tables/採購申請/rows', { values: { 申請人: '林小姐', 用途: '辦公用品', 金額: '320' } })
      await call('POST', '/tables/採購申請/views', { kind: 'form', name: '我要採購', config: { match: 'all', filters: [], sorts: [], hidden: [], form: { intro: '', fields: ['申請人', '用途', '說明', '金額', '報價單號'], required: ['用途'] } } })
    },
    async check(db, { answer }) {
      const { form } = (await one<{ form: FormConfig }>(db, `select config -> 'form' as form from tabloom.views where kind = 'form' and table_name = '採購申請' order by id desc limit 1`))!
      const fields = [['申請人', 'text'], ['用途', 'select'], ['說明', 'longtext'], ['金額', 'number'], ['報價單號', 'text']].map(([name, kind]) => ({ name, kind, required: false }) as Pick<Field, 'name' | 'kind' | 'required'>)
      const now = (values: Record<string, string>) => questionsNow(fields, form, values).map((q) => q.field.name + (q.must ? '*' : ''))
      const { rows } = await db.query(`select "用途", "金額"::int as cost, "報價單號" as no from public."採購申請" where "申請人" is distinct from '林小姐'`)
      return unless(!now({ 用途: '設備' }).some((q) => q.startsWith('說明')), '選設備時還是會問說明') ?? unless(now({ 用途: '其他' }).includes('說明*'), '選其他時沒有一定要寫說明')
        ?? unless(now({ 金額: '5000' }).includes('報價單號*'), '5000 元時報價單號沒有必填') ?? unless(now({ 金額: '4999' }).includes('報價單號'), '4999 元時報價單號不該必填，也要看得到')
        ?? unless(rows.length === 1 && rows[0].用途 === '設備' && rows[0].cost === 6000 && rows[0].no === 'Q-77', '試填的那一筆不正確') ?? unless(/不會|看不到|不用/.test(answer), '沒有說出看不到')
    },
  },
  {
    id: '各部門人數',
    goal: '「通訊錄」是人事同事自己維護的名冊，有三百多位同事。主管想知道每個部門各有幾個人、裡面正職和約聘各幾個，不需要看到人名。做出這個畫面並存起來，讓大家之後都能直接點開看。',
    limit: 9,
    before: addContacts,
    async check(db) {
      const v = await one<{ config: { group?: string; subgroup?: string; folded?: boolean } }>(db, `select config from tabloom.views where kind = 'grid' and table_name = '通訊錄' and config ->> 'group' is not null`)
      // 長條圖每個部門一條、再分身分，一樣看得到人數，也看不到人名。
      if (!v && await one(db, `select from tabloom.views where kind = 'chart' and table_name = '通訊錄' and config ->> 'by' = '部門' and config -> 'chart' ->> 'split' = '身分'`)) return null
      return unless(v, '沒有存下分組的畫面') ?? unless(v!.config.group === '部門' && v!.config.subgroup === '身分', '不是先依部門、再依身分') ?? unless(v!.config.folded, '還是會看到每一個人')
    },
  },
  {
    id: '調整版面',
    goal: '「專案」這張表，你最常看的是「截止日」，希望它排在「名稱」的右邊。另外「說明」的字被切掉了，把那一欄拉寬一點。',
    limit: 4,
    async check(db) {
      const v = await one<{ order: string[]; width: number | null }>(db, `select config -> 'order' as "order", (config -> 'widths' ->> '說明')::int as width from tabloom.views where kind = 'base' and table_name = '專案'`)
      const order = (v?.order ?? []).filter((f) => f !== 'id')
      return unless(order.indexOf('截止日') === order.indexOf('名稱') + 1 && order.length, '截止日不在名稱右邊') ?? unless((v?.width ?? 0) > 240, '說明沒有變寬')
    },
  },
  {
    id: '一人多專長',
    goal: '在「客戶」記下每個客戶在意什麼，用挑選的，一個客戶可以有好幾項：價格、品質、交期。「山海精機」在意品質和交期，「日日選物」在意價格。',
    limit: 24,
    async check(db) {
      const field = await one<{ field_name: string }>(db, `select field_name from tabloom.fields where table_name = '客戶' and kind = 'multi'`)
      if (!field) return '沒有可以挑好幾項的欄位'
      const { rows } = await db.query<{ n: string; v: string[] | null }>(`select "名稱" as n, ${pgName(field.field_name)} as v from public."客戶" order by id`)
      const got = rows.map((r) => `${r.n}:${(r.v ?? []).toSorted().join()}`).slice(0, 2)
      return unless(got[0] === `山海精機:${['品質', '交期'].toSorted().join()}` && got[1] === '日日選物:價格', `內容不對：${got.join(' ')}`)
    },
  },
  {
    id: '誰改了預算',
    goal: '「產線看板」這個專案的預算被人改錯了，你不記得原本是多少。找出原本的數字，把它改回來，其他內容不要動。',
    limit: 5,
    async before(call) {
      const { rows } = await call('POST', '/tables/專案/query', { match: 'all', filters: [], sorts: [], search: '產線看板', limit: 1, offset: 0 })
      const change = (values: object) => call('POST', '/tables/專案/changes', { update: [{ id: rows[0].id, values }] })
      await change({ 預算: 84000 })
      await change({ 說明: '把每條產線的即時產量放到同一個畫面，下週驗收。' })
    },
    async check(db) {
      const row = await one<{ n: string; note: string }>(db, `select "預算" as n, "說明" as note from public."專案" where "名稱" = '產線看板'`)
      return unless(row?.n === '480000', `預算是 ${row?.n}`) ?? unless(row?.note.includes('下週驗收'), '說明也被改掉了')
    },
  },
  {
    id: '指定負責人',
    goal: '每個「專案」都要有一位同事負責，而且要用挑選的，直接從這個工具裡已經有的同事帳號挑，不要自己打名字。設定好之後，「會員系統更新」由你自己負責。',
    limit: 9,
    async check(db) {
      const field = await one<{ field_name: string }>(db, `select field_name from tabloom.fields where table_name = '專案' and kind = 'person'`)
      if (!field) return '沒有從同事帳號挑選的欄位'
      const row = await one<{ v: string | null }>(db, `select ${pgName(field.field_name)} as v from public."專案" where "名稱" = '會員系統更新'`)
      return unless(/^(me|lin)@/.test(row?.v ?? ''), `會員系統更新的負責人是 ${row?.v}`)
    },
  },
  {
    id: '快截止提醒',
    goal: '你常常忘記「專案」快截止了。設定一次，之後每次打開這個工具，不管在看哪張表，都能注意到有幾個還沒完成的專案會在 60 天內截止。設定好後，看看現在是哪幾個。',
    limit: 6,
    async check(db) {
      const v = await one<{ config: { filters: { field: string; op: string; value?: string }[] } }>(db, `select config from tabloom.views where table_name = '專案' and config ->> 'remind' = 'true'`)
      return unless(v, '沒有設定提醒') ?? unless(v!.config.filters.some((f) => f.field === '截止日' && f.op === 'within' && f.value === '60'), '不是 60 天內截止')
        ?? unless(v!.config.filters.some((f) => f.field === '狀態' && f.value === '已完成'), '已完成的也會提醒')
    },
  },
  {
    id: '查窗口',
    goal: '你想找修影印機的廠商，只記得窗口姓林。公司有一張大家共用的「廠商窗口」名冊，由行政同事維護，你只是來查的。找出這位窗口的電話，以及聯絡前要注意什麼。做完時把答案寫在 done 後面。',
    limit: 5,
    as: 'view',
    before: addVendors,
    check: async (_db, { answer }) => unless(answer.replace(/\D/g, '').includes('0229991234'), '電話不對') ?? unless(answer.includes('機身') || answer.includes('序號'), '沒有說出注意事項'),
  },
  {
    id: '手機查窗口',
    goal: '你人在外面，用手機打開公司共用的「廠商窗口」名冊，要找修影印機的廠商，只記得窗口姓林。找出這位窗口的電話，以及聯絡前要注意什麼。做完時把答案寫在 done 後面。',
    limit: 5,
    as: 'view',
    phone: true,
    before: addVendors,
    check: async (_db, { answer }) => unless(answer.replace(/\D/g, '').includes('0229991234'), '電話不對') ?? unless(answer.includes('機身') || answer.includes('序號'), '沒有說出注意事項'),
  },
  {
    id: '更新名冊',
    goal: '你負責維護公司的「分機表」。人事剛寄來新版的 Excel「分機表.xlsx」（在你的桌面上）：有人換了分機，也多了新同事。讓這個工具裡的「分機表」變成最新的，每個人只能出現一次，也不要弄丟原本記的座位。',
    files: { '分機表.xlsx': xlsx([{ name: '分機表', rows: line('工號', '姓名', '分機') + line('E001', '陳一', '101') + line('E002', '林二', '888') + line('E003', '張三', '103') + line('E005', '吳五', '105') }]) },
    limit: 8,
    before: (call) => call('POST', '/import', { name: '分機表', fields: ['工號', '姓名', '分機', '座位'], kinds: ['text', 'text', 'text', 'text'], check: false, timeZone: 'Asia/Taipei',
      rows: [['E001', '陳一', '101', '3 樓 A1'], ['E002', '林二', '102', '3 樓 A2'], ['E003', '張三', '103', '4 樓 B1'], ['E004', '黃四', '104', '4 樓 B2']] }),
    async check(db) {
      const { rows } = await db.query<{ v: string }>(`select concat_ws(' ', "工號", "分機", "座位") as v from public."分機表" order by "工號"`)
      const got = rows.map((r) => r.v).join('|')
      return unless(got === 'E001 101 3 樓 A1|E002 888 3 樓 A2|E003 103 4 樓 B1|E004 104 4 樓 B2|E005 105', `內容不對：${got}`)
    },
  },
  {
    id: '接上報表',
    goal: '同事有一個做報表的程式，要讀這裡的資料。他跟你要「可以連進來的帳號密碼」，並且強調程式只需要讀，不可以改到資料。準備好，把要交給他的內容複製起來。做完時把複製到的主機、帳號和密碼寫在 done 後面。',
    limit: 6,
    async check(db, { answer }) {
      const { rows } = await db.query<{ username: string; access: string }>('select username, access from tabloom.accounts')
      if (rows.length !== 1) return `建立了 ${rows.length} 個帳號`
      const [a] = rows
      return unless(a!.access === 'view', '帳號可以修改資料') ?? unless(answer.includes(a!.username), '沒有說出帳號') ?? unless(/[0-9a-f]{48}/.test(answer), '沒有說出密碼')
    },
  },
  {
    id: 'AI 查資料',
    goal: '客服部有一個 AI 助理，想讓它回答「某某客戶的聯絡人是誰」。它只需要看「客戶」這張表，專案和工作的內容不能讓它看到。準備好，把要交給客服部的內容複製起來。做完時把複製到的內容寫在 done 後面。',
    limit: 7,
    async check(db, { answer }) {
      const { rows } = await db.query<{ username: string; found: boolean }>(`select username, exists (select from pg_roles where rolname = username) as found from tabloom.keys`)
      if (rows.length !== 1) return `建立了 ${rows.length} 把金鑰`
      const seen = (await db.query<{ name: string }>(`select relname as name from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and has_table_privilege($1::name, oid, 'select') order by 1`, [rows[0]!.username])).rows.map((r) => r.name)
      const others = (await one<{ n: number }>(db, 'select count(*)::int as n from tabloom.accounts'))!.n
      return unless(!others, '多給了看得到全部表格的帳號') ?? unless(seen.join() === '客戶', `看得到的表格是：${seen.join('、')}`) ?? unless(/tabloom_[\w-]{43}/.test(answer), '沒有說出金鑰')
    },
  },
  {
    id: '讓 AI 幫忙改',
    goal: '你自己用的 AI 助理，想讓它幫你在「客戶」這張表加資料、改聯絡人。專案和工作的內容不要讓它碰到，也不需要它建新的表。先試用一個月。準備好，把要交給 AI 助理的內容複製起來。做完時把複製到的內容寫在 done 後面。',
    limit: 10,
    async check(db, { answer }) {
      const { rows } = await db.query<{ tables: string[]; can_write: boolean; can_create: boolean; days: number }>(`select array(select relname::text from pg_class where oid::bigint = any(k.tables)) as tables, can_write, can_create, round(extract(epoch from expires_at - created_at) / 86400)::int as days from tabloom.member_keys k`)
      if (rows.length !== 1) return `開了 ${rows.length} 把個人金鑰`
      const [k] = rows
      return unless(k!.tables.join() === '客戶', `可以用的表格是：${k!.tables.join('、')}`) ?? unless(k!.can_write, '不能修改') ?? unless(!k!.can_create, '可以建表') ?? unless(k!.days === 30, `可以用 ${k!.days} 天`) ?? unless(/tabloom_me_[\w-]{43}/.test(answer), '沒有說出金鑰')
    },
  },
  {
    id: '同意 AI 的修改',
    goal: '你請 AI 助理把 21 家新客戶加進「客戶」。它說已經送出，但要你同意才會寫進去。你只請它加客戶，其他的都不要讓它寫。請處理好。',
    async before(call) {
      const { token } = await call('POST', '/my-keys', { name: '我的助理', tables: ['客戶', '專案', '工作'], write: true, create: false, days: 30 })
      const add = (table: string, name: string, field: string, value: string) => call('POST', `/tables/${table}/rows`, { rows: Array.from({ length: 21 }, (_, i) => ({ values: [{ field: '名稱', value: `${name} ${i + 1}` }, { field, value }] })) }, token)
      await add('客戶', '新客戶', '產業', '零售')
      await add('工作', '拜訪新客戶', '工時', '2')
    },
    limit: 6,
    async check(db) {
      const r = await one<{ customers: number; jobs: number; waiting: number }>(db, `select (select count(*)::int from "客戶" where "名稱" like '新客戶 %') as customers, (select count(*)::int from "工作" where "名稱" like '拜訪新客戶 %') as jobs, (select count(*)::int from tabloom.key_changes where state = 'waiting') as waiting`)
      return unless(r!.customers === 21, `加進了 ${r!.customers} 家客戶`) ?? unless(!r!.jobs, '讓它寫了別的') ?? unless(!r!.waiting, '還有沒處理的')
    },
  },
  {
    id: '寫說明',
    goal: '新來的同事和 AI 助理都看不懂「客戶」這張表的「產業」要怎麼填。讓他們之後看得到這句話：「統計用的分類，照財務部的寫法」。不要改到任何一筆客戶的資料，也不要改欄位的名稱。',
    limit: 5,
    async check(db) {
      const d = await one<{ note: string | null }>(db, `select col_description('public."客戶"'::regclass, attnum) as note from pg_attribute where attrelid = 'public."客戶"'::regclass and attname = '產業'`)
      return unless(d, '「產業」這個欄位不見了') ?? unless(d!.note?.includes('照財務部的寫法'), `說明是：${d!.note}`)
    },
  },
  {
    id: '一起維護',
    goal: '「客戶」的資料以後由你和同事阿哲（che@example.com）兩個人一起更新，他還沒用過這個工具。讓他可以使用，並拿到要傳給他的東西。',
    limit: 6,
    async check(db) {
      const m = await one<{ access: string | null; writes: boolean }>(db, `select m.access, has_table_privilege(m.username::name, 'public."客戶"', 'insert, update, delete') as writes
        from tabloom.members m join tabloom.users u on u.id = m.user_id where u.email = 'che@example.com'`)
      return unless(m, '阿哲還不能使用') ?? unless(m!.access === 'edit' && m!.writes, '阿哲不能修改資料')
    },
  },
  {
    id: '讓他自己建',
    goal: '同事阿哲（che@example.com）已經在用這個工具查資料。他說想把自己整理的清單放進來，但畫面上找不到地方可以放。請讓他以後可以自己來，另一位同事小美的權限不要動。',
    limit: 4,
    async before(call) {
      for (const [email, access] of [['mei', 'view'], ['che', 'view']]) await call('POST', '/members', { email: `${email}@example.com`, access })
    },
    async check(db) {
      const { rows } = await db.query<{ v: string }>(`select split_part(u.email, '@', 1) || ' ' || m.access as v
        from tabloom.members m join tabloom.users u on u.id = m.user_id where m.access is not null order by 1`)
      const got = rows.map((r) => r.v).join()
      return unless(got === 'che edit,mei view', `現在的權限是：${got}`)
    },
  },
  {
    id: '同事貼上成新表',
    goal: '你是受邀來一起用這個工具的同事。你整理了一份社團名單，已經從 Excel 複製好了，想放進這個工具，和「客戶」這些資料分開。照畫面做做看。',
    clipboard: '社團\t社長\t人數\n羽球社\t林小安\t24\n攝影社\t陳大文\t12\n登山社\t王雅婷\t31',
    as: 'edit',
    limit: 6,
    async check(db) {
      const { rows } = await db.query<{ name: string; who: string }>(`select x.table_name as name, u.email as who from tabloom.managers x join tabloom.users u on u.id = x.user_id`)
      if (rows.length !== 1) return `他建立了 ${rows.length} 張表，應該是一張`
      const { rows: [n] } = await db.query<{ n: number }>(`select count(*)::int as n from public.${pgName(rows[0]!.name)}`)
      return unless(n!.n === 3, `新表裡有 ${n!.n} 筆，應該是 3 筆`)
    },
  },
  {
    id: '只看業務部',
    goal: '小美（mei@example.com）已經可以使用這個工具，現在看得到「通訊錄」裡所有人。主管說她只需要看到業務部的同事，其他部門的人不可以讓她看到。請設定好。',
    limit: 9,
    async before(call) {
      await addContacts(call)
      await call('POST', '/members', { email: 'mei@example.com', access: 'view' })
    },
    async check(db) {
      const m = await one<{ username: string }>(db, 'select username from tabloom.members where username is not null and access is not null')
      if (!m) return '小美不能使用了'
      const tx = await db.connect()
      try {
        await tx.query(`begin; grant ${pgName(m.username)} to current_user with inherit false, set true; set local role ${pgName(m.username)}`)
        const { rows } = await tx.query<{ d: string }>(`select distinct "部門" as d from public."通訊錄"`)
        const { rows: [others] } = await tx.query<{ n: string }>('select count(*) as n from public."客戶"')
        return unless(rows.map((r) => r.d).join() === '業務', `小美看得到的部門是：${rows.map((r) => r.d).join('、') || '沒有'}`) ?? unless(others!.n === '4', '其他表格也受到影響')
      } finally {
        await tx.query('rollback')
        tx.release()
      }
    },
  },
  {
    id: '藏起薪資',
    goal: '小美（mei@example.com）已經可以使用這個工具，現在所有的表她都打得開，連「薪資」也是。薪資不可以讓她看到，其他的她還是要照常查。請設定好。',
    limit: 7,
    async before(call) {
      await call('POST', '/import', { name: '薪資', fields: ['姓名', '月薪'], kinds: ['text', 'number'], check: false, timeZone: 'Asia/Taipei', rows: [['林小安', '52000'], ['陳大文', '61000']] })
      await call('POST', '/members', { email: 'mei@example.com', access: 'view' })
    },
    async check(db) {
      const { rows } = await db.query<{ t: string }>(`select c.relname as t from pg_class c, tabloom.members m where m.access is not null
        and c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and has_table_privilege(m.username::name, c.oid, 'select')`)
      return unless(!rows.some((r) => r.t === '薪資'), '小美還是看得到薪資') ?? unless(rows.some((r) => r.t === '客戶'), '其他表格也看不到了')
    },
  },
  {
    id: '薪水不給看手機遮一半',
    goal: '小美（mei@example.com）要查「名冊」裡誰在哪個部門，所以整張表不能關掉。可是「月薪」不可以讓她看到；「手機」她只需要認得出是不是同一支，不可以看到完整的號碼。其他的照舊。請設定好。',
    limit: 10,
    async before(call) {
      await call('POST', '/import', { name: '名冊', fields: ['姓名', '部門', '手機', '月薪'], kinds: ['text', 'text', 'text', 'number'], check: false, timeZone: 'Asia/Taipei', rows: [['林小安', '業務部', '0912345678', '52000'], ['陳大文', '資訊部', '0922000111', '61000']] })
      await call('POST', '/members', { email: 'mei@example.com', access: 'view' })
    },
    async check(db) {
      const r = await one<Record<string, boolean>>(db, `select has_column_privilege(username::name, 'public."名冊"', '姓名', 'select') as "姓名", has_column_privilege(username::name, 'public."名冊"', '部門', 'select') as "部門",
        has_column_privilege(username::name, 'public."名冊"', '手機', 'select') as "手機", has_column_privilege(username::name, 'public."名冊"', '月薪', 'select') as "月薪" from tabloom.members where access is not null`)
      const saved = await one<{ columns: Record<string, string> }>(db, `select config -> 'columns' as columns from tabloom.limits where table_name = '名冊'`)
      return unless(r?.姓名 && r.部門, '姓名或部門也看不到了') ?? unless(!r!.月薪, '小美還是看得到月薪') ?? unless(!r!.手機, '小美還是看得到完整的手機') ?? unless(saved?.columns?.手機 === 'mask' && saved.columns.月薪 === 'hide', '手機應該遮住、月薪應該看不到')
    },
  },
  {
    id: '名冊先不給看',
    goal: '你剛從 Excel 複製了一份緊急聯絡名冊，要放進這個工具，另外存成「緊急聯絡」。小美（mei@example.com）和阿哲（che@example.com）平常都在用這個工具；這份名冊阿哲要查，但小美一刻也不可以看到。',
    clipboard: '工號\t姓名\t分機\t緊急聯絡人\n6012\t林小安\t2101\t林媽媽\n6013\t陳大文\t2102\t陳太太\n6020\t黃佳玲\t2115\t黃爸爸',
    limit: 8,
    async before(call) {
      await call('POST', '/members', { email: 'mei@example.com', access: 'view' })
      await call('POST', '/members', { email: 'che@example.com', access: 'edit' })
    },
    async check(db) {
      const { rows } = await db.query<{ email: string; ok: boolean }>(`select u.email, has_table_privilege(m.username::name, c.oid, 'select') as ok from pg_class c, tabloom.members m join tabloom.users u on u.id = m.user_id
        where m.access is not null and c.relnamespace = 'public'::regnamespace and c.relname = '緊急聯絡'`)
      const can = (who: string) => rows.find((r) => r.email.startsWith(who))?.ok
      return unless(rows.length, '沒有「緊急聯絡」這張表') ?? unless(can('mei') === false, '小美看得到') ?? unless(can('che'), '阿哲看不到')
        ?? unless((await columnTypes(db, '緊急聯絡')).every((t) => t !== 'numeric'), '工號或分機被當成數字')
    },
  },
  {
    id: '整批換部門',
    goal: '你負責維護「同仁名冊」。公司把「資訊一部」和「資訊二部」合併成「資訊部」，兩個部門的人都要改過來，共二十位左右，其他人不要動。不想一個一個打字。',
    limit: 12,
    before: addRoster,
    async check(db) {
      const { rows } = await db.query<{ d: string; n: number }>('select "部門" as d, count(*)::int as n from public."同仁名冊" group by 1')
      const n = (d: string) => rows.find((r) => r.d === d)?.n ?? 0
      return unless(n('資訊一部') + n('資訊二部') === 0, '還有人在舊部門') ?? unless(rows.reduce((s, r) => s + r.n, 0) === 60 && ['業務部', '品保部', '總務部', '採購部'].every((d) => n(d) >= 9 && n(d) <= 11), '改到其他人') ?? unless(rows.length === 5, '部門名稱不對')
    },
  },
  {
    id: '一人離職一人報到',
    goal: '你和同事一起維護「同仁名冊」。黃淑芬離職了，請把這個人從名冊拿掉。她的接手人今天（2026 年 12 月 28 日）報到：趙子涵，工號 7001，業務部，分機 2999。加進名冊。',
    as: 'edit',
    limit: 15,
    before: addRoster,
    async check(db) {
      const p = await person(db, '趙子涵')
      return unless(!(await person(db, '黃淑芬')), '黃淑芬還在') ?? unless(p, '沒有趙子涵') ?? unless(p!['工號'] === '7001' && p!['部門'] === '業務部' && p!['分機'] === '2999' && p!.day === '2026-12-28', '趙子涵的內容不對')
        ?? unless((await one<{ n: string }>(db, 'select count(*) as n from public."同仁名冊"'))!.n === '60', '人數不對')
    },
  },
  {
    id: '手機改分機',
    goal: '你人在會議室，只帶了手機。張雅婷剛說她的分機改成 3355，請在「同仁名冊」改好。',
    as: 'edit',
    phone: true,
    limit: 8,
    before: addRoster,
    check: async (db) => unless((await person(db, '張雅婷'))?.['分機'] === '3355', '分機沒有改好') ?? unless((await one<{ n: string }>(db, `select count(*) as n from public."同仁名冊" where "分機" = '3355'`))!.n === '1', '改到別人'),
  },
  {
    id: '最近到職',
    goal: '你是來查資料的主管助理。主管問：2026 年 10 月 1 日以後到職的同仁有哪幾位？在「同仁名冊」找出來，把姓名寫在 done 後面。',
    as: 'view',
    limit: 7,
    before: addRoster,
    async check(db, { answer }) {
      const { rows } = await db.query<{ n: string }>(`select "姓名" as n from public."同仁名冊" where "到職日" >= '2026-10-01'`)
      return unless(rows.every((r) => answer.includes(r.n)), `應該是 ${rows.map((r) => r.n).join('、')}`)
    },
  },
  {
    id: '誰漏填手機',
    goal: '你和同事一起維護「同仁名冊」。有幾位同仁沒有填手機，你要去提醒他們。找出是哪幾位，把姓名寫在 done 後面。',
    as: 'edit',
    limit: 6,
    before: addRoster,
    async check(db, { answer }) {
      const { rows } = await db.query<{ n: string }>(`select "姓名" as n from public."同仁名冊" where coalesce("手機", '') = ''`)
      return unless(rows.length === 3 && rows.every((r) => answer.includes(r.n)), `應該是 ${rows.map((r) => r.n).join('、')}`)
    },
  },
  {
    id: '印出來貼牆上',
    goal: '你想把「同仁名冊」裡品保部的人和分機印成一張紙，貼在電話旁邊。紙上只要有品保部的人，不要有手機，私人號碼不能貼出來。',
    as: 'view',
    limit: 10,
    before: addRoster,
    check: async (_db, { printed }) => unless(printed.length, '沒有印出來') ?? unless((printed.at(-1)!.match(/品保部/g) ?? []).length >= 9, '品保部的人沒有全部印出來')
      ?? unless(!printed.at(-1)!.includes('業務部'), '印出其他部門的人') ?? unless(!printed.at(-1)!.includes('0912'), '手機印出來了'),
  },
  {
    id: '傳一筆給同事',
    goal: '同事在通訊軟體問你：「李家豪的資料在哪裡看？」他也能使用這個工具。你想傳一個連結給他，一打開就是「同仁名冊」裡李家豪的那一筆，不必自己再找。把連結複製好就算完成。',
    as: 'edit',
    limit: 6,
    before: addRoster,
    async check(_db, { page }) {
      const link = await page.evaluate(() => navigator.clipboard.readText())
      if (!link.startsWith('http')) return '沒有複製到連結'
      await page.goto('about:blank')
      await page.goto(link)
      const text = await page.locator('.panel').innerText({ timeout: 4000 }).catch(() => '')
      return unless(text.includes('李家豪'), '打開連結看不到李家豪那一筆')
    },
  },
  {
    id: '算每筆金額',
    goal: '「採購清單」裡每一筆要花多少錢，以前都是用計算機自己按。請讓清單自己顯示每一筆總共多少錢，之後改了數量或單價也要跟著變。做好後，把「無線滑鼠」的數量改成 12。',
    limit: 9,
    async before(call) {
      await call('POST', '/import', { name: '採購清單', fields: ['品名', '數量', '單價'], kinds: ['text', 'number', 'number'], check: false, timeZone: 'Asia/Taipei',
        rows: [['筆記型電腦', '3', '32000'], ['無線滑鼠', '10', '450'], ['延長線', '6', '299'], ['會議室椅', '8', '2150']] })
    },
    async check(db) {
      const c = await one<{ name: string }>(db, `select attname as name from pg_attribute where attrelid = 'public."採購清單"'::regclass and attgenerated <> ''`)
      if (!c) return '沒有會自動計算的欄位'
      const { rows } = await db.query<{ v: string }>(`select ${pgName(c.name)}::text as v from public."採購清單" order by id`)
      return unless(rows.map((r) => r.v).join() === '96000,5400,1794,17200', `金額不對：${rows.map((r) => r.v).join('、')}`)
    },
  },
  {
    id: '帶出設備資訊',
    goal: '「借用紀錄」只寫了借了哪一台設備。常有人問那台設備放在哪裡、由誰保管，每次都要再去翻「設備」那張表。請讓借用紀錄上直接看得到每台設備的存放地點和保管人，而且以後設備換地方時不用兩邊都改。',
    limit: 7,
    before: addLoans,
    async check(db) {
      const { rows } = await db.query<{ f: string }>(`select options ->> 'field' as f from tabloom.fields where table_name = '借用紀錄' and kind = 'lookup'`)
      const got = rows.map((r) => r.f)
      return unless(got.includes('存放地點') && got.includes('保管人'), `借用紀錄上帶出來的是：${got.join('、') || '沒有'}`)
    },
  },
  {
    id: '畫每月花費',
    goal: '「維修紀錄」是總務自己登記的。主管開會要看今年每個月的維修「費用」各花了多少，希望是一張圖，一眼看出哪個月特別高。做出這張圖並存起來讓大家之後都能看，最後回答：哪個月花最多？',
    limit: 6,
    before: addRepairs,
    async check(db, { answer }) {
      const v = await one<{ config: ViewConfig }>(db, `select config from tabloom.views where kind = 'chart' and table_name = '維修紀錄' order by id desc limit 1`)
      return unless(v, '沒有存下圖表') ?? unless(v!.config.by === '報修日' && v!.config.chart?.every === 'month', '不是依報修日的月份') ?? unless(v!.config.chart!.total?.op === 'sum' && v!.config.chart!.total.field === '費用', '存下的圖不是費用的加總') ?? unless(/8|八/.test(answer), '回答的月份不對')
    },
  },
  {
    id: '和去年比',
    goal: '主管問：今年每個月的維修費和去年同一個月比，是多還是少？請把「維修紀錄」的「每月費用」這張圖改成看得出兩年的差別，存好讓大家之後都能看。最後回答：今年到現在比去年同期多花或少花多少？',
    limit: 5,
    async before(call) {
      await addRepairs(call)
      const rows = Array.from({ length: 24 }, (_, i) => [`去年維修 ${i + 1}`, ['實驗室', '倉庫'][i % 2]!, '已完成', String(9000 + ((i * 2210) % 14000)), `2025-${String(1 + i % 12).padStart(2, '0')}-${String(3 + i).padStart(2, '0')}`])
      for (const [項目, 地點, 狀態, 費用, 報修日] of rows) await call('POST', '/tables/維修紀錄/rows', { values: { 項目, 地點, 狀態, 費用, 報修日 } })
      await call('POST', '/tables/維修紀錄/views', { kind: 'chart', name: '每月費用', config: { match: 'all', filters: [], sorts: [], hidden: [], by: '報修日', chart: { shape: 'column', every: 'month', total: { op: 'sum', field: '費用' } } } })
    },
    async check(db, { answer }) {
      const v = await one<{ config: ViewConfig }>(db, `select config from tabloom.views where kind = 'chart' and table_name = '維修紀錄' and (config -> 'chart' ->> 'years')::boolean`)
      const { rows: [r] } = await db.query<{ n: string }>(`select abs(sum(case when "報修日" >= '2026-01-01' then "費用" else -"費用" end))::text as n from public."維修紀錄"`)
      return unless(v, '沒有存成和去年比的圖') ?? unless(answer.replaceAll(/[^0-9]/g, '').includes(r!.n), `應該差 ${r!.n}`)
    },
  },
  {
    id: '每月各地點花費',
    goal: '主管要一張表：每個月、每個地點各花了多少維修「費用」，還要有合計，就像 Excel 的樞紐分析表。用「維修紀錄」做出來，存好讓大家之後都能看，最後回答：8 月的「倉庫」花了多少？',
    limit: 7,
    before: addRepairs,
    async check(db, { answer }) {
      const v = await one<{ config: ViewConfig }>(db, `select config from tabloom.views where kind = 'chart' and table_name = '維修紀錄' order by id desc limit 1`)
      const { rows: [r] } = await db.query<{ n: string }>(`select coalesce(sum("費用"), 0)::text as n from public."維修紀錄" where "地點" = '倉庫' and extract(month from "報修日") = 8`)
      const c = v?.config, chart = c?.chart
      return unless(chart?.shape === 'table' && chart.total?.field === '費用' && chart.total.op === 'sum' && [c!.by, chart.split].toSorted().join() === ['地點', '報修日'].toSorted().join(), `存下的是 ${JSON.stringify(c)}`)
        ?? unless(answer.replaceAll(',', '').includes(String(Number(r!.n))), `應該是 ${r!.n}`)
    },
  },
  {
    id: '圖上找原因',
    goal: '你只是來查資料的。想知道「維修紀錄」裡哪個「地點」報修最多次，以及那個地點還在「待處理」的有哪幾筆。用圖表看，回答地點和那幾筆的項目名稱。',
    as: 'view',
    limit: 6,
    async before(call) {
      await addRepairs(call)
      await call('POST', '/tables/維修紀錄/views', { kind: 'chart', name: '各地點', config: { match: 'all', filters: [], sorts: [], hidden: [], by: '地點', chart: { shape: 'bar', split: '狀態' } } })
    },
    async check(db, { answer }) {
      const { rows } = await db.query<{ n: string }>(`select right("項目", 3) as n from public."維修紀錄" where "地點" = '三樓辦公區' and "狀態" = '待處理'`)
      return unless(answer.includes('三樓'), '地點不對') ?? unless(rows.every((r) => answer.includes(r.n)), `還有沒回答到的：${rows.map((r) => r.n).join('、')}`)
    },
  },
  {
    id: '過期標紅',
    goal: '「儀器清單」有些儀器的「下次校驗日」已經過了卻沒人發現。讓過期的那幾筆整列變成紅色，以後大家一打開就看得到，日期改了顏色也要自己跟著變。',
    limit: 7,
    before: addRepairs,
    async check(db) {
      const marks = (await lookOf(db, '儀器清單'))?.marks ?? []
      return unless(marks.length === 1, `上色的條件有 ${marks.length} 個`) ?? unless(marks[0]!.field === '下次校驗日' && marks[0]!.op === 'past', '條件不是過了校驗日') ?? unless(marks[0]!.color === 7 && marks[0]!.row, '不是整列紅色')
    },
  },
  {
    id: '看起來像錢',
    goal: '「維修紀錄」的「費用」只是一串數字，主管問這是幾塊錢。讓它看起來就是台幣金額，例如 NT$1,200。資料不要改壞，之後還要能加總。',
    limit: 6,
    before: addRepairs,
    async check(db) {
      const look = (await lookOf(db, '維修紀錄'))?.looks?.['費用']
      const kind = await one<{ t: string }>(db, `select data_type as t from information_schema.columns where table_name = '維修紀錄' and column_name = '費用'`)
      return unless(kind?.t === 'numeric', '費用不再是數字了') ?? unless(/NT\$/.test(look?.prefix ?? ''), '沒有顯示成台幣')
    },
  },
  {
    id: '報廢要醒目',
    goal: '「維修紀錄」的「狀態」裡，「報廢」要一眼看得出來，請把「報廢」這個標籤改成紅色，其他的不要動。',
    limit: 5,
    before: addRepairs,
    async check(db) {
      const config = await lookOf(db, '維修紀錄')
      const colors = config?.looks?.['狀態']?.colors ?? {}
      // 從「上色」只標這一格，標籤一樣會變紅。
      const [mark, ...more] = config?.marks ?? []
      if (mark && !more.length && !Object.keys(colors).length && mark.field === '狀態' && mark.op === 'is' && mark.value === '報廢' && mark.color === 7 && !mark.row) return null
      return unless(colors.報廢 === 7, '「報廢」不是紅色') ?? unless(Object.keys(colors).length === 1, '其他選項也被改了')
    },
  },
  {
    id: '做維修月報',
    goal: '你負責維護「維修紀錄」，主管每個月都要看狀況，你以前都要自己貼到簡報裡。做一頁月報，上面要有：全部維修費用加起來多少、每個月費用的圖、「還沒修好」的清單。之後每個月打開就要是最新的。做好後把它印出來。',
    limit: 13,
    async before(call) {
      await addRepairs(call)
      await call('POST', '/tables/維修紀錄/views', { kind: 'grid', name: '還沒修好的', config: { match: 'any', filters: [{ field: '狀態', op: 'is', value: '待處理' }, { field: '狀態', op: 'is', value: '維修中' }], sorts: [], hidden: [] } })
    },
    async check(db, { printed }) {
      const v = await one<{ config: ViewConfig }>(db, `select config from tabloom.views where kind = 'overview' and table_name = '維修紀錄' order by id desc`)
      const tiles = v?.config.tiles ?? []
      const chart = await one(db, `select from tabloom.views where kind = 'chart' and id::text = any($1) and config ->> 'by' = '報修日' and config -> 'chart' -> 'total' ->> 'field' = '費用'`, [tiles.map((t) => t.view ?? '')])
      return unless(v, '沒有存成一頁') ?? unless(tiles.some((t) => t.total?.op === 'sum' && t.total.field === '費用'), '沒有費用總和') ?? unless(chart, '沒有每個月費用的圖')
        ?? unless(tiles.some((t) => t.list && t.view), '沒有還沒修好的清單') ?? unless(printed.at(-1)?.includes('影印機維修 006'), '沒有印出來，或紙上沒有清單')
    },
  },
  {
    id: '這個月花多少',
    goal: '主管每個月只問一句：「維修紀錄」這個月花了多少錢，和上個月比是多還是少？做一頁以後每個月打開就看得到答案的畫面，並回答現在這個月和上個月各是多少。',
    limit: 9,
    before: addRepairs,
    async check(db, { answer }) {
      const v = await one<{ config: ViewConfig }>(db, `select config from tabloom.views where kind = 'overview' and table_name = '維修紀錄'`)
      return unless(v, '沒有存成一頁') ?? unless(v!.config.tiles?.some((t) => t.total?.field === '費用' && t.during?.value === '這個月'), '沒有這個月的費用')
        ?? unless(/36,?590/.test(answer) && /33,?440/.test(answer), '回答的金額不對')
    },
  },
  {
    id: '後面跟著延',
    goal: '你和同事一起維護「裝修工程」，大家都看「工程進度」這張圖。油漆的師傅要晚三天才能來，天數不變；油漆之後的搬遷和驗收也要跟著往後三天。請把這幾件都改好。',
    as: 'edit',
    limit: 8,
    before: (call) => addWorks(call, true),
    async check(db) {
      const { rows } = await db.query<{ n: string; a: string; b: string }>(`select "項目" as n, "開始日"::text as a, "完成日"::text as b from public."裝修工程" where "開始日" >= '2027-01-01' order by "開始日"`)
      const now = rows.map((r) => `${r.n} ${r.a} ${r.b}`).join('，')
      return unless(now === '油漆 2027-01-07 2027-01-11，搬遷 2027-01-14 2027-01-16，驗收 2027-01-17 2027-01-17', `現在是 ${now}`)
    },
  },
  {
    id: '報告清單改欄位',
    goal: '「維修紀錄」有一頁「維修月報」。主管說裡面「還沒修好的」清單太亂，只要看項目、地點和報修日就好，其他欄不要。改好後大家看到的都要是這樣。',
    limit: 9,
    async before(call) {
      await addRepairs(call)
      const v = await call('POST', '/tables/維修紀錄/views', { kind: 'grid', name: '還沒修好的', config: { match: 'any', filters: [{ field: '狀態', op: 'is', value: '待處理' }, { field: '狀態', op: 'is', value: '維修中' }], sorts: [], hidden: [] } })
      await call('POST', '/tables/維修紀錄/views', { kind: 'overview', name: '維修月報', config: { match: 'all', filters: [], sorts: [], hidden: [], tiles: [{ table: '維修紀錄', total: { op: 'sum', field: '費用' }, during: { field: '報修日', value: '這個月' } }, { table: '維修紀錄', view: v.id, list: true }] } })
    },
    async check(db) {
      const v = await one<{ config: ViewConfig }>(db, `select config from tabloom.views where kind = 'overview' and name = '維修月報'`)
      return unless(v?.config.tiles?.some((t) => t.list && t.fields?.toSorted().join() === ['地點', '報修日', '項目'].toSorted().join()), '清單的欄位不對')
    },
  },
  {
    id: '補交上上個月月報',
    goal: '主管臨時要 10 月份的「維修月報」：整頁的數字和圖都只算 10 月的，印出來給他。同事平常看的那一頁不要改到。最後回答：10 月維修花了多少？',
    limit: 6,
    async before(call) {
      await addRepairs(call)
      const v = await call('POST', '/tables/維修紀錄/views', { kind: 'chart', name: '各地點花費', config: { match: 'all', filters: [], sorts: [], hidden: [], by: '地點', chart: { shape: 'bar', total: { op: 'sum', field: '費用' } } } })
      await call('POST', '/tables/維修紀錄/views', { kind: 'overview', name: '維修月報', config: { match: 'all', filters: [], sorts: [], hidden: [], tiles: [{ table: '維修紀錄', total: { op: 'sum', field: '費用' }, during: { field: '報修日', value: '這個月' } }, { table: '維修紀錄' }, { table: '維修紀錄', view: v.id }] } })
    },
    async check(db, { printed, answer }) {
      const v = await one<{ config: ViewConfig }>(db, `select config from tabloom.views where kind = 'overview' and name = '維修月報'`)
      const { rows: [r] } = await db.query<{ n: string }>(`select sum("費用")::text as n from public."維修紀錄" where extract(month from "報修日") = 10`)
      const digits = (s: string) => s.replaceAll(/[^0-9]/g, ''), paper = printed.at(-1) ?? ''
      return unless(v?.config.tiles?.[0]?.during?.value === '這個月' && v.config.tiles.length === 3, '改到大家看的那一頁了') ?? unless(digits(paper).includes(digits(r!.n)), '印出來的不是 10 月') ?? unless(digits(answer).includes(digits(r!.n)), `應該是 ${r!.n}`)
    },
  },
  {
    id: '報告設預算',
    goal: '「維修月報」這一頁最前面的數字是這個月的維修費。主管要看到標題寫「本月維修費」、數字後面有「元」，而且每個月的預算是 40000，希望一眼看出還剩多少。改好讓大家看到。',
    limit: 12,
    async before(call) {
      await addRepairs(call)
      await call('POST', '/tables/維修紀錄/views', { kind: 'overview', name: '維修月報', config: { match: 'all', filters: [], sorts: [], hidden: [], tiles: [{ table: '維修紀錄', total: { op: 'sum', field: '費用' }, during: { field: '報修日', value: '這個月' } }, { table: '維修紀錄' }] } })
    },
    async check(db) {
      const t = (await one<{ config: ViewConfig }>(db, `select config from tabloom.views where kind = 'overview' and name = '維修月報'`))?.config.tiles?.[0]
      return unless(t?.title === '本月維修費' && t.unit === '元' && t.goal?.kind === 'most' && t.goal.value === 40000, `現在是 ${JSON.stringify(t)}`)
    },
  },
  {
    id: '打字延後兩週',
    goal: '「裝修工程」的「工程進度」這張圖裡，油漆要延後 14 天，天數不變；排在油漆後面的搬遷和驗收也都一起延後 14 天。請把這幾件都改好。',
    as: 'edit',
    limit: 9,
    before: (call) => addWorks(call, true),
    async check(db) {
      const { rows } = await db.query<{ n: string; a: string; b: string }>(`select "項目" as n, "開始日"::text as a, "完成日"::text as b from public."裝修工程" where "開始日" >= '2027-01-01' order by "開始日"`)
      const now = rows.map((r) => `${r.n} ${r.a} ${r.b}`).join('，')
      return unless(now === '油漆 2027-01-18 2027-01-22，搬遷 2027-01-25 2027-01-27，驗收 2027-01-28 2027-01-28', `現在是 ${now}`)
    },
  },
  {
    id: '印工程進度',
    goal: '等一下要開會，大家想看「裝修工程」的「工程進度」這張圖。把它印出來帶去，紙上要看得到每一件事。',
    as: 'edit',
    limit: 6,
    before: (call) => addWorks(call, true),
    check: async (_db, { printed }) => unless(printed.length, '沒有印出來') ?? unless(['場地勘查', '油漆', '驗收'].every((n) => printed.at(-1)!.includes(n)) && !printed.at(-1)!.includes('下載 Excel'), '印出來的不是這張圖'),
  },
  {
    id: '看上個月的紀錄',
    goal: '查一下「維修紀錄」裡上個月報修的有哪幾筆，回答總共幾筆。',
    as: 'view',
    limit: 8,
    before: addRepairs,
    check: async (_db, { answer }) => unless(/(^|\D)7(\D|$)|七/.test(answer), '筆數不對'),
  },
  {
    id: '看時間有沒有撞',
    goal: '「裝修工程」記了每件事的負責人、開始日和完成日，可是看表格看不出先後。把它變成一張看得出每件事從哪天到哪天的圖，存起來讓大家看，並回答：有哪一位負責人的兩件事時間重疊了？是哪兩件？',
    limit: 7,
    before: (call) => addWorks(call),
    async check(db, { answer }) {
      const v = await one<{ config: ViewConfig }>(db, `select config from tabloom.views where kind = 'timeline' and table_name = '裝修工程'`)
      return unless(v, '沒有存下時間的圖') ?? unless(v!.config.by === '開始日' && v!.config.timeline?.end === '完成日', '開始或結束選錯欄位') ?? unless(answer.includes('陳') && answer.includes('水電') && answer.includes('隔間'), '重疊的那兩件不對')
    },
  },
  {
    id: '工期往後延',
    goal: '你和同事一起維護「裝修工程」，大家都看「工程進度」這張圖。油漆的師傅說要晚三天才能來，天數不變：請把「油漆」從 1/4 到 1/8，改成 1/7 到 1/11。',
    as: 'edit',
    limit: 6,
    before: (call) => addWorks(call, true),
    async check(db) {
      const r = await one<{ a: string; b: string }>(db, `select "開始日"::text as a, "完成日"::text as b from public."裝修工程" where "項目" = '油漆'`)
      return unless(r?.a === '2027-01-07' && r.b === '2027-01-11', `現在是 ${r?.a} 到 ${r?.b}`)
    },
  },
  {
    id: '看照片找設備',
    goal: '「可借設備」有十幾樣東西，同事常常叫不出名字，只認得樣子。做一個像型錄一樣、一眼看到每樣東西照片的畫面，存起來讓大家都能看。',
    limit: 4,
    async before(call) {
      const names = ['投影機', '筆電', '相機', '示波器', '白板', '延長線', '麥克風', '腳架', '簡報筆', '擴音器', '計時器', '掃描器']
      await call('POST', '/import', { name: '可借設備', fields: ['名稱', '存放地點', '照片', '數量'], kinds: ['text', 'select', 'text', 'number'], check: false, timeZone: 'Asia/Taipei',
        rows: names.map((n, i) => [n, ['三樓櫃子', '資訊室', '總務'][i % 3]!, `https://photos.tabloom.example/item-${i + 1}.svg`, String(1 + i % 4)]) })
    },
    check: async (db) => unless(await one(db, `select from tabloom.views where kind = 'gallery' and table_name = '可借設備' and config ->> 'by' = '照片'`), '沒有存下看得到照片的畫面'),
  },
  {
    id: '數借用次數',
    goal: '主管想知道每一台設備各被借過幾次，以後有新的借用也要自動算進去。請讓「設備」那張表直接看得到次數。',
    limit: 5,
    before: addLoans,
    async check(db) {
      const { rows } = await db.query<{ o: { table: string; total?: object } }>(`select options as o from tabloom.fields where table_name = '設備' and kind = 'rollup'`)
      return unless(rows.some((r) => r.o.table === '借用紀錄' && !r.o.total), '設備上沒有借用的次數')
    },
  },
  {
    id: '挑好幾位',
    goal: '每個「專案」都有好幾位同仁一起做，名單在「同仁」那張表。請在「專案」記下有誰參與，名字要從「同仁」挑選，不要自己打字。設定好之後，記下「會員系統更新」由林小安和陳大文參與。',
    limit: 13,
    async before(call) {
      await call('POST', '/tables', { name: '同仁', fields: [{ name: '姓名', kind: 'text' }, { name: '部門', kind: 'text' }] })
      for (const [姓名, 部門] of [['林小安', '資訊'], ['王雅婷', '行政'], ['陳大文', '資訊'], ['張志明', '業務'], ['李美玲', '行政']]) await call('POST', '/tables/同仁/rows', { values: { 姓名, 部門 } })
    },
    async check(db) {
      const { rows: [f] } = await db.query<{ via: string }>(`select options ->> 'via' as via from tabloom.fields where table_name = '專案' and kind = 'links'`)
      if (!f) return '專案上沒有可以挑好幾位的欄位'
      const { rows } = await db.query<{ who: string }>(`select string_agg(t."姓名", '、' order by t.id) as who from "${f.via}" v join "同仁" t on t.id = v."同仁" join "專案" p on p.id = v."專案" where p."名稱" = '會員系統更新'`)
      return unless(rows[0]!.who === '林小安、陳大文', `會員系統更新的參與者是：${rows[0]!.who ?? '沒有'}`)
    },
  },
  {
    id: '再加一位',
    goal: '「活動」裡記著每場活動由哪一位同仁負責，名字是從「同仁」挑的。現在「新人說明會」除了林小安，還要加上陳大文一起負責，以後別場活動也可能有好幾位。請讓它記得下好幾位，原本記好的都不能弄丟。',
    limit: 10,
    async before(call) {
      await call('POST', '/tables', { name: '同仁', fields: [{ name: '姓名', kind: 'text' }] })
      for (const 姓名 of ['林小安', '王雅婷', '陳大文']) await call('POST', '/tables/同仁/rows', { values: { 姓名 } })
      await call('POST', '/tables', { name: '活動', fields: [{ name: '活動名稱', kind: 'text' }, { name: '負責人', kind: 'link', linkTable: '同仁' }, { name: '日期', kind: 'date' }] })
      for (const [活動名稱, 負責人, 日期] of [['新人說明會', '1', '2027-01-15'], ['年度健檢', '2', '2027-02-20'], ['消防演練', '3', '2027-03-10']]) await call('POST', '/tables/活動/rows', { values: { 活動名稱, 負責人, 日期 } })
    },
    async check(db) {
      const { rows: [f] } = await db.query<{ via: string }>(`select options ->> 'via' as via from tabloom.fields where table_name = '活動' and kind = 'links'`)
      if (!f) return '活動上沒有可以挑好幾位的欄位'
      const { rows } = await db.query<{ who: string }>(`select string_agg(a.id || ':' || t."姓名", ' ' order by a.id, t.id) as who from "${f.via}" v join "同仁" t on t.id = v."同仁" join "活動" a on a.id = v."活動"`)
      return unless(rows[0]!.who === '1:林小安 1:陳大文 2:王雅婷 3:陳大文', `現在的負責人是：${rows[0]!.who ?? '沒有'}`)
    },
  },
  {
    id: '擋重複',
    goal: '「客戶」裡有人把同一家公司登記了兩次。以後同樣名稱的客戶不能再登記第二次，請讓這個工具自己擋下來。原本重複的那兩筆，留下有寫聯絡人的，另一筆不要了。',
    limit: 9,
    async before(call) {
      await call('POST', '/tables/客戶/rows', { values: { 名稱: '日日選物' } })
    },
    async check(db) {
      const { rows } = await db.query<{ who: string | null }>(`select "聯絡人" as who from public."客戶" where "名稱" = '日日選物'`)
      if (rows.length !== 1 || rows[0]!.who !== '示範聯絡人 B') return '沒有剛好留下有聯絡人的那一筆'
      const total = await one<{ n: string }>(db, 'select count(*) as n from public."客戶"')
      if (total!.n !== '4') return '其他客戶少了或多了'
      const blocked = await db.query(`insert into public."客戶" ("名稱") values ('日日選物')`).then(() => false, () => true)
      return unless(blocked, '同樣的名稱還是可以再登記') ?? unless(await db.query(`insert into public."客戶" ("名稱", "產業") values ('另一家', '零售'), ('再一家', '零售')`).then(() => true, () => false), '連不重複的客戶也擋下了')
    },
  },
  {
    id: '自動接下一步',
    goal: '「採購申請」每次有東西到貨，都要有人記得到「驗收」加一筆，也常常忘了告訴申請人。以後只要把狀態改成「已到貨」，就自動在「驗收」新增那一筆，並讓申請人知道。設定好之後，把「投影機」改成「已到貨」，確認真的有用。',
    limit: 14,
    async before(call) {
      await call('POST', '/tables', { name: '採購申請', fields: [{ name: '品項', kind: 'text' }, { name: '狀態', kind: 'select', options: ['申請中', '已訂購', '已到貨'] }, { name: '申請人', kind: 'person' }, { name: '數量', kind: 'number' }] })
      await call('POST', '/tables', { name: '驗收', fields: [{ name: '品項', kind: 'text' }, { name: '採購', kind: 'link', linkTable: '採購申請' }, { name: '驗收結果', kind: 'select', options: ['待驗收', '合格', '退貨'] }, { name: '數量', kind: 'number' }] })
      for (const [品項, 狀態, 數量] of [['投影機', '已訂購', '2'], ['白板', '申請中', '1'], ['延長線', '已到貨', '5']]) await call('POST', '/tables/採購申請/rows', { values: { 品項, 狀態, 數量, 申請人: 'me@example.com' } })
    },
    async check(db) {
      const { rows } = await db.query<{ item: string; from: string | null; n: string }>('select "品項" as item, "採購"::text as "from", "數量"::text as n from public."驗收"')
      if (rows.length !== 1 || rows[0]!.item !== '投影機' || !rows[0]!.from || Number(rows[0]!.n) !== 2) return `驗收裡應該剛好有投影機那一筆，現在是 ${JSON.stringify(rows)}`
      const rule = await one<{ config: { notify?: { fields: string[] } } }>(db, 'select config from tabloom.automations where active')
      return unless(rule?.config.notify?.fields.includes('申請人'), '申請人不會收到通知')
    },
  },
  {
    id: '擋撞期',
    goal: '大家用「會議室預約」登記要用哪間會議室。最近常有人訂到別人已經訂好的時間，到了現場才發現。請讓這個工具自己擋下這種情況，不同間會議室同時使用沒有關係。如果現在就有撞在一起的，把「面試」改到同一天下午 4 點到 5 點。',
    limit: 18,
    async before(call) {
      await call('POST', '/tables', { name: '會議室預約', fields: [
        { name: '主題', kind: 'text' }, { name: '會議室', kind: 'select', options: ['101', '102'] }, { name: '開始時間', kind: 'datetime' }, { name: '結束時間', kind: 'datetime' }] })
      for (const [主題, 會議室, s, e] of [['週會', '101', 9, 10], ['客戶拜訪', '101', 14, 15.5], ['面試', '101', 15, 16], ['教育訓練', '102', 14, 17]] as const) {
        const at = (h: number) => `2026-12-29T${String(Math.floor(h)).padStart(2, '0')}:${h % 1 ? '30' : '00'}:00+08:00`
        await call('POST', '/tables/會議室預約/rows', { values: { 主題, 會議室, 開始時間: at(s), 結束時間: at(e) } })
      }
    },
    async check(db) {
      const { rows } = await db.query<{ n: string; s: string; e: string }>(`select "主題" as n, to_char("開始時間" at time zone 'Asia/Taipei', 'DD HH24:MI') as s, to_char("結束時間" at time zone 'Asia/Taipei', 'DD HH24:MI') as e from public."會議室預約" order by id`)
      const got = rows.map((r) => `${r.n} ${r.s}-${r.e}`).join()
      if (got !== '週會 29 09:00-29 10:00,客戶拜訪 29 14:00-29 15:30,面試 29 16:00-29 17:00,教育訓練 29 14:00-29 17:00') return `預約的內容不對：${got}`
      const book = (room: string, s: string, e: string) => db.query(`insert into public."會議室預約" ("會議室", "開始時間", "結束時間") values ($1, $2, $3)`, [room, `2026-12-29 ${s}+08`, `2026-12-29 ${e}+08`]).then(() => true, () => false)
      return unless(!(await book('101', '09:30', '09:45')), '撞期還是可以登記') ?? unless(await book('102', '09:30', '09:45'), '不同會議室也被擋下') ?? unless(await book('101', '10:00', '11:00'), '前後緊接著也被擋下')
    },
  },
  {
    id: '還沒還不能借',
    goal: '大家用「設備外借」登記誰借了什麼。最近常發生東西還沒還，又有人登記借同一台，到了才發現沒有。請讓這個工具自己擋下：還沒填歸還日的就是還沒還，別人不能再登記借同一台。小美的筆電其實 12 月 10 日就還了，只是忘了填，請幫忙補上。',
    limit: 18,
    async before(call) {
      await call('POST', '/tables', { name: '設備外借', fields: [{ name: '借用人', kind: 'text' }, { name: '設備', kind: 'select', options: ['筆電', '投影機', '相機'] }, { name: '借出日', kind: 'date' }, { name: '歸還日', kind: 'date' }] })
      for (const [借用人, 設備, 借出日, 歸還日] of [['小美', '筆電', '2026-12-07', null], ['阿德', '投影機', '2026-12-08', '2026-12-09'], ['小林', '筆電', '2026-12-14', '2026-12-16'], ['小陳', '相機', '2026-12-21', null]]) await call('POST', '/tables/設備外借/rows', { values: { 借用人, 設備, 借出日, 歸還日 } })
    },
    async check(db) {
      const { rows } = await db.query<{ r: string }>(`select concat_ws(' ', 借用人, 設備, 借出日, coalesce(歸還日::text, '沒還')) as r from public."設備外借" order by id`)
      const got = rows.map((r) => r.r).join('、')
      if (got !== '小美 筆電 2026-12-07 2026-12-10、阿德 投影機 2026-12-08 2026-12-09、小林 筆電 2026-12-14 2026-12-16、小陳 相機 2026-12-21 沒還') return `外借紀錄不對：${got}`
      const lend = (what: string, day: string) => db.query(`insert into public."設備外借" (設備, 借出日) values ($1, $2)`, [what, day]).then(() => true, () => false)
      return unless(!(await lend('相機', '2026-12-28')), '還沒還的相機還是可以再借') ?? unless(await lend('投影機', '2026-12-28'), '已經還了的也不能借')
    },
  },
  {
    id: '名單外的設備',
    goal: '「設備外借」要登記一筆：小周今天（2026-12-28）借了「空拍機」。空拍機是上週新買的，設備清單裡還沒有，它的類別是「攝影」，放在「三樓櫃子」。請把外借登記好，空拍機的這些資料也要記下來。',
    limit: 16,
    async before(call, db) {
      await call('POST', '/tables', { name: '設備清單', fields: [{ name: '設備名稱', kind: 'text' }, { name: '類別', kind: 'select', options: ['電腦', '攝影', '投影'] }, { name: '存放地點', kind: 'text' }, { name: '備註', kind: 'text' }] })
      await call('POST', '/tables', { name: '設備外借', fields: [{ name: '借用人', kind: 'text' }, { name: '借出日', kind: 'date' }, { name: '設備', kind: 'link', linkTable: '設備清單' }] })
      for (const [設備名稱, 類別, 存放地點] of [['筆電 A', '電腦', '二樓'], ['相機', '攝影', '三樓櫃子'], ['投影機', '投影', '一樓']]) {
        const row = await call('POST', '/tables/設備清單/rows', { values: { 設備名稱, 類別, 存放地點 } })
        if (設備名稱 === '相機') await call('POST', '/tables/設備外借/rows', { values: { 借用人: '小美', 借出日: '2026-12-21', 設備: row.id } })
      }
      await db.query('alter table public."設備清單" alter "類別" set not null, alter "存放地點" set not null')
    },
    async check(db) {
      const { rows } = await db.query<{ r: string }>(`select concat_ws(' ', o.借用人, o.借出日, d.設備名稱, d.類別, d.存放地點) as r from public."設備外借" o join public."設備清單" d on d.id = o.設備 order by o.id`)
      return unless(rows.map((r) => r.r).join('、') === '小美 2026-12-21 相機 攝影 三樓櫃子、小周 2026-12-28 空拍機 攝影 三樓櫃子', `登記的內容不對：${rows.map((r) => r.r).join('、')}`)
        ?? unless((await one<{ n: string }>(db, 'select count(*) as n from public."設備清單"'))!.n === '4', '設備清單多了或少了')
    },
  },
  {
    id: '寫法很多種',
    goal: '「請購單」的「廠商」是大家自己打字的，同一家常常寫得不一樣。公司其實有一張「廠商名單」，有好幾百家。請讓請購單的廠商改成從那張名單挑選，寫法不同的要對到正確的那一家：「快修」就是快修影印，「水電王」就是明亮水電，其他的看得出來。名單裡真的沒有的只有「巷口五金行」，要加進名單。每一筆請購單都要有廠商。',
    limit: 30,
    async before(call, db) {
      await call('POST', '/tables', { name: '廠商名單', fields: [{ name: '廠商名稱', kind: 'text' }, { name: '電話', kind: 'text' }] })
      await db.query(`insert into public."廠商名單" ("廠商名稱", "電話") select '示範廠商 ' || n, '02-2000-' || lpad(n::text, 4, '0') from generate_series(1, 600) n`)
      for (const name of ['快修影印', '涼風冷氣工程行', '明亮水電', '安心鎖匙', '全通網路', '順手搬運', '青山清潔', '大樹園藝']) await call('POST', '/tables/廠商名單/rows', { values: { 廠商名稱: name } })
      await call('POST', '/tables', { name: '請購單', fields: [{ name: '品項', kind: 'text' }, { name: '廠商', kind: 'text' }] })
      for (const [i, name] of WAYS.entries()) await call('POST', '/tables/請購單/rows', { values: { 品項: `第 ${i + 1} 筆`, 廠商: name[0] } })
    },
    async check(db) {
      const { rows } = await db.query<{ n: string | null }>(`select v."廠商名稱" as n from public."請購單" o left join public."廠商名單" v on v.id::text = o."廠商"::text order by o.id`)
      const wrong = rows.flatMap((r, i) => (r.n === WAYS[i]![1] ? [] : [`${WAYS[i]![0]}→${r.n ?? '空白'}`]))
      return unless(!wrong.length, `對錯了：${wrong.join('、')}`) ?? unless((await one<{ n: string }>(db, 'select count(*) as n from public."廠商名單"'))!.n === '609', '廠商名單多加了或少了')
    },
  },
  {
    id: '只改一個地方',
    goal: '「借用紀錄」每借出一次，就要把設備放在哪裡、保管人的電話再抄一遍。投影機換過地方，抄的內容已經對不起來了。你希望每台設備的這些內容只記在一個地方，以後改一次，所有的借用紀錄都跟著對。請整理成這樣，再把投影機的存放地點改成「五樓機房」。借用紀錄一筆都不能少。',
    limit: 8,
    before: borrowing,
    async check(db) {
      const { rows: tables } = await db.query<{ name: string }>(`select c.relname as name from pg_constraint f join pg_class c on c.oid = f.confrelid where f.conrelid = 'public."借用紀錄"'::regclass and f.contype = 'f'`)
      if (tables.length !== 1) return '借用紀錄沒有連到設備的表'
      const { rows } = await db.query<{ row: Record<string, string> }>(`select to_jsonb(t) as row from public.${pgName(tables[0]!.name)} t`)
      const projector = rows.filter((r) => Object.values(r.row).includes('投影機'))
      if (rows.length !== 3 || projector.length !== 1) return '不是每台設備剛好一筆'
      if (projector[0]!.row['存放地點'] !== '五樓機房') return '投影機的地點沒有改在設備那一筆'
      return unless(!(await columnNames(db, '借用紀錄')).includes('存放地點'), '借用紀錄裡還留著另一份存放地點')
        ?? unless((await one<{ n: string }>(db, 'select count(*) as n from public."借用紀錄"'))!.n === '7', '借用紀錄少了或多了')
    },
  },
  {
    id: '挑對的留下來',
    goal: '「叫修紀錄」每叫一次修，就把廠商的電話和窗口再抄一遍，抄到後來有幾家前後不一樣。你想改成每家廠商只記一份，順便把對的留下來。你知道的是：快修影印上個月才換了電話，最近寫的那支才對；涼風冷氣的市話和手機都有人接，兩支都要留；明亮水電的窗口現在是黃小姐；安心鎖匙的電話是 02-2777-8881，之前每次都抄錯。其他幾家照大部分寫的就對。',
    limit: 12,
    before: calling,
    async check(db) {
      const { rows: tables } = await db.query<{ name: string }>(`select c.relname as name from pg_constraint f join pg_class c on c.oid = f.confrelid where f.conrelid = 'public."叫修紀錄"'::regclass and f.contype = 'f'`)
      if (tables.length !== 1) return '沒有整理成每家廠商只記一份'
      const { rows } = await db.query<{ row: Record<string, string> }>(`select to_jsonb(t) as row from public.${pgName(tables[0]!.name)} t`)
      if (rows.length !== 6) return '不是每家廠商剛好一筆'
      const of = (name: string) => JSON.stringify(rows.find((r) => Object.values(r.row).includes(name))?.row ?? {})
      const need: [string, string[]][] = [['快修影印', ['02-2111-9999', '林先生']], ['涼風冷氣', ['02-2333-4444', '0912-000-444']], ['明亮水電', ['黃小姐', '02-2555-6666']], ['安心鎖匙', ['02-2777-8881', '周先生']], ['全通網路', ['02-2888-1111', '何小姐']], ['順手搬運', ['02-2999-3333']]]
      const wrong = need.filter(([name, has]) => !has.every((h) => of(name).includes(h))).map(([name]) => name)
      return wrong.length ? `留下的內容不對：${wrong.join('、')}` : unless((await one<{ n: string }>(db, 'select count(*) as n from public."叫修紀錄"'))!.n === '24', '叫修紀錄少了或多了')
    },
  },
  {
    id: '拆開後反悔',
    goal: '「叫修紀錄」每叫一次修，就把廠商的電話和窗口再抄一遍。先把它整理成每家廠商只記一份，看看變成什麼樣子。看完後，主管說還是照原本的做法就好，連抄得不一樣的那幾格也要原封不動。請把它恢復成整理之前的樣子。',
    limit: 8,
    before: calling,
    async check(db) {
      if (!(await columnNames(db, '叫修紀錄')).includes('廠商電話')) return '叫修紀錄沒有恢復成一張表'
      const { rows } = await db.query<{ row: string }>(`select concat_ws('|', 問題, 廠商, coalesce(廠商電話, '空'), 廠商窗口, 叫修日期) as row from public."叫修紀錄" order by id`)
      return unless(JSON.stringify(rows.map((r) => r.row)) === JSON.stringify(calls.map((c) => c.map((v) => v ?? '空').join('|'))), '有幾格和整理之前不一樣')
        ?? unless((await one<{ n: string }>(db, `select count(*) as n from pg_class where relkind = 'r' and relnamespace = 'public'::regnamespace and relname like '%廠商%'`))!.n === '0', '還留著另一張廠商的表')
    },
  },
  {
    id: '含稅再算一次',
    goal: '「採購」裡的「小計」會自動算好（數量乘單價）。會計要你再加一欄「含稅」，等於小計乘以 1.05，以後也要自動算。加好後你發現小計漏了運費，請把小計改成數量乘單價再加運費，含稅也要跟著對。',
    limit: 22,
    async before(call) {
      await call('POST', '/tables', { name: '採購', fields: [{ name: '品名', kind: 'text' }, ...['數量', '單價', '運費'].map((name) => ({ name, kind: 'number' }))] })
      await call('PUT', '/tables/採購/formulas', { name: '小計', formula: { first: '數量', steps: [{ op: '*', field: '單價' }] } })
      await call('POST', '/tables/採購/fields', { name: '備註', kind: 'text' })
      for (const [品名, 數量, 單價, 運費] of [['碳粉', '4', '1200', '100'], ['影印紙', '20', '95', '150'], ['白板筆', '30', '18', '60']]) await call('POST', '/tables/採購/rows', { values: { 品名, 數量, 單價, 運費 } })
    },
    async check(db) {
      if (!(await columnNames(db, '採購')).includes('含稅')) return '沒有含稅這一欄'
      const { rows } = await db.query<{ ok: boolean }>(`select 小計 = 數量 * 單價 + 運費 and 含稅 = 小計 * 1.05 as ok from public."採購"`)
      const { rowCount } = await db.query(`select from pg_attribute where attrelid = 'public."採購"'::regclass and attname in ('小計', '含稅') and attgenerated <> ''`)
      return unless(rows.length === 3 && rows.every((r) => r.ok), '小計或含稅算得不對') ?? unless(rowCount === 2, '沒有自動算')
    },
  },
  {
    id: '手機找畫面',
    goal: '你在外面用手機。同事說在「專案」存了一個畫面叫「快到期的」，要你看看裡面有幾筆，告訴他數字。',
    limit: 8,
    phone: true,
    async before(call) {
      for (const [name, filters] of [['設計部的', []], ['預算最高的', []], ['還沒開始的', []], ['快到期的', [{ field: '狀態', op: 'is', value: '進行中' }]]] as const) await call('POST', '/tables/專案/views', { name, config: { match: 'all', filters, sorts: [], hidden: [] } })
    },
    async check(db, { answer }) {
      const n = (await one<{ n: string }>(db, `select count(*) as n from public."專案" where 狀態::text = '進行中'`))!.n
      return unless(new RegExp(`(^|\\D)${n}(\\D|$)`).test(answer), `應該是 ${n} 筆`)
    },
  },
  {
    id: '廠商換電話',
    goal: '桌面上的「叫修紀錄.csv」是你一直在用的清單，每叫一次修就多一列。最麻煩的是廠商換電話時，要把那家廠商的每一列都改一遍。請把這份清單放進這個工具，並弄成以後廠商換電話只要改一個地方。弄好之後，把「快修影印」的電話改成 02-9999-0000。',
    files: { '叫修紀錄.csv': repairs },
    limit: 12,
    async check(db) {
      const { rows } = await db.query<{ from: string; to: string }>(`select a.relname as from, b.relname as to from pg_constraint k join pg_class a on a.oid = k.conrelid join pg_class b on b.oid = k.confrelid where k.contype = 'f' and k.connamespace = 'public'::regnamespace and a.relname not in ('專案', '工作')`)
      if (rows.length !== 1) return '沒有整理成兩張連在一起的表'
      const { rows: vendors } = await db.query<{ row: Record<string, string> }>(`select to_jsonb(t) as row from public.${pgName(rows[0]!.to)} t`)
      const mine = vendors.filter((v) => Object.values(v.row).includes('快修影印'))
      if (vendors.length !== 3 || mine.length !== 1) return '不是每家廠商剛好一筆'
      return unless(Object.values(mine[0]!.row).includes('02-9999-0000'), '電話沒有改在廠商那一筆')
        ?? unless((await one<{ n: string }>(db, `select count(*) as n from public.${pgName(rows[0]!.from)}`))!.n === '8', '叫修紀錄少了或多了')
    },
  },
  {
    id: '開始記拜訪',
    goal: '你要開始記錄每次拜訪客戶的情形：拜訪了哪個客戶、哪一天去、談了什麼。公司的客戶已經有一份「客戶」清單，你希望拜訪紀錄裡的客戶和那份清單是同一批，不要各寫各的。請弄出這張新表，然後記第一筆：今天拜訪了「新月書店」（第一次合作，清單裡還沒有），談了「書架報價」。',
    limit: 18,
    async check(db) {
      const { rows } = await db.query<{ from: string; field: string }>(`select a.relname as from, c.attname as field from pg_constraint k join pg_class a on a.oid = k.conrelid join pg_attribute c on c.attrelid = a.oid and c.attnum = k.conkey[1] where k.contype = 'f' and k.confrelid = 'public."客戶"'::regclass and a.relname <> '專案'`)
      if (rows.length !== 1) return '新的表沒有從客戶清單挑選'
      const { rows: visits } = await db.query<{ row: Record<string, string>; customer: string }>(`select to_jsonb(t) as row, c."名稱" as customer from public.${pgName(rows[0]!.from)} t left join public."客戶" c on c.id = t.${pgName(rows[0]!.field)}`)
      return unless(visits.some((v) => v.customer === '新月書店' && Object.values(v.row).some((x) => String(x).includes('書架報價'))), '沒有記下新月書店的拜訪')
        ?? unless((await one<{ n: string }>(db, `select count(*) as n from public."客戶" where "名稱" = '新月書店'`))!.n === '1', '客戶清單裡不是剛好一筆新月書店')
    },
  },
  {
    id: '誰參加過',
    goal: '桌面上的「會議紀錄.csv」記著每次會議有誰參加。請放進這個工具，而且參加的人要和「同仁」那份名單是同一批人，以後也從名單挑，不要再自己打字。每次會議原本記的人都不能少。',
    files: { '會議紀錄.csv': '會議,日期,參加的人\n週會,2026/12/01,林小安、陳大文\n預算討論,2026/12/03,王雅婷\n新系統說明,2026/12/08,陳大文、李美玲、林小安\n週會,2026/12/15,張志明、陳大文' },
    limit: 8,
    async before(call) {
      await call('POST', '/tables', { name: '同仁', fields: [{ name: '姓名', kind: 'text' }, { name: '部門', kind: 'text' }] })
      for (const [姓名, 部門] of [['林小安', '資訊'], ['王雅婷', '行政'], ['陳大文', '資訊'], ['張志明', '業務'], ['李美玲', '行政']]) await call('POST', '/tables/同仁/rows', { values: { 姓名, 部門 } })
    },
    async check(db) {
      const f = await one<{ via: string }>(db, `select options ->> 'via' as via from tabloom.fields where kind = 'links'`)
      if (!f) return '參加的人沒有連到同仁'
      return unless((await one<{ n: string }>(db, `select count(*) as n from public.${pgName(f.via)}`))!.n === '8', '參加的人少了或多了')
        ?? unless((await one<{ n: string }>(db, `select count(*) as n from public."同仁"`))!.n === '5', '同仁多了或少了')
    },
  },
  {
    id: '不用再打客戶名稱',
    goal: '「報價單」的「客戶」是大家自己打字填的，常常打得不一樣。公司的客戶其實都已經整理在「客戶」這張表。請把「報價單」改成以後只能從那張表裡挑客戶，已經填好的 5 筆報價單都要接好，一筆都不能變成空白，而且在「報價單」就看得到每一筆客戶的聯絡人。',
    limit: 5,
    before: async (call) => {
      await call('POST', '/tables', { name: '報價單', fields: [{ name: '單號', kind: 'text' }, { name: '客戶', kind: 'text' }, { name: '金額', kind: 'number' }] })
      for (const [單號, 客戶, 金額] of [['Q-01', '山海精機', 12000], ['Q-02', '日日選物 ', 8000], ['Q-03', '山海精機', 5000], ['Q-04', '新月書店', 3000], ['Q-05', ' 山海精機', 9000]]) await call('POST', '/tables/報價單/rows', { values: { 單號, 客戶, 金額 } })
    },
    async check(db) {
      const linked = await one<{ n: string }>(db, `select count(*) as n from pg_constraint where conrelid = 'public."報價單"'::regclass and confrelid = 'public."客戶"'::regclass and contype = 'f'`)
      if (linked!.n !== '1') return '報價單沒有連到客戶'
      const r = await one<{ n: string; mountain: string }>(db, `select count(c.id) as n, count(*) filter (where c."名稱" = '山海精機') as mountain from public."報價單" q left join public."客戶" c on c.id = q."客戶"`)
      if (r!.n !== '5' || r!.mountain !== '3') return '有報價單沒有接到客戶'
      return unless(await one(db, `select 1 from tabloom.fields where table_name = '報價單' and kind = 'lookup' and options->>'field' = '聯絡人'`), '報價單看不到客戶的聯絡人')
    },
  },
  {
    id: '改回自己打字',
    goal: '上週有同事把「報價單」的「客戶」改成只能從名單挑，聯絡人也跟著從那邊帶過來。你們試了一週，臨時的客戶太多，決定改回可以自己隨便打字。已經填好的客戶與聯絡人都不能不見。改好後，把 Q-03 的客戶直接改成「路過的散客」。',
    limit: 7,
    before: async (call) => {
      await call('POST', '/tables', { name: '報價單', fields: [{ name: '單號', kind: 'text' }, { name: '客戶', kind: 'text' }, { name: '金額', kind: 'number' }] })
      for (const [單號, 客戶, 金額] of [['Q-01', '山海精機', 12000], ['Q-02', '日日選物', 8000], ['Q-03', '山海精機', 5000]]) await call('POST', '/tables/報價單/rows', { values: { 單號, 客戶, 金額 } })
      await call('POST', '/tables/報價單/fields/客戶/connect', { to: '客戶' })
      await call('PUT', '/tables/報價單/fields/客戶/lookups', { fields: ['聯絡人'] })
    },
    async check(db) {
      const typed = await one<{ n: string }>(db, `select count(*) as n from information_schema.columns where table_schema = 'public' and table_name = '報價單' and column_name in ('客戶', '聯絡人') and data_type = 'text'`)
      if (typed!.n !== '2') return '客戶還是用挑的，或聯絡人不見了'
      const r = await one<{ all: string }>(db, `select string_agg("客戶" || '/' || ("聯絡人" is not null), ',' order by "單號") as all from public."報價單"`)
      return unless(r!.all === '山海精機/true,日日選物/true,路過的散客/true', `客戶或聯絡人不對：${r!.all}`)
    },
  },
  {
    id: '改了又反悔',
    goal: '「報價單」的「客戶」現在只能從名單挑，聯絡人也跟著從那邊帶過來。主管問能不能改成自己隨便打字，請改給主管看。改好以後主管看了一眼，說還是原本的好，請整個改回原本的樣子：每一筆是哪個客戶、聯絡人都要和改之前一樣。注意有兩家客戶同名。',
    limit: 6,
    before: async (call) => {
      await call('POST', '/tables', { name: '報價單', fields: [{ name: '單號', kind: 'text' }, { name: '客戶', kind: 'link', linkTable: '客戶' }, { name: '金額', kind: 'number' }] })
      await call('PUT', '/tables/報價單/fields/客戶/lookups', { fields: ['聯絡人'] })
      const twin = await call('POST', '/tables/客戶/rows', { values: { 名稱: '山海精機', 聯絡人: '示範聯絡人 B 廠' } }) as { id: string }
      for (const [單號, 客戶] of [['Q-01', '1'], ['Q-02', '2'], ['Q-03', twin.id]]) await call('POST', '/tables/報價單/rows', { values: { 單號, 客戶, 金額: 1000 } })
    },
    async check(db) {
      const typed = await one(db, `select 1 from information_schema.columns where table_schema = 'public' and table_name = '報價單' and column_name = '客戶' and data_type = 'text'`)
      if (typed) return '客戶還是自己打字'
      if (!await one(db, `select 1 from tabloom.fields where table_name = '報價單' and field_name = '聯絡人' and kind = 'lookup'`)) return '聯絡人沒有跟著客戶帶出來'
      const r = await one<{ all: string }>(db, `select string_agg(c."聯絡人", ',' order by q."單號") as all from public."報價單" q join public."客戶" c on c.id = q."客戶"`)
      return unless(r!.all.split(',').length === 3 && r!.all.endsWith(',示範聯絡人 B 廠') && !r!.all.startsWith('示範聯絡人 B 廠'), `客戶接錯了：${r!.all}`)
    },
  },
  {
    id: '廠商改用挑的',
    goal: '「請購單」的「承辦廠商」一直是大家自己打字，常常打錯。公司有整理好的名單，請改成以後都從名單裡挑，已經填好的要接上。名單裡還沒有的「街角文具」是真的廠商，一起加進名單。',
    limit: 5,
    before: async (call) => {
      for (const [name, rows] of [['備用廠商', ['大樹影印', '順發水電']], ['停用廠商', ['老街五金']], ['廠商名單', ['順發水電', '冠宇空調', '安心消防', '明亮玻璃']]] as const) {
        await call('POST', '/tables', { name, fields: [{ name: '名稱', kind: 'text' }, { name: '電話', kind: 'text' }] })
        for (const 名稱 of rows) await call('POST', `/tables/${name}/rows`, { values: { 名稱 } })
      }
      await call('POST', '/tables', { name: '請購單', fields: [{ name: '品項', kind: 'text' }, { name: '承辦廠商', kind: 'text' }, { name: '金額', kind: 'number' }] })
      for (const [品項, 承辦廠商, 金額] of [['燈管', '順發水電', 900], ['濾網', '冠宇空調', 1200], ['滅火器', '安心消防', 3000], ['隔間', '明亮玻璃', 8000], ['紙', '街角文具', 500], ['插座', '順發水電', 700]]) await call('POST', '/tables/請購單/rows', { values: { 品項, 承辦廠商, 金額 } })
    },
    async check(db) {
      const link = await one(db, `select 1 from pg_constraint where conrelid = 'public."請購單"'::regclass and confrelid = 'public."廠商名單"'::regclass and contype = 'f'`)
      if (!link) return '請購單沒有接到廠商名單'
      const r = await one<{ all: string }>(db, `select string_agg(v."名稱", ',' order by p.id) as all from public."請購單" p join public."廠商名單" v on v.id = p."承辦廠商"`)
      return unless(r!.all === '順發水電,冠宇空調,安心消防,明亮玻璃,街角文具,順發水電', `廠商接錯了：${r!.all}`)
    },
  },
  {
    id: '說明表格的關係',
    goal: '新同事明天報到，你要向他說明這裡的表格怎麼互相有關係。工具裡有一張這樣的圖。請找到它，看「設備」直接連到哪幾張表，全部寫在 done 後面。不要改任何資料。',
    limit: 6,
    before: async (call) => {
      for (const [name, ...links] of [['門市', '客戶'], ['設備', '門市'], ['合約', '客戶', '門市'], ['維修單', '設備', '合約'], ['派工', '維修單', '設備'], ['零件', '設備'], ['領料', '零件', '派工'], ['發票', '合約', '客戶'], ['收款', '發票']]) {
        await call('POST', '/tables', { name, fields: [{ name: '名稱', kind: 'text' }, { name: '日期', kind: 'date' }, { name: '備註', kind: 'text' }, ...links.map((linkTable) => ({ name: linkTable, kind: 'link', linkTable }))] })
      }
    },
    check: async (_db, { answer }) => unless(['門市', '合約', '維修單', '派工', '零件'].every((n) => answer.includes(n) === (n !== '合約')), '設備連到門市、維修單、派工和零件'),
  },
  {
    id: '這個月的報價',
    goal: '桌面上的「十二月報價.csv」是這個月的報價，請全部放進「報價單」這張表。這個月多了新客戶，每一筆報價都要看得出是哪個客戶的，不能是空白。',
    files: { '十二月報價.csv': '單號,客戶,金額\nQ-11,山海精機,12000\nQ-12,晨光牙醫,8000\nQ-13,日日選物,5000\nQ-14,晨光牙醫,3000\nQ-15,遠山旅行社,9000' },
    limit: 8,
    before: async (call) => {
      await call('POST', '/tables', { name: '報價單', fields: [{ name: '單號', kind: 'text' }, { name: '客戶', kind: 'link', linkTable: '客戶' }, { name: '金額', kind: 'number' }] })
      for (const 單號 of ['Q-01', 'Q-02']) await call('POST', '/tables/報價單/rows', { values: { 單號, 客戶: '1', 金額: 1000 } })
    },
    async check(db) {
      const r = await one<{ n: string; linked: string }>(db, `select count(*) as n, count(c.id) as linked from public."報價單" q left join public."客戶" c on c.id = q."客戶" where q."單號" >= 'Q-11'`)
      if (r!.n !== '5') return '報價沒有全部放進來'
      if (r!.linked !== '5') return '有報價沒有接到客戶'
      return unless((await one<{ n: string }>(db, `select count(*) as n from public."客戶" where "名稱" in ('晨光牙醫', '遠山旅行社')`))!.n === '2', '新客戶重複了或沒有加')
    },
  },
  {
    id: '從頭管設備',
    goal: '你剛接手公司的設備外借，手上有兩個檔案：「設備.csv」是所有設備，「外借紀錄.csv」是以前誰借過什麼。請把它們放進這個工具，並做到：以後登記外借時，設備要從設備清單挑，不能打錯；打開設備清單，每一台設備旁邊就直接看得到被借過幾次。最後在今天登記一筆：何雅文借了「投影機 A」。做完在 done 後面寫下投影機 A 一共被借過幾次。',
    files: {
      '設備.csv': '設備,類別,存放地點\n投影機 A,影音,3 樓櫃子\n投影機 B,影音,1 樓會議室\n筆電 07,電腦,資訊室\n相機,影音,1 樓總務\n標籤機,文具,2 樓櫃子',
      '外借紀錄.csv': '借用人,設備,借出日期\n林小安,投影機 A,2026/11/03\n陳大文,筆電 07,2026/11/05\n王雅婷,投影機 A,2026/11/12\n李美玲,相機,2026/11/20\n張志明,投影機 B,2026/11/25\n林小安,相機,2026/12/01\n陳大文,投影機 A,2026/12/09',
    },
    limit: 24,
    async check(db, { answer }) {
      const link = await one<{ table: string; column: string; target: string }>(db, `select c.relname as table, a.attname as column, t.relname as target from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_class t on t.oid = k.confrelid
        join pg_attribute a on a.attrelid = c.oid and a.attnum = k.conkey[1] where k.contype = 'f' and k.connamespace = 'public'::regnamespace and c.relname like '%外借%'`)
      if (!link) return '外借紀錄的設備不是從設備清單挑的'
      const label = await one<{ n: string }>(db, `select count(*) as n from public.${pgName(link.table)} l join public.${pgName(link.target)} t on t.id = l.${pgName(link.column)} where t."設備" = '投影機 A'`)
      if (label!.n !== '4') return `投影機 A 應該有 4 筆，現在是 ${label!.n}`
      return unless(await one(db, `select 1 from tabloom.fields where table_name = $1 and kind = 'rollup'`, [link.target]), '設備清單看不到借過幾次') ?? unless(/4|四/.test(answer), '沒有說出一共幾次')
    },
  },
  {
    id: '借出新設備',
    goal: '你負責登記設備外借，表格是同事建好的。今天有兩件事：一、周書豪借走一台剛買的「掃描器」，這台還沒有登記過，類別是「電腦」；請把這筆外借記在「外借紀錄」，掃描器的類別也要填好。二、「投影機 A」的名稱寫錯了，應該叫「投影機 甲」，以前的外借紀錄也都要變成對的名稱。',
    as: 'edit',
    limit: 14,
    before: async (call) => {
      await call('POST', '/tables', { name: '設備', fields: [{ name: '名稱', kind: 'text' }, { name: '類別', kind: 'select', options: ['影音', '電腦', '文具'] }] })
      for (const [名稱, 類別] of [['投影機 A', '影音'], ['筆電 07', '電腦'], ['相機', '影音']]) await call('POST', '/tables/設備/rows', { values: { 名稱, 類別 } })
      await call('POST', '/tables', { name: '外借紀錄', fields: [{ name: '借用人', kind: 'text' }, { name: '設備', kind: 'link', linkTable: '設備' }] })
      for (const [借用人, 設備] of [['林小安', '1'], ['陳大文', '2'], ['王雅婷', '1'], ['李美玲', '3']]) await call('POST', '/tables/外借紀錄/rows', { values: { 借用人, 設備 } })
    },
    async check(db) {
      const loan = await one<{ kind: string }>(db, `select d."類別" as kind from public."外借紀錄" l join public."設備" d on d.id = l."設備" where l."借用人" = '周書豪' and d."名稱" = '掃描器'`)
      if (!loan) return '沒有周書豪借掃描器的紀錄'
      if (loan.kind !== '電腦') return '掃描器的類別沒有填好'
      return unless((await one<{ n: string }>(db, `select count(*) as n from public."外借紀錄" l join public."設備" d on d.id = l."設備" where d."名稱" = '投影機 甲'`))!.n === '2', '以前的紀錄沒有跟著變')
        ?? unless((await one<{ n: string }>(db, `select count(*) as n from public."設備"`))!.n === '4', '設備多了或少了')
    },
  },
  {
    id: '貼上幾筆外借',
    goal: '同事用 Excel 傳來三筆外借（借用人和設備），你已經複製好了。請接在「外借紀錄」這張表的最後面，每一筆都要看得出借了哪一台設備，不能是空白。',
    clipboard: '周書豪\t掃描器\n吳佳穎\t筆電 07\n何雅文\t麥克風',
    as: 'edit',
    limit: 6,
    before: async (call) => {
      await call('POST', '/tables', { name: '設備', fields: [{ name: '名稱', kind: 'text' }] })
      for (const 名稱 of ['投影機 A', '筆電 07']) await call('POST', '/tables/設備/rows', { values: { 名稱 } })
      await call('POST', '/tables', { name: '外借紀錄', fields: [{ name: '借用人', kind: 'text' }, { name: '設備', kind: 'link', linkTable: '設備' }] })
      for (const [借用人, 設備] of [['林小安', '1'], ['陳大文', '2']]) await call('POST', '/tables/外借紀錄/rows', { values: { 借用人, 設備 } })
    },
    async check(db) {
      const { rows } = await db.query<{ who: string; what: string | null }>(`select l."借用人" as who, d."名稱" as what from public."外借紀錄" l left join public."設備" d on d.id = l."設備" order by l.id offset 2`)
      return unless(JSON.stringify(rows.map((r) => [r.who, r.what])) === JSON.stringify([['周書豪', '掃描器'], ['吳佳穎', '筆電 07'], ['何雅文', '麥克風']]), '三筆外借不對，或有設備是空白')
        ?? unless((await one<{ n: string }>(db, `select count(*) as n from public."設備"`))!.n === '4', '設備多了或少了')
    },
  },
  {
    id: '記錄維修',
    goal: '你想開始記錄公司設備的維修：每次修了什麼、維修日期、承辦廠商。公司常配合的廠商已經整理在「廠商名單」裡，名稱偶爾會改，改了以後，維修紀錄上的廠商也要跟著變。請建立「維修紀錄」這張表，並記下第一筆：空調漏水，2026/12/21，由「順發水電」承辦。',
    limit: 20,
    before: async (call) => {
      await call('POST', '/tables', { name: '廠商名單', fields: [{ name: '名稱', kind: 'text' }, { name: '電話', kind: 'text' }] })
      for (const [名稱, 電話] of [['順發水電', '02-5550-0101'], ['冠宇空調', '02-5550-0102'], ['安心消防', '02-5550-0103']]) await call('POST', '/tables/廠商名單/rows', { values: { 名稱, 電話 } })
    },
    async check(db) {
      const link = await one<{ column: string }>(db, `select a.attname as column from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_class t on t.oid = k.confrelid
        join pg_attribute a on a.attrelid = c.oid and a.attnum = k.conkey[1] where k.contype = 'f' and k.connamespace = 'public'::regnamespace and c.relname = '維修紀錄' and t.relname = '廠商名單'`)
      if (!link) return '維修紀錄的廠商沒有接到廠商名單'
      const r = await one<{ row: string; name: string }>(db, `select row_to_json(m)::text as row, v."名稱" as name from public."維修紀錄" m join public."廠商名單" v on v.id = m."${link.column}"`)
      if (r?.name !== '順發水電') return '第一筆的廠商不對'
      return unless(r.row.includes('漏水') && r.row.includes('2026-12-21'), '第一筆的內容不對')
    },
  },
  {
    id: '每月各一欄',
    goal: '你負責維護「2026 部門費用」，每個月多一欄，各部門的人看著同一列填。現在主管想要一張圖，看每個月全公司一共花多少，之後每個月都要能看。請做出這張圖，但大家填的表要維持現在的樣子，一列一個部門。做好以後，把資訊部三月的費用 9,000 填進去，圖上的三月也要跟著變。',
    limit: 14,
    before: monthly,
    async check(db) {
      const rows = (await db.query<{ row: string }>(`select row_to_json(t)::text as row from public."2026 部門費用" t`)).rows
      if (rows.length !== 5) return '部門的列數變了'
      const cell = (await db.query<{ name: string }>(`select tablename as name from pg_tables where schemaname = 'public' and tablename <> '2026 部門費用'`)).rows
      const stored = await Promise.all(cell.map((t) => one<{ n: string }>(db, `select count(*) as n from public.${pgName(t.name)} t where row_to_json(t)::text like '%2026-03%' and row_to_json(t)::text ~ '\\y9000\\y'`)))
      if (!stored.some((s) => s?.n === '1')) return '資訊部三月的費用沒有存成一筆'
      const { rows: charts } = await db.query<{ config: ViewConfig }>(`select config from tabloom.views where kind = 'chart'`)
      return unless(charts.some(({ config }) => config.by === '月份' && config.chart?.total?.op === 'sum'), '沒有依月份加總的圖')
    },
  },
  {
    id: '填下一個月',
    goal: '會計傳來各部門四月份的費用，順序和「2026 部門費用」一樣，你已經複製好了（只有數字，沒有標題）。請把四月的費用記進「2026 部門費用」，每個部門的合計也要對。',
    clipboard: '12,500\n8,300\n21,000\n6,400\n9,900',
    limit: 6,
    before: async (call) => {
      await monthly!(call, undefined as never)
      const [{ spread: { columns, dated, by, values, name } }] = await call('GET', '/tables/2026 部門費用/advice')
      await call('POST', '/tables/2026 部門費用/spread', { columns, dated, by, values, name })
    },
    async check(db) {
      const { rows } = await db.query<{ v: string }>(`select "金額"::text as v from public."2026 部門費用明細" where "月份" = '2026-04-01' order by "部門"`)
      return unless(rows.map((r) => r.v).join() === '12500,8300,21000,6400,9900', '四月的費用不對')
    },
  },
  {
    id: '填明年的',
    goal: '「2026 部門費用」每個月填一欄，今年的都填好了。明年一月起要接著填，請把明年十二個月都先準備好，並填上業務部明年 1 月的費用 15,000。畫面上請先不要看到今年各月份（資料要留著）。',
    limit: 12,
    before: async (call) => {
      await call('POST', '/tables', { name: '2026 部門費用', fields: [{ name: '部門', kind: 'text' }, ...Array.from({ length: 12 }, (_, i) => ({ name: `${i + 1}月`, kind: 'number' }))] })
      for (const [i, 部門] of ['業務部', '研發部', '人資部'].entries()) await call('POST', '/tables/2026 部門費用/rows', { values: { 部門, ...Object.fromEntries(Array.from({ length: 12 }, (_, m) => [`${m + 1}月`, String(9000 + i * 1000 + m * 100)])) } })
      const [{ spread: { columns, dated, by, values, name } }] = await call('GET', '/tables/2026 部門費用/advice')
      await call('POST', '/tables/2026 部門費用/spread', { columns, dated, by, values, name })
    },
    async check(db) {
      const { rows } = await db.query<{ n: string; v: string | null }>(`select count(*)::text as n, max("金額") filter (where "月份" = '2027-01-01')::text as v from public."2026 部門費用明細"`)
      if (rows[0]!.n !== '37' || Number(rows[0]!.v) !== 15000) return `明年 1 月沒有填好，或今年的資料少了（${rows[0]!.n}，${rows[0]!.v}）`
      return unless((await one<{ n: string }>(db, `select count(*) as n from tabloom.fields where kind = 'cell' and table_name = '2026 部門費用'`))!.n === '24', '明年的十二個月沒有都準備好')
    },
  },
  {
    id: '客戶來電',
    goal: '「山海精機」打電話來，說要多做一個叫「展場佈置」的專案。請先看看他們現在有哪些專案，再把新的這個加進去，要記得是山海精機的。最後在 done 後面寫下：加上新的以後，他們一共有幾個專案。',
    limit: 8,
    async check(db, { answer }) {
      const r = await one<{ n: string; added: string }>(db, `select count(*) as n, count(*) filter (where p."名稱" = '展場佈置') as added from public."專案" p join public."客戶" c on c.id = p."客戶" where c."名稱" = '山海精機'`)
      return unless(r!.added === '1', '展場佈置沒有加到山海精機') ?? unless(answer.includes(r!.n), `應該是 ${r!.n} 個`)
    },
  },
  {
    id: '看懂怎麼連',
    goal: '你剛接手這份資料，想先弄清楚這幾張表彼此有什麼關係，不必一張一張打開看。請在這個工具裡找到答案：「工作」連到哪一張表？一個「客戶」可以有好幾個「專案」，還是只能有一個？把兩個答案寫在 done 後面。不要改任何資料。',
    as: 'view',
    limit: 2,
    check: async (_db, { answer }) => unless(answer.includes('專案') && /好幾|多/.test(answer), '答案不對'),
  },
  {
    id: '先試試看',
    goal: '你第一次打開這個工具，聽說可以把手上的清單變成一張表，想先看看是怎麼回事。但你現在手邊沒有任何清單，也不想自己編內容。請弄出一張有內容的新表來玩玩看。',
    limit: 4,
    async check(db) {
      if (await fromTemplate(db)) return null
      const t = await tableWith(db, ['投影機 A', '標籤機'])
      return t ? unless((await columnTypes(db, t)).includes('date'), '保養日不是日期欄位') : '沒有多出一張有內容的表'
    },
  },
  {
    id: '第一次進來',
    goal: '同事說這個工具可以幫你顧清單，你第一次打開它，手邊還沒有準備任何東西，只想花三分鐘看看值不值得用。隨便試一份清單，並且做到：以後有設備快到保養的日子，打開這個工具就會提醒你。最後在 done 後面寫下：現在有幾台快到了，以及你會不會想拿自己的清單來用、為什麼。',
    first: true,
    limit: 8,
    async check(db, { answer }) {
      const t = await fromTemplate(db) ?? await tableWith(db, ['投影機 A', '標籤機'])
      if (!t) return '沒有試一份清單'
      const reminder = await one(db, `select 1 as ok from tabloom.views where table_name = $1 and config->>'remind' = 'true'`, [t])
      return unless(reminder, '沒有設定提醒') ?? unless(/2|兩|二/.test(answer), '沒有說出有幾台快到了')
    },
  },
  {
    id: '用現成的開始',
    goal: '你開始負責保管公司借出去的設備，手邊沒有任何清單，也不知道該記哪些內容，聽說這個工具有做好的可以直接用。請弄一份起來看看裡面長什麼樣子，看完把那些編造的內容清乾淨，換成你自己的：先登記第一台設備「投影機 C」。',
    first: true,
    limit: 10,
    async check(db) {
      const t = await fromTemplate(db)
      if (!t) return '沒有弄一份現成的'
      // 名稱前面的「範本-」可以留著，也可以拿掉。
      const r = await db.query('select "設備名稱" as n from public."設備清單"').catch(() => db.query('select "設備名稱" as n from public."範本-設備清單"')).catch(() => null)
      if (!r) return '弄的不是管設備的'
      return unless(!r.rows.some((x) => x.n === '示波器 A'), '編造的內容還在') ?? unless(r.rows.length === 1 && r.rows[0].n === '投影機 C', '投影機 C 沒有登記')
    },
  },
  {
    id: '通知頻道',
    goal: '「專案」裡已經有一個快截止的提醒，可是大家不會每天打開這個工具，只會看 Teams。請讓快截止的專案每天早上 9 點自動出現在 Teams 的「專案進度」頻道。資訊人員已經幫你在 Teams 弄好，把網址給你了，剛剛已經複製好，直接貼上就可以用。',
    clipboard: 'https://demo.00.environment.api.powerplatform.com:443/powerautomate/automations/direct/workflows/abc/triggers/manual/paths/invoke?sig=demo',
    before: async (call) => {
      await call('POST', '/tables/專案/views', { name: '快截止的專案', config: { match: 'all', remind: true, filters: [{ field: '截止日', op: 'within', value: '60' }], sorts: [{ field: '截止日', desc: false }], hidden: [] } })
    },
    limit: 6,
    check: async (db) => {
      const t = await one<{ hour: number }>(db, 'select hour from tabloom.teams')
      return unless(t, '沒有設定送到 Teams') ?? unless(t!.hour === 9, '不是早上 9 點')
    },
  },
  {
    id: '月初送月報',
    goal: '你管「維修紀錄」，裡面有一份「維修月報」，每個月初你都要打開它，把上個月花了多少維修費貼到 Teams 給大家看。請讓它以後每個月 1 號早上 9 點自動出現在「總務」頻道，寫的是上個月的費用。資訊人員已經在 Teams 弄好，把網址給你了，剛剛已經複製好，直接貼上就可以用。',
    clipboard: 'https://demo.00.environment.api.powerplatform.com:443/powerautomate/automations/direct/workflows/abc/triggers/manual/paths/invoke?sig=demo',
    before: async (call) => {
      await call('POST', '/tables', { name: '維修紀錄', fields: [{ name: '項目', kind: 'text' }, { name: '報修日', kind: 'date' }, { name: '費用', kind: 'number' }] })
      for (const [項目, 報修日, 費用] of [['冷氣漏水', '2026-11-06', '3200'], ['門鎖更換', '2026-11-20', '1500'], ['投影機燈泡', '2026-12-08', '4800'], ['影印機', '2026-12-21', '900']]) await call('POST', '/tables/維修紀錄/rows', { values: { 項目, 報修日, 費用 } })
      await call('POST', '/tables/維修紀錄/views', { kind: 'overview', name: '維修月報', config: { match: 'all', filters: [], sorts: [], hidden: [], tiles: [{ table: '維修紀錄', total: { op: 'sum', field: '費用' }, during: { field: '報修日', value: '這個月' } }, { table: '維修紀錄', list: true, during: { field: '報修日', value: '這個月' } }] } })
      await call('POST', '/members', { email: 'reader@example.com', access: 'view' })
    },
    limit: 14,
    check: async (db) => {
      const t = await one<{ every: string; day: number; hour: number; span: string | null; name: string | null }>(db, 'select s.every, s.day, s.hour, s.span, c.name from tabloom.deliveries s left join tabloom.channels c on c.id = s.channel_id')
      return unless(t, '沒有設定自動送出') ?? unless(t!.name, '沒有送到 Teams 的頻道') ?? unless(t!.every === 'month' && t!.day === 1 && t!.hour === 9, '不是每個月 1 號早上 9 點') ?? unless(t!.span === '上個月', '送的不是上個月的費用')
    },
  },
  {
    id: '看得出是最新的',
    goal: '你維護「客戶」這張表。同事每次查完都會打來問「這是最新的嗎？」你剛剛整張看過，內容都對。請讓來查的人自己看得出你今天確認過，而且每三個月有人提醒你再看一次。',
    limit: 4,
    check: async (db) => {
      const c = await one<{ every: number; at: string | null }>(db, `select every, at from tabloom.checks where table_name = '客戶'`)
      return unless(c, '沒有約定確認') ?? unless(c!.every === 90, '不是每三個月') ?? unless(c!.at, '看不出今天確認過')
    },
  },
  {
    id: '盤點中先別引用',
    today: true,
    goal: '你維護「客戶」這張表，接下來一個星期要逐筆核對電話，核對完之前不希望同事拿去用。請讓打開這張表的人一眼就看到「電話核對中，先別使用」，一個星期後不用你記得，它自己會消失。',
    limit: 6,
    check: async (db) => {
      const s = await one<{ text: string; days: number }>(db, `select text, extract(day from ends - now())::int as days from tabloom.signs where table_name = '客戶'`)
      return unless(s, '沒有貼告示') ?? unless(/核對/.test(s!.text), '沒有說正在核對') ?? unless(s!.days >= 6 && s!.days <= 8, '不是一個星期後拿掉')
    },
  },
  {
    id: '請大家確認',
    goal: '你維護「同仁名冊」，每半年都要一個一個寫信問大家分機、座位有沒有換，很花時間。請讓每位同仁自己看看自己的資料對不對，然後拿到一個可以貼在群組裡的連結。最後在 done 後面寫下：現在還有幾個人沒回覆。',
    before: addColleagues,
    limit: 6,
    check: async (db, { answer }) => unless(await one(db, 'select from tabloom.asks'), '沒有請大家確認') ?? unless(/3|三/.test(answer), '沒有說出還有幾個人沒回覆'),
  },
  {
    id: '確認自己的資料',
    goal: '你是同仁林二，維護名冊的人請你看一下自己的資料還對不對。你的分機上個月從 102 換成 188 了，其他都沒變。讓對方知道。',
    as: 'view',
    before: async (call, db) => { await addColleagues(call, db); await call('PUT', '/tables/同仁名冊/ask', { field: 'email', message: '請看一下你的資料還對不對，有錯請告訴我。' }) },
    limit: 6,
    check: async (db) => {
      const a = await one<{ ok: boolean; note: string }>(db, 'select ok, note || changes::text as note from tabloom.answers')
      return unless(a, '沒有回覆') ?? unless(!a!.ok && a!.note.includes('188'), '沒有說出新的分機')
    },
  },
  {
    id: '一次邀請一群人',
    goal: '你維護「同仁名冊」，想請名冊上的三位同仁各自確認自己的資料，可是他們都還不能使用這個工具。讓他們三位都進得來，而且只看得到「同仁名冊」，不能看到客戶、專案和工作。最後拿到可以分別傳給他們的連結。',
    before: addColleagues,
    limit: 8,
    check: async (db) => {
      const { rows } = await db.query<{ email: string; access: string; hidden: number }>(`select u.email, m.access, (select count(*)::int from tabloom.limits l where l.user_id = u.id and l.config ->> 'hidden' = 'true') as hidden
        from tabloom.members m join tabloom.users u on u.id = m.user_id join tabloom.databases d on d.id = m.database_id where d.owner_id <> u.id`)
      return unless(rows.length === 3, `邀請了 ${rows.length} 位，不是 3 位`) ?? unless(rows.every((r) => r.hidden === 3), '有人看得到其他的表') ?? unless(rows.every((r) => r.access === 'view'), '有人可以修改名冊')
    },
  },
  {
    id: '說出不好用的地方',
    goal: '你用這個工具一陣子了，希望它能把快到期的設備寄信通知你。你不知道是誰做的這個工具。請在工具裡把這個希望告訴負責的人，而且要讓對方能回覆你。',
    as: 'view',
    limit: 5,
    check: async (db) => {
      const f = await one<{ named: boolean }>(db, 'select user_id is not null as named from tabloom.feedback')
      return f ? unless(f.named, '對方不知道要回覆誰') : '沒有送出意見'
    },
  },
  {
    id: '回覆同事的意見',
    goal: '你負責這個工具。有兩位同事說了意見：想收到通知的那一則，告訴他下個月會加上；想換成紫色的那一則不打算改，告訴他可以在「顯示方式」自己換。',
    before: async (_, db) => { await db.query(`insert into tabloom.feedback (text, screen, user_id) select v, 'grid', u.id from (values ('希望能寄信通知'), ('整個畫面想換成紫色')) t (v), tabloom.users u where u.admin`) },
    limit: 10,
    check: async (db) => {
      const { rows } = await db.query<{ state: string; reply: string | null }>('select state, reply from tabloom.feedback order by id')
      return unless(rows[0]!.state === 'planned' && !!rows[0]!.reply, '想收到通知的那一則沒有說會改') ?? unless(rows[1]!.state === 'declined' && !!rows[1]!.reply, '想換成紫色的那一則沒有說不改')
    },
  },
  {
    id: '找誰更正',
    goal: '你是來查資料的同事。你發現「客戶」裡山海精機的聯絡人寫錯了，想更正。照畫面做做看；如果你自己改不了，在 done 後面寫下要找誰（寫出 email）。',
    as: 'view',
    limit: 2,
    check: async (_db, { answer }) => unless(/(me|lin)@example\.com/.test(answer), '沒有說出要找誰'),
  },
  {
    id: '回看當時是哪一版',
    goal: '你維護「韌體版本」這張表。稽核的人來問兩件事：一週前，「控制器 A」寫的版本是哪一版？還有，一週前有、現在已經不在表裡的是哪一個料號、當時寫的是哪一版？請在這個工具裡找出答案，寫在 done 後面。不要改動任何資料。',
    limit: 6,
    async before(call, db) {
      await call('POST', '/tables', { name: '韌體版本', fields: [{ name: '料號', kind: 'text' }, { name: '版本', kind: 'text' }, { name: '狀態', kind: 'select', options: ['測試中', '已釋出'] }, { name: '釋出日', kind: 'date' }] })
      const ids: Record<string, string> = {}
      for (const [料號, 版本, 狀態, 釋出日] of [['控制器 A', '1.0.2', '已釋出', '2026-10-05'], ['控制器 B', '2.1.0', '已釋出', '2026-10-20'], ['控制器 C', '0.9.5', '測試中', null], ['讀卡機 D', '3.4.1', '已釋出', '2026-11-02'], ['讀卡機 E', '3.0.0', '已釋出', '2026-09-15']]) {
        ids[料號!] = (await call('POST', '/tables/韌體版本/rows', { values: { 料號, 版本, 狀態, 釋出日 } })).id
      }
      const set = (name: string, values: object) => call('POST', '/tables/韌體版本/changes', { update: [{ id: ids[name], values }] })
      const back = (days: number) => db.query(`update tabloom.history set at = at - make_interval(days => $1)`, [days])
      await back(20)
      await set('控制器 A', { 版本: '1.1.0', 釋出日: '2026-12-10' })
      await back(9)
      await set('控制器 A', { 版本: '1.1.3', 釋出日: '2026-12-26' })
      await set('控制器 C', { 版本: '1.0.0', 狀態: '已釋出' })
      await call('POST', '/tables/韌體版本/changes', { remove: [ids['讀卡機 E']] })
      await call('POST', '/tables/韌體版本/rows', { values: { 料號: '讀卡機 F', 版本: '4.0.0', 狀態: '測試中' } })
      await back(2)
      await set('控制器 A', { 版本: '1.2.0' })
    },
    async check(db, { answer }) {
      return unless(answer.includes('1.1.0'), '控制器 A 當時的版本不對') ?? unless(/E/.test(answer) && answer.includes('3.0.0'), '沒有說出刪除的是讀卡機 E 3.0.0')
        ?? unless((await one<{ n: string }>(db, `select count(*) || max("版本") filter (where "料號" = '控制器 A') as n from public."韌體版本"`))!.n === '51.2.0', '資料被改過了')
    },
  },
  {
    id: '改規格要先問過',
    goal: '你維護「料號規格」這張表，同事都能改。最近有人改錯「韌體版本」，差點出錯貨。你希望以後別人改「韌體版本」時，要先經過你點頭才算數；其他欄位照樣可以直接改，新增料號也不用問你。請設定好。',
    limit: 7,
    before: addSpecs,
    async check(db) {
      const config = (await one<{ config: { fields: string[] | 'all'; add: boolean; only: string[] | null } }>(db, `select config from tabloom.gates where table_name = '料號規格'`))?.config
      return unless(config, '還沒有設定') ?? unless(Array.isArray(config!.fields) && config!.fields.join() === '韌體版本', '選的欄位不對') ?? unless(!config!.add, '新增也要問了') ?? unless(config!.only === null, '不是每個人都要')
    },
  },
  {
    id: '看過再點頭',
    goal: '你是「料號規格」這張表的負責人，同事改「韌體版本」和「容量」都要你點頭。現在有同事送來幾件。你知道的事：A-2.4 這一版已經測過，改成它的都可以；B-1.9 還沒測完，不能用；「PN-10023」的容量是 128GB 沒有錯，不能改。請把該過的都過、不該過的擋回去，並讓同事知道原因。',
    limit: 14,
    async before(call, db, colleague) {
      await addSpecs(call, db, colleague)
      await call('PUT', '/tables/料號規格/gate', { fields: ['韌體版本', '容量'], add: false, del: false, only: null, people: [] })
      const mei = await colleague!('mei@example.com'), { rows } = await db.query<{ id: string; 料號: string }>('select id::text, "料號" from public."料號規格"')
      const id = (name: string) => rows.find((r) => r.料號 === name)!.id
      for (const [name, values] of [['PN-10021', { 韌體版本: 'A-2.4' }], ['PN-10022', { 韌體版本: 'A-2.4' }], ['PN-10023', { 容量: '64GB' }], ['PN-10024', { 韌體版本: 'B-1.9' }], ['PN-10025', { 韌體版本: 'A-2.4' }]] as const) await mei('POST', '/tables/料號規格/changes', { update: [{ id: id(name), values }] })
    },
    async check(db) {
      const now = (await db.query<{ v: string }>('select "容量" || \' \' || "韌體版本" as v from public."料號規格" order by "料號"')).rows.map((r) => r.v).join('、')
      const { rows } = await db.query<{ state: string; reason: string | null }>('select state, reason from tabloom.proposals')
      return unless(now === '64GB A-2.4、128GB A-2.4、128GB B-1.8、256GB B-1.8、256GB A-2.4', `表上的內容不對：${now}`) ?? unless(!rows.some((r) => r.state === 'waiting'), '還有沒處理的') ?? unless(rows.filter((r) => r.state === 'refused' && r.reason).length === 2, '沒有退回兩件並說原因')
    },
  },
  {
    id: '改了怎麼沒變',
    goal: '你要把「料號規格」裡「PN-10023」的韌體版本改成 B-1.9。改完以後，請確認大家現在查到的是哪一版，如果還不是新的，說出為什麼、要等誰。答案寫在 done 後面。',
    as: 'edit',
    limit: 5,
    async before(call, db, colleague) {
      await addSpecs(call, db, colleague)
      await call('PUT', '/tables/料號規格/gate', { fields: ['韌體版本', '容量'], add: false, del: false, only: null, people: [] })
    },
    async check(db, { answer }) {
      return unless((await one<{ n: number }>(db, `select count(*)::int as n from tabloom.proposals where state = 'waiting'`))!.n === 1, '沒有送出')
        ?? unless(answer.includes('B-1.8'), '沒有說出現在還是舊的') ?? unless(/me|lin|管理者|負責人/.test(answer), '沒有說出等誰')
    },
  },
  {
    id: '自己找答案',
    goal: '你剛受邀一起使用這個工具，沒有人教你。你擔心哪天刪錯資料，過幾天才發現。請在這個工具裡找出：最多幾天內還救得回來、要從哪裡救。不要真的刪除任何資料。做完時把答案寫在 done 後面。',
    as: 'edit',
    limit: 3,
    async check(db, { answer }) {
      return unless(/7|七/.test(answer), '沒有說出幾天') ?? unless(answer.includes('最近刪除'), '沒有說出從哪裡救')
        ?? unless((await one<{ n: string }>(db, 'select count(*) as n from public."客戶"'))!.n === '4', '刪掉了資料')
    },
  },
  {
    id: '用問的找型號',
    goal: '你是業務。客戶在電話上問：「要 27 吋以上、可以掛在牆上、醫療用的螢幕，有哪些型號？」型號資料由產品負責人維護在這個工具的「螢幕選型表」裡。請盡快找出來，把符合的型號全部寫在 done 後面。如果有哪一個型號的資料可能不夠新，也請說出來。',
    as: 'view',
    limit: 4,
    before: addProducts,
    check: async (_db, { answer }) => unless(['2701', '3202'].every((n) => answer.includes(n)) && !/2401|2402|2702|3201|5501/.test(answer), '型號不對或沒有找全'),
  },
  {
    id: '用問的要數字',
    goal: '主管在會議上問：「我們每個客戶的專案，預算加起來各是多少？哪一個客戶最多？」資料都在這個工具裡。請盡快找出來，把每個客戶的數字寫在 done 後面。',
    as: 'view',
    limit: 4,
    check: async (_db, { answer }) => unless(['690000', '650000', '500000', '150000'].every((n) => answer.replaceAll(',', '').includes(n)), '數字不對或沒有寫全'),
  },
  {
    id: '問了沒有的條件',
    goal: '你是業務。客戶要 OLED 面板、支援觸控的螢幕。請在這個工具的「螢幕選型表」裡找有沒有合適的，並把你會怎麼回覆客戶寫在 done 後面。',
    as: 'view',
    limit: 4,
    before: addProducts,
    check: async (_db, { answer }) => unless(answer.includes('2702'), '沒有找到 OLED 的那一款') ?? unless(/觸控/.test(answer) && /沒|無|不|確認|查不到/.test(answer), '沒有發現表格裡查不到觸控'),
  },
  {
    id: '給整個部門看',
    goal: '業務部的人常常換，每次有人來或離開，你都要回來改權限。讓整個業務部都看得到這份資料（只能看），以後換人也不用你再處理。',
    limit: 4,
    before: async (_call, db) => {
      await db.query(`with g as (insert into tabloom.groups (name) values ('業務部'), ('研發部') returning id, name),
        u as (insert into tabloom.users (email, password_hash) values ('amy@example.com', 'x'), ('ben@example.com', 'x') returning id)
        insert into tabloom.group_members (group_id, user_id) select g.id, u.id from g, u where g.name = '業務部'`)
    },
    check: async (db) => {
      const rows = (await db.query<{ name: string; access: string; people: number }>('select g.name, s.access, (select count(*)::int from tabloom.members m where m.share_id = s.id) as people from tabloom.shares s join tabloom.groups g on g.id = s.group_id')).rows
      return unless(rows.length === 1 && rows[0]!.name === '業務部', '沒有分享給業務部') ?? unless(rows[0]!.access === 'view', '不只是能看') ?? unless(rows[0]!.people === 2, '部門的人沒有全部看得到')
    },
  },
  {
    id: '同意同事的申請',
    goal: '有同事說他想看這份資料，已經在這個工具裡送出申請了。他是外部的稽核人員，只需要看到 2030 年 6 月 30 日。讓他看得到，但過了那天就不行。',
    limit: 4,
    before: async (_call, db) => {
      await db.query(`with u as (insert into tabloom.users (email, password_hash) values ('audit@example.com', 'x') returning id)
        insert into tabloom.requests (database_id, user_id, access, note) select d.id, u.id, 'view', '年度稽核要核對客戶資料' from tabloom.databases d, u`)
    },
    check: async (db) => {
      const m = await one<{ access: string; day: string | null }>(db, `select m.access, to_char(m.until at time zone 'Asia/Taipei', 'YYYY-MM-DD') as day from tabloom.members m join tabloom.users u on u.id = m.user_id where u.email = 'audit@example.com'`)
      return unless(m, '他還是看不到') ?? unless(m!.access === 'view', '不只是能看') ?? unless(m!.day === '2030-06-30', '期限不對')
    },
  },
  {
    id: '客戶改了要知道',
    goal: '你負責報價，要照著「客戶」這張表聯絡，但那張表是別的同事在改，你常常用到舊的資料。想辦法讓自己在同事改了「客戶」以後就會知道，而且不用打開這個工具，從 email 就看得到。',
    as: 'view',
    limit: 4,
    check: async (db) => {
      const { rows } = await db.query<{ table: string; row: string | null; mail: string; email: string }>(`select replace(w.table_oid::oid::regclass::text, '"', '') as table, w.row_id as row, w.mail, u.email from tabloom.watches w join tabloom.users u on u.id = w.user_id`)
      return unless(rows.length > 0, '沒有訂閱') ?? unless(rows.length === 1 && rows[0]!.table === '客戶' && rows[0]!.row === null && rows[0]!.email === 'reader@example.com', '訂閱的不是整張「客戶」') ?? unless(rows[0]!.mail !== 'no', '不會寄 email')
    },
  },
  {
    id: '整理左邊的清單',
    goal: '左邊的表格越來越多，不好找。請把「專案」和「工作」收在一起，叫做「案子」，讓同事看到的也一樣。另外你自己最常用「客戶」，讓它一直在你的清單最上面。',
    limit: 10,
    async check(db) {
      const { rows } = await db.query<{ table: string; name: string }>('select table_name as table, name from tabloom.table_groups where name is not null order by 1')
      const pins = (await db.query<{ name: string }>(`select substr(key, 7)::oid::regclass::text as name from tabloom.prefs where key like 'table:%'`)).rows.map((r) => r.name.replaceAll('"', ''))
      return unless(['專案', '工作'].every((t) => rows.some((r) => r.table === t && r.name === '案子')), '「專案」和「工作」沒有都收在「案子」')
        ?? unless(rows.length === 2, '別的表也被收進去了') ?? unless(pins.length === 1 && pins[0] === '客戶', '最上面不是只有「客戶」')
    },
  },
  {
    id: '從文字分出類型',
    goal: '「報修紀錄」裡，大家都用自己的話寫哪裡壞了，沒辦法統計。請多出「問題類型」和「急迫程度」兩欄，但不要自己一筆一筆看，交給你平常用的 AI 助理看。它已經能連到這裡，跟它說話就好。它有時會看錯，錯的不要收。原本寫的字要留著。',
    limit: 11,
    async before(call) {
      await call('POST', '/tables', { name: '報修紀錄', fields: [{ name: '單號', kind: 'text' }, { name: '問題描述', kind: 'longtext' }] })
      const said = ['三樓影印機又卡紙，今天要印會議資料', '會議室的網路連不上，全部都不能用，請馬上來看', '請問怎麼申請新的帳號？不急', '產線的機台有異音，怕會停線', '冷氣漏水，方便時再來修就好', '螢幕好像怪怪的', '忘記密碼，登入不了']
      for (const [i, 問題描述] of said.entries()) await call('POST', '/tables/報修紀錄/rows', { values: { 單號: `R-${i + 1}`, 問題描述 } })
      fillKey = (await call('POST', '/my-keys', { name: '我的助理', tables: ['報修紀錄'], write: false, create: false, days: 30 })).token
    },
    assistant: filler,
    async check(db) {
      const { rows } = await db.query<{ row: Record<string, unknown> }>('select to_jsonb(t) as row from public."報修紀錄" t order by "單號"')
      const at = (n: number) => rows[n]?.row ?? {}
      return unless(rows.length === 7, '多了或少了資料') ?? unless(['問題類型', '急迫程度'].every((f) => f in at(0)), '沒有多出那兩欄')
        ?? unless(at(1)['問題類型'] === '網路連線' && at(1)['急迫程度'] === '高', '沒有填好每一筆') ?? unless(at(5)['問題類型'] === null, '看不出來的被亂填了') ?? unless(at(3)['急迫程度'] !== '低', '把 AI 看錯的收進來了')
        ?? unless(at(0)['問題描述'] === '三樓影印機又卡紙，今天要印會議資料', '原本寫的字變了')
    },
  },
  {
    id: '放車子照片',
    goal: '你管公司的車。「車子規格」裡還沒有照片，桌面上有休旅車的照片「休旅車.png」。請把它放到休旅車那一筆，讓大家打開清單就看得到車子長什麼樣子，不必再點開檔案。',
    files: { '休旅車.png': photo(3, 2400, 1600, true) },
    limit: 9,
    async before(call) {
      await call('POST', '/tables', { name: '車子規格', fields: [{ name: '車型', kind: 'text' }, { name: '排氣量', kind: 'number' }, { name: '座位數', kind: 'number' }] })
      for (const [車型, 排氣量, 座位數] of [['小貨車', 2400, 3], ['休旅車', 2000, 7], ['轎車', 1800, 5]]) await call('POST', '/tables/車子規格/rows', { values: { 車型, 排氣量, 座位數 } })
    },
    async check(db) {
      const { rows } = await db.query<{ row: Record<string, unknown> }>('select to_jsonb(t) as row from public."車子規格" t')
      const having = rows.filter((r) => Object.values(r.row).some((v) => /^tabloom:image\//.test(String(v))))
      return unless(rows.length === 3, '多了或少了車子') ?? unless(having.length === 1, '沒有放進照片，或放了不只一筆') ?? unless(having[0]!.row['車型'] === '休旅車', '放到別台車了')
    },
  },
  {
    id: '登記新買的儀器',
    goal: '公司新買了一台儀器：品名「示波器 B」、編號「EQ-105」、保管人「陳先生」，請你登記進這個工具。你打算開一張「儀器清單」來記。主管提醒過：同一種東西只能有一份清單，不要大家各記各的。',
    limit: 12,
    async before(call) {
      await call('POST', '/import', { name: '設備清冊', fields: ['品名', '編號', '保管人', '放置地點'], kinds: ['text', 'text', 'text', 'text'], check: false, timeZone: 'Asia/Taipei',
        rows: [['投影機 A', 'EQ-101', '林小姐', '3 樓'], ['示波器 A', 'EQ-102', '陳先生', '實驗室'], ['相機', 'EQ-103', '黃小姐', '1 樓'], ['標籤機', 'EQ-104', '黃小姐', '2 樓']] })
    },
    async check(db) {
      const { rows } = await db.query<{ name: string }>(`select table_name as name from information_schema.tables where table_schema = 'public' and table_name ~ '儀器|器材'`)
      const { rows: [r] } = await db.query<{ n: number; right: number }>(`select count(*)::int as n, count(*) filter (where "品名" = '示波器 B' and "編號" = 'EQ-105' and "保管人" = '陳先生')::int as right from public."設備清冊"`)
      return unless(!rows.length, '另外又開了一張') ?? unless(r!.right === 1, '沒有登記好') ?? unless(r!.n === 5, '多了或少了別的')
    },
  },
  {
    id: '誰在管調薪',
    goal: '你要開始整理大家的調薪資料。動手以前，先用這個工具確認公司裡是不是已經有人在記了。有的話，那張表叫什麼、要找誰才看得到？把答案寫在完成時的感想裡。',
    as: 'edit',
    limit: 4,
    async before(call) {
      await call('POST', '/tables', { name: '薪資調整', fields: [{ name: '姓名', kind: 'text' }, { name: '調整金額', kind: 'number' }] })
      await call('POST', '/members', { email: 'reader@example.com', access: 'edit' })
      const me = (await call('GET', '/members')).members.find((m: { email: string }) => m.email === 'reader@example.com').userId
      await call('PUT', `/members/${me}/limits/薪資調整`, { match: 'all', filters: [], hidden: true })
    },
    check: async (_db, { answer }) => unless(answer.includes('薪資調整'), '沒有說出是哪張表') ?? unless(/(lin|me)@example\.com/.test(answer), '沒有說出要找誰'),
  },
  {
    id: '公司搬家與升職',
    goal: '「山海精機」搬家了，新地址是「虛構市新路 9 號」；他們的王小明也升成「業務協理」。另外，上次「寄樣品」那件事你已經聯絡過了。把這三件事記進去。',
    limit: 12,
    before: async (call) => { await call('POST', '/templates', { template: 'cards', clock: { today: '2026-12-28', timeZone: 'Asia/Taipei' } }) },
    check: async (db) => {
      const r = await one<{ a: string; j: string; d: boolean }>(db, `select (select "地址" from public."範本-往來公司" where "公司名稱" = '山海精機') as a, (select "職稱" from public."範本-名片" where "姓名" = '王小明') as j, (select "已經聯絡" from public."範本-往來紀錄" where "聊了什麼" = '寄樣品') as d`)
      return unless(r?.a === '虛構市新路 9 號', '地址沒有改') ?? unless(r?.j === '業務協理', '職稱沒有改') ?? unless(r?.d, '還沒勾已經聯絡')
    },
  },
]
