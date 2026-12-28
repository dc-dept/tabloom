import type { Field, FieldKind, Table, View, ViewConfig } from '../shared/types.ts'
import { quote, type Db } from './db.ts'
import { UserError } from './errors.ts'

// PostgreSQL 的系統目錄是表格結構的唯一來源；這裡只另存它表達不了的東西：
// 欄位的顯示方式（單行／多行、選項）與檢視。
export async function ensureMeta(db: Db) {
  await db.query(`
    create schema if not exists tabloom_meta;
    create table if not exists tabloom_meta.fields (
      schema_name text not null,
      table_name text not null,
      field_name text not null,
      kind text not null check (kind in ('longtext', 'select')),
      options jsonb not null default '[]',
      primary key (schema_name, table_name, field_name)
    );
    create table if not exists tabloom_meta.views (
      id bigint generated always as identity primary key,
      schema_name text not null,
      table_name text not null,
      name text not null,
      config jsonb not null
    );
    create index if not exists views_table on tabloom_meta.views (schema_name, table_name);
  `)
}

interface ColumnRow {
  table_name: string
  field_name: string | null
  pg_type: string
  category: string
  base_type: string
  required: boolean
  has_default: boolean
  generated: boolean
  pk: boolean
  pk_columns: number
  enum_options: string[] | null
  link_table: string | null
  link_column: string | null
  meta_kind: 'longtext' | 'select' | null
  meta_options: string[] | null
}

const COLUMNS = `
  select c.relname as table_name,
         a.attname as field_name,
         format_type(a.atttypid, a.atttypmod) as pg_type,
         t.typcategory as category,
         t.typname as base_type,
         a.attnotnull as required,
         a.atthasdef as has_default,
         a.attidentity <> '' or a.attgenerated <> '' as generated,
         coalesce(a.attnum = any(pk.conkey), false) as pk,
         coalesce(cardinality(pk.conkey), 0) as pk_columns,
         case when t.typtype = 'e' then
           (select array_agg(e.enumlabel::text order by e.enumsortorder) from pg_enum e where e.enumtypid = t.oid)
         end as enum_options,
         fk.link_table, fk.link_column,
         m.kind as meta_kind, m.options as meta_options
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    left join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    left join pg_type t on t.oid = a.atttypid
    left join pg_constraint pk on pk.conrelid = c.oid and pk.contype = 'p'
    left join lateral (
      select tc.relname as link_table, ta.attname as link_column
        from pg_constraint f
        join pg_class tc on tc.oid = f.confrelid and tc.relnamespace = c.relnamespace
        join pg_attribute ta on ta.attrelid = f.confrelid and ta.attnum = f.confkey[1]
       where f.conrelid = c.oid and f.contype = 'f' and f.conkey = array[a.attnum]
       order by f.oid limit 1
    ) fk on true
    left join tabloom_meta.fields m
      on m.schema_name = n.nspname and m.table_name = c.relname and m.field_name = a.attname
   where n.nspname = $1 and c.relkind in ('r', 'p') and not c.relispartition
   order by c.relname, a.attnum`

function kindOf(c: ColumnRow, linkable: boolean): FieldKind {
  if (linkable) return 'link'
  if (c.enum_options) return 'select'
  if (['text', 'varchar', 'bpchar'].includes(c.base_type)) return c.meta_kind ?? 'text'
  if (['int2', 'int4', 'int8', 'numeric', 'float4', 'float8'].includes(c.base_type)) return 'number'
  if (c.base_type === 'bool') return 'checkbox'
  if (c.base_type === 'date') return 'date'
  if (c.base_type === 'timestamptz') return 'datetime'
  return 'other'
}

export async function loadTables(db: Db, schema: string): Promise<Table[]> {
  const { rows } = await db.query<ColumnRow>(COLUMNS, [schema])
  const views = await db.query<View & { table_name: string }>(
    'select id::text, table_name, name, config from tabloom_meta.views where schema_name = $1 order by id', [schema])

  const primaryKeys = new Map<string, string>()
  for (const c of rows) if (c.pk && c.pk_columns === 1) primaryKeys.set(c.table_name, c.field_name!)

  const tables = new Map<string, Table>()
  for (const c of rows) {
    let table = tables.get(c.table_name)
    if (!table) {
      table = { name: c.table_name, primaryKey: primaryKeys.get(c.table_name) ?? null, labelField: null, fields: [], views: [] }
      tables.set(c.table_name, table)
    }
    if (c.field_name === null) continue
    const linkable = c.link_table !== null && primaryKeys.get(c.link_table) === c.link_column
    const kind = kindOf(c, linkable)
    const field: Field = {
      name: c.field_name,
      kind,
      pgType: c.pg_type,
      primaryKey: c.pk,
      readonly: c.generated || kind === 'other' || (c.pk && c.has_default),
      required: c.required && !c.has_default && !c.generated,
    }
    if (kind === 'select') {
      field.options = c.enum_options ?? c.meta_options ?? []
      field.fixedOptions = c.enum_options !== null
    }
    if (kind === 'link') field.linkTable = c.link_table!
    table.fields.push(field)
    if (!table.labelField && (kind === 'text' || kind === 'longtext')) table.labelField = field.name
  }
  for (const { table_name, id, name, config } of views.rows) tables.get(table_name)?.views.push({ id, name, config })
  return [...tables.values()]
}

export class Catalog {
  readonly schema: string
  readonly tables: Table[]
  constructor(schema: string, tables: Table[]) {
    this.schema = schema
    this.tables = tables
  }

  static async load(db: Db, schema: string) {
    return new Catalog(schema, await loadTables(db, schema))
  }

  table(name: string): Table {
    const table = this.tables.find((t) => t.name === name)
    if (!table) throw new UserError(`找不到表格「${name}」，它可能已被改名或刪除。`, 404)
    return table
  }

  field(table: Table, name: string): Field {
    const field = table.fields.find((f) => f.name === name)
    if (!field) throw new UserError(`「${table.name}」沒有「${name}」這個欄位。`, 404)
    return field
  }

  /** 已加上引號、可以放進 SQL 的表格名稱。 */
  ref(table: Table | string) {
    return `${quote(this.schema)}.${quote(typeof table === 'string' ? table : table.name)}`
  }

  incomingLinks(target: string) {
    return this.tables.flatMap((t) => t.fields.filter((f) => f.linkTable === target).map((f) => ({ table: t, field: f })))
  }
}

/** 欄位改名（to 有值）或刪除（to 為 null）後，同步更新檢視裡的引用。 */
export async function rewriteViews(db: Db, schema: string, table: Table, from: string, to: string | null) {
  const swap = <T extends { field: string }>(items: T[]) =>
    items.flatMap((i) => (i.field !== from ? [i] : to === null ? [] : [{ ...i, field: to }]))
  for (const view of table.views) {
    const config: ViewConfig = {
      ...view.config,
      filters: swap(view.config.filters),
      sorts: swap(view.config.sorts),
      hidden: view.config.hidden.flatMap((f) => (f !== from ? [f] : to === null ? [] : [to])),
    }
    await db.query('update tabloom_meta.views set config = $1 where id = $2 and schema_name = $3', [config, view.id, schema])
  }
}
