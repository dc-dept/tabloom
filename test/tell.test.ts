import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import type { ReadersPage } from '../shared/care/readers.ts'
import type { Database, Missing, Report, Row } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'

// 用 AI 查到有錯、查不到時告訴維護的人，以及 AI 查過也算有人在用。會清空測試資料庫，說明見 api.test.ts。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_tell'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
let started: Awaited<ReturnType<typeof createApp>>, db: string, jia: string, secret: string
const cookie: Record<string, string> = {}, ids: Record<string, string> = {}, key: Record<string, string> = {}
/** viewer 只能看，limited 只看得到台北的、也看不到薪資，keeper 能改每一張，half 能改但看不到薪資。 */
const PEOPLE = { viewer: 'view', limited: 'view', keeper: 'edit', half: 'edit' } as const
type Who = 'owner' | keyof typeof PEOPLE

const at = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE'
async function call(method: Method, url: string, payload: object | undefined, headers: Record<string, string>) {
  const res = await started.app.inject({ method, url, payload, headers: { host: 'localhost:3000', ...headers } })
  return { status: res.statusCode, body: res.body ? res.json() : null }
}
async function ok<T = any>(who: Who, method: Method, url: string, payload?: object): Promise<T> {
  const { status, body } = await call(method, url, payload, { cookie: cookie[who]! })
  expect([status, body.error]).toEqual([200, undefined])
  return body
}
const tool = async (token: string, name: string, args: object) => {
  const { result } = (await call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { authorization: `Bearer ${token}` })).body
  return { failed: !!result.isError, text: result.content[0].text as string }
}
/** AI 說一件事，本人打開連結、按「送出」。回答是 AI 看到的；送出時被擋，就是那時的原因。 */
const tell = async (who: Who, args: object) => {
  const said = await tool(key[who]!, 'tell_keeper', args)
  if (said.failed) return { ...said, again: false }
  const { state, link } = JSON.parse(said.text) as { state: string; link: string }
  expect(state).toBe('waiting')
  const { status, body } = await call('POST', at('ai-asks', 'send'), { ask: new URLSearchParams(link.split('?')[1]).get('change') }, { cookie: cookie[who]! })
  return status === 200 ? { ...said, again: body.again as boolean } : { failed: true, text: body.error as string, again: false }
}
const reports = (who: Who) => ok<Report[]>(who, 'GET', at('reports'))
const missing = (who: Who) => ok<Missing[]>(who, 'GET', at('missing'))
const said = async (who: Who) => (await missing(who)).map((m) => [m.table, m.note])
const rows = async () => (await ok<{ rows: Row[] }>('owner', 'POST', at('tables', '設備', 'query'), { match: 'all', filters: [], sorts: [], search: '', limit: 50, offset: 0 })).rows

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  started = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  for (const who of ['owner', ...Object.keys(PEOPLE)]) cookie[who] = `tabloom_session=${(await started.auth.acceptInvite(await started.auth.invite(`${who}@example.com`, who === 'owner'), 'correct horse battery')).token}`
}, 60_000)
beforeEach(async () => {
  if (db) await ok('owner', 'DELETE', `/api/databases/${db}`)
  await pool.query(`drop schema ${SCHEMA} cascade; create schema ${SCHEMA}`)
  db = (await ok<Database>('owner', 'POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  for (const [who, access] of Object.entries(PEOPLE)) await ok('owner', 'POST', at('members'), { email: `${who}@example.com`, access })
  for (const m of (await ok('owner', 'GET', at('members'))).members) ids[m.email.split('@')[0]] = m.userId
  await ok('owner', 'POST', at('tables'), { name: '設備', fields: [{ name: '名稱', kind: 'text' }, { name: '數量', kind: 'number' }, { name: '啟用', kind: 'checkbox' }, { name: '標籤', kind: 'multi', options: ['甲', '乙'] }, { name: '地點', kind: 'select', options: ['台北', '高雄'] }, { name: '成本', kind: 'number' }] })
  await ok('owner', 'POST', at('tables'), { name: '薪資', fields: [{ name: '姓名', kind: 'text' }] })
  jia = (await ok<Row>('owner', 'POST', at('tables', '設備', 'rows'), { values: { 名稱: '相機', 數量: '3', 啟用: false, 地點: '台北', 成本: '77' } })).id!
  secret = (await ok<Row>('owner', 'POST', at('tables', '設備', 'rows'), { values: { 名稱: '伺服器', 數量: '1', 地點: '高雄' } })).id!
  await ok('owner', 'PUT', at('members', ids.limited!, 'limits', '設備'), { match: 'all', filters: [{ field: '地點', op: 'is', value: '台北' }], columns: { 成本: 'hide' } })
  for (const who of ['limited', 'half']) await ok('owner', 'PUT', at('members', ids[who]!, 'limits', '薪資'), { match: 'all', filters: [], hidden: true })
  for (const who of ['owner', ...Object.keys(PEOPLE)] as Who[]) key[who] = (await ok<{ token: string }>(who, 'POST', at('my-keys'), { name: 'AI', tables: ['設備'], write: false, create: false, days: 30 })).token
}, 60_000)
afterAll(async () => {
  await ok('owner', 'DELETE', `/api/databases/${db}`)
  await started.app.close()
  await pool.query(`drop schema ${SCHEMA} cascade`)
  await pool.end()
})

test('只能看的人也能讓 AI 送出修改建議：資料不變，維護的人照著改，他看得到結果', async () => {
  const before = await rows()
  const sent = await tell('viewer', { about: 'wrong', table: '設備', id: jia, changes: [{ field: '數量', value: '5' }, { field: '啟用', value: 'true' }, { field: '標籤', value: '甲、乙' }], note: '昨天盤點過' })
  expect([sent.failed, sent.text]).toEqual([false, expect.stringContaining('還沒有送出')])
  expect(await rows()).toEqual(before)
  const [r] = await reports('keeper')
  expect(r).toMatchObject({ table: '設備', row: jia, by: 'viewer@example.com', ai: true, keep: true, note: '昨天盤點過' })
  expect(r!.edits.map((e) => [e.field, e.before, e.after])).toEqual([['數量', '3', '5'], ['啟用', false, true], ['標籤', null, '甲\n乙']])
  // 走的是「這筆有錯」同一套：照著改、結案、說的人看到結果。
  await ok('keeper', 'POST', at('tables', '設備', 'changes'), { update: [{ id: jia, values: Object.fromEntries(r!.edits.map((e) => [e.field, e.after])) }] })
  await ok('keeper', 'POST', at('reports', r!.id, 'done'), { how: 'applied' })
  expect((await rows()).find((x) => x.id === jia)!.values).toMatchObject({ 數量: '5', 啟用: true, 標籤: '甲\n乙' })
  expect(await reports('viewer')).toMatchObject([{ id: r!.id, mine: true, how: 'applied', seen: false }])
})

test('同一件再送一次不會變成兩件；內容寫錯時說得出怎麼改', async () => {
  const wrong = { about: 'wrong', table: '設備', id: jia }
  await tell('viewer', { ...wrong, changes: [{ field: '數量', value: '5' }], note: '一' })
  expect((await tell('viewer', { ...wrong, changes: [{ field: '數量', value: '5' }], note: '換個說法' })).again).toBe(true)
  expect(await reports('keeper')).toHaveLength(1)
  await tell('viewer', { ...wrong, changes: [{ field: '數量', value: '6' }] })
  expect(await reports('keeper')).toHaveLength(2)
  for (const [args, why] of [[{ ...wrong, changes: [{ field: '數量', value: '很多' }] }, '不能填'], [{ ...wrong, changes: [{ field: '地點', value: '台中' }] }, '台北、高雄'], [{ ...wrong, changes: [{ field: '數量', value: '3' }] }, '一樣'], [wrong, '哪裡不對'],
    [{ about: 'wrong', table: '設備', note: 'x' }, 'query_table'], [{ about: 'wrong', id: jia, note: 'x' }, 'query_table'], [{ about: 'missing' }, 'note'], [{ about: 'missing', id: jia, note: 'x' }, '不要寫 id']] as const) {
    expect(await tell('viewer', args)).toMatchObject({ failed: true, text: expect.stringContaining(why) })
  }
})

test('看不到的那一筆、欄位與表格，回答和不存在的一字不差，也不會送出', async () => {
  const same = async (args: (name: string) => object, hidden: string, none: string) => {
    const [a, b] = [await tell('limited', args(hidden)), await tell('limited', args(none))]
    expect([a.failed, b.failed]).toEqual([true, true])
    expect(a.text.replaceAll(hidden, '')).toBe(b.text.replaceAll(none, ''))
  }
  await same((id) => ({ about: 'wrong', table: '設備', id, note: '錯了' }), secret, '99999')
  await same((id) => ({ about: 'wrong', table: '設備', id, changes: [{ field: '數量', value: '9' }] }), secret, '99999')
  await same((field) => ({ about: 'wrong', table: '設備', id: jia, changes: [{ field, value: '9' }] }), '成本', '沒有這欄')
  await same((table) => ({ about: 'wrong', table, id: '1', note: '錯了' }), '薪資', '沒有這張')
  await same((table) => ({ about: 'missing', table, note: '獎金' }), '薪資', '沒有這張')
  // 沒有勾選給 AI 的表格，本人看得到也一樣。
  expect((await tell('viewer', { about: 'missing', table: '薪資', note: '獎金' })).text).toContain('沒有開放給這把金鑰')
  expect([await reports('owner'), await missing('owner')]).toEqual([[], []])
})

test('查不到時記下缺什麼：能維護整張表的人看得到，沒有合適的表只給管理者；都不知道是誰問的', async () => {
  // 那類資料其實有沒有，回答都一樣。
  const [has, none] = [await tell('limited', { about: 'missing', table: '設備', note: '高雄的伺服器' }), await tell('limited', { about: 'missing', table: '設備', note: '廠商的傳真號碼' })]
  // 連結是加密的，每次都不同；其他一字不差。
  const plain = (r: { text: string }) => ({ ...JSON.parse(r.text), link: '' })
  expect([has.again, plain(has)]).toEqual([none.again, plain(none)])
  await tell('viewer', { about: 'missing', note: '各部門的公務車' })
  const about = [['設備', '高雄的伺服器'], ['設備', '廠商的傳真號碼']]
  expect(await said('keeper')).toEqual(about)
  expect(await said('half')).toEqual(about)
  expect(await said('owner')).toEqual([...about, [null, '各部門的公務車']])
  expect([await said('viewer'), await said('limited')]).toEqual([[], []])
  // 送出去的只有這三項；存的地方也沒有是誰問的，內容加密。
  expect(Object.keys((await missing('owner'))[0]!).toSorted()).toEqual(['id', 'note', 'table'])
  const { rows: stored, fields } = await pool.query('select * from tabloom.missing')
  expect(fields.map((f) => f.name).toSorted()).toEqual(['absent', 'database_id', 'day', 'digest', 'done', 'id', 'payload', 'person', 'table_oid'])
  expect(stored.map((r) => (r.payload as Buffer).toString()).join()).not.toMatch(/傳真|公務車/)
  // 改成看不到整張表之後，就看不到了。
  await ok('owner', 'PUT', at('members', ids.half!, 'limits', '設備'), { match: 'all', filters: [{ field: '地點', op: 'is', value: '台北' }] })
  expect(await said('half')).toEqual([])
})

test('同一類只留一件；看過的不再出現，按錯了放得回來；不能替別人處理', async () => {
  await tell('viewer', { about: 'missing', table: '設備', note: '廠商的傳真號碼' })
  await tell('limited', { about: 'missing', table: '設備', note: '廠商的 傳真號碼。' })
  await tell('viewer', { about: 'missing', note: '公務車' })
  expect(await said('keeper')).toEqual([['設備', '廠商的傳真號碼']])
  const [a, b] = await missing('owner')
  const done = async (who: Who, id: string, body?: object) => (await call('POST', at('missing', id, 'done'), body, { cookie: cookie[who]! })).status
  expect([await done('viewer', a!.id), await done('limited', a!.id), await done('keeper', b!.id)]).toEqual([404, 404, 404])
  expect([await done('keeper', a!.id), await done('keeper', a!.id)]).toEqual([200, 404])
  await tell('viewer', { about: 'missing', table: '設備', note: '廠商的傳真號碼' })
  expect(await said('keeper')).toEqual([])
  expect(await done('keeper', a!.id, { undo: true })).toBe(200)
  expect(await said('keeper')).toEqual([['設備', '廠商的傳真號碼']])
})

test('看得出在問誰的不收；一天記太多件也不收', async () => {
  for (const note of ['amy@example.com 的分機', '０９１２-３４５-６７８ 是誰的', 'A123456789 的資料', '工號 1204567 的主管', '字'.repeat(101)]) expect((await tell('viewer', { about: 'missing', table: '設備', note })).failed, note).toBe(true)
  expect(await said('owner')).toEqual([])
  for (const note of ['2025 年以前的維修紀錄', '2024-01-01 到 2025/12/31 的外借', '2023-2025 的報價']) expect((await tell('half', { about: 'missing', table: '設備', note })).failed, note).toBe(false)
  let left = 0
  while (!(await tell('keeper', { about: 'missing', table: '設備', note: `第 ${left} 類` })).failed && left < 50) left++
  expect(left).toBe(20)
})

test('自己在畫面上說少了哪一筆：有沒有都回答一樣，看不到的表和不存在的一樣，也不說是誰', async () => {
  const say = async (who: Who, table: string | null, note: string) => { const { status, body } = await call('POST', at('missing'), { table, note }, { cookie: cookie[who]! }); return [status, body] }
  // 高雄的伺服器其實有，只是他看不到。
  expect(await say('limited', '設備', '高雄的伺服器')).toEqual([200, { receipt: expect.any(String) }])
  expect(await say('limited', '設備', '沒有這台')).toEqual([200, { receipt: expect.any(String) }])
  const [hidden, none] = [await say('limited', '薪資', '小王'), await say('limited', '沒有這張', '小王')]
  expect(hidden[0]).toBe(404)
  expect(JSON.stringify(hidden).replaceAll('薪資', '')).toBe(JSON.stringify(none).replaceAll('沒有這張', ''))
  // 自己寫的，可以寫是哪一筆；空白與太長的不收。
  expect((await say('viewer', null, '王小明 0912-345-678'))[0]).toBe(200)
  for (const note of ['　', '字'.repeat(101)]) expect((await say('viewer', '設備', note))[0]).toBe(400)
  expect(await said('keeper')).toEqual([['設備', '高雄的伺服器'], ['設備', '沒有這台']])
  expect((await missing('owner')).map((m) => [m.table, m.person])).toEqual([['設備', true], ['設備', true], [null, true]])
  expect(JSON.stringify(await missing('owner'))).not.toMatch(/limited|viewer/)
  expect(await said('viewer')).toEqual([])
})

test('補好了就自己收掉，說的人用自己的權限看得到才說補好了，哪裡都不記是誰', async () => {
  const say = async (who: Who, table: string | null, note: string) => (await ok<{ receipt: string }>(who, 'POST', at('missing'), { table, note })).receipt
  const arrived = async (who: Who, ...receipts: string[]) => (await ok<{ at: number }[]>(who, 'POST', at('missing', 'arrived'), { receipts })).map((r) => r.at)
  const add = (values: object) => ok('owner', 'POST', at('tables', '設備', 'rows'), { values })
  const { rows: [name] } = await pool.query<{ label: string }>(`select 名稱 as label from ${SCHEMA}.設備 where 地點 = '高雄' limit 1`)
  // 高雄那台早就有，只是他看不到：不能自己收掉，也不能告訴他。
  const [hidden, taipei, kaohsiung, nowhere] = [await say('limited', '設備', name!.label), await say('limited', '設備', '新的投影機'), await say('limited', '設備', '新的咖啡機'), await say('limited', null, '新的除濕機')]
  const all = [hidden, taipei, kaohsiung, nowhere]
  expect((await said('owner')).length).toBe(4)
  expect(await arrived('limited', ...all)).toEqual([])
  await add({ 名稱: '新的投影機', 地點: '台北' }); await add({ 名稱: '新的咖啡機', 地點: '高雄' })
  expect(await said('owner')).toEqual([['設備', name!.label], [null, '新的除濕機']])
  expect(await said('keeper')).toEqual([['設備', name!.label]])
  // 咖啡機補好了，但他看不到，所以不說。
  expect(await arrived('limited', ...all)).toEqual([1])
  await add({ 名稱: '新的除濕機', 地點: '台北' })
  expect(await said('owner')).toEqual([['設備', name!.label]])
  expect(await arrived('limited', ...all)).toEqual([1, 3])
  // 別人拿去沒有用，改過的也不算。
  expect(await arrived('viewer', ...all)).toEqual([])
  expect(await arrived('limited', `${taipei.slice(0, -4)}AAAA`, 'x')).toEqual([])
  // 說的時候自己就找得到的，之後不說。
  expect(await arrived('limited', await say('limited', '設備', '新的投影機'))).toEqual([])
  expect((await pool.query('select * from tabloom.missing')).fields.map((f) => f.name)).not.toContain('user_id')
})

test('補好又刪掉的，再說一次還是看得到；AI 說的缺哪一類不會自己收掉', async () => {
  const say = () => ok('viewer', 'POST', at('missing'), { table: '設備', note: '備用螢幕' })
  await say(); await tell('viewer', { about: 'missing', table: '設備', note: '備用鍵盤' })
  expect((await said('owner')).length).toBe(2)
  const [a, b] = await Promise.all(['備用螢幕', '備用鍵盤'].map((名稱) => ok<Row>('owner', 'POST', at('tables', '設備', 'rows'), { values: { 名稱, 地點: '台北' } })))
  expect(await said('owner')).toEqual([['設備', '備用鍵盤']])
  await ok('owner', 'POST', at('tables', '設備', 'changes'), { remove: [a!.id, b!.id] })
  await say()
  expect(await said('owner')).toEqual([['設備', '備用鍵盤'], ['設備', '備用螢幕']])
})

test('共用的金鑰不是某個人，不能替人送出，清單上也沒有', async () => {
  const { token } = await ok<{ token: string }>('owner', 'POST', at('keys'), { name: '客服', tables: ['設備'] })
  const { result } = (await call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { authorization: `Bearer ${token}` })).body
  expect(result.tools.map((t: { name: string }) => t.name)).not.toContain('tell_keeper')
  expect((await tool(token, 'tell_keeper', { about: 'missing', table: '設備', note: 'x' })).failed).toBe(true)
  expect((await call('POST', '/api/v1/tell', { about: 'wrong', table: '設備', id: jia, note: 'x' }, { authorization: `Bearer ${token}` })).status).toBe(403)
  expect([await reports('owner'), await missing('owner')]).toEqual([[], []])
})

test('AI 查過也算有人在用：和打開過的合在一起、同一個人算一次，照樣只說級距', async () => {
  const readers = async (who: Who = 'owner') => (await ok<ReadersPage>(who, 'GET', at('readers'))).tables.find((t) => t.table === '設備')
  const more = await Promise.all(Array.from({ length: 4 }, async (_, i) => {
    const email = `r${i}@example.com`
    if (!(await pool.query('select from tabloom.users where email = $1', [email])).rowCount) cookie[`r${i}`] = `tabloom_session=${(await started.auth.acceptInvite(await started.auth.invite(email, false), 'correct horse battery')).token}`
    return email
  }))
  for (const email of more) await ok('owner', 'POST', at('members'), { email, access: 'view' })
  const asks = async (who: string) => (await ok<{ token: string }>(who as Who, 'POST', at('my-keys'), { name: 'AI', tables: ['設備'], write: false, create: false, days: 30 })).token
  // 看有哪些表格不算；查一張、看一筆、看改了什麼都算。
  await tool(key.viewer!, 'list_tables', {})
  expect((await pool.query(`select from tabloom.prefs where key like 'asked:%'`)).rowCount).toBe(0)
  await tool(key.viewer!, 'query_table', { table: '設備' })
  await tool(key.limited!, 'get_row', { table: '設備', id: jia })
  await tool(await asks('r0'), 'list_changes', { table: '設備', from: new Date(Date.now() - 3_600_000).toISOString() })
  // 同一個人又打開又用 AI 查，只算一次；自己的 AI 不算，所以現在是 4 位，不說。
  await ok('viewer', 'PUT', at('tables', '設備', 'last'), { view: null })
  await tool(key.owner!, 'query_table', { table: '設備' })
  await ok('r1' as Who, 'PUT', at('tables', '設備', 'last'), { view: null })
  expect(await readers()).toEqual({ table: '設備', people: null, from: [] })
  await tool(await asks('r2'), 'query_table', { table: '設備' })
  expect(await readers()).toEqual({ table: '設備', people: 5, from: [] })
  // 共用的金鑰不是人；太久以前的不算；只能看的人看不到人數。
  const { token } = await ok<{ token: string }>('owner', 'POST', at('keys'), { name: '客服', tables: ['設備'] })
  await tool(token, 'query_table', { table: '設備' })
  expect((await readers())!.people).toBe(5)
  expect(await readers('viewer')).toBeUndefined()
  await pool.query(`update tabloom.prefs set at = now() - interval '31 days' where key like 'asked:%' and user_id = (select id from tabloom.users where email = 'r2@example.com')`)
  expect((await readers())!.people).toBeNull()
})

test('設定資料庫重新啟動時照舊可以用', async () => {
  await tell('viewer', { about: 'missing', table: '設備', note: '保固' })
  const again = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  await again.app.close()
  expect(await said('owner')).toEqual([['設備', '保固']])
})
