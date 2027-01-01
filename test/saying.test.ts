import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { backed } from '../server/ai/assistant.ts'
import { openEdge } from '../ux/answers/edge.ts'

// 請 AI 改資料時，話裡的「昨天」「十二月那張」「九個人」聽得懂，不多問；算錯的擋下來。今天是 2026-12-28（週一）。會清空測試資料庫，說明見 api.test.ts。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test', TODAY = '2026-12-28'
let bank: Awaited<ReturnType<typeof openEdge>>
beforeAll(async () => { vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${TODAY}T10:00:00+08:00`) }); bank = await openEdge(TEST_URL, true) }, 60_000)
afterAll(async () => { vi.useRealTimers(); await bank?.close() })

const cells = (values: Record<string, string>) => ({ values: Object.entries(values).map(([field, value]) => ({ field, value })) })
const change = (name: 'add_rows' | 'update_rows', table: string, row: object, more: object = {}): Promise<string> => bank.tool(name, { table, rows: [row], ...more }).then((r) => r.message, (e: Error) => e.message)

test('話裡說了哪個月，就用來認是哪一筆；沒說的照樣先問', async () => {
  const arrived = { id: '45', ...cells({ 狀態: '已到貨' }) }
  expect(await change('update_rows', '採購', { ...arrived, source: '總務部十二月叫的那張會議桌送到了' })).toContain('還沒有寫入')
  expect(await change('update_rows', '採購', { ...arrived, source: '總務部那張會議桌送到了' })).toContain('分不出是哪一筆')
})

test('連到的名稱只說一半也認得；只說的那一半對得上好幾筆時照樣先問', async () => {
  const cancel = (id: string, source: string) => change('update_rows', '報名', { id, ...cells({ 狀態: '取消' }), source })
  expect(await cancel('83', '郭彥廷日文課不去了，幫他取消')).toContain('還沒有寫入')
  expect(await cancel('83', '郭彥廷的課不去了，幫他取消')).toContain('分不出是哪一筆')
})

test('「昨天」照今天算，對的不必寫疑問，算錯的退回並說是哪一天', async () => {
  const fuel = (日期: string, source: string, more?: object) => change('add_rows', '加油', { ...cells({ 車: 'AX-509', 日期, 公升: '35' }), source }, more)
  expect(await fuel('2026-12-27', 'AX-509 昨天加油 35 公升')).not.toContain('疑問')
  expect(await fuel('2026-12-26', 'AX-509 昨天加油三十五公升')).toContain('「昨天」照今天（2026-12-28）算是 2026-12-27')
  // 信裡的昨天是寫信那天的前一天。
  expect(await fuel('2026-12-27', 'AX-509 昨天加油 35 公升', { original: '您好，AX-509 昨天加油 35 公升，請登記。' })).toContain('原文裡沒有這個日期')
})

test('中文寫的數字也對得上；沒有說到的照樣擋', () => {
  const says = (kind: 'number' | 'date', value: string, source: string) => backed({ kind }, value, source, TODAY)
  for (const [kind, value, source] of [['number', '9', 'AX-306 可以坐九個人'], ['number', '12', 'A-3 改成十二個'], ['date', '2027-01-06', '下週三 AX-305 要去台中'], ['date', '2026-12-25', '上週五 AX-101 跑台南']] as const) expect([source, says(kind, value, source)]).toEqual([source, true])
  for (const [kind, value, source] of [['number', '8', 'AX-306 可以坐九個人'], ['date', '2026-12-30', '下週三要去台中'], ['date', '2026-12-26', '上週五 AX-101 跑台南']] as const) expect([source, says(kind, value, source)]).toEqual([source, false])
})

test('要改看不到的欄位時，和沒有這個欄位說法一樣', async () => {
  const why = (field: string) => change('update_rows', '採購', { id: '45', ...cells({ [field]: '1' }) }).then((m) => m.replace(field, '某'))
  expect(await why('底價')).toBe(await why('保固'))
  expect(await why('底價')).toContain('或沒有開放給你看')
})
