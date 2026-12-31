import { randomUUID } from 'node:crypto'
import { LEVELS, PRACTICE_DAYS, PRACTICE_PREFIX, sceneOf, stepsOf, TASK_FIELDS, TASKS, type Practice, type PracticeNow } from '../shared/practice.ts'
import { sampleDay, type Computed, type SampleValue, type Template, type TemplateField, type TemplateTable } from '../shared/templates.ts'
import { formulaFields, type CellValue, type Field, type Practiced, type Row, type Table, type ViewKind } from '../shared/types.ts'
import { Catalog } from './catalog.ts'
import { quote, type Db } from './db.ts'
import { UserError } from './errors.ts'
import { getRows } from './rows.ts'
import { dropField, dropTable } from './schema.ts'
import { freeName } from './templates.ts'
import { tableOid } from './trash.ts'

// 動手練習。每一關開始時，把自己練習的表格整組換成「上一關做完」的樣子，所以重來或跳到哪一關都一樣。
// 練習的表格放在同一個資料庫裡，記在「全部資料」的 config.sample.practice；catalog.ts 的 forMe 讓別人看不到它們。
// 進度記在 users.display 的 practice，和導讀放在一起，不必改設定資料庫的結構。

const day = (n: number, at?: string): SampleValue => ({ day: n, ...(at && { at }) })
const to = (name: string): SampleValue => ({ to: [name] })
const STATES = ['未開始', '進行中', '完成']
const table = (name: string, note: string, fields: TemplateField[], rows: SampleValue[][], more: Partial<TemplateTable> = {}): TemplateTable => ({ name, note, fields, rows, views: [], ...more })

const PEOPLE = table('同事名單', '練習用的假名單。', [{ name: '姓名', kind: 'text' }, { name: '部門', kind: 'text' }, { name: '分機', kind: 'text' }],
  [['王小明', '總務', '2101'], ['林小華', '行銷', '2202'], ['張美玲', '設計', '2303'], ['李大同', '資訊', '2404']])
const VENUES = [['大禮堂', 120, 'venue-hall'], ['會議室 A', 20, 'venue-room'], ['戶外草地', 80, 'venue-lawn']] as const
const venues = (photos: boolean) => table('場地', '可以辦活動的地方。', [{ name: '場地', kind: 'text' }, { name: '可坐幾人', kind: 'number' }, ...(photos ? [{ name: '照片', kind: 'image' as const }] : [])],
  VENUES.map(([name, seats, photo]) => [name, seats, ...(photos ? [{ photo }] : [])]))

/** 活動待辦，做到第幾關的樣子。 */
function tasks(level: number): TemplateTable {
  const linked = level > 4, listed = level > 2
  const fields: TemplateField[] = TASK_FIELDS.map(([name, kind]) => name === '負責人' && linked ? { name, kind: 'link', from: '同事名單' } : name === '狀態' && listed ? { name, kind: 'select', options: STATES } : name === '到期日' && !listed ? { name, kind: 'text' } : { name, kind: kind as 'text' | 'date' })
  const rows = TASKS.map((t) => t.map((v, i): SampleValue => (i === 1 && linked ? to(String(v)) : v)))
  // 放在前面，畫面窄的時候不用往右捲。
  if (level === 3) for (const name of ['這週做', '要追']) { fields.splice(1, 0, { name, kind: 'checkbox' }); rows.forEach((r) => r.splice(1, 0, false)) }
  return table('活動待辦', '辦一場活動要做的事，一件一筆。', fields, rows)
}
const EXTENSION: Computed = { table: '活動待辦', link: '負責人', lookup: ['分機'] }

const HALF = ['1月', '2月', '3月', '4月', '5月', '6月']
const half = (name: string, note: string, extra: string[], rows: (string | number | null)[][], months?: string) =>
  table(name, note, [{ name: '項目', kind: 'text' }, ...[...extra, ...HALF].map((n) => ({ name: n, kind: 'number' as const }))], rows, months ? { months: { name: months, value: '金額' } } : {})
const budget = (fixed: boolean, spread: boolean) => half('活動預算', '每個項目一列，每個月一欄。', ['上限'], [
  ['場地', 60000, 10000, 15000, 10000, 10000, 5000, 5000],
  ['餐費', 30000, 2000, 3000, fixed ? 12000 : null, fixed ? 15000 : null, 4000, 2000],
  ['印刷', 40000, 5000, 6000, 7000, fixed ? 8000 : 80000, 6000, 3000],
  ['講者費', 50000, null, null, 20000, 20000, null, null],
], spread ? '活動預算明細' : undefined)

type Setup = { tables: TemplateTable[]; computed: Computed[] }
const SETUPS: Record<number, () => Setup> = {
  1: () => ({ tables: [], computed: [] }),
  2: () => ({ tables: [tasks(2), venues(false)], computed: [] }),
  3: () => ({ tables: [tasks(3)], computed: [] }),
  4: () => ({ tables: [PEOPLE, tasks(4)], computed: [] }),
  5: () => ({ tables: [budget(false, false)], computed: [] }),
  6: () => ({ tables: [PEOPLE, tasks(6), budget(true, true), venues(true)], computed: [EXTENSION] }),
  7: () => ({ tables: [PEOPLE, tasks(7),
    table('活動採購', '活動要買的東西。', [{ name: '品項', kind: 'text' }, { name: '數量', kind: 'number' }, { name: '單價', kind: 'number' }], [['便當', 120, 90], ['礦泉水', 144, 8], ['名牌', 130, 6]]),
    table('設備', '可以借的設備。', [{ name: '設備', kind: 'text' }], [['投影機'], ['麥克風'], ['筆電']]),
    table('設備借用', '借一次一筆，還了就填歸還日。', [{ name: '借用人', kind: 'text' }, { name: '設備', kind: 'link', from: '設備' }, { name: '借出日', kind: 'date' }, { name: '歸還日', kind: 'date' }],
      [['王小明', to('投影機'), day(-3), null], ['張美玲', to('筆電'), day(-9), day(-5)]]),
    table('會議室預約', '一次預約一筆。', [{ name: '用途', kind: 'text' }, { name: '會議室', kind: 'select', options: ['會議室 A', '會議室 B'] }, { name: '開始', kind: 'datetime' }, { name: '結束', kind: 'datetime' }],
      [['籌備會', '會議室 A', day(1, '10:00'), day(1, '11:00')], ['試講', '會議室 A', day(1, '14:00'), day(1, '15:00')], ['採購討論', '會議室 B', day(1, '10:00'), day(1, '12:00')]]),
  ], computed: [EXTENSION] }),
  8: () => ({ tables: [PEOPLE, tasks(8), budget(true, true)], computed: [EXTENSION] }),
}
const SCENE_SETUPS: Record<string, () => Setup> = {
  lending: () => ({ tables: [
    table('設備清單', '可以借的設備。', [{ name: '設備', kind: 'text' }, { name: '放在哪裡', kind: 'text' }], [['投影機', '一樓櫃台'], ['麥克風', '一樓櫃台'], ['筆電', '資訊室'], ['延長線', '倉庫']]),
    table('借用登記', '借一次一筆。', [{ name: '借用人', kind: 'text' }, { name: '設備', kind: 'text' }, { name: '借出日', kind: 'date' }, { name: '預計歸還', kind: 'date' }, { name: '歸還日', kind: 'date' }], [
      ['王小明', '投影機', day(-4), day(-1), null], ['李大同', '投影機', day(0), day(3), null], ['張美玲', '筆電', day(-8), day(-5), day(-5)],
      ['林小華', '筆電', day(-2), day(2), null], ['林小華', '麥克風', day(-12), day(-10), day(-10)], ['張美玲', '投影機', day(-15), day(-12), day(-13)]]),
  ], computed: [] }),
  project: () => ({ tables: [PEOPLE,
    table('專案工作', '下一場講座要做的事。', [{ name: '工作', kind: 'text' }, { name: '負責人', kind: 'text' }, { name: '狀態', kind: 'text' }, { name: '開始', kind: 'date' }, { name: '到期日', kind: 'date' }, { name: '時數', kind: 'number' }, { name: '每小時費用', kind: 'number' }], [
      ['邀講者', '林小華', '完成', day(-9), day(-4), 6, 500], ['寫文案', '林小華', '進行中', day(-3), day(2), 8, 500], ['做海報', '張美玲', '還在做', day(-1), day(4), 12, 600],
      ['印海報', '張美玲', '還沒開始', day(5), day(7), 2, 600], ['訂場地', '王小明', '已完成', day(-8), day(-6), 1, 450], ['測試設備', '李大同', '未開始', day(8), day(9), 3, 550]]),
  ], computed: [] }),
  budget: () => ({ tables: [half('講座預算', '每個項目一列，每個月一欄。', ['上限', '已簽約'], [
    ['場地', 70000, 48000, 8000, 8000, 8000, 8000, 8000, 8000], ['講者費', 90000, 60000, 10000, 10000, 10000, 10000, 10000, 10000],
    ['餐費', 40000, 12000, 5000, 5000, 5000, 5000, 5000, 5000], ['印刷', 20000, 9000, 3000, 3000, 30000, 3000, 3000, 3000]])], computed: [] }),
}

export function setupOf(level: number, scene: string | undefined): Template {
  const make = level === LEVELS.length ? SCENE_SETUPS[scene ?? ''] : scene === undefined ? SETUPS[level] : undefined
  if (!make) throw new UserError('找不到這一關。', 404)
  const name = level === LEVELS.length ? sceneOf(scene)!.name : LEVELS[level - 1]!.name
  return { id: 'practice', name, pic: 'link', group: '', about: '', gives: [], words: '', ...make() }
}

// ---- 有沒有做對 ----

interface Seen { cat: Catalog; tables: Table[]; rows: (part: string) => Promise<Row[]>; at: (part: string) => Table | undefined; today: string; talked: (part: string, row: string) => Promise<boolean>; gated: (part: string, field: string) => boolean }
type Test = (s: Seen) => boolean | Promise<boolean>

const field = (t: Table | undefined, name: string): Field | undefined => t?.fields.find((f) => f.name === name)
const kindIs = (part: string, name: string, kind: string): Test => (s) => field(s.at(part), name)?.kind === kind
/** 第一欄是 name 的那一筆。 */
const find = async (s: Seen, part: string, by: string, name: string) => (await s.rows(part)).find((r) => String(r.values[by] ?? '').trim() === name)
const shown = (r: Row | undefined, f: string) => (r ? String(r.labels[f] ?? r.values[f] ?? '').trim() : '')
const amount = (r: Row | undefined, f: string) => (r?.values[f] === null || r?.values[f] === undefined ? NaN : Number(r.values[f]))
const viewOf = (s: Seen, part: string, kinds: ViewKind[], ok: (v: Table['views'][number]) => boolean = () => true) => !!s.at(part)?.views.some((v) => kinds.includes(v.kind) && ok(v))
const chart = (part: string, by: string, total: string, shapes?: string[]): Test => (s) => viewOf(s, part, ['chart'], ({ config: { by: at, chart: c } }) =>
  !!c && (at === by || c.split === by) && c.total?.op === 'sum' && c.total.field === total && (!shapes || shapes.includes(c.shape)))
const calculates = (part: string, op: string, ...used: string[]): Test => (s) => !!s.at(part)?.fields.some((f) => f.formula && used.every((u) => formulaFields(f.formula!).includes(u)) && f.formula.steps.some((x) => x.op === op))
const reminds = (part: string, date: string): Test => (s) => viewOf(s, part, ['grid'], (v) => !!v.config.remind && v.config.filters.some((f) => f.field === date && f.op === 'within'))
const linked = (part: string, name: string, target: string): Test => (s) => { const f = field(s.at(part), name); return !!f?.linkTable && f.linkTable === s.at(target)?.name && !f.lookup }
const brings = (part: string, link: string, name: string): Test => (s) => !!s.at(part)?.fields.some((f) => f.lookup?.link === link && f.lookup.field === name)
const spreadOut = (part: string): Test => (s) => HALF.every((m) => field(s.at(part), m)?.cell)
/** 不能撞期的規則；open 是還沒還的也要擋。 */
const guards = (part: string, resource: string, start: string, end: string, open = false): Test => (s) => !!s.at(part)?.rules.some((r) => r.kind === 'overlap' && r.resource === resource && r.start === start && r.end === end && (!open || !!r.open))
const ticked = (name: string, wanted: string[]): Test => async (s) => {
  if (!field(s.at('活動待辦'), name)) return false
  const on = (await s.rows('活動待辦')).filter((r) => r.values[name] === true).map((r) => shown(r, '工作'))
  return on.length === wanted.length && wanted.every((w) => on.includes(w))
}
/** 只看還沒完成的。 */
const unfinished = (v: Table['views'][number]) => v.config.match === 'all' && v.config.filters.some((f) => f.field === '狀態' && (f.op === 'isNot' ? f.value === '完成' : ['is', 'oneOf'].includes(f.op) && !!f.value && !f.value.split('、').includes('完成')))
const every = (...tests: Test[]): Test => async (s) => { for (const t of tests) if (!await t(s)) return false; return true }
const later = (part: string, job: string, was: number): Test => async (s) => shown(await find(s, part, '工作', job), '到期日') > sampleDay(s.today, was)
const TODO = '活動待辦'

const TESTS: Record<string, Test> = {
  '1/import': (s) => !!s.at(TODO),
  '1/edit': async (s) => shown(await find(s, TODO, '工作', '訂便當'), '負責人') === '林小華',
  '1/undo': async (s) => shown(await find(s, TODO, '工作', '訂便當'), '負責人') === '王小明',
  '1/add': async (s) => !!await find(s, TODO, '工作', '準備麥克風'),

  '2/choice': kindIs(TODO, '狀態', 'select'),
  '2/options': (s) => !!s.at(TODO)?.fields.some((f) => f.kind === 'select' && ['高', '中', '低'].every((o) => f.options?.includes(o))),
  '2/date': kindIs(TODO, '到期日', 'date'),
  '2/form': (s) => viewOf(s, TODO, ['form'], (v) => !!v.config.form?.required.includes('負責人')),
  '2/fill': async (s) => (await s.rows(TODO)).some((r) => shown(r, '負責人') && !TASKS.some(([name]) => name === shown(r, '工作'))),
  '2/photo': async (s) => { const f = s.at('場地')?.fields.find((x) => x.kind === 'image'); return !!f && !!shown(await find(s, '場地', '場地', '大禮堂'), f.name) },

  '3/search': ticked('要追', ['寄邀請信', '佈置場地', '寫活動紀錄']),
  '3/filter': (s) => viewOf(s, TODO, ['grid'], (v) => !v.config.search && unfinished(v) && v.config.filters.some((f) => f.field === '到期日' && f.op === 'within' && f.value === '7')),
  '3/soon': ticked('這週做', ['設計海報', '寄邀請信', '訂便當', '印議程', '借投影機']),
  '3/sort': async (s) => shown(await find(s, TODO, '工作', '寫活動紀錄'), '備註').includes('可以延後'),

  '4/connect': linked(TODO, '負責人', '同事名單'),
  '4/lookup': brings(TODO, '負責人', '分機'),
  '4/follow': async (s) => shown(await find(s, '同事名單', '姓名', '王小明'), '分機') === '2345',
  '4/count': (s) => !!s.at('同事名單')?.fields.some((f) => f.rollup && !f.rollup.total && f.rollup.table === s.at(TODO)?.name),

  '5/spread': spreadOut('活動預算'),
  '5/cells': async (s) => { const r = await find(s, '活動預算', '項目', '餐費'); return amount(r, '3月') === 12000 && amount(r, '4月') === 15000 },
  '5/total': (s) => s.at('活動預算')?.layout.totals?.['3月'] === 'sum',
  '5/detail': async (s) => amount(await find(s, '活動預算', '項目', '印刷'), '4月') === 8000,

  '6/kanban': every((s) => viewOf(s, TODO, ['kanban'], (v) => v.config.by === '狀態'), async (s) => shown(await find(s, TODO, '工作', '訂便當'), '狀態') === '完成'),
  '6/gantt': every((s) => viewOf(s, TODO, ['timeline'], (v) => v.config.by === '開始' && v.config.timeline?.end === '到期日'), later(TODO, '佈置場地', 14)),
  '6/bar': every((s) => viewOf(s, '活動預算', ['chart'], (v) => v.config.by === '項目' && v.config.chart?.total?.field === '上限'), async (s) => amount(await find(s, '活動預算', '項目', '餐費'), '上限') >= 50000),
  '6/pie': chart('明細', '項目', '金額', ['pie']),
  '6/slice': async (s) => amount(await find(s, '活動預算', '項目', '場地'), '2月') === 20000,
  '6/table': every(chart('明細', '項目', '金額', ['table']), chart('明細', '月份', '金額', ['table'])),
  '6/gallery': (s) => viewOf(s, '場地', ['gallery']),

  '7/formula': calculates('活動採購', '*', '數量', '單價'),
  '7/remind': reminds(TODO, '到期日'),
  '7/loan': guards('設備借用', '設備', '借出日', '歸還日', true),
  '7/lend': async (s) => { const loans = (await s.rows('設備借用')).filter((r) => shown(r, '設備') === '投影機'); return loans.some((r) => shown(r, '借用人') === '王小明' && !!r.values['歸還日']) && loans.some((r) => shown(r, '借用人') === '李大同') },
  '7/room': guards('會議室預約', '會議室', '開始', '結束'),

  '8/talk': (s) => s.talked(TODO, '佈置場地'),
  '8/share': (s) => viewOf(s, TODO, ['grid'], (v) => v.config.group === '負責人' && !v.mine),
  '8/gate': (s) => s.gated('活動預算', '上限'),
  '8/agree': async (s) => amount(await find(s, '活動預算', '項目', '餐費'), '上限') === 40000,
  // 下載時由 app.ts 記下來。
  '8/export': () => false,

  'lending/pick': linked('借用登記', '設備', '設備清單'),
  'lending/back': every(guards('借用登記', '設備', '借出日', '歸還日', true), async (s) => (await s.rows('借用登記')).some((r) => shown(r, '借用人') === '王小明' && shown(r, '設備') === '投影機' && !!r.values['歸還日'])),
  'lending/due': reminds('借用登記', '預計歸還'),
  'lending/often': (s) => !!s.at('設備清單')?.fields.some((f) => f.rollup && !f.rollup.total) || viewOf(s, '借用登記', ['chart'], (v) => v.config.by === '設備' && !v.config.chart?.total),
  'lending/when': (s) => viewOf(s, '借用登記', ['calendar', 'timeline'], (v) => v.config.by === '借出日'),

  'project/state': async (s) => { const f = field(s.at('專案工作'), '狀態'); return f?.kind === 'select' && !!f.options?.every((o) => STATES.includes(o)) && (await s.rows('專案工作')).filter((r) => !STATES.includes(shown(r, '狀態'))).length === 0 },
  'project/who': every(linked('專案工作', '負責人', '同事名單'), brings('專案工作', '負責人', '分機')),
  'project/cost': calculates('專案工作', '*', '時數', '每小時費用'),
  'project/plan': every((s) => viewOf(s, '專案工作', ['timeline']), later('專案工作', '印海報', 7)),
  'project/mine': (s) => viewOf(s, '專案工作', ['grid'], unfinished),

  'budget/long': spreadOut('講座預算'),
  'budget/typo': async (s) => amount(await find(s, '講座預算', '項目', '印刷'), '3月') === 3000,
  'budget/most': chart('明細', '項目', '金額'),
  'budget/month': chart('明細', '月份', '金額'),
  'budget/left': calculates('講座預算', '-', '上限', '已簽約'),
}
export const testOf = (level: number, scene: string | undefined, step: string) => TESTS[`${level === LEVELS.length ? scene : level}/${step}`]

// ---- 進度 ----

interface Saved { done?: number[]; scenes?: string[]; now?: { run: string; db: string; level: number; scene?: string; today: string; /** 什麼時候開始的。 */ since: string; steps: string[] } }

async function read(db: Db, user: string): Promise<Saved> {
  const { rows: [r] } = await db.query<{ practice: Saved | null }>(`select display -> 'practice' as practice from tabloom.users where id = $1`, [user])
  return r?.practice ?? {}
}
const save = (db: Db, user: string, part: Saved) => db.query(`update tabloom.users set display = display || jsonb_build_object('practice', coalesce(display -> 'practice', '{}') || $2::jsonb) where id = $1`, [user, JSON.stringify(part)])

/** 記下做到的一步；同一步只有第一次回傳 true。 */
async function reach(db: Db, user: string, run: string, step: string) {
  return !!(await db.query(`update tabloom.users set display = jsonb_set(display, '{practice,now,steps}', (display #> '{practice,now,steps}') || to_jsonb($3::text))
    where id = $1 and display #>> '{practice,now,run}' = $2 and not (display #> '{practice,now,steps}') ? $3`, [user, run, step])).rowCount
}
/** 過關只會越來越多，兩個分頁同時送也不會少記。 */
const pass = (db: Db, user: string, key: 'done' | 'scenes', what: number | string) => db.query(`update tabloom.users set display = jsonb_set(display, array['practice', $2],
  (select jsonb_agg(distinct x) from jsonb_array_elements(coalesce(display #> array['practice', $2], '[]') || $3::jsonb) as t (x))) where id = $1`, [user, key, JSON.stringify([what])])

export async function begin(db: Db, user: string, database: string, level: number, scene: string | undefined, today: string) {
  const { rows: [t] } = await db.query<{ since: string }>('select now()::text as since')
  await save(db, user, { now: { since: t!.since, run: randomUUID(), db: database, level, ...(scene && { scene }), today, steps: [] } })
}
export const stop = (db: Db, user: string) => db.query(`update tabloom.users set display = display #- '{practice,now}' where id = $1`, [user])

/** 不是看資料判斷的步驟，例如下載。 */
export async function did(db: Db, user: string, database: string, level: number, step: string) {
  const { now } = await read(db, user)
  if (now?.db === database && now.level === level) await reach(db, user, now.run, step)
}

const mineIn = (cat: Catalog, user: string) => cat.tables.filter((t) => t.practice?.user === user)

/**
 * 第一關匯入的表格要認得出來，之後才會跟著清掉。認錯會刪掉別人的資料，
 * 所以要是這個人開始練習以後自己匯入的，欄位完全一樣，內容也幾乎都是練習檔裡的那幾件。
 */
async function claim(settings: Db, target: Db, cat: Catalog, user: string, since: string) {
  const names = TASK_FIELDS.map(([name]) => name)
  for (const t of cat.tables) {
    if (t.practice || t.sampled || !t.can.alter || !t.primaryKey) continue
    const fields = t.fields.filter((f) => !f.primaryKey)
    if (fields.length !== names.length || !names.every((n) => fields.some((f) => f.name === n))) continue
    const { rows } = await target.query<{ name: string }>(`select ${quote('工作')}::text as name from ${cat.ref(t)} limit ${TASKS.length + 6}`)
    if (rows.length > TASKS.length + 5 || rows.filter((r) => TASKS.some(([name]) => name === r.name)).length < TASKS.length - 2) continue
    const { rowCount } = await settings.query(`select from tabloom.history where database_id = $1 and table_oid = $2 and user_id = $3 and row_id = '' and action = 'import' and at >= $4 limit 1`, [cat.meta.database, await tableOid(target, cat, t), user, since])
    if (!rowCount) continue
    const practice: Practiced = { user, part: TODO, at: new Date().toISOString() }
    await cat.meta.saveSample(t.name, { template: 'practice', group: randomUUID(), ids: [], practice })
    t.practice = practice
  }
}

/** 練習的同事送來一件等同意的修改。 */
export type Send = (table: Table, row: string, values: Record<string, CellValue>, expect: Record<string, CellValue>) => Promise<void>

/** 看做到哪裡，並記下新做到的。 */
export async function look(settings: Db, target: Db, cat: Catalog, user: string, owner: boolean, send: Send): Promise<Practice> {
  const saved = await read(settings, user), now = saved.now?.db === cat.meta.database ? saved.now : undefined
  const done = new Set(saved.done), scenes = new Set(saved.scenes)
  let sheet = PRACTICE_PREFIX + TODO
  const answer = (at: PracticeNow | null): Practice => ({ sheet, done: [...done].sort((a, b) => a - b), scenes: [...scenes], now: at, owner })
  if (!now) return answer(null)
  if (now.level === 1 && !mineIn(cat, user).length) await claim(settings, target, cat, user, now.since)
  const tables = mineIn(cat, user), at = (part: string) => tables.find((t) => t.practice!.part === part)
  // 別人練習的表格他看不到，同名時匯入會說已經有了，所以先換一個檔名。
  if (now.level === 1 && !tables.length) sheet = freeName(sheet, new Set((await target.query<{ name: string }>('select relname as name from pg_class where relnamespace = $1::regnamespace', [quote(cat.schema)])).rows.map((r) => r.name)))
  const cache = new Map<string, Promise<Row[]>>()
  const all = async (part: string): Promise<Row[]> => {
    const t = at(part)
    if (!t?.primaryKey) return []
    // 練習的表只有十幾筆；真的貼了很多進來也只看前面的。
    const { rows } = await target.query<{ id: string }>(`select ${quote(t.primaryKey)}::text as id from ${cat.ref(t)} order by ${quote(t.primaryKey)} limit 500`)
    return getRows(target, cat, t, rows.map((r) => r.id))
  }
  const seen: Seen = { cat, tables, at, today: now.today, rows: (part) => { if (!cache.has(part)) cache.set(part, all(part)); return cache.get(part)! },
    gated: (part, name) => { const t = at(part); return !!t?.gate?.fields.includes(name) },
    talked: async (part, name) => {
      const t = at(part), row = t && (await seen.rows(part)).find((r) => shown(r, '工作') === name)
      return !!row && !!(await settings.query('select from tabloom.comments where database_id = $1 and table_oid = $2 and row_id = $3 and user_id = $4 limit 1', [cat.meta.database, await tableOid(target, cat, t), row.id, user])).rowCount
    } }
  const steps = stepsOf(now.level, now.scene, owner), reached = new Set(now.steps)
  for (const s of steps) {
    if (reached.has(s.id) || s.after && !reached.has(s.after)) continue
    if (!await testOf(now.level, now.scene, s.id)!(seen)) continue
    if (await reach(settings, user, now.run, s.id) && now.level === 8 && s.id === 'gate') {
      const t = at('活動預算')!, row = await find(seen, '活動預算', '項目', '餐費')
      if (row) await send(t, row.id!, { 上限: 40000 }, { 上限: row.values['上限'] ?? null })
    }
    reached.add(s.id)
  }
  if (steps.length && steps.every((s) => reached.has(s.id))) {
    if (now.scene && !scenes.has(now.scene)) { await pass(settings, user, 'scenes', now.scene); scenes.add(now.scene) }
    if (!done.has(now.level)) { await pass(settings, user, 'done', now.level); done.add(now.level) }
  }
  return answer({ level: now.level, ...(now.scene && { scene: now.scene }), steps: steps.filter((s) => reached.has(s.id)).map((s) => s.id), tables: Object.fromEntries(tables.map((t) => [t.practice!.part, t.name])) })
}

// ---- 清掉 ----

/**
 * 直接刪除，不放進「最近刪除的表格」，因為內容都是編造的，也隨時能重來。
 * 使用者自己的表連到練習的表時不動，請他先處理。
 */
export async function clear(tx: Db, load: () => Promise<Catalog>, which: (p: Practiced) => boolean) {
  for (;;) {
    const cat = await load(), mine = cat.tables.filter((t) => t.practice && which(t.practice))
    // 明細表跟著寬表刪除。
    const left = mine.filter((t) => !cat.cellsIn(t.name).length)
    if (!left.length) return
    const from = (t: Table) => [t.name, ...t.fields.flatMap((f) => f.cell?.table ?? [])].flatMap((n) => cat.incomingLinks(n)).filter((l) => l.table !== t && !t.fields.some((f) => f.cell?.table === l.table.name))
    const outside = left.flatMap(from).find((l) => !mine.includes(l.table))
    if (outside) throw new UserError(`「${outside.table.name}」的「${outside.field.name}」連到練習的表格。先刪除那一欄，練習的表格才能換新。`, 409)
    const free = left.find((t) => !from(t).length)
    if (free) { await dropTable(tx, cat, free); continue }
    // 互相連著的，先拿掉其中一欄。
    const loop = from(left[0]!)[0]!
    await dropField(tx, cat, loop.table, loop.field)
  }
}
export const isStale = (p: Practiced, now = Date.now()) => Date.parse(p.at) < now - PRACTICE_DAYS * 86_400_000
