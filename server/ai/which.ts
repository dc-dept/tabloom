import { isBorrowed, type CellValue, type Filter, type Row, type Table } from '../../shared/types.ts'
import type { Catalog } from '../table/catalog.ts'
import type { Db } from '../db.ts'
import { dates, Text } from '../ask/askWords.ts'
import { codeField, listRows } from '../row/rows.ts'

// 他說的話對得上好幾筆時，AI 常常自己挑一筆就送。這裡用它抄下的那一句，看同一張表還有沒有別筆也說得通。
// 句子裡認不出是哪一筆（「那改成 5」）時不攔，因為可能是接著前一句說的。

/** 兩段文字共同的最長一段。 */
function common(a: string, b: string) {
  let best = ''
  for (let i = 0; i < a.length; i++) for (let j = i + best.length + 1; j <= a.length && b.includes(a.slice(i, j)); j++) best = a.slice(i, j)
  return best.trim()
}

/** 還有哪幾筆也符合這句話，第一個是 row 自己；沒有別筆時是空的。changed 是要改成的內容，不能拿來認是哪一筆。看得到的範圍由 db 的帳號決定。 */
export async function alsoFits(db: Db, cat: Catalog, table: Table, row: Row, source: string, changed: Record<string, CellValue>, /** 對話裡說的，才知道「上個月」是哪一段。 */ today?: string): Promise<{ id: string; text: string }[]> {
  const said = source.toLowerCase(), label = table.fields.find((f) => f.name === table.labelField), code = codeField(table)?.name
  const filters: Filter[] = []
  for (const f of table.fields) {
    if (isBorrowed(f) || f.formula || f.primaryKey || !['text', 'select', 'link'].includes(f.kind)) continue
    const value = f.kind === 'link' ? row.labels?.[f.name] : row.values[f.name], text = typeof value === 'string' ? value.trim() : ''
    if (text.length < 2 || changed[f.name] === row.values[f.name]) continue
    if (said.includes(text.toLowerCase())) { filters.push({ field: f.name, op: 'is', value: text }); continue }
    // 連到的名稱常常只說一半：「日文課」是「商用日文」。只說「商用」時，商用英文也還在裡面。
    const part = f.kind === 'link' ? common(text, source) : ''
    if (part.length > 1) filters.push({ field: f.name, op: 'contains', value: part })
  }
  // 名稱只說了一半，例如「散熱風扇」可能是模組也可能是濾網。
  if (label?.kind === 'text' && !filters.some((f) => f.field === label.name || f.field === code)) {
    const part = common(String(row.values[label.name] ?? ''), source)
    if (part.length > 1) filters.push({ field: label.name, op: 'contains', value: part })
  }
  if (!filters.length) return []
  // 「十二月叫的那張」：那一筆有一個日期就在那段時間裡時，別筆的同一欄也要在才算符合。
  if (today) for (const { lo, hi } of dates(new Text(source), today)) {
    const at = lo && hi && table.fields.find((f) => f.kind === 'date' && !isBorrowed(f) && !f.formula && !(f.name in changed) && typeof row.values[f.name] === 'string' && lo <= String(row.values[f.name]) && String(row.values[f.name]) <= hi)
    if (at) filters.push({ field: at.name, op: 'gte', value: lo }, { field: at.name, op: 'lte', value: hi })
  }
  const { rows } = await listRows(db, cat, table, { match: 'all', filters, search: '', sorts: [], limit: 6, offset: 0 }, { email: '' })
  const nameOf = (r: Row) => String((label && (r.labels?.[label.name] ?? r.values[label.name])) ?? ''), others = rows.filter((r) => r.id !== row.id)
  // 寫著別筆的編號時是另一回事：送出去，由本人在確認的畫面換成對的那一筆。
  if (code && others.some((r) => r.values[code] && source.includes(String(r.values[code])))) return []
  // 後面又說了「濾網那個」，名稱對得比較多的就是那一筆。
  const hits = (r: Row) => { const name = nameOf(r); return Array.from(name.slice(1), (_, i) => name.slice(i, i + 2)).filter((two) => source.includes(two)).length }, own = hits(row)
  const fits = others.filter((r) => hits(r) >= own).slice(0, 5)
  return fits.length ? [row, ...fits].map((r) => ({ id: r.id!, text: [code ? r.values[code] : null, nameOf(r)].filter(Boolean).join(' ') || `#${r.id}` })) : []
}
