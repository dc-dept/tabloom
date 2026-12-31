import { expect, test } from 'vitest'
import { arrange, findTogether, groupsOf, namesIn, readPieces, whyNot, type Choice, type Piece } from '../shared/import/pieces.ts'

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

test('欄名裡寫的每一段', () => {
  expect(namesIn('寫入/讀取速度（MB/s）', 2)).toEqual({ names: ['寫入', '讀取'], group: '速度', unit: 'MB/s' })
  expect(namesIn('電壓 V（最小/典型/最大）', 3)).toEqual({ names: ['最小', '典型', '最大'], group: '電壓', unit: 'V' })
  expect(namesIn('負責人/日期', 2)).toMatchObject({ names: ['負責人', '日期'] })
  expect(namesIn('速度（MB/s）', 2)).toMatchObject({ names: [], unit: 'MB/s' })
})

const one = (name: string, cells: string[]) => findTogether(['名稱', name], cells.map((c, i) => [`第${i}`, c]))
const yes: Choice = { way: 'split', alone: true }

test('找出一格寫了好幾個值的欄位', () => {
  const said = (name: string, cells: string[]) => one(name, cells).map((x) => [x.mark, x.unsure, ...x.parts.map((p) => `${p.name}:${p.kind}`)])
  expect(said('寫入/讀取', ['93/95', '96/98', '88/91', 'N/A'])).toEqual([['slash', false, '寫入:number', '讀取:number']])
  expect(said('電壓 V（最小/典型/最大）', ['3.0/3.3/3.6', '1.7/1.8/1.95', '4.5/5.0/5.5', '1.1/1.3'])).toEqual([['slash', false, '最小:number', '典型:number', '最大:number']])
  expect(said('測試結果', ['92（通過）', '88（通過）', '71（重測）', '95（通過）'])).toEqual([['bracket', false, '測試結果:number', '狀態:select']])
  expect(said('設計審查', ['王小明/1/5', '林小姐/12/24', '陳先生/1/6'])).toEqual([['slash', false, '負責人:text', '日期:date']])
  expect(said('控制晶片', ['C-210/V3', 'C-210/V2', 'C-305/V1'])).toEqual([['slash', false, '料號:text', '版本:text']])
  expect(said('審查結果', ['退回/缺高溫報告', '通過', '退回/超過上限'])).toEqual([['slash', false, '狀態:select', '原因:text']])
  expect(said('寄樣品', ['✓ 12/20 已收到', 'V 改寄分公司', '☐ 等採購回覆'])).toEqual([['tick', false, '寄樣品:checkbox', '備註:text']])
  // 看不出是日期還是兩個數字的要先問；有一格不可能是日期，或欄名說了就不必。
  expect(said('結果', ['9/12', '8/11', '7/10', '9/10'])).toEqual([['slash', true, ':number', ':number']])
  expect(said('寫入/讀取', ['9/12', '8/11', '7/10', '9/10'])[0]![1]).toBe(false)
  expect(said('結果', ['9/12', '8/11', '7/45', '9/10'])[0]![1]).toBe(false)
})

test('本來就是一個值的不拆', () => {
  for (const [name, cells] of Object.entries({
    測試日: ['2026/11/3', '2026/11/4', '2026/11/5'], 交貨日期: ['9/12', '8/11', '7/10'], 年月: ['2026/11', '2026/12', '2027/01'], 計費: ['112/05', '112/06', '112/07'],
    比例: ['1/2', '3/4', '5/8'], 厚度: ['1/2', '3/8', '15/16'], 結果: ['N/A', 'N/A', 'n/a', '無'], 料號: ['BC547/A', 'BC547/B', 'LM358/N'], 公文: ['001/115', '002/115', '003/115'],
    速度: ['93 MB/s', '95 MB/s', '88 MB/s'], 速率: ['快MB/s', '慢MB/s', '中MB/s'], 單價: ['100元/箱', '90元/盒', '80元/件'], 頁碼: ['1/10', '2/10', '3/10'], 進度: ['1/12', '2/12', '3/12'],
    顏色: ['紅/藍', '藍/綠', '紅/綠'], 介面: ['TCP/IP', 'I/O', 'CI/CD'], 連結: ['https://a.example/1', 'https://a.example/2', 'https://a.example/3'],
    售價: ['1,200（含稅）', '900（含稅）', '700（含稅）'], 公司: ['永昌（股）', '大同（股）', '長青（股）'], 韌體: ['v1.0', 'v1.1', 'v2.0'], 客戶: ['vip 甲', 'vip 乙', 'vip 丙'], 電話: ['02/27001234', '03/3501234', '04/2201234'],
  })) expect(one(name, cells), name).toEqual([])
})

const WIDE = { header: ['溫度', '128GB', '256GB', '512GB'], rows: [['-10°C', '91/93', '176/188', '345/362'], ['25°C', '96/98', '186/195', '360/380'], ['70°C', '88/91', '170/181', ''], ['85°C', '82/86', '158/170', 'N/A']] }
test('寬表攤成一筆一筆，每個值各自一欄，原本寫的留著', () => {
  const list = findTogether(WIDE.header, WIDE.rows, ['寫入/讀取速度（MB/s）'])
  expect(list).toMatchObject([{ columns: [1, 2, 3], top: '容量', group: '速度', unsure: false, parts: [{ name: '寫入', unit: 'MB/s' }, { name: '讀取', unit: 'MB/s' }] }])
  const got = arrange(WIDE.header, WIDE.rows, list, [yes])
  expect(got.header).toEqual(['溫度', '容量', '寫入', '讀取', '原本內容'])
  // 空的格子不變成一筆；N/A 留一筆空白的。
  expect(got.rows).toHaveLength(11)
  expect(got.rows[1]).toEqual(['-10°C', '256GB', '176', '188', '176/188'])
  expect(got.rows.at(-1)).toEqual(['85°C', '512GB', '', '', 'N/A'])
  expect(got.left[0]).toMatchObject({ odd: ['N/A'], count: 10 })
  // 沒有標題可以猜時，要自己取名字。
  const bare = findTogether(WIDE.header, WIDE.rows)
  expect(whyNot(arrange(WIDE.header, WIDE.rows, bare, [yes]), bare, [yes])).toBe('每一欄都取好名字，才能匯入。')
  // 照原樣就完全不動。
  expect(arrange(WIDE.header, WIDE.rows, list, [{ ...yes, way: 'keep' }])).toMatchObject({ header: WIDE.header, rows: WIDE.rows })
})

test('記住分開的那幾欄是一組，攤平的寬表照原來的樣子畫', () => {
  const list = findTogether(WIDE.header, WIDE.rows, ['寫入/讀取速度（MB/s）']), kind = (name: string) => ({ name, kind: list[0]!.parts.some((p) => p.name === name) ? 'number' as const : 'text' as const })
  const parts = list[0]!.parts.map((p) => p.name), { sets, wide } = groupsOf(list, [yes], kind, (n) => `s${n}`)
  expect(sets).toEqual([{ id: 's0', name: '', parts: [{ field: parts[0] }, { field: parts[1], before: ' / ' }] }])
  expect(wide([WIDE.header[0]!])).toEqual({ rows: [WIDE.header[0]], column: list[0]!.top, cells: parts, sets: ['s0'] })
  // 沒有左邊那一欄可以當列、不要記、少匯入一段，都不畫也不記。
  expect(wide([])).toBeNull()
  expect(groupsOf(list, [{ ...yes, loose: true }], kind, () => 's').sets).toEqual([])
  expect(groupsOf(list, [yes], (n) => (n === parts[1] ? undefined : kind(n)), () => 's').sets).toEqual([])
})

test('只寫了狀態的先問；日期補上年份；Excel 變成日期的列出來', () => {
  const today = new Date('2026-12-31T10:00:00+08:00')
  const state = one('審查結果', ['退回/缺高溫報告', '通過', '退回/超過上限']), rows = [['甲', '退回/缺高溫報告'], ['乙', '通過'], ['丙', '退回/超過上限']]
  expect(arrange(['規格', '審查結果'], rows, state, [yes]).rows[1]).toEqual(['乙', '通過', '', '通過'])
  expect(arrange(['規格', '審查結果'], rows, state, [{ ...yes, alone: false }])).toMatchObject({ left: [{ alone: ['通過'] }] })
  expect(arrange(['規格', '審查結果'], rows, state, [{ ...yes, alone: false }]).rows[1]).toEqual(['乙', '', '', '通過'])
  const due = [['甲', '王小明/1/5'], ['乙', '林小姐/12/24'], ['丙', '陳先生/1/6']], list = findTogether(['專案', '送樣'], due)
  expect(arrange(['專案', '送樣'], due, list, [yes], { today }).rows.map((r) => r.slice(1, 3))).toEqual([['王小明', '2027/1/5'], ['林小姐', '2026/12/24'], ['陳先生', '2027/1/6']])
  const turned = [['甲', '15/20'], ['乙', '2026-09-12'], ['丙', '18/22'], ['丁', '14/19']], found = findTogether(['樣品', '寫入/讀取'], turned)
  expect(arrange(['樣品', '寫入/讀取'], turned, found, [yes]).left[0]!.turned).toEqual(['2026-09-12'])
})
