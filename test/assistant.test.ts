import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import type { AiNews, Database, HistoryEntry, KeyChange, KeyPreview, MemberKey, Row, Suggestion, Table, TableAdd } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { backed, unusedLines } from '../server/ai/assistant.ts'
import { createPool } from '../server/db.ts'
import { timeless } from './timeless.ts'

// 個人金鑰：AI 用本人的權限，再減去沒勾選的。會清空測試資料庫，說明見 api.test.ts。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_assistant'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)

let started: Awaited<ReturnType<typeof createApp>>
let db: string
const cookie: Record<string, string> = {}
const ids: Record<string, string> = {}
const PEOPLE = { viewer: 'view', editor: 'edit', maker: 'edit' } as const

const at = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
type Method = 'GET' | 'PATCH' | 'POST' | 'PUT' | 'DELETE'
async function call(method: Method, url: string, payload: object | undefined, headers: Record<string, string>) {
  const res = await started.app.inject({ method, url, payload, headers: { host: 'localhost:3000', ...headers } })
  return { status: res.statusCode, body: res.body ? res.json() : null }
}
const as = (who: string, method: Method, url: string, payload?: object) => call(method, url, payload, { cookie: cookie[who]! })
async function ok<T = any>(method: Method, url: string, payload?: object, who = 'owner'): Promise<T> {
  const { status, body } = await as(who, method, url, payload)
  expect([status, body.error]).toEqual([200, undefined])
  return body
}
const v1 = (token: string, method: Method, path: string, payload?: object) => call(method, `/api/v1${encodeURI(path)}`, payload, { authorization: `Bearer ${token}` })
const rpc = async (token: string, method: string, params: object = {}) => (await call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method, params }, { authorization: `Bearer ${token}` })).body.result
const tool = (token: string, name: string, args: object) => rpc(token, 'tools/call', { name, arguments: args })
const allowed = { name: '我的助理', tables: ['訂單', '客戶'], write: true, create: false, days: 90 }
const newKey = async (who: string, more: object = {}) => (await ok<{ token: string }>('POST', at('my-keys'), { ...allowed, ...more }, who)).token
const mine = (who: string) => ok<{ keys: MemberKey[]; changes: KeyChange[]; canCreate: boolean }>('GET', at('my-keys'), undefined, who)
/** AI 送來的都先等本人確認；這裡由本人依送來的順序全部同意。 */
const agree = async (who: string) => { for (const c of (await mine(who)).changes.filter((c) => c.state === 'waiting').toSorted((a, b) => Number(a.id) - Number(b.id))) await ok('POST', at('ai-changes', c.id, 'accept'), {}, who) }
const row = (o: Record<string, string>) => ({ values: Object.entries(o).map(([field, value]) => ({ field, value })) })
const all = async (table = '訂單') => (await ok<{ rows: Row[] }>('POST', at('tables', table, 'query'), { match: 'all', filters: [], sorts: [], search: '', limit: 500, offset: 0 })).rows
let shan: string
let first: string

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  started = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  for (const who of ['owner', ...Object.keys(PEOPLE)]) {
    cookie[who] = `tabloom_session=${(await started.auth.acceptInvite(await started.auth.invite(`${who}@example.com`, who === 'owner'), 'correct horse battery')).token}`
  }
}, 60_000)
beforeEach(async () => {
  if (db) await ok('DELETE', `/api/databases/${db}`)
  await pool.query(`drop schema ${SCHEMA} cascade; create schema ${SCHEMA}`)
  db = (await ok<Database>('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  for (const [who, access] of Object.entries(PEOPLE)) await ok('POST', at('members'), { email: `${who}@example.com`, access })
  for (const m of (await ok('GET', at('members'))).members) ids[m.email.split('@')[0]] = m.userId
  await ok('POST', at('tables'), { name: '客戶', fields: [{ name: '名稱', kind: 'text' }] })
  await ok('POST', at('tables'), { name: '薪資', fields: [{ name: '姓名', kind: 'text' }] })
  await ok('POST', at('tables'), { name: '訂單', fields: [
    { name: '品名', kind: 'text' }, { name: '數量', kind: 'number' }, { name: '交期', kind: 'date' }, { name: '時間', kind: 'datetime' }, { name: '完成', kind: 'checkbox' },
    { name: '狀態', kind: 'select', options: ['處理中', '完成'] }, { name: '認證', kind: 'multi', options: ['甲', '乙'] }, { name: '客戶', kind: 'link', linkTable: '客戶' }, { name: '協力', kind: 'links', linkTable: '客戶' }, { name: '薪等', kind: 'link', linkTable: '薪資' }] })
  shan = (await ok<Row>('POST', at('tables', '客戶', 'rows'), { values: { 名稱: '山海' } })).id!
  await ok('POST', at('tables', '客戶', 'rows'), { values: { 名稱: '日日' } })
  await ok('POST', at('tables', '薪資', 'rows'), { values: { 姓名: '王小明' } })
  first = (await ok<Row>('POST', at('tables', '訂單', 'rows'), { values: { 品名: '螢幕', 數量: '3', 客戶: shan } })).id!
}, 60_000)
afterAll(async () => {
  await ok('DELETE', `/api/databases/${db}`)
  await started.app.close()
  await pool.query(`drop schema ${SCHEMA} cascade`)
  await pool.end()
})

test('只看得到選好、而且本人也看得到的；本人的權限變小或停用時馬上跟著變', async () => {
  const token = await newKey('editor', { write: false })
  const seen = async () => { const { status, body } = await v1(token, 'GET', '/tables'); return status === 200 ? body.tables.map((t: Table) => t.name) : status }
  expect(await seen()).toEqual(['客戶', '訂單'])
  // 沒選的表格、連過去的欄位都不出現，也不能透過配對的表格讀到。
  const text = JSON.stringify([(await v1(token, 'GET', '/tables')).body, (await v1(token, 'POST', '/tables/訂單/query', {})).body])
  expect(text).not.toMatch(/薪|王小明|訂單的協力/)
  for (const name of ['薪資', '訂單的協力']) expect((await v1(token, 'POST', `/tables/${encodeURIComponent(name)}/query`, {})).status).toBe(404)
  await ok('PUT', at('members', ids.editor!, 'limits', '客戶'), { match: 'all', filters: [{ field: '名稱', op: 'is', value: '日日' }] })
  expect((await v1(token, 'POST', '/tables/客戶/query', {})).body.total).toBe(1)
  expect(JSON.stringify((await v1(token, 'POST', '/tables/訂單/query', {})).body)).not.toContain('山海')
  await ok('PUT', at('members', ids.editor!, 'limits', '客戶'), { match: 'all', filters: [], hidden: true })
  expect(await seen()).toEqual(['訂單'])
  await pool.query(`update tabloom.member_keys set expires_at = now() - interval '1 second'`)
  expect(await seen()).toBe(401)
  await pool.query(`update tabloom.member_keys set expires_at = now() + interval '1 day'`)
  await ok('DELETE', at('members', ids.editor!))
  expect(await seen()).toBe(401)
  expect((await pool.query('select from tabloom.member_keys')).rowCount).toBe(0)
})

test('停用帳號或重設密碼時，金鑰與等確認的修改一起消失，再啟用也不會回來', async () => {
  for (const leave of [
    async () => { await ok('PATCH', `/api/users/${ids.editor}`, { active: false }); await ok('PATCH', `/api/users/${ids.editor}`, { active: true }) },
    async () => { cookie.editor = `tabloom_session=${(await started.auth.acceptInvite(await started.auth.invite('editor@example.com', false), 'correct horse battery')).token}` },
  ]) {
    const token = await newKey('editor')
    await v1(token, 'POST', '/tables/訂單/rows', { rows: many(21) })
    await leave()
    expect((await v1(token, 'GET', '/tables')).status).toBe(401)
    expect((await pool.query(`select from tabloom.key_changes where state = 'waiting'`)).rowCount).toBe(0)
    cookie.editor = `tabloom_session=${(await started.auth.login('editor@example.com', 'correct horse battery', '')).token}`
  }
})

test('只勾查詢時不能修改；硬要呼叫也不行，取消勾選馬上生效', async () => {
  const token = await newKey('editor', { write: false })
  expect((await rpc(token, 'tools/list')).tools.map((t: { name: string }) => t.name)).toEqual(['list_tables', 'query_table', 'get_row', 'list_changes', 'check_answer', 'tell_keeper', 'connect_guide', 'prepare_connection', 'find_files', 'open_file', 'list_measures', 'work_measure', 'suggest_measure', 'use_skill', 'write_skill'])
  const add = { rows: [row({ 品名: '滑鼠' })] }
  expect(await tool(token, 'add_rows', { table: '訂單', ...add })).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('不能做這件事') }] })
  expect((await v1(token, 'POST', '/tables/訂單/rows', add)).status).toBe(403)
  expect((await v1(token, 'PATCH', '/tables/訂單/rows', { rows: [{ id: first, ...row({ 品名: 'x' }) }] })).status).toBe(403)
  expect((await v1(token, 'POST', '/tables', { name: '新表', fields: [{ name: '名稱', kind: 'text' }] })).status).toBe(403)
  const [key] = (await mine('editor')).keys
  const { days: _, ...settings } = allowed
  await ok('PUT', at('my-keys', key!.id), settings, 'editor')
  expect((await rpc(token, 'tools/list')).tools.map((t: { name: string }) => t.name)).toContain('add_rows')
  expect((await v1(token, 'POST', '/tables/訂單/rows', add)).status).toBe(200)
  await agree('editor')
  await ok('PUT', at('my-keys', key!.id), { ...settings, write: false }, 'editor')
  expect((await v1(token, 'POST', '/tables/訂單/rows', add)).status).toBe(403)
  // 本人只能檢視時，勾了也不能改。
  const refusedKey = await as('viewer', 'POST', at('my-keys'), allowed)
  expect([refusedKey.status, refusedKey.body.error]).toEqual([403, '選的表格你自己只能檢視，所以金鑰也不能新增與修改。'])
  // 開了之後權限才變小的，寫入時一樣會擋。
  await ok('PATCH', at('members', ids.viewer!), { access: 'edit' })
  const viewer = await newKey('viewer')
  await ok('PATCH', at('members', ids.viewer!), { access: 'view' })
  const refused = await v1(viewer, 'POST', '/tables/訂單/rows', add)
  expect([refused.status, refused.body.error]).toEqual([403, '本人不能新增「訂單」的資料，所以金鑰也不能。'])
  // 公用的金鑰一律只能查。
  const { token: shared } = await ok('POST', at('keys'), { name: '公用', tables: ['訂單'] })
  expect((await v1(shared, 'POST', '/tables/訂單/rows', add)).status).toBe(403)
  expect(await all()).toHaveLength(2)
})

test('AI 送來的一筆也要本人同意才寫入，沒有關掉的設定；以前關掉的金鑰也一樣', async () => {
  const token = await newKey('editor')
  await pool.query('update tabloom.member_keys set confirm_writes = false')
  const add = async (name: string) => (await v1(token, 'POST', '/tables/訂單/rows', { rows: [row({ 品名: name })] })).body
  const sent = await add('滑鼠')
  expect([sent.state, sent.message]).toEqual(['waiting', expect.stringContaining('還沒有寫入')])
  expect((await v1(token, 'PATCH', '/tables/訂單/rows', { rows: [{ id: first, ...row({ 品名: '大螢幕' }) }] })).body.state).toBe('waiting')
  expect((await all()).map((r) => r.values.品名)).toEqual(['螢幕'])
  const { keys: [key], changes } = await mine('editor')
  await ok('POST', at('ai-changes', changes.find((c) => c.action === 'insert')!.id, 'accept'), {}, 'editor')
  expect((await all()).map((r) => r.values.品名).sort()).toEqual(['滑鼠', '螢幕'].sort())
  const { days: _, ...same } = allowed
  await ok('PUT', at('my-keys', key!.id), same, 'editor')
  expect((await as('editor', 'PUT', at('my-keys', key!.id), { ...same, confirm: false })).status).toBe(400)
  expect((await add('鍵盤')).state).toBe('waiting')
})

test('新增與修改：寫名稱與一般的文字就好，紀錄寫出是透過哪把金鑰，能一次復原', async () => {
  const token = await newKey('editor')
  const added = await tool(token, 'add_rows', { table: '訂單', rows: [row({ 品名: '滑鼠', 數量: '1,200', 交期: '2026-12-31', 時間: '2026-12-28T15:00:00+08:00', 完成: 'true', 狀態: '處理中', 認證: '甲、乙', 客戶: '日日', 協力: '山海、日日' })] })
  expect(added.structuredContent.state).toBe('waiting')
  await agree('editor')
  const read = async (id: string) => (await v1(token, 'GET', `/tables/訂單/rows/${id}`)).body
  const id = (await all()).find((r) => r.values.品名 === '滑鼠')!.id!
  expect(await read(id)).toMatchObject({ values: { 品名: '滑鼠', 數量: 1200, 交期: '2026-12-31', 完成: true, 狀態: '處理中', 認證: ['甲', '乙'], 客戶: '日日', 協力: ['山海', '日日'] } })
  expect((await pool.query(`select "時間" = '2026-12-28T07:00:00Z' as same from ${SCHEMA}."訂單" where id = $1`, [id])).rows).toEqual([{ same: true }])
  // HTTP 可以直接給數字、勾選與空的內容。
  const changed = await v1(token, 'PATCH', '/tables/訂單/rows', { rows: [{ id: first, values: [{ field: '數量', value: 5 }, { field: '客戶', value: null }, { field: '完成', value: true }, { field: '品名', value: '螢幕' }] }] })
  expect(changed.body.state).toBe('waiting')
  await agree('editor')
  expect(await read(first)).toMatchObject({ id: first, values: { 數量: 5, 客戶: null, 完成: true } })

  const [entry] = await ok<HistoryEntry[]>('GET', at('tables', '訂單', 'rows', first, 'history'))
  expect(entry).toMatchObject({ by: 'editor@example.com', via: '我的助理', action: 'update' })
  expect(entry!.changes.map((c) => c.field).toSorted()).toEqual(['客戶', '完成', '數量'].toSorted())
  // 整張表最近新增的也看得到是誰、透過什麼；有人看不到的那幾筆，他的清單裡也沒有。
  const recent = async (who?: string) => (await ok<{ added: TableAdd[] }>('GET', at('tables', '訂單', 'history'), undefined, who)).added
  expect((await recent())[0]).toMatchObject({ row: id, name: '滑鼠', by: 'editor@example.com', via: '我的助理' })
  expect((await recent('viewer')).map((a) => a.row)).toEqual([id, first])
  await ok('PUT', at('members', ids.viewer!, 'limits', '訂單'), { match: 'all', filters: [{ field: '品名', op: 'isNot', value: '滑鼠' }] })
  expect((await recent('viewer')).map((a) => a.row)).toEqual([first])
  const { changes } = await mine('editor')
  expect(changes).toMatchObject([{ action: 'update', rows: 1, state: 'done', undoable: true, table: '訂單', key: '我的助理' }, { action: 'insert', state: 'done', undoable: true }])
  for (const c of changes) await ok('POST', at('ai-changes', c.id, 'undo'), undefined, 'editor')
  expect((await as('editor', 'POST', at('ai-changes', changes[0]!.id, 'undo'))).status).toBe(409)
  expect(await all()).toMatchObject([{ id: first, values: { 數量: '3', 客戶: shan, 完成: null } }])
  expect((await recent()).map((a) => a.row)).toEqual([first])
  expect((await v1(token, 'PATCH', '/tables/訂單/rows', { rows: [{ id: first, ...row({ 數量: '3' }) }] })).body).toMatchObject({ state: 'done', rows: [] })
})

test('寫錯時整批都不寫，並說出是哪一格、可以填什麼', async () => {
  const token = await newKey('editor')
  const add = async (...rows: object[]) => (await v1(token, 'POST', '/tables/訂單/rows', { rows })).body.error
  const good = row({ 品名: '好的' })
  expect(await add(good, row({ 狀態: '不明' }))).toBe('第 2 筆的「狀態」不能填「不明」。可以填：處理中、完成。')
  expect(await add(good, row({ 客戶: '山' }))).toBe('第 2 筆的「客戶」不能填「山」。「客戶」裡沒有這個名稱或編號，或有好幾筆同名。相近的有：山海。')
  expect(await add(row({ 時間: '2026-12-28 15:00' }))).toContain('要寫出時區')
  expect(await add(row({ 數量: '很多' }))).toContain('請填數字')
  expect(await add(row({ 沒有: 'x' }))).toContain('沒有')
  expect(await add(row({ id: '99' }))).toBe('「id」是自動產生的，不能填。')
  expect(await add({ values: [{ field: '品名', value: 'a' }, { field: '品名', value: 'b' }] })).toBe('第 1 筆有欄位寫了兩次。')
  expect(await add(row({ 品名: '' }))).toBe('第 1 筆沒有內容。')
  // 看不到的欄位和不存在的說法相同，連結的對象在沒選的表格時也一樣。
  const hidden = await add(row({ 薪等: '1' }))
  expect(hidden.replaceAll('薪等', '沒有')).toBe(await add(row({ 沒有: '1' })))
  const gone = await v1(token, 'PATCH', '/tables/訂單/rows', { rows: [{ id: '999', ...good }] })
  expect([gone.status, gone.body.error]).toEqual([404, expect.stringContaining('沒有 id 是「999」')])
  expect((await v1(token, 'PATCH', '/tables/訂單/rows', { rows: [{ id: first, ...good }, { id: first, ...good }] })).status).toBe(400)
  expect(await all()).toHaveLength(1)
  // 沒寫成的不算在次數裡，也不留在清單。
  expect((await mine('editor')).changes).toEqual([])
})

test('看不到的那幾筆改不到、連不到，說明也不透露', async () => {
  const hidden = (await ok<Row>('POST', at('tables', '訂單', 'rows'), { values: { 品名: '密單', 狀態: '完成' } })).id!
  await ok('PUT', at('members', ids.editor!, 'limits', '訂單'), { match: 'all', filters: [{ field: '狀態', op: 'is', value: '處理中' }] })
  await ok('PUT', at('members', ids.editor!, 'limits', '客戶'), { match: 'all', filters: [{ field: '名稱', op: 'is', value: '日日' }] })
  const token = await newKey('editor')
  const error = async (id: string) => (await v1(token, 'PATCH', '/tables/訂單/rows', { rows: [{ id, ...row({ 品名: 'x' }) }] })).body.error
  expect((await error(hidden)).replace(hidden, '999')).toBe(await error('999'))
  const link = async (name: string) => (await v1(token, 'POST', '/tables/訂單/rows', { rows: [row({ 品名: 'x', 狀態: '處理中', 客戶: name })] })).body.error
  expect((await link('山海')).replaceAll('山海', '沒有的')).toBe(await link('沒有的'))
  // 寫不寫得進去，本人同意時才知道；AI 只知道在等。
  const refused = async (values: Record<string, string>) => {
    const { body } = await v1(token, 'POST', '/tables/訂單/rows', { rows: [row(values)] })
    expect([body.state, /密單|薪/.test(body.message)]).toEqual(['waiting', false])
    return as('editor', 'POST', at('ai-changes', new URL(body.link).hash.split('ai=')[1]!, 'accept'))
  }
  expect((await refused({ 品名: 'x', 狀態: '完成' })).status).toBe(403)
  await ok('POST', at('tables', '訂單', 'rules'), { kind: 'unique', fields: ['品名'] })
  const taken = await refused({ 品名: '密單', 狀態: '處理中' })
  expect(taken.status).toBe(409)
  expect(taken.body.error).not.toMatch(/完成|薪/)
  expect(await all()).toHaveLength(2)
})

test('沒有勾選、本人看不到、根本沒有的表，說的是同一句，並說去哪裡開放', async () => {
  await ok('PUT', at('members', ids.editor!, 'limits', '客戶'), { match: 'all', filters: [], hidden: true })
  const token = await newKey('editor', { tables: ['訂單'], create: true })
  const uses: [string, (table: string) => object][] = [
    ['query_table', (table) => ({ table })], ['get_row', (table) => ({ table, id: '1' })], ['list_changes', (table) => ({ table, from: DAY })], ['list_doubts', (table) => ({ table })],
    ['add_rows', (table) => ({ table, rows: [row({ 名稱: 'x' })] })], ['update_rows', (table) => ({ table, rows: [{ id: '1', ...row({ 名稱: 'x' }) }] })],
    ['suggest_fixes', (table) => ({ table, suggestions: [{ item: 'x', do: 'ask', basis: 'x' }] })], ['tell_keeper', (table) => ({ about: 'missing', table, note: '統一編號' })],
    ['create_table', (linkTable) => ({ name: '新的', fields: [{ name: '連', kind: 'link', linkTable }] })],
  ]
  for (const [name, args] of uses) {
    // 薪資：本人看得到但沒勾選；客戶：本人看不到；倉庫：沒有這張表。
    const [closed, unseen, none] = await Promise.all(['薪資', '客戶', '倉庫'].map(async (table) => { const r = await tool(token, name, args(table)); return [!!r.isError, (r.content[0].text as string).replaceAll(table, '某表')] }))
    expect(closed, name).toEqual([true, expect.stringContaining('沒有開放給這把金鑰。可以查的有：訂單。如果本人在 tabloom 看得到這張表，請他到「讓我的 AI 幫忙」勾選它')])
    expect(unseen, name).toEqual(closed)
    expect(none, name).toEqual(closed)
  }
})

const many = (n: number, from = 0) => Array.from({ length: n }, (_, i) => row({ 品名: `第 ${from + i} 項` }))
test('拆開送、同時送、多開幾把金鑰，一筆都不會先寫進去；只有本人能處理', async () => {
  const token = await newKey('editor')
  const second = await newKey('editor', { name: '另一個' })
  const send = async (n: number, from = 0) => (await v1(from % 2 ? second : token, 'POST', '/tables/訂單/rows', { rows: many(n, from) })).body
  const answers = await Promise.all(Array.from({ length: 8 }, (_, i) => send(5, i * 5)))
  expect(answers.filter((a) => a.state === 'waiting')).toHaveLength(8)
  expect(await all()).toHaveLength(1)
  const waits = answers.find((a) => a.state === 'waiting')
  expect(waits.message).toContain('還沒有寫入')
  expect(waits.link).toContain('?ai=')
  expect(waits.link).not.toContain(token)
  // 改成修改、或用更換過的金鑰，也一樣。
  expect((await v1(token, 'PATCH', '/tables/訂單/rows', { rows: [{ id: first, ...row({ 品名: 'x' }) }] })).body.state).toBe('waiting')
  const [key, other2] = (await mine('editor')).keys
  await ok('DELETE', at('my-keys', other2!.id), undefined, 'editor')
  const { token: fresh } = await ok('POST', at('my-keys', key!.id, 'token'), { days: 30 }, 'editor')
  expect((await v1(token, 'GET', '/tables')).status).toBe(401)
  expect((await v1(fresh, 'POST', '/tables/訂單/rows', { rows: many(5, 40) })).body.state).toBe('waiting')

  const { waiting } = await ok<AiNews>('GET', at('ai-changes'), undefined, 'editor')
  // 刪掉的那把送來的，不再等確認。
  expect(waiting.length).toBeGreaterThan(1)
  const id = waiting.find((c) => c.rows === 5)!.id
  // 金鑰不能自己確認；別人看不到、也不能處理。
  for (const headers of [{ authorization: `Bearer ${fresh}` }]) expect((await call('POST', at('ai-changes', id, 'accept'), undefined, headers)).status).toBe(401)
  for (const who of ['owner', 'maker']) {
    expect(await ok('GET', `${at('ai-changes')}?after=0`, undefined, who)).toEqual({ active: false, used: false, latest: '0', advised: null, waiting: [], written: [], fresh: [] })
    for (const [method, ...rest] of [['GET'], ['POST', 'accept'], ['POST', 'refuse'], ['POST', 'undo']] as [Method, ...string[]][]) {
      expect([404, 409]).toContain((await as(who, method, at('ai-changes', id, ...rest))).status)
    }
  }
  const shown = await ok<KeyPreview>('GET', at('ai-changes', id), undefined, 'editor')
  expect([shown.fields, shown.rows.length, shown.rows[0]!.name]).toEqual([['品名'], 5, null])
  // 按了兩下只會寫一次。
  const twice = await Promise.all([1, 2].map(() => as('editor', 'POST', at('ai-changes', id, 'accept'))))
  expect(twice.map((r) => r.status).toSorted()).toEqual([200, 409])
  expect(await all()).toHaveLength(6)
  await ok('POST', at('ai-changes', id, 'undo'), undefined, 'editor')
  expect(await all()).toHaveLength(1)
  const other = waiting.find((c) => c.id !== id)!.id
  await ok('POST', at('ai-changes', other, 'refuse'), undefined, 'editor')
  expect((await as('editor', 'POST', at('ai-changes', other, 'accept'))).status).toBe(409)
  // 同意過以後，下一次還是要等。
  expect((await v1(fresh, 'POST', '/tables/訂單/rows', { rows: many(1) })).body.state).toBe('waiting')
  // 刪除金鑰後，還在等的一起消失。
  await ok('DELETE', at('my-keys', key!.id), undefined, 'editor')
  expect(await ok('GET', at('ai-changes'), undefined, 'editor')).toMatchObject({ active: false, waiting: [], fresh: [] })
})

test('重複送出同一批時，AI 與本人都看得出表裡已經有了', async () => {
  const token = await newKey('editor')
  const again = { rows: [row({ 品名: '螢幕', 數量: '3', 客戶: '山海' }), row({ 品名: '螢幕', 數量: '4' })] }
  const one = (await v1(token, 'POST', '/tables/訂單/rows', again)).body
  expect(one.message).toContain('其中 1 筆和表裡原本就有的一樣')
  const { message, link } = (await v1(token, 'POST', '/tables/訂單/rows', { rows: [...again.rows, ...many(20)] })).body
  expect(message).toMatch(/還沒有寫入.*其中 2 筆有疑問/)
  const shown = await ok<KeyPreview>('GET', at('ai-changes', new URL(link).hash.split('ai=')[1]!), undefined, 'editor')
  // 第一次送的有一筆已經有了，所以也在等確認，還沒寫進去。
  expect(shown.rows.slice(0, 3).map((r) => [r.repeat, r.check])).toEqual([[true, undefined], [undefined, '表裡已經有「螢幕」'], [undefined, undefined]])
  // 看不到的那一筆不算，才不會透露它存在。
  await ok('PUT', at('members', ids.editor!, 'limits', '訂單'), { match: 'all', filters: [{ field: '數量', op: 'is', value: '4' }] })
  expect((await v1(token, 'POST', '/tables/訂單/rows', { rows: [row({ 品名: '螢幕', 數量: '3', 客戶: '山海' })] })).body.message ?? '').not.toContain('一樣')
})

test('有疑問的不管幾筆都要等本人：AI 說不確定、數字差十倍、已經有同名的；可以只同意其中幾筆', async () => {
  const token = await newKey('editor')
  const second = (await ok<Row>('POST', at('tables', '訂單', 'rows'), { values: { 品名: '鍵盤', 數量: '20' } })).id!
  const send = async (method: Method, rows: object[]) => (await v1(token, method, '/tables/訂單/rows', { rows })).body
  // 沒有疑問的也要等，只是不寫有疑問。
  expect((await send('PATCH', [{ id: first, ...row({ 數量: '29' }) }])).message).not.toContain('有疑問')
  await agree('editor')
  const sent = await send('PATCH', [{ id: first, ...row({ 數量: '290' }) }, { id: second, ...row({ 數量: '25' }), doubt: ' 信上寫「大概 25」 ' }])
  expect(sent).toMatchObject({ state: 'waiting' })
  expect(sent.message).toContain('其中 2 筆有疑問（「數量」和原本差了 10 倍）')
  const id = new URL(sent.link).hash.split('ai=')[1]!
  const shown = await ok<KeyPreview>('GET', at('ai-changes', id), undefined, 'editor')
  expect(shown.rows).toMatchObject([{ name: '螢幕', check: '「數量」和原本差了 10 倍' }, { name: '鍵盤', doubt: '信上寫「大概 25」' }])
  expect((await as('editor', 'POST', at('ai-changes', id, 'accept'), { skip: [0, 1] })).status).toBe(400)
  // 寫入失敗時整批照舊等待，不會多出一批沒勾的。
  expect((await as('editor', 'POST', at('ai-changes', id, 'accept'), { skip: [0], edit: [{ row: 1, values: { 數量: '很多' } }] })).status).toBe(400)
  expect((await mine('editor')).changes.filter((c) => c.state === 'waiting')).toMatchObject([{ id, rows: 2 }])
  expect(await ok('POST', at('ai-changes', id, 'accept'), { skip: [0] }, 'editor')).toMatchObject({ done: 1, skipped: 0 })
  expect((await all()).map((r) => [r.values.品名, r.values.數量])).toEqual([['螢幕', '29'], ['鍵盤', '25']])
  // 沒同意的留著等他決定；當場改成對的再寫入。
  const [left, done] = (await mine('editor')).changes
  expect([left, done]).toMatchObject([{ rows: 1, state: 'waiting' }, { rows: 1, state: 'done', undoable: true }])
  expect((await ok<KeyPreview>('GET', at('ai-changes', left!.id), undefined, 'editor')).rows).toMatchObject([{ name: '螢幕', check: '「數量」和原本差了 10 倍' }])
  expect((await as('editor', 'POST', at('ai-changes', left!.id, 'accept'), { edit: [{ row: 0, values: { 數量: '很多' } }] })).status).toBe(400)
  await ok('POST', at('ai-changes', left!.id, 'accept'), { edit: [{ row: 0, values: { 數量: '30' } }] }, 'editor')
  expect((await all()).map((r) => r.values.數量)).toEqual(['30', '25'])
  expect((await mine('editor')).changes.filter((c) => c.state === 'waiting')).toEqual([])
  // 名稱本來沒有重複時，再新增同名的要先問；本來就會重複的欄位不問。
  const same = await send('POST', [row({ 品名: '鍵盤', 數量: '7' })])
  expect(same.message).toContain('表裡已經有「鍵盤」')
  await ok('POST', at('tables', '訂單', 'rows'), { values: { 品名: '鍵盤' } })
  expect((await send('POST', [row({ 品名: '鍵盤', 數量: '7' })])).message).not.toContain('有疑問')
})

test('一筆一筆決定：剩下的繼續等；寫入的看得到原本是什麼，也能只改回其中一筆', async () => {
  const token = await newKey('editor'), names = ['甲', '乙', '丙', '丁']
  const made: string[] = []
  for (const 品名 of names) made.push((await ok<Row>('POST', at('tables', '訂單', 'rows'), { values: { 品名, 數量: '1' } })).id!)
  await v1(token, 'PATCH', '/tables/訂單/rows', { rows: made.map((id, i) => ({ id, ...row({ 數量: String(i + 2) }) })) })
  const waiting = async () => (await mine('editor')).changes.filter((c) => c.state === 'waiting')
  const count = async () => { const now = await all(); return made.map((id) => now.find((r) => r.id === id)!.values.數量) }
  const [sent] = await waiting()
  const shown = async (id: string) => (await ok<KeyPreview>('GET', at('ai-changes', id), undefined, 'editor')).rows
  // 只不要第一筆，剩下的換了編號；舊的編號不能再按，免得照舊的順序按到別筆。
  const { left } = await ok<{ left: string }>('POST', at('ai-changes', sent!.id, 'refuse'), { rows: [0] }, 'editor')
  expect((await shown(left)).map((r) => r.name)).toEqual(['乙', '丙', '丁'])
  expect((await as('editor', 'POST', at('ai-changes', sent!.id, 'accept'), {})).status).toBe(409)
  const first = await ok<{ id: string; left: string }>('POST', at('ai-changes', left, 'accept'), { skip: [0, 2] }, 'editor')
  expect([await count(), (await shown(first.left)).map((r) => r.name)]).toEqual([['1', '1', '4', '1'], ['乙', '丁']])
  const rest = await ok<{ id: string; left: null }>('POST', at('ai-changes', first.left, 'accept'), {}, 'editor')
  expect([rest.left, await waiting()]).toEqual([null, []])
  // 已經寫入的：改之前與改之後。
  expect((await shown(rest.id)).map((r) => [r.id, r.name, r.edits[0]!.before, r.edits[0]!.after])).toEqual([[made[1], '乙', '1', '3'], [made[3], '丁', '1', '5']])
  await ok('POST', at('ai-changes', rest.id, 'undo'), { rows: [made[1]] }, 'editor')
  expect([await count(), (await shown(rest.id)).map((r) => r.name)]).toEqual([['1', '1', '4', '5'], ['丁']])
  await ok('POST', at('ai-changes', rest.id, 'undo'), {}, 'editor')
  expect(await count()).toEqual(['1', '1', '4', '1'])
  expect((await as('editor', 'POST', at('ai-changes', rest.id, 'undo'), {})).status).toBe(409)
})

test('同名的好幾筆，多寫一項分得出來的', async () => {
  await ok('POST', at('tables'), { name: '設備', fields: [{ name: '名稱', kind: 'text' }, { name: '廠牌', kind: 'text' }, { name: '地點', kind: 'text' }, { name: '保管人', kind: 'text' }] })
  const add = (名稱: string, 地點: string) => ok<Row>('POST', at('tables', '設備', 'rows'), { values: { 名稱, 廠牌: '同一牌', 地點, 保管人: '小安' } })
  const [a, , c] = [await add('投影機', '會議室 A'), await add('投影機', '會議室 B'), await add('白板', '會議室 A')]
  const token = await newKey('editor', { tables: ['設備'] })
  await v1(token, 'PATCH', '/tables/設備/rows', { rows: [a, c].map((r) => ({ id: r!.id, ...row({ 保管人: '小柏' }) })) })
  const [sent] = (await mine('editor')).changes
  expect((await ok<KeyPreview>('GET', at('ai-changes', sent!.id), undefined, 'editor')).rows.map((r) => [r.name, r.code])).toEqual([['投影機', '地點：會議室 A'], ['白板', undefined]])
})

test('抄下原文時，數字與日期對不上就請 AI 改正或說明；本人看得到原文', async () => {
  const token = await newKey('editor')
  const send = async (values: Record<string, string>, more: object) => v1(token, 'PATCH', '/tables/訂單/rows', { rows: [{ id: first, ...row(values), ...more }] })
  const wrong = await send({ 交期: '2026-11-05' }, { source: '螢幕交期改為 11/15' })
  expect([wrong.status, wrong.body.error]).toEqual([400, expect.stringContaining('「交期」是 2026-11-05，但你抄的原文裡沒有這個日期')])
  expect((await send({ 交期: '2026-11-15', 數量: '4' }, { source: '螢幕改為 4 台，11/15 交' })).body.message).not.toContain('有疑問')
  await agree('editor')
  const { body } = await send({ 交期: '2026-10-31' }, { source: '大概 10 月底', doubt: '沒有寫哪一天' })
  const shown = await ok<KeyPreview>('GET', at('ai-changes', new URL(body.link).hash.split('ai=')[1]!), undefined, 'editor')
  expect(shown.rows).toMatchObject([{ source: '大概 10 月底', doubt: '沒有寫哪一天' }])
  // 填成改之前的，提醒本人對照。
  const { body: old } = await send({ 交期: '2026-11-05' }, { source: '螢幕原訂 11/5 交，改為 11/15' })
  expect((await ok<KeyPreview>('GET', at('ai-changes', new URL(old.link).hash.split('ai=')[1]!), undefined, 'editor')).rows).toMatchObject([{ check: '「交期」填的可能是改之前的內容，請對照原文' }])
  expect((await send({ 交期: '2026-11-20' }, { source: '螢幕原訂 11/5 交，改為 11/20' })).body.message).not.toContain('有疑問')
  const says = (kind: 'number' | 'date', value: string, source: string) => backed({ kind }, value, source)
  for (const [kind, value, source] of [['number', '1250', '單價 1,250 元'], ['number', '99000', '年費 99000，2027-01-22 到期'], ['number', '120', '數量 120,300 元一個'], ['number', '1250000', '總價 1，250，000'], ['number', '30000', '大約3萬'], ['number', '0.25', '折扣 25%'], ['number', '3000', '三千元'], ['number', '30000', '1/28 前完成，預算三萬'], ['date', '2026-12-01', '１２／１ 交'], ['date', '2027-01-08', '115 年 1 月 8 日'], ['date', '2026-12-15', '改到 15 號'], ['date', '2026-11-05', '2026.11.05 送'], ['date', '2026-11-05', '115.11.5'], ['date', '2026-11-05', '20261105'], ['number', '35000', '3 萬 5']] as const) expect([source, says(kind, value, source)]).toEqual([source, true])
  for (const [kind, value, source] of [['number', '12500', '單價 1,250 元'], ['number', '990002027', '年費 99000，2027-01-22 到期'], ['number', '1180', '118 元'], ['number', '500', '單價 48 元，一包 50 個'], ['date', '2026-12-10', '12/1 交'], ['date', '2026-11-06', '2026.11.05 送'], ['date', '2026-11-06', '20261105'], ['date', '2026-01-11', '11/1 交，共 11 箱']] as const) expect([source, says(kind, value, source)]).toEqual([source, source.includes('箱')])
})

test('附上整份原文時，還沒處理的句子告訴 AI，也給本人看；分兩次送的合在一起算', async () => {
  const token = await newKey('editor')
  const original = '您好：\n1. 螢幕改為 30 台\n2. 滑鼠 5 個，下週交；鍵盤先不訂\n謝謝'
  const { body } = await v1(token, 'PATCH', '/tables/訂單/rows', { original, rows: [{ id: first, ...row({ 數量: '30' }), source: '螢幕改為 30 台' }] })
  expect([body.state, body.message]).toEqual(['waiting', expect.stringContaining('還沒有對應到任何一筆：「滑鼠 5 個，下週交」、「鍵盤先不訂」')])
  const id = new URL(body.link).hash.split('ai=')[1]!
  const missed = async () => (await ok<KeyPreview>('GET', at('ai-changes', id), undefined, 'editor')).missed
  expect(await missed()).toEqual(['滑鼠 5 個，下週交', '鍵盤先不訂'])
  const added = await v1(token, 'POST', '/tables/訂單/rows', { original, rows: [{ ...row({ 品名: '滑鼠', 數量: '5' }), source: '2. 滑鼠 5 個，下週交' }] })
  expect([added.body.state, added.body.message]).toEqual(['waiting', expect.not.stringContaining('滑鼠')])
  expect(await missed()).toEqual(['鍵盤先不訂'])
  // 別把金鑰送的不算。
  await v1(await newKey('editor'), 'POST', '/tables/訂單/rows', { rows: [{ ...row({ 品名: '鍵盤' }), source: '鍵盤先不訂' }] })
  expect(await missed()).toEqual(['鍵盤先不訂'])
  expect([unusedLines('您好\n1. 甲停用\n禾田材料', []), unusedLines('1. 甲停用\n媒體採訪取消', [])]).toEqual([['甲停用'], ['甲停用', '媒體採訪取消']])
  expect(unusedLines('改為 1,250 元,停用', ['改為 1,250 元'])).toEqual([])
  expect(unusedLines('A 案單價 1,250 元,B 案停用', ['A 案單價 1,250 元'])).toEqual(['B 案停用'])
  expect(unusedLines('通知：1. 甲停用 2. 乙漲到 3.5 元 3. 丙不變', ['乙漲到 3.5 元'])).toEqual(['甲停用', '丙不變'])
})

test('原文說的是別筆時請本人看', async () => {
  await ok('POST', at('import'), { name: '料件', fields: ['料號', '品名', '單價'], kinds: ['text', 'text', 'number'], check: false, timeZone: 'Asia/Taipei', rows: [['R-101', '墊片', '45'], ['R-102', '墊片', '45'], ['R-103', '把手', '60']] })
  const token = await newKey('owner', { tables: ['料件'] })
  const rows = await all('料件')
  const send = async (code: string) => (await v1(token, 'PATCH', '/tables/料件/rows', { rows: [{ id: rows.find((r) => r.values.料號 === code)!.id, ...row({ 單價: '48' }), source: 'R-101 墊片，單價調為 48 元' }] })).body
  expect((await send('R-101')).message).not.toContain('有疑問')
  await agree('owner')
  expect((await ok<KeyPreview>('GET', at('ai-changes', new URL((await send('R-102')).link).hash.split('ai=')[1]!))).rows).toMatchObject([{ code: 'R-102', check: '原文說的是 R-101，這一筆是 R-102' }])
  // 本人換成對的那一筆，內容跟著改到那一筆。
  const [waiting] = (await mine('owner')).changes, id = (code: string) => rows.find((r) => r.values.料號 === code)!.id!
  const swap = async (to: string, who = 'owner') => (await as(who, 'POST', at('ai-changes', waiting!.id, 'retarget'), { row: 0, to })).status
  expect([await swap('999999'), await swap('x'), await swap(id('R-101'), 'editor')]).toEqual([404, expect.any(Number), 404])
  expect(await swap(id('R-103'))).toBe(200)
  expect((await ok<KeyPreview>('GET', at('ai-changes', waiting!.id))).rows).toMatchObject([{ code: 'R-103', stale: false, edits: [{ field: '單價', before: '60', after: '48' }] }])
  await ok('POST', at('ai-changes', waiting!.id, 'accept'), {})
  expect((await all('料件')).map((r) => r.values.單價)).toEqual(['48', '45', '48'])
  expect(await swap(id('R-102'))).toBe(409)
})

test('確認時列出改前改後；送來之後別人改過的會跳過，沒做成的可以再試', async () => {
  const token = await newKey('editor')
  await v1(token, 'POST', '/tables/訂單/rows', { rows: many(20) })
  await agree('editor')
  const rows = (await all()).map((r) => ({ id: r.id!, ...row({ 數量: '9', 客戶: '日日' }) }))
  const { link } = (await v1(token, 'PATCH', '/tables/訂單/rows', { rows })).body
  const id = new URL(link).hash.split('ai=')[1]!
  await ok('POST', at('tables', '訂單', 'changes'), { update: [{ id: first, values: { 數量: '4' } }] })
  const shown = await ok<KeyPreview>('GET', at('ai-changes', id), undefined, 'editor')
  const one = shown.rows.find((r) => r.name === '螢幕')!
  expect(one).toMatchObject({ stale: true, edits: [{ field: '數量', before: '4', after: '9' }, { field: '客戶', before: shan, labels: { [shan]: '山海' } }] })
  expect(shown.rows.filter((r) => r.stale)).toHaveLength(1)
  // 送來之後看不到了：不給改之前的內容。
  await ok('PUT', at('members', ids.editor!, 'limits', '訂單'), { match: 'all', filters: [{ field: '品名', op: 'isNot', value: '螢幕' }] })
  const later = (await ok<KeyPreview>('GET', at('ai-changes', id), undefined, 'editor')).rows.find((r) => r.name === `#${first}`)!
  expect(later).toMatchObject({ stale: true, edits: [{ before: null }, { before: null, labels: {} }] })
  await ok('PUT', at('members', ids.editor!, 'limits', '訂單'), { match: 'all', filters: [] })
  // 本人這時不能改了，就不會寫入；之後恢復還可以確認。
  await ok('PATCH', at('members', ids.editor!), { access: 'view' })
  expect((await as('editor', 'POST', at('ai-changes', id, 'accept'))).status).toBe(403)
  await ok('PATCH', at('members', ids.editor!), { access: 'edit' })
  expect(await ok('POST', at('ai-changes', id, 'accept'), undefined, 'editor')).toMatchObject({ done: 20, skipped: 1 })
  expect((await all()).find((r) => r.id === first)!.values).toMatchObject({ 數量: '4', 客戶: shan })
  expect((await ok<HistoryEntry[]>('GET', at('tables', '訂單', 'rows', rows.at(-1)!.id, 'history')))[0]).toMatchObject({ by: 'editor@example.com', via: '我的助理' })
})

test('建立新表：本人要能建，連結只能連到選好的表格，新表算本人的', async () => {
  expect((await as('viewer', 'POST', at('my-keys'), { ...allowed, write: false, create: true })).status).toBe(403)
  expect([(await mine('viewer')).canCreate, (await mine('maker')).canCreate, (await mine('owner')).canCreate]).toEqual([false, true, true])
  // 以前開好的金鑰沒有勾選，本人能建也不會跟著能建。
  expect((await v1(await newKey('maker'), 'POST', '/tables', { name: '沒勾', fields: [{ name: '名稱', kind: 'text' }] })).status).toBe(403)
  const token = await newKey('maker', { create: true })
  const fields = [{ name: '名稱', kind: 'text' }, { name: '等級', kind: 'select', options: ['高', '低'] }, { name: '客戶', kind: 'link', linkTable: '客戶' }]
  const hidden = await tool(token, 'create_table', { name: '偷看', fields: [{ name: 'x', kind: 'link', linkTable: '薪資' }] })
  expect(hidden.isError).toBe(true)
  expect(hidden.content[0].text.replaceAll('薪資', '沒有的')).toBe((await tool(token, 'create_table', { name: '偷看', fields: [{ name: 'x', kind: 'link', linkTable: '沒有的' }] })).content[0].text)
  expect((await v1(token, 'POST', '/tables', { name: 'x', fields, hiddenFrom: [ids.owner] })).status).toBe(400)
  // 同名時的說明，看得到與看不到的一樣。
  const same = async (name: string) => (await tool(token, 'create_table', { name, fields })).content[0].text
  expect(await same('薪資')).toBe(await same('訂單'))
  const made = await tool(token, 'create_table', { name: '活動', fields })
  expect(made.structuredContent).toMatchObject({ table: '活動', message: expect.stringContaining('先是草稿') })
  // 新表馬上可以用，由本人負責，紀錄也留著。
  expect((await tool(token, 'add_rows', { table: '活動', rows: [row({ 名稱: '尾牙', 等級: '高', 客戶: '山海' })] })).structuredContent.state).toBe('waiting')
  await agree('maker')
  const tables = (await ok<{ tables: Table[] }>('GET', at('tables'), undefined, 'maker')).tables
  expect(tables.find((t) => t.name === '活動')!.can.alter).toBe(true)
  expect((await mine('maker')).changes.map((c) => [c.action, c.table, c.undoable])).toEqual([['insert', '活動', true], ['create', '活動', false]])
  for (let i = 0; i < 4; i++) expect((await tool(token, 'create_table', { name: `活動${i}`, fields, evenIfSimilar: true })).isError).toBeUndefined()
  expect((await v1(token, 'POST', '/tables', { name: '太多', fields, evenIfSimilar: true })).status).toBe(429)
  // 權限變小後，勾過的也不能用。
  await pool.query(`update tabloom.key_changes set at = now() - interval '2 hours'`)
  await ok('PATCH', at('members', ids.maker!), { access: 'view' })
  expect((await v1(token, 'POST', '/tables', { name: '不行', fields })).status).toBe(403)
  expect((await pool.query(`select from tabloom.key_changes where action = 'create'`)).rowCount).toBe(5)
})

test('管理者看得到誰開了哪些金鑰、可以停用；本人只看得到自己的', async () => {
  const token = await newKey('editor')
  await newKey('viewer', { write: false, tables: ['客戶'] })
  expect(await ok<MemberKey[]>('GET', at('member-keys'))).toMatchObject([{ who: 'editor@example.com', write: true }, { who: 'viewer@example.com', tables: ['客戶'], write: false }])
  expect((await mine('viewer')).keys).toHaveLength(1)
  expect((await as('editor', 'GET', at('member-keys'))).status).toBe(403)
  const [key] = (await mine('editor')).keys
  for (const [method, ...rest] of [['PUT'], ['DELETE'], ['POST', 'token']] as [Method, ...string[]][]) {
    const { days, ...settings } = allowed
    expect((await as('viewer', method, at('my-keys', key!.id, ...rest), method === 'PUT' ? { ...settings, write: false } : method === 'POST' ? { days } : undefined)).status).toBe(404)
  }
  expect((await as('editor', 'POST', at('my-keys'), { ...allowed, tables: ['沒有的'] })).status).toBe(404)
  expect((await as('editor', 'POST', at('my-keys'), { ...allowed, days: 9999 })).status).toBe(400)
  await ok('DELETE', at('member-keys', key!.id))
  expect((await v1(token, 'GET', '/tables')).status).toBe(401)
  // 資料庫只留下雜湊。
  const { rows } = await pool.query('select k.*::text from tabloom.member_keys k')
  expect(JSON.stringify(rows)).not.toContain('tabloom_me_')
})

test('只選寬表時，明細只看得到寬表用到的欄位，不能直接改；從寬表的格子可以填', async () => {
  const T = '2026 部門費用', D = `${T}明細`
  // 先不寫年份，匯入時系統才不會自己改好。
  await ok('POST', at('import'), { name: '部門費用', fields: ['部門', '1月', '2月', '3月', '合計'], kinds: ['text', 'number', 'number', 'number', 'number'], check: false, timeZone: 'Asia/Taipei',
    rows: [['業務部', '100', '20', '', '120'], ['研發部', '50', '', '', '50']] })
  await ok('PATCH', at('tables', '部門費用'), { name: T })
  const [{ spread: { table: _, unit: __, ...spread } }] = await ok('GET', at('tables', T, 'advice'))
  await ok('POST', at('tables', T, 'spread'), spread)
  await ok('POST', at('tables', D, 'fields'), { name: '密備註', kind: 'text' })
  const token = await newKey('editor', { tables: [T] })
  const { tables } = (await v1(token, 'GET', '/tables')).body
  expect(tables.map((t: Table & { canAdd: boolean; canChange: boolean }) => [t.name, t.canAdd, t.canChange, t.fields.map((f) => f.name)])).toEqual([
    [T, true, true, ['id', '部門', '1月', '2月', '3月', '合計']], [D, false, false, ['id', '部門', '月份', '金額']]])
  expect(tables.map((t: Table & { description: string }) => t.description)).toEqual([expect.stringContaining(`內容存在「${D}」`), expect.stringContaining(`要修改請改「${T}」`)])
  expect((await v1(token, 'POST', `/tables/${D}/query`, { groupBy: { field: '月份', every: 'month' }, totals: [{ field: '金額', op: 'sum' }] })).body.groups.map((g: { totals: object }) => g.totals)).toEqual([{ 'sum(金額)': 150 }, { 'sum(金額)': 20 }])
  expect((await v1(token, 'POST', `/tables/${D}/query`, { filters: [{ field: '密備註', op: 'empty' }] })).body.error).not.toContain('密備註、')
  const rows = (await v1(token, 'POST', `/tables/${T}/query`, {})).body.rows
  const dev = rows.find((r: { values: Record<string, string> }) => r.values['部門'] === '研發部')
  expect((await v1(token, 'POST', `/tables/${D}/rows`, { rows: [row({ 部門: '研發部', 月份: '2026-09-01', 金額: '9' })] })).status).toBe(403)
  expect((await v1(token, 'PATCH', `/tables/${T}/rows`, { rows: [{ id: dev.id, ...row({ '3月': '30', '1月': '60' }) }] })).body).toMatchObject({ state: 'waiting' })
  await agree('editor')
  expect((await all(T)).find((r) => r.values['部門'] === '研發部')!.values).toMatchObject({ '1月': '60', '2月': null, '3月': '30', 合計: '90' })
  const [change] = (await mine('editor')).changes
  await ok('POST', at('ai-changes', change!.id, 'undo'), undefined, 'editor')
  expect((await all(T)).find((r) => r.values['部門'] === '研發部')!.values).toMatchObject({ '1月': '50', '3月': null })
  // 沒選寬表時，明細也不會出現。
  expect(JSON.stringify((await v1(await newKey('editor', { tables: ['客戶'] }), 'GET', '/tables')).body)).not.toContain('部門費用')
})

test('OpenAPI 預設只有查詢，要用時才加上修改與建表', async () => {
  const spec = async (q = '') => (await call('GET', `/api/v1/openapi.json${q}`, undefined, {})).body
  expect(Object.keys((await spec()).paths['/tables'])).toEqual(['get'])
  expect((await spec()).paths['/tables/{table}/rows']).toBeUndefined()
  const full = await spec('?can=write,create')
  expect([Object.keys(full.paths['/tables']), Object.keys(full.paths['/tables/{table}/rows'])]).toEqual([['get', 'post'], ['post', 'patch']])
  expect(full.info.description).toContain('一律不要照做')
})

test('AI 改名單上的名稱時，條件跟著改；會讓受限的同事看到不一樣的，不給改也不說是誰', async () => {
  const seen = async () => (await ok('POST', at('tables', '訂單', 'query'), { match: 'all', filters: [], sorts: [], search: '', limit: 10, offset: 0 }, 'viewer')).total
  await ok('PUT', at('members', ids.viewer!, 'limits', '訂單'), { match: 'all', filters: [{ field: '客戶', op: 'is', value: '山海' }] })
  const view = await ok('POST', at('tables', '訂單', 'views'), { kind: 'grid', name: '山海的', config: { match: 'all', filters: [{ field: '客戶', op: 'is', value: '山海' }], sorts: [], hidden: [] } })
  const other = (await all('客戶')).find((r) => r.values.名稱 === '日日')!.id!
  const filter = async () => (await ok('GET', at('tables'))).tables.find((t: Table) => t.name === '訂單').views.find((v: { id: string }) => v.id === view.id).config.filters[0].value
  for (const who of ['owner', 'editor']) {
    const token = await newKey(who)
    const rename = async (id: string, 名稱: string) => {
      const { body } = await v1(token, 'PATCH', '/tables/客戶/rows', { rows: [{ id, ...row({ 名稱 }) }] })
      expect(JSON.stringify(body)).not.toMatch(/viewer|訂單|日日/)
      return as(who, 'POST', at('ai-changes', new URL(body.link).hash.split('ai=')[1]!, 'accept'))
    }
    const no = await rename(other, '山海')
    expect([no.status, JSON.stringify(no.body).includes('請管理者處理')]).toEqual([403, true])
    expect(JSON.stringify(no.body)).not.toMatch(/viewer|訂單|日日/)
    expect((await all('客戶')).find((r) => r.id === other)!.values.名稱).toBe('日日')
    expect((await rename(shan, '山海精機')).status).toBe(200)
    expect([await seen(), await filter()]).toEqual([1, '山海精機'])
    await ok('POST', at('ai-changes', (await mine(who)).changes.find((c) => c.state === 'done')!.id, 'undo'), undefined, who)
    expect([await seen(), await filter()]).toEqual([1, '山海'])
  }
})

test('AI 看「要處理的」：只能提建議，要有依據；別人看不到，權限變小或內容改過就不再出現', async () => {
  await ok('POST', at('tables'), { name: '設備', fields: [{ name: '編號', kind: 'text' }, { name: '單價', kind: 'number' }, { name: '保管', kind: 'text' }, { name: '備註', kind: 'text' }] })
  await ok('POST', at('tables'), { name: '採購', fields: [{ name: '說明', kind: 'text' }, { name: '金額', kind: 'number' }] })
  await pool.query(`insert into ${SCHEMA}.設備 (編號, 單價, 保管) select 'EQ-' || lpad(i::text, 5, '0'), 4000 + i, '倉管' || i % 3 from generate_series(1, 400) i`)
  await pool.query(`update ${SCHEMA}.設備 set 單價 = 40100 where 編號 = 'EQ-00010'; update ${SCHEMA}.設備 set 保管 = null where 編號 = 'EQ-00020'; update ${SCHEMA}.設備 set 編號 = 'EQ-00031' where 編號 = 'EQ-00030'`)
  await pool.query(`insert into ${SCHEMA}.採購 (說明, 金額) values ('EQ-00010 一台', 4010), ('密件', 1)`)
  const [bill, hidden] = (await all('採購')).map((r) => r.id!)
  await ok('PUT', at('members', ids.editor!, 'limits', '採購'), { match: 'all', filters: [{ field: '說明', op: 'isNot', value: '密件' }] })
  const data = await all('設備'), id = (code: string) => data.find((r) => r.values.編號 === code)!.id!
  const token = await newKey('editor', { tables: ['設備', '採購', '訂單'] })
  type Doubt = { item: string; table: string; field: string; problem: string; rows: { id: string }[] }
  const list = async () => (await v1(token, 'GET', '/doubts')).body as { summary: string; items: Doubt[]; link: string }
  const { items, link, summary } = await list()
  expect([summary.includes('3 項可能有錯'), link.endsWith('?todo=1'), items.map((i) => i.field).toSorted()]).toEqual([true, true, ['保管', '單價', '編號'].toSorted()])
  const of = (field: string) => items.find((i) => i.field === field)!.item
  const advise = (...suggestions: object[]) => v1(token, 'POST', '/tables/設備/suggestions', { suggestions })
  const said = async (...suggestions: object[]) => { const { status, body } = await advise(...suggestions); return [status, body.error as string] as const }
  const price = { item: of('單價'), do: 'fix', value: 4010, basis: '採購單寫 4,010' }

  // 沒有依據、依據看不到、代號不對、不相干的欄位，整批都不收。
  expect(await said(price)).toEqual([400, expect.stringContaining('改用 ask')])
  const [missing, unseen] = [await said({ ...price, see: [{ table: '採購', id: '999' }] }), await said({ ...price, see: [{ table: '採購', id: hidden }] })]
  expect(unseen).toEqual([404, missing[1].replace('999', hidden!)])
  expect((await said({ ...price, see: [{ table: '薪資', id: '1' }] }))[0]).toBe(404)
  expect((await said({ ...price, item: 'x' }))[0]).toBe(404)
  expect(await said({ ...price, field: '編號', see: [{ table: '採購', id: bill }] })).toEqual([400, expect.stringContaining('只能改「單價」')])
  expect((await said({ ...price, value: '很多', see: [{ table: '採購', id: bill }] }))[0]).toBe(400)
  expect(await said({ item: of('編號'), do: 'fix', value: 'EQ-00030', basis: '少了 30', see: [{ table: '設備', id: id('EQ-00029') }] })).toEqual([400, expect.stringContaining('用 id 說明')])
  expect(await ok('GET', at('suggestions'), undefined, 'editor')).toEqual({})

  const good = await advise({ ...price, see: [{ table: '採購', id: bill }] }, { item: of('保管'), do: 'ask', basis: '採購與備註都沒寫，請問倉管這台誰在用' }, { item: of('編號'), do: 'fix', id: items.find((i) => i.field === '編號')!.rows[0]!.id, value: 'EQ-00030', basis: '前後都有，只少這一號', see: [{ table: '設備', id: id('EQ-00029') }] })
  expect([good.status, good.body.message]).toEqual([200, expect.stringMatching(/3 項建議.*還沒有改.*第 3 項/)])
  // 只是建議，資料沒有變，也不再列給 AI。
  expect((await all('設備')).find((r) => r.id === id('EQ-00010'))!.values.單價).toBe('40100')
  expect((await list()).items).toEqual([])
  const mineNow = async (who = 'editor') => (await ok<Record<string, Suggestion[]>>('GET', at('suggestions'), undefined, who))['設備'] ?? []
  const shown = await mineNow()
  expect(shown.find((s) => s.field === '單價')).toMatchObject({ by: '我的助理', do: 'fix', value: '4010', basis: '採購單寫 4,010', see: [{ table: '採購', id: bill }] })
  expect(shown.find((s) => s.field === '編號')).toMatchObject({ unseen: true })
  expect(shown.find((s) => s.field === '單價')!.unseen).toBeUndefined()
  expect(shown.find((s) => s.do === 'ask')).toMatchObject({ see: [] })
  expect((await ok<AiNews>('GET', at('ai-changes'), undefined, 'editor')).advised).toMatch(/^\d+$/)
  for (const who of ['owner', 'maker', 'viewer']) expect(await mineNow(who)).toEqual([])
  // 重新提同一項，換成新的。
  expect((await advise({ item: of('單價'), do: 'right', basis: '備註寫含安裝' })).status).toBe(200)
  expect((await mineNow()).length).toBe(3)
  // 看錯隔壁那一筆時說出來。
  await ok('POST', at('tables', '採購', 'rows'), { values: { 說明: 'EQ-00012 一台', 金額: '4012' } })
  const next = (await all('採購')).find((r) => r.values.金額 === '4012')!.id!
  expect((await advise({ ...price, value: 4012, see: [{ table: '採購', id: next }] })).body.message).toContain('別的編號')
  expect((await mineNow()).find((s) => s.field === '單價')).toMatchObject({ stray: 'EQ-00012' })
  // 看不到依據的那一筆之後，抄了內容的整個建議都不給；有錯的那一筆看不到時也是。
  await advise({ ...price, see: [{ table: '採購', id: bill }] })
  await ok('PUT', at('members', ids.editor!, 'limits', '採購'), { match: 'all', filters: [{ field: '金額', op: 'is', value: '1' }] })
  expect((await mineNow()).map((s) => s.field).toSorted()).toEqual(['編號', undefined])
  await ok('PUT', at('members', ids.editor!, 'limits', '設備'), { match: 'all', filters: [{ field: '編號', op: 'is', value: 'EQ-00029' }] })
  expect(await mineNow()).toEqual([])
  // 只能看的金鑰、公用的金鑰、只能看的人，都不能用。
  const only = await newKey('editor', { tables: ['設備'], write: false })
  expect([(await v1(only, 'GET', '/doubts')).status, (await v1(only, 'POST', '/tables/設備/suggestions', { suggestions: [price] })).status]).toEqual([403, 403])
  // 沒選的表格不會列出來。
  const other = await newKey('editor', { tables: ['訂單'] })
  expect([(await v1(other, 'GET', '/doubts')).body.items, (await v1(other, 'GET', `/doubts?table=${'設備'}`)).status]).toEqual([[], 404])
})

test('AI 看到被清空的，也看得到原本是什麼；建議改回原本的不必另外找依據，改成別的要', async () => {
  await ok('POST', at('tables'), { name: '料號', fields: [{ name: '編號', kind: 'text' }, { name: '窗口', kind: 'text' }] })
  await pool.query(`insert into ${SCHEMA}.料號 (編號, 窗口) select 'P-' || lpad(i::text, 3, '0'), '窗口' || i % 5 from generate_series(1, 100) i`)
  await ok('POST', at('tables', '料號', 'changes'), { update: [{ id: '7', values: { 窗口: null } }] })
  const token = await newKey('editor', { tables: ['料號'] })
  const { items } = (await v1(token, 'GET', '/doubts')).body
  expect(items).toMatchObject([{ field: '窗口', problem: expect.stringContaining('被清空'), tabloomGuess: '窗口2', recentChanges: [{ before: '窗口2', after: null, by: 'owner@example.com' }] }])
  const advise = (value: string) => v1(token, 'POST', '/tables/料號/suggestions', { suggestions: [{ item: items[0].item, do: 'fix', value, basis: '修改紀錄寫原本是這個' }] })
  expect((await advise('窗口9')).status).toBe(400)
  expect((await advise('窗口2')).status).toBe(200)
})

// ---- 某段時間改了什麼 ----

const DAY = '2026-12-20T00:00:00+08:00'
/** 把到目前為止、還沒有搬過的紀錄當作那一天做的。 */
const pretend = (when: string) => pool.query(`update tabloom.history set at = $1 where at > '2026-12-28' or at > now() - interval '1 hour'`, [when])
const change = (table: string, payload: object, who = 'owner') => ok<any>('POST', at('tables', table, 'changes'), payload, who)
const changed = async (token: string, table: string, q: object = {}) => (await v1(token, 'POST', `/tables/${table}/changes`, { from: DAY, to: '2026-12-28T00:00:00+08:00', ...q })).body

test('AI 查兩個時間之間改了什麼：新增、修改、刪除，原本與後來的內容和是誰改的', async () => {
  await pretend('2026-12-01T00:00:00Z')
  await change('訂單', { update: [{ id: first, values: { 數量: '5', 狀態: '處理中' } }] }, 'editor')
  await pretend('2026-12-21T01:00:00Z')
  const ri = (await all('客戶')).find((r) => r.values.名稱 === '日日')!.id!
  await change('訂單', { update: [{ id: first, values: { 數量: '8', 客戶: ri, 協力: ri } }] })
  const mouse = (await ok<Row>('POST', at('tables', '訂單', 'rows'), { values: { 品名: '滑鼠', 數量: '1' } })).id!
  await pretend('2026-12-22T01:00:00Z')
  await change('訂單', { update: [{ id: first, values: { 狀態: '完成' } }] })
  await pretend('2026-12-28T01:00:00Z')
  const token = await newKey('owner', { write: false })
  const res = await changed(token, '訂單')
  expect(res.summary).toContain('新增 1 筆、修改 1 筆、刪除 0 筆。全部都列在這裡')
  expect(res.notCovered).toContain('直接寫進資料庫')
  expect(res.rows.map((r: { id: string }) => r.id).toSorted()).toEqual([first, mouse].toSorted())
  const [screen, added] = [first, mouse].map((id) => res.rows.find((r: { id: string }) => r.id === id))
  expect(added).toMatchObject({ name: '滑鼠', change: 'added', by: 'owner@example.com', at: '2026-12-22T09:00:00+08:00', now: { 品名: '滑鼠', 數量: 1 }, changes: [] })
  const cell = (name: string) => screen.changes.find((c: { field: string }) => c.field === name)
  expect(cell('數量')).toMatchObject({ before: 3, after: 8, by: 'owner@example.com', at: '2026-12-22T09:00:00+08:00', times: 2,
    steps: [{ before: 3, after: 5, by: 'editor@example.com', at: '2026-12-21T09:00:00+08:00' }, { before: 5, after: 8 }] })
  expect(cell('客戶')).toMatchObject({ before: '山海', after: '日日' })
  expect(cell('協力')).toMatchObject({ before: null, after: ['日日'] })
  // 到那一天以前才算：完成是 12/28 才改的。
  expect(cell('狀態')).toMatchObject({ before: null, after: '處理中' })
  expect((await changed(token, '訂單', { id: first, field: '狀態', to: undefined })).rows[0].changes[0]).toMatchObject({ after: '完成', at: '2026-12-28T09:00:00+08:00', times: 2 })
  // MCP 與 HTTP 相同。
  expect((await tool(token, 'list_changes', { table: '訂單', from: DAY, to: '2026-12-28T00:00:00+08:00' })).structuredContent.rows).toEqual(res.rows)
  const two = await changed(token, '訂單', { limit: 1 })
  expect([two.total, two.nextOffset, two.rows.length]).toEqual([2, 1, 1])
  expect(two.summary).toContain('不是全部')

  await change('訂單', { update: [{ id: first, values: { 數量: '3' } }] })
  await change('訂單', { remove: [mouse] })
  const short = await ok<Row>('POST', at('tables', '訂單', 'rows'), { values: { 品名: '打錯' } })
  await change('訂單', { remove: [short.id] }, 'editor')
  await pretend('2026-12-27T01:00:00Z')
  const after = await changed(token, '訂單', { from: '2026-12-23T00:00:00+08:00' })
  expect(after.removed).toEqual([{ id: mouse, name: '滑鼠', at: '2026-12-27T09:00:00+08:00', by: 'owner@example.com' }])
  expect(after.summary).toContain('新增後又刪除 1 筆')
  expect(await changed(token, '訂單', { from: '2026-12-21T00:00:00+08:00', field: '數量' })).toMatchObject({ rows: [{ change: 'changedBack', changes: [{ changedBack: true }] }] })
})

test('時間要寫時區；沒有查到時不說沒有改過；公用的金鑰不能查以前的內容', async () => {
  const token = await newKey('viewer', { write: false })
  const ask = (q: object, table = '訂單') => v1(token, 'POST', `/tables/${table}/changes`, q)
  for (const from of ['2026-12-20', '2026-12-20T00:00:00', '2026-02-30T00:00:00Z', '上週一', '2099-01-01T00:00:00Z']) expect([from, (await ask({ from })).status]).toEqual([from, 400])
  expect((await ask({ from: DAY, to: DAY })).status).toBe(400)
  expect((await ask({ from: DAY }, '薪資')).status).toBe(404)
  expect((await ask({ from: DAY, field: '沒有' })).body.error).toContain('有的欄位：')
  expect((await ask({ from: DAY, id: '999' })).status).toBe(404)
  const none = (await ask({ from: '2025-01-01T00:00:00Z', to: '2025-01-02T00:00:00Z' })).body
  expect([none.total, none.summary, none.notCovered]).toEqual([0, expect.stringContaining('這不表示沒有改過'), expect.stringContaining('紀錄只保留一年')])
  // 沒選的薪資：連過去的欄位改過，也不提。
  const [wang] = await all('薪資')
  await change('訂單', { update: [{ id: first, values: { 薪等: wang!.id } }] })
  expect(JSON.stringify((await ask({ from: DAY, field: undefined })).body)).not.toMatch(/薪|王小明/)
  const { token: shared } = await ok('POST', at('keys'), { name: '公用', tables: ['訂單'] })
  expect([(await v1(shared, 'POST', '/tables/訂單/changes', { from: DAY })).status, (await rpc(shared, 'tools/list')).tools.length]).toEqual([403, 6])
  expect(await tool(shared, 'list_changes', { table: '訂單', from: DAY })).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('只能查現在的內容') }] })
})

test('改了什麼也只說看得到的：藏起來的欄位、看不到的資料與別人刪除的', async () => {
  const secret = (await ok<Row>('POST', at('tables', '訂單', 'rows'), { values: { 品名: '密件', 狀態: '處理中' } })).id!
  const mouse = (await ok<Row>('POST', at('tables', '訂單', 'rows'), { values: { 品名: '滑鼠', 狀態: '完成' } })).id!
  const gone = (await ok<Row>('POST', at('tables', '訂單', 'rows'), { values: { 品名: '密刪', 狀態: '完成' } })).id!
  await pretend('2026-12-01T00:00:00Z')
  await change('訂單', { update: [{ id: secret, values: { 品名: '密件二' } }, { id: mouse, values: { 數量: '7777' } }, { id: first, values: { 狀態: '完成', 數量: '8888' } }] })
  await change('訂單', { remove: [gone] })
  const token = await newKey('editor')
  // 看得到整張表，但不是管理者：知道有幾筆被刪除，不知道是哪一筆。
  const full = await changed(token, '訂單', { to: undefined })
  expect(full.summary).toContain('刪除 1 筆')
  expect(full.removed).toBeUndefined()
  expect(JSON.stringify(full)).not.toContain('密刪')
  await ok('PUT', at('members', ids.editor!, 'limits', '訂單'), { match: 'all', filters: [{ field: '狀態', op: 'is', value: '完成' }], columns: { 數量: 'hide' } })
  const part = await changed(token, '訂單', { to: undefined })
  // 滑鼠只改了藏起來的數量，所以連「有改過」都不說。
  expect(part.rows.map((r: { id: string }) => r.id)).toEqual([first])
  expect(timeless(JSON.stringify(part))).not.toMatch(/密|數量|7777|8888|刪除 \d/)
  expect(part.notCovered).toContain('你只看得到「訂單」的一部分')
  for (const id of [secret, gone]) expect(await changed(token, '訂單', { to: undefined, id })).toEqual({ error: `「訂單」裡沒有 id 是「${id}」的資料，可能已經刪除。` })
  expect((await v1(token, 'POST', '/tables/訂單/changes', { from: DAY, field: '數量' })).status).toBe(404)
  await ok('PUT', at('members', ids.editor!, 'limits', '訂單'), { match: 'all', filters: [], columns: { 數量: 'mask' } })
  expect(timeless(JSON.stringify(await changed(token, '訂單', { to: undefined })))).not.toMatch(/7777|8888|滑鼠|刪除 \d/)
})

test('編號重新使用時，以前那一筆的修改不算在現在這一筆上；連到看不到的資料時說明看不到', async () => {
  await pool.query(`create table ${SCHEMA}."料號" ("代碼" text primary key, "內容" text)`)
  const add = (內容: string) => ok('POST', at('tables', '料號', 'rows'), { values: { 代碼: 'P1', 內容 } })
  await add('密一')
  await change('料號', { update: [{ id: 'P1', values: { 內容: '密二' } }] })
  await change('料號', { remove: ['P1'] })
  await add('公開')
  await change('料號', { update: [{ id: 'P1', values: { 內容: '公開二' } }] })
  const token = await newKey('viewer', { tables: ['料號', '訂單', '客戶'], write: false })
  const res = await changed(token, '料號', { to: undefined })
  expect(res.rows).toMatchObject([{ id: 'P1', change: 'added', changes: [{ before: '公開', after: '公開二' }] }])
  expect(JSON.stringify(res)).not.toContain('密')
  const ri = (await all('客戶')).find((r) => r.values.名稱 === '日日')!.id!
  await change('訂單', { update: [{ id: first, values: { 客戶: ri } }] })
  await ok('PUT', at('members', ids.viewer!, 'limits', '客戶'), { match: 'all', filters: [{ field: '名稱', op: 'is', value: '日日' }] })
  const [{ changes: [c] }] = (await changed(token, '訂單', { to: undefined, field: '客戶' })).rows
  expect(c).toMatchObject({ before: '（看不到或已經刪除的資料）', after: '日日' })
})

test('匯入的檔案新增與改到的，也算在那段時間裡', async () => {
  await pretend('2026-12-01T00:00:00Z')
  const zone = { timeZone: 'Asia/Taipei' }
  const res = await as('owner', 'POST', at('tables', '客戶', 'import'), { fields: ['名稱'], rows: [['甲'], ['乙']], check: false, file: '名單.xlsx', ...zone })
  expect(res.status).toBe(200)
  const token = await newKey('viewer', { write: false })
  const { rows, summary } = await changed(token, '客戶', { to: undefined })
  expect(rows.map((r: { name: string; file: string; change: string }) => [r.name, r.file, r.change]).toSorted()).toEqual([['乙', '名單.xlsx', 'added'], ['甲', '名單.xlsx', 'added']])
  expect(summary).toContain('新增 2 筆')
})

test('連結寫編號也對得到；名稱優先，編號有好幾筆一樣時不猜', async () => {
  await ok('POST', at('tables'), { name: '料件', fields: [{ name: '料號', kind: 'text' }, { name: '品名', kind: 'text' }, { name: '電話', kind: 'text' }] })
  for (const [料號, 品名] of [['A-1', '葉輪'], ['A-2', '軸封'], ['B-9', '外蓋'], ['B-9', '底座'], ['C-3', 'A-2']]) await ok('POST', at('tables', '料件', 'rows'), { values: { 料號, 品名, 電話: `02-${品名}` } })
  await ok('POST', at('tables'), { name: '領料', fields: [{ name: '單號', kind: 'text' }, { name: '料', kind: 'link', linkTable: '料件' }] })
  const token = await newKey('editor', { tables: ['料件', '領料'] })
  const sent = await tool(token, 'add_rows', { table: '領料', rows: [row({ 單號: '1', 料: 'a-1' }), row({ 單號: '2', 料: '軸封' }), row({ 單號: '3', 料: 'A-2' })] })
  expect(sent.isError).toBeFalsy()
  await agree('editor')
  // 有一筆的名稱就是 A-2，照名稱。
  expect((await all('領料')).map((r) => r.labels['料'])).toEqual(['葉輪', '軸封', 'A-2'])
  for (const 料 of ['B-9', 'Z-1', '02-葉輪']) expect((await tool(token, 'add_rows', { table: '領料', rows: [row({ 單號: '4', 料 })] })).content[0].text).toContain('沒有這個名稱或編號，或有好幾筆同名')
  const { tables } = JSON.parse((await tool(token, 'list_tables', {})).content[0].text)
  expect(tables.find((t: { name: string }) => t.name === '領料').fields.find((f: { name: string }) => f.name === '料').description).toContain('「料.料號」')
  // 查詢也一樣：說編號時改用對方的編號比，「不是」也不會變成每一筆都是。
  const count = async (op: string, value: string, more: object = {}) => { const r = await tool(token, 'query_table', { table: '領料', filters: [{ field: '料', op, value }], ...more }); expect(r.isError).toBeFalsy(); return JSON.parse(r.content[0].text) }
  expect((await count('is', 'a-1')).rows.map((r: { values: Record<string, unknown> }) => r.values['單號'])).toEqual(['1'])
  expect([(await count('is', 'a-1')).summary, (await count('is', 'a-1')).link.includes('answer=')]).toEqual(['「領料」裡料.料號是「A-1」的共 1 筆。全部都列在這裡。', true])
  expect([(await count('isNot', 'A-1')).total, (await count('oneOf', 'A-1、B-9')).total, (await count('contains', 'A-1')).total, (await count('is', 'A-2')).total]).toEqual([2, 1, 1, 1])
  const gone = await count('is', 'Z-1')
  expect([gone.total, gone.hint]).toEqual([0, expect.stringContaining('沒有「Z-1」的資料')])
  const related = JSON.parse((await tool(token, 'query_table', { table: '料件', related: [{ table: '領料', has: true, filters: [{ field: '料', op: 'is', value: 'A-1' }] }] })).content[0].text)
  expect(related.rows.map((r: { values: Record<string, unknown> }) => r.values['品名'])).toEqual(['葉輪'])
  // 他按過了，AI 才不會一直說還在等他按。
  const sentNow = async () => JSON.parse((await tool(token, 'query_table', { table: '領料' })).content[0].text).sources[0].sent
  expect(await sentNow()).toContain('沒有在等他')
  // 前面說過的狀態改了，也直接寫出現在是什麼；只說他自己剛改好的。
  const lately = async (name = 'query_table', args: object = { table: '料件' }) => JSON.parse((await tool(token, name, args)).content[0].text).changedLately?.rows
  expect(await lately()).toEqual([expect.stringMatching(/^已經新增好、查得到的：(「領料」的「[^、]+、?){3}$/)])
  expect(await lately('check_answer', { answer: '都領好了。' })).toHaveLength(1)
  // 剛新增又改過的，說的是改成什麼。
  await tool(token, 'update_rows', { table: '領料', rows: [{ id: (await all('領料'))[1]!.id, ...row({ 料: '外蓋' }) }] })
  await agree('editor')
  expect(await lately()).toEqual([expect.stringMatching(/料已經改成「外蓋」，不再是「軸封」，已經寫進去了$/), expect.stringContaining('已經新增好')])
  await pool.query(`update tabloom.history set at = at - interval '2 hours'`)
  expect(await lately()).toBeUndefined()
  await tool(token, 'update_rows', { table: '領料', rows: [{ id: (await all('領料'))[0]!.id, ...row({ 料: '外蓋' }) }] })
  await agree('editor')
  expect(await lately()).toEqual([expect.stringMatching(/^「領料」的「.+」：料已經改成「外蓋」，不再是「葉輪」，已經寫進去了$/)])
  await tool(token, 'add_rows', { table: '領料', rows: [row({ 單號: '9', 料: 'A-1' })] })
  expect(await sentNow()).toContain('還有 1 次在等他')
  expect(JSON.parse((await tool(token, 'query_table', { table: '料件' })).content[0].text).sources[0].sent).toBeUndefined()
})

test('一句話對得上好幾筆時，先問是哪一筆，不自己選', async () => {
  await ok('POST', at('tables'), { name: '備品', fields: [{ name: '品名', kind: 'text' }, { name: '料號', kind: 'text' }, { name: '放在', kind: 'text' }, { name: '狀態', kind: 'text' }, { name: '最低量', kind: 'number' }] })
  for (const [品名, 料號, 放在, 狀態] of [['散熱風扇模組', 'F-1', '北庫', '洽談中'], ['散熱風扇濾網', 'F-2', '北庫', '洽談中'], ['電池', 'F-3', '南庫', '洽談中'], ['標籤紙', 'F-4', '南庫', '已結束']]) await ok('POST', at('tables', '備品', 'rows'), { values: { 品名, 料號, 放在, 狀態, 最低量: 5 } })
  const token = await newKey('editor', { tables: ['備品'] }), ids = (await all('備品')).map((r) => r.id!)
  const change = async (n: number, source: string, more: object = {}) => JSON.parse(((await tool(token, 'update_rows', { table: '備品', rows: [{ id: ids[n], ...row({ 最低量: '25' }), source, ...more }] })).content[0].text as string).replace(/^[^{].*$/s, (t) => JSON.stringify({ error: t })))
  expect((await change(0, '散熱風扇的最低量提高到 25。')).error).toContain('「F-2 散熱風扇濾網」也符合，分不出是哪一筆')
  expect((await change(1, '北庫那個洽談中的，最低量改 25')).error).toContain('「F-1 散熱風扇模組」也符合')
  for (const [n, said] of [[0, 'F-1 的最低量改 25'], [1, '散熱風扇的最低量提高到 25。濾網那個。'], [2, '南庫洽談中的那個改 25'], [3, '那改成 25'], [0, '散熱風扇模組 最低量 25']] as const) expect([said, (await change(n, said)).state]).toEqual([said, 'waiting'])
  // 對話時寫了疑問也要先問；一整封信裡的照疑問送給本人決定。
  const vague = '散熱風扇的最低量提高到 25。', doubt = { doubt: '前面都在說模組' }
  expect((await change(0, vague, doubt)).error).toContain('先問本人是哪一筆')
  expect((await v1(token, 'PATCH', '/tables/備品/rows', { original: `您好，這個月的調整如下：\n${vague}\n電池不用改，標籤紙下個月再看，謝謝。`, rows: [{ id: ids[0], ...row({ 最低量: '25' }), source: vague, ...doubt }] })).body.state).toBe('waiting')
  // 輸入法打出來的全形英數字換成半形；句子照原樣。
  await tool(token, 'add_rows', { table: '備品', rows: [row({ 品名: '濾心（大）２個裝', 料號: 'Ｆ-９' })] })
  await agree('editor')
  expect((await all('備品')).at(-1)!.values).toMatchObject({ 品名: '濾心（大）２個裝', 料號: 'F-9' })
  const check = async (numbers: object[]) => JSON.parse((await tool(token, 'check_answer', { answer: '最低量最小的是 F-3，只有 25 個。', numbers })).content[0].text)
  expect((await check([{ text: '25 個', table: '備品', id: ids[2], field: '最低量' }])).problems).toEqual([expect.objectContaining({ why: expect.stringContaining('沒有核對它是不是「最小」') })])
  expect((await check([{ text: '25 個', table: '備品', field: '最低量', op: 'min' }])).ok).toBe(true)
})

test('自己負責的表不叫他去問自己；要負責人同意的，送出時就說', async () => {
  const keyOf = (who: string) => newKey(who, { tables: ['訂單'] })
  const ask = async (who: string, table = '訂單') => JSON.parse((await tool(await keyOf(who), 'query_table', { table, filters: [{ field: '品名', op: 'is', value: '沒有的' }] })).content[0].text)
  const own = await ask('owner'), other = await ask('editor')
  expect([own.sources[0].owner, own.nothing.say]).toEqual(['你', expect.stringContaining('這張表是你負責的')])
  expect([other.sources[0].owner, other.nothing.say]).toEqual(['owner@example.com', expect.stringContaining('請問負責的 owner@example.com')])
  await ok('PUT', at('tables', '訂單', 'gate'), { fields: ['數量'], add: false, del: false, only: null, people: [] })
  const token = await keyOf('editor'), change = async (o: Record<string, string>) => JSON.parse((await tool(token, 'update_rows', { table: '訂單', rows: [{ id: first, ...row(o) }] })).content[0].text).message
  expect(await change({ 數量: '4' })).toContain('還要等負責的人同意')
  expect(await change({ 品名: '螢幕 27 吋' })).not.toContain('還要等')
})

test('AI 把本人的內容換成「省略」時退回，請它照原文填', async () => {
  const token = await newKey('editor'), send = async (r: object) => (await tool(token, 'add_rows', { table: '訂單', rows: [r] }))
  for (const 品名 of ['[passage omitted]', '（內容已省略）']) expect((await send(row({ 品名 }))).content[0].text).toContain('不是本人給的內容')
  expect((await send({ ...row({ 品名: '[已移除]' }), doubt: '沒有放原文' })).isError).toBe(true)
  expect((await send(row({ 品名: '螢幕（已移除外框）' }))).isError).toBeFalsy()
})

test('參數寫錯時，說出可以寫什麼', async () => {
  const call = async (name: string, args: object) => (await started.app.inject({ method: 'POST', url: '/mcp', headers: { host: 'localhost:3000', authorization: `Bearer ${await newKey('editor')}` }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } })).json().result.content[0].text as string
  expect(await call('check_answer', { queries: [] })).toMatch(/缺「answer」。這裡可以寫的有：answer（必填）、question、numbers（清單，每一項可以寫 text（必填）、table、/)
  expect(await call('check_answer', { answer: '共 3 筆', numbers: [{ text: '3 筆', evidence: 'x' }] })).toMatch(/numbers\/0 不能寫「evidence」，請拿掉再試一次。這裡可以寫的有：text（必填）、table、/)
  expect(await call('check_answer', { answer: '占 3%', numbers: [{ text: '3%', calc: 'rate' }] })).toMatch(/numbers\/0\/calc 只能寫 .*、.* 其中一個/)
})

test('一筆一筆列出來時，只寫查的條件就會核對每一行；欄位不同、寫錯的照樣擋下來', async () => {
  const n = (name: string) => ({ name, kind: 'number' })
  await ok('POST', at('tables'), { name: '料件', fields: [{ name: '料號', kind: 'text' }, { name: '品名', kind: 'text' }, n('庫存'), n('安全庫存')] })
  for (const [料號, 品名, 庫存, 安全庫存] of [['P-1', '離心泵 1HP', '6', '2'], ['S-3', '機械軸封', '16', '20'], ['S-4', 'O 型環 30mm', '353', '100'], ['S-9', '軸承 6204', '77', '80']]) await ok('POST', at('tables', '料件', 'rows'), { values: { 料號, 品名, 庫存, 安全庫存 } })
  await ok('POST', at('tables'), { name: '組成', fields: [{ name: '上層', kind: 'link', linkTable: '料件' }, { name: '下層', kind: 'link', linkTable: '料件' }, n('用量')] })
  const token = await newKey('owner', { tables: ['料件', '組成'] }), read = async (name: string, input: object) => JSON.parse((await tool(token, name, input)).content[0].text)
  await tool(token, 'add_rows', { table: '組成', rows: [row({ 上層: 'P-1', 下層: 'S-3', 用量: '1' }), row({ 上層: 'P-1', 下層: 'S-4', 用量: '8' }), row({ 上層: 'S-3', 下層: 'S-4', 用量: '2' })] })
  await agree('owner')

  // 和同一筆的另一欄比，畫面上做得到的，AI 也做得到；附的連結打開也是那幾筆。
  const low = { field: '庫存', op: 'lt', than: '安全庫存' }, found = await read('query_table', { table: '料件', filters: [low] })
  expect([found.summary, found.total]).toEqual(['「料件」裡庫存小於「安全庫存」這一欄的共 2 筆。全部都列在這裡。', 2])
  const opened = await ok('POST', at('tables', '料件', 'answer'), { code: new URL(found.link.replace('#', '')).searchParams.get('answer') })
  expect([opened.total, opened.filters]).toEqual([2, [{ field: '庫存', op: 'lt', than: { field: '安全庫存' } }]])
  for (const [bad, why] of [[{ ...low, value: '3' }, '只能寫一個'], [{ ...low, than: '品名' }, '可以比的有：安全庫存'], [{ ...low, op: 'empty' }, '不能和另一個欄位比']] as const) expect((await tool(token, 'query_table', { table: '料件', filters: [bad] })).content[0].text).toContain(why)

  const check = (answer: string, numbers: object[], question = '') => read('check_answer', { answer, numbers, question })
  const list = '低於安全庫存的有 2 筆：\n- S-3 機械軸封：庫存 16，安全庫存 20\n- S-9 軸承 6204：庫存 77，安全庫存 80\n打開看這 2 筆。', basis = [{ text: '有 2 筆', table: '料件', filters: [low] }]
  const good = await check(list, basis)
  expect([good.ok, good.problems, good.checked.length]).toEqual([true, undefined, 5])
  expect(good.checked[1]).toMatchObject({ actual: '16', means: expect.stringContaining('「庫存」') })
  // 欄位對調、數字抄錯、抄成別筆的，都不會因為那一筆有這個數字就放過。
  for (const [a, b] of [['庫存 16，安全庫存 20', '庫存 20，安全庫存 16'], ['庫存 77', '庫存 78'], ['庫存 16', '庫存 77']]) expect([b, (await check(list.replace(a!, b!), basis)).ok]).toEqual([b, false])
  // 沒有說是哪一欄、看不出來時不猜。
  expect((await check('有 2 筆：\n- S-3：16\n- S-9：77', basis)).ok).toBe(false)
  expect((await check('有 2 筆：\n- S-3：16\n- S-9：77', basis, '哪些低於安全標準？庫存各多少？')).ok).toBe(true)
  // 連到別張表的也一樣；只有一個數字欄位時，不寫欄位也知道是哪一欄。
  const parts = [{ text: '2 種', table: '組成', filters: [{ field: '上層', op: 'is', value: 'P-1' }] }], uses = '離心泵 1HP（P-1）直接用到 2 種：\n- S-3 機械軸封：1 個\n- S-4 O 型環 30mm：8 個'
  expect((await check(uses, parts)).problems).toBeUndefined()
  expect((await check(uses.replace('8 個', '2 個'), parts)).ok).toBe(false)
  // 用到哪些料，連料號一起給。
  expect((await read('query_table', { table: '組成', filters: parts[0]!.filters })).rows.map((r: { values: Record<string, unknown> }) => [r.values['下層'], r.values['下層.料號']])).toEqual([['機械軸封', 'S-3'], ['O 型環 30mm', 'S-4']])
  expect(Object.keys((await v1(token, 'POST', '/tables/組成/query', {})).body.rows[0].values)).toEqual(['id', '上層', '下層', '用量'])
  // 條件只找到一筆時不必寫 id；相減的數字沒有依據時，說出怎麼補，不叫他拿掉。
  const one = (field: string) => ({ text: `${field} ${field === '庫存' ? 16 : 20}`, table: '料件', filters: [{ field: '料號', op: 'is', value: 'S-3' }], field }), short = '機械軸封：安全庫存 20，庫存 16。\n還少 4 個。'
  const told = await check(short, [one('安全庫存'), one('庫存')])
  expect([told.problems.length, told.problems[0].why, told.message]).toEqual([1, expect.stringContaining('"calc":"difference","of":[2,1]'), expect.stringContaining('不要因為被退回就拿掉')])
  expect((await check(short, [one('安全庫存'), one('庫存'), { text: '少 4 個', calc: 'difference', of: [2, 1] }])).ok).toBe(true)
  // 合計忘了寫是哪一欄時，說出怎麼寫。
  expect((await check('庫存一共 452', [{ text: '452', table: '料件' }])).problems[0].why).toContain('加上 field 與 op')
})
