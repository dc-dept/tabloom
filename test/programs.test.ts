import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import type { DatabaseContents, ProgramNews } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'

// RD 的程式自己建表、自己寫入：不必等任何人，但追得到是誰，也不會越界。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_programs'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const target = { name: '產品測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password }

let app: Awaited<ReturnType<typeof createApp>>['app'], auth: Awaited<ReturnType<typeof createApp>>['auth'], db = ''
const who: Record<string, string> = {}, ids: Record<string, string> = {}
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
const signUp = async (name: string, admin = false) => `tabloom_session=${(await auth.acceptInvite(await auth.invite(`${name}@example.com`, admin), 'correct horse battery')).token}`
async function send(method: Method, path: string, payload?: object, as = 'owner') {
  const headers = as.startsWith('tabloom_') ? { authorization: `Bearer ${as}` } : { cookie: who[as] }
  const res = await app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', ...headers } })
  return { status: res.statusCode, body: res.json(), text: res.body }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, body } = await send(...args)
  expect([status, body.error, body.problems]).toEqual([200, undefined, undefined])
  return body
}
const url = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
const v1 = (table?: string, ...rest: string[]) => ['/api/v1/tables', ...(table === undefined ? [] : [encodeURIComponent(table)]), ...rest].join('/')
const tables = async (as?: string) => (await ok<DatabaseContents>('GET', url('tables'), undefined, as)).tables
const all = { match: 'all', filters: [], sorts: [], search: '', limit: 100, offset: 0 }
const read = async (table: string, as?: string) => (await ok('POST', url('tables', table, 'query'), all, as)).rows.map((r: { values: Record<string, unknown> }) => { const { id: _, ...v } = r.values; return v })
const open = async (body: object = {}, as = 'maker') => ok<{ id: string; token: string }>('POST', url('programs'), { name: '每晚速度測試', tables: [], create: true, remove: false, days: 90, ...body }, as)
const RESULT = { name: '測試結果', key: ['結果編號'], description: '每晚速度測試的結果', fields: [{ name: '結果編號', kind: 'text' }, { name: '溫度', kind: 'number' }, { name: '實測值', kind: 'number' }] }
const BD = (n: number, value?: number) => ({ 結果編號: `BD1-2T-${n}`, 溫度: n, ...(value !== undefined && { 實測值: value }) })

beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  ;({ app, auth } = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' }))
  who.owner = await signUp('owner', true)
  for (const name of ['maker', 'viewer', 'ann']) who[name] = await signUp(name)
  for (const u of await ok('GET', '/api/users')) ids[u.email.split('@')[0]] = u.id
})
const clean = async () => {
  if (db) await ok('DELETE', `/api/databases/${db}`)
  db = ''
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
  for (const { rolname } of (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(maker|viewer|group|app|key|owner|ann)_'`)).rows) await dropRole(pool, rolname)
}
beforeEach(async () => {
  await clean()
  await pool.query(`create schema ${SCHEMA}`)
  db = (await ok('POST', '/api/databases', target)).id
  for (const [name, access] of [['maker', 'edit'], ['ann', 'edit'], ['viewer', 'view']]) await ok('POST', url('members'), { email: `${name}@example.com`, access })
})
afterAll(async () => { await clean(); await app.close(); await pool.query('drop schema if exists tabloom cascade'); await pool.end() })

test('程式自己建表、試寫、變成正式，中間不必等任何人，而且追得到是誰', async () => {
  const { token } = await open()
  const made = await ok('POST', v1(), RESULT, token)
  expect(made).toMatchObject({ table: '測試結果', created: true, draft: true })
  // 每次執行都先建表也沒關係。
  expect(await ok('POST', v1(), RESULT, token)).toMatchObject({ table: '測試結果', created: false, draft: true })
  expect((await tables('ann')).map((t) => t.name)).not.toContain('測試結果')
  expect(await ok('PUT', v1('測試結果', 'rows'), { rows: [BD(25, 95.2), BD(45, 91.8)] }, token)).toEqual({ added: 2, updated: 0, same: 0 })
  expect(await ok('PUT', v1('測試結果', 'stage'), { draft: false }, token)).toMatchObject({ draft: false })
  const seen = (await tables('ann')).find((t) => t.name === '測試結果')!
  expect([seen.note, seen.draft]).toEqual(['每晚速度測試的結果', undefined])
  expect((await ok('GET', url('programs'))).made).toMatchObject([{ table: '測試結果', program: '每晚速度測試', by: 'maker@example.com', keeper: 'maker@example.com', noNote: false }])
  // 正式之後同一把金鑰照樣寫，修改紀錄寫得出是哪支程式。
  expect(await ok('PUT', v1('測試結果', 'rows'), { rows: [BD(45, 91), BD(55, 88.4), { 結果編號: ' bd1-2t-25 ' }] }, token)).toEqual({ added: 1, updated: 1, same: 1 })
  expect(await read('測試結果', 'ann')).toEqual(expect.arrayContaining([{ 結果編號: 'BD1-2T-25', 溫度: '25', 實測值: '95.2' }, { 結果編號: 'BD1-2T-45', 溫度: '45', 實測值: '91' }]))
  expect((await pool.query(`select distinct via from tabloom.history where via is not null`)).rows).toEqual([{ via: '每晚速度測試' }])
  // 金鑰刪掉之後，仍然知道是誰用哪一把建的。
  await ok('DELETE', url('programs', (await ok('GET', url('programs'), undefined, 'maker')).programs[0].id), undefined, 'maker')
  expect((await ok('GET', url('programs'))).made).toMatchObject([{ table: '測試結果', program: '每晚速度測試', by: 'maker@example.com' }])
  expect((await send('PUT', v1('測試結果', 'rows'), { rows: [BD(1)] }, token)).status).toBe(401)
})

test('重送、只送一部分、清空，和同時送同一筆', async () => {
  const { token } = await open()
  await ok('POST', v1(), RESULT, token)
  const put = (...rows: object[]) => ok('PUT', v1('測試結果', 'rows'), { rows }, token)
  expect(await put(BD(25, 95.2))).toEqual({ added: 1, updated: 0, same: 0 })
  expect(await put(BD(25, 95.2))).toEqual({ added: 0, updated: 0, same: 1 })
  expect(await put({ 結果編號: 'BD1-2T-25', 實測值: '95.20' })).toEqual({ added: 0, updated: 0, same: 1 })
  expect(await put({ 結果編號: 'BD1-2T-25', 溫度: '' })).toEqual({ added: 0, updated: 1, same: 0 })
  expect(await read('測試結果', 'maker')).toEqual([{ 結果編號: 'BD1-2T-25', 溫度: null, 實測值: '95.2' }])
  const both = await Promise.all(Array.from({ length: 6 }, () => put(BD(70, 1))))
  expect(both.reduce((n, r) => n + r.added, 0)).toBe(1)
})

test('寫錯時整批不寫入，一次列出每一個地方', async () => {
  const { token } = await open()
  await ok('POST', v1(), RESULT, token)
  const { status, body } = await send('PUT', v1('測試結果', 'rows'), { rows: [BD(1, 1), { ...BD(2), 實測值: 'N/A' }, { 溫度: 3 }, { ...BD(4), 風速: 1 }, BD(1, 2), { 結果編號: 'x', 溫度: '熱' }] }, token)
  expect(status).toBe(400)
  expect(body.problems.map((p: any) => p.row)).toEqual([2, 3, 4, 5, 6])
  expect(body.error).toBe('5 個地方要改，這一批都沒有寫入。')
  expect(body.problems).toEqual([
    { row: 2, field: '實測值', message: '不能填「N/A」。請填數字。' }, { row: 3, field: '結果編號', message: '要填，才認得出是哪一筆。' }, { row: 4, field: '風速', message: expect.stringContaining('沒有這個欄位') },
    { row: 5, field: '結果編號', message: '和第 1 筆是同一筆，一批裡只能出現一次。' }, { row: 6, field: '溫度', message: '不能填「熱」。請填數字。' }])
  expect(await read('測試結果', 'maker')).toEqual([])
  // 欄位打錯不會多出一欄。
  expect((await tables('maker')).find((t) => t.name === '測試結果')!.fields.map((f) => f.name)).not.toContain('風速')
})

test('欄位和表改名之後，程式照樣能寫；分不出來時不猜', async () => {
  const { token } = await open()
  await ok('POST', v1(), RESULT, token)
  const rename = (from: string, to: string) => ok('PATCH', url('tables', '測試結果', 'fields', from), { name: to }, 'maker')
  await rename('實測值', '速度'); await rename('速度', '讀取速度'); await rename('結果編號', '代號')
  for (const [n, name] of ['實測值', '速度', '讀取速度'].entries()) await ok('PUT', v1('測試結果', 'rows'), { rows: [{ [n ? '代號' : '結果編號']: `A${n}`, [name]: n }] }, token)
  expect((await read('測試結果', 'maker')).map((r: any) => r.讀取速度).toSorted()).toEqual(['0', '1', '2'])
  await ok('POST', url('tables', '測試結果', 'fields'), { name: '實測值', kind: 'number' }, 'maker')
  const wrong = await send('PUT', v1('測試結果', 'rows'), { rows: [{ 代號: 'A0', 實測值: 9 }] }, token)
  expect(wrong.body.problems[0].message).toContain('分不出是哪一欄')
  await ok('PATCH', url('tables', '測試結果'), { name: '速度測試' }, 'maker')
  expect(await ok('PUT', v1('測試結果', 'rows'), { rows: [{ 代號: 'A0', 讀取速度: 5 }] }, token)).toEqual({ added: 0, updated: 1, same: 0 })
  expect((await ok('POST', v1('測試結果', 'query'), {}, token)).total).toBe(3)
  expect(await ok('POST', v1(), { ...RESULT, fields: RESULT.fields.slice(0, 2) }, token)).toMatchObject({ table: '速度測試', created: false })
  // 認出同一筆的欄位刪掉之後不再寫。
  await ok('DELETE', url('tables', '速度測試', 'fields', '代號'), undefined, 'maker')
  expect((await send('PUT', v1('速度測試', 'rows'), { rows: [{ 讀取速度: 5 }] }, token)).status).toBe(409)
})

test('接在別人維護的表：只寫得進勾選的欄位，看不到別的表', async () => {
  await ok('POST', url('tables'), { name: '測試計畫', fields: [{ name: '計畫編號', kind: 'text' }, { name: '負責', kind: 'text' }, { name: '進度', kind: 'number' }] })
  await ok('POST', url('tables'), { name: '薪資', fields: [{ name: '姓名', kind: 'text' }] })
  await ok('POST', url('tables', '測試計畫', 'rows'), { values: { 計畫編號: 'P1', 負責: '子晴' } })
  const grant = { table: '測試計畫', match: ['計畫編號'], fields: ['進度'] }
  // 還沒有「不能重複」時，不是自己的表要請負責的人加。
  const no = await send('POST', url('programs'), { name: '進度', tables: [grant], create: false, remove: false, days: 90 }, 'maker')
  expect([no.status, no.body.error]).toEqual([409, expect.stringContaining('owner@example.com')])
  await ok('POST', url('tables', '測試計畫', 'rules'), { kind: 'unique', fields: ['計畫編號'] })
  const { token, id } = await open({ tables: [grant], create: false })
  expect(await ok('PUT', v1('測試計畫', 'rows'), { rows: [{ 計畫編號: 'P1', 進度: 30 }] }, token)).toEqual({ added: 0, updated: 1, same: 0 })
  const wrong = await send('PUT', v1('測試計畫', 'rows'), { rows: [{ 計畫編號: 'P1', 負責: '阿哲' }] }, token)
  expect(wrong.body.problems).toEqual([{ row: 1, field: '負責', message: expect.stringContaining('這把金鑰不能寫這一欄') }])
  // 沒有開放的和不存在的說法相同。
  const [real, none] = [await send('PUT', v1('薪資', 'rows'), { rows: [{ 姓名: 'x' }] }, token), await send('PUT', v1('沒有的', 'rows'), { rows: [{ 姓名: 'x' }] }, token)]
  expect([real.status, real.body.error.replace('薪資', '沒有的')]).toEqual([404, none.body.error])
  expect((await ok('GET', v1(), undefined, token)).tables.map((t: { name: string }) => t.name)).toEqual(['測試計畫'])
  for (const [method, path, body] of [['POST', v1(), RESULT], ['PUT', v1('測試計畫', 'stage'), { draft: false }], ['DELETE', v1('測試計畫', 'rows'), { keys: ['P1'] }], ['POST', v1('測試計畫', 'rows'), { rows: [{ values: [{ field: '進度', value: 1 }] }] }], ['POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }]] as const) expect([path, (await send(method, path, body, token)).status]).toEqual([path, 403])
  // 權限變小，下一次就生效。
  await ok('PATCH', url('members', ids.maker!), { access: 'view' })
  expect((await send('PUT', v1('測試計畫', 'rows'), { rows: [{ 計畫編號: 'P1', 進度: 31 }] }, token)).status).toBe(403)
  // 只能看的人不能開會寫的；別人的也改不到。
  expect((await send('POST', url('programs'), { name: 'x', tables: [grant], create: false, remove: false, days: 90 }, 'viewer')).status).toBe(403)
  for (const [method, path, body] of [['POST', 'token', { days: 30 }], ['POST', 'resume', {}], ['POST', 'pause', undefined], ['POST', 'take', undefined]] as const) expect((await send(method, url('programs', id, path), body, 'ann')).status).toBeGreaterThanOrEqual(403)
  expect((await ok('GET', url('programs'), undefined, 'ann'))).toMatchObject({ programs: [], others: [] })
})

test('刪除要勾選才行，進最近刪除，重送也不會出錯', async () => {
  const { token, id } = await open()
  await ok('POST', v1(), RESULT, token)
  await ok('PUT', v1('測試結果', 'rows'), { rows: [BD(25, 1), BD(55, 2)] }, token)
  const settings = (await ok('GET', url('programs'), undefined, 'maker')).programs[0]
  await ok('PUT', url('programs', id), { name: settings.name, tables: settings.tables, create: true, remove: true }, 'maker')
  expect(await ok('DELETE', v1('測試結果', 'rows'), { keys: ['BD1-2T-55', 'x'] }, token)).toEqual({ deleted: 1, notFound: ['x'] })
  expect(await ok('DELETE', v1('測試結果', 'rows'), { keys: [{ 結果編號: 'BD1-2T-55' }] }, token)).toMatchObject({ deleted: 0 })
  expect((await send('DELETE', v1('測試結果', 'rows'), { keys: [{ 溫度: 25 }] }, token)).body.problems).toHaveLength(1)
  expect((await read('測試結果', 'maker'))).toHaveLength(1)
  expect((await ok('GET', url('tables', '測試結果', 'trash'), undefined, 'maker'))).toMatchObject([{ label: 'BD1-2T-55' }])
})

test('有上限：一小時幾張、很像的先說，失敗的不占名額', async () => {
  const { token } = await open()
  const make = (n: number) => send('POST', v1(), { name: `甲${'乙丙丁戊己庚辛'[n]}`, key: ['代碼'], fields: [{ name: '代碼', kind: 'text' }], evenIfSimilar: true }, token)
  expect((await send('POST', v1(), { ...RESULT, key: ['沒有'] }, token)).status).toBe(400)
  expect((await send('POST', v1(), { name: RESULT.name, fields: RESULT.fields }, token)).status).toBe(400)
  await ok('POST', url('tables'), { name: '測試結果', fields: RESULT.fields.map(({ name, kind }) => ({ name, kind })) })
  expect((await send('POST', v1(), { ...RESULT, name: '測試結果 2026' }, token)).body.error).toContain('「測試結果」')
  const got = await Promise.all([0, 1, 2, 3, 4, 5, 6].map(make))
  expect(got.map((r) => r.status).toSorted()).toEqual([200, 200, 200, 200, 200, 429, 429])
})

test('定期檢查：沒有說明、很像別張、快到期，都提醒負責的人', async () => {
  const { token, id } = await open()
  await ok('POST', url('tables'), { name: '速度測試結果', fields: RESULT.fields.map(({ name, kind }) => ({ name, kind })) })
  await ok('POST', v1(), { ...RESULT, description: '', evenIfSimilar: true }, token)
  const news = (as = 'maker') => ok<ProgramNews>('GET', url('programs', 'news'), undefined, as)
  // 草稿還在試，不提醒。
  expect(await news()).toEqual({ due: [], tables: [] })
  await ok('PUT', v1('測試結果', 'stage'), { draft: false }, token)
  expect((await news()).tables).toMatchObject([{ table: '測試結果', noNote: true, like: '速度測試結果' }])
  expect((await news('ann')).tables).toEqual([])
  await ok('POST', url('tables', '測試結果', 'apart'), undefined, 'maker')
  await ok('PUT', url('tables', '測試結果', 'notes'), { table: '每晚的結果' }, 'maker')
  expect((await news()).tables).toEqual([])
  await pool.query(`update tabloom.programs set expires_at = now() + interval '5 days'`)
  expect((await news()).due).toMatchObject([{ id, why: 'soon' }])
  await pool.query(`update tabloom.programs set expires_at = now() - interval '1 day'`)
  expect((await send('PUT', v1('測試結果', 'rows'), { rows: [BD(1)] }, token)).body.error).toContain('到期')
  await ok('POST', url('programs', id, 'resume'), { days: 90 }, 'maker')
  await ok('PUT', v1('測試結果', 'rows'), { rows: [BD(1)] }, token)
})

test('重設密碼或離職時先停下來，不會不見；本人恢復或管理者接手，程式都不用改', async () => {
  const { token, id } = await open()
  await ok('POST', v1(), RESULT, token)
  const put = () => send('PUT', v1('測試結果', 'rows'), { rows: [BD(1)] }, token)
  expect((await send('POST', url('programs', id, 'take'))).status).toBe(409)
  await ok('POST', url('programs', id, 'pause'))
  expect((await put()).body.error).toContain('停用')
  expect((await ok<ProgramNews>('GET', url('programs', 'news'), undefined, 'maker')).due).toMatchObject([{ why: 'paused' }])
  // 管理者停得了，但不能替他恢復。
  expect((await send('POST', url('programs', id, 'resume'), {})).status).toBe(404)
  await ok('POST', url('programs', id, 'resume'), {}, 'maker')
  expect((await put()).status).toBe(200)
  await ok('PATCH', `/api/users/${ids.maker}`, { active: false })
  try {
    expect([(await put()).status, (await put()).body.error]).toEqual([401, expect.stringContaining('接手')])
    expect((await ok<ProgramNews>('GET', url('programs', 'news'))).due).toMatchObject([{ id, why: 'gone' }])
    await ok('POST', url('programs', id, 'take'))
    expect((await put()).status).toBe(200)
  } finally { await ok('PATCH', `/api/users/${ids.maker}`, { active: true }); who.maker = `tabloom_session=${(await auth.login('maker@example.com', 'correct horse battery', '127.0.0.1')).token}` }
})

test('看不到的那一筆撞到時，只說撞到了；離開又加回來的，要本人恢復才繼續', async () => {
  await ok('POST', url('tables'), { name: '訂單', fields: [{ name: '單號', kind: 'text' }, { name: '部門', kind: 'select', options: ['業務', '研發'] }, { name: '內容', kind: 'text' }] })
  await ok('POST', url('tables', '訂單', 'rules'), { kind: 'unique', fields: ['單號'] })
  await ok('POST', url('tables', '訂單', 'rows'), { values: { 單號: 'S1', 部門: '研發', 內容: '密件' } })
  await ok('PUT', url('members', ids.maker!, 'limits', '訂單'), { match: 'all', filters: [{ field: '部門', op: 'is', value: '業務' }] })
  const { token, id } = await open({ tables: [{ table: '訂單', match: ['單號'], fields: ['部門', '內容'] }], create: false })
  const hit = await send('PUT', v1('訂單', 'rows'), { rows: [{ 單號: 'S1', 部門: '業務', 內容: '蓋掉' }] }, token)
  expect([hit.status, /密件|研發/.test(hit.text)]).toEqual([409, false])
  expect((await read('訂單')).map((r: any) => r.內容)).toEqual(['密件'])
  await ok('DELETE', url('members', ids.maker!))
  expect((await send('GET', v1(), undefined, token)).status).toBe(401)
  await ok('POST', url('members'), { email: 'maker@example.com', access: 'edit' })
  expect((await send('GET', v1(), undefined, token)).body.error).toContain('停用')
  await ok('POST', url('programs', id, 'resume'), {}, 'maker')
  expect((await ok('GET', v1(), undefined, token)).tables).toHaveLength(1)
})

test('新增要先經過同意的表：先等同意，重送不會越積越多', async () => {
  await ok('POST', url('tables'), { name: '規格', fields: [{ name: '代號', kind: 'text' }, { name: '值', kind: 'number' }] })
  await ok('POST', url('tables', '規格', 'rules'), { kind: 'unique', fields: ['代號'] })
  // 先開好金鑰，這張表後來才變成重要的；先開好的照樣能用。
  const { token } = await open({ tables: [{ table: '規格', match: ['代號'], fields: ['值'] }], create: false })
  await ok('PUT', url('tables', '規格', 'gate'), { fields: [], add: true, del: false, only: null, people: [ids.owner] })
  for (const 值 of [1, 2, 2]) expect(await ok('PUT', v1('規格', 'rows'), { rows: [{ 代號: 'Z1', 值 }] }, token)).toMatchObject({ added: 0, updated: 0, waiting: 1 })
  expect((await pool.query(`select count(*)::int as n from tabloom.proposals where state = 'waiting'`)).rows).toEqual([{ n: 1 }])
  expect(await read('規格')).toEqual([])
})
