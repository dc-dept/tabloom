import { formulaFields, type Field, type Table } from '../../shared/types.ts'
import type { Catalog } from './catalog.ts'
import { UserError } from '../errors.ts'

/** 統計與帶出來的內容可以一層接一層；太多層時每次打開都要一路查到底。 */
const MOST = 8

type Source = Pick<Field, 'formula' | 'lookup' | 'rollup'>

/** 這一欄直接用到哪些欄位。 */
function usedBy(cat: Catalog, table: Table, { formula, lookup, rollup }: Source) {
  const at = (t: Table | undefined, names: string[]) => names.flatMap((n) => { const field = t?.fields.find((f) => f.name === n); return field ? [{ table: t!, field }] : [] })
  const find = (name: string | null | undefined) => cat.tables.find((t) => t.name === name)
  return [
    ...(formula ? at(table, formulaFields(formula)) : []),
    ...(lookup ? at(find(table.fields.find((f) => f.name === lookup.link)?.linkTable), [lookup.field]) : []),
    ...(rollup ? at(find(rollup.table), [rollup.total?.field, rollup.during?.field, rollup.only?.field].filter((n) => n !== undefined)) : []),
  ]
}

/** 不能繞一圈又用到自己，也不能太多層。was 是正在修改的欄位，新增時是 null。 */
export function checkNoLoop(cat: Catalog, table: Table, was: Field | null, next: Source) {
  const walk = (t: Table, f: Source, depth: number) => {
    if (depth > MOST) throw new UserError(`這樣要一路查 ${MOST} 層以上，會很慢。請少接幾層。`, 409)
    for (const u of usedBy(cat, t, f)) {
      if (was && u.table.name === table.name && u.field.name === was.name) throw new UserError(`這樣會繞一圈又用到「${was.name}」自己，請換一個欄位。`, 409)
      walk(u.table, u.field, depth + (u.field.lookup || u.field.rollup ? 1 : 0))
    }
  }
  walk(table, next, 1)
}
