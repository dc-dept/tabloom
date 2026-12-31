import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { FILES, LEVELS, PRACTICE_DAYS, PRACTICE_PREFIX, RUN_FIELDS, SHEET, stepsOf, TWICE, type Practice } from '../shared/learn/practice.ts'
import { readBooks } from '../shared/import/givens.ts'
import { trace } from '../shared/import/lineage.ts'
import { noChoices, planMoving, twinKey } from '../shared/import/moving.ts'
import { writeXlsx } from '../shared/import/writeXlsx.ts'
import { sampleDay } from '../shared/learn/templates.ts'
import { emptyConfig, type Awaiting, type CellValue, type Database, type DatabaseContents, type Reminder, type RowPage, type ViewConfig } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { setupOf, testOf } from '../server/learn/practice.ts'
import { dropRole } from '../server/access/roles.ts'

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
  await ok('POST', url('members'), { email: 'mate@example.com', access: 'edit' })
})
beforeEach(async () => {
  for (const who of [owner, mate]) await ok('DELETE', url('practice'), undefined, who)
  await pool.query(`update tabloom.users set display = display - 'practice' - 'lessons'`)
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
  const start = (level: number) => ok<{ table: string | null; practice: Practice }>('POST', url('practice'), { level, clock }, who)
  const name = async (part: string) => (await status()).now!.tables[part]!
  const at = async (part: string, ...rest: string[]) => url('tables', await name(part), ...rest)
  const rows = async (part: string) => (await ok<RowPage>('POST', await at(part, 'query'), { match: 'all', filters: [], sorts: [], search: '', limit: 100, offset: 0, clock }, who)).rows
  const id = async (part: string, first: string) => { const r = (await rows(part)).find((x) => Object.values(x.values).includes(first)); expect(r, first).toBeDefined(); return r!.id! }
  const set = async (part: string, first: string, values: Record<string, CellValue>) => ok('POST', await at(part, 'changes'), { update: [{ id: await id(part, first), values }] }, who)
  const add = async (part: string, values: Record<string, CellValue>) => ok('POST', await at(part, 'rows'), { values }, who)
  const field = async (part: string, f: object) => ok('POST', await at(part, 'fields'), f, who)
  const turn = async (part: string, f: string, patch: object) => ok('PATCH', await at(part, 'fields', f), patch, who)
  const view = async (part: string, kind: string, config: Partial<ViewConfig>, mine = false) => ok('POST', await at(part, 'views'), { kind, name: `${kind} ${Math.random()}`, config: { ...emptyConfig(), ...config }, mine }, who)
  const rule = async (part: string, r: object) => ok('POST', await at(part, 'rules'), r, who)
  const connect = async (part: string, f: string, to: string) => ok('POST', await at(part, 'fields', f, 'connect'), { to: await name(to), add: false, acceptLoss: 0, same: [], many: false }, who)
  const count = async (part: string, called: string, from: string, link: string, more: object) => ok('PUT', await at(part, 'rollups'), { name: called, rollup: { table: await name(from), link, ...more } }, who)
  const bring = async (called: string, rows_: readonly (readonly unknown[])[] = SHEET) => ok('POST', url('import'), { name: called, fields: RUN_FIELDS.map(([n]) => n), kinds: RUN_FIELDS.map(([, k]) => k), file: `${called}.xlsx`, check: false, timeZone: clock.timeZone,
    rows: rows_.map((t) => t.map((v) => (v && typeof v === 'object' && 'day' in v ? day(v.day as number) : String(v)))) }, who)
  return { who, contents, status, start, name, at, rows, id, set, add, field, turn, view, rule, connect, count, bring }
}
type Hands = ReturnType<typeof hands>
const is = (field: string, value: string): ViewConfig['filters'][number] => ({ field, op: 'is', value })
const RUN = '測試紀錄', SPEC = '規格', JOB = '工作單', SAY = '對外說法'

/** 第十關的四份舊檔案，照「一次搬好幾份」的方式搬；keep 是客戶名單以第幾份為準。 */
async function moveOlds(h: Hands, keep: number) {
  const { sheets } = await h.status()
  const givens = await readBooks(await Promise.all(FILES[10]!.map(async (f, i) => ({ name: `${sheets[i]}.xlsx`, bytes: new Uint8Array(await writeXlsx(f.fields.map(([n]) => n), f.fields.map(([, k]) => k), f.rows.map((r) => r.map(String))).arrayBuffer()) }))))
  const lineage = trace(givens), { existing, files } = { existing: (await h.contents()).tables.map((t) => t.name), files: givens.map((g) => g.file) }
  expect(planMoving(lineage, noChoices(), { files, existing }).waits, '兩份客戶名單要先請人決定').toHaveLength(1)
  const { request } = planMoving(lineage, { ...noChoices(), keep: { [twinKey(lineage.twins[0]!)]: keep } }, { files, existing })
  return ok('POST', url('books'), { ...request, check: false, timeZone: 'Asia/Taipei' }, h.who)
}

/** 每一步怎麼做；做完馬上算做到。 */
const DO: Record<string, (h: Hands) => Promise<unknown>> = {
  '1/import': async (h) => h.bring((await h.status()).sheets[0]!),
  '1/slip': (h) => h.set(RUN, 'SP-032 第 1 次', { 實測值: 0 }),
  '1/undo': (h) => h.set(RUN, 'SP-032 第 1 次', { 實測值: 84.3 }),
  '1/edit': (h) => h.set(RUN, 'SP-039 第 2 次', { 實測值: 4.5 }),
  '1/add': (h) => h.add(RUN, { 測試: 'SP-032 第 3 次', 實測值: 84.6 }),

  '2/choice': (h) => h.turn(RUN, '結果', { kind: 'select' }),
  '2/merge': async (h) => {
    for (const r of await h.rows(RUN)) await ok('POST', await h.at(RUN, 'changes'), { update: [{ id: r.id, values: { 結果: ['OK', '過了', 'pass', '達標'].includes(r.values['結果'] as string) ? '達標' : '未達標' } }] }, h.who)
    await h.turn(RUN, '結果', { options: [{ name: '達標' }, { name: '未達標' }] })
  },
  '2/form': (h) => h.view(RUN, 'form', { form: { intro: '', fields: ['測試', '結果', '原因'], required: ['測試'], must: { 原因: { field: '結果', op: 'is', values: ['未達標'] } } } }),
  '2/fill': (h) => h.add(RUN, { 測試: 'SP-041 第 4 次', 結果: '未達標', 原因: '背景整理太久' }),

  '3/filter': (h) => h.view(SPEC, 'grid', { filters: [is('結果', '未達標')] }, true),
  '3/group': async (h) => { const v = (await h.contents()).tables[0]!.views.find((x) => x.kind === 'grid')!; await ok('PATCH', url('views', v.id), { config: { ...v.config, group: '負責人' } }, h.who) },
  '3/who': async (h) => { for (const s of ['SP-032', 'SP-041']) await h.set(SPEC, s, { 優先: true }) },

  '4/need': (h) => h.connect(SPEC, '需求', '需求'),
  '4/spec': (h) => h.connect(JOB, '規格', '規格'),
  '4/miss': async (h) => h.set(JOB, 'FW-140', { 規格: await h.id(SPEC, 'SP-032') }),
  '4/count': (h) => h.count('需求', '達標幾條', SPEC, '需求', { only: { field: '結果', value: '達標' } }),

  '5/wide': async (h) => {
    await ok('PUT', await h.at('高溫速度', 'sets'), { sets: [{ id: 's1', name: '', parts: [{ field: '寫入%' }, { field: '讀取%', before: ' / ' }] }] }, h.who)
    await h.view('高溫速度', 'wide', { wide: { rows: ['溫度'], column: '容量', cells: ['寫入%', '讀取%'], sets: ['s1'] } })
  },
  '5/mark': async (h) => ok('PUT', await h.at('高溫速度', 'marks'), { marks: [{ field: '寫入%', op: 'lt', value: '90', color: 7, row: false }] }, h.who),
  '5/cells': (h) => h.add('高溫速度', { 溫度: '45°C', 容量: '8TB', '寫入%': 84, '讀取%': 93 }),
  '5/fix': (h) => h.set('高溫速度', '9.8', { '寫入%': 98 }),
  '5/turn': (h) => h.view('高溫速度', 'wide', { wide: { rows: ['容量'], column: '溫度', cells: ['寫入%', '讀取%'], sets: ['s1'] } }),

  '6/gantt': async (h) => { await h.view(JOB, 'timeline', { by: '開始日', timeline: { end: '預計完成日' } }); await h.set(JOB, '過熱降速', { 預計完成日: day(7) }) },
  '6/order': (h) => h.set(JOB, '連續寫入測試', { 開始日: day(8), 預計完成日: day(11) }),
  '6/bar': (h) => h.view('變更單', 'chart', { by: '單號', chart: { shape: 'bar', total: { op: 'sum', field: '等了幾天' } } }),

  '7/old': async (h) => { for (const n of [1, 2, 3]) await h.set(RUN, `SP-032 第 ${n} 次`, { 不採用: true }) },
  '7/worst': (h) => h.count(SPEC, '最差實測', RUN, '規格', { total: { op: 'min', field: '實測值' }, only: { field: '不採用', value: 'false' } }),
  '7/margin': async (h) => ok('PUT', await h.at(SPEC, 'formulas'), { name: '餘裕', formula: { first: '最差實測', steps: [{ op: '-', field: '目標' }], needAll: true } }, h.who),
  '7/judge': async (h) => {
    await ok('PUT', await h.at(SPEC, 'formulas'), { name: '判定', formula: { first: '餘裕', steps: [], bands: [{ from: '0', label: '達標' }], below: '未達標' } }, h.who)
    // 還沒測的留空白，不能寫成未達標。
    expect((await h.rows(SPEC)).map((r) => [r.values['規格'], r.values['判定']])).toEqual([['SP-032', '達標'], ['SP-034', '達標'], ['SP-043', null]])
  },
  '7/twice': async (h) => { await h.rule(RUN, { kind: 'unique', fields: ['測試'] }); expect(await send('POST', await h.at(RUN, 'rows'), { values: { 測試: 'SP-032 第 4 次' } }, h.who)).toMatchObject({ status: 409 }) },

  '8/spare': (h) => h.set(SAY, '過熱不降速', { 餘裕: 0.8 }),
  '8/say': async (h) => { expect((await h.rows(SAY))[0]!.values['保守值']).toMatch(/^91(\.0)?$/); await h.set(SAY, '過熱不降速', { 對外說法: '45°C 維持 91% 以上', 狀態: '可以對外' }) },
  '8/reply': (h) => h.view(SAY, 'grid', { filters: [is('客戶', '海豚雲端'), is('狀態', '可以對外')] }),
  '8/refuse': async (h) => {
    const { list } = await ok<{ list: (Awaiting & { id: string; version: string })[] }>('GET', url('proposals'), undefined, h.who)
    expect(list).toHaveLength(1)
    await ok('POST', url('proposals', 'decide'), { items: list.map(({ id, version }) => ({ id, version })), ok: false, reason: '最差只有 91.8' }, h.who)
  },

  '9/ask': (h) => h.add('客戶改需求', { 改了什麼: '過熱不降速', 改成什麼: '50°C', 客戶: '海豚雲端' }),
  '9/mark': async (h) => { for (const s of ['SP-031', 'SP-032', 'SP-033', 'SP-034']) await h.set(SPEC, s, { 要重新確認: true }) },
  '9/plan': async (h) => { await h.set(JOB, '過熱降速', { 預計完成日: day(7) }); await h.set(JOB, '連續寫入測試', { 開始日: day(8), 預計完成日: day(11) }) },
  '9/answer': async (h) => {
    // 先答應 50°C 的不算。
    await h.set(SAY, '過熱不降速', { 對外說法: '50°C 維持 91% 以上' })
    expect((await h.status()).now!.steps).not.toContain('answer')
    await h.set(SAY, '過熱不降速', { 對外說法: '45°C 維持 91% 以上，50°C 還在驗證' })
  },

  // 選錯了一份也能繼續，下一步再改過來。
  '10/move': (h) => moveOlds(h, 0),
  '10/list': async (h) => { expect(await h.rows('客戶名單')).toHaveLength(5); await h.set('客戶名單', '山貓伺服器', { 業務: '周以恆' }) },
  '10/need': (h) => h.connect('客戶需求', '客戶', '客戶名單'),
  '10/run': (h) => h.connect(RUN, '需求', '客戶需求'),
  '10/merge': async (h) => {
    const twice = (await h.rows(RUN)).filter((r) => r.values['測試'] === TWICE)
    expect(twice).toHaveLength(2)
    // 還有重複的，擋不起來。
    expect((await send('POST', await h.at(RUN, 'rules'), { kind: 'unique', fields: ['測試'] }, h.who)).status).toBeGreaterThanOrEqual(400)
    await ok('POST', await h.at(RUN, 'changes'), { remove: [twice[1]!.id] }, h.who)
  },
  '10/guard': (h) => h.rule(RUN, { kind: 'unique', fields: ['測試'] }),
}

test('每一步都有檢查，提到的表格都真的會建立', () => {
  for (const { no, steps } of LEVELS) {
    expect(new Set(steps.map((s) => s.id)).size).toBe(steps.length)
    const made = setupOf(no).tables, parts = new Set(made.map((t) => t.name))
    if (FILES[no]) for (const s of steps) if (s.at) expect(FILES[no].map((f) => f.part)).toContain(s.at)
    for (const s of steps) {
      expect(testOf(no, s.id), `${no}/${s.id}`).toBeDefined()
      if (s.at && !FILES[no]) expect(parts, s.goal).toContain(s.at)
      if (s.after) expect(steps.slice(0, steps.indexOf(s)).map((x) => x.id)).toContain(s.after)
    }
    for (const t of made) for (const r of t.rows) expect(r, t.name).toHaveLength(t.fields.length)
  }
})

test.each(LEVELS.map(({ no, steps }) => [no, steps] as const))('第 %s 關：沒做的不算，做一步算一步', async (level, steps) => {
  const h = hands(owner)
  expect((await h.start(level)).practice).toMatchObject({ done: [], now: { level, steps: [] }, owner: true })
  for (const [i, s] of steps.entries()) {
    expect((await h.status()).now!.steps, `還沒做「${s.goal}」`).toEqual(steps.slice(0, i).map((x) => x.id))
    await DO[`${level}/${s.id}`]!(h)
    const now = await h.status()
    expect(now.now!.steps, `做完「${s.goal}」`).toEqual(steps.slice(0, i + 1).map((x) => x.id))
    expect(now.done).toEqual(i === steps.length - 1 ? [level] : [])
  }
  // 每一張都收在同一組，也都清得掉。
  const { now } = await h.status(), { tables, groups } = await h.contents()
  expect(tables.length).toBeGreaterThan(0)
  expect(Object.keys(now!.tables)).toHaveLength(tables.length)
  for (const t of tables) { expect(groups[t.name]).toBe('練習'); expect(t.sampled).toBeUndefined() }
  // 重來就全部換新，過了的仍然記得。
  expect((await h.start(level)).practice).toMatchObject({ done: [level], now: { steps: [] } })
  expect((await ok<Practice>('DELETE', url('practice'))).now).toBeNull()
  expect((await h.contents()).tables).toEqual([])
  expect((await pool.query(`select from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1 and c.relkind = 'r'`, [SCHEMA])).rowCount).toBe(0)
  expect((await h.status()).done).toEqual([level])
}, 30_000)

test('別的同事看不到你練習的表格，管理者也看不到，各練各的', async () => {
  const a = hands(mate), b = hands(owner)
  await a.start(7)
  const names = (await a.contents()).tables.map((t) => t.name)
  expect(names).toContain(`${PRACTICE_PREFIX}規格`)
  expect((await b.contents()).tables).toEqual([])
  expect((await send('POST', url('tables', names[0]!, 'query'), { match: 'all', filters: [], sorts: [], search: '', limit: 1, offset: 0, clock })).status).toBe(404)
  await b.start(6)
  await b.view(JOB, 'grid', { filters: [{ field: '預計完成日', op: 'within', value: '3' }], remind: true })
  expect(await ok<Reminder[]>('POST', url('reminders'), clock, mate)).toEqual([])
  expect((await ok<Reminder[]>('POST', url('reminders'), clock)).length).toBe(1)
  // 同名的換一個名稱；清掉自己的，不會動到別人的。
  await b.start(3)
  expect(await b.name(SPEC)).toBe(`${PRACTICE_PREFIX}規格 2`)
  await ok('DELETE', url('practice'))
  expect((await a.contents()).tables.map((t) => t.name)).toEqual(names)
  // 不是管理者的人沒有要管理者才能做的那一步。
  await a.start(8)
  for (const s of stepsOf(8, false)) await DO[`8/${s.id}`]!(a)
  expect(await a.status()).toMatchObject({ done: [8], owner: false })
})

test('以前那九關過了的不算進來', async () => {
  await pool.query(`update tabloom.users set display = display || '{"practice": {"done": [1, 2, 3], "now": {"level": 4}}}'`)
  expect(await hands(owner).status()).toMatchObject({ done: [], now: null })
  expect(JSON.stringify(await ok('GET', '/api/me'))).not.toContain('practice')
})

test('第一關只認得自己剛匯入的練習檔；已經有同名的，檔名先換好', async () => {
  const h = hands(owner)
  await hands(mate).start(2)
  await h.bring('自己的測試')
  await h.start(1)
  expect(await h.status()).toMatchObject({ sheets: [`${PRACTICE_PREFIX}測試紀錄 2`], now: { steps: [], tables: {} } })
  await h.bring('別的內容', SHEET.map(([, ...rest], i) => [`別的 ${i}`, ...rest]))
  expect((await h.status()).now!.steps).toEqual([])
  // 開始之前就匯入、內容一樣的，是他自己的表，不能當成練習的清掉。
  expect((await h.contents()).tables.every((t) => !t.practice)).toBe(true)
  await h.bring((await h.status()).sheets[0]!)
  expect((await h.status()).now).toMatchObject({ steps: ['import'], tables: { 測試紀錄: `${PRACTICE_PREFIX}測試紀錄 2` } })
  await ok('DELETE', url('practice'))
  expect((await h.contents()).tables.map((t) => t.name).sort()).toEqual(['別的內容', '自己的測試'].sort())
  for (const t of ['別的內容', '自己的測試']) await ok('DELETE', url('tables', t))
})

test('改錯了還沒復原就離開：退回上一步，內容放回去；已經復原的不動', async () => {
  const h = hands(owner), redo = () => ok('PUT', url('practice')), value = async () => (await h.rows(RUN)).find((r) => r.values['測試'] === 'SP-032 第 1 次')!.values['實測值']
  await h.start(1)
  for (const s of ['import', 'slip']) { await DO[`1/${s}`]!(h); await h.status() }
  expect((await redo()).now.steps).toEqual(['import'])
  expect(Number(await value())).toBe(84.3)
  for (const s of ['slip', 'undo']) { await DO[`1/${s}`]!(h); await h.status() }
  expect((await redo()).now.steps).toEqual(['import', 'slip', 'undo'])
  await ok('DELETE', url('practice'))
})

test('舊資料選業務那份，名單就對了；分幾次匯入也認得出來，別人看不到', async () => {
  const h = hands(owner)
  await h.start(10)
  await moveOlds(h, 1)
  expect((await h.status()).now!.steps).toEqual(['move', 'list'])
  expect((await hands(mate).contents()).tables).toEqual([])
  // 別人練同一關時，檔名先換好，才不會說已經有了。
  await hands(mate).start(10)
  expect((await hands(mate).status()).sheets).toEqual(['我的客戶名單', '業務的客戶名單 2', '客戶需求 2', '測試紀錄 2'].map((n) => PRACTICE_PREFIX + n))
  await moveOlds(hands(mate), 1)
  expect((await hands(mate).status()).now!.steps).toEqual(['move', 'list'])

  await h.start(10)
  const { sheets } = await h.status()
  for (const [i, f] of FILES[10]!.entries()) {
    await ok('POST', url('import'), { name: sheets[i], fields: f.fields.map(([n]) => n), kinds: f.fields.map(([, k]) => k), rows: f.rows, check: false, timeZone: 'Asia/Taipei' })
    await h.status()
  }
  const { now } = await h.status()
  expect(now!.steps).toContain('move')
  // 兩份名單都留著時也都清得掉。
  await ok('DELETE', url('practice'))
  expect((await h.contents()).tables).toEqual([])
}, 60_000)

test('自己的表連到練習的表時先說清楚，不會跟著刪掉', async () => {
  const h = hands(owner)
  await h.start(4)
  const { name } = await ok<{ name: string }>('POST', url('tables'), { name: '真的名單', fields: [{ name: '姓名', kind: 'text' }, { name: '找誰', kind: 'link', linkTable: await h.name('需求') }] })
  const { status, body } = await send('POST', url('practice'), { level: 5, clock })
  expect(status).toBe(409)
  expect(body.error).toBe('「真的名單」的「找誰」連到練習的表格。先刪除那一欄，練習的表格才能換新。')
  expect((await h.status()).now).toMatchObject({ level: 4 })
  await ok('DELETE', url('tables', name, 'fields', '找誰'))
  await h.start(5)
  expect((await h.contents()).tables.map((t) => t.name).sort()).toEqual([`${PRACTICE_PREFIX}高溫速度`, '真的名單'].sort())
  await ok('DELETE', url('tables', name))
})

test('練習的表互相連成一圈，也清得掉', async () => {
  const h = hands(owner)
  await h.start(4)
  await DO['4/need']!(h)
  await h.field('需求', { name: '最急的', kind: 'link', linkTable: await h.name('規格') })
  await ok('DELETE', url('practice'))
  expect((await h.contents()).tables).toEqual([])
})

test('顯示方式改了，進度還在；進度不會跟著個人資料送出去', async () => {
  const h = hands(owner)
  await h.start(1)
  await ok('PUT', '/api/me/display', { mode: 'dark', size: 100, density: 'normal', theme: null })
  expect((await h.status()).now).toMatchObject({ level: 1 })
  expect(JSON.stringify(await ok('GET', '/api/me'))).not.toContain('lessons')
})

test('只能看的人不能練，關卡要對得上', async () => {
  for (const body of [{ level: 0 }, { level: 11 }]) expect((await send('POST', url('practice'), { ...body, clock })).status).toBeGreaterThanOrEqual(400)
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
