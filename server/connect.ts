import type pg from 'pg'
import { canConnect, ruleFields, ruleText, type ConnectPreview, type Field, type ConnectSuggestion, type SameAs, type Table } from '../shared/types.ts'
import type { Catalog } from './catalog.ts'
import { quote, type Db } from './db.ts'
import { UserError } from './errors.ts'
import { checkUnused } from './formulas.ts'
import { checkUnlimited } from './limits.ts'
import { lookupsOf, rollupsOf } from './schema.ts'

// 原本用打字的欄位（例如客戶名稱），改成從已經有的表裡挑。用名稱對應，不分大小寫，也不看前後的空白。

const SAMPLES = 8
/** 名單太長就不列出來挑。 */
const NAMES = 500
const keyOf = (column: string) => `lower(btrim(${quote(column)}::text))`
const filled = (column: string) => `btrim(${quote(column)}::text) <> ''`

function resolve(cat: Catalog, table: Table, field: Field, to: string) {
  const target = cat.table(to)
  if (!canConnect(field)) throw new UserError(`「${field.name}」這種欄位不能改成連結。`)
  if (target.name === table.name) throw new UserError('不能連到自己這張表。')
  if (!target.primaryKey) throw new UserError(`「${target.name}」沒有單一欄位的主鍵，不能建立連結。`)
  if (!target.labelField) throw new UserError(`「${target.name}」沒有文字欄位可以用來對應。`)
  return { target, label: target.labelField }
}

/** 對方的每個名稱是哪一筆；同名的有好幾筆時不知道是哪一筆，所以不對應。 */
const named = (cat: Catalog, target: Table, label: string) =>
  `select ${keyOf(label)} as k, min(${quote(target.primaryKey!)}::text) as id, count(*) as n from ${cat.ref(target)} where ${filled(label)} group by 1`

export async function previewConnect(db: Db, cat: Catalog, table: Table, field: Field, to: string): Promise<ConnectPreview> {
  const { target, label } = resolve(cat, table, field, to)
  const { rows: [r] } = await db.query<{ found: string; missing: string; ambiguous: string; values: string; missingSamples: { value: string; rows: number }[] | null; ambiguousSamples: string[] | null }>(
    `with mine as (select ${keyOf(field.name)} as k, min(btrim(${quote(field.name)}::text) collate "C") as v, count(*) as rows from ${cat.ref(table)} where ${filled(field.name)} group by 1),
          theirs as (${named(cat, target, label)}),
          both_ as (select v, rows, coalesce(n, 0) as n from mine left join theirs using (k))
     select coalesce(sum(rows) filter (where n = 1), 0) as found, coalesce(sum(rows) filter (where n = 0), 0) as missing, coalesce(sum(rows) filter (where n > 1), 0) as ambiguous,
            count(*) filter (where n = 0) as "values",
            (select json_agg(json_build_object('value', v, 'rows', rows) order by rows desc, v) from (select v, rows from both_ where n = 0 order by rows desc, v limit ${SAMPLES}) s) as "missingSamples",
            (select array_agg(v) from (select left(v, 40) as v from both_ where n > 1 order by rows desc, v limit ${SAMPLES}) s) as "ambiguousSamples"
       from both_`)
  const { rows: names } = await db.query<{ id: string; name: string }>(
    `select min(${quote(target.primaryKey!)}::text) as id, min(${quote(label)}::text collate "C") as name from ${cat.ref(target)} where ${filled(label)} group by ${keyOf(label)} having count(*) = 1 order by 2 limit ${NAMES + 1}`)
  return {
    names: names.length > NAMES ? [] : names, label, found: Number(r!.found),
    missing: { rows: Number(r!.missing), values: Number(r!.values), samples: r!.missingSamples ?? [] },
    ambiguous: { rows: Number(r!.ambiguous), samples: r!.ambiguousSamples ?? [] },
    // 其他欄位一定要填時，只有名稱加不進去。
    canAdd: target.can.insert && !target.limit && !target.fields.some((f) => f.required && f.name !== label),
  }
}

/** 只看前幾筆，用來提示；實際的數字由 previewConnect 算。 */
const SCAN = 10_000

/** 找出哪一欄打的內容，其實大多已經在另一張表裡。 */
export async function suggestConnect(db: Db, cat: Catalog, table: Table): Promise<ConnectSuggestion | null> {
  const fields = table.fields.filter((f) => canConnect(f) && !table.rules.some((r) => ruleFields(r).includes(f.name)) && !table.views.some((v) => v.config.by === f.name))
  const targets = cat.tables.filter((t) => t !== table && t.primaryKey && t.labelField && !t.limit)
  if (!fields.length || !targets.length) return null
  const { rows } = await db.query<(string | null)[]>({
    text: `select ${fields.map((f) => `nullif(btrim(${quote(f.name)}::text), '')`).join(', ')} from ${cat.ref(table)} limit ${SCAN}`, rowMode: 'array' })
  const typed = fields.map((f, i) => {
    const filled = rows.flatMap((r) => r[i] ?? [])
    const values = new Map(filled.map((v) => [v.toLowerCase(), v]))
    // 每一筆都不同的名稱是這張表自己的內容，不是在提到別張表。
    return { field: f.name, values, own: f.name === table.labelField && values.size === filled.length }
  }).filter((t) => !t.own && t.values.size > 1)
  if (!typed.length) return null
  const all = [...new Set(typed.flatMap((t) => [...t.values.keys()]))]
  let best: ConnectSuggestion | null = null
  for (const target of targets) {
    const { rows: known } = await db.query<{ k: string }>(`select ${keyOf(target.labelField!)} as k from ${cat.ref(target)} where ${keyOf(target.labelField!)} = any($1) group by 1 having count(*) = 1`, [all])
    const names = new Set(known.map((r) => r.k))
    for (const { field, values } of typed) {
      const found = [...values.keys()].filter((v) => names.has(v))
      // 剛好有一兩個相同不算，大部分都要對得到。
      if (found.length < 2 || found.length * 10 < values.size * 6 || (best && found.length <= best.found)) continue
      best = { field, to: target.name, values: values.size, found: found.length, example: values.get(found[0]!)! }
    }
  }
  return best
}

/** add 表示對不到的先加到對方那張表；acceptLoss 是使用者看過預覽後，同意變成空白的筆數。 */
export async function connectField(tx: pg.PoolClient, cat: Catalog, table: Table, field: Field, to: string, add: boolean, acceptLoss: number, same: SameAs[] = []) {
  const { target, label } = resolve(cat, table, field, to)
  const ref = cat.ref(table)
  const rule = table.rules.find((r) => ruleFields(r).includes(field.name))
  if (rule) throw new UserError(`這個欄位有一條規則：${ruleText(rule)}。請先到「避免重複或撞期」移除，再改成連結。`, 409)
  checkUnused(table, field.name)
  await checkUnlimited(cat, table, field.name)
  const board = table.views.find((v) => v.config.by === field.name)
  if (board) throw new UserError(`「${board.name}」用「${field.name}」來排列，改成連結後就不能用了。請先刪除那個檢視，或改用別的欄位。`, 409)
  const shown = [...lookupsOf(cat, table, field).map((l) => l.table.name), ...rollupsOf(cat, table, field).map((r) => r.table)]
  if (shown.length) throw new UserError(`「${shown[0]}」正在顯示或統計這張表的「${field.name}」，請先移除那個欄位。`, 409)
  // 先鎖表再檢查，確保看過的資料就是要換掉的資料。
  await tx.query(`lock table ${ref} in access exclusive mode`)
  await tx.query(`lock table ${cat.ref(target)} in share row exclusive mode`)
  const { rows: [r] } = await tx.query<{ checked: boolean; granted: boolean }>(
    `select exists (select from pg_constraint k where k.conrelid = a.attrelid and k.contype in ('c', 'f', 'u', 'x') and a.attnum = any(k.conkey)) as checked,
            exists (select from pg_attribute x where x.attrelid = a.attrelid and x.attacl is not null) as granted
       from pg_attribute a where a.attrelid = $1::regclass and a.attname = $2`, [ref, field.name])
  if (r!.checked) throw new UserError(`資料庫替「${field.name}」設定了限制條件，改成連結後會失效。請資料庫管理者處理。`, 409)
  if (r!.granted) throw new UserError(`資料庫裡有人只能使用「${table.name}」的部分欄位，所以不能改成連結。請資料庫管理者處理。`, 409)

  // 先把寫法不同的改成和對方一樣，之後就和其他的一起對應。
  // 這一欄之後會換掉，先當成文字就不受長度與選項的限制。
  if (same.length) await tx.query(`alter table ${ref} alter column ${quote(field.name)} drop default, alter column ${quote(field.name)} type text using ${quote(field.name)}::text`)
  for (const { value, id } of same) {
    const { rowCount } = await tx.query(`update ${ref} set ${quote(field.name)} = t.name from (select ${quote(label)}::text as name from ${cat.ref(target)} where ${quote(target.primaryKey!)}::text = $2) t where ${keyOf(field.name)} = lower(btrim($1))`, [value, id])
    if (!rowCount) throw new UserError(`「${value}」或挑選的那一筆已經不在了，請重新打開再試一次。`, 409)
  }
  const preview = await previewConnect(tx, cat, table, field, to)
  if (add && !preview.canAdd) throw new UserError(`「${target.name}」還有其他一定要填的欄位，或你不能新增，所以不能自動加進去。`, 409)
  const lost = preview.ambiguous.rows + (add ? 0 : preview.missing.rows)
  if (lost > acceptLoss) throw new UserError(`有 ${lost} 筆對不到，會變成空白。請看過列出的內容後再試一次。`, 409)
  if (add) {
    await tx.query(`insert into ${cat.ref(target)} (${quote(label)})
      select v from (select ${keyOf(field.name)} as k, min(btrim(${quote(field.name)}::text) collate "C") as v, min(${table.primaryKey ? quote(table.primaryKey) : 'ctid'}) as first from ${ref} where ${filled(field.name)} group by 1) mine
       where not exists (select from ${cat.ref(target)} t where ${keyOf(label).replace(quote(label), `t.${quote(label)}`)} = mine.k) order by first`)
  }

  // 換成新的一欄，免得以前的修改紀錄把文字當成對方的編號。先用暫時的名稱，因為原本的還在。
  let temporary = 'tabloom_link'
  while (table.fields.some((f) => f.name === temporary)) temporary += '_'
  const { pgType } = cat.field(target, target.primaryKey!)
  await tx.query(`alter table ${ref} add column ${quote(temporary)} ${pgType}`)
  await tx.query(`update ${ref} r set ${quote(temporary)} = n.id::${pgType} from (${named(cat, target, label)}) n where n.n = 1 and ${keyOf(field.name).replace(quote(field.name), `r.${quote(field.name)}`)} = n.k`)
  const { rows: [blank] } = await tx.query<{ any: boolean }>(`select exists (select from ${ref} where ${quote(temporary)} is null) as any`)
  const required = field.required && !blank!.any
  await tx.query(`alter table ${ref} drop column ${quote(field.name)}`)
  await tx.query(`alter table ${ref} rename column ${quote(temporary)} to ${quote(field.name)}`)
  // 原本一定要填的仍然一定要填，所以也不能因為刪除對方而變成空白。
  await tx.query(`alter table ${ref} add foreign key (${quote(field.name)}) references ${cat.ref(target)} (${quote(target.primaryKey!)}) on delete ${required ? 'restrict' : 'set null'}
    ${required ? `, alter column ${quote(field.name)} set not null` : ''}`)
  await tx.query(`create index on ${ref} (${quote(field.name)})`)
  await cat.meta.saveField(table.name, field.name, 'link')
  // 用對方的名稱比對，所以「是」「包含」這些條件照樣能用；其他的移除。
  await cat.meta.keepLinkFilters(table.name, field.name)
  if (!table.layout.order) await cat.meta.saveLayout(table.name, { ...table.layout, order: table.fields.map((f) => f.name) })
}
