import { familyOf, type FamilyPart } from '../../shared/view/family.ts'
import type { FamilyList, FamilyRows, Table } from '../../shared/types.ts'
import type { Catalog } from '../table/catalog.ts'
import { quote, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { labelOf, linksTo, listRows, Params, likePattern, type Viewer } from '../row/rows.ts'

// 互相關聯的表當成一組來看和改：選最上面那張表的一筆，下面每一層連到它的都列出來。
// 都用讀的人自己的連線，中間哪一筆看不到，它下面的就不會出現。

/** 一張表最多列幾筆；再多就到那張表去看。 */
const MOST = 100

/** part 這張表的一筆（alias）屬不屬於最上面的那一筆（id）。 */
function under(cat: Catalog, parts: FamilyPart[], part: FamilyPart, alias: string, id: string, depth = 0): string {
  return `(${part.links.map(({ field, to }) => {
    const parent = parts.find((p) => p.table.name === to)
    if (!parent) return linksTo(cat, part.table, field, alias, id)
    const up = `u${depth}`
    return `exists (select from ${cat.ref(parent.table)} ${up} where ${linksTo(cat, part.table, field, alias, `${up}.${quote(parent.table.primaryKey!)}`)} and ${under(cat, parts, parent, up, id, depth + 1)})`
  }).join(' or ')})`
}

/** 名稱裡有這段字的，或是它下面哪一張表有。 */
function named(cat: Catalog, parts: FamilyPart[], table: Table, alias: string, like: string, depth = 0): string {
  const below = parts.flatMap((p) => p.links.filter((l) => l.to === table.name).map(({ field }) => {
    const as = `d${depth}`, hit = named(cat, parts, p.table, as, like, depth + 1)
    return `${alias}.${quote(table.primaryKey!)} in (${field.via
      ? `select j.${quote(field.via.to)} from ${cat.ref(field.via.table)} j join ${cat.ref(p.table)} ${as} on ${as}.${quote(p.table.primaryKey!)} = j.${quote(field.via.from)} where ${hit}`
      : `select ${as}.${quote(field.name)} from ${cat.ref(p.table)} ${as} where ${hit}`})`
  }))
  return `(${[`${labelOf(table, alias)} ilike ${like}`, ...below].join(' or ')})`
}

const partsOf = (cat: Catalog, top: Table) => {
  if (!top.primaryKey) throw new UserError('這張表沒有編號，不能整組一起改。')
  return familyOf(cat.tables, top.name)
}

/** 左邊要挑的清單：每一筆的名稱，和下面每張表各有幾筆。 */
export async function familyList(db: Db, cat: Catalog, top: Table, search: string, limit: number): Promise<FamilyList> {
  const parts = partsOf(cat, top), params = new Params(), text = search.trim(), pk = `r.${quote(top.primaryKey!)}`
  const where = text ? named(cat, parts, top, 'r', params.add(likePattern(text))) : 'true'
  const { rows } = await db.query<{ id: string; label: string | null; total: string; counts: string[] }>(
    `select r.id::text as id, r.label, r.total, array[${parts.map((p) => `(select count(*) from ${cat.ref(p.table)} k where ${under(cat, parts, p, 'k', 'r.id')})`).join(', ')}]::text[] as counts
       from (select ${pk} as id, ${labelOf(top, 'r')} as label, count(*) over () as total from ${cat.ref(top)} r where ${where} order by ${labelOf(top, 'r')} nulls last, ${pk} limit ${params.add(limit)}) r
      order by r.label nulls last, r.id`, params.values)
  return { total: Number(rows[0]?.total ?? 0), rows: rows.map((r) => ({ id: r.id, label: r.label, counts: r.counts.map(Number) })) }
}

/** 其中一筆，和它下面每張表的內容；日期新的在前面。 */
export async function familyRows(db: Db, cat: Catalog, top: Table, id: string, viewer: Viewer): Promise<FamilyRows> {
  const parts = partsOf(cat, top), all = { match: 'all' as const, filters: [], sorts: [], search: '', limit: MOST, offset: 0 }
  const { rows: [row] } = await listRows(db, cat, top, { ...all, limit: 1, within: [{ field: top.primaryKey!, op: 'is', value: id }] }, viewer)
  if (!row) throw new UserError('這一筆已經不在了，或是你沒有權限看。', 404)
  const found: FamilyRows['parts'] = []
  for (const p of parts) {
    const day = p.table.fields.find((f) => f.kind === 'date' && !f.lookup && !f.rollup && !f.formula)
    const page = await listRows(db, cat, p.table, { ...all, sorts: day ? [{ field: day.name, desc: true }] : [], also: (params) => [under(cat, parts, p, 'r', `${params.add(id)}::${cat.field(top, top.primaryKey!).pgType}`)] }, viewer)
    found.push({ table: p.table.name, total: page.total, rows: page.rows })
  }
  return { row, parts: found }
}
