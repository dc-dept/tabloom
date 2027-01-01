// 資料離開 tabloom 之後誰看得到：每一筆、每一欄附上名單，其他系統照名單給人看。
// 名單一律問資料庫現在真正的權限（欄位的授權與資料列規則），不照設定推算；分不清楚的一律當成看不到，只會少、不會多。
import { createHash } from 'node:crypto'
import { formulaFields, type Field, type Table } from '../../shared/types.ts'
import { CELLS_PREFIX, type Catalog } from '../table/catalog.ts'
import { quote, type Db } from '../db.ts'
import { isPgError, UserError } from '../errors.ts'

export interface Person { issuer: string; sub: string }
/** 一個資料庫帳號與現在用它的人；群組的人共用一個。user 是其中一位，用來開他的連線。
 * 群組設了每個人只看自己的時，一個人一份，另外有一份 people 是空的代表整個群組：只有每一筆都看得到的表才算它，「全公司」也只寫在那一份。 */
export interface Readership {
  role: string; user: string; people: Person[]
  /** 分享給「全公司」的那一個帳號。 */
  everyone: boolean
  /** 可能還有認不出來的人：跟著部門、之後才登入的，或還沒用公司帳號登入過的。 */
  open: boolean
}
/** 分享給全公司時，名單能不能寫「全公司」：known 是 tabloom 認得的每一個公司帳號（停用的也算），vague 是有人不該看到、卻說不出他的編號。 */
export interface Company { known: Person[]; vague: boolean }

/** 要看得到這一欄，別張表（或這張表）的哪些欄位要讀得到；whole 是還要看得到每一筆，不然他看到的會和給出去的不同。 */
interface Need { table: string; columns: string[]; whole: boolean }
/** 這個帳號在一張表：讀得到哪些欄位（null 是全部）、是不是只看得到某幾筆。 */
interface Fact { role: string; table: string; columns: string[] | null; rules: { name: string; says: string }[] }

/** 有 everyone 時，用公司帳號登入的人除了 except 都看得到；people 仍然是現在已經認得的人。 */
export interface Lists { [id: string]: { people: Person[]; everyone?: true; except?: Person[] } }
export interface TableAccess { name: string; /** 看得到每一筆的是哪一份名單。 */ whole: string; /** 每一欄各是哪一份。 */ fields: Record<string, string> }

/** 內容從哪裡來，就要看得到哪裡。認不出來的回傳 null，當成沒有人看得到。 */
function needsOf(cat: Catalog, table: Table, f: Field, asked = new Set<string>()): Need[] | null {
  const key = JSON.stringify([table.name, f.name])
  if (asked.has(key)) return []
  asked.add(key)
  const own = (columns: string[], whole = false): Need => ({ table: table.name, columns, whole })
  /** 另一欄（可能在別張表）也要看得到。 */
  const also = (name: string, field: string) => { const t = cat.tables.find((x) => x.name === name), at = t?.fields.find((x) => x.name === field); return t && at ? needsOf(cat, t, at, asked) : null }
  const all = (parts: (Need[] | null)[]) => (parts.includes(null) ? null : parts.flatMap((p) => p!))
  const target = (name: string) => cat.tables.find((t) => t.name === name)
  if (f.days) return all([f.days.from, f.days.to].map((p) => ('field' in p ? also(table.name, p.field) : [])))
  // 累計與分攤會用到每一筆，所以只看得到幾筆的人算出來不一樣。
  if (f.live) return f.formula ? all([[own([], true)], ...formulaFields(f.formula).map((n) => also(table.name, n)), ...(f.formula.share !== undefined ? [also(table.name, f.formula.share)] : [])]) : null
  if (f.rollup) {
    const { table: from, link, total, during, only } = f.rollup, by = target(from)?.fields.find((x) => x.name === link)
    // 連結只用來對到這一筆，不會說出對方是誰，所以不必看得到連過去的每一筆。
    return all([by ? [{ table: from, columns: by.via ? [] : [link], whole: true }, ...(by.via ? [{ table: by.via.table, columns: [by.via.from, by.via.to], whole: false }] : [])] : null, ...[total?.field, during?.field, only?.field].flatMap((n) => (n === undefined ? [] : [also(from, n)]))])
  }
  if (f.lookup) {
    const to = table.fields.find((x) => x.name === f.lookup!.link)?.linkTable
    return to ? all([also(table.name, f.lookup.link), also(to, f.lookup.field)]) : null
  }
  // 明細跟著寬表那一筆，寬表那一筆看不看得到另外由每一筆的名單決定。
  if (f.cell) return all([[{ table: f.cell.table, columns: [f.cell.link, f.cell.by, f.cell.value], whole: false }], also(f.cell.table, f.cell.value)])
  if (f.linkTable) {
    const to = target(f.linkTable)
    if (!to) return null
    return all([[f.via ? { table: f.via.table, columns: [f.via.from, f.via.to], whole: false } : own([f.name])], [{ table: to.name, columns: to.primaryKey ? [to.primaryKey] : [], whole: true }], ...(to.labelField ? [also(to.name, to.labelField)] : [])])
  }
  return [own([f.name])]
}

/** 每個帳號在這幾張表現在真正的權限。 */
const factsOf = async (db: Db, schema: string, roles: string[], tables: string[]) => (await db.query<Fact>(
  `select r.rolname as role, c.relname as table,
          case when has_table_privilege(r.oid, c.oid, 'select') then null
               else array(select a.attname::text from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped and has_column_privilege(r.oid, c.oid, a.attnum, 'select') order by a.attnum) end as columns,
          case when not c.relrowsecurity or r.rolsuper or r.rolbypassrls or (not c.relforcerowsecurity and pg_has_role(r.oid, c.relowner, 'usage')) then '[]'::json
               else (select coalesce(json_agg(json_build_object('name', p.polname, 'says', pg_get_expr(p.polqual, p.polrelid)) order by p.polname), '[]') from pg_policy p
                      where p.polrelid = c.oid and p.polcmd in ('*', 'r') and not (p.polpermissive and pg_get_expr(p.polqual, p.polrelid) = 'true')
                        and exists (select from unnest(p.polroles) o where o = 0 or pg_has_role(r.oid, o, 'usage'))) end as rules
     from pg_roles r, pg_class c join pg_namespace n on n.oid = c.relnamespace
    where r.rolname = any($1) and n.nspname = $2 and c.relname = any($3) and has_schema_privilege(r.oid, n.oid, 'usage') and has_any_column_privilege(r.oid, c.oid, 'select')
    order by 1, 2`, [roles, schema, tables])).rows

export interface Audience {
  /** 有人的權限改了就不同；資料自己改了不算。 */
  version: string
  lists: Lists
  tables: TableAccess[]
  /** 這幾筆各是哪一份名單，照傳進來的順序。 */
  rows: (ids: string[]) => Promise<string[]>
}

/**
 * readers 是能用這個資料庫的人，as 是某一位自己的連線。asked 是這次查的那張表與欄位（可能多了臨時算的）；沒有就是金鑰看得到的全部。
 */
export async function audienceOf(db: Db, cat: Catalog, { readers, company }: { readers: Readership[]; company: Company }, as: (user: string) => Promise<Db>, asked?: { table: Table; fields: Field[] }): Promise<Audience> {
  const needs = new Map(cat.tables.map((t) => [t.name, new Map(t.fields.map((f) => [f.name, needsOf(cat, t, f)]))]))
  // 金鑰看到的是遮過的樣子；只給讀得到原文的人看，不必分辨誰看到哪一種遮法。
  for (const t of cat.tables) for (const m of t.masked ?? []) needs.get(t.name)!.set(m.name, [{ table: t.name, columns: [m.name], whole: false }])
  const extra = new Map((asked?.fields ?? []).filter((f) => f.kind !== 'masked').map((f) => [f.name, needsOf(cat, asked!.table, f)]))
  const names = [...new Set([...cat.tables.map((t) => t.name), ...[...needs.values(), extra].flatMap((fields) => [...fields.values()].flatMap((n) => (n ?? []).map((x) => x.table)))])].sort()
  const order = [...readers].sort((a, b) => (a.role < b.role || (a.role === b.role && Number(a.user) < Number(b.user)) ? -1 : 1)), facts = new Map((await factsOf(db, cat.schema, order.map((r) => r.role), names)).map((f) => [JSON.stringify([f.role, f.table]), f]))
  const fact = (r: Readership, table: string) => facts.get(JSON.stringify([r.role, table]))
  const reads = (r: Readership, table: string, columns: string[]) => { const at = fact(r, table); return !!at && columns.every((c) => at.columns === null || at.columns.includes(c)) }
  /** 只看得到某幾筆。明細跟著寬表的那一條規則不算。 */
  const some = (r: Readership, table: string, followed = false) => !!fact(r, table)?.rules.some((p) => !(followed && p.name.startsWith(CELLS_PREFIX)))
  const pairs = new Set(cat.tables.flatMap((t) => t.fields.flatMap((f) => (f.via ? [f.via.table] : []))))
  const meets = (r: Readership, of: string, need: Need) => reads(r, need.table, need.columns)
    // 配對跟著兩邊的表；其他的表只要有自己的限制，就分不出他看到的是不是這一格。
    && !(need.whole ? some(r, need.table) : need.table !== of && !pairs.has(need.table) && some(r, need.table, true))

  const lists: Lists = {}
  const byKey = (people: Person[]) => new Map(people.map((p) => [JSON.stringify([p.issuer, p.sub]), { issuer: p.issuer, sub: p.sub }])), sorted = (people: Map<string, Person>) => [...people].sort(([a], [b]) => (a < b ? -1 : 1))
  const known = sorted(byKey(company.known)), ids = new Map<string, string>()
  const idOf = (keys: unknown) => createHash('sha256').update(JSON.stringify(keys)).digest('base64url').slice(0, 22)
  const listOf = (who: Readership[]) => {
    const roles = JSON.stringify(who.map((r) => [r.role, r.user])), made = ids.get(roles)
    if (made !== undefined) return made
    const on = byKey(who.flatMap((r) => r.people)), people = sorted(on)
    // 還沒登入過的人之後可能算在別的帳號裡。那些帳號也都看得到時，才寫得出「全公司」；不然只列認得的人。
    const everyone = !company.vague && who.some((r) => r.everyone) && order.every((r) => !r.open || who.includes(r)), except = everyone ? known.filter(([key]) => !on.has(key)) : []
    const id = idOf(everyone ? ['everyone', except.map(([key]) => key)] : people.map(([key]) => key))
    lists[id] ??= { people: people.map(([, p]) => p), ...(everyone && { everyone, except: except.map(([, p]) => p) }) }
    ids.set(roles, id)
    return id
  }
  const opens = (table: string) => order.filter((r) => reads(r, table, []))
  const wanted = asked ? [asked.table] : cat.tables
  const tables = wanted.map((t): TableAccess => ({ name: t.name, whole: listOf(opens(t.name).filter((r) => !some(r, t.name))),
    fields: Object.fromEntries((asked ? asked.fields.map((f) => f.name) : [...needs.get(t.name)!.keys()]).map((name) => {
      const need = extra.get(name) ?? (extra.has(name) ? null : needs.get(t.name)!.get(name) ?? null)
      return [name, listOf(need ? opens(t.name).filter((r) => need.every((n) => meets(r, t.name, n))) : [])]
    })) }))
  // 名單都寫「全公司」時，多一個人第一次登入不算變了，不然每天都要重讀；有人離開或另外設定會出現在 outside 或別的帳號，仍然不同。
  const steady = !company.vague && order.some((r) => r.everyone) && !order.some((r) => r.open), inside = byKey(order.flatMap((r) => r.people)), outside = known.filter(([key]) => !inside.has(key)).map(([key]) => key)
  const version = idOf([order.map((r) => [r.role, r.everyone && steady ? 'everyone' : r.people.map((p) => [p.issuer, p.sub]).sort()]), ...(order.some((r) => r.everyone) ? [steady, outside] : []), [...facts.values()], [...needs].map(([name, fields]) => [name, [...fields]])])

  return { version, lists, tables, rows: async (ids) => {
    const { table } = asked!, whole = opens(table.name).filter((r) => !some(r, table.name)), seen = new Map<Readership, Set<string>>()
    const limited = opens(table.name).filter((r) => r.people.length && some(r, table.name)), pk = quote(table.primaryKey!), type = table.fields.find((f) => f.primaryKey)!.pgType
    // 用他自己的連線問這幾筆看不看得到，條件怎麼寫都一樣準。
    for (let i = 0; ids.length && i < limited.length; i += 5) await Promise.all(limited.slice(i, i + 5).map(async (r) => {
      const found = await (await as(r.user)).query<{ id: string }>(`select r.${pk}::text as id from ${cat.ref(table)} r where r.${pk} = any($1::text[]::${type}[])`, [ids])
        // 剛好在這時收回權限，就是看不到；連不上之類的要說出錯，不能當成看不到。
        .catch((e: unknown) => { if (isPgError(e) && e.code === '42501') return { rows: [] }; throw e })
      seen.set(r, new Set(found.rows.map((x) => x.id)))
    }))
    return ids.map((id) => listOf([...whole, ...limited.filter((r) => seen.get(r)!.has(id))]))
  } }
}

export const NO_LISTS = () => new UserError('「誰看得到」的名單只給其他系統的查詢金鑰。', 403)
