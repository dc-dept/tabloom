import net from 'node:net'
import { afterAll, expect, test } from 'vitest'
import { Budget } from '../server/budget.ts'
import { shareOf } from '../server/database/databases.ts'
import { createPool, transaction } from '../server/db.ts'
import { explainConnectError } from '../server/errors.ts'

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const watcher = createPool({ connectionString: TEST_URL })
afterAll(() => watcher.end())

test('很多人各用自己的連線時，總數不超過上限，每個人都查得到', async () => {
  const budget = new Budget(5), name = 'tabloom budget test'
  const people = Array.from({ length: 20 }, () => createPool({ connectionString: TEST_URL, application_name: name, max: 4 }, budget))
  let most = 0, running = true
  const watch = (async () => {
    while (running) most = Math.max(most, Number((await watcher.query('select count(*) as n from pg_stat_activity where application_name = $1', [name])).rows[0].n))
  })()
  const results = await Promise.all(people.flatMap((p, i) => Array.from({ length: 6 }, async () => {
    for (let n = 0; n < 5; n++) await p.query('select pg_sleep(0.002)')
    const tx = await p.connect()
    try { return (await tx.query<{ i: number }>('select $1::int as i', [i])).rows[0]!.i } finally { tx.release() }
  })))
  running = false
  await watch
  expect(results).toEqual(people.flatMap((_, i) => Array(6).fill(i)))
  expect(people.reduce((n, p) => n + p.totalCount, 0)).toBeLessThanOrEqual(5)
  // 關掉的連線，伺服器晚一點才會收起來，所以多容許幾條。
  expect(most).toBeLessThanOrEqual(8)
  await Promise.all(people.map((p) => p.end()))
})

test('滿了的時候，先等自己的連線，不去關別人的', async () => {
  const budget = new Budget(2), config = { connectionString: TEST_URL, max: 4 }
  const [a, b] = [createPool(config, budget), createPool(config, budget)]
  let opened = 0
  for (const p of [a, b]) { p.on('connect', () => { opened++ }); await p.query('select 1') }
  for (let n = 0; n < 5; n++) for (const p of [a, b]) await Promise.all([1, 2, 3].map(() => p.query('select pg_sleep(0.005)')))
  expect(opened).toBe(2)
  // 正在用一條、又要另一條的，等一下就會去關別人閒置的，不會卡住。
  const held = await a.connect()
  expect((await a.query('select 1 as ok')).rows).toEqual([{ ok: 1 }])
  held.release()
  await Promise.all([a.end(), b.end()])
})

test('依資料庫允許的連線總數決定用幾條', () => {
  expect([20, 100, 200, 1000].map(shareOf)).toEqual([12, 60, 120, 200])
})

test('連不上時說明原因，不會占住位置', async () => {
  const budget = new Budget(1)
  const bad = createPool({ connectionString: Object.assign(new URL(TEST_URL), { password: 'wrong' }).href }, budget), good = createPool({ connectionString: TEST_URL }, budget)
  const wrong = Promise.allSettled([bad.query('select 1'), bad.query('select 1'), bad.query('select 1')])
  expect((await good.query('select 1 as ok')).rows).toEqual([{ ok: 1 }])
  expect((await wrong).map((r) => r.status)).toEqual(['rejected', 'rejected', 'rejected'])
  await Promise.all([bad.end(), good.end()])
})

test('網路斷了卻沒有通知時，等一下就放棄，恢復後能繼續用', async () => {
  const target = new URL(TEST_URL), sockets = new Set<net.Socket>()
  let cut = false
  const relay = net.createServer((near) => {
    const far = net.connect(Number(target.port || 5432), target.hostname)
    for (const [from, to] of [[near, far], [far, near]] as const) {
      sockets.add(from)
      from.on('data', (d) => { if (!cut) to.write(d) }).on('error', () => {})
    }
  })
  await new Promise<void>((done) => relay.listen(0, '127.0.0.1', done))
  const through = Object.assign(new URL(TEST_URL), { hostname: '127.0.0.1', port: String((relay.address() as net.AddressInfo).port) })
  const pool = createPool({ connectionString: through.href, query_timeout: 500 }, new Budget(1))
  try {
    const stuck = await transaction(pool, async (tx) => {
      cut = true
      await tx.query('select 1')
    }).catch((e: unknown) => e)
    expect(explainConnectError(stuck)?.message).toBe('資料庫一直沒有回應，請稍後再試。')
    cut = false
    expect((await pool.query('select 1 as ok')).rows).toEqual([{ ok: 1 }])
  } finally {
    await pool.end()
    for (const s of sockets) s.destroy()
    relay.close()
  }
})
