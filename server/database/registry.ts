import type pg from 'pg'
import { BUCKETS, FEW, POLICY, POLICY_RANGE, type About, type AboutInput, type Asked, type DbState, type LifeAction, type LifeEvent, type Policy, type Question, type Registry, type RegistryRow, type Risk, type Speed, type SpeedKind } from '../../shared/database/registry.ts'
import { caredFor, countWeek, readSuccess } from '../platform/success.ts'
import { DRAFT_AGAIN, DRAFT_ASK } from '../../shared/types.ts'
import type { Databases, Facts, Seal } from './databases.ts'
import { transaction, type Db } from '../db.ts'
import { UserError } from '../errors.ts'

const DAY = 86_400_000
const iso = (column: string) => `to_json(${column}) #>> '{}'`

/** 一次下載這麼多筆才算大量。 */
const MANY = 1000

/** 畫面自己一直在問的，不算有人在用，也不算進快慢。 */
const QUIET = /\/(fresh|mentions|watched|ai-changes|about|objection|kept|state)$/
/** 每類操作怎麼認。 */
const kindOf = (method: string, route: string): SpeedKind =>
  /\/(export|import|images|images\/read|files|files\/:hash)$/.test(route) ? 'load'
    : /\/(ask|find|narrow)$/.test(route) ? 'find'
      : /\/(query|chart|tables|groups|rows\/:id)$/.test(route) && (method === 'GET' || /\/(query|chart|groups)$/.test(route)) ? 'read'
        : /\/(rows|changes|paste|merge)$/.test(route) ? 'write' : 'other'

interface Tally { n: number; failed: number; buckets: number[] }
interface Row {
  id: string; name: string; where: string; owner: string; manager: string; managerActive: boolean; deputy: string | null; deputyEmail: string | null; deputyReady: boolean
  why: string | null; region: string | null; dept: string; purpose: string; secrecy: AboutInput['secrecy']; keep: AboutInput['keep']; keepUntil: string | null; state: DbState; stateAt: string; keptAt: string
  usedAt: string | null; changedAt: string | null; outsideAt: string | null; downAt: string | null; downWhy: string | null
  sealed: Seal | null; own: string[]
  weekly: number; members: number; leavers: number; drafts: number; objections: number; staleKeys: number; writers: number; keys: number; exports: number; exported: number
  /** 存在 tabloom 裡的圖片、附件與原檔；放在物件儲存的不算。 */ stored: number
  checkedAt: string | null; facts: Facts | null; was: number | null
}

const SELECT = `
  select d.id::text, d.name, concat(d.host, ':', d.port, '/', d.database, '/', d.schema_name) as "where", d.owner_id::text as owner, o.email as manager, o.active as "managerActive",
         d.deputy_id::text as deputy, p.email as "deputyEmail",
         coalesce(p.active and exists (select from tabloom.members m where m.database_id = d.id and m.user_id = d.deputy_id), false) as "deputyReady",
         case when d.state <> 'active' then (select e.note from tabloom.events e where e.database_id = d.id and e.action in ('readonly', 'archive', 'unarchive') and e.note <> '' order by e.id desc limit 1) end as why,
         case when exists (select from tabloom.orders r where r.database_id = d.id) then d.schema_name end as region, d.dept, d.purpose, d.secrecy, d.keep, d.keep_until::text as "keepUntil", d.state, ${iso('d.state_at')} as "stateAt", ${iso('d.kept_at')} as "keptAt",
         ${iso('d.used_at')} as "usedAt", ${iso('d.changed_at')} as "changedAt", ${iso('d.outside_at')} as "outsideAt", ${iso('d.down_at')} as "downAt", d.down_why as "downWhy", d.sealed,
         array(select u.email from tabloom.members m join tabloom.users u on u.id = m.user_id where m.database_id = d.id and m.user_id <> d.owner_id and m.access is null and m.username is not null order by 1) as own,
         (select count(*)::int from tabloom.members m where m.database_id = d.id and m.used_on > current_date - 7) as weekly,
         (select count(*)::int from tabloom.members m where m.database_id = d.id) as members,
         (select count(*)::int from tabloom.members m join tabloom.users u on u.id = m.user_id where m.database_id = d.id and m.share_id is null and not u.active and u.id <> d.owner_id) as leavers,
         (select count(*)::int from tabloom.drafts f where f.database_id = d.id and coalesce(f.since, f.at) <= now() - interval '${DRAFT_ASK + DRAFT_AGAIN} days') as drafts,
         (select count(*)::int from tabloom.objections x where x.database_id = d.id) as objections,
         (select count(*)::int from tabloom.keys k where k.database_id = d.id and k.used_at < now() - interval '90 days') as "staleKeys",
         (select count(*)::int from tabloom.accounts a where a.database_id = d.id) as writers, (select count(*)::int from tabloom.keys k where k.database_id = d.id) as keys,
         (select count(*)::int from tabloom.exports e where e.database_id = d.id and e.at > now() - interval '30 days' and e.rows >= ${MANY}) as exports,
         (select coalesce(sum(e.rows), 0)::int from tabloom.exports e where e.database_id = d.id and e.at > now() - interval '30 days' and e.rows >= ${MANY}) as exported,
         (select coalesce(sum(octet_length(data) + coalesce(octet_length(thumb), 0)), 0)::float8 from tabloom.images where database_id = d.id)
           + (select coalesce(sum(octet_length(data)), 0)::float8 from tabloom.files where database_id = d.id)
           + (select coalesce(sum(octet_length(data)), 0)::float8 from tabloom.originals where database_id = d.id) as stored,
         ${iso('s.at')} as "checkedAt", s.facts, (select (w.facts ->> 'size')::float8 from tabloom.sizes w where w.database_id = d.id and w.day between current_date - 40 and current_date - 25 order by w.day desc limit 1) as was
    from tabloom.databases d join tabloom.users o on o.id = d.owner_id left join tabloom.users p on p.id = d.deputy_id
    left join lateral (select at, facts from tabloom.sizes where database_id = d.id order by day desc limit 1) s on true`

const later = (from: string, days: number) => new Date(Date.parse(from) + days * DAY).toISOString()

/** 什麼時候可以進行下一步；使用中的沒有下一步。 */
const nextStep = (d: Pick<Row, 'state' | 'stateAt' | 'keptAt'>, policy: Policy) => (d.state === 'readonly' ? later(d.stateAt, policy.readonly)
  // 封存之後才放寬保存規定的，從那時重新算，不會改完馬上就能刪。
  : d.state === 'archived' ? later(Date.parse(d.keptAt) > Date.parse(d.stateAt) ? d.keptAt : d.stateAt, policy.archived) : null)
/** 保存期限到了沒有；那一天結束以後才算。 */
export const isKept = (d: Pick<Row, 'keep' | 'keepUntil'>, now: number) => d.keep === 'forever' || (d.keep === 'until' && Date.parse(d.keepUntil!) + DAY > now)

/** 現在要請負責人決定什麼。 */
export function questionOf(d: Pick<Row, 'state' | 'stateAt' | 'keep' | 'keepUntil' | 'keptAt' | 'usedAt' | 'outsideAt' | 'objections'>, policy: Policy, now = Date.now()): Question | null {
  if (d.state === 'readonly') return d.objections ? 'objected' : Date.parse(nextStep(d, policy)!) <= now ? 'archive' : null
  if (d.state === 'archived') return !isKept(d, now) && Date.parse(nextStep(d, policy)!) <= now ? 'delete' : null
  const kept = Date.parse(d.keptAt), quiet = now - policy.idle * DAY
  // 到期之後確認過還要用，就隔一段時間再問。
  if (d.keep === 'until' && !isKept(d, now) && (kept <= Date.parse(d.keepUntil!) + DAY || kept <= quiet)) return 'expired'
  return Math.max(kept, ...[d.usedAt, d.outsideAt].map((t) => (t ? Date.parse(t) : 0))) <= quiet ? 'idle' : null
}

/** 負責人的帳號停用之後，代理人可以接手。 */
const canTake = (d: Row, user: string) => !d.managerActive && d.deputy === user && d.deputyReady

function risksOf(d: Row, policy: Policy, now: number): Risk[] {
  const secret = d.secrecy === 'secret' || d.secrecy === 'top', f = d.facts
  const missing = [!d.deputy && '代理人', !d.purpose && '用途', !d.secrecy && '機密等級', !d.keep && '保留多久'].filter((x) => typeof x === 'string')
  const found: (Risk | false | null)[] = [
    !!d.downAt && { code: 'down', at: d.downAt, text: d.downWhy ?? '' },
    !d.managerActive && { code: 'ownerGone' },
    !!f && f.max > 0 && f.used / f.max >= 0.8 && { code: 'connections', text: `${f.used}/${f.max}` },
    !!f?.superuser && { code: 'superuser' },
    questionOf(d, policy, now) && { code: 'question' },
    d.state === 'active' && !!d.deputy && !d.deputyReady && { code: 'noDeputy' },
    d.state === 'active' && missing.length > 0 && { code: 'noAbout', text: missing.join('、') },
    d.state === 'active' && d.drafts > 0 && { code: 'drafts', n: d.drafts },
    d.leavers > 0 && { code: 'leavers', n: d.leavers },
    d.staleKeys > 0 && { code: 'staleKeys', n: d.staleKeys },
    secret && d.keys + d.writers > 0 && { code: 'secretOut', n: d.keys + d.writers },
    !!d.outsideAt && Date.parse(d.outsideAt) > now - 30 * DAY && { code: 'outside', at: d.outsideAt },
    d.exports > 0 && { code: 'exports', n: d.exports, text: d.exported.toLocaleString('zh-TW') },
  ]
  return found.filter((r) => !!r)
}

/** 比 p95 的那一次還快的有多快；用格子的上限表示，所以是「不超過」。 */
export function speedOf(kind: SpeedKind, { n, failed, buckets }: Tally): Speed {
  let seen = 0
  const at = buckets.findIndex((b) => (seen += b) >= n * 0.95)
  return { kind, n, failed, quick: buckets.slice(0, BUCKETS.indexOf(1000) + 1).reduce((a, b) => a + b, 0), p95: BUCKETS[at] ?? null }
}

/** 每個資料庫由誰負責、現在到哪一步，以及整個平台的狀況。 */
export class Registrar {
  readonly #db: pg.Pool
  readonly #databases: Databases
  #speeds = new Map<SpeedKind, Tally>()
  /** 上次寫入以後，誰用過、改過哪一個資料庫。 */
  #used = new Map<string, { users: Set<string>; changed: boolean }>()
  #checking: Promise<void> | null = null

  constructor(db: pg.Pool, databases: Databases) { this.#db = db; this.#databases = databases }

  // ---- 記錄 ----

  /** 每個請求結束後呼叫。 */
  finished(method: string, route: string, status: number, ms: number) {
    if (!route.startsWith('/api/') || QUIET.test(route) || status === 401) return
    const kind = kindOf(method, route), t = this.#speeds.get(kind) ?? { n: 0, failed: 0, buckets: Array(BUCKETS.length + 1).fill(0) }
    t.n++
    if (status >= 500) t.failed++
    const at = BUCKETS.findIndex((b) => ms <= b)
    t.buckets[at < 0 ? BUCKETS.length : at]!++
    this.#speeds.set(kind, t)
  }

  /** user 是 null 時是共用的金鑰。只問有沒有變的不算用過，不然開著沒關的畫面會讓沒人用的資料庫看起來一直有人用。 */
  opened(db: string, user: string | null, route: string, changed = false) {
    if (QUIET.test(route)) return
    const now = this.#used.get(db) ?? { users: new Set(), changed: false }
    if (user) now.users.add(user)
    now.changed ||= changed
    this.#used.set(db, now)
  }

  async exported(db: string, user: string, table: string, rows: number) {
    await this.#db.query('insert into tabloom.exports (database_id, user_id, table_name, rows) select id, $2, $3, $4 from tabloom.databases where id = $1', [db, user, table, rows])
  }

  async flush() {
    const speeds = [...this.#speeds], used = [...this.#used]
    this.#speeds = new Map(); this.#used = new Map()
    for (const [kind, t] of speeds) await this.#count(kind, t)
    for (const [db, { users, changed }] of used) {
      await this.#db.query('update tabloom.databases set used_at = now(), changed_at = case when $2 then now() else changed_at end where id = $1', [db, changed])
      if (users.size) await this.#db.query('update tabloom.members set used_on = current_date where database_id = $1 and user_id = any($2) and used_on is distinct from current_date', [db, [...users]])
    }
    if (used.some(([, u]) => u.users.size)) await countWeek(this.#db)
  }

  /** 每分鐘一次：數得到幾分鐘，就是執行了多久。 */
  async beat() { await this.#count('up', { n: 1, failed: 0, buckets: [] }) }

  async #count(kind: string, t: Tally) {
    await this.#db.query(
      `insert into tabloom.health as h values (date_trunc('hour', now()), $1, $2, $3, $4)
       on conflict (hour, kind) do update set n = h.n + excluded.n, failed = h.failed + excluded.failed,
         buckets = array(select a + b from unnest(h.buckets, excluded.buckets) with ordinality x(a, b, i) order by i)`, [kind, t.n, t.failed, t.buckets])
  }

  async purge() {
    await this.#db.query(`delete from tabloom.health where hour < now() - interval '90 days'`)
    await this.#db.query(`delete from tabloom.sizes where day < current_date - 400`)
    await this.#db.query(`delete from tabloom.exports where at < now() - interval '1 year'`)
    await this.#db.query('delete from tabloom.weekly where week < current_date - 400')
  }

  /** 每小時看一次每個資料庫連不連得上、多大、有沒有人不經過 tabloom 寫入。同時只跑一次。 */
  check() { return this.#checking ??= this.#checkAll().finally(() => { this.#checking = null }) }

  async #checkAll() {
    await this.flush()
    const { rows } = await this.#db.query<{ id: string }>('select id::text from tabloom.databases order by tabloom.databases.id')
    const next = async () => { for (let d = rows.shift(); d; d = rows.shift()) await this.#checkOne(d.id).catch((e: Error) => console.error(`沒有檢查到資料庫：${e.message}`)) }
    // 有一個連不上時要等逾時，不要擋住其他的。
    await Promise.all([next(), next(), next()])
  }

  async #checkOne(id: string) {
    let facts: Omit<Facts, 'seal'>, seal: Seal
    try { ({ seal, ...facts } = await this.#databases.inspect(id)) } catch (e) {
      if (!(e instanceof UserError)) console.error(`檢查資料庫時發生錯誤：${(e as Error).message}`)
      await this.#db.query('update tabloom.databases set down_at = coalesce(down_at, now()), down_why = $2 where id = $1', [id, e instanceof UserError ? e.message : '讀不到資料庫的狀況。'])
      return
    }
    // 這個算不出來，不影響其他的檢查，也不算連不上。
    try { facts.care = await caredFor(this.#db, id, await this.#databases.tableList(id, await this.#databases.owner(id))) } catch (e) { console.error(`沒有算出有沒有人管：${(e as Error).message}`) }
    // 檢查的同時剛好有人在用，要先記下來，才不會當成別的程式寫的。
    await this.flush()
    // 這段時間沒有人從 tabloom 打開過（停用後則是誰都不能改），修改筆數卻變多，就是別的程式寫的。變少是資料庫重新啟動後重新數，不算。
    await this.#db.query(
      `update tabloom.databases d set down_at = null, down_why = null, sealed = case when d.state = 'archived' then coalesce(d.sealed, $3) end, outside_at = case when s.writes < $2 and (d.state <> 'active' or coalesce(d.used_at, '-infinity') < s.at - interval '2 minutes') and d.state_at < s.at then now() else d.outside_at end
         from (select 1) x left join lateral (select at, (facts ->> 'writes')::float8 as writes from tabloom.sizes where database_id = $1 order by day desc limit 1) s on true
        where d.id = $1`, [id, facts.writes, JSON.stringify(seal)])
    await this.#db.query(
      `insert into tabloom.sizes (database_id, day, at, facts) select id, current_date, now(), $2 from tabloom.databases where id = $1
       on conflict (database_id, day) do update set at = excluded.at, facts = excluded.facts`, [id, JSON.stringify(facts)])
  }

  // ---- 天數與紀錄 ----

  async policy(db: Db = this.#db): Promise<Policy> {
    const { rows: [r] } = await db.query<{ days: Partial<Policy> }>('select days from tabloom.policy')
    return { ...POLICY, ...r?.days }
  }

  async setPolicy(days: Policy, who: string) {
    for (const [key, [min, max]] of Object.entries(POLICY_RANGE)) {
      const n = days[key as keyof Policy]
      if (n < min || n > max) throw new UserError(`天數要在 ${min} 到 ${max} 之間。`)
    }
    await transaction(this.#db, async (tx) => {
      const was = await this.policy(tx)
      await tx.query('insert into tabloom.policy (days) values ($1) on conflict (id) do update set days = excluded.days', [JSON.stringify(days)])
      await this.log(null, 'policy', who, `沒人用 ${was.idle}→${days.idle} 天、停用 ${was.readonly}→${days.readonly} 天、封存 ${was.archived}→${days.archived} 天、一張表沒人用 ${was.table}→${days.table} 天、通知後 ${was.notice}→${days.notice} 天封存、還原演練 ${was.drill}→${days.drill} 天`, tx)
    })
  }

  /** db 是 null 時是整個平台的事。 */
  async log(db: { id: string; name: string } | null, action: LifeAction, who: string, note = '', on: Db = this.#db) {
    await on.query('insert into tabloom.events (database_id, name, action, who, note) values ($1, $2, $3, $4, $5)', [db?.id ?? null, db?.name ?? '', action, who, note])
  }

  async #events(db: string | null) {
    return (await this.#db.query<LifeEvent>(`select id::text, name, action, who, note, ${iso('at')} as at from tabloom.events where $1::bigint is null or database_id = $1 order by tabloom.events.id desc limit 100`, [db])).rows
  }

  async #row(id: string) {
    const { rows: [d] } = await this.#db.query<Row>(`${SELECT} where d.id = $1`, [id])
    if (!d) throw new UserError('找不到這個資料庫。', 404)
    return d
  }

  // ---- 負責人 ----

  /** 自己負責或代理的資料庫，有哪些要決定。 */
  async questions(user: string, admin = false): Promise<Asked[]> {
    const policy = await this.policy()
    const { rows } = await this.#db.query<Row>(`${SELECT} where d.owner_id = $1 or d.deputy_id = $1 order by d.name`, [user])
    // 代理人離開之後，不能再知道這個資料庫的事。
    const mine = rows.filter((d) => d.owner === user || d.deputyReady).flatMap((d): Asked[] => {
      // 負責人不在了，其他的事等有人接手再問。
      const question = canTake(d, user) ? 'take' : questionOf(d, policy)
      return question ? [{ id: d.id, name: d.name, question, since: d.usedAt ?? d.keptAt, manager: d.manager }] : []
    })
    if (!admin) return mine
    // 負責人不在了，又沒有代理人，只有系統管理員能處理。
    const { rows: stuck } = await this.#db.query<Row>(`${SELECT} where not o.active and d.state <> 'archived' order by d.name`)
    return [...mine, ...stuck.filter((d) => !d.deputyReady).map((d): Asked => ({ id: d.id, name: d.name, question: 'stuck', since: d.usedAt ?? d.keptAt, manager: d.manager }))]
  }

  /** 是不是成員由呼叫的人先確認。 */
  async about(id: string, user: string): Promise<About> {
    const [d, policy] = await Promise.all([this.#row(id), this.policy()])
    const edit = d.owner === user
    const { rows: objections } = await this.#db.query<{ user: string; email: string; note: string; at: string }>(
      `select x.user_id::text as user, u.email, x.note, ${iso('x.at')} as at from tabloom.objections x join tabloom.users u on u.id = x.user_id where x.database_id = $1 order by x.at`, [id])
    return {
      id: d.id, name: d.name, manager: d.manager, deputy: d.deputy, deputyEmail: d.deputyEmail, dept: d.dept, purpose: d.purpose, secrecy: d.secrecy, keep: d.keep, keepUntil: d.keepUntil,
      state: d.state, stateAt: d.stateAt, next: nextStep(d, policy), policy, why: d.why ?? '', mine: objections.find((x) => x.user === user)?.note ?? null,
      can: { edit, keep: edit || (d.deputy === user && d.deputyReady), take: canTake(d, user) },
      ...(edit && { owner: {
        question: questionOf(d, policy), usedAt: d.usedAt, changedAt: d.changedAt, size: d.facts?.size ?? null, stored: d.stored, rows: d.facts?.rows ?? null, largest: d.facts?.largest ?? [], outsideAt: d.outsideAt, own: d.own,
        objections: objections.map(({ user: _, ...x }) => x),
        people: (await this.#db.query<{ id: string; email: string }>('select u.id::text, u.email from tabloom.members m join tabloom.users u on u.id = m.user_id where m.database_id = $1 and u.id <> $2 and u.active order by u.email', [id, user])).rows,
        exports: (await this.#db.query<{ email: string | null; table: string; rows: number; at: string }>(`select u.email, e.table_name as table, e.rows, ${iso('e.at')} as at from tabloom.exports e left join tabloom.users u on u.id = e.user_id where e.database_id = $1 order by e.id desc limit 20`, [id])).rows,
        events: await this.#events(id), risks: risksOf(d, policy, Date.now()), blocked: d.state === 'archived' ? this.#blocked(d, policy) : null,
      } }),
    }
  }

  #blocked(d: Row, policy: Policy) {
    const now = Date.now(), at = Date.parse(nextStep(d, policy)!)
    if (d.keep === 'forever') return '這份資料設定為長期保留，所以不能刪除。'
    if (isKept(d, now)) return `這份資料要保存到 ${d.keepUntil}，在那之前不能刪除。`
    if (!d.keep) return '還沒有填要保留多久。先確認公司有沒有規定，再決定能不能刪除。'
    if (at > now) return Date.parse(d.keptAt) > Date.parse(d.stateAt) ? `封存之後改過要保留多久，要再等 ${policy.archived} 天才能刪除。` : `封存滿 ${policy.archived} 天才能刪除。`
    if (d.outsideAt && Date.parse(d.outsideAt) > now - 7 * DAY) return '最近 7 天還有別的程式在寫入這份資料。請先找出是誰在用。'
    return null
  }

  async #mine(id: string, user: string) {
    const d = await this.#row(id)
    if (d.owner !== user) throw new UserError('只有負責人可以決定。', 403)
    return d
  }

  async saveAbout(id: string, me: { id: string; email: string }, input: AboutInput) {
    const d = await this.#mine(id, me.id)
    const until = input.keep === 'until' ? input.keepUntil : null
    if (input.keep === 'until' && !until) throw new UserError('請選擇要保存到哪一天。')
    if (input.deputy === me.id) throw new UserError('代理人要是另一位同事。')
    if (input.deputy && !(await this.#db.query('select from tabloom.members m join tabloom.users u on u.id = m.user_id where m.database_id = $1 and m.user_id = $2 and u.active', [id, input.deputy])).rowCount) throw new UserError('代理人要先是這個資料庫的成員。', 409)
    const looser = d.state === 'archived' && !!d.keep && (d.keep !== input.keep || d.keepUntil !== until)
    await transaction(this.#db, async (tx) => {
      await tx.query('update tabloom.databases set purpose = $2, secrecy = $3, keep = $4, keep_until = $5, deputy_id = $6, kept_at = case when $7 then now() else kept_at end, dept = $8 where id = $1', [id, input.purpose.trim(), input.secrecy, input.keep, until, input.deputy, looser, input.dept.trim()])
      const changed = [d.dept !== input.dept.trim() && '部門', d.purpose !== input.purpose.trim() && '用途', d.secrecy !== input.secrecy && '機密等級', (d.keep !== input.keep || d.keepUntil !== until) && '保留多久', d.deputy !== input.deputy && '代理人'].filter((x) => typeof x === 'string')
      if (changed.length) await this.log(d, 'about', me.email, changed.join('、'), tx)
    })
  }

  /** 負責人或代理人確認還要留著。 */
  async keep(id: string, me: { id: string; email: string }) {
    const d = await this.#row(id)
    if (d.owner !== me.id && !(d.deputy === me.id && d.deputyReady)) throw new UserError('只有負責人或代理人可以確認。', 403)
    if (d.state !== 'active') throw new UserError('這個資料庫已經停用；還要用的話，請負責人恢復使用。', 409)
    await this.#db.query('update tabloom.databases set kept_at = now() where id = $1', [id])
    await this.log(d, 'keep', me.email)
  }

  /** seen 是按下去時看到幾個人說還要用。回傳改不了權限的帳號。 */
  async move(id: string, me: { id: string; email: string }, to: DbState, note: string, seen = 0): Promise<{ left: string[] }> {
    const [d, policy] = await Promise.all([this.#mine(id, me.id), this.policy()])
    if (d.state === to) throw new UserError('已經是這個狀態了，請重新整理。', 409)
    if (to === 'archived') {
      if (d.state !== 'readonly') throw new UserError('要先停用一段時間，確定沒有人需要，才能封存。', 409)
      if (Date.parse(nextStep(d, policy)!) > Date.now()) throw new UserError(`停用滿 ${policy.readonly} 天才能封存，讓還需要的人來得及說。`, 409)
      if (d.objections !== seen) throw new UserError('有人說還要用這份資料，請先看過再決定。', 409)
    }
    const action = to === 'archived' ? 'archive' : to === 'active' ? 'resume' : d.state === 'archived' ? 'unarchive' : 'readonly'
    const left = await this.#databases.setState(id, me.id, d.state, to, async (tx) => {
      await tx.query('delete from tabloom.objections where database_id = $1', [id])
      await this.log(d, action, me.email, note.trim(), tx)
    })
    // 從這時候起有沒有人寫入，要和現在比。
    if (to !== 'active') await this.#checkOne(id).catch(() => {})
    return { left }
  }

  /** 換人負責。 */
  async handed(id: string, who: string, to: string) { await this.log(await this.#row(id), 'hand', who, `交給 ${to}`) }

  /** 負責人的帳號停用之後，代理人自己接手。 */
  async takeOver(id: string, me: { id: string; email: string }) {
    let from = ''
    const done = await this.#databases.takeOver(id, me.id, (tx, db, was) => { from = was; return this.log(db, 'hand', me.email, `${was} 的帳號已經停用，由代理人接手`, tx) })
    return { ...done, from }
  }

  /** 停用期間，成員說還要用；空白是收回。 */
  async object(id: string, user: string, note: string) {
    const d = await this.#row(id)
    if (d.state !== 'readonly') throw new UserError('這個資料庫不是停用中，請重新整理。', 409)
    if (note.trim()) await this.#db.query('insert into tabloom.objections (database_id, user_id, note) values ($1, $2, $3) on conflict (database_id, user_id) do update set note = excluded.note, at = now()', [id, user, note.trim()])
    else await this.#db.query('delete from tabloom.objections where database_id = $1 and user_id = $2', [id, user])
  }

  /** 真的刪除資料，不能復原。name 要一字不差，tables 是他看到的表。 */
  async destroy(id: string, me: { id: string; email: string }, name: string, tables: string[]) {
    let d!: Row
    const leftover = await this.#databases.destroy(id, me.id, tables, async () => {
      d = await this.#mine(id, me.id)
      if (d.state !== 'archived') throw new UserError('要先停用、再封存，最後才能刪除。', 409)
      const blocked = this.#blocked(d, await this.policy())
      if (blocked) throw new UserError(blocked, 409)
      if (name !== d.name) throw new UserError('名稱不一樣，所以沒有刪除。')
      if (!d.sealed) throw new UserError('封存之後還沒有連上過這個資料庫，看不出有沒有人寫入。請過一小時再試。', 409)
      return d.sealed
    }, (gone) => this.log(d, 'delete', me.email, `${gone.tables} 張表，約 ${gone.rows.toLocaleString('zh-TW')} 筆（${d.where}）`))
    return { leftover }
  }

  // ---- 系統管理員 ----

  async read(host: { by: 'host' | 'screen' | 'service'; last: string | null; failed: boolean; drill: string | null }): Promise<Registry> {
    await this.flush()
    const policy = await this.policy(), now = Date.now()
    const { rows } = await this.#db.query<Row>(`${SELECT} order by d.name, d.id`)
    const { rows: health } = await this.#db.query<Tally & { kind: string; hour: string; full: boolean }>(
      `select kind, n, failed, buckets, ${iso('hour')} as hour, hour > (select min(hour) from tabloom.health where kind = 'up') and hour < date_trunc('hour', now()) as full from tabloom.health where hour > now() - interval '7 days'`)
    const { rows: [r] } = await this.#db.query<{ size: number; active: number; admins: number; drill: string | null; hours: number }>(
      `select (select coalesce(sum(pg_total_relation_size(c.oid)), 0)::float8 from pg_class c where c.relnamespace = 'tabloom'::regnamespace and c.relkind = 'r') as size,
              (select count(*)::int from tabloom.users where active) as active,
              (select count(*)::int from tabloom.users where active and admin) as admins, (select ${iso('max(at)')} from tabloom.events where action = 'drill') as drill,
              (select case when min(hour) is null then 0 else greatest(0, extract(epoch from date_trunc('hour', now()) - greatest(min(hour) + interval '1 hour', date_trunc('hour', now() - interval '7 days') + interval '1 hour')) / 3600)::int end from tabloom.health where kind = 'up') as hours`)
    const speeds = new Map<SpeedKind, Tally>()
    for (const h of health) {
      if (h.kind === 'up') continue
      const t = speeds.get(h.kind as SpeedKind)
      speeds.set(h.kind as SpeedKind, t ? { n: t.n + h.n, failed: t.failed + h.failed, buckets: t.buckets.map((b, i) => b + h.buckets[i]!) } : h)
    }
    // 計時器會慢一點點，一小時數到 58 次就算整個小時。
    const up = health.filter((h) => h.kind === 'up' && h.full).reduce((sum, h) => sum + Math.min(1, h.n / 58), 0)
    const servers = new Map<string, Registry['servers'][number]>()
    for (const d of rows) if (d.facts) servers.set(d.where.split('/')[0]!, { host: d.where.split('/')[0]!, used: d.facts.used, max: d.facts.max, version: d.facts.version })
    return {
      databases: rows.map((d): RegistryRow => ({
        id: d.id, name: d.name, where: d.where, region: d.region, dept: d.dept, manager: d.manager, managerActive: d.managerActive, deputy: d.deputyEmail, deputyReady: d.deputyReady, purpose: d.purpose, secrecy: d.secrecy, keep: d.keep, keepUntil: d.keepUntil,
        state: d.state, stateAt: d.stateAt, next: nextStep(d, policy), question: questionOf(d, policy, now), usedAt: d.usedAt, changedAt: d.changedAt, weekly: d.weekly < FEW ? null : d.weekly, members: d.members,
        size: d.facts?.size ?? null, stored: d.stored, growth: d.facts && d.was !== null ? d.facts.size - d.was : null, tables: d.facts?.tables ?? null, rows: d.facts?.rows ?? null, checkedAt: d.checkedAt, risks: risksOf(d, policy, now),
      })),
      policy, health: { up: r!.hours ? Math.min(1, up / r!.hours) : null, speeds: [...speeds].map(([kind, t]) => speedOf(kind, t)) }, servers: [...servers.values()],
      settingsSize: r!.size, people: { active: r!.active, admins: r!.admins }, success: await readSuccess(this.#db),
      backup: { ...host, drill: [host.drill, r!.drill].filter((x) => x !== null).toSorted((a, b) => Date.parse(a) - Date.parse(b)).at(-1) ?? null }, events: await this.#events(null),
    }
  }
}
