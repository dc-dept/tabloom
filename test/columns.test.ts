import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import type { AccessKey, DatabaseContents, Member, Row, RowPage, Table } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'
import { timeless } from './timeless.ts'

// 每位同事、每把共用金鑰看得到哪幾欄。看不到與遮住的原文，從任何地方都不能拿到，直接連資料庫也不行。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_columns'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const target = { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password }

let app: Awaited<ReturnType<typeof createApp>>['app']
let db: string
const cookie: Record<string, string> = {}, ids: Record<string, string> = {}, at: Record<string, string> = {}
const url = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
async function send(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, payload?: object, who = 'cowner') {
  const res = await app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', cookie: cookie[who]! } })
  return { status: res.statusCode, text: res.body }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, text } = await send(...args)
  expect([status, status === 200 ? '' : text], `${args[0]} ${decodeURIComponent(args[1])}`).toEqual([200, ''])
  return JSON.parse(text)
}
const refused = async (...args: Parameters<typeof send>) => {
  const { status, text } = await send(...args)
  expect(status, text).toBeGreaterThanOrEqual(400)
  expect(status, text).toBeLessThan(500)
  return JSON.parse(text).error as string
}
const add = async (name: string, values: object, who?: string) => (await ok<Row>('POST', url('tables', name, 'rows'), { values }, who)).id!
const everything = { match: 'all', filters: [], sorts: [], search: '', limit: 100, offset: 0 }
const query = (name: string, q: object = {}, who = 'cview') => ok<RowPage>('POST', url('tables', name, 'query'), { ...everything, ...q }, who)
const seen = async (name: string, who = 'cview') => (await ok<DatabaseContents>('GET', url('tables'), undefined, who)).tables.find((t) => t.name === name)!
const names = (t: Table) => t.fields.map((f) => f.name)
const limit = (who: string, name: string, body: object) => ok('PUT', url('members', ids[who]!, 'limits', name), { match: 'all', filters: [], ...body })
const limitsOf = async (who: string) => (await ok<{ members: Member[] }>('GET', url('members'))).members.find((m) => m.userId === ids[who])!.limits
const SECRET = /0912345678|345|7777|93324|機密/

/** 用對方的角色直接連資料庫。 */
async function direct(role: string, sql: string) {
  const c = await pool.connect()
  try {
    await c.query(`begin; grant "${role}" to current_user with inherit false, set true; set local role "${role}"`)
    return (await c.query(sql)).rows
  } catch (e) {
    return (e as { code: string }).code
  } finally {
    await c.query('rollback'); c.release()
  }
}
const roleOf = async (who: string) => (await pool.query('select username from tabloom.members where user_id = $1', [ids[who]])).rows[0].username as string
const T = `${SCHEMA}."員工"`

const drop = async () => {
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
  for (const { rolname } of (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(cview|cedit|cmake|key)_'`)).rows) await dropRole(pool, rolname).catch(() => {})
}
beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  await drop()
  await pool.query(`create schema ${SCHEMA}`)
  const created = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  app = created.app
  for (const who of ['cowner', 'cview', 'cedit', 'cmake']) cookie[who] = `tabloom_session=${(await created.auth.acceptInvite(await created.auth.invite(`${who}@example.com`, who === 'cowner'), 'correct horse battery')).token}`
  db = (await ok('POST', '/api/databases', target)).id
  for (const [who, access] of [['cview', 'view'], ['cedit', 'edit'], ['cmake', 'edit']] as const) await ok('POST', url('members'), { email: `${who}@example.com`, access })
  for (const m of (await ok('GET', url('members'))).members) ids[m.email.split('@')[0]] = m.userId
  await ok('POST', url('tables'), { name: '員工', fields: [{ name: '名稱', kind: 'text' }, { name: '部門', kind: 'select', options: ['業務', '研發'] }, { name: '手機', kind: 'text' }, { name: '薪資', kind: 'number' }, { name: '評語', kind: 'longtext' }] })
  await ok('PUT', url('tables', '員工', 'formulas'), { name: '年薪', formula: { first: '薪資', steps: [{ op: '*', number: '12' }] } })
  at.A = await add('員工', { 名稱: '王小明', 部門: '業務', 手機: '0912345678', 薪資: '7777', 評語: '機密一' })
  at.B = await add('員工', { 名稱: '李大華', 部門: '研發', 手機: '0922000111', 薪資: '8888', 評語: '機密二' })
  await ok('POST', url('tables'), { name: '假單', fields: [{ name: '事由', kind: 'text' }, { name: '誰', kind: 'link', linkTable: '員工' }, { name: '代理', kind: 'links', linkTable: '員工' }] })
  await ok('PUT', url('tables', '假單', 'fields', '誰', 'lookups'), { fields: ['手機', '部門', '薪資'] })
  at.L = await add('假單', { 事由: '特休', 誰: at.A, 代理: at.B })
  await ok('PUT', url('tables', '員工', 'rollups'), { name: '請假', rollup: { table: '假單', link: '誰' } })
  await ok('POST', url('tables', '員工', 'changes'), { update: [{ id: at.A, values: { 手機: '0912345600', 薪資: '7000' } }] })
  await ok('POST', url('tables', '員工', 'changes'), { update: [{ id: at.A, values: { 手機: '0912345678', 薪資: '7777' } }] })
  await ok('POST', url('tables', '員工', 'views'), { name: '共用', config: { match: 'all', filters: [{ field: '薪資', op: 'gt', value: '7777' }], sorts: [{ field: '手機', desc: true }], hidden: ['手機'], group: '部門' } })
  for (const who of ['cview', 'cedit']) await limit(who, '員工', { columns: { 手機: 'mask', 薪資: 'hide', 評語: 'mask' } })
}, 60_000)
afterAll(async () => { await drop(); await app.close(); await pool.end() })

test('看不到的欄位連名稱都沒有，遮住的只看得到一部分', async () => {
  const t = await seen('員工')
  expect(names(t)).not.toEqual(expect.arrayContaining(['薪資']))
  for (const n of ['薪資', '年薪', '手機', '評語']) expect(names(t)).not.toContain(n)
  expect(t.masked).toEqual([{ name: '手機', kind: 'text', after: '部門' }, { name: '評語', kind: 'longtext', after: '手機' }])
  expect(t).toMatchObject({ partial: true, restorable: false, labelField: '名稱' })
  expect(t.limit).toBeUndefined()
  expect(JSON.stringify(t)).not.toMatch(/薪資|年薪|7777/)
  expect(t.views[0]!.config).toMatchObject({ filters: [], sorts: [], hidden: ['手機'], group: '部門' })
  const { rows } = await query('員工')
  expect(rows[0]!.values).toMatchObject({ 名稱: '王小明', 手機: '0912-***-678', 評語: '•••', 請假: '1' })
  expect(rows[0]!.values).not.toHaveProperty('薪資')
  // 帶到別張表的也跟著看不到。
  expect(names(await seen('假單'))).toEqual(['id', '事由', '誰', '代理', '部門'])
})

test('遮住與看不到的欄位不能拿來搜尋、篩選、排序、分組、統計與畫圖', async () => {
  for (const search of ['0912345678', '345', '0912', '7777', '機密']) expect((await query('員工', { search })).total, search).toBe(0)
  for (const field of ['手機', '薪資', '年薪', '評語']) {
    await refused('POST', url('tables', '員工', 'query'), { ...everything, filters: [{ field, op: 'notEmpty' }] }, 'cview')
    await refused('POST', url('tables', '員工', 'query'), { ...everything, sorts: [{ field, desc: false }] }, 'cview')
    await refused('POST', url('tables', '員工', 'query'), { ...everything, group: field }, 'cview')
    expect((await query('員工', { totals: { [field]: 'filled' } })).totals).toEqual({})
    await refused('POST', url('tables', '員工', 'chart'), { match: 'all', filters: [], search: '', by: field, chart: {} }, 'cview')
    await refused('POST', url('tables', '員工', 'chart'), { match: 'all', filters: [], search: '', by: '部門', chart: { total: { op: 'max', field } } }, 'cview')
    await refused('POST', url('tables', '員工', 'formulas', 'preview'), { first: field, steps: [{ op: '*', number: '1' }] }, 'cview')
    await refused('POST', url('tables', '員工', 'rules', 'check'), { kind: 'unique', fields: [field] }, 'cedit')
  }
  const { text } = await send('POST', url('ask'), { question: '手機是 0912345678 的員工薪資最高多少', clock: { today: '2026-12-28', timeZone: 'Asia/Taipei' } }, 'cview')
  expect(JSON.parse(text).value ?? null).toBeNull()
  expect((await ok('POST', url('find'), { text: '0912345678' }, 'cview')).tables).toEqual([])
  expect((await ok('POST', url('find'), { text: '王小明' }, 'cview')).tables[0].rows[0].values.手機).toBe('0912-***-678')
  await ok('POST', url('match'), { rows: [['王小明', '0912345678']] }, 'cview')
})

test('下載、修改紀錄、最近刪除也看不到原文', async () => {
  const csv = await send('POST', url('tables', '員工', 'export'), { ...everything, limit: undefined, offset: undefined, fields: ['名稱', '手機', '評語', '部門'], timeZone: 'Asia/Taipei' }, 'cview')
  expect(csv.text.trim().split('\r\n').slice(0, 2)).toEqual(['名稱,手機,評語,部門', '王小明,0912-***-678,•••,業務'])
  await refused('POST', url('tables', '員工', 'export'), { ...everything, limit: undefined, offset: undefined, fields: ['薪資'], timeZone: 'Asia/Taipei' }, 'cview')
  for (const path of [url('tables', '員工', 'history'), url('tables', '員工', 'rows', at.A!, 'history'), url('tables', '員工', 'trash'), url('news'), url('tables', '假單', 'rows', at.L!, 'history')]) {
    const { status, text } = await send('GET', path, undefined, 'cview')
    expect(status, path).toBe(200)
    // 時間的小數（例如 57.345527）會剛好和內容一樣，所以不看。
    expect(timeless(text), path).not.toMatch(SECRET)
    expect(text, path).not.toMatch(/手機|薪資/)
  }
})

test('直接連資料庫也讀不到', async () => {
  const role = await roleOf('cview')
  for (const c of ['手機', '薪資', '年薪', '評語', '*']) expect(await direct(role, `select ${c === '*' ? c : `"${c}"`} from ${T}`), c).toBe('42501')
  expect(await direct(role, `select e from ${T} e`)).toBe('42501')
  expect(await direct(role, `select 1 from ${T} order by "薪資"`)).toBe('42501')
  expect(await direct(role, `select "名稱" from ${T} order by "id"`)).toEqual([{ 名稱: '王小明' }, { 名稱: '李大華' }])
  expect(await direct(role, `select * from pg_stats where schemaname = '${SCHEMA}' and attname in ('手機', '薪資')`)).toEqual([])
  const edit = await roleOf('cedit')
  for (const sql of [`update ${T} set "薪資" = 1`, `delete from ${T}`, `insert into ${T} ("薪資") values (1)`, `update ${T} set "名稱" = "手機"`, `update ${T} set "名稱" = '' returning "薪資"`, `truncate ${T}`]) expect(await direct(edit, sql), sql).toBe('42501')
})

test('可以改的人只能改看得到的欄位，也不能刪除整筆', async () => {
  expect((await seen('員工', 'cedit')).can).toMatchObject({ insert: true, update: true, delete: false })
  const id = await add('員工', { 名稱: '新人' }, 'cedit')
  const done = await ok('POST', url('tables', '員工', 'changes'), { update: [{ id: at.A, values: { 部門: '研發' } }] }, 'cedit')
  expect(done.rows[0].values.手機).toBe('0912-***-678')
  await ok('POST', url('tables', '員工', 'changes'), { update: [{ id: at.A, values: { 部門: '業務' } }] }, 'cedit')
  expect(await refused('POST', url('tables', '員工', 'changes'), { update: [{ id: at.A, values: { 手機: '1' } }] }, 'cedit')).toContain('遮住')
  await refused('POST', url('tables', '員工', 'changes'), { update: [{ id: at.A, values: { 薪資: '1' } }] }, 'cedit')
  await refused('POST', url('tables', '員工', 'changes'), { remove: [id] }, 'cedit')
  await refused('POST', url('tables', '員工', 'merge'), { keep: at.A, remove: [id], values: {} }, 'cedit')
  await ok('POST', url('tables', '員工', 'changes'), { remove: [id] })
  expect((await query('員工', {}, 'cowner')).rows[0]!.values).toMatchObject({ 手機: '0912345678', 薪資: '7777' })
  // 看不到全部的人不能替整張表負責。
  await refused('PUT', url('tables', '員工', 'check'), { every: 30, who: 'cedit@example.com' }, 'cedit')
})

test('改名、換類型、新增欄位之後仍然看不到；新的欄位先不給看', async () => {
  await ok('PATCH', url('tables', '員工', 'fields', '薪資'), { name: '月薪' })
  await ok('PATCH', url('tables', '員工', 'fields', '手機'), { name: '電話' })
  await ok('POST', url('tables', '員工', 'fields'), { name: '獎金', kind: 'number' })
  await ok('PATCH', url('tables', '員工', 'fields', '評語'), { kind: 'text' })
  let t = await seen('員工')
  expect(names(t)).toEqual(['id', '名稱', '部門', '請假'])
  expect(t.masked!.map((m) => m.name)).toEqual(['電話'])
  expect((await limitsOf('cview'))[0]).toMatchObject({ active: true, columns: { 月薪: 'hide', 電話: 'mask', 獎金: 'hide', 評語: 'hide' } })
  // 表格改名、變更權限之後也一樣。
  await ok('PATCH', url('tables', '員工'), { name: '人員' })
  await ok('PATCH', url('members', ids.cview!), { access: 'edit' })
  expect(await direct(await roleOf('cview'), `select "月薪" from ${SCHEMA}."人員"`)).toBe('42501')
  expect((await seen('人員')).can).toMatchObject({ update: true, delete: false })
  await ok('PATCH', url('members', ids.cview!), { access: 'view' })
  expect((await seen('人員')).can).toMatchObject({ insert: false, update: false, delete: false })
  await ok('PATCH', url('tables', '人員'), { name: '員工' })
  await ok('DELETE', url('tables', '員工', 'fields', '獎金'))
  await ok('PATCH', url('tables', '員工', 'fields', '月薪'), { name: '薪資' })
  await ok('PATCH', url('tables', '員工', 'fields', '電話'), { name: '手機' })
  await ok('PATCH', url('tables', '員工', 'fields', '評語'), { kind: 'longtext' })
  t = await seen('員工')
  expect(names(t)).toEqual(['id', '名稱', '部門', '請假'])
})

test('沒有設定的欄位拿來算的，不會透露看不到的那一欄', async () => {
  await limit('cview', '假單', { columns: { 代理: 'hide' } })
  expect(names(await seen('假單'))).toEqual(['id', '事由', '誰', '部門'])
  expect(await direct(await roleOf('cview'), `select * from ${SCHEMA}."假單的代理"`)).toBe('42501')
  await limit('cview', '假單', {})
  expect(names(await seen('假單'))).toContain('代理')
})

test('名稱被遮住時，連到它的只顯示編號，條件裡的名稱也不給看', async () => {
  await ok('POST', url('tables', '假單', 'views'), { name: '小明的', config: { match: 'all', filters: [{ field: '誰', op: 'is', value: '王小明' }], sorts: [], hidden: [], remind: true } })
  await limit('cview', '員工', { columns: { 名稱: 'mask', 薪資: 'hide' } })
  const t = await seen('員工')
  expect(t).toMatchObject({ unnamed: true, labelField: null })
  expect((await query('員工')).rows[0]!.values.名稱).toBe('王○明')
  const { rows } = await query('假單')
  expect(rows[0]!.labels).toEqual({ 誰: at.A, 代理: at.B })
  expect((await send('GET', url('tables'), undefined, 'cview')).text).not.toContain('王小明')
  expect((await query('假單', { search: '王小明' })).total).toBe(0)
  await limit('cview', '員工', { columns: { 手機: 'mask', 薪資: 'hide', 評語: 'mask' } })
})

test('不能設定的情形會說原因', async () => {
  const put = (name: string, body: object) => refused('PUT', url('members', ids.cview!, 'limits', name), { match: 'all', filters: [], ...body })
  expect(await put('員工', { columns: { id: 'hide' } })).toContain('不能藏起來')
  expect(await put('假單', { columns: { 誰: 'mask' } })).toContain('請選看不到')
  expect(await put('假單', { columns: { 部門: 'hide' } })).toContain('原本的那一欄')
  expect(await put('員工', { filters: [{ field: '部門', op: 'is', value: '業務' }], columns: { 部門: 'mask' } })).toContain('不能同時')
  expect(await put('員工', { columns: { 沒有: 'hide' } })).toContain('沒有')
  // 沒有成功的不會留下一半。
  expect((await limitsOf('cview'))[0]).toMatchObject({ active: true, filters: [], columns: { 手機: 'mask' } })
})

test('列和欄可以一起限制；拿掉之後全部看得到', async () => {
  await limit('cedit', '員工', { filters: [{ field: '部門', op: 'is', value: '業務' }], columns: { 薪資: 'hide' } })
  const page = await query('員工', {}, 'cedit')
  expect([page.total, 'x' in page.rows[0]!.values, page.rows[0]!.values.手機]).toEqual([1, false, '0912345678'])
  expect(names(await seen('員工', 'cedit'))).not.toContain('年薪')
  await limit('cedit', '員工', {})
  expect(names(await seen('員工', 'cedit'))).toEqual(expect.arrayContaining(['薪資', '年薪', '手機']))
  expect((await seen('員工', 'cedit')).can.delete).toBe(true)
  expect(await direct(await roleOf('cedit'), `select count(*)::int as n from ${T}`)).toEqual([{ n: 2 }])
  expect((await pool.query('select count(*)::int as n from pg_policy where polrelid = $1::regclass', [T])).rows[0].n).toBe(0)
})

test('有人在 tabloom 之外開放了，也不會顯示，並且說限制已經失效', async () => {
  const role = await roleOf('cview')
  await pool.query(`grant select on ${T} to "${role}"`)
  expect((await limitsOf('cview'))[0]!.active).toBe(false)
  expect(names(await seen('員工'))).not.toContain('薪資')
  await limit('cview', '員工', { columns: { 手機: 'mask', 薪資: 'hide', 評語: 'mask' } })
  expect((await limitsOf('cview'))[0]!.active).toBe(true)
  await pool.query(`grant select on ${T} to public`)
  expect(await refused('PUT', url('members', ids.cview!, 'limits', '員工'), { match: 'all', filters: [], columns: { 薪資: 'hide' } })).toContain('另外開放')
  await pool.query(`revoke select on ${T} from public`)
})

test('共用金鑰也能限制哪幾筆與哪幾欄', async () => {
  const limits = { 員工: { match: 'all', filters: [{ field: '部門', op: 'is', value: '業務' }], columns: { 手機: 'mask', 薪資: 'hide' } } }
  expect(await ok('POST', url('keys', 'preview', '員工'), { match: 'all', filters: limits.員工.filters })).toEqual({ total: 2, visible: 1 })
  const { token } = await ok('POST', url('keys'), { name: '客服的 AI', tables: ['員工', '假單'], limits })
  const [key] = await ok<AccessKey[]>('GET', url('keys'))
  expect(key).toMatchObject({ tables: ['假單', '員工'], limits: [{ table: '員工', active: true, ...limits.員工 }] })
  const ai = async (path: string, payload?: object) => app.inject({ method: payload ? 'POST' : 'GET', url: encodeURI(path), payload, headers: { host: 'localhost:3000', authorization: `Bearer ${token}` } })
  const listed = (await ai('/api/v1/tables')).json().tables.find((t: { name: string }) => t.name === '員工')
  expect(listed.fields.map((f: { name: string }) => f.name)).toEqual(['id', '名稱', '部門', '評語', '請假', '手機'])
  const all = (await ai('/api/v1/tables/員工/query', {})).json()
  expect([all.total, all.rows[0].values.手機]).toEqual([1, '0912-***-678'])
  expect((await ai('/api/v1/tables/員工/query', { fields: ['手機'] })).json().rows[0].values).toEqual({ 手機: '0912-***-678' })
  expect((await ai(`/api/v1/tables/員工/rows/${at.A}`)).json().values.手機).toBe('0912-***-678')
  expect((await ai(`/api/v1/tables/員工/rows/${at.B}`)).statusCode).toBe(404)
  for (const q of [{ filters: [{ field: '手機', op: 'contains', value: '345' }] }, { sorts: [{ field: '薪資' }] }, { groupBy: { field: '手機' } }, { totals: [{ field: '薪資', op: 'sum' }] }, { totals: [{ field: '手機', op: 'filled' }] }]) {
    const res = await ai('/api/v1/tables/員工/query', q)
    expect(res.statusCode).toBeGreaterThanOrEqual(400)
    expect(timeless(res.body)).not.toMatch(SECRET)
  }
  expect((await ai('/api/v1/tables/員工/query', { search: '345' })).json().total).toBe(0)
  const lent = (await ai('/api/v1/tables/假單/query', {})).json().rows[0].values
  expect(lent).toEqual({ id: 1, 事由: '特休', 誰: '王小明', 代理: [], 部門: '業務' })
  const { rows: [{ username: role }] } = await pool.query('select username from tabloom.keys')
  expect(await direct(role, `select "手機" from ${T}`)).toBe('42501')
  expect(await direct(role, `select "名稱" from ${T}`)).toEqual([{ 名稱: '王小明' }])
  expect(await direct(role, `select * from ${SCHEMA}."假單的代理"`)).toEqual([])

  // 只改表格時照原本的限制；欄位改名、選項改名、新增欄位也跟著。
  await ok('PUT', url('keys', key!.id), { tables: ['員工'] })
  expect((await ok<AccessKey[]>('GET', url('keys')))[0]!.name).toBe('客服的 AI')
  await ok('PUT', url('keys', key!.id), { tables: ['員工'], name: ' 客服小幫手 ' })
  expect((await ok<AccessKey[]>('GET', url('keys')))[0]!.name).toBe('客服小幫手')
  await ok('PUT', url('keys', key!.id), { tables: ['員工'], name: '客服的 AI' })
  await ok('PATCH', url('tables', '員工', 'fields', '薪資'), { name: '月薪' })
  await ok('POST', url('tables', '員工', 'fields'), { name: '獎金', kind: 'number' })
  await ok('PATCH', url('tables', '員工', 'fields', '部門'), { options: [{ name: '業務部', was: '業務' }, { name: '研發', was: '研發' }] })
  const after = (await ai('/api/v1/tables/員工/query', {})).json()
  expect([after.total, Object.keys(after.rows[0].values)]).toEqual([1, ['id', '名稱', '部門', '評語', '手機']])
  expect((await ok<AccessKey[]>('GET', url('keys')))[0]!.limits[0]).toMatchObject({ filters: [{ value: '業務部' }], columns: { 月薪: 'hide', 獎金: 'hide', 手機: 'mask' } })
  expect(await refused('PUT', url('keys', key!.id), { tables: ['員工'], limits: { 員工: { match: 'all', filters: [{ field: '名稱', op: 'isMe' }] } } })).toBeTruthy()
  expect(await refused('DELETE', url('tables', '員工', 'fields', '部門'))).toContain('金鑰「客服的 AI」')

  // 不再開放的表格，限制一併拿掉。
  await ok('PUT', url('keys', key!.id), { tables: ['假單'] })
  expect((await ok<AccessKey[]>('GET', url('keys')))[0]).toMatchObject({ tables: ['假單'], limits: [], past: [{ table: '員工', columns: { 手機: 'mask' } }] })
  // 選回來時沿用原本的，中間改名、新增的欄位也對得上；沒有提到的表格不會變成全部開放。
  await ok('PATCH', url('tables', '員工', 'fields', '獎金'), { name: '紅利' })
  await ok('POST', url('tables', '員工', 'fields'), { name: '加給', kind: 'number' })
  await ok('PUT', url('keys', key!.id), { tables: ['員工', '假單'], limits: {} })
  expect((await ok<AccessKey[]>('GET', url('keys')))[0]).toMatchObject({ past: [], limits: [{ table: '員工', active: true, filters: [{ value: '業務部' }], columns: { 月薪: 'hide', 紅利: 'hide', 加給: 'hide', 手機: 'mask' } }] })
  expect((await ai('/api/v1/tables/員工/query', {})).json().total).toBe(1)
  await ok('PUT', url('keys', key!.id), { tables: ['員工'], limits: { 員工: { match: 'all', filters: [] } } })
  expect((await ai('/api/v1/tables/員工/query', {})).json().total).toBe(2)
  for (const method of ['POST', 'PUT'] as const) await refused(method, method === 'POST' ? url('keys') : url('keys', key!.id), { ...(method === 'POST' && { name: 'x' }), tables: ['員工'], limits: {} }, 'cedit')
  await refused('POST', url('keys', 'preview', '員工'), { match: 'all', filters: [] }, 'cedit')
  await ok('DELETE', url('keys', key!.id))
  await ok('PATCH', url('tables', '員工', 'fields', '月薪'), { name: '薪資' })
})

test('一定要填的欄位看不到時不能新增；不能拆開或攤開有人看不到的表', async () => {
  await ok('PATCH', url('tables', '員工', 'fields', '部門'), { options: [{ name: '業務', was: '業務部' }, { name: '研發', was: '研發' }] })
  await limit('cedit', '員工', { columns: { 薪資: 'hide' } })
  await pool.query(`alter table ${T} alter column "薪資" set not null`)
  expect((await seen('員工', 'cedit')).can.insert).toBe(false)
  await pool.query(`alter table ${T} alter column "薪資" drop not null`)
  expect((await seen('員工', 'cedit')).can.insert).toBe(true)
  await ok('PUT', url('tables', '假單', 'fields', '誰', 'lookups'), { fields: [] })
  expect(await refused('POST', url('tables', '員工', 'split'), { by: '部門', fields: ['手機'], name: '部門表', acceptLoss: 99 })).toContain('cedit')
})

test('猜對和猜錯得到的回應一樣，所以不能一個一個試出來', async () => {
  // 名稱遮住、手機與薪資看不到；cmake 自己有一張表，可以拿去和員工比對。
  await ok('POST', url('tables'), { name: '猜', fields: [{ name: '名稱', kind: 'text' }] }, 'cmake')
  await ok('POST', url('tables'), { name: '公告', fields: [{ name: '標題', kind: 'text' }, { name: '寫的人', kind: 'link', linkTable: '員工' }] })
  await ok('POST', url('tables', '公告', 'rows'), { values: { 標題: '尾牙', 寫的人: at.A } })
  for (const who of ['cedit', 'cmake']) await limit(who, '員工', { columns: { 名稱: 'mask', 手機: 'hide', 薪資: 'hide' } })
  await ok('PATCH', url('members', ids.cedit!), { access: 'edit' })
  const zone = { timeZone: 'Asia/Taipei' }, clock = { today: '2026-12-28', timeZone: 'Asia/Taipei' }
  const tries: Record<string, (g: string, phone: string) => [Parameters<typeof send>[0], string, object]> = {
    搜尋: (g) => ['POST', url('tables', '員工', 'query'), { ...everything, search: g }],
    搜尋連過去的: (g) => ['POST', url('tables', '公告', 'query'), { ...everything, search: g }],
    篩選連過去的: (g) => ['POST', url('tables', '公告', 'query'), { ...everything, filters: [{ field: '寫的人', op: 'contains', value: g }] }],
    篩選是誰: (g) => ['POST', url('tables', '公告', 'query'), { ...everything, filters: [{ field: '寫的人', op: 'is', value: g }] }],
    找所有表格: (g) => ['POST', url('find'), { text: g, near: true }],
    問名稱: (g) => ['POST', url('ask'), { question: `${g}的公告有幾筆`, clock }],
    問手機: (_, p) => ['POST', url('ask'), { question: `手機是 ${p} 的員工有幾個`, clock }],
    貼上比對: (g, p) => ['POST', url('match'), { rows: [[g, p]] }],
    整份比較: (g, p) => ['POST', url('tables', '員工', 'compare'), { fields: ['名稱', '手機'], rows: [[g, p]], key: ['名稱'], ...zone }],
    匯入對名稱: (g) => ['POST', url('tables', '員工', 'import'), { fields: ['名稱', '部門'], rows: [[g, '業務']], match: '名稱', check: true, ...zone }],
    匯入對手機: (_, p) => ['POST', url('tables', '員工', 'import'), { fields: ['手機', '部門'], rows: [[p, '業務']], match: '手機', check: true, ...zone }],
    匯入連結: (g) => ['POST', url('tables', '公告', 'import'), { fields: ['標題', '寫的人'], rows: [['新', g]], check: true, ...zone }],
    貼上連結: (g) => ['POST', url('tables', '公告', 'paste'), { fields: ['標題', '寫的人'], ids: [], rows: [['新', g]], ...zone }],
    貼上連結並新增: (g) => ['POST', url('tables', '公告', 'paste'), { fields: ['標題', '寫的人'], ids: [], rows: [['新', g]], addNames: true, ...zone }],
    新增連結: (g) => ['POST', url('tables', '公告', 'rows'), { values: { 標題: '新', 寫的人: g } }],
    縮小範圍: (g) => ['POST', url('tables', '員工', 'narrow'), { match: 'all', filters: [], search: g }],
    檢查規則: () => ['POST', url('tables', '員工', 'rules', 'check'), { kind: 'unique', fields: ['名稱'] }],
  }
  for (const who of ['cedit', 'cmake']) for (const [what, make] of Object.entries(tries)) {
    const said = await Promise.all([['王小明', '0912345678'], ['張無忌', '0999888777']].map(async ([g, p]) => {
      const { status, text } = await send(...make(g!, p!), who)
      return [status, text.replaceAll(g!, '猜').replaceAll(p!, '猜').replace(/("id":|\[)"\d+"/g, '$1')]
    }))
    expect.soft([who, what, said[0]]).toEqual([who, what, said[1]])
    expect(said[0]![0], what).toBeLessThan(500)
  }
  // 用自己的表格連過去，也不會說哪些名稱對得上。
  for (const guess of ['王小明', '張無忌']) await add('猜', { 名稱: guess }, 'cmake')
  for (const [path, body] of [['preview', { to: '員工' }], ['preview', { to: '員工', many: true }], [null, { to: '員工', acceptLoss: 99 }], [null, { to: '員工', add: true, acceptLoss: 99 }]] as const) {
    const { status, text } = await send('POST', url('tables', '猜', 'fields', '名稱', 'connect', ...(path ? [path] : [])), body, 'cmake')
    expect.soft([path, status >= 400, status < 500], text).toEqual([path, true, true])
  }
})

test('自己的 AI 金鑰和本人一樣，看不到也改不到', async () => {
  const { token } = await ok('POST', url('my-keys'), { name: '助理', tables: ['員工', '公告'], write: true, create: false, days: 30 }, 'cedit')
  const ai = async (method: 'GET' | 'POST' | 'PATCH', path: string, payload?: object) => app.inject({ method, url: encodeURI(`/api/v1${path}`), payload, headers: { host: 'localhost:3000', authorization: `Bearer ${token}` } })
  const cells = (o: object) => Object.entries(o).map(([field, value]) => ({ field, value }))
  expect((await ai('POST', '/tables/員工/query', {})).json().rows[0].values).toMatchObject({ 名稱: '王○明', 部門: '業務' })
  for (const res of [await ai('GET', '/tables'), await ai('POST', '/tables/員工/query', {}), await ai('GET', `/tables/員工/rows/${at.A}`), await ai('POST', '/tables/公告/query', {}), await ai('GET', '/doubts')]) {
    expect(res.statusCode, res.body).toBe(200)
    expect(timeless(res.body)).not.toMatch(/王小明|0912345678|7777|手機|薪資|年薪/)
  }
  for (const field of ['名稱', '手機', '薪資']) for (const res of [await ai('PATCH', '/tables/員工/rows', { rows: [{ id: at.A, values: cells({ [field]: '1' }) }] }), await ai('POST', '/tables/員工/rows', { rows: [{ values: cells({ [field]: '1' }) }] })]) {
    expect(res.statusCode, res.body).toBeGreaterThanOrEqual(400)
    expect(timeless(res.body)).not.toMatch(/王小明|0912345678|7777/)
  }
  const saved = await ai('PATCH', '/tables/員工/rows', { rows: [{ id: at.A, values: cells({ 部門: '研發' }) }] })
  expect([saved.statusCode, /王小明|0912345678|7777/.test(timeless(saved.body))], saved.body).toEqual([200, false])
  const { waiting } = await ok('GET', url('ai-changes'), undefined, 'cedit')
  await ok('POST', url('ai-changes', waiting[0].id, 'accept'), {}, 'cedit')
  for (const path of [url('my-keys'), url('ai-changes'), url('news'), url('tables', '員工', 'history')]) expect(timeless((await send('GET', path, undefined, 'cedit')).text), path).not.toMatch(/王小明|0912345678|7777|手機|薪資/)
  // 主管看得到的紀錄是完整的。
  expect((await query('員工', {}, 'cowner')).rows.find((r) => r.id === at.A)!.values).toMatchObject({ 名稱: '王小明', 手機: '0912345678', 薪資: '7777', 部門: '研發' })
})

test('規則同時用到看得到與看不到的欄位時不能只藏一欄，否則試幾次就猜得出來', async () => {
  await ok('POST', url('tables'), { name: '借用', fields: [{ name: '誰', kind: 'text' }, { name: '起', kind: 'date' }, { name: '迄', kind: 'date' }, { name: '價', kind: 'number' }] })
  await add('借用', { 誰: '甲', 起: '2026-12-01', 迄: '2026-12-10', 價: '5' })
  const put = (columns: object, who = 'cedit') => send('PUT', url('members', ids[who]!, 'limits', '借用'), { match: 'all', filters: [], columns })
  await ok('POST', url('tables', '借用', 'rules'), { kind: 'overlap', start: '起', end: '迄', resource: '誰' })
  expect((await put({ 迄: 'hide' })).text).toContain('一起用在同一條規則裡')
  expect((await put({ 迄: 'mask' })).status).toBe(409)
  expect((await put({ 迄: 'hide', 起: 'mask', 誰: 'mask' })).status).toBe(200)
  // 只能看的人試不了；改成可以改時才擋下。
  expect((await put({ 迄: 'hide' }, 'cview')).status).toBe(200)
  expect(await refused('PATCH', url('members', ids.cview!), { access: 'edit' })).toContain('同一條規則')
  await limit('cview', '借用', {})
  // 先藏起來，後來才加規則。
  await limit('cedit', '借用', { columns: { 價: 'hide' } })
  expect(await refused('POST', url('tables', '借用', 'rules'), { kind: 'unique', fields: ['誰', '價'] })).toContain('猜得出內容')
  await ok('POST', url('tables', '借用', 'rules'), { kind: 'unique', fields: ['誰'] })
})

test('整個遮住的欄位改成文字之後不會露出頭尾；最近刪除與匯入也不會說出看不到的內容', async () => {
  await ok('POST', url('tables'), { name: '出借', fields: [{ name: '誰', kind: 'text' }, { name: '起', kind: 'date' }, { name: '迄', kind: 'date' }, { name: '價', kind: 'number' }] })
  await limit('cedit', '出借', { columns: { 價: 'mask', 起: 'mask', 迄: 'mask' } })
  await ok('PATCH', url('tables', '出借', 'fields', '價'), { kind: 'text' })
  const t = await seen('出借', 'cedit')
  expect([names(t), t.masked!.map((m) => m.name)]).toEqual([['id', '誰'], ['起', '迄']])

  await limit('cedit', '出借', {})
  const id = await add('出借', { 誰: '機密人' }, 'cedit')
  await ok('POST', url('tables', '出借', 'changes'), { remove: [id] }, 'cedit')
  expect((await send('GET', url('tables', '出借', 'trash'), undefined, 'cedit')).text).toContain('機密人')
  await limit('cedit', '出借', { columns: { 誰: 'mask', 價: 'hide' } })
  expect((await send('GET', url('tables', '出借', 'trash'), undefined, 'cedit')).text).toBe('[]')

  await pool.query(`update ${SCHEMA}."出借" set "價" = '1'; alter table ${SCHEMA}."出借" alter column "價" set not null`)
  for (const check of [true, false]) {
    const { status, text } = await send('POST', url('tables', '出借', 'import'), { fields: ['起'], rows: [['2026-12-20']], check, timeZone: 'Asia/Taipei' }, 'cedit')
    expect([status, text.includes('價')], text).toEqual([403, false])
  }
})

test('移除的同事加回來時沿用原本的限制；對不上的寧可整張藏起來', async () => {
  const again = async (who: string, access: string, between: () => Promise<unknown> = async () => {}) => {
    await ok('DELETE', url('members', ids[who]!))
    await between()
    return ok('POST', url('members'), { email: `${who}@example.com`, access })
  }
  await ok('POST', url('tables'), { name: '合約', fields: [{ name: '案名', kind: 'text' }, { name: '區', kind: 'select', options: ['北', '南'] }, { name: '金額', kind: 'number' }, { name: '窗口', kind: 'text' }] })
  await add('合約', { 案名: '甲', 區: '北', 金額: '7777', 窗口: '0912345678' })
  await add('合約', { 案名: '乙', 區: '南', 金額: '1', 窗口: '0922000111' })
  await limit('cview', '合約', { filters: [{ field: '區', op: 'isNot', value: '南' }], columns: { 金額: 'hide', 窗口: 'mask' } })
  await limit('cview', '假單', { hidden: true })
  // 不在的時候改名、互換名稱、新增欄位。
  const { restored } = await again('cview', 'view', async () => {
    await ok('PATCH', url('tables', '合約', 'fields', '金額'), { name: '總價' })
    await ok('PATCH', url('tables', '合約', 'fields', '案名'), { name: '金額' })
    await ok('POST', url('tables', '合約', 'fields'), { name: '獎金', kind: 'number' })
    await ok('PATCH', url('tables', '合約'), { name: '契約' })
  })
  expect(restored).toEqual(expect.arrayContaining(['契約', '假單']))
  const list = (await ok<DatabaseContents>('GET', url('tables'), undefined, 'cview')).tables
  expect(list.some((t) => t.name === '假單')).toBe(false)
  expect(names(list.find((t) => t.name === '契約')!)).toEqual(['id', '金額', '區'])
  expect((await query('契約')).rows.map((r) => [r.values.金額, r.values.窗口])).toEqual([['甲', '0912-***-678']])
  expect(await direct(await roleOf('cview'), `select "總價" from ${SCHEMA}."契約"`)).toBe('42501')
  expect((await limitsOf('cview')).every((l) => l.active)).toBe(true)

  // 條件裡的選項改了名，「不是南」會變成全部看得到，所以先整張藏起來。
  await again('cview', 'view', () => ok('PATCH', url('tables', '契約', 'fields', '區'), { options: [{ name: '北', was: '北' }, { name: '南區', was: '南' }] }))
  expect((await limitsOf('cview')).find((l) => l.table === '契約')).toMatchObject({ hidden: true, active: true })
  expect(await direct(await roleOf('cview'), `select id from ${SCHEMA}."契約"`)).toBe('42501')
  // 改成可以改以後，那條規則會讓他猜得出來，也是整張藏起來。
  await limit('cview', '契約', { columns: { 總價: 'hide' } })
  await ok('POST', url('tables', '契約', 'rules'), { kind: 'unique', fields: ['金額', '總價'] })
  await again('cview', 'edit')
  expect((await limitsOf('cview')).find((l) => l.table === '契約')).toMatchObject({ hidden: true, active: true })
  // 管理者拿掉限制之後再移除，加回來就沒有限制。
  for (const l of await limitsOf('cview')) await limit('cview', l.table, {})
  expect((await again('cview', 'view')).restored).toBeUndefined()
  expect(await limitsOf('cview')).toEqual([])
})

describe('不在的時候有人改了資料或結構', () => {
  const make = async (name: string) => {
    await ok('POST', url('tables'), { name, fields: [{ name: '名', kind: 'text' }, { name: '區', kind: 'select', options: ['北', '南'] }, { name: '薪', kind: 'number' }, { name: '電', kind: 'text' }] })
    await add(name, { 名: '甲', 區: '北', 薪: '1', 電: '0922000111' })
    await add(name, { 名: '機密人', 區: '南', 薪: '7777', 電: '0912345678' })
  }
  const put = (name: string, change: object) => ok('PATCH', url('tables', name), change)
  const field = (name: string, f: string, change: object) => ok('PATCH', url('tables', name, 'fields', f), change)
  const only = { match: 'all', filters: [{ field: '區', op: 'is', value: '北' }], columns: { 薪: 'hide', 電: 'mask' } }
  const swap = { options: [{ name: '南', was: '北' }, { name: '北', was: '南' }] }
  const out = (who = 'cedit') => ok('DELETE', url('members', ids[who]!))
  const back = (access: string | null = 'edit', who = 'cedit') => ok<{ restored?: string[] }>('POST', url('members'), { email: `${who}@example.com`, ...(access && { access }) })
  const visible = async (who = 'cedit') => (await ok<DatabaseContents>('GET', url('tables'), undefined, who)).tables.map((t) => t.name)
  const clear = async () => {
    for (const l of await limitsOf('cedit')) await limit('cedit', l.table, {})
    // 被別張表連著的要晚一點才刪得掉。
    for (let i = 0; i < 3; i++) for (const t of await visible('cowner')) if (/^回/.test(t)) await send('DELETE', url('tables', t))
    // 還救得回來的也是一張表，會一起算進去，所以真的刪掉。
    for (let i = 0; i < 3; i++) for (const g of (await ok<DatabaseContents>('GET', url('tables'), undefined, 'cowner')).gone) await send('DELETE', url('gone', g.id))
    expect((await visible('cowner')).filter((t) => /^回/.test(t))).toEqual([])
  }
  beforeEach(async () => { await clear(); await make('回一') })

  test('條件裡的選項或連結名稱換了意思，就先藏起來', async () => {
    await limit('cedit', '回一', { filters: only.filters })
    await out()
    await field('回一', '區', swap)
    expect((await back()).restored).toContain('回一')
    expect(await visible()).not.toContain('回一')

    await limit('cedit', '回一', {})
    await ok('POST', url('tables'), { name: '回單', fields: [{ name: '題', kind: 'text' }, { name: '誰', kind: 'link', linkTable: '回一' }] })
    const [one, two] = (await query('回一', {}, 'cowner')).rows
    await add('回單', { 題: 'a', 誰: one!.id! })
    await add('回單', { 題: 'b', 誰: two!.id! })
    await limit('cedit', '回單', { filters: [{ field: '誰', op: 'is', value: '甲' }] })
    // 什麼都沒改時照原本的。
    await out()
    await back()
    expect((await query('回單', {}, 'cedit')).total).toBe(1)
    await out()
    await ok('POST', url('tables', '回一', 'changes'), { update: [{ id: '1', values: { 名: '丙' } }, { id: '2', values: { 名: '甲' } }] })
    await back()
    expect(await visible()).not.toContain('回單')
  })

  test('藏起來的內容搬到新的表格時，新的也看不到', async () => {
    await limit('cedit', '回一', { columns: { 薪: 'hide', 電: 'hide' } })
    await out()
    await ok('POST', url('tables', '回一', 'split'), { by: '電', fields: ['薪'], name: '回新', acceptLoss: 99 })
    expect((await back()).restored).toEqual(expect.arrayContaining(['回一', '回新']))
    const mine = await visible()
    expect([mine.includes('回新'), mine.includes('回一')]).toEqual([false, false])
    expect(await direct(await roleOf('cedit'), `select * from ${SCHEMA}."回新"`)).toBe('42501')
  })

  test('中間用自己的帳號加入過、移除時連不上資料庫，都不會變成全部看得到', async () => {
    await limit('cedit', '回一', only)
    await out()
    await back(null)
    await out()
    await back()
    expect(names(await seen('回一', 'cedit'))).toEqual(['id', '名', '區'])

    await out()
    await pool.query(`update tabloom.past_limits set snapshot = null, table_oid = 0 where who = $1 and table_name = '回一'`, [ids.cedit])
    await put('回一', { name: '回二' })
    expect((await back()).restored).toContain('回二')
    expect(await visible()).not.toContain('回二')
  })

  test('金鑰拿掉的兩張表互換名稱後，一張一張選回來仍各自沿用', async () => {
    await make('回二')
    const all = Object.fromEntries(['名', '薪', '電'].map((f) => [f, 'hide']))
    const { token } = await ok<{ token: string }>('POST', url('keys'), { name: '互換', tables: ['回一', '回二', '假單'], limits: { 回一: only, 回二: { match: 'all', filters: [], columns: all } } })
    const key = (await ok<AccessKey[]>('GET', url('keys'))).find((k) => k.name === '互換')!
    const pick = (...tables: string[]) => ok('PUT', url('keys', key.id), { tables: [...tables, '假單'] })
    await pick()
    await put('回一', { name: '回三' })
    await put('回二', { name: '回一' })
    await put('回三', { name: '回二' })
    await pick('回一')
    await pick('回一', '回二')
    const rows = async (name: string) => JSON.parse((await app.inject({ method: 'POST', url: encodeURI(`/api/v1/tables/${name}/query`), payload: {}, headers: { host: 'localhost:3000', authorization: `Bearer ${token}` } })).body).rows.map((r: { values: object }) => r.values)
    expect(await rows('回二')).toEqual([{ id: 1, 名: '甲', 區: '北', 電: expect.stringContaining('*') }])
    expect(await rows('回一')).toEqual([{ id: 1, 區: '北' }, { id: 2, 區: '南' }])
    await ok('DELETE', url('keys', key.id))
  })

  test('用看不到的欄位算出來的，不能當條件', async () => {
    await ok('PUT', url('tables', '回一', 'formulas'), { name: '年薪', formula: { first: '薪', steps: [{ op: '*', number: '12' }] } })
    expect(await refused('PUT', url('members', ids.cedit!, 'limits', '回一'), { match: 'all', filters: [{ field: '年薪', op: 'gt', value: '1' }], columns: { 薪: 'hide' } })).toContain('算出來')
  })

  test('把看不到的名稱加到看得到的表格時，先說誰會看到，確認了才做', async () => {
    await ok('POST', url('tables'), { name: '回簿', fields: [{ name: '號', kind: 'text' }] })
    await limit('cedit', '回一', { columns: { 電: 'hide' } })
    expect(await ok('POST', url('tables', '回一', 'fields', '電', 'connect', 'preview'), { to: '回簿' })).toMatchObject({ seenBy: ['cedit@example.com'] })
    // 那邊遮住的還看得到一部分，所以也要說；整欄看不到才不用。
    for (const [how, who] of [['mask', ['cedit@example.com']], ['hide', []]] as const) {
      await limit('cedit', '回簿', { columns: { 號: how } })
      expect(await ok('POST', url('tables', '回一', 'fields', '電', 'connect', 'preview'), { to: '回簿' })).toMatchObject({ seenBy: who })
    }
    await limit('cedit', '回簿', {})
    expect(await refused('POST', url('tables', '回一', 'fields', '電', 'connect'), { to: '回簿', add: true })).toContain('cedit@example.com 原本看不到')
    expect((await query('回簿', {}, 'cedit')).total).toBe(0)
    // 看得到的欄位加過去，沒有人會多看到；其他欄位的限制照舊。
    expect(await ok('POST', url('tables', '回一', 'fields', '名', 'connect', 'preview'), { to: '回簿' })).toMatchObject({ seenBy: [] })
    await ok('POST', url('tables', '回一', 'fields', '名', 'connect'), { to: '回簿', add: true })
    expect(names(await seen('回一', 'cedit')).sort()).toEqual(['id', '區', '名', '薪'].sort())
    await ok('POST', url('tables', '回一', 'fields', '電', 'connect'), { to: '回簿', add: true, seenBy: ['cedit@example.com'] })
    expect((await query('回簿', {}, 'cedit')).total).toBe(4)
    expect(names(await seen('回一', 'cedit'))).not.toContain('電')

    // 整張藏起來的也一樣；對方連那張表也看不到時不必問。
    await make('回二')
    await limit('cedit', '回二', { hidden: true })
    await ok('POST', url('tables', '回二', 'rows'), { values: { 名: '新人', 電: '0933' } })
    expect(await ok('POST', url('tables', '回二', 'fields', '名', 'connect', 'preview'), { to: '回簿' })).toMatchObject({ seenBy: ['cedit@example.com'] })
  })

  test('在 tabloom 之外加了混用的規則，別張表還是可以調整', async () => {
    await limit('cedit', '回一', { columns: { 薪: 'hide' } })
    await pool.query(`alter table ${SCHEMA}."回一" add check ("薪" > 0 or "名" <> '')`)
    await ok('POST', url('tables'), { name: '回二', fields: [{ name: '名', kind: 'text' }] })
    await ok('POST', url('tables', '回二', 'fields'), { name: '新', kind: 'text' })
    expect(await refused('POST', url('tables', '回一', 'rules'), { kind: 'unique', fields: ['名', '薪'] })).toContain('猜得出內容')
  })
})
