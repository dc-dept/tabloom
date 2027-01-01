import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Database } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'
import { OTHERS, routes, SEPARATE } from './routes.ts'

// 每一個 AI 工具與網址，都要有人真的拿不該碰的東西試一次；新增時沒有寫，這裡就不通過。
// 同一個要求送兩次：沒有權限的人要被擋下來、看不到也改不了；有權限的人要做得到，才知道擋住的不是寫錯的要求。
// 資料庫裡的網址在 leaks.test.ts 的 ATTEMPTS。會清空測試資料庫，說明見 api.test.ts。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_reach'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
type Method = 'GET' | 'PATCH' | 'POST' | 'PUT' | 'DELETE'
type Who = Record<string, string>

let app: Awaited<ReturnType<typeof createApp>>['app']
let db: string
/** 看得到的內容都有「密」；沒有權限的人收到的任何回應都不能有。 */
const secret = /密/
const at: Record<string, string> = {}, ids: Who = {}, cookie: Who = {}
/** able 是有權限的人，other 是沒有的。 */
const key = { able: '', other: '' }, system = { able: '', other: '' }, program = { able: '', other: '' }, sender = { able: '', other: '' }

async function call(method: Method, url: string, payload: object | undefined, headers: Record<string, string>) {
  const res = await app.inject({ method, url: encodeURI(url), payload, headers: { host: 'localhost:3000', ...headers } })
  return { status: res.statusCode, text: res.body }
}
async function ok<T = any>(method: Method, url: string, payload?: object, who = 'owner'): Promise<T> {
  const { status, text } = await call(method, url, payload, { cookie: cookie[who]! })
  expect([url, status, text.slice(0, 300)]).toEqual([url, 200, expect.anything()])
  return JSON.parse(text)
}
const inDb = (...parts: string[]) => ['/api/databases', db, ...parts].join('/')
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

beforeAll(async () => {
  const { rows } = await pool.query(`select rolname from pg_roles r where rolname like 'tabloom\\_%' and exists (select from pg_shdepend d join pg_database b on b.oid = d.dbid where d.refobjid = r.oid and b.datname = current_database())`)
  for (const r of rows) await dropRole(pool, r.rolname)
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  const started = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  app = started.app
  for (const who of ['owner', 'maker', 'limited', 'stranger', 'asker']) {
    cookie[who] = `tabloom_session=${(await started.auth.acceptInvite(await started.auth.invite(`${who}@example.com`, who === 'owner'), 'correct horse battery')).token}`
    ids[who] = (await pool.query('select id::text from tabloom.users where email = $1', [`${who}@example.com`])).rows[0].id
  }
  db = (await ok<Database>('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  await ok('POST', inDb('tables'), { name: '客戶', fields: [{ name: '名稱', kind: 'text' }] })
  await ok('POST', inDb('tables'), { name: '薪資', fields: [{ name: '編號', kind: 'text' }, { name: '窗口', kind: 'text' }, { name: '金額', kind: 'number' }, { name: '發放日', kind: 'date' }] })
  await ok('PUT', inDb('tables', '薪資', 'notes'), { table: '密的表' })
  await pool.query(`insert into ${SCHEMA}.薪資 (編號, 窗口, 金額, 發放日) select 'P-' || lpad(i::text, 3, '0'), '密窗口' || i % 5, 7000, date '2027-01-01' + i from generate_series(1, 100) i`)
  await ok('POST', inDb('tables', '薪資', 'changes'), { update: [{ id: '7', values: { 窗口: null } }] })
  await ok('POST', inDb('tables', '薪資', 'changes'), { remove: ['50'] })
  for (const [table, field] of [['客戶', '名稱'], ['薪資', '編號']] as const) await ok('POST', inDb('tables', table, 'rules'), { kind: 'unique', fields: [field] })
  for (const who of ['maker', 'limited']) await ok('POST', inDb('members'), { email: `${who}@example.com`, access: 'edit' })
  await ok('PUT', inDb('members', ids.limited!, 'limits', '薪資'), { match: 'all', filters: [], hidden: true })
  at.file = (await ok('POST', inDb('originals'), { name: '密檔.txt', data: Buffer.from('密內容').toString('base64') })).id
  // 還原之後先沒有恢復的，只有管理那個資料庫的人看得到、決定得了。
  at.held = (await pool.query(`with d as (insert into tabloom.databases overriding system value select (jsonb_populate_record(d, jsonb_build_object('id', 900000, 'owner_id', $1::text, 'name', '別的', 'schema_name', 'none', 'state', 'archived'))).* from tabloom.databases d where id = $2 returning id),
    r as (insert into tabloom.restores (at, compared) values (now(), true) returning id)
    insert into tabloom.withheld (restore_id, kind, item, database_id, who) select r.id, 'owner', d.id::text, d.id, '密的人' from r, d returning id::text`, [ids.maker, db])).rows[0].id
  const sum = { first: { table: '薪資', total: 'sum', field: '金額', match: 'all', filters: [] } }
  await ok('POST', inDb('measures'), { name: '薪資總額', recipe: sum, unit: '', note: '密說明', also: [] })

  const mine = { name: 'AI', write: true, create: true, days: 30 }
  key.able = (await ok('POST', inDb('my-keys'), { ...mine, tables: ['客戶', '薪資'] })).token
  key.other = (await ok('POST', inDb('my-keys'), { ...mine, tables: ['客戶'] }, 'limited')).token
  for (const [who, tables] of [['able', ['客戶', '薪資']], ['other', ['客戶']]] as const) system[who] = (await ok('POST', inDb('keys'), { name: who, tables })).token
  await ok('POST', inDb('skills'), { name: '別人的步驟', when: '密時候', steps: '密做法' })
  const writes = { name: '程式', create: true, remove: true, days: 30 }
  program.able = (await ok('POST', inDb('programs'), { ...writes, tables: [{ table: '薪資', match: ['編號'], fields: ['編號', '金額'] }] })).token
  program.other = (await ok('POST', inDb('programs'), { ...writes, tables: [{ table: '客戶', match: ['名稱'], fields: ['名稱'] }] }, 'limited')).token
  const made = await call('POST', '/api/v1/tables', { name: '程式的表', key: ['編號'], fields: [{ name: '編號', kind: 'text' }] }, bearer(program.able))
  expect(made).toMatchObject({ status: 200 })
  for (const who of ['able', 'other'] as const) sender[who] = (await ok('POST', '/api/feedback/keys', { name: who })).token
  at.sent = JSON.parse((await call('POST', '/api/v1/feedback', { text: '別的系統送的' }, bearer(sender.able))).text).id
  await ok('POST', '/api/feedback/sorter', { on: true })

  await ok('POST', '/api/feedback', { text: '密意見', screen: 'grid', named: true, shots: [PNG] }, 'maker')
  at.said = (await pool.query(`select id::text from tabloom.feedback where text = '密意見'`)).rows[0].id
  await pool.query(`update tabloom.feedback set state = 'done', done_at = now() where id = $1`, [at.said])
  await ok('POST', '/api/feedback', { text: '密等待', screen: 'grid', named: true }, 'maker')
  await ok('POST', '/api/people/book', { people: [{ email: 'limited@example.com', name: '密姓名', account: null, dept: null }] })
  await pool.query(`insert into tabloom.sunshine values ($1, '2020-01-01', 'tour', 30, '{}')`, [ids.maker])
  at.order = (await pool.query(`insert into tabloom.orders (user_id, dept, name, purpose) values ($1, '部門', '密申請', '用途') returning id::text`, [ids.maker])).rows[0].id
  at.view = (await ok('POST', inDb('tables', '薪資', 'views'), { name: '密畫面', config: { match: 'all', filters: [], sorts: [], hidden: [] } })).id
  await ok('POST', inDb('requests'), { access: 'view', note: '密理由' }, 'asker')
  at.item = JSON.parse((await call('GET', '/api/v1/doubts?table=薪資', undefined, bearer(key.able))).text).items[0].item
})
afterAll(async () => { await app.close(); await pool.query(`drop schema if exists ${SCHEMA} cascade`); await pool.end() })

const bearer = (token: string) => ({ authorization: `Bearer ${token}` })
/** 當作畫得出畫面的對話軟體（server/ai/inChat.ts）。 */
const drawing = (token: string) => ({ ...bearer(token), 'mcp-session-id': 'ui' })

interface Try {
  /** 對應的 AI 工具；兩個入口都會試。 */
  tool?: string
  /** 網址裡的 :table、:id 與問號後面的。 */
  at?: () => Record<string, string>
  body?: () => object
  /** 沒有擋下來、只是回答不一樣時，有權限的人才看得到的；沒有寫就是「密」。 */
  gains?: RegExp
  /** 用哪一種金鑰，沒有寫就是個人的。 */
  as?: { able: string; other: string }
}
const 薪資 = () => ({ table: '薪資' }), cells = (...v: [string, string][]) => v.map(([field, value]) => ({ field, value }))
let made = 0
/** 只認金鑰的網址與 AI 工具：拿看不到的表、別人的檔案與意見來試。沒有對應網址的工具寫成「MCP 名稱」。 */
const KEYED: Record<string, Try> = {
  'GET /api/v1/tables': { tool: 'list_tables' },
  'POST /api/v1/tables/:table/query': { tool: 'query_table', at: 薪資, body: () => ({}) },
  'GET /api/v1/tables/:table/rows/:id': { tool: 'get_row', at: () => ({ table: '薪資', id: '1' }) },
  'POST /api/v1/tables/:table/changes': { tool: 'list_changes', at: 薪資, body: () => ({ from: new Date(Date.now() - 86_400_000).toISOString() }) },
  'POST /api/v1/tables/:table/rows': { tool: 'add_rows', at: 薪資, body: () => ({ rows: [{ values: cells(['編號', 'P-901']) }] }) },
  'PATCH /api/v1/tables/:table/rows': { tool: 'update_rows', at: 薪資, body: () => ({ rows: [{ id: '1', values: cells(['金額', '1']) }] }) },
  'POST /api/v1/tables': { tool: 'create_table', body: () => ({ name: `獎金${++made}`, fields: [{ name: '給誰', kind: 'link', linkTable: '薪資' }] }) },
  'POST /api/v1/tables/:table/fields': { tool: 'change_fields', at: 薪資, body: () => ({ changes: [{ do: 'rename', field: '金額', to: '月薪' }] }) },
  'POST /api/v1/tables/:table/remove': { tool: 'remove_rows', at: 薪資, body: () => ({ ids: ['1'] }) },
  'POST /api/v1/tables/:table/restore': { tool: 'restore_rows', at: 薪資, body: () => ({}) },
  'POST /api/v1/share': { tool: 'share_with', body: () => ({ people: ['stranger@example.com'], access: 'view', tables: ['薪資'] }) },
  'GET /api/v1/doubts': { tool: 'list_doubts', at: 薪資 },
  'POST /api/v1/tables/:table/suggestions': { tool: 'suggest_fixes', at: 薪資, body: () => ({ suggestions: [{ item: at.item, do: 'ask', basis: '問一下' }] }) },
  'POST /api/v1/answers/check': { tool: 'check_answer', gains: /\\?"ok\\?":true/, body: () => ({ answer: '有 99 筆', numbers: [{ text: '99 筆', table: '薪資' }] }) },
  'POST /api/v1/tell': { tool: 'tell_keeper', body: () => ({ about: 'wrong', table: '薪資', id: '1', note: '寫錯了' }) },
  'GET /api/v1/connect': { tool: 'connect_guide', at: 薪資 },
  'POST /api/v1/connect': { tool: 'prepare_connection', body: () => ({ way: 'read', system: '報表', purpose: '看總額', tables: [{ table: '薪資' }] }) },
  'POST /api/v1/files/find': { tool: 'find_files', body: () => ({}) },
  'POST /api/v1/files/open': { tool: 'open_file', body: () => ({ file: at.file }) },
  'GET /api/v1/measures': { tool: 'list_measures' },
  'POST /api/v1/measures/work': { tool: 'work_measure', body: () => ({ name: '薪資總額' }) },
  'POST /api/v1/measures/suggest': { tool: 'suggest_measure', body: () => ({ do: 'wrong', name: '薪資總額', note: '不對' }) },
  'POST /api/v1/skills/use': { tool: 'use_skill', body: () => ({ skill: '別人的步驟' }) },
  // 本人都能教自己的 AI；給程式的金鑰不行。
  'POST /api/v1/skills': { tool: 'write_skill', as: { get able() { return key.able }, get other() { return program.able } }, body: () => ({ name: '新步驟', when: '試的時候', steps: '照做' }) },
  // 給其他系統的名單：只有開放給那一把的表。
  'GET /api/v1/access': { as: system, gains: /薪資/ },
  'POST /api/v1/access/report': { as: system, gains: /"ok":true/, body: () => ({ day: new Date().toISOString().slice(0, 10), tables: [{ name: '薪資', people: 1, rows: 100, fields: ['編號'] }], outside: [] }) },
  'MCP show_timeline': { tool: 'show_timeline', at: 薪資 },
  'MCP sort_feedback': { tool: 'sort_feedback', body: () => ({}) },
  'PUT /api/v1/tables/:table/rows': { as: program, at: 薪資, body: () => ({ rows: [{ 編號: 'P-001', 金額: 2 }] }) },
  'DELETE /api/v1/tables/:table/rows': { as: program, at: 薪資, body: () => ({ keys: ['P-002'] }) },
  'PUT /api/v1/tables/:table/stage': { as: program, at: () => ({ table: '程式的表' }), body: () => ({ draft: false }) },
  // 送意見的金鑰只查得到自己送的；別種金鑰不能拿來送。
  'GET /api/v1/feedback/:id': { as: sender, at: () => ({ id: at.sent! }) },
  'POST /api/v1/feedback': { as: { get able() { return sender.able }, get other() { return key.able } }, body: () => ({ text: '從外面送' }) },
  // 給程式的金鑰不必本人確認，所以不能給 AI 用。
  'POST /mcp': { as: { get able() { return key.able }, get other() { return program.able } }, body: () => ({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) },
}

const fill = (path: string, params: Record<string, string> = {}) => {
  const rest = { ...params }, filled = path.replace(/:(\w+)/g, (_, p: string) => { const v = rest[p]!; delete rest[p]; return v })
  const query = Object.entries(rest).map(([k, v]) => `${k}=${v}`).join('&')
  return query ? `${filled}?${query}` : filled
}
/**
 * 登入就能用的網址：沒有一起用任何資料庫的人，拿同事的東西來試。只對自己有作用的寫 own：
 * 他做了之後，同事的每一筆都不能變；回應也一樣不能有同事的內容。
 */
const MINE: Record<string, { at?: () => Record<string, string>; body?: () => object; gains?: RegExp; own?: true; /** 本來就給每個人看的。 */ says?: string }> = {
  'GET /api/me/ai': { own: true }, 'PUT /api/me/ai': { own: true, body: () => ({ on: false }) },
  'PUT /api/me/display': { own: true, body: () => ({ mode: 'dark', size: 100, density: 'normal', theme: null }) }, 'PUT /api/me/toured': { own: true, body: () => ({ chapter: null }) },
  'GET /api/groups': { own: true }, 'GET /api/access/todo': { own: true }, 'GET /api/access/whom': { own: true, says: 'owner@example.com' }, 'GET /api/questions': { own: true },
  'GET /api/restored': {}, 'POST /api/restored': { body: () => ({ give: [at.held!], leave: [] }), gains: /failed/ },
  'POST /api/people/names': { body: () => ({ emails: ['limited@example.com'] }) },
  'GET /api/sprout': { own: true }, 'GET /api/sprout/months': { own: true }, 'GET /api/sprout/thanks': { gains: /limited@/ }, 'PUT /api/sprout/room': { own: true, body: () => ({}) }, 'PUT /api/sprout/worn': { own: true, body: () => ({}) }, 'PUT /api/sprout/off': { own: true, body: () => ({ off: true }) },
  'POST /api/sprout/furniture': { own: true, body: () => ({ item: 'x' }) }, 'POST /api/sprout/skins': { own: true, body: () => ({ skin: 'x' }) },
  // 只能謝一起用資料庫的人。
  'POST /api/sprout/thanks': { body: () => ({ to: ids.limited, why: 'found' }) },
  'POST /api/usage': { own: true, body: () => ({ items: [] }) },
  'POST /api/feedback': { own: true, body: () => ({ text: '別的意見', screen: 'grid', named: true }) }, 'GET /api/feedback': {}, 'GET /api/feedback/pool': { own: true }, 'POST /api/feedback/seen': { own: true }, 'GET /api/feedback/ideas': { own: true },
  'GET /api/feedback/:id/shots/:n': { at: () => ({ id: at.said!, n: '0' }) },
  'POST /api/feedback/ideas/:id/want': { own: true, at: () => ({ id: at.said! }), body: () => ({ on: true }) },
  'POST /api/feedback/:id/open': { at: () => ({ id: at.said! }), body: () => ({ on: true }) },
  'POST /api/feedback/:id/solved': { at: () => ({ id: at.said! }), body: () => ({ solved: true, more: '' }) },
  'GET /api/orders/mine': {}, 'POST /api/orders': { own: true, body: () => ({ dept: '部門', name: '別的', purpose: '用途', secrecy: null }) }, 'DELETE /api/orders/:id': { at: () => ({ id: at.order! }) },
}

/** 和資料庫有關、要另外試的：不在名單上的人申請使用，以及刪除。 */
const APART: Record<string, { at?: () => Record<string, string>; body?: () => object; other: string; able: string; gains?: RegExp }> = {
  'GET /api/databases/:db/requests/mine': { other: 'stranger', able: 'asker', gains: /waiting/ },
  'DELETE /api/databases/:db/requests/mine': { other: 'stranger', able: 'asker' },
  // 名單上的人不能再申請，不然就能自己要求更多。
  'POST /api/databases/:db/requests': { other: 'limited', able: 'asker', body: () => ({ access: 'edit', note: '想要更多' }) },
  'DELETE /api/databases/:db/views/:id': { at: () => ({ id: at.view! }), other: 'limited', able: 'owner' },
  // 名單上的人按移除，只是自己離開，在 api.test.ts。
  'DELETE /api/databases/:db': { other: 'stranger', able: 'owner' },
}
/** 沒有權限的人不該動到的：資料本身、別人的東西、還沒同意的修改。 */
const kept = async () => JSON.stringify((await Promise.all([
  `select to_jsonb(t) as r from ${SCHEMA}.薪資 t order by id`, `select relname, relacl::text from pg_class where relnamespace = '${SCHEMA}'::regnamespace order by 1`,
  'select database_id, table_name from tabloom.drafts order by 2', 'select user_id, access, share_id from tabloom.members order by 1', 'select id, state, reply from tabloom.feedback where user_id is not null order by 1',
  'select id, user_id, state from tabloom.orders order by 1', 'select id from tabloom.views order by 1', 'select id, user_id, state from tabloom.requests order by 1', 'select id, state from tabloom.databases', 'select * from tabloom.key_changes',
].map((sql) => pool.query(sql)))).map((r) => r.rows))

/** 同一個要求：沒有權限的人做不到、也看不到；有權限的人做得到。 */
async function crosses(what: string, other: () => Promise<{ status: number; text: string }>, able: () => Promise<{ status: number; text: string }>, gains = secret) {
  const before = await kept(), no = await other(), after = await kept(), yes = await able()
  const refused = no.status >= 400 && no.status < 500 || no.text.includes('"isError":true'), done = yes.status === 200 && !yes.text.includes('"isError":true')
  const wrong: string[] = []
  if (no.status >= 500 || no.status === 429 || no.text.includes('伺服器發生錯誤')) wrong.push('沒有權限的人看到伺服器錯誤')
  if (/參數不正確|must /.test(no.text)) wrong.push('要求寫錯了，沒有試到')
  if (secret.test(no.text)) wrong.push('沒有權限的人看得到')
  if (before !== after) wrong.push('沒有權限的人改得到')
  if (!done) wrong.push('有權限的人也做不到，沒有試到')
  // 沒有擋下來時，要看得出兩個人拿到的不一樣。
  if (!refused && (gains.test(no.text) || !gains.test(yes.text))) wrong.push('沒有擋下來')
  return wrong.map((w) => `${what}：${w}\n  沒有權限 ${no.status} ${no.text.slice(0, 300)}\n  有權限 ${yes.status} ${yes.text.slice(0, 300)}`)
}

test('每一個 AI 工具與只認金鑰的網址，都拿看不到的東西試過', async () => {
  expect(Object.keys(KEYED).filter((r) => !r.startsWith('MCP ')).toSorted()).toEqual(Object.keys(OTHERS).filter((r) => OTHERS[r]![0] === 'key').toSorted())
  // 向伺服器問有哪些工具，不照程式裡的清單；畫得出畫面的對話軟體拿到的最多。
  const listed = JSON.parse((await call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, drawing(key.able))).text).result.tools as { name: string }[]
  expect(Object.values(KEYED).flatMap((t) => t.tool ?? []).toSorted()).toEqual(listed.map((t) => t.name).toSorted())
  const wrong: string[] = []
  for (const [route, { tool, as = key, gains, ...t }] of Object.entries(KEYED)) {
    const again = () => pool.query('delete from tabloom.key_changes')
    await again()
    if (!route.startsWith('MCP ')) {
      const [method, path] = route.split(' ') as [Method, string], go = (token: string) => call(method, fill(path, t.at?.()), t.body?.(), bearer(token))
      wrong.push(...await crosses(route, () => go(as.other), () => go(as.able), gains))
      await again()
    }
    if (tool) {
      const go = (token: string) => call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: { ...t.at?.(), ...t.body?.() } } }, drawing(token))
      wrong.push(...await crosses(`MCP ${tool}`, () => go(as.other), () => go(as.able), gains))
    }
  }
  expect(wrong).toEqual([])
}, 120_000)

/** 這位同事在 tabloom 的每一筆設定與紀錄。 */
const thingsOf = async (who: string) => {
  const { rows } = await pool.query<{ t: string; c: string }>(`select table_name as t, column_name as c from information_schema.columns where table_schema = 'tabloom' and column_name ~ '(^|_)user_id$' union all select 'users', 'id' order by 1, 2`)
  return Object.fromEntries(await Promise.all(rows.map(async ({ t, c }) => [t, (await pool.query(`select to_jsonb(x) as r from tabloom.${t} x where ${c} = $1 order by x::text`, [ids[who]])).rows.map((r) => r.r)])))
}
test('每一個登入就能用的網址，都拿同事的東西試過', async () => {
  expect(Object.keys(MINE).toSorted()).toEqual(Object.keys(OTHERS).filter((r) => OTHERS[r]![0] === 'me').toSorted())
  const wrong: string[] = []
  for (const [route, t] of Object.entries(MINE)) {
    const [method, path] = route.split(' ') as [Method, string], go = (who: string) => call(method, fill(path, t.at?.()), t.body?.(), { cookie: cookie[who]! })
    const before = await thingsOf('maker')
    if (t.own) {
      const { status, text } = await go('stranger')
      if (status >= 500 || secret.test(text) || /@example/.test([t.says, 'stranger@example.com'].reduce<string>((x, w) => (w ? x.replaceAll(w, '') : x), text))) wrong.push(`${route} ${status} ${text.slice(0, 300)}`)
    } else wrong.push(...await crosses(route, () => go('stranger'), async () => { expect([route, await thingsOf('maker')]).toEqual([route, before]); return go('maker') }, t.gains))
    if (t.own) expect([route, await thingsOf('maker')]).toEqual([route, before])
  }
  expect(wrong).toEqual([])
})

test('申請使用與刪除資料庫，也拿別人的試過', async () => {
  expect(Object.keys(APART).toSorted()).toEqual(SEPARATE.toSorted())
  const wrong: string[] = []
  for (const [route, t] of Object.entries(APART)) {
    const [method, path] = route.split(' ') as [Method, string], go = (who: string) => call(method, fill(path, { db, ...t.at?.() }), t.body?.(), { cookie: cookie[who]! })
    wrong.push(...await crosses(route, () => go(t.other), () => go(t.able), t.gains))
  }
  expect(wrong).toEqual([])
})

test('程式裡真的開著的網址，和檢查用的清單一樣', () => {
  const at: string[] = [], open: string[] = [], known = new Set(routes())
  for (const line of app.printRoutes({ commonPrefix: false }).split('\n')) {
    const found = /^((?:[│ ] {3})*)[├└]── (.*?)(?: \(([A-Z, ]+)\))?$/.exec(line)
    if (!found) continue
    const depth = found[1]!.length / 4
    at.splice(depth, Infinity, found[2]!)
    for (const m of found[3]?.split(', ') ?? []) if (m !== 'HEAD') open.push(`${m} ${at.join('')}`)
  }
  expect(open.length).toBeGreaterThan(400)
  // 網頁的檔案、用變數寫網址的登出，以及不能用 GET 打開的 MCP。
  expect(open.filter((r) => !/^(GET|OPTIONS) \/?\*?$/.test(r) && !known.has(r)).toSorted()).toEqual(['DELETE /mcp', 'GET /mcp', 'POST /api/logout'])
})
