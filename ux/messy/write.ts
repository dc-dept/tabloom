// 把雜亂的工作表寫成真的檔案，或從試算表複製出來的文字。
import { zip } from '../xlsx.ts'
import { letter, two, type Cell, type Rich, type Sheet } from './sheet.ts'

const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
const rich = (c: Cell): Rich | null => (c === null || c === '' ? null : typeof c === 'object' ? c : { v: c })
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

export function toXlsx(sheets: Sheet[]): Buffer {
  const styles: string[] = ['||'], formats: string[] = [], fills: string[] = []
  const styleOf = (c: Rich) => {
    if (c.format && !formats.includes(c.format)) formats.push(c.format)
    if (c.fill && !fills.includes(c.fill)) fills.push(c.fill)
    const key = `${c.format ?? ''}|${c.fill ?? ''}|${c.strike ? 1 : ''}`
    if (!styles.includes(key)) styles.push(key)
    return styles.indexOf(key)
  }
  const files: Record<string, string> = {}
  const links = (list: [string, string, string, boolean?][]) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target, out]) => `<Relationship Id="${id}" Type="${OFFICE}/${type}" Target="${escape(target)}"${out ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`
  for (const [n, s] of sheets.entries()) {
    const rels: [string, string, string, boolean?][] = [], hyper: string[] = [], notes: string[] = []
    const rows = s.rows.map((r, i) => `<row r="${i + 1}"${s.hiddenRows.includes(i) ? ' hidden="1"' : ''}>${r.map((cell, c) => {
      const x = rich(cell)
      if (!x) return ''
      const at = `${letter(c)}${i + 1}`
      if (x.link) { rels.push([`rId${rels.length + 1}`, 'hyperlink', x.link, true]); hyper.push(`<hyperlink ref="${at}" r:id="rId${rels.length}"/>`) }
      if (x.note) notes.push(`<comment ref="${at}" authorId="0"><text><r><t>${escape(x.note)}</t></r></text></comment>`)
      const f = x.formula ? `<f>${escape(x.formula)}</f>` : ''
      return typeof x.v === 'number' ? `<c r="${at}" s="${styleOf(x)}">${f}<v>${x.v}</v></c>`
        : f ? `<c r="${at}" s="${styleOf(x)}" t="str">${f}<v>${escape(x.v)}</v></c>`
          : `<c r="${at}" s="${styleOf(x)}" t="inlineStr"><is><t xml:space="preserve">${escape(x.v)}</t></is></c>`
    }).join('')}</row>`).join('')
    if (notes.length) {
      rels.push([`rId${rels.length + 1}`, 'comments', `../comments${n + 1}.xml`])
      files[`xl/comments${n + 1}.xml`] = `<comments><authors><author>a</author></authors><commentList>${notes.join('')}</commentList></comments>`
    }
    if (s.images) {
      rels.push([`rId${rels.length + 1}`, 'drawing', `../drawings/drawing${n + 1}.xml`])
      files[`xl/drawings/drawing${n + 1}.xml`] = `<xdr:wsDr>${'<xdr:twoCellAnchor><xdr:from><xdr:row>1</xdr:row></xdr:from><xdr:pic><xdr:blipFill/></xdr:pic></xdr:twoCellAnchor>'.repeat(s.images)}</xdr:wsDr>`
    }
    files[`xl/worksheets/sheet${n + 1}.xml`] = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${OFFICE}">${s.hiddenColumns.length ? `<cols>${s.hiddenColumns.map((c) => `<col min="${c + 1}" max="${c + 1}" width="0" hidden="1"/>`).join('')}</cols>` : ''}<sheetData>${rows}</sheetData>${s.merges.length ? `<mergeCells count="${s.merges.length}">${s.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}${hyper.length ? `<hyperlinks>${hyper.join('')}</hyperlinks>` : ''}${s.images ? `<drawing r:id="rId${rels.length}"/>` : ''}</worksheet>`
    if (rels.length) files[`xl/worksheets/_rels/sheet${n + 1}.xml.rels`] = links(rels)
  }
  files['_rels/.rels'] = links([['rId1', 'officeDocument', 'xl/workbook.xml']])
  files['xl/workbook.xml'] = `<workbook xmlns:r="${OFFICE}"><sheets>${sheets.map((s, i) => `<sheet name="${escape(s.name)}" sheetId="${i + 1}"${s.hidden ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`
  files['xl/_rels/workbook.xml.rels'] = links([...sheets.map((_, i): [string, string, string] => [`rId${i + 1}`, 'worksheet', `worksheets/sheet${i + 1}.xml`]), ['rId99', 'styles', 'styles.xml']])
  files['xl/styles.xml'] = `<styleSheet><numFmts>${formats.map((f, i) => `<numFmt numFmtId="${200 + i}" formatCode="${escape(f)}"/>`).join('')}</numFmts><fonts><font/><font><strike/></font></fonts>`
    + `<fills><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fills.map((f) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${f}"/></patternFill></fill>`).join('')}</fills>`
    + `<cellXfs>${styles.map((k) => { const [f, fill, strike] = k.split('|') as [string, string, string]; return `<xf numFmtId="${f ? 200 + formats.indexOf(f) : 0}" fontId="${strike ? 1 : 0}" fillId="${fill ? 2 + fills.indexOf(fill) : 0}"/>` }).join('')}</cellXfs></styleSheet>`
  return zip(files)
}

/** 畫面上看到的樣子；另存 CSV 或複製時就是這個。 */
export function shown(cell: Cell): string {
  const c = rich(cell)
  if (!c) return ''
  if (typeof c.v === 'string' || !c.format) return String(c.v)
  if (/^0+$/.test(c.format)) return String(c.v).padStart(c.format.length, '0')
  if (c.format.includes('NT$')) return `NT$${c.v.toLocaleString('en-US')}`
  if (c.format.endsWith('%')) return `${Number((c.v * 100).toFixed(4))}%`
  const d = new Date(Date.UTC(1899, 11, 30) + Math.round(c.v * 86400) * 1000)
  const [y, m, day] = [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()]
  return `${c.format.includes(']e') ? y - 1911 : y}/${m}/${day}${c.format.includes('hh') ? ` ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}` : ''}`
}

const grid = (s: Sheet) => {
  const wide = Math.max(...s.rows.map((r) => r.length))
  return s.rows.map((r) => Array.from({ length: wide }, (_, i) => shown(r[i] ?? null)))
}
const quote = (sep: string) => (c: string) => (c.includes(sep) || /["\r\n]/.test(c) ? `"${c.replaceAll('"', '""')}"` : c)
export const toCsv = (s: Sheet, separator = ',') => grid(s).map((r) => r.map(quote(separator)).join(separator)).join('\r\n') + '\r\n'
/** 從 Excel 複製出來的文字。 */
export const toTsv = (s: Sheet) => toCsv(s, '\t')

/** Node 只會讀 Big5，所以反過來查表。 */
let table: Map<string, number[]> | undefined
export function big5(text: string): Buffer {
  if (!table) {
    table = new Map()
    const decoder = new TextDecoder('big5')
    for (let a = 0xa1; a <= 0xf9; a++) for (let b = 0x40; b <= 0xfe; b++) {
      const ch = decoder.decode(new Uint8Array([a, b]))
      if (ch.length === 1 && ch !== '\ufffd' && !table.has(ch)) table.set(ch, [a, b])
    }
  }
  return Buffer.from([...text].flatMap((ch) => (ch < '\x80' ? [ch.charCodeAt(0)] : table!.get(ch) ?? [0x3f])))
}
