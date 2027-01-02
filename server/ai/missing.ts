import { createHmac, hkdfSync } from 'node:crypto'
import type pg from 'pg'
import { canKeep, type Arrived, type Missing, type Table } from '../../shared/types.ts'
import { tableNames } from './assistant.ts'
import type { Catalog } from '../table/catalog.ts'
import { transaction, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { holds } from '../row/find.ts'
import { Secrets } from '../secrets.ts'
import { tableOid } from '../row/trash.ts'

// 查不到時，記下缺什麼，讓維護的人知道要補什麼。AI 只寫缺哪一類；他自己在畫面上按的，寫什麼由他決定。
// 不存是誰問的，也不存問題的原文；回給 AI 的話不管那筆資料存不存在都一樣，才不會變成打聽的方法。
// 有對應的表，給能維護整張表的人看；沒有的，只給資料庫的管理者看，因為只有他看得到全部，也能決定要不要開新表。

/** 一個資料庫最多留幾件沒處理的；一個人一天最多記幾件。 */
const MAX = 200, PER_DAY = 20
const DAYS = 90
export const MISSING_LENGTH = 100

/** 一次最多看幾件補好了沒有；一張表查太久就當作不知道，免得拖慢清單。 */
const CHECKED = 20, PATIENCE = 2_000
interface Told { table: string | null; note: string; at: string; /** 說的時候自己就找得到，之後不用告訴他補好了。 */ had: boolean }

const YEAR = /(?<!\d)(?:19|20)\d\d(?:[-/.年]\d{1,2}(?:[-/.月]\d{1,2})?)?(?!\d)/g
/** email、身分證字號、電話或長的編號：看得出在問誰或哪一筆。人名認不出來，只能在說明裡請 AI 不要寫。 */
const pointsAtOne = (text: string) => { const plain = text.normalize('NFKC'); return /@|[a-z][12]\d{8}/i.test(plain) || /\d(?:[ -]?\d){5}/.test(plain.replace(YEAR, ' ')) }

interface Open { id: string; oid: string | null; payload: Buffer; person: boolean; absent: boolean; day: string }

/** 在哪一張表找得到；false 是都沒有，null 是沒有查完，不知道。 */
async function found(target: pg.Pool, cat: Catalog, names: string[], note: string): Promise<string | false | null> {
  const end = Date.now() + PATIENCE
  try {
    return await transaction(target, async (tx) => {
      await tx.query(`set transaction read only; set local statement_timeout = ${PATIENCE}`)
      for (const name of names) {
        if (Date.now() > end) return null
        const table = cat.tables.find((t) => t.name === name)
        if (table && await holds(tx, cat, table, note)) return name
      }
      return false
    })
  } catch { return null }
}

export class MissingData {
  readonly #db: Db
  readonly #secrets: Secrets
  readonly #key: Buffer
  /** 只留在記憶體，不存下來誰記了幾件。 */
  readonly #today = new Map<string, number>()
  #day = 0
  /** 第一次看就有的，或查不完的：不自己判斷補好了沒有，由人決定。 */
  readonly #unsure = new Set<string>()
  /** 給說的人自己留著的收據。內容只有伺服器解得開，也只有他本人能用，所以不必在這裡記是誰說的。 */
  readonly #receipts: Secrets
  constructor(db: Db, secret: string) {
    this.#db = db
    this.#secrets = new Secrets(secret, 'tabloom missing data')
    this.#receipts = new Secrets(secret, 'tabloom missing receipt')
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

  /** 寫得對不對；回傳整理過的內容。 */
  checked(text: string, person = false) {
    const note = text.replace(/\s+/g, ' ').trim()
    if (!note) throw new UserError(person ? '請寫少了什麼。' : '請在 note 寫缺哪一類資料，例如「廠商的傳真號碼」。')
    if (note.length > MISSING_LENGTH) throw new UserError(person ? `最多 ${MISSING_LENGTH} 字。` : `note 最多 ${MISSING_LENGTH} 字，只寫缺哪一類資料。`)
    // 自己寫的，送出前就看得到內容，看得到的也只有維護整張表的人；不寫是哪一筆，他不知道要補什麼。
    if (!person && pointsAtOne(note)) throw new UserError('note 不要寫 email、電話、編號，也不要寫人名，只寫缺哪一類資料，例如「2025 年以前的維修紀錄」。')
    return note
  }

  /** table 要是問的人看得到的表。 */
  async add(target: pg.Pool, cat: Catalog, owner: { database: string; user: string }, table: Table | null, text: string, /** 他自己寫的，不是 AI 替他寫的。 */ person = false) {
    const note = this.checked(text, person)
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
  async #mine(target: pg.Pool, cat: Catalog) {
    const names = await tableNames(target, cat), kept = new Set(cat.tables.filter(canKeep).map((t) => t.name))
    return new Map([...names].filter(([, name]) => kept.has(name)))
  }

  async list(target: pg.Pool, cat: Catalog, database: string, all: boolean): Promise<Missing[]> {
    const names = await this.#mine(target, cat)
    if (!names.size && !all) return []
    const { rows } = await this.#db.query<Open>(`select id::text, table_oid::text as oid, payload, person, absent, day::text from tabloom.missing
      where database_id = $1 and not done and (table_oid = any($2::bigint[]) or ($3 and table_oid is null)) order by table_oid nulls last, id`, [database, [...names.keys()], all])
    const listed = rows.map((r) => ({ ...r, note: this.#secrets.decrypt(r.payload, database) }))
    const filled = await this.#filled(target, cat, database, names, listed.filter((r) => r.person && !this.#unsure.has(r.id)).slice(-CHECKED))
    return listed.filter((r) => !filled.has(r.id)).map(({ id, oid, note, person }) => ({ id, table: oid === null ? null : names.get(oid)!, note, ...(person && { person }) }))
  }

  /** 補好了的：原本沒有，現在找得到。整件拿掉，之後又少了還能再說。AI 寫的是缺哪一類，用找的看不出來，所以不判斷。 */
  async #filled(target: pg.Pool, cat: Catalog, database: string, names: Map<string, string>, items: (Open & { note: string })[]) {
    const absent: string[] = [], filled = new Set<string>()
    for (const item of items) {
      const tables = item.oid !== null ? [names.get(item.oid)!] : item.absent ? await this.#changed(database, names, item.day) : [...names.values()]
      const has = await found(target, cat, tables, item.note)
      if (has === null || (has !== false && !item.absent)) this.#unsure.add(item.id)
      else if (has !== false) filled.add(item.id)
      else if (!item.absent) absent.push(item.id)
    }
    if (absent.length) await this.#db.query('update tabloom.missing set absent = true where id::text = any($1)', [absent])
    if (filled.size) await this.#db.query('delete from tabloom.missing where id::text = any($1) and not done', [[...filled]])
    return filled
  }

  /** 從那天起改過的表；沒說是哪張表的，只看這些，不必每次找遍全部。 */
  async #changed(database: string, names: Map<string, string>, since: string) {
    const { rows } = await this.#db.query<{ oid: string }>(`select table_oid::text as oid from tabloom.history where database_id = $1 and at >= $2::timestamptz and table_oid = any($3::bigint[])
      group by table_oid order by max(at) desc limit ${CHECKED}`, [database, since, [...names.keys()]])
    return rows.map((r) => names.get(r.oid)!)
  }

  /** 送出後交給他的收據，用他自己的權限看現在找不找得到。 */
  async receipt(target: pg.Pool, cat: Catalog, owner: { database: string; user: string }, table: Table | null, text: string) {
    const note = text.replace(/\s+/g, ' ').trim()
    const told: Told = { table: table?.name ?? null, note, at: new Date().toISOString(), had: await found(target, cat, table ? [table.name] : cat.tables.map((t) => t.name), note) !== false }
    return this.#receipts.encrypt(JSON.stringify(told), `${owner.database}/${owner.user}`).toString('base64url')
  }

  /** 他說過的，現在他自己找得到了的那幾件；還是看不到的不說，才不會透露有沒有那一筆。 */
  async arrived(target: pg.Pool, cat: Catalog, owner: { database: string; user: string }, receipts: string[]): Promise<Arrived[]> {
    const names = await tableNames(target, cat), out: Arrived[] = []
    for (const [at, receipt] of receipts.entries()) {
      let told: Told
      try { told = JSON.parse(this.#receipts.decrypt(Buffer.from(receipt, 'base64url'), `${owner.database}/${owner.user}`)) as Told } catch { continue }
      if (told.had) continue
      const table = await found(target, cat, told.table !== null ? [told.table] : await this.#changed(owner.database, names, told.at), told.note)
      if (table) out.push({ at, table, note: told.note })
    }
    return out
  }

  /** 補好了，或看過不用補。undo 是按錯了放回來。 */
  async settle(target: pg.Pool, cat: Catalog, database: string, all: boolean, id: string, undo: boolean) {
    const names = await this.#mine(target, cat)
    const { rowCount } = await this.#db.query(`update tabloom.missing set done = $5 where database_id = $1 and id::text = $2 and done = not $5 and (table_oid = any($3::bigint[]) or ($4 and table_oid is null))`,
      [database, id, [...names.keys()], all, !undo])
    if (!rowCount) throw new UserError('這一件已經處理過了。', 404)
  }
}
