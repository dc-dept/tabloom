import { afterAll, expect, test } from 'vitest'
import { Budget } from '../server/budget.ts'
import { createPool } from '../server/db.ts'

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

test('連不上時說明原因，不會占住位置', async () => {
  const budget = new Budget(1)
  const bad = createPool({ connectionString: Object.assign(new URL(TEST_URL), { password: 'wrong' }).href }, budget), good = createPool({ connectionString: TEST_URL }, budget)
  const wrong = Promise.allSettled([bad.query('select 1'), bad.query('select 1'), bad.query('select 1')])
  expect((await good.query('select 1 as ok')).rows).toEqual([{ ok: 1 }])
  expect((await wrong).map((r) => r.status)).toEqual(['rejected', 'rejected', 'rejected'])
  await Promise.all([bad.end(), good.end()])
})
