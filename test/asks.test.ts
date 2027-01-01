import { afterAll, beforeAll, expect, test } from 'vitest'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { optionsAfter, standing, type FieldAsk } from '../shared/ai/ask.ts'

// AI 提議調整欄位、救回資料、分享：本人按之前什麼都不改，連結只有本人打得開，做不到的當場說明。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const SCHEMA = 'asks_test'
let app: Awaited<ReturnType<typeof createApp>>, db: string
const cookie: Record<string, string> = {}
type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
const send = async (method: Method, url: string, payload: object | undefined, headers: Record<string, string>) => { const r = await app.app.inject({ method, url, payload, headers: { host: 'localhost:3000', ...headers } }); return { status: r.statusCode, body: r.json() } }
const at = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
const ok = async (method: Method, url: string, payload?: object, who = 'owner') => { const r = await send(method, url, payload, { cookie: cookie[who]! }); expect([r.status, r.body.error]).toEqual([200, undefined]); return r.body }
const key = async (who: string, more: object = {}) => (await ok('POST', at('my-keys'), { name: '我的助理', tables: ['零件', '廠商'], write: true, create: false, days: 30, ...more }, who)).token as string
const ask = async (token: string, changes: object[], table = '零件') => (await send('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'change_fields', arguments: { table, changes } } }, { authorization: `Bearer ${token}` })).body.result
const sealed = (link: string) => decodeURIComponent(/change=([^&]+)/.exec(link)![1]!)
const open = (who: string, link: string) => send('POST', at('ai-asks', 'open'), { ask: sealed(link) }, { cookie: cookie[who]! })
const fields = async () => (await ok('GET', at('tables'))).tables.find((t: { name: string }) => t.name === '零件').fields.map((f: { name: string; kind: string; options?: string[] }) => [f.name, f.kind, ...(f.options ? [f.options.join()] : [])].join(':'))

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  app = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  for (const who of ['owner', 'amy']) cookie[who] = `tabloom_session=${(await app.auth.acceptInvite(await app.auth.invite(`${who}@example.com`, who === 'owner'), 'correct horse battery')).token}`
  db = (await ok('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  await ok('POST', at('members'), { email: 'amy@example.com', access: 'edit' })
  await ok('POST', at('tables'), { name: '廠商', fields: [{ name: '名稱', kind: 'text' }] })
  await ok('POST', at('tables'), { name: '零件', fields: [{ name: '品名', kind: 'text' }, { name: '單價', kind: 'text' }, { name: '狀態', kind: 'select', options: ['使用中', '停用'] }] })
  for (const [品名, 單價] of [['馬達', '1200'], ['齒輪', '再議']]) await ok('POST', at('tables', '零件', 'rows'), { values: { 品名, 單價, 狀態: '使用中' } })
}, 60_000)
afterAll(async () => {
  await ok('DELETE', `/api/databases/${db}`)
  await app.app.close()
  await pool.query(`drop schema ${SCHEMA} cascade`)
  await pool.end()
})

const ALL: FieldAsk[] = [
  { do: 'add', field: '安全庫存', kind: 'number' }, { do: 'add', field: '廠商', kind: 'link', linkTable: '廠商' }, { do: 'rename', field: '品名', to: '零件名稱' },
  { do: 'kind', field: '單價', kind: 'number' }, { do: 'options', field: '狀態', add: ['打樣'], rename: [{ from: '停用', to: '停產' }] }]
const sent = ALL.map((c) => (c.do === 'options' ? { do: c.do, field: c.field, options: c.add, rename: c.rename } : c))

test('送出時什麼都不改；連結裡就是那幾項，會少掉內容的先告訴 AI', async () => {
  const before = await fields(), { structuredContent: said } = await ask(await key('owner'), sent)
  expect(said).toMatchObject({ state: 'waiting', message: expect.stringContaining('還沒有改') })
  expect(said.message).toContain('「單價」有 1 筆看不懂，例如「再議」')
  expect(await fields()).toEqual(before)
  const { status, body } = await open('owner', said.link)
  expect([status, body]).toEqual([200, { about: 'fields', table: '零件', key: '我的助理', until: expect.any(String), changes: ALL }])
})

test('連結只有本人打得開，改過、金鑰停用後都不算數', async () => {
  const token = await key('owner'), { link } = (await ask(token, sent)).structuredContent
  expect((await open('amy', link)).status).toBe(404)
  const text = sealed(link), other = text.slice(0, 60) + (text[60] === 'A' ? 'B' : 'A') + text.slice(61)
  expect((await send('POST', at('ai-asks', 'open'), { ask: other }, { cookie: cookie.owner! })).status).toBe(404)
  for (const k of (await ok('GET', at('my-keys'))).keys) await ok('DELETE', at('my-keys', k.id))
  expect((await open('owner', link)).body.error).toContain('已經關掉')
})

test('不能超過本人；做不到的說明是哪一項、為什麼', async () => {
  // 可以改資料，但表不是她建的。
  expect((await ask(await key('amy'), [{ do: 'add', field: '備註', kind: 'text' }])).content[0].text).toContain('只有建立這張表的人')
  expect((await ask(await key('owner', { write: false }), [{ do: 'add', field: '備註', kind: 'text' }])).isError).toBe(true)
  const token = await key('owner'), why = async (...changes: object[]) => { const r = await ask(token, changes); expect(r.isError).toBe(true); return r.content[0].text as string }
  expect(await why({ do: 'add', field: '備註', kind: 'text' }, { do: 'rename', field: '顏色', to: 'x' })).toMatch(/第 2 項：沒有「顏色」這個欄位。可以用的有：.*品名/)
  expect(await why({ do: 'add', field: '品名', kind: 'text' })).toContain('已經有「品名」')
  // 沒有開放給 AI 的表，連不過去。
  expect((await ask(await key('owner', { tables: ['零件'] }), [{ do: 'add', field: '供應商', kind: 'link', linkTable: '廠商' }])).isError).toBe(true)
  expect(await why({ do: 'kind', field: '單價', kind: 'image' })).toContain('不能從這裡換')
  expect(await why({ do: 'options', field: '狀態', rename: [{ from: '停用', to: '使用中' }] })).toContain('不能合在一起')
  expect(await why({ do: 'options', field: '狀態', options: ['停用'] })).toContain('本來就有了')
  expect(await why({ do: 'delete', field: '品名' })).toContain('參數不正確')
})

test('晚幾天才打開、打開兩次、做到一半停下來：照現在的欄位看還有哪幾項要做', () => {
  const now = [{ name: '品名', kind: 'text' as const }, { name: '單價', kind: 'text' as const }, { name: '狀態', kind: 'select' as const, options: ['使用中', '停用'] }]
  expect(standing(ALL, now)).toEqual(['open', 'open', 'open', 'open', 'open'])
  expect(standing(ALL, [{ name: '零件名稱', kind: 'text' }, { name: '安全庫存', kind: 'number' }, { name: '廠商', kind: 'link' }, { name: '單價', kind: 'number' }, { name: '狀態', kind: 'select', options: ['使用中', '停產', '打樣'] }])).toEqual(['done', 'done', 'done', 'done', 'done'])
  expect(standing(ALL, [{ name: '安全庫存', kind: 'text' }, { name: '品名', kind: 'text' }, { name: '零件名稱', kind: 'text' }])).toEqual(['gone', 'open', 'gone', 'gone', 'gone'])
  // 同一次裡先改名再換類型。
  expect(standing([{ do: 'rename', field: '單價', to: '價格' }, { do: 'kind', field: '價格', kind: 'number' }], now)).toEqual(['open', 'open'])
  expect(optionsAfter({ do: 'options', field: '狀態', add: ['打樣', '打樣', '停產'], rename: [{ from: '停用', to: '停產' }] }, ['使用中', '停用'])).toEqual([{ name: '使用中', was: '使用中' }, { name: '停產', was: '停用' }, { name: '打樣' }])
})

test('救回刪掉的資料：先列出來，再給連結；送出時還沒救回，別人刪的找不到', async () => {
  const rescue = async (token: string, ids?: string[]) => (await send('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'restore_rows', arguments: { table: '零件', ...(ids && { ids }) } } }, { authorization: `Bearer ${token}` })).body.result
  const count = async () => Number((await pool.query(`select count(*) from ${SCHEMA}.零件`)).rows[0].count)
  const token = await key('owner'), amy = await key('amy')
  const row = (await ok('POST', at('tables', '零件', 'rows'), { values: { 品名: '軸承' } })).id as string, hers = (await ok('POST', at('tables', '零件', 'rows'), { values: { 品名: '皮帶' } })).id as string
  await ok('POST', at('tables', '零件', 'changes'), { remove: [row] })
  await ok('POST', at('tables', '零件', 'changes'), { remove: [hers] }, 'amy')
  const before = await count()
  // 管理者看得到大家刪的，沒有負責這張表的人只有自己刪的。
  expect((await rescue(token)).structuredContent.rows).toEqual([{ id: hers, name: '皮帶', deletedAt: expect.any(String), by: 'amy@example.com' }, { id: row, name: '軸承', deletedAt: expect.any(String) }])
  expect((await rescue(amy)).structuredContent.rows).toEqual([{ id: hers, name: '皮帶', deletedAt: expect.any(String) }])
  expect((await rescue(amy, [row])).content[0].text).toContain('不在「零件」救得回來的清單裡')
  // 這張表的負責人，別人刪的也找得到，和網頁上一樣。
  for (const [who, found] of [['amy', [hers, row]], ['owner', [hers]]] as const) {
    await ok('PUT', at('tables', '零件', 'check'), { every: 90, who: `${who}@example.com` })
    expect((await rescue(amy)).structuredContent.rows.map((r: { id: string }) => r.id)).toEqual(found)
  }
  expect((await rescue(await key('owner', { write: false }))).isError).toBe(true)
  const { state, link } = (await rescue(token, [row, hers])).structuredContent
  expect([state, await count()]).toEqual(['waiting', before])
  expect((await open('amy', link)).status).toBe(404)
  const { body } = await open('owner', link)
  expect(body).toMatchObject({ about: 'restore', table: '零件', key: '我的助理' })
  // 按「對」時，畫面送出的就是這個。
  await ok('POST', at('tables', '零件', 'changes'), { restore: body.rows, whole: true })
  expect(await count()).toBe(before + 2)
  expect((await rescue(token)).structuredContent.rows).toEqual([])
})

test('分享：只有管理者可以，送出時誰都還沒加入；已經在用的人看得到哪些不從這裡改', async () => {
  const share = async (token: string, input: object) => (await send('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'share_with', arguments: { access: 'view', ...input } } }, { authorization: `Bearer ${token}` })).body.result
  const token = await key('owner'), members = async () => (await ok('GET', at('members'))).members.map((m: { email: string; access: string }) => [m.email, m.access]), before = await members()
  const { state, link } = (await share(token, { people: ['Bob@example.com'], tables: ['零件'], until: '2099-03-31' })).structuredContent
  expect([state, await members()]).toEqual(['waiting', before])
  expect((await open('owner', link)).body).toEqual({ about: 'share', people: ['bob@example.com'], access: 'view', tables: ['零件'], day: '2099-03-31', until: expect.any(String), key: '我的助理' })
  expect((await open('amy', link)).status).toBe(404)
  const why = async (who: string, input: object) => { const r = await share(who, input); expect(r.isError).toBe(true); return r.content[0].text as string }
  expect(await why(await key('amy'), { people: ['bob@example.com'] })).toContain('只有這個資料庫的負責人可以做這件事')
  expect(await why(token, { people: ['小明'] })).toContain('「小明」不是 email')
  expect(await why(token, { people: ['bob@example.com'], until: '2020-01-01' })).toContain('今天以後')
  expect(await why(token, { people: ['bob@example.com'], tables: ['薪資'] })).toContain('薪資')
  // 已經在用的人：一次開放一張，打開的是「誰看得到」。
  expect((await open('owner', (await share(token, { people: ['amy@example.com'], tables: ['零件'] })).structuredContent.link)).body).toMatchObject({ about: 'see', table: '零件', people: ['amy@example.com'] })
  expect(await why(token, { people: ['amy@example.com'], tables: ['零件'], until: '2099-03-31' })).toContain('不能在這裡設定用到哪一天')
  expect((await share(token, { people: ['amy@example.com'] })).structuredContent.message).toContain('會改成「可以看」')
  expect(await members()).toEqual(before)

  // 表的負責人：只能開放自己負責的表，給已經在用的人；和網頁上同一個檢查。
  cookie.cat = `tabloom_session=${(await app.auth.acceptInvite(await app.auth.invite('cat@example.com', false), 'correct horse battery')).token}`
  await ok('POST', at('members'), { email: 'cat@example.com', access: 'view' })
  const hers = await send('POST', at('tables'), { name: '庫存', fields: [{ name: '品名', kind: 'text' }] }, { cookie: cookie.amy! })
  expect(hers.status).toBe(200)
  const amy = await key('amy', { tables: ['零件', '廠商', '庫存'] }), one = (await share(amy, { people: ['cat@example.com'], tables: ['庫存'] })).structuredContent
  expect((await open('amy', one.link)).body).toEqual({ about: 'see', table: '庫存', people: ['cat@example.com'], until: expect.any(String), key: '我的助理' })
  expect(await why(amy, { people: ['cat@example.com'], tables: ['零件'] })).toContain('只有這個資料庫的負責人可以做這件事')
  expect(await why(amy, { people: ['bob@example.com'], tables: ['庫存'] })).toContain('還沒有加入的要請資料庫的管理者邀請')
  expect(await why(amy, { people: ['cat@example.com'], tables: ['庫存'], access: 'edit' })).toContain('現在只能看')
  // 送出之後換人負責，連結就打不開。
  await pool.query(`update tabloom.managers set user_id = (select id from tabloom.users where email = 'owner@example.com') where table_name = '庫存'`)
  expect((await open('amy', one.link)).status).toBe(403)
})

test('刪除：送出時一筆都沒少，只認得到的那幾筆；不能刪的人、救不回來的表不收', async () => {
  const drop = async (token: string, ids: string[], table = '零件') => (await send('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'remove_rows', arguments: { table, ids } } }, { authorization: `Bearer ${token}` })).body.result
  const count = async () => Number((await pool.query(`select count(*) from ${SCHEMA}.零件`)).rows[0].count)
  const token = await key('owner'), id = (await ok('POST', at('tables', '零件', 'rows'), { values: { 品名: '墊片' } })).id as string, before = await count()
  const { state, link } = (await drop(token, [id, id])).structuredContent
  expect([state, await count()]).toEqual(['waiting', before])
  expect((await open('owner', link)).body).toMatchObject({ about: 'remove', table: '零件', rows: [id] })
  expect((await open('amy', link)).status).toBe(404)
  expect((await drop(token, [id, '999999'])).content[0].text).toContain('沒有這幾個 id：999999')
  expect((await drop(await key('owner', { write: false }), [id])).isError).toBe(true)
  const amy = await key('amy')
  await ok('PATCH', at('members', (await ok('GET', at('members'))).members.find((m: { email: string }) => m.email === 'amy@example.com').userId), { access: 'view' })
  expect((await drop(amy, [id])).content[0].text).toContain('本人不能刪除')
  expect(await count()).toBe(before)
})
