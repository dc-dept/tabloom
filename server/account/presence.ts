import type pg from 'pg'
import { quote } from '../db.ts'
import type { Here, Other } from '../../shared/types.ts'
import type { Sight } from '../notify/fresh.ts'

/** 這麼久沒有消息就當作離開了。畫面沒在操作時每 10 秒才問一次，所以要比它長。 */
const GONE = 25_000
/** 一次最多說幾個人，正在編輯的先說。 */
const SHOWN = 60
/** 同一個人最多同時開幾個分頁。 */
const TABS = 20

interface Someone extends Here { user: string; who: string; at: number }

/**
 * 誰正在看哪張表、在哪一格。只留在記憶體裡，不存進資料庫：重新啟動後，幾秒內大家的畫面會再說一次。
 * 只說給看得到那一格的人聽；看不到的，只知道他也在看這張表。
 */
export class Presence {
  readonly #people = new Map<string, Map<string, Someone>>()

  #here(db: string) {
    const all = this.#people.get(db)
    if (!all) return new Map<string, Someone>()
    for (const [key, p] of all) if (p.at < Date.now() - GONE) all.delete(key)
    if (!all.size) this.#people.delete(db)
    return all
  }

  /** 沒有 table 就是離開了；記著是第幾次說的，路上晚到的舊消息才不會又把他加回來。 */
  say(db: string, user: string, who: string, here: Here) {
    const all = this.#here(db), key = `${user}/${here.tab}`, last = all.get(key)?.turn
    if (last !== undefined && here.turn !== undefined && here.turn < last) return
    all.delete(key)
    if (here.table === undefined && here.turn === undefined) return
    const mine = [...all.keys()].filter((k) => k.startsWith(`${user}/`))
    if (mine.length >= TABS) all.delete(mine[0]!)
    all.set(key, { ...here, user, who, at: Date.now() })
    this.#people.set(db, all)
  }

  /** 別人在這張表的哪裡。sight 是讀的人看得到什麼；沒有就是整張表都看不到。 */
  async others(db: string, user: string, table: string, sight: Sight | undefined, connect: () => Promise<{ pool: pg.Pool; schema: string }>): Promise<Other[]> {
    if (!sight) return []
    const there = [...this.#here(db).values()].filter((p) => p.table === table && p.user !== user)
    const placed = there.filter((p) => p.row !== undefined && p.field !== undefined && sight.fields.has(p.field))
    const rows = new Set(placed.map((p) => p.row!))
    const seen = !sight.limited || !rows.size ? rows : await this.#visible(table, sight, [...rows], connect)
    const all = there.map(({ who, row, field, editing }): Other => (placed.some((p) => p.row === row && p.field === field) && seen.has(row!) ? { who, row, field, ...(editing && { editing }) } : { who }))
    const rank = (o: Other) => (o.editing ? 0 : o.row ? 1 : 2)
    return all.sort((a, b) => rank(a) - rank(b) || a.who.localeCompare(b.who)).slice(0, SHOWN)
  }

  /** 用讀的人自己的帳號問資料庫，看不到的那幾筆不會回來。 */
  async #visible(table: string, { key }: Sight, ids: string[], connect: () => Promise<{ pool: pg.Pool; schema: string }>) {
    if (!key) return new Set<string>()
    const { pool, schema } = await connect(), pk = quote(key.name)
    // 編號是別人的瀏覽器送來的，格式不對就當作看不到。
    const { rows } = await pool.query<{ id: string }>(`select ${pk}::text as id from ${quote(schema)}.${quote(table)} where ${pk} = any($1::text[]::${key.type}[])`, [ids])
      .catch(() => ({ rows: [] }))
    return new Set(rows.map((r) => r.id))
  }
}
