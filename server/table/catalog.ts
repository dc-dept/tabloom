import type { SavedKind } from '../../shared/table/kinds.ts'
import { labelFieldOf } from '../../shared/import/csv.ts'
import { canProject } from '../../shared/table/project.ts'
import { bandNames, canGate, canLookUp, canSingleOut, DEMO, formulaFields, formulaKind, markFilters, OPS, rollupOps, ruleFields, type CellValue, type Field, type FieldKind, type Formula, type MaskedField, type Numbering, type Awaiting, type Deleted, type Rule, type Table, type View } from '../../shared/types.ts'
import { canMask } from '../../shared/access/mask.ts'
import { quote, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { lessThan, loosened, seenName, seenOnly, type Meta } from './meta.ts'
import { unlessChanged } from './structure.ts'

// PostgreSQL 的系統目錄是表格結構的唯一來源；它表達不了的設定由 Meta 補上。

/** 每個人看得到哪幾筆的規則，後面接他的角色。 */
export const ROWS_PREFIX = 'tabloom_rows_'
/** 看不到那一筆的人，也看不到它的明細。 */
export const CELLS_PREFIX = 'tabloom_cells_'

interface ColumnRow {
  table_oid: string
  table_name: string
  field_name: string | null
  table_note: string | null
  field_note: string | null
  pg_type: string
  category: string
  base_type: string
  required: boolean
  has_default: boolean
  generated: boolean
  computed: boolean
  pk: boolean
  pk_columns: number
  enum_options: string[] | null
  link_table: string | null
  link_column: string | null
  writable: boolean
  can_insert: boolean
  can_update: boolean
  can_delete: boolean
  can_alter: boolean
  restorable: boolean
  /** 整筆讀得到、也能放回去。 */
  whole: boolean
  readable: boolean
  /** 由資料庫算出來的欄位用到哪幾欄。 */
  needs: string[] | null
}

/** 整張表的事只算一次，不要逐欄重算；資料庫可能有好幾百張表。用到新的系統目錄時，structure.ts 的代號也要加上它。 */
const COLUMNS = `
  with me as (select oid from pg_roles where rolname = current_user),
  -- 連帶刪除的其他資料與多欄位的連結無法一起保留。
  stuck as (
    select r.confrelid as oid from pg_constraint r
     where r.contype = 'f'
       -- tabloom 自己的配對會一起保留。
       and not exists (select from pg_class j where j.oid = r.conrelid and j.relnamespace = (select oid from pg_namespace where nspname = $1) and j.relname = any($2) and has_table_privilege(j.oid, 'select')
         -- 對方那張表有些看不到，配對就保留不完整。
         and not exists (select from pg_constraint o join pg_policy p on p.polrelid = o.confrelid and not p.polpermissive
                          where o.conrelid = j.oid and o.contype = 'f' and o.oid <> r.oid and (select oid from me) = any(p.polroles)))
       -- 攤開的欄位存在明細表，刪掉寬表的那一筆時也一起保留；明細表另外有限制，或還有別的資料連到明細時就保留不完整。
       -- 刪掉的是明細連到的另一張表時不算：明細只看得到寬表看得到的那幾筆。
       and not exists (select from pg_class j join pg_class w on w.oid = r.confrelid and (j.relname::text, w.relname::text) in (select * from unnest($3::text[], $4::text[])) where j.oid = r.conrelid and j.relnamespace = (select oid from pg_namespace where nspname = $1) and has_table_privilege(j.oid, 'select') and has_table_privilege(j.oid, 'insert')
         and not exists (select from pg_constraint o where o.confrelid = j.oid)
         and not exists (select from pg_policy p where p.polrelid = j.oid and not p.polpermissive and not starts_with(p.polname, '${CELLS_PREFIX}') and (select oid from me) = any(p.polroles)))
       and (r.confdeltype in ('c', 'd') or r.confdeltype = 'n' and cardinality(r.conkey) > 1
       -- 連過來的資料有些看不到，就沒辦法把連結接回去。
       or r.confdeltype = 'n' and not has_column_privilege(r.conrelid, r.conkey[1], 'select')
       -- 別的 schema 不歸這裡管，連結接不回去。
       or r.confdeltype = 'n' and r.conrelid not in (select oid from pg_class where relnamespace = (select oid from pg_namespace where nspname = $1))
       or r.conrelid in (select p.polrelid from pg_policy p where not p.polpermissive and (select oid from me) = any(p.polroles)))
  ),
  tables as materialized (
    select c.oid, c.relname, c.relnamespace,
           obj_description(c.oid, 'pg_class') as note,
           has_any_column_privilege(c.oid, 'insert') as can_insert,
           has_any_column_privilege(c.oid, 'update') as can_update,
           has_table_privilege(c.oid, 'delete') as can_delete,
           pg_has_role(c.relowner, 'usage') as can_alter,
           -- 要能讀到整筆才存得完整。
           has_table_privilege(c.oid, 'select') and has_table_privilege(c.oid, 'insert') and c.oid not in (select oid from stuck) as restorable,
           has_table_privilege(c.oid, 'select') and has_table_privilege(c.oid, 'insert') as whole,
           pk.conkey as pk,
           -- 每個連結欄位的編號連到哪張表的哪一欄；同一欄有好幾個時用最早建立的。
           (select jsonb_object_agg(f.conkey[1], jsonb_build_array(tc.relname, ta.attname) order by f.oid desc)
              from pg_constraint f
              join pg_class tc on tc.oid = f.confrelid and tc.relnamespace = c.relnamespace
              join pg_attribute ta on ta.attrelid = f.confrelid and ta.attnum = f.confkey[1]
             where f.conrelid = c.oid and f.contype = 'f' and cardinality(f.conkey) = 1) as links
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      left join pg_constraint pk on pk.conrelid = c.oid and pk.contype = 'p'
     where n.nspname = $1 and c.relkind in ('r', 'p') and not c.relispartition
       and (has_table_privilege(c.oid, 'select') or has_any_column_privilege(c.oid, 'select'))
  )
  select c.oid::text as table_oid, c.relname as table_name,
         a.attname as field_name,
         c.note as table_note, col_description(c.oid, a.attnum) as field_note,
         format_type(a.atttypid, a.atttypmod) as pg_type,
         t.typcategory as category,
         t.typname as base_type,
         a.attnotnull as required,
         a.atthasdef as has_default,
         a.attidentity <> '' or a.attgenerated <> '' as generated,
         a.attgenerated <> '' as computed,
         coalesce(a.attnum = any(c.pk), false) as pk,
         coalesce(cardinality(c.pk), 0) as pk_columns,
         case when t.typtype = 'e' then
           (select array_agg(e.enumlabel::text order by e.enumsortorder) from pg_enum e where e.enumtypid = t.oid)
         end as enum_options,
         c.links -> a.attnum::text ->> 0 as link_table, c.links -> a.attnum::text ->> 1 as link_column,
         coalesce(has_column_privilege(c.oid, a.attnum, 'insert') or has_column_privilege(c.oid, a.attnum, 'update'), false) as writable,
         c.can_insert, c.can_update, c.can_delete, c.can_alter, c.restorable, c.whole,
         coalesce(has_column_privilege(c.oid, a.attnum, 'select'), true) as readable,
         case when a.attgenerated <> '' then array(
           select b.attname::text from pg_attrdef e join pg_depend p on p.classid = 'pg_attrdef'::regclass and p.objid = e.oid and p.refclassid = 'pg_class'::regclass and p.refobjid = a.attrelid
             join pg_attribute b on b.attrelid = a.attrelid and b.attnum = p.refobjsubid
            where e.adrelid = a.attrelid and e.adnum = a.attnum and b.attnum <> a.attnum) end as needs
    from tables c
    left join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    left join pg_type t on t.oid = a.atttypid
   order by c.relname, a.attnum`

interface Falling { type: 'c' | 'd' | 'n'; parent: string; /** 不歸這裡管的是 null。 */ child: string | null; fields: string[]; fires: boolean; keyed: boolean; /** 自己、管理者能不能完整保留再放回去。 */ mine: boolean; keeper: boolean }

/**
 * 刪一筆時會跟著刪掉或變空白的那些表，以及自己與管理者能不能替它們備份；一層一層往下看，所以先全部列出來。
 * 看不看得到每一筆，要看的是實際的資料列權限：別的程式自己加的也算。
 */
const FALLING = `
  with who as (select oid, rolname = current_user as mine, rolname = $2 as keeper, rolsuper or rolbypassrls as free,
                      rolname = current_user or pg_has_role($2::name, current_user, 'SET') or pg_has_role($2::name, current_user, 'MEMBER WITH ADMIN OPTION') as able from pg_roles where rolname = current_user or rolname = $2),
  kept as (
    select r.oid, w.mine, w.keeper, w.able and has_table_privilege(w.oid, c.oid, 'select') and has_table_privilege(w.oid, c.oid, 'update') and (r.confdeltype = 'n' or has_table_privilege(w.oid, c.oid, 'insert'))
           and (w.free or not c.relrowsecurity or pg_has_role(w.oid, c.relowner, 'usage') and not c.relforcerowsecurity
                or exists (select from pg_policy p where p.polrelid = c.oid and p.polpermissive and p.polname = 'tabloom_everyone')
                   and not exists (select from pg_policy p, unnest(p.polroles) x where p.polrelid = c.oid and not p.polpermissive and (x = 0 or x <> 0 and pg_has_role(w.oid, x, 'usage')))) as ok
      from pg_constraint r join pg_class c on c.oid = r.conrelid cross join who w
     where r.contype = 'f' and r.conparentid = 0 and r.confdeltype in ('c', 'n') and c.relnamespace = (select oid from pg_namespace where nspname = $1))
  select r.confdeltype as type, t.relname::text as parent, case when c.relnamespace = t.relnamespace then c.relname::text end as child,
         array(select a.attname::text from pg_attribute a where a.attrelid = c.oid and a.attnum = any(r.conkey)) as fields,
         -- 刪除或放回去時會另外執行程式的，做過的事收不回來；tabloom 自己的同意設定只會擋下，不算。
         exists (select from pg_trigger g join pg_proc f on f.oid = g.tgfoid where g.tgrelid = c.oid and not g.tgisinternal and g.tgenabled <> 'D' and g.tgtype::int & 12 <> 0 and f.proname <> 'tabloom_gate') as fires,
         exists (select from pg_constraint p where p.conrelid = c.oid and p.contype = 'p') as keyed,
         coalesce((select k.ok from kept k where k.oid = r.oid and k.mine), false) as mine, coalesce((select k.ok from kept k where k.oid = r.oid and k.keeper), false) as keeper
    from pg_constraint r join pg_class t on t.oid = r.confrelid join pg_namespace n on n.oid = t.relnamespace join pg_class c on c.oid = r.conrelid
   where n.nspname = $1 and r.contype = 'f' and r.conparentid = 0 and r.confdeltype in ('c', 'd', 'n')`

/** 從這張表刪掉一筆，跟著動到的每一層是不是都能備份。 */
function canKeepAll(all: Falling[], table: string, who: 'mine' | 'keeper') {
  const seen = new Set([table])
  for (const at of seen) for (const f of all) {
    if (f.parent !== at) continue
    if (f.child === null || f.type === 'd' || !f[who] || (f.type === 'n' ? !f.keyed : f.fires)) return false
    if (f.type === 'c') seen.add(f.child)
  }
  return true
}

interface RuleRow {
  table_name: string
  name: string
  overlap: boolean
  plain: boolean
  key_fields: string[]
  used_fields: string[]
  first_key: string
  condition: string | null
}

/** tabloom 建立的規則用名稱辨認，才不必在資料庫裡另外留記號。 */
export const RULE_PREFIX = 'tabloom_rule_'

const RULES = `
  select c.relname as table_name, i.relname as name,
         x.indisexclusion as overlap,
         x.indexprs is null and x.indpred is null as plain,
         array(select a.attname::text from unnest(x.indkey) with ordinality as k(n, i) join pg_attribute a on a.attrelid = c.oid and a.attnum = k.n
                where k.i <= x.indnkeyatts order by k.i) as key_fields,
         array(select a.attname::text from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and exists (
                 select from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = i.oid
                    and d.refclassid = 'pg_class'::regclass and d.refobjid = c.oid and d.refobjsubid = a.attnum)
                order by a.attnum) as used_fields,
         pg_get_indexdef(i.oid, 1, false) as first_key, pg_get_expr(x.indpred, x.indrelid) as condition
    from pg_index x
    join pg_class i on i.oid = x.indexrelid
    join pg_class c on c.oid = x.indrelid
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = $1 and (x.indisunique or x.indisexclusion) and not x.indisprimary and x.indisvalid
   order by i.oid`

/** 認不得的限制回傳 null：照樣有效，只是不列出來。 */
function readRule(r: RuleRow): Rule | null {
  const own = r.name.startsWith(RULE_PREFIX)
  if (!r.overlap) return own || r.plain ? { name: r.name, own, kind: 'unique', fields: r.plain ? r.key_fields : r.used_fields } : null
  const name = '("(?:[^"]|"")+"|[^\\s,()"]+)'
  const [, start, end] = (own && new RegExp(`^(?:tstz|date)range\\(${name}, ${name}[,)]`).exec(r.first_key)) || []
  if (!start || !end) return null
  const plain = (s: string) => (s.startsWith('"') ? s.slice(1, -1).replaceAll('""', '"') : s)
  const period = [plain(start), plain(end)] as const
  return { name: r.name, own, kind: 'overlap', start: period[0], end: period[1], resource: r.used_fields.find((f) => !period.includes(f)) ?? null,
    // 沒有要求填好結束，就是空白的也算使用中。
    ...(!r.condition?.includes(`(${end} IS NOT NULL)`) && { open: true }) }
}

function kindOf(c: ColumnRow, linkable: boolean, saved: SavedKind | undefined): FieldKind {
  if (linkable) return 'link'
  if (c.enum_options) return 'select'
  if (['text', 'varchar', 'bpchar'].includes(c.base_type)) return saved === 'longtext' || saved === 'select' || saved === 'person' || saved === 'image' || saved === 'file' ? saved : 'text'
  if (c.base_type === '_text' && saved === 'multi') return 'multi'
  if (['int2', 'int4', 'int8', 'numeric', 'float4', 'float8'].includes(c.base_type)) return 'number'
  if (c.base_type === 'bool') return 'checkbox'
  if (c.base_type === 'date') return 'date'
  if (c.base_type === 'timestamptz') return 'datetime'
  return 'other'
}

/** 名稱裡的數字照大小排：「表2」在「表10」前面；其他的順序不變。 */
export function byNumber(a: string, b: string): number {
  const [x, y] = [a, b].map((s) => s.split(/(\d+)/)) as [string[], string[]]
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const [p, q] = [x[i]!, y[i]!]
    if (p === q) continue
    // 奇數的位置一定是數字；大小一樣時（01 與 1）再比寫法。
    if (i % 2 && Number(p) !== Number(q)) return Number(p) - Number(q)
    return p < q ? -1 : 1
  }
  return x.length - y.length
}

/** 刪除、還沒過 7 天的表格；table 是現在的名稱。 */
export interface Aside extends Deleted { table: string }
interface Loaded {
  tables: Table[]; aside: Aside[]; limited: boolean
  /** 刪除時除了平常的備份，還要把連帶動到的一起保留的表（deep.ts）；system 是他看不到全部，要由系統用管理者的帳號保留。 */
  deep: ReadonlyMap<string, 'mine' | 'system'>
  /** 對方刪掉一筆時，這張表用這一欄連著的會跟著刪掉。 */
  falls: ReadonlySet<string>
}
/**
 * 在 tabloom 裡，標出哪些欄位是機密、哪些用到機密的內容；從外面來查時，改成說出有哪幾欄沒有給，
 * 對方才知道不是沒有這項資料。他本來就看不到的不說。
 */
function markSealed(tables: Table[], sealed: ReadonlyMap<string, ReadonlySet<string>>, secret: ColumnRow[], withheld: ColumnRow[] | null, limits: ReadonlyMap<string, { columns: Record<string, unknown> }>) {
  if (withheld) {
    for (const table of tables) {
      const names = withheld.filter((c) => c.table_name === table.name && sealed.get(table.name)!.has(c.field_name!) && !Object.hasOwn(limits.get(table.name)?.columns ?? {}, c.field_name!)).map((c) => c.field_name!)
      if (names.length) table.withheld = names
    }
    return
  }
  for (const table of tables) for (const f of table.fields) {
    if (sealed.get(table.name)?.has(f.name)) f.sealed = 'own'
    else if (secret.some((c) => c.table_name === table.name && c.field_name === f.name)) f.sealed = 'made'
  }
  const closed = (table: string | undefined, name: string | undefined) => name !== undefined && !!tables.find((t) => t.name === table)?.fields.find((f) => f.name === name)?.sealed
  const made = (table: Table, f: Field) => closed(table.name, f.ai?.from) || (f.cell && closed(f.cell.table, f.cell.value))
    || (f.lookup && (closed(table.name, f.lookup.link) || closed(table.fields.find((x) => x.name === f.lookup!.link)?.linkTable, f.lookup.field)))
    || (f.rollup && [f.rollup.link, f.rollup.total?.field, f.rollup.during?.field, f.rollup.only?.field].some((n) => closed(f.rollup!.table, n)))
    || (f.formula && formulaFields(f.formula).some((n) => closed(table.name, n)))
  // 算出來的還能再拿去算，所以標到沒有新的為止。
  for (let more = true; more;) {
    more = false
    for (const table of tables) for (const f of table.fields) if (!f.sealed && made(table, f)) { f.sealed = 'made'; more = true }
  }
}

const fallKey = (table: string, field: string) => JSON.stringify([table, field])

async function loadTables(db: Db, schema: string, meta: Meta, only: ReadonlySet<string> | null, whole: boolean): Promise<Loaded> {
  const saved = await meta.fields()
  const pairings = [...saved].flatMap(([table, fields]) => [...fields].flatMap(([name, f]) => (f.kind === 'links' ? [{ table, name, ...f.options }] : [])))
  const spread = [...saved].flatMap(([table, fields]) => [...fields].flatMap(([name, f]) => (f.kind === 'cell' ? [{ table, name, cell: f.options }] : [])))
  const wides = new Map(spread.map((s) => [s.cell.table, s.table])), stored = [pairings.map((p) => p.via), [...wides.keys()], [...wides.values()]]
  const limits = await meta.myLimits()
  const keeper = await meta.keeper()
  const { all: every, rules, falling } = await unlessChanged(db, JSON.stringify([meta.database, stored, keeper]), schema, async () => ({
    all: (await db.query<ColumnRow>(COLUMNS, [schema, ...stored])).rows,
    rules: (await db.query<RuleRow>(RULES, [schema])).rows,
    falling: (await db.query<Falling>(FALLING, [schema, keeper])).rows,
  }))
  const deep = new Map<string, 'mine' | 'system'>()
  const backed = (c: ColumnRow) => {
    if (c.restorable || !c.whole) return c.restorable
    if (!deep.has(c.table_name)) {
      const who = canKeepAll(falling, c.table_name, 'mine') ? 'mine' as const : canKeepAll(falling, c.table_name, 'keeper') ? 'system' as const : null
      if (who) deep.set(c.table_name, who)
    }
    return deep.has(c.table_name)
  }
  const views = await meta.views()
  const managed = await meta.managed()
  // 刪除的表格與存放它的配對當作不存在；名稱後來給別的表用時不算。
  const aside = views.flatMap((v): Aside[] => { const { deleted } = v.config, at = deleted && v.kind === 'base' && every.find((c) => c.table_name === v.table_name); return at && at.table_oid === deleted!.oid ? [{ ...deleted!, table: v.table_name }] : [] })
  const away = new Set(aside.map((g) => g.table))
  for (const p of pairings) if (away.has(p.table)) away.add(p.via)
  const columns = whole || !away.size ? every : every.filter((c) => !away.has(c.table_name))
  // 能調整它的人才救得回來。
  const mine = aside.filter((g) => every.some((c) => c.table_name === g.table && (c.can_alter || managed.get(g.table) === g.oid)))
  // 看不到的欄位只用來判斷這張表是不是完整的，之後的每一步都當作沒有這一欄。設定要藏起來的，就算有人在別處開放了也不顯示。
  // 從外面來查的，機密的欄位也當作沒有；算出來的用到它，看得到結果就推得回去，所以一起。
  const sealed = new Map(views.flatMap((v) => (v.kind === 'base' && v.config.sealed?.length ? [[v.table_name, new Set(v.config.sealed)] as const] : [])))
  if (meta.supposed) sealed.set(meta.supposed.table, new Set([...sealed.get(meta.supposed.table) ?? [], meta.supposed.field]))
  const secret = (c: ColumnRow) => { const names = sealed.get(c.table_name); return !!names && c.field_name !== null && !c.pk && (names.has(c.field_name) || !!c.needs?.some((n) => names.has(n))) }
  const dark = (c: ColumnRow) => !c.readable || (meta.outside && secret(c)) || (c.field_name !== null && !c.pk && Object.hasOwn(limits.get(c.table_name)?.columns ?? {}, c.field_name))
  // AI 從看不到的原文產生的欄位也一樣，就算資料庫的權限被人在別處改過。
  const made = await meta.projections()
  const blind = new Map(made.filter((p) => columns.some((c) => c.table_name === p.table && c.field_name === p.field && dark(c))).map((p) => [p, new Set(p.outputs.map((o) => o.name))]))
  const covered = (c: ColumnRow) => dark(c) || [...blind].some(([p, names]) => p.table === c.table_name && names.has(c.field_name ?? ''))
  // 看不到的草稿當作沒有這張表，連同它的配對表格。個別的帳號在資料庫裡就讀不到；同一個群組共用一個帳號，靠這裡分出是誰。
  const drafts = await meta.closedDrafts(), shut = new Set(drafts.closed)
  if (shut.size) for (const p of pairings) if (shut.has(p.table) || columns.some((c) => c.table_name === p.via && c.link_table !== null && shut.has(c.link_table))) shut.add(p.via)
  const open = columns.filter((c) => !shut.has(c.table_name))
  const all = open.filter((c) => !covered(c)), kept = open.filter(covered)
  const paired = new Set(pairings.map((p) => p.via))
  // 個人金鑰只選了寬表時，明細表只留寬表用到的欄位，而且只能查；和公用金鑰的 shareCells 相同。
  const parts = new Map<string, Set<string>>()
  if (only) {
    const oids = new Map(all.map((c) => [c.table_name, c.table_oid]))
    const chosen = (name: string) => only.has(oids.get(name) ?? '')
    for (const { table, cell } of spread) if (chosen(table) && !chosen(cell.table)) parts.set(cell.table, new Set([...parts.get(cell.table) ?? [], cell.link, cell.by, cell.value]))
  }
  // 個人金鑰沒選的表格，當作沒有權限，連過去的欄位也就不會出現。
  const rows = only ? all.filter((c) => only.has(c.table_oid) || paired.has(c.table_name) || (parts.has(c.table_name) && (c.pk || parts.get(c.table_name)!.has(c.field_name ?? '')))) : all
  const uses = await meta.uses()
  const people = [...saved.values()].some((t) => [...t.values()].some((f) => f.kind === 'person')) ? await meta.people() : []

  const primaryKeys = new Map<string, string>()
  for (const c of rows) if (c.pk && c.pk_columns === 1) primaryKeys.set(c.table_name, c.field_name!)

  const visible = new Set(rows.map((c) => c.table_name))
  const tables = new Map<string, Table>()
  for (const c of rows) {
    let table = tables.get(c.table_name)
    if (!table) {
      table = { name: c.table_name, primaryKey: primaryKeys.get(c.table_name) ?? null, labelField: null, fields: [], views: [], rules: [], layout: {}, marks: [], sets: [], ...(c.table_note && { note: c.table_note }), can: {
        insert: c.can_insert, update: c.can_update, delete: c.can_delete, alter: c.can_alter || managed.get(c.table_name) === c.table_oid,
      }, restorable: backed(c), ...(deep.get(c.table_name) === 'system' && { unseen: true as const }) }
      // 沒有主鍵就無法指定是哪一筆，所以不能修改。
      if (!table.primaryKey || meta.frozen) table.can.insert = table.can.update = table.can.delete = false
      if (meta.frozen) table.can.alter = false
      const use = uses.get(c.table_name)
      // 編號不同的，是同名的另一張表。
      if (use?.oid === c.table_oid) {
        const { alter } = table.can
        if (use.keep) table.kept = true
        if (use.archivedAt) {
          table.archived = { at: use.archivedAt, by: use.by, can: alter, mine: use.mine && alter, ask: !!use.askedAt }
          table.can = { insert: false, update: false, delete: false, alter: false }
          table.restorable = false
        } else if (use.askedAt && alter) table.idle = { since: use.usedAt, due: use.dueAt, why: use.unsure, mine: use.mine }
      }
      tables.set(c.table_name, table)
    }
    if (c.field_name === null) continue
    // 連到看不到的表格時，只有編號，沒有意義也不該透露。
    if (c.link_table !== null && !c.pk && !visible.has(c.link_table)) continue
    const linkable = c.link_table !== null && primaryKeys.get(c.link_table) === c.link_column
    const extra = saved.get(c.table_name)?.get(c.field_name)
    const kind = kindOf(c, linkable, extra?.kind)
    const field: Field = {
      name: c.field_name,
      ...(c.field_note && { note: c.field_note }),
      kind,
      pgType: c.pg_type,
      primaryKey: c.pk,
      readonly: !c.writable || c.generated || kind === 'other' || (c.pk && c.has_default),
      required: c.required && !c.has_default && !c.generated,
    }
    if (kind === 'select' || kind === 'multi') {
      field.options = c.enum_options?.slice() ?? (Array.isArray(extra?.options) ? extra.options : null) ?? []
      field.fixedOptions = c.enum_options !== null
    }
    if (kind === 'person') field.options = people
    if (c.computed && extra?.kind === 'formula') {
      field.formula = extra.options
      if (extra.options.bands) Object.assign(field, { kind: 'select' }, graded(extra.options))
    }
    if (kind === 'link') field.linkTable = c.link_table!
    table.fields.push(field)
  }
  for (const p of made) {
    const fields = tables.get(p.table)?.fields ?? []
    if (fields.some((f) => f.name === p.field && canProject(f))) for (const f of fields) if ((f.kind === 'select' || f.kind === 'text') && p.outputs.some((o) => o.name === f.name)) f.ai = { id: p.id, from: p.field }
  }
  for (const table of tables.values()) table.labelField = labelFieldOf(table.fields)
  for (const name of new Set(kept.map((c) => c.table_name))) {
    const table = tables.get(name)
    if (!table || paired.has(name)) continue
    const whole = columns.filter((c) => c.table_name === name && c.field_name !== null), hidden = new Set(kept.filter((c) => c.table_name === name).map((c) => c.field_name!))
    const kindIn = (c: ColumnRow) => kindOf(c, c.link_table !== null && !c.pk, saved.get(name)?.get(c.field_name!)?.kind)
    table.partial = true
    // 有一定要填的看不到，新增一定會失敗。
    if (whole.some((c) => hidden.has(c.field_name!) && c.required && !c.has_default && !c.generated)) table.can.insert = false
    // 換成另一欄代表的話，條件裡的名稱會對到不相干的內容。
    const label = labelFieldOf(whole.map((c) => ({ name: c.field_name!, kind: kindIn(c) })))
    if (label !== null && hidden.has(label)) {
      table.labelField = null
      table.unnamed = true
    }
    const masked = whole.flatMap((c, i): MaskedField[] => (limits.get(name)?.columns[c.field_name!] === 'mask' && hidden.has(c.field_name!) && canMask(kindIn(c))
      ? [{ name: c.field_name!, kind: kindIn(c), ...(c.field_note && { note: c.field_note }), after: whole.slice(0, i).at(-1)?.field_name ?? null }] : []))
    // 前面那一欄看不到時，再往前找，不能說出它的名稱。
    for (const m of masked) while (m.after !== null && hidden.has(m.after) && !masked.some((x) => x.name === m.after)) m.after = whole[whole.findIndex((c) => c.field_name === m.after) - 1]?.field_name ?? null
    if (masked.length && table.primaryKey) table.masked = masked
  }
  // 連到好幾筆的欄位：配對的表格只用來存放，不另外列出來。
  for (const { table: name, name: field, via, was } of pairings) {
    const table = tables.get(name)
    const [from, to] = rows.filter((c) => c.table_name === via)
    if (meta.outside && sealed.get(name)?.has(field)) continue
    if (!table?.primaryKey || from?.link_table !== name || !to?.link_table || !primaryKeys.has(to.link_table) || table.fields.some((f) => f.name === field)) continue
    table.fields.push({ name: field, ...(from.table_note && { note: from.table_note }), kind: 'links', pgType: 'text', primaryKey: false, required: false, linkTable: to.link_table, via: { table: via, from: from.field_name!, to: to.field_name!, was },
      readonly: !(from.can_insert && from.can_delete) || !(table.can.insert || table.can.update) })
  }
  for (const { table, name, via } of pairings) if (tables.get(table)?.fields.some((f) => f.name === name && f.via) || (meta.outside && sealed.get(table)?.has(name))) tables.delete(via)
  if (only) for (const via of paired) if (!only.has(rows.find((c) => c.table_name === via)?.table_oid ?? '')) tables.delete(via)
  // 「1月、2月…」這種攤開的欄位：內容是明細表裡的一筆，類型和選項都跟著明細表。
  for (const { table: name, name: field, cell } of spread) {
    const table = tables.get(name), detail = tables.get(cell.table)
    const value = detail?.fields.find((f) => f.name === cell.value)
    if (!table?.primaryKey || !value || detail!.fields.find((f) => f.name === cell.link)?.linkTable !== name || !detail!.fields.some((f) => f.name === cell.by) || table.fields.some((f) => f.name === field)) continue
    const { kind, pgType, options, fixedOptions } = value
    table.fields.push({ name: field, kind, pgType, primaryKey: false, required: false, ...(options && { options, fixedOptions }), cell,
      readonly: value.readonly || !(detail!.can.insert && detail!.can.update && detail!.can.delete) || !(table.can.insert || table.can.update) })
  }
  for (const name of parts.keys()) {
    const detail = tables.get(name)
    if (!detail) continue
    if (![...tables.values()].some((t) => t.fields.some((f) => f.cell?.table === name))) { tables.delete(name); continue }
    detail.can = { insert: false, update: false, delete: false, alter: false }
    detail.restorable = false
    for (const f of detail.fields) f.readonly = true
  }
  const looks = new Map(views.flatMap((v) => (v.kind === 'base' && v.config.looks ? [[v.table_name, v.config.looks]] : [])))
  // 顏色依選項的名稱設定；連結欄位沒有選項，存了的話會是那一筆的名稱，不給看。
  const dress = (table: Table, field: Field) => { const look = looks.get(table.name)?.[field.name] ?? (field.cell && looks.get(field.cell.table)?.[field.cell.value]); if (look) field.look = field.linkTable && look.colors ? { ...look, colors: undefined } : look }
  for (const table of tables.values()) for (const field of table.fields) dress(table, field)
  // 帶出來與統計的欄位放在最後。對方的欄位不在了、沒有權限，或名稱被別的程式用掉時就不顯示。
  const borrowed = (which: 'lookup' | 'rollup') => [...tables.values()].filter((t) => !parts.has(t.name)).flatMap((table) => [...saved.get(table.name) ?? []].flatMap(([name, extra]): { table: Table; field: Field }[] => {
    if (extra.kind !== which || table.fields.some((f) => f.name === name)) return []
    if (extra.kind === 'rollup') {
      const { total, during, only, ...via } = extra.options
      const source = tables.get(via.table)
      const from = source?.fields.find((f) => f.name === total?.field)
      if (!table.primaryKey || source?.fields.find((f) => f.name === via.link)?.linkTable !== table.name || (total && !(from && rollupOps(from).includes(total.op))) || (during && !source.fields.some((f) => f.name === during.field && ['date', 'datetime'].includes(f.kind))) || (only && !source.fields.some((f) => f.name === only.field && canSingleOut(f)))) return []
      const date = from && from.kind !== 'number'
      return [{ table, field: { name, kind: date ? from.kind : 'number', pgType: date ? from.pgType : 'numeric', primaryKey: false, readonly: true, required: false, rollup: extra.options, ...(from?.look && { look: from.look }) } satisfies Field }]
    }
    if (extra.kind !== 'lookup') return []
    const link = table.fields.find((f) => f.name === extra.options.link)
    const from = tables.get(link?.linkTable ?? '')?.fields.find((f) => f.name === extra.options.field)
    if (link?.kind !== 'link' || !from || !canLookUp(from)) return []
    const { kind, pgType, options, fixedOptions, look, note } = from
    return [{ table, field: { name, ...(note && { note }), pgType, primaryKey: false, readonly: true, required: false, lookup: extra.options, ...(look && { look }),
      ...(kind === 'link' || kind === 'links' ? { kind: 'text' as const } : { kind, ...(options && { options, fixedOptions }) }) } satisfies Field }]
  }))
  /** 用到帶出來的欄位的算式。統計可以再加總它，它又可以用統計的結果，所以分前後兩次。 */
  const live = (how: 'near' | 'far') => [...tables.values()].flatMap((table) => [...saved.get(table.name) ?? []].flatMap(([name, extra]): { table: Table; field: Field }[] => {
    if (extra.kind !== 'formula' || table.fields.some((f) => f.name === name)) return []
    const kind = formulaKind(table.fields, extra.options)
    if (kind !== 'number' && kind !== 'date' && kind !== 'select' && kind !== 'text' && kind !== 'longtext') return []
    return [{ table, field: { name, kind, pgType: kind === 'number' ? 'numeric' : kind === 'date' ? kind : 'text', ...(kind === 'select' && graded(extra.options)), primaryKey: false, readonly: true, required: false, formula: extra.options, live: how } }]
  }))
  // 沒有另外設定時，和對方的欄位顯示得一樣。
  const put = (found: { table: Table; field: Field }[]) => { for (const { table, field } of found) { dress(table, field); table.fields.push(field) } return found.length }
  put(borrowed('lookup'))
  // 算式還能用到別的算式，所以加到沒有新的為止。
  while (put(live('near')));
  // 統計的結果還能再往上統計、再帶到別張表，所以加到沒有新的為止。繞圈的永遠湊不齊，不會出現。
  while (put(borrowed('rollup')) + put(live('far')) + put(borrowed('lookup')));
  for (const table of tables.values()) {
    const order = [...saved.get(table.name)?.keys() ?? []], late = table.fields.filter((f) => f.lookup || f.rollup || f.live)
    if (late.length > 1) table.fields = [...table.fields.filter((f) => !late.includes(f)), ...late.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name))]
  }
  if (sealed.size) markSealed([...tables.values()], sealed, rows.filter(secret), meta.outside ? kept.filter((c) => c.readable && secret(c)) : null, limits)
  for (const r of rules) {
    const table = tables.get(r.table_name)
    const rule = table && readRule(r)
    // 用到看不見的欄位時不列出來。
    if (rule && ruleFields(rule).every((name) => table.fields.some((f) => f.name === name))) table.rules.push(rule)
  }
  for (const { table: name, ...ask } of await meta.asks()) { const table = tables.get(name); if (table?.fields.some((f) => f.name === ask.field)) table!.ask = ask }
  for (const { table: name, ...check } of await meta.checks()) { const table = tables.get(name); if (table) table.check = check }
  // 請大家改看的那張表，看不到的人不會知道有它。
  for (const { table: name, instead, ...sign } of await meta.signs()) { const table = tables.get(name); if (table) table.sign = { ...sign, ...(instead !== null && tables.has(instead) && { instead }) } }
  for (const g of await meta.gates()) {
    const table = tables.get(g.table), { fields, add, del } = g.config
    if (!table) continue
    // 透過群組進來的負責人能同意，但整組共用的帳號不能直接改，所以他自己改的也要再按一次。
    const me = g.approvers.find((a) => meta.isMe(a.user)), listed = !!me, holds = (!me || !!me.shared) && (g.held === null || g.held.users.some(meta.isMe)), who = g.approvers.map((a) => a.email), lead = !!me?.keeper
    const gated = table.fields.filter((f) => canGate(f) && (fields === 'all' || fields.includes(f.name))), apart = gated.filter((f) => f.via || f.cell)
    const some = fields === 'all' || fields.length > 0
    const approve = (t: Table) => listed && t.can.update && !limits.has(t.name) && !t.partial
    // 分開存的內容分不出是新的一筆還是改到原本的，所以新增也要同意。刪除與編號的道理見 gates.ts。
    table.gate = { fields: [...new Set([...(some && table.primaryKey ? [table.primaryKey] : []), ...gated.map((f) => f.name)])], add: add || apart.length > 0, del: del || some, holds, approve: approve(table), ...(lead && { lead }), who }
    for (const name of new Set(apart.flatMap((f) => f.cell?.table ?? []))) {
      const detail = tables.get(name)
      if (detail) detail.gate = { fields: detail.fields.filter(canGate).map((f) => f.name), add: true, del: true, holds, approve: approve(detail), who }
    }
  }
  for (const { name, by, at, of } of drafts.all) { const table = tables.get(name); if (table) table.draft = { by, at, ...(of && { of }) } }
  // 有沒有藏起來的欄位、叫什麼名稱，都不告訴他。
  for (const [name, { match, filters }] of limits) { const table = tables.get(name); if (table && filters.length) table.limit = { match, filters } }
  // 明細表存的是寬表的每一格，看得到哪幾筆照寬表的設定，所以一樣只看得到部分；條件在寬表上，這裡沒有自己的。金鑰只開放明細、沒開放寬表時也一樣。
  for (const { table: name, cell } of spread) { const detail = tables.get(cell.table); if (detail && limits.get(name)?.filters.length) detail.limit ??= { match: 'all', filters: [] } }
  const limited = [...tables.values()].some((t) => t.partial) || [...limits.values()].some((l) => l.hidden)
  for (const { table_name, config: whole, owner, ...rest } of views) {
    const table = tables.get(table_name)
    // 別人只給自己看的，不列出來。
    if (!table || (owner && !meta.isMe(owner))) continue
    const config = seenOnly(table, whole, [...tables.values()])
    const view = { ...rest, ...(rest.kind !== 'base' && { name: seenName({ tables: [...tables.values()], limited }, table, { ...rest, owner, config: whole }, config) }), ...(owner && { mine: true }), config, ...(lessThan(table, whole, [...tables.values()]) && { less: true as const }), ...(loosened(table, whole, [...tables.values()]) && { loose: true as const }) }
    if (view.kind !== 'base') table.views.push(view as View)
    else {
      // 練習的表格不必清掉範例，換一關就會整張換新。
      if (whole.sample?.practice) table.practice = whole.sample.practice
      else if (whole.sample && whole.sample.template !== DEMO) table.sampled = true
      table.layout = { widths: view.config.widths, order: view.config.order, totals: view.config.totals }
      table.sets = view.config.sets ?? []
      if (whole.relaid) table.relaid = whole.relaid
      if (whole.tidied?.to && meta.isMe(whole.tidied.to) && table.can.alter && (whole.tidied.state === 'ask' || (whole.tidied.state === 'done' && table.fields.some((f) => f.cell)))) table.tidied = { state: whole.tidied.state, ...(whole.tidied.why && { why: whole.tidied.why }) }
      // 已經不適用的條件就略過。
      table.marks = (view.config.marks ?? []).filter((m) => markFilters(m).every((c) => { const f = table.fields.find((x) => x.name === c.field); return !!f && OPS[f.kind].includes(c.op) }))
    }
  }
  // 練習時自己攤開的明細表，也是練習的。
  for (const { practice, fields } of [...tables.values()]) if (practice) for (const f of fields) { const detail = tables.get(f.cell?.table ?? ''); if (detail) detail.practice ??= { ...practice, part: '明細' } }
  return { tables: [...tables.values()].sort((a, b) => byNumber(a.name, b.name)), aside: only || meta.frozen ? [] : mine, limited, deep, falls: new Set(falling.flatMap((f) => (f.type === 'c' && f.child !== null && f.fields.length === 1 ? [fallKey(f.child, f.fields[0]!)] : []))) }
}

/** 別人練習用的表格不列出來。內容都是編造的，所以只是免得清單很亂，不是權限；調整結構時仍然看得到全部。 */
export function forMe(cat: Catalog, user: string) {
  const others = cat.tables.filter((t) => t.practice && t.practice.user !== user)
  return others.length ? new Catalog(cat.schema, { tables: cat.tables.filter((t) => !others.includes(t)), aside: cat.aside, limited: cat.limited, deep: cat.deep, falls: cat.falls }, cat.meta, cat.chosen) : cat
}

/** 照分數分出來的等級，和單選一樣用挑的來篩選；選項要改算式才會變。 */
const graded = (formula: Formula) => ({ options: bandNames(formula), fixedOptions: true })

/** 收下來、還沒寫入的修改。same 是改回現在內容的欄位：之前送出的不必再等。 */
export interface Held { table: Table; action: Awaiting['action']; row?: string; values: Record<string, CellValue>; expect: Record<string, CellValue>; same?: string[]; number?: Numbering; /** 程式新增的：用這幾欄認出是不是同一筆。 */ key?: string[] }

/** 同一個資料庫一次只讓一個人一起改結構與權限的鎖。 */
const TURN = 7_140_232

export class Catalog {
  readonly schema: string
  readonly tables: Table[]
  readonly meta: Meta
  /** 要負責人同意的修改先收在這裡，寫完其他的再一起送出；null 表示這個動作沒辦法等同意，遇到就整個不做。 */
  held: Held[] | null = null
  /** 他能救回的、刪除的表格，包括跟著一起刪除的明細表。 */
  readonly aside: Aside[]
  /** 有沒有他看不到的表格或欄位；只給伺服器判斷用，不能告訴他。 */
  readonly limited: boolean
  readonly deep: Loaded['deep']
  readonly falls: Loaded['falls']
  /** 是不是個人金鑰，只看得到本人勾選的那幾張表。 */
  readonly chosen: boolean
  /** 平台的 AI 照本人的權限查，沒有另外勾選。 */
  asPerson = false
  /** 用名稱查一張表時，記下它有人用。 */
  used: (table: string) => void = () => {}
  constructor(schema: string, { tables, aside, limited, deep, falls }: Loaded, meta: Meta, chosen = false) {
    this.deep = deep
    this.falls = falls
    this.chosen = chosen
    this.aside = aside
    this.limited = limited
    this.schema = schema
    this.tables = tables
    this.meta = meta
  }

  /** 明細表不另外列出來。 */
  get gone() { return this.aside.filter((g) => !g.of) }

  /** only 是只能用這幾張表，以編號指定；whole 連刪除、還沒過 7 天的也列出來。 */
  /**
   * 設定與使用者的資料庫都開著交易，就是要一起改結構或權限：同一個資料庫一次一個，後面的等前面的連設定一起存好才開始讀。
   * 不然兩邊各自讀了存著的限制再整份寫回，後存的會蓋掉先存的。
   */
  static async load(db: Db, schema: string, meta: Meta, only: ReadonlySet<string> | null = null, whole = false) {
    if ('release' in db && 'release' in meta.db) await meta.db.query('select pg_advisory_xact_lock($1, hashtext($2))', [TURN, meta.database])
    return new Catalog(schema, await loadTables(db, schema, meta, only, whole), meta, only !== null)
  }

  table(name: string): Table {
    const table = this.tables.find((t) => t.name === name)
    if (!table) throw new UserError(this.chosen || this.asPerson ? this.unopened(name) : `找不到表格「${name}」，它可能已被改名或刪除。`, 404)
    return table
  }

  /** 金鑰找不到表時說的話。沒有這張表、本人看不到、只是還沒勾選，都要是同一句，才不會讓人知道有哪些表。 */
  unopened(name: string) {
    if (this.asPerson) return `沒有「${name}」這張表，或你看不到它。這個資料庫可以查的有：${this.tables.map((t) => t.name).join('、') || '沒有'}。`
    return `沒有「${name}」這張表，或沒有開放給這把金鑰。可以查的有：${this.tables.map((t) => t.name).join('、') || '沒有'}。${this.chosen ? '如果本人在 tabloom 看得到這張表，請他到「讓我的 AI 幫忙」勾選它，再試一次。' : ''}`
  }

  field(table: Table, name: string): Field {
    const field = table.fields.find((f) => f.name === name)
    if (!field && table.masked?.some((m) => m.name === name)) throw new UserError(`「${name}」的內容已經遮住，不能用來搜尋、篩選、排序、統計或修改。`, 403)
    if (!field) throw new UserError(`「${table.name}」沒有「${name}」這個欄位，或沒有開放給你看。`, 404)
    return field
  }

  /** 已加上引號、可以放進 SQL 的表格名稱。 */
  ref(table: Table | string) {
    return `${quote(this.schema)}.${quote(typeof table === 'string' ? table : table.name)}`
  }

  /** 內容存在這張明細表的欄位。 */
  cellsIn(detail: string) {
    return this.tables.flatMap((table) => table.fields.flatMap((field) => (field.cell?.table === detail ? [{ table, field, cell: field.cell }] : [])))
  }

  /** 連到的那一筆刪掉時，這張表用這一欄連著的會跟著刪掉。 */
  fallsWith(table: Table, field: Field) { return !field.via && this.falls.has(fallKey(table.name, field.name)) }

  incomingLinks(target: string) {
    return this.tables.flatMap((t) => t.fields.filter((f) => f.linkTable === target).map((f) => ({ table: t, field: f })))
  }
}
