import { afterAll, beforeAll, expect, test } from 'vitest'
import { openSheets } from '../ux/answers/sheets.ts'

// 金額、數量、重量存成文字時也算得出來；單位、讀不懂的與小計列都要說。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
let bank: Awaited<ReturnType<typeof openSheets>>
beforeAll(async () => { bank = await openSheets(TEST_URL) }, 60_000)
afterAll(() => bank?.close())

type Filters = { field: string; op: string; value?: string }[]
const total = async (table: string, field: string, op: string, filters: Filters = [], more: object = {}) => {
  const r = await bank.tool('query_table', { table, filters, totals: [{ field, op }], ...more }) as { totals?: Record<string, number>; groups?: { group: string; totals: Record<string, number> }[]; quotes?: string[]; sources: { cautions: string[] }[] }
  return { value: r.totals?.[`${op}(${field})`], groups: r.groups, quote: r.quotes?.[0], said: r.sources[0]!.cautions.join('\n') }
}
const truth = async (sql: string) => Number((await bank.truth({ sql }))[0])
const detail = { field: '供應商', op: 'notEmpty' }

test('文字的金額：千分位、NT$、元都讀得出來，括號是負的；夾著小計時說出來', async () => {
  const shop = await total('進貨', '金額', 'sum', [{ field: '供應商', op: 'contains', value: '聯成' }])
  expect(shop.value).toBe(85250)
  expect(shop.quote).toContain('85,250 元')
  expect(shop.said).not.toContain('小計')
  expect((await total('進貨', '金額', 'max', [detail])).value).toBe(12650)
  const all = await total('進貨', '金額', 'sum'), own = await total('進貨', '金額', 'sum', [detail])
  expect(all.said).toMatch(/有 12 筆看起來是小計或合計（例如「1+月小計」|有 12 筆看起來是小計/)
  expect(all.value).toBe(own.value! * 2)
  // 數字欄位夾著合計列也一樣；只查合計列時不說。
  expect((await total('部門費用', '費用', 'sum')).said).toContain('有 12 筆看起來是小計或合計（例如「合計」）')
  expect((await total('部門費用', '費用', 'sum', [{ field: '部門', op: 'is', value: '合計' }])).said).not.toContain('小計')
})

test('單位換算得過去就換算，換不過去的說出來或擋下', async () => {
  const weight = await total('檢驗', '重量', 'avg', [{ field: '料號', op: 'oneOf', value: 'DL-77、DL77' }])
  expect(weight.value).toBeCloseTo(1197.37, 1)
  expect(weight.said).toMatch(/已經都換算成「g」/)
  const count = await total('進貨', '數量', 'sum', [{ field: '料號', op: 'contains', value: '310' }])
  expect(count.value).toBe(5950)
  expect(count.said).toMatch(/單位不一樣：.*「個」 \d+ 筆.*不是同一種東西就要分開算/)
  await bank.pool.query(`insert into public."檢驗" ("料號", "重量") values ('ZZ-1', '5'), ('ZZ-1', '2kg'), ('ZZ-2', '約三百'), ('ZZ-2', '300'), ('ZZ-2', '1,20'), ('ZZ-2', '1.5'), ('ZZ-2', '－20')`)
  await expect(total('檢驗', '重量', 'sum', [{ field: '料號', op: 'is', value: 'ZZ-1' }])).rejects.toThrow('單位混在一起')
  const some = await total('檢驗', '重量', 'sum', [{ field: '料號', op: 'is', value: 'ZZ-2' }])
  expect(some).toMatchObject({ value: 281.5, said: expect.stringContaining('有 2 筆讀不出數字') })
})

test('分組、核對與打開連結都用同一個算法；不是數字的欄位照樣擋下', async () => {
  const { groups } = await total('進貨', '金額', 'sum', [{ field: '供應商', op: 'contains', value: '聯成' }], { groupBy: { field: '供應商' } })
  expect(groups!.reduce((s, g) => s + g.totals['sum(金額)']!, 0)).toBe(85250)
  const check = (n: string) => bank.tool('check_answer', { question: '跟聯成進貨多少錢？', answer: `一共 ${n} 元。`, numbers: [{ text: `${n} 元`, table: '進貨', filters: [{ field: '供應商', op: 'contains', value: '聯成' }], field: '金額', op: 'sum' }] })
  expect(await check('85,250')).toMatchObject({ ok: true })
  expect(await check('93,300')).toMatchObject({ ok: false })
  await expect(total('進貨', '供應商', 'sum')).rejects.toThrow('多半不是數字')
  await expect(total('進貨', '日期', 'max')).rejects.toThrow('多半不是數字')
  expect(await truth(`select count(*) from public."進貨" where "金額" is null`)).toBe(0)
})

test('料號少了橫線的沒有算進去時說出來；數字更長的是別的料號，不說', async () => {
  const said = async (op: string, value: string) => (await total('檢驗', '重量', 'avg', [{ field: '料號', op, value }])).said
  expect(await said('is', 'DL-77')).toMatch(/還有寫成「DL77」8 筆.*橫線.*沒有算進去/)
  expect(await said('contains', 'DL-77')).toContain('「DL77」8 筆')
  const ab = await said('contains', 'AB-100')
  expect(ab).toContain('「AB100」')
  expect(ab).not.toContain('AB1000')
  expect(await said('oneOf', 'DL-77、DL77')).not.toContain('還有寫成')
})
