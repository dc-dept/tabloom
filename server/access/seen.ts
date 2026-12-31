import { isBorrowed, type CellValue, type Field, type Row, type Table } from '../../shared/types.ts'
import { filesOf } from '../../shared/row/files.ts'
import { refHash } from '../../shared/row/pictures.ts'
import type { Catalog } from '../table/catalog.ts'
import { quote, type Db } from '../db.ts'
import { isPgError, UserError } from '../errors.ts'
import type { RowHistory } from '../row/history.ts'
import { getRows, valueExpr } from '../row/rows.ts'

/** 要打開的圖片或檔案，和畫面上是在哪一筆看到的；沒有說在哪一筆也可以，只是要找比較久。 */
export interface Wanted { hash: string; table?: string; row?: string; /** 從修改紀錄打開的舊內容。 */ past?: boolean; /** 在哪一件等同意的修改裡看到的（proposals.ts 的 showing）。 */ asked?: string }

const hashesIn = (v: CellValue | undefined) => { const one = refHash(v); return one ? [one] : filesOf(v).map((f) => f.hash) }

/** 找不到那張表、編號的寫法不對，都當成看不到，不說是哪一種。 */
const orNothing = async <T>(read: () => Promise<T[]>): Promise<T[]> => {
  try { return await read() } catch (e) { if (e instanceof UserError || isPgError(e)) return []; throw e }
}

/**
 * 這些圖片與檔案，讀取者現在看得到哪幾個：他看得到的某一格（或那一筆的修改紀錄）真的放著它才算。
 * 每次打開都重新問，用的是他自己的連線，所以欄位藏起來、列收回、整筆刪除之後馬上打不開；記得代號也沒有用。
 */
export async function seen(db: Db, cat: Catalog, history: RowHistory, database: string, wanted: Wanted[]): Promise<Set<string>> {
  const found = new Set<string>(), left = () => wanted.filter((w) => !found.has(w.hash))
  const known = (name: string | undefined): Table | undefined => cat.tables.find((t) => t.name === name && t.primaryKey)

  // 多半就在畫面說的那一筆，依主鍵找最快。
  const places = new Map<Table, Map<string, Set<string>>>()
  for (const { hash, table, row } of wanted) {
    const t = known(table)
    if (!t || row === undefined) continue
    const ids = places.get(t) ?? new Map<string, Set<string>>()
    places.set(t, ids.set(row, (ids.get(row) ?? new Set()).add(hash)))
  }
  for (const [table, ids] of places) {
    for (const r of await orNothing(() => getRows(db, cat, table, [...ids.keys()]))) {
      const asked = ids.get(r.id!)
      for (const f of table.fields) if (f.kind === 'image' || f.kind === 'file') for (const h of hashesIn(r.values[f.name])) if (asked?.has(h)) found.add(h)
    }
  }

  for (const w of left().filter((x) => x.past && x.row !== undefined)) {
    const table = known(w.table)
    if (!table) continue
    if ((await orNothing(() => history.was(db, cat, table, [w.row!], database))).some((v) => hashesIn(v).includes(w.hash))) found.add(w.hash)
  }

  // 沒說在哪一筆，或那一筆已經換掉了：別的地方還看得到同一個也算。
  for (const table of left().length ? cat.tables : []) {
    for (const f of table.fields) {
      const rest = left().map((w) => w.hash)
      if ((f.kind !== 'image' && f.kind !== 'file') || isBorrowed(f) || !rest.length) continue
      const col = valueExpr(cat, table, f, 'r')
      const rows = await orNothing(async () => (await db.query<{ hash: string }>(f.kind === 'image'
        ? { text: `select distinct substr(${col}, 15) as hash from ${cat.ref(table)} r where ${col} = any($1)`, values: [rest.map((h) => `tabloom:image/${h}`)] }
        : { text: `select distinct m[1] as hash from ${cat.ref(table)} r, regexp_matches(${col}, 'tabloom:file/([0-9a-f]{64})/', 'g') m where m[1] = any($1)`, values: [rest] })).rows)
      for (const r of rows) found.add(r.hash)
    }
  }
  return found
}

type Edits = { id?: string; values?: object; expect?: unknown }[]
interface Body { update?: Edits; others?: { table: string; update?: Edits }[]; expect?: unknown; seen?: unknown }

/** 文字裡的代號。寫成全形、夾著空白的也算，免得存進去時又變回來。 */
export function refsIn(value: unknown, found = new Set<string>()): Set<string> {
  if (typeof value === 'string') {
    if (value.length > 70) for (const [, hash] of value.normalize('NFKC').replace(/[\s\p{Cf}]/gu, '').toLowerCase().matchAll(/tabloom:(?:image|file)\/([0-9a-f]{64})/g)) found.add(hash!)
  } else if (value && typeof value === 'object') for (const v of Object.values(value)) refsIn(v, found)
  return found
}

/** 預期的目前內容（合併時叫 seen）只拿來比對，不會寫進去；別人剛換掉的，他已經看不到。 */
const written = (body: unknown): unknown => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return body
  const { expect: _, seen: __, ...rest } = body as Body, bare = (edits: unknown) => (Array.isArray(edits) ? (edits as Edits).map(({ expect: _, ...e }) => e) : edits)
  return { ...rest, update: bare(rest.update), ...(Array.isArray(rest.others) && { others: rest.others.map((o) => ({ ...o, update: bare(o.update) })) }) }
}

export const hasRefs = (body: unknown) => refsIn(written(body)).size > 0

export const minus = (all: Set<string>, less: Iterable<string>) => { const drop = new Set(less); return new Set([...all].filter((x) => !drop.has(x))) }

interface Reader { settings: Db; db: Db; cat: Catalog; history: RowHistory; database: string; user: string }

/** 這些代號裡，不是他上傳的、他現在也看不到的。 */
async function strange({ settings, db, cat, history, database, user }: Reader, refs: Set<string>): Promise<Set<string>> {
  if (!refs.size) return refs
  const { rows } = await settings.query<{ hash: string }>('select hash from tabloom.uploads where database_id = $1 and user_id = $2 and hash = any($3)', [database, user, [...refs]])
  const left = minus(refs, rows.map((r) => r.hash))
  return left.size ? minus(left, await seen(db, cat, history, database, [...left].map((hash) => ({ hash })))) : left
}

/**
 * 要寫進來的內容裡有圖片或檔案的代號時，要是他現在看得到的、自己上傳的，或改回那一筆以前放過的。
 * 不然看過的人記下代號，權限收回後寫進自己看得到的格子，就又打得開了。每一條寫入的路都要經過這裡。
 */
export async function checkRefs(reader: Reader, body: unknown, table?: string) {
  const change = written(body) as Body, { db, cat, history, database } = reader
  let refs = await strange(reader, refsIn(change))
  if (!refs.size) return
  for (const { table: name, update } of [{ table, update: change?.update }, ...(Array.isArray(change?.others) ? change.others : [])]) {
    const at = cat.tables.find((t) => t.name === name && t.primaryKey)
    const ids = !at || !Array.isArray(update) ? [] : update.filter((u) => typeof u.id === 'string' && [...refsIn(u.values)].some((h) => refs.has(h))).map((u) => u.id!)
    if (ids.length) refs = minus(refs, (await orNothing(() => history.was(db, cat, at!, ids, database))).flatMap(hashesIn))
  }
  // 不存在的也這樣說，才不會讓人試出有沒有。
  if (refs.size) throw new UserError('內容裡有你現在看不到的圖片或檔案，所以沒有存。請重新上傳那張圖片或那個檔案。', 403)
}

/** 這一欄放著的代號。 */
async function refsOf(db: Db, cat: Catalog, table: Table, field: Field) {
  return refsIn((await db.query(`select distinct ${quote(field.name)}::text as v from ${cat.ref(table)} where ${quote(field.name)}::text like '%tabloom:%'`)).rows)
}

/**
 * 其他欄位換成圖片。文字可能是伺服器接出來的（例如自動編號），寫入時看不出是代號，所以換的時候整欄再檢查一次。
 * 先用他自己的連線看哪些可以；換的時候表格鎖住了，回傳的那一步只確認沒有多出別的。
 * 紀錄與最近刪除裡的不用查：當時不是圖片欄位的，不會從那裡打開，也放不回圖片欄位。
 */
export async function checkColumn(reader: Reader, table: Table, field: Field) {
  const refs = await refsOf(reader.db, reader.cat, table, field)
  const refuse = () => { throw new UserError(`「${field.name}」裡有你現在看不到的圖片，所以不能換成圖片。`, 403) }
  if ((await strange(reader, refs)).size) refuse()
  return async (tx: Db, now: Catalog) => { const at = now.table(table.name); if (minus(await refsOf(tx, now, at, now.field(at, field.name)), refs).size) refuse() }
}

/** 圖片換成文字以後就不算放著圖片了；記下換的人本來看得到，他才換得回來。 */
export async function keepColumn(reader: Reader, table: Table, field: Field) {
  const refs = await refsOf(reader.db, reader.cat, table, field), own = [...minus(refs, await strange(reader, refs))]
  return () => reader.settings.query('insert into tabloom.uploads select $1, h, $2 from unnest($3::text[]) h on conflict do nothing', [reader.database, reader.user, own])
}

/** 這幾筆的圖片與附件欄位放著哪些代號。 */
export const held = (table: Table, rows: Pick<Row, 'values'>[]) =>
  new Set(table.fields.filter((f) => f.kind === 'image' || f.kind === 'file').flatMap((f) => rows.flatMap((r) => hashesIn(r.values[f.name]))))
