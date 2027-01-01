import { expect, test } from 'vitest'
import { findDoubts, settle, spelling } from '../shared/import/doubts.ts'

test('同一個東西的不同寫法算同一種，不同的東西不會混在一起', () => {
  for (const [a, b] of [['3樓', '三樓'], ['１２樓', '十二樓'], ['二十三', '23'], ['臺北', '台北'], ['ups', 'UPS'], ['會議室 A', '會議室A']]) expect(spelling(a!)).toBe(spelling(b!))
  for (const [a, b] of [['3樓', '13樓'], ['1-2', '12'], ['1.5', '15'], ['A', 'A+'], ['一樓', '一樓東']]) expect(spelling(a!)).not.toBe(spelling(b!))
})

test('貼了兩次的只留一筆；編號一樣但內容不同的都保留', () => {
  const names = ['單號', '地點', '費用'], kinds = ['text', 'select', 'number'] as const
  const rows = [['A1', '三樓', '1'], ['A2', '三樓', '2'], ['A2', '3樓', '2'], ['A3', '一樓', '3'], ['A3', '一樓', '9'], ['', '一樓', '1'], ['', '一樓', '1'], ...Array.from({ length: 20 }, (_, i) => [`B${i}`, '一樓', '5'])]
  const found = findDoubts(names, [...kinds], rows)
  expect(found.spelled).toMatchObject([{ field: '地點', to: '三樓', from: ['3樓'], count: 1 }])
  expect(found.twice).toMatchObject({ field: '單號', codes: ['A2'] })
  expect(found.clash).toEqual({ field: '單號', codes: ['A3'] })
  expect(settle(rows, found, [])).toHaveLength(rows.length - 1)
  expect(settle(rows, found, []).some((r) => r[1] === '3樓')).toBe(false)
  expect(settle(rows, found, ['twice', '地點\n三樓'])).toEqual(rows)
})

test('沒有編號的清單，一樣的兩筆只指出來，勾了才去掉', () => {
  const rows = [['螺絲', '5'], ['螺絲', '5'], ['螺帽', '5'], ['', '5'], ['', '5']]
  const found = findDoubts(['品名', '數量'], ['text', 'number'], rows)
  expect(found).toEqual({ spelled: [], twice: null, clash: null, same: { names: ['螺絲'], rows: new Set([1]) } })
  expect(settle(rows, found, ['same'])).toEqual(rows)
  expect(settle(rows, found, [])).toHaveLength(4)
  // 大多重複的是流水帳。
  expect(findDoubts(['品名', '數量'], ['text', 'number'], Array.from({ length: 6 }, () => ['螺絲', '5'])).same).toBeNull()
})

test('筆數少、還看不出是分類的文字欄，也指出同一個東西的兩種寫法；編號與長的說明不算', () => {
  const rows = [['投影機', '3樓', 'A 1', '放在門口'], ['螢幕', '三樓', 'A1', '放在門口'], ['白板', '二樓', 'B1', '借用前請先打電話給總務，用完要放回原本的位置']]
  expect(findDoubts(['品名', '地點', '編號', '說明'], ['text', 'text', 'text', 'text'], rows).spelled).toMatchObject([{ field: '地點', count: 1 }])
})
