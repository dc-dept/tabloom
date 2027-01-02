import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Database, DatabaseContents, Members } from '../shared/types.ts'
import type { RestoredPage } from '../shared/platform/restored.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'
import { unflag } from '../server/account/org.ts'
import { approversOf } from '../server/access/gates.ts'
import { asBefore, COMPARED } from '../server/platform/restored.ts'

// 還原備份之後：備份之後才收回的預設不恢復，勾了才恢復。會清空測試資料庫，說明見 api.test.ts。
// 現在的內容當作剛換上的備份，還原前的樣子用同一份設定改幾個地方做出來；真的備份與還原在 deploy/hosted/test.ts。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMAS = ['tabloom_restored', 'tabloom_restored_b']
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
type Method = 'GET' | 'PATCH' | 'POST' | 'PUT' | 'DELETE'
type Now = Record<(typeof COMPARED)[number], Record<string, any>[]> & { system: string; closed: Record<string, any>[]; sealed: Record<string, any>[]; skills: Record<string, any>[] }

let started: Awaited<ReturnType<typeof createApp>>
const cookie: Record<string, string> = {}, ids: Record<string, string> = {}
let db: string, other: string
const start = async () => { started = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' }) }
async function send(method: Method, url: string, payload?: object, who = 'owner', headers: Record<string, string> = { cookie: cookie[who]! }) {
  const res = await started.app.inject({ method, url, payload, headers: { host: 'localhost:3000', ...headers } })
  return { status: res.statusCode, body: res.json() }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, body } = await send(...args)
  expect([args[1], status, body.error]).toEqual([args[1], 200, undefined])
  return body
}
const at = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
const people = ['owner', 'boss', 'amy', 'ben', 'cat', 'dan', 'eve'] as const
const signIn = async (who: string) => { cookie[who] = `tabloom_session=${await started.auth.startSession(ids[who]!).then((s) => s.token)}` }

/** 換上備份，還原前的樣子是 change 改過的這一份；null 是沒有可以比的。 */
async function restore(change: ((now: Now) => void) | null) {
  const now = (await pool.query<{ now: Now }>('select tabloom.access_now() as now')).rows[0]!.now
  change?.(now)
  await started.app.close()
  await pool.query('delete from tabloom.withheld; delete from tabloom.restores; delete from tabloom.sessions')
  await pool.query('insert into tabloom.restored_now (now) values ($1)', [change && JSON.stringify(now)])
  await start()
  for (const who of people) await signIn(who)
}
const page = (who = 'owner') => ok<RestoredPage>('GET', '/api/restored', undefined, who)
const said = async (who = 'owner') => (await page(who)).items.map((i) => `${i.kind} ${i.who.replace('@example.com', '')} ${i.about}`.trim()).toSorted()
/** 每一項都勾起來，都要做得到。 */
const giveAll = async (who = 'owner') => expect(await ok('POST', '/api/restored', { give: (await page(who)).items.map((i) => i.id), leave: [] }, who)).toEqual({ failed: [] })
const sees = async (who: string) => { const r = await send('GET', at('tables'), undefined, who); return r.status === 200 ? (r.body as DatabaseContents).tables.map((t) => t.name).toSorted() : r.status }
const drop = (now: Now, table: (typeof COMPARED)[number], gone: (r: Record<string, any>) => boolean) => { now[table] = now[table].filter((r) => !gone(r)) }
const is = (who: string) => (r: Record<string, any>) => String(r.user_id) === ids[who]

beforeAll(async () => {
  const { rows } = await pool.query(`select rolname from pg_roles r where rolname like 'tabloom\\_%' and exists (select from pg_shdepend d join pg_database b on b.oid = d.dbid where d.refobjid = r.oid and b.datname = current_database())`)
  for (const r of rows) await dropRole(pool, r.rolname)
  await pool.query(`drop schema if exists tabloom cascade; ${SCHEMAS.map((s) => `drop schema if exists ${s} cascade; create schema ${s};`).join(' ')}`)
  await start()
  for (const who of people) {
    await started.auth.acceptInvite(await started.auth.invite(`${who}@example.com`, who === 'owner' || who === 'boss'), 'correct horse battery')
    ids[who] = (await pool.query('select id::text from tabloom.users where email = $1', [`${who}@example.com`])).rows[0].id
    await signIn(who)
  }
  const add = async (schema: string) => (await ok<Database>('POST', '/api/databases', { name: schema, host: hostname, port: Number(port), database: pathname.slice(1), schema, ssl: 'disable', username, password })).id
  db = await add(SCHEMAS[0]!); other = await add(SCHEMAS[1]!)
  for (const name of ['訂單', '薪資']) await ok('POST', at('tables'), { name, fields: [{ name: '名稱', kind: 'text' }, { name: '部門', kind: 'text' }] })
  for (const 部門 of ['業務', '研發']) await ok('POST', at('tables', '訂單', 'rows'), { values: { 名稱: 部門, 部門 } })
  for (const who of ['amy', 'ben', 'cat']) await ok('POST', at('members'), { email: `${who}@example.com`, access: 'edit' })
  const { id } = await ok('POST', '/api/groups', { name: '業務部' })
  await ok('POST', `/api/groups/${id}/people`, { emails: ['dan@example.com', 'eve@example.com'] })
  await ok('POST', at('groups'), { group: id, access: 'edit', hidden: ['薪資'] })
})
afterAll(async () => { await started.app.close(); for (const s of SCHEMAS) await pool.query(`drop schema if exists ${s} cascade`); await pool.end() })

test('沒有變的，什麼都不問，大家照常使用', async () => {
  await restore(() => {})
  expect(await page()).toEqual({ at: null, compared: true, items: [], closed: [] })
  expect([await sees('amy'), await sees('dan')]).toEqual([['薪資', '訂單'], ['訂單']])
})

test('備份之後換過的密碼照新的，舊的密碼進不來', async () => {
  const was = (await pool.query('select password_hash from tabloom.users where id = $1', [ids.amy])).rows[0].password_hash
  const login = async () => (await send('POST', '/api/login', { email: 'amy@example.com', password: 'correct horse battery' })).status
  expect(await login()).toBe(200)
  await restore((now) => { now.users.find((u) => String(u.id) === ids.amy)!.password_hash = now.users.find((u) => String(u.id) === ids.ben)!.password_hash.replace(/.$/, 'x') })
  expect(await login()).not.toBe(200)
  await pool.query('update tabloom.users set password_hash = $2 where id = $1', [ids.amy, was])
})

test('備份之後把 AI 關掉的，還原後照樣關著；沒有選過的不會變成選過', async () => {
  await pool.query(`update tabloom.users set display = display - 'ai' || case when id = $1 then '{"ai":"same"}' else '{}' end::jsonb where id = any($2)`, [ids.amy, [ids.amy, ids.ben]])
  await restore((now) => { now.users.find((u) => String(u.id) === ids.amy)!.display.ai = 'off' })
  const { rows } = await pool.query(`select display ->> 'ai' as ai, display ? 'ai' as chosen from tabloom.users where id = any($1) order by id = $2 desc`, [[ids.amy, ids.ben], ids.amy])
  expect(rows).toEqual([{ ai: 'off', chosen: true }, { ai: null, chosen: false }])
})

test('停用的帳號、系統管理員、移除與降級的同事、離開群組的人，都不會自己恢復；勾了才恢復', async () => {
  await restore((now) => {
    now.users.find((u) => String(u.id) === ids.amy)!.active = false
    now.users.find((u) => String(u.id) === ids.boss)!.admin = false
    drop(now, 'members', is('ben')); now.blocked.push({ database_id: Number(db), user_id: Number(ids.ben) })
    now.members.find(is('cat'))!.access = 'view'
    drop(now, 'group_members', is('eve'))
  })
  expect(await said()).toEqual(['admin boss', 'group eve 業務部', 'member ben gone', 'member cat edit', 'user amy'])
  expect((await send('GET', '/api/databases', undefined, 'amy')).status).toBe(401)
  expect([await sees('ben'), await sees('cat'), await sees('dan'), await sees('eve')]).toEqual([404, ['薪資', '訂單'], ['訂單'], 404])
  expect((await send('POST', at('tables', '訂單', 'rows'), { values: { 名稱: 'x' } }, 'cat')).status).toBe(403)
  expect((await send('GET', '/api/users', undefined, 'boss')).status).toBe(403)
  // 別人決定不了，也不知道有這些。
  expect(await page('boss')).toEqual({ at: null, compared: true, items: [], closed: [] })
  const { items } = await page()
  expect((await send('POST', '/api/restored', { give: [items[0]!.id], leave: [] }, 'dan')).status).toBe(409)
  await giveAll()
  expect(await page()).toMatchObject({ at: null, items: [] })
  await signIn('amy')
  expect([await sees('amy'), await sees('ben'), await sees('eve')]).toEqual([['薪資', '訂單'], ['薪資', '訂單'], ['訂單']])
  expect((await send('POST', at('tables', '訂單', 'rows'), { values: { 名稱: 'x' } }, 'cat')).status).toBe(200)
  expect((await send('GET', '/api/users', undefined, 'boss')).status).toBe(200)
  const { members } = await ok<Members>('GET', at('members'))
  expect(members.filter((m) => m.email.startsWith('ben'))).toMatchObject([{ access: 'edit' }])
})

test('看過但不恢復的，不再問，也不會恢復', async () => {
  await restore((now) => drop(now, 'members', is('ben')))
  await ok('POST', '/api/restored', { give: [], leave: (await page()).items.map((i) => i.id) })
  expect([(await page()).at, await sees('ben')]).toEqual([null, 404])
  await ok('POST', at('members'), { email: 'ben@example.com', access: 'edit' })
})

test('後來才藏起來的表與草稿、停止的分享，還原後一樣看不到；表改過名也對得起來', async () => {
  const hidden = { match: 'all', filters: [], hidden: true }
  await restore((now) => {
    now.limits.push({ database_id: Number(db), user_id: Number(ids.amy), table_name: '薪水', config: hidden })
    now.limits.push({ database_id: Number(db), user_id: Number(ids.cat), table_name: '訂單', config: { match: 'all', filters: [{ field: '單位', op: 'is', value: '業務' }] } })
    // 備份之後才建的表，這份備份裡沒有。
    now.limits.push({ database_id: Number(db), user_id: Number(ids.ben), table_name: '後來的', config: hidden })
    now.renames.push({ id: 900, database_id: Number(db), table_name: '薪資', field_name: null, name: '薪水' }, { id: 901, database_id: Number(db), table_name: '訂單', field_name: '部門', name: '單位' })
    drop(now, 'shares', () => true)
  })
  expect(await said()).toEqual(['limit amy 薪資', 'limit cat 訂單', 'share 業務部 gone'])
  expect([await sees('amy'), await sees('ben'), await sees('dan')]).toEqual([['訂單'], ['薪資', '訂單'], 404])
  const orders = async () => (await ok('POST', at('tables', '訂單', 'query'), { match: 'all', filters: [], sorts: [], search: '', limit: 10, offset: 0 }, 'cat')).rows.length
  const few = await orders()
  await giveAll()
  expect([await sees('amy'), await sees('dan')]).toEqual([['薪資', '訂單'], ['訂單']])
  expect(await orders()).toBeGreaterThan(few)

  await restore((now) => { now.drafts.push({ database_id: Number(db), table_name: '薪資', user_id: Number(ids.owner), guests: [], keys: [] }) })
  expect([await said(), await sees('amy')]).toEqual([['draft 薪資'], ['訂單']])
  await giveAll()
  expect(await sees('amy')).toEqual(['薪資', '訂單'])
})

test('對不起來的條件，整張先藏起來，不會看到比較多', async () => {
  await restore((now) => { now.limits.push({ database_id: Number(db), user_id: Number(ids.amy), table_name: '訂單', config: { match: 'all', filters: [{ field: '沒有這一欄', op: 'is', value: 'x' }] } }) })
  expect(await sees('amy')).toEqual(['薪資'])
  await giveAll()
})

test('刪除、停用或換過範圍的金鑰先停著；換過的金鑰照新的；個人的 AI 金鑰刪了就不再有', async () => {
  const bearer = (token: string) => send('GET', '/api/v1/tables', undefined, 'owner', { authorization: `Bearer ${token}` }).then((r) => r.status)
  const key = async (name: string) => ok<{ id: string; token: string }>('POST', at('keys'), { name, tables: ['訂單'] })
  const [gone, wider, rotated, kept] = [await key('刪掉的'), await key('改過範圍的'), await key('換過的'), await key('沒變的')]
  const own = await ok('POST', at('my-keys'), { name: 'AI', tables: ['訂單'], write: false, create: false, days: 30 }, 'amy')
  const account = await ok('POST', at('accounts'), { name: '報表', access: 'view' })
  const login = async () => (await pool.query(`select rolcanlogin as on from pg_roles where rolname = $1`, [account.connection.username])).rows[0].on
  const second = await ok('POST', at('accounts'), { name: '看得少的', access: 'view' })
  const was = (await pool.query('select token_hash from tabloom.keys where id = $1', [kept.id])).rows[0].token_hash as Buffer
  await restore((now) => {
    drop(now, 'keys', (k) => String(k.id) === gone.id); drop(now, 'member_keys', () => true); drop(now, 'accounts', (a) => a.name === '報表')
    now.closed.push({ database_id: Number(db), table_name: '薪資', who: [`account:${second.id}`] })
    now.keys.find((k) => String(k.id) === wider.id)!.changed_at = new Date().toISOString()
    now.keys.find((k) => String(k.id) === rotated.id)!.token_hash = `\\x${was.toString('hex').replace(/^../, '00')}`
  })
  expect(await said()).toEqual(['account 報表 gone', 'account 看得少的 changed', 'key 刪掉的 gone', 'key 改過範圍的 changed'])
  expect(await Promise.all([gone.token, wider.token, rotated.token, kept.token, own.token].map(bearer))).toEqual([401, 401, 401, 200, 401])
  expect(await login()).toBe(false)
  await giveAll()
  expect(await Promise.all([gone.token, wider.token, rotated.token].map(bearer))).toEqual([200, 200, 401])
  expect(await login()).toBe(true)
})

test('移除過的資料庫先封存；換過管理者的換回還原前的那一位', async () => {
  await restore((now) => {
    drop(now, 'databases', (d) => String(d.id) === other)
    now.databases.find((d) => String(d.id) === db)!.owner_id = Number(ids.ben)
  })
  expect(await said()).toEqual(['database tabloom_restored_b'])
  expect((await send('GET', `/api/databases/${other}/tables`)).status).toBe(409)
  expect((await send('GET', at('members'), undefined, 'ben')).status).toBe(200)
  expect((await send('GET', at('members'))).status).toBe(403)
  await giveAll()
  expect((await send('GET', `/api/databases/${other}/tables`)).status).toBe(200)
  await ok('PUT', at('owner'), { user: ids.owner }, 'ben')
})

test('會送到外面的先停著', async () => {
  const { id } = await ok('POST', at('tables', '訂單', 'views'), { name: '週報', config: { match: 'all', filters: [], sorts: [], hidden: [] } })
  await pool.query(`insert into tabloom.deliveries (database_id, view_id, every, day, hour, detail, people, zone, sent_on, at) values ($1, $2, 'week', 1, 9, false, $3, 'Asia/Taipei', '2026-01-01', now())`, [db, id, [ids.amy, ids.ben]])
  const { rows: [a] } = await pool.query(`insert into tabloom.automations (database_id, table_name, name, config) values ($1, '訂單', '通知', '{}') returning id`, [db])
  await pool.query(`insert into tabloom.hooks values ($1, 'x', 'example.com', 'x')`, [a.id])
  const on = async () => [(await pool.query('select people::text from tabloom.deliveries')).rows.map((r) => r.people), (await pool.query('select active from tabloom.automations')).rows[0].active]
  await restore((now) => { drop(now, 'deliveries', () => true); drop(now, 'automations', () => true) })
  expect([await said(), await on()]).toEqual([['hook 通知 gone', 'mail 週報 gone'], [[], false]])
  await giveAll()
  expect(await on()).toEqual([[`{${ids.amy},${ids.ben}}`], true])
  await pool.query('update tabloom.deliveries set whole = true')
  await restore((now) => { now.deliveries[0]!.people = [Number(ids.amy)]; now.deliveries[0]!.whole = false })
  expect([await said(), await on()]).toEqual([[], [[`{${ids.amy}}`], true]])
  expect((await pool.query('select whole from tabloom.deliveries')).rows).toEqual([{ whole: false }])
  await pool.query('delete from tabloom.automations; delete from tabloom.deliveries')
})

test('還原到別的地方：沒有可以比的，金鑰與往外送的都先停，請系統管理員看過', async () => {
  const { token } = await ok('POST', at('keys'), { name: '報表', tables: ['訂單'] })
  for (const change of [null, (now: Now) => { now.system = '1'; drop(now, 'users', () => true) }]) {
    await pool.query('update tabloom.keys set paused_at = null')
    await restore(change)
    const found = await page()
    expect([found.at !== null, found.compared, found.items.some((i) => i.kind === 'key' && i.who === '報表' && i.about === 'new')]).toEqual([true, false, true])
    expect((await send('GET', '/api/v1/tables', undefined, 'owner', { authorization: `Bearer ${token}` })).status).toBe(401)
    expect(await sees('amy')).toEqual(['薪資', '訂單'])
    expect(await page('amy')).toMatchObject({ at: null, compared: true })
    await ok('POST', '/api/restored', { give: [], leave: found.items.map((i) => i.id), seen: true })
    expect(await page()).toMatchObject({ at: null, compared: true, items: [] })
  }
})

test('一位系統管理員都不剩時照備份，不會沒有人能決定', async () => {
  await restore((now) => { for (const u of now.users) u.admin = false })
  expect((await send('GET', '/api/users')).status).toBe(200)
})

test('連不上而沒有整理好的資料庫先關著，連得上之後接著整理，已經決定的不會再被收回', async () => {
  await pool.query('update tabloom.databases set port = 1 where id = $1', [db])
  await restore((now) => { drop(now, 'shares', () => true); now.users.find((u) => String(u.id) === ids.cat)!.active = false })
  expect((await page()).closed).toEqual([SCHEMAS[0]])
  const shut = await send('GET', at('tables'), undefined, 'amy')
  expect([shut.status, shut.body.error]).toEqual([503, expect.stringContaining('剛還原備份')])
  await ok('POST', '/api/restored', { give: (await page()).items.filter((i) => i.kind === 'user').map((i) => i.id), leave: [] })
  await pool.query('update tabloom.databases set port = $2 where id = $1', [db, Number(port)])
  await started.app.close()
  await start()
  expect([(await page()).closed, await sees('amy'), await sees('dan')]).toEqual([[], ['薪資', '訂單'], 404])
  expect((await pool.query('select active from tabloom.users where id = $1', [ids.cat])).rows[0].active).toBe(true)
  await giveAll()
})

test('備份之後標成機密的欄位照樣是機密，欄位改過名也對得起來；不再分享的步驟不會又分享', async () => {
  const { connection } = await ok('POST', at('accounts'), { name: '對帳', access: 'view' })
  const reads = async (field: string) => (await pool.query(`select has_column_privilege($1, '${SCHEMAS[0]}.訂單', $2, 'select') as yes`, [connection.username, field])).rows[0].yes
  const { id } = await ok('POST', at('skills'), { name: '做法', when: '試的時候', steps: '照做' })
  await pool.query('insert into tabloom.skill_readers (skill_id, user_id) values ($1, $2), ($1, $3)', [id, ids.amy, ids.ben])
  expect([await reads('部門'), await reads('名稱')]).toEqual([true, true])
  await restore((now) => {
    now.sealed.push({ database_id: Number(db), table_name: '訂單', fields: ['單位', '後來的欄位'] })
    now.renames.push({ id: 901, database_id: Number(db), table_name: '訂單', field_name: '部門', name: '單位' })
    drop(now, 'skill_readers', is('ben'))
  })
  expect([await reads('部門'), await reads('名稱')]).toEqual([false, true])
  expect((await pool.query(`select config -> 'sealed' as sealed from tabloom.views where database_id = $1 and kind = 'base' and table_name = '訂單'`, [db])).rows).toEqual([{ sealed: ['部門'] }])
  expect((await pool.query('select user_id::text as id from tabloom.skill_readers')).rows).toEqual([{ id: ids.amy }])
  expect(await said()).toEqual([])
})

test('備份之後決定收起來的敏感欄位，還原後照樣收著；比還原前嚴的不放寬', async () => {
  const oid = (await pool.query(`select '${SCHEMAS[0]}.訂單'::regclass::oid::text as oid`)).rows[0].oid
  await pool.query(`insert into tabloom.graded (database_id, table_oid, field_name, level) values ($1, $2, '名稱', 'hide')`, [db, oid])
  await restore((now) => { now.graded = [{ database_id: Number(db), table_oid: Number(oid), field_name: '名稱', level: 'open', by_id: null }, { database_id: Number(db), table_oid: Number(oid), field_name: '單位', level: 'mask', by_id: Number(ids.amy) }]
    now.renames.push({ id: 901, database_id: Number(db), table_name: '訂單', field_name: '部門', name: '單位' }) })
  expect((await pool.query(`select field_name as f, level from tabloom.graded where field_name <> '單位' order by 1`)).rows).toEqual([{ f: '名稱', level: 'hide' }, { f: '部門', level: 'mask' }])
})

const column = async (sql: string, ...values: unknown[]) => (await pool.query({ text: sql, values, rowMode: 'array' })).rows.map((r) => r[0])
const DAY = 86_400_000, ago = (days: number) => new Date(Date.now() - days * DAY).toISOString()

test('調部門後等負責人確認的期限照還原前的，過了就停；還原前確認過的不會又被問', async () => {
  const wait = (m: Record<string, any>, days: number) => Object.assign(m, { asked_at: ago(days), asked_why: 'moved' })
  // 備份那時就在等，之後確認過了。
  await pool.query(`update tabloom.members set asked_at = now() - interval '20 days', asked_why = 'moved' where database_id = $1 and user_id = $2`, [db, ids.cat])
  await restore((now) => {
    wait(now.members.find(is('amy'))!, 3); wait(now.members.find(is('ben'))!, 15)
    Object.assign(now.members.find(is('cat'))!, { asked_at: null, asked_why: null })
    now.shares[0]!.asked_at = ago(3)
  })
  expect(await said()).toEqual([])
  expect([await sees('amy'), await sees('ben'), await sees('cat')]).toEqual([['薪資', '訂單'], 404, ['薪資', '訂單']])
  expect(await column('select asked_at is not null from tabloom.shares')).toEqual([true])
  // 備份裡沒有離開部門的紀錄，不能當作已經回來了。
  await unflag(pool)
  expect(await column(`select u.email from tabloom.members m join tabloom.users u on u.id = m.user_id where m.asked_why = 'moved' order by 1`)).toEqual(['amy@example.com', 'ben@example.com'])
  await pool.query('update tabloom.members set asked_at = null, asked_why = null; update tabloom.shares set asked_at = null')
})

test('群組收起來的欄位只補回、不問；其他範圍勾了恢復，欄位照樣收著；每個人只看自己的也照還原前的', async () => {
  await ok('POST', at('tables'), { name: '報名', fields: [{ name: '姓名', kind: 'text' }, { name: '身分證字號', kind: 'text' }, { name: '本人', kind: 'person' }] })
  for (const who of ['dan', 'eve']) await ok('POST', at('tables', '報名', 'rows'), { values: { 姓名: who, 身分證字號: 'A123456789', 本人: `${who}@example.com` } })
  const look = async (who: string) => (await ok('POST', at('tables', '報名', 'query'), { match: 'all', filters: [], sorts: [], search: '', limit: 10, offset: 0 }, who)).rows.map((r: any) => Object.keys(r.values).includes('身分證字號') ? `${r.values.姓名}+` : r.values.姓名).toSorted()
  const limit = (config: object) => (now: Now) => { now.shares[0]!.limits['報名'] = { match: 'all', filters: [], ...config } }
  const columns = { 身分證字號: 'hide' }, mine = [{ field: '本人', op: 'isMe', value: '' }]
  expect(await look('dan')).toEqual(['dan+', 'eve+'])

  await restore(limit({ filters: mine, columns }))
  expect(await said()).toEqual(['limit 群組「業務部」 報名'])
  expect([await look('dan'), await look('eve')]).toEqual([['dan'], ['eve']])
  await giveAll()
  expect(await look('dan')).toEqual(['dan', 'eve'])

  await pool.query(`update tabloom.shares set limits = limits - '報名'`)
  await restore(limit({ columns }))
  expect([await said(), await look('dan')]).toEqual([[], ['dan', 'eve']])

  // 備份那時只能看的群組看得到整張，之後改回草稿：恢復成正式時不經過畫面，敏感的欄位照樣先收。
  const { groups } = await ok<Members>('GET', at('members')), share = String(groups[0]!.id)
  await ok('PATCH', at('groups', share), { access: 'view' })
  await ok('PUT', at('members', `group:${share}`, 'limits', '報名'), { match: 'all', filters: [] })
  expect(await look('dan')).toEqual(['dan+', 'eve+'])
  await restore((now) => { now.drafts.push({ database_id: Number(db), table_name: '報名', user_id: Number(ids.owner), guests: [], keys: [] }) })
  expect([await said(), (await sees('dan') as string[]).includes('報名')]).toEqual([['draft 報名'], false])
  await giveAll()
  expect(await look('dan')).toEqual(['dan', 'eve'])
  await ok('PATCH', at('groups', share), { access: 'edit' })
})

test('重要的表、代理人與換過的負責人照還原前的', async () => {
  const text = async (who: string) => (await send('POST', at('tables', '訂單', 'rows'), { values: { 名稱: who } }, who)).body
  const rows = () => column(`select count(*)::int from ${SCHEMAS[0]}.訂單`)
  const oid = (await column(`select '${SCHEMAS[0]}.訂單'::regclass::oid::text`))[0]
  // 備份那時 ben 負責這張表，之後換成 amy，改之前也要先問 amy；代理人從 ben 換成 cat。
  await pool.query(`insert into tabloom.managers values ($1, $2, '訂單', $3)`, [db, ids.ben, oid])
  await pool.query(`insert into tabloom.checks (database_id, table_name, every, user_id) values ($1, '薪資', 30, $2)`, [db, ids.ben])
  await pool.query('update tabloom.databases set deputy_id = $2 where id = $1', [db, ids.ben])
  await restore((now) => {
    now.checks = [{ database_id: Number(db), table_name: '訂單', every: 30, user_id: Number(ids.amy) }]
    now.gates.push({ database_id: Number(db), table_name: '訂單', config: { fields: [], add: true, del: false, only: null, people: [ids.cat] } })
    now.databases.find((d) => String(d.id) === db)!.deputy_id = Number(ids.cat)
  })
  expect(await column('select user_id::text from tabloom.checks where database_id = $1 order by table_name', db)).toEqual([null, ids.amy])
  expect(await column('select deputy_id::text from tabloom.databases where id = $1', db)).toEqual([ids.cat])
  const before = await rows()
  await text('ben')
  expect(await rows()).toEqual(before)
  expect((await approversOf(pool, db, '訂單')).map((a) => a.email.split('@')[0]).toSorted()).toEqual(['amy', 'cat', 'owner'])
  await text('amy')
  expect(await rows()).not.toEqual(before)
})

test('備份之後刪掉或停用的 AI 步驟不會又開始用；敏感欄位的原則照還原前的', async () => {
  const make = async (name: string) => (await ok('POST', at('skills'), { name, when: '試的時候', steps: '照做' })).id as string
  const [gone, off, on] = [await make('刪掉的'), await make('停用的'), await make('沒變的')]
  await pool.query(`update tabloom.skills set state = 'on' where id = any($1)`, [[gone, off, on]])
  await pool.query('insert into tabloom.skill_readers (skill_id, user_id, n) values ($1, $3, 1), ($2, $3, 1)', [gone, on, ids.amy])
  const policy = { topics: {}, words: [{ word: '代號', level: 'hide' }] }
  await restore((now) => {
    now.skills.find((s) => String(s.id) === gone)!.gone = true; now.skills.find((s) => String(s.id) === off)!.state = 'off'
    now.grade_policy = [{ id: true, policy, by_id: Number(ids.owner), at: ago(0) }]
  })
  expect(await column('select state from tabloom.skills where id = any($1) order by id', [gone, off, on])).toEqual(['off', 'off', 'on'])
  expect(await column('select skill_id::text from tabloom.skill_readers where user_id = $1 and skill_id = any($2)', ids.amy, [gone, on])).toEqual([on])
  expect(await column('select policy from tabloom.grade_policy')).toEqual([policy])
  await pool.query('delete from tabloom.grade_policy')
})

/** 還原時不必比對的，以及為什麼。 */
const FREE: Record<string, string> = {
  '內容與它的紀錄，本來就要回到備份那時': 'answers asks automation_runs brand comment_readers comments events exports feedback feedback_shots feedback_todos feedback_wants fields files health history images measure_changes measure_checks measure_versions measure_words measures missions notices objections original_parts original_rows originals pins plans prefs project_answers projected projections seen settled signs sizes sprouts sunshine sunshine_ledger table_groups table_use trash uploads usage watches weekly',
  '只記給了誰、核對的結果，以及教 AI 的步驟內容': 'handouts skill_uses skill_versions spot_checks',
  '等人決定的，還原後再決定一次就好': 'advice integrations key_changes missing orders proposals reports requests',
  '做了什麼，不決定看得到什麼': 'access_events claim_ok made_tables people policy',
  '加回來時才用的舊限制；收回的那一刻會重新記': 'past_limits',
  '只記哪些表看過了；少記的會當成新發現的，敏感欄位再收一次，只會變嚴': 'graded_tables',
  '頻道的網址只有送出時才用，送出的已經停了': 'channels',
  '帳號不給看的表與機密的欄位，以及步驟有沒有在用，由 access_now 另外帶著': 'views skills',
  '停下來的自動化，排著還沒送的一起清掉': 'hook_sends',
  '還原後全部重新登入': 'sessions',
  '還原與更新自己用的': 'applied restored_now restores withheld',
}
test('每一張設定表都說好還原時要不要比對', async () => {
  const { rows } = await pool.query<{ t: string }>(`select table_name as t from information_schema.tables where table_schema = 'tabloom' and table_type = 'BASE TABLE' order by 1`)
  expect([...COMPARED, ...Object.values(FREE).flatMap((x) => x.split(' '))].toSorted()).toEqual(rows.map((r) => r.t))
})

test('改名照順序倒著換回去', () => {
  const r = (id: number, table_name: string, field_name: string | null, name: string) => ({ id, database_id: 1, table_name, field_name, name })
  const limit = { match: 'all' as const, filters: [{ field: '丙', op: 'is' as const, value: 'x', than: { field: '乙' } }], columns: { 丙: 'hide' as const } }
  expect(asBefore([r(1, '甲表', '甲', '乙'), r(2, '甲表', null, '乙表'), r(3, '乙表', '乙', '丙')], '1', '乙表', limit)).toEqual(['甲表', { match: 'all', filters: [{ field: '甲', op: 'is', value: 'x', than: { field: '甲' } }], columns: { 甲: 'hide' } }])
})
