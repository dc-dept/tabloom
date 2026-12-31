import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { longEnough, matchPeople, mergePeople, readBook, readPeople, type Match, type PeopleFound, type Person } from '../shared/account/people.ts'
import { wrongText } from '../shared/account/emails.ts'
import { createApp } from '../server/app.ts'
import { directoryFromEnv } from '../server/config.ts'
import { createPool } from '../server/db.ts'
import { Directory, personOf, phrasesOf } from '../server/account/directory.ts'
import { nameIn } from '../server/account/oidc.ts'

// 找同事：看懂貼上的名單、比對名字、公司目錄。人名與 email 都是編造的。

const brief = (text: string) => readPeople(text).map((p) => (p.email ? (p.name ? `${p.name}<${p.email}>` : p.email) : p.parts ? p.parts.join('+') : p.text))

test.each<[string, string[]]>([
  ['a1@example.com, a3@example、a4@example.com', ['a1@example.com', 'a3@example', 'a4@example.com']],
  ['a@example.com b@example.com　c@example.com', ['a@example.com', 'b@example.com', 'c@example.com']],
  ['王小明 <Ming@example.com>；李四 li@example.com.tw', ['王小明<ming@example.com>', '李四<li@example.com.tw>']],
  ['Wang, Amy <amy@example.com>; Lee, Bob <bob@example>', ['Amy Wang<amy@example.com>', 'bob@example']],
  ['"王小明" <ming@example.com>, "Chang, Amy" <amy@example.com>', ['王小明<ming@example.com>', 'Amy Chang<amy@example.com>']],
  ['林小雨, wang.dm@example.com, 陳怡君 <yj@example.com>', ['林小雨', 'wang.dm@example.com', '陳怡君<yj@example.com>']],
  ['林小雨, wang.dm@example.com；陳怡君\n"Chang, Amy" <amy.chang@example.com>\nkevin.wuu、ho.ting@example.com', ['林小雨', 'wang.dm@example.com', '陳怡君', 'Amy Chang<amy.chang@example.com>', 'kevin.wuu', 'ho.ting@example.com']],
  ['林小雨 王大明　陳怡君', ['林小雨', '王大明', '陳怡君']],
  ['王 大 明', ['王大明']],
  ['train.lin wang_dm a1234', ['train.lin', 'wang_dm', 'a1234']],
  ['Amy Chang', ['Amy+Chang']],
  ['a@example..com\nb.example.com\n@example.com\nc@@example.com\nd@example.com', ['a@example..com', 'b.example.com', '@example.com', 'c@@example.com', 'd@example.com']],
  ['a@example.com bob.example.com', ['a@example.com', 'bob.example.com']],
  ['A@example.com\na@example.com。\nmailto:b@example.com', ['a@example.com', 'b@example.com']],
  ['姓名\tEmail\t部門\n王小明\ta@example.com\t業務部\n李四\tb@example.com\t採購部', ['王小明<a@example.com>', '李四<b@example.com>']],
  ['姓名\n王小明\n李四', ['王小明', '李四']],
  ['ａ４＠ｅｘａｍｐｌｅ．ｃｏｍ，b@example.com', ['a4@example.com', 'b@example.com']],
  ['王@example.com', ['王@example.com']],
  ['\n , ;\n', []],
])('讀出 %j 是哪幾位', (text, people) => expect(brief(text)).toEqual(people))

const p = (name: string | null, email: string, dept: string | null = null, account: string | null = null): Person => ({ name, email, dept, account })
const [yu, chen1, chen2, amy] = [p('林小雨', 'rain@example.com', '業務部', 'train.lin'), p('陳怡君', 'yijun@example.com', '業務部'), p('陳怡君', 'ic@example.com', '品保部'), p('Amy Chang', 'amy@example.com')]
const ALL = [yu, chen1, chen2, amy]

test('姓名、帳號、email 的一部分都找得到；整個一樣的分開', () => {
  const near = (q: string) => matchPeople(ALL, q).near.map((x) => x.email), exact = (q: string) => matchPeople(ALL, q).exact.map((x) => x.email)
  expect(near('小雨')).toEqual(['rain@example.com'])
  expect(near('怡')).toEqual(['ic@example.com', 'yijun@example.com'])
  expect(exact('陳怡君')).toHaveLength(2)
  expect(exact('Chang, Amy')).toEqual(['amy@example.com'])
  expect(exact('TRAIN.LIN')).toEqual(['rain@example.com'])
  expect(exact('yijun')).toEqual(['yijun@example.com'])
  expect(near('chang a')).toEqual(['amy@example.com'])
  expect([...near('沒有這個人'), ...near(' '), ...near('example'), ...near('n@')]).toEqual([])
  expect([near('rain@exam'), exact('rain@example.com')]).toEqual([['rain@example.com'], ['rain@example.com']])
  expect(mergePeople([p(null, 'a@example.com')], [p('甲', 'a@example.com', '業務部')])).toEqual([p('甲', 'a@example.com', '業務部')])
})

test('名冊看標題分欄；沒有 email 的列略過', () => {
  expect(readBook('部門\t姓名\temail\t帳號\n業務部\t林小雨\tRain@example.com\tTrain.Lin\n品保部\t沒信箱\t\t')).toEqual({ people: [yu], skipped: 1 })
  expect(readBook('林小雨,rain@example.com').people).toEqual([p('林小雨', 'rain@example.com')])
  expect(wrongText(['1', '2', '3', '4', '5', '6'])).toBe('「1」「2」「3」「4」「5」等 6 個')
})

test('公司目錄：中文姓名拆成姓和名再找，特別的符號拿掉；停用與沒有 email 的不算', () => {
  expect(phrasesOf('陳怡君')).toEqual(['*陳怡君*', '*陳* *怡君*'])
  expect(phrasesOf('歐陽小明')).toEqual(['*歐陽小明*', '*歐* *陽小明*', '*歐陽* *小明*'])
  expect(phrasesOf('id:* "amy"')).toEqual(['*id* *amy*'])
  expect(phrasesOf('**')).toEqual([])
  expect(personOf({ username: 'YJ', email: 'YJ@example.com', firstName: '怡君', lastName: '陳', attributes: { department: ['品保部'] } })).toEqual(p('陳怡君', 'yj@example.com', '品保部', 'yj'))
  expect(personOf({ username: 'amy', email: 'amy@example.com', firstName: 'Amy', lastName: 'Chang' })?.name).toBe('Amy Chang')
  expect([personOf({ username: 'x' }), personOf({ email: 'x@example.com', enabled: false })]).toEqual([null, null])
  expect([nameIn({ given_name: '怡君', family_name: '陳', name: '怡君 陳' }), nameIn({ name: 'Amy Chang' }), nameIn({})]).toEqual(['陳怡君', 'Amy Chang', null])
  const oidc = { issuer: 'https://sso.example.com/realms/x', clientId: 'a', clientSecret: 'b' }
  expect(directoryFromEnv({}, oidc, null)).toBeNull()
  expect(directoryFromEnv({ DIRECTORY: 'keycloak' }, oidc, null)).toEqual(oidc)
  expect(directoryFromEnv({ DIRECTORY: 'keycloak', DIRECTORY_CLIENT_ID: 'c', DIRECTORY_CLIENT_SECRET: 'd' }, oidc, null)).toEqual({ ...oidc, clientId: 'c', clientSecret: 'd' })
  for (const [env, from] of [[{ DIRECTORY: 'ldap' }, oidc], [{ DIRECTORY: 'keycloak' }, null], [{ DIRECTORY: 'keycloak' }, { ...oidc, issuer: 'https://sso.example.com' }], [{ DIRECTORY: 'keycloak', DIRECTORY_CLIENT_ID: 'c' }, oidc]] as const) expect(() => directoryFromEnv(env, from, null)).toThrow()
})

// ---- 伺服器 ----

const pool = createPool({ connectionString: process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test' })
let mode: 'ok' | 'denied' | 'broken' = 'ok', asked: string[] = []
const COMPANY = [{ username: 'yj.chen', email: 'yj.chen@example.com', firstName: '怡君', lastName: '陳', attributes: { department: ['採購部'] } }, { username: 'gone', email: 'gone@example.com', firstName: '離開', lastName: '已' }]
const keycloak = createServer(async (req, res) => {
  const json = (body: unknown, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body)) }
  const url = new URL(req.url!, 'http://x')
  if (url.pathname.endsWith('/token')) return json({ access_token: 't', expires_in: 60 })
  if (mode !== 'ok') return json({}, mode === 'denied' ? 403 : 500)
  if (url.pathname.endsWith('/users/count')) { asked.push('人數'); return json(COMPANY.length) }
  const search = url.searchParams.get('search'), email = url.searchParams.get('email'), max = Number(url.searchParams.get('max'))
  // 沒有條件、沒有上限或一頁一頁列，都會讓 Keycloak 從 AD 匯入一大堆人。
  if (!(search ?? email) || !max || max > 20 || url.searchParams.has('first')) asked.push('列出全部')
  asked.push(search ?? email ?? '')
  json(COMPANY.filter((u) => (email ? u.email === email : (search ?? '').split(' ').every((w) => [u.username, u.email, u.firstName, u.lastName].some((t) => t.includes(w.replaceAll('*', '')))))))
})
type App = Awaited<ReturnType<typeof createApp>>
let alone: App, joined: App, admin = '', member = ''
const call = async <T>(app: App, path: string, payload?: object, cookie = admin, method: 'GET' | 'POST' | 'DELETE' = 'POST') => {
  const r = await app.app.inject({ method, url: `/api/people/${path}`, payload, headers: { host: 'localhost:3000', cookie } })
  return { status: r.statusCode, body: r.json() as T }
}

beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await new Promise<void>((done) => keycloak.listen(0, '127.0.0.1', done))
  await pool.query('drop schema if exists tabloom cascade')
  const options = { pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' }
  alone = await createApp(options)
  joined = await createApp({ ...options, directory: { issuer: `http://127.0.0.1:${(keycloak.address() as AddressInfo).port}/realms/x`, clientId: 'tabloom', clientSecret: 's' } })
  const sign = async (name: string, boss: boolean) => `tabloom_session=${(await alone.auth.acceptInvite(await alone.auth.invite(`${name}@example.com`, boss), 'correct horse battery')).token}`
  admin = await sign('boss', true); member = await sign('visitor', false)
  await pool.query(`insert into tabloom.users (email, password_hash, active) values ('used@example.com', 'x', true), ('gone@example.com', 'x', false)`)
  expect((await call(alone, 'book', { people: [yu, chen1, chen2, p('離職的', 'gone@example.com')] })).status).toBe(200)
})
beforeEach(() => { mode = 'ok'; asked = [] })
afterAll(async () => { await alone.app.close(); await joined.app.close(); keycloak.close(); await pool.end() })

test('沒有接公司目錄時，找得到用過的人與名冊；停用的不列；一次對一整串', async () => {
  const { body } = await call<PeopleFound>(alone, 'search', { q: '怡君' })
  expect(body).toEqual({ people: [chen2, chen1].map((x) => expect.objectContaining(x)), more: false, directory: 'off' })
  expect((await call<PeopleFound>(alone, 'search', { q: 'used' })).body.people.map((x) => x.email)).toEqual(['used@example.com'])
  for (const q of ['離職', 'gone', '%', '_']) expect((await call<PeopleFound>(alone, 'search', { q })).body.people).toEqual([])
  const { found } = (await call<{ found: Match[] }>(alone, 'find', { items: ['林小雨', '陳怡君', 'nobody', 'rain@example.com', '小雨'] })).body
  expect(found.map((m) => [m.exact.length, m.near.length])).toEqual([[1, 0], [2, 0], [0, 0], [1, 0], [0, 1]])
  // 名冊不是帳號。
  expect((await pool.query(`select from tabloom.users where email = 'rain@example.com'`)).rowCount).toBe(0)
})

test('只有能邀請別人的才能找；知道 email 的名字只給同一個資料庫的人；查太快會擋下', async () => {
  expect((await call(alone, 'search', { q: '怡君' }, member)).status).toBe(403)
  expect((await call(alone, 'find', { items: ['陳怡君'] }, member)).status).toBe(403)
  expect((await call(alone, 'book', undefined, member, 'GET')).status).toBe(403)
  expect((await call(alone, 'names', { emails: ['rain@example.com'] }, member)).body).toEqual([])
  expect((await call(alone, 'names', { emails: ['rain@example.com'] })).body).toEqual([yu])
  const { rows: [d] } = await pool.query(`insert into tabloom.databases (name, host, port, database, schema_name, ssl, owner_id) select '甲', 'h', 1, 'd', 's', 'disable', id from tabloom.users where email = 'visitor@example.com' returning id`)
  expect((await call(alone, 'search', { q: '怡君' }, member)).status).toBe(200)
  // 還不在同一個資料庫，仍然不給；加入以後才給。
  expect((await call(alone, 'names', { emails: ['used@example.com'] }, member)).body).toEqual([])
  await pool.query(`insert into tabloom.people (email, name) values ('used@example.com', '用過的')`)
  expect((await call(alone, 'names', { emails: ['used@example.com'] }, member)).body).toEqual([])
  await pool.query(`insert into tabloom.members (database_id, user_id, username) select $1, id, 'u' from tabloom.users where email = 'used@example.com'`, [d.id])
  expect((await call<Person[]>(alone, 'names', { emails: ['used@example.com'] }, member)).body.map((x) => x.name)).toEqual(['用過的'])
  let status = 200
  // 只貼幾個字或數字，猜不出是誰；貼名單照貼的個數算，不能一次換到整份名單。
  expect((await call<{ found: Match[] }>(alone, 'find', { items: ['e', '君', '1', '12'] }, member)).body.found.flatMap((m) => m.near)).toEqual([])
  // 只打一部分時，一小時最多看到 300 位不同的人；之後只給完全相同的，看過的也還在。
  await pool.query(`insert into tabloom.people (email, name) select 'many' || i || '-' || k || '@example.com', '測試' || lpad(i::text, 3, '0') || k from generate_series(1, 110) i, unnest(array['甲', '乙', '丙']) k`)
  const items = Array.from({ length: 110 }, (_, i) => `測試${String(i + 1).padStart(3, '0')}`)
  const many = (await call<{ found: Match[] }>(alone, 'find', { items }, member)).body.found
  expect(new Set(many.flatMap((m) => m.near.map((x) => x.email))).size).toBe(298) // 前面已經看過兩位
  expect((await call<PeopleFound>(alone, 'search', { q: '小雨' }, member)).body).toMatchObject({ people: [], more: true })
  expect((await call<PeopleFound>(alone, 'search', { q: '林小雨' }, member)).body.people).toHaveLength(1)
  expect((await call<PeopleFound>(alone, 'search', { q: many.find((m) => m.near.length)!.near[0]!.name!.slice(0, 5) }, member)).body.people.length).toBeGreaterThan(0)
  await pool.query(`delete from tabloom.people where email like 'many%'`)
  expect((await call(alone, 'find', { items: Array.from({ length: 300 }, (_, i) => `沒有${i}`) }, member)).status).toBe(200)
  for (let i = 0; i < 100 && status === 200; i++) status = (await call(alone, 'search', { q: 'x' }, member)).status
  expect(status).toBe(429)
  await pool.query('delete from tabloom.databases')
})

test('接上公司目錄：沒用過的人也找得到，停用的不列；沒有權限或連不上時照樣找得到名冊裡的', async () => {
  const { body } = await call<PeopleFound>(joined, 'search', { q: '陳怡君' })
  expect(body.directory).toBe('on')
  expect(body.people.map((x) => x.email).toSorted()).toEqual(['ic@example.com', 'yijun@example.com', 'yj.chen@example.com'])
  expect(asked.toSorted()).toEqual(['*陳* *怡君*', '*陳怡君*'])
  expect((await call<PeopleFound>(joined, 'search', { q: 'gone' })).body.people).toEqual([])
  expect((await call<{ found: Match[] }>(joined, 'find', { items: ['yj.chen@example.com', 'gone@example.com'] })).body.found.map((m) => m.exact)).toEqual([[p('陳怡君', 'yj.chen@example.com', '採購部', 'yj.chen')], []])
  expect(asked).not.toContain('列出全部')
  mode = 'denied'
  expect((await call<{ directory: string }>(joined, 'book', undefined, admin, 'GET')).body.directory).toBe('denied')
  expect((await call<PeopleFound>(joined, 'search', { q: '小雨' })).body).toMatchObject({ people: [{ email: 'rain@example.com' }], directory: 'denied' })
  mode = 'broken'
  expect((await call<{ directory: string }>(joined, 'book', undefined, admin, 'GET')).body.directory).toBe('down')
  mode = 'ok'
  expect((await call<{ directory: string }>(joined, 'book', undefined, admin, 'GET')).body.directory).toBe('on')
  // 看狀態只問人數；太短的字不問；從頭到尾沒有列出全部。
  expect(asked.at(-1)).toBe('人數')
  asked = []
  for (const q of ['陳', 'ic', '陳 a', '***', '。。。']) await call(joined, 'search', { q })
  await call(joined, 'find', { items: ['陳', 'x'] })
  expect(asked).toEqual([])
  expect(['怡君', 'amy', 'a b c', '陳', 'ic'].map(longEnough)).toEqual([true, true, true, false, false])
  expect(() => new Directory({ issuer: 'https://login.example.com/x', clientId: '', clientSecret: '' })).toThrow('Keycloak')
})

test('清掉名冊時，登入帶來的名字留著', async () => {
  expect((await call(alone, 'book', undefined, admin, 'DELETE')).status).toBe(200)
  expect((await pool.query('select email from tabloom.people order by 1')).rows.map((r) => r.email)).toEqual(['used@example.com'])
})
