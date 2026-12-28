import { expect, test } from 'vitest'
import type { Field } from '../shared/types.ts'
import { usualDue } from '../web/src/names.ts'

test('提醒預設挑還沒到的日期，不挑購入、到職這類過去的', () => {
  const pick = (...names: string[]) => usualDue(names.map((name) => ({ name, kind: 'date' }) as Field))?.name
  expect(pick('購入日期', '下次校驗日')).toBe('下次校驗日')
  expect(pick('建立日期', '校驗日')).toBe('校驗日')
  expect(pick('實際歸還日', '預計歸還日')).toBe('預計歸還日')
  expect(pick('購入日期')).toBe('購入日期')
})
