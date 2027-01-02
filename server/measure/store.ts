import { isDeepStrictEqual } from 'node:util'
import type pg from 'pg'
import type { Change, Check, Compared, Content, Held, MeasureDetail, MeasureItem, Tested, Version, Word } from '../../shared/measure/api.ts'
import { fieldsIn, piecesIn, type Condition, type Piece, type Recipe, type Scope } from '../../shared/measure/recipe.ts'
import type { Access, Clock } from '../../shared/types.ts'
import { transaction, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { Secrets } from '../secrets.ts'
import type { Catalog } from '../table/catalog.ts'
import { readGates, type GateRow } from '../access/gates.ts'
import { dueAfter, sameNumber } from './due.ts'
import { canSee, checkRecipe, recipeText, UNKNOWN, work } from './work.ts'

// 共用的算法：一個數字只有一份，每一版都留著。負責人與資料庫的管理者改了馬上生效；
// 其他能修改的人（和他的 AI）是提出來，通知送到後三個工作天沒有人反對就換新。個人的說法只有本人看得到。
// 看不到用到的表或欄位的人，和沒有這個算法一樣：不列出來，說法也相同。

/** 用誰的身分：他自己的資料庫連線與他看得到的結構。 */
export interface At { database: string; user: string; db: Db; cat: Catalog; access: Access | null; /** 資料庫的管理者。 */ manager: boolean }
interface Row extends Content {
  id: string; name: string; n: number; by: string | null; at: string
  owner_id: string | null; owner: string | null
  user_id: string | null
}
interface ChangeRow extends Content { id: string; measure: string; base: number; user_id: string | null; by: string | null; ai: boolean; why: string; zone: string; at: string; auto: boolean; told: string | null; due: string | null; held: Held | null; state: string; said: string }

/** 告訴這幾位；回傳送到了幾位。沒有的時候，打開「要處理的」看到才算送到。 */
/** 寄給看得到這個算法的人；回傳送到幾位。 */
export type Notify = (database: string, users: string[], measure: { id: string; recipe: Recipe }, title: string, lines: string[]) => Promise<number>

const MAX = 300, WORDS = 200, CHECKS = 100, NAME = 60
const BUSY = '這個算法剛剛有人改過。請看過現在的算法，再改一次。'
const tablesOf = (p: Piece) => [p.table, ...p.filters.flatMap((f) => f.of ?? [])]
const json = (at: string) => `to_json(${at}) #>> '{}'`
/** 離開的、停用的或只能看的，都不算有人負責。 */
const ABLE = (id: string) => `(select w.email from tabloom.users w join tabloom.members x on x.user_id = w.id and x.database_id = m.database_id left join tabloom.shares s on s.id = x.share_id
  where w.id = ${id} and w.active and coalesce(s.access, x.access, 'edit') <> 'view' and (x.until is null or x.until > now()))`
const MEASURE = `select m.id::text, m.name, coalesce(v.n, 0) as n, v.recipe, v.unit, v.note, v.also, v.user_id::text, b.email as by, ${json('coalesce(v.at, m.at)')} as at,
    m.owner_id::text, ${ABLE('m.owner_id')} as owner
  from tabloom.measures m left join lateral (select * from tabloom.measure_versions where measure_id = m.id order by n desc limit 1) v on true left join tabloom.users b on b.id = v.user_id`
const CHANGE = `select c.id::text, c.measure_id::text as measure, c.base, c.recipe, c.unit, c.note, c.also, c.user_id::text, u.email as by, c.ai, c.why, c.zone, ${json('c.at')} as at, c.auto, ${json('c.told_at')} as told, ${json('c.due')} as due, c.held, c.state, c.said
  from tabloom.measure_changes c left join tabloom.users u on u.id = c.user_id`

const plain = (text: string) => text.normalize('NFKC').replace(/\s+/g, ' ').trim()
export const sameName = (a: string, b: string) => plain(a).toLowerCase() === plain(b).toLowerCase()
function nameOf(raw: string, what = '名稱') {
  const name = plain(raw)
  if (name.length < 2) throw new UserError(`${what}至少要兩個字。`)
  if (name.length > NAME) throw new UserError(`${what}最多 ${NAME} 字。`)
  return name
}
/** 只留下認得的內容，並記下「連結欄位.對方的欄位」是哪一張表的。 */
function tidy(cat: Catalog, { recipe, unit, note, also }: Content): Content {
  const on = (table: string, filters: Condition[]) => filters.map(({ field, op, value }) => { const of = linkedTable(cat, table, field); return { field, op, ...(value !== undefined && { value }), ...(of && { of }) } })
  const far = (p: Recipe['first']) => Object.fromEntries(fieldsIn(p).flatMap((f) => { const of = linkedTable(cat, p.table, f); return of ? [[f, of]] : [] }))
  const piece = (p: Recipe['first']) => ({ table: p.table, total: p.total, ...(p.field !== undefined && { field: p.field }), ...(p.with && { with: p.with }), ...(Object.keys(far(p)).length && { of: far(p) }), match: p.match, filters: on(p.table, p.filters), ...(p.date !== undefined && { date: p.date }) })
  return { recipe: { first: piece(recipe.first), ...(recipe.then && { then: { op: recipe.then.op, piece: piece(recipe.then.piece) } }), ...(recipe.percent && { percent: true as const }) },
    unit: plain(unit), note: note.trim(), also: also.map((a) => nameOf(a, '別的叫法')).filter((a, i, all) => all.findIndex((b) => sameName(a, b)) === i) }
}
function linkedTable(cat: Catalog, table: string, field: string) {
  const fields = cat.tables.find((t) => t.name === table)?.fields ?? []
  return fields.some((f) => f.name === field) ? undefined : fields.find((f) => f.kind === 'link' && f.linkTable && field.startsWith(`${f.name}.`))?.linkTable
}
const content = (r: Content): Content => ({ recipe: r.recipe, unit: r.unit, note: r.note, also: r.also })

export class Measures {
  readonly #db: pg.Pool
  readonly #secrets: Secrets
  /** 用管理者的身分打開，到期時重測才不會少算；連不上時丟出錯誤。 */
  readonly #manager: (database: string) => Promise<At>
  readonly #notify: Notify | null
  constructor(db: pg.Pool, secret: string, manager: (database: string) => Promise<At>, notify: Notify | null = null) {
    this.#db = db
    this.#secrets = new Secrets(secret, 'tabloom measure checks')
    this.#manager = manager
    this.#notify = notify
  }

  // ---- 看 ----

  async #all(database: string, db: Db = this.#db) { return (await db.query<Row>(`${MEASURE} where m.database_id = $1 and m.gone_at is null order by lower(m.name)`, [database])).rows }

  #can(at: At, m: Row): MeasureItem['can'] {
    if (at.cat.meta.frozen || at.access === 'view') return 'none'
    return at.manager || (m.owner !== null && m.owner_id === at.user) ? 'change' : 'ask'
  }
  /** 這次用到的重要的表與誰能同意。用到重要的表時要有人按同意，不會自己換新；只用到一般的表，照三個工作天。 */
  #gates = async (database: string) => (await readGates(this.#db, database)).filter((g) => g.approvers.length)
  #helpers = (gates: GateRow[], ...recipes: (Recipe | null)[]) => { const used = new Set(recipes.flatMap((r) => (r ? piecesIn(r).flatMap(tablesOf) : []))); return gates.filter((g) => used.has(g.table)) }
  #needs = (gates: GateRow[], m: Row, c: ChangeRow): Change['needs'] => (c.auto && !this.#helpers(gates, m.recipe, c.recipe).length ? 'auto' : 'yes')
  #decides = (at: At, gates: GateRow[], m: Row, c: ChangeRow) => !at.cat.meta.frozen && (this.#can(at, m) === 'change' || this.#helpers(gates, m.recipe, c.recipe).some((g) => g.approvers.some((a) => a.user === at.user)))
  #sees = (at: At, recipe: Recipe) => canSee(at.cat, recipe)
  /** 能處理的人看得到已經算不出來的；別人和沒有這個算法一樣。 */
  #shown(at: At, m: Row) { return m.n > 0 && (this.#sees(at, m.recipe) || (this.#can(at, m) === 'change' && this.#lost(at, m.recipe))) }
  /** 用到的已經刪除，不是他看不到；管理者看得到全部，所以看不到就是不在了。 */
  #lost = (at: At, recipe: Recipe) => at.manager || piecesIn(recipe).some((p) => /已刪除[：）]/.test(JSON.stringify([p.table, fieldsIn(p), p.filters.map((f) => f.field)])))

  #item(at: At, gates: GateRow[], m: Row, waiting: ChangeRow | undefined, open: number): MeasureItem {
    const can = this.#can(at, m), broken = !this.#sees(at, m.recipe)
    return { ...content(m), id: m.id, name: m.name, n: m.n, text: broken ? '用到的表或欄位已經不在了，請重新選。' : recipeText(at.cat, m.recipe), by: m.by, at: m.at, owner: m.owner, can, waiting: !!waiting,
      helpers: [...new Set(this.#helpers(gates, m.recipe).flatMap((g) => g.approvers.map((a) => a.email)))],
      todo: (can === 'change' ? open + Number(broken) : 0) + Number(!!waiting && this.#sees(at, waiting.recipe) && this.#decides(at, gates, m, waiting)), ...(broken && { broken: true as const }) }
  }

  async list(at: At): Promise<{ measures: MeasureItem[]; words: Word[]; canAdd: boolean }> {
    await this.tidy(at.database)
    const gates = await this.#gates(at.database), all = await this.#all(at.database), ids = all.map((m) => m.id)
    const waiting = new Map((await this.#db.query<ChangeRow>(`${CHANGE} where c.measure_id = any($1) and c.state = 'waiting'`, [ids])).rows.map((c) => [c.measure, c]))
    const open = new Map((await this.#db.query<{ id: string; n: number }>(`select measure_id::text as id, count(*)::int as n from tabloom.measure_checks where measure_id = any($1) and state = 'open' group by 1`, [ids])).rows.map((r) => [r.id, r.n]))
    const measures = all.filter((m) => this.#shown(at, m)).map((m) => this.#item(at, gates, m, waiting.get(m.id), open.get(m.id) ?? 0))
    // AI 準備好的新算法，只有他自己看得到；確認後大家才看得到。
    for (const m of all) { const c = waiting.get(m.id); if (!m.n && c && c.user_id === at.user && this.#sees(at, c.recipe)) measures.push({ ...this.#item(at, gates, { ...m, ...content(c) }, c, 0), todo: 1 }) }
    // 能決定的人看到了，就算通知送到，從現在起算三個工作天。
    for (const m of all) { const c = waiting.get(m.id); if (c && c.auto && !c.told && c.user_id !== at.user && this.#shown(at, m) && this.#sees(at, c.recipe) && this.#decides(at, gates, m, c)) await this.#told(c) }
    return { measures, words: await this.words(at, measures), canAdd: !at.cat.meta.frozen && at.access !== 'view' }
  }

  async #told(c: Pick<ChangeRow, 'id' | 'zone'>) { await this.#db.query('update tabloom.measure_changes set told_at = now(), due = $2 where id = $1 and told_at is null', [c.id, dueAfter(new Date(), c.zone)]) }

  async words(at: At, measures: Pick<MeasureItem, 'id' | 'n'>[]): Promise<Word[]> {
    const { rows } = await this.#db.query<Word>('select word, measure_id::text as measure, filters, sure from tabloom.measure_words where database_id = $1 and user_id = $2 order by at', [at.database, at.user])
    return rows.filter((w) => measures.some((m) => m.id === w.measure && m.n)).map((w) => ({ ...w, filters: w.filters.map(({ field, op, value }) => ({ field, op, ...(value !== undefined && { value }) })) }))
  }

  async #one(at: At, id: string, db: Db = this.#db) {
    const { rows: [m] } = await db.query<Row>(`${MEASURE} where m.database_id = $1 and m.id::text = $2 and m.gone_at is null`, [at.database, id])
    if (!m) throw new UserError(UNKNOWN, 404)
    return m
  }
  /** 他看得到的那一個。 */
  async find(at: At, id: string) {
    const m = await this.#one(at, id)
    if (!this.#shown(at, m)) throw new UserError(UNKNOWN, 404)
    return m
  }
  async work(at: At, id: string, scope: Scope, clock: Clock) { return work(at.db, at.cat, (await this.find(at, id)).recipe, scope, clock) }

  async #waiting(measure: string, db: Db = this.#db) { return (await db.query<ChangeRow>(`${CHANGE} where c.measure_id = $1 and c.state = 'waiting'`, [measure])).rows[0] }

  async detail(at: At, id: string, clock: Clock): Promise<MeasureDetail> {
    await this.tidy(at.database)
    const gates = await this.#gates(at.database), m = await this.#one(at, id), c = await this.#waiting(id)
    const draft = !m.n && !!c && c.user_id === at.user && this.#sees(at, c.recipe)
    if (!draft && !this.#shown(at, m)) throw new UserError(UNKNOWN, 404)
    const { rows: versions } = await this.#db.query<Version & { recipe: Recipe }>(`select v.n, v.recipe, v.unit, v.note, v.also, u.email as by, v.ai, v.why, ${json('v.at')} as at from tabloom.measure_versions v left join tabloom.users u on u.id = v.user_id where v.measure_id = $1 order by n desc`, [id])
    const { rows: [last] } = await this.#db.query<{ state: 'refused' | 'stale'; said: string; at: string }>(`select state, said, ${json('decided_at')} as at from tabloom.measure_changes where measure_id = $1 and user_id = $2 and state <> 'waiting' order by id desc limit 1`, [id, at.user])
    const shown = draft ? { ...m, ...content(c) } : m, item = this.#item(at, gates, shown, c, 0)
    const partial = item.broken ? true : !!(await work(at.db, at.cat, shown.recipe, {}, clock)).partial
    const checks = await this.#checks(id), mine = item.can === 'change'
    // 看到的不是全部的人，題目可能寫著他看不到的名稱，答案也會說出看不到的有多少。
    const listed = checks.filter((k) => k.user_id === at.user || (!partial && (mine || k.state === 'kept')))
    return { ...item, todo: item.todo + (mine ? checks.filter((k) => k.state === 'open').length : 0),
      versions: versions.filter((v) => this.#sees(at, v.recipe)).map((v) => ({ ...v, text: recipeText(at.cat, v.recipe) })),
      change: c && this.#sees(at, c.recipe) ? { ...content(c), id: c.id, base: c.base, text: recipeText(at.cat, c.recipe), by: c.by, ai: c.ai, why: c.why, at: c.at, needs: this.#needs(gates, m, c), due: c.due, held: c.held, mine: c.user_id === at.user, decide: this.#decides(at, gates, m, c) } satisfies Change : null,
      ...(c && !this.#sees(at, c.recipe) && { unseen: true as const }), last: last && ['refused', 'stale'].includes(last.state) ? last : null,
      checks: listed.map(({ user_id: _, ...k }) => k), partial }
  }

  // ---- 改 ----

  /** 名稱與別的叫法不能和別的算法相同，不然同一句話會問到不同的數字。 */
  async #free(db: Db, at: At, names: string[], except?: string) {
    for (const m of await this.#all(at.database, db)) {
      const taken = m.id === except ? undefined : names.find((n) => [m.name, ...m.also ?? []].some((x) => sameName(x, n)))
      if (taken !== undefined) throw new UserError(m.n && this.#sees(at, m.recipe) ? `「${taken}」已經是「${m.name}」的名稱或叫法，請換一個，或直接用那一個。` : `「${taken}」不能用，請換一個名稱。`, 409)
    }
  }
  #ready(at: At, input: Content) {
    if (at.cat.meta.frozen) throw new UserError('這個資料庫已經停用，只能看、不能改。', 403)
    if (at.access === 'view') throw new UserError('你只能看，不能改算法。數字不對時，請按「這個數字不對」告訴負責人。', 403)
    const next = tidy(at.cat, input)
    if (!this.#sees(at, next.recipe)) throw new UserError('算法用到的表或欄位不存在，或沒有開放給你看。', 404)
    checkRecipe(at.cat, next.recipe)
    return next
  }
  async #version(db: Db, id: string, n: number, c: Content, { user, ai = false, why }: { user: string | null; ai?: boolean; why: string }) {
    await db.query('insert into tabloom.measure_versions (measure_id, n, recipe, unit, note, also, user_id, ai, why) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)', [id, n, JSON.stringify(c.recipe), c.unit, c.note, c.also, user, ai, why])
  }
  async #propose(db: Db, id: string, base: number, c: Content, { user, ai, why, zone, auto }: { user: string; ai: boolean; why: string; zone: string; auto: boolean }) {
    const { rowCount } = await db.query(`insert into tabloom.measure_changes (measure_id, base, recipe, unit, note, also, user_id, ai, why, zone, auto) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) on conflict (measure_id) where state = 'waiting' do nothing`,
      [id, base, JSON.stringify(c.recipe), c.unit, c.note, c.also, user, ai, why, zone, auto])
    if (!rowCount) throw new UserError('已經有一個修改在等負責人決定，決定之後才能再提。', 409)
  }

  /** 新的算法。建立的人負責；AI 建的先等他本人確認。 */
  async add(at: At, rawName: string, input: Content, { ai = false, why = '', zone = 'UTC' } = {}) {
    const name = nameOf(rawName), next = this.#ready(at, input)
    return transaction(this.#db, async (tx) => {
      await tx.query('select from tabloom.databases where id = $1 for update', [at.database])
      await this.#free(tx, at, [name, ...next.also])
      if ((await tx.query('select from tabloom.measures where database_id = $1 and gone_at is null', [at.database])).rowCount! >= MAX) throw new UserError(`一個資料庫最多 ${MAX} 個算法。`, 409)
      const { rows: [m] } = await tx.query<{ id: string }>('insert into tabloom.measures (database_id, name, owner_id) values ($1, $2, $3) returning id::text', [at.database, name, at.user])
      if (ai) await this.#propose(tx, m!.id, 0, next, { user: at.user, ai, why, zone, auto: false })
      else await this.#version(tx, m!.id, 1, next, { user: at.user, why })
      return m!.id
    })
  }

  /** 提出來之前，先看改得對不對；這裡不留下任何東西。 */
  async changing(at: At, id: string, input: Content): Promise<Content> {
    const next = this.#ready(at, input)
    if (isDeepStrictEqual(content(await this.find(at, id)), next)) throw new UserError('和現在的算法一樣，沒有要改的。')
    return next
  }
  /** 改成新的一版，或提出來等負責人。AI 替負責人提的，由他自己按一下。 */
  async change(at: At, id: string, base: number, input: Content, { why, zone, ai = false }: { why: string; zone: string; ai?: boolean }) {
    const next = this.#ready(at, input)
    const done = await transaction(this.#db, async (tx) => {
      await tx.query('select from tabloom.databases where id = $1 for update', [at.database])
      const m = await this.#one(at, id, tx)
      if (!this.#shown(at, m)) throw new UserError(UNKNOWN, 404)
      if (m.n !== base) throw new UserError(BUSY, 409)
      if (isDeepStrictEqual(content(m), next)) throw new UserError('和現在的算法一樣，沒有要改的。')
      await this.#free(tx, at, next.also, id)
      const direct = this.#can(at, m) === 'change'
      if (direct && !ai) {
        await this.#version(tx, id, m.n + 1, next, { user: at.user, why })
        await tx.query(`update tabloom.measure_changes set state = 'stale', decided_at = now(), decided_by = $2 where measure_id = $1 and state = 'waiting'`, [id, at.user])
        return { m, state: 'saved' as const }
      }
      await this.#propose(tx, id, m.n, next, { user: at.user, ai, why, zone, auto: !direct })
      return { m, state: 'asked' as const, direct }
    })
    if (done.state === 'asked' && !done.direct) {
      const c = (await this.#waiting(id))!, gates = this.#helpers(await this.#gates(at.database), done.m.recipe, c.recipe)
      // 寄信要等幾秒，畫面不必等。
      void this.#tell(at.database, done.m, gates, at.user, `有人想改「${done.m.name}」的算法`, why ? [why] : []).then((sent) => (sent ? this.#told(c) : undefined)).catch((e: Error) => console.error(`沒有記下通知送到了：${e.message}`))
    }
    return { state: done.state }
  }

  /** 同意或反對。提出的人自己也能收回。 */
  async decide(at: At, id: string, change: string, ok: boolean, said: string) {
    const gates = await this.#gates(at.database), c = await transaction(this.#db, async (tx) => {
      await tx.query('select from tabloom.databases where id = $1 for update', [at.database])
      const m = await this.#one(at, id, tx), c = await this.#waiting(id, tx), mine = !!c && c.user_id === at.user
      if (!c || c.id !== change || !this.#sees(at, c.recipe) || (m.n ? !this.#shown(at, m) : !mine)) throw new UserError('這個修改已經有人決定了，或不在了。', 409)
      const able = this.#decides(at, gates, m, c)
      if (!able && !(mine && !ok)) throw new UserError('只有負責人與資料庫的管理者可以決定。', 403)
      if (ok) {
        if (at.cat.meta.frozen) throw new UserError('這個資料庫已經停用，只能看、不能改。', 403)
        if (c.base !== m.n) throw new UserError(BUSY, 409)
        checkRecipe(at.cat, c.recipe)
        await this.#free(tx, at, [...(m.n ? [] : [m.name]), ...c.also], id)
        await this.#version(tx, id, m.n + 1, c, { user: c.user_id, ai: c.ai, why: c.why })
      } else if (!m.n) { await tx.query('delete from tabloom.measures where id = $1', [id]); return null }
      await tx.query('update tabloom.measure_changes set state = $2, said = $3, decided_by = $4, decided_at = now() where id = $1', [c.id, ok ? 'taken' : mine ? 'withdrawn' : 'refused', said.trim(), at.user])
      return { ...c, name: m.name, measure: { id, recipe: m.n ? m.recipe : c.recipe } }
    })
    if (c?.user_id && c.user_id !== at.user) void this.#notify?.(at.database, [c.user_id], c.measure, ok ? `「${c.name}」換成你提的算法了` : `「${c.name}」沒有照你提的改`, said.trim() ? [said.trim()] : []).catch((e: Error) => console.error(`沒有送出算法的通知：${e.message}`))
  }

  /** 換負責人或名稱。 */
  async manage(at: At, id: string, { name, owner }: { name?: string; owner?: string }) {
    await transaction(this.#db, async (tx) => {
      await tx.query('select from tabloom.databases where id = $1 for update', [at.database])
      const m = await this.#one(at, id, tx)
      if (!this.#shown(at, m)) throw new UserError(UNKNOWN, 404)
      if (this.#can(at, m) !== 'change') throw new UserError('只有負責人與資料庫的管理者可以改。', 403)
      if (name !== undefined) { const next = nameOf(name); await this.#free(tx, at, [next], id); await tx.query('update tabloom.measures set name = $2 where id = $1', [id, next]) }
      if (owner !== undefined) {
        const { rows: [u] } = await tx.query<{ id: string; able: string | null }>(`select u.id::text, ${ABLE('u.id')} as able from tabloom.users u, tabloom.measures m where u.email = lower($1) and m.id = $2`, [owner.trim(), id])
        if (!u?.able) throw new UserError('這位同事不在這個資料庫，或只能看。請先在「邀請同事、設定權限」讓他可以改。')
        await tx.query('update tabloom.measures set owner_id = $2 where id = $1', [id, u.id])
      }
    })
  }

  async remove(at: At, id: string, undo = false) {
    await transaction(this.#db, async (tx) => {
      await tx.query('select from tabloom.databases where id = $1 for update', [at.database])
      if (undo) {
        const { rows: [m] } = await tx.query<Row>(`${MEASURE} where m.database_id = $1 and m.id::text = $2 and m.gone_at is not null`, [at.database, id])
        if (!m || this.#can(at, m) !== 'change' || !this.#shown(at, m)) throw new UserError(UNKNOWN, 404)
        await this.#free(tx, at, [m.name, ...m.also], id)
        await tx.query('update tabloom.measures set gone_at = null where id = $1', [id])
        return
      }
      const m = await this.#one(at, id, tx)
      if (!this.#shown(at, m)) throw new UserError(UNKNOWN, 404)
      if (this.#can(at, m) !== 'change') throw new UserError('只有負責人與資料庫的管理者可以刪除。', 403)
      await tx.query('update tabloom.measures set gone_at = now() where id = $1', [id])
    })
  }

  // ---- 個人的說法 ----

  async say(at: At, { word: raw, measure, filters, was }: { word: string; measure: string; filters: Condition[]; was?: string }, clock: Clock, ai = false) {
    const word = nameOf(raw, '說法'), m = await this.find(at, measure)
    const shared = (await this.#all(at.database)).find((x) => [x.name, ...x.also ?? []].some((n) => sameName(n, word)))
    if (shared) throw new UserError(shared.n && this.#sees(at, shared.recipe) ? `「${word}」大家都用來說「${shared.name}」，請換一個說法。` : `「${word}」不能用，請換一個說法。`, 409)
    // 先算一次，條件用不上的現在就說。
    if (filters.length) await work(at.db, at.cat, m.recipe, { filters }, clock)
    const table = m.recipe.first.table, kept = filters.map(({ field, op, value }) => { const of = linkedTable(at.cat, table, field); return { field, op, ...(value !== undefined && { value }), ...(of && { of }) } })
    await transaction(this.#db, async (tx) => {
      const { rows } = await tx.query<{ word: string }>('select word from tabloom.measure_words where database_id = $1 and user_id = $2 for update', [at.database, at.user])
      const old = rows.filter((w) => sameName(w.word, word) || w.word === was).map((w) => w.word)
      if (ai && old.length) throw new UserError(`本人已經有「${word}」這個說法，要改請他在 tabloom 改。`, 409)
      if (rows.length - old.length >= WORDS) throw new UserError(`最多 ${WORDS} 個說法，請先刪掉不用的。`, 409)
      if (old.length) await tx.query('delete from tabloom.measure_words where database_id = $1 and user_id = $2 and word = any($3)', [at.database, at.user, old])
      await tx.query('insert into tabloom.measure_words (database_id, user_id, word, measure_id, filters, sure) values ($1, $2, $3, $4, $5, $6)', [at.database, at.user, word, measure, JSON.stringify(kept), !ai])
    })
  }
  async forget(at: At, word: string) { await this.#db.query('delete from tabloom.measure_words where database_id = $1 and user_id = $2 and word = $3', [at.database, at.user, word]) }

  // ---- 不對的與題目 ----

  async #checks(measure: string, db: Db = this.#db): Promise<(Check & { user_id: string | null })[]> {
    const { rows } = await db.query<Omit<Check, 'note' | 'expected'> & { user_id: string | null; payload: Buffer }>(`select c.id::text, c.scope, c.payload, c.state, c.user_id::text, u.email as by, c.ai, ${json('c.at')} as at from tabloom.measure_checks c left join tabloom.users u on u.id = c.user_id where c.measure_id = $1 order by c.id`, [measure])
    return rows.map(({ payload, ...r }) => ({ ...r, ...JSON.parse(this.#secrets.decrypt(payload, measure)) as Pick<Check, 'note' | 'expected'> }))
  }
  #seal = (measure: string, expected: string | null, note: string) => this.#secrets.encrypt(JSON.stringify({ expected, note }), measure)

  /** 說不對之前，先看寫得對不對；這裡不留下任何東西。 */
  async doubted(at: At, id: string, scope: Scope, expected: string | null, note: string, clock: Clock) {
    const m = await this.find(at, id), now = await work(at.db, at.cat, m.recipe, { ...scope, by: undefined }, clock)
    if (expected === null && !note.trim()) throw new UserError('請寫應該是多少，或哪裡不對。')
    return { m, now }
  }
  /** 有人說不對。看得到全部、又能決定的人自己寫答案時，直接變成題目。 */
  async doubt(at: At, id: string, scope: Scope, expected: string | null, note: string, clock: Clock, ai = false) {
    const { m, now } = await this.doubted(at, id, scope, expected, note, clock)
    const kept = !ai && expected !== null && !now.partial && this.#can(at, m) === 'change'
    const { rowCount } = await this.#db.query(`insert into tabloom.measure_checks (measure_id, scope, payload, state, user_id, ai) select $1, $2, $3, $4, $5, $6 where (select count(*) from tabloom.measure_checks where measure_id = $1) < ${CHECKS}`,
      [id, JSON.stringify(scope), this.#seal(id, expected, [note.trim(), now.partial ? '（他只看得到一部分資料）' : ''].filter(Boolean).join(' ')), kept ? 'kept' : 'open', at.user, ai])
    if (!rowCount) throw new UserError(`一個算法最多記 ${CHECKS} 題，請負責人先整理。`, 409)
    if (!kept) void this.#tell(at.database, m, [], at.user, `有人說「${m.name}」算得不對`, [])
    return { kept }
  }
  async #mayKeep(at: At, id: string, clock: Clock) {
    const m = await this.find(at, id)
    if (this.#can(at, m) !== 'change') throw new UserError('只有負責人與資料庫的管理者可以處理。', 403)
    return { m, partial: !this.#sees(at, m.recipe) || !!(await work(at.db, at.cat, m.recipe, {}, clock)).partial }
  }
  /** 確認正確答案，之後改算法都用它重測。 */
  async keep(at: At, id: string, check: string, expected: string, clock: Clock) {
    if ((await this.#mayKeep(at, id, clock)).partial) throw new UserError('你看得到的不是全部的資料，所以不能決定正確答案。請資料庫的管理者處理。', 403)
    const old = (await this.#checks(id)).find((c) => c.id === check)
    if (!old) throw new UserError('這一題已經不在了。', 404)
    await this.#db.query(`update tabloom.measure_checks set state = 'kept', payload = $2 where id = $1`, [check, this.#seal(id, expected, old.note)])
  }
  async drop(at: At, id: string, check: string) {
    const m = await this.find(at, id), all = this.#can(at, m) === 'change'
    const { rowCount } = await this.#db.query(`delete from tabloom.measure_checks where id::text = $1 and measure_id = $2 and ($3 or (user_id = $4 and state = 'open'))`, [check, id, all, at.user])
    if (!rowCount) throw new UserError('這一題已經不在了，或不是你提的。', 404)
  }

  /** 同一組題目，現在的和改了以後的各算一次。算不出來的算錯。 */
  async #test(at: At, id: string, now: Recipe, next: Recipe, clock: Clock): Promise<Tested[]> {
    const tests: Tested[] = []
    for (const c of await this.#checks(id)) {
      if (c.state !== 'kept' || c.expected === null) continue
      const one = async (r: Recipe) => (await work(at.db, at.cat, r, { ...c.scope, by: undefined }, clock).catch((e: unknown) => { if (e instanceof UserError) return { value: null }; throw e })).value
      const a = await one(now), b = await one(next)
      tests.push({ id: c.id, scope: c.scope, expected: c.expected, now: a, next: b, wasRight: sameNumber(a, c.expected), right: sameNumber(b, c.expected) })
    }
    return tests
  }
  async compare(at: At, id: string, scope: Scope, clock: Clock, draft?: Recipe): Promise<Compared> {
    const m = await this.#one(at, id), c = await this.#waiting(id), recipe = draft ?? c?.recipe
    if ((m.n ? !this.#shown(at, m) : c?.user_id !== at.user) || !recipe || !this.#sees(at, recipe)) throw new UserError(UNKNOWN, 404)
    const old = m.n && this.#sees(at, m.recipe) ? m.recipe : null
    const now = old && await work(at.db, at.cat, old, scope, clock).catch((e: unknown) => { if (e instanceof UserError) return null; throw e })
    const next = await work(at.db, at.cat, recipe, scope, clock)
    // 題目的答案是全部的資料算出來的；只看得到一部分的人不能看，比起來也沒有意義。
    const tests = old && !now?.partial && !next.partial ? await this.#test(at, id, old, recipe, clock) : []
    return { now, next, tests, worse: tests.filter((t) => t.wasRight && !t.right).length }
  }

  // ---- 到期 ----

  /** 三個工作天到了：原本對的題目都還對，就換新；不然留給負責人決定。 */
  async tidy(database?: string) {
    const { rows } = await this.#db.query<{ id: string; measure: string; database: string }>(`select c.id::text, c.measure_id::text as measure, m.database_id::text as database from tabloom.measure_changes c join tabloom.measures m on m.id = c.measure_id join tabloom.databases d on d.id = m.database_id
      where c.state = 'waiting' and c.held is null and c.due <= now() and m.gone_at is null and d.state = 'active' and ($1::bigint is null or m.database_id = $1) order by c.id`, [database ?? null])
    for (const r of rows) await this.#take(r).catch((e: Error) => console.error(`到期的算法沒有換成：${e.message}`))
  }
  async #take({ id, measure, database }: { id: string; measure: string; database: string }) {
    const gates = await this.#gates(database), at = await this.#manager(database)
    const done = await transaction(this.#db, async (tx) => {
      await tx.query('select from tabloom.databases where id = $1 for update', [database])
      const c = await this.#waiting(measure, tx), m = await this.#one(at, measure, tx)
      if (!c || c.id !== id || c.held || this.#needs(gates, m, c) === 'yes') return null
      if (c.base !== m.n) { await tx.query(`update tabloom.measure_changes set state = 'stale', decided_at = now() where id = $1`, [id]); return null }
      const clock: Clock = { today: new Intl.DateTimeFormat('sv', { timeZone: c.zone }).format(), timeZone: c.zone }
      let held: Held | null = null
      try {
        checkRecipe(at.cat, c.recipe)
        await this.#free(tx, at, c.also, measure)
        await work(at.db, at.cat, c.recipe, {}, clock)
        if (this.#sees(at, m.recipe) && (await this.#test(at, measure, m.recipe, c.recipe, clock)).some((t) => t.wasRight && !t.right)) held = 'worse'
      } catch (e) { if (!(e instanceof UserError)) throw e; held = 'broken' }
      if (held) await tx.query('update tabloom.measure_changes set held = $2 where id = $1', [id, held])
      else {
        await this.#version(tx, measure, m.n + 1, c, { user: c.user_id, ai: c.ai, why: c.why })
        await tx.query(`update tabloom.measure_changes set state = 'taken', decided_at = now() where id = $1`, [id])
      }
      return { m, held, by: c.user_id }
    })
    if (done) void this.#tell(database, done.m, [], null, done.held ? `「${done.m.name}」的修改沒有自動換新，請你決定` : `「${done.m.name}」換成新的算法了`, [done.held === 'worse' ? '原本算對的題目，改了以後會變錯。' : done.held ? '改了以後算不出來。' : '三個工作天沒有人反對。需要的話可以改回來。'], done.by)
  }

  /** 告訴負責人、用到的重要的表的負責人與代理人；都不在時告訴資料庫的管理者。回傳送到了沒有。 */
  async #tell(database: string, m: Pick<Row, 'id' | 'name' | 'owner_id' | 'owner' | 'recipe'>, gates: GateRow[], except: string | null, title: string, lines: string[], also: string | null = null) {
    if (!this.#notify) return false
    const { rows: [d] } = await this.#db.query<{ owner: string }>('select owner_id::text as owner from tabloom.databases where id = $1', [database])
    const people = [...new Set([...(m.owner && m.owner_id ? [m.owner_id] : [d!.owner]), ...gates.flatMap((g) => g.approvers.map((a) => a.user)), ...(also ? [also] : [])])].filter((u) => u !== except)
    return people.length > 0 && await this.#notify(database, people, m, title, lines).catch((e: Error) => { console.error(`沒有送出算法的通知：${e.message}`); return 0 }) > 0
  }
}
