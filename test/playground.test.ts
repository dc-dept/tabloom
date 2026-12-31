import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { createApp } from '../server/app.ts'
import { isPlayground, renewFromEnv } from '../server/config.ts'
import { createPool } from '../server/db.ts'
import { SharedDatabase } from '../server/database/provision.ts'
import { STORY } from '../server/learn/demoStory.ts'
import { dropRole } from '../server/access/roles.ts'
import { setUpTrial } from '../server/learn/trial.ts'

const DATA = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const URL_ = 'http://localhost:3000'
const pool = createPool({ connectionString: DATA })
type Made = Awaited<ReturnType<typeof createApp>>
let tabloom: Made
const tokens: Record<string, string> = {}

const start = async (playground: string | null, playgroundDaily?: boolean) => {
  const made = await createApp({ pool, secret: 'x'.repeat(32), url: URL_, playground, playgroundDaily })
  await setUpTrial(made, pool, URL_, DATA)
  return made
}
const send = async (who: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT', path: string, payload?: object, on = tabloom) => {
  const res = await on.app.inject({ method, url: encodeURI(`/api${path}`), ...(payload && { payload }), headers: { host: 'localhost:3000', cookie: `tabloom_session=${tokens[who]}` } })
  return { status: res.statusCode, body: res.json() }
}
const ok = async (...a: Parameters<typeof send>) => { const r = await send(...a); if (r.status !== 200) throw new Error(`${a[1]} ${a[2]}: ${JSON.stringify(r.body)}`); return r.body }
const enter = async (who: string, admin = false) => {
  const res = await tabloom.app.inject({ method: 'POST', url: '/api/invite/accept', payload: { token: await tabloom.auth.invite(`${who}@example.com`, admin), password: 'password-123' }, headers: { host: 'localhost:3000' } })
  tokens[who] = /tabloom_session=([^;]+)/.exec(String(res.headers['set-cookie']))![1]!
  return res.json().me.id as string
}
const lists = async (who: string) => (await ok(who, 'GET', '/databases')) as { id: string; name: string; playground?: 'daily' | 'manual'; access: string | null }[]
const demo = async () => (await lists('boss')).find((d) => d.playground)!.id
const names = async (who: string) => (await ok(who, 'GET', `/databases/${await demo()}/tables`)).tables.map((t: { name: string }) => t.name).sort()
const reset = async () => ok('boss', 'POST', '/playground/reset', { tables: (await ok('boss', 'GET', '/playground')).tables })
// 帳號是整台 PostgreSQL 共用的，可能有其他測試留下的，所以只比這次多出來的。
const roles = async (like: string) => (await pool.query<{ name: string }>('select rolname as name from pg_roles where rolname like $1', [like])).rows.map((r) => r.name)
const DEMO = STORY.map((t) => t.name).sort()

const clean = async () => {
  if ((await pool.query(`select to_regclass('tabloom.members') is not null as yes`)).rows[0].yes) {
    const { rows } = await pool.query(`select username from tabloom.members where access is not null union select username from tabloom.shares union select username from tabloom.keys union select username from tabloom.accounts`)
    for (const r of rows) await dropRole(pool, r.username, true)
  }
  const { rows } = await pool.query(`select nspname as name from pg_namespace where nspname ~ '^tabloom_(next|before)_'`)
  for (const r of rows) await pool.query(`drop schema "${r.name}" cascade`)
  await pool.query('drop schema if exists tabloom cascade; drop schema if exists public cascade; create schema public')
}
beforeAll(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
beforeEach(async () => { await tabloom?.app.close(); await clean(); tabloom = await start(DATA); await enter('boss', true) })
afterAll(async () => { await tabloom.app.close(); await clean(); await pool.end() })

test('只有寫明是這個網址，而且是試用站時才算測試區；抄到別的網址不會誤開', () => {
  const at = 'https://try.example.com/tabloom/'
  expect(isPlayground({ TRIAL: 'true', PLAYGROUND_URL: at }, at)).toBe(true)
  expect(isPlayground({ TRIAL: 'true' }, at)).toBe(false)
  expect(isPlayground({ PLAYGROUND_URL: at }, at)).toBe(false)
  for (const url of ['https://www.example.com/tabloom/', 'https://try.example.com/', 'http://try.example.com/tabloom/']) expect(isPlayground({ TRIAL: 'true', PLAYGROUND_URL: at }, url)).toBe(false)
  expect(isPlayground({ TRIAL: 'true', PLAYGROUND_URL: '/tabloom/' }, at)).toBe(true)
  expect(isPlayground({ TRIAL: 'true', PLAYGROUND_URL: '/' }, 'https://try.example.com/')).toBe(false)
  for (const wrong of ['true', '1', '*', '/', '/tabloom', '/other/', '//www.example.com/tabloom/', '/\\www.example.com/tabloom/']) expect(isPlayground({ TRIAL: 'true', PLAYGROUND_URL: wrong }, at)).toBe(false)
})

test('正式區連 API 都沒有，也不會自動加入', async () => {
  const formal = await start(null)
  await enter('amy')
  expect((await send('boss', 'GET', '/playground', undefined, formal)).status).toBe(404)
  expect((await send('boss', 'POST', '/playground/reset', { tables: DEMO }, formal)).status).toBe(404)
  expect(await ok('amy', 'GET', '/databases', undefined, formal)).toEqual([])
  expect((await ok('boss', 'GET', '/databases', undefined, formal))[0]).not.toHaveProperty('playground')
  await formal.app.close()
})

test('登入就看得到、改得了示範資料；同時打開只加入一次，被移除的不會自己回來', async () => {
  const id = await enter('amy'), had = await roles('tabloom_amy_%')
  const [a] = await Promise.all([lists('amy'), lists('amy'), lists('amy')])
  expect(a).toMatchObject([{ name: '示範資料庫', playground: 'daily', access: 'edit' }])
  // 每一筆都記成編造的，搬到正式時才分得出來；但不是範本，不請人清掉範例。
  const marks = (await pool.query(`select table_name as t, jsonb_array_length(config #> '{sample,ids}') as n from tabloom.views where database_id = $1 and config ? 'sample'`, [a![0]!.id])).rows
  expect(new Map(marks.map((m) => [m.t, m.n]))).toEqual(new Map(STORY.map((t) => [t.name, t.rows.length])))
  expect((await ok('amy', 'GET', `/databases/${a![0]!.id}/tables`)).tables.filter((t: { sampled?: true }) => t.sampled)).toEqual([])
  // 業務第一件事是找自己的客戶：客戶從商機帶過來，也要搜尋得到。
  const dolphin = { match: 'all', filters: [], sorts: [], search: '海豚', limit: 50, offset: 0 }
  const needs = (await ok('amy', 'POST', `/databases/${a![0]!.id}/tables/客戶需求/query`, dolphin)).rows as { values: Record<string, string> }[]
  expect(needs.map((r) => r.values['客戶'])).toEqual(Array(4).fill('海豚雲端'))
  expect(needs.filter((r) => r.values['回覆狀態'] === '可以回覆')).toHaveLength(3)
  expect((await roles('tabloom_amy_%')).filter((r) => !had.includes(r))).toHaveLength(1)
  await ok('amy', 'POST', `/databases/${a![0]!.id}/tables/客戶/rows`, { values: { 客戶: '我加的' } })
  await ok('boss', 'DELETE', `/databases/${a![0]!.id}/members/${id}`)
  expect(await lists('amy')).toEqual([])
})

test('重建：全部換回示範資料，帳號、群組與權限不變，原本的留給負責人', async () => {
  const amy = await enter('amy'), db = (await lists('amy'))[0]!.id, at = `/databases/${db}`
  const { id: team } = await ok('boss', 'POST', '/groups', { name: '業務' })
  const cat = await enter('cat')
  await ok('boss', 'POST', `/groups/${team}/people`, { emails: ['cat@example.com'] })
  await ok('boss', 'POST', `${at}/groups`, { group: team, access: 'view' })
  await ok('amy', 'POST', `${at}/tables`, { name: '亂玩的' })
  const { rows: [first] } = await pool.query('select id::text from public."客戶" order by id limit 1')
  await ok('amy', 'POST', `${at}/tables/客戶/changes`, { update: [{ id: first.id, values: { 客戶: '改壞了' } }] })
  const had = await roles('tabloom_key_%')
  await ok('boss', 'POST', `${at}/keys`, { name: '測試', tables: ['客戶'] })
  expect((await roles('tabloom_key_%')).length).toBe(had.length + 1)
  await ok('boss', 'PUT', `${at}/members/${amy}/limits/商機`, { match: 'all', filters: [], hidden: true })
  expect(await names('amy')).not.toContain('商機')

  expect((await send('amy', 'GET', '/playground')).status).toBe(403)
  expect((await send('amy', 'POST', '/playground/reset', { tables: [] })).status).toBe(403)
  expect((await send('boss', 'POST', '/playground/reset', { tables: DEMO })).body.error).toContain('和你剛才看到的不一樣')
  expect(await names('boss')).toContain('亂玩的')

  // 按之前看得到還有誰改過；自己不算。
  expect((await ok('boss', 'GET', '/playground')).others).toEqual(['amy@example.com'])
  await reset()
  expect(await demo()).toBe(db)
  expect((await ok('boss', 'GET', '/playground')).others).toEqual([])
  expect(await names('amy')).toEqual(DEMO)
  expect((await pool.query('select "客戶" from public."客戶" order by id')).rows.map((r) => r['客戶'])).toEqual(['海豚雲端', '山貓伺服器', '白鷺儲存', '赤松電信', '銀杏醫療'])
  await ok('amy', 'POST', `${at}/tables/商機/rows`, { values: { 商機: '重建後加的', 階段: '驗證中' } })
  // 剛才先自己加入的人，照個別的權限；群組的分享也還在。
  expect(await names('cat')).toEqual(DEMO)
  const { rows: people } = await pool.query('select user_id::text as id from tabloom.members where database_id = $1', [db])
  expect(people.map((p) => p.id)).toEqual(expect.arrayContaining([amy, cat]))
  expect((await pool.query('select from tabloom.shares where database_id = $1', [db])).rowCount).toBe(1)
  // 金鑰與它的帳號都沒有留下，原本的角色也讀不到換下來的表格。
  expect((await pool.query(`select from tabloom.keys`)).rowCount).toBe(0)
  expect((await roles('tabloom_key_%')).sort()).toEqual(had.sort())

  const before = (await lists('boss')).find((d) => d.name === '示範資料庫（重建前）')!
  expect((await lists('amy')).map((d) => d.id)).toEqual([db])
  const old = (await ok('boss', 'GET', `/databases/${before.id}/tables`)).tables
  expect(old.map((t: { name: string }) => t.name).sort()).toEqual([...DEMO, '亂玩的'].sort())
  expect(old.find((t: { name: string }) => t.name === '設計規格').views.map((v: { name: string }) => v.name)).toContain('還沒達標的')
  const { rows: [kept] } = await pool.query('select schema_name as schema from tabloom.databases where id = $1', [before.id])
  expect((await pool.query(`select from "${kept.schema}"."客戶" where "客戶" = '改壞了'`)).rowCount).toBe(1)
  const { rows: [role] } = await pool.query('select username from tabloom.members where database_id = $1 and user_id = $2', [db, amy])
  expect((await pool.query(`select has_schema_privilege($1, $2, 'usage') as can`, [role.username, kept.schema])).rows[0].can).toBe(false)

  // 只留最近一次，準備用的也不會留下。
  await reset()
  expect((await lists('boss')).map((d) => d.name).sort()).toEqual(['示範資料庫', '示範資料庫（重建前）'].sort())
  expect((await pool.query(`select from pg_namespace where nspname ~ '^tabloom_(next|before)_'`)).rowCount).toBe(1)
}, 60_000)

test('換上去時有人占著表格：說明原因，現在的內容完全不變', async () => {
  const c = await pool.connect()
  await c.query('begin; select * from public."客戶"')
  const res = await send('boss', 'POST', '/playground/reset', { tables: DEMO })
  await c.query('rollback'); c.release()
  expect(res.status).toBe(409)
  expect(await names('boss')).toEqual(DEMO)
  expect((await lists('boss')).length).toBe(1)
  expect((await pool.query(`select from pg_namespace where nspname ~ '^tabloom_(next|before)_'`)).rowCount).toBe(0)
  await reset()
}, 60_000)

test('每天清晨重建一次；剛開啟的先不動，有人在改就等', async () => {
  const { playground } = tabloom, id = await demo()
  const at = (iso: string) => playground!.tick(new Date(iso))
  const last = (iso: string) => pool.query(`update tabloom.events set at = $1 where action in ('play', 'reset')`, [iso])
  const quiet = (iso: string) => pool.query('update tabloom.history set at = $1', [iso])
  await quiet('2026-12-01T00:00:00Z')
  expect(await at('2027-01-10T21:00:00Z')).toBe(false)
  await last('2027-01-10T03:00:00Z')
  // 台北的半夜還算前一天；清晨四點以後才做。
  expect(await at('2027-01-10T19:30:00Z')).toBe(false)
  await ok('boss', 'POST', `/databases/${id}/tables/客戶/rows`, { values: { 客戶: '還在玩' } })
  await quiet('2027-01-10T19:50:00Z')
  expect(await at('2027-01-10T20:05:00Z')).toBe(false)
  expect(await at('2027-01-10T20:30:00Z')).toBe(true)
  expect((await pool.query(`select from public."客戶" where "客戶" = '還在玩'`)).rowCount).toBe(0)
  await last('2027-01-10T20:30:00Z')
  await quiet('2026-12-01T00:00:00Z')
  expect(await at('2027-01-11T10:00:00Z')).toBe(false)
  // 停用了很久再開啟，也先讓大家看到說明。
  expect(await at('2027-02-20T21:00:00Z')).toBe(false)
}, 60_000)

test('關掉每天重建時，時間到了也不動，管理員仍然可以自己按', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const manual = await start(DATA, false)
  try {
    const tick = vi.spyOn(manual.playground!, 'tick')
    await vi.advanceTimersByTimeAsync(3 * 60_000)
    expect(tick).not.toHaveBeenCalled()
    expect((await send('boss', 'GET', '/databases', undefined, manual)).body.find((d: { playground?: string }) => d.playground)).toMatchObject({ playground: 'manual' })
    await pool.query(`insert into public."客戶" ("客戶") values ('亂玩的')`)
    expect((await send('boss', 'POST', '/playground/reset', { tables: DEMO }, manual)).status).toBe(200)
    expect((await pool.query(`select from public."客戶" where "客戶" = '亂玩的'`)).rowCount).toBe(0)
  } finally { vi.useRealTimers(); await manual.app.close() }
})

test('部署設定可以換上新的示範資料：只做一次，之後重新啟動與全新的站都不動', async () => {
  const id = await demo(), minute = 60_000
  const mess = () => pool.query(`insert into public."客戶" ("客戶") values ('亂玩的')`)
  const messy = async () => (await pool.query(`select from public."客戶" where "客戶" = '亂玩的'`)).rowCount
  await mess()
  // 示範資料是在那個時間之後才放的，或時間還沒到。
  expect(await tabloom.playground!.renew(new Date(Date.now() - 60 * minute))).toBe(false)
  expect(await tabloom.playground!.renew(new Date(Date.now() + 60 * minute))).toBe(false)
  expect(await messy()).toBe(1)
  await pool.query(`update tabloom.events set at = now() - interval '1 day' where database_id = $1`, [id])
  const before = new Date(Date.now() - minute)
  expect(await tabloom.playground!.renew(before)).toBe(true)
  expect(await messy()).toBe(0)
  expect((await lists('boss')).some((d) => d.name.includes('重建前'))).toBe(true)
  await mess()
  expect(await tabloom.playground!.renew(before)).toBe(false)
  expect(await messy()).toBe(1)
}, 60_000)

test('換示範資料的時間要寫清楚，寫錯就不動', () => {
  expect(renewFromEnv({ PLAYGROUND_RENEW: '2026-12-31T20:00:00+08:00' })?.toISOString()).toBe('2026-12-31T12:00:00.000Z')
  for (const PLAYGROUND_RENEW of ['', 'true', '2026-12-31', '2026-12-31T20:00:00', '2026-13-31T20:00:00Z']) expect(renewFromEnv({ PLAYGROUND_RENEW })).toBe(null)
})

test('同一個站另外開的資料庫不是示範：有自己的一區，重建示範時完全不動', async () => {
  // 測試的 PostgreSQL 不一定開了加密連線。
  const local = new URL(DATA)
  local.searchParams.set('sslmode', 'disable')
  const provisioner = new SharedDatabase(local.href)
  const made = await createApp({ pool, secret: 'x'.repeat(32), url: URL_, playground: DATA, playgroundDaily: false, ordering: true, provisioner })
  const call = async (method: 'GET' | 'POST', path: string, body?: object) => {
    const r = await send('boss', method, path, body, made)
    expect([r.status, r.body.error]).toEqual([200, undefined])
    return r.body
  }
  try {
    await call('POST', '/orders', { dept: '總務部', name: '正式資料', purpose: '放真的資料', secrecy: 'internal' })
    await call('POST', `/orders/${(await call('GET', '/orders')).orders[0].id}/approve`, {})
    const formal = (await call('GET', '/databases')).find((d: { name: string }) => d.name.includes('正式資料'))
    expect(formal).not.toHaveProperty('playground')
    await call('POST', `/databases/${formal.id}/tables`, { name: '設備' })
    await call('POST', `/databases/${formal.id}/tables/設備/rows`, { values: { 名稱: '投影機' } })
    await call('POST', '/playground/reset', { tables: DEMO })
    expect((await call('POST', `/databases/${formal.id}/tables/設備/query`, { match: 'all', filters: [], sorts: [], search: '', offset: 0, limit: 10 })).rows).toMatchObject([{ values: { 名稱: '投影機' } }])
    expect((await call('GET', `/databases/${formal.id}/tables`)).tables.map((t: { name: string }) => t.name)).toEqual(['設備'])
  } finally {
    await made.app.close()
    for (const { name } of (await pool.query(`select rolname as name from pg_roles where rolname ~ '^ws_'`)).rows) await pool.query(`grant "${name}" to current_user; drop owned by "${name}" cascade; drop role "${name}"`)
  }
})
