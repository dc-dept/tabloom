import { createHmac, hkdfSync } from 'node:crypto'
import { canKeep, type Missing, type Table } from '../shared/types.ts'
import { tableNames } from './assistant.ts'
import type { Catalog } from './catalog.ts'
import type { Db } from './db.ts'
import { UserError } from './errors.ts'
import { Secrets } from './secrets.ts'
import { tableOid } from './trash.ts'

// 查不到時，記下缺什麼，讓維護的人知道要補什麼。AI 只寫缺哪一類；他自己在畫面上按的，寫什麼由他決定。
// 不存是誰問的，也不存問題的原文；回給 AI 的話不管那筆資料存不存在都一樣，才不會變成打聽的方法。
// 有對應的表，給能維護整張表的人看；沒有的，只給資料庫的管理者看，因為只有他看得到全部，也能決定要不要開新表。

/** 一個資料庫最多留幾件沒處理的；一個人一天最多記幾件。 */
const MAX = 200, PER_DAY = 20
const DAYS = 90
export const MISSING_LENGTH = 100

const YEAR = /(?<!\d)(?:19|20)\d\d(?:[-/.年]\d{1,2}(?:[-/.月]\d{1,2})?)?(?!\d)/g
/** email、身分證字號、電話或長的編號：看得出在問誰或哪一筆。人名認不出來，只能在說明裡請 AI 不要寫。 */
const pointsAtOne = (text: string) => { const plain = text.normalize('NFKC'); return /@|[a-z][12]\d{8}/i.test(plain) || /\d(?:[ -]?\d){5}/.test(plain.replace(YEAR, ' ')) }

export class MissingData {
  readonly #db: Db
  readonly #secrets: Secrets
  readonly #key: Buffer
  /** 只留在記憶體，不存下來誰記了幾件。 */
  readonly #today = new Map<string, number>()
  #day = 0
  constructor(db: Db, secret: string) {
    this.#db = db
    this.#secrets = new Secrets(secret, 'tabloom missing data')
    this.#key = Buffer.from(hkdfSync('sha256', secret, '', 'tabloom missing data digest', 32))
  }

  async purge() { await this.#db.query('delete from tabloom.missing where day < current_date - $1::int', [DAYS]) }

  #count(user: string) {
    const day = Math.floor(Date.now() / 86_400_000)
    if (day !== this.#day) { this.#day = day; this.#today.clear() }
    const n = (this.#today.get(user) ?? 0) + 1
    if (n > PER_DAY) throw new UserError(`一天最多記 ${PER_DAY} 件，請明天再說，或直接問維護的人。`, 429)
    this.#today.set(user, n)
  }

  /** table 要是問的人看得到的表。 */
  async add(target: Db, cat: Catalog, owner: { database: string; user: string }, table: Table | null, text: string, /** 他自己寫的，不是 AI 替他寫的。 */ person = false) {
    const note = text.replace(/\s+/g, ' ').trim()
    if (!note) throw new UserError(person ? '請寫少了什麼。' : '請在 note 寫缺哪一類資料，例如「廠商的傳真號碼」。')
    if (note.length > MISSING_LENGTH) throw new UserError(person ? `最多 ${MISSING_LENGTH} 字。` : `note 最多 ${MISSING_LENGTH} 字，只寫缺哪一類資料。`)
    // 自己寫的，送出前就看得到內容，看得到的也只有維護整張表的人；不寫是哪一筆，他不知道要補什麼。
    if (!person && pointsAtOne(note)) throw new UserError('note 不要寫 email、電話、編號，也不要寫人名，只寫缺哪一類資料，例如「2025 年以前的維修紀錄」。')
    this.#count(owner.user)
    const oid = table && await tableOid(target, cat, table)
    // 已經記過的只更新日期；看過的不再列出來。
    const digest = createHmac('sha256', this.#key).update(JSON.stringify([owner.database, note.normalize('NFKC').toLowerCase().replace(/[\s、，。,.「」]/g, '')])).digest()
    const { rowCount } = await this.#db.query(`insert into tabloom.missing (database_id, table_oid, digest, payload, person)
      select $1, $2, $3, $4, $5 where (select count(*) from tabloom.missing where database_id = $1 and not done) < ${MAX}
      on conflict (database_id, coalesce(table_oid, 0), digest) do update set day = current_date`, [owner.database, oid, digest, this.#secrets.encrypt(note, owner.database), person])
    if (!rowCount) throw new UserError('已經記了很多還沒處理的，這次沒有記下來。請直接問維護的人。', 409)
  }

  /** 他能處理的是哪幾張表；all 是資料庫的管理者，沒有對應表格的也看得到。 */
  async #mine(target: Db, cat: Catalog) {
    const names = await tableNames(target, cat), kept = new Set(cat.tables.filter(canKeep).map((t) => t.name))
    return new Map([...names].filter(([, name]) => kept.has(name)))
  }

  async list(target: Db, cat: Catalog, database: string, all: boolean): Promise<Missing[]> {
    const names = await this.#mine(target, cat)
    if (!names.size && !all) return []
    const { rows } = await this.#db.query<{ id: string; oid: string | null; payload: Buffer; person: boolean }>(`select id::text, table_oid::text as oid, payload, person from tabloom.missing
      where database_id = $1 and not done and (table_oid = any($2::bigint[]) or ($3 and table_oid is null)) order by table_oid nulls last, id`, [database, [...names.keys()], all])
    return rows.map(({ id, oid, payload, person }) => ({ id, table: oid === null ? null : names.get(oid)!, note: this.#secrets.decrypt(payload, database), ...(person && { person }) }))
  }

  /** 補好了，或看過不用補。undo 是按錯了放回來。 */
  async settle(target: Db, cat: Catalog, database: string, all: boolean, id: string, undo: boolean) {
    const names = await this.#mine(target, cat)
    const { rowCount } = await this.#db.query(`update tabloom.missing set done = $5 where database_id = $1 and id::text = $2 and done = not $5 and (table_oid = any($3::bigint[]) or ($4 and table_oid is null))`,
      [database, id, [...names.keys()], all, !undo])
    if (!rowCount) throw new UserError('這一件已經處理過了。', 404)
  }
}
