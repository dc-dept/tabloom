import { beforeEach, type RunnerTestCase, type RunnerTestSuite } from 'vitest'
import { share } from '../test/split.ts'

// TEST_PART=2/4 只跑這個檔案四份中的第二份，自動檢查才能同時跑（test/split.ts）。
// 從檔案裡全部的測試分，所以新的測試會自己分到其中一份，合起來一定是全部。
const [part, parts] = (process.env.TEST_PART ?? '1/1').split('/').map(Number) as [number, number]
if (!(part >= 1 && part <= parts)) throw new Error('TEST_PART 要寫成 1/4 這樣。')

/** 特別久的測試大約幾秒，只用來分得平均；沒有寫的都當作一樣久。 */
const LONG: [RegExp, number][] = [[/藏起來與遮住的欄位$/, 400], [/也改不了權限以外的內容$/, 310], [/自己開的金鑰：|^金鑰只讀得到/, 240], [/^f(view|edit)：/, 220], [/^沒有登入、/, 107]]
const seconds = (t: { name: string }) => LONG.find(([name]) => name.test(t.name))?.[1] ?? 12

const testsIn = (s: Pick<RunnerTestSuite, 'tasks'>): RunnerTestCase[] => s.tasks.flatMap((t) => (t.type === 'suite' ? testsIn(t) : [t]))
let mine: Set<string> | undefined
beforeEach(({ task, skip }) => {
  mine ??= new Set(share(testsIn(task.file), parts, seconds)[part - 1]!.map((t) => t.id))
  if (!mine.has(task.id)) skip()
})
