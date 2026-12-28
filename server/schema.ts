import { CONVERTIBLE, type ConvertPreview, type EditableKind, type Field, type FieldKind, type Table } from '../shared/types.ts'
import { rewriteViews, type Catalog } from './catalog.ts'
import { quote, type Db } from './db.ts'
import { UserError } from './errors.ts'

const PG_TYPE: Record<Exclude<EditableKind, 'link'>, string> = {
  text: 'text', longtext: 'text', select: 'text',
  number: 'numeric', checkbox: 'boolean', date: 'date', datetime: 'timestamptz',
}

const MAX_OPTIONS = 200

/** 名稱直接當成 PostgreSQL 的名稱使用，所以要符合它的長度限制（超過會被默默截斷）。 */
function checkName(raw: string, what: string) {
  const name = raw.trim()
  if (!name) throw new UserError(`請輸入${what}名稱。`)
  if (/[\u0000-\u001f\u007f]/.test(name)) throw new UserError(`${what}名稱不能包含控制字元。`)
  if (Buffer.byteLength(name) > 63) throw new UserError(`${what}名稱太長，最多約 21 個中文字或 63 個英文字母。`)
  return name
}

function checkOptions(raw: string[]) {
  const options = raw.map((o) => o.trim()).filter(Boolean)
  if (new Set(options).size !== options.length) throw new UserError('選項名稱不能重複。')
  if (options.length > MAX_OPTIONS) throw new UserError(`選項最多 ${MAX_OPTIONS} 個。`)
  return options
}

async function saveFieldMeta(db: Db, schema: string, table: string, field: string, kind: FieldKind, options: string[] = []) {
  await db.query('delete from tabloom_meta.fields where schema_name = $1 and table_name = $2 and field_name = $3', [schema, table, field])
  if (kind === 'longtext' || kind === 'select') {
    await db.query('insert into tabloom_meta.fields values ($1, $2, $3, $4, $5)', [schema, table, field, kind, JSON.stringify(options)])
  }
}

export async function createTable(db: Db, cat: Catalog, rawName: string) {
  const name = checkName(rawName, '表格')
  await db.query(`create table ${cat.ref(name)} (
    id bigint generated always as identity primary key,
    ${quote('名稱')} text
  )`)
  // 清掉同名舊表（可能在 tabloom 之外被刪除）留下的設定。
  await forgetTable(db, cat.schema, name)
  return name
}

export async function renameTable(db: Db, cat: Catalog, table: Table, rawName: string) {
  const name = checkName(rawName, '表格')
  if (name === table.name) return name
  await db.query(`alter table ${cat.ref(table)} rename to ${quote(name)}`)
  await forgetTable(db, cat.schema, name)
  for (const meta of ['fields', 'views']) {
    await db.query(`update tabloom_meta.${meta} set table_name = $3 where schema_name = $1 and table_name = $2`, [cat.schema, table.name, name])
  }
  return name
}

export async function dropTable(db: Db, cat: Catalog, table: Table) {
  const links = cat.incomingLinks(table.name).filter((l) => l.table.name !== table.name)
  if (links.length) {
    const list = links.map((l) => `「${l.table.name}」的「${l.field.name}」`).join('、')
    throw new UserError(`還有欄位連到這張表：${list}。請先刪除這些欄位。`, 409)
  }
  await db.query(`drop table ${cat.ref(table)}`)
  await forgetTable(db, cat.schema, table.name)
}

async function forgetTable(db: Db, schema: string, table: string) {
  for (const meta of ['fields', 'views']) {
    await db.query(`delete from tabloom_meta.${meta} where schema_name = $1 and table_name = $2`, [schema, table])
  }
}

export interface NewField { name: string; kind: EditableKind; options?: string[]; linkTable?: string }

export async function addField(db: Db, cat: Catalog, table: Table, spec: NewField) {
  const name = checkName(spec.name, '欄位')
  if (spec.kind === 'link') {
    const target = cat.table(spec.linkTable ?? '')
    if (!target.primaryKey) throw new UserError(`「${target.name}」沒有單一欄位的主鍵，不能建立連結。`)
    const { pgType } = cat.field(target, target.primaryKey)
    // 刪除對方資料時，這裡變成空白，不會連帶刪除整筆。
    await db.query(`alter table ${cat.ref(table)} add column ${quote(name)} ${pgType}
      references ${cat.ref(target)} (${quote(target.primaryKey)}) on delete set null`)
    await db.query(`create index on ${cat.ref(table)} (${quote(name)})`)
  } else {
    await db.query(`alter table ${cat.ref(table)} add column ${quote(name)} ${PG_TYPE[spec.kind]}`)
  }
  await saveFieldMeta(db, cat.schema, table.name, name, spec.kind, checkOptions(spec.options ?? []))
  return name
}

export async function dropField(db: Db, cat: Catalog, table: Table, field: Field) {
  if (field.primaryKey) throw new UserError('主鍵用來辨識每一筆資料，不能刪除。')
  await db.query(`alter table ${cat.ref(table)} drop column ${quote(field.name)}`)
  await saveFieldMeta(db, cat.schema, table.name, field.name, 'text')
  await rewriteViews(db, cat.schema, table, field.name, null)
}

function checkConversion(field: Field, to: FieldKind) {
  if (field.primaryKey || field.readonly || field.fixedOptions || !CONVERTIBLE.includes(field.kind) || !CONVERTIBLE.includes(to)) {
    throw new UserError(`「${field.name}」不能轉換成這個類型。`)
  }
}

/** 轉換前先算出有幾筆會失敗，讓使用者決定要不要繼續。 */
export async function previewConversion(db: Db, cat: Catalog, table: Table, field: Field, to: EditableKind): Promise<ConvertPreview> {
  checkConversion(field, to)
  const col = quote(field.name)
  const { rows } = await db.query<{ total: string; failing: string; samples: string[] | null }>(
    `with bad as (
       select ${col}::text as v, not pg_input_is_valid(${col}::text, $1) as failed
         from ${cat.ref(table)} where coalesce(${col}::text, '') <> ''
     )
     select count(*) as total, count(*) filter (where failed) as failing,
            (select array_agg(v) from (select distinct left(v, 40) as v from bad where failed limit 5) s) as samples
       from bad`, [PG_TYPE[to as Exclude<EditableKind, 'link'>]])
  const r = rows[0]!
  return { total: Number(r.total), failing: Number(r.failing), samples: r.samples ?? [] }
}

export interface FieldChange {
  name?: string
  kind?: EditableKind
  /** was 是改名前的選項，已填的資料會跟著改。 */
  options?: { name: string; was?: string }[]
  /** 使用者看過預檢後同意清空的筆數。 */
  acceptLoss?: number
}

export async function changeField(db: Db, cat: Catalog, table: Table, field: Field, change: FieldChange) {
  const col = quote(field.name)
  const ref = cat.ref(table)
  const kind = change.kind ?? field.kind

  if (kind !== field.kind) {
    checkConversion(field, kind)
    const to = kind as Exclude<EditableKind, 'link'>
    // 先鎖表再預檢，確保檢查過的資料就是要轉換的資料。
    await db.query(`lock table ${ref} in access exclusive mode`)
    const { failing } = await previewConversion(db, cat, table, field, to)
    if (failing > (change.acceptLoss ?? 0)) {
      throw new UserError(`有 ${failing} 筆資料無法轉換，轉換後會變成空白。請確認後再試一次。`, 409)
    }
    if (PG_TYPE[to] !== PG_TYPE[field.kind as typeof to] || field.pgType !== PG_TYPE[to]) {
      await db.query(`alter table ${ref} alter column ${col} drop default`)
      await db.query(`alter table ${ref} alter column ${col} type ${PG_TYPE[to]}
        using case when pg_input_is_valid(${col}::text, '${PG_TYPE[to]}') then ${col}::text::${PG_TYPE[to]} end`)
    }
  }

  let options = field.options ?? []
  if (kind === 'select') {
    if (change.options) {
      if (field.fixedOptions) throw new UserError('這些選項由資料庫的 enum 型別定義，不能在這裡修改。')
      options = checkOptions(change.options.map((o) => o.name))
      const renames = change.options.filter((o) => o.was !== undefined && o.name.trim() && o.was !== o.name.trim())
      if (renames.length) {
        // 一次更新，讓兩個選項互換名稱也正確。
        const cases = renames.map((_, i) => `when $${i * 2 + 1} then $${i * 2 + 2}`).join(' ')
        await db.query(`update ${ref} set ${col} = case ${col} ${cases} else ${col} end
          where ${col} = any($${renames.length * 2 + 1}::text[])`,
          [...renames.flatMap((o) => [o.was, o.name.trim()]), renames.map((o) => o.was)])
      }
    }
    if (field.kind !== 'select') {
      // 由其他類型轉來：把現有的值都收進選項。
      const { rows } = await db.query<{ v: string }>(
        `select distinct ${col} as v from ${ref} where coalesce(${col}, '') <> '' order by 1 limit ${MAX_OPTIONS + 1}`)
      options = checkOptions([...new Set([...options, ...rows.map((r) => r.v.trim())])])
      await db.query(`update ${ref} set ${col} = nullif(btrim(${col}), '') where ${col} is distinct from nullif(btrim(${col}), '')`)
    }
  }

  let name = field.name
  if (change.name !== undefined && change.name.trim() !== field.name) {
    name = checkName(change.name, '欄位')
    await db.query(`alter table ${ref} rename column ${col} to ${quote(name)}`)
    await saveFieldMeta(db, cat.schema, table.name, field.name, 'text')
    await rewriteViews(db, cat.schema, table, field.name, name)
  }
  if (!field.fixedOptions) await saveFieldMeta(db, cat.schema, table.name, name, kind, options)
  if (kind !== field.kind) await dropStaleFilters(db, cat, table, field.name, name)
  return name
}

/** 換了類型之後，舊的篩選條件多半不再適用，直接移除。 */
async function dropStaleFilters(db: Db, cat: Catalog, table: Table, oldName: string, newName: string) {
  for (const view of table.views) {
    const names = new Set([oldName, newName])
    if (!view.config.filters.some((f) => names.has(f.field))) continue
    await db.query(
      `update tabloom_meta.views set config = jsonb_set(config, '{filters}',
         (select coalesce(jsonb_agg(f), '[]') from jsonb_array_elements(config -> 'filters') f where f ->> 'field' <> $2))
        where id = $1`, [view.id, newName])
  }
}
