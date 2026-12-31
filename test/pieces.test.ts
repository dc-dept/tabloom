import { expect, test } from 'vitest'
import { readPieces, type Piece } from '../shared/pieces.ts'

const slash = (...kinds: Piece[]): Piece[] => kinds.map((k, i) => (i ? { ...k, before: ' / ' } : k))
const n: Piece = { kind: 'number' }, t: Piece = { kind: 'text' }, d: Piece = { kind: 'date' }

test('照一組欄位的寫法拆開一格', () => {
  expect(readPieces('93/95', slash(n, n))).toEqual(['93', '95'])
  expect(readPieces('93 ／ 95 MB/s', slash(n, n))).toEqual(['93', '95 MB/s'])
  expect(readPieces('3.0/3.3/3.6 V', slash(n, n, n))).toEqual(['3.0', '3.3', '3.6 V'])
  // 只填一個的，另一個是空白。
  expect(readPieces('93/', slash(n, n))).toEqual(['93', null])
  expect(readPieces('/95', slash(n, n))).toEqual([null, '95'])
  expect(readPieces('— / 95', slash(n, n))).toEqual([null, '95'])
  // 段數對不上、看不懂的都不猜。
  for (const odd of ['1.1', '1/2/3', 'N/A', '高/低', '2026-09-12']) expect(readPieces(odd, slash(n, n)), odd).toBeNull()
})

test('內容本身有分隔符號：剛好一種切法說得通才算', () => {
  expect(readPieces('王小明/12/24', slash(t, d))).toEqual(['王小明', '12/24'])
  expect(readPieces('王小明/2026/12/24', slash(t, d))).toBeNull()
  expect(readPieces('王小明 / 2026/12/24', slash(t, d))).toEqual(['王小明', '2026/12/24'])
  expect(readPieces('退回/缺報告/照片', slash({ kind: 'select', options: ['退回', '通過'] }, t))).toEqual(['退回', '缺報告/照片'])
  expect(readPieces('A/B / C', slash(t, t))).toEqual(['A/B', 'C'])
  expect(readPieces('A/B/C', slash(t, t))).toBeNull()
  expect(readPieces('暫停/缺料', slash({ kind: 'select', options: ['退回'] }, t))).toBeNull()
  expect(readPieces('amy/3/5', slash({ kind: 'person', options: ['amy@example.com'] }, d))).toEqual(['amy', '3/5'])
  expect(readPieces('bob/3/5', slash({ kind: 'person', options: ['amy@example.com'] }, d))).toBeNull()
})

test('包住的與打勾', () => {
  const state: Piece[] = [n, { kind: 'select', options: ['通過', '重測'], before: '（', after: '）' }]
  expect(readPieces('92（通過）', state)).toEqual(['92', '通過'])
  expect(readPieces('92 (重測)', state)).toEqual(['92', '重測'])
  expect(readPieces('92', state)).toBeNull()
  const tick: Piece[] = [{ kind: 'checkbox' }, t]
  expect(readPieces('✓12/20 已收到', tick)).toEqual(['✓', '12/20 已收到'])
  expect(readPieces('V 改寄分公司', tick)).toEqual(['V', '改寄分公司'])
  expect(readPieces('☐：等回覆', tick)).toEqual(['☐', '等回覆'])
  expect(readPieces('✓', tick)).toEqual(['✓', null])
  for (const odd of ['vip 客戶', 'v1.0', '是的沒問題', '等回覆']) expect(readPieces(odd, tick), odd).toBeNull()
})
