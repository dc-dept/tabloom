import { expect, test } from 'vitest'
import { cutAll, looksJoined, namesFor, waysFor } from '../web/src/table/parts.ts'

const cut = (values: string[], field = '內容', key?: string) => {
  const ways = waysFor(values), way = key ? ways.find((w) => w.key === key)! : ways[0]!
  const { parts, width, whole } = cutAll(way, values)
  return { key: way.key, parts, whole, names: namesFor(field, parts, width, [field, '單位']) }
}

test('一格寫了兩件事：看得出從哪裡拆，也猜得到叫什麼', () => {
  expect(cut(['王小明（A101）', '李小華(A102)', '陳小美 [A103]'], '人員')).toEqual({ key: 'bracket', whole: 0, parts: [['王小明', 'A101'], ['李小華', 'A102'], ['陳小美', 'A103']], names: ['人員', '工號'] })
  expect(cut(['王小明A101', '李小華 A102'], '姓名')).toMatchObject({ parts: [['王小明', 'A101'], ['李小華', 'A102']], names: ['姓名', '工號'] })
  expect(cut(['3 箱', '12箱', '1.5 公斤'], '數量')).toMatchObject({ parts: [['3', '箱'], ['12', '箱'], ['1.5', '公斤']] })
  expect(cut(['總務部／3101', '業務部/3102'], '窗口')).toMatchObject({ key: 'slash', names: ['窗口', '分機'] })
  // 有兩個括號時，拆出來的是編號。
  expect(cut(['陳小美（代理）（A103）', '王小明（A101）'], '人員').parts).toEqual([['陳小美（代理）', 'A103'], ['王小明', 'A101']])
  // 段數不一樣時照最常見的拆，多的併進最後一段，拆不開的留在第一段。
  expect(cut(['甲 乙', '甲 乙', '甲 乙 丙', '甲'])).toMatchObject({ whole: 1, parts: [['甲', '乙'], ['甲', '乙'], ['甲', '乙 丙'], ['甲']], names: ['內容', '內容 2'] })
})

test('起訖日期寫在同一格，拆成開始與結束', () => {
  const terms = ['2026/1/1~2026/12/31', '115/3/1 至 116/2/28', '2026/11/1 - 1/31', '2026-04-01 ～ 2026-09-30', '永久']
  expect(cut(terms, '合約期間')).toMatchObject({ key: 'span', whole: 1, names: ['開始日', '到期日'],
    parts: [['2026-01-01', '2026-12-31'], ['2026-03-01', '2027-02-28'], ['2026-11-01', '2027-01-31'], ['2026-04-01', '2026-09-30'], ['永久']] })
  expect(cut(terms, '活動期間').names).toEqual(['開始日', '結束日'])
  expect(looksJoined(terms, '合約期間')).toEqual(['開始日', '到期日'])
  expect(looksJoined(['2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01', '2026-05-01'])).toBeNull()
})

test('普通的內容不提議拆開', () => {
  expect(waysFor(['紙', '筆', '尺'])).toEqual([])
  expect(looksJoined(['冷氣維修 01', '燈具維修 02', '門禁維修 03', '冷氣維修 04', '燈具維修 05'])).toBeNull()
  expect(looksJoined(['永昌（股）', '大同（股）', '長青（股）', '宏泉（股）', '新禾（股）'])).toBeNull()
  expect(looksJoined(['甲（1）', '乙（2）', '丙（3）', '丁（4）', '戊'])).toEqual(['甲', '1'])
})
