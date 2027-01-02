import type { Field, Filter, Look, Mark, Row } from '../types.ts'
import { half } from './width.ts'
import { annualMonth, markFilters, periodRange, splitMulti } from '../types.ts'

/** 誰在看、他的今天是哪一天。 */
export interface Eyes { today: string; email: string }

const plusDays = (day: string, n: number) => {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}
/** 使用者的時區裡，某一天開始的時刻。 */
const startOf = (day: string) => {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  return new Date(y, m - 1, d).getTime()
}

/** 這一筆符不符合條件；結果要和伺服器的篩選（rows.ts 的 filterSql）一樣。 */
export function matches(f: Field, row: Row, { op, value: fixed = '', than }: Filter, { today, email }: Eyes): boolean {
  const v = row.values[f.name] ?? null
  // 和同一筆的另一欄比時，要比的就是那一欄的內容。
  const against = than === undefined ? null : row.values[than.field] ?? null
  if (than !== undefined && against === null) return op === 'isNot' && v !== null
  const value = than === undefined ? fixed : String(against)
  // 連結是用名稱比對。
  const text = v === null ? null : f.kind === 'link' ? row.labels[f.name] ?? null : f.kind === 'links' ? splitMulti(row.labels[f.name] ?? null).join('、') : String(v)
  switch (op) {
    case 'empty': return v === null || v === ''
    case 'notEmpty': return v !== null && v !== ''
    case 'isTrue': return v === true
    case 'isFalse': return v !== true
    case 'isMe': return text !== null && text.toLowerCase() === email.toLowerCase()
    case 'past': return v !== null && (f.kind === 'date' ? String(v) < today : new Date(String(v)).getTime() < startOf(today))
  }
  // 還沒填完的條件不算。
  if (value === '' && than === undefined) return false
  switch (op) {
    case 'within': {
      if (v === null || !/^\d{1,4}$/.test(value)) return false
      const end = plusDays(today, Number(value) + 1)
      return f.kind === 'date' ? String(v) < end : new Date(String(v)).getTime() < startOf(end)
    }
    case 'during': case 'notDuring': {
      const month = annualMonth(value, today)
      if (month) return (v !== null && (f.kind === 'date' ? Number(String(v).slice(5, 7)) : new Date(String(v)).getMonth() + 1) === month) === (op === 'during')
      const range = periodRange(value, today)
      if (!range) return false
      const at = v === null ? null : f.kind === 'date' ? String(v) : new Date(String(v)).getTime()
      const [from, to] = f.kind === 'date' ? [range.from, range.to] : [startOf(range.from), startOf(range.to)]
      return (at !== null && at >= from && at < to) === (op === 'during')
    }
    case 'contains': case 'notContains': {
      const has = f.kind === 'multi' ? splitMulti(v).includes(value) : half(text ?? '').toLowerCase().includes(half(value).toLowerCase())
      return has === (op === 'contains')
    }
    case 'oneOf': return text !== null && value.trim().split(/\s*、\s*/).includes(text)
  }
  if (v === null) return op === 'isNot'
  const [a, b] = f.kind === 'number' ? [Number(v), Number(value)] : f.kind === 'datetime' ? [new Date(String(v)).getTime(), new Date(value).getTime()] : [f.kind === 'link' ? text ?? '' : String(v), value]
  switch (op) {
    case 'is': return a === b
    case 'isNot': return a !== b
    case 'gt': return a > b
    case 'gte': return a >= b
    case 'lt': return a < b
    case 'lte': return a <= b
  }
}

/** says 是那一格的顏色怎麼稱呼。 */
export interface Painted { row?: number; cells: Record<string, number>; says?: Record<string, string> }
/** 這一筆要上的顏色：整列一種，加上個別的格子。排在前面的條件優先。 */
export function paint(fields: Field[], marks: Mark[], row: Row, eyes: Eyes): Painted {
  const result: Painted = { cells: {} }
  for (const m of marks) {
    if (!markFilters(m).every((c) => { const f = fields.find((x) => x.name === c.field); return !!f && matches(f, row, c, eyes) })) continue
    if (m.row) result.row ??= m.color
    else if (result.cells[m.field] === undefined) { result.cells[m.field] = m.color; if (m.says) (result.says ??= {})[m.field] = m.says }
  }
  return result
}

/** 只加千分位，不轉成浮點數，大數字與小數位數才不會失真。 */
export function groupDigits(s: string) {
  const m = /^(-?)(\d+)(\.\d+)?$/.exec(s)
  return m ? m[1] + m[2]!.replace(/\B(?=(\d{3})+$)/g, ',') + (m[3] ?? '') : s
}

export const isStars = (n: number) => Number.isInteger(n) && n >= 0 && n <= 5

export function numberText(v: string, { style, decimals, prefix = '', unit = '' }: Look = {}): string {
  const n = Number(v)
  if (style === 'stars' && isStars(n)) return '★'.repeat(n) + '☆'.repeat(5 - n)
  const percent = style === 'percent' || style === 'ratio' || style === 'bar'
  // 換成百分比時去掉浮點數的誤差。
  let s = style === 'ratio' ? String(Number((n * 100).toFixed(8))) : v
  if (decimals !== undefined && Math.abs(n) < 1e15) s = Number(s).toFixed(decimals)
  const text = groupDigits(s)
  // 負號寫在幣別前面。
  return (text.startsWith('-') && prefix ? `-${prefix}${text.slice(1)}` : prefix + text) + (percent ? '%' : '') + (unit && /^[a-z]/i.test(unit) ? ` ${unit}` : unit)
}

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']
/** day 是 2026-12-28 這樣的日期。 */
export function dateText(day: string, { style }: Look = {}): string {
  const plain = day.replaceAll('-', '/')
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(day)
  if (!m) return plain
  if (style === 'roc' && Number(m[1]) > 1911) return `${Number(m[1]) - 1911}/${m[2]}/${m[3]}`
  return style === 'weekday' ? `${plain}（${WEEKDAYS[new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay()]}）` : plain
}
