// 系統下載的 .xls 有些其實是網頁，或是 Excel 2003 的 XML；沒有相依套件，前後端都能用。

import { arrange, DAMAGED, unescapeXml, walk, type RawSheet, type Sheet } from './xlsx.ts'

const empty = (): RawSheet => ({ rows: new Map(), merges: [], aside: [], hiddenRows: new Set(), hiddenColumns: [], uncalculated: 0, images: 0 })

/** 網頁常用、XML 沒有的代號。 */
const NAMED: Record<string, string> = { nbsp: ' ', ensp: ' ', emsp: ' ', copy: '©', reg: '®', deg: '°', plusmn: '±', times: '×', divide: '÷', middot: '·', hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', yen: '¥', euro: '€', sup2: '²', sup3: '³' }
const unescapeHtml = (s: string) => unescapeXml(s.replace(/&(\w+);/g, (all, name: string) => NAMED[name] ?? all))

interface Cell { row: number; column: number; text: string }
interface Table { sheet: RawSheet; row: number; column: number; taken: Set<string>; cell: Cell | null; rows: number }

/** 網頁裡的每一份表格，由上往下排，中間空一列。 */
export function openHtml(html: string, name: string): Sheet[] {
  const text = html.replace(/<!--[\s\S]*?-->|<[!?][^>]*>/g, '').replace(/<(script|style|head|title|xml)\b[\s\S]*?<\/\1\s*>/gi, '')
  if (!/<table\b/i.test(text)) throw new Error('這個檔案其實是網頁，裡面沒有表格。請到原本的系統重新下載 Excel 或 CSV。')
  const all = empty()
  /** 目前寫到哪一列。 */
  let next = 0
  const open: Table[] = []
  let loose = ''
  const speak = () => {
    const line = unescapeHtml(loose).replace(/\s+/g, ' ').trim()
    loose = ''
    if (!line) return
    all.rows.set(next, [line])
    next += 1
  }
  const closeCell = (t: Table) => {
    if (!t.cell) return
    const value = unescapeHtml(t.cell.text).split('\n').map((l) => l.replace(/[^\S\u3000]+/g, ' ').trim()).join('\n').replace(/^\n+|\n+$/g, '')
    if (value) {
      const cells = t.sheet.rows.get(t.cell.row) ?? []
      cells[t.cell.column] = value
      t.sheet.rows.set(t.cell.row, cells)
    }
    t.cell = null
  }
  const closeTable = () => {
    const t = open.pop()
    if (!t) return
    closeCell(t)
    if (![...t.sheet.rows.values()].some((r) => r.some(Boolean))) return
    // 裡面的表格先寫完；外面那一層常只是排版用的框。
    for (const [r, cells] of t.sheet.rows) all.rows.set(next + r, cells)
    for (const m of t.sheet.merges) all.merges.push({ ...m, top: m.top + next, bottom: m.bottom + next })
    next += t.rows + 2
  }
  const tags = /<(\/?)([a-z][\w:]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|([^<]+|<)/gi
  for (let m = tags.exec(text); m; m = tags.exec(text)) {
    const [, end, rawTag, attrs = '', words] = m
    const t = open.at(-1)
    if (words !== undefined) {
      // 網頁原始碼裡的換行只是空格。
      const plain = words.replace(/\s*[\r\n]+\s*/g, ' ')
      if (t?.cell) t.cell.text += plain
      else if (!t) loose += plain
      continue
    }
    const tag = rawTag!.toLowerCase()
    const span = (kind: string) => Math.min(1000, Math.max(1, Number(new RegExp(`\\b${kind}\\s*=\\s*["']?(\\d+)`, 'i').exec(attrs)?.[1] ?? 1)))
    if (tag === 'table') {
      if (end) closeTable()
      else { if (!t) speak(); open.push({ sheet: empty(), row: -1, column: 0, taken: new Set(), cell: null, rows: 0 }) }
    } else if (!t) { if (/^(p|div|h\d|br|li)$/.test(tag)) speak() }
    else if (tag === 'tr') { closeCell(t); if (!end) { t.row++; t.column = 0; t.rows = Math.max(t.rows, t.row + 1) } }
    else if (tag === 'td' || tag === 'th') {
      closeCell(t)
      if (end) continue
      if (t.row < 0) t.row = 0
      while (t.taken.has(`${t.row},${t.column}`)) t.column++
      const [wide, tall] = [span('colspan'), span('rowspan')]
      for (let r = 0; r < tall; r++) for (let c = 0; c < wide; c++) if (r) t.taken.add(`${t.row + r},${t.column + c}`)
      if (wide > 1 || tall > 1) t.sheet.merges.push({ top: t.row, left: t.column, bottom: t.row + tall - 1, right: t.column + wide - 1 })
      t.cell = { row: t.row, column: t.column, text: '' }
      t.column += wide
    } else if (t.cell && /^(br|p|div|li)$/.test(tag) && (tag === 'br' || !end) && t.cell.text.trim()) t.cell.text += '\n'
    else if (tag === 'img') all.images++
  }
  while (open.length) closeTable()
  speak()
  return [{ name, read: async () => arrange(all) }]
}

const SS = Object.fromEntries(['Name', 'Index', 'MergeAcross', 'MergeDown', 'Type', 'Hidden', 'HRef', 'Visible', 'Span'].map((n) => [n, new RegExp(`\\s(?:\\w+:)?${n}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`)])) as Record<string, RegExp>

/** Excel 2003 的 XML 試算表。 */
export function openExcelXml(xml: string): Sheet[] {
  const sheets: { name: string; hidden: boolean; raw: RawSheet }[] = []
  let raw = empty()
  let [row, column, type, text, comment] = [0, -1, 'String', '', null as string | null]
  let filled = false
  walk(xml, (tag, attr) => {
    const number = (name: string) => { const v = attr(SS[name]!); return v === undefined ? null : Number(v) }
    if (tag === 'Worksheet') { raw = empty(); sheets.push({ name: attr(SS.Name!) ?? '', hidden: false, raw }); row = 0; column = 0 }
    else if (tag === 'Column') {
      column = number('Index') ?? column + 1
      const to = column + (number('Span') ?? 0)
      if (attr(SS.Hidden!) === '1') raw.hiddenColumns.push([column, to])
      column = to
    } else if (tag === 'Row') {
      row = number('Index') ?? row + 1
      column = 0
      if (attr(SS.Hidden!) === '1') raw.hiddenRows.add(row)
    } else if (tag === 'Cell') {
      column = number('Index') ?? column + 1
      filled = false
      const [wide, tall] = [number('MergeAcross') ?? 0, number('MergeDown') ?? 0]
      if (wide || tall) raw.merges.push({ top: row, left: column, bottom: row + tall, right: column + wide })
      const url = attr(SS.HRef!)
      if (url && /^(https?|mailto):/i.test(url)) raw.aside.push({ row, column, kind: 'link', text: url })
    } else if (tag === 'Comment') comment = ''
    else if (tag === 'Data') { type = attr(SS.Type!) ?? 'String'; text = '' }
  }, (tag, value) => {
    // 一格裡有好幾種字型時，文字分散在好幾個標籤裡。
    text += value
    if (tag === 'Data') {
      if (comment !== null) { comment = text.trim(); return }
      const shown = type === 'DateTime' ? text.replace('T', ' ').replace(/(\.\d+)?Z?$/, '').replace(/^1899-12-3[01] /, '').replace(/ 00:00:00$/, '').replace(/(\d\d:\d\d):00$/, '$1')
        : type === 'Boolean' ? (text.trim() === '1' ? 'TRUE' : 'FALSE') : type === 'Number' && Number.isFinite(Number(text)) ? String(Number(Number(text).toPrecision(15))) : text.replaceAll('\r\n', '\n')
      if (shown && !filled) { const cells = raw.rows.get(row) ?? []; cells[column] = shown; raw.rows.set(row, cells); filled = true }
      text = ''
    } else if (tag === 'Comment') { if (comment) raw.aside.push({ row, column, kind: 'note', text: comment }); comment = null }
    else if (tag === 'Cell') column += raw.merges.at(-1)?.top === row && raw.merges.at(-1)!.left === column ? raw.merges.at(-1)!.right - column : 0
    else if (tag === 'Visible' && /hidden/i.test(value) && sheets.length) sheets.at(-1)!.hidden = true
  })
  if (!sheets.length) throw new Error(DAMAGED)
  return sheets.map((s) => ({ name: s.name, hidden: s.hidden, read: async () => arrange(s.raw) }))
}
