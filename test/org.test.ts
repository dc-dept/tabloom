import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { eventText, readRoster, reasonText, type AccessEvent, type AccessTodo, type OrgNews, type RegroupInput, type RegroupPreview, type RegroupStart, type Review, type RosterPreview, type RosterRow, type Whom } from '../shared/account/org.ts'
import type { Duties } from '../shared/care/handoff.ts'
import type { Database, DatabaseContents, Members } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import type { Sender } from '../server/notify/deliver.ts'
import { Reviews } from '../server/access/review.ts'
import { dropRole } from '../server/access/roles.ts'

// 組織異動：調部門、離職、登入系統給錯名單、貼上名單、部門改名合併拆分，以及每次變動的紀錄。人與部門都是編造的。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_org'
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
const roles = async () => (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(group|amy|ben|p[0-9]+)_'`)).rows.map((r) => r.rolname as string)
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
const login = (name: string, groups?: string[]) => auth.loginWith({ issuer: 'https://sso.example.com', subject: name, email: `${name}@example.com`, ...(groups && { groups }) })
const linked = async (name: string, claim: string) => (await ok('POST', '/api/groups', { name, claim })).id as string
const review = () => ok<Review>('GET', url('review'))
const nothing = { keep: [], remove: [], follow: [], keepTeams: [], stopTeams: [] }
const news = () => ok<OrgNews>('GET', '/api/org')
const people = (n: number, from = 1) => Array.from({ length: n }, (_, i) => `p${from + i}`)
const inGroup = async (id: string) => (await ok<{ email: string }[]>('GET', `/api/groups/${id}/people`)).map((p) => p.email.split('@')[0]).toSorted()
const row = (who: string, ...groups: string[]): RosterRow => ({ email: `${who}@example.com`, groups, gone: false })
const said = async (path = '/api/org/events') => (await ok<AccessEvent[]>('GET', path)).map((e) => `${eventText(e)}｜${reasonText(e)}`)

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
  await pool.query(`create schema ${SCHEMA}; delete from tabloom.groups; delete from tabloom.users where email ~ '^p[0-9]+@'; update tabloom.users set company_groups = '{}', company_at = null, company_held = null, held_at = null, active = true; truncate tabloom.access_events, tabloom.claim_ok`)
  db = (await ok<Database>('POST', '/api/databases', target)).id
  await ok('POST', url('tables'), { name: '客戶', fields: [{ name: '名稱', kind: 'text' }, { name: '等級', kind: 'text' }] })
  await ok('POST', url('tables'), { name: '薪資', fields: [{ name: '名稱', kind: 'text' }] })
  for (const [名稱, 等級] of [['甲', '一般'], ['乙', '重要']]) await ok('POST', url('tables', '客戶', 'rows'), { values: { 名稱, 等級 } })
})
afterAll(async () => { await ok('DELETE', `/api/databases/${db}`); await pool.query(`drop schema ${SCHEMA} cascade`); await app.close(); await pool.end() })

test('調部門：舊部門的馬上收回、新部門的自動有；個別開的先留 14 天，沒有人確認就停', async () => {
  const sales = await group('業務部', 'amy'), buying = await group('採購部')
  await shareTo(sales, 'view')
  // 個別開給 amy 的，優先於群組。
  await ok('POST', url('members'), { email: 'amy@example.com', access: 'edit' })
  await ok('POST', url('members'), { email: 'ben@example.com', access: 'view' })
  expect((await review()).people).toEqual([])
  await ok('DELETE', `/api/groups/${sales}/people/${ids.amy}`)
  await ok('POST', `/api/groups/${buying}/people`, { emails: ['amy@example.com'] })
  expect((await review()).people).toMatchObject([{ email: 'amy@example.com', access: 'edit', why: 'moved', left: ['業務部'], now: ['採購部'], follow: null }])
  expect(await ok<AccessTodo>('GET', '/api/access/todo')).toMatchObject({ reviews: [{ id: db, count: 1 }] })
  expect(await ok<AccessTodo>('GET', '/api/access/todo', undefined, amy)).toEqual({ reviews: [], held: 0, renamed: 0 })
  // 還在期限內，照常能用，本人也看得到用到哪一天。
  expect((await write(amy)).status).toBe(200)
  expect((await ok<Database[]>('GET', '/api/databases', undefined, amy)).find((d) => d.id === db)!.until).toBeTruthy()
  // 過了 14 天，不必等整理，下一個請求就進不來。
  await pool.query(`update tabloom.members set asked_at = now() - interval '15 days' where asked_at is not null`)
  expect((await write(amy)).status).toBe(404)
  expect(await seen(amy)).toBeNull()
  expect((await members()).members.map((m) => m.email)).toEqual(['owner@example.com', 'ben@example.com'])
  expect((await said(url('access-events')))[0]).toBe('amy@example.com 不能再用「業務資料」，原本可以改｜期限到了，沒有人確認')
  const whom = () => ok<Whom>('GET', '/api/access/whom', undefined, amy), about = [{ id: db, name: '業務資料', manager: 'owner@example.com', at: expect.any(String) }]
  expect(await whom()).toMatchObject({ ended: about, less: [] })
  // 新部門可以看：不是不能用，是只剩下看。
  const share = await shareTo(buying, 'view')
  expect(await whom()).toMatchObject({ ended: [], less: about })
  // 部門的也停了，還是說得出原本是期限到了；管理者自己移除的就不說。
  await ok('DELETE', url('groups', share))
  expect(await whom()).toMatchObject({ ended: about, less: [] })
  await ok('POST', url('members'), { email: 'amy@example.com', access: 'edit' })
  expect(await whom()).toMatchObject({ ended: [], less: [] })
  await ok('DELETE', url('members', ids.amy!))
  expect(await whom()).toMatchObject({ ended: [], less: [] })
})

test('停用前說出負責哪幾張表：系統管理員看不到的只說有幾張', async () => {
  await ok('POST', url('members'), { email: 'amy@example.com', access: 'edit' })
  for (const name of ['商機', '設備借用']) await ok('POST', url('tables'), { name, fields: [{ name: '名稱', kind: 'text' }] }, amy)
  await pool.query(`delete from tabloom.drafts`)
  const duties = async (who = owner) => (await ok<Duties>('GET', `/api/users/${ids.amy}/duties`, undefined, who))
  expect(await duties()).toMatchObject({ tables: 2, list: [{ database: '業務資料', tables: ['商機', '設備借用'], more: 0 }] })
  // 另一位系統管理員：不是成員時不知道表名，成員也只知道看得到的。
  await pool.query(`update tabloom.users set admin = true where email = 'ben@example.com'`)
  try {
    expect(await duties(ben)).toMatchObject({ tables: 2, list: [{ database: '業務資料', tables: [], more: 2 }] })
    await ok('POST', url('members'), { email: 'ben@example.com', access: 'view', hidden: ['商機'] })
    expect(await duties(ben)).toMatchObject({ list: [{ tables: ['設備借用'], more: 1 }] })
    await pool.query(`insert into tabloom.drafts (database_id, table_name) values ($1, '設備借用')`, [db])
    expect(await duties(ben)).toMatchObject({ list: [{ tables: [], more: 2 }] })
  } finally { await pool.query(`update tabloom.users set admin = false where email = 'ben@example.com'`) }
})

test('只貼換部門的那一個人：說出他還留在舊部門；整份都貼時就真的離開', async () => {
  await group('業務部', 'amy', 'ben'); await group('採購部')
  const look = (...rows: RosterRow[]) => ok<RosterPreview>('POST', '/api/org/roster/preview', { rows, create: [] })
  expect((await look(row('amy', '採購部'))).stay).toEqual([{ email: 'amy@example.com', groups: ['業務部'] }])
  const full = await look(row('amy', '採購部'), row('ben', '業務部'))
  expect(full.stay).toEqual([])
  expect(full.groups).toMatchObject([{ name: '採購部', join: ['amy@example.com'] }, { name: '業務部', leave: ['amy@example.com'] }])
})

test('負責人一次確認：留著、移除、改成跟著群組；確認過就不再問', async () => {
  const sales = await group('業務部', 'amy', 'ben', 'p1'), buying = await group('採購部', 'amy')
  await shareTo(buying, 'view', ['薪資'])
  for (const p of ['amy', 'ben', 'p1']) await ok('POST', url('members'), { email: `${p}@example.com`, access: 'edit' })
  const { rows: [p1] } = await pool.query(`select id::text from tabloom.users where email = 'p1@example.com'`)
  for (const id of [ids.amy, ids.ben, p1.id]) await ok('DELETE', `/api/groups/${sales}/people/${id}`)
  const { people: asked } = await review()
  expect(asked.map((p) => [p.email.split('@')[0], p.follow])).toEqual([['amy', 'view'], ['ben', null], ['p1', null]])
  expect((await send('POST', url('review'), nothing, amy)).status).toBe(403)
  await ok('POST', url('review'), { ...nothing, follow: [ids.amy], keep: [ids.ben], remove: [p1.id] })
  expect((await review()).people).toEqual([])
  expect(await seen(amy)).toEqual(['客戶'])
  expect((await write(ben)).status).toBe(200)
  expect((await members()).members.map((m) => m.email)).toEqual(['owner@example.com', 'ben@example.com'])
  // 半年沒有人看過，再問一次；這種不會自己停。
  await pool.query(`update tabloom.members set kept_at = now() - interval '200 days', used_on = current_date where user_id = $1`, [ids.ben])
  expect((await review()).people).toMatchObject([{ why: 'old', until: null }])
  await pool.query(`update tabloom.members set used_on = null where user_id = $1`, [ids.ben])
  expect((await review()).people).toMatchObject([{ why: 'idle', until: null }])
})

test('寄信請管理者確認：同一件只寄一次，信裡不寫是誰；寄不出去下次再寄', async () => {
  const sales = await group('業務部', 'amy'), sent: string[] = []
  await ok('POST', url('members'), { email: 'amy@example.com', access: 'edit' })
  await ok('DELETE', `/api/groups/${sales}/people/${ids.amy}`)
  let broken = true
  const sender = { mails: true, email: async (to: string, message: object) => { if (broken) throw new Error('連不上'); sent.push(`${to} ${JSON.stringify(message)}`) } } as unknown as Sender
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
  const reviews = new Reviews(pool, null!, sender, 'http://localhost:3000')
  await reviews.mail(); broken = false; await reviews.mail(); await reviews.mail()
  quiet.mockRestore()
  expect(sent).toHaveLength(1)
  expect(sent[0]).toMatch(/^owner@example.com .*業務資料/)
  expect(sent[0]).not.toContain('amy')
})

test('停用帳號馬上失效；恢復之後，個別開的要負責人再確認', async () => {
  await shareTo(await group('業務部', 'ben'), 'view')
  await ok('POST', url('members'), { email: 'amy@example.com', access: 'edit' })
  await ok('PATCH', `/api/users/${ids.amy}`, { active: false })
  expect((await write(amy)).status).toBe(401)
  expect((await review()).people).toMatchObject([{ email: 'amy@example.com', why: 'gone' }])
  // 停用的人不能按「留著」。
  await ok('POST', url('review'), { ...nothing, keep: [ids.amy] })
  expect((await review()).people).toHaveLength(1)
  await ok('PATCH', `/api/users/${ids.amy}`, { active: true })
  expect((await review()).people).toMatchObject([{ email: 'amy@example.com', why: 'back' }])
  // 本來就在用的人再按一次啟用，不會被當成剛回來。
  await ok('POST', url('review'), { ...nothing, keep: [ids.amy] })
  await ok('PATCH', `/api/users/${ids.amy}`, { active: true })
  expect((await review()).people).toEqual([])
  amy = `tabloom_session=${(await auth.startSession(ids.amy!)).token}`
})

test('登入系統突然不給部門：前兩個人照常處理，第三個起先照舊，等系統管理員確認', async () => {
  const sales = await linked('業務部', '/業務部'), crowd = people(12)
  await shareTo(sales, 'view')
  for (const p of crowd) await login(p, ['/業務部'])
  expect((await news()).held).toEqual([])
  for (const p of crowd.slice(0, 5)) await login(p, [])
  expect(await inGroup(sales)).toEqual(crowd.slice(2).toSorted())
  const { held: [h] } = await news()
  expect(h).toMatchObject({ claim: '/業務部', change: 'lose', group: '業務部', people: ['p3@example.com', 'p4@example.com', 'p5@example.com'], done: 2 })
  expect(h!.until).toBeTruthy()
  expect((await ok<AccessTodo>('GET', '/api/access/todo')).held).toBe(3)
  // 照舊的不會因為一直登入而延長。
  await pool.query(`update tabloom.users set company_at = now() - interval '13 days' where email = 'p3@example.com'`)
  await login('p3', [])
  await pool.query(`update tabloom.users set company_at = company_at - interval '2 days' where email = 'p3@example.com'`)
  expect(await inGroup(sales)).not.toContain('p3')
  // 登入系統修好了，重新登入的人自己恢復，也不必再確認什麼。
  for (const p of crowd.slice(0, 5)) await login(p, ['/業務部'])
  expect([(await news()).held, (await inGroup(sales)).length]).toEqual([[], 12])
  // 真的是這樣的話，確認之後才套用，後面的人也不再停下來。
  for (const p of crowd.slice(0, 5)) await login(p, [])
  expect((await news()).held).toHaveLength(1)
  await ok('POST', '/api/org/accept', { claim: '/業務部', change: 'lose' })
  await login('p6', [])
  expect([(await news()).held, await inGroup(sales)]).toEqual([[], crowd.slice(6).toSorted()])
})

test('一下子很多人多了同一個部門：先不給，確認才給；第一次登入的不算', async () => {
  const pay = await linked('薪資小組', '/薪資小組'), crowd = people(8)
  await shareTo(pay, 'view')
  for (const p of crowd) await login(p, ['/全公司'])
  for (const p of crowd) await login(p, ['/全公司', '/薪資小組'])
  expect(await inGroup(pay)).toEqual(crowd.slice(0, 4))
  expect((await news()).held).toMatchObject([{ change: 'gain', group: '薪資小組', people: crowd.slice(4).map((p) => `${p}@example.com`), until: null }])
  await ok('POST', '/api/org/accept', { claim: '/薪資小組', change: 'gain' })
  expect(await inGroup(pay)).toEqual(crowd)
  for (const p of people(8, 20)) await login(p, ['/薪資小組'])
  expect((await news()).held).toEqual([])
})

test('個別開的權限：登入系統修好、部門回來了，就不必再確認', async () => {
  const sales = await linked('業務部', '/業務部')
  await login('amy', ['/業務部'])
  await ok('POST', url('members'), { email: 'amy@example.com', access: 'edit' })
  await login('amy', ['/採購部'])
  expect((await review()).people).toMatchObject([{ why: 'moved', left: ['業務部'] }])
  await login('amy', ['/業務部'])
  expect((await review()).people).toEqual([])
  expect(await inGroup(sales)).toEqual(['amy'])
})

test('部門在登入系統改名：看得出來是同一個，按了之後大家照常能用，也不會多給', async () => {
  const sales = await linked('業務部', '/業務部'), crowd = people(6)
  await shareTo(sales, 'edit', ['薪資'])
  for (const p of crowd) await login(p, ['/業務部'])
  for (const p of crowd.slice(0, 3)) await login(p, ['/業務一部'])
  expect((await news()).renamed).toEqual([{ group: sales, name: '業務部', from: '/業務部', to: '/業務一部', people: 3 }])
  await ok('POST', '/api/org/follow', { group: sales, claim: '/業務一部' })
  // 還沒重新登入的、換到新名稱的都在；還給舊名稱的登入也先照舊。
  expect(await inGroup(sales)).toEqual(crowd)
  await login('p6', ['/業務部'])
  await login('p5', ['/業務一部'])
  expect([await inGroup(sales), (await news()).renamed, (await news()).held]).toEqual([crowd, [], []])
  // 過渡期間調走的人，馬上離開。
  await login('p4', ['/採購部'])
  expect(await inGroup(sales)).not.toContain('p4')
  // 過渡期結束，還是舊名稱的人就不算了。
  await pool.query(`update tabloom.group_members set until = now() - interval '1 minute'`)
  expect(await inGroup(sales)).toEqual(['p1', 'p2', 'p3', 'p5'])
  const other = await linked('客服部', '/客服部')
  expect((await send('POST', '/api/org/follow', { group: other, claim: '/業務一部' })).status).toBe(409)
})

test('讀名單：找得到 email 與部門，好幾列合成一個人，看不懂的列出來', () => {
  expect(readRoster('姓名\t部門\tEmail\t狀態\n王一\t業務部\tA1@Example.com\t在職\n王一\t專案甲、專案乙\ta1@example.com\t在職\n李二\t採購部\ta2@example.com\t已離職\n沒有信箱\t採購部\t\t在職')).toEqual({
    rows: [{ email: 'a1@example.com', groups: ['業務部', '專案甲', '專案乙'], gone: false }, { email: 'a2@example.com', groups: ['採購部'], gone: true }], skipped: ['沒有信箱\t採購部\t\t在職'] })
  expect(readRoster('a1@example.com,業務部\na2@example.com,採購部').rows.map((r) => r.groups)).toEqual([['業務部'], ['採購部']])
  // 沒有標題、欄位又多時不猜哪一欄是部門。
  expect(readRoster('王一\t經理\ta1@example.com').rows).toEqual([{ email: 'a1@example.com', groups: [], gone: false }])
})

test('貼上名單：先看誰會多看到、少看到，確認才套用；預覽不留下任何東西', async () => {
  const sales = await group('業務部', 'amy', 'p1'), buying = await group('採購部', 'ben'), other = await group('專案甲', 'amy')
  await shareTo(sales, 'view')
  await linked('研發部', '/研發部')
  const before = await said(), input = { rows: [row('amy', '採購部'), row('p1', '業務部'), row('ben', '採購部', '研發部', '新事業部'), row('p2', '業務部')], create: [] as string[] }
  const plan = await ok<RosterPreview>('POST', '/api/org/roster/preview', input)
  expect(plan).toMatchObject({
    groups: [{ name: '採購部', join: ['amy@example.com'], leave: [] }, { name: '業務部', join: ['p2@example.com'], leave: ['amy@example.com'], size: 2 }].toSorted((a, b) => (a.name < b.name ? -1 : 1)),
    shifts: [{ email: 'p2@example.com', kind: 'gain', to: 'view' }, { email: 'amy@example.com', kind: 'lose', from: 'view' }],
    unknown: [{ name: '新事業部', size: 1 }], company: ['研發部'], untouched: ['專案甲'], added: ['p2@example.com'], missing: ['owner@example.com'], alarms: [],
  })
  expect([await inGroup(sales), await inGroup(buying), await said()]).toEqual([['amy', 'p1'], ['ben'], before])
  expect((await send('POST', '/api/org/roster', { ...input, seen: plan.seen, sure: false }, amy)).status).toBe(403)
  // 看過之後有人改了，就要重看。
  await ok('POST', `/api/groups/${buying}/people`, { emails: ['p1@example.com'] })
  expect((await send('POST', '/api/org/roster', { ...input, seen: plan.seen, sure: true })).status).toBe(409)
  const again = await ok<RosterPreview>('POST', '/api/org/roster/preview', { ...input, create: ['新事業部'] })
  await ok('POST', '/api/org/roster', { ...input, create: ['新事業部'], seen: again.seen, sure: false })
  expect([await inGroup(sales), await inGroup(buying), await inGroup(other)]).toEqual([['p1', 'p2'], ['amy', 'ben'], ['amy']])
  expect(await seen(amy)).toBeNull()
  expect(await said()).toContain('amy@example.com 離開群組「業務部」｜貼上名單更新，由 owner@example.com')
})

test('名單不對勁：空的不動任何人，少了很多人要另外確認；寫著離職的才停用，系統管理員不停用', async () => {
  const crowd = people(10), sales = await group('業務部', ...crowd)
  await shareTo(sales, 'view')
  expect((await send('POST', '/api/org/roster/preview', { rows: [], create: [] })).status).toBe(400)
  expect((await send('POST', '/api/org/roster/preview', { rows: crowd.map((p) => row(p)), create: [] })).status).toBe(400)
  const few = { rows: [row('p1', '業務部'), row('p2', '業務部')], create: [] }
  const plan = await ok<RosterPreview>('POST', '/api/org/roster/preview', few)
  expect(plan.alarms.join()).toContain('「業務部」10 人裡有 8 人會離開')
  expect((await send('POST', '/api/org/roster', { ...few, seen: plan.seen, sure: false })).status).toBe(409)
  expect(await inGroup(sales)).toHaveLength(10)
  const gone = { rows: [...crowd.slice(0, 8).map((p) => row(p, '業務部')), row('p9', '業務部'), { ...row('p10', '業務部'), gone: true }, { ...row('owner'), gone: true }], create: [] }
  await pool.query(`insert into tabloom.managers (database_id, user_id, table_name, table_oid) select $1, id, '他負責的表', 1 from tabloom.users where email = 'p10@example.com'`, [db])
  const next = await ok<RosterPreview>('POST', '/api/org/roster/preview', gone)
  // 和一個一個停用說的一樣：他負責的由誰接。
  expect(next).toMatchObject({ stop: ['p10@example.com'], duties: { databases: [], tables: 1 }, spared: ['owner@example.com'], alarms: [] })
  const session = await login('p10')
  await ok('POST', '/api/org/roster', { ...gone, seen: next.seen, sure: false })
  expect((await send('GET', '/api/databases', undefined, `tabloom_session=${session.token}`)).status).toBe(401)
  expect(await inGroup(sales)).toHaveLength(9)
})

const start = (...from: string[]) => ok<RegroupStart>('POST', '/api/org/regroup/start', { from })
const preview = (input: RegroupInput) => ok<RegroupPreview>('POST', '/api/org/regroup/preview', input)

test('部門合併：每個資料庫選要給全部的人，或先留給原本的人；限制跟著走', async () => {
  const a = await group('業務一部', 'amy'), b = await group('業務二部', 'ben')
  await shareTo(a, 'edit', ['薪資'])
  const { shares: [s] } = await start(a, b), to = [{ name: '業務部', claim: null, people: null }]
  // 先留給原本的人：沒有人多看到，也沒有人中斷。
  const careful: RegroupInput = { from: [a, b], to, shares: [{ id: s!.id, to: [], keep: true }] }
  expect(await preview(careful)).toMatchObject({ shifts: [], leftover: ['業務一部（調整前）'], unplaced: [] })
  const whole: RegroupInput = { ...careful, shares: [{ id: s!.id, to: [0], keep: false }] }
  const plan = await preview(whole)
  expect(plan).toMatchObject({ shifts: [{ email: 'ben@example.com', kind: 'gain', to: 'edit', database: '業務資料' }], leftover: [] })
  // 預覽沒有動到任何東西。
  expect([await seen(amy), await seen(ben), (await members()).groups.map((g) => g.name)]).toEqual([['客戶'], null, ['業務一部']])
  expect((await send('POST', '/api/org/regroup', { ...whole, seen: 'x' })).status).toBe(409)
  expect((await send('POST', '/api/org/regroup', { ...whole, seen: plan.seen }, amy)).status).toBe(403)
  await ok('POST', '/api/org/regroup', { ...whole, seen: plan.seen })
  expect([await seen(amy), await seen(ben)]).toEqual([['客戶'], ['客戶']])
  expect((await ok('GET', '/api/groups')).groups.map((g: any) => g.name)).toEqual(['業務部'])
  // 管理者會被請去看一次；停止之後就都看不到。
  const { teams: [t] } = await review()
  expect(t).toMatchObject({ name: '業務部', access: 'edit', size: 2, leftover: false })
  expect((await said(url('access-events'))).join('\n')).toContain('「業務資料」的分享換成給群組「業務部」｜部門調整，由 owner@example.com')
  await ok('POST', url('review'), { ...nothing, keepTeams: [t!.id] })
  expect(await review()).toEqual({ people: [], teams: [] })
})

test('合併後先留給原本的人：他們之後調走，就不再算在裡面', async () => {
  const a = await group('業務一部', 'amy'), b = await group('業務二部', 'ben')
  await shareTo(a, 'view')
  const { shares: [s] } = await start(a, b), input: RegroupInput = { from: [a, b], to: [{ name: '業務部', claim: null, people: null }], shares: [{ id: s!.id, to: [], keep: true }] }
  await ok('POST', '/api/org/regroup', { ...input, seen: (await preview(input)).seen })
  expect([await seen(amy), await seen(ben)]).toEqual([['客戶', '薪資'], null])
  expect((await review()).teams).toMatchObject([{ name: '業務一部（調整前）', leftover: true }])
  const { groups: now } = await ok('GET', '/api/groups'), merged = now.find((g: any) => g.name === '業務部'), old = now.find((g: any) => g.leftover)
  expect((await send('POST', `/api/groups/${old.id}/people`, { emails: ['ben@example.com'] })).status).toBe(409)
  await ok('DELETE', `/api/groups/${merged.id}/people/${ids.amy}`)
  expect(await seen(amy)).toBeNull()
})

test('部門拆分：每個人分到哪一邊、每個資料庫給哪一邊；兩邊都給時限制一樣，沒有準備好就整個不做', async () => {
  const a = await group('營運部', 'amy', 'ben', 'p1')
  const share = await shareTo(a, 'edit', ['薪資'])
  await ok('PUT', url('members', `group:${share}`, 'limits', '客戶'), { match: 'all', filters: [{ field: '等級', op: 'is', value: '一般' }] })
  // 改之前要先問的群組，拆開之後兩邊都還是要先問。
  await ok('PUT', url('tables', '客戶', 'gate'), { fields: 'all', add: true, del: true, people: [], only: [`team:${a}`] })
  const { groups: [g], shares: [s] } = await start(a), idOf = (who: string) => g!.people.find((p) => p.email === `${who}@example.com`)!.id
  const to = [{ name: '營運部', claim: null, people: [idOf('amy')] }, { name: '客服部', claim: null, people: [idOf('ben')] }]
  const one = await preview({ from: [a], to, shares: [{ id: s!.id, to: [0], keep: false }] })
  expect(one).toMatchObject({ unplaced: ['p1@example.com'], shifts: [{ email: 'ben@example.com', kind: 'lose' }, { email: 'p1@example.com', kind: 'lose' }] })
  const both: RegroupInput = { from: [a], to, shares: [{ id: s!.id, to: [0, 1], keep: false }] }
  expect((await send('POST', '/api/org/regroup/preview', { ...both, shares: [{ id: s!.id, to: [], keep: false }] })).status).toBe(400)
  const plan = await preview(both)
  expect(plan.shifts).toMatchObject([{ email: 'p1@example.com', kind: 'lose' }])
  // 資料庫這時候連不上：什麼都沒有變，也不留下帳號。
  const count = (await roles()).length
  await pool.query(`update tabloom.databases set port = 1 where id = $1`, [db])
  await app.close(); ({ app, auth } = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' }))
  expect((await send('POST', '/api/org/regroup', { ...both, seen: plan.seen })).status).toBeGreaterThanOrEqual(400)
  await pool.query(`update tabloom.databases set port = $2 where id = $1`, [db, target.port])
  await app.close(); ({ app, auth } = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' }))
  expect([(await ok('GET', '/api/groups')).groups.map((x: any) => x.name), (await roles()).length, await names(ben)]).toEqual([['營運部'], count, ['甲']])
  await ok('POST', '/api/org/regroup', { ...both, seen: plan.seen })
  expect([await names(amy), await names(ben), await seen(amy), await seen(ben)]).toEqual([['甲'], ['甲'], ['客戶'], ['客戶']])
  const { rows: [gate] } = await pool.query(`select config -> 'only' as only from tabloom.gates where database_id = $1`, [db])
  const { groups: after } = await ok('GET', '/api/groups')
  expect(gate.only.toSorted()).toEqual(after.map((x: any) => `team:${x.id}`).toSorted())
  expect([(await write(ben, '丙')).body, await names(owner)]).toEqual([expect.objectContaining({ proposed: 1 }), ['甲', '乙']])
})

test('跟著公司帳號的部門合併：還沒重新登入的人不中斷，登入後照新的部門', async () => {
  const a = await linked('一部', '/一部'), b = await linked('二部', '/二部')
  await login('amy', ['/一部']); await login('ben', ['/二部'])
  await shareTo(a, 'view')
  const { shares: [s] } = await start(a, b), input: RegroupInput = { from: [a, b], to: [{ name: '新部', claim: '/新部', people: null }], shares: [{ id: s!.id, to: [0], keep: false }] }
  await ok('POST', '/api/org/regroup', { ...input, seen: (await preview(input)).seen })
  expect([await seen(amy), await seen(ben)]).toEqual([['客戶', '薪資'], ['客戶', '薪資']])
  await login('amy', ['/一部'])
  await login('ben', ['/新部'])
  expect([await seen(amy), await seen(ben)]).toEqual([['客戶', '薪資'], ['客戶', '薪資']])
  await login('ben', ['/別的部'])
  expect(await seen(ben)).toBeNull()
})

test('每次變動都留下是誰、為什麼；一般同事看不到，給系統管理員看的不說是哪一張表', async () => {
  const sales = await group('業務部', 'amy'), share = await shareTo(sales, 'view')
  await ok('POST', url('members'), { email: 'ben@example.com', access: 'view' })
  await ok('PUT', url('members', ids.ben!, 'limits', '薪資'), { match: 'all', filters: [], hidden: true })
  await ok('PATCH', url('members', ids.ben!), { access: 'edit' })
  await ok('PUT', url('members', `group:${share}`, 'limits', '薪資'), { match: 'all', filters: [], hidden: true })
  await ok('DELETE', url('members', ids.ben!))
  await ok('DELETE', url('groups', share))
  const mine = await said(url('access-events'))
  expect(mine.filter((e) => !e.includes('可以用「業務資料」'))).toEqual([
    '「業務資料」停止分享給群組「業務部」｜由 owner@example.com',
    'amy@example.com 不能再用「業務資料」，原本是透過群組「業務部」｜由 owner@example.com',
    'ben@example.com 不能再用「業務資料」，原本可以改｜由 owner@example.com',
    '群組「業務部」在「業務資料」看得到的範圍改了：「薪資」｜由 owner@example.com',
    'ben@example.com 在「業務資料」從可以看改成可以改｜由 owner@example.com',
    'ben@example.com 在「薪資」整張看不到｜由 owner@example.com',
    '「業務資料」分享給群組「業務部」：可以看｜由 owner@example.com',
    'owner@example.com 成為「業務資料」的管理者｜由 owner@example.com',
  ])
  expect((await send('GET', url('access-events'), undefined, amy)).status).toBe(404)
  expect((await send('GET', '/api/org/events', undefined, amy)).status).toBe(403)
  expect(JSON.stringify(await ok('GET', '/api/org/events'))).not.toContain('薪資')
  // 直接改設定資料庫也留得下來。
  await pool.query('update tabloom.users set admin = true where id = $1', [ids.ben])
  expect((await said('/api/org/events?person=ben'))[0]).toBe('ben@example.com 成為系統管理員｜系統自動')
  await pool.query('update tabloom.users set admin = false where id = $1', [ids.ben])
})

test('草稿給誰看也留下紀錄；系統管理員看的那份不寫是哪一張表', async () => {
  const share = await shareTo(await group('業務部', 'amy'), 'view')
  await pool.query(`insert into tabloom.drafts (database_id, table_name, user_id, guests) values ($1, '薪資', $2, $3)`, [db, ids.owner, [ids.ben, `group:${share}`]])
  await pool.query(`update tabloom.drafts set guests = array_remove(guests, $1)`, [ids.ben])
  await pool.query(`update tabloom.drafts set keys = '{1}'`)
  await pool.query('delete from tabloom.drafts')
  expect((await said(url('access-events'))).slice(0, 3)).toEqual(['「薪資」不再是草稿｜系統自動', '草稿「薪資」不再給 ben@example.com 看｜系統自動', '「薪資」改成草稿，另外給 ben@example.com、群組「業務部」 看｜系統自動'])
  expect(JSON.stringify(await ok('GET', '/api/org/events'))).not.toContain('薪資')
})
