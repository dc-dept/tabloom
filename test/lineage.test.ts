import { expect, test } from 'vitest'
import { parseShape, shapeOf } from '../shared/import/excelFormula.ts'
import { readBooks } from '../shared/import/givens.ts'
import { trace } from '../shared/import/lineage.ts'
import { compareLists } from '../shared/import/samelist.ts'
import { readLinks } from '../shared/import/xlsxLinks.ts'
import { book, purchasing, type Cell } from '../ux/books.ts'

const bytes = (b: Buffer) => new Uint8Array(b) as Uint8Array<ArrayBuffer>
export const traced = async (files: Record<string, Buffer>) => trace(await readBooks(Object.entries(files).map(([name, b]) => ({ name, bytes: bytes(b) }))))
const named = (l: Awaited<ReturnType<typeof traced>>) => ({
  at: (title: string) => l.nodes.find((n) => n.title === title)!,
  edges: l.edges.map((e) => `${l.nodes[e.from]!.title} → ${l.nodes[e.to]!.title}：${e.how.join()}`).toSorted(),
})

test('往下拉的公式整理成同一種寫法，文字與工作表名稱裡像格子的字不動', () => {
  expect(shapeOf('B5*$C$1', 5)).toBe(shapeOf('B6*$C$1', 6))
  expect(shapeOf('A2&"A2"&\'A2 表\'!B$1', 2)).toBe('A[0]&"A2"&\'A2 表\'!B$1')
  expect(shapeOf('B5*$C$1', 5, 2)).toBe('D[0]*$C$1')
  expect(shapeOf('LOG10(A1)+SUM(B:B)', 1)).toBe('LOG10(A[0])+SUM(B:B)')
})

test('看懂公式提到哪些地方：別的檔案、整欄、表格與跨好幾張', () => {
  expect(parseShape("VLOOKUP(A[0],'[1]零 件'!$A:$D,2,FALSE)")).toMatchObject({ fn: 'VLOOKUP', args: [{ c1: 0, r1: { off: 0 } }, { book: '1', sheet: '零 件', c1: 0, c2: 3 }, { v: 2 }, { v: false }] })
  expect(parseShape("SUM('1月:12月'!B$5)")).toMatchObject({ args: [{ sheet: '1月', last: '12月', c1: 1 }] })
  expect(parseShape('SUMIFS(訂單[數量],訂單[料號],[@料號])')).toMatchObject({ t: 'unknown' })
  expect(parseShape('SUMIFS(訂單[數量],訂單[料號],彙總[[#This Row],[料號]])')).toMatchObject({ args: [{ t: 'table', name: '訂單', columns: ['數量'], row: false }, {}, { name: '彙總', row: true, columns: ['料號'] }] })
  expect(parseShape('_xlfn.XLOOKUP(A[0],B:B,C:C)')).toMatchObject({ fn: 'XLOOKUP' })
  expect(parseShape('1+2*3')).toMatchObject({ op: '+', b: { op: '*' } })
  // 看不懂怎麼算，還是找得到它用了哪一張。
  expect(parseShape('LET(x,訂單!A$1 訂單!B$2,x)')).toMatchObject({ t: 'unknown', inside: [{ sheet: '訂單' }, { sheet: '訂單' }] })
})

test('採購的三個檔案：看出哪些是來源、哪些是算出來的，誰餵給誰', async () => {
  const l = await traced(purchasing()), { at, edges } = named(l)
  expect(l.nodes.map((n) => [n.title, n.role])).toEqual([['零件', 'source'], ['廠商', 'source'], ['採購明細', 'source'], ['料號彙總', 'computed'], ['狀態對照', 'computed'], ['說明', 'note'], ['廠商通訊錄', 'source']])
  expect(edges).toEqual(['採購明細 → 料號彙總：stat', '採購明細 → 狀態對照：stat', '零件 → 採購明細：lookup'])
  expect(l.missing).toEqual([])
  const orders = at('採購明細')
  expect(orders.rows).toHaveLength(24)
  expect(orders.lookups).toEqual([{ key: 2, to: 0, by: 0, columns: [{ column: 3, field: 1, wrong: [] }, { column: 4, field: 3, wrong: [] }], missing: [], same: false }])
  expect(orders.formulas).toEqual([{ column: 6, formula: { first: '單價', steps: [{ op: '*', field: '數量' }] }, daily: false }])
  expect(orders.stuck).toEqual([])
  expect(at('料號彙總').stats).toMatchObject([{ op: 'sum', field: 5, wrong: [], by: [{ field: 2, from: { column: 0 } }] }, { op: 'sum', field: 6, wrong: [] }])
  expect(at('狀態對照').stats).toMatchObject([{ by: [{ field: 2 }, { field: 7, from: { text: '已到貨' } }], wrong: [] }, { by: [{}, { from: { text: '待出貨' } }], wrong: [] }])
  // 兩份廠商名單的內容不同，不能替人決定。
  expect(l.twins).toHaveLength(1)
  expect(l.twins[0]).toMatchObject({ exact: false, compared: { onlyB: [4], both: [{ differs: [] }, { a: 1, b: 1, differs: [1, 2] }, { differs: [] }, { differs: [] }] } })
})

test('少放一個檔案時，說得出少了哪一個', async () => {
  const { '零件主檔.xlsx': _, ...rest } = purchasing(), l = await traced(rest)
  expect(l.missing).toEqual([{ file: '零件主檔.xlsx', to: [0] }])
  expect(named(l).at('採購明細')).toMatchObject({ role: 'source', lookups: [], stuck: [3, 4] })
})

test('後來手動改過的、查不到的，一筆一筆說出來，不當成照公式', async () => {
  const parts: Cell[][] = [['料號', '品名'], ['A', '甲'], ['B', '乙'], ['C', '丙']]
  const l = await traced({ 'a.xlsx': book({ sheets: [{ name: '零件', rows: parts }, { name: '領料', rows: [['單號', '料號', '品名'],
    ['1號', 'A', { f: 'INDEX(零件!B:B,MATCH(B2,零件!A:A,0))', v: '甲' }], ['2號', 'B', { f: 'INDEX(零件!B:B,MATCH(B3,零件!A:A,0))', v: '乙（舊）' }], ['3號', 'Z', { f: 'INDEX(零件!B:B,MATCH(B4,零件!A:A,0))', v: '#N/A' }]] }] }) })
  expect(named(l).at('領料').lookups).toMatchObject([{ missing: ['Z'], columns: [{ wrong: [1] }] }])
  // 欄位再像，用公式查來的就不是同一份。
  expect(l.twins).toEqual([])
})

test('彙總的公式少算了後面幾筆時，看得出數字不一樣', async () => {
  const rows: Cell[][] = [['部門', '金額'], ['業務', 10], ['業務', 20], ['行政', 5], ['業務', 100]]
  const l = await traced({ 'a.xlsx': book({ sheets: [{ name: '費用', rows }, { name: '彙總', rows: [['部門', '合計'], ['業務', { f: 'SUMIF(費用!A$2:A$4,A2,費用!B$2:B$4)', v: 30 }], ['行政', { f: 'SUMIF(費用!A$2:A$4,A3,費用!B$2:B$4)', v: 5 }]] }] }) })
  expect(named(l).at('彙總')).toMatchObject({ role: 'computed', stats: [{ wrong: [0] }] })
})

test('樞紐分析表、表格與 XLOOKUP', async () => {
  const rows: Cell[][] = [['部門', '項目', '金額'], ['業務', '差旅', 10], ['業務', '文具', 20], ['行政', '文具', 5], ['行政', '差旅', 7]]
  const l = await traced({ 'a.xlsx': book({ sheets: [
    { name: '費用', rows, tables: [{ name: '費用表', ref: 'A1:C5', columns: ['部門', '項目', '金額'] }] },
    { name: '樞紐', rows: [[], [], ['列標籤', '加總 - 金額'], ['行政', 12], ['業務', 30], ['總計', 42]], pivot: { at: 'A3:B6', from: { sheet: '費用', ref: 'A1:C5' }, fields: ['部門', '項目', '金額'], rows: [0], values: [{ field: 2, name: '加總 - 金額' }] } },
    { name: '部門', rows: [['部門', '主管', '本月費用'], ['業務', '王小明', { f: 'SUMIFS(費用表[金額],費用表[部門],A2)', v: 30 }], ['行政', '林美惠', { f: 'SUMIFS(費用表[金額],費用表[部門],A3)', v: 12 }]] },
    { name: '名片', rows: [['姓名', '部門', '主管'], ['甲', '業務', { f: '_xlfn.XLOOKUP(B2,部門!A:A,部門!B:B)', v: '王小明' }], ['乙', '行政', { f: '_xlfn.XLOOKUP(B3,部門!A:A,部門!B:B)', v: '林美惠' }]] },
  ] }) })
  const { at, edges } = named(l)
  expect(edges).toEqual(['費用 → 樞紐：stat', '費用 → 部門：stat', '部門 → 名片：lookup'])
  expect(at('樞紐')).toMatchObject({ role: 'computed', stats: [{ op: 'sum', field: 2, wrong: [] }] })
  // 主管是打的，所以部門這張還是來源，只有費用是算的。
  expect(at('部門')).toMatchObject({ role: 'source', stats: [{ column: 2, wrong: [] }] })
  expect(at('名片').lookups).toMatchObject([{ key: 1, by: 0, columns: [{ column: 2, field: 1 }] }])
})

test('每月一份的可以接成一張；沒有公式、從別張貼過來的也看得出來', async () => {
  const month = (n: number): Cell[][] => [['產線', '產量'], ['A', 100 + n], ['B', 200 + n]]
  const l = await traced({
    '2026-01.xlsx': book({ sheets: [{ name: '工作表1', rows: month(1) }] }), '2026-02.xlsx': book({ sheets: [{ name: '工作表1', rows: month(2) }] }),
    '客戶.xlsx': book({ sheets: [{ name: '客戶', rows: [['客戶', '窗口'], ['甲公司', '王小明'], ['乙公司', '李大華'], ['丙公司', '陳美玲']] }] }),
    '報價.xlsx': book({ sheets: [{ name: '報價', rows: [['單號', '客戶', '窗口'], ['Q1', '甲公司', '王小明'], ['Q2', '乙公司', '李大華'], ['Q3', '甲公司', '王小明'], ['Q4', '丙公司', '陳美玲']] }] }),
  })
  expect(l.stacks).toEqual([{ nodes: [0, 1], by: '月份', values: ['2026-01-01', '2026-02-01'], dated: true }])
  expect(named(l).edges).toEqual(['客戶 → 報價：same'])
  expect(named(l).at('報價').lookups).toMatchObject([{ same: true, columns: [{ wrong: [] }] }])
})

test('算式：加總、含稅、天數與空白；對不上就不換', async () => {
  const f = (f: string, v: number | string | null): Cell => ({ f, v })
  const rows: Cell[][] = [['品名', '甲', '乙', '合計', '含稅', '取整', '開始', '結束', '天數'],
    ['一', 10, 5, f('SUM(B2:C2)', 15), f('D2*(1+5%)', 15.75), f('ROUND(D2*1.05,0)', 16), '2026-01-01', '2026-01-11', f('H2-G2', 10)],
    ['二', 7, null, f('SUM(B3:C3)', 7), f('D3*(1+5%)', 7.35), f('ROUND(D3*1.05,0)', 7), '2026-02-01', '2026-02-03', f('H3-G3', 2)]]
  const n = (await traced({ 'a.xlsx': book({ sheets: [{ name: 'a', rows }] }) })).nodes[0]!
  expect(n.formulas.map((x) => [n.header[x.column], x.formula])).toEqual([
    ['合計', { first: '甲', steps: [{ op: '+', field: '乙' }] }], ['含稅', { first: '合計', steps: [{ op: '*', number: '1.05' }] }], ['天數', { first: '開始', steps: [{ op: 'to', field: '結束' }] }]])
  expect(n.stuck.map((i) => n.header[i])).toEqual(['取整'])
})

test('比對兩份清單：欄位順序不同也認得，1,200 和 1200 一樣', () => {
  const c = compareLists({ header: ['編號', '名稱', '金額'], rows: [['A1', '桌子', '1,200'], ['A2', '椅子', '300']] }, { header: ['金額', '編號', '名稱'], rows: [['1200', 'a1', '桌子'], ['350', 'A2', '椅子'], ['9', 'A3', '燈']] })
  expect(c).toMatchObject({ map: [1, 2, 0], key: 0, both: [{ differs: [] }, { differs: [2] }], onlyA: [], onlyB: [2] })
})

test('沒有公式的檔案與壞掉的連結都打得開', async () => {
  expect((await readLinks(bytes(book({ sheets: [{ name: 'a', rows: [['x']] }] })))!)).toMatchObject({ sheets: [{ cells: [], tables: [], pivots: [] }], books: [] })
})

test('為了查名稱另外放的一張，當成和完整的那一份一樣；年資照到今天滿幾年算', async () => {
  const f = (f: string, v: number | string | null): Cell => ({ f, v })
  const people: Cell[][] = [['工號', '姓名', '部門', '到職日', '年資'], ['E1', '甲', '業務', '2020-03-01', f('DATEDIF(D2,TODAY(),"Y")', 6)], ['E2', '乙', '行政', '2015-12-31', f('DATEDIF(D3,TODAY(),"Y")', 10)], ['E3', '丙', '業務', '2019-05-05', f('DATEDIF(D4,TODAY(),"Y")', 7)]]
  const l = await traced({ '名冊.xlsx': book({ sheets: [{ name: '名冊', rows: people }] }), '出差.xlsx': book({ sheets: [
    { name: '出差', rows: [['單號', '工號', '姓名'], ...['E1', 'E3', 'E1', 'E2'].map((e, i): Cell[] => [`T${i}`, e, f(`VLOOKUP(B${i + 2},員工!A:B,2,0)`, { E1: '甲', E2: '乙', E3: '丙' }[e]!)])] },
    { name: '員工', hidden: true, rows: [['工號', '姓名'], ['E1', '甲'], ['E2', '乙'], ['E3', '丙']] }] }) })
  expect(l.twins).toMatchObject([{ a: 0, b: 2, exact: true, keep: 0 }])
  expect(named(l).edges).toEqual(['員工 → 出差：lookup'])
  expect(l.nodes[0]!.formulas).toMatchObject([{ daily: true, formula: { first: '到職日', steps: [{ op: 'to', unit: 'year' }] } }])
  // 有一筆說不通，就不當成照公式算的。
  people[2]![4] = f('DATEDIF(D3,TODAY(),"Y")', 3)
  expect((await traced({ '名冊.xlsx': book({ sheets: [{ name: '名冊', rows: people }] }) })).nodes[0]!).toMatchObject({ formulas: [], stuck: [4] })
})
