import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import type { DeletedRow, HistoryEntry, PastQuery, PastTable, Row, TableHistory } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'

// 回看整張表某一天的樣子：從現在的內容往回走，走不回去的要說出來。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_asof'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)

let app: Awaited<ReturnType<typeof createApp>>['app']
let db: string, part: string
const cookie: Record<string, string> = {}
type Who = 'boss' | 'all' | 'part'
const url = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
const send = (method: 'GET' | 'POST' | 'PUT', path: string, payload?: object, who: Who = 'boss') => app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', cookie: cookie[who]! } })
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const res = await send(...args)
  expect([res.statusCode, res.statusCode === 200 ? '' : res.body], `${args[0]} ${decodeURIComponent(args[1])}`).toEqual([200, ''])
  return res.json()
}
const change = (payload: object, who?: Who, table = '料號') => ok('POST', url('tables', table, 'changes'), payload, who)
const add = async (table: string, values: object, who?: Who) => (await ok<Row>('POST', url('tables', table, 'rows'), { values }, who)).id!
const set = (id: string, values: object, who?: Who, table?: string) => change({ update: [{ id, values }] }, who, table)
const load = (table: string, fields: string[], rows: string[][]) => ok('POST', url('tables', table, 'import'), { fields, rows, check: false, file: '名單.xlsx', timeZone: 'Asia/Taipei' })
const past = (at: string, show: PastQuery['show'], who?: Who, table = '料號', more: object = {}) => ok<PastTable>('POST', url('tables', table, 'past'), { at, show, ...more }, who)
/** 記下現在，前後留一點時間，才分得出先後。 */
const now = async () => {
  await new Promise((r) => setTimeout(r, 5))
  const { rows: [r] } = await pool.query<{ at: string }>('select now() as at')
  await new Promise((r) => setTimeout(r, 5))
  return new Date(r!.at).toISOString()
}
const then = async (at: string, who?: Who, table?: string) => (await past(at, 'all', who, table)).rows.map((r) => r.was!)
/** 直接從資料庫讀出整張表，和回看的結果比對。 */
const real = async () => (await pool.query(`select p."碼", p."內容", p."單價"::text, p."數量", p."小計"::text, m."名" as "廠" from ${SCHEMA}."料號" p left join ${SCHEMA}."廠商" m on m.id = p."廠商" order by p."碼"`)).rows
const shown = (rows: Row[]) => rows.map((r) => ({ 碼: r.values.碼, 內容: r.values.內容, 單價: r.values.單價, 數量: r.values.數量, 小計: r.values.小計, 廠: r.labels.廠商 ?? null })).toSorted((a, b) => (String(a.碼) < String(b.碼) ? -1 : 1))

const drop = async () => {
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
  for (const { rolname } of (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(part|all)_'`)).rows) await dropRole(pool, rolname).catch(() => {})
}
beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  await drop()
  await pool.query(`create schema ${SCHEMA};
    create table ${SCHEMA}."廠商" (id int generated always as identity primary key, "名" text);
    create table ${SCHEMA}."料號" ("碼" text primary key, "內容" text, "級" text default '公開', "單價" numeric(10,2), "數量" int, "小計" numeric generated always as ("單價" * "數量") stored,
      "廠商" int references ${SCHEMA}."廠商" on delete set null)`)
  const created = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  app = created.app
  for (const who of ['boss', 'all', 'part']) cookie[who] = `tabloom_session=${(await created.auth.acceptInvite(await created.auth.invite(`${who}@example.com`, who === 'boss'), 'correct horse battery')).token}`
  db = (await ok('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  for (const who of ['all', 'part']) await ok('POST', url('members'), { email: `${who}@example.com`, access: 'edit' })
  part = (await ok('GET', url('members'))).members.find((m: { email: string }) => m.email === 'part@example.com').userId
  await ok('PUT', url('members', part, 'limits', '料號'), { match: 'all', filters: [{ field: '級', op: 'is', value: '公開' }] })
  await ok('POST', url('tables', '料號', 'fields'), { name: '用在', kind: 'links', linkTable: '廠商' })
})
beforeEach(async () => { await pool.query(`truncate ${SCHEMA}."料號", ${SCHEMA}."廠商" cascade; delete from tabloom.history; delete from tabloom.trash`) })
afterAll(async () => { await app?.close(); await drop(); await pool.end() })

test('改、新增、刪除、救回、改編號、匯入、對方改名與刪除，每個時間點都和當時一模一樣', async () => {
  const seen: [string, Awaited<ReturnType<typeof real>>][] = []
  const mark = async () => { seen.push([await now(), await real()]) }
  await mark()
  const [甲, 乙] = [await add('廠商', { 名: '甲廠' }), await add('廠商', { 名: '乙廠' })]
  await add('料號', { 碼: 'A', 內容: '一', 單價: '10.50', 數量: 2, 廠商: 甲 })
  await add('料號', { 碼: 'B', 內容: '二', 單價: '3', 數量: 7, 廠商: 乙 })
  await mark()
  await set('A', { 內容: '一改', 單價: '11' })
  await load('料號', ['碼', '內容', '數量'], [['C', '三', '1'], ['D', '四', '2']])
  await mark()
  await change({ remove: ['B', 'C'] })
  await mark()
  // 用過的編號給另一筆用。
  await add('料號', { 碼: 'C', 內容: '另一個三', 廠商: 甲 })
  await set('A', { 碼: 'A2' })
  await mark()
  await set(甲, { 名: '甲廠股份' }, 'boss', '廠商')
  await mark()
  await change({ remove: [甲] }, 'boss', '廠商')
  await mark()
  for (const table of ['廠商', '料號']) {
    const gone = await ok<DeletedRow[]>('GET', url('tables', table, 'trash'))
    await change({ restore: gone.filter((g) => !['三', 'C'].includes(g.label!)).map((g) => g.id) }, 'boss', table)
  }
  await mark()
  await change({ remove: ['D'] })
  await mark()
  for (const [i, [at, rows]] of seen.entries()) {
    const back = await past(at, 'all')
    expect([i, shown(back.rows.map((r) => r.was!))]).toEqual([i, rows])
    expect(back).toMatchObject({ count: { then: rows.length }, missing: { gone: 0, lost: 0 } })
    expect(back.rows.filter((r) => r.unsure.length)).toEqual([])
  }
  // 只看，不會動到資料，也不會多出紀錄。
  expect(await real()).toEqual(seen.at(-1)![1])
})

test('和現在比：改過的、後來新增的、後來刪除的分開列，可以搜尋', async () => {
  const 甲 = await add('廠商', { 名: '甲廠' })
  for (const [碼, 內容] of [['A', '一'], ['B', '二'], ['C', '三'], ['D', '四']]) await add('料號', { 碼, 內容, 單價: '2', 數量: 1 })
  const at = await now()
  await set('A', { 內容: '改一', 單價: '5', 廠商: 甲, 用在: 甲 })
  await set('B', { 內容: '改二' })
  await set('B', { 內容: '二' })
  await change({ remove: ['C'] })
  await add('料號', { 碼: 'E', 內容: '五' })
  const changed = await past(at, 'changed')
  expect(changed.count).toEqual({ then: 4, changed: 1, added: 1, removed: 1 })
  expect(changed.rows).toMatchObject([{ id: 'A', changed: ['內容', '單價', '小計', '廠商', '用在'], unsure: [], was: { values: { 內容: '一', 單價: '2.00', 小計: '2.00', 廠商: null, 用在: null } }, now: { values: { 內容: '改一', 小計: '5.00' }, labels: { 廠商: '甲廠' } } }])
  expect((await past(at, 'added')).rows).toMatchObject([{ id: 'E', was: null }])
  expect((await past(at, 'removed')).rows).toMatchObject([{ id: 'C', was: { values: { 內容: '三', 單價: '2.00', 小計: '2.00' } }, now: null }])
  expect((await past(at, 'all', 'boss', '料號', { search: '三' })).rows.map((r) => r.id)).toEqual(['C'])
  expect((await past(at, 'all', 'boss', '料號', { offset: 3 }))).toMatchObject({ found: 4, rows: [{ id: 'D' }] })
})

test('刪除的內容：管理者與刪除的人看得到，其他人只知道有幾筆，只看得到一部分的人什麼都不知道', async () => {
  for (const 碼 of ['A', 'B']) await add('料號', { 碼, 內容: `內容${碼}` })
  const at = await now()
  await change({ remove: ['A'] })
  await change({ remove: ['B'] }, 'all')
  // 最近刪除的資料過期清掉以後，管理者還是看得到。
  await pool.query('delete from tabloom.trash')
  expect((await then(at)).map((r) => r.values.內容)).toEqual(['內容A', '內容B'])
  const all = await past(at, 'all', 'all')
  expect(all).toMatchObject({ count: { then: 2 }, missing: { gone: 1 }, rows: [{ id: 'B' }] })
  expect(JSON.stringify(all)).not.toContain('內容A')
  expect(await past(at, 'all', 'part')).toMatchObject({ count: { then: 0, removed: 0 }, missing: { gone: 0, lost: 0 }, rows: [], whole: false, first: null })
  // 以前的刪除紀錄沒有內容，要說出來，不能當作沒有這一筆。
  expect(await past(at, 'removed', 'boss')).toMatchObject({ found: 2 })
})

test('同一個編號換了一筆，或復原以前中間有別筆用過：看不到的人不會看到以前那一筆', async () => {
  await add('料號', { 碼: 'S', 內容: '我', 級: '公開' }, 'part')
  const mine = await now()
  await change({ remove: ['S'] }, 'part')
  const [kept] = await ok<DeletedRow[]>('GET', url('tables', '料號', 'trash'), undefined, 'part')
  const none = await now()
  await add('料號', { 碼: 'S', 內容: '密一', 級: '機密' })
  const secret = await now()
  await set('S', { 內容: '密二' })
  await change({ remove: ['S'] })
  await change({ restore: [kept!.id] }, 'part')
  await set('S', { 內容: '我改' }, 'part')
  for (const at of [mine, none, secret]) for (const show of ['all', 'changed', 'added', 'removed'] as const) expect(JSON.stringify(await past(at, show, 'part'))).not.toMatch(/密/)
  expect((await then(mine, 'part')).map((r) => r.values.內容)).toEqual(['我'])
  expect(await then(none, 'part')).toEqual([])
  expect((await then(secret)).map((r) => r.values.內容)).toEqual(['密一'])
  expect(await then(none)).toEqual([])
})

test('在 tabloom 以外改的、刪的，會說出不確定，不猜', async () => {
  for (const 碼 of ['A', 'B', 'C']) await add('料號', { 碼, 內容: '一' })
  const at = await now()
  await set('A', { 內容: '二' })
  await set('B', { 內容: '二' })
  await pool.query(`update ${SCHEMA}."料號" set "內容" = '外面改的' where "碼" = 'A'; delete from ${SCHEMA}."料號" where "碼" = 'B'`)
  const back = await past(at, 'changed')
  expect(back).toMatchObject({ missing: { lost: 1, gone: 0 }, outside: false, rows: [{ id: 'A', unsure: ['內容'], was: { values: { 內容: '一' } } }] })
  await ok('POST', url('accounts'), { name: '報表', access: 'edit' })
  expect((await past(at, 'changed')).outside).toBe(true)
})

test('連結跟著變空白的紀錄不會出現在修改紀錄裡，刪除的內容也不會', async () => {
  const 甲 = await add('廠商', { 名: '甲廠' })
  await add('料號', { 碼: 'A', 內容: '一', 廠商: 甲, 用在: 甲 })
  await change({ remove: [甲] }, 'boss', '廠商')
  await change({ remove: ['A'] })
  const [gone] = await ok<DeletedRow[]>('GET', url('tables', '料號', 'trash'))
  await change({ restore: [gone!.id] })
  const list = await ok<HistoryEntry[]>('GET', url('tables', '料號', 'rows', 'A', 'history'))
  expect(list.map((e) => [e.action, e.changes.length])).toEqual([['restore', 0], ['delete', 0], ['insert', 0]])
  expect((await ok<TableHistory>('GET', url('tables', '料號', 'history'))).edits).toEqual([])
})

test('日期不對、太早，或內容其實在別張表填的，會說明原因', async () => {
  const fail = async (at: string, table = '料號') => { const r = await send('POST', url('tables', table, 'past'), { at, show: 'all' }); return [r.statusCode, r.json().error ?? r.json().message] }
  expect(await fail('2999-01-01T00:00:00.000Z')).toEqual([400, '請選已經過去的日期。'])
  expect(await fail('2020-01-01T00:00:00.000Z')).toEqual([400, '修改紀錄只保留一年，請選一年以內的日期。'])
})
