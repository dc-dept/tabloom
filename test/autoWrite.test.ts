import { afterAll, beforeAll, expect, test } from 'vitest'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'

// 讓 AI 直接寫入：預設關、只限一般的表、有疑問或一次太多的照舊等本人；寫好的一直提醒到他說對或改回去。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const SCHEMA = 'auto_test'
let app: Awaited<ReturnType<typeof createApp>>, db: string, motor: string, spec: string, key: { id: string; token: string }
const cookie: Record<string, string> = {}
type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
const send = async (method: Method, url: string, payload: object | undefined, headers: Record<string, string>) => { const r = await app.app.inject({ method, url, payload, headers: { host: 'localhost:3000', ...headers } }); return { status: r.statusCode, body: r.json() } }
const at = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
const ok = async (method: Method, url: string, payload?: object, who = 'amy') => { const r = await send(method, url, payload, { cookie: cookie[who]! }); expect([r.status, r.body.error]).toEqual([200, undefined]); return r.body }
const SETTINGS = { name: '我的助理', tables: ['零件', '規格'], write: true, create: false }
const auto = (on: boolean) => ok('PUT', at('my-keys', key.id), { ...SETTINGS, auto: on })
const call = async (name: string, args: object) => (await send('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { authorization: `Bearer ${key.token}` })).body.result
const edit = async (庫存: number, more: object = {}, table = '零件', id = motor) => (await call('update_rows', { table, rows: [{ id, values: [{ field: '庫存', value: String(庫存) }], ...more }] })).structuredContent
const stock = async (table = '零件') => Number((await pool.query(`select 庫存 from ${SCHEMA}.${table} order by id limit 1`)).rows[0].庫存)
const news = async () => ok('GET', at('ai-changes'))
const idIn = (link: string) => /ai=(\d+)/.exec(link)![1]!

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  app = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  for (const who of ['owner', 'amy']) cookie[who] = `tabloom_session=${(await app.auth.acceptInvite(await app.auth.invite(`${who}@example.com`, who === 'owner'), 'correct horse battery')).token}`
  db = (await ok('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password }, 'owner')).id
  await ok('POST', at('members'), { email: 'amy@example.com', access: 'edit' }, 'owner')
  for (const name of ['零件', '規格']) await ok('POST', at('tables'), { name, fields: [{ name: '品名', kind: 'text' }, { name: '庫存', kind: 'number' }] }, 'owner')
  motor = (await ok('POST', at('tables', '零件', 'rows'), { values: { 品名: '馬達', 庫存: 10 } }, 'owner')).id
  spec = (await ok('POST', at('tables', '規格', 'rows'), { values: { 品名: '馬達', 庫存: 10 } }, 'owner')).id
  await ok('PUT', at('tables', '規格', 'gate'), { fields: 'all', add: true, del: true, only: null, people: [] }, 'owner')
  const { token } = await ok('POST', at('my-keys'), { ...SETTINGS, days: 30 })
  key = { id: (await ok('GET', at('my-keys'))).keys[0].id, token }
}, 60_000)
afterAll(async () => {
  await ok('DELETE', `/api/databases/${db}`, undefined, 'owner')
  await app.app.close()
  await pool.query(`drop schema ${SCHEMA} cascade`)
  await pool.end()
})

test('沒有打開時照舊等本人；金鑰自己打不開', async () => {
  const { keys: [mine], canAuto } = await ok('GET', at('my-keys'))
  expect([mine.auto, canAuto]).toEqual([false, true])
  expect((await send('PUT', at('my-keys', key.id), { ...SETTINGS, auto: true }, { authorization: `Bearer ${key.token}` })).status).toBe(401)
  const said = await edit(11)
  expect([said.state, await stock()]).toEqual(['waiting', 10])
  await ok('POST', at('ai-changes', idIn(said.link), 'refuse'))
})

test('打開後馬上寫入、記成透過哪個 AI；一直提醒到說對，說對以後仍然改得回去', async () => {
  await auto(true)
  const said = await edit(11), id = idIn(said.link)
  expect([said.state, await stock()]).toEqual(['done', 11])
  expect(said.message).toContain('已經寫入')
  expect((await ok('GET', at('tables', '零件', 'rows', motor, 'history')))[0]).toMatchObject({ by: 'amy@example.com', via: '我的助理' })
  expect((await news()).written).toMatchObject([{ id, state: 'done', table: '零件', rows: 1, undoable: true }])
  // 打開看得到改前改後。
  expect((await ok('GET', at('ai-changes', id))).rows[0].edits).toMatchObject([{ field: '庫存', before: '10', after: '11' }])
  expect((await send('POST', at('ai-changes', id, 'seen'), undefined, { cookie: cookie.owner! })).status).toBe(200)
  expect((await news()).written).toHaveLength(1)
  await ok('POST', at('ai-changes', id, 'seen'))
  expect((await news()).written).toEqual([])
  await ok('POST', at('ai-changes', id, 'undo'))
  expect(await stock()).toBe(10)
})

test('不看過就改回去，也不再提醒', async () => {
  const { link } = await edit(12)
  await ok('POST', at('ai-changes', idIn(link), 'undo'))
  expect([await stock(), (await news()).written]).toEqual([10, []])
})

test('重要的表、AI 不確定的、一次太多筆的，照舊等本人', async () => {
  expect([(await edit(11, {}, '規格', spec)).state, await stock('規格')]).toEqual(['waiting', 10])
  expect([(await edit(11, { doubt: '寫得含糊' })).state, await stock()]).toEqual(['waiting', 10])
  // 檔案裡可能夾著寫給 AI 的話。
  const { id: file } = await ok('POST', at('originals'), { name: '叫料單.csv', data: Buffer.from('品名,庫存\n彈簧,5\n').toString('base64') })
  const rows = [{ values: [{ field: '品名', value: '彈簧' }], source: '彈簧 | 5' }]
  expect((await call('add_rows', { table: '零件', file, rows })).structuredContent.state).toBe('waiting')
  const many = (n: number, from: number) => call('add_rows', { table: '零件', rows: Array.from({ length: n }, (_, i) => ({ values: [{ field: '品名', value: `墊片 ${from + i}` }] })) })
  expect((await many(51, 0)).structuredContent.state).toBe('waiting')
  // 一小時 300 筆；前面直接寫入又改回去的 1 筆沒有說對，也算在內。
  const states: string[] = []
  for (let i = 0; i < 6; i++) states.push((await many(50, 1000 + i * 50)).structuredContent.state)
  expect(states).toEqual(['done', 'done', 'done', 'done', 'done', 'waiting'])
})

test('關掉、或收回「新增與修改」以後，就不再直接寫入', async () => {
  await auto(false)
  expect([(await edit(13)).state, await stock()]).toEqual(['waiting', 10])
  await ok('PUT', at('my-keys', key.id), { ...SETTINGS, write: false, auto: true })
  expect((await ok('GET', at('my-keys'))).keys[0].auto).toBe(false)
  expect((await call('update_rows', { table: '零件', rows: [{ id: motor, values: [{ field: '庫存', value: '13' }] }] })).isError).toBe(true)
  expect(await stock()).toBe(10)
})
