import type { CompareRequest } from '../../shared/row/api.ts'
export type { CompareRequest }
import { KEY_NAME, normalizeCell } from '../../shared/import/csv.ts'
import { fitness, looksHeaded, matchFields, sameName, similarFinder } from '../../shared/import/match.ts'
import { isBorrowed, type CellValue, type CompareResult, type CompareRow, type Field, type MatchResult, type Row, type Table } from '../../shared/types.ts'
import type { Catalog } from '../table/catalog.ts'
import { quote, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { convert, findNamed, findNewNames, isText, sameKey, SIMILAR_LIMIT } from '../import/import.ts'
import { codesOf, getRows, isCode, textExpr } from './rows.ts'
import type pg from 'pg'

/** 只讀看得到的欄位；有看不到的時，資料庫不接受 *。 */
const stored = (table: Table) => table.fields.filter((f) => !isBorrowed(f) && !f.via && !f.cell).map((f) => quote(f.name)).join(', ') || 'null'

/** 猜測適合哪張表時，每張表看最新的幾筆就夠。 */
const SAMPLE = 5000
/** 看內容的樣子，幾十筆就夠。 */
const LOOK = 40
const MATCHES = 5

const fold = (s: string) => s.trim().toLowerCase()

/** 貼上的內容適合放進哪張表。headed 是使用者說第一列是不是欄位名稱。 */
export async function matchTables(db: Db, cat: Catalog, rows: string[][], headed?: boolean): Promise<MatchResult> {
  const width = rows[0]?.length ?? 0
  if (!width || rows.some((r) => r.length !== width)) throw new UserError('每一列的欄數必須相同。')
  // 檔案寫 2026/1/5、1,200，表格裡是 2026-01-05、1200：兩種寫法都找。
  const values = [...new Set([...new Set(rows.flat().map(fold).filter(Boolean))].flatMap((v) => [v, ...(/\d/.test(v) ? [normalizeCell(v, 'date'), normalizeCell(v, 'number')].flatMap((x) => (x ? [fold(x)] : [])) : [])]))]

  const found = new Map<string, Map<string, Set<string>>>()
  for (const table of cat.tables) {
    if (table.archived) continue
    const fields = table.fields.filter((f) => !isBorrowed(f) && !['checkbox', 'longtext', 'other', 'multi', 'links', 'image', 'file'].includes(f.kind))
    if (!fields.length) continue
    const { rows: hits } = await db.query<{ n: number; v: string }>(
      `select distinct u.n, u.v from (select ${stored(table)} from ${cat.ref(table)} ${table.primaryKey ? `order by ${quote(table.primaryKey)} desc` : ''} limit ${SAMPLE}) r
        cross join lateral (values ${fields.map((f, n) => `(${n}, lower(btrim(${textExpr(cat, table, f)})))`).join(', ')}) u(n, v) where u.v = any($1::text[])`, [values])
    const byField = new Map<string, Set<string>>(fields.map((f) => [f.name, new Set()]))
    for (const h of hits) byField.get(fields[h.n]!.name)!.add(h.v)
    found.set(table.name, byField)
  }

  const known = (cell: string) => [...found.values()].some((t) => [...t.values()].some((s) => s.has(fold(cell))))
  const hasHead = headed ?? looksHeaded(rows, cat.tables, rows[0]!.some((c) => c && known(c)))
  const head = hasHead ? rows[0]! : null
  const body = hasHead ? rows.slice(1) : rows
  const columns = Array.from({ length: width }, (_, i) => body.map((r) => r[i]!))
  const folded = columns.map((c) => c.filter(Boolean).map(fold))

  /** 每個欄位現在的內容長什麼樣子，用來分辨手機、編號和名字。 */
  const samples = new Map<string, Map<string, string[]>>()
  for (const table of cat.tables.filter((t) => t.primaryKey && !t.archived)) {
    const fields = table.fields.filter((f) => !isBorrowed(f) && !['longtext', 'other', 'multi', 'links', 'image', 'file'].includes(f.kind))
    if (!fields.length) continue
    const { rows: some } = await db.query<Record<string, string | null>>(
      `select ${fields.map((f, n) => `left(${textExpr(cat, table, f)}, 60) as "${n}"`).join(', ')} from (select ${stored(table)} from ${cat.ref(table)} order by ${quote(table.primaryKey!)} desc limit ${LOOK}) r`)
    samples.set(table.name, new Map(fields.map((f, n) => [f.name, some.flatMap((r) => r[n] ?? [])])))
  }

  const tables = cat.tables.filter((t) => t.primaryKey && !t.archived).map((table) => {
    const seen = (i: number, field: string) => {
      const set = found.get(table.name)?.get(field)
      return set?.size && folded[i]!.length ? folded[i]!.filter((v) => set.has(v)).length / folded[i]!.length : 0
    }
    const map = matchFields(head, columns, { table, seen, samples: (field) => samples.get(table.name)?.get(field) ?? [] })
    const label = map.indexOf(table.labelField)
    const n = table.labelField && label >= 0 ? folded[label]!.filter((v) => found.get(table.name)?.get(table.labelField!)?.has(v)).length : 0
    // 同一個客戶出現好幾次，貼的就是往來紀錄，不是客戶名單。
    const named = label >= 0 ? folded[label]! : []
    // 有一欄每筆都不同、又大多在表裡（例如財產編號），名稱重複只是同一種東西有好幾件。
    const coded = map.some((f, i) => f && i !== label && folded[i]!.length > 1 && new Set(folded[i]).size === folded[i]!.length && seen(i, f) >= 0.5)
    const repeats = !coded && named.length > 3 && new Set(named).size < named.length * 0.7
    // 好幾欄裡只有名稱對得上，同一個人又出現好幾次：是另一種紀錄（工時、領用），放進名單會少掉重複的那幾筆。
    const another = !!head && !coded && width >= 4 && label >= 0 && map.filter(Boolean).length === 1 && new Set(named).size < named.length
    // 一筆都沒見過，欄位名稱又大多不同，只是剛好長得像。
    const stranger = !!head && !n && head.filter((h, i) => map[i] && sameName(h, map[i]!, table) === 3).length < width / 2
    // 只貼了編號和一個新的數字（盤點、抄表），編號大多在表裡，就是要更新這張表。
    const codes = coded ? Math.max(...map.map((f, i) => (f && i !== label && new Set(folded[i]).size === folded[i]!.length ? Math.round(seen(i, f) * folded[i]!.length) : 0))) : 0
    const known = codes >= 3 && codes >= body.length * 0.7 && map.filter(Boolean).length * 2 >= width ? Math.max(n, codes) : n
    // 表格裡的名稱自己就一再出現（分組、類別），名稱在裡面不代表那一筆在裡面：整筆的每一格都找得到才算。
    const now = label >= 0 ? (samples.get(table.name)?.get(table.labelField!) ?? []).map(fold).filter(Boolean) : []
    const vague = now.length > 3 && new Set(now).size < now.length * 0.7
    // 或是有一欄每筆都不同的文字（料號、單號）；數量和日期剛好一樣不算。
    const codeAt = vague ? map.flatMap((f, i) => (f && i !== label && table.fields.find((x) => x.name === f)?.kind === 'text' && folded[i]!.length === body.length && body.length > 1 && new Set(folded[i]).size === body.length ? [i] : [])) : []
    const inside = vague ? body.filter((r) => r.some(Boolean) && map.every((f, i) => {
      const field = f && r[i] ? table.fields.find((x) => x.name === f) : undefined, set = field && field.kind !== 'datetime' && found.get(table.name)?.get(field.name)
      return !field || !set || set.has(fold(r[i]!)) || (field.kind === 'number' || field.kind === 'date') && set.has(fold(normalizeCell(r[i]!, field.kind) ?? ''))
    })).length : 0
    // 別的系統匯出的常常只有編號：哪一欄打的是這張表的編號，建立新表時就能接起來。
    const typed = columns.flatMap((_, at) => {
      // 數量 1、2、3 會剛好和編號一樣，只有數字時要欄位名稱也像編號才算。
      if (!isCode(head?.[at] ?? '') && folded[at]!.every((v) => /^[1-9]\d*$|^0$/.test(v))) return []
      const [best] = codesOf(table).map((field) => ({ at, field, known: Math.round(seen(at, field) * folded[at]!.length) })).sort((a, b) => b.known - a.known)
      return best?.known ? [best] : []
    })
    return { table: table.name, map, codes: typed, known: vague ? Math.max(inside, ...codeAt.map((i) => folded[i]!.filter((v) => found.get(table.name)!.get(map[i]!)?.has(v)).length)) : known, score: fitness(map, known, Math.max(1, body.length), table) * (repeats || another ? 0.5 : stranger ? 0.8 : 1) }
  }).sort((a, b) => b.score - a.score)
  return { headed: hasHead, tables }
}

/** 哪些欄位可以判斷是不是同一筆：先用資料庫的規則，再用幾乎每筆都不同的名稱。 */
async function guessKey(tx: Db, cat: Catalog, table: Table, fields: Field[]): Promise<string[]> {
  const rule = table.rules.find((r) => r.kind === 'unique' && r.fields.every((n) => fields.some((f) => f.name === n)))
  if (rule?.kind === 'unique') return rule.fields
  // 編號與 Email 最能代表一筆資料，其次是名稱。
  const rank = (f: Field) => (KEY_NAME.test(f.name) ? 0 : f.name === table.labelField ? 1 : 2)
  const texts = fields.filter((f) => f.kind === 'text').sort((a, b) => rank(a) - rank(b))
  for (const f of texts) {
    const { rows: [r] } = await tx.query<{ n: number; d: number }>(
      `select count(v)::int as n, count(distinct v)::int as d from (select nullif(lower(btrim(${quote(f.name)})), '') as v from ${cat.ref(table)} limit ${SIMILAR_LIMIT}) x`)
    // 編號偶爾有兩筆一樣，或只貼了這一欄時，也用它判斷；重複的那幾筆再讓人挑。
    if (r!.n ? r!.d >= r!.n * (KEY_NAME.test(f.name) || fields.length === 1 ? 0.5 : 0.9) : f.name === table.labelField) return [f.name]
  }
  return []
}

/** 換成和讀取資料時一樣的寫法，才能直接比較，例如 2026/1/5 和 2026-01-05。 */
async function canonical(tx: Db, f: Field, values: (string | null)[]): Promise<CellValue[]> {
  if (!['number', 'date', 'datetime', 'checkbox'].includes(f.kind)) return values
  const v = `u.v::${f.pgType}`
  const { rows } = await tx.query<{ v: CellValue }>(
    `select ${f.kind === 'datetime' ? `to_json(${v}) #>> '{}'` : v} as v from unnest($1::text[]) with ordinality u(v, i) order by i`, [values])
  return rows.map((r) => r.v)
}

/** 每一筆和表格裡的哪一筆相同或很像。只讀取，不修改。 */
export async function compareRows(tx: pg.PoolClient, cat: Catalog, table: Table, req: CompareRequest): Promise<CompareResult> {
  if (new Set(req.fields).size !== req.fields.length) throw new UserError('同一個欄位只能對應一次。')
  if (!req.fields.length || req.rows.some((r) => r.length !== req.fields.length)) throw new UserError('貼上的內容和欄位對不起來。')
  const fields = req.fields.map((n) => cat.field(table, n))
  const key = req.key?.filter((n) => fields.some((f) => f.name === n && !f.via && !f.cell)) ?? await guessKey(tx, cat, table, fields)
  const at = key.map((n) => req.fields.indexOf(n))

  const raw: (string | null | undefined)[][] = []
  const values: CellValue[][] = []
  for (const [c, f] of fields.entries()) {
    const column = await convert(tx, cat, f, req.rows.map((r) => r[c]!))
    raw.push(column)
    values.push(await canonical(tx, f, column.map((v) => v ?? null)))
  }
  const { list, fresh } = await findNewNames(tx, cat, fields, fields.map((_, c) => req.rows.map((r) => r[c]!)))
  const newNames = list.map(({ all: _, ...n }) => n)
  const rows: CompareRow[] = req.rows.map((_, i) => ({
    values: values.map((v) => v[i]!), bad: raw.flatMap((v, c) => (v[i] === undefined ? [c] : [])), fresh: fresh.flatMap((set, c) => (set.has(i) ? [c] : [])), exact: true, matches: [], repeats: null,
  }))
  if (!at.length) return { key, rows, newNames, exactOnly: false }

  // 判斷的欄位有空白或看不懂的內容，就無從比對。
  const usable = rows.flatMap((_, i) => (at.every((c) => (raw[c]![i] ?? '').trim() !== '') ? [i] : []))
  const { rows: hits } = await tx.query<{ i: number; id: string }>(
    `select x.i, x.id from (
       select u.i::int as i, r.${quote(table.primaryKey!)}::text as id, row_number() over (partition by u.i order by r.${quote(table.primaryKey!)}) as n
         from unnest(${at.map((_, k) => `$${k + 1}::text[]`).join(', ')}, $${at.length + 1}::int[]) as u(${at.map((_, k) => `k${k}`).join(', ')}, i)
         join ${cat.ref(table)} r on ${at.map((c, k) => sameKey(fields[c]!, `r.${quote(key[k]!)}`, `u.k${k}`)).join(' and ')}
     ) x where x.n <= ${MATCHES} order by x.i, x.n`,
    [...at.map((c) => usable.map((i) => raw[c]![i])), usable])
  const ids = new Map<number, string[]>()
  for (const h of hits) ids.set(h.i, [...ids.get(h.i) ?? [], h.id])

  const first = new Map<string, number>()
  for (const i of usable) {
    const k = JSON.stringify(at.map((c) => (isText(fields[c]!) ? fold(String(values[c]![i])) : values[c]![i])))
    if (first.has(k)) rows[i]!.repeats = first.get(k)!
    else first.set(k, i)
  }

  let exactOnly = false
  const alone = usable.filter((i) => !ids.has(i) && rows[i]!.repeats === null)
  if (at.length === 1 && fields[at[0]!]!.kind === 'text' && alone.length) {
    const { rows: existing } = await tx.query<{ item: string; text: string }>(
      `select ${quote(table.primaryKey!)}::text as item, ${quote(key[0]!)} as text from ${cat.ref(table)} where ${quote(key[0]!)} <> '' limit ${SIMILAR_LIMIT + 1}`)
    exactOnly = existing.length > SIMILAR_LIMIT
    if (!exactOnly) {
      const similar = similarFinder(existing)
      for (const i of alone) {
        const like = similar(String(raw[at[0]!]![i])).slice(0, MATCHES)
        if (like.length) { ids.set(i, like); rows[i]!.exact = false }
      }
    }
  }

  // 用 Email 或編號對不到，表裡卻有同名的，也要問；直接新增會變成兩個王小明。
  // 名單裡難免有人同名，所以姓名不必幾乎都不同；紀錄裡同一個人出現很多次，才不問。
  const person = req.fields.findIndex((n) => /^(姓名|名字|員工|同仁)$/.test(n)), own = req.fields.indexOf(table.labelField ?? ''), label = own >= 0 ? own : person
  if (label >= 0 && !at.includes(label)) {
    const left = rows.flatMap((r, i) => (!ids.has(i) && r.repeats === null ? [{ at: i, text: raw[label]![i] ?? '' }] : []))
    for (const { at: i, ids: list } of await findNamed(tx, cat, table, left, [...ids.values()].flat(), MATCHES, req.fields[label], label === person ? 0.7 : 0.9)) {
      ids.set(i, list)
      Object.assign(rows[i]!, { exact: false, named: true })
    }
  }

  const loaded = new Map((await getRows(tx, cat, table, [...new Set([...ids.values()].flat())])).map((r) => [r.id, r]))
  for (const [i, list] of ids) rows[i]!.matches = list.flatMap((id): Row[] => { const r = loaded.get(id); return r ? [r] : [] })
  return { key, rows, newNames, exactOnly }
}
