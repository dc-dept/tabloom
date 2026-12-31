import { isBorrowed, seesAll, searchTerms, splitMulti, type CellValue, type Field, type PastQuery, type PastRow, type PastTable, type Row, type Table } from '../../shared/types.ts'
import { byNumber, type Catalog } from '../table/catalog.ts'
import { quote, type Db } from '../db.ts'
import { isPgError, UserError } from '../errors.ts'
import { fieldKeys, type RowHistory, type Step } from './history.ts'
import { getRows } from './rows.ts'
import type { Owner } from './trash.ts'

// 整張表在某一刻的內容：從現在的內容開始，把之後的每一步倒著走回去。只讀取，不會改到任何資料。
// 走不回去的（在 tabloom 以外改的、沒有留下內容的）一定要說出來，不能猜。

const YEAR = 365 * 86_400_000
/** 整張表都要讀出來才能搜尋與分頁，太大就只列有變動的。 */
const WHOLE = 50_000

type Values = Record<string, CellValue>
/** 一筆資料在那一刻的樣子：row 還在、none 還沒有、gone 有但看不到內容、lost 有但不知道內容。unsure 是中間有沒記到的修改的欄位。 */
export interface Past { kind: 'row' | 'none' | 'gone' | 'lost'; values: Values; unsure: Set<string> }

/** 把一筆資料從現在走回去；steps 是最新的在前面。mine 是能不能看這一次刪除的內容。 */
export function rewind(now: Values | null, steps: Step[], from: number, mine: (s: Step) => boolean, pk: string): Past {
  let kind: Past['kind'] = now ? 'row' : 'none', values: Values = { ...now }, unsure = new Set<string>()
  /** 復原之後的內容就是刪除當時的內容，走到那一次刪除時接回來。 */
  let kept: { values: Values; unsure: Set<string>; since?: number } | null = null
  for (const [i, s] of steps.entries()) {
    const at = Date.parse(s.at)
    if (s.action === 'insert') { kind = 'none'; if (kept?.since === undefined) kept = null }
    else if (s.action === 'restore') {
      kept = kind === 'row' ? { values, unsure, ...(s.deletedAt && { since: Date.parse(s.deletedAt) }) } : null
      kind = 'none'
    } else if (s.action === 'delete') {
      const { since } = kept ?? {}
      // 復原的是哪一次刪除：那個時間之後的第一次。中間可能有另一筆用過同一個編號。
      const same = kept && (since === undefined || (since > from && at >= since && !steps.slice(i + 1).some((x) => x.action === 'delete' && Date.parse(x.at) >= since)))
      if (same) { ({ values, unsure } = kept!); kind = 'row'; kept = null }
      else if (s.changes?.length && mine(s)) { values = { ...Object.fromEntries(s.changes.map((c) => [c.field, c.before])), [pk]: s.row }; unsure = new Set(); kind = 'row' }
      else kind = 'gone'
    } else if (kind === 'none') kind = 'lost'
    else if (kind === 'row') {
      for (const { field, before, after } of s.changes ?? []) {
        if ((values[field] ?? null) !== after) unsure.add(field)
        values[field] = before
      }
    }
  }
  return { kind, values, unsure }
}

const byRow = (steps: Step[]) => {
  const all = new Map<string, Step[]>()
  for (const s of steps) { const list = all.get(s.row); if (list) list.push(s); else all.set(s.row, [s]) }
  return all
}

interface Reader { db: Db; cat: Catalog; history: RowHistory; owner: Owner }

/** 有變動過的每一筆，那一刻的樣子和現在的樣子。 */
async function touched({ db, cat, history, owner }: Reader, table: Table, at: string, ids?: string[]) {
  const whole = seesAll(table), every = whole && !!owner.every
  const { steps, first } = await history.since(db, cat, table, owner.database, at, every, ids)
  const all = byRow(steps)
  const now = new Map((await getRows(db, cat, table, [...all.keys()])).map((r) => [r.id!, r]))
  const found = new Map<string, { past: Past; now: Row | null }>()
  for (const [id, list] of all) {
    const row = now.get(id) ?? null
    // 只看得到一部分的人分不出是刪掉了還是看不到，所以只算現在看得到的。
    if (!row && !whole) continue
    found.set(id, { past: rewind(row?.values ?? null, list, Date.parse(at), (s) => every || (whole && s.user === String(owner.user)), table.primaryKey!), now: row })
  }
  return { found, first }
}

/** 連結對象當時叫什麼。改過名的用當時的名稱；看不到或沒有留下內容的不在裡面。 */
async function namesAt(reader: Reader, target: Table, at: string, ids: string[]) {
  const names = new Map<string, string | null>()
  if (!ids.length || !target.primaryKey) return names
  const label = target.labelField ?? target.primaryKey, pk = quote(target.primaryKey)
  const { rows } = await reader.db.query<{ id: string; label: string | null }>(
    `select l.${pk}::text as id, l.${quote(label)}::text as label from ${reader.cat.ref(target)} l where l.${pk}::text = any($1)`, [ids])
  for (const r of rows) names.set(r.id, r.label)
  const slim = { ...target, masked: undefined, fields: target.fields.filter((f) => f.name === label || f.primaryKey) }
  for (const [id, { past }] of (await touched(reader, slim, at, ids)).found) if (past.kind === 'row') names.set(id, past.values[label] == null ? null : String(past.values[label]))
  return names
}

const COMPUTED = new Set<Field['kind']>(['text', 'longtext', 'number', 'date', 'select', 'checkbox'])

/** 資料庫自己算的欄位（小計、含稅價）：用當時的內容照現在的算式重算。 */
async function compute({ db, cat }: Reader, table: Table, computed: Field[], given: Field[], rows: { values: Values; unsure: Set<string> }[]) {
  const fields = computed.filter((f) => COMPUTED.has(f.kind))
  for (const f of computed) if (!fields.includes(f)) for (const r of rows) { r.values[f.name] = null; r.unsure.add(f.name) }
  if (!fields.length || !rows.length) return
  const { rows: sql } = await db.query<{ name: string; expr: string }>(
    `select a.attname as name, pg_get_expr(d.adbin, d.adrelid) as expr from pg_attribute a join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
      where a.attrelid = $1::regclass and a.attgenerated <> ''`, [cat.ref(table)])
  const usable = fields.flatMap((f) => { const e = sql.find((x) => x.name === f.name)?.expr; return e ? [{ f, e }] : [] })
  const json = (r: { values: Values }) => JSON.stringify(Object.fromEntries(given.filter((f) => !f.cell && !f.via && f.kind !== 'multi' && f.kind !== 'other').map((f) => [f.name, r.values[f.name] ?? null])))
  const run = async (part: typeof rows) => {
    const { rows: done } = await db.query<(string | null)[]>({ rowMode: 'array', values: [part.map(json)],
      text: `select ${usable.map((u) => u.e).join(', ')} from unnest($1::text[]) with ordinality as "tabloom u"("tabloom j", "tabloom n"),
        lateral jsonb_populate_record(null::${cat.ref(table)}, "tabloom j"::jsonb) as ${quote(table.name)} order by "tabloom n"` })
    done.forEach((cells, i) => usable.forEach(({ f }, c) => { part[i]!.values[f.name] = cells[c] ?? null; if (given.some((g) => part[i]!.unsure.has(g.name) && f.formula?.steps.some((s) => s.field === g.name) || part[i]!.unsure.has(f.formula?.first ?? ''))) part[i]!.unsure.add(f.name) }))
  }
  const blank = (r: typeof rows[number]) => { for (const f of fields) { r.values[f.name] = null; r.unsure.add(f.name) } }
  if (!usable.length) return rows.forEach(blank)
  try {
    await run(rows)
  } catch (e) {
    if (!isPgError(e)) throw e
    // 欄位後來換了類型時，以前的內容可能放不進去：一筆一筆算，算不出來的說不確定。
    if (rows.length > 500) return rows.forEach(blank)
    for (const r of rows) await run([r]).catch((x) => { if (!isPgError(x)) throw x; blank(r) })
  }
}

export async function tableAt(reader: Reader, name: string, q: PastQuery): Promise<PastTable> {
  const { db, cat, owner } = reader, table = cat.table(name), when = Date.parse(q.at)
  if (!table.primaryKey) throw new UserError(`「${name}」沒有單一欄位的主鍵，所以沒有修改紀錄，不能回看。`, 409)
  if (Number.isNaN(when)) throw new UserError('日期不正確。')
  if (when > Date.now()) throw new UserError('請選已經過去的日期。')
  if (when < Date.now() - YEAR) throw new UserError('修改紀錄只保留一年，請選一年以內的日期。')
  const wide = cat.cellsIn(name)[0]?.table.name
  if (wide || [...await cat.meta.fields()].some(([, fields]) => [...fields.values()].some((f) => f.kind === 'cell' && f.options.table === name))) {
    throw new UserError(wide ? `「${name}」的內容是在「${wide}」填的，修改紀錄也在那裡，請到「${wide}」回看。` : `「${name}」的內容是在另一張表填的，所以不能在這裡回看。`, 409)
  }

  // 從別張表帶來的、統計的、讀取時才算的沒有自己的紀錄，也不能用現在的內容充數。
  const fields = table.fields.filter((f) => !isBorrowed(f) || f.cell), slim: Table = { ...table, masked: undefined, fields }
  const keyed = new Set((await fieldKeys(db, cat, slim)).values())
  const computed = fields.filter((f) => !keyed.has(f.name)), given = fields.filter((f) => keyed.has(f.name))
  const at = new Date(when).toISOString()
  const { found, first } = await touched(reader, slim, at)
  const idsOf = (f: Field, v: CellValue | undefined) => (f.via ? splitMulti(v) : v === null || v === undefined ? [] : [String(v)])
  // 挑了好幾個時，看不到或已經刪除的不列出來，和修改紀錄一樣；也不能說有看不到的改過。
  for (const f of owner.every ? [] : fields.filter((x) => x.via)) {
    const pasts = [...found.values()].map((x) => x.past), names = await namesAt(reader, cat.table(f.linkTable!), at, [...new Set(pasts.flatMap((p) => idsOf(f, p.values[f.name])))])
    for (const p of pasts) {
      p.values[f.name] = idsOf(f, p.values[f.name]).filter((id) => names.has(id)).join('\n') || null
      if (!seesAll(cat.table(f.linkTable!))) p.unsure.delete(f.name)
    }
  }
  await compute(reader, slim, computed, given, [...found.values()].flatMap(({ past }) => (past.kind === 'row' ? [past] : [])))

  const pk = quote(table.primaryKey)
  const n = (await db.query<{ n: number }>(`select count(*)::int as n from ${cat.ref(table)}`)).rows[0]!.n
  const rows: PastRow[] = [], missing = { gone: 0, lost: 0 }
  const count = { then: n, changed: 0, added: 0, removed: 0 }
  for (const [id, { past, now }] of found) {
    if (past.kind === 'gone' || past.kind === 'lost') {
      // 看得到整張表的人才會知道有這幾筆；現在還在的，是同一個編號換了一筆。
      if (seesAll(table)) { missing[past.kind]++; count.then++ }
      if (now) { count.added++; count.then--; rows.push({ id, was: null, now, changed: [], unsure: [] }) }
    } else if (past.kind === 'none') {
      if (now) { count.added++; count.then--; rows.push({ id, was: null, now, changed: [], unsure: [] }) }
    } else {
      const changed = now ? fields.filter((f) => (past.values[f.name] ?? null) !== (now.values[f.name] ?? null)).map((f) => f.name) : []
      if (!now) { count.removed++; count.then++ } else if (changed.length) count.changed++
      rows.push({ id, was: { id, values: Object.fromEntries(fields.map((f) => [f.name, past.values[f.name] ?? null])), labels: {} }, now, changed, unsure: [...past.unsure] })
    }
  }

  let list = rows.filter((r) => (q.show === 'changed' ? r.was && r.now && r.changed.length : q.show === 'added' ? !r.was : r.was && !r.now))
  if (q.show === 'all') {
    if (n + count.removed > WHOLE) throw new UserError(`這張表超過 ${WHOLE.toLocaleString()} 筆，不能一次列出那天的整張表。請看「改過的」「後來新增的」與「後來刪除的」。`, 409)
    const { rows: ids } = await db.query<{ id: string }>(`select r.${pk}::text as id from ${cat.ref(table)} r`)
    const still = await getRows(db, cat, slim, ids.map((r) => r.id).filter((id) => !found.has(id)))
    list = [...rows.filter((r) => r.was), ...still.map((r): PastRow => ({ id: r.id!, was: { ...r, labels: {} }, now: r, changed: [], unsure: [] }))]
  }

  for (const f of fields) {
    if (f.kind !== 'link' && !f.via) continue
    const names = await namesAt(reader, cat.table(f.linkTable!), at, [...new Set(list.flatMap((r) => idsOf(f, r.was?.values[f.name])))])
    for (const { was } of list) {
      if (!was) continue
      const ids = idsOf(f, was.values[f.name])
      was.labels[f.name] = ids.length ? ids.map((id) => (names.get(id) ?? (f.via ? `#${id}` : '')).replaceAll('\n', ' ')).join('\n') || null : null
    }
  }

  const terms = searchTerms(q.search ?? '').map((t) => t.toLowerCase())
  if (terms.length) list = list.filter((r) => { const text = [r.was, r.now].flatMap((x) => (x ? [...Object.entries(x.values).filter(([name]) => x.labels[name] == null).map(([, v]) => v), ...Object.values(x.labels)] : [])).join('\n').toLowerCase(); return terms.every((t) => text.includes(t)) })
  list.sort((a, b) => byNumber(a.id, b.id))
  const from = q.offset ?? 0
  return {
    fields: fields.map((f) => f.name), left: table.fields.filter((f) => !fields.includes(f)).map((f) => f.name), count, missing, found: list.length, rows: list.slice(from, from + 100),
    first: seesAll(table) ? first : null, whole: seesAll(table), outside: await cat.meta.hasWriters(),
  }
}
