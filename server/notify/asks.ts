import type pg from 'pg'
import { canBeAsked, canPropose, type AskProgress, type AskedOf, type Field, type Proposal, type Table } from '../../shared/types.ts'
import type { Catalog } from '../table/catalog.ts'
import { quote, transaction, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { convert } from '../import/import.ts'
import { getRows, labelOf, listRows, valueExpr } from '../row/rows.ts'

// 請每個人確認自己那一筆。誰的資料由「人員」或 email 欄位決定；只能看的人回報哪裡不對，由維護的人改。

const LIMIT = 50
const MAX = 10_000

interface Answer { row: string; ok: boolean; note: string; changes: Proposal[]; email: string | null; at: string }

const fieldOf = (table: Table, name: string) => {
  const field = table.fields.find((f) => f.name === name)
  if (!table.primaryKey || !field || !canBeAsked(field)) throw new UserError('原本用來找本人的欄位已經不在，或換了類型。')
  return field
}

/** 對方填好的新內容。送出前就說哪裡看不懂，不要等維護的人照著改時才發現。 */
export async function readProposals(target: pg.Pool, cat: Catalog, table: Table, changes: Proposal[], can: (f: Field) => boolean): Promise<Proposal[]> {
  if (!changes.length) return []
  return transaction(target, async (tx) => {
    const done: Proposal[] = []
    for (const c of changes) {
      const f = table.fields.find((x) => x.name === c.field && can(x))
      if (!f || (c.value !== null && (typeof c.value === 'boolean') !== (f.kind === 'checkbox'))) throw new UserError(`「${c.field}」不能這樣改，請用文字說明。`)
      if (typeof c.value !== 'string' || !c.value.trim() || !['number', 'date', 'datetime', 'select', 'person'].includes(f.kind)) { done.push(c); continue }
      const [value] = await convert(tx, cat, f, [c.value])
      if (value === undefined) throw new UserError(`「${c.field}」寫的「${c.value}」${f.kind === 'number' ? '不是數字，請只填數字' : f.kind === 'date' || f.kind === 'datetime' ? '不是看得懂的日期，請寫成像 2020/2/28' : '不在可以選的裡面'}。`)
      done.push({ ...c, value })
    }
    return done
  })
}

export class Asks {
  readonly #db: Db
  readonly #database: string
  readonly #target: pg.Pool
  constructor(db: Db, database: string, target: pg.Pool) {
    this.#db = db
    this.#database = database
    this.#target = target
  }

  async start(cat: Catalog, table: Table, field: string, message: string, user: string) {
    fieldOf(table, field)
    if (!(await this.#rows(cat, table, field)).some((r) => r.email)) throw new UserError(`「${field}」還沒有填，不知道要請誰確認。`)
    await this.#db.query(`delete from tabloom.asks where database_id = $1 and table_name = $2`, [this.#database, table.name])
    await this.#db.query(`insert into tabloom.asks (database_id, table_name, field_name, message, user_id) values ($1, $2, $3, $4, $5)`, [this.#database, table.name, field, message, user])
  }

  async stop(table: string) {
    await this.#db.query('delete from tabloom.asks where database_id = $1 and table_name = $2', [this.#database, table])
  }

  /** 每一筆是誰的，只列出查詢的人看得到的。 */
  async #rows(cat: Catalog, table: Table, field: string) {
    const { rows } = await this.#target.query<{ id: string; label: string | null; email: string | null }>(
      `select r.${quote(table.primaryKey!)}::text as id, ${labelOf(table, 'r')} as label, nullif(lower(trim(${valueExpr(cat, table, fieldOf(table, field))}::text)), '') as email
         from ${cat.ref(table)} r order by r.${quote(table.primaryKey!)} limit ${MAX}`)
    return rows
  }

  async #answers(ask: string) {
    const { rows } = await this.#db.query<Answer>(
      `select a.row_id as row, a.ok, a.note, a.changes, u.email, a.at from tabloom.answers a left join tabloom.users u on u.id = a.user_id where a.ask_id = $1 order by a.at`, [ask])
    return rows
  }

  /** 請我確認、還沒回答的。 */
  async mine(cat: Catalog, email: string): Promise<AskedOf[]> {
    const found: AskedOf[] = []
    for (const table of cat.tables) {
      const field = table.ask && table.fields.find((f) => f.name === table.ask!.field)
      if (!table.ask || !field || !table.primaryKey || !canBeAsked(field)) continue
      const { rows } = await listRows(this.#target, cat, table, { match: 'all', filters: [{ field: field.name, op: field.kind === 'person' ? 'isMe' : 'contains', value: email }], sorts: [], search: '', offset: 0, limit: LIMIT }, { email })
      const answers = await this.#answers(table.ask.id)
      const done = new Set(answers.map((a) => a.row))
      const sent = answers.filter((a) => !a.ok && a.email === email).map((a) => [...a.changes.map((c) => `${c.field}改成 ${c.value === null || c.value === '' ? '空白' : c.value === true ? '是' : c.value === false ? '否' : String(c.value).replaceAll('\n', '、')}`), a.note].filter(Boolean).join('；'))
      // 「包含」會找到更長的 email，這裡再比對一次。
      const left = rows.filter((r) => String(r.values[field.name] ?? '').trim().toLowerCase() === email && !done.has(r.id!))
      if (left.length || sent.length) found.push({ table: table.name, rows: left, sent })
    }
    return found
  }

  async answer(cat: Catalog, table: Table, email: string, user: string, row: string, ok: boolean, note: string, changes: Proposal[]) {
    if (!table.ask) throw new UserError('對方已經不需要確認了。', 404)
    const read = await readProposals(this.#target, cat, table, changes, canPropose)
    const mine = (await this.mine(cat, email)).find((m) => m.table === table.name)
    if (!mine?.rows.some((r) => r.id === row)) throw new UserError('這一筆已經回覆過，或不是你的資料。', 409)
    await this.#db.query('insert into tabloom.answers (ask_id, row_id, user_id, ok, note, changes) values ($1, $2, $3, $4, $5, $6) on conflict do nothing', [table.ask.id, row, user, ok, note, JSON.stringify(read)])
  }

  /** 照對方說的改好了。 */
  async settle(table: Table, row: string) {
    if (table.ask) await this.#db.query('update tabloom.answers set ok = true where ask_id = $1 and row_id = $2', [table.ask.id, row])
  }

  /** ask 還沒開始時沒有編號，用來先看會請到誰。 */
  async progress(cat: Catalog, table: Table, ask: { id: string | null; field: string }, members: string[], blind: string[] = [], pending: string[] = []): Promise<AskProgress> {
    const rows = await this.#rows(cat, table, ask.field)
    const answers = new Map((ask.id === null ? [] : await this.#answers(ask.id)).map((a) => [a.row, a]))
    const wrong = rows.filter((r) => answers.get(r.id)?.ok === false).map((r) => r.id)
    const now = new Map((wrong.length ? await getRows(this.#target, cat, table, wrong) : []).map((r) => [r.id, r]))
    const known = new Set(members)
    const people = new Map<string, { email: string; rows: string[]; member: boolean; left: number }>()
    for (const r of rows) {
      if (!r.email) continue
      const p = people.get(r.email) ?? { email: r.email, rows: [], member: known.has(r.email), ...(blind.includes(r.email) && { blind: true as const }), ...(pending.includes(r.email) && { pending: true as const }), left: 0 }
      if (!answers.has(r.id) && ++p.left <= 3) p.rows.push(r.label || '未命名')
      people.set(r.email, p)
    }
    return {
      total: people.size, waiting: [...people.values()].filter((p) => p.left > 0), unknown: rows.filter((r) => !r.email).length,
      fixes: rows.flatMap((r) => { const a = answers.get(r.id); return a && !a.ok ? [{ row: r.id, label: r.label || '未命名', note: a.note, email: a.email ?? '', changes: a.changes.flatMap((c) => { const f = table.fields.find((x) => x.name === c.field && canPropose(x) && !x.readonly); return f ? [{ field: f.name, before: now.get(r.id)?.values[f.name] ?? null, after: c.value }] : [] }) }] : [] }),
    }
  }
}
