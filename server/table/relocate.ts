import { createHash } from 'node:crypto'
import type pg from 'pg'
import { renameTableIn, type AcrossConfig } from '../../shared/view/across.ts'
import { refHash } from '../../shared/row/pictures.ts'
import { filesOf } from '../../shared/row/files.ts'
import { alongWith, inOrder, MOST_MOVED, type Relocated, type RelocateDone, type RelocateRequest } from '../../shared/table/relocate.ts'
import { isUp } from '../../shared/row/sign.ts'
import { SAMPLE_PREFIX } from '../../shared/learn/templates.ts'
import { canBeUnique, canKeep, emptyConfig, formulaFields, isBorrowed, ruleFields, seesAll, splitMulti, type EditableKind, type Field, type NewRule, type Table, type Tile, type ViewConfig } from '../../shared/types.ts'
import { Catalog } from './catalog.ts'
import { sealAccounts } from '../access/sealing.ts'
import { narrowedIn } from '../notify/comments.ts'
import { begin, quote, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { uploaded } from '../row/files.ts'
import { saveFormula } from './formulas.ts'
import type { RowHistory } from '../row/history.ts'
import { cast } from '../import/import.ts'
import { seenOnly } from './meta.ts'
import { holdsAdd, valueExpr } from '../row/rows.ts'
import { createRule } from './rules.ts'
import { addField, addLookup, createTable, fit, saveNotes, saveRollup } from './schema.ts'
import { freeName } from '../learn/templates.ts'
import { tableOid, type Owner } from '../row/trash.ts'

// 把表從一個資料庫搬到另一個。內容用搬的人自己的連線讀，寫之前先確認他在那邊能做什麼，
// 所以不會讀到、對到或蓋掉他沒有權限的內容。全部在同一個交易裡，最後逐格讀回來核對，有一格不同就整批不搬。

type Values = Record<string, string | null>
interface Line { id: string; values: Values }
/** 原本的一張表和要搬的內容。 */
export interface Given { table: Table; fields: Field[]; rows: Line[]; samples: number }

const quoted = (names: string[]) => names.slice(0, 5).map((n) => `「${n}」`).join('、') + (names.length > 5 ? `等 ${names.length} 個` : '')
const isLink = (f: Field) => f.kind === 'link' || !!f.via
/** 內容就在這張表裡的欄位；算出來的、別張表來的、自動編號的不算。 */
const ownFields = (t: Table) => t.fields.filter((f) => !isBorrowed(f) && !f.formula && f.kind !== 'other' && (!f.primaryKey || f.required))

/** 讀成文字，複選與連到好幾筆的用換行隔開。 */
async function readRows(db: Db, cat: Catalog, table: Table, fields: Field[], ids: string[] | null, most: number): Promise<Line[]> {
  const pk = `r.${quote(table.primaryKey!)}`
  const cells = fields.map((f) => { const v = valueExpr(cat, table, f); return f.via ? v : f.kind === 'multi' ? `array_to_string(${v}, E'\\n')` : `(${v})::text` })
  const { rows } = await db.query({ rowMode: 'array', values: ids ? [ids] : [],
    text: `select ${[`${pk}::text`, ...cells].join(', ')} from ${cat.ref(table)} r ${ids ? `where ${pk} = any($1::text[]::${cat.field(table, table.primaryKey!).pgType}[])` : ''} order by ${pk} limit ${most + 1}` })
  return (rows as (string | null)[][]).map(([id, ...v]) => ({ id: id!, values: Object.fromEntries(fields.map((f, i) => [f.name, v[i] === '' ? null : v[i]!])) }))
}

/** 他看得到整張表才能搬，不然搬過去的會少，他也不會知道。all 是管理者看到的結構，只用來判斷有沒有少。 */
async function checkWhole(db: Db, cat: Catalog, all: Catalog, names: string[], manager: string) {
  const narrowed = await narrowedIn(db, cat)
  for (const name of names) {
    const table = cat.table(name), whole = all.tables.find((t) => t.name === name)
    if (table.practice) throw new UserError(`「${name}」是動手練習用的，不能搬。`)
    if (!table.primaryKey) throw new UserError(`「${name}」沒有單一欄位的主鍵，不能搬。`)
    if (!seesAll(table) || narrowed.has(name) || whole?.fields.some((f) => !table.fields.some((x) => x.name === f.name))) throw new UserError(`「${name}」有些內容你看不到，搬過去會少。請管理者（${manager}）搬。`, 403)
    if (ownFields(table).some((f) => f.name === 'id')) throw new UserError(`「${name}」的 id 要自己填，不能搬。`)
  }
}

/** 讀出要搬的內容。整份是同一個時刻的樣子。 */
export async function readGivens(pool: pg.Pool, cat: Catalog, all: Catalog, manager: string, asked: RelocateRequest, edited: (tx: Db, table: Table, ids: string[]) => Promise<Set<string>>): Promise<Given[]> {
  const chosen = asked.tables.map((t) => cat.table(t.name).name), names = inOrder(cat.tables, alongWith(cat.tables, chosen))
  const samples = await cat.meta.samples(), some = asked.tables.some((t) => t.only)
  const tx = await pool.connect()
  try {
    await begin(tx, 'isolation level repeatable read read only')
    // 時間寫成同一個時區，搬過去才會是同一刻。
    await tx.query(`set local timezone = 'UTC'`)
    await checkWhole(tx, cat, all, names, manager)
    const givens: Given[] = []
    /** 只搬幾筆時，每張表被用到的有哪些。 */
    const used = new Map<string, Set<string>>()
    let total = 0
    // 先讀連過去的那一邊，才知道對方的哪幾筆用得到。
    for (const name of names.toReversed()) {
      const table = cat.table(name), fields = ownFields(table), wish = asked.tables.find((t) => t.name === name)
      const only = wish?.only ?? (some && !wish ? [...used.get(name) ?? []] : null)
      const read = await readRows(tx, cat, table, fields, only, MOST_MOVED)
      total += read.length
      if (total > MOST_MOVED) throw new UserError(`一次最多搬 ${MOST_MOVED.toLocaleString()} 筆，請分幾次搬。`)
      const marked = asked.samples || wish?.only ? [] : samples.get(name)?.ids ?? []
      const touched = marked.length ? await edited(tx, table, marked) : new Set<string>(), left = new Set(marked.filter((id) => !touched.has(id)))
      const rows = read.filter((r) => !left.has(r.id))
      for (const f of fields.filter(isLink)) {
        const to = used.get(f.linkTable!) ?? new Set<string>()
        for (const r of rows) for (const id of splitMulti(r.values[f.name]!)) to.add(id)
        used.set(f.linkTable!, to)
      }
      givens.unshift({ table, fields, rows, samples: read.length - rows.length })
    }
    await tx.query('commit')
    return givens
  } catch (e) {
    await tx.query('rollback').catch(() => {})
    throw e
  } finally { tx.release() }
}

/** 同一個數字有好幾種寫法。 */
const plain = (f: Field, v: string | null) => (v === null ? null : f.kind === 'number' && /^-?\d+\.\d+$/.test(v) ? v.replace(/\.?0+$/, '') : f.via ? splitMulti(v).toSorted().join('\n') : v)
const fold = (v: string | null | undefined) => v?.trim().toLowerCase() ?? ''

/** 依序新增，回傳編號；連到好幾筆的另外存。 */
async function insert(tx: Db, cat: Catalog, table: Table, fields: Field[], rows: Values[]): Promise<string[]> {
  if (!rows.length) return []
  const own = fields.filter((f) => !f.via), pk = quote(table.primaryKey!)
  const { rows: made } = own.length
    ? await tx.query<{ id: string }>(`insert into ${cat.ref(table)} (${own.map((f) => quote(f.name)).join(', ')}) select ${own.map((f, i) => cast(f, `u.c${i}`)).join(', ')}
        from unnest(${own.map((_, i) => `$${i + 1}::text[]`).join(', ')}) with ordinality as u(${own.map((_, i) => `c${i}`).join(', ')}, n) order by u.n returning ${pk}::text as id`, own.map((f) => rows.map((r) => r[f.name] ?? null)))
    : await tx.query<{ id: string }>(`insert into ${cat.ref(table)} select from generate_series(1, $1::int) returning ${pk}::text as id`, [rows.length])
  const ids = made.map((r) => r.id)
  for (const f of fields) if (f.via) await pair(tx, cat, table, f, rows.flatMap((r, i) => splitMulti(r[f.name] ?? null).map((to) => [ids[i]!, to] as const)))
  return ids
}
async function pair(tx: Db, cat: Catalog, table: Table, f: Field, pairs: (readonly [string, string])[]) {
  const target = cat.table(f.linkTable!)
  await tx.query(`insert into ${cat.ref(f.via!.table)} (${quote(f.via!.from)}, ${quote(f.via!.to)}) select * from unnest($1::text[]::${cat.field(table, table.primaryKey!).pgType}[], $2::text[]::${cat.field(target, target.primaryKey!).pgType}[]) on conflict do nothing`,
    [pairs.map((p) => p[0]), pairs.map((p) => p[1])])
}

/** 那邊同名的表能不能直接加進去；不能的話說原因。seen 是搬的人自己在那邊看到的這張表。 */
function whyNot(given: Given, seen: Table, all: Table, home: Catalog, spread: boolean, named: ReadonlyMap<string, string>, narrowed: ReadonlySet<string>): string | null {
  if (!seen.primaryKey || seen.archived || !seen.can.insert) return '你不能在那邊的這張表新增資料'
  if (!seesAll(seen) || narrowed.has(seen.name) || all.fields.length !== seen.fields.length) return '那邊的這張表，你只看得到一部分'
  if (holdsAdd(seen)) return '那邊的這張表，新增要先經過同意'
  if (spread || seen.fields.some((f) => f.cell) || home.cellsIn(seen.name).length) return '它的內容分成兩張表存放'
  for (const f of given.fields) {
    if (given.rows.every((r) => r.values[f.name] === null)) continue
    const to = seen.fields.find((x) => x.name === f.name), text = (k: string) => (k === 'longtext' ? 'text' : k)
    if (!to || to.readonly || to.formula || isBorrowed(to)) return `那邊的這張表沒有「${f.name}」這一欄`
    if (text(to.kind) !== text(f.kind) || !!to.via !== !!f.via) return `「${f.name}」在那邊是另一種欄位`
    if (isLink(f) && to.linkTable !== named.get(f.linkTable!)) return `「${f.name}」在那邊連到別張表`
    if ((!seen.can.alter || to.fixedOptions) && missingOptions(given, f, to).length) return `那邊的「${f.name}」沒有${quoted(missingOptions(given, f, to))}這個選項`
  }
  const must = seen.fields.find((f) => f.required && !given.fields.some((x) => x.name === f.name))
  return must ? `那邊的「${must.name}」一定要填` : null
}
const missingOptions = (given: Given, f: Field, to: Field) => (to.kind !== 'select' && to.kind !== 'multi' ? []
  : [...new Set(given.rows.flatMap((r) => { const v = r.values[f.name] ?? null; return f.kind === 'multi' ? splitMulti(v) : v === null ? [] : [v] }))].filter((o) => !to.options!.includes(o)))

/** 用哪幾欄認出同一筆：說好不能重複的，或每一筆都不同的名稱。都沒有時，整筆一樣才算。 */
function identity(table: Table, fields: Field[], sides: Values[][]): string[] {
  const has = (names: string[]) => names.every((n) => fields.some((f) => f.name === n))
  const rule = table.rules.find((r) => r.kind === 'unique' && has(ruleFields(r)))
  if (rule) return ruleFields(rule)
  const label = table.labelField
  if (label === null || !has([label]) || fields.find((f) => f.name === label)!.kind !== 'text') return []
  return sides.every((rows) => { const all = rows.map((r) => fold(r[label])); return all.every(Boolean) && new Set(all).size === all.length }) ? [label] : []
}

const editable = (f: Field): EditableKind => (f.via ? 'links' : f.kind as EditableKind)

/** sees 是搬的人自己在那邊看得到的結構；cat 是代為建立時用的。 */
export async function relocate(tx: pg.PoolClient, cat: Catalog, sees: Catalog, givens: Given[], asked: RelocateRequest, source: { cat: Catalog; database: string; /** 那邊有哪些表，他只看得到幾筆。 */ narrowed: ReadonlySet<string> }, history: RowHistory, owner: Owner): Promise<{ result: RelocateDone; made: string[] }> {
  const settings = cat.meta.db, load = () => Catalog.load(tx, cat.schema, cat.meta)
  await tx.query(`set local timezone = 'UTC'`)
  const { rows: used } = await tx.query<{ name: string }>('select relname as name from pg_class where relnamespace = $1::regnamespace', [quote(cat.schema)])
  const taken = new Set(used.map((r) => r.name))
  /** 原本的名稱對應到那邊的名稱，以及每一筆在那邊的編號。 */
  const named = new Map<string, string>(), ids = new Map<string, Map<string, string>>()
  const done: (Relocated & { given: Given; sent: { id: string; from: Line }[]; late: Field[] })[] = []
  /** 換成那邊的編號；沒有搬的就空白。 */
  const values = (given: Given, r: Line, skip: Field[] = []): Values => Object.fromEntries(given.fields.filter((f) => !skip.includes(f)).map((f) => {
    const v = r.values[f.name] ?? null
    return [f.name, !isLink(f) || v === null ? v : splitMulti(v).flatMap((id) => ids.get(f.linkTable!)?.get(id) ?? []).join('\n') || null]
  }))
  const main = new Map(givens.flatMap((g) => g.table.fields.flatMap((f) => (f.cell ? [[f.cell.table, f.cell] as const] : []))))
  await copyBlobs(settings, givens, source.database, owner)

  for (const given of givens) {
    const { table } = given, cell = main.get(table.name)
    const wanted = fit(table.name.startsWith(SAMPLE_PREFIX) && table.name.length > SAMPLE_PREFIX.length ? table.name.slice(SAMPLE_PREFIX.length) : table.name)
    const theirs = sees.tables.find((t) => t.name === wanted), late = given.fields.filter((f) => isLink(f) && !named.has(f.linkTable!))
    const spread = !!cell || table.fields.some((f) => f.cell)
    if (theirs && late.some((f) => f.linkTable === table.name)) named.set(table.name, wanted)
    const why = !theirs ? (taken.has(wanted) ? '那邊已經有同名的，但你看不到' : undefined) : asked.tables.some((t) => t.name === table.name && t.fresh) ? '你選了另外建一張' : whyNot(given, theirs, cat.table(theirs.name), cat, spread, named, source.narrowed) ?? undefined
    // 明細屬於哪一筆，那一筆沒有搬，明細也不搬。
    if (cell) given.rows = given.rows.filter((r) => ids.get(table.fields.find((f) => f.name === cell.link)!.linkTable!)?.has(r.values[cell.link]!))
    const at: (typeof done)[number] = { from: table.name, name: wanted, how: 'new', rows: 0, same: 0, differ: { count: 0, names: [] }, samples: given.samples, unlinked: [], dropped: table.fields.filter((f) => f.kind === 'other').map((f) => f.name), ...(cell && { part: true as const }), given, sent: [], late }
    done.push(at)
    const mine = new Map<string, string>()
    ids.set(table.name, mine)
    let adding = given.rows
    if (theirs && !why) {
      at.how = 'add'
      named.set(table.name, wanted)
      await tx.query(`lock table ${cat.ref(wanted)} in share row exclusive mode`)
      let now = await load(), to = now.table(wanted)
      for (const f of given.fields) {
        const field = to.fields.find((x) => x.name === f.name), more = field ? missingOptions(given, f, field) : []
        if (more.length) await cat.meta.saveField(wanted, f.name, field!.kind, [...field!.options!, ...more])
      }
      now = await load(); to = now.table(wanted)
      given.fields = given.fields.filter((f) => to.fields.some((x) => x.name === f.name))
      at.late = late.filter((f) => given.fields.includes(f))
      const compared = given.fields.filter((f) => !at.late.includes(f)), there = await readRows(tx, now, to, compared.map((f) => now.field(to, f.name)), null, MOST_MOVED)
      if (there.length > MOST_MOVED) throw new UserError(`那邊的「${wanted}」資料太多，沒辦法比對有沒有重複。請改用匯入。`)
      const whole = (v: Values) => JSON.stringify(compared.map((f) => plain(f, v[f.name] ?? null)))
      const left = new Map<string, string[]>()
      for (const r of there) { const k = whole(r.values), all = left.get(k); if (all) all.push(r.id); else left.set(k, [r.id]) }
      const here = given.rows.map((r) => values(given, r, at.late)), keys = identity(to, compared, [here, there.map((r) => r.values)])
      const key = (v: Values) => (keys.length && keys.every((k) => fold(v[k])) ? JSON.stringify(keys.map((k) => { const f = compared.find((x) => x.name === k)!; return f.kind === 'text' ? fold(v[k]) : plain(f, v[k]!) })) : null)
      const known = new Map(there.flatMap((r) => { const k = key(r.values); return k === null ? [] : [[k, r.id] as const] }))
      adding = given.rows.filter((r, i) => {
        const same = left.get(whole(here[i]!))?.shift()
        if (same !== undefined) { mine.set(r.id, same); at.same++; return false }
        const k = key(here[i]!), like = k === null ? undefined : known.get(k)
        if (like === undefined) return true
        mine.set(r.id, like); at.differ.count++
        if (at.differ.names.length < 5) at.differ.names.push(keys.map((n) => { const f = compared.find((x) => x.name === n)!; return isLink(f) ? '' : r.values[n] }).filter(Boolean).join(' ') || `#${r.id}`)
        return false
      })
    } else {
      at.name = freeName(wanted, taken)
      if (why) at.why = why
      named.set(table.name, at.name)
      await createTable(tx, cat, at.name, false)
      for (const f of given.fields) if (!late.includes(f) || f.linkTable === table.name) await copyField(tx, await load(), at.name, f, named, cell?.link === f.name)
      if (cell) await tx.query(`alter table ${cat.ref(at.name)} alter column ${quote(cell.by)} set not null, add unique (${quote(cell.link)}, ${quote(cell.by)})`)
    }
    const now = await load(), to = now.table(at.name), fields = given.fields.filter((f) => !at.late.includes(f)).map((f) => now.field(to, f.name))
    const made = await insert(tx, now, to, fields, adding.map((r) => values(given, r, at.late)))
    at.sent = adding.map((r, i) => { mine.set(r.id, made[i]!); return { id: made[i]!, from: r } })
    at.rows = made.length
  }

  // 連到自己，或互相連來連去的，等每一筆都有編號才接得上。
  for (const at of done) for (const f of at.late) {
    if (at.how === 'new' && f.linkTable !== at.from) await copyField(tx, await load(), at.name, f, named)
    const now = await load(), to = now.table(at.name), field = now.field(to, f.name), target = now.table(field.linkTable!)
    const pairs = at.sent.flatMap(({ id, from }) => splitMulti(from.values[f.name] ?? null).flatMap((x) => { const there = ids.get(f.linkTable!)?.get(x); return there === undefined ? [] : [[id, there] as const] }))
    if (field.via) await pair(tx, now, to, field, pairs)
    else if (pairs.length) await tx.query(`update ${now.ref(to)} r set ${quote(f.name)} = u.b from unnest($1::text[]::${now.field(to, to.primaryKey!).pgType}[], $2::text[]::${now.field(target, target.primaryKey!).pgType}[]) u(a, b) where r.${quote(to.primaryKey!)} = u.a`, [pairs.map((p) => p[0]), pairs.map((p) => p[1])])
  }

  // 逐格讀回來，和原本的比。
  const outsiders = new Set<string>(), members = new Set((await cat.meta.people()).map((p) => p.toLowerCase()))
  for (const at of done) {
    const now = await load(), to = now.table(at.name), { given } = at
    const back = new Map((await readRows(tx, now, to, given.fields.map((f) => now.field(to, f.name)), at.sent.map((s) => s.id), MOST_MOVED)).map((r) => [r.id, r.values]))
    for (const { id, from } of at.sent) {
      const was = values(given, from), is = back.get(id), wrong = given.fields.find((f) => !is || plain(f, was[f.name]!) !== plain(f, is[f.name] ?? null))
      if (wrong) throw new UserError(`「${at.from}」的「${wrong.name}」搬過去以後和原本的不一樣，所以整批都沒有搬。那邊的這一欄可能有不同的長度或小數位數。`, 409)
    }
    at.unlinked = given.fields.filter(isLink).flatMap((f) => { const count = at.sent.filter(({ from }) => splitMulti(from.values[f.name] ?? null).some((x) => !ids.get(f.linkTable!)?.has(x))).length; return count ? [{ field: f.name, count }] : [] })
    for (const f of given.fields) if (f.kind === 'person') for (const { from } of at.sent) { const who = from.values[f.name]; if (who && !members.has(who.toLowerCase())) outsiders.add(who) }
  }

  await copySettings(tx, load, done.filter((d) => d.how === 'new'), done, named, ids, source.cat)

  const all = await load(), tables: Relocated[] = []
  for (const { given: _, sent, late: __, ...t } of done) {
    // 不說是從哪個資料庫來的：看得到這裡的人不一定知道那一個。
    const [batch] = await history.saveImport(tx, all, all.table(t.name), { file: '從另一個資料庫搬來', added: sent.map((s) => s.id), edits: [] }, owner, settings)
    tables.push({ ...t, ...(batch && { batch }) })
  }

  const signed: string[] = []
  const seal = createHash('sha256').update(JSON.stringify([tables.map(({ batch: _, ...t }) => t), done.map((d) => d.sent.map((s) => s.from))])).digest('base64url').slice(0, 22)
  return { result: { tables, outsiders: [...outsiders].sort(), signed, seal }, made: done.flatMap((d) => (d.how === 'new' ? [d.name] : [])) }
}

/** 圖片與附件跟著走。只有原本那邊真的有的才帶；那邊沒有的代號拿掉，不能藉此打開別人放在這裡的同一個檔案。 */
async function copyBlobs(settings: Db, givens: Given[], from: string, { database, user }: Owner) {
  const cells = givens.flatMap((g) => g.fields.filter((f) => f.kind === 'image' || f.kind === 'file').flatMap((f) => g.rows.map((r) => ({ f, r }))))
  const hashes = (f: Field, v: string | null) => (f.kind === 'image' ? [refHash(v)].filter((h) => h !== null && h !== undefined) : filesOf(v).map((x) => x.hash))
  const all = [...new Set(cells.flatMap(({ f, r }) => hashes(f, r.values[f.name] ?? null)))]
  if (!all.length) return
  const { rows } = await settings.query<{ hash: string }>('select hash from tabloom.images where database_id = $1 and hash = any($2) union select hash from tabloom.files where database_id = $1 and hash = any($2)', [from, all])
  const there = new Set(rows.map((r) => r.hash))
  for (const { f, r } of cells) if (hashes(f, r.values[f.name] ?? null).some((h) => !there.has(h))) throw new UserError(`「${f.name}」有圖片或附件已經找不到了，請先拿掉再搬。`, 409)
  await settings.query('insert into tabloom.images (database_id, hash, data, thumb, user_id) select $2, hash, data, thumb, $3 from tabloom.images where database_id = $1 and hash = any($4) on conflict do nothing', [from, database, user, all])
  await settings.query('insert into tabloom.files (database_id, hash, data, user_id) select $2, hash, data, $3 from tabloom.files where database_id = $1 and hash = any($4) on conflict do nothing', [from, database, user, all])
  for (const hash of all) await uploaded(settings, database, hash, user)
}

async function copyField(tx: Db, now: Catalog, name: string, f: Field, named: ReadonlyMap<string, string>, /** 明細屬於哪一筆：那一筆刪除時跟著刪。 */ owns = false) {
  const table = now.table(name)
  if (!owns) return addField(tx, now, table, { name: f.name, kind: editable(f), ...(f.options && f.kind !== 'person' && { options: f.options }), ...(isLink(f) && { linkTable: named.get(f.linkTable!)! }) })
  const to = now.table(named.get(f.linkTable!)!), pk = now.field(to, to.primaryKey!)
  await tx.query(`alter table ${now.ref(table)} add column ${quote(f.name)} ${pk.pgType} not null references ${now.ref(to)} (${quote(pk.name)}) on delete cascade on update cascade`)
}

type Made = { from: string; name: string; dropped: string[]; given: Given }

/** 新建的表：算出來的欄位、排版、規則、說明與畫面。加進現有的表時，那邊的設定都不動。 */
async function copySettings(tx: pg.PoolClient, load: () => Promise<Catalog>, fresh: Made[], all: Made[], named: ReadonlyMap<string, string>, ids: ReadonlyMap<string, ReadonlyMap<string, string>>, source: Catalog) {
  const meta = (await load()).meta
  let key = Date.now()
  for (const { name, given } of fresh) for (const f of given.table.fields) {
    if (!f.cell) continue
    const by = source.field(source.table(f.cell.table), f.cell.by)
    await meta.saveComputed(name, f.name, { kind: 'cell', options: { ...f.cell, table: named.get(f.cell.table)!, at: isLink(by) ? ids.get(by.linkTable!)?.get(f.cell.at) ?? f.cell.at : f.cell.at, key: key++ } })
  }

  // 帶出來的要先有，算式才算得出來；算好了，才統計得起來。湊不齊的就是用到沒有一起搬的表。
  for (let left = fresh.flatMap((m) => m.given.table.fields.filter((f) => f.lookup || f.rollup || f.formula).map((f) => ({ m, f }))); left.length;) {
    const later: typeof left = []
    for (const { m, f } of left) {
      const now = await load(), table = now.table(m.name), has = (t: Table | undefined, ...names: string[]) => !!t && names.every((n) => t.fields.some((x) => x.name === n))
      const target = (t: string | undefined) => now.tables.find((x) => x.name === t)
      if (f.lookup && has(target(table.fields.find((x) => x.name === f.lookup!.link)?.linkTable), f.lookup.field)) await addLookup(now, table, f.name, f.lookup)
      else if (f.rollup && all.some((x) => x.from === f.rollup!.table) && target(named.get(f.rollup.table))?.fields.find((x) => x.name === f.rollup!.link)?.linkTable === m.name
        && has(target(named.get(f.rollup.table)), ...[f.rollup.total, f.rollup.only, f.rollup.during].flatMap((x) => (x ? [x.field] : [])))) await saveRollup(tx, now, table, null, f.name, { ...f.rollup, table: named.get(f.rollup.table)! })
      else if (f.formula && has(table, ...formulaFields(f.formula))) await saveFormula(tx, now, table, null, f.name, f.formula)
      else later.push({ m, f })
    }
    if (later.length === left.length) { for (const { m, f } of later) m.dropped.push(f.name); break }
    left = later
  }

  const now = await load(), views = new Map<string, string>()
  for (const { name, given: { table: was } } of fresh) {
    const table = now.table(name), order = (was.layout.order ?? was.fields.map((f) => f.name)).filter((n) => table.fields.some((f) => f.name === n))
    await meta.saveLayout(name, { ...was.layout, order: [...table.fields.map((f) => f.name).filter((n) => !order.includes(n)), ...order] })
    for (const f of was.fields) if (f.look && table.fields.some((x) => x.name === f.name)) await meta.saveLook(name, f.name, f.look)
    for (const f of was.fields) if (f.sealed === 'own' && table.fields.some((x) => x.name === f.name)) await meta.saveSealed(name, f.name, true)
    if (was.fields.some((f) => f.sealed === 'own')) await sealAccounts(tx, now, table)
    if (was.marks.length) await meta.saveMarks(table, seenOnly(table, { ...emptyConfig(), marks: was.marks }, now.tables).marks ?? [], now.tables)
    await saveNotes(tx, now, table, { ...(was.note && { table: was.note }), fields: Object.fromEntries(was.fields.flatMap((f) => (f.note && table.fields.some((x) => x.name === f.name && !isBorrowed(x)) ? [[f.name, f.note]] : []))) })
    const key = was.fields.find((f) => f.primaryKey && f.required)
    const rules: NewRule[] = [...was.rules, ...(key ? [{ kind: 'unique' as const, fields: [key.name] }] : [])]
    for (const rule of rules) {
      // 明細表建立時就有了。
      if (table.rules.some((r) => r.kind === rule.kind && ruleFields(r).toSorted().join('\n') === ruleFields(rule).toSorted().join('\n'))) continue
      const fields = ruleFields(rule).map((n) => table.fields.find((f) => f.name === n))
      if (fields.every((f) => f && canBeUnique(f))) await createRule(tx, now, table, rule.kind === 'unique' ? { kind: 'unique', fields: rule.fields } : { kind: 'overlap', resource: rule.resource, start: rule.start, end: rule.end, ...(rule.open && { open: true }) })
    }
  }
  // 報告會用到其他的圖，所以最後才建立。開放給每個人填的表單要重新決定，不跟著開放。
  const moved = [...named]
  const renamed = (across: AcrossConfig) => {
    // 新的名稱可能是另一張的舊名稱，所以分兩次換。
    const once = moved.reduce((a, [from], i) => renameTableIn(a, from, `\u0000${i}`), across)
    return moved.reduce((a, [, to], i) => renameTableIn(a, `\u0000${i}`, to), once)
  }
  for (const last of [false, true]) for (const { name, given } of fresh) {
    const table = now.table(name)
    for (const v of given.table.views) {
      if ((v.kind === 'overview') !== last) continue
      const { anyone: _, keeper: _k, ...config } = v.config
      const tiles = config.tiles?.flatMap((t): Tile[] => (!named.has(t.table) || (t.view && !views.has(t.view)) ? [] : [{ ...t, table: named.get(t.table)!, ...(t.view && { view: views.get(t.view)! }) }]))
      const next: ViewConfig = seenOnly(table, { ...config, ...(tiles && { tiles }), ...(config.across && { across: renamed(config.across) }) }, now.tables)
      views.set(v.id, (await meta.createView(name, v.kind, v.name, next, v.mine)).id)
    }
  }
}

/** 在原本的表貼告示，貼一年。已經貼了別的，或他不能替整張表說話的，就不動。 */
export async function leaveSign(db: Db, cat: Catalog, names: string[], text: string, timeZone: string) {
  const signed: string[] = [], day = new Date(Date.now() + 365 * 86_400_000)
  const until = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short' }).format(day)
  for (const name of new Set(names)) {
    const table = cat.table(name)
    if (!canKeep(table) || table.sign && isUp(table.sign)) continue
    await cat.meta.saveSign(name, await tableOid(db, cat, name), { text, until }, timeZone)
    signed.push(name)
  }
  return signed
}
