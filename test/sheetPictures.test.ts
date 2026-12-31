import { expect, test } from 'vitest'
import { openBook } from '../shared/import/book.ts'
import { guessKinds } from '../shared/import/csv.ts'
import { refHash } from '../shared/row/pictures.ts'
import { tidy } from '../shared/import/tidy.ts'
import { line, xlsx, zip, type Picture, type TestSheet } from '../ux/xlsx.ts'

const image = (n: number) => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from([n])])
/** 剛好放在一格裡的圖片。 */
const at = (n: number, row: number, column: number, wide = 0): Picture => ({ data: image(n), from: [row, column], to: [row, column + wide] })

/** 讀出整理好的表格；圖片寫成「圖1」，才看得出是哪一張。 */
async function read(bytes: Buffer) {
  const data = await (await openBook(new Uint8Array(bytes), '檔案'))[0]!.read()
  const names = new Map<string, string>()
  for (const [ref, load] of data.pictures ?? []) names.set(ref, `圖${(await load()).at(-1)}`)
  const { header, rows, notes } = tidy(data)
  const said = (v: string) => (refHash(v) ? names.get(v) ?? '？' : v)
  return { header: header.map(said), rows: rows.map((r) => r.map(said)), kinds: guessKinds(header, rows), notes: notes.map((n) => n.text + (n.cells ?? []).map(said).join('、')), images: data.images }
}
const book = (sheet: Omit<TestSheet, 'name'>) => read(xlsx([{ name: '規格', ...sheet }]))

test('車子規格表：每一列的照片放進自己那一筆', async () => {
  const got = await book({
    rows: [line('車型', '照片', '排氣量', '座位'), line('小貨車', '', 2400, 3), line('休旅車', '', 2000, 7), line('轎車', '', 1800, 5)].join(''),
    pictures: [at(1, 1, 1), at(2, 2, 1), at(3, 3, 1)],
  })
  expect(got.header).toEqual(['車型', '照片', '排氣量', '座位'])
  expect(got.rows.map((r) => r[1])).toEqual(['圖1', '圖2', '圖3'])
  expect(got.kinds[1]).toBe('image')
  expect(got.images).toBe(0)
})

test('有一筆沒有照片、有一格寫待補，還是圖片欄', async () => {
  const got = await book({
    rows: [line('照片', '車型', '座位'), line('', '甲', 3), line('待補', '乙', 7), line('', '丙', 5), line('', '丁', 5)].join(''),
    pictures: [at(1, 1, 0), at(3, 3, 0), at(4, 4, 0)],
  })
  expect(got.rows.map((r) => r[0])).toEqual(['圖1', '待補', '圖3', '圖4'])
  expect(got.kinds[0]).toBe('image')
})

test('標題旁的公司標誌不是資料，要說沒有帶進來', async () => {
  const got = await book({
    rows: [line('車輛規格總表'), line('車型', '照片', '排氣量', '座位'), line('甲', '', 2400, 3), line('乙', '', 2000, 7), line('丙', '', 1800, 5)].join(''),
    pictures: [at(9, 0, 2), at(1, 2, 1), at(2, 3, 1), at(3, 4, 1)],
  })
  expect(got.header).toEqual(['車型', '照片', '排氣量', '座位'])
  expect(got.rows.map((r) => r[1])).toEqual(['圖1', '圖2', '圖3'])
  expect(got.images).toBe(1)
  expect(got.notes.join()).toContain('1 個圖片')
})

test('蓋在文字上面的圖片，另外放到最右邊的「照片」', async () => {
  const got = await book({
    rows: [line('車型', '排氣量', '座位'), line('甲', 2400, 3), line('乙', 2000, 7), line('丙', 1800, 5)].join(''),
    pictures: [at(1, 1, 0), at(3, 3, 1), at(4, 3, 2)],
  })
  expect(got.header).toEqual(['車型', '排氣量', '座位', '照片 1', '照片 2'])
  expect(got.rows.map((r) => r.slice(3))).toEqual([['圖1', ''], ['', ''], ['圖3', '圖4']])
})

test('橫著排的規格表：一欄一台車，照片跟著那台車', async () => {
  const got = await book({
    rows: [line('車型', '甲車', '乙車', '丙車'), line('照片'), line('排氣量', 2400, 2000, 1800), line('座位', 3, 7, 5), line('顏色', '白', '黑', '紅')].join(''),
    pictures: [at(1, 1, 1), at(2, 1, 2), at(3, 1, 3)],
  })
  const flat = [got.header, ...got.rows].map((r) => r.join('|')).join('\n')
  for (const [car, picture] of [['甲車', '圖1'], ['乙車', '圖2'], ['丙車', '圖3']]) expect(flat.split('\n').find((l) => l.includes(car!))).toContain(picture)
})

test('一台車占好幾列、照片那一格合併起來', async () => {
  const got = await book({
    rows: [line('車型', '照片', '規格', '內容'), line('甲', '', '排氣量', '2400'), line('', '', '座位', '3'), line('乙', '', '排氣量', '2000'), line('', '', '座位', '7')].join(''),
    merges: ['A2:A3', 'B2:B3', 'A4:A5', 'B4:B5'],
    pictures: [{ data: image(1), from: [1, 1], to: [2, 1] }, { data: image(2), from: [3, 1], to: [4, 1] }],
  })
  expect(got.rows.map((r) => r[0])).toEqual(['甲', '甲', '乙', '乙'])
  expect(got.rows.filter((r) => r[1] === '圖1').every((r) => r[0] === '甲')).toBe(true)
  expect(got.rows.filter((r) => r[1] === '圖2').every((r) => r[0] === '乙')).toBe(true)
  expect(got.rows.some((r) => r[1] === '圖2')).toBe(true)
})

test('照片比格子高一點、往下超出，還是算在中心點那一列', async () => {
  const got = await book({
    rows: [line('車型', '照片'), line('甲'), line('乙'), line('丙')].map((r, i) => (i ? r.replace('<row>', '<row ht="60">') : r)).join(''),
    pictures: [1, 2, 3].map((n) => ({ data: image(n), from: [n, 1], to: [n + 1, 1] })),
  })
  expect(got.rows.map((r) => r[1])).toEqual(['圖1', '圖2', '圖3'])
})

const type = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const link = (id: string, kind: string, target: string) => `<Relationship Id="${id}" Type="${type}/${kind}" Target="${target}"/>`
const inside = (row: (n: number) => string, extra: Record<string, string | Buffer>, links: string) => zip({
  '_rels/.rels': `<Relationships>${link('r', 'officeDocument', 'xl/workbook.xml')}</Relationships>`,
  'xl/workbook.xml': '<workbook><sheets><sheet name="規格" r:id="s"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': `<Relationships>${link('s', 'worksheet', 'worksheets/sheet1.xml')}${links}</Relationships>`,
  'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${line('車型', '照片')}${[1, 2].map((n) => `<row><c t="inlineStr"><is><t>車${n}</t></is></c>${row(n)}</row>`).join('')}</sheetData></worksheet>`,
  'xl/media/image1.png': image(1), 'xl/media/image2.png': image(2), ...extra,
})

test('Excel 365 放在儲存格裡的圖片', async () => {
  const got = await read(inside((n) => `<c t="e" vm="${n}"><v>#VALUE!</v></c>`, {
    'xl/metadata.xml': `<metadata><futureMetadata name="XLRICHVALUE" count="2">${[0, 1].map((i) => `<bk><extLst><ext><xlrd:rvb i="${i}"/></ext></extLst></bk>`).join('')}</futureMetadata><valueMetadata count="2"><bk><rc t="1" v="0"/></bk><bk><rc t="1" v="1"/></bk></valueMetadata></metadata>`,
    'xl/richData/rdrichvalue.xml': '<rvData><rv s="0"><v>1</v><v>5</v></rv><rv s="0"><v>0</v><v>5</v></rv></rvData>',
    'xl/richData/richValueRel.xml': '<richValueRels><rel r:id="a"/><rel r:id="b"/></richValueRels>',
    'xl/richData/_rels/richValueRel.xml.rels': `<Relationships>${link('a', 'image', '../media/image1.png')}${link('b', 'image', '../media/image2.png')}</Relationships>`,
  }, `${link('m', 'sheetMetadata', 'metadata.xml')}${link('v', 'rdRichValue', 'richData/rdrichvalue.xml')}${link('w', 'richValueRel', 'richData/richValueRel.xml')}`))
  expect(got.rows).toEqual([['車1', '圖2'], ['車2', '圖1']])
  expect(got.kinds[1]).toBe('image')
})

test('WPS 嵌入單元格的圖片', async () => {
  const got = await read(inside((n) => `<c t="str"><f>_xlfn.DISPIMG("ID_${n}",1)</f><v>=DISPIMG("ID_${n}",1)</v></c>`, {
    'xl/cellimages.xml': `<etc:cellImages>${[1, 2].map((n) => `<etc:cellImage><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${n}" name="ID_${n}"/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="i${n}"/></xdr:blipFill></xdr:pic></etc:cellImage>`).join('')}</etc:cellImages>`,
    'xl/_rels/cellimages.xml.rels': `<Relationships>${link('i1', 'image', 'media/image1.png')}${link('i2', 'image', 'media/image2.png')}</Relationships>`,
  }, '<Relationship Id="c" Type="http://www.wps.cn/officeDocument/2020/cellImage" Target="cellimages.xml"/>'))
  expect(got.rows).toEqual([['車1', '圖1'], ['車2', '圖2']])
})
