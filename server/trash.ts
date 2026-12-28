import type pg from 'pg'
import type { DeletedRow, Table } from '../shared/types.ts'
import type { Catalog } from './catalog.ts'
import { quote, transaction, type Db } from './db.ts'
import { UserError } from './errors.ts'
import { Secrets } from './secrets.ts'

const DAYS = 7

interface Payload {
  label: string | null
  /** to_jsonb 的原文；不經過 JavaScript 解析，大數字才不會失真。 */
  row: string
  /** 刪除當時的欄位。用編號對應，之後改名也找得到。 */
  columns: { attnum: number; name: string }[]
  /** 刪除時會被清成空白的連結。 */
  links: { table: number; attnum: number; ids: string[] }[]
}

/**
 * 刪除的資料加密後保留在設定資料庫，只有刪除的人能復原，
 * 其他人不會因此看到原本沒有權限的內容。
 */
export class Trash {
  readonly #db: Db
  readonly #secrets: Secrets
  constructor(db: Db, secret: string) {
    this.#db = db
    this.#secrets = new Secrets(secret, 'tabloom deleted rows')
  }

  async purge() {
    await this.#db.query('delete from tabloom.trash where expires_at < now()')
  }

  async deleteRow(target: pg.Pool, cat: Catalog, table: Table, id: string, owner: { database: string; user: string }): Promise<{ trash: string | null }> {
    const pk = table.primaryKey
    if (!pk) throw new UserError(`「${table.name}」沒有單一欄位的主鍵，只能檢視。`, 409)
    const gone = () => new UserError('這筆資料已經被刪除。', 404)
    const where = `${quote(pk)} = $1`
    if (!table.restorable) {
      const { rowCount } = await target.query(`delete from ${cat.ref(table)} where ${where}`, [id])
      if (!rowCount) throw gone()
      return { trash: null }
    }

    let trash: string | null = null
    try {
      return await transaction(target, async (tx) => {
        const label = quote(table.labelField ?? pk)
        const { rows: [found] } = await tx.query<{ row: string; label: string | null; columns: Payload['columns'] }>(
          `select to_jsonb(r)::text as row, r.${label}::text as label,
                  (select jsonb_agg(jsonb_build_object('attnum', attnum, 'name', attname)) from pg_attribute
                    where attrelid = $2::regclass and attnum > 0 and not attisdropped and attgenerated = '') as columns
             from ${cat.ref(table)} r where r.${where}`, [id, cat.ref(table)])
        if (!found) throw gone()

        const links: Payload['links'] = []
        for (const { table: source, field } of cat.incomingLinks(table.name)) {
          if (!source.primaryKey) continue
          const { rows: [link] } = await tx.query<{ table: string; attnum: number; ids: string[] | null }>(
            `select a.attrelid::text as table, a.attnum,
                    (select array_agg(l.${quote(source.primaryKey)}::text) from ${cat.ref(source)} l where l.${quote(field.name)} = $1) as ids
               from pg_attribute a where a.attrelid = $2::regclass and a.attname = $3`, [id, cat.ref(source), field.name])
          if (link?.ids) links.push({ table: Number(link.table), attnum: link.attnum, ids: link.ids })
        }

        // 先存好再刪除：萬一中途失敗，最多是多一筆可以復原的紀錄，不會兩邊都沒有。
        const payload: Payload = { label: found.label, row: found.row, columns: found.columns, links }
        const { rows: [saved] } = await this.#db.query<{ id: string }>(
          `insert into tabloom.trash (database_id, user_id, table_oid, payload, expires_at)
           values ($1, $2, $3, $4, now() + make_interval(days => $5)) returning id::text`,
          [owner.database, owner.user, await tableOid(tx, cat, table), this.#secrets.encrypt(JSON.stringify(payload), `${owner.database}/${owner.user}`), DAYS])
        trash = saved!.id
        const { rowCount } = await tx.query(`delete from ${cat.ref(table)} where ${where}`, [id])
        if (!rowCount) throw gone()
        return { trash }
      })
    } catch (e) {
      if (trash) await this.#db.query('delete from tabloom.trash where id = $1', [trash])
      throw e
    }
  }

  #open(payload: Buffer, owner: { database: string; user: string }): Payload | null {
    try {
      return JSON.parse(this.#secrets.decrypt(payload, `${owner.database}/${owner.user}`))
    } catch {
      return null
    }
  }

  async list(target: Db, cat: Catalog, table: Table, owner: { database: string; user: string }): Promise<DeletedRow[]> {
    const { rows } = await this.#db.query<{ id: string; payload: Buffer; deleted_at: string }>(
      `select id::text, payload, to_json(deleted_at) #>> '{}' as deleted_at from tabloom.trash
        where database_id = $1 and user_id = $2 and table_oid = $3 and expires_at > now() order by id desc limit 100`,
      [owner.database, owner.user, await tableOid(target, cat, table)])
    return rows.flatMap((r) => {
      const payload = this.#open(r.payload, owner)
      return payload ? [{ id: r.id, label: payload.label, deletedAt: r.deleted_at }] : []
    })
  }

  async restore(target: pg.Pool, cat: Catalog, table: Table, trashId: string, owner: { database: string; user: string }) {
    const { rows: [entry] } = await this.#db.query<{ payload: Buffer }>(
      `select payload from tabloom.trash where id = $1 and database_id = $2 and user_id = $3 and table_oid = $4 and expires_at > now()`,
      [trashId, owner.database, owner.user, await tableOid(target, cat, table)])
    const payload = entry && this.#open(entry.payload, owner)
    if (!payload) throw new UserError('這筆資料已經復原，或超過保留期限。', 404)

    await transaction(target, async (tx) => {
      const current = await columnNames(tx, cat.ref(table))
      const kept = payload.columns.filter((c) => current.has(c.attnum))
      const names = kept.map((c) => current.get(c.attnum)!)
      const list = names.map(quote).join(', ')
      const { rows: [restored] } = await tx.query<{ id: string }>(
        `insert into ${cat.ref(table)} (${list}) overriding system value
         select ${list} from jsonb_populate_record(null::${cat.ref(table)},
           (select jsonb_object_agg(n.now, $1::jsonb -> n.was) from unnest($2::text[], $3::text[]) as n(was, now)))
         returning ${quote(table.primaryKey!)}::text as id`, [payload.row, kept.map((c) => c.name), names])

      // 只補回現在還是空白的連結；刪除後改連到別筆的保留新的。
      for (const link of payload.links) {
        for (const { table: source, field } of cat.incomingLinks(table.name)) {
          if (field.readonly || !source.can.update || !source.primaryKey) continue
          if (await tableOid(tx, cat, source) !== link.table) continue
          if ((await columnNames(tx, cat.ref(source))).get(link.attnum) !== field.name) continue
          await tx.query(
            `update ${cat.ref(source)} set ${quote(field.name)} = $1
              where ${quote(field.name)} is null and ${quote(source.primaryKey)}::text = any($2::text[])`, [restored!.id, link.ids])
        }
      }
    })
    await this.#db.query('delete from tabloom.trash where id = $1', [trashId])
  }
}

async function tableOid(db: Db, cat: Catalog, table: Table) {
  const { rows } = await db.query<{ oid: string }>('select $1::regclass::oid::text as oid', [cat.ref(table)])
  return Number(rows[0]!.oid)
}

async function columnNames(db: Db, ref: string) {
  const { rows } = await db.query<{ attnum: number; attname: string }>(
    `select attnum, attname from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped and attgenerated = ''`, [ref])
  return new Map(rows.map((r) => [r.attnum, r.attname]))
}
