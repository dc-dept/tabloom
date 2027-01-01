import { bomsOf, sumBom, type Bom, type BomLine, type BomList, type BomTree } from '../../shared/view/bom.ts'
import type { Table } from '../../shared/types.ts'
import { quote, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { below, partNames } from '../row/circle.ts'
import { codeField, labelOf, likePattern, Params, valueExpr } from '../row/rows.ts'
import type { Catalog } from '../table/catalog.ts'

// 一層連一層的資料：從一筆往下展開到最底層，或反查它用在哪裡。網頁、問問看與 AI 都用這一份。
// 都用讀的人自己的連線，看不到的那一筆和它下面的不會出現。

/** 一次最多展開幾筆用量；再多就請他從下一層看，不能只給一部分又說是合計。 */
const MOST = 60_000

/** by 是寫用量的那張表；只有一張時不必說。 */
export function bomFor(cat: Catalog, parts: Table, by?: string): Bom {
  const all = bomsOf(cat.tables, parts.name), found = by === undefined ? all[0] : all.find((b) => b.table.name === by)
  if (found) return found
  throw new UserError(all.length ? `「${by}」沒有寫「${parts.name}」的組成，可以用的有：${all.map((b) => b.table.name).join('、')}。`
    : `「${parts.name}」不能一層一層展開。要有另一張表，用兩個欄位連到「${parts.name}」，一個叫「上層」、一個叫「下層」，再加上「用量」。`, 404)
}

/** 可以挑的：先列出最上面的成品，打字就從全部的料件找。 */
export async function bomList(db: Db, cat: Catalog, { table, parts, parent, child }: Bom, search: string, limit: number): Promise<BomList> {
  const params = new Params(), text = search.trim(), code = codeField(parts), pk = `p.${quote(parts.primaryKey!)}`, ref = cat.ref(table)
  const names = [labelOf(parts, 'p'), ...(code ? [`p.${quote(code.name)}`] : [])]
  const where = text ? (() => { const like = params.add(likePattern(text)); return names.map((n) => `${n} ilike ${like}`).join(' or ') })()
    : `exists (select from ${ref} e where e.${quote(parent.name)} = ${pk}) and not exists (select from ${ref} e where e.${quote(child.name)} = ${pk})`
  const { rows } = await db.query<{ id: string; label: string | null; code: string | null; total: string }>(
    `select ${pk}::text as id, ${names[0]} as label, ${names[1] ?? 'null::text'} as code, count(*) over () as total from ${cat.ref(parts)} p where ${where} order by ${names[0]} nulls last, ${pk} limit ${params.add(limit)}`, params.values)
  return { total: Number(rows[0]?.total ?? 0), rows: rows.map((r) => ({ id: r.id, label: r.label || `#${r.id}`, ...(r.code && { code: r.code }) })) }
}

/** 照名稱或料號找，空格與大小寫不計；都沒有時再看是不是 id。near 是名稱裡含有這段字的。 */
export async function partsNamed(db: Db, cat: Catalog, parts: Table, said: string) {
  const pk = `p.${quote(parts.primaryKey!)}::text`, code = codeField(parts), label = labelOf(parts, 'p'), at = code ? `p.${quote(code.name)}` : 'null'
  const plain = (sql: string) => `lower(regexp_replace(normalize(${sql}, NFKC), '\\s', '', 'g'))`, params = new Params()
  const word = params.add(said.normalize('NFKC').replace(/\s+/g, '').toLowerCase()), raw = params.add(said.trim()), like = params.add(likePattern(said.normalize('NFKC').replace(/\s+/g, '').toLowerCase()))
  const { rows } = await db.query<{ id: string; label: string | null; code: string | null; rank: number }>(
    `select * from (select ${pk} as id, ${label} as label, ${at}::text as code, case when ${plain(label)} = ${word} or ${code ? `${plain(at)} = ${word}` : 'false'} then 0 when ${pk} = ${raw} then 1 when ${plain(label)} like ${like} or ${code ? `${plain(at)} like ${like}` : 'false'} then 2 end as rank from ${cat.ref(parts)} p) x
      where rank is not null order by rank, label, id limit 30`, params.values)
  const of = (rank: number) => rows.filter((r) => r.rank === rank).map((r) => ({ id: r.id, label: r.label || `#${r.id}`, ...(r.code && { code: r.code }) }))
  const exact = of(0)
  const some = exact.length ? exact : of(1), near = of(2)
  if (some.length || near.length) return { exact: some, near }
  // 簡體字、多寫或少寫幾個字時，列出有一半以上的字相同的，只供確認。
  const letters = [...new Set(said.normalize('NFKC').replace(/\s+/g, '').toLowerCase())].slice(0, 30), like2 = new Params()
  if (letters.length < 2) return { exact: [], near: [] }
  const score = letters.map((c) => `(strpos(${plain(label)}, ${like2.add(c)}) > 0)::int`).join(' + ')
  const close = await db.query<{ id: string; label: string; code: string | null }>(`select id, label, code from (select ${pk} as id, ${label} as label, ${at}::text as code, ${score} as n from ${cat.ref(parts)} p) x where n * 2 >= ${letters.length} and label is not null order by n desc, label, id limit 10`, like2.values)
  return { exact: [], near: close.rows.map((r) => ({ id: r.id, label: r.label, ...(r.code && { code: r.code }) })) }
}

export async function bomTree(db: Db, cat: Catalog, bom: Bom, root: string, up: boolean): Promise<BomTree> {
  const { table, parts, unit } = bom, pk = quote(parts.primaryKey!), type = cat.field(parts, parts.primaryKey!).pgType
  // 反查就是把兩邊對調，其他都一樣。
  const way: Bom = up ? { ...bom, parent: bom.child, child: bom.parent } : bom, from = `e.${quote(way.parent.name)}`, to = `e.${quote(way.child.name)}`
  const of = (ids: string[]) => describe(db, cat, bom, ids)
  const [me] = await of([root])
  if (!me) throw new UserError('這一筆已經不在了，或是你沒有權限看。', 404)
  const { rows } = await db.query<BomLine>(
    `${below(cat, way, `select p.${pk} from ${cat.ref(parts)} p where p.${pk} = $1::${type}`)}
     select e.${quote(table.primaryKey!)}::text as row, ${from}::text as "from", ${to}::text as "to", (${valueExpr(cat, table, bom.qty, 'e')})::text as qty, ${unit?.on === 'line' ? `nullif(btrim(e.${quote(unit.field.name)}::text), '')` : 'null'} as unit
       from ${cat.ref(table)} e join reach r on r.id = ${from} join ${cat.ref(parts)} p on p.${pk} = ${to} order by e.${quote(table.primaryKey!)} limit ${MOST + 1}`, [root])
  const filled = bom.ignored.length && rows.length ? (await db.query<Record<string, boolean>>(`select ${bom.ignored.map((n, i) => `coalesce(bool_or(e.${quote(n)} <> 0), false) as "${i}"`).join(', ')} from ${cat.ref(table)} e where e.${quote(table.primaryKey!)} = any($1::text[]::${cat.field(table, table.primaryKey!).pgType}[])`, [rows.map((l) => l.row)])).rows[0]! : {}
  if (rows.length > MOST) throw new UserError(`「${me.label}」的結構超過 ${MOST.toLocaleString()} 筆，一次看不完。請改從它的下一層看。`, 409)
  // 反查時單位說的是被用的那一邊：起點的料有的寫公斤、有的寫公尺，就不能相加。
  const mine = up ? [...new Set(rows.flatMap((l) => (l.from === root && l.unit ? [l.unit] : [])))] : [], apart = mine.length > 1
  const { sums, loop } = sumBom(root, up ? rows.map((l) => ({ ...l, unit: null, ...(apart && { qty: null }) })) : rows), others = [...new Set(rows.map((l) => l.to))].filter((id) => id !== root)
  // 單位寫在用量那一筆時，同一個料都一樣才說。
  const units = new Map<string, string | null>()
  for (const l of up ? [] : rows) if (l.unit) units.set(l.to, units.has(l.to) && units.get(l.to) !== l.unit ? null : l.unit)
  const named = loop && await partNames(db, cat, parts, loop.map((l) => l.from))
  return {
    table: parts.name, by: table.name, up, root: { ...me, ...(mine.length === 1 && { unit: mine[0]! }) },
    parts: (await of(others)).map((p) => { const said = units.get(p.id); return { ...p, ...(said && { unit: said }), ...sums.get(p.id) ?? { total: null, level: 0, places: 0, end: false } } }),
    lines: rows, loop: loop && (up ? [loop[0]!, ...loop.slice(1).toReversed()] : loop).map((l) => ({ row: l.row, label: named!.get(l.from) ?? `#${l.from}` })),
    blank: rows.filter((l) => l.qty === null).length, ignored: bom.ignored.filter((_, i) => filled[i]), partial: !!(table.limit || parts.limit),
  }
}

/** 依編號讀出名稱、代號與單位，順序和 ids 相同。 */
async function describe(db: Db, cat: Catalog, { parts, unit }: Bom, ids: string[]) {
  const pk = `p.${quote(parts.primaryKey!)}`, code = codeField(parts)
  const { rows } = await db.query<{ id: string; label: string | null; code: string | null; unit: string | null }>(
    `select ${pk}::text as id, ${labelOf(parts, 'p')} as label, ${code ? `p.${quote(code.name)}` : 'null'}::text as code, ${unit?.on === 'part' ? `nullif(btrim(p.${quote(unit.field.name)}::text), '')` : 'null'} as unit
       from ${cat.ref(parts)} p where ${pk} = any($1::text[]::${cat.field(parts, parts.primaryKey!).pgType}[])`, [ids])
  const found = new Map(rows.map((r) => [r.id, { id: r.id, label: r.label || `#${r.id}`, ...(r.code && { code: r.code }), ...(r.unit && { unit: r.unit }) }]))
  return ids.flatMap((id) => found.get(id) ?? [])
}
