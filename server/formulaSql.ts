import { formulaFields, type FieldKind, type Formula } from '../shared/types.ts'

/** 由前往後一步一步算。加減時空白當成 0，乘除時空白就沒有結果；全部空白就是空白。needAll 是有一格空白就不算，例如還沒數到的不能當成 0。 */
export function formulaSql(formula: Formula, kindOf: (name: string) => FieldKind, valueOf: (name: string) => string,
  /** 這些全部空白時，結果也是空白。 */
  blanks = formulaFields(formula).map(valueOf)): string {
  const column = (name: string) => (kindOf(name) === 'number' ? `${valueOf(name)}::numeric` : valueOf(name))
  let kind = kindOf(formula.first)
  let sql = column(formula.first)
  for (const { op, field, number } of formula.steps) {
    const value = field === undefined ? `${Number(number) < 0 ? `(${number})` : number}::numeric` : column(field)
    if (op === 'to') {
      sql = kind === 'date' ? `(${value} - ${sql})::numeric` : `round(extract(epoch from (${value} - ${sql})) / 3600, 2)`
      kind = 'number'
    } else if (kind === 'date') sql = `(${sql} ${op} coalesce(${value}, 0)::int)`
    else if (op === '*') sql = `(${sql} * ${value})`
    else if (op === '/') sql = `round(${sql} / nullif(${value}, 0), 6)`
    else sql = `(coalesce(${sql}, 0) ${op} coalesce(${value}, 0))`
  }
  if (formula.needAll) return `case when num_nulls(${formulaFields(formula).map(valueOf).join(', ')}) = 0 then ${kind === 'date' ? sql : `trim_scale(${sql})`} end`
  if (kind === 'date') return sql
  return `case when num_nonnulls(${blanks.join(', ')}) > 0 then trim_scale(${sql}) end`
}
