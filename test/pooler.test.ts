import net from 'node:net'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { alwaysAsked, createPool, isPooled, prepare, transaction } from '../server/db.ts'
import { explainConnectError } from '../server/errors.ts'
import { createApp } from '../server/app.ts'

// 代管的 PostgreSQL 前面常有連線池（PgBouncer）。這裡用一個小的代替：不收開頭帶的設定，程序編號也是自己編的。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const SCHEMA = 'pooler_test'
const refused: string[] = [], sockets = new Set<net.Socket>()
const relay = net.createServer((near) => {
  const target = new URL(TEST_URL), far = net.connect(Number(target.port || 5432), target.hostname)
  for (const s of [near, far]) sockets.add(s.on('error', () => {}))
  near.once('data', (d) => { for (const name of ['statement_timeout', 'idle_in_transaction_session_timeout', 'options']) if (d.includes(`${name}\0`)) refused.push(name) })
  near.on('data', (d) => far.write(d)).on('close', () => far.destroy())
  far.on('data', (d) => {
    const at = d.indexOf(Buffer.from([0x4b, 0, 0, 0, 12]))
    if (at >= 0) d.writeInt32BE(1, at + 5)
    near.write(d)
  }).on('close', () => near.destroy())
})
const direct = createPool({ connectionString: TEST_URL })
let through: URL, pool: ReturnType<typeof createPool>

beforeAll(async () => {
  await new Promise<void>((done) => relay.listen(0, '127.0.0.1', done))
  through = Object.assign(new URL(TEST_URL), { hostname: '127.0.0.1', port: String((relay.address() as net.AddressInfo).port) })
  pool = createPool({ connectionString: through.href })
  await direct.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}; create table ${SCHEMA}.t (id int primary key, 名稱 text); insert into ${SCHEMA}.t select i, '名' || i from generate_series(1, 2500) i`)
})
afterAll(async () => {
  await direct.query(`drop schema if exists ${SCHEMA} cascade`)
  await Promise.all([pool.end(), direct.end()])
  for (const s of sockets) s.destroy()
  relay.close()
})

const SHOW = `select current_setting('statement_timeout') as query, current_setting('idle_in_transaction_session_timeout') as idle, current_setting('jit') as jit`
const LIMITED = { query: '30s', idle: '2min', jit: 'off' }

test('直接連線時設在連線上；經過連線池時只設在交易裡，不影響共用那條連線的別人', async () => {
  expect((await direct.query(SHOW)).rows).toEqual([LIMITED])
  expect(await transaction(direct, async (tx) => isPooled(tx))).toBe(false)
  const before = (await pool.query(SHOW)).rows[0]
  expect(before).not.toEqual(LIMITED)
  expect(await transaction(pool, async (tx) => [isPooled(tx), (await tx.query(SHOW)).rows[0]])).toEqual([true, LIMITED])
  expect((await pool.query(SHOW)).rows[0]).toEqual(before)
  expect(refused).toEqual([])
})

test('經過連線池時，大的表格也能整份下載，而且不把東西留在共用的連線上', async () => {
  const { app, auth } = await createApp({ pool: direct, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  try {
    const cookie = `tabloom_session=${(await auth.acceptInvite(await auth.invite('owner@example.com', true), 'correct horse battery')).token}`
    const send = (url: string, payload: object) => app.inject({ method: 'POST', url: encodeURI(url), payload, headers: { host: 'localhost:3000', cookie } })
    const { id } = (await send('/api/databases', { name: '測試', host: through.hostname, port: Number(through.port), database: through.pathname.slice(1), schema: SCHEMA, ssl: 'disable', username: through.username, password: through.password })).json()
    const res = await send(`/api/databases/${id}/tables/t/export`, { match: 'all', filters: [], sorts: [], search: '', fields: ['id', '名稱'], timeZone: 'Asia/Taipei' })
    expect([res.statusCode, res.body.trim().split('\n').length]).toEqual([200, 2501])
    // 留著的 cursor 會被下一個用到那條連線的人碰到。
    const { rows } = await direct.query(`select left(query, 40) as query from pg_stat_activity where application_name = 'tabloom' and state like 'idle in transaction%'`)
    expect(rows).toEqual([])
  } finally {
    await app.close()
  }
})

test('連線池拒絕登入時說得出原因，不會說成連線中斷', () => {
  const said = (message: string) => explainConnectError(Object.assign(new Error(message), { code: '08P01' }))?.message
  expect(said('SASL authentication failed')).toContain('拒絕登入')
  expect(said('no such user: a')).toContain('auth_query')
  expect(said('no such database: x')).toBe('伺服器上沒有這個名稱的資料庫。')
  expect(said('server conn crashed?')).toContain('連線中斷')
})

test('停用的資料庫只能讀：直接連線與經過連線池都由 PostgreSQL 擋下', async () => {
  for (const from of [TEST_URL, through.href]) {
    const reading = createPool({ connectionString: from, onConnect: async (c) => { await prepare(c, true) } })
    try {
      await expect(transaction(reading, (tx) => tx.query(`insert into ${SCHEMA}.t values (0, 'x')`))).rejects.toMatchObject({ code: '25006' })
      expect(await transaction(reading, async (tx) => (await tx.query(`select 名稱 from ${SCHEMA}.t where id = 1`)).rows)).toEqual([{ 名稱: '名1' }])
    } finally { await reading.end() }
  }
  // 共用同一條連線的別人不受影響。
  await transaction(pool, (tx) => tx.query(`update ${SCHEMA}.t set 名稱 = 名稱 where id = 1`))
})

test('替誰問的：直接連線寫在連線上，經過連線池寫在每個交易，共用那條連線的別人看不到', async () => {
  const WHO = `select current_setting('tabloom.me', true) as me`
  for (const from of [TEST_URL, through.href]) {
    const hers = alwaysAsked(createPool({ connectionString: from, max: 1, onConnect: async (c) => { await prepare(c, false, `o'amy@example.com`) } }))
    try {
      expect((await hers.query(WHO)).rows).toEqual([{ me: `o'amy@example.com` }])
      expect(await transaction(hers, async (tx) => (await tx.query(WHO)).rows)).toEqual([{ me: `o'amy@example.com` }])
      // 查詢有錯之後，同一條連線仍然能用。
      await expect(hers.query('select 1/0')).rejects.toMatchObject({ code: '22012' })
      expect((await hers.query(`select $1::text as x`, ['a'])).rows).toEqual([{ x: 'a' }])
      const bare = await hers.connect()
      expect((await bare.query(WHO)).rows[0].me || null).toBe(from === TEST_URL ? `o'amy@example.com` : null)
      bare.release()
    } finally { await hers.end() }
  }
})
