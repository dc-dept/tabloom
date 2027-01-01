import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import type { Compared, Heard, MeasureDetail, MeasureItem, Word } from '../shared/measure/api.ts'
import type { Piece, Recipe, Result, Scope } from '../shared/measure/recipe.ts'
import { dropRole } from '../server/access/roles.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dueAfter, sameNumber } from '../server/measure/due.ts'
import { fakeMail } from '../ux/smtp.ts'

// 數字的算法：存起來、改、個人的說法、重測，以及四個指標（docs/scores.md）。資料都是編的。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_measures_test'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const clock = { today: '2026-12-31', timeZone: 'Asia/Taipei' }

/** own 管理資料庫；kay 負責算法；amy 能修改；vic 只能看；lim 只看得到北區的投入；non 看不到重做。 */
const WHO = { kay: 'edit', amy: 'edit', vic: 'view', lim: 'view', non: 'edit' } as const
type Who = 'own' | keyof typeof WHO
let app: Awaited<ReturnType<typeof createApp>>['app'], db: string
const cookies: Record<string, string> = {}, ids: Record<string, string> = {}
const url = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
async function send(who: Who, method: Method, path: string, payload?: object) {
  const res = await app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', cookie: cookies[who]!, 'x-time-zone': 'Asia/Taipei' } })
  return { status: res.statusCode, body: res.json() }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, body } = await send(...args)
  expect([status, status === 200 ? '' : body]).toEqual([200, ''])
  return body
}
const no = async (...args: Parameters<typeof send>): Promise<string> => { const { status, body } = await send(...args); expect(status).not.toBe(200); return body.error }

const shipped: Piece = { table: '投入', total: 'sum', field: '工時', match: 'all', filters: [{ field: '狀態', op: 'is', value: '已確認' }], date: '日期' }
const returned: Piece = { table: '重做', total: 'sum', field: '工時', match: 'all', filters: [], date: '日期' }
const REVENUE: Recipe = { first: shipped, then: { op: 'minus', piece: returned } }
const OTHER: Recipe = { first: shipped, then: { op: 'minus', piece: { ...returned, filters: [{ field: '狀態', op: 'is', value: '已結案' }] } } }
const ORDERS: Recipe = { first: { table: '投入', total: 'count', match: 'all', filters: [], date: '日期' } }
const of = (recipe: Recipe, more: object = {}) => ({ recipe, unit: '小時', note: '', also: [], ...more })
const list = (who: Who) => ok<{ measures: MeasureItem[]; words: Word[]; canAdd: boolean }>(who, 'GET', url('measures'))
const detail = (who: Who, id: string) => ok<MeasureDetail>(who, 'GET', url('measures', id))
const calc = (who: Who, id: string, scope: Scope = {}) => ok<Result>(who, 'POST', url('measures', id, 'work'), { scope, clock })
const hear = async (who: Who, text: string) => (await ok<{ heard: Heard | null }>(who, 'POST', url('measures', 'ask'), { text, clock })).heard
const late = (id: string) => pool.query(`update tabloom.measure_changes set due = now() - interval '1 minute' where measure_id = $1 and state = 'waiting'`, [id])
const DEC: Scope = { from: '2026-12-01', until: '2027-01-01' }

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  for (const r of (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(${Object.keys(WHO).join('|')})_'`)).rows) await dropRole(pool, r.rolname)
  const started = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  app = started.app
  for (const name of ['own', ...Object.keys(WHO)]) cookies[name] = `tabloom_session=${(await started.auth.acceptInvite(await started.auth.invite(`${name}@example.com`, name === 'own'), 'correct horse battery')).token}`
  for (const u of (await pool.query<{ id: string; email: string }>('select id::text, email from tabloom.users')).rows) ids[u.email.split('@')[0]!] = u.id
  db = (await ok('own', 'POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  for (const [name, access] of Object.entries(WHO)) await ok('own', 'POST', url('members'), { email: `${name}@example.com`, access })
  const table = (name: string, fields: object[]) => ok('own', 'POST', url('tables'), { name, fields: [{ name: '名稱', kind: 'text' }, ...fields] })
  const add = async (name: string, values: object) => (await ok('own', 'POST', url('tables', name, 'rows'), { values })).id as string
  await table('客戶', [{ name: '等級', kind: 'select', options: ['一般', '重要'] }])
  const [a, b] = [await add('客戶', { 名稱: '山海', 等級: '重要' }), await add('客戶', { 名稱: '日日', 等級: '一般' })]
  for (const [name, states] of [['投入', ['已確認', '取消']], ['重做', ['已結案', '處理中']]] as const) {
    await table(name, [{ name: '客戶', kind: 'link', linkTable: '客戶' }, { name: '地區', kind: 'select', options: ['北區', '南區'] }, { name: '狀態', kind: 'select', options: states }, { name: '工時', kind: 'number' }, { name: '日期', kind: 'date' }])
  }
  for (const [名稱, 客戶, 地區, 狀態, 工時, 日期] of [['a', a, '北區', '已確認', '1000.5', '2026-11-05'], ['b', b, '南區', '已確認', '500', '2026-12-01'], ['c', a, '北區', '已確認', '700', '2026-12-31'], ['d', a, '北區', '取消', '9999', '2026-12-02'], ['e', b, '南區', '已確認', null, '2026-12-03'], ['f', b, '南區', '已確認', '30', null]]) await add('投入', { 名稱, 客戶, 地區, 狀態, 工時, 日期 })
  for (const [名稱, 客戶, 地區, 狀態, 工時, 日期] of [['a', a, '北區', '已結案', '0.5', '2026-11-20'], ['b', b, '南區', '處理中', '100', '2026-12-05'], ['c', a, '北區', '已結案', '45', '2026-12-31']]) await add('重做', { 名稱, 客戶, 地區, 狀態, 工時, 日期 })
  const limit = (name: string, t: string, rule: object) => ok('own', 'PUT', url('members', ids[name]!, 'limits', t), { match: 'all', filters: [], ...rule })
  await limit('lim', '投入', { filters: [{ field: '地區', op: 'is', value: '北區' }] })
  await limit('non', '重做', { hidden: true })
})
beforeEach(async () => { await pool.query('delete from tabloom.measures') })
afterAll(async () => {
  await ok('own', 'DELETE', `/api/databases/${db}`)
  await app.close()
  await pool.query(`drop schema ${SCHEMA} cascade`)
  await pool.end()
})
const make = async (who: Who = 'kay', name = '有效工時', recipe = REVENUE, more = {}) => (await ok(who, 'POST', url('measures'), { name, ...of(recipe, more) })).id as string

test('三個工作天：週末不算；答案照寫的位數比', () => {
  const due = (from: string) => dueAfter(new Date(from), 'Asia/Taipei').toISOString()
  expect(due('2027-01-04T10:00:00+08:00')).toBe('2027-01-07T02:00:00.000Z')
  expect(due('2027-01-08T10:00:00+08:00')).toBe('2027-01-13T02:00:00.000Z')
  // 週六提的，從星期一零點起算滿三天。
  expect(due('2027-01-09T10:00:00+08:00')).toBe('2027-01-13T16:00:00.000Z')
  expect(['33.3', '33', '33.3333', '33.4'].map((e) => sameNumber('33.3333', e))).toEqual([true, true, true, false])
  expect([sameNumber('12345678901234567891', '12345678901234567890'), sameNumber(null, '0'), sameNumber('100', '100.00')]).toEqual([false, false, true])
})

test('一個數字只有一份：名稱與叫法不能重複；看不到用到的表的人，和沒有這個算法一樣', async () => {
  const id = await make('kay', '有效工時', REVENUE, { also: ['實際工時', '投入時數'] })
  expect(await no('amy', 'POST', url('measures'), { name: '實際工時', ...of(ORDERS) })).toContain('已經是「有效工時」')
  expect(await no('vic', 'POST', url('measures'), { name: '別的', ...of(ORDERS) })).toContain('只能看')
  expect((await list('vic')).measures).toMatchObject([{ id, name: '有效工時', n: 1, can: 'none', owner: 'kay@example.com', text: '「投入」「工時」的合計（只算狀態是「已確認」的），減掉「重做」「工時」的合計', todo: 0 }])
  expect(await calc('vic', id, DEC)).toMatchObject({ value: '1055', pieces: ['1200', '145'], left: [{ table: '投入', field: '日期', count: 1 }, { table: '投入', field: '工時', count: 1 }] })
  expect((await list('non')).measures).toEqual([])
  const gone = await no('non', 'GET', url('measures', '999999'))
  for (const [m, path, body] of [['GET', ''], ['POST', '/work', { scope: {}, clock }], ['PUT', '', { base: 1, why: '', ...of(ORDERS) }], ['DELETE', ''], ['POST', '/checks', { scope: {}, expected: '1', note: '' }]] as [Method, string, object?][]) expect(await no('non', m, url('measures', id) + path, body)).toBe(gone)
  expect(await no('non', 'POST', url('measures'), { name: '有效工時', ...of(ORDERS) })).toBe('「有效工時」不能用，請換一個名稱。')
})

test('負責人改了馬上換新，每一版都留著，可以改回', async () => {
  const id = await make()
  expect(await ok('kay', 'PUT', url('measures', id), { base: 1, why: '還在路上的不扣', ...of(OTHER) })).toEqual({ state: 'saved' })
  expect((await calc('vic', id, DEC)).value).toBe('1155')
  expect(await no('kay', 'PUT', url('measures', id), { base: 1, why: '', ...of(REVENUE) })).toContain('剛剛有人改過')
  await ok('kay', 'PUT', url('measures', id), { base: 2, why: '改回第 1 版', ...of(REVENUE) })
  const d = await detail('amy', id)
  expect(d.versions.map((v) => [v.n, v.why, v.by])).toEqual([[3, '改回第 1 版', 'kay@example.com'], [2, '還在路上的不扣', 'kay@example.com'], [1, '', 'kay@example.com']])
  expect((await calc('vic', id, DEC)).value).toBe('1055')
})

test('別人提的：負責人看到後起算，到期沒有人反對就換新；反對就留著；一次只有一個', async () => {
  const id = await make(), propose = (who: Who = 'amy') => send(who, 'PUT', url('measures', id), { base: 1, why: '還在路上的不扣', ...of(OTHER) })
  expect((await propose()).body).toEqual({ state: 'asked' })
  expect((await propose('own')).body).toEqual({ state: 'saved' })
  // 管理者先改了，提的那個要重來。
  expect((await detail('amy', id)).last).toMatchObject({ state: 'stale' })
  await ok('own', 'PUT', url('measures', id), { base: 2, why: '', ...of(REVENUE) })
  const again = () => send('amy', 'PUT', url('measures', id), { base: 3, why: '', ...of(OTHER) })
  await again()
  expect((await again()).body.error).toContain('已經有一個修改在等')
  // 提的人自己看不算送到。
  await late(id); await pool.query('update tabloom.measure_changes set due = null')
  expect((await detail('amy', id)).change).toMatchObject({ needs: 'auto', due: null, mine: true, decide: false })
  expect((await list('kay')).measures[0]).toMatchObject({ waiting: true, todo: 1 })
  expect((await detail('kay', id)).change).toMatchObject({ due: expect.any(String), decide: true })
  expect(await no('amy', 'POST', url('measures', id, 'decide'), { change: (await detail('amy', id)).change!.id, ok: true, said: '' })).toContain('只有負責人')
  await ok('kay', 'POST', url('measures', id, 'decide'), { change: (await detail('kay', id)).change!.id, ok: false, said: '會計要扣' })
  expect(await detail('amy', id)).toMatchObject({ n: 3, change: null, last: { state: 'refused', said: '會計要扣' } })
  await again(); await list('kay'); await late(id)
  expect((await list('vic')).measures[0]).toMatchObject({ n: 4, waiting: false })
  expect((await calc('vic', id, DEC)).value).toBe('1155')
})

test('答錯的變成題目：改了會讓原本對的變錯，到期也不自動換', async () => {
  const id = await make()
  await ok('vic', 'POST', url('measures', id, 'checks'), { scope: DEC, expected: '1055', note: '對帳單是這樣' })
  // 別人看不到誰回報了什麼；只看得到一部分的人不能決定答案，也看不到題目。
  expect((await detail('amy', id)).checks).toEqual([])
  expect((await list('kay')).measures[0]!.todo).toBe(1)
  const check = (await detail('kay', id)).checks[0]!
  expect(check).toMatchObject({ expected: '1055', note: '對帳單是這樣', by: 'vic@example.com', state: 'open' })
  expect(await no('amy', 'PUT', url('measures', id, 'checks', check.id), { expected: '1' })).toContain('只有負責人')
  await ok('kay', 'PUT', url('measures', id, 'checks', check.id), { expected: '1055' })
  expect((await detail('lim', id)).checks).toEqual([])
  expect((await detail('amy', id)).checks).toHaveLength(1)
  await ok('amy', 'PUT', url('measures', id), { base: 1, why: '', ...of(OTHER) })
  const seen = await ok<Compared>('kay', 'POST', url('measures', id, 'compare'), { scope: DEC, clock })
  expect(seen).toMatchObject({ now: { value: '1055' }, next: { value: '1155' }, worse: 1, tests: [{ expected: '1055', now: '1055', next: '1155', wasRight: true, right: false }] })
  expect((await ok<Compared>('lim', 'POST', url('measures', id, 'compare'), { scope: DEC, clock })).tests).toEqual([])
  await list('kay'); await late(id)
  expect((await detail('kay', id))).toMatchObject({ n: 1, change: { held: 'worse' } })
  await ok('kay', 'POST', url('measures', id, 'decide'), { change: (await detail('kay', id)).change!.id, ok: true, said: '' })
  expect((await detail('kay', id)).n).toBe(2)
  // 寫在設定資料庫裡的答案是加密的。
  expect((await pool.query(`select payload::text || scope::text as t from tabloom.measure_checks`)).rows[0].t).not.toContain(Buffer.from('1055').toString('hex'))
})

test('用到重要的表：要有人按同意，那張表的負責人也能反對', async () => {
  const id = await make()
  await ok('own', 'PUT', url('tables', '重做', 'gate'), { fields: [], add: true, del: true, only: null, people: [ids.amy!] })
  try {
    await ok('non', 'GET', url('measures'))
    await pool.query(`update tabloom.members set access = 'edit' where user_id = $1`, [ids.vic])
    await ok('vic', 'PUT', url('measures', id), { base: 1, why: '', ...of(OTHER) })
    await list('kay'); await late(id)
    expect((await detail('kay', id))).toMatchObject({ n: 1, helpers: expect.arrayContaining(['amy@example.com']), change: { needs: 'yes', decide: true, held: null } })
    const mine = await detail('amy', id)
    expect(mine).toMatchObject({ can: 'ask', todo: 1, change: { decide: true } })
    await ok('amy', 'POST', url('measures', id, 'decide'), { change: mine.change!.id, ok: false, said: '不行' })
    expect((await detail('vic', id)).last).toMatchObject({ state: 'refused', said: '不行' })
  } finally {
    await pool.query(`update tabloom.members set access = 'view' where user_id = $1`, [ids.vic])
    await ok('own', 'PUT', url('tables', '重做', 'gate'), { fields: [], add: false, del: false, only: null, people: [] }).catch(() => {})
    await pool.query('delete from tabloom.gates')
  }
})

test('有人提出修改時寄信：看不到用到的表的人不會收到；送到了就開始算三天；決定了告訴提的人', async () => {
  const mail = await fakeMail(), posted = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000', mail: mail.options }), plain = app
  const got = () => mail.mails.splice(0).map((m) => [m.to.split('@')[0], mail.textOf(m.data)] as const).toSorted(([a], [b]) => a!.localeCompare(b!))
  app = posted.app
  try {
    const id = await make()
    await ok('amy', 'PUT', url('measures', id), { base: 1, why: '還沒結案的不算', ...of(OTHER) })
    await expect.poll(() => mail.mails.length).toBe(1)
    const [[to, text]] = got() as [readonly [string, string]]
    expect(to).toBe('kay')
    expect(text).toContain('有人想改「有效工時」的算法')
    expect(text).toContain('還沒結案的不算')
    expect(text).toContain(`#${db}?measure=${id}`)
    await expect.poll(async () => (await pool.query('select due from tabloom.measure_changes where measure_id = $1', [id])).rows[0].due).not.toBeNull()
    await ok('kay', 'POST', url('measures', id, 'decide'), { change: (await detail('kay', id)).change!.id, ok: false, said: '先不改' })
    await expect.poll(() => mail.mails.length).toBe(1)
    expect(got()).toEqual([['amy', expect.stringContaining('先不改')]])

    // 投入的修改由 non 與管理者同意；non 看不到重做，所以連有這個算法都不知道。
    await ok('own', 'PUT', url('tables', '投入', 'gate'), { fields: [], add: true, del: true, only: null, people: [ids.non!, ids.kay!] })
    await ok('amy', 'PUT', url('measures', id), { base: 1, why: '', ...of(OTHER) })
    await expect.poll(() => mail.mails.length).toBe(2)
    await new Promise((done) => setTimeout(done, 300))
    expect(got().map(([who]) => who)).toEqual(['kay', 'own'])
  } finally {
    app = plain
    await pool.query('delete from tabloom.gates')
    await posted.app.close(); await mail.close()
  }
})

test('個人的說法只有本人看得到，不能蓋掉大家的', async () => {
  const id = await make('kay', '有效工時', REVENUE, { also: ['實際工時'] })
  await ok('vic', 'PUT', url('measures', 'words'), { word: '我們的成績', measure: id, filters: [{ field: '地區', op: 'is', value: '北區' }] })
  expect(await no('vic', 'PUT', url('measures', 'words'), { word: '實際工時', measure: id, filters: [] })).toContain('大家都用來說')
  expect((await list('vic')).words).toEqual([{ word: '我們的成績', measure: id, filters: [{ field: '地區', op: 'is', value: '北區' }], sure: true }])
  for (const who of ['own', 'kay', 'amy'] as const) expect((await list(who)).words).toEqual([])
  expect(await hear('vic', '12 月我們的成績多少')).toMatchObject({ name: '有效工時', own: true, unsure: [], result: { value: '655' } })
  expect(await hear('kay', '12 月我們的成績多少')).toBeNull()
  await ok('vic', 'POST', url('measures', 'words', 'forget'), { word: '我們的成績' })
  expect(await hear('vic', '我們的成績')).toBeNull()
})

test('表、欄位與選項改名後照樣算；刪除後說算不出來，不會少一個條件硬算', async () => {
  const id = await make('kay', '有效工時', { first: { ...shipped, filters: [...shipped.filters, { field: '客戶.等級', op: 'is', value: '重要' }] }, then: { op: 'minus', piece: returned } })
  await ok('vic', 'PUT', url('measures', 'words'), { word: '北區的', measure: id, filters: [{ field: '地區', op: 'is', value: '北區' }] })
  const before = (await calc('own', id)).value
  await ok('own', 'PATCH', url('tables', '客戶', 'fields', '等級'), { name: '級別' })
  await ok('own', 'PATCH', url('tables', '投入', 'fields', '客戶'), { name: '買家' })
  await ok('own', 'PATCH', url('tables', '重做'), { name: '退回' })
  expect((await calc('own', id)).value).toBe(before)
  const now = (await list('own')).measures[0]!.recipe
  expect([now.first.filters[1]!.field, now.then!.piece.table]).toEqual(['買家.級別', '退回'])
  await ok('own', 'DELETE', url('tables', '退回'))
  expect((await list('own')).measures[0]).toMatchObject({ broken: true, todo: 1 })
  expect((await list('vic')).measures).toEqual([])
  expect(await no('vic', 'POST', url('measures', id, 'work'), { scope: {}, clock })).toContain('沒有這個算法')
  const { gone } = await ok('own', 'GET', url('tables'))
  await ok('own', 'POST', url('gone', gone[0].id, 'restore')).catch(() => {})
  await ok('own', 'PATCH', url('tables', '退回'), { name: '重做' })
  await ok('own', 'PATCH', url('tables', '投入', 'fields', '買家'), { name: '客戶' })
  expect((await calc('vic', id)).value).toBe(before)
})

test('刪掉可以拿回；換負責人要是能修改的同事', async () => {
  const id = await make()
  expect(await no('amy', 'DELETE', url('measures', id))).toContain('只有負責人')
  expect(await no('kay', 'PATCH', url('measures', id), { owner: 'vic@example.com' })).toContain('只能看')
  await ok('kay', 'PATCH', url('measures', id), { owner: 'amy@example.com', name: '淨有效工時' })
  expect((await list('amy')).measures[0]).toMatchObject({ name: '淨有效工時', can: 'change', owner: 'amy@example.com' })
  await ok('amy', 'DELETE', url('measures', id))
  expect((await list('amy')).measures).toEqual([])
  await ok('amy', 'POST', url('measures', id, 'restore'))
  expect((await list('amy')).measures).toHaveLength(1)
})

test('從一句話聽出來：時間、分組、客戶；沒有用到的字都說出來', async () => {
  await make('kay', '有效工時', REVENUE, { also: ['實際工時'] }); await make('kay', '投入張數', ORDERS)
  const said = async (text: string) => { const h = await hear('own', text); return h && { n: h.name, s: h.scope, u: h.unsure, v: h.result.value } }
  expect(await said('請問 12 月有效工時多少？')).toEqual({ n: '有效工時', s: DEC, u: [], v: '1055' })
  expect(await said('山海上個月的實際工時')).toEqual({ n: '有效工時', s: { from: '2026-11-01', until: '2026-12-01', filters: [{ field: '客戶', op: 'is', value: '山海' }] }, u: [], v: '1000' })
  expect(await said('今年每個月的有效工時')).toMatchObject({ s: { from: '2026-01-01', until: '2027-01-01', by: { every: 'month' } }, u: [] })
  expect(await said('北區今年各客戶的投入張數')).toMatchObject({ n: '投入張數', s: { by: { field: '客戶' }, filters: [{ field: '地區', op: 'is', value: '北區' }] }, u: [], v: '3' })
  expect((await said('線上通路的有效工時'))!.u).toEqual(['線上通路'])
  expect(await said('庫存還有多少')).toBeNull()
})
