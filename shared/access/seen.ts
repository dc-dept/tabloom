import { formulaFields, type Field, type Table } from '../types.ts'

// 看得到的資料不是全部時，算出來的數字也只是一部分；要在數字旁邊說，不能讓人當成總數。

/** 這一欄的內容是不是只算了一部分：從只看得到一部分的表統計過來，或再用那個結果算出來的。 */
export function isPart(table: Table, field: Field, tables: readonly Table[], from: readonly string[] = []): boolean {
  const key = JSON.stringify([table.name, field.name])
  if (from.includes(key)) return false
  const of = (name: string | undefined) => tables.find((t) => t.name === name)
  const next = (t: Table | undefined, name: string | undefined) => { const f = t?.fields.find((x) => x.name === name); return !!t && !!f && isPart(t, f, tables, [...from, key]) }
  if (field.rollup) return !!of(field.rollup.table)?.limit || next(of(field.rollup.table), field.rollup.total?.field)
  if (field.lookup) return next(of(table.fields.find((f) => f.name === field.lookup!.link)?.linkTable), field.lookup.field)
  // 百分之幾、累計要看別筆才算得出來。
  if (field.formula) return (!!table.limit && (!!field.formula.running || field.formula.share !== undefined)) || formulaFields(field.formula).some((n) => next(table, n))
  return false
}

/** 只算了一部分的那幾欄。 */
export const partsOf = (table: Table, tables: readonly Table[]) => table.fields.filter((f) => isPart(table, f, tables))
