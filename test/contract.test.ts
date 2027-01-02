import { readdirSync, readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { dropRole } from '../server/access/roles.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'

// 和其他系統的介面約定（docs/contract.md）：實際呼叫 /api/v1，和 contract/v1/ 的範例比。內容都是虛構的。
// 這裡對不上，就是改到了別的系統正在用的東西：先看約定的「要改的時候」，不要直接改範例。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_contract_test', HOME = 'https://tabloom.example.com'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const DIR = new URL('../contract/v1/', import.meta.url)

interface Example { about: string; key?: 'wrong' | 'busy' | 'expired' | 'part' | 'more' | 'lists' | 'company'; request: { method: 'GET' | 'POST'; path: string; body?: object }; status: number; headers?: Record<string, string>; body: unknown }
const examples = Object.fromEntries(readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => [f.slice(0, -5), JSON.parse(readFileSync(new URL(f, DIR), 'utf8')) as Example]))

let made: Awaited<ReturnType<typeof createApp>>, db = '', cookie = '', until = ''
/** 各種金鑰；沒有寫的用 main。 */
const keys = { main: '', wrong: 'tabloom_wrong', busy: '', expired: '', part: '', more: '', lists: '', company: '' }
const at = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
async function ok<T = any>(method: 'POST' | 'PUT' | 'GET', url: string, payload?: object): Promise<T> {
  const res = await made.app.inject({ method, url, payload, headers: { host: 'tabloom.example.com', cookie } })
  expect([res.statusCode, res.statusCode === 200 ? '' : res.body]).toEqual([200, ''])
  return res.json()
}
const v1 = async (path: string, body?: object, key = keys.main, app = made.app, method: 'GET' | 'POST' = body ? 'POST' : 'GET') => {
  const res = await app.inject({ method, url: `/api/v1${path.split('/').map((p) => encodeURIComponent(decodeURIComponent(p))).join('/')}`, payload: body, headers: { host: 'tabloom.example.com', authorization: `Bearer ${key}` } })
  return { status: res.statusCode, headers: res.headers, body: res.json() }
}

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}; set search_path to ${SCHEMA};
    create table "地點" (id bigint generated always as identity primary key, "名稱" text not null);
    create table "設備" (id bigint generated always as identity primary key, "名稱" text not null, "數量" numeric, "校驗日" date, "在用" boolean, "序號" numeric, "地點" bigint references "地點", "保管人" text, "採購價" numeric, "備註" text);
    create table "規格" (id bigint generated always as identity primary key, "型號" text, "最小" numeric, "典型" numeric, "最大" numeric, "規格上限" numeric);
    create table "料件" (id int generated always as identity primary key, "品名" text not null, "料號" text, "單位" text);
    create table "用料表" (id int generated always as identity primary key, "上層" int references "料件" on delete cascade, "用料" int references "料件" on delete cascade, "用量" numeric);
    create table "工時紀錄" (id bigint generated always as identity primary key, "名稱" text, "小組" text, "工時" numeric, "日期" date);
    create table "課程" (id int primary key, "名稱" text);
    create table "報名" (id int primary key, "課程" int references "課程", "人數" numeric);
    create table "測試紀錄" (id int primary key, "項目" text, "次數" numeric, "累計讀取量" numeric);
    create table "很多筆" (id int primary key, "名稱" text);
    create table "沒有主鍵" ("名稱" text);
    create table "沒有開放" (id int primary key, "名稱" text);
    create table "報價" (id bigint generated always as identity primary key, "單號" text, "部門" text, "成本" numeric, "底價" numeric);
    insert into "報價" ("單號", "部門", "成本", "底價") values ('Q-1', '業務', 60, 50), ('Q-2', '研發', 90, 80);
    insert into "地點" ("名稱") values ('一號實驗室'), ('二號實驗室');
    insert into "設備" ("名稱", "數量", "校驗日", "在用", "序號", "地點", "保管人", "採購價", "備註") values
      ('示波器', 2, '2027-03-01', true, 1001, 1, '林小安', 120000, null),
      ('恆溫箱', 1.5, null, false, 12345678901234567890, 2, '陳大文', 88000, '門把鬆了'),
      ('電源供應器', null, null, null, null, null, null, null, null);
    insert into "規格" ("型號", "最小", "典型", "最大", "規格上限") values ('A-100', 3.6, 4.2, 5.3, 5);
    insert into "料件" ("品名", "料號", "單位") values ('檯燈', 'L-1', '個'), ('燈頭', 'L-2', '個'), ('燈座', 'L-3', '個'), ('螺絲', 'L-4', '個'), ('展示架', 'L-5', '個'), ('層板', 'L-6', '片');
    insert into "用料表" ("上層", "用料", "用量") values (1, 2, 1), (1, 3, 1), (2, 4, 2), (3, 4, 4), (5, 6, null);
    insert into "工時紀錄" ("名稱", "小組", "工時", "日期") values ('甲', '北組', 6.5, '2026-12-01'), ('乙', '南組', 3, '2026-12-31'), ('丙', '北組', 1, '2026-11-30');
    insert into "課程" values (1, '焊接入門'); insert into "報名" values (1, 1, 2), (2, 1, 30);
    insert into "測試紀錄" select i, 'T-' || lpad(i::text, 3, '0'), i, 1 from generate_series(1, 200) i; insert into "測試紀錄" values (201, null, 3, 12345678901234567890);
    insert into "很多筆" select i, '第 ' || i || ' 筆' from generate_series(1, 501) i;
    insert into "沒有主鍵" values ('只能看'); insert into "沒有開放" values (1, '不能看到');
    reset search_path`)
  made = await createApp({ pool, secret: 'x'.repeat(32), url: HOME })
  cookie = `tabloom_session=${(await made.auth.acceptInvite(await made.auth.invite('owner@example.com', true), 'correct horse battery')).token}`
  db = (await ok('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  for (const f of [{ name: '狀態', kind: 'select', options: ['可借', '維修中'] }, { name: '標籤', kind: 'multi', options: ['共用', '需預約'] }, { name: '可搬到', kind: 'links', linkTable: '地點' }]) await ok('POST', at('tables', '設備', 'fields'), f)
  await ok('POST', at('tables', '設備', 'changes'), { update: [{ id: '1', values: { 狀態: '可借', 標籤: '共用\n需預約', 可搬到: '1\n2' } }, { id: '2', values: { 狀態: '維修中', 標籤: '共用', 可搬到: '1' } }] })
  await ok('PUT', at('tables', '設備', 'notes'), { table: '實驗室共用的設備', fields: { 數量: '單位是台' } })
  const clock = { today: new Intl.DateTimeFormat('sv').format(), timeZone: 'UTC' }
  until = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10)
  await ok('PUT', at('tables', '設備', 'sign'), { text: '盤點中', until, clock })
  await ok('PUT', at('tables', '規格', 'sets'), { sets: [{ id: 'a', name: '功耗範圍', parts: [{ field: '最小' }, { field: '典型', before: ' / ' }, { field: '最大', before: ' / ' }] }] })
  await ok('PUT', at('tables', '規格', 'marks'), { marks: [{ field: '最大', op: 'gt', than: { field: '規格上限' }, color: 1, row: false, says: '超過規格' }] })
  const hours = { table: '工時紀錄', total: 'sum', field: '工時', match: 'all', filters: [], date: '日期' }, count = { table: '工時紀錄', total: 'count', match: 'all', filters: [], date: '日期' }
  await ok('POST', at('measures'), { name: '有效工時', recipe: { first: hours }, unit: '小時', note: '不含請假', also: ['實際工時'] })
  await ok('POST', at('measures'), { name: '平均工時', recipe: { first: hours, then: { op: 'over', piece: count } }, unit: '小時', note: '', also: [] })
  await ok('PUT', at('tables', '課程', 'rollups'), { name: '總人數', rollup: { table: '報名', link: '課程', total: { op: 'sum', field: '人數' } } })
  for (const [name, field] of [['測試次數', '次數'], ['總讀取量', '累計讀取量']]) await ok('POST', at('measures'), { name, recipe: { first: { table: '測試紀錄', total: 'sum', field, match: 'all', filters: [] } }, unit: '次', note: '', also: [] })
  const open = (name: string, tables: string[], limits = {}) => ok<{ token: string }>('POST', at('keys'), { name, tables, ...(Object.keys(limits).length && { limits }) })
  keys.main = (await open('報表', ['地點', '設備', '規格', '料件', '用料表', '工時紀錄', '很多筆', '沒有主鍵'], { 設備: { match: 'all', filters: [], columns: { 保管人: 'mask', 採購價: 'hide' } } })).token
  keys.busy = (await open('太頻繁', ['地點'])).token
  keys.expired = (await open('到期的', ['地點'])).token
  await pool.query(`update tabloom.keys set expires_at = now() - interval '1 minute' where name = '到期的'`)
  keys.part = (await open('只看北組', ['工時紀錄', '報名', '課程'], { 報名: { match: 'all', filters: [{ field: '人數', op: 'lt', value: '10' }] }, 工時紀錄: { match: 'all', filters: [{ field: '小組', op: 'is', value: '北組' }] } })).token
  keys.more = (await open('測試結果', ['測試紀錄'])).token
  await pool.query(`update tabloom.keys set expires_at = '2099-01-01T00:00:00Z' where name = '測試結果'`)
  // 名單：小安只看得到業務的，小文看不到成本；底價是機密。
  const people: Record<string, object> = { 1001: { match: 'all', filters: [{ field: '部門', op: 'is', value: '業務' }] }, 1002: { match: 'all', filters: [], columns: { 成本: 'hide' } }, 1003: {} }
  for (const [sub, limit] of Object.entries(people)) {
    const email = `p${sub}@example.com`
    await made.auth.acceptInvite(await made.auth.invite(email, false), 'correct horse battery')
    const { rows: [u] } = await pool.query<{ id: string }>(`update tabloom.users set oidc_issuer = 'https://sso.example.com', oidc_subject = $2 where email = $1 returning id::text`, [email, sub])
    await ok('POST', at('members'), { email, access: 'view' })
    if (Object.keys(limit).length) await ok('PUT', at('members', u!.id, 'limits', '報價'), limit)
  }
  await ok('PUT', at('tables', '報價', 'fields', '底價', 'sealed'), { sealed: true })
  keys.lists = (await open('附名單', ['報價'])).token
  // 地點分享給全公司，只有小文看不到。
  await ok('POST', at('groups'), { group: (await ok('POST', '/api/groups', { name: '', claim: '*' })).id, access: 'view', hidden: (await ok('GET', at('tables'))).tables.map((t: { name: string }) => t.name).filter((n: string) => n !== '地點') })
  const { rows: [second] } = await pool.query<{ id: string }>(`select id::text from tabloom.users where oidc_subject = '1002'`)
  await ok('PUT', at('members', second!.id, 'limits', '地點'), { match: 'all', filters: [], hidden: true })
  keys.company = (await open('全公司', ['地點'])).token
})
afterAll(async () => {
  for (const r of (await pool.query<{ username: string }>('select username from tabloom.keys union select username from tabloom.members where username like \'tabloom\\_%\'').catch(() => ({ rows: [] }))).rows) await dropRole(pool, r.username, true)
  await made?.app.close()
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
  await pool.end()
})

/** 沒有設定、沒有發生時就不該出現的。回應裡有、範例沒有，也算不一樣。 */
const ONLY_WHEN = ['nextOffset', 'notices', 'sets', 'rules', 'options', 'alsoCalled', 'cannot', 'partial', 'groups', 'groupCount', 'mustSay', 'keyExpires', 'everyone', 'except']
/** 給人看的說明：約定只保證有，文字會改。 */
const WORDS = ['problems', 'confidentialNote', 'error', 'how', 'when', 'cannot', 'partial', 'mustSay']
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const said = (v: unknown) => (Array.isArray(v) ? v.length > 0 && v.every((x) => typeof x === 'string' && x) : typeof v === 'string' && !!v)
/** 只留下約定保證的：範例有寫的、不該出現卻出現的，以及一筆裡的每一欄。多出來的別的內容，對方本來就要能略過。 */
function kept(example: unknown, actual: unknown, key = ''): unknown {
  if (WORDS.includes(key) && said(example) && said(actual)) return example
  if (Array.isArray(example) && Array.isArray(actual)) return actual.map((v, i) => kept(example[Math.min(i, example.length - 1)], v))
  if (!isObject(example) || !isObject(actual)) return actual
  return Object.fromEntries(Object.entries(actual).filter(([k]) => key === 'values' || k in example || ONLY_WHEN.includes(k)).map(([k, v]) => [k, kept(example[k], v, k)]))
}
/** 名單與版本的編號照出現的順序換成「名單 1」「版本」；同一個編號仍然是同一個。 */
function named(body: unknown) {
  const text = JSON.stringify(body), version = /"version":"([\w-]+)"/.exec(text)?.[1]
  const lists = [...new Set([...text.matchAll(/"(?:whole|list)":"([\w-]+)"|"([\w-]+)":\{"people"/g)].map((m) => m[1] ?? m[2]!))]
  return lists.reduce((t, id, i) => t.replaceAll(`"${id}"`, `"名單 ${i + 1}"`), version ? text.replace(`"${version}"`, '"版本"') : text)
}
/** 每次執行都不同的換成範例的寫法：資料庫編號、告示的最後一天、名單的編號。 */
const steady = (body: unknown) => JSON.parse(named(body).replaceAll(`${HOME}/#${db}`, `${HOME}/#3`).replaceAll(until, '2027-01-31')) as unknown

async function call(e: Example, app = made.app) {
  // 回報的日期只收最近幾天的，所以換成今天。
  const sent = e.request.body && 'day' in e.request.body ? { ...e.request.body, day: new Date().toISOString().slice(0, 10) } : e.request.body
  const res = await v1(e.request.path, sent, keys[e.key ?? 'main'], app, e.request.method), body = steady(res.body)
  expect({ status: res.status, headers: Object.fromEntries(Object.keys(e.headers ?? {}).map((h) => [h, res.headers[h]])), body: kept(e.body, body) }).toEqual({ status: e.status, headers: e.headers ?? {}, body: e.body })
}

test('約定的版本：檔頭就是紀錄裡最新的，不重複，新的在上面', () => {
  const page = readFileSync(new URL('../docs/contract.md', import.meta.url), 'utf8')
  const log = [...page.slice(page.indexOf('\n## 紀錄\n')).matchAll(/^\| (\d+)\.(\d+) \|/gm)].map((m) => [Number(m[1]), Number(m[2])] as const)
  // 同時開的 PR 寫了同一個版本時，後合併的會在這裡停下來：把自己的往後加一。
  expect(log.map((v) => v.join('.'))).toEqual([...new Set(log.map((v) => v.join('.')))])
  expect(log).toEqual(log.toSorted((a, b) => b[0] - a[0] || b[1] - a[1]))
  expect(/^目前版本：\*\*([\d.]+)\*\*/m.exec(page)?.[1]).toBe(log[0]?.join('.'))
})

const LATER = ['409-資料庫封存', '429-太頻繁', '503-資料庫連不上']
test.each(Object.keys(examples).filter((n) => !LATER.includes(n)))('範例和實際的回應一樣：%s', async (name) => { await call(examples[name]!) })

test('太頻繁：一把金鑰每分鐘 300 次，超過就說多久以後再來；別的金鑰不受影響', { timeout: 60_000 }, async () => {
  let allowed = 0
  // 剛好跨過整分鐘時會重新算，所以多給一輪。
  for (; allowed < 601; allowed++) if ((await v1('/measures', undefined, keys.busy)).status === 429) break
  expect(allowed).toBeGreaterThanOrEqual(300)
  await call(examples['429-太頻繁']!)
  await call(examples['地點的清單']!)
})

test('一張表讀得完整：沒寫 limit 給 20 筆；照 nextOffset 讀到沒有為止，筆數等於 total，沒有重複', async () => {
  const path = '/tables/很多筆/query'
  expect((await v1(path, {})).body.rows).toHaveLength(20)
  const ids: string[] = []
  let offset: number | undefined = 0, total = -1, pages = 0
  while (offset !== undefined && pages++ < 5) {
    const { body } = await v1(path, { limit: 500, offset })
    ids.push(...body.rows.map((r: { id: string }) => r.id)); total = body.total; offset = body.nextOffset
  }
  expect([pages, total, ids.length, new Set(ids).size]).toEqual([2, 501, 501, 501])
})

test('當場查拿到的是那一刻的內容：剛改完，讀一筆、查詢與算法馬上是新的', async () => {
  const now = async () => [(await v1('/tables/工時紀錄/rows/1')).body.values.工時, (await v1('/tables/工時紀錄/query', { filters: [{ field: '名稱', op: 'is', value: '甲' }] })).body.rows[0].values.工時, (await v1('/measures/work', { name: '有效工時' })).body.value]
  const set = (工時: string) => ok('POST', at('tables', '工時紀錄', 'changes'), { update: [{ id: '1', values: { 工時 } }] })
  expect(await now()).toEqual([6.5, 6.5, 10.5])
  await set('8')
  expect(await now()).toEqual([8, 8, 12])
  await set('6.5')
  expect(await now()).toEqual([6.5, 6.5, 10.5])
})

test('換過金鑰時，舊的那一把只用到可以並用的那一天；沒有期限就沒有 keyExpires', async () => {
  const expires = async (key: string) => (await v1('/tables', undefined, key)).body.keyExpires
  const change = (sql: string) => pool.query(`update tabloom.keys set ${sql} where name = '測試結果'`)
  await change(`old_hash = token_hash, old_until = '2098-01-01T00:00:00Z', token_hash = '\\x00'`)
  expect(await expires(keys.more)).toBe('2098-01-01T00:00:00.000Z')
  await change('token_hash = old_hash, old_hash = null, old_until = null')
  expect([await expires(keys.more), await expires(keys.main)]).toEqual(['2099-01-01T00:00:00.000Z', undefined])
})

test('點回原始資料的連結照約定寫的格式，表名有斜線與空白也一樣', async () => {
  const name = '舊/新 對照'
  await pool.query(`create table ${SCHEMA}."${name}" (id text primary key, "名稱" text); insert into ${SCHEMA}."${name}" values ('A 1/2', '甲')`)
  const { token } = await ok<{ token: string }>('POST', at('keys'), { name: '連結', tables: [name] })
  const { body } = await v1(`/tables/${encodeURIComponent(name)}/query`, {}, token)
  expect(body.rows[0].link).toBe(`${HOME}/#${[db, name].map(encodeURIComponent).join('/')}?row=${encodeURIComponent('A 1/2')}`)
})

test('資料庫封存後，其他系統也查不到；拿回來就恢復', async () => {
  // 平常要先停用滿 30 天才能封存，這裡只看對外的回應。
  const set = (state: string) => pool.query('update tabloom.databases set state = $1', [state])
  await set('archived')
  await call(examples['409-資料庫封存']!)
  await set('active')
  await call(examples['地點的清單']!)
})

test('tabloom 連不到資料庫時回 5xx，不會回空的清單', async () => {
  await pool.query('update tabloom.databases set port = 1')
  // 重新啟動一個，才不會用到已經連好的。
  const other = await createApp({ pool, secret: 'x'.repeat(32), url: HOME })
  try { await call(examples['503-資料庫連不上']!, other.app) } finally {
    await other.app.close()
    await pool.query('update tabloom.databases set port = $1', [Number(port)])
  }
})
