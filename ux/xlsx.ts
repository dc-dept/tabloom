// 測試用的 Excel 檔：只寫出讀取時會用到的部分。
import { crc32, deflateRawSync } from 'node:zlib'

export function zip(files: Record<string, string>) {
  const parts: Buffer[] = []
  const directory: Buffer[] = []
  let offset = 0
  for (const [path, text] of Object.entries(files)) {
    const name = Buffer.from(path)
    const raw = Buffer.from(text)
    const data = deflateRawSync(raw)
    // 兩種標頭共用的欄位：版本、旗標（檔名是 UTF-8）、壓縮方式、時間、檢查碼、大小、檔名長度。
    const shared = Buffer.alloc(26)
    shared.writeUInt16LE(20, 0); shared.writeUInt16LE(0x800, 2); shared.writeUInt16LE(8, 4)
    shared.writeUInt32LE(crc32(raw), 10); shared.writeUInt32LE(data.length, 14); shared.writeUInt32LE(raw.length, 18); shared.writeUInt16LE(name.length, 22)
    const tail = Buffer.alloc(14)
    tail.writeUInt32LE(offset, 10)
    parts.push(Buffer.from('PK\x03\x04'), shared, name, data)
    directory.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), shared, tail, name)
    offset += 30 + name.length + data.length
  }
  const list = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.write('PK\x05\x06', 'latin1')
  end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10)
  end.writeUInt32LE(list.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, list, end])
}

export interface TestSheet { name: string; hidden?: boolean; /** <row> 的內容。 */ rows: string; merges?: string[] }

/** formats 是各樣式的格式：數字是內建編號，文字是自訂格式；strings 是共用字串的 <si>。 */
export function xlsx(sheets: TestSheet[], { formats = [], strings = [], date1904 = false }: { formats?: (number | string)[]; strings?: string[]; date1904?: boolean } = {}) {
  const type = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const link = (id: string, kind: string, target: string) => `<Relationship Id="${id}" Type="${type}/${kind}" Target="${target}"/>`
  const quoted = (s: string) => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
  return zip({
    '_rels/.rels': `<Relationships>${link('rId1', 'officeDocument', 'xl/workbook.xml')}</Relationships>`,
    'xl/workbook.xml': `<?xml version="1.0"?><workbook><workbookPr date1904="${date1904 ? 1 : 0}"/><sheets>${sheets.map((s, i) => `<sheet name="${quoted(s.name)}" sheetId="${i + 1}" ${s.hidden ? 'state="hidden" ' : ''}r:id="s${i}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships>${sheets.map((_, i) => link(`s${i}`, 'worksheet', `worksheets/sheet${i + 1}.xml`)).join('')}${link('a', 'styles', '/xl/styles.xml')}${link('b', 'sharedStrings', 'sharedStrings.xml')}</Relationships>`,
    'xl/styles.xml': `<styleSheet><numFmts>${formats.map((f, i) => (typeof f === 'string' ? `<numFmt numFmtId="${200 + i}" formatCode="${quoted(f)}"/>` : '')).join('')}</numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/>${formats.map((f, i) => `<xf numFmtId="${typeof f === 'string' ? 200 + i : f}"/>`).join('')}</cellXfs></styleSheet>`,
    'xl/sharedStrings.xml': `<sst>${strings.join('')}</sst>`,
    ...Object.fromEntries(sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`,
      `<worksheet><sheetData>${s.rows}</sheetData>${s.merges ? `<mergeCells>${s.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}</worksheet>`])),
  })
}

/** 一列文字與數字；{ v, s } 指定樣式。 */
export const line = (...cells: (string | number | { v: number; s: number })[]) => `<row>${cells.map((c) => (typeof c === 'string'
  ? c && `<c t="inlineStr"><is><t>${c}</t></is></c>` || '<c/>'
  : typeof c === 'number' ? `<c><v>${c}</v></c>` : `<c s="${c.s}"><v>${c.v}</v></c>`)).join('')}</row>`
