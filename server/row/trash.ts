import { checkCircle } from './circle.ts'
import type pg from 'pg'
import { groupBy } from '../../shared/table/spread.ts'
import { seesAll, type CellValue, type Change, type DeletedRow, type Row, type Table } from '../../shared/types.ts'
import type { Catalog } from '../table/catalog.ts'
import { quote, transaction, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { conditionOf } from '../access/limits.ts'
import { checkOpen, codeField, getRows, linkedFrom, saveCells } from './rows.ts'
import { Secrets } from '../secrets.ts'
import { held, refsIn } from '../access/seen.ts'
import { collect, handsFor, MOST, putBack, seesAllOf, type Collected, type Deep, type Hands } from './deep.ts'

export const DAYS = 7

/** every：這個資料庫的管理者，別人刪除的也看得到、能救回。keeps：他負責的表，那幾張也是。 */
export interface Owner { database: string; user: string; every?: boolean; keeps?: ReadonlySet<string> }

/** 別人從這張表刪除的，他能不能看到與救回：每一筆、每一欄都要本來就看得到。 */
const seesOthers = (owner: Owner, table: Table) => (!!owner.every || !!owner.keeps?.has(table.name)) && seesAll(table)

interface Payload {
  label: string | null
  /** row_to_json 的原文；不經過 JavaScript 解析，大數字才不會失真，也不用 jsonb，json 欄位才不會被重排。 */
  row: string
  /** 刪除當時的欄位。用編號對應，之後改名也找得到。 */
  columns: { attnum: number; name: string }[]
  /** 刪除時會被清成空白的連結。 */
  links: { table: number; attnum: number; ids: string[] }[]
  /** 連到好幾筆的配對；mine 是這筆資料在配對表格的哪一欄。 */
  pairs?: { table: number; mine: 'from' | 'to'; ids: string[] }[]
  /** 刪除時真的放在圖片與附件欄位的代號；文字裡的不算。 */
  refs?: string[]
  /** 攤開的欄位存在明細表的那幾筆；wide 是當時每一欄的內容，明細表不在了就放回欄位。 */
  cells?: { table: number; columns: { attnum: number; name: string }[]; rows: string[]; wide: Record<string, CellValue> }[]
  /** 連帶刪掉或變空白的（deep.ts）。system 是裡面有刪的人看不到的，只有系統能放回去，也不能說出來。 */
  deep?: Deep
  system?: true
  /** 合併時由系統改到 into 那一筆的連結，要怎麼改回來；內容是他看不到的。 */
  moved?: Moved
}
export interface Moved { into: string; links: NonNullable<Change['others']> }

/** 牽連太多筆，備份不了。 */
const TOO_MANY = `這次會牽連超過 ${MOST.toLocaleString()} 筆別的資料，系統備份不了，刪了就沒了，所以沒有刪。`
/** 刪除時跟著刪掉的，每張表是哪幾筆。 */
export type Fell = Collected['fell']

/**
 * 刪除的資料加密後保留在設定資料庫，只有刪除的人，和看得到整張表的管理者與這張表的負責人能復原，
 * 其他人不會因此看到原本沒有權限的內容。
 */
export class Trash {
  readonly #db: Db
  readonly #secrets: Secrets
  readonly #manager: (database: string) => Promise<{ pool: pg.Pool; cat: Catalog }>
  constructor(db: Db, secret: string, /** 管理者的連線與他看到的結構。 */ manager: (database: string) => Promise<{ pool: pg.Pool; cat: Catalog }>) {
    this.#manager = manager
    this.#db = db
    this.#secrets = new Secrets(secret, 'tabloom deleted rows')
  }

  async purge() {
    await this.#db.query('delete from tabloom.trash where expires_at < now()')
  }

  async #hands(target: pg.Pool, owner: Owner): Promise<Hands | null> {
    const { rows: [me] } = await target.query<{ role: string }>('select current_user::text as role')
    const { pool, cat } = await this.#manager(owner.database)
    const { rows: [who] } = await this.#db.query<{ email: string }>('select lower(email) as email from tabloom.users where id = $1', [owner.user])
    return handsFor(pool, cat, me!.role, who?.email ?? '')
  }

  /** 要備份或放回他看不到的內容時，改用管理者的連線開交易；不需要時是 null。 */
  async handsFor(target: pg.Pool, cat: Catalog, tables: Table[], restore: string[], owner: Owner): Promise<Hands | null> {
    let needed = tables.some((t) => cat.deep.get(t.name) === 'system'), system = needed
    if (restore.length) {
      const { rows } = await this.#db.query<{ payload: Buffer; user_id: string }>('select payload, user_id::text from tabloom.trash where id = any($1) and database_id = $2', [restore, owner.database])
      const kept = rows.flatMap((r) => this.#open(r.payload, { ...owner, user: r.user_id }) ?? [])
      // 刪的時候看得到全部的人，現在不一定還看得到。
      // 這一筆自己連到他看不到的資料時，也要由系統接回，不然那一格會變空白。
      needed ||= kept.some((p) => p.deep || p.moved) || await this.#notManager(target, cat)
      system ||= kept.some((p) => p.system)
    }
    if (!needed) return null
    const hands = await this.#hands(target, owner)
    if (!hands && system && await this.#notManager(target, cat)) throw new UserError('連著的資料有些你看不到，請管理者處理。', 409)
    return hands
  }

  async #notManager(target: Db, cat: Catalog) {
    const { rows: [me] } = await target.query<{ role: string }>('select current_user::text as role')
    return me!.role !== await cat.meta.keeper()
  }

  /** 刪除之前先看：有沒有他看不到的會一起動到、是不是太多筆。只說有沒有，不說是什麼。 */
  async foresee(target: pg.Pool, cat: Catalog, table: Table, ids: string[], owner: Owner): Promise<{ unseen: boolean; many: boolean }> {
    const how = cat.deep.get(table.name)
    if (!how || !table.can.delete || !ids.length) return { unseen: false, many: false }
    const hands = how === 'system' ? await this.#hands(target, owner) : null
    return transaction(hands?.pool ?? target, async (tx) => {
      await hands?.begin(tx)
      // 要刪的那幾筆本身就看不到時，什麼都不說。
      const pk = quote(table.primaryKey!)
      const { rows: mine } = await tx.query<{ id: string }>(`select r.${pk}::text as id from ${cat.ref(table)} r where r.${pk}::text = any($1)`, [ids])
      const look = () => collect(tx, hands?.cat ?? cat, table.name, table.primaryKey!, mine.map((r) => r.id), true)
      const found = hands ? await hands.lend(tx, look) : await look()
      return { many: !found, unseen: how === 'system' && (!found || !await seesAllOf(tx, found.places)) }
    })
  }

  /** 哪幾筆有別的資料連著，他看不到的也算；只說是哪幾筆，不說被什麼連著。 */
  async linked(target: pg.Pool, cat: Catalog, table: Table, ids: string[], owner: Owner): Promise<Set<string>> {
    const seen = await linkedFrom(target, cat, table, ids)
    if (!ids.length || cat.deep.get(table.name) !== 'system') return seen
    const all = await this.#manager(owner.database)
    return new Set([...seen, ...await linkedFrom(all.pool, all.cat, all.cat.table(table.name), ids)])
  }

  /** 刪除資料並保留一份；回傳保留的編號，無法復原的表格回傳 null。交易失敗時要用 forget 清掉。 */
  async remove(tx: pg.PoolClient, cat: Catalog, table: Table, ids: string[], owner: Owner, /** 保留好之後、刪除之前要做的事：連著的一起刪時，先記下連結再刪它們，兩邊不管先救回哪一邊都接得回來。 */ between = async () => {}, more: { hands?: Hands | null; moved?: Moved; /** 已經確認過刪了就沒了。 */ forever?: boolean; /** 跟著刪掉的有哪些；在真的刪除之前呼叫。 */ fell?: (fell: Fell, trash: string[]) => Promise<void> } = {}): Promise<string[] | null> {
    checkOpen(table)
    const pk = quote(table.primaryKey!)
    const key = `any($1::text[]::${cat.field(table, table.primaryKey!).pgType}[])`
    const remove = async () => {
      const { rowCount } = await tx.query(`delete from ${cat.ref(table)} where ${pk} = ${key}`, [ids])
      if (rowCount !== ids.length) throw new UserError(ids.length > 1 ? '有些資料已經被刪除，請重新整理後再試。' : '這筆資料已經被刪除。', 404)
    }
    if (!table.restorable) {
      await between()
      await remove()
      return null
    }

    const { rows: kept } = await tx.query<{ id: string; row: string; label: string | null }>(
      `select r.${pk}::text as id, row_to_json(r)::text as row, r.${quote(table.labelField ?? table.primaryKey!)}::text as label
         from ${cat.ref(table)} r where r.${pk} = ${key}`, [ids])
    const columns = [...await columnNames(tx, cat.ref(table))].map(([attnum, name]) => ({ attnum, name }))
    const links = new Map<string, Payload['links']>(kept.map((f) => [f.id, []]))
    for (const { table: source, field } of cat.incomingLinks(table.name)) {
      if (!source.primaryKey || field.via) continue
      const { rows } = await tx.query<{ id: string; ids: string[] }>(
        `select l.${quote(field.name)}::text as id, array_agg(l.${quote(source.primaryKey)}::text) as ids
           from ${cat.ref(source)} l where l.${quote(field.name)} = ${key} group by 1`, [ids])
      if (!rows.length) continue
      const oid = await tableOid(tx, cat, source)
      const attnum = [...await columnNames(tx, cat.ref(source))].find(([, name]) => name === field.name)![0]
      for (const r of rows) links.get(r.id)?.push({ table: oid, attnum, ids: r.ids })
    }

    const pairs = new Map<string, NonNullable<Payload['pairs']>>(kept.map((f) => [f.id, []]))
    for (const side of pairings(cat, table)) {
      const { rows } = await tx.query<{ id: string; ids: string[] }>(
        `select ${side.own}::text as id, array_agg(${side.other}::text) as ids from ${cat.ref(side.via)} where ${side.own} = ${key} group by 1`, [ids])
      const oid = await tableOid(tx, cat, side.via)
      for (const r of rows) pairs.get(r.id)?.push({ table: oid, mine: side.mine, ids: r.ids })
    }

    const cells = new Map<string, NonNullable<Payload['cells']>>(kept.map((f) => [f.id, []])), refs = new Map(kept.map((f) => [f.id, new Set<string>()]))
    const spread = detailsOf(table)
    const wide = new Map((spread.size ? await getRows(tx, cat, table, ids) : []).map((r) => [r.id!, r.values]))
    for (const [detail, link] of spread) {
      const { rows } = await tx.query<{ id: string; rows: string[] }>(
        `select d.${quote(link)}::text as id, array_agg(row_to_json(d)::text) as rows from ${cat.ref(detail)} d where d.${quote(link)} = ${key} group by 1`, [ids])
      const oid = await tableOid(tx, cat, detail)
      const columns = [...await columnNames(tx, cat.ref(detail))].map(([attnum, name]) => ({ attnum, name }))
      const names = table.fields.filter((f) => f.cell?.table === detail).map((f) => f.name)
      for (const r of rows) {
        for (const h of held(cat.table(detail), r.rows.map((x) => ({ values: JSON.parse(x) })))) refs.get(r.id)?.add(h)
        const seen = names.map((n) => [n, wide.get(r.id)?.[n] ?? null] as const).filter(([, v]) => v !== null)
        cells.get(r.id)?.push({ table: oid, columns, rows: r.rows, wide: Object.fromEntries(seen) })
      }
    }

    if (table.fields.some((f) => f.kind === 'image' || f.kind === 'file')) for (const r of await getRows(tx, cat, table, ids)) for (const h of held(table, [r])) refs.get(r.id!)?.add(h)

    // 先存好再刪除：萬一中途失敗，最多是多一筆可以復原的紀錄，不會兩邊都沒有。
    const seal = (payload: Payload) => this.#secrets.encrypt(JSON.stringify(payload), `${owner.database}/${owner.user}`)
    const bare = kept.map((f): Payload => ({ label: f.label, row: f.row, columns, links: links.get(f.id)!, pairs: pairs.get(f.id)!, refs: [...refs.get(f.id)!], ...(cells.get(f.id)!.length && { cells: cells.get(f.id)! }) }))
    const { rows: saved } = await this.#db.query<{ id: string }>(
      `insert into tabloom.trash (database_id, user_id, table_oid, payload, expires_at)
       select $1, $2, $3, p, now() + make_interval(days => $5) from unnest($4::bytea[]) as p returning id::text`,
      [owner.database, owner.user, await tableOid(tx, cat, table), bare.map(seal), DAYS])
    const trash = saved.map((r) => r.id)
    try {
      await between()
      const how = cat.deep.get(table.name), { hands, moved } = more
      // 他看不到的那一筆不在 kept 裡，後面會說已經不存在；不能先用管理者的身分去找。
      if (how && kept.length === ids.length) {
        const all = () => collect(tx, hands?.cat ?? cat, table.name, table.primaryKey!, kept.map((k) => k.id))
        const found = hands ? await hands.lend(tx, all) : await all()
        if (!found) {
          if (how === 'system') throw new UserError(`${TOO_MANY}請管理者處理。`, 409)
          if (!more.forever) throw new UserError(`${TOO_MANY}可以分幾次刪，或到表格上刪除，確認後再刪。`, 409)
          await remove()
          await this.forget(trash, owner)
          return null
        }
        const beside = (deep?: Deep) => !!deep && (deep.rows.length > 0 || deep.links.length > 0)
        // 用好幾欄連的改不到留下的那一筆，不能合併之後就空白。
        if (moved && kept.some(({ id }) => beside(found.of.get(id)))) throw new UserError('連著的資料有些系統沒辦法改連到留下的那一筆，所以都沒有動。請管理者處理。', 409)
        const extra = kept.flatMap(({ id }, i) => { const deep = found.of.get(id), mine = moved?.links.length && !i; return mine || beside(deep) ? [{ id: trash[i]!, payload: seal({ ...bare[i]!, ...(beside(deep) && { deep }), ...(mine && { moved }), ...(how === 'system' && { system: true }) }) }] : [] })
        if (extra.length) await this.#db.query('update tabloom.trash t set payload = x.payload from unnest($1::bigint[], $2::bytea[]) as x(id, payload) where t.id = x.id', [extra.map((e) => e.id), extra.map((e) => e.payload)])
        if (found.fell.size) await more.fell?.(found.fell, trash)
      }
      await remove()
    } catch (e) {
      await this.forget(trash, owner)
      throw e
    }
    return trash
  }

  /** 一次刪除的每一筆，時間都相同。 */
  async timeOf(id: string) {
    const { rows: [r] } = await this.#db.query<{ at: string }>(`select to_json(deleted_at) #>> '{}' as at from tabloom.trash where id = $1`, [id])
    return r!.at
  }

  async forget(ids: string[], owner: Owner) {
    await this.#db.query('delete from tabloom.trash where id = any($1) and database_id = $2 and (user_id = $3 or $4)', [ids, owner.database, owner.user, !!owner.every || !!owner.keeps?.size])
  }

  /** user 是刪除的那個人，內容用他的編號加密。 */
  #open(payload: Buffer, owner: Owner): Payload | null {
    try {
      return JSON.parse(this.#secrets.decrypt(payload, `${owner.database}/${owner.user}`))
    } catch {
      return null
    }
  }

  async list(target: Db, cat: Catalog, table: Table, owner: Owner, email: string): Promise<DeletedRow[]> {
    return (await this.#visible(target, cat, table, owner, email)).map((k) => k.row)
  }

  /** 看得到的那幾筆原本叫什麼，用編號查。名稱取自現在看得到的欄位，因為保留的名稱可能是現在看不到的那一欄。 */
  async names(target: Db, cat: Catalog, table: Table, owner: Owner, email: string): Promise<Map<string, string | null>> {
    return new Map((await this.keeping(target, cat, table, owner, email)).toReversed().map((k) => [k.row, k.name]))
  }

  /** 還救得回來的，最近刪的在前面；row 是原本的編號，id 是保留的編號。 */
  async keeping(target: Db, cat: Catalog, table: Table, owner: Owner, email: string): Promise<(DeletedRow & { row: string; name: string | null })[]> {
    const kept = await this.#visible(target, cat, table, owner, email)
    if (!kept.length) return []
    const now = new Map([...await columnNames(target, cat.ref(table))].map(([attnum, name]) => [name, attnum]))
    const shown = [codeField(table)?.name, table.labelField].map((name) => (name ? now.get(name) : undefined)), pk = now.get(table.primaryKey!)
    return kept.map(({ row: about, payload: { row, columns } }) => {
      const values = JSON.parse(row), read = (attnum: number | undefined) => values[columns.find((c) => c.attnum === attnum)?.name ?? ''] ?? null
      return { ...about, row: String(read(pk)), name: shown.map(read).filter(Boolean).join(' ') || null }
    })
  }

  async #visible(target: Db, cat: Catalog, table: Table, owner: Owner, email: string, /** 只看這幾筆。 */ only: string[] | null = null): Promise<{ payload: Payload; row: DeletedRow }[]> {
    // 有欄位看不到的人不能復原；存下來的名稱是刪除當時的，可能是現在看不到的那一欄。
    if (table.partial) return []
    const { rows } = await this.#db.query<{ id: string; payload: Buffer; deleted_at: string; user_id: string; email: string }>(
      `select t.id::text, t.payload, to_json(t.deleted_at) #>> '{}' as deleted_at, t.user_id::text, u.email from tabloom.trash t join tabloom.users u on u.id = t.user_id
        where t.database_id = $1 and (t.user_id = $2 or $4) and t.table_oid = $3 and t.expires_at > now() and ($5::bigint[] is null or t.id = any($5)) order by t.id desc limit $6`,
      [owner.database, owner.user, await tableOid(target, cat, table), seesOthers(owner, table), only, only ? null : 100])
    const kept = rows.flatMap((r) => {
      const payload = this.#open(r.payload, { ...owner, user: r.user_id })
      return payload ? [{ payload, row: { id: r.id, label: payload.label, deletedAt: r.deleted_at, ...(r.user_id !== String(owner.user) && { by: r.email }) } }] : []
    })
    if (!kept.length || !table.limit) return kept
    // 刪除之後才受到限制的人，只列出現在還看得到的。
    const now = await columnNames(target, cat.ref(table))
    // 明細表看得到哪幾筆，照寬表的那一筆現在看不看得到。
    if (!table.limit.filters.length) {
      const main = cat.cellsIn(table.name).find((c) => c.table.limit)
      // 沒開放寬表的金鑰分不出來，就不列。
      if (!main) return []
      const link = [...now].find(([, name]) => name === main.cell.link)![0], of = (k: { payload: Payload }) => String(valueIn(k.payload, link))
      const { rows: seen } = await target.query<{ id: string }>(`select ${quote(main.table.primaryKey!)}::text as id from ${cat.ref(main.table)} where ${quote(main.table.primaryKey!)}::text = any($1)`, [[...new Set(kept.map(of))]])
      const ids = new Set(seen.map((r) => r.id))
      return kept.filter((k) => ids.has(of(k)))
    }
    const maps = nameMaps(kept.map((k) => k.payload), now)
    const [u, r] = [table.name === 'u' ? 'v' : 'u', quote(table.name)]
    const { rows: seen } = await target.query<{ n: string }>(
      `select ${u}.n from unnest($1::text[], $2::text[]) with ordinality as ${u}(old, map, n), lateral ${populate(cat, table, u)} as ${r} where ${conditionOf(cat, table, table.limit, email)}`,
      [kept.map((k) => k.payload.row), maps])
    const visible = new Set(seen.map((x) => Number(x.n) - 1))
    return kept.flatMap((k, i) => (visible.has(i) ? [k] : []))
  }

  /**
   * 和這幾筆一起刪掉、現在還沒救回的。保留的內容裡兩邊的連結都還在，才是一起刪的：
   * 沒有一起刪的，連結當時就變空白了；更早刪的，時間比較前面。
   */
  async along(target: Db, cat: Catalog, table: Table, trash: string[], owner: Owner, email: string): Promise<{ found: Along[]; /** 有幾筆在他現在看不到的地方。 */ unseen: number }> {
    interface Kept { id: string; oid: number; user: string; at: string; payload: Payload }
    const read = async (where: string, params: unknown[]): Promise<Kept[]> => {
      const { rows } = await this.#db.query<{ id: string; oid: string; user_id: string; at: string; payload: Buffer }>(
        `select id::text, table_oid::text as oid, user_id::text, to_json(deleted_at) #>> '{}' as at, payload from tabloom.trash
          where database_id = $1 and expires_at > now() and ${where} order by id`, [owner.database, ...params])
      return rows.flatMap((r) => { const payload = this.#open(r.payload, { ...owner, user: r.user_id }); return payload ? [{ id: r.id, oid: Number(r.oid), user: r.user_id, at: r.at, payload }] : [] })
    }
    const oids = await tableOids(target, cat, cat.tables), tableAt = new Map([...oids].map(([name, oid]) => [oid, cat.table(name)]))
    let edge = await read('id = any($2) and table_oid = $3 and (user_id = $4 or $5)', [trash, oids.get(table.name), owner.user, seesOthers(owner, table)])
    const seen = new Set(edge.map((k) => k.id)), all: Kept[] = []
    while (edge.length) {
      const next: Kept[] = []
      for (const [oid, group] of groupBy(edge, (k) => k.oid)) {
        const at = tableAt.get(oid)
        if (!at?.primaryKey) continue
        const pk = [...await columnNames(target, cat.ref(at))].find(([, name]) => name === at.primaryKey)![0]
        const sides = await Promise.all(pairings(cat, at).map(async (s) => ({ mine: s.mine, via: await tableOid(target, cat, s.via), other: oids.get(s.target.name)! })))
        for (const one of group) {
          const id = String(valueIn(one.payload, pk)), { links, pairs = [] } = one.payload
          const paired = sides.filter((s) => pairs.some((p) => p.table === s.via && p.mine === s.mine))
          const from = [...new Set([...links.map((l) => l.table), ...paired.map((s) => s.other)])]
          if (!from.length) continue
          for (const k of await read('user_id = $2 and table_oid = any($3) and deleted_at >= $4::timestamptz and not id = any($5)', [one.user, from, one.at, [...seen]])) {
            const linked = links.some((l) => l.table === k.oid && String(valueIn(k.payload, l.attnum)) === id)
              || paired.some((s) => s.other === k.oid && k.payload.pairs?.some((p) => p.table === s.via && p.mine !== s.mine && p.ids.includes(id)))
            if (linked) { seen.add(k.id); next.push(k) }
          }
        }
      }
      all.push(...next)
      edge = next
    }
    const found: Along[] = []
    for (const [oid, group] of groupBy(all, (k) => k.oid)) {
      const at = tableAt.get(oid)
      if (at?.primaryKey) for (const { row } of (await this.#visible(target, cat, at, owner, email, group.map((k) => k.id))).toReversed()) found.push({ table: at, trash: row.id, label: row.label })
    }
    return { found, unseen: all.length - found.length }
  }

  /** 復原資料並回傳主鍵與當時刪除的時間；交易完成後要用 forget 清掉保留的那一份。 */
  async restore(tx: pg.PoolClient, cat: Catalog, table: Table, trash: string[], owner: Owner, hands: Hands | null = null): Promise<Restored> {
    checkOpen(table)
    const { rows } = await this.#db.query<{ payload: Buffer; user_id: string; deleted_at: string }>(
      `select payload, user_id::text, to_json(deleted_at) #>> '{}' as deleted_at from tabloom.trash
        where id = any($1) and database_id = $2 and (user_id = $3 or $5) and table_oid = $4 and expires_at > now() order by id`,
      [trash, owner.database, owner.user, await tableOid(tx, cat, table), seesOthers(owner, table)])
    const payloads = rows.flatMap((r) => this.#open(r.payload, { ...owner, user: r.user_id }) ?? [])
    if (payloads.length !== trash.length) throw new UserError('這筆資料已經復原，或超過保留期限。', 404)
    if (table.relaid) for (const p of payloads) for (const c of p.columns) c.attnum = relaidTo(table, c.attnum)

    const current = await columnNames(tx, cat.ref(table))
    const renamed = nameMaps(payloads, current)
    const pk = quote(table.primaryKey!)
    const deep = payloads.flatMap((p) => p.deep ?? []), as = hands?.cat ?? cat
    const lend = <T>(run: () => Promise<T>) => (hands ? hands.lend(tx, run) : run())
    // 管理者看得到每一張表，才知道連到的對象現在在不在；其他人只看自己看得到的。
    const put = deep.length || hands || !await this.#notManager(tx, cat) ? await lend(() => putBack(tx, as, deep, { table: as.table(table.name), columns: payloads.map((p) => p.columns), rows: payloads.map((p) => p.row) })) : null
    const off = put && await lend(() => put.ahead())
    const first = off ? renamed.map((map, i) => (off[i]!.length ? JSON.stringify((JSON.parse(map) as { was: string; now: string }[]).filter((c) => !off[i]!.includes(c.now))) : map)) : renamed
    const { names, values } = columnsBack(cat, table, payloads, current, !!put)
    // 一句寫入全部，同時刪除又互相連結的資料才能一起回來。
    const { rows: restored } = await tx.query<{ id: string }>(
      `with r as materialized (
         select p.* from unnest($1::text[], $2::text[]) as t(old, map), lateral ${populate(cat, table, 't')} as p
       )
       insert into ${cat.ref(table)} (${names.map(quote).join(', ')}) overriding system value
       select ${values.join(', ')} from r returning ${pk}::text as id`, [payloads.map((p) => p.row), first])

    // 只補回現在還是空白的連結；刪除後改連到別筆的保留新的。
    const pkColumn = [...current].find(([, name]) => name === table.primaryKey)![0]
    const idOf = (p: Payload) => String(JSON.parse(p.row)[p.columns.find((c) => c.attnum === pkColumn)!.name])
    for (const { table: source, field } of cat.incomingLinks(table.name)) {
      if (field.via || field.readonly || !source.can.update || !source.primaryKey) continue
      const oid = await tableOid(tx, cat, source)
      const attnum = [...await columnNames(tx, cat.ref(source))].find(([, name]) => name === field.name)?.[0]
      const pairs = payloads.flatMap((p) => {
        return p.links.filter((l) => l.table === oid && l.attnum === attnum).flatMap((l) => l.ids.map((from) => [from, idOf(p)] as const))
      })
      if (!pairs.length) continue
      await tx.query(
        `update ${cat.ref(source)} s set ${quote(field.name)} = l.id from unnest($1::text[], $2::text[]::${field.pgType}[]) as l(source, id)
          where s.${quote(field.name)} is null and s.${quote(source.primaryKey)}::text = l.source`, [pairs.map((p) => p[0]), pairs.map((p) => p[1])])
      await checkCircle(tx, cat, source, pairs.map((p) => p[0]), [field.name])
    }
    await checkCircle(tx, cat, table, restored.map((r) => r.id), names)
    const details = new Set<number>()
    for (const [detail] of detailsOf(table)) {
      const oid = await tableOid(tx, cat, detail)
      details.add(oid)
      const kept = payloads.flatMap((p) => (p.cells ?? []).filter((c) => c.table === oid))
      if (!kept.length) continue
      const to = cat.table(detail)
      const now = await columnNames(tx, cat.ref(to))
      const back = columnsBack(cat, to, kept, now)
      const maps = nameMaps(kept, now)
      await tx.query(
        `with r as materialized (select p.* from unnest($1::text[], $2::text[]) as t(old, map), lateral ${populate(cat, to, 't')} as p)
         insert into ${cat.ref(to)} (${back.names.map(quote).join(', ')}) overriding system value select ${back.values.join(', ')} from r on conflict do nothing`,
        [kept.flatMap((c) => c.rows), kept.flatMap((c, i) => c.rows.map(() => maps[i]))])
    }
    // 刪除之後欄位才改存到明細表，或才改回來的，把當時的內容放到現在的位置。
    for (const p of payloads) {
      const old = JSON.parse(p.row)
      const moved = table.fields.flatMap((f): [string, CellValue][] => {
        const column = f.cell && p.columns.find((c) => c.attnum === f.cell!.key)
        return column && (old[column.name] ?? null) !== null ? [[f.name, old[column.name]]] : []
      })
      await saveCells(tx, cat, table, [{ id: idOf(p), values: Object.fromEntries(moved) }])
      const back = (p.cells ?? []).filter((c) => !details.has(c.table)).flatMap((c) => Object.entries(c.wide))
        .filter(([name]) => !names.includes(name) && [...current.values()].includes(name) && table.fields.some((f) => f.name === name && !f.readonly))
      if (back.length) await tx.query(`update ${cat.ref(table)} set ${back.map(([name], n) => `${quote(name)} = $${n + 2}`).join(', ')} where ${pk} = $1`, [idOf(p), ...back.map(([, v]) => v)])
    }
    for (const side of pairings(cat, table)) {
      if (!side.writable) continue
      const oid = await tableOid(tx, cat, side.via)
      const pairs = payloads.flatMap((p) => (p.pairs ?? []).filter((x) => x.table === oid && x.mine === side.mine)
        .flatMap((x) => x.ids.map((other) => [idOf(p), other] as const)))
      // 刪除之後這個欄位才從挑一筆改成挑好幾筆的，把當時的內容放進配對。
      if (side.was && side.mine === 'from') {
        for (const p of payloads) {
          const column = p.columns.find((c) => c.attnum === side.was)
          const value = column && JSON.parse(p.row)[column.name]
          if (value !== undefined && value !== null) pairs.push([idOf(p), String(value)])
        }
      } else if (side.was) {
        const source = await tableOid(tx, cat, side.target)
        const old = payloads.flatMap((p) => p.links.filter((l) => l.table === source && l.attnum === side.was).flatMap((l) => l.ids.map((other) => [idOf(p), other] as const)))
        // 已經改連到別筆的保留新的。
        const { rows: taken } = await tx.query<{ id: string }>(`select ${side.other}::text as id from ${cat.ref(side.via)} where ${side.other}::text = any($1)`, [old.map((x) => x[1])])
        pairs.push(...old.filter((x) => !taken.some((t) => t.id === x[1])))
      }
      if (!pairs.length) continue
      // 對方後來也被刪除的就不接回去。
      await tx.query(
        `insert into ${cat.ref(side.via)} (${side.own}, ${side.other})
         select a::${cat.field(table, table.primaryKey!).pgType}, l.${side.otherKey} from unnest($1::text[], $2::text[]) as u(a, b) join ${cat.ref(side.target)} l on l.${side.otherKey}::text = u.b on conflict do nothing`,
        [pairs.map((p) => p[0]), pairs.map((p) => p[1])])
    }
    await this.#onlyHeld(tx, cat, table, payloads, restored.map((r) => r.id), idOf)
    const deletedAt = new Map(payloads.map((p, i) => [idOf(p), rows[i]!.deleted_at]))
    let back: Restored['back'] = [], lost = 0
    if (put) {
      const done = await lend(() => put.rest())
      // 刪除的時間用最早的那一次：它們的紀錄都從那時候開始接。
      const since = rows.map((r) => r.deleted_at).sort()[0]!
      back = [...done.back].map(([name, ids]) => ({ table: name, rows: ids.map((id) => ({ id, deletedAt: since })) }))
      lost = done.lost
      // 跟著放回去的、連結接回來的，也可能和刪除之後新加的繞成一圈。只看他看得到的。
      for (const [name, ids] of [...done.back, ...done.joined, [table.name, restored.map((r) => r.id)] as const]) {
        const at = cat.tables.find((t) => t.name === name)
        if (at?.primaryKey) await checkCircle(tx, cat, at, ids, at.fields.map((f) => f.name))
      }
    }
    const moved = payloads.find((p) => p.moved)?.moved
    const same = names.filter((n) => table.fields.some((f) => f.name === n))
    return { rows: restored.map((r) => ({ id: r.id, deletedAt: deletedAt.get(r.id)! })), back, lost, ...(moved && { moved }), was: payloads.map((p, i) => ({ id: idOf(p), row: p.row, map: renamed[i]!, names: same })) }
  }

  /** 救回之後，哪幾欄和刪除前不一樣：連到的已經不在，或表上有別的系統加的程式改了內容。全部都放回去之後才比。 */
  async differs(tx: Db, cat: Catalog, table: Table, was: Restored['was']): Promise<string[]> {
    if (!was.length || !was[0]!.names.length) return []
    const pk = quote(table.primaryKey!)
    const { rows } = await tx.query<{ name: string }>(
      `select distinct a.key as name from unnest($1::text[], $2::text[], $3::text[]) as t(id, old, map), lateral ${populate(cat, table, 't')} as p
         join ${cat.ref(table)} r on r.${pk}::text = p.${pk}::text, lateral json_each_text(row_to_json(p)) a join lateral json_each_text(row_to_json(r)) b on b.key = a.key
        where a.key = any($4) and a.value is distinct from b.value`, [was.map((w) => w.id), was.map((w) => w.row), was.map((w) => w.map), was[0]!.names])
    return was[0]!.names.filter((n) => rows.some((r) => r.name === n))
  }

  /** 刪除時只是文字的代號，不能因為那一欄後來換成圖片，或名稱給了圖片欄位，就變成打得開的圖片。 */
  async #onlyHeld(tx: Db, cat: Catalog, table: Table, payloads: Payload[], ids: string[], idOf: (p: Payload) => string) {
    const loose = new Map(payloads.flatMap((p) => {
      // 以前留下的沒有記，當時也還沒有這種檢查。
      const refs = p.refs ? [...refsIn([p.row, p.cells])].filter((h) => !p.refs!.includes(h)) : []
      return refs.length ? [[idOf(p), refs] as const] : []
    }))
    if (!loose.size) return
    const has = (at: Table, id: string, row: Row) => { const now = held(at, [row]); return loose.get(id)?.some((h) => now.has(h)) }
    let bad = (await getRows(tx, cat, table, ids)).some((r) => has(table, r.id!, r))
    for (const [detail, link] of bad ? [] : detailsOf(table)) {
      const at = cat.table(detail)
      const { rows } = await tx.query<{ id: string }>(`select ${quote(at.primaryKey!)}::text as id from ${cat.ref(at)} where ${quote(link)}::text = any($1)`, [ids])
      bad ||= (await getRows(tx, cat, at, rows.map((r) => r.id))).some((r) => has(at, String(r.values[link]), r))
    }
    if (bad) throw new UserError('這筆資料裡有一格當時是文字，現在是圖片，所以不能復原。', 409)
  }
}

export interface Restored {
  rows: { id: string; deletedAt: string }[]
  /** 連帶回來的；可能是他看不到的表，不能告訴他。 */
  back: { table: string; rows: { id: string; deletedAt: string }[] }[]
  /** 幾筆因為一定要連的對象已經不在，沒有放回去。 */
  lost: number
  /** 合併時由系統改走的連結，要改回來；不能告訴他。 */
  moved?: Moved
  /** 刪除前的內容，交給 differs 比對。 */
  was: { id: string; row: string; map: string; names: string[] }[]
}

/** 和要救回的那幾筆一起刪掉的。 */
export interface Along { table: Table; trash: string; label: string | null }

/** 刪除當時這一欄的內容；用欄位編號找，改過名也找得到。 */
const valueIn = (p: Payload, attnum: number) => JSON.parse(p.row)[p.columns.find((c) => c.attnum === attnum)?.name ?? ''] ?? null

/** 刪除當時的名稱對應到現在的哪一欄。 */
export const nameMaps = (payloads: Pick<Payload, 'columns'>[], current: ReadonlyMap<number, string>) =>
  payloads.map((p) => JSON.stringify(p.columns.flatMap((c) => (current.has(c.attnum) ? [{ was: c.name, now: current.get(c.attnum) }] : []))))
/** 把保留的內容 from.old 依 from.map 換回現在的一筆資料。 */
export const populate = (cat: Catalog, table: Table | string, from: string) => `json_populate_record(null::${cat.ref(table)},
  (select json_object_agg(n.now, ${from}.old::json -> n.was) from jsonb_to_recordset(${from}.map::jsonb) as n(was text, now text)))`

/** 要放回哪幾欄，以及每一欄的內容。 */
function columnsBack(cat: Catalog, table: Table, payloads: Pick<Payload, 'columns'>[], current: ReadonlyMap<number, string>, /** 對象在不在已經由 putBack 看過。 */ sure = false) {
  const names = [...current.values()].filter((name) => payloads.some((p) => p.columns.some((c) => current.get(c.attnum) === name)))
  const values = names.map((name) => {
    const f = table.fields.find((x) => x.name === name)
    if (sure || f?.kind !== 'link' || f.required) return `r.${quote(name)}`
    // 原本連到的資料可能後來也被刪除了；這時留空白，不要因此整筆救不回來。
    const linked = cat.table(f.linkTable!)
    const exists = `exists (select from ${cat.ref(linked)} l where l.${quote(linked.primaryKey!)} = r.${quote(name)})`
    return `case when ${exists}${linked.name === table.name ? ` or r.${quote(name)} in (select ${quote(table.primaryKey!)} from r)` : ''} then r.${quote(name)} end`
  })
  return { names, values }
}

/** 這張表攤開的欄位存在哪些明細表，以及明細用哪一欄連回來。 */
const detailsOf = (table: Table) => new Map(table.fields.flatMap(({ cell }) => (cell ? [[cell.table, cell.link] as const] : [])))

/** 和這張表有關的配對表格；連到自己的欄位，兩邊各算一次。 */
const pairings = (cat: Catalog, table: Table) => cat.tables.flatMap((source) => source.fields.flatMap(({ via, linkTable, readonly }) => {
  if (!via) return []
  const [from, to] = [quote(via.from), quote(via.to)]
  const side = (mine: 'from' | 'to', target: Table) => ({
    via: via.table, was: via.was, mine, own: mine === 'from' ? from : to, other: mine === 'from' ? to : from, target, otherKey: quote(target.primaryKey!), writable: !readonly,
  })
  return [...(source === table ? [side('from', cat.table(linkTable!))] : []), ...(linkTable === table.name ? [side('to', source)] : [])]
}))

export async function tableOid(db: Db, cat: Catalog, table: Table | string) {
  const { rows } = await db.query<{ oid: string }>('select $1::regclass::oid::text as oid', [cat.ref(table)])
  return Number(rows[0]!.oid)
}

/** 一次查很多張表的編號；一張一張查，表很多時會很慢。 */
export async function tableOids(db: Db, cat: Catalog, tables: readonly Table[]) {
  const { rows } = await db.query<{ oid: string }>('select r::regclass::oid::text as oid from unnest($1::text[]) with ordinality as x(r, n) order by n', [tables.map((t) => cat.ref(t))])
  return new Map(tables.map((t, i) => [t.name, Number(rows[i]!.oid)]))
}

/** 這個編號的欄位後來重新建立過幾次的話，現在是哪個編號。 */
export function relaidTo(table: Pick<Table, 'relaid'>, attnum: number) {
  let now = attnum
  for (const [from, to] of table.relaid ?? []) if (from === now) now = to
  return now
}

export async function columnNames(db: Db, ref: string) {
  const { rows } = await db.query<{ attnum: number; attname: string }>(
    `select attnum, attname from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped and attgenerated = ''`, [ref])
  return new Map(rows.map((r) => [r.attnum, r.attname]))
}
