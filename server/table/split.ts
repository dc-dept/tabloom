import { renameRules, withRules } from '../../shared/view/formRules.ts'
import type pg from 'pg'
import { canSplit, canSplitBy, ruleFields, ruleText, type Field, type Split, type SplitBack, type SplitPreview, type SplitSuggestion, type Table } from '../../shared/types.ts'
import { labelFieldOf } from '../../shared/import/csv.ts'
import { Catalog } from './catalog.ts'
import { limitsOn } from '../access/limits.ts'
import { checkUnsealed } from '../access/sealing.ts'
import { quote, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { disconnectField } from './connect.ts'
import { checkUnused } from './formulas.ts'
import { createRule } from './rules.ts'
import { checkNoCells, createTable, dropTable, lookupsOf, rollupsOf, setNote } from './schema.ts'

// 把一直重複的內容（例如每筆訂單都抄一次的客戶電話）搬到新的表，原本的表改成連過去，
// 再把搬走的欄位帶回來顯示，所以畫面和之前一樣，但以後只要改一個地方。

const SAMPLES = 5
/** 新表先列幾筆給他看。 */
const SHOWN = 100
/** 一次最多列出幾處不一致的，每一處最多列幾種寫法。 */
const CLASHES = 100
const CHOICES = 20
/** 拆開後會不一樣的格子太多時，就不能按「復原」。 */
export const MAX_BACK = 20_000

/** 看起來是空白的都當成沒有填。 */
function valueOf(f: Field) {
  const col = quote(f.name)
  if (f.kind === 'text' || f.kind === 'longtext') return `nullif(btrim(${col}), '')`
  if (f.kind === 'checkbox') return `coalesce(${col}, false)`
  if (f.kind === 'multi') return `nullif(${col}, '{}')`
  return f.fixedOptions || !['select', 'person'].includes(f.kind) ? col : `nullif(${col}, '')`
}
/** 是不是同一筆：不分大小寫，也不看前後的空白，和「不能重複」的規則相同。 */
const keyOf = (f: Field) => `lower(btrim(${quote(f.name)}::text))`
const filled = (f: Field) => `btrim(${quote(f.name)}::text) <> ''`
const textOf = (f: Field, sql: string) => (f.kind === 'multi' ? `array_to_string(${sql}, '、')` : `${sql}::text`)

/** 同一組裡最常見的內容；一樣多時固定取排在前面的，預覽和實際執行才會相同。 */
const firstId = (sql: string, way: 'asc' | 'desc' = 'asc') => `(array_agg(${sql} order by ${sql} ${way}))[1]`
const pick = (sql: string) => `mode() within group (order by ${sql})`

function resolve(cat: Catalog, table: Table, { by: name, fields }: Split) {
  if (!table.primaryKey) throw new UserError(`「${table.name}」沒有單一欄位的主鍵，只能檢視。`, 409)
  const by = cat.field(table, name)
  if (!canSplitBy(by)) throw new UserError(`「${name}」這種欄位不能用來拆成另一張表。`)
  const moved = table.fields.filter((f) => fields.includes(f.name) && f !== by)
  for (const f of fields) cat.field(table, f)
  const wrong = moved.find((f) => !canSplit(f))
  if (wrong) throw new UserError(`「${wrong.name}」不能搬到另一張表。`)
  // 新表裡代表一筆資料的欄位可能是名稱而不是代號，原本的表就用那一欄連過去，看起來才會和之前一樣。
  const link = labelFieldOf(table.fields.filter((f) => f === by || moved.includes(f)).map((f) => (f === by ? { name, kind: 'text' } : f)))!
  return { by, moved, link: cat.field(table, link) }
}

export async function previewSplit(db: Db, cat: Catalog, table: Table, split: Split): Promise<SplitPreview> {
  const { by, moved, link } = resolve(cat, table, split)
  const ref = cat.ref(table)
  const pk = quote(table.primaryKey!)
  const others = table.fields.filter((f) => f !== by && canSplit(f))
  const { rows: [sums] } = await db.query<(string | null)[]>({
    text: `select count(*), sum(n)${others.map((_, i) => `, count(*) filter (where d${i} > 1), sum(n - c${i}) filter (where c${i} > 0)`).join('')}
             from (select count(*) as n${others.map((f, i) => `, count(distinct ${valueOf(f)}) as d${i}, count(${valueOf(f)}) as c${i}`).join('')}
                     from ${ref} where ${filled(by)} group by ${keyOf(by)}) g`,
    rowMode: 'array',
  })
  const differing = Object.fromEntries(others.map((f, i) => [f.name, Number(sums![2 + i * 2])]))

  const conflicts: SplitPreview['conflicts'] = []
  // 只有流水號看得出哪一筆比較新。
  const numbered = cat.field(table, table.primaryKey!).kind === 'number'
  for (const f of moved) {
    if (!differing[f.name] || conflicts.length >= CLASHES) continue
    const { rows } = await db.query<SplitPreview['conflicts'][number]>(
      `with v as (select ${keyOf(by)} as k, ${pick(textOf(by, valueOf(by)))} as by, ${valueOf(f)} as v, count(*) as n, ${firstId(pk)} as first, ${firstId(pk, 'desc')} as last
                    from ${ref} where ${filled(by)} and ${valueOf(f)} is not null group by 1, 3),
            c as (select *, row_number() over (partition by k order by n desc, v) as at, row_number() over (partition by k order by last desc) = 1 as latest from v)
       select k as key, (array_agg(by order by n desc, v))[1] as by,
              (json_agg(json_strip_nulls(json_build_object('value', ${textOf(f, 'v')}, 'count', n, 'last', case when latest then ${numbered} end)) order by n desc, v) filter (where at <= ${CHOICES} or latest)) as choices
         from c group by k having count(*) > 1 order by ${firstId('first')} limit ${CLASHES - conflicts.length}`)
    conflicts.push(...rows.map((r) => ({ key: r.key, by: r.by, field: f.name, choices: r.choices })))
  }

  let orphans = 0
  if (moved.length) {
    const some = moved.map((f) => (f.kind === 'checkbox' ? quote(f.name) : `${valueOf(f)} is not null`)).join(' or ')
    const { rows: [r] } = await db.query<{ n: string }>(`select count(*) as n from ${ref} where (${filled(by)}) is not true and (${some})`)
    orphans = Number(r!.n)
  }
  const { rows: merged } = await db.query<{ names: string }>(
    `select string_agg(distinct ${valueOf(by)}::text collate "C", '、') as names from ${ref} where ${filled(by)}
      group by ${keyOf(by)} having count(distinct ${valueOf(by)}) > 1 order by ${firstId(pk)} limit ${SAMPLES}`)
  const { rows: shown } = await db.query<(string | null)[]>({
    text: `select ${keyOf(by)}, ${[by, ...moved].map((f) => textOf(f, pick(valueOf(f)))).join(', ')} from ${ref} where ${filled(by)} group by ${keyOf(by)} order by ${firstId(pk)} limit ${SHOWN}`,
    rowMode: 'array',
  })
  return {
    rows: Number(sums![1] ?? 0), groups: Number(sums![0]), link: link.name, differing, conflicts, orphans, samples: shown.map((r) => r.slice(1)), keys: shown.map((r) => r[0]!),
    lost: orphans + moved.reduce((n, f) => n + differing[f.name]!, 0),
    // 沒勾選不算空白。
    filled: others.reduce((n, f, i) => n + (moved.includes(f) && f.kind !== 'checkbox' ? Number(sums![3 + i * 2] ?? 0) : 0), 0),
    merged: merged.map((m) => m.names),
  }
}

/** 搬走之後會壞掉的東西，先請使用者處理。 */
async function checkMovable(tx: Db, cat: Catalog, table: Table, by: Field, link: Field, moving: Field[]) {
  const names = moving.map((f) => f.name)
  checkUnsealed('搬到別張表', ...moving)
  for (const f of moving) {
    checkUnused(table, f.name)
    checkNoCells(cat, table, f)
    if (f.ai) throw new UserError(`「${f.name}」是 AI 看「${f.ai.from}」填的，搬走以後就不會再更新。請先在它的選單選「這幾欄怎麼填」，按「不再由 AI 更新」。`, 409)
    const shown = [...lookupsOf(cat, table, f).map((l) => l.table.name), ...rollupsOf(cat, table, f).map((r) => r.table)]
    if (shown.length) throw new UserError(`「${shown[0]}」正在顯示或統計這張表的「${f.name}」，請先移除那個欄位。`, 409)
  }
  const rule = table.rules.find((r) => ruleFields(r).some((f) => names.includes(f)))
  if (rule) throw new UserError(`這些欄位有一條規則：${ruleText(rule)}。請先到「避免重複或撞期」移除。`, 409)
  const board = table.views.find((v) => v.config.by === by.name || v.config.by === link.name)
  if (board) throw new UserError(`「${board.name}」用「${board.config.by}」來排列，拆開後就不能用了。請先刪除那個畫面，或改用別的欄位。`, 409)

  await checkOpenTo(tx, cat, table, names, '拆開')
}

/** 新的表列出全部的內容，只看得到部分資料的人會因此看到原本看不到的；資料庫另外設的限制也搬不過去。 */
export async function checkOpenTo(tx: Db, cat: Catalog, table: Table, names: string[], what: '拆開' | '改') {
  const limited = (await limitsOn(cat, table, true)).filter((l) => !l.limit.hidden).map((l) => l.email)
  const { rows: [r] } = await tx.query<{ rows: boolean; columns: boolean; checked: boolean }>(
    `select c.relrowsecurity as rows, exists (select from pg_constraint k join pg_attribute a on a.attrelid = c.oid and a.attnum = any(k.conkey)
                                               where k.conrelid = c.oid and k.contype in ('c', 'f', 'u', 'x') and a.attname = any($2)) as checked, exists (select from pg_attribute a, aclexplode(a.attacl) x where a.attrelid = c.oid and x.grantee <> c.relowner) as columns
       from pg_class c where c.oid = $1::regclass`, [cat.ref(table), names])
  if (limited.length || r!.rows) {
    throw new UserError(`${limited.length ? limited.join('、') : '有些人'}只看得到「${table.name}」的部分資料，${what}了會看到原本看不到的內容。請先到「邀請同事、設定權限」取消限制，或把整張表藏起來。`, 409)
  }
  if (r!.checked) throw new UserError(`資料庫替這些欄位設定了限制條件，${what}了會失效，所以不能${what}。請資料庫管理者處理。`, 409)
  if (r!.columns) throw new UserError(`資料庫裡有人只能讀「${table.name}」的部分欄位，所以不能${what}。請資料庫管理者處理。`, 409)
}

/** 新的表和原本的表開放給同樣的人；建立時預設給的權限也要收回，原本看不到的人才不會看到。 */
export async function sameAccess(tx: Db, cat: Catalog, from: Table, to: string, { follow = false } = {}) {
  const { rows } = await tx.query<{ sql: string }>(
    `with s as (select * from pg_class where oid = $1::regclass), n as (select * from pg_class where oid = $2::regclass), who as (
       select 1 as step, 'revoke all on %s from %s' as what, x.grantee, null::text as privilege from n, aclexplode(n.relacl) x where x.grantee <> n.relowner
       union select 2, 'grant %3$s on %1$s to %2$s', x.grantee, x.privilege_type from s, n, aclexplode(coalesce(s.relacl, acldefault('r', s.relowner))) x
        where x.grantee <> n.relowner and x.privilege_type in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
     )
     select format(what, $2::text, case when grantee = 0 then 'public' else quote_ident(pg_get_userbyid(grantee)) end, privilege) as sql from who order by step`, [cat.ref(from), cat.ref(to)])
  for (const { sql } of rows) await tx.query(sql)
  // 明細表跟著寬表藏起來與開放，不另外記，重新開放寬表時才會一起回來。
  if (follow) return
  for (const { user, limit } of await cat.meta.savedLimits(from.name)) if (limit.hidden) await cat.meta.saveLimit(to, user, { match: 'all', filters: [], hidden: true })
}

/** 回傳新表的名稱，以及復原要用的內容。acceptLoss 是使用者看過預覽後，同意會消失的內容有幾處。 */
export async function splitTable(tx: pg.PoolClient, cat: Catalog, table: Table, split: Split, rawName: string, acceptLoss: number): Promise<{ name: string; back?: SplitBack }> {
  const { by, moved, link } = resolve(cat, table, split)
  const ref = cat.ref(table)
  // 先鎖表再檢查，確保看過的資料就是要搬的資料。
  await tx.query(`lock table ${ref} in access exclusive mode`)
  const moving = [by, ...moved]
  await checkMovable(tx, cat, table, by, link, moving)
  const { groups, lost } = await previewSplit(tx, cat, table, split)
  if (!groups) throw new UserError(`「${by.name}」都是空白的，沒有內容可以搬。`)
  if (lost > acceptLoss) throw new UserError(`有 ${lost} 處內容會消失，請看過列出的內容後再試一次。`, 409)

  const name = await createTable(tx, cat, rawName, false)
  const to = cat.ref(name)
  // 順序照原本的表；代表一筆資料的那一欄改成文字，因為新的表本身就是選項清單。
  const columns = table.fields.filter((f) => moving.includes(f))
  await tx.query(`alter table ${to} ${columns.map((f) => `add column ${quote(f.name)} ${f === by ? 'text' : f.pgType}`).join(', ')}`)
  for (const f of columns) if (f !== by && !f.fixedOptions) await cat.meta.saveField(name, f.name, f.kind, f.kind === 'person' ? [] : f.options)
  await tx.query(`insert into ${to} (${columns.map((f) => quote(f.name)).join(', ')})
    select ${columns.map((f) => (f === by ? textOf(f, pick(valueOf(f))) : pick(valueOf(f)))).join(', ')} from ${ref} where ${filled(by)} group by ${keyOf(by)} order by ${firstId(quote(table.primaryKey!))}`)

  await keepChosen(tx, cat, table, split, by, moved, to)

  // 先用暫時的名稱，因為原本的欄位還在。
  let temporary = 'tabloom_link'
  while (table.fields.some((f) => f.name === temporary)) temporary += '_'
  const now = quote(temporary)
  await tx.query(`alter table ${ref} add column ${now} bigint`)
  await tx.query(`update ${ref} set ${now} = n.new_id from (select id as new_id, ${keyOf(by)} as new_key from ${to}) n where ${keyOf(by).replace(quote(by.name), `${ref}.${quote(by.name)}`)} = n.new_key`)
  const back = await rememberSplit(tx, table, name, link, columns, `${ref} s left join ${to} n on n.id = s.${now}`)
  await tx.query(`alter table ${ref} ${moving.map((f) => `drop column ${quote(f.name)}`).join(', ')}`)
  await tx.query(`alter table ${ref} rename column ${now} to ${quote(link.name)}`)
  const { rows: [blank] } = await tx.query<{ any: boolean }>(`select exists (select from ${ref} where ${quote(link.name)} is null) as any`)
  // 原本一定要填的仍然一定要填，所以也不能因為刪除對方而變成空白。
  const required = (by.required || link.required) && !blank!.any
  await tx.query(`alter table ${ref} add foreign key (${quote(link.name)}) references ${to} (id) on delete ${required ? 'restrict' : 'set null'}
    ${required ? `, alter column ${quote(link.name)} set not null` : ''}`)
  await tx.query(`create index on ${ref} (${quote(link.name)})`)
  await sameAccess(tx, cat, table, name)
  // 說明跟著內容搬過去。
  for (const f of columns) if (f.note) await setNote(tx, cat, name, f, f.note)

  await cat.meta.saveField(table.name, link.name, 'link')
  for (const f of moving) if (f !== link) await cat.meta.saveComputed(table.name, f.name, { kind: 'lookup', options: { link: link.name, field: f.name } })
  await cat.meta.splitForms(table.name, by.name, link.name, moving.map((f) => f.name))
  // 帶回來的欄位會排到最後，所以記下原本的順序。
  if (!table.layout.order) await cat.meta.saveLayout(table.name, { ...table.layout, order: table.fields.map((f) => f.name) })

  // 同一個客戶之後也只會有一筆。
  const after = await Catalog.load(tx, cat.schema, cat.meta)
  await createRule(tx, after, after.table(name), { kind: 'unique', fields: [by.name] })
  return { name, ...(back && { back }) }
}

/** 使用者替不一致的內容挑好的，換掉最常出現的那一種。 */
async function keepChosen(tx: Db, cat: Catalog, table: Table, { keep = [] }: Split, by: Field, moved: Field[], to: string) {
  for (const f of moved) {
    const chosen = keep.filter((k) => k.field === f.name)
    if (!chosen.length) continue
    const keys = chosen.map((k) => k.key), values = chosen.map((k) => k.value.trim())
    const written = f.kind === 'text' || f.kind === 'longtext'
    if (written && values.some((v) => !v)) throw new UserError(`「${f.name}」有一格還沒打要留下的內容。`)
    const { rowCount } = await tx.query(written
      ? `update ${to} n set ${quote(f.name)} = c.v from unnest($1::text[], $2::text[]) c(k, v) where ${keyOf(by).replace(quote(by.name), `n.${quote(by.name)}`)} = c.k`
      : `update ${to} n set ${quote(f.name)} = s.v from (select distinct on (1) ${keyOf(by)} as k, ${valueOf(f)} as v from ${cat.ref(table)} join unnest($1::text[], $2::text[]) c(k, v) on c.k = ${keyOf(by)} and c.v = btrim(${textOf(f, valueOf(f))}) order by 1) s
          where ${keyOf(by).replace(quote(by.name), `n.${quote(by.name)}`)} = s.k`, [keys, values])
    if (rowCount !== new Set(keys).size) throw new UserError('內容剛剛被別人改過，請重新看一次再拆開。', 409)
  }
}

/** 拆開後會變得不一樣的格子，記下原本是什麼。 */
async function rememberSplit(tx: Db, table: Table, created: string, link: Field, columns: Field[], joined: string): Promise<SplitBack | undefined> {
  const cells: SplitBack['cells'] = []
  for (const f of columns) {
    const { rows } = await tx.query<SplitBack['cells'][number]>(
      `select s.${quote(table.primaryKey!)}::text as id, n.${quote(f.name)}::text as now, s.${quote(f.name)}::text as was from ${joined} where n.${quote(f.name)}::text is distinct from s.${quote(f.name)}::text limit ${MAX_BACK + 1 - cells.length}`)
    for (const r of rows) cells.push({ ...r, field: f.name })
    if (cells.length > MAX_BACK) return undefined
  }
  return { created, link: link.name, cells,
    fields: columns.map((f) => ({ name: f.name, type: f.pgType, kind: f.kind, options: f.fixedOptions ? [] : f.options ?? [], required: f.required })),
    forms: table.views.flatMap((v) => (v.config.form ? [{ view: v.id, form: v.config.form }] : [])) }
}

/** 拆表用的是管理者看到的內容，回給拆的人之前，拿掉他看不到的表單與題目。 */
export function seenBack(back: SplitBack, seen: Table): SplitBack {
  const names = new Set(seen.fields.map((f) => f.name))
  const only = (list: string[]) => list.filter((f) => names.has(f))
  return { ...back, forms: back.forms.filter((f) => seen.views.some((v) => v.id === f.view && v.kind === 'form'))
    .map(({ view, form }) => ({ view, form: { ...withRules(form, renameRules(form, (name) => (names.has(name) ? name : null))), fields: only(form.fields), required: only(form.required) } })) }
}

/** 整次復原：欄位搬回來，不一致的、空白的、沒搬過去的都回到原本的內容。拆開後才改過的格子留著改過的。 */
export async function undoSplit(tx: pg.PoolClient, cat: Catalog, table: Table, back: SplitBack, /** 復原的人看到的這張表。 */ seen: Table) {
  const other = '請改用欄位選單裡的「改回自己打字」。'
  const link = table.fields.find((f) => f.name === back.link && f.linkTable === back.created && !f.lookup && !f.via)
  const created = cat.tables.find((t) => t.name === back.created)
  const names = back.fields.map((f) => f.name)
  if (!link || !created || names.some((n) => n !== link.name && !table.fields.some((f) => f.name === n && f.lookup?.link === link.name))) throw new UserError(`拆開後又調整過欄位，不能整次復原。${other}`, 409)
  if (!created.can.alter) throw new UserError('只有建立這張表的人與管理者可以調整它。', 403)
  await tx.query(`lock table ${cat.ref(table)}, ${cat.ref(created)} in access exclusive mode`)
  const { rows: [extra] } = await tx.query<{ any: boolean }>(`select exists (select from ${cat.ref(created)} n where not exists (select from ${cat.ref(table)} s where s.${quote(link.name)} = n.id)) as any`)
  if (extra!.any || created.views.length || created.fields.some((f) => !f.primaryKey && !names.includes(f.name)) || cat.incomingLinks(created.name).length > 1) {
    throw new UserError(`「${created.name}」拆開後又加了別的內容，整次復原會弄丟它們。${other}`, 409)
  }
  await disconnectField(tx, cat, table, link)

  const ref = cat.ref(table)
  const pk = quote(table.primaryKey!)
  const free = await Catalog.load(tx, cat.schema, cat.meta)
  await dropTable(tx, free, free.table(created.name))
  for (const f of back.fields) {
    const col = quote(f.name)
    const mine = back.cells.filter((c) => c.field === f.name)
    const { rows: [type] } = await tx.query<{ sql: string | null }>(`select format_type(to_regtype($1::text), null) || coalesce(substring($1::text from '[(][0-9, ]+[)]'), '') as sql`, [f.type])
    if (!type!.sql) throw new UserError(`「${f.name}」原本的類型已經不在了，不能整次復原。${other}`, 400)
    // 先用文字比對，再換回原本的類型。
    await tx.query(`alter table ${ref} alter column ${col} type text using ${col}::text`)
    await tx.query(`update ${ref} r set ${col} = c.was from unnest($1::text[], $2::text[], $3::text[]) c(id, now, was) where r.${pk}::text = c.id and r.${col} is not distinct from c.now`,
      [mine.map((c) => c.id), mine.map((c) => c.now), mine.map((c) => c.was)])
    if (type!.sql !== 'text') await tx.query(`alter table ${ref} alter column ${col} type ${type!.sql} using ${col}::${type!.sql}`)
    if (f.required) {
      const { rows: [blank] } = await tx.query<{ any: boolean }>(`select exists (select from ${ref} where ${col} is null) as any`)
      if (!blank!.any) await tx.query(`alter table ${ref} alter column ${col} set not null`)
    }
    await cat.meta.saveField(table.name, f.name, f.kind, f.kind === 'person' ? [] : f.options)
  }
  await cat.meta.restoreForms(seen, back.forms)
}

/** 每張表只看前幾筆，用來提示哪裡可能值得拆開；實際的數字由 previewSplit 算。 */
const SCAN = 10_000

export async function suggestSplits(db: Db, cat: Catalog, only = cat.tables): Promise<(SplitSuggestion & { example: string; count: number })[]> {
  const found: (SplitSuggestion & { example: string; count: number })[] = []
  for (const table of only) {
    const fields = table.fields.filter(canSplit)
    if (!table.can.alter || !table.primaryKey || !fields.some(canSplitBy) || fields.length < 2) continue
    const { rows } = await db.query<(string | null)[]>({
      text: `select ${fields.map((f) => (canSplitBy(f) ? `nullif(${keyOf(f)}, '')` : textOf(f, valueOf(f)))).join(', ')} from ${cat.ref(table)} order by ${quote(table.primaryKey)} limit ${SCAN}`,
      rowMode: 'array',
    })
    const best = findSplit(fields, rows)
    // 只有日期跟著一樣，多半是同一天處理的（例如上次點檢），不是重複登記。
    // 部門底下剛好都是同一個人、同一種課剛好都是兩小時，也不是在重抄某個對象的資料。
    if (!best || best.fields.every((n) => { const { kind } = cat.field(table, n); return kind === 'date' || (kind === 'number' && !/價|費率|稅率|折/.test(n)) || /姓名|名字|^人員$|保管|存放/.test(n) })) continue
    const { rows: [most] } = await db.query<{ example: string; count: number }>(
      `select min(btrim(${quote(best.by)}::text) collate "C") as example, count(*)::int as count from ${cat.ref(table)} where ${filled(cat.field(table, best.by))} group by ${keyOf(cat.field(table, best.by))} order by 2 desc, 1 limit 1`)
    found.push({ table: table.name, ...best, ...most! })
  }
  return found
}

/** 找出哪一欄相同時，其他欄位也幾乎都相同。 */
export function findSplit(fields: Pick<Field, 'name' | 'kind' | 'pgType' | 'primaryKey' | 'readonly' | 'required'>[], rows: (string | null)[][]): Split | null {
  let best: Split | null = null
  fields.forEach((by, k) => {
    if (!canSplitBy(by)) return
    const groups = new Map<string, (string | null)[][]>()
    for (const r of rows) {
      if (!r[k]) continue
      const same = groups.get(r[k])
      if (same) same.push(r)
      else groups.set(r[k], [r])
    }
    const repeated = [...groups.values()].filter((g) => g.length > 1)
    const inRepeated = repeated.reduce((n, g) => n + g.length, 0)
    // 大部分的內容都要重複，拆開才有意義。
    if (repeated.length < 2 || inRepeated < 5 || inRepeated * 2 < rows.length) return
    const kinds = new Map<string, number>()
    const follow = fields.filter((f, c) => {
      if (c === k || f.kind === 'checkbox') return false
      let agree = 0, seen = 0, filled = 0, odd = 0
      const values = new Set<string>()
      for (const g of repeated) {
        const v = new Map<string, number>()
        for (const r of g) if (r[c] !== null) v.set(r[c]!, (v.get(r[c]!) ?? 0) + 1)
        const written = [...v.values()].reduce((a, b) => a + b, 0)
        if (written < 2) continue
        seen++
        filled += written
        odd += written - Math.max(...v.values())
        if (v.size > 1) continue
        agree++
        for (const x of v.keys()) values.add(x)
      }
      kinds.set(f.name, values.size)
      // 每一組都是同一個內容時，看不出和誰有關。偶爾寫錯的仍然算，那正是要整理的地方。
      // 名稱就寫著是誰的（「廠商」與「廠商電話」），抄錯多一點也算；不一致的拆開時會逐一挑。
      const named = f.name.startsWith(by.name.replace(/(編號|代號|代碼|名稱|姓名|名字)$/, '') || by.name)
      return agree > 1 && values.size > 1 && seen - agree <= Math.max(1, seen / (named ? 2 : 4)) && odd <= Math.max(1, filled / (named ? 4 : 10))
    })
    // 只有分類跟著走，而且好幾組是同一類，例如「2 樓」都是筆電，多半是碰巧，也沒有要抄的內容。
    if (follow.every((f) => f.kind === 'select' && kinds.get(f.name)! < repeated.length)) return
    // 帶動最多欄位的優先；一樣多時取排在前面的，名冊通常先寫名稱。
    if (follow.length > (best?.fields.length ?? 0)) best = { by: by.name, fields: follow.map((f) => f.name) }
  })
  return best
}
