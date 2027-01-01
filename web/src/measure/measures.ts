import type { Change, MeasureItem } from '../../../shared/measure/api.ts'
import type { Condition, Piece, Recipe, Scope } from '../../../shared/measure/recipe.ts'
import { piecesIn } from '../../../shared/measure/recipe.ts'
import { spanOf } from '../../../shared/measure/say.ts'
import { canChartTotal, canLookUp, OPS, type Field, type Filter, type Table } from '../../../shared/types.ts'
import { clock, useApi } from '../api.ts'
import { opLabel } from '../ui/format.ts'
import { useShared } from '../ui/shared.ts'

/** 左邊的數字、問問看和這一頁用同一份清單；還沒讀到時是 undefined。 */
export const useMeasures = () => useShared(useApi(), 'measures', async (api) => [await api.measures()])[0]

export const TOTALS: Record<Piece['total'], string> = { count: '筆數', sum: '合計', avg: '平均', min: '最小', max: '最大', distinct: '有幾種' }
export const shortName = (email: string | null) => email?.split('@')[0] ?? ''

/** 算法用到的表都有的同名欄位，才能拿來分開看或加條件。 */
export function sharedFields(tables: Table[], recipe: Recipe): Field[] {
  const [first, ...rest] = piecesIn(recipe).map((p) => tables.find((t) => t.name === p.table)?.fields ?? [])
  return (first ?? []).filter((f) => canFilter(f) && rest.every((fields) => fields.some((x) => x.name === f.name && x.kind === f.kind)))
}
export const canFilter = (f: Field) => !f.primaryKey && f.kind !== 'masked' && f.kind in OPS
/** 條件寫著「連結欄位.對方的欄位」時，也要列得出那一欄。 */
export function filterFields(tables: Table[], table: Table, filters: Condition[]): Field[] {
  const far = [...new Set(filters.map((f) => f.field))].flatMap((name) => {
    if (table.fields.some((f) => f.name === name)) return []
    const link = table.fields.find((f) => f.linkTable && name.startsWith(`${f.name}.`)), to = tables.find((t) => t.name === link?.linkTable)
    const field = to?.fields.find((f) => f.name === name.slice(link!.name.length + 1))
    return field ? [{ ...field, name }] : []
  })
  return [...table.fields.filter(canFilter), ...far]
}
/** 連到的表裡的數字，例如「料件.單價」；連過去的那張表有的才列。 */
export const linkedNumbers = (tables: Table[], table: Table): Field[] => table.fields.filter((f) => f.kind === 'link' && f.linkTable && !f.lookup)
  .flatMap((link) => tables.find((t) => t.name === link.linkTable)?.fields.filter((f) => !f.primaryKey && canChartTotal(f) && canLookUp(f)).map((f) => ({ ...f, name: `${link.name}.${f.name}` })) ?? [])
export const toCondition = ({ field, op, value }: Filter): Condition => ({ field, op, ...(value !== undefined && value !== '' && { value }) })
export const conditionText = (tables: Table[], table: Table | undefined, f: Condition) => {
  const kind = table && filterFields(tables, table, [f]).find((x) => x.name === f.field)?.kind
  return `${f.field}${kind ? opLabel(f.op, kind) : ''}${f.value === undefined ? '' : `「${f.value}」`}`
}
export const scopeText = (tables: Table[], recipe: Recipe, { filters = [], ...s }: Scope) => [spanOf(s), ...filters.map((f) => conditionText(tables, tables.find((t) => t.name === recipe.first.table), f))].filter(Boolean).join('，') || '全部'

export const PERIODS = ['全部', '這個月', '上個月', '今年', '去年'] as const
export type Period = typeof PERIODS[number] | { from: string; until: string }
const first = (months: number, year = Number(clock().today.slice(0, 4)), month = Number(clock().today.slice(5, 7))) => new Date(Date.UTC(year, month - 1 + months, 1)).toISOString().slice(0, 10)
export function periodScope(p: Period): Scope {
  const year = Number(clock().today.slice(0, 4))
  return typeof p === 'object' ? p : p === '全部' ? {} : p === '上個月' ? { from: first(-1), until: first(0) } : p === '這個月' ? { from: first(0), until: first(1) } : p === '今年' ? { from: `${year}-01-01`, until: `${year + 1}-01-01` } : { from: `${year - 1}-01-01`, until: `${year}-01-01` }
}
/** 最近六個完整的月和這個月。 */
export const RECENT = (): Scope => ({ from: first(-6), until: first(1), by: { every: 'month' } })
/** 每一段都選了日期，才能只看某一段時間。 */
export const timed = (r: Recipe) => piecesIn(r).every((p) => p.date !== undefined)

const when = new Intl.DateTimeFormat('zh-TW', { month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
export const timeText = (at: string) => when.format(new Date(at))
/** 提出之後會怎麼樣。 */
export function changeText(c: Change, m: Pick<MeasureItem, 'owner' | 'helpers'>) {
  if (c.held === 'worse') return '時間到了，但有答案原本對、改了變錯，所以沒有自己換。'
  if (c.held === 'broken') return '時間到了，但照新的算不出來，所以沒有自己換。'
  if (c.needs === 'yes') return m.helpers.length ? `用到重要的表，要 ${m.helpers.map(shortName).join('、')} 或負責人按同意才會換。` : '要負責人按同意才會換。'
  return c.due ? `沒有人反對的話，${timeText(c.due)} 換成新的。換了也能改回。` : '負責人看到之後，三個工作天沒有人反對就換成新的。'
}
