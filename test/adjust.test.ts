import { expect, test } from 'vitest'
import { adjusted, amountOf, digitsOf } from '../web/src/row/adjust.ts'

const percent = (value: string | null, amount: string, down = false, digits = 0) => adjusted(value, { by: 'percent', amount, down, digits })
const move = (value: string, by: 'day' | 'week' | 'month' | 'year', amount: string, down = false) => adjusted(value, { by, amount, down })

test('調高幾成時四捨五入，不受小數誤差影響', () => {
  expect(percent('18', '5')).toBe('19')
  expect(percent('10', '5')).toBe('11')
  expect(percent('1.005', '100', false, 2)).toBe('2.01')
  expect(percent('201', '0.5', false, 3)).toBe('202.005')
  expect(percent('201', '0.5', false, 2)).toBe('202.01')
  expect(percent('-10', '5')).toBe('-11')
  expect(percent('1234', '5', false, -1)).toBe('1300')
  expect(percent('200', '100', true)).toBe('0')
  expect(percent('12345678901234567890', '10', false)).toBe('13580246791358024679')
  expect(adjusted('5', { by: 'amount', amount: '8', down: true, digits: 0 })).toBe('-3')
})

test('空白、看不懂的內容與數字都不動', () => {
  for (const v of [null, '', '約 30']) expect(percent(v, '5')).toBeNull()
  for (const a of ['', '0', '-5', '五', '1.2.3']) expect(percent('100', a), a).toBeNull()
  expect(amountOf(' １,０００％ ')).toBe('1000')
  expect(digitsOf(['12', '3.50', '0.125', null])).toBe(3)
  expect(digitsOf(['12.00', '3'])).toBe(0)
})

test('日期往後或往前移，月底不會跑到下個月', () => {
  expect(move('2026-12-31', 'year', '1')).toBe('2027-12-31')
  expect(move('2028-02-29', 'year', '1')).toBe('2029-02-28')
  expect(move('2027-01-31', 'month', '1')).toBe('2027-02-28')
  expect(move('2027-01-04', 'week', '1', true)).toBe('2026-12-28')
  expect(move('2027-01-04', 'day', '1.5')).toBeNull()
})
