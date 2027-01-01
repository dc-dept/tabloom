import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'

// 兩件相連的事（新客戶和他的訂單）一次送、本人按一次：一起寫入或一起不寫，也一起改回去。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const SCHEMA = 'together_ai_test'
let app: Awaited<ReturnType<typeof createApp>>, db: string, cookie: string, key: string, maker: string
type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
const send = async (method: Method, url: string, payload?: object) => { const r = await app.app.inject({ method, url, payload, headers: { host: 'localhost:3000', cookie } }); return { status: r.statusCode, body: r.json() } }
const at = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
const ok = async (method: Method, url: string, payload?: object) => { const r = await send(method, url, payload); expect([r.status, r.body.error]).toEqual([200, undefined]); return r.body }
const call = async (args: object, by = key) => (await app.app.inject({ method: 'POST', url: '/mcp', headers: { host: 'localhost:3000', authorization: `Bearer ${by}` }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'add_rows', arguments: args } } })).json().result
const row = (values: Record<string, string>, more = {}) => ({ values: Object.entries(values).map(([field, value]) => ({ field, value })), ...more })
const names = async (table: string, field = '名稱') => (await pool.query(`select "${field}" as n from ${SCHEMA}."${table}" order by id`)).rows.map((r) => r.n)
const idIn = (r: { structuredContent: { link: string } }) => /ai=(\d+)/.exec(r.structuredContent.link)![1]!
const ORDER = { table: '訂單', first: [{ table: '客戶', rows: [row({ 名稱: '日昇機電' })] }], rows: [row({ 單號: 'SO-046', 客戶: '日昇機電' })] }

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  app = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  cookie = `tabloom_session=${(await app.auth.acceptInvite(await app.auth.invite('owner@example.com', true), 'correct horse battery')).token}`
  db = (await ok('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  for (const [name, fields] of Object.entries({
    客戶: [{ name: '名稱', kind: 'text' }], 零件: [{ name: '品名', kind: 'text' }, { name: '料號', kind: 'text' }],
    訂單: [{ name: '單號', kind: 'text' }, { name: '客戶', kind: 'link', linkTable: '客戶' }], 用料: [{ name: '組', kind: 'text' }, { name: '零件', kind: 'link', linkTable: '零件' }, { name: '客戶', kind: 'link', linkTable: '客戶' }, { name: '用量', kind: 'number' }],
  })) await ok('POST', at('tables'), { name, fields })
  await ok('POST', at('tables', '零件', 'rows'), { values: { 品名: '油封', 料號: 'S-010' } })
  key = (await ok('POST', at('my-keys'), { name: '我的助理', tables: ['客戶', '零件', '訂單', '用料'], write: true, create: false, days: 30 })).token
  maker = (await ok('POST', at('my-keys'), { name: '會建表的', tables: ['客戶'], write: true, create: true, days: 30 })).token
}, 60_000)
beforeEach(async () => { await pool.query(`delete from ${SCHEMA}."訂單"; delete from ${SCHEMA}."用料"; delete from ${SCHEMA}."客戶"; delete from ${SCHEMA}."零件" where "料號" <> 'S-010'; delete from tabloom.key_changes`) })
afterAll(async () => { await app.app.close(); await pool.query(`drop schema ${SCHEMA} cascade`); await pool.end() })

test('新客戶和他的訂單：按之前都沒有寫，按一次一起寫入並連好，兩張表都有紀錄，一次改回去', async () => {
  const sent = await call(ORDER), id = idIn(sent)
  expect(sent.structuredContent).toMatchObject({ state: 'waiting', message: expect.stringContaining('先新增的「客戶」1 筆') })
  expect([await names('客戶'), await names('訂單', '單號')]).toEqual([[], []])
  const shown = await ok('GET', at('ai-changes', id))
  expect(shown.first).toMatchObject([{ table: '客戶', rows: [{ edits: [{ field: '名稱', after: '日昇機電' }] }] }])
  expect(shown.rows[0].edits).toMatchObject([{ field: '單號', after: 'SO-046' }, { field: '客戶', labels: { new: '日昇機電' }, fresh: true }])

  const done = await ok('POST', at('ai-changes', id, 'accept'), {})
  expect(done.first).toMatchObject([{ table: '客戶', ids: [expect.any(String)] }])
  const linked = (await pool.query(`select c."名稱" as n from ${SCHEMA}."訂單" o join ${SCHEMA}."客戶" c on c.id = o."客戶"`)).rows
  expect(linked).toEqual([{ n: '日昇機電' }])
  expect((await ok('GET', at('tables', '客戶', 'rows', done.first[0].ids[0], 'history')))[0]).toMatchObject({ action: 'insert', via: '我的助理' })
  expect((await ok('GET', at('ai-changes', id))).first).toMatchObject([{ table: '客戶', rows: [{ name: '日昇機電' }] }])

  expect(await ok('POST', at('ai-changes', id, 'undo'))).toMatchObject({ skipped: 0 })
  expect([await names('客戶'), await names('訂單', '單號')]).toEqual([[], []])
})

test('後來又有別的資料連到新客戶時，改回去只拿掉訂單', async () => {
  const id = idIn(await call(ORDER)), { first } = await ok('POST', at('ai-changes', id, 'accept'), {})
  await ok('POST', at('tables', '訂單', 'rows'), { values: { 單號: 'SO-047', 客戶: first[0].ids[0] } })
  expect(await ok('POST', at('ai-changes', id, 'undo'))).toMatchObject({ skipped: 1 })
  expect([await names('客戶'), await names('訂單', '單號')]).toEqual([['日昇機電'], ['SO-047']])
})

test('用料號也連得到新零件；品名一樣、料號不同的是另一筆；好幾張表可以一起', async () => {
  const sent = await call({ table: '用料', first: [{ table: '零件', rows: [row({ 品名: '油封', 料號: 'S-031' })] }, { table: '客戶', rows: [row({ 名稱: '日昇機電' })] }], rows: [row({ 組: 'A-12', 零件: 'S-031', 客戶: '日昇機電', 用量: '1' })] })
  await ok('POST', at('ai-changes', idIn(sent), 'accept'), {})
  expect((await pool.query(`select p."料號" as p, c."名稱" as c from ${SCHEMA}."用料" u join ${SCHEMA}."零件" p on p.id = u."零件" join ${SCHEMA}."客戶" c on c.id = u."客戶"`)).rows).toEqual([{ p: 'S-031', c: '日昇機電' }])
})

test('寫錯時整次退回，並說怎麼改', async () => {
  const fail = async (args: object) => { const r = await call(args); expect(r.isError).toBe(true); return JSON.stringify(r.content) }
  expect(await fail({ ...ORDER, first: undefined })).toContain('寫在 first')
  expect(await fail({ ...ORDER, rows: [row({ 單號: 'SO-046' })] })).toContain('沒有被連到')
  await ok('POST', at('tables', '客戶', 'rows'), { values: { 名稱: '日昇機電' } })
  expect(await fail(ORDER)).toContain('已經有「日昇機電」')
  expect(await names('訂單', '單號')).toEqual([])
})

test('連在一起的不能只決定一半；有一筆寫不進去就都不寫，還等著他決定', async () => {
  const id = idIn(await call({ ...ORDER, rows: [...ORDER.rows, row({ 單號: 'SO-048', 客戶: '日昇機電' })] }))
  expect((await send('POST', at('ai-changes', id, 'accept'), { skip: [1] })).status).toBe(409)
  expect((await send('POST', at('ai-changes', id, 'refuse'), { rows: [0] })).status).toBe(409)
  expect((await send('POST', at('ai-changes', id, 'accept'), { edit: [{ row: 0, values: { 客戶: '1' } }] })).status).toBe(409)
  await pool.query(`alter table ${SCHEMA}."訂單" add constraint no46 check ("單號" <> 'SO-046')`)
  expect((await send('POST', at('ai-changes', id, 'accept'), {})).status).not.toBe(200)
  await pool.query(`alter table ${SCHEMA}."訂單" drop constraint no46`)
  expect([await names('客戶'), (await ok('GET', at('ai-changes'))).waiting.length]).toEqual([[], 1])
  await ok('POST', at('ai-changes', id, 'refuse'))
  expect(await names('客戶')).toEqual([])
})

test('要先經過同意的表不能一起送；送出以後才設成重要的，也不會先寫一半', async () => {
  const owner = { cookie, key }, gate = (add: boolean) => ok('PUT', at('tables', '客戶', 'gate'), { fields: [], add, del: false, only: null, people: [] })
  const amy = `tabloom_session=${(await app.auth.acceptInvite(await app.auth.invite('amy@example.com', false), 'correct horse battery')).token}`
  await ok('POST', at('members'), { email: 'amy@example.com', access: 'edit' })
  cookie = amy
  const made = await ok('POST', at('my-keys'), { name: '小美的助理', tables: ['客戶', '訂單'], write: true, create: false, days: 30 })
  key = made.token
  const id = idIn(await call(ORDER))
  cookie = owner.cookie; await gate(true); cookie = amy
  const again = await call(ORDER), late = await send('POST', at('ai-changes', id, 'accept'), {})
  expect([again.isError, JSON.stringify(again.content).includes('要先經過同意'), late.status]).toEqual([true, true, 409])
  expect([await names('客戶'), await names('訂單', '單號')]).toEqual([[], []])

  // 一般的表、他自己打開直接寫入時，也一次寫好。
  cookie = owner.cookie; await gate(false); cookie = amy
  await ok('PUT', at('my-keys', (await ok('GET', at('my-keys'))).keys[0].id), { name: '小美的助理', tables: ['客戶', '訂單'], write: true, create: false, auto: true })
  expect((await call(ORDER)).structuredContent.state).toBe('done')
  expect([await names('客戶'), await names('訂單', '單號')]).toEqual([['日昇機電'], ['SO-046']])
  await ok('POST', at('ai-changes', (await ok('GET', at('ai-changes'))).written[0].id, 'undo'))
  expect(await names('客戶')).toEqual([])
  cookie = owner.cookie; key = owner.key
})

test('同一次新增的幾筆可以彼此連：會議紀錄的時程按一次就連好先後，順序不變，一次改回去', async () => {
  const made = await app.app.inject({ method: 'POST', url: '/mcp', headers: { host: 'localhost:3000', authorization: `Bearer ${maker}` }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'create_table', arguments: { name: '時程', fields: [{ name: '工作', kind: 'text' }, { name: '要等哪幾件', kind: 'links', linkTable: '時程' }, { name: '大項', kind: 'link', linkTable: '時程' }] } } } })
  expect(made.json().result.structuredContent).toMatchObject({ table: '時程' })
  const add = (rows: object[]) => call({ table: '時程', rows }, maker)
  const waits = async () => Object.fromEntries((await ok('POST', at('tables', '時程', 'query'), { match: 'all', filters: [], sorts: [], search: '', limit: 50, offset: 0 })).rows.map((r: { values: Record<string, string>; labels: Record<string, string> }) => [r.values['工作'], [r.labels['要等哪幾件'] ?? null, r.labels['大項'] ?? null]]))
  await ok('POST', at('tables', '時程', 'rows'), { values: { 工作: '談規格' } })

  // 打樣寫在它要等的電路圖前面；要等的有表裡原本的，也有這次才新增的。
  const id = idIn(await add([row({ 工作: '打樣', 要等哪幾件: '電路圖、談規格', 大項: '樣品' }), row({ 工作: '電路圖', 要等哪幾件: '談規格' }), row({ 工作: '樣品' })]))
  const shown = await ok('GET', at('ai-changes', id))
  expect(shown.rows[0].edits).toMatchObject([{ field: '工作' }, { field: '大項', labels: { new: '樣品' }, fresh: true }, { field: '要等哪幾件', labels: { new: '談規格、電路圖' }, fresh: true }])
  expect((await send('POST', at('ai-changes', id, 'accept'), { skip: [1] })).status).toBe(409)
  expect((await send('POST', at('ai-changes', id, 'refuse'), { rows: [1] })).status).toBe(409)
  await ok('POST', at('ai-changes', id, 'accept'), {})
  const now = await waits()
  expect(now).toMatchObject({ 電路圖: ['談規格', null], 樣品: [null, null] })
  expect([now['打樣'][0].split('\n').sort(), now['打樣'][1]]).toEqual([['談規格', '電路圖'].sort(), '樣品'])
  expect(await ok('POST', at('ai-changes', id, 'undo'))).toMatchObject({ skipped: 0 })
  expect(Object.keys(await waits())).toEqual(['談規格'])

  const fail = async (rows: object[]) => { const r = await add(rows); expect(r.isError).toBe(true); return JSON.stringify(r.content) }
  expect(await fail([row({ 工作: '甲', 要等哪幾件: '乙' }), row({ 工作: '乙', 要等哪幾件: '甲' })])).toContain('連回自己')
  expect(await fail([row({ 工作: '甲', 要等哪幾件: '甲' })])).toContain('不能連到自己')
  expect(await fail([row({ 工作: '甲' }), row({ 工作: '甲' }), row({ 工作: '乙', 要等哪幾件: '甲' })])).toContain('有好幾筆叫「甲」')
  expect(await fail([row({ 工作: '甲', 要等哪幾件: '沒有這件' })])).toContain('一起寫在 rows')
  expect(Object.keys(await waits())).toEqual(['談規格'])
})

test('只能填自己的人：本人那一欄自動填好；要幫別人填，送出之前就說不行', async () => {
  await ok('POST', at('tables'), { name: '報名', fields: [{ name: '活動', kind: 'text' }, { name: '本人', kind: 'person' }] })
  const owner = cookie
  const mei = `tabloom_session=${(await app.auth.acceptInvite(await app.auth.invite('mei@example.com', false), 'correct horse battery')).token}`
  await ok('POST', at('members'), { email: 'mei@example.com', access: 'edit' })
  const who = (await ok('GET', at('members'))).members.find((m: { email: string }) => m.email === 'mei@example.com')
  await ok('PUT', at('members', String(who.userId), 'limits', '報名'), { match: 'all', filters: [{ field: '本人', op: 'isMe' }] })
  try {
    cookie = mei
    // 自己在畫面上新增，不必先填是誰。
    expect((await ok('POST', at('tables', '報名', 'rows'), { values: { 活動: '家庭日' } })).values.本人).toBe('mei@example.com')
    const mine = (await ok('POST', at('my-keys'), { name: '小美的助理', tables: ['報名'], write: true, create: false, days: 30 })).token
    const other = await call({ table: '報名', rows: [row({ 活動: '聚餐', 本人: 'owner@example.com' })] }, mine)
    expect(other.isError).toBe(true)
    expect(other.content[0].text).toContain('只能填自己的')
    const id = idIn(await call({ table: '報名', rows: [row({ 活動: '聚餐' })] }, mine))
    await ok('POST', at('ai-changes', id, 'accept'), {})
    expect((await pool.query(`select "本人" as n from ${SCHEMA}."報名" order by id`)).rows).toEqual([{ n: 'mei@example.com' }, { n: 'mei@example.com' }])
  } finally { cookie = owner }
})
