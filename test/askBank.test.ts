import { expect, test } from 'vitest'
import { batches, openBank, questions } from '../ux/ask/bank.ts'
import { judge } from '../ux/ask/score.ts'

// 已經看過的題目不能退步。成績不代表沒看過的問題也答得這麼準，那要找沒看過程式的人出新題目，用 ux/ask/score.ts 評分。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'

/** 刻意出得比平常難的幾批：一樣不能自信地答錯，答對的比例另外算。 */
const HARD = ['round25', 'round31'], HARDER = ['round32', 'round34']

/** 題目本身有兩種說得通的答案。 */
const EITHER = ['哪些東部客戶有訂單？']

/** 一萬多題，而且每一批都會變多；GitHub 的機器忙的時候要五分鐘以上。 */
const LONG = 600_000

test('問問看：題庫九成六以上答對，沒有看起來有把握但其實答錯的', { timeout: LONG }, async () => {
  const bank = await openBank(TEST_URL)
  const wrong: string[] = []
  const right = { usual: 0, hard: 0, harder: 0 }, total = { usual: 0, hard: 0, harder: 0 }
  try {
    const all = batches().flatMap((file) => questions(file).map((q) => ({ q, level: HARD.some((h) => file.startsWith(h)) ? 'hard' as const : HARDER.some((h) => file.startsWith(h)) ? 'harder' as const : 'usual' as const })))
    // 一次問好幾題，才不會等太久。
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let next = all.pop(); next; next = all.pop()) {
        const { q, level } = next
        const verdict = await judge(q, await bank.ask(q.ask), bank.sql)
        total[level]++
        if (verdict === 'right') right[level]++
        if (verdict === 'wrong' && !EITHER.includes(q.ask)) wrong.push(q.ask)
      }
    }))
  } finally { await bank.close() }
  expect(wrong).toEqual([])
  expect(right.usual / total.usual).toBeGreaterThan(0.96)
  expect(right.hard / total.hard).toBeGreaterThan(0.76)
  expect(right.harder / total.harder).toBeGreaterThan(0.53)
})
