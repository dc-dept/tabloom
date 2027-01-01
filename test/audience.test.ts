import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'

// 資料給其他系統時附上誰看得到。標準答案是本人自己打開看到的：名單說他看得到的，他自己看到的一定一樣。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_audience', ISSUER = 'https://sso.example.com'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const target = { name: '名單測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password }
const PEOPLE = ['ann', 'ben', 'cat', 'dan', 'eve'] as const

let app: Awaited<ReturnType<typeof createApp>>['app'], auth: Awaited<ReturnType<typeof createApp>>['auth'], db = '', key = ''
const cookie: Record<string, string> = {}, ids: Record<string, string> = {}
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
async function send(method: Method, path: string, payload?: object, as = 'owner') {
  const res = await app.inject({ method, url: encodeURI(path), payload, headers: { host: 'localhost:3000', ...(as.startsWith('tabloom_') ? { authorization: `Bearer ${as}` } : { cookie: cookie[as] }) } })
  return { status: res.statusCode, body: res.json() }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, body } = await send(...args)
  expect([status, body.error]).toEqual([200, undefined])
  return body
}
const at = (...parts: string[]) => ['/api/databases', db, ...parts].join('/')
interface Access { version: string; lists: Record<string, { people: { issuer: string; sub: string }[]; everyone?: true; except?: { issuer: string; sub: string }[] }> }
interface Given { access: Access & { whole: string; fields: Record<string, string> }; rows: { id: string; list: string; values: Record<string, unknown> }[] }
const given = (table: string, more: object = {}) => ok<Given>('POST', `/api/v1/tables/${table}/query`, { lists: true, limit: 500, ...more }, key)
const now = () => ok<Access & { tables: { name: string; whole: string; fields: Record<string, string> }[] }>('GET', '/api/v1/access', undefined, key)
/** 這份名單上有誰。 */
const on = (access: Access, list: string) => access.lists[list]!.people.map((p) => p.sub.slice(3)).sort()
const limit = (who: string, table: string, body: object) => ok('PUT', at('members', ids[who]!, 'limits', table), { match: 'all', filters: [], ...body })
const openKey = async (tables: string[]) => { key = (await ok('POST', at('keys'), { name: '報表', tables })).token }

const clear = async () => {
  const { rows } = await pool.query<{ r: string }>(`select rolname as r from pg_roles where rolname like 'tabloom\\_%' and rolname <> 'tabloom_everyone' and has_schema_privilege(rolname, '${SCHEMA}', 'usage') and not rolsuper`).catch(() => ({ rows: [] }))
  for (const { r } of rows) await dropRole(pool, r, true)
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
}
beforeAll(async () => {
  await clear()
  await pool.query('drop schema if exists tabloom cascade')
  const created = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  // 這些測試不看敏感欄位的建議（test/grades.test.ts 在看），所以先關掉，分享給群組時才不會自動收起來。
  await pool.query(`insert into tabloom.grade_policy (policy) values ('{"topics":[],"words":[]}')`)
  ;({ app, auth } = created)
  for (const name of ['owner', ...PEOPLE]) cookie[name] = `tabloom_session=${(await created.auth.acceptInvite(await created.auth.invite(`${name}@example.com`, name === 'owner'), 'correct horse battery')).token}`
  for (const r of (await pool.query<{ id: string; email: string }>('select id::text, email from tabloom.users')).rows) ids[r.email.split('@')[0]!] = r.id
  // eve 沒有用公司帳號登入過，認不出來。
  await pool.query(`update tabloom.users set oidc_issuer = $1, oidc_subject = 'id-' || split_part(email, '@', 1) where email <> 'eve@example.com'`, [ISSUER])
})
beforeEach(async () => {
  await pool.query('delete from tabloom.databases; delete from tabloom.groups')
  await clear()
  await pool.query(`create schema ${SCHEMA}; set search_path to ${SCHEMA};
    create table "客戶" (id bigint generated always as identity primary key, "名稱" text, "等級" text);
    create table "訂單" (id bigint generated always as identity primary key, "單號" text, "部門" text, "金額" numeric, "成本" numeric, "日期" date, "客戶" bigint references "客戶", "1月" numeric, "2月" numeric);
    insert into "客戶" ("名稱", "等級") values ('甲', 'A'), ('乙', 'B');
    insert into "訂單" ("單號", "部門", "金額", "成本", "日期", "客戶", "1月", "2月") values ('O1', '業務', 100, 60, '2026-01-01', 1, 1, 2), ('O2', '研發', 200, 90, '2026-01-02', 2, 3, 4), ('O3', '業務', 300, 10, '2026-01-03', 2, 5, 6); reset search_path`)
  db = (await ok('POST', '/api/databases', target)).id
  for (const name of ['ann', 'ben', 'cat', 'eve']) await ok('POST', at('members'), { email: `${name}@example.com`, access: 'view' })
  const { id } = await ok('POST', '/api/groups', { name: '業務部' })
  await ok('POST', `/api/groups/${id}/people`, { emails: ['dan@example.com'] })
  await ok('POST', at('groups'), { group: id, access: 'view' })
  await openKey(['訂單', '客戶'])
})
afterAll(async () => { await app.close(); await clear(); await pool.end() })

/** 名單說看得到的每一格，都和本人用自己的 AI 金鑰看到的一樣；回傳一共比了幾格。 */
async function same(tables: string[], people: readonly string[]) {
  let cells = 0
  for (const who of people) {
    for (const table of tables) {
      const { access, rows } = await given(table)
      const sees = rows.filter((r) => on(access, r.list).includes(who))
      const own = await send('POST', `/api/v1/tables/${table}/query`, { limit: 500 }, await mineOf(who, table))
      if (own.status !== 200) { expect(sees, `${who} ${table}`).toEqual([]); continue }
      const theirs = new Map((own.body as Given).rows.map((r) => [r.id, r.values]))
      expect(sees.map((r) => r.id).sort(), `${who} ${table}`).toEqual([...theirs.keys()].sort())
      for (const r of sees) for (const [f, list] of Object.entries(access.fields)) if (on(access, list).includes(who)) { expect(theirs.get(r.id)![f], `${who} ${table} ${r.id} ${f}`).toEqual(r.values[f]); cells++ }
    }
  }
  return cells
}
/** 本人的金鑰；看不到那張表時開不了，就用一把不存在的。 */
const mineOf = async (who: string, table: string, tables = ['訂單', '客戶']): Promise<string> => {
  const made = await send('POST', at('my-keys'), { name: `${who} ${table}`, tables, write: false, create: false, days: 30 }, who)
  return made.status === 200 ? made.body.token as string : tables.length > 1 ? mineOf(who, table, [table]) : 'tabloom_none'
}

test('每一筆與每一欄都附名單：只看得到幾筆、看不到某一欄、整張看不到、透過群組，都和本人看到的一樣', async () => {
  await limit('ann', '訂單', { filters: [{ field: '部門', op: 'is', value: '業務' }] })
  await limit('ben', '訂單', { columns: { 成本: 'hide', 金額: 'mask' } })
  await limit('cat', '客戶', { hidden: true })
  const { access, rows } = await given('訂單')
  expect(rows.map((r) => on(access, r.list))).toEqual([['ann', 'ben', 'cat', 'dan', 'owner'], ['ben', 'cat', 'dan', 'owner'], ['ann', 'ben', 'cat', 'dan', 'owner']])
  expect([on(access, access.whole), on(access, access.fields['成本']!), on(access, access.fields['金額']!), on(access, access.fields['單號']!)]).toEqual([['ben', 'cat', 'dan', 'owner'], ['ann', 'cat', 'dan', 'owner'], ['ann', 'cat', 'dan', 'owner'], ['ann', 'ben', 'cat', 'dan', 'owner']])
  // 看不到客戶的人，也不能從訂單看到客戶的名稱。
  expect(on(access, access.fields['客戶']!)).toEqual(['ann', 'ben', 'dan', 'owner'])
  // 每一筆只帶編號，同樣的人是同一個編號；名單上只有登入服務的編號，沒有 email。
  expect(rows[0]!.list).toBe(rows[2]!.list)
  expect(JSON.stringify(access)).not.toContain('@example.com')
  expect(access.lists[rows[0]!.list]!.people[0]).toEqual({ issuer: ISSUER, sub: 'id-ann' })
  expect(await same(['訂單', '客戶'], ['ann', 'ben', 'cat', 'dan'])).toBeGreaterThan(60)
})

test('帶出來的、統計的、累計的與攤開的欄位：只看得到一部分的人看到的會不同，就不列他', async () => {
  await ok('PUT', at('tables', '訂單', 'fields', '客戶', 'lookups'), { fields: ['等級'] })
  await ok('PUT', at('tables', '客戶', 'rollups'), { name: '訂單合計', rollup: { table: '訂單', link: '客戶', total: { op: 'sum', field: '金額' } } })
  await ok('PUT', at('tables', '訂單', 'formulas'), { name: '累計', formula: { first: '金額', steps: [], running: { by: '日期' } } })
  const { columns, dated, by, values, name } = await ok('POST', at('tables', '訂單', 'spread', 'suggest'), { fields: ['1月', '2月'] })
  await ok('POST', at('tables', '訂單', 'spread'), { columns, dated, by, values, name })
  await openKey(['訂單', '客戶'])
  await limit('ann', '訂單', { filters: [{ field: '部門', op: 'is', value: '業務' }] })
  await limit('ben', '客戶', { columns: { 等級: 'hide' } })
  await limit('cat', '客戶', { filters: [{ field: '名稱', op: 'is', value: '甲' }] })
  const orders = (await given('訂單')).access, clients = (await given('客戶')).access, borrowed = Object.keys(orders.fields).find((f) => f.includes('等級'))!
  expect(on(orders, orders.fields['累計']!)).toEqual(['ben', 'cat', 'dan', 'owner'])
  expect(on(orders, orders.fields['1月']!)).toEqual(['ann', 'ben', 'cat', 'dan', 'owner'])
  expect(on(orders, orders.fields[borrowed]!)).toEqual(['ann', 'dan', 'owner'])
  expect(on(clients, clients.fields['訂單合計']!)).toEqual(['ben', 'cat', 'dan', 'owner'])
  expect(await same(['訂單', '客戶'], ['ann', 'ben', 'cat', 'dan'])).toBeGreaterThan(60)
})

test('權限或名單上的人變了，版本就不同；資料自己改了不算', async () => {
  const first = await now()
  expect([first.tables.map((t) => t.name).sort(), (await given('訂單')).access.version]).toEqual([['客戶', '訂單'], first.version])
  await pool.query(`update ${SCHEMA}."訂單" set "金額" = 999 where id = 1`)
  const versions = [first.version], next = async () => { versions.push((await now()).version); expect(new Set(versions).size).toBe(versions.length) }
  expect((await now()).version).toBe(first.version)
  await limit('ann', '訂單', { filters: [{ field: '部門', op: 'is', value: '業務' }] }); await next()
  await limit('ann', '訂單', { filters: [{ field: '部門', op: 'is', value: '研發' }] }); await next()
  await limit('ben', '訂單', { columns: { 成本: 'hide' } }); await next()
  await ok('DELETE', at('members', ids.cat!)); await next()
  expect(on(...await (async () => { const a = await now(); return [a, a.tables[0]!.whole] as const })())).not.toContain('cat')
  // 帳號停用、離開群組，都馬上不在名單上。
  await pool.query('update tabloom.users set active = false where id = $1', [ids.ben]); await next()
  await pool.query('update tabloom.users set active = true where id = $1', [ids.ben])
  await pool.query('delete from tabloom.group_members where user_id = $1', [ids.dan]); await next()
  const { access, rows } = await given('訂單')
  expect(rows.map((r) => on(access, r.list))).toEqual([['ben', 'owner'], ['ann', 'ben', 'owner'], ['ben', 'owner']])
})

test('分享給全公司：名單寫明每個人，另外列出例外；說不出例外是誰時只列認得的人', async () => {
  /** 全公司的名單是例外的人，不是全公司就是 null。 */
  const but = (access: Access, list: string) => access.lists[list]!.everyone ? access.lists[list]!.except!.map((p) => p.sub.slice(3)) : null
  const orders = async () => { const { access, rows } = await given('訂單'); return { version: access.version, whole: but(access, access.whole), cost: but(access, access.fields['成本']!), rows: rows.map((r) => but(access, r.list)), people: on(access, access.whole), access } }
  const login = async (name: string) => { await auth.loginWith({ issuer: ISSUER, subject: `id-${name}`, email: `${name}@example.com` }); ids[name] = (await pool.query(`select id::text from tabloom.users where email = $1`, [`${name}@example.com`])).rows[0].id; cookie[name] = `tabloom_session=${(await auth.startSession(ids[name]!)).token}`; await ok('GET', '/api/databases', undefined, name) }
  expect(await orders()).toMatchObject({ whole: null, cost: null })
  await ok('POST', at('groups'), { group: (await ok('POST', '/api/groups', { name: '', claim: '*' })).id, access: 'view' })
  await limit('ann', '訂單', { columns: { 成本: 'hide' } })
  await limit('cat', '訂單', { filters: [{ field: '部門', op: 'is', value: '業務' }] })
  // eve 認不出來，但她也看得到全部，所以還寫得出全公司。
  const first = await orders()
  expect(first).toMatchObject({ whole: ['cat'], cost: ['ann'], rows: [[], ['cat'], []], people: ['ann', 'ben', 'dan', 'owner'] })
  // 收起來之後說不出她是誰，成本就不寫全公司；其他的不受影響。
  await limit('eve', '訂單', { columns: { 成本: 'hide' } })
  expect(await orders()).toMatchObject({ whole: ['cat'], cost: null })
  // 移除過、卻認不出來的人：整個都不寫。沒有移除紀錄的外部人員不影響。
  await ok('DELETE', at('members', ids.eve!))
  expect(await orders()).toMatchObject({ whole: null, cost: null })
  await pool.query('delete from tabloom.blocked where user_id = $1', [ids.eve])
  const open = await orders()
  expect(open).toMatchObject({ whole: ['cat'], cost: ['ann'] })
  // 多一個人第一次登入，名單上有他，版本不變；停用之後列在例外，版本不同。
  await login('fay')
  const more = await orders()
  expect([more.version, more.access.whole, more.people]).toEqual([open.version, open.access.whole, ['ann', 'ben', 'dan', 'fay', 'owner']])
  await pool.query('update tabloom.users set active = false where id = $1', [ids.fay])
  const less = await orders()
  expect([less.version === open.version, less.whole]).toEqual([false, ['cat', 'fay']])
  // 跟著部門、比較嚴的群組：還沒登入過的人可能在裡面，所以看不到的那一欄不寫全公司。
  const strict = (await ok('POST', '/api/groups', { name: '外包', claim: '/外包' })).id
  await ok('POST', at('groups'), { group: strict, access: 'view' })
  expect(await orders()).toMatchObject({ whole: ['cat', 'fay'], cost: ['ann', 'fay'] })
  const share = (await pool.query('select id::text from tabloom.shares where group_id = $1', [strict])).rows[0].id
  await ok('PUT', at('members', `group:${share}`, 'limits', '訂單'), { match: 'all', filters: [], columns: { 成本: 'hide' } })
  expect(await orders()).toMatchObject({ whole: ['cat', 'fay'], cost: null })
  // 換過登入服務、或停用的人沒有編號，也說不出例外是誰。
  for (const change of [`oidc_issuer = 'https://old.example.com'`, 'oidc_issuer = null, oidc_subject = null']) {
    await pool.query(`update tabloom.users set ${change} where id = $1`, [ids.fay])
    expect(await orders()).toMatchObject({ whole: null })
  }
  await pool.query('delete from tabloom.users where id = $1', [ids.fay])
  expect(await same(['訂單', '客戶'], ['ann', 'ben', 'cat', 'dan'])).toBeGreaterThan(60)
})

test('只有其他系統的查詢金鑰能要名單；合計與分組附不了名單，要說清楚', async () => {
  const own = await mineOf('ann', '訂單')
  expect((await send('GET', '/api/v1/access', undefined, own)).status).toBe(403)
  expect((await send('POST', '/api/v1/tables/訂單/query', { lists: true }, own)).status).toBe(403)
  for (const body of [{ groupBy: { field: '部門' } }, { totals: [{ field: '金額', op: 'sum' }] }]) expect((await send('POST', '/api/v1/tables/訂單/query', { lists: true, ...body }, key)).status).toBe(400)
  // 沒有要的時候，和以前一樣。
  const plain = await ok('POST', '/api/v1/tables/訂單/query', {}, key)
  expect(['access' in plain, 'list' in plain.rows[0]]).toEqual([false, false])
  // 只給金鑰看得到的：沒有開放的表與欄位，名單裡也沒有名稱。
  await ok('POST', at('keys'), { name: '只有訂單', tables: ['訂單'] }).then((k) => { key = k.token })
  const only = await now()
  expect([only.tables.map((t) => t.name), Object.keys(only.tables[0]!.fields).includes('客戶')]).toEqual([['訂單'], false])
})

test('群組設了每個人只看自己的：同一個帳號，每個人的名單仍然分開', async () => {
  await pool.query('delete from tabloom.members where user_id = $1', [ids.cat])
  const { groups: [g] } = await ok('GET', '/api/groups'), { groups: [share] } = await ok('GET', at('members'))
  await ok('POST', `/api/groups/${g.id}/people`, { emails: ['cat@example.com'] })
  await ok('POST', at('tables', '訂單', 'fields'), { name: '業務', kind: 'person' })
  await pool.query(`update ${SCHEMA}."訂單" set "業務" = case id when 1 then 'cat@example.com' when 2 then 'dan@example.com' end`)
  await openKey(['訂單', '客戶'])
  await ok('PUT', at('members', `group:${share.id}`, 'limits', '訂單'), { match: 'all', filters: [{ field: '業務', op: 'isMe' }] })
  const { access, rows } = await given('訂單')
  expect(rows.map((r) => on(access, r.list))).toEqual([['ann', 'ben', 'cat', 'owner'], ['ann', 'ben', 'dan', 'owner'], ['ann', 'ben', 'owner']])
  expect(await same(['訂單', '客戶'], ['ann', 'ben', 'cat', 'dan'])).toBeGreaterThan(40)
})

test('分享給全公司、每個人只看自己的：自己的那一筆只列他，不會寫成全公司；沒有限制的表照樣寫', async () => {
  await pool.query('delete from tabloom.members where user_id = $1', [ids.cat])
  await ok('POST', at('groups'), { group: (await ok('POST', '/api/groups', { name: '', claim: '*' })).id, access: 'view' })
  await ok('POST', at('tables', '訂單', 'fields'), { name: '業務', kind: 'person' })
  await pool.query(`update ${SCHEMA}."訂單" set "業務" = 'cat@example.com' where id = 1`)
  await openKey(['訂單', '客戶'])
  const share = (await pool.query(`select s.id::text from tabloom.shares s join tabloom.groups g on g.id = s.group_id where g.claim = '*'`)).rows[0].id
  await ok('PUT', at('members', `group:${share}`, 'limits', '訂單'), { match: 'all', filters: [{ field: '業務', op: 'isMe' }] })
  const orders = await given('訂單'), clients = await given('客戶')
  expect(orders.rows.map((r) => [orders.access.lists[r.list]!.everyone, on(orders.access, r.list).includes('cat')])).toEqual([[undefined, true], [undefined, false], [undefined, false]])
  expect(clients.access.lists[clients.access.whole]!.everyone).toBe(true)
  expect(await same(['訂單', '客戶'], ['ann', 'ben', 'cat', 'dan'])).toBeGreaterThan(40)
})
