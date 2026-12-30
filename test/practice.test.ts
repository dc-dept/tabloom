import { readFile } from 'node:fs/promises'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { LEVELS, PRACTICE_DAYS, PRACTICE_PREFIX, SCENES, stepsOf, TASK_FIELDS, TASKS, type Practice, type PracticeStep } from '../shared/practice.ts'
import { sampleDay } from '../shared/templates.ts'
import { emptyConfig, type Awaiting, type CellValue, type Database, type DatabaseContents, type Reminder, type RowPage, type ViewConfig } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { setupOf, testOf } from '../server/practice.ts'
import { dropRole } from '../server/roles.ts'

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_practice'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
type Created = Awaited<ReturnType<typeof createApp>>
let app: Created['app'], purgePractice: Created['purgePractice'], auth: Created['auth'], owner: string, mate: string, db: string
const clock = { today: '2027-03-17', timeZone: 'Asia/Taipei' }, day = (n: number) => sampleDay(clock.today, n)

const signUp = async (email: string, admin = false) => `tabloom_session=${(await auth.acceptInvite(await auth.invite(email, admin), 'correct horse battery')).token}`
beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  ;({ app, auth, purgePractice } = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' }))
  owner = await signUp('owner@example.com', true); mate = await signUp('mate@example.com')
  await pool.query(`drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  db = (await ok<Database>('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  await ok('POST', url('members'), { email: 'mate@example.com', access: 'create' })
})
beforeEach(async () => {
  for (const who of [owner, mate]) await ok('DELETE', url('practice'), undefined, who)
  await pool.query(`update tabloom.users set display = display - 'practice'`)
})
afterAll(async () => {
  const { rows } = await pool.query<{ username: string }>('select username from tabloom.members where access is not null')
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
  for (const m of rows) await dropRole(pool, m.username)
  await app.close(); await pool.end()
})

const url = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
async function send(method: Method, path: string, payload?: object, cookie = owner) {
  const res = await app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', cookie } })
  return { status: res.statusCode, body: /json/.test(res.headers['content-type'] as string) ? res.json() : res.body }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, body } = await send(...args)
  expect(body.error, `${args[0]} ${args[1]}`).toBeUndefined()
  expect(status).toBe(200)
  return body
}

/** 一個人練習時會做的事。 */
function hands(who: string) {
  const contents = () => ok<DatabaseContents>('GET', url('tables'), undefined, who)
  const status = () => ok<Practice>('GET', url('practice'), undefined, who)
  const start = (level: number, scene?: string) => ok<{ table: string | null; practice: Practice }>('POST', url('practice'), { level, scene, clock }, who)
  const name = async (part: string) => (await status()).now!.tables[part]!
  const at = async (part: string, ...rest: string[]) => url('tables', await name(part), ...rest)
  const rows = async (part: string) => (await ok<RowPage>('POST', await at(part, 'query'), { match: 'all', filters: [], sorts: [], search: '', limit: 100, offset: 0, clock }, who)).rows
  const id = async (part: string, first: string) => { const r = (await rows(part)).find((x) => Object.values(x.values).includes(first)); expect(r, first).toBeDefined(); return r!.id! }
  const set = async (part: string, first: string, values: Record<string, CellValue>) => ok('POST', await at(part, 'changes'), { update: [{ id: await id(part, first), values }] }, who)
  const add = async (part: string, values: Record<string, CellValue>) => ok('POST', await at(part, 'rows'), { values }, who)
  const field = async (part: string, f: object) => ok('POST', await at(part, 'fields'), f, who)
  const turn = async (part: string, f: string, patch: object) => ok('PATCH', await at(part, 'fields', f), patch, who)
  const view = async (part: string, kind: string, config: Partial<ViewConfig>, mine = false) => ok('POST', await at(part, 'views'), { kind, name: `${kind} ${Math.random()}`, config: { ...emptyConfig(), ...config }, mine }, who)
  const formula = async (part: string, called: string, first: string, op: string, second: string) => ok('PUT', await at(part, 'formulas'), { name: called, formula: { first, steps: [{ op, field: second }] } }, who)
  const rule = async (part: string, r: object) => ok('POST', await at(part, 'rules'), r, who)
  const connect = async (part: string, f: string, to: string) => ok('POST', await at(part, 'fields', f, 'connect'), { to: await name(to), add: false, acceptLoss: 0, same: [], many: false }, who)
  const lookup = async (part: string, link: string, fields: string[]) => ok('PUT', await at(part, 'fields', link, 'lookups'), { fields }, who)
  const count = async (part: string, called: string, from: string, link: string) => ok('PUT', await at(part, 'rollups'), { name: called, rollup: { table: await name(from), link } }, who)
  const spread = async (part: string, called: string) => ok('POST', await at(part, 'spread'), { columns: [1, 2, 3, 4, 5, 6].map((m) => ({ field: `${m}月`, at: `2027-0${m}-01`, measure: '' })), dated: true, by: '月份', values: [{ measure: '', value: '金額' }], name: called }, who)
  const upload = async () => (await ok<{ value: string }>('POST', url('images'), { data: await readFile(new URL('../server/samples/venue-hall.webp', import.meta.url), 'base64') }, who)).value
  const bring = async (called: string, tasks: readonly (readonly unknown[])[] = TASKS) => ok('POST', url('import'), { name: called, fields: TASK_FIELDS.map(([n]) => n), kinds: TASK_FIELDS.map(([, k]) => k), file: `${called}.xlsx`, check: false, timeZone: clock.timeZone,
    rows: tasks.map((t) => t.map((v) => (v && typeof v === 'object' && 'day' in v ? day(v.day as number) : String(v)))) }, who)
  return { who, contents, status, start, name, at, rows, id, set, add, field, turn, view, formula, rule, connect, lookup, count, spread, upload, bring }
}
type Hands = ReturnType<typeof hands>
const until = (n: string): ViewConfig['filters'][number] => ({ field: n, op: 'within', value: '3' })

/** 每一步怎麼做；做完馬上算做到。 */
const DO: Record<string, (h: Hands) => Promise<unknown>> = {
  '1/import': async (h) => h.bring((await h.status()).sheet),
  '1/edit': (h) => h.set('活動待辦', '訂便當', { 負責人: '林小華' }),
  '1/undo': (h) => h.set('活動待辦', '訂便當', { 負責人: '王小明' }),
  '1/add': (h) => h.add('活動待辦', { 工作: '準備麥克風' }),

  '2/choice': (h) => h.turn('活動待辦', '狀態', { kind: 'select' }),
  '2/options': (h) => h.field('活動待辦', { name: '優先', kind: 'select', options: ['高', '中', '低'] }),
  '2/date': (h) => h.turn('活動待辦', '到期日', { kind: 'date' }),
  '2/form': (h) => h.view('活動待辦', 'form', { form: { intro: '', fields: ['工作', '負責人'], required: ['負責人'] } }),
  '2/fill': (h) => h.add('活動待辦', { 工作: '買膠帶', 負責人: '王小明' }),
  '2/photo': async (h) => { await h.field('場地', { name: '照片', kind: 'image' }); await h.set('場地', '大禮堂', { 照片: await h.upload() }) },

  '3/search': async (h) => { for (const t of ['寄邀請信', '佈置場地', '寫活動紀錄']) await h.set('活動待辦', t, { 要追: true }) },
  '3/filter': (h) => h.view('活動待辦', 'grid', { filters: [{ field: '到期日', op: 'within', value: '7' }, { field: '狀態', op: 'isNot', value: '完成' }] }, true),
  '3/soon': async (h) => { for (const t of ['設計海報', '寄邀請信', '訂便當', '印議程', '借投影機']) await h.set('活動待辦', t, { 這週做: true }) },
  '3/sort': (h) => h.set('活動待辦', '寫活動紀錄', { 備註: '可以延後' }),

  '4/connect': (h) => h.connect('活動待辦', '負責人', '同事名單'),
  '4/lookup': (h) => h.lookup('活動待辦', '負責人', ['分機']),
  '4/follow': (h) => h.set('同事名單', '王小明', { 分機: '2345' }),
  '4/count': (h) => h.count('同事名單', '幾件', '活動待辦', '負責人'),

  '5/spread': (h) => h.spread('活動預算', '每月金額'),
  '5/cells': (h) => h.set('活動預算', '餐費', { '3月': 12000, '4月': 15000 }),
  '5/total': async (h) => ok('PUT', await h.at('活動預算', 'layout'), { totals: { '3月': 'sum' } }, h.who),
  '5/detail': (h) => h.set('明細', '80000', { 金額: 8000 }).catch(async () => h.set('明細', 80000 as never, { 金額: 8000 })),

  '6/kanban': async (h) => { await h.view('活動待辦', 'kanban', { by: '狀態' }); await h.set('活動待辦', '訂便當', { 狀態: '完成' }) },
  '6/gantt': async (h) => { await h.view('活動待辦', 'timeline', { by: '開始', timeline: { end: '到期日' } }); await h.set('活動待辦', '佈置場地', { 到期日: day(17) }) },
  '6/bar': async (h) => { await h.view('活動預算', 'chart', { by: '項目', chart: { shape: 'bar', total: { op: 'sum', field: '上限' } } }); await h.set('活動預算', '餐費', { 上限: 52000 }) },
  '6/pie': async (h) => { await h.view('明細', 'chart', { by: '項目', chart: { shape: 'pie', total: { op: 'sum', field: '金額' } } }); await h.set('活動預算', '場地', { '2月': 20000 }) },
  '6/table': (h) => h.view('明細', 'chart', { by: '項目', chart: { shape: 'table', split: '月份', total: { op: 'sum', field: '金額' } } }),
  '6/gallery': (h) => h.view('場地', 'gallery', {}),

  '7/formula': (h) => h.formula('活動採購', '金額', '數量', '*', '單價'),
  '7/remind': (h) => h.view('活動待辦', 'grid', { filters: [until('到期日')], remind: true }),
  '7/loan': (h) => h.rule('設備借用', { kind: 'overlap', resource: '設備', start: '借出日', end: '歸還日', open: true }),
  '7/lend': async (h) => {
    const again = { 借用人: '李大同', 設備: await h.id('設備', '投影機'), 借出日: day(1) }
    expect(await send('POST', await h.at('設備借用', 'rows'), { values: again }, h.who)).toMatchObject({ status: 409 })
    await h.set('設備借用', '王小明', { 歸還日: day(0) })
    await h.add('設備借用', again)
  },
  '7/room': (h) => h.rule('會議室預約', { kind: 'overlap', resource: '會議室', start: '開始', end: '結束' }),

  '8/talk': async (h) => ok('POST', await h.at('活動待辦', 'rows', await h.id('活動待辦', '佈置場地'), 'comments'), { text: '記得帶膠帶', to: [] }, h.who),
  '8/share': (h) => h.view('活動待辦', 'grid', { group: '負責人' }),
  '8/gate': async (h) => ok('PUT', await h.at('活動預算', 'gate'), { fields: ['上限'], add: false, del: false, only: null, people: [] }, h.who),
  '8/agree': async (h) => {
    const { list } = await ok<{ list: (Awaiting & { id: string; version: string })[] }>('GET', url('proposals'), undefined, h.who)
    expect(list).toHaveLength(1)
    await ok('POST', url('proposals', 'decide'), { items: list.map(({ id, version }) => ({ id, version })), ok: true }, h.who)
  },
  '8/export': async (h) => ok('POST', await h.at('活動待辦', 'export'), { match: 'all', filters: [], sorts: [], search: '', fields: ['工作'], ...clock }, h.who),

  'lending/pick': (h) => h.connect('借用登記', '設備', '設備清單'),
  'lending/back': async (h) => { await h.set('借用登記', day(-4), { 歸還日: day(0) }); await h.rule('借用登記', { kind: 'overlap', resource: '設備', start: '借出日', end: '歸還日', open: true }) },
  'lending/due': (h) => h.view('借用登記', 'grid', { filters: [until('預計歸還')], remind: true }),
  'lending/often': (h) => h.view('借用登記', 'chart', { by: '設備', chart: { shape: 'bar' } }),
  'lending/when': (h) => h.view('借用登記', 'calendar', { by: '借出日' }),

  'project/state': async (h) => {
    for (const [job, state] of [['做海報', '進行中'], ['印海報', '未開始'], ['訂場地', '完成']] as const) await h.set('專案工作', job, { 狀態: state })
    await h.turn('專案工作', '狀態', { kind: 'select', options: ['未開始', '進行中', '完成'].map((name) => ({ name })) })
  },
  'project/who': async (h) => { await h.connect('專案工作', '負責人', '同事名單'); await h.lookup('專案工作', '負責人', ['分機']) },
  'project/cost': (h) => h.formula('專案工作', '費用', '每小時費用', '*', '時數'),
  'project/plan': async (h) => { await h.view('專案工作', 'timeline', { by: '開始', timeline: { end: '到期日' } }); await h.set('專案工作', '印海報', { 到期日: day(9) }) },
  'project/mine': (h) => h.view('專案工作', 'grid', { filters: [{ field: '狀態', op: 'isNot', value: '完成' }] }),

  'budget/long': (h) => h.spread('講座預算', '講座每月金額'),
  'budget/typo': (h) => h.set('講座預算', '印刷', { '3月': 3000 }),
  'budget/most': (h) => h.view('明細', 'chart', { by: '項目', chart: { shape: 'pie', total: { op: 'sum', field: '金額' } } }),
  'budget/month': (h) => h.view('明細', 'chart', { by: '月份', chart: { shape: 'column', total: { op: 'sum', field: '金額' } } }),
  'budget/left': (h) => h.formula('講座預算', '還剩', '上限', '-', '已簽約'),
}

const STEPS = [...LEVELS.slice(0, -1).map((l) => [l.no, undefined, l.steps] as const), ...SCENES.map((s) => [LEVELS.length, s.id, s.steps] as const)]
const key = (level: number, scene: string | undefined, step: string) => `${scene ?? level}/${step}`

test('每一步都有檢查，提到的表格都真的會建立', () => {
  for (const [level, scene, steps] of STEPS) {
    expect(new Set(steps.map((s) => s.id)).size).toBe(steps.length)
    const made = setupOf(level, scene).tables, parts = new Set(made.map((t) => t.name))
    for (const s of steps) {
      expect(testOf(level, scene, s.id), key(level, scene, s.id)).toBeDefined()
      if (s.at && s.at !== '明細' && level > 1) expect(parts, s.goal).toContain(s.at)
      if (s.after) expect((steps as PracticeStep[]).slice(0, (steps as PracticeStep[]).indexOf(s)).map((x) => x.id)).toContain(s.after)
    }
    // 編造的內容不會帶到別的地方：連過去的都找得到。
    for (const t of made) for (const r of t.rows) expect(r, t.name).toHaveLength(t.fields.length)
  }
})

test.each(STEPS.map(([level, scene, steps]) => [key(level, scene, ''), level, scene, steps] as const))('%s 沒做的不算，做一步算一步', async (_, level, scene, steps) => {
  const h = hands(owner)
  expect((await h.start(level, scene)).practice).toMatchObject({ done: [], now: { level, steps: [] }, owner: true })
  for (const [i, s] of steps.entries()) {
    expect((await h.status()).now!.steps, `還沒做「${s.goal}」`).toEqual(steps.slice(0, i).map((x) => x.id))
    await DO[key(level, scene, s.id)]!(h)
    const now = await h.status()
    expect(now.now!.steps, `做完「${s.goal}」`).toEqual(steps.slice(0, i + 1).map((x) => x.id))
    expect(now.done).toEqual(i === steps.length - 1 ? [level] : [])
  }
  const { scenes, now } = await h.status()
  expect(scenes).toEqual(scene ? [scene] : [])
  // 每一張都收在同一組，也都清得掉，自己攤開的明細表也是。
  const { tables, groups } = await h.contents()
  expect(tables.length).toBeGreaterThan(0)
  expect(Object.keys(now!.tables)).toHaveLength(tables.length)
  for (const t of tables) { expect(groups[t.name]).toBe('練習'); expect(t.sampled).toBeUndefined() }
  // 重來就全部換新，過了的仍然記得。
  expect((await h.start(level, scene)).practice).toMatchObject({ done: [level], now: { steps: [] } })
  expect((await ok<Practice>('DELETE', url('practice'))).now).toBeNull()
  expect((await h.contents()).tables).toEqual([])
  expect((await pool.query(`select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1 and c.relkind = 'r'`, [SCHEMA])).rowCount).toBe(0)
  expect((await h.status()).done).toEqual([level])
})

test('別的同事看不到你練習的表格，管理者也看不到，各練各的', async () => {
  const a = hands(mate), b = hands(owner)
  await a.start(6)
  const names = (await a.contents()).tables.map((t) => t.name)
  expect(names).toContain(`${PRACTICE_PREFIX}活動待辦`)
  expect((await b.contents()).tables).toEqual([])
  expect((await send('POST', url('tables', names[0]!, 'query'), { match: 'all', filters: [], sorts: [], search: '', limit: 1, offset: 0, clock })).status).toBe(404)
  await b.start(7)
  await DO['7/remind']!(b)
  expect(await ok<Reminder[]>('POST', url('reminders'), clock, mate)).toEqual([])
  expect((await ok<Reminder[]>('POST', url('reminders'), clock)).length).toBe(1)
  // 同名的換一個名稱；清掉自己的，不會動到別人的。
  expect((await b.name('活動待辦'))).toBe(`${PRACTICE_PREFIX}活動待辦 2`)
  await ok('DELETE', url('practice'))
  expect((await a.contents()).tables.map((t) => t.name)).toEqual(names)
  // 不是管理者的人沒有要管理者才能做的那兩步。
  await a.start(8)
  for (const s of stepsOf(8, undefined, false)) await DO[`8/${s.id}`]!(a)
  expect(await a.status()).toMatchObject({ done: [8], owner: false })
})

test('第一關只認得自己剛匯入的練習檔；已經有同名的，檔名先換好', async () => {
  const h = hands(owner)
  await hands(mate).start(2)
  await h.bring('自己的待辦')
  await h.start(1)
  expect(await h.status()).toMatchObject({ sheet: `${PRACTICE_PREFIX}活動待辦 2`, now: { steps: [], tables: {} } })
  await h.bring('別的內容', TASKS.map(([, ...rest], i) => [`工作 ${i}`, ...rest]))
  expect((await h.status()).now!.steps).toEqual([])
  // 開始之前就匯入、內容一樣的，是他自己的表，不能當成練習的清掉。
  expect((await h.contents()).tables.every((t) => !t.practice)).toBe(true)
  await h.bring((await h.status()).sheet)
  expect((await h.status()).now).toMatchObject({ steps: ['import'], tables: { 活動待辦: `${PRACTICE_PREFIX}活動待辦 2` } })
  await ok('DELETE', url('practice'))
  expect((await h.contents()).tables.map((t) => t.name).sort()).toEqual(['別的內容', '自己的待辦'].sort())
  for (const t of ['別的內容', '自己的待辦']) await ok('DELETE', url('tables', t))
})

test('自己的表連到練習的表時先說清楚，不會跟著刪掉', async () => {
  const h = hands(owner)
  await h.start(4)
  const { name } = await ok<{ name: string }>('POST', url('tables'), { name: '真的名單', fields: [{ name: '姓名', kind: 'text' }, { name: '找誰', kind: 'link', linkTable: await h.name('同事名單') }] })
  const { status, body } = await send('POST', url('practice'), { level: 5, clock })
  expect(status).toBe(409)
  expect(body.error).toBe('「真的名單」的「找誰」連到練習的表格。先刪除那一欄，練習的表格才能換新。')
  expect((await h.status()).now).toMatchObject({ level: 4 })
  await ok('DELETE', url('tables', name, 'fields', '找誰'))
  await h.start(5)
  expect((await h.contents()).tables.map((t) => t.name).sort()).toEqual([`${PRACTICE_PREFIX}活動預算`, '真的名單'].sort())
  await ok('DELETE', url('tables', name))
})

test('練習的表互相連成一圈，也清得掉', async () => {
  const h = hands(owner)
  await h.start(4)
  await DO['4/connect']!(h)
  await h.field('同事名單', { name: '最急的', kind: 'link', linkTable: await h.name('活動待辦') })
  await ok('DELETE', url('practice'))
  expect((await h.contents()).tables).toEqual([])
})

test('顯示方式改了，進度還在；進度不會跟著個人資料送出去', async () => {
  const h = hands(owner)
  await h.start(1)
  await ok('PUT', '/api/me/display', { mode: 'dark', size: 100, density: 'normal', theme: null })
  expect((await h.status()).now).toMatchObject({ level: 1 })
  expect(JSON.stringify(await ok('GET', '/api/me'))).not.toContain('practice')
})

test('只能看的人不能練，關卡和情境要對得上', async () => {
  for (const body of [{ level: 9 }, { level: 1, scene: 'budget' }, { level: 9, scene: '別的' }, { level: 10 }]) expect((await send('POST', url('practice'), { ...body, clock })).status).toBeGreaterThanOrEqual(400)
  const viewer = await signUp('viewer@example.com')
  await ok('POST', url('members'), { email: 'viewer@example.com', access: 'view' })
  expect((await send('POST', url('practice'), { level: 1, clock }, viewer)).status).toBe(403)
  expect((await ok<Practice>('GET', url('practice'), undefined, viewer))).toMatchObject({ now: null, done: [] })
})

test(`${PRACTICE_DAYS} 天沒有接著練就清掉`, async () => {
  const h = hands(owner)
  await h.start(6); await hands(mate).start(3)
  await pool.query(`update tabloom.views set config = jsonb_set(config, '{sample,practice,at}', to_jsonb((now() - interval '31 days')::text)) where config #> '{sample,practice}' is not null and config #>> '{sample,practice,user}' = (select id::text from tabloom.users where email = 'owner@example.com')`)
  await purgePractice()
  expect((await h.contents()).tables).toEqual([])
  expect((await hands(mate).contents()).tables).toHaveLength(1)
})
