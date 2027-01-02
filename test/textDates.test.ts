import { afterAll, beforeAll, expect, test } from 'vitest'
import { openSheets } from '../ux/answers/sheets.ts'

// 日期存成文字、西元和民國混著寫時，也能查某段時間、依月份分組。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
let bank: Awaited<ReturnType<typeof openSheets>>
beforeAll(async () => { bank = await openSheets(TEST_URL) }, 60_000)
afterAll(() => bank?.close())

type Found = { total: number; link: string; rows: { values: Record<string, string> }[]; groups: { group: string; count: number; totals: Record<string, number> }[]; sources: { cautions: string[] }[] }
const query = (q: object) => bank.tool('query_table', q) as Promise<Found>
const between = (from: string, to: string) => [{ field: '日期', op: 'gte', value: from }, { field: '日期', op: 'lte', value: to }]
/** 每個月是 7 筆，日期各種寫法都有。 */
const monthOf = (text: string) => Number(/[/.-](\d+)[/.-]/.exec(text)![1])

test('某段時間的每一種寫法都找得到；民國年與讀不出日期的列說出來', async () => {
  const march = await query({ table: '進貨', filters: between('2026-03-01', '2026-03-31'), limit: 50 })
  expect(march.total).toBe(7)
  expect(march.rows.map((r) => monthOf(r.values['日期']!))).toEqual(Array(7).fill(3))
  expect(march.sources[0]!.cautions.join()).toMatch(/「日期」有 \d+ 筆寫的是民國年.*「日期」有 12 筆讀不出日期（例如「\d+月小計」）/)
  const half = await query({ table: '進貨', filters: [{ field: '料號', op: 'oneOf', value: 'AB-100、AB100、ab-100、ＡＢ-100' }, { field: '日期', op: 'gte', value: '2026-07-01' }] })
  expect(half.total).toBe(9)
  const checked = await bank.tool('check_answer', { question: '三月進了幾次貨？', answer: '3 月進了 7 次貨。', numbers: [{ text: '7 次', table: '進貨', filters: between('2026-03-01', '2026-03-31'), op: 'count' }] })
  expect(checked).toMatchObject({ ok: true })
})

test('依月份分組，金額也是文字時一起算；小計列歸在空白', async () => {
  const { groups } = await query({ table: '進貨', groupBy: { field: '日期', every: 'month' }, totals: [{ field: '金額', op: 'sum' }] })
  expect(groups).toHaveLength(13)
  expect(groups[0]).toMatchObject({ group: '2026-01-01', count: 7, totals: { 'sum(金額)': 26350 } })
  expect(groups.at(-1)).toMatchObject({ group: null, count: 12 })
})

test('不存在的日期、沒有年份的讀不出來但不會出錯；不是日期的欄位照樣擋下', async () => {
  await bank.pool.query(`insert into public."檢驗" ("料號", "日期") values ('D1', '2026/2/30'), ('D1', '3/5'), ('D1', '99/3/5'), ('D1', '民國 99 年 3 月 5 日'), ('D1', '２０２６／３／５'), ('D1', '2026-03-05 14:30'), ('D1', null)`)
  const of = async (op: string, value: string) => (await query({ table: '檢驗', filters: [{ field: '料號', op: 'is', value: 'D1' }, { field: '日期', op, value }] })).total
  expect([await of('gte', '2026-03-05'), await of('gt', '2026-03-05'), await of('lt', '2011-01-01')]).toEqual([2, 0, 1])
  await expect(query({ table: '進貨', filters: [{ field: '供應商', op: 'gte', value: '2026-01-01' }] })).rejects.toThrow('多半不是完整的日期')
  // 寫了多久一組、但欄位不是日期的，照原本的文字分組。
  expect((await query({ table: '進貨', groupBy: { field: '供應商', every: 'month' } })).groups.length).toBeGreaterThan(5)
})
