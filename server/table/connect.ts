import type pg from 'pg'
import { canAddName, canConnect, canLookUp, isBorrowed, ruleFields, ruleText, type ConnectPreview, type Field, type ConnectSuggestion, type SameAs, type Table, mostlyIn, sameThing, tablesLike, type FieldHint, type NameMatch, type LinkBack } from '../../shared/types.ts'
import { Catalog } from './catalog.ts'
import { similarFinder } from '../../shared/import/match.ts'
import { quote, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { checkUnused } from './formulas.ts'
import { checkUnlimited, limitsOn, newlySeen } from '../access/limits.ts'
import { checkUnsealed } from '../access/sealing.ts'
import { codesOf, textExpr, valueExpr } from '../row/rows.ts'
import { addLinks, checkName, checkNoCells, lookupsOf, renameField, rollupsOf, setNote } from './schema.ts'

// 原本用打字的欄位（例如客戶名稱），改成從已經有的表裡挑。用名稱對應，不分大小寫，也不看前後的空白。

const SAMPLES = 8
/** 找不到的最多列出幾個。 */
const MISSING = 500
/** 名單再長就不猜是哪一筆，用搜尋的挑。 */
const NAMES = 20_000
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

/** 一格寫了好幾個時，用頓號、逗號、分號或換行隔開。 */
const SEPARATOR = String.raw`\s*[、,，;；\n]\s*`

/** 每一筆提到了誰：t 是原本那一筆，v 是打的內容，k 用來比對。 */
const mentions = (ref: string, field: Field, many: boolean) => {
  const text = `t.${quote(field.name)}::text`
  return `select t, btrim(p) as v, lower(btrim(p)) as k from ${ref} t cross join lateral ${many ? `regexp_split_to_table(${text}, '${SEPARATOR}')` : `(select ${text})`} x(p) where btrim(p) <> ''`
}

/** 每個編號是哪一筆；名稱已經有的以名稱為準。 */
const byCode = (cat: Catalog, target: Table, label: string, codes: string[]) =>
  `select k, min(id) as id, count(distinct id) as n from (${codes.map((c) => `select ${keyOf(c)} as k, ${quote(target.primaryKey!)}::text as id from ${cat.ref(target)} where ${filled(c)}`).join(' union all ')}) c
    where not exists (select from ${cat.ref(target)} where ${keyOf(label)} = c.k) group by 1`

/** 對方的每個名稱是哪一筆；同名的有好幾筆時不知道是哪一筆，所以不對應。$1 是使用者指出寫法不同的，比編號優先。 */
const named = (cat: Catalog, target: Table, label: string, codes: string[] = []) =>
  `select ${keyOf(label)} as k, min(${quote(target.primaryKey!)}::text) as id, count(*) as n from ${cat.ref(target)} where ${filled(label)} group by 1
   union all select distinct on (1) lower(btrim(s.value)), s.id, 1 from json_to_recordset($1::json) as s(value text, id text)
    where not exists (select from ${cat.ref(target)} where ${keyOf(label)} = lower(btrim(s.value)))
   ${codes.length ? `union all select * from (${byCode(cat, target, label, codes)}) b where not exists (select from json_to_recordset($1::json) as s(value text) where lower(btrim(s.value)) = b.k)` : ''}`

export async function previewConnect(db: Db, cat: Catalog, table: Table, field: Field, to: string, many = false, same: SameAs[] = []): Promise<ConnectPreview> {
  const { target, label } = resolve(cat, table, field, to), codes = codesOf(target)
  const { rows: [r] } = await db.query<{ found: string; missing: string; ambiguous: string; values: string; several: string; foundSamples: string[] | null; missingSamples: { value: string; rows: number }[] | null; ambiguousSamples: string[] | null }>(
    `with mine as (select k, min(v collate "C") as v, count(*) as rows from (${mentions(cat.ref(table), field, many)}) m group by 1),
          theirs as (${named(cat, target, label, codes)}),
          both_ as (select v, rows, coalesce(n, 0) as n from mine left join theirs using (k))
     select coalesce(sum(rows) filter (where n = 1), 0) as found, coalesce(sum(rows) filter (where n = 0), 0) as missing, coalesce(sum(rows) filter (where n > 1), 0) as ambiguous,
            count(*) filter (where n = 0) as "values", coalesce(sum(rows) filter (where n = 0 and v ~ '${SEPARATOR}'), 0) as several,
            (select json_agg(json_build_object('value', v, 'rows', rows) order by rows desc, v) from (select v, rows from both_ where n = 0 order by rows desc, v limit ${MISSING}) s) as "missingSamples",
            (select array_agg(v) from (select left(v, 40) as v from both_ where n = 1 order by rows desc, v limit ${SAMPLES}) s) as "foundSamples",
            (select array_agg(v) from (select left(v, 40) as v from both_ where n > 1 order by rows desc, v limit ${SAMPLES}) s) as "ambiguousSamples"
       from both_`, [JSON.stringify(same)])
  const missing: ConnectPreview['missing']['samples'] = r!.missingSamples ?? []
  const { rows: names } = !missing.length ? { rows: [] } : await db.query<{ id: string; name: string }>(
    `select min(${quote(target.primaryKey!)}::text) as id, min(${quote(label)}::text collate "C") as name from ${cat.ref(target)} where ${filled(label)} group by ${keyOf(label)} having count(*) = 1 order by 2 limit ${NAMES + 1}`)
  if (names.length && names.length <= NAMES) {
    const near = similarFinder(names.map((n) => ({ text: n.name, item: n })))
    // 像好幾筆時不猜。
    for (const m of missing) { const like = near(m.value); if (like.length === 1) m.like = like[0]! }
  }
  // 寫得最多的最能看出會變怎樣。
  const { rows: cells } = await db.query<{ v: string }>(`select btrim(${quote(field.name)}::text) as v from ${cat.ref(table)} where ${filled(field.name)} group by 1 order by length(btrim(${quote(field.name)}::text)) desc, btrim(${quote(field.name)}::text) collate "C" limit 2`)
  const both = many || table.limit || target.limit ? [] : target.fields.filter((f) => canLookUp(f) && !isBorrowed(f) && f.name !== label && table.fields.some((x) => x !== field && x.name === f.name && !x.primaryKey && !isBorrowed(x)))
  const twins = []
  for (const f of both.slice(0, 5)) {
    const { rows } = await db.query<{ name: string; mine: string; theirs: string | null; total: string }>(
      `with theirs as (${named(cat, target, label, codes)}),
            pairs as (select btrim(t.${quote(field.name)}::text) as name, nullif(btrim(${textExpr(cat, table, cat.field(table, f.name), 't')}), '') as mine, nullif(btrim(${textExpr(cat, target, f, 'o')}), '') as theirs
              from ${cat.ref(table)} t left join theirs n on n.k = ${keyOf(field.name).replace('btrim(', 'btrim(t.')} and n.n = 1 left join ${cat.ref(target)} o on o.${quote(target.primaryKey!)}::text = n.id)
       select name, mine, theirs, count(*) over () as total from pairs where mine is not null and mine is distinct from theirs order by name, mine limit 30`, [JSON.stringify(same)])
    twins.push({ field: f.name, differ: Number(rows[0]?.total ?? 0), samples: rows.map(({ name, mine, theirs }) => ({ name, mine, theirs })) })
  }
  const { rows: [any] } = await db.query<{ any: boolean }>(`select exists (select from ${cat.ref(target)} where ${filled(label)}) as any`)
  return {
    twins, cells: cells.map((c) => c.v), label, codes, empty: !any!.any, found: Number(r!.found), names: r!.foundSamples ?? [], several: Number(r!.several),
    missing: { rows: Number(r!.missing), values: Number(r!.values), samples: missing },
    ambiguous: { rows: Number(r!.ambiguous), samples: r!.ambiguousSamples ?? [] },
    // 其他欄位一定要填時，只有名稱加不進去。
    canAdd: canAddName(target),
    seenBy: missing.length ? await newlySeen(cat, table, field.name, target, label) : [],
  }
}

/** 只看前幾筆，用來提示；實際的數字由 previewConnect 算。 */
const SCAN = 10_000

/** 這幾欄各打了哪些名稱。 */
async function typedIn(db: Db, cat: Catalog, table: Table, fields: Field[]) {
  if (!fields.length) return []
  const { rows } = await db.query<(string | null)[]>({
    text: `select ${fields.map((f) => `nullif(btrim(${quote(f.name)}::text), '')`).join(', ')} from ${cat.ref(table)} limit ${SCAN}`, rowMode: 'array' })
  const pieces = (v: string) => v.split(/\s*[、,，;；\n]\s*/).filter(Boolean)
  return fields.map((f, i) => {
    const cells = rows.flatMap((r) => r[i] ?? [])
    // 有些格子寫了好幾個，就拆開來看。
    const many = !!table.primaryKey && f.kind === 'text' && !f.required && cells.some((c) => pieces(c).length > 1)
    const filled = many ? cells.flatMap(pieces) : cells
    const values = new Map(filled.map((v) => [v.toLowerCase(), v]))
    // 每一筆都不同的名稱是這張表自己的內容，不是在提到別張表。
    return { field: f.name, values, many, own: f.name === table.labelField && values.size === filled.length }
  })
}

/** 這些名稱裡，對方剛好各有一筆的是哪些。 */
async function knownIn(db: Db, cat: Catalog, target: Table, names: string[]) {
  const codes = codesOf(target)
  const { rows } = await db.query<{ k: string }>(`select ${keyOf(target.labelField!)} as k from ${cat.ref(target)} where ${keyOf(target.labelField!)} = any($1) group by 1 having count(*) = 1
    ${codes.length ? `union select k from (${byCode(cat, target, target.labelField!, codes)}) b where n = 1 and k = any($1)` : ''}`, [names])
  return new Set(rows.map((r) => r.k))
}
const canPick = (t: Table) => !!t.primaryKey && !!t.labelField && !t.limit

/** 找出哪一欄打的內容，其實大多已經在另一張表裡。 */
export async function suggestConnect(db: Db, cat: Catalog, table: Table): Promise<ConnectSuggestion | null> {
  const fields = table.fields.filter((f) => canConnect(f) && !table.rules.some((r) => ruleFields(r).includes(f.name)) && !table.views.some((v) => v.config.by === f.name))
  const targets = cat.tables.filter((t) => t !== table && canPick(t))
  if (!fields.length || !targets.length) return null
  const typed = (await typedIn(db, cat, table, fields)).filter((t) => !t.own && t.values.size > 1)
  if (!typed.length) return null
  const all = [...new Set(typed.flatMap((t) => [...t.values.keys()]))]
  let best: ConnectSuggestion | null = null
  for (const target of targets) {
    const names = await knownIn(db, cat, target, all)
    for (const { field, values, many } of typed) {
      const found = [...values.keys()].filter((v) => names.has(v))
      if (!mostlyIn({ found: found.length, values: values.size }) || (best && found.length <= best.found)) continue
      best = { field, to: target.name, values: values.size, found: found.length, example: values.get(found[0]!)!, ...(many && { many }) }
    }
  }
  return best
}

/** 這一欄打的名稱，在每張表各找得到幾個；最吻合的排前面。 */
export async function namesIn(db: Db, cat: Catalog, table: Table, field: Field): Promise<NameMatch[]> {
  if (!canConnect(field)) return []
  const [typed] = await typedIn(db, cat, table, [field])
  if (!typed!.values.size) return []
  const matches: NameMatch[] = []
  for (const t of cat.tables.filter((t) => t !== table && canPick(t))) {
    const { size: found } = await knownIn(db, cat, t, [...typed!.values.keys()])
    if (found) matches.push({ to: t.name, values: typed!.values.size, found })
  }
  return matches.sort((a, b) => b.found - a.found)
}

/** 新的欄位還沒有內容，就看別張表同樣名稱的欄位：已經從哪張表挑的，或打的名稱大多在名稱相近的那張表裡。 */
export async function hintFor(db: Db, cat: Catalog, name: string): Promise<FieldHint | null> {
  const alike = cat.tables.flatMap((table) => table.fields.filter((f) => !isBorrowed(f) && sameThing(f.name, name)).map((field) => ({ table, field })))
  const linked = alike.find(({ field }) => field.linkTable && cat.tables.some((t) => t.name === field.linkTable && canPick(t)))
  if (linked) return { table: linked.table.name, field: linked.field.name, linked: true, to: linked.field.linkTable!, values: 0, found: 0 }
  const like = tablesLike(name, cat.tables).filter(canPick)
  let best: FieldHint | null = null
  for (const { table, field } of like.length ? alike.filter(({ field }) => canConnect(field)).slice(0, 5) : []) {
    const [typed] = await typedIn(db, cat, table, [field])
    for (const t of like) {
      if (t === table || !typed!.values.size) continue
      const { size: found } = await knownIn(db, cat, t, [...typed!.values.keys()])
      if (mostlyIn({ found, values: typed!.values.size }) && found > (best?.found ?? 0)) best = { table: table.name, field: field.name, linked: false, to: t.name, values: typed!.values.size, found }
    }
  }
  return best
}

/** add 表示對不到的先加到對方那張表；acceptLoss 是使用者看過預覽後，同意變成空白的筆數。 */
export async function connectField(tx: pg.PoolClient, cat: Catalog, table: Table, field: Field, to: string, add: boolean, acceptLoss: number, same: SameAs[] = [], many = false,
  /** 復原時已經知道這幾筆原本挑了哪些，不用名稱對應。 */
  exact: { id: string; links: string[] }[] = [],
  /** 使用者看過提醒，知道這些人會多看到內容。 */ told: string[] = [],
  /** 不是管理者時，把程式的名稱換掉；told 也是換過的。 */ hush = (who: string[]) => who) {
  checkUnsealed('改成連結', field)
  const { target, label } = resolve(cat, table, field, to), codes = codesOf(target)
  const ref = cat.ref(table)
  const rule = table.rules.find((r) => ruleFields(r).includes(field.name))
  if (rule) throw new UserError(`這個欄位有一條規則：${ruleText(rule)}。請先到「避免重複或撞期」移除，再改成連結。`, 409)
  checkUnused(table, field.name)
  checkNoCells(cat, table, field)
  await checkUnlimited(cat, table, field.name)
  const board = table.views.find((v) => v.config.by === field.name)
  if (board) throw new UserError(`「${board.name}」用「${field.name}」來排列，改成連結後就不能用了。請先刪除那個畫面，或改用別的欄位。`, 409)
  const shown = [...lookupsOf(cat, table, field).map((l) => l.table.name), ...rollupsOf(cat, table, field).map((r) => r.table)]
  if (shown.length) throw new UserError(`「${shown[0]}」正在顯示或統計這張表的「${field.name}」，請先移除那個欄位。`, 409)
  if (many && field.required) throw new UserError(`「${field.name}」一定要填，改成可以挑好幾個後就不能再這樣要求。`, 409)
  // 先鎖表再檢查，確保看過的資料就是要換掉的資料。
  await tx.query(`lock table ${ref} in access exclusive mode`)
  await tx.query(`lock table ${cat.ref(target)} in share row exclusive mode`)
  // tabloom 自己設定的欄位權限，改完會重新套用。
  const managed = (await cat.meta.limits(table.name)).map((l) => l.username)
  const { rows: [r] } = await tx.query<{ checked: boolean; granted: boolean }>(
    `select exists (select from pg_constraint k where k.conrelid = a.attrelid and k.contype in ('c', 'f', 'u', 'x') and a.attnum = any(k.conkey)) as checked,
            exists (select from pg_attribute x, aclexplode(x.attacl) g where x.attrelid = a.attrelid and pg_get_userbyid(g.grantee) <> all($3::name[])) as granted
       from pg_attribute a where a.attrelid = $1::regclass and a.attname = $2`, [ref, field.name, managed])
  if (r!.checked) throw new UserError(`資料庫替「${field.name}」設定了限制條件，改成連結後會失效。請資料庫管理者處理。`, 409)
  if (r!.granted) throw new UserError(`資料庫裡有人只能使用「${table.name}」的部分欄位，所以不能改成連結。請資料庫管理者處理。`, 409)

  if (same.length) {
    const { rows } = await tx.query(`select from ${cat.ref(target)} where ${quote(target.primaryKey!)}::text = any($1)`, [same.map((x) => x.id)])
    if (rows.length !== new Set(same.map((x) => x.id)).size) throw new UserError('挑選的那一筆已經不在了，請重新打開再試一次。', 409)
  }
  const preview = await previewConnect(tx, cat, table, field, to, many, same)
  if (add && !preview.canAdd) throw new UserError(`「${target.name}」還有其他一定要填的欄位，或你不能新增，所以不能自動加進去。`, 409)
  const lost = preview.ambiguous.rows + (add ? 0 : preview.missing.rows)
  if (lost > acceptLoss) throw new UserError(`有 ${lost} 筆對不到，會變成空白。請看過列出的內容後再試一次。`, 409)
  const news = add ? hush(preview.seenBy).filter((who) => !told.includes(who)) : []
  if (news.length) throw new UserError(`${news.join('、')} 原本看不到「${table.name}」的部分內容，把名稱加到「${target.name}」後就會看到。請確認後再試一次。`, 409)
  const mine = mentions(ref, field, many)
  const theirs = named(cat, target, label, codes)
  if (add) {
    // 這一欄打的都是編號時，新加的也是編號，不能只放進名稱。
    const { rows: [how] } = await tx.query<{ coded: boolean }>(codes.length ? `select exists (select from (${mine}) m join (${byCode(cat, target, label, codes)}) c using (k)) and not exists (select from (${mine}) m join ${cat.ref(target)} on ${keyOf(label)} = m.k) as coded` : 'select false as coded')
    const both = how!.coded && !cat.field(target, codes[0]!).readonly
    await tx.query(`insert into ${cat.ref(target)} (${[label, ...(both ? [codes[0]!] : [])].map(quote).join(', ')})
      select ${both ? 'v, v' : 'v'} from (select k, min(v collate "C") as v, min(rank) as rank from (select *, row_number() over () as rank from (${mine}) x) m group by 1) m
       where not exists (select from (${theirs}) n where n.k = m.k) order by rank`, [JSON.stringify(same)])
  }
  if (many) {
    const via = await addLinks(tx, cat, table, field.name, target)
    await tx.query(`insert into ${cat.ref(via)} select distinct (m.t).${quote(table.primaryKey!)}, n.id::${cat.field(target, target.primaryKey!).pgType} from (${mine}) m join (${theirs}) n using (k) where n.n = 1 and (m.t).${quote(table.primaryKey!)}::text <> all ($2::text[])`, [JSON.stringify(same), exact.map((c) => c.id)])
    if (exact.length) await tx.query(`insert into ${cat.ref(via)} select c.id::${cat.field(table, table.primaryKey!).pgType}, l::${cat.field(target, target.primaryKey!).pgType} from jsonb_to_recordset($1::jsonb) c(id text, links text[]) cross join unnest(c.links) l on conflict do nothing`, [JSON.stringify(exact)])
    await tx.query(`alter table ${ref} drop column ${quote(field.name)}`)
    if (field.note) await setNote(tx, cat, via, null, field.note)
    await cat.meta.keepLinkFilters(table.name, field.name, 'links')
    if (!table.layout.order) await cat.meta.saveLayout(table.name, { ...table.layout, order: table.fields.map((f) => f.name) })
    return
  }

  // 換成新的一欄，免得以前的修改紀錄把文字當成對方的編號。先用暫時的名稱，因為原本的還在。
  let temporary = 'tabloom_link'
  while (table.fields.some((f) => f.name === temporary)) temporary += '_'
  const { pgType } = cat.field(target, target.primaryKey!)
  await tx.query(`alter table ${ref} add column ${quote(temporary)} ${pgType}`)
  await tx.query(`update ${ref} r set ${quote(temporary)} = n.id::${pgType} from (${theirs}) n where n.n = 1 and ${keyOf(field.name).replace(quote(field.name), `r.${quote(field.name)}`)} = n.k`, [JSON.stringify(same)])
  if (exact.length) await tx.query(`update ${ref} r set ${quote(temporary)} = c.links[1]::${pgType} from jsonb_to_recordset($1::jsonb) c(id text, links text[]) where r.${quote(table.primaryKey!)}::text = c.id`, [JSON.stringify(exact)])
  const { rows: [blank] } = await tx.query<{ any: boolean }>(`select exists (select from ${ref} where ${quote(temporary)} is null) as any`)
  const required = field.required && !blank!.any
  await tx.query(`alter table ${ref} drop column ${quote(field.name)}`)
  await tx.query(`alter table ${ref} rename column ${quote(temporary)} to ${quote(field.name)}`)
  // 原本一定要填的仍然一定要填，所以也不能因為刪除對方而變成空白。
  await tx.query(`alter table ${ref} add foreign key (${quote(field.name)}) references ${cat.ref(target)} (${quote(target.primaryKey!)}) on delete ${required ? 'restrict' : 'set null'}
    ${required ? `, alter column ${quote(field.name)} set not null` : ''}`)
  await tx.query(`create index on ${ref} (${quote(field.name)})`)
  await cat.meta.saveField(table.name, field.name, 'link')
  if (field.note) await setNote(tx, cat, table.name, field, field.note)
  // 用對方的名稱比對，所以「是」「包含」這些條件照樣能用；其他的移除。
  await cat.meta.keepLinkFilters(table.name, field.name, 'link')
  if (!table.layout.order) await cat.meta.saveLayout(table.name, { ...table.layout, order: table.fields.map((f) => f.name) })
}

/** 太多筆時不能整次復原。 */
export const MAX_LINKS_BACK = 20_000, MAX_LINKS_IN_ROW = 2_000

/** 反悔時改回自己打字：每一筆換成對方的名稱，帶出來的欄位變成一般欄位。對方那張表不動。 */
export async function disconnectField(tx: pg.PoolClient, cat: Catalog, table: Table, field: Field): Promise<LinkBack | undefined> {
  if (!field.linkTable || field.primaryKey || field.lookup || (field.kind !== 'link' && !field.via)) throw new UserError(`「${field.name}」不是從另一張表挑選的欄位。`)
  if (!table.can.alter || !table.primaryKey) throw new UserError('只有建立這張表的人可以調整欄位。', 403)
  const target = cat.table(field.linkTable)
  const ref = cat.ref(table)
  const rule = table.rules.find((r) => ruleFields(r).includes(field.name))
  if (rule) throw new UserError(`這個欄位有一條規則：${ruleText(rule)}。請先到「避免重複或撞期」移除，再改回自己打字。`, 409)
  checkNoCells(cat, table, field)
  await checkUnlimited(cat, table, field.name)
  const board = table.views.find((v) => v.config.by === field.name)
  if (board) throw new UserError(`「${board.name}」用「${field.name}」來排列。請先刪除那個畫面，或改用別的欄位。`, 409)
  const shown = [...lookupsOf(cat, table, field).map((l) => l.table.name), ...rollupsOf(cat, table, field).map((r) => r.table)]
  if (shown.length) throw new UserError(`「${shown[0]}」正在顯示或統計這張表的「${field.name}」，請先移除那個欄位。`, 409)
  const brought = table.fields.filter((f) => f.lookup?.link === field.name)
  for (const f of brought) {
    const used = [...lookupsOf(cat, table, f).map((l) => l.table.name), ...rollupsOf(cat, table, f).map((r) => r.table)]
    if (used.length) throw new UserError(`「${used[0]}」正在顯示或統計這張表的「${f.name}」，請先移除那個欄位。`, 409)
  }
  // 欄位自己是機密的，改完還是；別張表的內容抄過來就不是了。
  checkUnsealed('改回文字', ...brought, field.sealed ? undefined : target.fields.find((f) => f.name === target.labelField))
  // 名稱會直接寫進這張表，看不到對方的人就會看到；帶出來的欄位也可能是更遠一張表的名稱。
  const written = [target, ...brought.flatMap((f) => { const { linkTable } = cat.field(target, f.lookup!.field); return linkTable ? [cat.table(linkTable)] : [] })]
  for (const t of written) {
    const { rows: [r] } = await tx.query<{ limited: boolean }>('select relrowsecurity as limited from pg_class where oid = $1::regclass', [cat.ref(t)])
    if (r!.limited || (await limitsOn(cat, t)).length) throw new UserError(`有些人看不到「${t.name}」的全部資料，改回文字後會看到原本看不到的內容，所以不能改。`, 409)
    const { rows: blind } = await tx.query('select from unnest($1::name[]) k where has_any_column_privilege(k, $2::regclass, \'select\') and not has_any_column_privilege(k, $3::regclass, \'select\')',
      [await cat.meta.keyRoles(), ref, cat.ref(t)])
    if (blind.length) throw new UserError(`有 AI 助理或其他系統看得到「${table.name}」但看不到「${t.name}」，改回文字後就會看到，所以不能改。請管理者先調整它看得到哪些表格。`, 409)
  }

  await tx.query(`lock table ${ref} in access exclusive mode`)
  let temporary = 'tabloom_text'
  while (table.fields.some((f) => f.name === temporary)) temporary += '_'
  const added = [{ name: temporary, type: 'text', value: textExpr(cat, table, field) },
    ...brought.map((f) => ({ name: f.name, type: f.kind === 'text' || f.kind === 'longtext' ? 'text' : f.pgType, value: valueExpr(cat, table, f) }))]
  await tx.query(`alter table ${ref} ${added.map((c) => `add column ${quote(c.name)} ${c.type}`).join(', ')}`)
  await tx.query(`update ${ref} r set ${added.map((c) => `${quote(c.name)} = (${c.value})::${c.type}`).join(', ')}`)
  // 先記下原本挑了哪些，同名的才接得回原本那一筆。
  const pk = `r.${quote(table.primaryKey!)}`
  const { rows: cells } = await tx.query<LinkBack['cells'][number]>(field.via
    ? `select ${pk}::text as id, r.${quote(temporary)} as now, array_agg(v.${quote(field.via.to)}::text) as links from ${ref} r join ${cat.ref(field.via.table)} v on v.${quote(field.via.from)} = ${pk} group by ${pk}, r.${quote(temporary)} limit ${MAX_LINKS_BACK + 1}`
    : `select ${pk}::text as id, r.${quote(temporary)} as now, array[r.${quote(field.name)}::text] as links from ${ref} r where r.${quote(field.name)} is not null limit ${MAX_LINKS_BACK + 1}`)
  await tx.query(field.via ? `drop table ${cat.ref(field.via.table)}` : `alter table ${ref} drop column ${quote(field.name)}`)
  await tx.query(`alter table ${ref} rename column ${quote(temporary)} to ${quote(field.name)}`)
  if (field.required) await tx.query(`alter table ${ref} alter column ${quote(field.name)} set not null`)
  for (const f of [field, ...brought]) if (f.note) await setNote(tx, cat, table.name, { name: f.name }, f.note)
  await cat.meta.saveField(table.name, field.name, 'text')
  await cat.meta.keepLinkFilters(table.name, field.name, 'text')
  for (const f of brought) await cat.meta.saveField(table.name, f.name, f.kind, f.fixedOptions || f.kind === 'person' ? [] : f.options)
  if (!table.layout.order) await cat.meta.saveLayout(table.name, { ...table.layout, order: table.fields.map((f) => f.name) })
  return cells.length > MAX_LINKS_BACK || cells.some((c) => c.links.length > MAX_LINKS_IN_ROW) ? undefined
    : { field: field.name, was: field.name, to: target.name, many: !!field.via, lookups: brought.map((f) => ({ name: f.name, field: f.lookup!.field })), cells }
}

/** 整次復原「改回自己打字」：每一筆接回原本挑的那幾筆，帶出來的欄位也回來。之後打了對不到的，或改過帶出來的內容時不給復原，免得弄丟。 */
export async function reconnectField(tx: pg.PoolClient, cat: Catalog, table: Table, back: LinkBack) {
  const other = `請改用欄位選單裡的「改成從另一張表挑選」。`
  const field = table.fields.find((f) => f.name === back.field)
  const target = cat.tables.find((t) => t.name === back.to)
  const brought = back.lookups.map((l) => table.fields.find((f) => f.name === l.name))
  if (!field || !target?.primaryKey || !target.labelField || !canConnect(field) || isBorrowed(field)
    || brought.some((f) => !f || f.primaryKey || f.readonly || isBorrowed(f) || f.linkTable) || back.lookups.some((l) => !target.fields.some((f) => f.name === l.field && canLookUp(f)))) {
    throw new UserError(`之後又調整過欄位，不能復原。${other}`, 409)
  }
  for (const f of brought) {
    const rule = table.rules.find((r) => ruleFields(r).includes(f!.name))
    if (rule) throw new UserError(`「${f!.name}」有一條規則：${ruleText(rule)}，所以不能復原。`, 409)
    checkUnused(table, f!.name)
    checkNoCells(cat, table, f!)
    const used = [...lookupsOf(cat, table, f!).map((l) => l.table.name), ...rollupsOf(cat, table, f!).map((r) => r.table)]
    if (used.length) throw new UserError(`「${used[0]}」正在顯示或統計這張表的「${f!.name}」，請先移除那個欄位。`, 409)
  }
  const ref = cat.ref(table), pk = quote(table.primaryKey!)
  await tx.query(`lock table ${ref} in access exclusive mode`)
  await tx.query(`lock table ${cat.ref(target)} in share row exclusive mode`)
  // 後來改過名稱的，照新的名稱對；沒改的，接回原本那一筆。
  const { rows: picked } = await tx.query<{ id: string; links: string[]; gone: boolean }>(
    `select c.id, c.links, exists (select from unnest(c.links) l where not exists (select from ${cat.ref(target)} n where n.${quote(target.primaryKey)}::text = l)) as gone from jsonb_to_recordset($1::jsonb) c(id text, now text, links text[]) join ${ref} r on r.${pk}::text = c.id and r.${quote(field.name)}::text is not distinct from c.now
      where cardinality(c.links) > 0`, [JSON.stringify(back.cells)])
  // 原本那一筆刪掉了，就算還有同名的也不是同一筆，不能改接過去。
  const gone = picked.filter((c) => c.gone).length
  if (gone) throw new UserError(`「${field.name}」有 ${gone} 筆原本挑的，已經從「${target.name}」刪掉了，所以不能復原。先到「${target.name}」救回來，或${other.slice(1)}`, 409)
  const exact = picked.map(({ id, links }) => ({ id, links }))
  const { rows: [r] } = await tx.query<{ lost: string }>(
    `select count(*) as lost from (${mentions(ref, field, back.many)}) m left join (${named(cat, target, target.labelField)}) n using (k) where n.n is distinct from 1 and (m.t).${pk}::text <> all ($2::text[])`,
    ['[]', exact.map((c) => c.id)])
  if (Number(r!.lost)) throw new UserError(`「${field.name}」有 ${r!.lost} 筆在「${target.name}」裡對不到，復原會變成空白。${other}`, 409)

  // 帶出來的欄位先換個名稱留著，確定內容都一樣才拿掉。
  const kept = back.lookups.map((l, i) => { let name = `tabloom_was_${i}`; while (table.fields.some((f) => f.name === name)) name += '_'; return { ...l, was: name } })
  await connectField(tx, cat, table, field, target.name, false, Number.MAX_SAFE_INTEGER, [], back.many, exact)
  for (const l of kept) {
    await tx.query(`alter table ${ref} rename column ${quote(l.name)} to ${quote(l.was)}`)
    await cat.meta.saveComputed(table.name, l.name, { kind: 'lookup', options: { link: field.name, field: l.field } })
  }
  if (!kept.length && back.was === field.name) return
  const now = await Catalog.load(tx, cat.schema, cat.meta)
  for (const l of kept) {
    const { rows: [d] } = await tx.query<{ n: string }>(`select count(*) as n from ${ref} r where nullif(r.${quote(l.was)}::text, '') is distinct from nullif((${valueExpr(now, now.table(table.name), now.field(now.table(table.name), l.name))})::text, '')`)
    if (Number(d!.n)) throw new UserError(`「${l.name}」有 ${d!.n} 筆和「${target.name}」裡的不一樣，復原會弄丟這些內容。${other}`, 409)
    const f = table.fields.find((x) => x.name === l.name)!
    if (f.note) await setNote(tx, now, table.name, now.field(now.table(table.name), l.name), f.note)
    await tx.query(`alter table ${ref} drop column ${quote(l.was)}`)
  }
  if (back.was === field.name) return
  const last = await Catalog.load(tx, cat.schema, cat.meta), mine = last.table(table.name)
  await renameField(tx, last, mine, last.field(mine, field.name), checkName(back.was, '欄位'))
}
