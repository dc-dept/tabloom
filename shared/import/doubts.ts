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
  /** 沒有編號、整筆一模一樣的；可能真的是兩筆，所以先不勾。 */
  same: { names: string[]; rows: Set<number> } | null
}

const DIGIT: Record<string, string> = { 〇: '0', 零: '0', 一: '1', 二: '2', 兩: '2', 三: '3', 四: '4', 五: '5', 六: '6', 七: '7', 八: '8', 九: '9' }
/** 只差在全形半形、大小寫、空格、「臺」與「台」，或數字寫成國字的，算是同一種寫法。 */
export const spelling = (text: string) => text.normalize('NFKC').toLowerCase().replaceAll('臺', '台').replace(/[\s\-_.·・]/g, (c, at: number, all: string) => (/\d/.test(all[at - 1] ?? '') && /\d/.test(all[at + 1] ?? '') ? c : ''))
  .replace(/([一二三四五六七八九]?)十([一二三四五六七八九]?)/g, (_, tens: string, ones: string) => `${DIGIT[tens] ?? '1'}${DIGIT[ones] ?? '0'}`)
  .replace(/[〇零一二兩三四五六七八九]/g, (c) => DIGIT[c]!)

/** 比這個長的是說明，不是名稱。 */
const SHORT = 20

export function findDoubts(names: string[], kinds: EditableKind[], rows: string[][]): Doubts {
  const spelled = names.flatMap((field, column) => {
    // 地點、單位寫成文字時也一樣；長的句子與編號不算。
    if (kinds[column] !== 'select' && (kinds[column] !== 'text' || CODE_NAME.test(field) || rows.some((r) => r[column]!.trim().length > SHORT))) return []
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
  const fixed = merge(rows, spelled)
  if (code < 0) return { spelled, twice: null, clash: null, same: sameRows(fixed) }
  const first = new Map<string, string>(), again = new Set<number>(), codes = new Set<string>(), differ = new Set<string>()
  fixed.forEach((r, i) => {
    const key = r[code]!.trim()
    if (!key) return
    const all = JSON.stringify(r.map((c) => c.trim())), was = first.get(key)
    if (was === undefined) first.set(key, all)
    else if (was === all) { again.add(i); codes.add(key) } else differ.add(key)
  })
  return {
    spelled, twice: again.size ? { field: names[code]!, codes: [...codes], rows: again } : null,
    clash: differ.size ? { field: names[code]!, codes: [...differ] } : null, same: null,
  }
}

/** 整筆一模一樣的，後面那幾筆；一半以上都重複的是流水帳，不算。 */
function sameRows(rows: string[][]): Doubts['same'] {
  const seen = new Set<string>(), names = new Set<string>(), again = new Set<number>()
  rows.forEach((r, i) => {
    const cells = r.map((c) => c.trim()), key = JSON.stringify(cells)
    if (cells.filter(Boolean).length < 2) return
    if (seen.has(key)) { again.add(i); names.add(cells.find(Boolean)!) } else seen.add(key)
  })
  return again.size && again.size * 2 <= rows.length ? { names: [...names], rows: again } : null
}

const merge = (rows: string[][], spelled: Doubts['spelled']) => (!spelled.length ? rows : rows.map((r) => r.map((c, i) => spelled.find((s) => s.column === i && s.from.includes(c.trim()))?.to ?? c)))

/** off 是使用者不要的整理：某一種寫法（欄位與內容）、「twice」或「same」。 */
export const spelledKey = (s: Doubts['spelled'][number]) => `${s.field}\n${s.to}`
export const settle = (rows: string[][], doubts: Doubts, off: string[]) => {
  const kept = merge(rows, doubts.spelled.filter((s) => !off.includes(spelledKey(s))))
  const drop = !off.includes('twice') && doubts.twice?.rows || !off.includes('same') && doubts.same?.rows
  return drop ? kept.filter((_, i) => !drop.has(i)) : kept
}
