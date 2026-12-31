import { readFile } from 'node:fs/promises'
import { expect, test } from 'vitest'
import { openBook } from '../shared/import/book.ts'

const bytes = (text: string) => new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>
const fixture = async (name: string) => new Uint8Array(await readFile(new URL(`./fixtures/${name}`, import.meta.url)))
const old = () => fixture('old.xls')

test.each(['old.xls', 'old.ods'])('%s：文字、數字、日期、公式、合併、附註、連結、顏色與隱藏', async (name) => {
  const sheets = await openBook(await fixture(name), 'old')
  expect(sheets.map(({ name, hidden }) => ({ name, hidden }))).toEqual([{ name: '零件清單', hidden: false }, { name: '舊資料', hidden: true }])
  const { rows, merges, aside, hiddenRows } = await sheets[0]!.read()
  expect(rows).toEqual([
    ['編號', '名稱', '購入日期', '單價', '時間', '在庫', '小計', '說明'],
    ['0012', '螺絲', '2024-05-01', '12.5', '09:30', 'TRUE', '25', `${'長'.repeat(300)}尾`],
    ['', '華司', '2024-05-02 14:05', '1200', '14:00', 'FALSE', '華司組', '第一行\n第二行'],
    ['0014', '墊片', '2024-05-03', '-3', '', '', '#DIV/0!', '網站'],
    ['0007', '鉚釘', '', '0.1', '', '', '', ''],
  ])
  expect(merges).toEqual([{ top: 1, left: 0, bottom: 2, right: 0, wide: 1 }])
  expect(aside).toEqual(expect.arrayContaining([
    { row: 1, column: 1, kind: 'note', text: '缺貨中' },
    { row: 3, column: 7, kind: 'link', text: 'https://example.com/a?b=1' },
    expect.objectContaining({ row: 3, column: 1, kind: 'color', text: '墊片' }),
    { row: 4, column: 1, kind: 'strike', text: '鉚釘' },
  ]))
  expect(hiddenRows).toEqual([4])
})

test('.ods：重複的列與欄、換行與連續空白、藏起來的欄，以及設了密碼的檔案', async () => {
  const body = `<office:document-content><office:automatic-styles/><office:body><office:spreadsheet><table:table table:name="名單"><table:table-column table:number-columns-repeated="2"/><table:table-column table:visibility="collapse"/>
    <table:table-row><table:table-cell office:value-type="string"><text:p>姓名</text:p></table:table-cell><table:table-cell><text:p>地址</text:p></table:table-cell><table:table-cell><text:p>備註</text:p></table:table-cell><table:table-cell table:number-columns-repeated="16381"/></table:table-row>
    <table:table-row table:number-rows-repeated="2"><table:table-cell><text:p>林<text:span>小</text:span>安</text:p></table:table-cell><table:table-cell><text:p>第一行<text:line-break/>第<text:s text:c="2"/>二行</text:p><text:p>第三行</text:p></table:table-cell><table:table-cell office:value-type="percentage" office:value="0.25"><text:p>25%</text:p></table:table-cell></table:table-row>
    <table:table-row table:number-rows-repeated="1048573"><table:table-cell table:number-columns-repeated="16384"/></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>`
  const { rows, hiddenColumns } = await (await openBook(zipped({ 'content.xml': body }), 'x'))[0]!.read()
  expect(rows).toEqual([['姓名', '地址', '備註'], ...Array.from({ length: 2 }, () => ['林小安', '第一行\n第  二行\n第三行', '0.25'])])
  expect(hiddenColumns).toEqual([2])
  await expect(openBook(zipped({ 'content.xml': '亂碼', 'META-INF/manifest.xml': '<manifest:encryption-data/>' }), 'x')).rejects.toThrow('設了密碼')
})

test('壞掉的 .xls 說得出原因，不會卡住', async () => {
  const good = await old()
  for (let i = 0; i < 300; i++) {
    const broken = i % 2 ? good.slice(0, (i * 97) % good.length) : good.slice()
    broken[(i * 7919) % 2048] = (i * 31) % 256
    if (broken.length < 8 || broken[0] !== 0xd0 || broken[1] !== 0xcf || broken[2] !== 0x11 || broken[3] !== 0xe0) continue
    try {
      for (const s of await openBook(broken, 'x')) await s.read()
    } catch (e) {
      expect((e as Error).message).toMatch(/損壞|密碼|很早期/)
    }
  }
})

test('其實是網頁的 .xls：合併、換行、代號、好幾份表格', async () => {
  const page = `<html><head><meta charset="utf-8"><title>x</title><style>td{color:red}</style></head><body><p>匯出日期：115/5/1</p>
    <table border=1><tr><th rowspan="2">品名</th><th colspan=2>數量</th></tr><tr><th>進</th><th>出</th></tr>
    <tr><td>螺絲&nbsp;A</td><td>1,200</td><td align="right">&lt;5</td><tr><td>墊片<br>大</td><td></td><td>7</td></tr></table>
    <table><tr><td>製表</td><td>林小安</td></tr></table></body></html>`
  const [sheet] = await openBook(bytes(page), '匯出')
  const { rows, merges } = await sheet!.read()
  expect(rows).toEqual([['匯出日期：115/5/1', '', ''], ['品名', '數量', ''], ['', '進', '出'], ['螺絲 A', '1,200', '<5'], ['墊片\n大', '', '7'], ['製表', '林小安', '']])
  expect(merges).toEqual([{ top: 1, left: 0, bottom: 2, right: 0, wide: 1 }, { top: 1, left: 1, bottom: 1, right: 2, wide: 2 }])
  await expect(openBook(bytes('<!DOCTYPE html><html><body>請重新登入</body></html>'), 'x')).rejects.toThrow('裡面沒有表格')
})

test('Excel 2003 的 XML：跳號、合併、日期、藏起來的工作表', async () => {
  const xml = `<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?>
    <Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
    <Worksheet ss:Name="清單"><Table><Row><Cell><Data ss:Type="String">品名</Data></Cell><Cell ss:Index="3"><Data ss:Type="String">日期</Data></Cell><Cell><Data ss:Type="String">數量</Data></Cell></Row>
    <Row ss:Index="3"><Cell ss:MergeAcross="1"><Data ss:Type="String">螺絲 &amp; 墊片</Data><Comment><Data><B>缺貨</B></Data></Comment></Cell><Cell><Data ss:Type="DateTime">2024-05-01T00:00:00.000</Data></Cell><Cell><Data ss:Type="Number">12.5</Data></Cell></Row></Table></Worksheet>
    <Worksheet ss:Name="舊的"><Table/><WorksheetOptions><Visible>SheetHidden</Visible></WorksheetOptions></Worksheet></Workbook>`
  const sheets = await openBook(bytes(xml), 'x')
  expect(sheets.map((s) => [s.name, s.hidden])).toEqual([['清單', false], ['舊的', true]])
  const { rows, aside } = await sheets[0]!.read()
  expect(rows).toEqual([['品名', '日期', '數量'], ['螺絲 & 墊片', '2024-05-01', '12.5']])
  expect(aside).toEqual([{ row: 1, column: 0, kind: 'note', text: '缺貨' }])
})

/** 沒有壓縮的 zip。 */
function zipped(files: Record<string, string>) {
  const encode = (s: string) => Buffer.from(s, 'utf8'), parts: Buffer[] = [], list: Buffer[] = []
  let at = 0
  for (const [name, text] of Object.entries(files)) {
    const [path, data] = [encode(name), encode(text)], local = Buffer.alloc(30), entry = Buffer.alloc(46)
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(path.length, 26)
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(data.length, 24); entry.writeUInt16LE(path.length, 28); entry.writeUInt32LE(at, 42)
    parts.push(local, path, data); list.push(entry, path)
    at += 30 + path.length + data.length
  }
  const end = Buffer.alloc(22), size = list.reduce((n, b) => n + b.length, 0)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(list.length / 2, 8); end.writeUInt16LE(list.length / 2, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(at, 16)
  return new Uint8Array(Buffer.concat([...parts, ...list, end]))
}
