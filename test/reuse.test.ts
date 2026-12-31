import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import type { DeletedRow, HistoryEntry, Row, TableHistory } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'

// 編號由人填的表，同一個編號可能先後給兩筆資料用。以前那一筆的紀錄不能算在現在這一筆上。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_reuse'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)

let app: Awaited<ReturnType<typeof createApp>>['app']
let db: string
const cookie: Record<string, string> = {}
type Who = 'boss' | 'part'
const url = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
async function ok<T = any>(method: 'GET' | 'POST' | 'PUT', path: string, payload?: object, who: Who = 'boss'): Promise<T> {
  const res = await app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', cookie: cookie[who]! } })
  expect([res.statusCode, res.statusCode === 200 ? '' : res.body], `${method} ${decodeURIComponent(path)}`).toEqual([200, ''])
  return res.json()
}
const change = (payload: object, who?: Who, table = '料號') => ok('POST', url('tables', table, 'changes'), payload, who)
const add = (代碼: string, 內容: string, 級: string, who?: Who) => ok<Row>('POST', url('tables', '料號', 'rows'), { values: { 代碼, 內容, 級 } }, who)
const write = (id: string, values: object, who?: Who) => change({ update: [{ id, values }] }, who)
const history = (id: string, who?: Who, table = '料號') => ok<HistoryEntry[]>('GET', url('tables', table, 'rows', id, 'history'), undefined, who)
const recent = (who?: Who, table = '料號') => ok<TableHistory>('GET', url('tables', table, 'history'), undefined, who)
const load = (rows: string[][], file: string) => ok('POST', url('tables', '料號', 'import'), { fields: ['代碼', '內容', '級'], rows, check: false, file, timeZone: 'Asia/Taipei' })
const said = (h: HistoryEntry[]) => h.map((e) => [e.action, ...e.changes.map((c) => `${c.field}：${c.before}→${c.after}`)].join(' '))

/** 看不到「機密」的人，從畫面上的每一種紀錄都看不到以前那一筆。 */
async function closed(id: string, table = '料號') {
  const all = JSON.stringify([await history(id, 'part', table), await recent('part', table)])
  expect(all).toContain(id)
  expect(all).not.toMatch(/密/)
}

const drop = async () => {
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
  for (const { rolname } of (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_part_'`)).rows) await dropRole(pool, rolname).catch(() => {})
}
beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  await drop()
  await pool.query(`create schema ${SCHEMA};
    create table ${SCHEMA}."料號" ("代碼" text primary key, "內容" text, "級" text);
    create table ${SCHEMA}."上層" ("名" text primary key);
    create table ${SCHEMA}."零件" ("碼" text primary key, "內容" text, "屬" text references ${SCHEMA}."上層" on delete cascade)`)
  const created = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  app = created.app
  for (const who of ['boss', 'part']) cookie[who] = `tabloom_session=${(await created.auth.acceptInvite(await created.auth.invite(`${who}@example.com`, who === 'boss'), 'correct horse battery')).token}`
  db = (await ok('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  await ok('POST', url('members'), { email: 'part@example.com', access: 'edit' })
  const { userId } = (await ok('GET', url('members'))).members.find((m: { email: string }) => m.email === 'part@example.com')
  await ok('PUT', url('members', userId, 'limits', '料號'), { match: 'all', filters: [{ field: '級', op: 'is', value: '公開' }] })
  await ok('PUT', url('members', userId, 'limits', '零件'), { match: 'all', filters: [{ field: '內容', op: 'contains', value: '我' }] })
})
beforeEach(async () => {
  await pool.query(`truncate ${SCHEMA}."料號", ${SCHEMA}."上層" cascade; delete from tabloom.history; delete from tabloom.trash`)
})
afterAll(async () => { await app?.close(); await drop(); await pool.end() })

test('新增一筆，用了已經刪除的編號', async () => {
  await add('S', '密一', '機密')
  await write('S', { 內容: '密二' })
  await change({ remove: ['S'] })
  await add('S', '我', '公開', 'part')
  await write('S', { 內容: '我改' }, 'part')
  await closed('S')
  expect(said(await history('S', 'part'))).toEqual(['update 內容：我→我改', 'insert'])
})

test('以前那一筆沒有留下刪除紀錄：在別的地方刪除，或跟著上層一起刪除', async () => {
  await add('S', '密一', '機密')
  await write('S', { 內容: '密二' })
  await pool.query(`delete from ${SCHEMA}."料號"`)
  await add('E', '我', '公開', 'part')
  await write('E', { 內容: '我改' }, 'part')
  await write('E', { 代碼: 'S' }, 'part')
  await closed('S')
  expect(said(await history('S', 'part'))).toEqual(['update 代碼：E→S', 'update 內容：我→我改', 'insert'])

  await ok('POST', url('tables', '上層', 'rows'), { values: { 名: '上' } })
  for (const [碼, 內容] of [['C', '密三'], ['D', '我二']]) await ok('POST', url('tables', '零件', 'rows'), { values: { 碼, 內容, 屬: 碼 === 'C' ? '上' : null } })
  await change({ update: [{ id: 'C', values: { 內容: '密四' } }] }, 'boss', '零件')
  await change({ remove: ['上'] }, 'boss', '上層')
  await change({ update: [{ id: 'D', values: { 碼: 'C' } }] }, 'part', '零件')
  await closed('C', '零件')
})

test('兩筆先後刪除，復原其中一筆再改成另一筆的編號', async () => {
  await add('E', '我', '公開', 'part')
  await add('S', '密一', '機密')
  await change({ remove: ['E'] }, 'part')
  await write('S', { 內容: '密二' })
  await change({ remove: ['S'] })
  const [mine] = await ok<DeletedRow[]>('GET', url('tables', '料號', 'trash'), undefined, 'part')
  await change({ restore: [mine!.id] }, 'part')
  await write('E', { 代碼: 'S' }, 'part')
  await closed('S')
})

test('自己的刪除後，編號給別人用過又刪除，再把自己的復原', async () => {
  await add('S', '我', '公開', 'part')
  await change({ remove: ['S'] }, 'part')
  const [mine] = await ok<DeletedRow[]>('GET', url('tables', '料號', 'trash'), undefined, 'part')
  await add('S', '密一', '機密')
  await write('S', { 內容: '密二' })
  await change({ remove: ['S'] })
  await load([['S', '密三', '機密']], '密檔.xlsx')
  await change({ remove: ['S'] })
  await change({ restore: [mine!.id] }, 'part')
  expect(JSON.stringify([await history('S', 'part'), await recent('part')])).not.toMatch(/密/)
})

test('匯入過的編號給別筆用：看不到檔名，整批改回也不會刪掉現在這一筆', async () => {
  await load([['S', '密一', '機密'], ['R', '密二', '機密'], ['Q', '一般', '機密']], '密檔.xlsx')
  await change({ remove: ['S'] })
  await add('S', '我', '公開', 'part')
  await pool.query(`delete from ${SCHEMA}."料號" where "代碼" = 'R'`)
  await add('E', '我二', '公開', 'part')
  await write('E', { 代碼: 'R' }, 'part')
  await closed('S')
  await closed('R')
  const { imports: [batch] } = await recent()
  expect(batch).toMatchObject({ added: 1 })
  await ok('POST', url('tables', '料號', 'history', 'revert'), { id: batch!.id })
  expect((await pool.query(`select "代碼" as id from ${SCHEMA}."料號" order by 1`)).rows.map((r) => r.id)).toEqual(['R', 'S'])
})

test('同一筆刪除又復原、改編號、互換編號，紀錄都還在', async () => {
  await load([['A', '一', '公開']], '名單.xlsx')
  await write('A', { 內容: '二' })
  await change({ remove: ['A'] })
  const [gone] = await ok<DeletedRow[]>('GET', url('tables', '料號', 'trash'))
  await change({ restore: [gone!.id] })
  await write('A', { 代碼: 'B' })
  expect(said(await history('B', 'part'))).toEqual(['update 代碼：A→B', 'restore', 'delete', 'update 內容：一→二', 'insert'])
  // 改過編號的，整批改回時還認得是那次匯入的。
  expect((await recent()).imports).toMatchObject([{ file: '名單.xlsx', added: 1, names: [{ row: 'B' }] }])

  await add('C', '三', '公開')
  await write('C', { 代碼: 'X' })
  await write('B', { 代碼: 'C' })
  await write('X', { 代碼: 'B' })
  expect(said(await history('C'))).toContain('update 內容：一→二')
  expect(said(await history('B'))).toEqual(['update 代碼：X→B', 'update 代碼：C→X', 'insert'])
})
