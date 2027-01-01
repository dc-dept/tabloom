import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import type { AccessRequest, Database, DatabaseContents, Members, MyRequest, PeopleGroups } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'

// 分享給整個群組、人員異動、有期限的邀請，以及自己申請權限。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_sharing'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const target = { name: '業務資料', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password }

type Created = Awaited<ReturnType<typeof createApp>>
let app: Created['app'], auth: Created['auth']
let owner: string, db: string, amy: string, ben: string
const ids: Record<string, string> = {}

const signUp = async (name: string, admin = false) => `tabloom_session=${(await auth.acceptInvite(await auth.invite(`${name}@example.com`, admin), 'correct horse battery')).token}`
async function send(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, payload?: object, cookie = owner) {
  const res = await app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', cookie } })
  return { status: res.statusCode, body: res.json() }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, body } = await send(...args)
  expect([status, body.error]).toEqual([200, undefined])
  return body
}
const url = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
const roles = async () => (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(group|amy|ben)_'`)).rows.map((r) => r.rolname as string)
const members = () => ok<Members>('GET', url('members'))
const group = async (name: string, ...people: string[]) => {
  const { id } = await ok('POST', '/api/groups', { name })
  if (people.length) await ok('POST', `/api/groups/${id}/people`, { emails: people.map((p) => `${p}@example.com`) })
  return id as string
}
const shareTo = async (id: string, access: string, hidden: string[] = []) => {
  await ok('POST', url('groups'), { group: id, access, hidden })
  const { rows: [s] } = await pool.query('select id::text from tabloom.shares where group_id = $1 and database_id = $2', [id, db])
  return s.id as string
}
const seen = async (who: string) => {
  const list = await ok<Database[]>('GET', '/api/databases', undefined, who)
  if (!list.some((d) => d.id === db)) return null
  return (await ok<DatabaseContents>('GET', url('tables'), undefined, who)).tables.map((t) => t.name)
}
const write = (who: string, 名稱 = '新客戶') => send('POST', url('tables', '客戶', 'rows'), { values: { 名稱 } }, who)
const all = { match: 'all', filters: [], sorts: [], search: '', limit: 100, offset: 0 }
const names = async (who: string) => (await ok('POST', url('tables', '客戶', 'query'), all, who)).rows.map((r: any) => r.values.名稱)
const later = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()

beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  ;({ app, auth } = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' }))
  // 這些測試不看敏感欄位的建議（test/grades.test.ts 在看），所以先關掉，分享給群組時才不會自動收起來。
  await pool.query(`insert into tabloom.grade_policy (policy) values ('{"topics":[],"words":[]}')`)
  owner = await signUp('owner', true)
  amy = await signUp('amy')
  ben = await signUp('ben')
  for (const u of await ok('GET', '/api/users')) ids[u.email.split('@')[0]] = u.id
})
beforeEach(async () => {
  if (db) await ok('DELETE', `/api/databases/${db}`)
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
  for (const r of await roles()) await dropRole(pool, r)
  await pool.query(`create schema ${SCHEMA}; delete from tabloom.groups; update tabloom.users set company_groups = '{}', company_at = null`)
  db = (await ok<Database>('POST', '/api/databases', target)).id
  await ok('POST', url('tables'), { name: '客戶', fields: [{ name: '名稱', kind: 'text' }, { name: '等級', kind: 'text' }] })
  await ok('POST', url('tables'), { name: '薪資', fields: [{ name: '名稱', kind: 'text' }] })
  for (const [名稱, 等級] of [['甲', '一般'], ['乙', '重要']]) await ok('POST', url('tables', '客戶', 'rows'), { values: { 名稱, 等級 } })
})
afterAll(async () => { await ok('DELETE', `/api/databases/${db}`); await pool.query(`drop schema ${SCHEMA} cascade`); await app.close(); await pool.end() })

test('分享給群組：裡面的人馬上看得到，離開群組就看不到，也不留下任何帳號', async () => {
  const sales = await group('業務部', 'amy')
  expect(await seen(amy)).toBeNull()
  const share = await shareTo(sales, 'view', ['薪資'])
  expect(await seen(amy)).toEqual(['客戶'])
  expect(await seen(ben)).toBeNull()
  expect((await write(amy)).status).toBe(403)
  expect((await send('GET', url('members'), undefined, amy)).status).toBe(403)

  // 之後加進群組的人不必再邀請；整個群組只有一個帳號。
  await ok('POST', `/api/groups/${sales}/people`, { emails: ['ben@example.com'] })
  expect(await seen(ben)).toEqual(['客戶'])
  expect(await roles()).toHaveLength(1)
  expect((await members()).members.map((m) => m.email)).toEqual(['owner@example.com'])
  // 要改群組時該找誰，只告訴管理資料庫的人。
  expect((await members()).admins).toEqual(['owner@example.com'])
  // 哪些資料庫分享給它，也只有系統管理員看得到。
  const listed = async (who?: string) => (await ok('GET', '/api/groups', undefined, who)).groups[0].databases.length
  expect([await listed(), await listed(amy)]).toEqual([1, 0])
  // 改名只換名稱：成員、分享與藏起來的表都不變。
  await group('財務部')
  expect((await send('PATCH', `/api/groups/${sales}`, { name: '財務部' })).status).toBe(409)
  expect((await send('PATCH', `/api/groups/${sales}`, { name: '  ' })).status).toBe(400)
  expect((await send('PATCH', '/api/groups/999999', { name: '不存在' })).status).toBe(404)
  await ok('PATCH', `/api/groups/${sales}`, { name: '業務一部' })
  expect((await members()).groups).toMatchObject([{ id: share, name: '業務一部', limits: [{ table: '薪資', hidden: true, active: true }] }])
  expect(await seen(amy)).toEqual(['客戶'])
  await ok('PATCH', `/api/groups/${sales}`, { name: '業務部' })
  expect((await send('GET', url('members'), undefined, amy)).body.admins).toBeUndefined()
  expect((await members()).groups).toMatchObject([{ name: '業務部', access: 'view', people: [{ email: 'amy@example.com' }, { email: 'ben@example.com' }], removed: [], limits: [{ table: '薪資', hidden: true, active: true }] }])

  await ok('PATCH', url('groups', share), { access: 'edit' })
  expect((await write(amy)).status).toBe(200)
  expect(await seen(amy)).toEqual(['客戶'])

  await ok('DELETE', `/api/groups/${sales}/people/${ids.amy}`)
  expect((await write(amy)).status).toBe(404)
  expect(await seen(amy)).toBeNull()
  expect((await write(ben)).status).toBe(200)
  await ok('DELETE', url('groups', share))
  expect((await write(ben)).status).toBe(404)
  expect(await seen(ben)).toBeNull()
  expect(await roles()).toEqual([])
})

test('群組的限制：看得到哪幾筆、哪幾欄都由資料庫擋下，改名與新增表格時也跟著', async () => {
  const share = await shareTo(await group('業務部', 'amy'), 'edit'), who = `group:${share}`
  const filters = [{ field: '等級', op: 'is', value: '一般' }]
  expect(await ok('POST', url('members', who, 'limits', '客戶', 'preview'), { match: 'all', filters })).toEqual({ total: 2, visible: 1 })
  await ok('PUT', url('members', who, 'limits', '客戶'), { match: 'all', filters })
  await ok('PUT', url('members', who, 'limits', '薪資'), { match: 'all', filters: [], hidden: true })
  expect(await names(amy)).toEqual(['甲'])
  expect(await seen(amy)).toEqual(['客戶'])
  // 整個群組看到的一樣，不能用本人來判斷。
  expect((await send('PUT', url('members', who, 'limits', '客戶'), { match: 'all', filters: [{ field: '名稱', op: 'isMe' }] })).status).toBe(400)

  await ok('PATCH', url('tables', '客戶', 'fields', '等級'), { name: '分級' })
  await ok('PATCH', url('tables', '薪資'), { name: '薪水' })
  expect(await names(amy)).toEqual(['甲'])
  expect(await seen(amy)).toEqual(['客戶'])
  await ok('POST', url('tables'), { name: '新表' })
  await ok('POST', url('tables'), { name: '密表', hiddenFrom: [who] })
  expect((await seen(amy))!.toSorted()).toEqual(['客戶', '新表'].toSorted())
  // 用到的欄位不能直接刪掉，否則限制會跟著消失。
  expect((await send('DELETE', url('tables', '客戶', 'fields', '分級'))).status).toBe(409)
  await ok('PUT', url('members', who, 'limits', '客戶'), { match: 'all', filters: [], columns: { 分級: 'hide' } })
  const { rows: [role] } = await pool.query('select username from tabloom.shares where id = $1', [share])
  const can = (column: string) => pool.query('select has_column_privilege($1::name, $2::regclass, $3, $4) as ok', [role.username, `${SCHEMA}."客戶"`, column, 'select']).then((r) => r.rows[0].ok)
  expect([await can('名稱'), await can('分級')]).toEqual([true, false])
})

test('個別設定的優先，而且從群組改成個別設定時不會看到更多', async () => {
  const sales = await group('業務部', 'amy', 'ben')
  await shareTo(sales, 'view', ['薪資'])
  const { restored } = await ok('POST', url('members'), { email: 'amy@example.com', access: 'edit' })
  expect(restored).toEqual(['薪資'])
  expect(await seen(amy)).toEqual(['客戶'])
  expect((await write(amy)).status).toBe(200)
  expect((await write(ben)).status).toBe(403)
  const { members: people, groups } = await members()
  expect(people.find((m) => m.email === 'amy@example.com')).toMatchObject({ access: 'edit', group: '業務部', until: null })
  expect(groups[0]!.people).toEqual([{ id: ids.ben, email: 'ben@example.com' }])
  // 離開群組不影響個別設定的人。
  await ok('DELETE', `/api/groups/${sales}/people/${ids.amy}`)
  expect(await seen(amy)).toEqual(['客戶'])
  expect((await send('POST', url('members', ids.amy!, 'follow'))).status).toBe(409)
  await ok('POST', `/api/groups/${sales}/people`, { emails: ['amy@example.com'] })
  await ok('POST', url('members', ids.amy!, 'follow'))
  expect((await write(amy)).status).toBe(403)
  expect(await seen(amy)).toEqual(['客戶'])
  expect(await roles()).toHaveLength(1)
})

test('移除過的人不會因為在群組裡又進來，要管理者同意', async () => {
  await ok('POST', url('members'), { email: 'amy@example.com', access: 'view' })
  await ok('DELETE', url('members', ids.amy!))
  await shareTo(await group('業務部', 'amy', 'ben'), 'view')
  expect(await seen(amy)).toBeNull()
  expect((await members()).groups[0]).toMatchObject({ people: [{ email: 'ben@example.com' }], removed: [{ id: ids.amy, email: 'amy@example.com' }] })
  await ok('POST', url('members', ids.amy!, 'follow'))
  expect(await seen(amy)).toHaveLength(2)
  // 自己離開也一樣；移除群組裡的某一個人也擋得住。
  await ok('DELETE', `/api/databases/${db}`, undefined, amy)
  expect(await seen(amy)).toBeNull()
  await ok('DELETE', url('members', ids.ben!))
  expect(await seen(ben)).toBeNull()
  expect((await members()).groups[0]!.people).toEqual([])
})

test('可以改的群組也能建立新表：誰建立就由誰負責，看不到的照樣看不到', async () => {
  const sales = await group('業務部', 'amy', 'ben'), share = await shareTo(sales, 'edit', ['薪資'])
  const make = (who: string, name: string, linkTable = '客戶') => send('POST', url('tables'), { name, fields: [{ name: '名稱', kind: 'text' }, { name: '對象', kind: 'link', linkTable }] }, who)
  const alters = async (who: string) => (await ok<DatabaseContents>('GET', url('tables'), undefined, who)).tables.filter((t) => t.can.alter).map((t) => t.name).toSorted()
  const keeper = async (name: string) => (await pool.query('select u.email from tabloom.managers x join tabloom.users u on u.id = x.user_id where x.database_id = $1 and x.table_name = $2', [db, name])).rows[0]?.email
  const addField = (who: string, name: string) => send('POST', url('tables', name, 'fields'), { name: '備註', kind: 'text' }, who)
  expect((await ok('GET', url('tables'), undefined, amy)).canCreateTables).toBe(true)
  expect((await make(amy, '拜訪')).status).toBe(200)
  // 同一個群組共用一個資料庫帳號，仍然分得出是誰建立的；別人能填，不能調整。
  expect([await keeper('拜訪'), await alters(amy), await alters(ben)]).toEqual(['amy@example.com', ['拜訪'], []])
  expect((await addField(ben, '拜訪')).status).toBe(403)
  expect((await addField(amy, '客戶')).status).toBe(403)
  expect((await send('POST', url('tables', '拜訪', 'rows'), { values: { 名稱: '第一次' } }, ben)).status).toBe(200)
  // 藏起來的表：不能連過去，也不會說出來。
  const hidden = await make(amy, '偷看', '薪資')
  expect(hidden.status).toBe(404)
  expect((await make(amy, '偷看', '沒有的')).body.error).toBe(hidden.body.error.replace('薪資', '沒有的'))
  expect((await send('POST', url('tables'), { name: '別的', hiddenFrom: [`group:${share}`] }, amy)).status).toBe(403)
  // 群組的帳號在資料庫裡還是不能建立東西。
  const { rows: [role] } = await pool.query(`select has_schema_privilege(username::name, $2, 'create') as make, (select count(*)::int from pg_class c join pg_roles r on r.oid = c.relowner where r.rolname = username) as owns from tabloom.shares where id = $1`, [share, SCHEMA])
  expect(role).toEqual({ make: false, owns: 0 })

  // 管理者限制整個群組看那張表時，建立的人也一樣，改由管理者負責。
  await ok('PUT', url('members', `group:${share}`, 'limits', '拜訪'), { match: 'all', filters: [{ field: '名稱', op: 'is', value: '第二次' }] })
  expect([await keeper('拜訪'), await alters(amy)]).toEqual([undefined, []])
  expect((await ok('POST', url('tables', '拜訪', 'query'), all, amy)).total).toBe(0)

  // 改成個別邀請，自己的表還是自己負責；離開後改由管理者負責，表格還在。
  expect((await make(ben, '合約')).status).toBe(200)
  await ok('POST', url('members'), { email: 'ben@example.com', access: 'edit' })
  expect([await alters(ben), await seen(ben)]).toEqual([['合約'], expect.not.arrayContaining(['薪資'])])
  await ok('DELETE', url('members', ids.ben!))
  expect(await keeper('合約')).toBeUndefined()
  expect(await alters(owner)).toContain('合約')

  // 群組改成只能看：不能再建立，以前建立的改由管理者負責，再改回來也一樣。
  expect((await make(amy, '活動')).status).toBe(200)
  await ok('PATCH', url('groups', share), { access: 'view' })
  expect([await keeper('活動'), (await make(amy, '不行')).status]).toEqual([undefined, 403])
  await ok('PATCH', url('groups', share), { access: 'edit' })
  expect(await alters(amy)).toEqual([])
})

test('換到只能看、或看不到那張表的群組時，以前建立的表改由管理者負責', async () => {
  const [a, b] = [await group('全公司', 'amy'), await group('業務部', 'amy')]
  const edit = await shareTo(b, 'edit')
  for (const name of ['拜訪', '合約']) await ok('POST', url('tables'), { name, fields: [{ name: '名稱', kind: 'text' }] }, amy)
  await shareTo(a, 'edit', ['拜訪', '薪資'])
  await ok('DELETE', url('groups', edit))
  const tables = (await ok<DatabaseContents>('GET', url('tables'), undefined, amy)).tables
  expect(tables.map((t) => [t.name, t.can.alter]).toSorted()).toEqual([['合約', true], ['客戶', false]].toSorted())
  expect((await pool.query('select table_name from tabloom.managers where database_id = $1', [db])).rows).toEqual([{ table_name: '合約' }])
})

test('更新後，以前的「可以改，也能建立新表」併進「可以改」，負責的表不變', async () => {
  await ok('POST', url('members'), { email: 'ben@example.com', access: 'edit' })
  await ok('POST', url('tables'), { name: '拜訪', fields: [{ name: '名稱', kind: 'text' }] }, ben)
  await pool.query(`alter table tabloom.members drop constraint members_access_check, add constraint members_access_check check (access in ('view', 'edit', 'create'));
    update tabloom.members set access = 'create' where access = 'edit'`)
  // 再啟動一次就會轉換；轉過的再啟動也沒關係。
  for (let i = 0; i < 2; i++) await (await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })).app.close()
  expect((await members()).members.find((m) => m.email === 'ben@example.com')!.access).toBe('edit')
  expect((await ok<DatabaseContents>('GET', url('tables'), undefined, ben)).tables.find((t) => t.name === '拜訪')!.can.alter).toBe(true)
  expect((await send('POST', url('members'), { email: 'amy@example.com', access: 'create' })).status).toBe(400)
})

test('在好幾個群組裡時照比較嚴的那一個，它停止分享後改照另一個，自己的金鑰還在', async () => {
  const [a, b] = [await group('外包組', 'amy'), await group('業務部', 'amy')]
  const strict = await shareTo(a, 'view', ['薪資'])
  await shareTo(b, 'edit')
  // 擋下優先：只能看、看不到薪資的那一組。
  expect(await seen(amy)).toEqual(['客戶'])
  expect((await write(amy)).status).toBe(403)
  const { token } = await ok('POST', url('my-keys'), { name: '助理', tables: ['客戶'], write: false, create: false, days: 30 }, amy)
  const ask = async () => (await app.inject({ url: '/api/v1/tables', headers: { host: 'localhost:3000', authorization: `Bearer ${token}` } })).statusCode
  expect(await ask()).toBe(200)
  await ok('DELETE', url('groups', strict))
  expect(await seen(amy)).toHaveLength(2)
  expect((await write(amy)).status).toBe(200)
  expect(await ask()).toBe(200)
  await ok('DELETE', `/api/groups/${b}`)
  expect(await seen(amy)).toBeNull()
  expect(await ask()).toBe(401)
})

test('就算名單還沒整理，離開群組的人下一個請求就進不來', async () => {
  const sales = await group('業務部', 'amy')
  await shareTo(sales, 'edit')
  expect(await seen(amy)).toHaveLength(2)
  await pool.query('delete from tabloom.group_members where group_id = $1', [sales])
  expect((await write(amy)).status).toBe(404)
})

test('跟著公司帳號的群組：換部門後跟著換，太久沒登入就不算', async () => {
  const login = (name: string, groups?: string[]) => auth.loginWith({ issuer: 'https://sso.example.com', subject: name, email: `${name}@example.com`, ...(groups && { groups }) })
  await login('amy', ['/業務部', '/專案甲'])
  await login('ben', ['/研發部'])
  const { company } = await ok<PeopleGroups>('GET', '/api/groups')
  expect(company).toEqual([{ value: '/專案甲', size: 1 }, { value: '/業務部', size: 1 }, { value: '/研發部', size: 1 }].toSorted((x, y) => (x.value < y.value ? -1 : 1)))
  expect((await ok<PeopleGroups>('GET', '/api/groups', undefined, amy)).company).toEqual([])
  const { id } = await ok('POST', '/api/groups', { name: '業務部', claim: '/業務部' })
  expect((await send('POST', '/api/groups', { name: '業務部二', claim: '/業務部' })).status).toBe(409)
  expect((await send('POST', `/api/groups/${id}/people`, { emails: ['ben@example.com'] })).status).toBe(409)
  await shareTo(id, 'view')
  expect([await seen(amy), await seen(ben)]).toEqual([['客戶', '薪資'], null])
  await login('ben', ['/業務部'])
  await login('amy', [])
  expect([await seen(amy), await seen(ben)]).toEqual([null, ['客戶', '薪資']])
  // 沒有設定要讀部門時，登入不會動到原本的。
  await login('ben')
  expect(await seen(ben)).toHaveLength(2)
  await pool.query(`update tabloom.users set company_at = now() - interval '15 days'`)
  expect((await write(ben)).status).toBe(404)
})

test('有期限的邀請：到期馬上進不來，在群組裡的改照群組，但不會看到更多', async () => {
  expect((await send('POST', url('members'), { email: 'amy@example.com', access: 'edit', until: later(-1) })).status).toBe(400)
  await ok('POST', url('members'), { email: 'amy@example.com', access: 'edit', until: later(14) })
  expect((await ok<Database[]>('GET', '/api/databases', undefined, amy)).find((d) => d.id === db)!.until).toBeTruthy()
  // 只改權限時期限照舊。
  await ok('PATCH', url('members', ids.amy!), { access: 'view' })
  expect((await members()).members.find((m) => m.userId === ids.amy)!.until).toBeTruthy()
  const expire = () => pool.query(`update tabloom.members set until = now() - interval '1 second' where user_id = $1`, [ids.amy])
  await expire()
  expect((await send('GET', url('tables'), undefined, amy)).status).toBe(404)
  await shareTo(await group('業務部', 'amy'), 'view')
  expect(await seen(amy)).toHaveLength(2)
  expect((await roles()).filter((r) => r.includes('amy'))).toEqual([])

  await ok('POST', url('members'), { email: 'amy@example.com', access: 'edit', until: later(1), hidden: ['薪資'] })
  await expire()
  expect(await seen(amy)).toBeNull()
  expect((await members()).groups[0]!.removed).toMatchObject([{ email: 'amy@example.com' }])
})

test('自己申請：管理者看得到，同意後就能用，不同意時看得到原因', async () => {
  const mine = (who: string) => ok<MyRequest>('GET', url('requests', 'mine'), undefined, who)
  expect(await mine(amy)).toEqual({ state: 'none', reply: '' })
  expect((await send('GET', '/api/databases/999999/requests/mine', undefined, amy)).status).toBe(404)
  expect((await send('POST', '/api/databases/999999/requests', { access: 'view', note: '' }, amy)).status).toBe(404)
  await ok('POST', url('requests'), { access: 'view', note: '不用了' }, amy)
  await ok('DELETE', url('requests', 'mine'), undefined, amy)
  expect((await send('DELETE', url('requests', 'mine'), undefined, amy)).status).toBe(404)
  expect(await ok('GET', url('requests'))).toEqual([])
  await ok('POST', url('requests'), { access: 'view', note: '第一次' }, amy)
  await ok('POST', url('requests'), { access: 'edit', note: '要更新客戶電話' }, amy)
  expect(await mine(amy)).toEqual({ state: 'waiting', reply: '' })
  expect(await seen(amy)).toBeNull()
  const asking = async () => (await ok<Database[]>('GET', '/api/databases')).find((d) => d.id === db)!.asking
  expect(await asking()).toBe(1)
  const [first, ...rest] = await ok<AccessRequest[]>('GET', url('requests'))
  expect([first, rest]).toMatchObject([{ email: 'amy@example.com', access: 'edit', note: '要更新客戶電話', has: null }, []])
  // 自己不能同意自己的。
  expect((await send('POST', url('requests', first!.id, 'approve'), { access: 'edit' }, amy)).status).toBe(404)
  await ok('POST', url('requests', first!.id, 'refuse'), { reply: '請找小王更新' })
  expect(await mine(amy)).toEqual({ state: 'refused', reply: '請找小王更新' })
  expect((await send('POST', url('requests', first!.id, 'approve'), { access: 'edit' })).status).toBe(404)

  await ok('POST', url('requests'), { access: 'edit', note: '' }, amy)
  const [again] = await ok<AccessRequest[]>('GET', url('requests'))
  // 可以給得比申請的少，也能先藏起某些表格。
  await ok('POST', url('requests', again!.id, 'approve'), { access: 'view', hidden: ['薪資'], until: later(7) })
  expect(await seen(amy)).toEqual(['客戶'])
  expect(await mine(amy)).toEqual({ state: 'member', reply: '' })
  expect(await asking()).toBe(0)

  // 只能看的人申請修改，原本的限制還在。
  expect((await send('POST', url('requests'), { access: 'view', note: '' }, amy)).status).toBe(409)
  await ok('POST', url('requests'), { access: 'edit', note: '' }, amy)
  const [edit] = await ok<AccessRequest[]>('GET', url('requests'))
  expect(edit).toMatchObject({ access: 'edit', has: 'view' })
  await ok('POST', url('requests', edit!.id, 'approve'), { access: 'edit' })
  expect((await write(amy)).status).toBe(200)
  expect(await seen(amy)).toEqual(['客戶'])
  expect((await send('POST', url('requests'), { access: 'edit', note: '' }, amy)).status).toBe(409)
})

test('等回覆的時候因為群組看得到了，就不用再決定', async () => {
  await ok('POST', url('requests'), { access: 'view', note: '' }, amy)
  await shareTo(await group('業務部', 'amy'), 'view')
  expect(await ok('GET', url('requests'))).toEqual([])
  expect(await ok<MyRequest>('GET', url('requests', 'mine'), undefined, amy)).toEqual({ state: 'member', reply: '' })
})

test('分享失敗時什麼都不留下；同一個群組不能分享兩次', async () => {
  const sales = await group('業務部', 'amy')
  expect((await send('POST', url('groups'), { group: sales, access: 'view', hidden: ['沒有這張'] })).status).toBe(404)
  expect([await roles(), (await members()).groups, await seen(amy)]).toEqual([[], [], null])
  const both = await Promise.all([1, 2].map(() => send('POST', url('groups'), { group: sales, access: 'view' })))
  expect(both.map((r) => r.status).toSorted()).toEqual([200, 409])
  expect(await roles()).toHaveLength(1)
})

test('離開群組的人再個別加回來時，沿用群組當時的限制，管理者也看得到', async () => {
  const hidden = ['薪資'], id = await group('業務部', 'amy', 'ben'), share = await shareTo(id, 'view', hidden)
  const again = (who: string) => ok('POST', url('members'), { email: `${who}@example.com`, access: 'view' })
  // 管理者移除。
  await ok('DELETE', url('members', ids.amy!))
  expect((await again('amy')).restored).toEqual(hidden)
  expect(await seen(amy)).toEqual(['客戶'])
  // 自己離開，再申請。
  await ok('DELETE', `/api/databases/${db}`, undefined, ben)
  await ok('POST', url('requests'), { access: 'view', note: '' }, ben)
  const [r] = await ok<AccessRequest[]>('GET', url('requests'))
  expect((await ok('POST', url('requests', r!.id, 'approve'), { access: 'view' })).restored).toEqual(hidden)
  expect(await seen(ben)).toEqual(['客戶'])
  // 移出群組；名單還沒整理時也一樣。
  await ok('POST', url('members', ids.amy!, 'follow'), {}); await ok('POST', url('members', ids.ben!, 'follow'), {})
  await ok('DELETE', `/api/groups/${id}/people/${ids.amy}`)
  await pool.query('delete from tabloom.group_members where user_id = $1', [ids.ben])
  for (const who of ['amy', 'ben']) expect((await again(who)).restored).toEqual(hidden)
  expect([await seen(amy), await seen(ben)]).toEqual([['客戶'], ['客戶']])
  // 停止分享。
  for (const who of ['amy', 'ben']) await ok('DELETE', url('members', ids[who]!))
  await pool.query('delete from tabloom.blocked; delete from tabloom.past_limits'); await ok('POST', `/api/groups/${id}/people`, { emails: ['amy@example.com'] })
  expect(await seen(amy)).toEqual(['客戶'])
  await ok('DELETE', url('groups', share))
  expect((await again('amy')).restored).toEqual(hidden)
  expect(await seen(amy)).toEqual(['客戶'])
})

test('只看得到部分資料的群組：離開後加回來是同樣的條件；再分享給同一個群組也沿用', async () => {
  const id = await group('業務部', 'amy'), share = await shareTo(id, 'view')
  const limit = { match: 'all', filters: [{ field: '等級', op: 'is', value: '一般' }], columns: {} }
  await ok('PUT', url('members', `group:${share}`, 'limits', '客戶'), limit)
  expect(await names(amy)).toEqual(['甲'])
  await ok('DELETE', url('members', ids.amy!))
  await ok('POST', url('members'), { email: 'amy@example.com', access: 'view' })
  expect(await names(amy)).toEqual(['甲'])
  expect(await seen(amy)).toEqual(['客戶', '薪資'])
  await ok('POST', url('members', ids.amy!, 'follow'), {})
  await ok('DELETE', url('groups', share))
  expect(await ok('POST', url('groups'), { group: id, access: 'view', hidden: ['薪資'] })).toMatchObject({ restored: ['客戶'] })
  expect([await names(amy), await seen(amy)]).toEqual([['甲'], ['客戶']])
})

test('管理者看得到誰照另一個群組的設定；只能看的邀請到期後，不會因為群組變成可以改', async () => {
  const a = await shareTo(await group('甲部', 'amy'), 'view'), b = await shareTo(await group('乙部', 'amy'), 'view')
  await ok('PUT', url('members', `group:${a}`, 'limits', '薪資'), { match: 'all', filters: [], hidden: true })
  const find = async (id: string) => (await members()).groups.find((g) => g.id === id)!
  // 甲部看不到薪資，比較嚴，所以照甲部。
  expect(await find(a)).toMatchObject({ people: [{ email: 'amy@example.com' }], elsewhere: [] })
  expect(await find(b)).toMatchObject({ people: [], elsewhere: [{ email: 'amy@example.com', group: '甲部' }] })
  await shareTo(await group('丙部', 'ben'), 'edit')
  await ok('POST', url('members'), { email: 'ben@example.com', access: 'view', until: later(1) })
  await pool.query(`update tabloom.members set until = now() - interval '1 second' where user_id = $1`, [ids.ben])
  expect([await seen(ben), (await write(ben)).status]).toEqual([null, 404])
})

test('交給群組裡的人管理：對方能管理，自己變成個別的可以改，群組其他人不受影響', async () => {
  await shareTo(await group('業務部', 'owner', 'amy', 'ben'), 'view', ['薪資'])
  await ok('PUT', url('owner'), { user: ids.amy })
  expect(await seen(amy)).toEqual(['客戶', '薪資'])
  expect(await seen(ben)).toEqual(['客戶'])
  expect((await write(owner)).status).toBe(200)
  const list = await ok<Members>('GET', url('members'), undefined, amy)
  expect(list.members.map((m) => [m.email.split('@')[0], m.owner, m.access])).toEqual([['amy', true, null], ['owner', false, 'edit']])
  expect(list.groups[0]!.people.map((p) => p.email)).toEqual(['ben@example.com'])
  await ok('PUT', url('owner'), { user: ids.owner }, amy)
})

test('群組裡的人改之前要先問：選整個群組，或以前選的人改成透過群組使用，都擋得住；群組裡的人同意只算他自己，不會放行整個群組', async () => {
  const dan = `dan${Date.now()}`
  const danCookie = await signUp(dan)
  for (const u of await ok('GET', '/api/users')) ids[u.email.split('@')[0]] = u.id
  const sales = await group('業務部', 'amy', dan), team = `team:${sales}`
  await shareTo(sales, 'edit')
  await ok('POST', url('members'), { email: 'ben@example.com', access: 'edit' })
  const gate = (config: object) => ok('PUT', url('tables', '客戶', 'gate'), { fields: ['等級'], add: false, del: false, only: null, people: [], ...config })
  const { rows: [{ id: row }] } = await ok('POST', url('tables', '客戶', 'query'), all)
  const set = async (who: string, 等級: string) => (await ok('POST', url('tables', '客戶', 'changes'), { update: [{ id: row, values: { 等級 } }] }, who)).proposed as number | undefined
  const value = async () => (await pool.query(`select "等級" from ${SCHEMA}."客戶" where id = $1`, [row])).rows[0].等級
  const direct = async () => {
    const { rows: [s] } = await pool.query('select username from tabloom.shares where group_id = $1', [sales])
    const c = await pool.connect()
    try { await c.query(`begin; set session authorization "${s.username}"`); return await c.query(`update ${SCHEMA}."客戶" set "等級" = 'direct' where id = $1`, [row]).then(() => 'ok', (e) => e.code) } finally { await c.query('rollback; reset session authorization'); c.release() }
  }
  // 每個人都要問：群組裡的 amy 是代理人，能按同意，但共用的帳號照樣擋。
  await gate({ people: [ids.amy] })
  expect(await set(amy, 'a1')).toBe(1)
  expect(await direct()).not.toBe('ok')
  expect((await ok<DatabaseContents>('GET', url('tables'), undefined, amy)).tables.find((t) => t.name === '客戶')!.gate).toMatchObject({ holds: true, approve: true, who: ['owner@example.com', 'amy@example.com'] })
  const waiting = async () => (await ok('GET', url('proposals'))).list.filter((p: any) => p.state === 'waiting')
  const decide = (p: any, yes: boolean, who = owner) => send('POST', url('proposals', 'decide'), { items: [{ id: p.id, version: p.version }], ok: yes, reason: '測試' }, who)
  const [p] = await waiting()
  expect((await decide(p, true, danCookie)).status).toBe(404)
  expect((await decide(p, true, amy)).body).toEqual({ done: 1, left: [] })
  expect([await value(), await direct()]).toEqual(['a1', 'TB001'])
  // 只有整個群組要問：個別邀請的人直接生效；之後才加入群組的人也要問。
  await gate({ only: [team], people: [ids.ben] })
  const setup = await ok('GET', url('tables', '客戶', 'gate'))
  expect(setup.members.map((m: any) => m.id)).toEqual([ids.owner, team, ids.amy, ids.ben, ids[dan]])
  expect(setup.members[1]).toMatchObject({ email: '群組「業務部」的每個人', always: false, why: expect.stringContaining('選裡面的人') })
  expect(await set(ben, 'b1')).toBeUndefined()
  expect(await set(danCookie, 'd1')).toBe(1)
  expect(await direct()).toBe('TB001')
  expect(await value()).toBe('b1')
  await gate({ only: [team] })
  expect(await set(ben, 'b2')).toBeUndefined()
  // 個別邀請的人後來也加入群組，一樣要問；離開就不用了。
  await ok('POST', `/api/groups/${sales}/people`, { emails: ['ben@example.com'] })
  expect(await set(ben, 'b3')).toBe(1)
  await ok('DELETE', `/api/groups/${sales}/people/${ids.ben}`)
  expect(await set(ben, 'b4')).toBeUndefined()
  // 以前選了 dan 一個人：他透過群組使用，所以整個群組都要問，設定畫面也看得出來。
  await gate({ only: [ids[dan]] })
  expect((await ok('GET', url('tables', '客戶', 'gate'))).config.only).toEqual([team])
  expect([await set(amy, 'a2'), await set(danCookie, 'd2'), await direct()]).toEqual([1, 1, 'TB001'])
  // 先個別設定、選好，之後才改成跟著群組。
  await ok('PATCH', url('members', ids.amy!), { access: 'edit' })
  await gate({ only: [ids.amy] })
  expect([await set(amy, 'a3'), await set(danCookie, 'd3'), await direct()]).toEqual([1, undefined, 'ok'])
  await ok('POST', url('members', ids.amy!, 'follow'))
  expect([await set(amy, 'a4'), await set(danCookie, 'd4'), await direct()]).toEqual([1, 1, 'TB001'])
  // 停用時不能把等著的修改寫進去，也不會當成已經處理。
  await set(amy, 'a5')
  const now = await value(), last = (await waiting()).find((w: any) => w.by === 'amy@example.com')
  await pool.query(`update tabloom.databases set state = 'readonly' where id = $1`, [db])
  expect((await decide(last, true)).status).toBe(409)
  expect(await value()).toBe(now)
  await pool.query(`update tabloom.databases set state = 'active' where id = $1`, [db])
  expect((await waiting()).some((w: any) => w.id === last.id)).toBe(true)
  expect((await decide(last, true)).body).toEqual({ done: 1, left: [] })
})
