import pg from 'pg'
import { splitMulti, canLookUp, canSingleOut, CONVERTIBLE, isBorrowed, rollupOps, ROLLUP_PERIODS, ruleFields, ruleText, type ConvertPreview, type CellValue, type EditableKind, type Field, type FieldKind, type Lookup, type Rollup, type Table } from '../../shared/types.ts'
import type { Catalog } from './catalog.ts'
import { inJson, readTexts } from './convertible.ts'
import { quote, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { checkUnused } from './formulas.ts'
import { checkNoLoop } from './chain.ts'
import { sameContent } from './follow.ts'
import { checkUnlimited, limitPairing, limitsOn, renameLimitValues } from '../access/limits.ts'
import { sharePairing } from '../access/roles.ts'
import { columnNames } from '../row/trash.ts'

export const PG_TYPE: Record<Exclude<EditableKind, 'link' | 'links'>, string> = {
  text: 'text', longtext: 'text', select: 'text', multi: 'text[]', person: 'text', image: 'text', file: 'text',
  number: 'numeric', checkbox: 'boolean', date: 'date', datetime: 'timestamptz',
}

const MAX_OPTIONS = 200

/** 名稱直接當成 PostgreSQL 的名稱使用，所以要符合它的長度限制（超過會被默默截斷）。 */
export function checkName(raw: string, what: string) {
  const name = raw.trim()
  if (!name) throw new UserError(`請輸入${what}名稱。`)
  if (/[\u0000-\u001f\u007f]/.test(name)) throw new UserError(`${what}名稱不能包含控制字元。`)
  // 瀏覽器會把網址裡的「.」與「..」當成目前與上一層的位置，之後就打不開。
  if (name === '.' || name === '..') throw new UserError(`${what}名稱不能是「${name}」。`)
  if (Buffer.byteLength(name) > 63) throw new UserError(`${what}名稱太長，最多約 21 個中文字或 63 個英文字母。`)
  return name
}

/** 要改回的內容用到已經拿掉的選項時，把選項加回來，才改得回去。 */
export async function reviveOptions(cat: Catalog, table: Table, values: Record<string, CellValue>[]) {
  if (!table.can.alter) return
  for (const f of table.fields) {
    if ((f.kind !== 'select' && f.kind !== 'multi') || f.fixedOptions || f.readonly) continue
    const wanted = values.flatMap((v) => (f.kind === 'multi' ? splitMulti(v[f.name] ?? null) : v[f.name] ? [String(v[f.name])] : []))
    const missing = [...new Set(wanted)].filter((o) => !f.options!.includes(o))
    if (!missing.length) continue
    const options = checkOptions([...f.options!, ...missing])
    // 攤開的欄位共用明細表那一欄的選項；寫在這張表會蓋掉「內容存在哪裡」，整欄就不見了。
    const { cell } = f
    for (const x of cell ? [cat.field(cat.table(cell.table), cell.value), ...table.fields.filter((o) => o.cell?.table === cell.table && o.cell.value === cell.value)] : [f]) x.options = options
    await cat.meta.saveField(cell?.table ?? table.name, cell?.value ?? f.name, f.kind, options)
  }
}

function checkOptions(raw: string[]) {
  const options = raw.map((o) => o.trim()).filter(Boolean)
  if (new Set(options).size !== options.length) throw new UserError('選項名稱不能重複。')
  if (options.length > MAX_OPTIONS) throw new UserError(`選項最多 ${MAX_OPTIONS} 個。`)
  return options
}

/** 帶出來與統計的欄位只存在設定資料庫，PostgreSQL 不會檢查能不能改。 */
export function checkCanAlter(table: Table) {
  if (!table.can.alter) throw new UserError('只有建立這張表的人可以調整欄位。', 403)
}

/** 說明存成 PostgreSQL 的註解，直接連線的工具也讀得到。via 是存放配對的表格；field 是 null 時是整張表的說明。 */
export async function setNote(db: Db, cat: Catalog, table: string, field: Pick<Field, 'name' | 'via'> | null, note: string) {
  const at = !field ? `table ${cat.ref(table)}` : field.via ? `table ${cat.ref(field.via.table)}` : `column ${cat.ref(table)}.${quote(field.name)}`
  await db.query(`comment on ${at} is ${note.trim() ? pg.escapeLiteral(note.trim()) : 'null'}`)
}

export async function saveNotes(db: Db, cat: Catalog, table: Table, notes: { table?: string; fields?: Record<string, string> }) {
  checkCanAlter(table)
  if (notes.table !== undefined) await setNote(db, cat, table.name, null, notes.table)
  for (const [name, note] of Object.entries(notes.fields ?? {})) {
    const field = cat.field(table, name)
    if (isBorrowed(field)) throw new UserError(`「${name}」的內容來自別張表，說明請寫在那張表。`)
    await setNote(db, cat, table.name, field, note)
  }
}

/** 帶出來的欄位不在資料庫裡，所以同名時 PostgreSQL 不會擋。 */
export function checkFree(table: Table, name: string) {
  if (table.fields.some((f) => f.name === name)) throw new UserError(`這張表已經有「${name}」這個欄位。`, 409)
}

export async function renameField(db: Db, cat: Catalog, table: Table, field: Field, name: string) {
  checkFree(table, name)
  if (!field.via && !isBorrowed(field)) await db.query(`alter table ${cat.ref(table)} rename column ${quote(field.name)} to ${quote(name)}`)
  await cat.meta.renameField(table.name, field.name, name)
  const now = (n: string) => (n === field.name ? name : n)
  await cat.meta.renameCells((c) => (c.table === table.name && [c.link, c.by, c.value].includes(field.name) ? { ...c, link: now(c.link), by: now(c.by), value: now(c.value) } : c))
  for (const { table: source, field: shown } of lookupsOf(cat, table, field)) {
    await cat.meta.saveComputed(source.name, shown.name, { kind: 'lookup', options: { ...shown.lookup!, field: name } })
    // 名稱照來源的，跟著改；已經有人用時，加上是從哪個連結來的。
    const { link } = shown.lookup!
    const next = [name, `${link}的${name}`].find((n) => Buffer.byteLength(n) <= 63 && !source.fields.some((f) => f.name === n))
    if (next && [field.name, `${link}的${field.name}`].includes(shown.name)) await renameField(db, cat, source, { ...shown, lookup: { ...shown.lookup!, field: name } }, next)
  }
  for (const { table: owner, name: shown, options: { total, link, during, only } } of rollupsOf(cat, table, field)) {
    await cat.meta.saveComputed(owner, shown, { kind: 'rollup', options: {
      table: table.name, link: link === field.name ? name : link, ...(total && { total: { ...total, field: total.field === field.name ? name : total.field } }),
      ...(during && { during: { ...during, field: during.field === field.name ? name : during.field } }),
      ...(only && { only: { ...only, field: only.field === field.name ? name : only.field } }) } })
  }
}

/** 別張表攤開的欄位存在這裡，刪掉或換類型就填不了了。field 沒給就是整張表。 */
export function checkNoCells(cat: Catalog, table: Table, field?: Field) {
  const used = cat.cellsIn(table.name).filter(({ cell }) => !field || [cell.link, cell.by, cell.value].includes(field.name))
  if (!used.length) return
  const names = used.slice(0, 3).map((u) => `「${u.field.name}」`).join('、')
  throw new UserError(`「${used[0]!.table.name}」的${names}${used.length > 3 ? `等 ${used.length} 欄` : ''}存在這裡，所以不能${field ? '這樣改' : '刪除'}。請先到「${used[0]!.table.name}」改回原本的樣子。`, 409)
}

/** 統計這張表（或其中一個欄位）的地方。 */
export const rollupsOf = (cat: Catalog, table: Table, field?: Field) => cat.tables.flatMap((t) => t.fields.flatMap(({ name, rollup }) =>
  (rollup?.table === table.name && (!field || rollup.link === field.name || rollup.total?.field === field.name || rollup.during?.field === field.name || rollup.only?.field === field.name) ? [{ table: t.name, name, options: rollup }] : [])))

const isTimeZone = (timeZone: string) => { try { new Intl.DateTimeFormat('sv', { timeZone }); return true } catch { return false } }

/** was 是要修改的欄位；沒有就新增。 */
export async function saveRollup(db: Db, cat: Catalog, table: Table, was: Field | null, rawName: string, rollup: Rollup) {
  checkCanAlter(table)
  const name = checkName(rawName, '欄位')
  const source = cat.table(rollup.table)
  if (!table.primaryKey || cat.field(source, rollup.link).linkTable !== table.name) throw new UserError(`「${source.name}」沒有用「${rollup.link}」連到這張表。`)
  if (rollup.total && !rollupOps(cat.field(source, rollup.total.field)).includes(rollup.total.op)) throw new UserError(`「${rollup.total.field}」不能這樣統計。`)
  if (rollup.during) {
    const { field: day, value, timeZone } = rollup.during
    if (!['date', 'datetime'].includes(cat.field(source, day).kind) || isBorrowed(cat.field(source, day))) throw new UserError(`「${day}」不是日期，不能只算一段時間。`)
    if (!ROLLUP_PERIODS.includes(value) || !isTimeZone(timeZone)) throw new UserError('看不懂要算哪一段時間。')
  }
  if (rollup.only && !canSingleOut(cat.field(source, rollup.only.field))) throw new UserError(`「${rollup.only.field}」不能用來只算其中一種。`)
  if (was && !was.rollup) throw new UserError(`「${was.name}」不是統計的欄位。`)
  checkNoLoop(cat, table, was, { rollup })
  if (name !== was?.name) {
    checkFree(table, name)
    if (was) await renameField(db, cat, table, was, name)
  }
  const kindOf = (r: Rollup) => (r.total ? cat.field(cat.table(r.table), r.total.field).kind : 'number')
  if (was && kindOf(was.rollup!) !== kindOf(rollup)) {
    // 原本是金額、改成日期時，別的地方拿它來加總就算不出來了。
    checkNotShown(cat, table, was)
    await cat.meta.dropFilters(table.name, name)
  }
  await cat.meta.saveComputed(table.name, name, { kind: 'rollup', options: rollup })
  return name
}

/** 從別張表帶出這個欄位的地方。 */
export const lookupsOf = (cat: Catalog, table: Table, field: Field) => cat.incomingLinks(table.name).flatMap(({ table: source, field: link }) =>
  source.fields.filter((f) => f.lookup?.link === link.name && f.lookup.field === field.name).map((f) => ({ table: source, field: f })))

/** 別的表帶出這個欄位（例如單價），又拿去計算時，刪掉或換類型就算不出來了。 */
function checkUnusedElsewhere(cat: Catalog, table: Table, field: Field) {
  for (const f of table.fields) if (f.lookup?.link === field.name) checkUnused(table, f.name)
  for (const l of lookupsOf(cat, table, field)) checkUnused(l.table, l.field.name)
}

/** 別張表還在帶出或統計這一欄。 */
export function checkNotShown(cat: Catalog, table: Table, field: Field) {
  const by = [...lookupsOf(cat, table, field).map((l) => ({ table: l.table.name, name: l.field.name })), ...rollupsOf(cat, table, field)][0]
  if (by) throw new UserError(`「${by.table}」的「${by.name}」用到「${field.name}」，請先移除那個欄位。`, 409)
}

/** 拿掉帶出來或統計的欄位；再從它帶出或統計的也一起拿掉，不然之後有同名的欄位時會突然跑回來。 */
async function forgetBorrowed(cat: Catalog, table: string, name: string) {
  const at = cat.tables.find((t) => t.name === table), field = at?.fields.find((f) => f.name === name)
  if (at && field) {
    at.fields = at.fields.filter((f) => f !== field)
    for (const l of lookupsOf(cat, at, field)) await forgetBorrowed(cat, l.table.name, l.field.name)
    for (const r of rollupsOf(cat, at, field)) await forgetBorrowed(cat, r.table, r.name)
  }
  await cat.meta.saveField(table, name, 'text')
  await cat.meta.rewriteViews(table, name, null)
}

/** 選擇要從連結對象帶出哪些欄位；沒選的就移除。 */
export async function setLookups(cat: Catalog, table: Table, link: Field, fields: string[]) {
  checkCanAlter(table)
  if (link.kind !== 'link') throw new UserError(`「${link.name}」不是連結欄位。`)
  const target = cat.table(link.linkTable!)
  const shown = table.fields.filter((f) => f.lookup?.link === link.name)
  for (const f of shown) if (!fields.includes(f.lookup!.field)) { checkUnused(table, f.name); checkNotShown(cat, table, f) }
  for (const f of shown) if (!fields.includes(f.lookup!.field)) await forgetBorrowed(cat, table.name, f.name)
  const taken = new Set(table.fields.filter((f) => !shown.includes(f) || fields.includes(f.lookup!.field)).map((f) => f.name))
  for (const field of new Set(fields)) {
    if (shown.some((f) => f.lookup!.field === field)) continue
    if (!canLookUp(cat.field(target, field))) throw new UserError(`「${field}」不能帶出來。`)
    checkNoLoop(cat, table, null, { lookup: { link: link.name, field } })
    // 名稱已經有人用時，加上是從哪個連結來的。
    let name = [field, `${link.name}的${field}`].find((n) => !taken.has(n) && Buffer.byteLength(n) <= 63)
    for (let i = 2; !name; i++) if (!taken.has(`${link.name.slice(0, 15)} ${i}`)) name = `${link.name.slice(0, 15)} ${i}`
    taken.add(name)
    await cat.meta.saveComputed(table.name, name, { kind: 'lookup', options: { link: link.name, field } })
  }
}

/** 帶出一欄並取好名稱；從 Excel 搬進來時，要沿用原本那一欄的名稱。 */
export async function addLookup(cat: Catalog, table: Table, rawName: string, lookup: Lookup) {
  checkCanAlter(table)
  const name = checkName(rawName, '欄位'), link = cat.field(table, lookup.link)
  checkFree(table, name)
  if (link.kind !== 'link') throw new UserError(`「${link.name}」不是連結欄位。`)
  if (!canLookUp(cat.field(cat.table(link.linkTable!), lookup.field))) throw new UserError(`「${lookup.field}」不能帶出來。`)
  checkNoLoop(cat, table, null, { lookup })
  await cat.meta.saveComputed(table.name, name, { kind: 'lookup', options: lookup })
  return name
}

/** starter 表示附上一個「名稱」欄位，讓新表格可以馬上填寫。 */
export async function createTable(db: Db, cat: Catalog, rawName: string, starter = true) {
  const name = checkName(rawName, '表格')
  await db.query(`create table ${cat.ref(name)} (
    id bigint generated always as identity primary key
    ${starter ? `, ${quote('名稱')} text` : ''}
  )`)
  // 清掉同名舊表（可能在 tabloom 之外被刪除）留下的設定。
  await cat.meta.forgetTable(name)
  return name
}

export async function renameTable(db: Db, cat: Catalog, table: Table, rawName: string) {
  const name = checkName(rawName, '表格')
  if (name === table.name) return name
  await db.query(`alter table ${cat.ref(table)} rename to ${quote(name)}`)
  await cat.meta.renameTable(table.name, name)
  await cat.meta.renameCells((c) => (c.table === table.name ? { ...c, table: name } : c))
  for (const r of rollupsOf(cat, table)) await cat.meta.saveComputed(r.table === table.name ? name : r.table, r.name, { kind: 'rollup', options: { ...r.options, table: name } })
  return name
}

/** 刪除前先確定沒有別的資料連到它；回傳要跟著刪除的明細表。 */
export function checkDroppable(cat: Catalog, table: Table): string[] {
  checkNoCells(cat, table)
  // 明細就是這張表的內容，跟著刪除；另外還有別的資料連到明細時才擋下來。
  const details = [...new Set(table.fields.flatMap((f) => f.cell?.table ?? []))]
  const links = [table.name, ...details].flatMap((name) => cat.incomingLinks(name)).filter((l) => l.table.name !== table.name && !details.includes(l.table.name))
  if (links.length) {
    const list = links.map((l) => `「${l.table.name}」的「${l.field.name}」`).join('、')
    throw new UserError(`還有欄位連到這張表：${list}。請先刪除這些欄位。`, 409)
  }
  return details
}

export async function dropTable(db: Db, cat: Catalog, table: Table) {
  const details = checkDroppable(cat, table)
  for (const f of table.fields) if (f.via) await db.query(`drop table ${cat.ref(f.via.table)}`)
  for (const name of details) {
    const detail = cat.table(name)
    for (const f of detail.fields) if (f.via) await db.query(`drop table ${cat.ref(f.via.table)}`)
    await db.query(`drop table ${cat.ref(name)}`)
    for (const r of rollupsOf(cat, detail)) if (r.table !== table.name) await forgetBorrowed(cat, r.table, r.name)
    await cat.meta.forgetTable(name)
  }
  await db.query(`drop table ${cat.ref(table)}`)
  for (const r of rollupsOf(cat, table)) if (r.table !== table.name) await forgetBorrowed(cat, r.table, r.name)
  await cat.meta.forgetTable(table.name)
}

export interface NewField { name: string; kind: EditableKind; options?: string[]; linkTable?: string }

/** 太長時 PostgreSQL 會自己截斷，可能剩下半個中文字或變成同名。 */
export function fit(name: string, bytes = 63) {
  while (Buffer.byteLength(name) > bytes) name = name.slice(0, -1)
  return name
}

/** 連到好幾筆：用標準的配對表格存放，兩邊任一筆刪除時配對跟著消失。 */
export async function addLinks(db: Db, cat: Catalog, table: Table, name: string, target: Table, was?: number) {
  checkCanAlter(table)
  if (!table.primaryKey) throw new UserError(`「${table.name}」沒有單一欄位的主鍵，不能建立連結。`)
  const { rows: used } = await db.query<{ name: string }>('select relname as name from pg_class where relnamespace = $1::regnamespace', [quote(cat.schema)])
  const base = fit(`${table.name}的${name}`, 58)
  let via = base
  for (let i = 2; used.some((r) => r.name === via); i++) via = `${base} ${i}`
  const column = (name: string, to: Table) => `${quote(name)} ${cat.field(to, to.primaryKey!).pgType} not null references ${cat.ref(to)} (${quote(to.primaryKey!)}) on delete cascade on update cascade`
  const [from, to] = [table.name, target.name === table.name ? fit(`連到的${target.name}`) : target.name]
  await db.query(`create table ${cat.ref(via)} (${column(from, table)}, ${column(to, target)}, primary key (${quote(from)}, ${quote(to)}))`)
  await db.query(`create index on ${cat.ref(via)} (${quote(to)})`)
  await cat.meta.saveComputed(table.name, name, { kind: 'links', options: { via, was } })
  // 已經有同事只看得到部分資料時，配對也要跟著限制。
  const limited = [...await limitsOn(cat, table), ...await limitsOn(cat, target)]
  for (const member of limited) await limitPairing(db, cat, { table: via, from, to }, table, target, member)
  await sharePairing(db, cat, via, table.name, target.name)
  return via
}

/** 只能挑一筆的連結改成可以挑好幾筆，原本挑好的都保留。 */
async function linkToMany(db: Db, cat: Catalog, table: Table, field: Field) {
  checkCanAlter(table)
  if (field.primaryKey || field.readonly) throw new UserError(`「${field.name}」不能改成挑好幾筆。`)
  const rule = table.rules.find((r) => ruleFields(r).includes(field.name))
  if (rule) throw new UserError(`這個欄位有一條規則：${ruleText(rule)}。請先到「避免重複或撞期」移除，再改成挑好幾筆。`, 409)
  await checkUnlimited(cat, table, field.name)
  // 對方有好幾筆時，帶出來的內容不知道是哪一筆的。
  for (const f of table.fields) if (f.lookup?.link === field.name) checkUnused(table, f.name)
  const ref = cat.ref(table)
  await db.query(`lock table ${ref} in access exclusive mode`)
  // 記下原本那一欄的編號，之前刪除的資料與修改紀錄才接得回來。
  const was = [...await columnNames(db, ref)].find(([, name]) => name === field.name)![0]
  const via = await addLinks(db, cat, table, field.name, cat.table(field.linkTable!), was)
  if (field.note) await setNote(db, cat, via, null, field.note)
  await db.query(`insert into ${cat.ref(via)} select ${quote(table.primaryKey!)}, ${quote(field.name)} from ${ref} where ${quote(field.name)} is not null`)
  await db.query(`alter table ${ref} drop column ${quote(field.name)}`)
  for (const f of table.fields) if (f.lookup?.link === field.name) await forgetBorrowed(cat, table.name, f.name)
  // 新的欄位會排到最後，所以記下原本的順序。
  if (!table.layout.order) await cat.meta.saveLayout(table.name, { ...table.layout, order: table.fields.map((f) => f.name) })
}

/** 挑了好幾個的有哪些；samples 是那幾筆的名稱。 */
async function severalLinked(db: Db, cat: Catalog, table: Table, field: Field): Promise<ConvertPreview> {
  const { via } = field
  const name = table.labelField ? `coalesce(nullif(btrim(r.${quote(table.labelField)}::text), ''), '#' || k.id::text)` : `'#' || k.id::text`
  const { rows: [r] } = await db.query<{ total: string; failing: string; samples: string[] | null }>(
    `with k as (select ${quote(via!.from)} as id, count(*) as n from ${cat.ref(via!.table)} group by 1)
     select (select count(*) from k) as total, (select count(*) from k where n > 1) as failing,
            (select array_agg(left(name, 40)) from (select ${name} as name from k join ${cat.ref(table)} r on r.${quote(table.primaryKey!)} = k.id where n > 1 order by k.id limit 8) s) as samples`)
  return { total: Number(r!.total), failing: Number(r!.failing), samples: r!.samples ?? [] }
}

/** 改回只挑一筆。還有挑了好幾筆的就不改，不替使用者決定留哪一個。 */
async function linkToOne(db: Db, cat: Catalog, table: Table, field: Field) {
  await checkUnlimited(cat, table, field.name)
  const ref = cat.ref(table), via = cat.ref(field.via!.table), target = cat.table(field.linkTable!)
  await db.query(`lock table ${ref}, ${via} in access exclusive mode`)
  const { failing } = await severalLinked(db, cat, table, field)
  if (failing) throw new UserError(`有 ${failing} 筆挑了好幾個。請先改成只剩一個，再改回只挑一個。`, 409)
  const { pgType } = cat.field(target, target.primaryKey!)
  await db.query(`alter table ${ref} add column ${quote(field.name)} ${pgType} references ${cat.ref(target)} (${quote(target.primaryKey!)}) on delete set null`)
  await db.query(`update ${ref} r set ${quote(field.name)} = v.${quote(field.via!.to)} from ${via} v where v.${quote(field.via!.from)} = r.${quote(table.primaryKey!)}`)
  await db.query(`drop table ${via}`)
  await db.query(`create index on ${ref} (${quote(field.name)})`)
  await cat.meta.saveField(table.name, field.name, 'link')
  if (field.note) await setNote(db, cat, table.name, { name: field.name }, field.note)
  await cat.meta.keepLinkFilters(table.name, field.name, 'link')
  if (!table.layout.order) await cat.meta.saveLayout(table.name, { ...table.layout, order: table.fields.map((f) => f.name) })
}

export async function addField(db: Db, cat: Catalog, table: Table, spec: NewField) {
  const name = checkName(spec.name, '欄位')
  checkFree(table, name)
  if (spec.kind === 'link' || spec.kind === 'links') {
    const target = cat.table(spec.linkTable ?? '')
    if (!target.primaryKey) throw new UserError(`「${target.name}」沒有單一欄位的主鍵，不能建立連結。`)
    if (spec.kind === 'links') {
      await addLinks(db, cat, table, name, target)
      return name
    }
    const { pgType } = cat.field(target, target.primaryKey)
    // 刪除對方資料時，這裡變成空白，不會連帶刪除整筆。
    await db.query(`alter table ${cat.ref(table)} add column ${quote(name)} ${pgType}
      references ${cat.ref(target)} (${quote(target.primaryKey)}) on delete set null`)
    await db.query(`create index on ${cat.ref(table)} (${quote(name)})`)
  } else {
    await db.query(`alter table ${cat.ref(table)} add column ${quote(name)} ${PG_TYPE[spec.kind]}`)
  }
  await cat.meta.saveField(table.name, name, spec.kind, checkOptions(spec.options ?? []))
  return name
}

/** 現在能不能刪除這一欄；不能的話說明原因。 */
export async function checkDroppableField(cat: Catalog, table: Table, field: Field) {
  if (field.primaryKey) throw new UserError('主鍵用來辨識每一筆資料，不能刪除。')
  if (isBorrowed(field)) {
    checkCanAlter(table)
    checkUnused(table, field.name)
    checkNotShown(cat, table, field)
    return
  }
  checkUnused(table, field.name)
  checkUnusedElsewhere(cat, table, field)
  checkNoCells(cat, table, field)
  await checkUnlimited(cat, table, field.name)
}

/** 刪除這一欄時，別張表帶出、統計它的欄位也會一起刪除，一層一層往下找；要和 dropField 一致。 */
export function goneWith(cat: Catalog, table: Table, field: Field): { table: Table; field: Field }[] {
  const found = [{ table, field }]
  const add = (name: string, shown: string) => {
    const at = cat.tables.find((t) => t.name === name), f = at?.fields.find((x) => x.name === shown)
    if (at && f && !found.some((g) => g.table === at && g.field === f)) found.push({ table: at, field: f })
  }
  if (!isBorrowed(field)) for (const f of table.fields) if (f.lookup?.link === field.name) add(table.name, f.name)
  for (let i = 0; i < found.length; i++) {
    const g = found[i]!
    for (const l of lookupsOf(cat, g.table, g.field)) add(l.table.name, l.field.name)
    for (const r of rollupsOf(cat, g.table, g.field)) add(r.table, r.name)
  }
  return found.slice(1)
}

export async function dropField(db: Db, cat: Catalog, table: Table, field: Field) {
  await checkDroppableField(cat, table, field)
  if (isBorrowed(field)) return forgetBorrowed(cat, table.name, field.name)
  await db.query(field.via ? `drop table ${cat.ref(field.via.table)}` : `alter table ${cat.ref(table)} drop column ${quote(field.name)}`)
  await cat.meta.saveField(table.name, field.name, 'text')
  await cat.meta.rewriteViews(table.name, field.name, null)
  for (const f of table.fields.filter((f) => f.lookup?.link === field.name)) await forgetBorrowed(cat, table.name, f.name)
  for (const l of lookupsOf(cat, table, field)) await forgetBorrowed(cat, l.table.name, l.field.name)
  for (const r of rollupsOf(cat, table, field)) await forgetBorrowed(cat, r.table, r.name)
}

function checkConversion(table: Table, field: Field, to: FieldKind) {
  if (field.cell) throw new UserError(`「${field.name}」和同一排的其他欄位存在一起，不能只換這一欄的類型。請到「${field.cell.table}」換「${field.cell.value}」的類型。`, 409)
  const rule = table.rules.find((r) => r.own && ruleFields(r).includes(field.name))
  if (rule) throw new UserError(`這個欄位有一條規則：${ruleText(rule)}。請先到「避免重複或撞期」移除，再換類型。`, 409)
  if (field.primaryKey || field.readonly || field.fixedOptions || !CONVERTIBLE.includes(field.kind) || !CONVERTIBLE.includes(to)) {
    throw new UserError(`「${field.name}」不能轉換成這個類型。`)
  }
}

/** 轉換時用的文字。複選轉成其他類型時，選項用頓號隔開。 */
const asText = (field: Field) => (field.kind === 'multi' ? `nullif(array_to_string(${quote(field.name)}, '、'), '')` : `${quote(field.name)}::text`)

/** 轉換前先算出有幾筆會失敗，讓使用者決定要不要繼續。 */
export async function previewConversion(db: Db, cat: Catalog, table: Table, field: Field, to: EditableKind): Promise<ConvertPreview> {
  if (field.via && !field.lookup && to === 'link') return severalLinked(db, cat, table, field)
  checkConversion(table, field, to)
  const { written: _, original: __, ...preview } = await readTexts(db, cat.ref(table), asText(field), to, PG_TYPE[to as Exclude<EditableKind, 'link' | 'links'>], field.name)
  return preview
}

export interface FieldChange {
  name?: string
  kind?: EditableKind
  /** was 是改名前的選項，已填的資料會跟著改。 */
  options?: { name: string; was?: string }[]
  /** 使用者看過預檢後同意清空的筆數。 */
  acceptLoss?: number
  /** 看不懂或會少掉單位的，把原文留在新的一欄。 */
  keepOriginal?: boolean
}

/** 放原文的那一欄叫什麼。 */
function originalName(table: Table, name: string) {
  for (let n = 1; ; n++) {
    const tail = `（原文${n > 1 ? ` ${n}` : ''}）`
    let front = name
    while (Buffer.byteLength(front + tail) > 63) front = [...front].slice(0, -1).join('')
    if (!table.fields.some((f) => f.name === front + tail)) return front + tail
  }
}

export async function changeField(db: pg.PoolClient, cat: Catalog, table: Table, field: Field, change: FieldChange) {
  if (field.formula) throw new UserError('這個欄位是算出來的，請改它的算式。')
  if (field.cell) {
    checkCanAlter(table)
    const { table: detail, value } = field.cell
    if (change.kind && change.kind !== field.kind) checkConversion(table, field, change.kind)
    if (change.options) await changeField(db, cat, cat.table(detail), cat.field(cat.table(detail), value), { options: change.options })
    const name = checkName(change.name ?? field.name, '欄位')
    if (name !== field.name) await renameField(db, cat, table, field, name)
    return name
  }
  if (isBorrowed(field)) throw new UserError('這個欄位的內容來自別張表，請到那張表修改。')
  if (field.via) {
    checkCanAlter(table)
    if (change.kind && change.kind !== 'links' && change.kind !== 'link') checkConversion(table, field, change.kind)
    const name = checkName(change.name ?? field.name, '欄位')
    const one = change.kind === 'link'
    if (one) await linkToOne(db, cat, table, field)
    if (name !== field.name) await renameField(db, cat, table, one ? { ...field, kind: 'link', via: undefined } : field, name)
    return name
  }
  if (field.kind === 'link' && change.kind === 'links') {
    const name = checkName(change.name ?? field.name, '欄位')
    await linkToMany(db, cat, table, field)
    if (name !== field.name) await renameField(db, cat, table, { ...field, kind: 'links', via: { table: '', from: '', to: '' } }, name)
    return name
  }
  const col = quote(field.name)
  const ref = cat.ref(table)
  const kind = change.kind ?? field.kind

  if (kind !== field.kind) {
    checkConversion(table, field, kind)
    if (cat.cellsIn(table.name).some(({ cell }) => [cell.link, cell.by].includes(field.name))) checkNoCells(cat, table, field)
    checkUnused(table, field.name)
    checkUnusedElsewhere(cat, table, field)
    await checkUnlimited(cat, table, field.name)
    const to = kind as Exclude<EditableKind, 'link' | 'links'>
    // 先鎖表再預檢，確保檢查過的資料就是要轉換的資料。
    await db.query(`lock table ${ref} in access exclusive mode`)
    const text = asText(field)
    const { failing, written, original } = await readTexts(db, ref, text, to, PG_TYPE[to], field.name)
    if (!change.keepOriginal && failing > (change.acceptLoss ?? 0)) {
      throw new UserError(`有 ${failing} 筆資料無法轉換，轉換後會變成空白。請確認後再試一次。`, 409)
    }
    if (change.keepOriginal && original.length) {
      const kept = await addField(db, cat, table, { name: originalName(table, field.name), kind: 'text' })
      await db.query(`alter table ${ref} alter column ${quote(kept)} type text using case when ${inJson(original)} ? ${text} then ${text} end`)
    }
    // 圖片和文字的型別一樣，但不是圖片的內容要換成空白。
    if (to === 'image' || PG_TYPE[to] !== PG_TYPE[field.kind as typeof to] || field.pgType !== PG_TYPE[to]) {
      await db.query(`alter table ${ref} alter column ${col} drop default`)
      // 單選的一個選項就是一個；其他文字依頓號、逗號等拆開。
      const value = to !== 'multi' ? `case when ${text} = '' then null when ${inJson(written)} ? ${text} then (${inJson(written)} ->> ${text})::${PG_TYPE[to]} when ${inJson(original)} ? ${text} then null else ${text}::${PG_TYPE[to]} end`
        : field.kind === 'select' ? `case when ${col} <> '' then array[${col}] end`
        : `nullif(array_remove(regexp_split_to_array(btrim(${text}), '\\s*[、,，;；\\n]\\s*'), ''), '{}')`
      await db.query(`alter table ${ref} alter column ${col} type ${PG_TYPE[to]} using ${value}`)
    }
  }

  let options = field.options ?? []
  if (kind === 'select' || kind === 'multi') {
    if (change.options) {
      if (field.fixedOptions) throw new UserError('這些選項由資料庫的 enum 型別定義，不能在這裡修改。')
      options = checkOptions(change.options.map((o) => o.name))
      const renames = change.options.filter((o) => o.was !== undefined && o.name.trim() && o.was !== o.name.trim())
      if (renames.length) {
        // 一次更新，讓兩個選項互換名稱也正確。
        const cases = renames.map((_, i) => `when $${i * 2 + 1} then $${i * 2 + 2}`).join(' ')
        const was = `$${renames.length * 2 + 1}::text[]`
        await db.query(kind === 'multi'
          ? `update ${ref} set ${col} = array(select case o ${cases} else o end from unnest(${col}) with ordinality as u(o, i) order by i) where ${col} && ${was}`
          : `update ${ref} set ${col} = case ${col} ${cases} else ${col} end where ${col} = any(${was})`,
          [...renames.flatMap((o) => [o.was, o.name.trim()]), renames.map((o) => o.was)])
        await cat.meta.outdate(renames.flatMap((o) => [o.was!, o.name.trim()]))
        // 寬表上的那幾欄、連過來顯示的與帶出來的，用的也是這些選項。
        for (const same of sameContent(cat, table, field.name)) await cat.meta.renameOptions(same.table.name, same.field.name, new Map(renames.map((o) => [o.was!, o.name.trim()])))
        // 只算某一種的統計，跟著新的名稱算；同一次還改了欄位名稱時，接著改的那一步也要看得到。
        for (const { table: owner, name: shown, options } of rollupsOf(cat, table, field)) {
          const next = options.only?.field === field.name ? renames.find((o) => o.was === options.only!.value) : undefined
          if (!next) continue
          options.only = { field: field.name, value: next.name.trim() }
          await cat.meta.saveComputed(owner, shown, { kind: 'rollup', options })
        }
        await cat.meta.renameCells((c) => {
          const o = c.table === table.name && c.by === field.name ? renames.find((o) => o.was === c.at) : undefined
          return o ? { ...c, at: o.name.trim() } : c
        })
        for (const same of sameContent(cat, table, field.name)) await renameLimitValues(db, cat, same.table, same.field.name, new Map(renames.map((o) => [o.was!, o.name.trim()])))
      }
    }
    if (kind === 'multi' && field.kind !== 'multi') {
      const { rows } = await db.query<{ v: string }>(`select distinct unnest(${col}) as v from ${ref} order by 1 limit ${MAX_OPTIONS + 1}`)
      options = checkOptions([...new Set([...options, ...rows.map((r) => r.v)])])
    }
    if (kind === 'select' && field.kind !== 'select') {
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
    await renameField(db, cat, table, field, name)
  }
  if (!field.fixedOptions) await cat.meta.saveField(table.name, name, kind, kind === 'person' ? [] : options)
  if (kind !== field.kind) await cat.meta.dropFilters(table.name, name)
  return name
}
