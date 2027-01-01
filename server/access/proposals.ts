import { createHash } from 'node:crypto'
import type pg from 'pg'
import type { CellValue, Field, Numbering, Awaiting, Row, Table } from '../../shared/types.ts'
import type { Catalog, Held } from '../table/catalog.ts'
import { updateRows } from '../row/changes.ts'
import type { Db } from '../db.ts'
import { isPgError, UserError } from '../errors.ts'
import { fieldKeys, nameLinks, nameOf } from '../row/history.ts'
import { checkOpen, getRows, insertRows } from '../row/rows.ts'
import { held as heldIn, minus, refsIn, type Wanted } from './seen.ts'
import { Secrets } from '../secrets.ts'
import { assignNumbers } from '../table/serial.ts'
import type { Owner } from '../row/trash.ts'

// 要負責人同意的修改：先收在設定資料庫，表格裡維持原本的內容，同意之後才用同意的人的帳號寫入。

/** 一個人在一個資料庫裡最多有幾件在等。 */
const MAX_WAITING = 5000
/** 畫面一次最多列出幾件；超過的處理掉一些就會出現。 */
const MAX_SHOWN = 1000
/** 處理過的留多久，和修改紀錄一樣。 */
const DAYS = 365

/** 每一格是欄位的編號、名稱、要改成什麼、送出當時的內容；欄位改名後用編號找得到。 */
interface Payload { cells: [number | null, string, CellValue, CellValue][]; number?: Numbering; /** 送出時放在圖片與附件欄位裡的代號；只有這些同意之後能寫進去。 */ refs?: string[] }
interface Saved { id: string; table: string; row: string | null; action: Awaiting['action']; payload: Buffer; user: string | null; by: string | null; at: string; state: Awaiting['state']; reason: string | null; decider: string | null }
export interface Asked { id: string; table: string; row: string | null; action: Awaiting['action']; user: string | null; values: Record<string, CellValue>; expect: Record<string, CellValue>; number?: Numbering; refs: Set<string> }

const SELECT = `select p.id::text, p.table_name as table, p.row_id as row, p.action, p.payload, p.user_id::text as "user", u.email as by, to_json(p.at) #>> '{}' as at, p.state, p.reason, w.email as decider
  from tabloom.proposals p left join tabloom.users u on u.id = p.user_id left join tabloom.users w on w.id = p.decided_by`

/** 每次送出的內容都重新加密，所以改過就會不同。 */
const versionOf = (payload: Buffer) => createHash('sha256').update(payload).digest('base64url').slice(0, 16)

export class Proposals {
  readonly #db: pg.Pool
  readonly #secrets: Secrets
  constructor(db: pg.Pool, secret: string) {
    this.#db = db
    this.#secrets = new Secrets(secret, 'tabloom proposals')
  }

  async purge() { await this.#db.query(`delete from tabloom.proposals where state <> 'waiting' and decided_at < now() - make_interval(days => $1)`, [DAYS]) }

  #seal = (payload: Payload, database: string) => this.#secrets.encrypt(JSON.stringify(payload), database)
  #open = (payload: Buffer, database: string) => JSON.parse(this.#secrets.decrypt(payload, database)) as Payload

  /** 送出。同一個人對同一筆還在等的合在一起；改回現在的內容就不必再等。回傳還在等的件數。 */
  async add(target: Db, cat: Catalog, held: Held[], { database, user }: { database: string; /** null 是已經離開的同事，只有範本用。 */ user: string | null }, /** 收下新送出的編號。 */ fresh: string[] = []): Promise<number> {
    let count = 0
    const tx = await this.#db.connect()
    try {
      await tx.query('begin')
      // 同一個人同時送出好幾次時一個一個來，才不會各自留下一件。
      await tx.query('select from tabloom.users where id = $1 for update', [user])
      const { rows: [n] } = await tx.query<{ n: number }>(`select count(*)::int as n from tabloom.proposals where database_id = $1 and user_id = $2 and state = 'waiting'`, [database, user])
      if (held.length > MAX_WAITING) throw new UserError(`一次最多送出 ${MAX_WAITING.toLocaleString()} 筆，請分成幾次。`)
      if (n!.n + held.length > MAX_WAITING) throw new UserError(`你送出的還有 ${n!.n.toLocaleString()} 件在等同意，太多了。請先請負責人處理。`, 409)
      for (const table of new Set(held.map((h) => h.table))) {
        const names = await fieldKeys(target, cat, table), numbers = new Map([...names].map(([num, name]) => [name, num]))
        const items = held.filter((h) => h.table === table), rows = items.flatMap((h) => h.row ?? [])
        const { rows: old } = await tx.query<Saved>(`${SELECT} where p.database_id = $1 and p.table_name = $2 and p.user_id = $3 and p.state = 'waiting' and p.row_id = any($4)`, [database, table.name, user, rows])
        const adds = items.some((h) => h.key) ? (await tx.query<Saved>(`${SELECT} where p.database_id = $1 and p.table_name = $2 and p.user_id = $3 and p.state = 'waiting' and p.action = 'add'`, [database, table.name, user])).rows
          .map((o) => ({ ...o, values: Object.fromEntries(this.#open(o.payload, database).cells.map(([num, name, to]) => [(num !== null && names.get(num)) || name, to])) })) : []
        for (const h of items) {
          // 程式重送同一筆新增時，換掉還在等的那一件。
          const again = h.key && adds.find((o) => h.key!.every((k) => String(o.values[k] ?? '').trim().toLowerCase() === String(h.values[k] ?? '').trim().toLowerCase()))
          const was = again || old.find((o) => o.row === h.row && o.action === h.action)
          if (h.action === 'del' && was) { count++; continue }
          const waiting = was && !again ? this.#open(was.payload, database) : undefined
          const kept = waiting ? waiting.cells.map(([num, name, ...rest]): Payload['cells'][number] => [num, (num !== null && names.get(num)) || name, ...rest]).filter(([, name]) => !(name in h.values) && !h.same?.includes(name)) : []
          const cells = [...kept, ...Object.entries(h.values).map(([name, v]): Payload['cells'][number] => [numbers.get(name) ?? null, name, v, h.expect[name] ?? null])]
          if (h.action === 'edit' && !cells.length) {
            if (was) await tx.query('delete from tabloom.proposals where id = $1', [was.id])
            continue
          }
          count++
          const payload = this.#seal({ cells, ...(h.number && { number: h.number }), refs: [...new Set([...waiting?.refs ?? [], ...heldIn(table, [h])])] }, database)
          if (was) await tx.query('update tabloom.proposals set payload = $2, at = now() where id = $1', [was.id, payload])
          else fresh.push((await tx.query<{ id: string }>('insert into tabloom.proposals (database_id, table_name, row_id, action, payload, user_id) values ($1, $2, $3, $4, $5, $6) returning id::text', [database, table.name, h.row ?? null, h.action, payload, user])).rows[0]!.id)
        }
      }
      await tx.query('commit')
    } catch (e) {
      await tx.query('rollback')
      throw e
    } finally { tx.release() }
    return count
  }

  /** 欄位改過名稱時換成新的；已經刪除的不列。 */
  async #read(target: Db, cat: Catalog, table: Table, saved: Saved[], database: string) {
    const names = saved.length ? await fieldKeys(target, cat, table) : new Map<number, string>()
    return saved.map((s) => {
      const { cells, number, refs = [] } = this.#open(s.payload, database)
      return { ...s, number, refs: new Set(refs), cells: cells.flatMap(([num, name, to, was]) => {
        const field: Field | undefined = table.fields.find((f) => f.name === ((num !== null && names.get(num)) || name))
        return field ? [{ field: field.name, to, was }] : []
      }) }
    })
  }

  /** 我能處理的、我送出的，以及看得到的那幾筆有誰送了修改。內容用讀取者自己的權限現讀。 */
  async list(target: Db, cat: Catalog, { database, user }: Owner): Promise<{ list: Awaiting[]; more: boolean }> {
    const yes = cat.tables.filter((t) => t.gate?.approve).map((t) => t.name)
    const { rows } = await this.#db.query<Saved>(`${SELECT} where p.database_id = $1 and p.table_name = any($2)
      and (p.state = 'waiting' or (p.user_id = $3 and p.decided_at > now() - interval '14 days'))
      order by p.user_id = $3 desc, p.table_name = any($4) desc, p.id limit ${MAX_SHOWN + 1}`, [database, cat.tables.map((t) => t.name), user, yes])
    const more = rows.length > MAX_SHOWN, list: Awaiting[] = []
    for (const table of cat.tables) {
      const saved = rows.slice(0, MAX_SHOWN).filter((r) => r.table === table.name)
      if (!saved.length) continue
      const now = new Map((table.primaryKey ? await getRows(target, cat, table, [...new Set(saved.flatMap((s) => s.row ?? []))]) : []).map((r) => [r.id!, r]))
      const found = (await this.#read(target, cat, table, saved, database)).flatMap((s): Awaiting[] => {
        const mine = s.user === String(user), approve = !!table.gate?.approve && (!mine || table.gate.holds), open = mine || approve
        const row: Row | undefined = s.row === null ? undefined : now.get(s.row)
        // 別人送的：只說哪幾格在等。看不到的那一筆不提；能處理的人才知道有人要新增。
        if (!open && !row) return []
        const cells = s.action === 'edit' && !open && !s.cells.length ? null : s.cells
        if (!cells) return []
        return [{ id: s.id, version: versionOf(s.payload), table: s.table, action: s.action, row: s.row, by: s.by, at: s.at, mine, approve, open, state: s.state, reason: open ? s.reason : null, decider: s.decider,
          label: row ? nameOf(table, row) : s.action === 'add' ? cells.find((c) => c.field === table.labelField)?.to?.toString() ?? null : null,
          ...(s.row !== null && !row && { gone: true as const }),
          edits: cells.map(({ field, to, was }) => {
            const before = open && s.state === 'waiting' ? row?.values[field] ?? null : open ? was : null
            return { field, before, after: open ? to : null, labels: {}, ...(open && s.state === 'waiting' && s.action === 'edit' && row && before !== was && { was }) }
          }) }]
      })
      await nameLinks(target, cat, table, found.flatMap((p) => p.edits))
      list.push(...found)
    }
    return { list: list.sort((a, b) => Number(a.id) - Number(b.id)), more }
  }

  /** 開始處理一件：馬上改成已經處理，同時按的另一個人才不會再寫一次。做不成時用 putBack 放回去。 */
  async take(target: Db, cat: Catalog, { database, user }: Owner, id: string, /** 他看到的是哪一版。 */ version: string, state: 'done' | 'refused', reason: string | null): Promise<Asked> {
    const { rows: [s] } = await this.#db.query<Saved>(`${SELECT} where p.database_id = $1 and p.id = $2 and p.state = 'waiting'`, [database, id])
    const table = s && cat.tables.find((t) => t.name === s.table)
    if (table) checkOpen(table)
    if (!s || !table?.gate?.approve) throw new UserError('這一件已經處理過，或不是由你同意的。', 404)
    // 透過群組進來的負責人自己改的，因為帳號是整組共用的才停在這裡，所以由他自己確認。
    if (s.user === String(user) && !table.gate.holds) throw new UserError('自己送出的要由別人同意。不要了的話，可以取消。', 403)
    if (versionOf(s.payload) !== version) throw new UserError('你看過之後，對方又改了要送的內容。請看過新的再決定。', 409)
    const [read] = await this.#read(target, cat, table, [s], database)
    if (state === 'done' && read!.cells.length < this.#open(s.payload, database).cells.length) throw new UserError('有些要改的欄位已經刪除了，請退回，請對方重新送出。', 409)
    const { rowCount } = await this.#db.query(`update tabloom.proposals set state = $3, reason = $4, decided_by = $5, decided_at = now() where database_id = $1 and id = $2 and state = 'waiting' and payload = $6`,
      [database, id, state, reason, user, s.payload])
    // 剛好對方又改了內容：看到的不是最新的，不能照舊的同意。
    if (!rowCount) throw new UserError('這一件剛被改過或處理過，請再看一次。', 409)
    return { id, table: table.name, row: s.row, action: s.action, user: s.user, values: Object.fromEntries(read!.cells.map((c) => [c.field, c.to])), expect: Object.fromEntries(read!.cells.map((c) => [c.field, c.was])), ...(read!.number && { number: read!.number }), refs: read!.refs }
  }

  /** 等同意的圖片與檔案：要同意的人先看得到自己同意的是什麼；送出的人只看得到自己上傳的。同意或退回之後，看表上有沒有。 */
  async showing(target: Db, cat: Catalog, { database, user }: Owner, wanted: Wanted[]): Promise<Set<string>> {
    const found = new Set<string>(), ids = [...new Set(wanted.flatMap((w) => w.asked ?? []))]
    if (!ids.length) return found
    const { rows } = await this.#db.query<Saved>(`${SELECT} where p.database_id = $1 and p.id = any($2) and p.state = 'waiting'`, [database, ids])
    for (const s of rows) {
      const table = cat.tables.find((t) => t.name === s.table), mine = s.user === String(user)
      if (!table || !(mine || table.gate?.approve)) continue
      const [read] = await this.#read(target, cat, table, [s], database)
      const now = heldIn(table, [{ values: Object.fromEntries(read!.cells.map((c) => [c.field, c.to])) }])
      let show = wanted.filter((w) => w.asked === s.id && now.has(w.hash) && read!.refs.has(w.hash)).map((w) => w.hash)
      if (mine && show.length) show = (await this.#db.query<{ hash: string }>('select hash from tabloom.uploads where database_id = $1 and user_id = $2 and hash = any($3)', [database, user, show])).rows.map((r) => r.hash)
      for (const h of show) found.add(h)
    }
    return found
  }

  /** 那幾筆刪除了：等著的修改一起作廢，編號之後給了別筆才不會寫到那裡。 */
  async drop(database: string, table: string, rows: string[]) {
    await this.#db.query(`update tabloom.proposals set state = 'refused', reason = $4, decided_by = null, decided_at = now() where database_id = $1 and table_name = $2 and row_id = any($3) and state = 'waiting'`, [database, table, rows, '這一筆已經被刪除了。'])
  }

  async putBack(database: string, id: string) {
    await this.#db.query(`update tabloom.proposals set state = 'waiting', reason = null, decided_by = null, decided_at = null where database_id = $1 and id = $2`, [database, id])
  }

  /** 送出的人自己取消；已經處理過的不能取消。 */
  async withdraw({ database, user }: Owner, id: string) {
    const { rowCount } = await this.#db.query(`delete from tabloom.proposals where database_id = $1 and user_id = $2 and id = $3 and state = 'waiting'`, [database, user, id])
    if (!rowCount) throw new UserError('這一件已經處理過了。', 404)
  }
}

/** 寫進去的圖片與檔案，只能是送出時就放在圖片或附件欄位裡的，因為只有那些檢查過權限。不看那一欄現在是哪一種。 */
export function checkAsked({ values, refs }: Pick<Asked, 'values' | 'refs'>) {
  if (minus(refsIn(values), refs).size) throw new UserError('送出的時候，裡面的圖片或檔案還只是文字，所以不能照著寫入。請退回，請對方重新上傳再送一次。', 409)
}

/** 5.0 與 5 是同一個數字；PostgreSQL 會記得寫了幾位小數。 */
const plain = (f: Field, v: CellValue | undefined) => (f.kind === 'number' && typeof v === 'string' && /^-?\d+\.\d+$/.test(v) ? v.replace(/\.?0+$/, '') : v ?? null)

/**
 * 送出之前用管理者的帳號真的寫一次再還原：重複、漏填這類問題，送出的人馬上知道，不必等到負責人同意時才發現。
 * 剛好有人在改同一筆時不等，留給同意時檢查。寫進去和原本一樣的（例如 5 與 5.0）不必送。
 */
export async function rehearse(tx: pg.PoolClient, cat: Catalog, held: Held[]) {
  await tx.query(`set local lock_timeout = '1s'`)
  try {
    for (const at of new Set(held.map((h) => h.table))) {
      const table = cat.table(at.name), own = held.filter((h) => h.table === at)
      const adds = own.filter((h) => h.action === 'add').map((h) => ({ h, values: { ...h.values } }))
      for (const { h, values } of adds) if (h.number) await assignNumbers(tx, cat, table, h.number, [values])
      await insertRows(tx, cat, table, adds.map((a) => a.values))
      const edits = own.filter((h) => h.action === 'edit' && Object.keys(h.values).length)
      const { rows, undo } = await updateRows(tx, cat, table, edits.map((h) => ({ id: h.row!, values: h.values })), [])
      for (const [i, h] of edits.entries()) for (const name of Object.keys(h.values)) if (plain(cat.field(table, name), rows[i]!.values[name]) === plain(cat.field(table, name), undo[i]!.values[name])) {
        delete h.values[name]
        h.same = [...h.same ?? [], name]
      }
    }
  } catch (e) {
    if (!isPgError(e) || !['55P03', '40P01', '40001'].includes(e.code)) throw e
  }
}
