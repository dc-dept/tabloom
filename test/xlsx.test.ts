import { expect, test } from 'vitest'
import { guessKind } from '../shared/import/csv.ts'
import { tidy } from '../shared/import/tidy.ts'
import { ORIGIN, writeXlsx } from '../shared/import/writeXlsx.ts'
import { openBook } from '../shared/import/book.ts'
import { openXlsx } from '../shared/import/xlsx.ts'
import { line, xlsx, zip } from '../ux/xlsx.ts'

const open = (file: Buffer) => openXlsx(new Uint8Array(file))
const first = async (file: Buffer) => (await open(file))[0]!.read()

test('讀取文字：共用字串、分段格式、注音、跳脫字元', async () => {
  const strings = ['<si><t>甲 &amp; 乙&#10;二</t></si>', '<si><r><t>粗</t></r><r><t xml:space="preserve"> 體</t></r><rPh sb="0" eb="1"><t>ㄘㄨ</t></rPh></si>', '<si><t>a_x000D_\nb</t></si>']
  const { rows } = await first(xlsx([{ name: 'a', rows: '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="inlineStr"><is><t>0912</t></is></c><c r="E1" t="b"><v>1</v></c><c r="F1" t="e"><v>#N/A</v></c></row>' }], { strings }))
  expect(rows).toEqual([['甲 & 乙\n二', '粗 體', 'a\nb', '0912', 'TRUE', '#N/A']])
})

test('數字照儲存的值，去掉浮點誤差與科學記號，保留補零的編號', async () => {
  const { rows } = await first(xlsx([{ name: 'a', rows: line(0.30000000000000004, 1200.5, -0.0000012, 1.5e+20, { v: 0.5, s: 1 }, { v: 42, s: 2 }, { v: 1200, s: 3 }, { v: 1200, s: 4 }, { v: 7, s: 5 }) }],
    { formats: ['0.0%', '00000', '"$"#,##0.00_);[Red]\\(#,##0\\)', 'General"月"', '0.00E+00'] }))
  expect(rows[0]).toEqual(['0.3', '1200.5', '-0.0000012', '150000000000000000000', '0.5', '00042', '1200', '1200', '7'])
})

test('日期與時間：內建、自訂、民國年與 1904 年制', async () => {
  const formats = [14, 22, '[$-404]e/m/d;@', 'yyyy"年"m"月"d"日"', 'h:mm AM/PM', '[h]:mm', 'mmm', 58]
  const cells = line({ v: 46384, s: 1 }, { v: 46384.395833333336, s: 2 }, { v: 46384, s: 3 }, { v: 46384, s: 4 }, { v: 0.75, s: 5 }, { v: 1.5, s: 6 }, { v: 46384, s: 7 }, { v: 46384, s: 8 }, { v: 1, s: 1 }, { v: 61, s: 1 })
  expect((await first(xlsx([{ name: 'a', rows: cells }], { formats }))).rows[0])
    .toEqual(['2026-12-28', '2026-12-28 09:30', '2026-12-28', '2026-12-28', '18:00', '36:00', '2026-12-28', '2026-12-28', '1900-01-01', '1900-03-01'])
  expect((await first(xlsx([{ name: 'a', rows: line({ v: 44922, s: 1 }) }], { formats, date1904: true }))).rows[0]).toEqual(['2026-12-28'])
  expect(guessKind(['2026-12-28', '2026-12-28 09:30'])).toBe('datetime')
})

test('去掉空白的列與欄；記得合併的範圍', async () => {
  const cell = (ref: string, text: string) => `<c r="${ref}" t="str"><v>${text}</v></c>`
  const data = await first(xlsx([{
    name: 'a', merges: ['B2:D2', 'B4:B1048576'],
    rows: `<row r="2">${cell('B2', '標題')}</row><row r="3">${cell('B3', '部門')}${cell('D3', '姓名')}</row><row r="4">${cell('B4', '業務')}${cell('D4', '甲')}</row><row r="5">${cell('D5', '乙')}</row><row r="6"><c r="B6" s="1"/></row>`,
  }]))
  expect(data).toMatchObject({ rows: [['標題', ''], ['部門', '姓名'], ['業務', '甲'], ['', '乙']], lines: [2, 3, 4, 5], columns: [1, 3] })
  expect(data.merges).toEqual([{ top: 0, bottom: 0, left: 0, right: 1, wide: 3 }, { top: 2, bottom: 3, left: 0, right: 0, wide: 1 }])
  expect(tidy(data)).toMatchObject({ header: ['部門', '姓名'], rows: [['業務', '甲'], ['業務', '乙']], head: 1 })
})

test('公式用存下的結果；沒有結果的會回報，算不出來的不影響類型判斷', async () => {
  const { rows, uncalculated } = await first(xlsx([{ name: 'a', rows: '<row><c><f>1+1</f><v>2</v></c><c><f>A1</f><v></v></c><c t="str"><f>""</f><v></v></c><c><f>B1</f></c></row>' }]))
  expect(rows).toEqual([['2']])
  expect(uncalculated).toBe(2)
  expect(guessKind(['1', '#DIV/0!', '2'])).toBe('number')
})

test('列出工作表，標出隱藏的，也認得有前綴的標籤', async () => {
  const sheets = await open(xlsx([{ name: '說明 & "附註"', rows: '' }, { name: '藏起來', hidden: true, rows: '' }, { name: '資料', rows: '<x:row><x:c><x:v>1</x:v></x:c></x:row>' }]))
  expect(sheets.map((s) => s.name)).toEqual(['說明 & "附註"', '藏起來', '資料'])
  expect(sheets.map((s) => s.hidden)).toEqual([false, true, false])
  expect((await sheets[0]!.read()).rows).toEqual([])
  expect((await sheets[2]!.read()).rows).toEqual([['1']])
})

test('不是活頁簿或檔案損壞時，說明怎麼處理', async () => {
  await expect(open(zip({ 'word/document.xml': '<a/>' }))).rejects.toThrow('這不是 Excel 活頁簿')
  const file = xlsx([{ name: 'a', rows: line(1) }])
  await expect(open(file.subarray(0, 200))).rejects.toThrow('可能已經損壞')
  file.fill(0xff, 40, 120)
  await expect(open(file)).rejects.toThrow('可能已經損壞')
})

test('寫出的 Excel 檔讀回來一樣：開頭的 0、日期、特殊字元與公式樣子的文字', async () => {
  const blob = writeXlsx(['工號', '數量', '到職日', '時間', '完成', '備註'], ['text', 'number', 'date', 'datetime', 'checkbox', 'longtext'], [
    ['0012', '1200.5', '2026-12-28', '2026-12-28 09:30:00', 'TRUE', '=1+1 <甲&乙>\n第二行\u0001'], ['', '12345678901234567890', '0999-01-01', '', 'FALSE', '']])
  const { rows } = await first(Buffer.from(await blob.arrayBuffer()))
  expect(rows[0]).toEqual(['工號', '數量', '到職日', '時間', '完成', '備註'])
  expect(rows[1]).toEqual(['0012', '1200.5', '2026-12-28', '2026-12-28 09:30', 'TRUE', '=1+1 <甲&乙>\n第二行'])
  expect(rows[2]!.slice(0, 5)).toEqual(['', '12345678901234567890', '0999-01-01', '', 'FALSE'])
})

test('下載的檔案多一頁「來源」；改完再匯入時不算一張工作表，別人自己寫的「來源」還在', async () => {
  const made = writeXlsx(['名稱'], ['text'], [['甲']], [['負責的人', 'amy@example.com'], ['最新的內容', 'http://localhost:3000/#1/%E8%A8%82%E5%96%AE?a=1&b=2']])
  const bytes = new Uint8Array(await made.arrayBuffer()), sheets = await openXlsx(bytes)
  expect(sheets.map((s) => s.name)[1]).toBe('來源')
  const { rows } = await sheets[1]!.read()
  expect(rows[0]![0]).toBe(ORIGIN.title)
  expect(rows).toContainEqual(['負責的人', 'amy@example.com'])
  expect(rows).toContainEqual(['最新的內容', 'http://localhost:3000/#1/%E8%A8%82%E5%96%AE?a=1&b=2'])
  expect(await openBook(bytes, 'x.xlsx')).toHaveLength(1)
  const own = xlsx([{ name: '資料', rows: line('甲') }, { name: '來源', rows: line('廠商') }] as Parameters<typeof xlsx>[0])
  expect((await openBook(new Uint8Array(own), 'x.xlsx')).map((s) => s.name)).toEqual(['資料', '來源'])
})
