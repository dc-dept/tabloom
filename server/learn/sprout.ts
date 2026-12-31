import { createHmac } from 'node:crypto'
import { STEPS } from '../../shared/care/readers.ts'
import { fit, FURNITURE, ME, ROOM_FROM, ROOMS, sizeOf, type Furniture, type Spots } from '../../shared/learn/room.ts'
import { GAINS, has, IDEA, isOut, SETS, SKINS, THANKS, TRIED, VISIT, visited, worth, type Feats, type Gain, type Month, type Reason, type Sprout, type ThanksPage, type Worn } from '../../shared/learn/sprout.ts'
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
    // 只算一次的沒有日期，記在帳目裡，收支才知道是哪個月。
    if (rowCount && day === ONCE) await this.#note(this.#db, user, kind, GAINS[kind].each)
    return !!rowCount
  }

  async #note(db: Db, user: string, kind: string, n: number, what: string | null = null, other: string | null = null) {
    await db.query('insert into tabloom.sunshine_ledger (user_id, day, kind, n, what, other_id) values ($1, $2, $3, $4, $5, $6)', [user, this.#day(user), kind, n, what, other])
  }

  /** 他在畫面上改好了資料。what 是哪一筆；一次改很多筆時是哪張表。 */
  cared(user: string, what: string) { if (this.#paced(user, 'care')) this.#later(() => this.#add(user, 'care', what)) }
  /** 他送出的修改有人同意了；看過的人就是證明，不必再看快慢。 */
  approved(user: string, what: string) { this.#later(() => this.#add(user, 'care', what)) }
  helped(user: string, report: string) { this.#later(() => this.#add(user, 'help', report)) }
  tried(user: string, event: string) { if (TRIED.includes(event)) this.#later(() => this.#add(user, 'try', event, ONCE)) }

  /** 他們提的做好了：每人得到陽光與限定造型。item 是哪一件，同一件同一人只給一次，重複呼叫沒關係；絨絨獸收起來的人也先記著。 */
  async wished(users: string[], item: string) {
    for (const user of new Set(users)) await this.#db.query(`insert into tabloom.sunshine_ledger (user_id, day, kind, n, what) values ($1, $2, 'idea', $3, $4) on conflict (user_id, what) where kind in ('idea', 'team') do nothing`, [user, this.#day(user), IDEA, item])
  }
  /** 團隊任務完成了：一起完成的每一位都記一次，造型看完成幾個（feats.teams），不給陽光，也不記誰做了幾筆。同一個任務不會重複記。 */
  async teamed(users: string[], mission: string) {
    for (const user of new Set(users)) await this.#db.query(`insert into tabloom.sunshine_ledger (user_id, day, kind, n, what) values ($1, $2, 'team', 0, $3) on conflict (user_id, what) where kind in ('idea', 'team') do nothing`, [user, this.#day(user), mission])
  }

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
    const { rows: [saved] } = await db.query<{ off: boolean; owned: string[]; spent: number; worn: Worn; room: Spots }>('select off, owned, spent, worn, room from tabloom.sprouts where user_id = $1', [user])
    // 有來的日子；上次來那天到現在，一天最多幾位看過。
    const { rows: [came] } = await db.query<{ days: number; now: boolean; seen: number | null; got: number; ideas: number; teams: number; thanked: number }>(
      `with days as (select distinct day from tabloom.sunshine where user_id = $1 and kind in ('care', 'look') and day <> '${ONCE}')
       select count(*)::int as days, coalesce(bool_or(day = $2), false) as now,
         (select max(n)::int from tabloom.sunshine where user_id = $1 and kind = 'used' and day >= (select max(day) from days where day < $2)) as seen,
         (select coalesce(sum(n), 0)::int from tabloom.sunshine_ledger where user_id = $1 and kind = 'thanked') as got,
         (select count(*)::int from tabloom.sunshine_ledger where user_id = $1 and kind = 'idea') as ideas,
         (select count(*)::int from tabloom.sunshine_ledger where user_id = $1 and kind = 'team') as teams,
         (select count(*)::int from tabloom.sunshine_ledger where user_id = $1 and kind = 'thanked' and day >= coalesce((select max(day) from days where day < $2), '2000-01-01')) as thanked from days`, [user, today])
    const { days: visits, now, seen, got, ideas, teams, thanked } = came!
    const of = (kind: Gain) => rows.find((r) => r.kind === kind)
    const gained = rows.reduce((all, r) => all + worth(r.kind, r.today), 0) + (now ? visited(visits) - visited(visits - 1) : 0)
    const feats: Feats = { tours: of('tour')?.n ?? 0, tries: of('try')?.n ?? 0, weeks: of('care')?.weeks ?? 0, days: of('care')?.days ?? 0, best: of('used')?.best ?? 0, helps: of('help')?.n ?? 0, shares: of('share')?.n ?? 0, ideas, teams }
    const total = rows.reduce((all, r) => all + (r.kind === 'used' ? (r.n - r.over) * GAINS.used.each + r.over : r.n * GAINS[r.kind].each), 0) + visited(visits) + ideas * IDEA
    return { off: saved?.off ?? false, total, left: total + got - (saved?.spent ?? 0), today: gained, visits, thanked, seen: seen === null ? null : STEPS.findLast((k) => k <= seen) ?? 0, owned: saved?.owned ?? [], worn: saved?.worn ?? {}, feats, room: saved?.room ?? {} }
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
      await this.#note(tx, user, 'skin', -skin.price, id)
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

  /** 換一件家具，換到就擺在房間裡；room-size 是把房間換大一號。 */
  furnish(user: string, id: string) {
    const item = FURNITURE.find((f) => f.id === id), bigger = id === 'room-size'
    if (!item && !bigger) throw new UserError('沒有這件家具。', 404)
    if (this.#day(user) < (item?.since ?? ROOM_FROM)) throw new UserError(`「${item?.name ?? '小房間'}」還沒推出。`)
    return this.#change(user, async (tx, now) => {
      const size = sizeOf(now.owned), next = ROOMS[size + 1]
      if (bigger && !next) throw new UserError('房間已經最大了。', 409)
      if (item && now.owned.includes(id)) throw new UserError(`你已經有「${item.name}」了。`, 409)
      const price = item?.price ?? next!.price, got = item ? id : `room-size-${size + 1}`
      if (now.left < price) throw new UserError(`還差 ${price - now.left} 點陽光。`)
      const room = item ? { ...now.room, [id]: fit(item, item.at, ROOMS[size]!.w) } : now.room
      await tx.query('update tabloom.sprouts set owned = owned || $2::text, spent = spent + $3, room = $4 where user_id = $1', [user, got, price, room])
      await this.#note(tx, user, 'room', -price, got)
    })
  }

  /** 重新擺：沒送來的就是收起來；超出房間的拉回來。 */
  arrange(user: string, spots: Spots) {
    return this.#change(user, async (tx, now) => {
      const width = ROOMS[sizeOf(now.owned)]!.w
      const room = Object.fromEntries(Object.entries(spots).map(([id, at]) => {
        const item: Pick<Furniture, 'w' | 'h' | 'wall'> | undefined = id === ME.id ? ME : now.owned.includes(id) ? FURNITURE.find((f) => f.id === id) : undefined
        if (!item) throw new UserError('還沒有這件家具。')
        return [id, fit(item, at, width)]
      }))
      await tx.query('update tabloom.sprouts set room = $2 where user_id = $1', [user, room])
    })
  }

  /** 可以謝的人：在同一個資料庫裡用得到的同事。只看得到部分資料的人，只列資料庫的負責人，不讓他多知道還有誰。 */
  async #friends(db: Db, user: string) {
    return (await db.query<{ id: string; email: string }>(
      `with mine as (
         select d.id, d.owner_id, d.owner_id <> $1 and exists (select from tabloom.limits l where l.database_id = d.id and l.user_id = $1) as part
           from tabloom.databases d where d.owner_id = $1 or exists (select from tabloom.members m where m.database_id = d.id and m.user_id = $1 and m.access is not null and (m.until is null or m.until > now())
             and not exists (select from tabloom.blocked b where b.database_id = d.id and b.user_id = $1)))
       select u.id::text, u.email from tabloom.users u where u.active and u.id <> $1 and exists (select from mine where owner_id = u.id
         or not part and exists (select from tabloom.members m where m.database_id = mine.id and m.user_id = u.id and m.access is not null and (m.until is null or m.until > now())
           and not exists (select from tabloom.blocked b where b.database_id = mine.id and b.user_id = u.id))) order by u.email`, [user])).rows
  }
  /** 這個月謝過誰。 */
  async #thanked(db: Db, user: string) {
    return (await db.query<{ id: string | null }>(`select other_id::text as id from tabloom.sunshine_ledger where user_id = $1 and kind = 'thanks' and day >= date_trunc('month', $2::date)`, [user, this.#day(user)])).rows.map((r) => r.id)
  }
  async thanks(user: string): Promise<ThanksPage> {
    const [people, gave, { rows: got }] = [await this.#friends(this.#db, user), await this.#thanked(this.#db, user), await this.#db.query<ThanksPage['got'][number]>(
      `select u.email as by, l.day::text, l.what as why from tabloom.sunshine_ledger l left join tabloom.users u on u.id = l.other_id where l.user_id = $1 and l.kind = 'thanked' order by l.id desc limit 20`, [user])]
    return { people: people.map((p) => ({ ...p, once: gave.includes(p.id) })), times: Math.max(THANKS.month - gave.length, 0), got }
  }
  /** 次數、同一位與餘額都在鎖住之後才看，連按兩次也只送一次。對方把絨絨獸收起來時照樣記著，送的人看不出來。 */
  thank(user: string, to: string, why: Reason) {
    return this.#change(user, async (tx, now) => {
      const gave = await this.#thanked(tx, user)
      if (!(await this.#friends(tx, user)).some((p) => p.id === to)) throw new UserError('找不到這位同事，可能已經沒有一起用的資料庫。', 404)
      if (gave.includes(to)) throw new UserError('這個月已經謝過他了，下個月再謝。', 409)
      if (gave.length >= THANKS.month) throw new UserError(`這個月已經謝了 ${THANKS.month} 次，下個月再謝。`)
      const { rows: [mine] } = await tx.query<{ spent: number }>('select spent from tabloom.sprouts where user_id = $1', [user])
      if (now.total - mine!.spent < THANKS.each) throw new UserError('自己得到的陽光不夠，同事送的不能再送出去。')
      await tx.query('update tabloom.sprouts set spent = spent + $2 where user_id = $1', [user, THANKS.each])
      await this.#note(tx, user, 'thanks', -THANKS.each, why, to)
      await this.#note(tx, to, 'thanked', THANKS.each, why, user)
    })
  }

  /** 最近六個月的收支。從現在的餘額往回推，所以沒有日期的舊帳都算在更早以前。 */
  async months(user: string): Promise<Month[]> {
    const { left } = await this.read(user), [year, month] = this.#day(user).split('-').map(Number)
    const { rows } = await this.#db.query<{ month: string; kind: string; n: number }>(
      `select to_char(day, 'YYYY-MM') as month, kind, sum(case when kind = 'used' then least(n, $2) * $3 + greatest(n - $2, 0) else n end)::int as n from tabloom.sunshine where user_id = $1 and day <> '${ONCE}' group by 1, 2
       union all select to_char(day, 'YYYY-MM'), 'came', count(distinct day)::int from tabloom.sunshine where user_id = $1 and kind in ('care', 'look') and day <> '${ONCE}' group by 1
       union all select to_char(day, 'YYYY-MM'), kind, sum(n)::int from tabloom.sunshine_ledger where user_id = $1 group by 1, 2`, [user, GAINS.used.full, GAINS.used.each])
    const list = Array.from({ length: 6 }, (_, i) => new Date(Date.UTC(year!, month! - 6 + i, 1)).toISOString().slice(0, 7))
    let end = left
    return list.toReversed().map((m) => {
      const of = (kind: string) => rows.find((r) => r.month === m && r.kind === kind)?.n ?? 0
      const before = rows.filter((r) => r.kind === 'came' && r.month < m).reduce((all, r) => all + r.n, 0), came = of('came'), weeks = (days: number) => Math.floor(days / VISIT.days)
      const gains = { used: of('used'), care: of('care') * GAINS.care.each, first: came * VISIT.first, week: (weeks(before + came) - weeks(before)) * VISIT.more, look: of('look') * GAINS.look.each, share: of('share'), help: of('help') * GAINS.help.each, tour: of('tour'), try: of('try'), idea: of('idea'), thanked: of('thanked') }
      const spent = { skin: -of('skin'), room: -of('room'), thanks: -of('thanks') }, sum = (x: object) => Object.values(x).reduce((a: number, b: number) => a + b, 0), now = end
      end -= sum(gains) - sum(spent)
      return { month: m, gains, spent, end: now }
    }).toReversed()
  }

  hide(user: string, off: boolean) { return this.#change(user, async (tx) => { await tx.query('update tabloom.sprouts set off = $2 where user_id = $1', [user, off]) }) }

  async purge() { await this.#db.query(`update tabloom.sunshine set keys = '{}' where day < current_date - 2 and day <> '${ONCE}' and keys <> '{}'`) }
}
