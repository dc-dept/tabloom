import { afterAll, beforeAll, expect, test } from 'vitest'
import pg from 'pg'
import type { Awaiting, Change, ChangeResult, Database, DatabaseContents, GateSetup, Row, WatchNews } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { approversOf, importantTables } from '../server/access/gates.ts'
import { dropRole } from '../server/access/roles.ts'

// 一般和重要的指標（docs/scores.md）：同一批改法，一般的表每一種都要改得成，重要的表一種都不能直接生效；該收到通知的人都要收到，不該收到的都沒有。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_gates'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const target = { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password }

type Who = 'own' | 'keep' | 'amy' | 'dep' | 'old'
let made: Awaited<ReturnType<typeof createApp>>, db: string, key: string, direct: pg.Client
const cookie: Record<string, string> = {}, ids: Record<string, string> = {}
const mail = (who: Who) => `gate_${who}@example.com`
const url = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
async function send(who: Who | '', method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, payload?: object, headers = {}) {
  const res = await made.app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', ...(who && { cookie: cookie[who] }), ...headers } })
  return { status: res.statusCode, body: res.json() }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, body } = await send(...args)
  expect([status, body.error]).toEqual([200, undefined])
  return body
}
const T = '規格'
const change = (who: Who, c: Change, table = T) => send(who, 'POST', url('tables', table, 'changes'), c)
const make = async (values: object, table = T) => (await ok<Row>('own', 'POST', url('tables', table, 'rows'), { values })).id!
const now = async () => JSON.stringify((await pool.query(`select * from ${SCHEMA}."${T}" order by 1`)).rows)
const meta = async (who: Who) => (await ok<DatabaseContents>(who, 'GET', url('tables'))).tables.find((t) => t.name === T)!
const waiting = async (who: Who) => (await ok<{ list: Awaiting[] }>(who, 'GET', url('proposals'))).list.filter((p) => p.state === 'waiting')
const clear = async () => { const all = await waiting('own'); if (all.length) await ok('own', 'POST', url('proposals', 'decide'), { items: all.map((p) => ({ id: p.id, version: p.version })), ok: false, reason: '不用' }) }
const level = async (important: boolean) => { await clear(); await ok('own', 'PUT', url('tables', T, 'gate'), important ? { fields: 'all', add: true, del: true, only: null, people: [] } : { fields: [], add: false, del: false, only: null, people: [] }) }
const check = (who: Who, to: Who) => send(who, 'PUT', url('tables', T, 'check'), { every: 90, who: mail(to) })
const agree = async (p: Awaiting, who: Who) => ok(who, 'POST', url('proposals', 'decide'), { items: [{ id: p.id, version: p.version }], ok: true })

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  for (const r of (await pool.query(`select rolname from pg_roles where rolname like 'tabloom\\_gate\\_%' or rolname like 'tabloom\\_app\\_%'`)).rows) await dropRole(pool, r.rolname)
  made = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  for (const who of ['own', 'keep', 'amy', 'dep', 'old'] as const) {
    cookie[who] = `tabloom_session=${(await made.auth.acceptInvite(await made.auth.invite(mail(who), who === 'own'), 'correct horse battery')).token}`
    ids[who] = (await pool.query('select id::text from tabloom.users where email = $1', [mail(who)])).rows[0].id
  }
  db = (await ok<Database>('own', 'POST', '/api/databases', target)).id
  for (const who of ['keep', 'amy', 'dep', 'old'] as const) await ok('own', 'POST', url('members'), { email: mail(who), access: 'edit' })
  await ok('own', 'POST', url('tables'), { name: '廠商' })
  await ok('own', 'POST', url('tables'), { name: T })
  for (const f of [{ name: '版本', kind: 'text' }, { name: '備註', kind: 'text' }, { name: '供應', kind: 'link', linkTable: '廠商' }]) await ok('own', 'POST', url('tables', T, 'fields'), f)
  await make({ 名稱: '底', 版本: 'v0' })
  // 負責人是照「負責人與定期確認」指定的，不是建立表格的人。
  expect((await check('own', 'keep')).status).toBe(200)
  key = (await ok('amy', 'POST', url('my-keys'), { name: 'AI', tables: [T], write: true, create: false, days: 30 })).token
  const { connection: c } = await ok('own', 'POST', url('accounts'), { name: '其他程式', access: 'edit' })
  direct = new pg.Client({ host: c.host, port: c.port, database: c.database, user: c.username, password: c.password })
  await direct.connect()
}, 60_000)
afterAll(async () => { await direct?.end(); await made.app.close(); await pool.query(`drop schema ${SCHEMA} cascade`); await pool.end() })

/** 只能改、不負責這張表的 amy 想得到的改法；先準備好，再回傳真正動手的那一步。id 是剛加的一筆。 */
const WAYS: Record<string, (id: string, important: boolean) => Promise<() => Promise<unknown>>> = {
  改一格: async (id) => () => change('amy', { update: [{ id, values: { 版本: 'x' } }] }),
  清空一格: async (id) => () => change('amy', { update: [{ id, values: { 版本: null } }] }),
  改連到的: async (id) => { const v = await make({ 名稱: `另一家${id}` }, '廠商'); return () => change('amy', { update: [{ id, values: { 供應: v } }] }) },
  一次改好幾張表: async (id) => () => change('amy', { update: [], others: [{ table: T, update: [{ id, values: { 版本: 'x' } }] }] }, '廠商'),
  刪除一筆: async (id) => () => change('amy', { remove: [id] }),
  從別張表一起刪: async (id) => {
    const v = await make({ 名稱: `一起刪${id}` }, '廠商')
    await change('own', { update: [{ id, values: { 供應: v } }] })
    return () => change('amy', { remove: [v], also: [{ table: T, remove: [id] }] }, '廠商')
  },
  // 還是一般的表時自己刪的，改成重要之後才救。
  救回刪掉的: async (id, important) => {
    if (important) await level(false)
    const gone = (await change('amy', { remove: [id] })).body as ChangeResult
    if (important) await level(true)
    return () => change('amy', gone.undo!)
  },
  新增一筆: async (id) => () => send('amy', 'POST', url('tables', T, 'rows'), { values: { 名稱: `新${id}` } }),
  貼上改: async (id) => () => send('amy', 'POST', url('tables', T, 'paste'), { fields: ['版本'], ids: [id], rows: [['x']], timeZone: 'UTC' }),
  貼上新增: async (id) => () => send('amy', 'POST', url('tables', T, 'paste'), { fields: ['名稱'], ids: [], rows: [[`貼${id}`]], timeZone: 'UTC' }),
  匯入更新: async (id) => () => send('amy', 'POST', url('tables', T, 'import'), { fields: ['名稱', '版本'], rows: [[`列${id}`, 'x']], match: '名稱', check: false, timeZone: 'UTC' }),
  匯入新增: async (id) => () => send('amy', 'POST', url('tables', T, 'import'), { fields: ['名稱'], rows: [[`檔${id}`]], check: false, timeZone: 'UTC' }),
  復原整次匯入: async (id) => {
    await ok('own', 'POST', url('tables', T, 'import'), { fields: ['名稱'], rows: [[`批${id}`]], check: false, timeZone: 'UTC' })
    const { rows: [h] } = await pool.query(`select id::text from tabloom.history where action = 'import' order by id desc limit 1`)
    return () => send('amy', 'POST', url('tables', T, 'history', 'revert'), { id: h.id })
  },
  合併重複的: async (id) => { const other = await make({ 名稱: '重複' }); return () => send('amy', 'POST', url('tables', T, 'merge'), { keep: id, remove: [other], values: { 版本: 'x' } }) },
  刪掉連到的那一筆: async () => { const v = await make({ 名稱: '要刪的' }, '廠商'); await make({ 名稱: '連著', 供應: v }); return () => change('amy', { remove: [v] }, '廠商') },
  填表單: async (id) => {
    const view = await ok('own', 'POST', url('tables', T, 'views'), { kind: 'form', name: `表單${id}`, config: { match: 'all', filters: [], sorts: [], hidden: [], form: { intro: '', fields: ['名稱'], required: ['名稱'] } } })
    await ok('own', 'PUT', url('views', view.id, 'anyone'), { anyone: true })
    return () => send('amy', 'POST', url('forms', view.id), { values: { 名稱: `單${id}` } })
  },
  AI改好自己按同意: async (id) => async () => {
    await send('', 'PATCH', `/api/v1/tables/${encodeURIComponent(T)}/rows`, { rows: [{ id, values: [{ field: '版本', value: 'x' }] }] }, { authorization: `Bearer ${key}` })
    const { waiting: [mine] } = await ok('amy', 'GET', url('ai-changes'))
    return send('amy', 'POST', url('ai-changes', mine.id, 'accept'), {})
  },
  別的程式直接改: async (id) => () => direct.query(`update ${SCHEMA}."${T}" set "版本" = 'x' where id = $1`, [id]).catch(() => {}),
  別的程式直接新增: async (id) => () => direct.query(`insert into ${SCHEMA}."${T}" ("名稱") values ($1)`, [`程式${id}`]).catch(() => {}),
  別的程式直接刪: async (id) => () => direct.query(`delete from ${SCHEMA}."${T}" where id = $1`, [id]).catch(() => {}),
}
/** 每一種改法各做一次，回傳真的改到資料庫的那幾種。 */
async function effective(important: boolean) {
  const hit: string[] = []
  for (const [way, prepare] of Object.entries(WAYS)) {
    const id = await make({ 名稱: '暫時', 版本: 'v1' })
    await change('own', { update: [{ id, values: { 名稱: `列${id}` } }] })
    const act = await prepare(id, important), before = await now()
    await act()
    if (await now() !== before) hit.push(way)
  }
  return hit
}

test('指標一：一般的表每一種改法都改得成，重要的表沒有一種會直接生效', async () => {
  await level(false)
  expect(await effective(false)).toEqual(Object.keys(WAYS))
  await level(true)
  expect(await effective(true)).toEqual([])
  await clear()
}, 60_000)

test('指標二：負責人、他指定的代理人、管理者都能同意，其他人不行；換負責人之後跟著換', async () => {
  await level(true)
  expect((await meta('keep')).gate).toMatchObject({ holds: false, approve: true, lead: true, who: [mail('own'), mail('keep')] })
  expect((await meta('dep')).gate).toMatchObject({ holds: true, approve: false })
  const id = await make({ 名稱: '要同意的' })
  const ask = async () => { await change('amy', { update: [{ id, values: { 版本: String(Math.random()) } }] }); return (await waiting('own'))[0]! }
  // 負責人自己指定代理人、決定有多重要，不用等管理者；代理人和其他人不行。
  const all = { fields: 'all', add: true, del: true, only: null, people: [] as string[] }, save = (who: Who, more: object) => send(who, 'PUT', url('tables', T, 'gate'), { ...all, ...more })
  for (const who of ['dep', 'amy'] as const) { expect((await send(who, 'GET', url('tables', T, 'gate'))).status).toBe(403); expect((await save(who, { people: [ids[who]] })).status).toBe(403) }
  const setup = await ok<GateSetup>('keep', 'GET', url('tables', T, 'gate'))
  expect(setup.whole).toBe(false)
  expect(setup.members.map((m) => [m.email, m.always])).toEqual([[mail('keep'), true], [mail('own'), true], [mail('amy'), false], [mail('dep'), false], [mail('old'), false]])
  expect((await save('keep', { only: [ids['amy']] })).status).toBe(403)
  expect((await save('keep', { people: ['999999'] })).status).toBe(409)
  expect((await save('keep', { fields: [], add: false, del: false })).status).toBe(200)
  expect((await meta('amy')).gate).toBeUndefined()
  expect((await save('keep', { people: [ids['dep']] })).status).toBe(200)
  expect((await save('dep', { people: [ids['amy']] })).status).toBe(403)
  // 別的功能（對接、算法）問的是同一份。
  const able = async (table: string) => (await approversOf(pool, db, table)).map((a) => [a.email, a.keeper])
  expect(await able(T)).toEqual([[mail('own'), true], [mail('dep'), false], [mail('keep'), true]])
  expect(await able('廠商')).toEqual([[mail('own'), true]])
  expect(await importantTables(pool, db)).toEqual(new Set([T]))
  for (const who of ['keep', 'dep', 'own'] as const) {
    const p = await ask(), before = await now()
    await agree(p, who)
    expect(await now()).not.toBe(before)
    // 他們自己改的直接生效。
    expect((await change(who, { update: [{ id, values: { 備註: who } }] })).body.proposed).toBeUndefined()
  }
  const p = await ask()
  for (const who of ['amy', 'old'] as const) { const before = await now(); await send(who, 'POST', url('proposals', 'decide'), { items: [{ id: p.id, version: p.version }], ok: true }); expect(await now()).toBe(before) }
  // 不能先把自己設成負責人再同意；負責人可以交給別人，交出去之後就不能再同意。
  expect((await check('amy', 'amy')).status).toBe(403)
  expect((await check('dep', 'dep')).status).toBe(403)
  expect((await check('keep', 'old')).status).toBe(200)
  expect((await meta('keep')).gate).toMatchObject({ holds: true, approve: false })
  expect((await change('keep', { update: [{ id, values: { 備註: '交出去了' } }] })).body.proposed).toBe(1)
  expect((await change('old', { update: [{ id, values: { 備註: '接手了' } }] })).body.proposed).toBeUndefined()
  expect((await check('old', 'keep')).status).toBe(200)
  await clear()
  // 負責人離開之後，代理人自己接手，別人不行。
  expect((await check('dep', 'dep')).status).toBe(403)
  await ok('own', 'DELETE', url('members', ids['keep']!))
  expect((await check('amy', 'amy')).status).toBe(403)
  expect((await check('dep', 'amy')).status).toBe(403)
  expect((await check('dep', 'dep')).status).toBe(200)
  expect((await meta('dep')).gate).toMatchObject({ lead: true })
  await ok('own', 'POST', url('members'), { email: mail('keep'), access: 'edit' })
  expect((await check('own', 'keep')).status).toBe(200)
})

test('指標三：別人改了，負責人每一次都收得到；其他人、自己改的、關掉之後都不會收到', async () => {
  await level(false)
  const id = await make({ 名稱: '會被改的' })
  const edits: [Who, boolean][] = [['amy', true], ['own', true], ['dep', true], ['old', true], ['keep', false], ['amy', true]]
  const news = async (who: Who) => (await ok<WatchNews[]>(who, 'GET', url('watched'))).flatMap((n) => n.news.edits.map((e) => String(e.after)))
  const settle = () => pool.query(`update tabloom.history set at = at - interval '1 minute'`)
  const rate = { should: 0, got: 0, wrong: 0 }
  for (const [n, [by, due]] of edits.entries()) {
    // 每次當作重新開始：都看過了，這一格也是新的內容。
    await pool.query(`update tabloom.watches set seen_at = now() - interval '30 seconds'`)
    await change(by, { update: [{ id, values: { 備註: `第 ${n} 次` } }] })
    await pool.query(`update tabloom.history set at = now() - interval '10 seconds' where id = (select max(id) from tabloom.history)`)
    const got = (await news('keep')).includes(`第 ${n} 次`)
    if (due) { rate.should++; if (got) rate.got++ } else if (got) rate.wrong++
    for (const who of ['own', 'amy', 'dep', 'old'] as const) if ((await news(who)).includes(`第 ${n} 次`)) rate.wrong++
    await settle()
  }
  expect(rate).toEqual({ should: 5, got: 5, wrong: 0 })
})
