import { dutiesOf } from '../care/handoff.ts'
import { createHash, randomBytes } from 'node:crypto'
import type pg from 'pg'
import type { AccessEvent, OrgNews, Preview, Reach, RegroupInput, RegroupPreview, RegroupStart, RosterInput, RosterPreview, Shift } from '../../shared/account/org.ts'
import type { Auth } from './auth.ts'
import { BEST, OVERDUE, type Databases } from '../database/databases.ts'
import { transaction, type Db } from '../db.ts'
import { isPgError, UserError } from '../errors.ts'
import { TEAM } from '../access/gates.ts'
import { EVERYONE } from '../../shared/account/groups.ts'
import { because } from '../access/trail.ts'

// 組織異動：登入系統帶來的部門、貼上的名單、部門合併與拆分。
// 原則：一次動到很多人的，先停下來或先預覽，由系統管理員確認才套用；不確定的時候偏向不給。

/** 一次只有一件在改誰屬於哪個群組，預覽和套用之間才比得出有沒有變。 */
const ORG = 7_140_233
const lock = (tx: Db) => tx.query('select pg_advisory_xact_lock($1)', [ORG])

/** 登入時最近一天已經有這麼多人一樣，再來就先停下來。 */
const LOSE = { people: 3, part: 0.1 }, GAIN = { people: 5, part: 0.5 }
/** 部門調整後，照調整前的名單再算幾天；和多久沒登入就不算相同。 */
const PASSING = `now() + interval '14 days'`

/** 離開部門的人：個別開給他的權限要請負責人確認；部門調整時留給原本的人的也不再算他。 */
export async function flagMoved(db: Db, users: string[], why: 'moved' | 'back' = 'moved') {
  if (!users.length) return
  await db.query(`update tabloom.members m set asked_at = now(), asked_why = $2, asked_mail = null from tabloom.databases d
    where d.id = m.database_id and d.owner_id <> m.user_id and m.share_id is null and m.asked_at is null and m.user_id = any($1)`, [users, why])
  if (why === 'moved') await db.query('delete from tabloom.group_members m using tabloom.groups g where g.id = m.group_id and g.leftover_at is not null and m.user_id = any($1)', [users])
}

/** 離開的部門又都回來了（例如登入系統修好），就不必再問。查不到離開的紀錄（還原過備份）時不知道有沒有回來，照樣問。 */
export async function unflag(db: Db, users: string[] | null = null) {
  await db.query(`update tabloom.members m set asked_at = null, asked_why = null, asked_mail = null
    where m.asked_why = 'moved' and ($1::bigint[] is null or m.user_id = any($1))
      and exists (select from tabloom.access_events e where e.user_id = m.user_id and e.what = 'leave' and e.at >= m.asked_at) and not exists (
      select from tabloom.access_events e where e.user_id = m.user_id and e.what = 'leave' and e.at >= m.asked_at
        and not exists (select from tabloom.group_people p where p.group_id = e.group_id and p.user_id = m.user_id))`, [users])
}

/** 最近一天，有幾個人也少了（或多了）這個部門，現在還是這樣。第一次登入的不算，大家剛開始用時本來就會一直增加。 */
async function recently(tx: Db, claim: string, change: 'lose' | 'gain', user: string) {
  const { rows: [r] } = await tx.query<{ done: number; held: number; size: number }>(
    `select (select count(distinct e.user_id)::int from tabloom.access_events e join tabloom.users u on u.id = e.user_id
              where e.what = $2 and e.about ->> 'claim' = $1 and not coalesce((e.about ->> 'first')::boolean, false) and e.at > now() - interval '1 day' and e.user_id <> $3
                and ($1 = any(u.company_groups)) = ($2 = 'join')) as done,
            (select count(*)::int from tabloom.users u where u.id <> $3 and u.active and u.company_held is not null and ($1 = any(u.company_groups)) = ($2 = 'leave') and ($1 = any(u.company_held)) = ($2 = 'join')) as held,
            (select count(*)::int from tabloom.users u where u.active and $1 = any(u.company_groups) and u.company_at > now() - interval '14 days') as size`, [claim, change === 'lose' ? 'leave' : 'join', user])
  return r!
}

/** 登入時帶來的部門。平常直接套用；一下子很多人都一樣時，多半是登入系統出了問題，先照舊，等系統管理員確認。 */
export async function arrive(pool: pg.Pool, user: string, given: string[]) {
  await transaction(pool, async (tx) => { await lock(tx); await arriveIn(tx, user, given) })
}

async function arriveIn(tx: Db, user: string, given: string[]) {
  const { rows: [u] } = await tx.query<{ was: string[]; first: boolean; fresh: boolean }>(
    `select company_groups as was, company_at is null as first, coalesce(company_at > now() - interval '14 days', false) as fresh from tabloom.users where id = $1 for update`, [user])
  const { rows: linked } = await tx.query<{ claim: string; passing: boolean; ok: string[] }>(
    `select g.claim, exists (select from tabloom.group_members m where m.group_id = g.id and m.user_id = $1 and m.until > now()) as passing,
            array(select change from tabloom.claim_ok o where o.claim = g.claim and o.until > now()) as ok from tabloom.groups g where g.claim is not null`, [user])
  const { was, first, fresh } = u!
  const keep = new Set<string>(), skip = new Set<string>()
  // 太久沒登入的人，以前的部門早就不算了，沒有東西要照舊。
  if (fresh) {
    for (const g of linked.filter((l) => was.includes(l.claim) && !given.includes(l.claim) && !l.ok.includes('lose'))) {
      const { done, held, size } = await recently(tx, g.claim, 'lose', user)
      if (held || (done + 1 >= LOSE.people && done + 1 > LOSE.part * (size + done))) keep.add(g.claim)
    }
    // 整份都是空的：不管原本在哪個部門，合起來算。
    if (!given.length && was.length && linked.some((l) => was.includes(l.claim))) {
      const { rows: [r] } = await tx.query<{ n: number }>(
        `select (select count(distinct e.user_id)::int from tabloom.access_events e join tabloom.users u on u.id = e.user_id where e.what = 'company' and e.at > now() - interval '1 day' and e.user_id <> $1 and u.company_groups = '{}' and jsonb_array_length(e.about -> 'left') > 0)
              + (select count(*)::int from tabloom.users where company_held = '{}' and active and id <> $1) as n`, [user])
      if (r!.n + 1 >= LOSE.people) for (const l of linked) if (was.includes(l.claim) && !l.ok.includes('lose')) keep.add(l.claim)
    }
  }
  if (!first) for (const g of linked.filter((l) => given.includes(l.claim) && !was.includes(l.claim) && !l.passing && !l.ok.includes('gain'))) {
    const { done, held, size } = await recently(tx, g.claim, 'gain', user)
    if (held || (done + 1 >= GAIN.people && done + 1 > GAIN.part * (size - done))) skip.add(g.claim)
  }
  const next = [...given.filter((c) => !skip.has(c)), ...keep], waiting = keep.size + skip.size > 0
  // 照舊的部分不延長：沒有人處理的話，和太久沒登入一樣，14 天後就不算。
  await tx.query(`update tabloom.users set company_groups = $2, company_at = case when $3 then company_at else now() end,
      company_held = case when $4 then $5::text[] end, held_at = case when $4 then coalesce(held_at, now()) end where id = $1`, [user, next, keep.size > 0, waiting, given])
  let left = linked.some((l) => was.includes(l.claim) && !next.includes(l.claim))
  if (!waiting) {
    // 登入系統已經換成新的部門，過渡期的名單就不用了；還是給舊名稱的繼續算到期限。
    const { rows: ended } = await tx.query<{ out: boolean }>(
      `delete from tabloom.group_members m where m.user_id = $1 and m.until is not null and case when m.was is null then $3 else not m.was = any($2) end
       returning not exists (select from tabloom.groups g where g.id = m.group_id and g.claim = any($2)) as out`, [user, given, linked.some((l) => given.includes(l.claim))])
    left ||= ended.some((e) => e.out)
  }
  if (left) await flagMoved(tx, [user])
  await unflag(tx, [user])
}

/** 另外給他看的草稿也算看得到的範圍；表格的名稱不會是空的，所以不會和限制撞在一起。 */
const draftsFor = (db: string, who: string) => `jsonb_build_object('', (select coalesce(jsonb_agg(t.table_name order by t.table_name), '[]') from tabloom.drafts t where t.database_id = ${db} and ${who} = any(t.guests)))`

/** 每個人現在能用哪些資料庫。和真正連線時同一套規則：個別的優先，其次是能做最多的群組。 */
export interface Had { user: string; email: string; id: string; database: string; access: Reach; limits: Record<string, unknown> }
export async function reach(tx: Db): Promise<Map<string, Had>> {
  const { rows } = await tx.query<Had>(`with ${BEST}, personal as (
      select m.database_id, m.user_id, case when d.owner_id = m.user_id then 'owner' else coalesce(m.access, 'own') end as access,
             coalesce((select jsonb_object_agg(l.table_name, l.config) from tabloom.limits l where l.database_id = m.database_id and l.user_id = m.user_id), '{}') || ${draftsFor('m.database_id', 'm.user_id::text')} as limits
        from tabloom.members m join tabloom.databases d on d.id = m.database_id
       where m.share_id is null and (d.owner_id = m.user_id or ((m.until is null or m.until > now()) and (m.asked_at is null or m.asked_at > ${OVERDUE})))),
    everyone as (select * from personal union all
      select b.database_id, b.user_id, s.access, s.limits || ${draftsFor('s.database_id', "'group:' || s.id")} from best b join tabloom.shares s on s.id = b.share_id where not exists (select from personal p where p.database_id = b.database_id and p.user_id = b.user_id))
    select u.id::text as user, u.email, d.id::text as id, d.name as database, e.access, e.limits from everyone e join tabloom.users u on u.id = e.user_id join tabloom.databases d on d.id = e.database_id where u.active`, [null, null, null])
  return new Map(rows.map((r) => [`${r.user}/${r.id}`, r]))
}

const RANK: Record<Reach, number> = { view: 0, edit: 1, own: 2, owner: 3 }
/** jsonb 的順序固定，所以比文字就好。 */
const same = (a: Had, b: Had) => JSON.stringify(a.limits) === JSON.stringify(b.limits)
function compare(before: Map<string, Had>, after: Map<string, Had>): Shift[] {
  const shifts: Shift[] = []
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(key), b = after.get(key), { email, database } = (a ?? b)!
    const kind = !a ? 'gain' : !b ? 'lose' : !same(a, b) ? 'range' : RANK[b.access] > RANK[a.access] ? 'more' : RANK[b.access] < RANK[a.access] ? 'less' : null
    if (kind) shifts.push({ email, database, kind, from: a?.access ?? null, to: b?.access ?? null })
  }
  const order = ['gain', 'more', 'range', 'less', 'lose']
  return shifts.toSorted((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || (a.database < b.database ? -1 : a.database > b.database ? 1 : a.email < b.email ? -1 : 1))
}

const seenOf = (...what: unknown[]) => createHash('sha256').update(JSON.stringify(what)).digest('hex').slice(0, 32)
const CHANGED = '你看過之後又有變動，所以還沒有套用。請重新看一次再確認。'
/** 預覽就是真的做一遍再還原，所以看到的和套用後的一定相同。 */
class Undo extends Error {}
async function rehearse<T>(pool: pg.Pool, run: (tx: pg.PoolClient) => Promise<T>): Promise<T> {
  let result!: T
  await transaction(pool, async (tx) => { result = await run(tx); throw new Undo() }).catch((e) => { if (!(e instanceof Undo)) throw e })
  return result
}

export class Org {
  readonly #db: pg.Pool
  readonly #databases: Databases
  readonly #auth: Auth
  constructor(db: pg.Pool, databases: Databases, auth: Auth) { this.#db = db; this.#databases = databases; this.#auth = auth }

  // ---- 登入系統帶來的變動 ----

  async news(source: { reads: string | null; fields: string[] }): Promise<OrgNews> {
    const { rows: held } = await this.#db.query<OrgNews['held'][number]>(
      `with w as (select u.id, u.email, u.company_groups as has, u.company_held as given, u.held_at, u.company_at from tabloom.users u where u.company_held is not null and u.active),
            x as (select w.*, g.name, g.claim, case when g.claim = any(w.has) then 'lose' else 'gain' end as change from w join tabloom.groups g on (g.claim = any(w.has)) <> (g.claim = any(w.given)))
       select claim, change, name as "group", array_agg(email order by email) as people, to_json(min(held_at)) #>> '{}' as since,
              case when change = 'lose' then to_json(max(company_at) + interval '14 days') #>> '{}' end as until,
              (select count(distinct e.user_id)::int from tabloom.access_events e join tabloom.users u on u.id = e.user_id where e.what = case when change = 'lose' then 'leave' else 'join' end
                 and e.about ->> 'claim' = x.claim and e.at > min(x.held_at) - interval '1 day' and (x.claim = any(u.company_groups)) = (change = 'gain')) as done
         from x group by claim, change, name order by change desc, name`)
    const { rows: renamed } = await this.#db.query<OrgNews['renamed'][number]>(
      `with moved as (
          select e.user_id, l as was, j as is from tabloom.access_events e, jsonb_array_elements_text(e.about -> 'left') l, jsonb_array_elements_text(e.about -> 'joined') j where e.what = 'company' and e.at > now() - interval '30 days'
          union select u.id, l, j from tabloom.users u, unnest(u.company_groups) l, unnest(u.company_held) j where not l = any(u.company_held)
            and (not j = any(u.company_groups) or exists (select from tabloom.access_events e where e.user_id = u.id and e.what = 'company' and e.at > now() - interval '30 days' and e.about -> 'joined' ? j)))
       select distinct on (g.id) g.id::text as "group", g.name, m.was as from, m.is as to, count(distinct m.user_id)::int as people
         from moved m join tabloom.groups g on g.claim = m.was join tabloom.users u on u.id = m.user_id and u.active and m.is = any(coalesce(u.company_held, u.company_groups))
        where not exists (select from tabloom.groups o where o.claim = m.is) group by g.id, g.name, m.was, m.is having count(distinct m.user_id) >= 2 order by g.id, count(distinct m.user_id) desc, m.is`)
    const { rows: [r] } = await this.#db.query<{ latest: string | null }>(`select to_json(max(company_at)) #>> '{}' as latest from tabloom.users where company_groups <> '{}'`)
    return { held, renamed, source: { ...source, latest: r!.latest } }
  }

  /** 確認這個部門的變動是對的，照新的套用；之後兩週同樣的變動不再停下來。 */
  async accept(claim: string, change: 'lose' | 'gain') {
    await because('source', async () => {
      await transaction(this.#db, async (tx) => {
        await lock(tx)
        await tx.query(`insert into tabloom.claim_ok values ($1, $2, ${PASSING}) on conflict (claim, change) do update set until = excluded.until`, [claim, change])
        await this.#again(tx)
      })
      await this.#databases.sync({})
    })
  }

  /** 還在等的人，照現在的規則重新判斷一次。 */
  async #again(tx: Db) {
    const { rows } = await tx.query<{ id: string; given: string[] }>('select id::text, company_held as given from tabloom.users where company_held is not null order by id')
    for (const r of rows) await arriveIn(tx, r.id, r.given)
  }

  /** 部門在登入系統改了名稱：群組改認新的名稱，還沒重新登入的人照舊兩週。 */
  async follow(group: string, claim: string) {
    await because('source', async () => {
      await transaction(this.#db, async (tx) => {
        await lock(tx)
        const { rows: [g] } = await tx.query<{ claim: string | null }>('select claim from tabloom.groups where id = $1 for update', [group])
        if (!g) throw new UserError('找不到這個群組，可能已經刪除。', 404)
        if (g.claim === null) throw new UserError('這個群組的成員是自己加的，不跟著公司帳號。', 409)
        if (g.claim === EVERYONE || claim === EVERYONE) throw new UserError('「全公司」不跟著哪一個部門，不能這樣換。', 409)
        if ((await tx.query('select from tabloom.groups where claim = $1 and id <> $2', [claim, group])).rowCount) throw new UserError('這個部門已經有另一個群組在用了。要合在一起的話，請用「部門合併或拆分」。', 409)
        if (g.claim === claim) return
        await this.#snapshot(tx, group, [group], null, true)
        await tx.query('update tabloom.groups set claim = $2 where id = $1', [group, claim])
        await this.#again(tx)
        await unflag(tx)
      })
      await this.#databases.sync({})
    })
  }

  /** 把這幾個群組現在的人記進 to；passing 時只算到過渡期結束。only 是只要其中這些人。 */
  async #snapshot(tx: Db, to: string, from: string[], only: string[] | null, passing: boolean) {
    await tx.query(
      `insert into tabloom.group_members as t (group_id, user_id, until, was)
       select $1, p.user_id, case when $4 then ${PASSING} end, case when $4 then max(g.claim) end from tabloom.group_people p join tabloom.groups g on g.id = p.group_id
        where p.group_id = any($2) and ($3::bigint[] is null or p.user_id = any($3)) group by p.user_id
       on conflict (group_id, user_id) do update set until = excluded.until, was = excluded.was`, [to, from, only, passing])
  }

  // ---- 貼上名單 ----

  async rosterPreview(input: RosterInput, me: string) { return rehearse(this.#db, (tx) => this.#roster(tx, input, me)) }

  async roster(input: RosterInput, me: string, seen: string, sure: boolean): Promise<{ shifts: number }> {
    const done = await because('roster', async () => {
      const plan = await transaction(this.#db, async (tx) => {
        const plan = await this.#roster(tx, input, me)
        if (plan.seen !== seen) throw new UserError(CHANGED, 409)
        if (plan.alarms.length && !sure) throw new UserError('這份名單有不對勁的地方，請先確認名單是完整的。', 409)
        return plan
      })
      await this.#databases.sync({})
      return plan
    })
    return { shifts: done.shifts.length }
  }

  async #roster(tx: pg.PoolClient, { rows, create }: RosterInput, me: string): Promise<RosterPreview> {
    await lock(tx)
    const given = new Map<string, { groups: Set<string>; gone: boolean }>()
    for (const r of rows) {
      const email = r.email.trim().toLowerCase(), now = given.get(email) ?? { groups: new Set<string>(), gone: false }
      if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw new UserError(`「${r.email}」不是正確的 email。`)
      for (const g of r.groups) if (g.trim()) now.groups.add(g.trim())
      now.gone ||= r.gone
      given.set(email, now)
    }
    // 部門那一欄寫代號也可以，當成那個群組的名稱。
    const { rows: codes } = await tx.query<{ code: string; name: string }>('select lower(code) as code, name from tabloom.groups where code is not null')
    if (codes.length) {
      const taken = new Set((await tx.query<{ name: string }>('select name from tabloom.groups')).rows.map((g) => g.name)), byCode = new Map(codes.map((c) => [c.code, c.name]))
      for (const g of given.values()) g.groups = new Set([...g.groups].map((n) => (taken.has(n) ? n : byCode.get(n.normalize('NFKC').toLowerCase()) ?? n)))
    }
    // 空的名單不是「大家都離開了」。
    if (![...given.values()].some((g) => g.groups.size || g.gone)) throw new UserError('這份名單沒有任何部門，所以沒有動到任何人。請確認貼上的內容有 email 與部門兩欄。')
    const before = await reach(tx)
    const named = [...new Set([...given.values()].flatMap((g) => (g.gone ? [] : [...g.groups])))]
    for (const name of create) if (named.includes(name.trim())) await tx.query('insert into tabloom.groups (name) values ($1) on conflict (name) do nothing', [name.trim()])
    const { rows: all } = await tx.query<{ id: string; name: string; claim: string | null; leftover: boolean }>('select id::text, name, claim, leftover_at is not null as leftover from tabloom.groups order by name')
    const mine = all.filter((g) => g.claim === null && !g.leftover)
    const { rows: users } = await tx.query<{ id: string; email: string; active: boolean; admin: boolean }>('select id::text, email, active, admin from tabloom.users')
    const byEmail = new Map(users.map((u) => [u.email, u]))
    const gone = [...given].filter(([, g]) => g.gone).flatMap(([email]) => { const u = byEmail.get(email); return u?.active ? [u] : [] })
    const stop = gone.filter((u) => !u.admin && u.id !== me), spared = gone.filter((u) => !stop.includes(u))
    const wanted = new Map(mine.map((g) => [g.id, new Set([...given].filter(([, x]) => !x.gone && x.groups.has(g.name)).map(([email]) => email))]))
    const touched = mine.filter((g) => named.includes(g.name))
    const added = [...new Set(touched.flatMap((g) => [...wanted.get(g.id)!]))].filter((e) => !byEmail.has(e)).toSorted()
    if (added.length) for (const u of await this.#auth.register(tx, added)) byEmail.set(u.email, { ...u, active: true, admin: false })
    const groups: RosterPreview['groups'] = [], movedOut = new Set<string>()
    for (const g of touched) {
      const { rows: people } = await tx.query<{ id: string; email: string; active: boolean }>('select u.id::text, u.email, u.active from tabloom.group_members m join tabloom.users u on u.id = m.user_id where m.group_id = $1 order by u.email', [g.id])
      const want = wanted.get(g.id)!, join = [...want].filter((e) => !people.some((p) => p.email === e)).toSorted(), leave = people.filter((p) => !want.has(p.email))
      await tx.query('insert into tabloom.group_members (group_id, user_id) select $1, unnest($2::bigint[]) on conflict do nothing', [g.id, join.map((e) => byEmail.get(e)!.id)])
      await tx.query('delete from tabloom.group_members where group_id = $1 and user_id = any($2)', [g.id, leave.map((p) => p.id)])
      for (const p of leave) movedOut.add(p.id)
      if (join.length || leave.length) groups.push({ name: g.name, join, leave: leave.map((p) => p.email), size: people.filter((p) => p.active).length })
    }
    const joined = groups.flatMap((g) => g.join).filter((e, i, all) => all.indexOf(e) === i).toSorted()
    const { rows: stay } = await tx.query<RosterPreview['stay'][number]>(`select u.email, array_agg(g.name order by g.name) as groups from tabloom.group_members m join tabloom.users u on u.id = m.user_id join tabloom.groups g on g.id = m.group_id
      where u.email = any($1) and g.id = any($2::bigint[]) group by u.email order by u.email`, [joined, mine.filter((g) => !named.includes(g.name)).map((g) => g.id)])
    await this.#auth.stop(tx, stop.map((u) => u.id))
    await flagMoved(tx, [...movedOut].filter((id) => !stop.some((u) => u.id === id)))
    await unflag(tx)
    const shifts = compare(before, await reach(tx))
    const missing = users.filter((u) => u.active && !given.has(u.email)).map((u) => u.email).toSorted()
    const stopped = users.filter((u) => !u.active && given.has(u.email) && !given.get(u.email)!.gone).map((u) => u.email).toSorted()
    const active = users.filter((u) => u.active).length, leaving = groups.reduce((n, g) => n + g.leave.length, 0), total = groups.reduce((n, g) => n + g.size, 0)
    const alarms = [
      ...groups.filter((g) => g.leave.length >= 3 && g.leave.length > 0.3 * g.size).map((g) => `「${g.name}」${g.size} 人裡有 ${g.leave.length} 人會離開。`),
      ...groups.filter((g) => g.size > 0 && g.join.length >= 5 && g.join.length > g.size).map((g) => `「${g.name}」從 ${g.size} 人多了 ${g.join.length} 人。`),
      ...(leaving >= 5 && leaving > 0.2 * total ? [`合計有 ${leaving} 人次會離開原本的部門。`] : []),
      ...(active >= 6 && missing.length > active / 2 ? [`正在用的 ${active} 人裡，有 ${missing.length} 人不在名單上。名單可能只有一部分。`] : []),
      ...(stop.length >= 5 && stop.length > 0.1 * active ? [`一次要停用 ${stop.length} 個帳號。`] : []),
    ]
    const count = (name: string) => [...given.values()].filter((x) => !x.gone && x.groups.has(name)).length
    const known = new Set(all.filter((g) => !g.leftover).map((g) => g.name))
    return {
      seen: seenOf([...given].map(([e, g]) => [e, [...g.groups].toSorted(), g.gone]), groups, stop.map((u) => u.email), shifts, alarms), shifts, alarms, groups, added, missing, stopped,
      stop: stop.map((u) => u.email).toSorted(), duties: await dutiesOf(tx, stop.map((u) => u.id), me), stay, spared: spared.map((u) => u.email).toSorted(),
      unknown: named.filter((n) => !known.has(n)).toSorted().map((name) => ({ name, size: count(name) })),
      company: all.filter((g) => g.claim !== null && named.includes(g.name)).map((g) => g.name),
      untouched: mine.filter((g) => !named.includes(g.name)).map((g) => g.name),
    }
  }

  // ---- 部門合併、拆分 ----

  async regroupStart(from: string[]): Promise<RegroupStart> {
    const { rows: groups } = await this.#db.query<RegroupStart['groups'][number]>(
      `select g.id::text, g.name, g.claim, coalesce((select json_agg(json_build_object('id', u.id::text, 'email', u.email) order by u.email) from tabloom.group_people p join tabloom.users u on u.id = p.user_id where p.group_id = g.id and u.active), '[]') as people
         from tabloom.groups g where g.id = any($1) order by g.name`, [from])
    if (groups.length !== new Set(from).size) throw new UserError('有群組剛才刪除了，請重新選。', 409)
    const { rows: shares } = await this.#db.query<RegroupStart['shares'][number]>(
      `select s.id::text, s.group_id::text as group, d.name as database, d.id::text as "databaseId", s.access, s.limits <> '{}' as limited, o.email as owner, d.state <> 'active' as shut
         from tabloom.shares s join tabloom.databases d on d.id = s.database_id join tabloom.users o on o.id = d.owner_id where s.group_id = any($1) order by d.name, s.id`, [from])
    return { groups, shares }
  }

  #checkRegroup(input: RegroupInput, { shares, groups }: RegroupStart) {
    const names = input.to.map((t) => t.name.trim())
    if (names.some((n) => !n)) throw new UserError('請輸入新部門的名稱。')
    if (new Set(names).size < names.length) throw new UserError('新部門的名稱不能一樣。')
    const claims = input.to.flatMap((t) => t.claim ?? [])
    if (new Set(claims).size < claims.length) throw new UserError('兩個新部門不能跟著同一個公司部門。')
    if (claims.includes(EVERYONE) || groups.some((g) => g.claim === EVERYONE)) throw new UserError('「全公司」不是部門，不能合併或拆分。')
    if (shares.some((s) => input.shares.filter((x) => x.id === s.id).length !== 1) || input.shares.length !== shares.length) throw new UserError('分享的資料庫剛才有變，請重新看一次。', 409)
    const taken = new Set<string>()
    for (const { id, to, keep } of input.shares) {
      const s = shares.find((x) => x.id === id)!
      if (to.some((i) => !input.to[i]) || new Set(to).size < to.length) throw new UserError('選的新部門不正確。')
      if (!to.length && !keep) throw new UserError(`「${s.database}」要給哪一個部門，或先留給原本的人，請選一個。`)
      if (to.length && s.shut) throw new UserError(`「${s.database}」已經停用，只能先留給原本的人。`, 409)
      for (const i of to) {
        if (taken.has(`${s.databaseId}/${i}`)) throw new UserError(`「${s.database}」有兩個部門的權限，請選照哪一個的。`)
        taken.add(`${s.databaseId}/${i}`)
      }
    }
    const known = new Set(groups.flatMap((g) => g.people.map((p) => p.id)))
    if (input.to.some((t) => t.people?.some((p) => !known.has(p)))) throw new UserError('有人剛才離開了原本的部門，請重新看一次。', 409)
  }

  async regroupPreview(input: RegroupInput): Promise<RegroupPreview> {
    const start = await this.regroupStart(input.from)
    this.#checkRegroup(input, start)
    return rehearse(this.#db, async (tx) => {
      const made: string[] = []
      for (const _ of input.to) made.push(await this.#draft(tx))
      for (const c of this.#copies(input)) await tx.query(
        `insert into tabloom.shares (database_id, group_id, username, password_encrypted, access, limits) select database_id, $2, 'preview', '', access, limits from tabloom.shares where id = $1`, [c.share, made[c.to]])
      return this.#regroup(tx, input, start, made)
    })
  }

  /** 還沒有人的群組；整理好才換上名稱與成員，所以中間不會有人先看到。 */
  async #draft(tx: Db) { return (await tx.query<{ id: string }>('insert into tabloom.groups (name) values ($1) returning id::text', [`整理中 ${randomBytes(6).toString('hex')}`])).rows[0]!.id }

  /** 哪幾份分享要多做一份：原本的那一份給第一個新部門，或留給原本的人。 */
  #copies({ shares }: RegroupInput) { return shares.flatMap((s) => (s.keep ? s.to : s.to.slice(1)).map((to) => ({ share: s.id, to }))) }

  async regroup(input: RegroupInput, seen: string): Promise<{ shifts: number }> {
    const start = await this.regroupStart(input.from)
    this.#checkRegroup(input, start)
    return because('regroup', async () => {
      const made: string[] = []
      try {
        for (const _ of input.to) made.push(await this.#draft(this.#db))
        // 每個資料庫都先準備好；有一個連不上就整個不做，沒有人的權限會變。
        for (const c of this.#copies(input)) await this.#databases.copyShare(c.share, made[c.to]!)
        const plan = await transaction(this.#db, async (tx) => {
          const plan = await this.#regroup(tx, input, start, made)
          if (plan.seen !== seen) throw new UserError(CHANGED, 409)
          return plan
        })
        await this.#databases.sync({})
        await this.#databases.regate([...new Set(start.shares.map((s) => s.databaseId))])
        return { shifts: plan.shifts.length }
      } catch (e) {
        for (const id of made) {
          const { rows: [g] } = await this.#db.query<{ draft: boolean }>(`select name like '整理中 %' as draft from tabloom.groups where id = $1`, [id])
          if (g?.draft) { await this.#databases.endGroup(id); await this.#db.query('delete from tabloom.groups where id = $1', [id]) }
        }
        throw e
      }
    })
  }

  async #regroup(tx: Db, input: RegroupInput, start: RegroupStart, made: string[]): Promise<RegroupPreview> {
    await lock(tx)
    // 準備的這段時間，部門、成員與分享都可能變了。
    const { rows: now } = await tx.query<{ id: string; group: string }>('select id::text, group_id::text as group from tabloom.shares where group_id = any($1) order by id for update', [input.from])
    if (now.length !== start.shares.length || now.some((s) => !start.shares.some((x) => x.id === s.id && x.group === s.group))) throw new UserError(CHANGED, 409)
    const before = await reach(tx)
    const { rows: claims } = await tx.query<{ id: string; name: string; claim: string | null }>('select id::text, name, claim from tabloom.groups where id = any($1) order by id for update', [input.from])
    if (claims.length !== start.groups.length) throw new UserError(CHANGED, 409)
    for (const [i, t] of input.to.entries()) await this.#snapshot(tx, made[i]!, input.from, t.people, t.claim !== null)
    const kept = new Set(input.shares.filter((s) => s.keep).map((s) => start.shares.find((x) => x.id === s.id)!.group))
    const leftover: string[] = []
    for (const g of claims) {
      if (!kept.has(g.id)) continue
      await this.#snapshot(tx, g.id, [g.id], null, false)
      const { rows: [r] } = await tx.query<{ name: string }>(
        `update tabloom.groups set claim = null, leftover_at = now(), name = (select x from (select $2 || '（調整前）' as x, 0 as i union all select $2 || '（調整前 ' || n || '）', n from generate_series(2, 99) n) c
           where not exists (select from tabloom.groups o where o.name = c.x and o.id <> $1) order by i limit 1) where id = $1 returning name`, [g.id, g.name])
      leftover.push(r!.name)
    }
    for (const s of input.shares) {
      if (!s.keep) await tx.query('update tabloom.shares set group_id = $2 where id = $1', [s.id, made[s.to[0]!]])
    }
    // 請每個資料庫的負責人看過新的安排。
    await tx.query('update tabloom.shares set asked_at = now(), asked_mail = null where group_id = any($1)', [[...made, ...kept]])
    // 改之前要先問的群組：人到了新的部門，一樣要先問。
    for (const g of claims) await tx.query(
      `update tabloom.gates set config = jsonb_set(config, '{only}', (select jsonb_agg(distinct x) from (select x from jsonb_array_elements_text(config -> 'only') x where $3 or x <> $1 union select unnest($2::text[])) y(x)))
        where jsonb_typeof(config -> 'only') = 'array' and config -> 'only' ? $1`, [TEAM + g.id, made.map((id) => TEAM + id), kept.has(g.id)])
    const gone = claims.filter((g) => !kept.has(g.id)).map((g) => g.id)
    await tx.query('delete from tabloom.past_limits where who = any($1)', [gone.map((id) => TEAM + id)])
    await tx.query('delete from tabloom.groups where id = any($1)', [gone])
    for (const [i, t] of input.to.entries()) {
      await tx.query('update tabloom.groups set name = $2, claim = $3 where id = $1', [made[i], t.name.trim(), t.claim]).catch((e) => {
        throw isPgError(e) && e.code === '23505' ? new UserError(e.constraint === 'groups_claim_key' ? '這個公司部門已經有另一個群組在用了。' : `已經有叫「${t.name.trim()}」的群組，請換一個名稱，或把它一起選進來。`, 409) : e
      })
    }
    const shifts = compare(before, await reach(tx))
    const placed = new Set(input.to.flatMap((t) => t.people ?? start.groups.flatMap((g) => g.people.map((p) => p.id))))
    const unplaced = [...new Set(start.groups.flatMap((g) => g.people).filter((p) => !placed.has(p.id)).map((p) => p.email))]
    return { seen: seenOf(input, shifts, leftover, unplaced), shifts, alarms: [], unplaced, leftover }
  }

  // ---- 紀錄 ----

  /** db 是 null 時是整個平台：給系統管理員看，他不一定是成員，所以不說是哪一張表。 */
  async events(db: string | null, { person = null, before = null }: { person?: string | null; before?: string | null }): Promise<AccessEvent[]> {
    const { rows } = await this.#db.query<AccessEvent>(
      `select * from (select e.id::text, to_json(e.at) #>> '{}' as at, e.what, e.person, case when e.team like '整理中 %' then g.name else e.team end as team, e.place, e.about, e.by_email as by, e.why
         from tabloom.access_events e left join tabloom.groups g on g.id = e.group_id
        where ($1::bigint is null or e.database_id = $1) and ($1::bigint is not null or what not in ('limit', 'manage', 'not-manage', 'draft', 'draft-guests', 'not-draft')) and ($2::text is null or strpos(e.person, lower($2)) > 0) and ($3::bigint is null or e.id < $3)
          and not (what = 'get' and coalesce(about -> 'to' ->> 'access', '') = 'owner') and not (what = 'group-changed' and coalesce(about ->> 'from', '') like '整理中 %') and not (coalesce(e.team, '') like '整理中 %' and coalesce(g.name, '整理中 ') like '整理中 %')
        order by e.id desc limit 100) x`, [db, person?.trim() || null, before])
    return db ? rows : rows.map(({ about: { tables: _, ...about }, ...e }) => ({ ...e, about }))
  }

  async purge() { await this.#db.query('delete from tabloom.group_members where until < now(); delete from tabloom.claim_ok where until < now()') }
}
export type { Preview }
