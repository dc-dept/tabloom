import { expect, test } from 'vitest'
import type { Field } from '../shared/types.ts'
import { routineOf, usualDue } from '../web/src/ui/names.ts'

test('提醒預設挑還沒到的日期，不挑購入、到職這類過去的', () => {
  const pick = (...names: string[]) => usualDue(names.map((name) => ({ name, kind: 'date' }) as Field))?.name
  expect(pick('購入日期', '下次校驗日')).toBe('下次校驗日')
  expect(pick('建立日期', '校驗日')).toBe('校驗日')
  expect(pick('實際歸還日', '預計歸還日')).toBe('預計歸還日')
  expect(pick('購入日期')).toBe('購入日期')
})

test('「上次點檢」說的是點檢這件事；別的欄位看不出來就不說', () => {
  expect(['上次點檢', '上次保養日期', '上次校驗日', '前次盤點時間', '購入日期', '上次日期'].map(routineOf)).toEqual(['點檢', '保養', '校驗', '盤點', '', ''])
})
