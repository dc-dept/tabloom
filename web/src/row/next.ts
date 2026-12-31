import type { CellValue, Field, Row, Table } from '../../../shared/types.ts'
import { display } from '../ui/format.ts'

/** 隔多久再做一次。 */
export interface Gap { n: number; unit: 'day' | 'month' }

const NEXT = /下次|下一次|下回|到期|有效期|續約|換證|next|expir/i
const LAST = /上次|前次|最近|last/i
const PERIOD = /週期|周期|頻率|間隔|多久/

/** 做完之後要往後排的日期、記下這次哪天做的欄位、寫著隔多久的欄位；沒有會重複的日期就是 null。by 是提醒看的日期，處理完要改的就是它。 */
export function repeating({ fields, can, primaryKey }: Table, by?: string | null): { next: Field; last?: Field; period?: Field } | null {
  if (!can.update || !primaryKey) return null
  const dates = fields.filter((f) => f.kind === 'date' && !f.readonly && !/實際|已|保固/.test(f.name))
  const next = dates.find((f) => NEXT.test(f.name))
  const watched = by ? fields.find((f) => f.name === by && f.kind === 'date' && !f.readonly) : undefined
  // 提醒看的不是會重複的那個日期時，只改它自己，不要動到別的日期。
  if (by && watched !== next) return watched ? { next: watched } : null
  return next ? { next, last: dates.find((f) => f !== next && LAST.test(f.name)), period: fields.find((f) => PERIOD.test(f.name)) } : null
}

/** 續約從原本的到期日接下去；保養與校驗從做好的那天算起。 */
export const fromOriginal = ({ next, last }: { next: Field; last?: Field }) => !last && /到期|有效期|續約|換證|expir/i.test(next.name)

/** 合約、證照這類到期就要續的，沒設提醒、也沒寫週期，一樣會排下一次。 */
export const renews = (table: Table, plan: { next: Field; last?: Field }) => fromOriginal(plan) && /合約|契約|租賃|租約|保險|證照|執照|憑證|授權|訂閱|網域|會員|續約|換證/.test([table.name, ...table.fields.map((f) => f.name)].join(' '))

/** 按鈕上的字；合約、證照是更新，不是做完。 */
export const doneText = (table: Table, by?: string | null) => {
  const plan = repeating(table, by)
  return plan && (fromOriginal(plan) ? '更新好了，排下一次' : '做好了，排下一次')
}

const utc = (d: string) => new Date(`${d}T00:00:00Z`)
const day = (d: Date) => d.toISOString().slice(0, 10)
export function plusGap(from: string, { n, unit }: Gap): string {
  const d = utc(from)
  if (unit === 'day') d.setUTCDate(d.getUTCDate() + n)
  else {
    const date = d.getUTCDate()
    d.setUTCDate(1)
    d.setUTCMonth(d.getUTCMonth() + n)
    // 1 月 31 日的一個月後是 2 月的最後一天，不是 3 月初。
    d.setUTCDate(Math.min(date, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()))
  }
  return day(d)
}

const DIGITS = '零一二三四五六七八九十'
const UNITS: [RegExp, Gap][] = [[/季/, { n: 3, unit: 'month' }], [/年/, { n: 12, unit: 'month' }], [/月/, { n: 1, unit: 'month' }], [/週|周|星期|禮拜/, { n: 7, unit: 'day' }], [/天|日/, { n: 1, unit: 'day' }]]
/** 讀懂「每季」「半年」「12 個月」「每兩年」；只有數字時從欄位名稱找單位，看不懂就是 null。 */
export function readGap(text: string, hint = ''): Gap | null {
  const t = text.trim()
  const written = UNITS.find(([r]) => r.test(t))?.[1]
  const unit = written ?? UNITS.find(([r]) => r.test(hint.replace(/週期|周期/, '')))?.[1]
  if (!unit) return null
  if (/半年/.test(t)) return { n: 6, unit: 'month' }
  const said = t.match(/\d+(\.\d+)?/)?.[0], word = t.match(/[兩一二三四五六七八九十]/)?.[0]
  if (!said && !written) return null
  const n = (said ? Number(said) : word === '兩' ? 2 : word ? DIGITS.indexOf(word) : 1) * unit.n
  return Number.isInteger(n) && n > 0 && n <= 3660 && !/[十][一二三四五六七八九]|[二三四五六七八九]十/.test(t) ? { n, unit: unit.unit } : null
}

/** 這一筆自己寫著、或從上次與下次看得出來的間隔。 */
export function gapOf(row: Row, { next, last, period }: { next: Field; last?: Field; period?: Field }): Gap | null {
  if (period && row.values[period.name] !== null) {
    const gap = readGap(display(period, row), period.name)
    if (gap) return gap
  }
  const from = last && row.values[last.name], to = row.values[next.name]
  if (typeof from !== 'string' || typeof to !== 'string') return null
  const days = Math.round((utc(to).getTime() - utc(from).getTime()) / 86_400_000)
  // 差一兩天多半是避開假日，當成整個月。
  const months = Math.round(days / 30.44)
  if (months >= 1 && Math.abs(utc(plusGap(from, { n: months, unit: 'month' })).getTime() - utc(to).getTime()) <= 3 * 86_400_000) return { n: months, unit: 'month' }
  return days > 0 ? { n: days, unit: 'day' } : null
}

export const gapText = ({ n, unit }: Gap) => (unit === 'day' ? (n % 7 ? `${n} 天` : `${n / 7} 週`) : n === 6 ? '半年' : n % 12 ? `${n} 個月` : `${n / 12} 年`)

/** 排好的下一次；選到的日期沒有往後時也照樣算，由畫面提醒。 */
export function nextDate(old: CellValue | undefined, done: string, gap: Gap, original: boolean): string {
  return plusGap(original && typeof old === 'string' ? old : done, gap)
}
