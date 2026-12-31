import { CODE_NAME } from './csv.ts'
import type { EditableKind } from '../types.ts'

/** 大家各記各的清單常見的兩件事：同一個東西有兩種寫法、同一筆貼了兩次。都不改的話，統計出來的數字會是錯的。 */
export interface Doubts {
  /** 同一欄裡看起來是同一個的寫法；to 是最多人用的那一種。 */
  spelled: { column: number; field: string; to: string; from: string[]; count: number }[]
  /** 編號與內容都一樣的，拿掉後面那幾筆。 */
  twice: { field: string; codes: string[]; rows: Set<number> } | null
  /** 編號一樣、內容不同，不能替人決定留哪一筆。 */
  clash: { field: string; codes: string[] } | null
}

const DIGIT: Record<string, string> = { 〇: '0', 零: '0', 一: '1', 二: '2', 兩: '2', 三: '3', 四: '4', 五: '5', 六: '6', 七: '7', 八: '8', 九: '9' }
/** 只差在全形半形、大小寫、空格、「臺」與「台」，或數字寫成國字的，算是同一種寫法。 */
export const spelling = (text: string) => text.normalize('NFKC').toLowerCase().replaceAll('臺', '台').replace(/[\s\-_.·・]/g, (c, at: number, all: string) => (/\d/.test(all[at - 1] ?? '') && /\d/.test(all[at + 1] ?? '') ? c : ''))
  .replace(/([一二三四五六七八九]?)十([一二三四五六七八九]?)/g, (_, tens: string, ones: string) => `${DIGIT[tens] ?? '1'}${DIGIT[ones] ?? '0'}`)
  .replace(/[〇零一二兩三四五六七八九]/g, (c) => DIGIT[c]!)

export function findDoubts(names: string[], kinds: EditableKind[], rows: string[][]): Doubts {
  const spelled = names.flatMap((field, column) => {
    if (kinds[column] !== 'select') return []
    const count = new Map<string, number>()
    for (const r of rows) { const v = r[column]!.trim(); if (v) count.set(v, (count.get(v) ?? 0) + 1) }
    const alike = new Map<string, string[]>()
    for (const v of count.keys()) alike.set(spelling(v), [...(alike.get(spelling(v)) ?? []), v])
    return [...alike.values()].filter((v) => v.length > 1).map((v) => {
      const [to, ...from] = v.toSorted((a, b) => count.get(b)! - count.get(a)!) as [string, ...string[]]
      return { column, field, to, from, count: from.reduce((n, f) => n + count.get(f)!, 0) }
    })
  })
  // 電話、分機本來就可能好幾個人共用；一欄裡大多不重複的才像是編號。
  const code = names.findIndex((n, i) => CODE_NAME.test(n) && !/電話|手機|分機|傳真|郵遞|班級|階層|年月|房|床|座|教室|科目/.test(n) && kinds[i] !== 'select' && new Set(rows.map((r) => r[i])).size > rows.length * 0.8)
  if (code < 0) return { spelled, twice: null, clash: null }
  const fixed = merge(rows, spelled), first = new Map<string, string>(), again = new Set<number>(), codes = new Set<string>(), differ = new Set<string>()
  fixed.forEach((r, i) => {
    const key = r[code]!.trim()
    if (!key) return
    const all = JSON.stringify(r.map((c) => c.trim())), was = first.get(key)
    if (was === undefined) first.set(key, all)
    else if (was === all) { again.add(i); codes.add(key) } else differ.add(key)
  })
  return {
    spelled, twice: again.size ? { field: names[code]!, codes: [...codes], rows: again } : null,
    clash: differ.size ? { field: names[code]!, codes: [...differ] } : null,
  }
}

const merge = (rows: string[][], spelled: Doubts['spelled']) => (!spelled.length ? rows : rows.map((r) => r.map((c, i) => spelled.find((s) => s.column === i && s.from.includes(c.trim()))?.to ?? c)))

/** off 是使用者不要的整理：某一種寫法（欄位與內容），或「twice」。 */
export const spelledKey = (s: Doubts['spelled'][number]) => `${s.field}\n${s.to}`
export const settle = (rows: string[][], doubts: Doubts, off: string[]) => {
  const kept = merge(rows, doubts.spelled.filter((s) => !off.includes(spelledKey(s))))
  return doubts.twice && !off.includes('twice') ? kept.filter((_, i) => !doubts.twice!.rows.has(i)) : kept
}
