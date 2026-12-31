import pg from 'pg'
import { formulaFields, sortBands, type FieldKind, type Formula } from '../../shared/types.ts'

/** 由前往後一步一步算。加減時空白當成 0，乘除時空白就沒有結果；全部空白就是空白。needAll 是有一格空白就不算，例如還沒數到的不能當成 0。 */
export function formulaSql(formula: Formula, kindOf: (name: string) => FieldKind, valueOf: (name: string) => string,
  /** 這些全部空白時，結果也是空白。 */
  blanks = formulaFields(formula).map(valueOf)): string {
  const column = (name: string) => (kindOf(name) === 'number' ? `${valueOf(name)}::numeric` : valueOf(name))
  let kind = kindOf(formula.first)
  const share = (value: string, percent?: string) => (percent === undefined ? value : `(${value} * (${percent})::numeric * 0.01)`)
  let sql = share(column(formula.first), formula.percent)
  for (const { op, field, number, percent, untilToday, unit } of formula.steps) {
    const today = untilToday === undefined ? undefined : kind === 'date' ? `(now() at time zone ${pg.escapeLiteral(untilToday)})::date` : 'now()'
    const value = today ? (field === undefined ? today : `coalesce(${column(field)}, ${today})`) : field === undefined ? `${Number(number) < 0 ? `(${number})` : number}::numeric` : share(column(field), percent)
    if (op === 'to') {
      const age = `age((${value})::timestamp, (${sql})::timestamp)`
      if (unit) sql = `(extract(year from ${age})${unit === 'month' ? ` * 12 + extract(month from ${age})` : ''})::numeric`
      else sql = kind === 'date' ? `(${value} - ${sql})::numeric` : `round(extract(epoch from (${value} - ${sql})) / 3600, 2)`
      kind = 'number'
    // 月底加幾個月時停在那個月的最後一天；沒有寫幾個月的算不出來，不能當成 0。
    } else if (kind === 'date' && unit) sql = `(${sql} ${op} make_interval(${unit}s => (${value})::int))::date`
    else if (kind === 'date') sql = `(${sql} ${op} coalesce(${value}, 0)::int)`
    else if (op === '*') sql = `(${sql} * ${value})`
    else if (op === '/') sql = `round(${sql} / nullif(${value}, 0), 6)`
    else sql = `(coalesce(${sql}, 0) ${op} coalesce(${value}, 0))`
  }
  if (formula.bands) {
    const word = (text = '') => (text.trim() ? `${pg.escapeLiteral(text.trim())}::text` : 'null::text')
    return `case when num_nulls(${formulaFields(formula).map(valueOf).join(', ')}) > 0 then null ${sortBands(formula.bands).map((b) => `when ${sql} >= (${b.from})::numeric then ${word(b.label)}`).join(' ')} else ${word(formula.below)} end`
  }
  if (formula.needAll) return `case when num_nulls(${formulaFields(formula).map(valueOf).join(', ')}) = 0 then ${kind === 'date' ? sql : `trim_scale(${sql})`} end`
  if (kind === 'date') return sql
  return `case when num_nonnulls(${blanks.join(', ')}) > 0 then trim_scale(${sql}) end`
}
