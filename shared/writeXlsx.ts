import type { FieldKind } from './types.ts'

// 寫出最簡單的 Excel 檔：一張工作表、固定的標題列。不壓縮，所以不需要相依套件。

const encoder = new TextEncoder()
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1; return n })
const crc32 = (bytes: Uint8Array) => {
  let c = ~0
  for (const b of bytes) c = CRC[(c ^ b) & 255]! ^ (c >>> 8)
  return ~c >>> 0
}

function zip(files: [path: string, text: string][]) {
  const parts: Uint8Array[] = [], directory: Uint8Array[] = []
  let offset = 0
  const header = (size: number, write: (set: (at: number, value: number, bytes: 2 | 4) => void) => void) => {
    const view = new DataView(new ArrayBuffer(size))
    write((at, value, bytes) => (bytes === 2 ? view.setUint16(at, value, true) : view.setUint32(at, value, true)))
    return new Uint8Array(view.buffer)
  }
  for (const [path, text] of files) {
    const name = encoder.encode(path), data = encoder.encode(text), crc = crc32(data)
    // 兩種標頭共用的欄位；日期固定是 1980-01-01，這是格式允許的最早日期。
    const shared = (set: (at: number, value: number, bytes: 2 | 4) => void, at: number) => {
      set(at, 20, 2); set(at + 2, 0x800, 2); set(at + 8, 0x21, 2)
      set(at + 10, crc, 4); set(at + 14, data.length, 4); set(at + 18, data.length, 4); set(at + 22, name.length, 2)
    }
    parts.push(header(30, (set) => { set(0, 0x04034b50, 4); shared(set, 4) }), name, data)
    directory.push(header(46, (set) => { set(0, 0x02014b50, 4); set(4, 20, 2); shared(set, 6); set(42, offset, 4) }), name)
    offset += 30 + name.length + data.length
  }
  const size = directory.reduce((n, d) => n + d.length, 0)
  const end = header(22, (set) => { set(0, 0x06054b50, 4); set(8, files.length, 2); set(10, files.length, 2); set(12, size, 4); set(16, offset, 4) })
  return new Blob([...parts, ...directory, end] as BlobPart[], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

/** XML 1.0 不允許的控制字元直接拿掉，否則 Excel 會說檔案損壞。 */
const escape = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const text = (s: string, style = 0) => (s === '' ? '<c/>' : `<c t="inlineStr"${style ? ` s="${style}"` : ''}><is><t xml:space="preserve">${escape(s)}</t></is></c>`)

/** Excel 的日期是從 1899-12-30 起算的天數；1900 年 3 月以前 Excel 算錯，留成文字。 */
function serial(v: string) {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?: (\d\d):(\d\d):(\d\d))?$/.exec(v)
  if (!m) return null
  const days = (Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)) - Date.UTC(1899, 11, 30)) / 86_400_000
  return days >= 61 ? days : null
}

function cell(v: string, kind: FieldKind) {
  if (v === '') return '<c/>'
  // Excel 只留 15 位有效數字，更長的當成文字才不會變掉。
  if (kind === 'number' && /^-?\d+(\.\d+)?$/.test(v) && v.replace(/\D/g, '').length <= 15) return `<c><v>${v}</v></c>`
  if (kind === 'checkbox' && /^(TRUE|FALSE)$/.test(v)) return `<c t="b"><v>${v === 'TRUE' ? 1 : 0}</v></c>`
  const days = kind === 'date' || kind === 'datetime' ? serial(v) : null
  return days !== null ? `<c s="${kind === 'date' ? 2 : 3}"><v>${days}</v></c>` : text(v)
}

/** 每一欄依內容決定寬度，中文字算兩格。 */
const width = (values: string[]) => Math.min(60, Math.max(8, ...values.map((v) => [...v.split('\n')[0]!].reduce((n, c) => n + (c > '\u2e7f' ? 2 : 1), 0) + 2)))

export function writeXlsx(header: string[], kinds: FieldKind[], rows: string[][]): Blob {
  const main = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"', head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', pack = 'http://schemas.openxmlformats.org/package/2006'
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml'
  const sample = rows.slice(0, 200)
  return zip([
    ['[Content_Types].xml', `${head}<Types xmlns="${pack}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${type}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/></Types>`],
    ['_rels/.rels', `${head}<Relationships xmlns="${pack}/relationships"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${head}<workbook ${main} xmlns:r="${office}"><sheets><sheet name="資料" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${head}<Relationships xmlns="${pack}/relationships"><Relationship Id="rId1" Type="${office}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${office}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `${head}<styleSheet ${main}><numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy/mm/dd"/><numFmt numFmtId="165" formatCode="yyyy/mm/dd hh:mm"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`],
    ['xl/worksheets/sheet1.xml', `${head}<worksheet ${main}><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${header.map((h, i) => `<col min="${i + 1}" max="${i + 1}" width="${width([h, ...sample.map((r) => r[i] ?? '')])}" customWidth="1"/>`).join('')}</cols><sheetData><row>${header.map((h) => text(h, 1)).join('')}</row>${rows.map((r) => `<row>${kinds.map((k, i) => cell(r[i] ?? '', k)).join('')}</row>`).join('')}</sheetData></worksheet>`],
  ])
}
