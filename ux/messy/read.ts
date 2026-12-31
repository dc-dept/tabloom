// 照畫面的做法讀一份檔案，不做任何調整。
import { firstSheet, openBook, otherSheets } from '../../shared/import/book.ts'
import { fieldNames, guessKinds, normalizeCell } from '../../shared/import/csv.ts'
import { looksHeaded, readPasted } from '../../shared/import/match.ts'
import { explainColumn, tidy, tidyValues, type Note, type TidyOptions } from '../../shared/import/tidy.ts'
import type { Input, Got } from './score.ts'

/** PostgreSQL 收不收這個值；不收的，檢查時會列出來，匯入後是空白。 */
const VALID: Record<string, RegExp> = { number: /^-?\d+(\.\d+)?$/, date: /^\d{4}-\d\d-\d\d$/, datetime: /^\d{4}-\d\d-\d\d( \d\d:\d\d(:\d\d)?)?$/, checkbox: /^(true|false)$/ }

export async function read(input: Input, options: TidyOptions = {}): Promise<Got> {
  let notes: Note[] = []
  let table: { header: string[]; rows: string[][] }
  if ('text' in input) {
    const pasted = readPasted(input.text, options)
    if (!pasted || !('rows' in pasted)) return { header: [], kinds: [], values: [], told: '' }
    table = pasted.headed || looksHeaded(pasted.rows, [], false) ? { header: pasted.rows[0]!, rows: pasted.rows.slice(1) } : { header: pasted.rows[0]!.map((_, i) => `欄位 ${i + 1}`), rows: pasted.rows }
    notes = pasted.notes ?? []
  } else {
    const sheets = await openBook(input.bytes, '檔案')
    const { index, data } = await firstSheet(sheets)
    const found = tidy(data, options)
    const fixed = tidyValues(found, { keep: options.keep, about: found.head ? data.rows.slice(0, found.head).flat().filter(Boolean) : [] })
    table = { header: found.header, rows: fixed.rows }
    notes = [...otherSheets(sheets, index), ...found.notes, ...fixed.notes]
  }
  const header = fieldNames(table.header)
  const kinds = guessKinds(header, table.rows)
  const columns = header.map((h, i) => {
    const cells = table.rows.map((r) => r[i]!)
    notes = [...notes, ...explainColumn(h, cells, kinds[i]!)]
    return cells.map((c) => normalizeCell(c, kinds[i]!)).map((v, r) => {
      if (v === null || !VALID[kinds[i]!] || VALID[kinds[i]!]!.test(v)) return v
      notes = [...notes, { text: '不符合欄位類型', cells: [cells[r]!] }]
      return null
    })
  })
  return { header, kinds, values: table.rows.map((_, r) => columns.map((c) => c[r]!)), told: notes.map((n) => [n.text, ...n.cells ?? []].join('\n')).join('\n') }
}
