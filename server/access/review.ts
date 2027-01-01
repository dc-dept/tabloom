import type pg from 'pg'
import { IDLE_DAYS, RECHECK_DAYS, type AccessTodo, type Ended, type Whom, type Review, type ReviewAnswer, type ReviewPerson } from '../../shared/account/org.ts'
import { GRACE, type Databases } from '../database/databases.ts'
import type { Sender } from '../notify/deliver.ts'
import { forManager, movedIn, type Moved } from './keeping.ts'
import { because } from './trail.ts'

// 看起來不該還有的權限，列給資料庫的管理者一次確認。

const iso = (column: string) => `to_json(${column}) #>> '{}'`
/** 為什麼要確認；同一個人只說最要緊的一個。 */
const WHY = `case when not u.active then 'gone' when m.asked_at is not null then m.asked_why
  when m.kept_at < now() - interval '${IDLE_DAYS} days' and coalesce(m.used_on, 'epoch') < current_date - ${IDLE_DAYS} then 'idle'
  when m.kept_at < now() - interval '${RECHECK_DAYS} days' then 'old' end`
/** 個別開的權限；透過群組的人跟著群組走，不必一個一個確認。 */
const PEOPLE = `
  select m.database_id, d.owner_id, u.id::text, u.email, coalesce(m.access, 'own') as access, x.why, case when x.why in ('moved', 'back') then ${iso(`m.asked_at + interval '${GRACE} days'`)} end as until,
         case when x.why = 'moved' then array(select distinct e.team from tabloom.access_events e where e.user_id = u.id and e.what = 'leave' and e.at >= m.asked_at and e.team is not null
           and not exists (select from tabloom.group_people p where p.group_id = e.group_id and p.user_id = u.id) order by 1) else '{}' end as left,
         array(select g.name from tabloom.group_people p join tabloom.groups g on g.id = p.group_id where p.user_id = u.id order by 1) as now,
         (select s.access from tabloom.shares s join tabloom.group_people p using (group_id) where s.database_id = d.id and p.user_id = u.id order by s.access = 'edit' desc limit 1) as follow,
         m.used_on::text as "usedOn"
    from tabloom.members m join tabloom.users u on u.id = m.user_id join tabloom.databases d on d.id = m.database_id cross join lateral (select ${WHY} as why) x
   where m.share_id is null and d.owner_id <> u.id and x.why is not null`

export class Reviews {
  readonly #db: pg.Pool
  readonly #databases: Databases
  readonly #sender: Sender
  readonly #url: string
  constructor(db: pg.Pool, databases: Databases, sender: Sender, url: string) { this.#db = db; this.#databases = databases; this.#sender = sender; this.#url = url }

  /** 是不是管理者由呼叫的人先確認。 */
  async read(db: string): Promise<Review> {
    const { rows } = await this.#db.query<ReviewPerson & { database_id: unknown; owner_id: unknown }>(`${PEOPLE} and d.id = $1 order by array_position('{gone,moved,back,idle,old}', x.why), u.email`, [db])
    const { rows: teams } = await this.#db.query<Review['teams'][number]>(
      `select s.id::text, g.name, s.access, g.leftover_at is not null as leftover, (select count(*)::int from tabloom.group_people p join tabloom.users u on u.id = p.user_id where p.group_id = g.id and u.active) as size
         from tabloom.shares s join tabloom.groups g on g.id = s.group_id where s.database_id = $1 and s.asked_at is not null order by g.name`, [db])
    const moved = await this.#moved(db, rows.some((p) => p.why === 'moved' || p.why === 'back'))
    return { people: rows.map(({ database_id: _, owner_id: _o, ...p }) => {
      const m = moved.find((x) => x.user === p.id)
      return { ...p, ...(m && { tables: { kept: m.tables.filter((t) => t.still).length, asked: m.tables.filter((t) => !t.still && t.keeper !== null).length, yours: m.tables.filter((t) => !t.still && t.keeper === null).map((t) => t.name) } }) }
    }), teams }
  }

  /** 調了部門的人，每張表的負責人回答到哪裡了；資料庫連不上時當作沒有人能回答，照樣請管理者看。 */
  async #moved(db: string, any: boolean): Promise<Moved[]> {
    return any ? movedIn(this.#db, this.#databases, db).catch((e: Error) => { console.error(`讀不到要確認的表：${e.message}`); return [] }) : []
  }

  /** 只動名單上現在還在的；沒有回答的留著，下次再問。 */
  async answer(db: string, owner: string, { keep, remove, follow, keepTeams, stopTeams }: ReviewAnswer): Promise<{ leftover: string[] }> {
    return because('review', async () => {
      const now = await this.read(db), leftover: string[] = []
      const listed = (ids: string[]) => ids.filter((id) => now.people.some((p) => p.id === id)), teams = (ids: string[]) => ids.filter((id) => now.teams.some((t) => t.id === id))
      for (const id of listed(remove)) leftover.push(...await this.#databases.removeMember(db, owner, id))
      for (const id of listed(follow)) leftover.push(...await this.#databases.followGroup(db, owner, id))
      // 帳號停用的人不能留著，要嘛移除，要嘛先不處理。
      await this.#db.query(`update tabloom.members set kept_at = now(), asked_at = null, asked_why = null, asked_mail = null where database_id = $1 and user_id = any($2) and share_id is null`, [db, listed(keep).filter((id) => now.people.find((p) => p.id === id)!.why !== 'gone')])
      for (const id of teams(stopTeams)) leftover.push(...await this.#databases.removeShare(db, owner, id))
      await this.#db.query('update tabloom.shares set asked_at = null, asked_mail = null where database_id = $1 and id = any($2)', [db, teams(keepTeams)])
      return { leftover }
    })
  }

  /**
   * 這個人最近因為期限到了而不能用的（ended），或從可以改變成只能看的（less）資料庫。名稱是他還能用時看到的。
   * 停掉之後可能又透過部門看過一陣子，部門的也沒了還是要說；之後管理者另外給過或移除的不算。
   */
  async ended(user: string): Promise<Pick<Whom, 'ended' | 'less'>> {
    const { rows } = await this.#db.query<Ended & { member: boolean }>(
      `with e as (select * from tabloom.access_events where user_id = $1 and what in ('get', 'lose', 'change')),
            over as (select distinct on (database_id) * from e where what = 'lose' and why = 'overdue' and at > now() - interval '30 days' order by database_id, id desc)
       select d.id::text, o.place as name, to_json(o.at) #>> '{}' as at, u.email as manager, m.user_id is not null as member
         from over o join tabloom.databases d on d.id = o.database_id join tabloom.users u on u.id = d.owner_id
         left join tabloom.members m on m.database_id = d.id and m.user_id = $1 left join tabloom.shares s on s.id = m.share_id
        where not exists (select from e where e.database_id = o.database_id and e.id > o.id and not coalesce(e.about -> 'to', e.about -> 'from') ? 'group')
          and (m.user_id is null or (s.access = 'view' and o.about #>> '{from,access}' = 'edit')) order by o.at desc`, [user])
    const pick = (member: boolean) => rows.filter((r) => r.member === member).map(({ member: _, ...r }) => r)
    return { ended: pick(false), less: pick(true) }
  }

  /** 期限到了的要找誰，以及誰是系統管理員。別的資料庫由誰管理不說。 */
  async whom(user: string): Promise<Whom> {
    const { rows } = await this.#db.query<{ email: string }>('select email from tabloom.users where admin and active order by email limit 5')
    return { ...await this.ended(user), admins: rows.map((r) => r.email) }
  }

  /** 每張表都有負責人在看的，不算管理者的。 */
  async todo(user: string): Promise<AccessTodo['reviews']> {
    const rows = (await this.#db.query<AccessTodo['reviews'][number]>(
      `select d.id::text, d.name, (p.n + s.n)::int as count, p.until from tabloom.databases d
         cross join lateral (select count(*) as n, min(until) as until from (${PEOPLE}) x where x.database_id = d.id) p
         cross join lateral (select count(*) as n from tabloom.shares s where s.database_id = d.id and s.asked_at is not null) s
        where d.owner_id = $1 and p.n + s.n > 0 order by p.until nulls last, d.name`, [user])).rows
    const left = await Promise.all(rows.map(async (r) => {
      const moved = await this.#moved(r.id, r.until !== null), mine = moved.filter(forManager), others = moved.length - mine.length
      if (!others) return r
      // 剩下的裡面，有期限的才寫日期。
      const people = (await this.read(r.id)).people.filter((p) => !moved.some((m) => m.user === p.id && !mine.includes(m)))
      return { ...r, count: r.count - others, until: people.flatMap((p) => p.until ?? []).sort()[0] ?? null }
    }))
    return left.filter((r) => r.count > 0)
  }

  /** 有設定郵件伺服器時寄信：有負責人的表問負責人，其他的問管理者，同一件只寄一次；信裡不寫是誰。 */
  async mail() {
    if (!this.#sender.mails) return
    const { rows: fresh } = await this.#db.query<{ id: string; name: string }>(`select d.id::text, d.name from tabloom.databases d where exists (select from tabloom.members m where m.database_id = d.id and m.share_id is null and m.user_id <> d.owner_id and m.asked_at is not null and m.asked_mail is null)`)
    for (const d of fresh) {
      const moved = (await this.#moved(d.id, true)).filter((m) => m.tables.some((t) => t.keeper !== null))
      if (!moved.length) continue
      const { rows: unsaid } = await this.#db.query<{ user: string }>('select user_id::text as user from tabloom.members where database_id = $1 and user_id = any($2) and asked_mail is null', [d.id, moved.map((m) => m.user)])
      const asks = moved.filter((m) => unsaid.some((u) => u.user === m.user)).flatMap((m) => m.tables.flatMap((t) => (t.keeper !== null && !t.still ? [t.keeper] : [])))
      const { rows: keepers } = await this.#db.query<{ id: string; email: string }>('select id::text, email from tabloom.users where active and id = any($1)', [[...new Set(asks)]])
      for (const k of keepers) await this.#sender.email(k.email, { title: `「${d.name}」你負責的表，有同事調了部門`, lines: [{ text: `${asks.filter((a) => a === k.id).length} 項要你決定`, note: '以前開給他們看的表，還要不要留著。' }],
        more: `${GRACE} 天內沒有回答，他就看不到那張表了；之後可以再開放。`, link: { text: '打開 tabloom 確認', url: `${this.#url.replace(/\/+$/, '')}/#${d.id}?todo=1` } }).catch((e: Error) => console.error(`沒有寄出權限確認的信：${e.message}`))
      // 全部都有負責人在看的，就不用再寄給管理者。
      await this.#db.query('update tabloom.members set asked_mail = now() where database_id = $1 and user_id = any($2)', [d.id, moved.filter((m) => !forManager(m)).map((m) => m.user)])
    }
    const { rows } = await this.#db.query<{ id: string; name: string; email: string; n: number; timed: number }>(
      `select d.id::text, d.name, o.email, (a.n + b.n)::int as n, a.n::int as timed from tabloom.databases d join tabloom.users o on o.id = d.owner_id and o.active
         cross join lateral (select count(*) as n from tabloom.members m where m.database_id = d.id and m.share_id is null and m.user_id <> d.owner_id and m.asked_at is not null and m.asked_mail is null) a
         cross join lateral (select count(*) as n from tabloom.shares s where s.database_id = d.id and s.asked_at is not null and s.asked_mail is null) b where a.n + b.n > 0`)
    for (const d of rows) {
      try {
        await this.#sender.email(d.email, { title: `「${d.name}」有 ${d.n} 項權限要你確認`, lines: [{ text: '有同事調了部門，或部門有調整。', note: '請看看以前開的權限還要不要留著。' }],
          ...(d.timed && { more: `個別開給人的權限，${GRACE} 天內沒有確認就會先停用；之後可以再邀請。` }), link: { text: '打開 tabloom 確認', url: this.#url } })
        await this.#db.query('update tabloom.members set asked_mail = now() where database_id = $1 and asked_at is not null', [d.id])
        await this.#db.query('update tabloom.shares set asked_mail = now() where database_id = $1 and asked_at is not null', [d.id])
      } catch (e) { console.error(`沒有寄出權限確認的信：${(e as Error).message}`) }
    }
  }
}
