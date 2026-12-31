import { createHmac } from 'node:crypto'
import { STEPS } from '../../shared/care/readers.ts'
import { GAINS, has, isOut, SETS, SKINS, TRIED, visited, worth, type Feats, type Gain, type Sprout, type Worn } from '../../shared/learn/sprout.ts'
import { transaction, type Db } from '../db.ts'
import type pg from 'pg'
import { UserError } from '../errors.ts'

/** 人做不到這麼快；同一次貼上或匯入很多筆，只算一次。 */
const QUICK = 1500
/** 連續這麼多次的間隔幾乎一樣長，就是程式照時間在送。 */
const EVEN = 6, SAME = 0.03
/** 最近這麼多天整理過的人，有人看時算他的。 */
const KEPT = 30
/** 第一次用的功能不分哪一天，都記在這一天。 */
const ONCE = '2000-01-01', ONLY_ONCE: Gain[] = ['try', 'tour', 'share']

/** 看間隔像不像人在操作。times 是之前每一次的時間（毫秒），由早到晚。 */
export function byHand(times: number[], now: number) {
  const last = times.at(-1)
  if (last === undefined) return true
  if (now - last < QUICK) return false
  const all = [...times, now].slice(-EVEN - 1)
  if (all.length <= EVEN) return true
  const gaps = all.slice(1).map((t, i) => t - all[i]!), mean = gaps.reduce((a, b) => a + b, 0) / gaps.length
  return gaps.some((g) => Math.abs(g - mean) > mean * SAME)
}

/**
 * 每個人的絨絨獸。只記哪一天、哪一種、幾次；為了同一筆不重複算，當天另外留著打散過的代號，隔兩天就清掉。
 * 只有畫面上的操作會進來：用金鑰、其他程式、自動化改的都不算。
 */
export class Sprouts {
  readonly #db: pg.Pool
  readonly #secret: string
  readonly #zones = new Map<string, string>()
  readonly #times = new Map<string, number[]>()
  /** 今天看過哪幾張表，免得每換一個畫面就重算一次。 */
  #looked = { day: '', seen: new Set<string>() }
  #busy = new Set<Promise<unknown>>()
  constructor(db: pg.Pool, secret: string) { this.#db = db; this.#secret = secret }

  /** 記著他在哪個時區，一天才從他的半夜開始。 */
  here(user: string, zone: string) {
    if (this.#zones.get(user) === zone) return
    try { new Intl.DateTimeFormat('en', { timeZone: zone }); this.#zones.set(user, zone) } catch { /* 不認得就照原本的 */ }
  }
  #day(user: string) { return new Intl.DateTimeFormat('en-CA', { timeZone: this.#zones.get(user) ?? 'UTC' }).format(new Date()) }

  /** 沒記到只是少了幾點陽光，不能影響正在做的事。 */
  #later(run: () => Promise<unknown>) {
    const p: Promise<unknown> = run().catch((e: Error) => console.error(`沒有記到陽光：${e.message}`)).finally(() => { this.#busy.delete(p) })
    this.#busy.add(p)
  }
  async settled() { while (this.#busy.size) await Promise.all(this.#busy) }

  #paced(user: string, kind: Gain) {
    const key = `${kind} ${user}`, now = Date.now(), times = this.#times.get(key) ?? []
    this.#times.set(key, [...times, now].slice(-EVEN))
    return byHand(times, now)
  }

  /** 上限與重複由資料庫一次判斷，同時送很多個也不會多算。 */
  async #add(user: string, kind: Gain, key: string, day = this.#day(user)) {
    const kept = ONLY_ONCE.includes(kind) ? key : createHmac('sha256', this.#secret).update(JSON.stringify([user, day, kind, key])).digest('base64url').slice(0, 16)
    const { rowCount } = await this.#db.query(
      `insert into tabloom.sunshine as s (user_id, day, kind, n, keys)
       select $1, $2, $3, 1, array[$4] where not exists (select from tabloom.sprouts where user_id = $1 and off)
       on conflict (user_id, day, kind) do update set n = s.n + 1, keys = s.keys || excluded.keys where s.n < $5 and not s.keys && excluded.keys`,
      [user, day, kind, kept, GAINS[kind].most])
    return !!rowCount
  }

  /** 他在畫面上改好了資料。what 是哪一筆；一次改很多筆時是哪張表。 */
  cared(user: string, what: string) { if (this.#paced(user, 'care')) this.#later(() => this.#add(user, 'care', what)) }
  /** 他送出的修改有人同意了；看過的人就是證明，不必再看快慢。 */
  approved(user: string, what: string) { this.#later(() => this.#add(user, 'care', what)) }
  helped(user: string, report: string) { this.#later(() => this.#add(user, 'help', report)) }
  tried(user: string, event: string) { if (TRIED.includes(event)) this.#later(() => this.#add(user, 'try', event, ONCE)) }

  toured(user: string, chapter: string) { this.#later(() => this.#add(user, 'tour', chapter, ONCE)) }

  /** 他打開了一張表：自己算查過資料，最近整理這張表的每一位也算有人用。 */
  looked(user: string, database: string, oid: number) {
    const day = this.#day(user), key = `${day} ${user} ${database} ${oid}`
    if (this.#looked.day !== day) this.#looked = { day, seen: new Set() }
    if (this.#looked.seen.has(key) || !this.#paced(user, 'look')) return
    this.#looked.seen.add(key)
    this.#later(async () => {
      await this.#add(user, 'look', `${database}:${oid}`)
      const { rows } = await this.#db.query<{ id: string }>(
        `select distinct user_id::text as id from tabloom.history
          where database_id = $1 and table_oid = $2 and via is null and action in ('insert', 'update', 'delete', 'import') and user_id <> $3 and at > now() - make_interval(days => $4) limit 50`,
        [database, oid, user, KEPT])
      // 第一次開始用的那天已經算分享，不再算一次有人看。
      const by = await this.#shared(user, database)
      if (by) this.#looked.seen.add(`${day} ${user} ${by}`)
      for (const { id } of rows) if (!this.#looked.seen.has(`${day} ${user} ${id}`)) await this.#add(id, 'used', user)
    })
  }

  /**
   * 誰把他加進來的，等他真的打開表格才算。每位同事一輩子算一次，和加進幾個資料庫、給多大的權限無關，
   * 所以把資料開給更多人、開得更大都不會多拿。跟著群組進來的不算；依據是權限紀錄，不另外記。
   */
  async #shared(user: string, database: string) {
    const { rows: [by] } = await this.#db.query<{ id: string }>(
      `select u.id::text as id from tabloom.access_events e join tabloom.users u on u.email = e.by_email
        where e.what = 'get' and e.database_id = $1 and e.user_id = $2 and e.why is null and u.id <> $2 order by e.id desc limit 1`, [database, user])
    return by && await this.#add(by.id, 'share', createHmac('sha256', this.#secret).update(JSON.stringify([by.id, 'share', user])).digest('base64url').slice(0, 16), ONCE) ? by.id : null
  }

  async #read(db: Db, user: string): Promise<Sprout> {
    const today = this.#day(user), { full = 0 } = GAINS.used
    // over 是有人看超過 full 位的部分，那些每位只有 1 點。
    const { rows } = await db.query<{ kind: Gain; n: number; over: number; today: number; days: number; weeks: number; best: number }>(
      `select kind, sum(n)::int as n, sum(greatest(n - $3, 0))::int as over, coalesce(sum(n) filter (where day = $2), 0)::int as today, count(*)::int as days, count(distinct date_trunc('week', day))::int as weeks, max(n)::int as best
         from tabloom.sunshine where user_id = $1 group by kind`, [user, today, full])
    const { rows: [saved] } = await db.query<{ off: boolean; owned: string[]; spent: number; worn: Worn }>('select off, owned, spent, worn from tabloom.sprouts where user_id = $1', [user])
    // 有來的日子；上次來那天到現在，一天最多幾位看過。
    const { rows: [came] } = await db.query<{ days: number; now: boolean; seen: number | null }>(
      `with days as (select distinct day from tabloom.sunshine where user_id = $1 and kind in ('care', 'look') and day <> '${ONCE}')
       select count(*)::int as days, coalesce(bool_or(day = $2), false) as now,
         (select max(n)::int from tabloom.sunshine where user_id = $1 and kind = 'used' and day >= (select max(day) from days where day < $2)) as seen from days`, [user, today])
    const { days: visits, now, seen } = came!
    const of = (kind: Gain) => rows.find((r) => r.kind === kind)
    const gained = rows.reduce((all, r) => all + worth(r.kind, r.today), 0) + (now ? visited(visits) - visited(visits - 1) : 0)
    const feats: Feats = { tours: of('tour')?.n ?? 0, tries: of('try')?.n ?? 0, weeks: of('care')?.weeks ?? 0, days: of('care')?.days ?? 0, best: of('used')?.best ?? 0, helps: of('help')?.n ?? 0, shares: of('share')?.n ?? 0 }
    const total = rows.reduce((all, r) => all + (r.kind === 'used' ? (r.n - r.over) * GAINS.used.each + r.over : r.n * GAINS[r.kind].each), 0) + visited(visits)
    return { off: saved?.off ?? false, total, left: total - (saved?.spent ?? 0), today: gained, visits, seen: seen === null ? null : STEPS.findLast((k) => k <= seen) ?? 0, owned: saved?.owned ?? [], worn: saved?.worn ?? {}, feats }
  }

  async read(user: string) { await this.settled(); return this.#read(this.#db, user) }

  /** 鎖住這個人再算，同時按兩次也不會換到付不起的。 */
  async #change(user: string, run: (tx: pg.PoolClient, now: Sprout) => Promise<void>) {
    await this.settled()
    return transaction(this.#db, async (tx) => {
      await tx.query('insert into tabloom.sprouts (user_id) values ($1) on conflict do nothing', [user])
      await tx.query('select from tabloom.sprouts where user_id = $1 for update', [user])
      await run(tx, await this.#read(tx, user))
      return this.#read(tx, user)
    })
  }

  /** 換到就直接戴上。 */
  buy(user: string, id: string) {
    const skin = SKINS.find((s) => s.id === id)
    if (!skin) throw new UserError('沒有這個造型。', 404)
    if (!isOut(skin, this.#day(user))) throw new UserError(`「${skin.name}」還沒推出。`)
    if (skin.quest) throw new UserError(`「${skin.name}」要完成任務才會得到，不能用陽光換。`)
    if (skin.prize) throw new UserError(`「${skin.name}」要集滿「${SETS[skin.prize]}」才會得到，不能用陽光換。`)
    return this.#change(user, async (tx, now) => {
      if (now.owned.includes(id)) throw new UserError(`你已經有「${skin.name}」了。`, 409)
      if (now.left < skin.price) throw new UserError(`還差 ${skin.price - now.left} 點陽光才能換「${skin.name}」。`)
      await tx.query('update tabloom.sprouts set owned = owned || $2::text, spent = spent + $3, worn = $4 where user_id = $1', [user, id, skin.price, { ...now.worn, [skin.slot]: id }])
    })
  }

  wear(user: string, worn: Worn) {
    return this.#change(user, async (tx, now) => {
      for (const [slot, id] of Object.entries(worn)) {
        const skin = SKINS.find((s) => s.id === id && s.slot === slot)
        if (!skin || !has(now, skin)) throw new UserError('還沒有這個造型。')
      }
      await tx.query('update tabloom.sprouts set worn = $2 where user_id = $1', [user, worn])
    })
  }

  hide(user: string, off: boolean) { return this.#change(user, async (tx) => { await tx.query('update tabloom.sprouts set off = $2 where user_id = $1', [user, off]) }) }

  async purge() { await this.#db.query(`update tabloom.sunshine set keys = '{}' where day < current_date - 2 and day <> '${ONCE}' and keys <> '{}'`) }
}
