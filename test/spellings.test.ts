import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { openMessy } from '../ux/answers/messy.ts'

// 寫法只差全形、大小寫、空格或橫線的，查的時候沒有算進去就說出來。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
let bank: Awaited<ReturnType<typeof openMessy>>
beforeAll(async () => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T10:00:00+08:00'), shouldAdvanceTime: false }); bank = await openMessy(TEST_URL) }, 60_000)
afterAll(async () => { vi.useRealTimers(); await bank?.close() })

const cautions = (r: { sources: { cautions: string[] }[] }) => r.sources[0]!.cautions
const ask = async (field: string, op: string, value: string, more: object[] = [], rest: object = {}) => cautions(await bank.tool('query_table', { table: '領用', filters: [{ field, op, value }, ...more], limit: 1, ...rest })).filter((c) => c.includes('只差全形'))

test('「包含」不分全形半形；少了空格的沒有算進去時說出是哪一種、幾筆', async () => {
  const count = async (value: string) => (await bank.tool('query_table', { table: '領用', filters: [{ field: '品名', op: 'contains', value }], limit: 1 }) as { total: number }).total
  expect(await count('A4')).toBe(20)
  expect(await count('ａ４')).toBe(20)
  expect(await ask('品名', 'contains', 'A4')).toEqual([])
  expect(await ask('品名', 'contains', 'A4紙')).toEqual([expect.stringMatching(/「A4 紙」\d+ 筆.*沒有算進去.*oneOf/)])
  expect(await ask('品名', 'is', 'A4紙')).toEqual([expect.stringMatching(/「(Ａ４紙|A4 紙)」\d+ 筆.*「(Ａ４紙|A4 紙)」\d+ 筆/)])
  expect(await ask('品名', 'oneOf', 'A4紙、A4 紙、Ａ４紙')).toEqual([])
  expect(await ask('品名', 'contains', '電池')).toEqual([])
})

test('排除的也一樣；別的條件不符合的不算', async () => {
  expect(await ask('品名', 'notContains', 'A4')).toEqual([])
  expect(await ask('品名', 'notContains', 'A4紙')).toEqual([expect.stringMatching(/「A4 紙」\d+ 筆.*沒有排除到/)])
  expect(await ask('品名', 'contains', 'A4紙', [{ field: '日期', op: 'lt', value: '2020-01-01' }])).toEqual([])
  expect(await ask('品名', 'notContains', 'A4紙', [{ field: '品名', op: 'notContains', value: 'A4 紙' }])).toEqual([])
})

test('核對回答時也要說', async () => {
  const r = await bank.tool('check_answer', { question: 'A4紙領過幾次？', answer: 'A4紙領過 13 次。', numbers: [{ text: '13 次', table: '領用', filters: [{ field: '品名', op: 'contains', value: 'A4紙' }], op: 'count' }] })
  expect(r.mustSay).toEqual(expect.arrayContaining([expect.stringMatching(/「A4 紙」\d+ 筆/)]))
})

test('數量寫成「5包」的文字也能加；單位不同或沒寫的不能加在一起', async () => {
  const { rows } = await bank.tool('query_table', { table: '領用', filters: [{ field: '品名', op: 'contains', value: 'A4' }, { field: '品名', op: 'is', value: 'Ａ４紙' }] }) as { rows: { id: string; values: Record<string, string> }[] }
  const like = (shape: RegExp) => rows.filter((r) => shape.test(r.values['數量']!)), sum = (rows: { id: string; values: Record<string, string> }[], n: number) => bank.tool('check_answer', {
    question: '一共幾包？', answer: `${rows.map((r, i) => `第${'一二三四'[i]}筆 ${r.values['數量']}`).join('，')}，合計 ${n} 包。`,
    numbers: [...rows.map((r) => ({ text: r.values['數量'], table: '領用', id: r.id, field: '數量' })), { text: `合計 ${n} 包`, calc: 'sum', of: rows.map((_, i) => i + 1) }] })
  const packs = like(/包$/)
  expect(packs).toHaveLength(3)
  expect(await sum(packs, 20)).toMatchObject({ ok: true })
  expect(await sum(packs, 21)).toMatchObject({ ok: false, problems: [{ actual: '20' }] })
  expect(JSON.stringify((await sum([packs[0]!, like(/盒$/)[0]!], 7)).problems)).toContain('單位不一樣（')
  expect(JSON.stringify((await sum([packs[0]!, like(/^\d+$/)[0]!], 7)).problems)).toContain('沒寫單位')
})
