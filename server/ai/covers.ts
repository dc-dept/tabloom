import type { Table } from '../../shared/types.ts'
import { shift } from '../ask/askWords.ts'
import { groupTotals } from '../row/rows.ts'
import type { DataQuery, Reader } from './data.ts'

// 問的那段時間，這張表有沒有記。沒有記的月份加起來也是一個數字，光看數字看不出少了什麼，所以由程式說出來。

/** 從哪天起、到哪天以前（不含）；沒有寫的是 undefined。 */
export interface Span { from?: string; until?: string }
export interface Gaps { cautions: string[]; /** 問的那段時間整張表一筆都沒有，所以是沒有紀錄，不是 0。 */ none: boolean }
const NO_GAPS: Gaps = { cautions: [], none: false }

/** 公司這裡的今天；伺服器可能用世界標準時間。 */
export const todayHere = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' })

const next = (month: string) => { const [y, m] = month.split('-').map(Number) as [number, number]; return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}` }
const monthsIn = (from: string, to: string) => { const all: string[] = []; for (let m = from; m <= to && all.length < 1200; m = next(m)) all.push(m); return all }
/** 連在一起的寫成一段。 */
function spoken(months: string[]) {
  const runs: [string, string][] = []
  for (const m of months) { const last = runs.at(-1); if (last && next(last[1]) === m) last[1] = m; else runs.push([m, m]) }
  const say = (m: string) => `${m.slice(0, 4)} 年 ${Number(m.slice(5))} 月`
  return runs.map(([a, b]) => (a === b ? say(a) : `${say(a)}到 ${a.slice(0, 4) === b.slice(0, 4) ? `${Number(b.slice(5))} 月` : say(b)}`)).join('、')
}

/** 本來就久久才一筆的表（課程、合約），哪個月沒有很平常，不提。 */
const REGULAR = { months: 3, each: 2, filled: 0.5 }
/** 最新一筆離問的最後一天這麼久，而且占了問的期間這麼多，才說紀錄停在哪一天。 */
const STOPPED = { days: 7, share: 0.1 }
const daysFrom = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000)
export async function gapsIn({ db, cat }: Reader, table: Table, field: string, { from, until }: Span): Promise<Gaps> {
  const { groups } = await groupTotals(db, cat, table, { match: 'all', filters: [], search: '', sorts: [], by: field, every: 'month', totals: [{ field, op: 'min' }, { field, op: 'max' }], limit: 1200, offset: 0 })
  const dated = groups.filter((g) => g.key !== null), rows = dated.reduce((n, g) => n + g.count, 0)
  if (dated.length < REGULAR.months || rows / dated.length < REGULAR.each) return NO_GAPS
  const has = new Set(dated.map((g) => g.key!.slice(0, 7))), [first, last] = [dated[0]!.key!.slice(0, 7), dated.at(-1)!.key!.slice(0, 7)]
  if (has.size / monthsIn(first, last).length < REGULAR.filled) return NO_GAPS
  const now = todayHere().slice(0, 7)
  const start = from?.slice(0, 7) ?? first, asked = until ? shift(until, -1).slice(0, 7) : now > last ? now : last
  const end = asked > now && asked > last ? (now > last ? now : last) : asked
  const months = monthsIn(start, end), none = months.length > 0 && !months.some((m) => has.has(m))
  // 這個月才剛開始，還沒有很平常；只問這個月時才說。
  const missing = months.filter((m) => !has.has(m) && (none || m !== now))
  const before = missing.filter((m) => m < first), between = missing.filter((m) => m > first && m < last), after = missing.filter((m) => m > last)
  const day = (g: typeof dated[number], i: number) => String(g.cells[i]).slice(0, 10)
  // 問最近這一段（最近 30 天、這個月），紀錄卻在幾天前就停了：還沒記的那幾天也是問的範圍。問一整年時差幾天沒有影響，不提。
  const newest = day(dated.at(-1)!, 1), through = until && shift(until, -1) < todayHere() ? shift(until, -1) : todayHere(), quiet = daysFrom(newest, through)
  // 整段都在最新一筆之後（例如上週），就是沒有紀錄；才差幾天的不算，可能真的沒有。
  const idle = !none && !!from && from > newest && from <= through && quiet >= STOPPED.days
  const stops = from && !after.length && !none && quiet >= STOPPED.days && (idle || newest >= from && quiet / (daysFrom(from, through) + 1) >= STOPPED.share) ? [`${table.limit ? '看得到的' : ''}「${field}」最新一筆是 ${newest}，之後到 ${through} 沒有紀錄，可能是還沒有記${table.limit ? '，也可能是沒有開放' : ''}`] : []
  // 只看得到一部分時，沒有的可能是別人的，不能說成沒有記。
  const cautions = table.limit ? missing.length ? [`看得到的範圍裡，「${field}」在 ${spoken(missing)}沒有紀錄；可能是沒有記，也可能是沒有開放，不能當成 0`, ...stops] : stops : [
    ...(before.length ? [`「${field}」從 ${day(dated[0]!, 0)} 才開始有紀錄，更早的沒有記，不是 0`] : []),
    ...(between.length ? [`${spoken(between)}${between.length > 1 ? '都' : '整個月都'}沒有紀錄，可能是沒有記，不能當成 0`] : []),
    ...(after.length ? [`「${field}」的紀錄只到 ${day(dated.at(-1)!, 1)}，之後還沒有，不是 0`] : []),
    ...stops,
  ]
  return { cautions, none: none || idle }
}

/** 條件裡問的是哪個日期欄位的哪一段時間；別張表帶來的日期、符合任何一個的條件不看。 */
export function spanAsked(table: Table, { filters = [], match, groupBy }: DataQuery): { field: string; span: Span } | null {
  const own = (name: string) => table.fields.some((f) => f.name === name && (f.kind === 'date' || f.kind === 'datetime') && !f.lookup && !f.temporary)
  const used = match === 'any' ? [] : filters.filter((f) => own(f.field) && typeof f.value === 'string' && /^\d{4}-\d\d-\d\d/.test(f.value) && ['is', 'gt', 'gte', 'lt', 'lte'].includes(f.op))
  const field = used[0]?.field ?? (groupBy && own(groupBy.field) ? groupBy.field : undefined)
  if (!field) return null
  const span: Span = {}
  for (const f of used.filter((x) => x.field === field)) {
    const day = String(f.value).slice(0, 10)
    if (['is', 'gt', 'gte'].includes(f.op) && (!span.from || day > span.from)) span.from = day
    const end = f.op === 'lt' ? day : ['is', 'lte'].includes(f.op) ? shift(day, 1) : null
    if (end && (!span.until || end < span.until)) span.until = end
  }
  return { field, span }
}
export const gapsFor = async (reader: Reader, table: Table, q: DataQuery): Promise<Gaps> => { const asked = spanAsked(table, q); return asked ? gapsIn(reader, table, asked.field, asked.span) : NO_GAPS }

/** 問的是今年，卻沒有照日期查：數字是全部的加起來，要說出那張表從什麼時候才有。 */
const THIS_YEAR = /今年|全年|整年|一整年|年度/
export async function gapsThisYear(reader: Reader, table: Table, question: string): Promise<Gaps> {
  const date = THIS_YEAR.test(question) && table.fields.find((f) => f.kind === 'date' && !f.lookup && !f.formula)
  return date ? gapsIn(reader, table, date.name, { from: `${todayHere().slice(0, 4)}-01-01` }) : NO_GAPS
}
