import { expect, test } from 'vitest'
import { odd } from '../web/src/import/odd.ts'

test('匯入時看得出和原本差很多的內容', () => {
  for (const [a, b] of [['20493', '1'], ['1,200', '120000'], ['95', '950'], ['1200000', 'NT$12'], ['02-2771', '0227719035']]) expect(odd(a!, b!), `${a} → ${b}`).toBe(true)
  for (const [a, b] of [['101', '888'], ['10077', '70011'], ['1,200', '1,500'], ['', '5'], ['倉管', '業務一部'], ['02-27719035', '02-23367754'], ['5', '']]) expect(odd(a!, b!), `${a} → ${b}`).toBe(false)
})
