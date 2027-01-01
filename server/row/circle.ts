import { bomIn, circleIn, type Bom, type BomLine } from '../../shared/view/bom.ts'
import type { Table } from '../../shared/types.ts'
import { quote, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import type { Catalog } from '../table/catalog.ts'

// 一層連一層的資料不能繞一圈又用到自己，不然永遠展開不完。每一種寫入都經過 rows.ts、import.ts 或 trash.ts，所以在那裡檢查。

const MOST = 8
/** 「A」用到「B」，「B」又用到「A」。 */
export function circleText(names: string[]) {
  if (names.length < 2) return `「${names[0]}」用到自己`
  return `${(names.length > MOST ? [...names.slice(0, MOST - 1), '…', names.at(-1)!] : names).join(' → ')} → ${names[0]}，繞一圈又用到自己`
}

/** 每一筆的名稱；沒有名稱的寫編號。只有看得到的。 */
export async function partNames(db: Db, cat: Catalog, parts: Table, ids: string[]): Promise<Map<string, string>> {
  const pk = quote(parts.primaryKey!)
  const { rows } = await db.query<{ id: string; label: string | null }>(`select p.${pk}::text as id, p.${quote(parts.labelField ?? parts.primaryKey!)}::text as label from ${cat.ref(parts)} p where p.${pk} = any($1::text[]::${cat.field(parts, parts.primaryKey!).pgType}[])`, [ids])
  return new Map(rows.map((r) => [r.id, r.label || `#${r.id}`]))
}

/** 從 start 一路往下用到的每一筆用量，只走看得到的。 */
export const below = (cat: Catalog, { table, parts, parent, child }: Bom, start: string) => `with recursive reach(id) as (${start} union select e.${quote(child.name)} from reach r join ${cat.ref(table)} e on e.${quote(parent.name)} = r.id join ${cat.ref(parts)} p on p.${quote(parts.primaryKey!)} = e.${quote(child.name)})`

/** 剛寫好的這幾筆有沒有繞一圈。原本就繞著的不擋，才改得了別的。names 是這次寫了哪幾欄。 */
export async function checkCircle(tx: Db, cat: Catalog, table: Table, ids: string[], names: string[]) {
  const bom = ids.length ? bomIn(table, cat.tables) : null
  if (!bom || !names.some((n) => n === bom.parent.name || n === bom.child.name)) return
  const [ref, pk, up, down] = [cat.ref(table), quote(table.primaryKey!), quote(bom.parent.name), quote(bom.child.name)]
  // 兩個人同時各加一半時，後面的要等前面的存好再看，才看得到那一圈。
  await tx.query(`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [`tabloom bom ${ref}`])
  const { rows } = await tx.query<{ row: string; from: string; to: string; mine: boolean }>(
    `${below(cat, bom, `select e.${down} from ${ref} e where e.${pk}::text = any($1) and e.${up} is not null and e.${down} is not null`)}
     select e.${pk}::text as row, e.${up}::text as "from", e.${down}::text as "to", e.${pk}::text = any($1) as mine from ${ref} e where e.${down} is not null and e.${up} in (select id from reach)`, [ids])
  const mine = new Set(rows.filter((r) => r.mine).map((r) => r.row))
  const loop = circleIn(rows.map((r): BomLine => ({ row: r.row, from: r.from, to: r.to, qty: null, unit: null })), (l) => mine.has(l.row))
  if (!loop) return
  const called = await partNames(tx, cat, bom.parts, loop.map((l) => l.from))
  throw new UserError(`${circleText(loop.map((l) => called.get(l.from) ?? '看不到的料'))}，所以沒有存。請換一個，或先改掉其中一筆「${table.name}」。`, 409)
}
