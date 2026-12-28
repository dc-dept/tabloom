import type pg from 'pg'
import { canSplit, canSplitBy, ruleFields, ruleText, type Field, type Split, type SplitPreview, type SplitSuggestion, type Table } from '../shared/types.ts'
import { Catalog, labelFieldOf } from './catalog.ts'
import { limitsOn } from './limits.ts'
import { quote, type Db } from './db.ts'
import { UserError } from './errors.ts'
import { checkUnused } from './formulas.ts'
import { createRule } from './rules.ts'
import { checkNoCells, createTable, lookupsOf, rollupsOf, setNote } from './schema.ts'

// 把一直重複的內容（例如每筆訂單都抄一次的客戶電話）搬到新的表，原本的表改成連過去，
// 再把搬走的欄位帶回來顯示，所以畫面和之前一樣，但以後只要改一個地方。

const SAMPLES = 5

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
  for (const f of moved) {
    if (!differing[f.name] || conflicts.length >= SAMPLES) continue
    const { rows } = await db.query<{ by: string; choices: { value: string; count: number }[] }>(
      `with v as (select ${keyOf(by)} as k, ${pick(textOf(by, valueOf(by)))} as by, ${valueOf(f)} as v, count(*) as n, min(${pk}) as first
                    from ${ref} where ${filled(by)} and ${valueOf(f)} is not null group by 1, 3)
       select (array_agg(by order by n desc, v))[1] as by, json_agg(json_build_object('value', ${textOf(f, 'v')}, 'count', n) order by n desc, v) as choices
         from v group by k having count(*) > 1 order by min(first) limit ${SAMPLES - conflicts.length}`)
    conflicts.push(...rows.map((r) => ({ by: r.by, field: f.name, choices: r.choices })))
  }

  let orphans = 0
  if (moved.length) {
    const some = moved.map((f) => (f.kind === 'checkbox' ? quote(f.name) : `${valueOf(f)} is not null`)).join(' or ')
    const { rows: [r] } = await db.query<{ n: string }>(`select count(*) as n from ${ref} where (${filled(by)}) is not true and (${some})`)
    orphans = Number(r!.n)
  }
  const { rows: merged } = await db.query<{ names: string }>(
    `select string_agg(distinct ${valueOf(by)}::text collate "C", '、') as names from ${ref} where ${filled(by)}
      group by ${keyOf(by)} having count(distinct ${valueOf(by)}) > 1 order by min(${pk}) limit ${SAMPLES}`)
  const { rows: samples } = await db.query<(string | null)[]>({
    text: `select ${[by, ...moved].map((f) => textOf(f, pick(valueOf(f)))).join(', ')} from ${ref} where ${filled(by)} group by ${keyOf(by)} order by min(${pk}) limit ${SAMPLES}`,
    rowMode: 'array',
  })
  return {
    rows: Number(sums![1] ?? 0), groups: Number(sums![0]), link: link.name, differing, conflicts, orphans, samples,
    lost: orphans + moved.reduce((n, f) => n + differing[f.name]!, 0),
    // 沒勾選不算空白。
    filled: others.reduce((n, f, i) => n + (moved.includes(f) && f.kind !== 'checkbox' ? Number(sums![3 + i * 2] ?? 0) : 0), 0),
    merged: merged.map((m) => m.names),
  }
}

/** 搬走之後會壞掉的東西，先請使用者處理。 */
async function checkMovable(tx: Db, cat: Catalog, table: Table, by: Field, link: Field, moving: Field[]) {
  const names = moving.map((f) => f.name)
  for (const f of moving) {
    checkUnused(table, f.name)
    checkNoCells(cat, table, f)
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
  const limited = (await limitsOn(cat, table)).filter((l) => !l.limit.hidden).map((l) => l.email)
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
  for (const { user, limit } of await cat.meta.limits(from.name)) if (limit.hidden) await cat.meta.saveLimit(to, user, { match: 'all', filters: [], hidden: true })
}

/** 回傳新表的名稱。acceptLoss 是使用者看過預覽後，同意會消失的內容有幾處。 */
export async function splitTable(tx: pg.PoolClient, cat: Catalog, table: Table, split: Split, rawName: string, acceptLoss: number) {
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
    select ${columns.map((f) => (f === by ? textOf(f, pick(valueOf(f))) : pick(valueOf(f)))).join(', ')} from ${ref} where ${filled(by)} group by ${keyOf(by)} order by min(${quote(table.primaryKey!)})`)

  // 先用暫時的名稱，因為原本的欄位還在。
  let temporary = 'tabloom_link'
  while (table.fields.some((f) => f.name === temporary)) temporary += '_'
  const now = quote(temporary)
  await tx.query(`alter table ${ref} add column ${now} bigint`)
  await tx.query(`update ${ref} set ${now} = n.new_id from (select id as new_id, ${keyOf(by)} as new_key from ${to}) n where ${keyOf(by).replace(quote(by.name), `${ref}.${quote(by.name)}`)} = n.new_key`)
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
  return name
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
      return agree > 1 && values.size > 1 && seen - agree <= Math.max(1, seen / 4) && odd <= Math.max(1, filled / 10)
    })
    // 只有分類跟著走，而且好幾組是同一類，例如「2 樓」都是筆電，多半是碰巧，也沒有要抄的內容。
    if (follow.every((f) => f.kind === 'select' && kinds.get(f.name)! < repeated.length)) return
    // 帶動最多欄位的優先；一樣多時取排在前面的，名冊通常先寫名稱。
    if (follow.length > (best?.fields.length ?? 0)) best = { by: by.name, fields: follow.map((f) => f.name) }
  })
  return best
}
