import { afterAll, beforeAll, expect, test } from 'vitest'
import { batches, openBank, questions } from '../ux/ask/bank.ts'
import { judge } from '../ux/ask/score.ts'

// 已經看過的題目不能退步。成績不代表沒看過的問題也答得這麼準，那要找沒看過程式的人出新題目，用 ux/ask/score.ts 評分。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'

/** 刻意出得比平常難的幾批：一樣不能自信地答錯，答對的比例另外算。 */
const HARD = ['round25', 'round31'], HARDER = ['round32', 'round34']

/** 題目本身有兩種說得通的答案。 */
const EITHER = ['哪些東部客戶有訂單？']

const LEVELS = ['usual', 'hard', 'harder'] as const
const levelOf = (file: string) => (HARD.some((h) => file.startsWith(h)) ? 'hard' : HARDER.some((h) => file.startsWith(h)) ? 'harder' : 'usual')
const files = batches(), SIZE = 8
const right = { usual: 0, hard: 0, harder: 0 }, total = { usual: 0, hard: 0, harder: 0 }
let bank: Awaited<ReturnType<typeof openBank>>
beforeAll(async () => { bank = await openBank(TEST_URL) }, 60_000)
afterAll(async () => { await bank?.close() })

// 題目會一直增加，所以分成幾項、各自計時，不會因為總共太多題就超過時間。
for (let at = 0; at < files.length; at += SIZE) {
  const part = files.slice(at, at + SIZE)
  test(`問問看：${part[0]!.replace('.json', '')} 到 ${part.at(-1)!.replace('.json', '')} 沒有看起來有把握但其實答錯的`, { timeout: 180_000 }, async () => {
    const wrong: string[] = []
    const all = part.flatMap((file) => questions(file).map((q) => ({ q, level: levelOf(file) }) as const))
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
    expect(wrong).toEqual([])
  })
}

test('問問看：整份題庫九成六以上答對', () => {
  // 每一題都要算到，前面有一項沒跑完時不能只看跑完的部分。
  const count = (level: string) => files.filter((f) => levelOf(f) === level).reduce((n, f) => n + questions(f).length, 0)
  for (const level of LEVELS) expect(total[level], level).toBe(count(level))
  expect(right.usual / total.usual).toBeGreaterThan(0.96)
  expect(right.hard / total.hard).toBeGreaterThan(0.76)
  expect(right.harder / total.harder).toBeGreaterThan(0.53)
})
