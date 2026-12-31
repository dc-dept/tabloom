import { expect, test } from 'vitest'
import { decimal, hanNumber, matches, placesOf, plainText, sameDate, tokensIn } from '../server/ai/claims.ts'

const seen = (text: string) => tokensIn(plainText(text)).map((t) => t.text)
const one = (text: string) => tokensIn(plainText(text))[0]!

test('找得出草稿裡的每個數字與日期', () => {
  expect(seen('共 1,234 台，平均 3.5 天，占 25％，約 1.2 萬元')).toEqual(['1,234', '3.5', '25%', '1.2 萬'])
  expect(seen('１２ 台，少了 -5 件，PC-001 送修')).toEqual(['12', '-5'])
  // 編號裡的數字不是數量；後面接著單位或百分比的才是。
  expect(seen('設備EQ-005、CT_011-2 與 A4 紙，共 3 張，Q3 成長 12%')).toEqual(['3', '12%'])
  expect(seen('2026-12-28 到 2026 年 12 月 30 日，12/27 與 11 月，民國 115 年 3 月')).toEqual(['2026-12-28', '2026 年 12 月 30 日', '12/27', '11 月', '民國 115 年 3 月'])
  expect(seen('有三台，十二筆，一百二十萬元，百分之三十，只有一台')).toEqual(['三', '十二', '一百二十萬', '百分之三十', '一'])
  // 不是在說數量的。
  expect(seen('1. 先看第三項\n2. 有一個問題，千萬不要再查一次\nhttps://a.example/#1?row=52。')).toEqual([])
  // 沒有從 1 開始接下去的不是編號。
  expect(seen('5. 台')).toEqual(['5'])
  expect(seen('1.5 天')).toEqual(['1.5'])
})

test('中文數字', () => {
  expect(['十二', '二十', '一百零五', '三千二百', '一萬兩千', '一百二十萬', '二〇二六'].map(hanNumber)).toEqual([12, 20, 105, 3200, 12000, 1200000, 2026])
})

test('四捨五入到寫出來的那一位才算相同，差太多的不算', () => {
  const m = (text: string, value: string | number) => matches(one(text), decimal(value)!)
  expect([m('1,234', 1234), m('1234.50', '1234.5'), m('1.2 萬', 12345), m('3.8', '3.84'), m('12345678901234567890', '12345678901234567890')]).toEqual(['exact', 'exact', 'rounded', 'rounded', 'exact'])
  expect([m('1,234', 1235), m('1,200', 1234), m('1 萬', 14900), m('12345678901234567891', '12345678901234567890'), m('12', 1200), m('0', '0.4')]).toEqual([null, null, null, null, null, null])
})

test('日期只比寫出來的部分；數字不算出現在更長的數字裡', () => {
  expect([sameDate(one('12 月'), '2026-12-28'), sameDate(one('11 月'), '2026-12-28'), sameDate(one('2025/12/28'), '2026-12-28'), sameDate(one('115 年'), '2026-12-28')]).toEqual([true, false, false, false])
  expect([placesOf('112 台和 12 台', '12'), placesOf('12.5 與 1,12', '12'), placesOf('共 12 台，12 件', '12')]).toEqual([[7], [], [2, 7]])
})
