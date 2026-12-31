import type { Field, Table } from '../types.ts'

/** 整組裡的一張表：用哪幾欄連到上一層的哪一張。 */
export interface FamilyPart { table: Table; links: { field: Field; to: string }[] }

/** 從一張表往下，連到它的表、再連到那些表的，由近到遠；同一張表只算一次，用最近的那條路。 */
export function familyOf(tables: Table[], top: string): FamilyPart[] {
  const parts: FamilyPart[] = [], seen = new Set([top])
  // 攤開來填的明細已經顯示在主表裡，不另外列。
  const details = new Set(tables.flatMap((t) => t.fields.flatMap((f) => f.cell?.table ?? [])))
  const usable = tables.filter((t) => t.primaryKey && !t.archived && !details.has(t.name))
  for (let level = [top]; level.length;) {
    const next = usable.flatMap((table): FamilyPart[] => {
      const links = seen.has(table.name) ? [] : table.fields.filter((f) => f.linkTable && !f.lookup && level.includes(f.linkTable)).map((field) => ({ field, to: field.linkTable! }))
      return links.length ? [{ table, links }] : []
    })
    for (const p of next) seen.add(p.table.name)
    parts.push(...next)
    level = next.map((p) => p.table.name)
  }
  return parts
}

/** 這張表所在的那一組裡，可以當開頭的：有別的表連到它。帶得到最多張的排前面。 */
export function topsOf(tables: Table[], name: string): Table[] {
  const open = tables.filter((t) => t.primaryKey && !t.archived), group = new Set([name])
  for (const at of group) for (const t of open) for (const f of t.fields) {
    if (!f.linkTable || f.lookup) continue
    if (t.name === at && open.some((o) => o.name === f.linkTable)) group.add(f.linkTable)
    if (f.linkTable === at) group.add(t.name)
  }
  return open.filter((t) => group.has(t.name)).map((table) => ({ table, reach: familyOf(tables, table.name).length })).filter((t) => t.reach).sort((a, b) => b.reach - a.reach).map((t) => t.table)
}
