import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { openEdge } from '../ux/answers/edge.ts'

// 資料的邊界：問的那段時間沒有記的，要由程式說出來。會清空測試資料庫，說明見 api.test.ts。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
let bank: Awaited<ReturnType<typeof openEdge>>
beforeAll(async () => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T10:00:00+08:00'), shouldAdvanceTime: false }); bank = await openEdge(TEST_URL) }, 60_000)
afterAll(async () => { vi.useRealTimers(); await bank?.close() })

const during = (table: string, field: string, from: string, until: string, more: object = {}) => bank.tool('query_table', { table, filters: [{ field, op: 'gte', value: from }, { field, op: 'lt', value: until }], limit: 1, ...more })
const cautions = (r: { sources: { cautions: string[] }[] }) => r.sources[0]!.cautions

test('開始記以前、中間整個月沒有記的，都說出來；都有記的不多說', async () => {
  expect(cautions(await during('出車', '日期', '2026-01-01', '2027-01-01'))).toEqual(['「日期」從 2026-04-08 才開始有紀錄，更早的沒有記，不是 0', '2026 年 9 月整個月都沒有紀錄，可能是沒有記，不能當成 0'])
  expect(cautions(await during('出車', '日期', '2026-10-01', '2026-12-01'))).toEqual([])
  expect(cautions(await bank.tool('query_table', { table: '出車', groupBy: { field: '日期', every: 'month' } }))).toEqual([expect.stringContaining('2026 年 9 月')])
})

test('問最近這一段、紀錄卻停在幾天前時，說停在哪一天；問的期間很長或已經過去的不提', async () => {
  const stops = ['「日期」最新一筆是 2026-12-18，之後到 2026-12-28 沒有紀錄，可能是還沒有記']
  expect(cautions(await during('出車', '日期', '2026-11-29', '2026-12-29'))).toEqual(stops)
  expect(cautions(await bank.tool('query_table', { table: '出車', filters: [{ field: '日期', op: 'gte', value: '2026-12-01' }] }))).toEqual(stops)
  expect(cautions(await during('出車', '日期', '2026-10-01', '2027-01-01'))).toEqual(stops)
  expect(cautions(await during('出車', '日期', '2026-07-01', '2027-01-01'))).not.toContain(stops[0])
  expect(cautions(await during('出車', '日期', '2026-11-01', '2026-12-01'))).toEqual([])
  expect(cautions(await during('出車', '日期', '2026-12-01', '2026-12-20'))).toEqual([])
})

test('整段都沒有記時不說成 0；別的條件沒有符合的照舊', async () => {
  const march = await during('出車', '日期', '2026-03-01', '2026-04-01')
  expect([march.total, march.nothing.say]).toEqual([0, expect.stringContaining('沒有記，不能說成 0')])
  // 上週整個在最新一筆之後；下週還沒到，不說成沒有記。
  const week = await during('出車', '日期', '2026-12-21', '2026-12-28')
  expect([week.total, week.nothing.say, cautions(week)]).toEqual([0, expect.stringContaining('沒有記，不能說成 0'), [expect.stringContaining('最新一筆是 2026-12-18')]])
  expect(cautions(await during('出車', '日期', '2027-01-04', '2027-01-11'))).toEqual([])
  const none = await bank.tool('query_table', { table: '出車', filters: [{ field: '日期', op: 'gte', value: '2026-10-01' }, { field: '公里', op: 'gt', value: '9999' }] })
  expect(none.nothing.say).toContain('每一筆都查過')
})

test('本來就久久一筆的表不提', async () => {
  expect(cautions(await during('課程', '上課日', '2026-01-01', '2027-01-01'))).toEqual([])
})

test('用算法算的、核對回答時也要說；問今年卻沒有照日期查的，核對時補上', async () => {
  const trips = await bank.tool('work_measure', { recipe: { first: { table: '出車', total: 'count', date: '日期' } }, from: '2026-07-01', to: '2026-09-30' })
  expect(cautions(trips)).toEqual([expect.stringContaining('2026 年 9 月')])
  const fuel = (question: string, answer: string) => bank.tool('check_answer', { question, answer, numbers: [{ text: '1,724 公升', table: '加油', field: '公升', op: 'sum' }] })
  const said = await fuel('今年總共加了幾公升？', '今年合計 1,724 公升，紀錄從 7 月才開始。')
  expect([said.ok, said.mustSay]).toEqual([true, [expect.stringContaining('從 2026-07-04 才開始有紀錄')]])
  expect((await fuel('加油紀錄總共幾公升？', '合計 1,724 公升。')).mustSay).toBeUndefined()
  // 只有日期可以照說明寫，數字仍然要有依據。
  expect((await fuel('今年總共加了幾公升？', '今年合計 1,724 公升，紀錄有 99 筆。')).ok).toBe(false)
})

test('看不到的欄位和不存在的說法一樣', async () => {
  expect((await bank.tool('list_tables')).note).toContain('也可能是沒有開放')
  const why = (field: string) => bank.tool('query_table', { table: '採購', filters: [{ field, op: 'notEmpty' }] }).catch((e: Error) => e.message.replace(field, '某'))
  expect(await why('底價')).toBe(await why('保固'))
})

test('只看得到一部分的人，不說成沒有記', async () => {
  await bank.limit('出車', { match: 'all', filters: [{ field: '日期', op: 'gte', value: '2026-06-01' }] })
  const r = await during('出車', '日期', '2026-04-01', '2026-10-01')
  expect(cautions(r).join()).toContain('2026 年 4 月到 5 月、2026 年 9 月沒有紀錄；可能是沒有記，也可能是沒有開放')
  expect((await during('出車', '日期', '2026-04-01', '2026-05-01')).nothing.reason).toBe('maybe_not_visible')
})
