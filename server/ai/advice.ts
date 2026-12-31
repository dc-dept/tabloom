import type pg from 'pg'
import { reason, whyOf } from '../../shared/care/suspects.ts'
import type { Suggestion, CellValue, Field, FieldEdit, Suspect, SuspectItem, Table } from '../../shared/types.ts'
import { readItems, tableNames } from './assistant.ts'
import type { Catalog } from '../table/catalog.ts'
import { record, type Reader } from './data.ts'
import { transaction, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { nameLinks, nameOf } from '../row/history.ts'
import { codeField, getRows } from '../row/rows.ts'
import { Secrets } from '../secrets.ts'

// 個人金鑰的 AI 幫忙看「要處理的」：它看得到哪些可疑、為什麼，只能提建議；改不改、對不對都由本人在畫面上按。

/** 一次給 AI 看這麼多項；提過建議的不再列，處理完再查就是下一批。 */
const AT_ONCE = 40
/** 建議放著沒有處理，過這麼多天就刪除。 */
const KEEP_DAYS = 30
/** 代號很長，給 AI 前面這一段就分得出來。 */
const SHORT = 12

interface Owner { database: string; user: string }
type Saved = Omit<Suggestion, 'key' | 'by' | 'labels' | 'see'> & { see: { table: string; id: string }[]; /** 有錯的是哪幾筆。 */ ids: string[] }
export interface AdviceInput { item: string; do: Suggestion['do']; field?: string; value?: string | number | boolean | null; id?: string; basis: string; see?: { table: string; id: string }[] }

export class AdviceBook {
  readonly #db: pg.Pool
  readonly #secrets: Secrets
  constructor(db: pg.Pool, secret: string) {
    this.#db = db
    this.#secrets = new Secrets(secret, 'tabloom advice')
  }

  async purge() {
    await this.#db.query('delete from tabloom.advice where at < now() - make_interval(days => $1)', [KEEP_DAYS])
  }

  /** 同一項再提一次，就換成新的。 */
  async save({ database, user }: Owner, by: string, oid: string, list: { key: string; saved: Saved }[]) {
    await transaction(this.#db, async (tx) => {
      const keys = list.map((x) => x.key)
      await tx.query('delete from tabloom.advice where database_id = $1 and user_id = $2 and table_oid = $3 and key = any($4)', [database, user, oid, keys])
      await tx.query(`insert into tabloom.advice (database_id, user_id, table_oid, key, key_name, payload) select $1, $2, $3, k, $4, p from unnest($5::text[], $6::bytea[]) x (k, p)`,
        [database, user, oid, by, keys, list.map((x) => this.#secrets.encrypt(JSON.stringify(x.saved), `${database}/${user}`))])
    })
  }

  async keys({ database, user }: Owner): Promise<Set<string>> {
    const { rows } = await this.#db.query<{ key: string }>('select key from tabloom.advice where database_id = $1 and user_id = $2', [database, user])
    return new Set(rows.map((r) => r.key))
  }

  /** 給本人看的，每張表一組。依據與有錯的那幾筆都現查，只要有一筆後來看不到，整個建議就不給，因為文字裡抄了它的內容。 */
  async all({ database, user }: Owner, target: Db, cat: Catalog): Promise<Record<string, Suggestion[]>> {
    const { rows } = await this.#db.query<{ oid: string; key: string; by: string; payload: Buffer }>('select table_oid::text as oid, key, key_name as by, payload from tabloom.advice where database_id = $1 and user_id = $2 order by id', [database, user])
    if (!rows.length) return {}
    const names = await tableNames(target, cat)
    const list = rows.flatMap(({ oid, payload, ...a }) => {
      const table = cat.tables.find((t) => t.name === names.get(oid)), saved = JSON.parse(this.#secrets.decrypt(payload, `${database}/${user}`)) as Saved
      return table?.can.update && (!saved.field || table.fields.some((f) => f.name === saved.field)) ? [{ table, a: { ...a, ...saved } }] : []
    })
    const called = new Map<string, string>()
    for (const t of cat.tables) {
      const ids = [...new Set(list.flatMap(({ table, a }) => [...(table === t ? a.ids.map((id) => ({ table: t.name, id })) : []), ...a.see].filter((s) => s.table === t.name).map((s) => s.id)))]
      if (ids.length) for (const r of await getRows(target, cat, t, ids)) called.set(`${t.name}\n${r.id}`, nameOf(t, r) ?? `#${r.id}`)
    }
    const seen = list.filter(({ table, a }) => a.ids.every((id) => called.has(`${table.name}\n${id}`)) && a.see.every((s) => called.has(`${s.table}\n${s.id}`)))
    const done: Record<string, Suggestion[]> = {}
    for (const table of new Set(seen.map((x) => x.table))) {
      const own = seen.filter((x) => x.table === table).map(({ a }) => ({ a, edit: a.field ? { field: a.field, before: null, after: a.value ?? null, labels: {} } as FieldEdit : null }))
      await nameLinks(target, cat, table, own.flatMap((x) => x.edit ?? []))
      done[table.name] = own.map(({ a: { ids: _, ...a }, edit }) => ({ ...a, ...(edit && { labels: edit.labels }), see: a.see.map((s) => ({ ...s, name: called.get(`${s.table}\n${s.id}`)! })) }))
    }
    return done
  }
}

const said = (e: FieldEdit, v: CellValue) => (v === null ? null : e.labels[String(v)] ?? v)

/** 給 AI 看的清單：哪一項、為什麼可疑、平常是什麼樣子，以及那幾筆的內容。 */
export function todoList(link: Reader['link'], found: { table: Table; suspects: Suspect[] }[], advised: ReadonlySet<string>) {
  const all = found.flatMap(({ table, suspects }) => suspects.flatMap((s) => s.items.map((item) => ({ table, s, item }))))
  const left = all.filter((x) => !advised.has(x.item.key)), shown = left.slice(0, AT_ONCE)
  const items = shown.map(({ table, s, item }) => {
    const field = table.fields.find((f) => f.name === s.field)!, [what, why] = reason(s), detail = whyOf(s, field, item), usual = item.usual ?? s.usual
    return {
      item: item.key.slice(0, SHORT), table: table.name, field: s.field, problem: `${what}。${why}${detail && `${detail}。`}`,
      ...(s.other && { otherField: s.other }), ...(usual && s.kind !== 'shape' && { usual }),
      ...(item.from !== undefined && { now: item.from, rowsWithThis: item.ids.length }), ...(item.fix && { tabloomGuess: item.fix.label ?? item.fix.value }),
      ...(item.past && { recentChanges: item.past.map((p) => ({ before: said(p, p.before), after: said(p, p.after), at: p.at, by: p.by })) }),
      rows: item.rows.map((r) => record(table, table.fields, r, link)),
    }
  })
  const summary = !all.length ? '沒有看起來有問題的資料。' : !left.length ? '每一項都已經提過建議，等本人決定。'
    : `還有 ${left.length} 項可能有錯${shown.length < left.length ? `，先列 ${shown.length} 項，提完建議再查一次` : ''}。${all.length > left.length ? `另外 ${all.length - left.length} 項已經提過建議。` : ''}`
  return { summary, items }
}

/** 建議的內容在不在依據的那幾筆裡；抄錯或編出來的多半不在。 */
function appears(f: Field, value: CellValue, shown: string, texts: string[]) {
  if (value === null) return true
  const all = texts.join('\n').normalize('NFKC')
  if (f.kind === 'number') return (all.replace(/(\d),(?=\d{3})/g, '$1').match(/\d+(\.\d+)?/g) ?? []).some((n) => Number(n) === Math.abs(Number(value)))
  if (f.kind === 'date' || f.kind === 'datetime') {
    const [y, m, d] = String(value).slice(0, 10).split('-').map(Number)
    return new RegExp(`(${y}|${y! - 1911})[-/.年 ]*0?${m}[-/.月 ]*0?${d}(?!\\d)|(?<![\\d/.-])0?${m}[/月]0?${d}(?!\\d)`).test(all)
  }
  const bare = (s: string) => s.normalize('NFKC').replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase()
  return bare(all).includes(bare(shown))
}

/** 依據寫的是別的編號時，說出是哪一個；看錯隔壁那一筆，內容本身是看不出來的。 */
function otherCode(code: string, value: CellValue, texts: string[]) {
  const shape = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\d+/g, '\\d+')
  if (!/\d/.test(code) || !/[^\d]/.test(code)) return undefined
  const said = [...texts.join('\n').normalize('NFKC').matchAll(new RegExp(`(?<![\\w-])${shape}(?![\\w-])`, 'gi'))].map((m) => m[0])
  return said.some((x) => x.toLowerCase() === code.toLowerCase() || x === value) ? undefined : said[0]
}

/** 檢查 AI 提的建議：要對得到現在可疑的某一項，內容填得進去，依據的那幾筆也真的存在。 */
export async function readAdvice(tx: pg.PoolClient, cat: Catalog, table: Table, suspects: Suspect[], input: AdviceInput[]): Promise<{ key: string; saved: Saved }[]> {
  if (new Set(input.map((i) => i.item)).size !== input.length) throw new UserError('同一項只能提一個建議。')
  const items = new Map(suspects.flatMap((s) => s.items.map((item): [string, { s: Suspect; item: SuspectItem }] => [item.key.slice(0, SHORT), { s, item }])))
  const rows = new Map<string, { table: Table; texts: string[] }>()
  for (const t of new Set(input.flatMap((i) => (i.see ?? []).map((s) => s.table)))) {
    const from = cat.table(t), ids = [...new Set(input.flatMap((i) => (i.see ?? []).filter((s) => s.table === t).map((s) => s.id)))]
    for (const r of await getRows(tx, cat, from, ids)) rows.set(`${t}\n${r.id}`, { table: from, texts: from.fields.flatMap((f) => String(r.labels[f.name] ?? r.values[f.name] ?? '')) })
  }
  const out: { key: string; saved: Saved }[] = []
  for (const [n, a] of input.entries()) {
    const at = `第 ${n + 1} 項`, hit = items.get(a.item)
    if (!hit) throw new UserError(`${at}的 item「${a.item}」找不到，可能已經處理過，或內容剛改過。請用 list_doubts 再查一次。`, 404)
    const { s, item } = hit, ids = item.rows.map((r) => r.id!), basis = a.basis.trim(), see = a.see ?? []
    if (!basis) throw new UserError(`${at}要寫 basis：${a.do === 'ask' ? '要問什麼' : '依據是什麼'}。`)
    const gone = see.find((x) => !rows.has(`${x.table}\n${x.id}`))
    if (gone) throw new UserError(`${at}的依據「${gone.table}」裡沒有 id 是「${gone.id}」的資料。`, 404)
    if (a.do !== 'fix') { out.push({ key: item.key, saved: { do: a.do, basis, see, ids } }); continue }

    const field = a.field ?? s.field
    if (field !== s.field && !(s.kind === 'order' && field === s.other)) throw new UserError(`${at}只能改「${s.field}」${s.kind === 'order' ? `或「${s.other}」` : ''}。`)
    if (a.value === undefined || a.value === null || a.value === '') throw new UserError(`${at}要寫 value：改成什麼。看不出來就改用 ask。`)
    const row = s.kind === 'repeat' ? a.id : item.ids[0]
    if (!row || !item.ids.includes(row)) throw new UserError(`${at}有好幾筆，要用 id 說明改的是哪一筆。`)
    const [read] = await readItems(tx, cat, table, 'update', [{ id: row, values: [{ field, value: a.value }] }])
    if (!read) throw new UserError(`${at}建議的內容和現在一樣。沒有錯的話請用 right。`)
    const value = read.values[field] ?? null, f = cat.field(table, field)
    // 寫法統一看其他筆就知道，改回原本的看修改紀錄就知道；其他的要說得出是從哪一筆看到的，不然就是猜的。
    const undoes = !!item.past && value === item.fix?.value
    if (!see.length && s.kind !== 'spelling' && s.kind !== 'shape' && !undoes) throw new UserError(`${at}要用 see 寫出依據在哪一筆。找不到依據就不要猜，改用 ask，寫出要問什麼。`)
    const unseen = see.length > 0 && s.kind !== 'shape' && s.kind !== 'spelling' && !appears(f, value, String(a.value), see.flatMap((x) => rows.get(`${x.table}\n${x.id}`)!.texts))
    const code = codeField(table)?.name ?? table.labelField, own = code && item.rows.find((r) => r.id === row)?.values[code]
    const stray = own ? otherCode(String(own), value, see.filter((x) => x.table !== table.name).flatMap((x) => rows.get(`${x.table}\n${x.id}`)!.texts)) : undefined
    out.push({ key: item.key, saved: { do: 'fix', ids, field, value, ...(s.kind === 'repeat' && { row }), basis, see, ...(unseen && { unseen }), ...(stray && { stray }) } })
  }
  return out
}
