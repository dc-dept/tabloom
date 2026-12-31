import type pg from 'pg'
import type { CellValue, Proposal, Report, Settled, Table } from '../../shared/types.ts'
import { canCorrect, canKeep } from '../../shared/types.ts'
import { readProposals } from '../notify/asks.ts'
import type { Catalog } from '../table/catalog.ts'
import type { Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { fieldKeys } from '../row/history.ts'
import { read } from '../row/pins.ts'
import { Secrets } from '../secrets.ts'
import { refsIn } from '../access/seen.ts'
import { tableOid, type Owner } from '../row/trash.ts'

// 看得到的人發現哪一筆有錯，寫給維護的人，也可以直接填好對的內容。這裡不改資料：維護的人按了，才用他自己的帳號照一般的修改寫入。

/** 每個人最多有幾件還沒處理；再多就不像是一筆一筆看到的。 */
const MAX = 50
/** 處理好之後，說的人還看得到幾天。 */
const DAYS = 14
const GONE = '找不到這一筆，可能已經刪除。'

/** 每一格是欄位的編號、名稱、要改成什麼、他寫的時候看到的；欄位改名後用編號找得到。 */
type Cell = [number | null, string, CellValue, CellValue]
interface Saved extends Omit<Report, 'label' | 'keep' | 'edits'> { payload: Buffer | null; gone: boolean }

const blank = (v: CellValue | undefined): CellValue => (v === undefined || v === '' ? null : v)
/** 5.0 與 5 是同一個數字；沒有勾和沒有填也一樣。 */
const same = (table: Table, name: string, x: CellValue, y: CellValue) => {
  const a = blank(x), b = blank(y)
  const { kind } = table.fields.find((f) => f.name === name)!
  return a === b || (kind === 'number' && a !== null && b !== null && Number(a) === Number(b)) || (kind === 'checkbox' && !a === !b)
}

/** 要改哪幾欄、改成什麼，不管先後。 */
const key = (cells: Cell[]) => JSON.stringify(cells.map(([, name, to]) => [name, to]).toSorted((a, b) => String(a[0]).localeCompare(String(b[0]))))

export class Reports {
  readonly #db: Db
  readonly #secrets: Secrets
  constructor(db: Db, secret: string) {
    this.#db = db
    this.#secrets = new Secrets(secret, 'tabloom reports')
  }

  /** 不再列出來的，填的內容也不必留著。 */
  async purge() { await this.#db.query(`update tabloom.reports set payload = null where payload is not null and done_at < now() - make_interval(days => $1)`, [DAYS]) }

  async add(target: pg.Pool, cat: Catalog, owner: { database: string; /** null 是已經離開的同事，只有範本用。 */ user: string | null }, name: string, row: string, note: string, changes: Proposal[], /** 由他的 AI 替他送的。 */ ai = false): Promise<'sent' | 'again'> {
    const table = cat.table(name)
    if (!note && !changes.length) throw new UserError('請寫下哪裡不對。')
    const [found] = await read(target, cat, [{ table: table.name, row }])
    if (!found) throw new UserError(GONE, 404)
    if (refsIn(changes).size) throw new UserError('圖片和檔案不能這樣改，請用文字說明。')
    const numbers = new Map(changes.length ? [...await fieldKeys(target, cat, table)].map(([num, field]) => [field, num]) : [])
    const cells = (await readProposals(target, cat, table, changes, canCorrect)).flatMap(({ field, value }): Cell[] => {
      const to = blank(value), was = found.row.values[field] ?? null
      return same(table, field, to, was) ? [] : [[numbers.get(field) ?? null, field, to, was]]
    })
    if (!note && !cells.length) throw new UserError('你填的和現在的內容一樣。請改成對的，或寫下哪裡不對。')
    // AI 常把同一件再送一次，說法還會不一樣。
    if (ai && (await this.#open(owner, table.name, row)).some((r) => (cells.length ? key(r.cells) === key(cells) : !r.cells.length && r.note === note))) return 'again'
    const payload = cells.length ? this.#secrets.encrypt(JSON.stringify(cells), owner.database) : null
    const { rowCount } = await this.#db.query(`insert into tabloom.reports (database_id, table_name, row_id, user_id, note, payload, table_oid, ai)
      select $1, $2, $3, $4, $5, $6, $7, $8 where (select count(*) from tabloom.reports where database_id = $1 and user_id = $4 and done_at is null) < ${MAX}`,
    [owner.database, table.name, row, owner.user, note, payload, await tableOid(target, cat, table), ai])
    if (!rowCount) throw new UserError(`你說過的還有 ${MAX} 件沒處理，等維護的人改好再說。`, 409)
    return 'sent'
  }

  /** 他對這一筆說過、還沒處理的。 */
  async #open({ database, user }: { database: string; user: string | null }, table: string, row: string) {
    const { rows } = await this.#db.query<{ note: string; payload: Buffer | null }>('select note, payload from tabloom.reports where database_id = $1 and user_id = $2 and table_name = $3 and row_id = $4 and done_at is null and gone is null', [database, user, table, row])
    return rows.map(({ note, payload }) => ({ note, cells: payload ? JSON.parse(this.#secrets.decrypt(payload, database)) as Cell[] : [] }))
  }

  /** 維護的人看到還沒處理的；自己說的，兩週內都看得到處理好了沒有。 */
  async list(target: Db, cat: Catalog, owner: Owner): Promise<Report[]> {
    const kept = cat.tables.filter(canKeep).map((t) => t.name)
    const { rows } = await this.#db.query<Saved>(
      `select r.id::text, r.table_name as table, r.row_id as row, r.note, u.email as by, r.at, r.done_at as done, r.user_id = $2 is true as mine, r.payload, r.gone is not null as gone, r.how, r.reply, r.seen, r.ai
         from tabloom.reports r left join tabloom.users u on u.id = r.user_id
        where r.database_id = $1 and not (r.gone is not null and r.user_id is null) and ((r.done_at is null and r.table_name = any($3)) or (r.user_id = $2 and (r.done_at is null or r.done_at > now() - make_interval(days => $4))))
        order by r.id limit 500`, [owner.database, owner.user, kept, DAYS])
    const seen = new Map((await read(target, cat, rows.filter((r) => !r.gone))).map((s) => [JSON.stringify([s.table, s.row.id]), s.row]))
    const names = new Map<string, Map<number, string>>()
    for (const t of cat.tables) if (rows.some((r) => r.payload && r.table === t.name)) names.set(t.name, await fieldKeys(target, cat, t))
    return rows.flatMap(({ payload, gone, ...r }) => {
      // 編號後來給了別筆時，不能算在那一筆上。那一筆刪了、說的人也不在的，上面就不列，因為沒有人要告訴。
      const table = cat.tables.find((t) => t.name === r.table), row = gone ? undefined : seen.get(JSON.stringify([r.table, r.row])), keep = kept.includes(r.table)
      // 收回權限之後，自己以前寫的也不再列出來。
      if (!table || (!row && !keep)) return []
      const cells = payload ? JSON.parse(this.#secrets.decrypt(payload, owner.database)) as Cell[] : []
      const edits = cells.flatMap(([num, name, after, was]) => {
        // 欄位刪掉、看不到或換成不能這樣改的，就不列。
        const field = table.fields.find((f) => f.name === ((num !== null && names.get(table.name)!.get(num)) || name) && canCorrect(f) && (!keep || !f.readonly))
        if (!field) return []
        const before = r.done ? was : row?.values[field.name] ?? null
        return [{ field: field.name, before, after, labels: {}, ...(row && !same(table, field.name, before, was) && { was }) }]
      })
      return [{ ...r, keep, edits, label: row ? (table.labelField && row.values[table.labelField] ? String(row.values[table.labelField]) : `第 ${r.row} 筆`) : null }]
    })
  }

  /** 改好了，或看過覺得不用改（要說為什麼）。說的人會看到結果。回傳是誰說的。 */
  async settle(cat: Catalog, owner: Owner, id: string, how: Settled, reply: string): Promise<string | null> {
    if (how === 'kept' && !reply) throw new UserError('請寫下為什麼不改，對方才知道。')
    const { rows: [done] } = await this.#db.query<{ by: string | null }>(`update tabloom.reports set done_at = now(), how = $4, reply = $5, seen = false
      where database_id = $1 and id::text = $2 and done_at is null and table_name = any($3) returning user_id::text as by`,
    [owner.database, id, cat.tables.filter(canKeep).map((t) => t.name), how, how === 'kept' ? reply : ''])
    if (!done) throw new UserError('這一件已經處理過了。', 404)
    return done.by
  }

  /** 照他寫的改完又復原，回到還沒處理。 */
  async reopen(cat: Catalog, owner: Owner, id: string) {
    const { rowCount } = await this.#db.query(`update tabloom.reports set done_at = null, how = null, seen = false where database_id = $1 and id::text = $2 and how = 'applied' and table_name = any($3)`,
      [owner.database, id, cat.tables.filter(canKeep).map((t) => t.name)])
    if (!rowCount) throw new UserError('找不到這一件。', 404)
  }

  /** 說的人看過結果了。 */
  async saw(owner: Owner, ids: string[]) {
    await this.#db.query('update tabloom.reports set seen = true where database_id = $1 and user_id = $2 and id = any($3) and done_at is not null', [owner.database, owner.user, ids])
  }
}
