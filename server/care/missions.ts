import { createHmac, hkdfSync } from 'node:crypto'
import { joins, LASTS, LEAST, MOST, TOLD, type Mission, type MissionItem } from '../../shared/care/missions.ts'
import { canKeep, seesAll, type Row, type Suspect, type Table } from '../../shared/types.ts'
import type { Meta } from '../table/meta.ts'
import type { Catalog } from '../table/catalog.ts'
import type { Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { fieldKeys } from '../row/history.ts'
import type { Sprouts } from '../learn/sprout.ts'
import { getRows } from '../row/rows.ts'
import { tableOid, tableOids, type Owner } from '../row/trash.ts'
import type { Suspects } from './suspects.ts'

// 團隊任務：開始時記下這張表有哪些可能有錯的，之後每次用看的人自己的帳號現算還剩幾項。
// 只記哪一筆、哪一欄與內容的代號，不記內容，也不記是誰處理的。

/** 同一種寫法可能有上千筆，記前面幾筆就看得出改了沒有。 */
const FEW = 50
/** 先做一眼就知道怎麼改的。 */
const ORDER: Suspect['kind'][] = ['cleared', 'order', 'number', 'date', 'repeat', 'spelling', 'shape', 'missing', 'blank']

/** field 與 other 是欄位的編號，改名後仍找得到。hash 是開始時的內容；ok 是確認過處理好的內容，沒有再變就不必重新檢查。 */
interface Item { key: string; kind: Suspect['kind']; field: number; other: number | null; ids: string[]; hash: string; ok?: string }
interface Saved { id: string; oid: string; user: string | null; items: Item[]; total: number; unknown: string[]; ended: boolean; folded: boolean }

const NONE = '這件團隊任務已經結束了。'
const usable = (t: Table) => t.can.update && !!t.primaryKey && seesAll(t)

export class Missions {
  readonly #db: Db
  readonly #key: Buffer
  readonly #suspects: Suspects
  readonly #sprouts: Sprouts
  constructor(db: Db, secret: string, suspects: Suspects, sprouts: Sprouts) {
    this.#db = db
    this.#suspects = suspects
    this.#sprouts = sprouts
    this.#key = Buffer.from(hkdfSync('sha256', secret, '', 'tabloom missions', 32))
  }

  async purge() { await this.#db.query(`delete from tabloom.missions where coalesce(done_at + make_interval(days => $1), at + make_interval(days => $2)) < now()`, [TOLD, LASTS]) }

  #hash(oid: number, rows: (Row | undefined)[], fields: (string | undefined)[]) {
    return createHmac('sha256', this.#key).update(JSON.stringify([oid, rows.map((r) => r && [r.id, ...fields.map((f) => (f === undefined ? null : r.values[f] ?? null))])])).digest('base64url')
  }

  async start(target: Db, cat: Catalog, owner: Owner, name: string, meta: Meta) {
    const table = cat.table(name)
    if (!canKeep(table) || !usable(table)) throw new UserError('只有可以修改、也看得到全部資料的人能請大家一起補。', 403)
    if ((await meta.checkers(table.name)).length < 2) throw new UserError('這張表只有你能修改。先讓同事可以修改，才能一起補。')
    const found = (await this.#suspects.find(target, cat, table, owner.database)).filter((s) => joins(s.kind)).toSorted((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind))
    const oid = await tableOid(target, cat, table), numbers = new Map([...await fieldKeys(target, cat, table)].map(([num, field]) => [field, num]))
    const picked = found.flatMap((s) => s.items.map((i) => ({ s, i, ids: i.ids.slice(0, FEW) }))).slice(0, MOST)
    if (picked.length < LEAST) throw new UserError(`可能有錯的不到 ${LEAST} 項，直接改會比較快。`)
    const rows = await this.#rows(target, cat, table, picked.flatMap((p) => p.ids))
    // number 的 other 是依哪一欄分開看，改那一欄不算改好。
    const items = picked.flatMap(({ s, i, ids }): Item[] => {
      const field = numbers.get(s.field), other = s.kind === 'order' ? numbers.get(s.other!) ?? null : null
      return field === undefined ? [] : [{ key: i.key, kind: s.kind, field, other, ids, hash: this.#hash(oid, ids.map((id) => rows.get(id)), [s.field, ...(s.kind === 'order' ? [s.other] : [])]) }]
    })
    await this.purge()
    // 表格刪掉了的，不能一直佔著。
    const { rows: [was] } = await this.#db.query<{ id: string; oid: string }>('select id::text, table_oid::text as oid from tabloom.missions where database_id = $1 and done_at is null', [owner.database])
    if (was && !(await target.query('select from pg_class where oid = $1', [was.oid])).rowCount) await this.#db.query('delete from tabloom.missions where id = $1', [was.id])
    const { rowCount } = await this.#db.query('insert into tabloom.missions (database_id, table_oid, user_id, items) values ($1, $2, $3, $4) on conflict do nothing', [owner.database, oid, owner.user, JSON.stringify(items)])
    if (!rowCount) throw new UserError('已經有一件團隊任務在進行。一次只一起補一張表，那一件完成後再開始。', 409)
  }

  /** 看得到的只有能修改這張表、也看得到全部的人。 */
  async list(target: Db, cat: Catalog, owner: Owner, meta: Meta): Promise<Mission[]> {
    const { rows } = await this.#db.query<Saved>(
      `select m.id::text, m.table_oid::text as oid, m.user_id::text as "user", m.items, m.total, m.unknown, m.done_at is not null as ended, exists (select from tabloom.prefs p where p.database_id = $1 and p.user_id = $2 and p.key = 'mission:' || m.id) as folded
         from tabloom.missions m
        where m.database_id = $1 and case when m.done_at is null then m.at > now() - make_interval(days => $3)
          else m.done_at > now() - make_interval(days => $4) and exists (select from tabloom.sunshine_ledger l where l.user_id = $2 and l.kind = 'team' and l.what = 'team:' || m.id) end
        order by m.done_at nulls first, m.id`, [owner.database, owner.user, LASTS, TOLD])
    if (!rows.length) return []
    const tables = cat.tables.filter(usable), names = new Map([...await tableOids(target, cat, tables)].map(([name, oid]) => [String(oid), name]))
    const seen: Mission[] = []
    for (const m of rows) {
      const name = names.get(m.oid)
      if (name === undefined || (m.ended && m.folded)) continue
      seen.push(await this.#read(target, cat, cat.table(name), owner, meta, m))
    }
    return seen
  }

  async #read(target: Db, cat: Catalog, table: Table, owner: Owner, meta: Meta, m: Saved): Promise<Mission> {
    const about = { id: m.id, table: table.name, total: m.ended ? m.total : m.items.length, mine: m.user === owner.user || canKeep(table), folded: m.folded }
    const over: Mission = { ...about, left: 0, parts: [], open: [], unknown: [], done: true }
    if (m.ended) return over
    const oid = Number(m.oid), fields = await fieldKeys(target, cat, table)
    const rows = await this.#rows(target, cat, table, m.items.flatMap((i) => i.ids))
    const { rows: settled } = await this.#db.query<{ key: string }>('select key from tabloom.settled where database_id = $1 and table_oid = $2 and key = any($3)', [owner.database, oid, m.items.map((i) => i.key)])
    const right = new Set(settled.map((s) => s.key)), skipped = new Set(m.unknown)

    /** 內容和開始時一樣的還沒處理；變了而且沒確認過的，要看是不是還有問題，才不會隨便填一個也算。 */
    const states = m.items.map((item) => {
      const field = fields.get(item.field), of = item.ids.map((id) => rows.get(id))
      const hash = this.#hash(oid, of, [field, ...(item.kind === 'order' ? [fields.get(item.other!)] : [])])
      return { item, field, hash, row: of.find((r) => r), done: right.has(item.key) || field === undefined || !of.some((r) => r) || item.ok === hash, changed: hash !== item.hash }
    })
    const doubt = states.filter((s) => !s.done && s.changed)
    if (doubt.length) {
      const still = (await this.#suspects.find(target, cat, table, owner.database)).filter((s) => joins(s.kind))
      for (const s of doubt) {
        const names = [s.field, s.item.other === null ? undefined : fields.get(s.item.other)]
        s.done = !still.some((x) => names.includes(x.field) && x.items.some((i) => i.key === s.item.key || i.ids.some((id) => s.item.ids.includes(id))))
        if (s.done) s.item.ok = s.hash
      }
      if (doubt.some((s) => s.done)) await this.#db.query('update tabloom.missions set items = $2 where id = $1 and done_at is null', [m.id, JSON.stringify(m.items)])
    }

    const say = ({ item, field, row }: typeof states[number]): MissionItem => ({ key: item.key, field: field!, row: row!.id!, label: String((table.labelField && (row!.labels[table.labelField] ?? row!.values[table.labelField])) || `#${row!.id}`) })
    const undone = states.filter((s) => !s.done), open = undone.filter((s) => !skipped.has(s.item.key))
    if (!open.length) { await this.#finish(m.id, (await meta.checkers(table.name)).map((p) => p.id)); return over }
    const parts = new Map<string, Mission['parts'][number]>()
    for (const { item: { kind, other, field: num }, field } of states) {
      if (field === undefined) continue
      const key = JSON.stringify([kind, num, other]), part = parts.get(key) ?? { kind, field, ...(other !== null && { other: fields.get(other) }), total: 0, left: 0 }
      part.total++
      parts.set(key, part)
    }
    for (const { item } of open) parts.get(JSON.stringify([item.kind, item.field, item.other]))!.left++
    return { ...about, left: open.length, parts: [...parts.values()], open: open.map(say), unknown: undone.filter((s) => skipped.has(s.item.key)).map(say), done: false }
  }

  /** 先給造型再記完成：中間斷掉的話下次打開會再做一次，同一個人不會重複拿到。 */
  async #finish(id: string, people: string[]) {
    await this.#sprouts.teamed(people, `team:${id}`)
    await this.#db.query(`update tabloom.missions set done_at = now(), items = '[]', unknown = '{}', total = jsonb_array_length(items) where id = $1 and done_at is null`, [id])
  }

  /** 查不到的也算處理好，才不會有人猜一個填上去；維護的人仍然看得到這一項。 */
  async unknown(target: Db, cat: Catalog, owner: Owner, meta: Meta, id: string, key: string, on: boolean) {
    const mission = await this.#one(target, cat, owner, meta, id)
    if (![...mission.open, ...mission.unknown].some((i) => i.key === key)) throw new UserError('這一項已經處理好了。', 409)
    await this.#db.query(`update tabloom.missions set unknown = case when $3 then array_append(array_remove(unknown, $2), $2) else array_remove(unknown, $2) end where id = $1 and done_at is null`, [id, key, on])
  }

  async end(target: Db, cat: Catalog, owner: Owner, meta: Meta, id: string) {
    if (!(await this.#one(target, cat, owner, meta, id)).mine) throw new UserError('只有開始的人和維護這張表的人能結束。', 403)
    await this.#db.query('delete from tabloom.missions where id = $1 and done_at is null', [id])
  }

  async #one(target: Db, cat: Catalog, owner: Owner, meta: Meta, id: string) {
    const mission = (await this.list(target, cat, owner, meta)).find((m) => m.id === id && !m.done)
    if (!mission) throw new UserError(NONE, 404)
    return mission
  }

  async #rows(target: Db, cat: Catalog, table: Table, ids: string[]) {
    return new Map((await getRows(target, cat, table, [...new Set(ids)])).map((r) => [r.id!, r]))
  }
}
