// 讀取 OpenDocument 試算表（.ods），政府機關與 LibreOffice 常用；沒有相依套件，前後端都能用。

import { arrange, DAMAGED, isRed, openZip, safely, walk, type RawSheet, type Sheet } from './xlsx.ts'

const attribute = (name: string) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`)
const A = {
  name: attribute('table:name'), style: attribute('table:style-name'), standard: attribute('table:default-cell-style-name'), visibility: attribute('table:visibility'), display: attribute('table:display'),
  rows: attribute('table:number-rows-repeated'), columns: attribute('table:number-columns-repeated'), tall: attribute('table:number-rows-spanned'), wide: attribute('table:number-columns-spanned'), formula: attribute('table:formula'),
  type: attribute('office:value-type'), value: attribute('office:value'), date: attribute('office:date-value'), time: attribute('office:time-value'), boolean: attribute('office:boolean-value'),
  spaces: attribute('text:c'), href: attribute('xlink:href'),
  styleName: attribute('style:name'), data: attribute('style:data-style-name'), background: attribute('fo:background-color'), color: attribute('fo:color'), strike: attribute('style:text-line-through-style'),
  digits: attribute('number:min-integer-digits'), decimals: attribute('number:decimal-places'), grouping: attribute('number:grouping'),
}

interface Look { digits: number; shade?: string; colored: boolean; struck: boolean; hidden: boolean }

/** PT09H30M00S → 09:30；超過 24 小時的是累計的時數。 */
function clock(value: string) {
  const m = /^PT(\d+)H(\d+)M(\d+)(?:[.,]\d+)?S$/.exec(value)
  if (!m) return value
  const [hour, minute, second] = m.slice(1).map((v) => v.padStart(2, '0'))
  return `${hour}:${minute}${second === '00' ? '' : `:${second}`}`
}

/** 每一種樣式要知道的事：補零、底色、刪除線與隱藏的工作表。 */
function readLooks(xml: string, looks: Map<string, Look>, padded: Map<string, number>) {
  let look: Look | null = null
  let number = ''
  walk(xml, (tag, attr) => {
    if (tag === 'style') {
      looks.set(attr(A.styleName) ?? '', look = { digits: padded.get(attr(A.data) ?? '') ?? 0, colored: false, struck: false, hidden: false })
    } else if (tag === 'number-style') number = attr(A.styleName) ?? ''
    // 只補零、沒有小數與千分位的是編號，例如 000123。
    else if (tag === 'number' && number && Number(attr(A.digits) ?? 0) > 1 && !Number(attr(A.decimals) ?? 0) && attr(A.grouping) !== 'true') padded.set(number, Number(attr(A.digits)))
    else if (!look) return
    else if (tag === 'table-cell-properties') {
      const shade = attr(A.background)
      if (shade && !/^(transparent|#ffffff)$/i.test(shade)) { look.colored = true; look.shade = shade }
    } else if (tag === 'text-properties') {
      if (isRed(attr(A.color)?.slice(1) ?? '')) look.colored = true
      if ((attr(A.strike) ?? 'none') !== 'none') look.struck = true
    } else if (tag === 'table-properties' && attr(A.display) === 'false') look.hidden = true
  }, (tag) => { if (tag === 'style') look = null; else if (tag === 'number-style') number = '' })
}

/** 整欄或整張表都套了樣式時，空白的列會重複寫到最後一列；有內容的列也不會真的重複這麼多次。 */
const MOST_ROWS = 1_048_576

/** 不是 .ods 時是 null。 */
export const openOds = (bytes: Uint8Array<ArrayBuffer>) => safely(async (): Promise<Sheet[] | null> => {
  const zip = openZip(bytes)
  const content = await zip('content.xml')
  if (content && /<office:spreadsheet[\s>]/.test(content)) return readOds(content, await zip('styles.xml') ?? '')
  if (/encryption-data/.test(await zip('META-INF/manifest.xml') ?? '')) throw new Error('這個檔案設了密碼。請拿掉密碼、另存一份，再匯入一次。')
  return null
})

function readOds(content: string, styles: string): Sheet[] {
  const looks = new Map<string, Look>()
  /** 數字的寫法補零到幾位；常寫在另一個檔案裡。 */
  const padded = new Map<string, number>()
  const from = content.search(/<office:body[\s>]/)
  if (from < 0) throw new Error(DAMAGED)
  readLooks(styles, looks, padded)
  readLooks(content.slice(0, from), looks, padded)

  const sheets: { name: string; hidden: boolean; raw: RawSheet; linked: boolean }[] = []
  let raw: RawSheet | null = null
  let row = 0, column = 0, repeat = 1, rowStyle = ''
  let cells: string[] = [], painted: RawSheet['aside'] = []
  let columnStyles: { from: number; to: number; style: string }[] = []
  let cell: { value: string | null; type: string; wide: number; tall: number; times: number; style: string; formula: boolean; lines: string[] } | null = null
  /** 附註、圖案裡的字不是格子的內容。 */
  let note: string[] | null = null
  let drawing = 0
  let line: string | null = null

  // 原始碼裡為了排版的換行不算；LibreOffice 會把一格裡的換行直接寫進來。
  const say = (text: string) => { if (line !== null) line += text.replace(/[ \t\r]*\n[ \t]+|[ \t\r]+/g, ' ') }
  const put = () => {
    const c = cell!
    cell = null
    const look = looks.get(c.style || rowStyle || (columnStyles.find((s) => column >= s.from && column <= s.to)?.style ?? ''))
    let text = c.value ?? c.lines.join('\n')
    if (c.type === 'number' && look?.digits && /^\d+$/.test(text)) text = text.padStart(look.digits, '0')
    if (c.formula && text === '') raw!.uncalculated++
    if (c.wide > 1 || c.tall > 1) raw!.merges.push({ top: row, left: column, bottom: row + c.tall - 1, right: column + c.wide - 1 })
    // 空白的格子重複很多次，是整列剩下的地方。
    if (text !== '' || look?.colored && c.times < 100) for (let i = 0; i < c.times; i++) {
      if (text !== '') cells[column + i] = text
      if (look?.colored) painted.push({ row, column: column + i, kind: 'color', text, shade: look.shade })
      if (look?.struck && text !== '') painted.push({ row, column: column + i, kind: 'strike', text })
    }
    column += c.times
  }

  walk(content.slice(from), (tag, attr, before) => {
    if (line !== null) say(before())
    if (drawing) { if (tag === 'frame' || tag === 'custom-shape' || tag === 'control') drawing++; return }
    if (tag === 'table') {
      raw = { rows: new Map(), merges: [], aside: [], hiddenRows: new Set(), hiddenColumns: [], uncalculated: 0, images: 0 }
      sheets.push({ name: attr(A.name) ?? '', hidden: looks.get(attr(A.style) ?? '')?.hidden ?? false, raw, linked: false })
      row = 0
      column = 0
      columnStyles = []
    } else if (!raw) return
    // 連到別的檔案時，存著一份暫時的內容。
    else if (tag === 'table-source') sheets.at(-1)!.linked = true
    else if (tag === 'table-column') {
      const to = column + Number(attr(A.columns) ?? 1) - 1
      if ((attr(A.visibility) ?? 'visible') !== 'visible') raw.hiddenColumns.push([column, to])
      columnStyles.push({ from: column, to, style: attr(A.standard) ?? '' })
      column = to + 1
    } else if (tag === 'table-row') {
      repeat = Number(attr(A.rows) ?? 1)
      rowStyle = attr(A.standard) ?? ''
      column = 0
      cells = []
      painted = []
      if ((attr(A.visibility) ?? 'visible') !== 'visible') for (let i = 0; i < Math.min(repeat, 10_000); i++) raw.hiddenRows.add(row + i)
    } else if (tag === 'table-cell' || tag === 'covered-table-cell') {
      const type = attr(A.type)
      const value = type === 'date' ? attr(A.date)?.replace('T', ' ').replace(/(\.\d+)?Z?$/, '').replace(/ 00:00:00$/, '').replace(/( \d\d:\d\d):00$/, '$1')
        : type === 'time' ? clock(attr(A.time) ?? '') : type === 'boolean' ? attr(A.boolean)?.toUpperCase()
          : type === 'float' || type === 'percentage' || type === 'currency' ? String(Number(Number(attr(A.value)).toPrecision(15))) : undefined
      // 從舊版 Excel 轉來的是和否，會變成公式和數字 1、0。
      const truth = /^(?:of:)?=(TRUE|FALSE)\(\)$/.exec(attr(A.formula) ?? '')?.[1]
      cell = {
        value: truth ?? (value === undefined || value.includes('e') ? null : value), type: truth ? 'boolean' : type === 'float' ? 'number' : type ?? '', style: attr(A.style) ?? '', lines: [], formula: attr(A.formula) !== undefined,
        times: Number(attr(A.columns) ?? 1), wide: Number(attr(A.wide) ?? 1), tall: Number(attr(A.tall) ?? 1),
      }
    } else if (tag === 'annotation') note = []
    else if (tag === 'frame' || tag === 'custom-shape' || tag === 'control') { drawing = 1; if (tag === 'frame') raw.images++ }
    else if (tag === 'p' || tag === 'h') line = ''
    else if (line === null) return
    else if (tag === 's') line += ' '.repeat(Math.min(100, Number(attr(A.spaces) ?? 1)))
    else if (tag === 'tab') line += '\t'
    else if (tag === 'line-break') line += '\n'
    else if (tag === 'a' && cell && !note) {
      const url = attr(A.href) ?? ''
      if (/^(https?|mailto):/i.test(url)) painted.push({ row, column, kind: 'link', text: url })
    }
  }, (tag, text) => {
    if (drawing) { if (tag === 'frame' || tag === 'custom-shape' || tag === 'control') drawing--; return }
    if (line !== null) say(text)
    if ((tag === 'p' || tag === 'h') && line !== null) { (note ?? cell?.lines)?.push(line); line = null }
    else if (tag === 'annotation' && note) {
      const said = note.join('\n').trim()
      if (said && raw) painted.push({ row, column, kind: 'note', text: said })
      note = null
    } else if ((tag === 'table-cell' || tag === 'covered-table-cell') && cell) put()
    else if (tag === 'table-row' && raw) {
      const times = cells.some((c) => c.trim() !== '') ? Math.min(repeat, MOST_ROWS - row) : 1
      if (cells.length || painted.length) for (let i = 0; i < times; i++) {
        raw.rows.set(row + i, i ? [...cells] : cells)
        for (const p of painted) raw.aside.push({ ...p, row: row + i })
      }
      row += repeat
    } else if (tag === 'table') raw = null
  })
  const own = sheets.filter((s) => !s.linked)
  if (!own.length) throw new Error(DAMAGED)
  return own.map((s) => ({ name: s.name, hidden: s.hidden, read: async () => arrange(s.raw) }))
}
