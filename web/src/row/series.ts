import type { Field, Row, Table } from '../../../shared/types.ts'
import { plusGap, type Gap } from './next.ts'

/** 多久一次；工作天跳過六日。 */
export type Every = (Gap & { /** 每月幾號；31 日遇到小月就是最後一天。 */ day?: number }) | 'weekday'
export interface Series {
  date: Field
  every: Every
  /** 最後一次是哪天。 */
  last: string
  /** 同一天有幾筆，例如早班與晚班。 */
  each: number
  /** 照順序輪流的欄位：接下來依序是誰。只有一種內容就是一直一樣。 */
  turns: { field: Field; order: string[] }[]
  /** 看不出順序的欄位，先留白。 */
  blank: Field[]
}

const DAY = 86_400_000
const time = (d: string) => new Date(`${d}T00:00:00Z`).getTime()
const weekday = (d: string) => new Date(time(d)).getUTCDay()

/** 從 from 往後的第 n 次。月底每個月都是月底，所以一律從頭算，不一次一次加。 */
export function after(from: string, every: Every, n: number): string {
  if (every !== 'weekday' && every.day) {
    const month = new Date(`${from.slice(0, 7)}-01T00:00:00Z`)
    month.setUTCMonth(month.getUTCMonth() + every.n * n + 1, 0)
    month.setUTCDate(Math.min(every.day, month.getUTCDate()))
    return month.toISOString().slice(0, 10)
  }
  if (every !== 'weekday') return plusGap(from, { n: every.n * n, unit: every.unit })
  let d = from
  for (let left = n; left > 0;) { d = plusGap(d, { n: 1, unit: 'day' }); if (weekday(d) % 6) left-- }
  return d
}

/** 每次隔多久；最近幾次都一樣才算數。 */
function everyOf(dates: string[]): Every | null {
  const recent = dates.slice(-8), gaps = recent.slice(1).map((d, i) => Math.round((time(d) - time(recent[i]!)) / DAY))
  if (gaps.length < 3) return null
  if (gaps.every((g) => g === gaps[0])) return { n: gaps[0]!, unit: 'day' }
  if (recent.slice(1).every((d, i) => after(recent[i]!, 'weekday', 1) === d)) return 'weekday'
  // 最後一次可能剛好是小月，所以記住原本是幾號，不從最後一次往後加。
  const day = Math.max(...recent.map((d) => Number(d.slice(8))))
  for (const n of [1, 2, 3, 4, 6, 12]) if (recent.every((d, i) => after(recent[0]!, { n, unit: 'month', day }, i) === d)) return { n, unit: 'month', ...(day > 28 && { day }) }
  return null
}

const DONE = /實際|完成|結案|結果|簽到|簽收|狀態|進度|備註|說明/
const text = (row: Row, f: Field) => { const v = row.values[f.name]; return v === null || v === undefined ? '' : (f.linkTable ? row.labels[f.name] ?? '' : String(v)) }

/** 接下來依序是誰。最近兩輪都照同一個順序就用它；常有人對調，所以大多照順序也算，每個位置用最近幾輪最常見的。 */
export function orderOf(values: string[]): string[] | null {
  const n = values.length, most = Math.min(60, Math.floor(n / 2))
  const order = (p: number, pick: (at: number) => string) => Array.from({ length: p }, (_, i) => pick(n - p + i))
  for (let p = 1; p <= most; p++) {
    const from = n - Math.min(n, Math.max(p * 2, 4))
    if (values.slice(from).every(Boolean) && values.slice(from + p).every((v, i) => v === values[from + i])) return order(p, (at) => values[at]!)
  }
  for (let p = 2; p <= most; p++) {
    const from = Math.max(0, n - p * 6), pairs = n - from - p
    if (pairs < 6 || values.slice(from + p).filter((v, i) => v && v === values[from + i]).length < pairs * 0.7) continue
    const usual = order(p, (at) => {
      const seen = new Map<string, number>()
      for (let k = at; k >= from; k -= p) if (values[k]) seen.set(values[k]!, (seen.get(values[k]!) ?? 0) + 1)
      return [...seen].reduce((best, x) => (x[1] > best[1] ? x : best), ['', 0])[0]
    })
    if (new Set(usual).size > 1 && usual.every(Boolean)) return usual
  }
  return null
}

/** 看得出「多久一次、誰接著誰」的表，例如值日、輪班；看不出來就是 null。 */
export function seriesOf(table: Table, all: Row[]): Series | null {
  if (!table.can.insert || !table.primaryKey) return null
  const date = table.fields.find((f) => f.kind === 'date' && !f.readonly && !/實際|完成|上次|建立|登記|收到|收件|發生|報修|申請|通報|來文|來電/.test(f.name))
  if (!date) return null
  const rows = all.filter((r) => typeof r.values[date.name] === 'string').map((r, i) => ({ r, i, d: String(r.values[date.name]) })).sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : Number(a.r.id) - Number(b.r.id) || a.i - b.i))
  const dates = [...new Set(rows.map((x) => x.d))], each = rows.length / dates.length
  if (rows.length < 4 || !Number.isInteger(each) || each > 10 || dates.some((d, i) => rows[i * each]!.d !== d)) return null
  const every = everyOf(dates)
  if (!every) return null
  const turns: Series['turns'] = [], blank: Field[] = []
  for (const f of table.fields) {
    if (f === date || f.readonly || f.primaryKey || !['select', 'person', 'text', 'link'].includes(f.kind)) continue
    const order = DONE.test(f.name) ? null : orderOf(rows.map((x) => text(x.r, f)))
    if (order) turns.push({ field: f, order })
    else blank.push(f)
  }
  // 至少有一欄是輪流的；每筆都一樣的只是同一件事。
  return turns.some((t) => t.order.length > 1) ? { date, every, last: dates.at(-1)!, each, turns, blank } : null
}
