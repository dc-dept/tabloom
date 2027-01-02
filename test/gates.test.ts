import { createHash } from 'node:crypto'
import { afterAll, beforeAll, expect, test } from 'vitest'
import pg from 'pg'
import type { Awaiting, ChangeResult, Database, DatabaseContents, Decided, GateConfig, PasteResult, Row, RowPage } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'

// 要負責人同意才會生效的修改：每一種寫入的方法都要擋得住，同意之後才寫進去。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_gates'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const target = { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password }

type Created = Awaited<ReturnType<typeof createApp>>
let app: Created['app'], auth: Created['auth'], db: string
const cookie: Record<string, string> = {}, ids: Record<string, string> = {}
const signUp = async (name: string, admin = false) => {
  cookie[name] = `tabloom_session=${(await auth.acceptInvite(await auth.invite(`gate_${name}@example.com`, admin), 'correct horse battery')).token}`
  ids[name] = (await pool.query('select id::text from tabloom.users where email = $1', [`gate_${name}@example.com`])).rows[0].id
}
const url = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
async function send(who: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, payload?: object, headers = {}) {
  const res = await app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', ...(who && { cookie: cookie[who] }), ...headers } })
  return { status: res.statusCode, body: res.json() }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, body } = await send(...args)
  expect(body.error).toBeUndefined()
  expect(status).toBe(200)
  return body
}
const T = '料號'
const change = (who: string, c: object, table = T) => send(who, 'POST', url('tables', table, 'changes'), c)
const set = (who: string, id: string, values: object, expectNow?: object) => ok<ChangeResult>(who, 'POST', url('tables', T, 'changes'), { update: [{ id, values, ...(expectNow && { expect: expectNow }) }] })
const now = async (table = T) => (await pool.query(`select * from ${SCHEMA}."${table}" order by 1`)).rows
const list = async (who: string) => (await ok<{ list: Awaiting[] }>(who, 'GET', url('proposals'))).list
const waiting = async (who: string) => (await list(who)).filter((p) => p.state === 'waiting')
/** 沒有寫版本的，用設定資料庫裡現在的那一版。 */
const versions = async () => new Map((await pool.query<{ id: string; payload: Buffer }>('select id::text, payload from tabloom.proposals')).rows.map((r) => [r.id, createHash('sha256').update(r.payload).digest('base64url').slice(0, 16)]))
const decide = async (who: string, items: { id: string; version?: string; seen?: object }[], yes = true, reason?: string) => { const now = await versions(); return send(who, 'POST', url('proposals', 'decide'), { items: items.map((i) => ({ version: now.get(i.id) ?? 'x', ...i })), ok: yes, reason }) }
/** 還在等的先全部退回，才能關掉或接著測下一件事。 */
const clear = async () => { for (const p of await waiting('own')) if (p.approve) await decide('own', [{ id: p.id }], false, '不用') }
const gate = (config: Partial<GateConfig>, table = T) => ok('own', 'PUT', url('tables', table, 'gate'), { fields: [], add: false, del: false, only: null, people: [ids['boss']], ...config })
const meta = async (who: string, table = T) => (await ok<DatabaseContents>(who, 'GET', url('tables'))).tables.find((t) => t.name === table)!
let first: string

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  for (const r of (await pool.query(`select rolname from pg_roles where rolname like 'tabloom\\_gate\\_%' or rolname like 'tabloom\\_app\\_%'`)).rows) await dropRole(pool, r.rolname)
  ;({ app, auth } = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' }))
  await signUp('own', true)
  db = (await ok<Database>('own', 'POST', '/api/databases', target)).id
  for (const who of ['amy', 'boss', 'bob', 'view', 'out']) await signUp(who)
  for (const who of ['amy', 'boss', 'bob', 'view']) await ok('own', 'POST', url('members'), { email: `gate_${who}@example.com`, access: who === 'view' ? 'view' : 'edit' })
  await ok('own', 'POST', url('tables'), { name: '廠商' })
  await ok('own', 'POST', url('tables'), { name: T })
  for (const f of [{ name: '版本', kind: 'text' }, { name: '數量', kind: 'number' }, { name: '備註', kind: 'text' }, { name: '供應', kind: 'link', linkTable: '廠商' }, { name: '相容', kind: 'links', linkTable: '廠商' }]) await ok('own', 'POST', url('tables', T, 'fields'), f)
  const add = async (values: object, table = T) => (await ok<Row>('own', 'POST', url('tables', table, 'rows'), { values })).id!
  const maker = await add({ 名稱: '甲廠' }, '廠商'); await add({ 名稱: '乙廠' }, '廠商')
  first = await add({ 名稱: 'A-1', 版本: 'v1', 數量: '5', 供應: maker }); await add({ 名稱: 'A-2', 版本: 'v1' })
}, 60_000)
afterAll(async () => { await app.close(); await pool.query(`drop schema ${SCHEMA} cascade`); await pool.end() })

test('不負責這張表的人不能設定，而且不影響沒有設定的表格', async () => {
  for (const who of ['amy', 'boss', 'view']) {
    expect((await send(who, 'PUT', url('tables', T, 'gate'), { fields: 'all', add: true, del: true, only: null, people: [] })).status).toBe(403)
    expect((await send(who, 'GET', url('tables', T, 'gate'))).status).toBe(403)
  }
  expect((await pool.query(`select from pg_proc where proname = 'tabloom_gate'`)).rowCount).toBe(0)
  await gate({ fields: ['版本', '數量'] })
  expect((await meta('amy')).gate).toMatchObject({ holds: true, approve: false, add: false, del: true, who: ['gate_own@example.com', 'gate_boss@example.com'] })
  expect((await meta('boss')).gate).toMatchObject({ holds: false, approve: true })
  expect((await meta('amy', '廠商')).gate).toBeUndefined()
})

test('要同意的欄位維持原值，其他的馬上存；同意之後才改，紀錄寫著是誰送的、誰同意', async () => {
  const done = await set('amy', first, { 版本: 'v2', 備註: '換料' })
  expect(done).toMatchObject({ proposed: 1, undo: { update: [{ values: { 備註: null } }] } })
  expect((await now())[0]).toMatchObject({ 版本: 'v1', 備註: '換料' })
  const [mine] = await waiting('amy'), [his] = await waiting('boss'), [other] = await waiting('bob')
  expect(mine).toMatchObject({ mine: true, approve: false, label: 'A-1', edits: [{ field: '版本', before: 'v1', after: 'v2' }] })
  expect(his).toMatchObject({ mine: false, approve: true, by: 'gate_amy@example.com' })
  // 別的同事只知道哪一格在等，看不到內容。
  expect(other).toMatchObject({ open: false, edits: [{ field: '版本', before: null, after: null }] })
  // 編號是隨機的字，可能剛好含 v2，所以只看修改的內容。
  expect(JSON.stringify(other!.edits)).not.toContain('v2')
  expect(JSON.stringify(other)).not.toContain('換料')
  for (const who of ['amy', 'bob', 'view']) expect((await decide(who, [{ id: mine!.id }])).status).toBe(404)
  expect(await ok<Decided>('boss', 'POST', url('proposals', 'decide'), { items: [{ id: mine!.id, version: mine!.version }], ok: true })).toEqual({ done: 1, left: [] })
  expect((await now())[0]).toMatchObject({ 版本: 'v2' })
  const past = await ok<any[]>('own', 'GET', url('tables', T, 'rows', first, 'history'))
  expect(past.find((h) => h.changes.some((c: any) => c.after === 'v2'))).toMatchObject({ by: 'gate_amy@example.com', via: 'gate_boss@example.com 同意' })
  expect((await list('amy')).find((p) => p.id === mine!.id)).toMatchObject({ state: 'done', decider: 'gate_boss@example.com' })
  expect((await decide('boss', [{ id: mine!.id }])).status).toBe(404)
})

test('同意的人自己改直接生效', async () => {
  expect((await set('boss', first, { 版本: 'v3' })).proposed).toBeUndefined()
  expect((await set('own', first, { 版本: 'v2' })).proposed).toBeUndefined()
  expect(await waiting('boss')).toEqual([])
})

test('同一筆再改合在一起，改回原本的就不必等；寫法不同但一樣的不送', async () => {
  await set('amy', first, { 版本: 'v9' })
  await set('amy', first, { 數量: '7' })
  expect(await waiting('amy')).toMatchObject([{ edits: [{ field: '版本', after: 'v9' }, { field: '數量', after: '7' }] }])
  expect((await set('amy', first, { 版本: 'v2' })).proposed).toBe(1)
  expect(await waiting('amy')).toMatchObject([{ edits: [{ field: '數量' }] }])
  expect((await set('amy', first, { 數量: '5.0' })).proposed).toBeUndefined()
  expect(await waiting('amy')).toEqual([])
})

test('退回要寫原因，送出的人看得到；送出的人可以取消，別人不行', async () => {
  await set('amy', first, { 版本: 'v4' })
  const [p] = await waiting('boss')
  expect((await decide('boss', [{ id: p!.id }], false, ' ')).status).toBe(400)
  expect((await decide('boss', [{ id: p!.id }], false, '還沒測過')).body).toEqual({ done: 1, left: [] })
  expect((await list('amy')).find((x) => x.id === p!.id)).toMatchObject({ state: 'refused', reason: '還沒測過' })
  await set('amy', first, { 版本: 'v5' })
  const [q] = await waiting('amy')
  for (const who of ['bob', 'boss']) expect((await send(who, 'DELETE', url('proposals', q!.id))).status).toBe(404)
  await ok('amy', 'DELETE', url('proposals', q!.id))
  expect(await waiting('boss')).toEqual([])
  expect((await now())[0]!['版本']).toBe('v2')
})

test('送出之後原值又被改過：不會直接蓋掉，看過現況再同意才改', async () => {
  await set('amy', first, { 版本: 'v6' })
  await set('own', first, { 版本: 'v2b' })
  const [p] = await waiting('boss')
  expect(p!.edits).toMatchObject([{ before: 'v2b', was: 'v2', after: 'v6' }])
  expect(await decide('boss', [{ id: p!.id }])).toMatchObject({ status: 409 })
  expect((await decide('boss', [{ id: p!.id, seen: { 版本: 'v2' } }])).status).toBe(409)
  expect((await now())[0]!['版本']).toBe('v2b')
  expect((await decide('boss', [{ id: p!.id, seen: { 版本: 'v2b' } }])).body).toEqual({ done: 1, left: [] })
  expect((await now())[0]!['版本']).toBe('v6')
})

test('自己後來成為可以同意的人，也不能同意自己送出的', async () => {
  await set('amy', first, { 版本: 'v7' })
  await gate({ fields: ['版本', '數量'], people: [ids['boss']!, ids['amy']!] })
  const [p] = await waiting('amy')
  expect(p).toMatchObject({ mine: true, approve: false })
  expect((await decide('amy', [{ id: p!.id }])).status).toBe(403)
  await gate({ fields: ['版本', '數量'] })
  await ok('amy', 'DELETE', url('proposals', p!.id))
})

test('刪掉再新增也繞不過：有欄位要同意時刪除也要，同意後才刪', async () => {
  const id = (await ok<Row>('amy', 'POST', url('tables', T, 'rows'), { values: { 名稱: 'A-3', 版本: 'x' } })).id!
  expect((await change('amy', { remove: [id] })).body).toMatchObject({ proposed: 1, undo: { restore: [] } })
  expect(await now()).toHaveLength(3)
  const [p] = await waiting('boss')
  expect(p).toMatchObject({ action: 'del', label: 'A-3' })
  await decide('boss', [{ id: p!.id }])
  expect(await now()).toHaveLength(2)
})

test('新增要同意：送出時就檢查，同意後才有這一筆', async () => {
  await gate({ add: true })
  expect((await meta('amy')).gate).toMatchObject({ fields: [], add: true, del: false })
  const made = await ok<Row & { proposed: number }>('amy', 'POST', url('tables', T, 'rows'), { values: { 名稱: 'B-1', 數量: '3' } })
  expect(made).toMatchObject({ id: null, proposed: 1 })
  expect((await send('amy', 'POST', url('tables', T, 'rows'), { values: { 名稱: 'B-2', 數量: '很多' } })).status).toBe(400)
  await ok('own', 'POST', url('tables', T, 'rules'), { kind: 'unique', fields: ['名稱'] })
  expect((await send('amy', 'POST', url('tables', T, 'rows'), { values: { 名稱: 'A-1' } })).status).toBe(409)
  const got = await ok<PasteResult>('amy', 'POST', url('tables', T, 'paste'), { fields: ['名稱', '備註'], ids: [first], rows: [['A-1', '貼上'], ['B-3', '新的'], ['', '']], timeZone: 'UTC' })
  expect(got).toMatchObject({ proposed: 1, ids: [first, null, null] })
  expect(await now()).toHaveLength(2)
  expect((await now())[0]!['備註']).toBe('貼上')
  const all = await waiting('boss')
  expect(all.map((p) => [p.action, p.label])).toEqual([['add', 'B-1'], ['add', 'B-3']])
  expect(await waiting('bob')).toEqual([])
  expect((await decide('boss', all.map((p) => ({ id: p.id })))).body).toEqual({ done: 2, left: [] })
  expect((await now()).map((r) => r['名稱'])).toEqual(['A-1', 'A-2', 'B-1', 'B-3'])
})

test('救回刪除的資料也算，合併這種一次好幾步的整個擋下', async () => {
  const gone = (await change('own', { remove: [(await now()).at(-1)!['id']] })).body
  expect((await change('amy', { restore: gone.undo.restore })).status).toBe(409)
  await gate({ fields: ['版本'] })
  const [, b] = await now()
  expect((await send('amy', 'POST', url('tables', T, 'merge'), { keep: first, remove: [b!['id']], values: {} })).status).toBe(409)
  expect(await now()).toHaveLength(3)
  expect(await waiting('boss')).toEqual([])
})

test('匯入、直接連線、刪除連過去的資料都寫不進要同意的欄位', async () => {
  await gate({ fields: ['版本', '供應'] })
  const file = { fields: ['名稱', '版本'], rows: [['A-1', 'zz']], match: '名稱', check: false, timeZone: 'UTC' }
const kept = await now()
  expect((await send('amy', 'POST', url('tables', T, 'import'), file)).body).toMatchObject({ proposed: 1 })
  expect(await now()).toEqual(kept)
  await clear()
  // 刪掉廠商會讓「供應」變空白，也是改到要同意的內容。
  const maker = (await now('廠商'))[0]!['id']
  expect((await change('amy', { remove: [String(maker)] }, '廠商')).status).toBe(409)
  const { connection: c } = await ok('own', 'POST', url('accounts'), { name: '報表', access: 'edit' })
  const direct = new pg.Client({ host: c.host, port: c.port, database: c.database, user: c.username, password: c.password })
  await direct.connect()
  try {
    const run = (sql: string) => direct.query(sql.replaceAll('T', `${SCHEMA}."${T}"`)).then((r) => r.rowCount, (e) => e.code)
    expect(await run(`update T set "版本" = 'hack'`)).toBe('TB001')
    expect(await run(`update T set "備註" = '可以'`)).toBe(3)
    expect(await run(`delete from T`)).toBe('TB001')
    expect(await run(`insert into T ("id", "名稱", "版本") overriding system value values (${first}, 'A-1', 'hack') on conflict ("id") do update set "版本" = 'hack'`)).toBe('TB001')
    expect(await run(`merge into T t using (select 1) x on t."名稱" = 'A-1' when matched then update set "版本" = 'hack'`)).toBe('TB001')
    expect(['42501', 'TB001']).toContain(await run(`truncate T`))
    expect(await run(`alter table T disable trigger all`)).toBe('42501')
    expect(await run(`set session_replication_role = replica`)).toBe('42501')
  } finally { await direct.end() }
  expect((await now()).some((r) => r['版本'] === 'hack' || r['版本'] === 'zz')).toBe(false)
})

test('連到好幾筆的欄位存在別的表格，一樣要同意', async () => {
  await gate({ fields: ['相容'] })
  expect((await meta('amy')).gate).toMatchObject({ add: true })
  const maker = String((await now('廠商'))[0]!['id'])
  expect((await set('amy', first, { 相容: maker })).proposed).toBe(1)
  const [p] = await waiting('boss')
  expect(p!.edits[0]).toMatchObject({ after: maker, labels: { [maker]: '甲廠' } })
  await decide('boss', [{ id: p!.id }])
  const page = await ok<RowPage>('amy', 'POST', url('tables', T, 'query'), { match: 'all', filters: [], sorts: [], search: '', limit: 10, offset: 0 })
  expect(page.rows.find((r) => r.id === first)!.values['相容']).toBe(maker)
  const { rows: [via] } = await pool.query(`select options ->> 'via' as via from tabloom.fields where field_name = '相容'`)
  expect((await pool.query(`select tgname from pg_trigger where tgrelid = $1::regclass and not tgisinternal and tgname like 'tabloom_gate_%'`, [`${SCHEMA}."${via.via}"`])).rowCount).toBe(2)
})

test('欄位與表格改名之後照樣擋，等著的也還在；之後加的欄位在「每一欄」裡', async () => {
  await gate({ fields: ['版本'] })
  await set('amy', first, { 版本: 'r1' })
  await ok('own', 'PATCH', url('tables', T, 'fields', '版本'), { name: '韌體' })
  await ok('own', 'PATCH', url('tables', T), { name: '零件' })
  expect((await meta('amy', '零件')).gate!.fields).toContain('韌體')
  expect((await change('amy', { update: [{ id: first, values: { 韌體: 'r2' } }] }, '零件')).body.proposed).toBe(1)
  const [p] = await waiting('boss')
  expect(p).toMatchObject({ table: '零件', edits: [{ field: '韌體', after: 'r2' }] })
  await decide('boss', [{ id: p!.id }])
  expect((await now('零件'))[0]!['韌體']).toBe('r2')
  await gate({ fields: 'all' }, '零件')
  await ok('own', 'POST', url('tables', '零件', 'fields'), { name: '價格', kind: 'number' })
  expect((await change('amy', { update: [{ id: first, values: { 價格: '9' } }] }, '零件')).body.proposed).toBe(1)
  // 欄位刪除後，不能照剩下的一半同意。
  await ok('own', 'DELETE', url('tables', '零件', 'fields', '價格'))
  const [q] = await waiting('boss')
  expect((await decide('boss', [{ id: q!.id }])).status).toBe(409)
  await decide('boss', [{ id: q!.id }], false, '欄位不用了')
  await ok('own', 'PATCH', url('tables', '零件', 'fields', '韌體'), { name: '版本' })
  await ok('own', 'PATCH', url('tables', '零件'), { name: T })
})

test('只有某些人改要同意；離開再加回來仍然算', async () => {
  await gate({ fields: ['版本'], only: [ids['amy']!] })
  expect((await set('bob', first, { 版本: 'b1' })).proposed).toBeUndefined()
  expect((await set('amy', first, { 版本: 'a1' })).proposed).toBe(1)
  await ok('own', 'DELETE', url('members', ids['amy']!))
  await ok('own', 'POST', url('members'), { email: 'gate_amy@example.com', access: 'edit' })
  expect((await set('amy', first, { 版本: 'a2' })).proposed).toBe(1)
  const { rows: [role] } = await pool.query('select username from tabloom.members where user_id = $1', [ids['amy']])
  expect((await pool.query(`select from pg_trigger where tgname like 'tabloom_gate_%' and encode(tgargs, 'escape') like '%' || $1 || '%'`, [role.username])).rowCount).toBeGreaterThan(0)
  for (const p of await waiting('boss')) await decide('boss', [{ id: p.id }], false, '不用')
})

test('看不到全部的人不能同意', async () => {
  await gate({ fields: ['版本'] })
  await ok('own', 'PUT', url('members', ids['boss']!, 'limits', T), { match: 'all', filters: [{ field: '名稱', op: 'is', value: 'A-1' }] })
  expect((await meta('boss')).gate).toMatchObject({ holds: true, approve: false, who: ['gate_own@example.com'] })
  expect((await set('boss', first, { 版本: 'c1' })).proposed).toBe(1)
  expect((await ok('own', 'GET', url('tables', T, 'gate'))).members.find((m: any) => m.id === ids['boss']).why).toContain('看不到')
  await ok('own', 'PUT', url('members', ids['boss']!, 'limits', T), { match: 'all', filters: [] })
  expect((await meta('boss')).gate).toMatchObject({ holds: false, approve: true })
  const [p] = await waiting('own')
  await decide('own', [{ id: p!.id }], false, '不用')
})

test('個人金鑰送來的一樣要同意', async () => {
  const { token } = await ok('amy', 'POST', url('my-keys'), { name: '我的 AI', tables: [T], write: true, create: false, days: 30 })
  const res = await send('', 'PATCH', `/api/v1/tables/${encodeURIComponent(T)}/rows`, { rows: [{ id: first, values: [{ field: '版本', value: 'ai' }, { field: '備註', value: 'AI 改的' }] }] }, { authorization: `Bearer ${token}` })
  expect(res.body.state).toBe('waiting')
  const { waiting: [mine] } = await ok('amy', 'GET', url('ai-changes'))
  await ok('amy', 'POST', url('ai-changes', mine.id, 'accept'), {})
  expect((await now())[0]).toMatchObject({ 版本: 'b1', 備註: 'AI 改的' })
  expect(await waiting('boss')).toMatchObject([{ by: 'gate_amy@example.com', edits: [{ field: '版本', after: 'ai' }] }])
})

test('開放給每個人填的表單也先等同意', async () => {
  await gate({ add: true })
  await ok('own', 'DELETE', url('tables', T, 'rules', (await meta('own')).rules[0]!.name))
  const view = await ok('own', 'POST', url('tables', T, 'views'), { kind: 'form', name: '回報', config: { match: 'all', filters: [], sorts: [], hidden: [], form: { intro: '', fields: ['名稱', '備註'], required: ['名稱'] } } })
  expect(await ok('own', 'PUT', url('views', view.id, 'anyone'), { anyone: true })).toEqual({})
  const before = (await now()).length
  expect(await ok('out', 'POST', url('forms', view.id), { values: { 名稱: '外面來的' } })).toEqual({ proposed: 1 })
  expect(await now()).toHaveLength(before)
  const p = (await waiting('boss')).find((x) => x.action === 'add')!
  expect(p).toMatchObject({ by: 'gate_out@example.com', label: '外面來的' })
  await decide('boss', [{ id: p.id }])
  expect(await now()).toHaveLength(before + 1)
})

test('文字欄位的 1.0 和 1 是不同的內容', async () => {
  await gate({ fields: ['版本'] })
  await set('own', first, { 版本: '1' })
  expect((await set('amy', first, { 版本: '1.0' })).proposed).toBe(1)
  for (const p of await waiting('own')) await decide('own', [{ id: p.id }], false, '不用')
})

test('攤開的欄位存在明細表：寬表和明細表都要同意，明細表不能自己設定', async () => {
  await ok('own', 'POST', url('tables'), { name: '月報', fields: [{ name: '品名', kind: 'text' }, { name: '1月', kind: 'number' }, { name: '2月', kind: 'number' }] })
  const row = (await ok<Row>('own', 'POST', url('tables', '月報', 'rows'), { values: { 品名: '甲', '1月': '1', '2月': '2' } })).id!
  const { columns, dated, by, values, name } = await ok('own', 'POST', url('tables', '月報', 'spread', 'suggest'), { fields: ['1月', '2月'] })
  await ok('own', 'POST', url('tables', '月報', 'spread'), { columns, dated, by, values, name })
  const wide = await meta('own', '月報')
  const cell = wide.fields.find((f) => f.name === '1月')!
  const detailName = cell.cell!.table, amount = cell.cell!.value
  await gate({ fields: ['1月'] }, '月報')
  expect((await send('own', 'PUT', url('tables', detailName, 'gate'), { fields: 'all', add: false, del: false, only: null, people: [] })).status).toBe(409)
  expect((await change('amy', { update: [{ id: row, values: { '1月': '100' } }] }, '月報')).body.proposed).toBe(1)
  const detail = await now(detailName)
  expect((await change('amy', { update: [{ id: String(detail[0]!['id']), values: { [amount]: '7' } }] }, detailName)).body.proposed).toBe(1)
  const all = await waiting('boss')
  expect(all.map((p) => p.table).sort()).toEqual(['月報', detailName].sort())
  await decide('boss', [{ id: all.find((p) => p.table === '月報')!.id }])
  expect((await now(detailName)).map((r) => r[amount])).toContain('100')
  await clear()
  await gate({}, '月報')
  expect((await meta('amy', detailName)).gate).toBeUndefined()
})

test('匯入也只送出，檢查時就說得出問題；還有人在等時不能關掉', async () => {
  await clear()
  await gate({ fields: ['版本'], add: true })
  const body = { fields: ['名稱', '版本', '備註'], rows: [['匯入甲', 'V1', 'a'], ['匯入乙', 'V2', 'b']], timeZone: 'Asia/Taipei' }
  const run = (more: object) => send('amy', 'POST', url('tables', T, 'import'), { ...body, ...more })
  const before = await now()
  expect((await run({ check: true })).body.proposed).toBeUndefined()
  expect(await waiting('boss')).toHaveLength(0)
  const done = await run({ check: false })
  expect(done.status).toBe(200)
  expect(done.body).toMatchObject({ proposed: 2 })
  expect(await now()).toEqual(before)
  expect((await send('own', 'PUT', url('tables', T, 'gate'), { fields: [], add: false, del: false, only: null, people: [] })).status).toBe(409)
  await decide('boss', (await waiting('boss')).map((p) => ({ id: p.id })))
  expect((await now()).filter((r) => String(r['名稱']).startsWith('匯入')).map((r) => r['版本'])).toEqual(['V1', 'V2'])
  // 依名稱更新：要同意的那一欄送出，其他的直接存。
  const again = await run({ check: false, match: '名稱', rows: [['匯入甲', 'V3', 'c']] })
  expect(again.body).toMatchObject({ proposed: 1 })
  expect((await now()).find((r) => r['名稱'] === '匯入甲')).toMatchObject({ 版本: 'V1', 備註: 'c' })
  for (const p of await waiting('boss')) await decide('boss', [{ id: p.id }], false, '不用')
})

test('看過之後對方又改了內容，不能照舊同意；刪掉的那一筆等著的修改一起作廢', async () => {
  await clear()
  await gate({ fields: ['版本'] })
  await set('amy', first, { 版本: '好的' })
  const [p] = await waiting('boss')
  await set('amy', first, { 版本: '壞的' })
  for (const seen of [undefined, { 版本: (await now())[0]!['版本'] }]) expect((await decide('boss', [{ id: p!.id, version: p!.version, ...(seen && { seen }) }])).status).toBe(409)
  expect((await decide('boss', [{ id: p!.id, version: p!.version }], false, '不用')).status).toBe(409)
  expect((await now())[0]!['版本']).not.toBe('壞的')
  const id = (await ok<Row>('own', 'POST', url('tables', T, 'rows'), { values: { 名稱: '會刪', 版本: '同' } })).id!
  await set('amy', id, { 版本: '給舊的' })
  await ok('own', 'POST', url('tables', T, 'changes'), { remove: [id] })
  expect((await waiting('boss')).filter((x) => x.row === id)).toEqual([])
  expect((await list('amy')).find((x) => x.row === id)).toMatchObject({ state: 'refused', decider: null })
  await clear()
})

test('能建新表的人把自己的欄位連過來時，也不能順便新增', async () => {
  await signUp('cre')
  await ok('own', 'POST', url('members'), { email: 'gate_cre@example.com', access: 'edit' })
  await gate({ fields: ['版本'], add: true })
  await ok('cre', 'POST', url('tables'), { name: '我的', fields: [{ name: '名稱', kind: 'text' }, { name: '料', kind: 'text' }] })
  const mine = (await ok<Row>('cre', 'POST', url('tables', '我的', 'rows'), { values: { 名稱: 'x', 料: '偷加的料號' } })).id!
  const before = await now()
  for (const many of [false, true]) expect(await send('cre', 'POST', url('tables', '我的', 'fields', '料', 'connect'), { to: T, many, add: true, acceptLoss: 0 })).toMatchObject({ status: 409, body: { error: expect.stringContaining('負責人同意') } })
  expect(await now()).toEqual(before)
  // 自己的表照樣能調整與修改。
  await gate({ fields: 'all', add: true }, '我的')
  expect((await change('cre', { update: [{ id: mine, values: { 料: 'A-1' } }] }, '我的')).body.proposed).toBeUndefined()
  await ok('cre', 'POST', url('tables', '我的', 'fields', '料', 'connect'), { to: T, add: false, acceptLoss: 9 })
  // 自己設定替誰做，只會更嚴。
  await gate({}, '我的')
})

test('資料庫交給別人管理後，由新的管理者同意，原本的管理者也要先問', async () => {
  await clear()
  await gate({ fields: ['版本'] })
  const { rows } = await pool.query<{ id: string }>(`select id::text from tabloom.users where email = 'gate_boss@example.com'`)
  await ok('own', 'PUT', url('owner'), { user: rows[0]!.id })
  expect((await set('boss', first, { 版本: '新管理者' })).proposed).toBeUndefined()
  expect((await set('own', first, { 版本: '原管理者' })).proposed).toBe(1)
  const [p] = await waiting('boss')
  expect((await decide('boss', [{ id: p!.id }])).body).toEqual({ done: 1, left: [] })
  const { rows: [own] } = await pool.query<{ id: string }>(`select id::text from tabloom.users where email = 'gate_own@example.com'`)
  await ok('boss', 'PUT', url('owner'), { user: own!.id })
  expect((await set('own', first, { 版本: 'v9' })).proposed).toBeUndefined()
  // 指定的人裡有他，所以交回去之後他還是可以同意。
  expect((await set('boss', first, { 版本: 'v10' })).proposed).toBeUndefined()
  await clear()
})

test('等同意的圖片與附件：要同意的人先看得到，其他人不行', async () => {
  const P = '照片', picture = (n: number) => Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), Buffer.from([n])])
  await ok('own', 'POST', url('tables'), { name: P, fields: [{ name: '名稱', kind: 'text' }, { name: '圖', kind: 'image' }, { name: '檔', kind: 'file' }, { name: '文', kind: 'text' }] })
  const row = (await ok<Row>('own', 'POST', url('tables', P, 'rows'), { values: { 名稱: '甲' } })).id!
  await gate({ fields: 'all', add: true, del: true }, P)
  const upload = async (n: number) => (await ok<{ value: string }>('amy', 'POST', url('images'), { data: picture(n).toString('base64') })).value
  const opens = async (who: string, ref: string, asked?: string) => (await ok<{ images: (string | null)[] }>(who, 'POST', url('images', 'read'), { small: false, images: [{ hash: ref.split('/')[1], ...(asked && { asked }) }] })).images[0] !== null
  const get = async (hash: string, who: string, asked: string) => (await app.inject({ url: `${url('files', hash)}?asked=${asked}`, headers: { host: 'localhost:3000', cookie: cookie[who] } })).statusCode
  const here = async () => (await waiting('boss')).filter((p) => p.table === P)

  // 還沒同意：要同意的人與上傳的人看得到，其他人不行；沒有說是哪一件也不行。
  const ref = await upload(1), { hash } = await ok<{ hash: string }>('amy', 'POST', url('files'), { data: Buffer.from('規格').toString('base64') })
  expect((await change('amy', { update: [{ id: row, values: { 圖: ref, 檔: `tabloom:file/${hash}/規格.pdf` } }] }, P)).body).toMatchObject({ proposed: 1 })
  const [one] = await here()
  for (const [who, can] of [['boss', true], ['own', true], ['amy', true], ['bob', false], ['view', false]] as const) {
    expect([who, await opens(who, ref, one!.id), await get(hash, who, one!.id)]).toEqual([who, can, can ? 200 : 404])
    expect(await opens(who, ref)).toBe(false)
  }
  expect((await decide('boss', [{ id: one!.id }])).body).toEqual({ done: 1, left: [] })
  expect([await opens('bob', ref), await opens('boss', ref, one!.id)]).toEqual([true, true])
  // 送出時是文字，同意之前那一欄換成圖片：新增、修改、同意時才編好的號碼都不寫進去。
  const second = await upload(2), third = await upload(3)
  await change('amy', { update: [{ id: row, values: { 文: second } }] }, P)
  await ok('amy', 'POST', url('tables', P, 'rows'), { values: { 名稱: '乙', 文: third } })
  await ok('own', 'PATCH', url('tables', P, 'fields', '文'), { kind: 'image' })
  for (const p of await here()) {
    expect(await opens('boss', p.action === 'add' ? third : second, p.id)).toBe(false)
    const { status, body } = await decide('boss', [{ id: p.id }])
    expect([status, body.error]).toEqual([409, expect.stringContaining('還只是文字')])
  }
  expect(await here()).toHaveLength(2)
  expect((await now(P)).map((r) => r['文'])).toEqual([null])
  // 換成圖片後重新送的可以；之前就在等的那一欄不會跟著變成可以。
  await change('amy', { update: [{ id: row, values: { 圖: await upload(4) } }] }, P)
  expect((await decide('boss', (await here()).filter((p) => p.action === 'edit').map((p) => ({ id: p.id })))).status).toBe(409)
  await change('amy', { update: [{ id: row, values: { 文: second } }] }, P)
  expect((await decide('boss', (await here()).filter((p) => p.action === 'edit').map((p) => ({ id: p.id })))).body).toEqual({ done: 1, left: [] })
  expect((await now(P)).map((r) => r['文'])).toEqual([second])
  for (const p of await here()) await decide('boss', [{ id: p.id }], false, '重送')
  await gate({}, P)
})

test('關掉之後照常修改，也不在資料庫留下東西', async () => {
  await clear()
  await gate({})
  expect((await meta('amy')).gate).toBeUndefined()
  expect((await set('amy', first, { 版本: 'free' })).proposed).toBeUndefined()
  expect((await now())[0]!['版本']).toBe('free')
  expect((await pool.query(`select from pg_proc where proname = 'tabloom_gate'`)).rowCount).toBe(0)
})
