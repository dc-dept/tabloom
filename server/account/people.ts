import type pg from 'pg'
import { isEmail, longEnough, matchPeople, mergePeople, type DirectoryState, type Match, type PeopleFound, type Person } from '../../shared/account/people.ts'
import type { Directory } from './directory.ts'
import { UserError } from '../errors.ts'

/** 同事的姓名、帳號與部門，用來找人；不是帳號，也不會因此得到任何權限。listed 是系統管理員貼上的，其他是登入或從公司目錄選到時記下的。 */
export const PEOPLE = `
  create table if not exists tabloom.people (
    email text primary key check (email = lower(email)),
    name text,
    account text,
    department text,
    listed boolean not null default false,
    at timestamptz not null default now()
  );
  -- 群組在公司裡的代號，由系統管理員貼上；不分大小寫，一個代號一組。
  alter table tabloom.groups add column if not exists code text;
  create unique index if not exists groups_code_key on tabloom.groups (lower(code));
`

const SHOWN = 8, LOOK = 60
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR
/** 一個人最多查幾次。貼名單時一個名字算一次，一分鐘要放得下一整份名單。 */
const LIMITS = [{ span: MINUTE, most: 500, again: '一分鐘後' }, { span: HOUR, most: 1500, again: '一小時後' }, { span: DAY, most: 3000, again: '明天' }]
/** 只打一部分時，一個人最多看到幾位不同的同事；看過的再出現不算。超過後只給打得完全相同的，貼名單照樣能用。 */
const MET = [{ span: HOUR, most: 300 }, { span: DAY, most: 1000 }]
/** 貼上的字太短（例如一個字或幾個數字）時不猜是誰，否則隨便貼一串就能抄走名單。 */
const GUESS = 3
/** 用過 tabloom 的人加上名冊；停用的不列。 */
const KNOWN = `(select coalesce(p.email, u.email) as email, p.name, p.account, p.department as dept from tabloom.people p full join tabloom.users u on u.email = p.email where u.active is distinct from false)`
const like = (word: string) => `%${word.replace(/[\\%_]/g, '\\$&')}%`

export class People {
  readonly #db: pg.Pool
  readonly #directory: Directory | null
  readonly #asked = new Map<string, { count: number; until: number }>()
  /** 誰只打一部分就看過哪些人，和第一次看到的時間。 */
  readonly #met = new Map<string, Map<string, number>>()
  constructor(db: pg.Pool, directory: Directory | null) { this.#db = db; this.#directory = directory }

  /** 能邀請別人的才能查：系統管理員，或管理某個資料庫的人。查太快的先擋下，免得整份名單被抄走。 */
  async allow(me: { id: string; admin: boolean }, cost = 1) {
    if (!me.admin && !(await this.#db.query('select from tabloom.databases where owner_id = $1 limit 1', [me.id])).rowCount) throw new UserError('管理資料庫的人才能找同事。', 403)
    const now = Date.now()
    for (const [k, a] of this.#asked) if (a.until < now) this.#asked.delete(k)
    const windows = LIMITS.map((l) => ({ ...l, key: `${me.id} ${l.span}`, a: this.#asked.get(`${me.id} ${l.span}`) ?? { count: 0, until: now + l.span } }))
    const full = windows.findLast(({ a, most }) => a.count + cost > most)
    if (full) throw new UserError(`查得太快了，請${full.again}再試。`, 429)
    for (const { key, a } of windows) { a.count += cost; this.#asked.set(key, a) }
  }

  /** 只打一部分找到的人，還能給這個人看幾位。 */
  #ration(me: string, near: Person[]): Person[] {
    const now = Date.now()
    for (const [id, met] of this.#met) { for (const [email, at] of met) if (at <= now - DAY) met.delete(email); if (!met.size) this.#met.delete(id) }
    const met = this.#met.get(me) ?? new Map<string, number>(), times = [...met.values()]
    let left = Math.min(...MET.map((m) => m.most - times.filter((at) => at > now - m.span).length))
    const shown = near.filter((p) => { if (met.has(p.email)) return true; if (left <= 0) return false; left--; met.set(p.email, now); return true })
    if (met.size) this.#met.set(me, met)
    return shown
  }

  async #known(typed: string): Promise<Person[]> {
    const words = typed.normalize('NFKC').toLowerCase().split(/[\s,]+/).filter(Boolean).slice(0, 6)
    if (!words.length) return []
    return (await this.#db.query<Person>(
      `select * from ${KNOWN} k where (select bool_and(replace(lower(concat_ws(chr(1), name, account, split_part(email, '@', 1))), ' ', '') like w) from unnest($1::text[]) w) or email like $3
        order by lower(coalesce(name, '')) = $2 or email = $2 or account = $2 or split_part(email, '@', 1) = $2 desc, name nulls last, email limit ${LOOK}`, [words.map(like), typed.trim().toLowerCase(), typed.includes('@') ? like(typed.trim().toLowerCase()).slice(1) : null])).rows
  }

  async #near(typed: string): Promise<Match> {
    const [known, company] = await Promise.all([this.#known(typed), this.#directory?.search(typed) ?? []])
    // 在 tabloom 停用的人，公司目錄還有也不列。
    const { rows: off } = company.length ? await this.#db.query<{ email: string }>('select email from tabloom.users where not active and email = any($1)', [company.map((p) => p.email)]) : { rows: [] }
    return matchPeople(mergePeople(known, company.filter((p) => !off.some((o) => o.email === p.email))), typed)
  }

  async #stopped(email: string) { return !!(await this.#db.query('select from tabloom.users where not active and email = $1', [email])).rowCount }

  get directory(): DirectoryState { return this.#directory?.state ?? 'off' }

  /** 邊打邊找。 */
  async search(typed: string, me: string): Promise<PeopleFound> {
    const { exact, near } = await this.#near(typed), all = [...exact, ...near]
    const first = all.slice(0, SHOWN), people = [...first.slice(0, exact.length), ...this.#ration(me, first.slice(exact.length))]
    return { people, more: all.length > people.length, directory: this.directory }
  }

  /** 貼上的一串，一個一個對；順序和問的一樣。 */
  async find(items: string[], me: string): Promise<{ found: Match[]; directory: DirectoryState }> {
    const found: Match[] = new Array(items.length)
    let next = 0
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let i; (i = next++) < items.length;) {
        const q = items[i]!, email = q.trim().toLowerCase()
        if (isEmail(email)) {
          const { rows } = await this.#db.query<Person>(`select * from ${KNOWN} k where email = $1`, [email])
          const company = rows[0]?.name ? [] : await this.#directory?.byEmail(email) ?? []
          found[i] = { exact: mergePeople(rows, company.length && await this.#stopped(email) ? [] : company), near: [] }
        } else { const { exact, near } = await this.#near(q); found[i] = { exact: exact.slice(0, SHOWN), near: longEnough(q) && /\p{L}/u.test(q) ? this.#ration(me, near.slice(0, GUESS)) : [] } }
      }
    }))
    return { found, directory: this.directory }
  }

  /** 已經知道 email 的人叫什麼名字：只回答和自己在同一個資料庫的，或自己能查的。 */
  async names(me: { id: string; admin: boolean }, emails: string[]): Promise<Person[]> {
    return (await this.#db.query<Person>(
      `select p.email, p.name, p.account, p.department as dept from tabloom.people p left join tabloom.users u on u.email = p.email
        where p.email = any($1) and p.name is not null and ($3 or u.id = $2 or exists (
          with mine as (select database_id from tabloom.members where user_id = $2 union select id from tabloom.databases where owner_id = $2)
          select from mine where database_id in (select database_id from tabloom.members where user_id = u.id union select id from tabloom.databases where owner_id = u.id)))`,
      [emails.map((e) => e.toLowerCase()), me.id, me.admin])).rows
  }

  /** 記下這個人的名字；沒有的不蓋掉原本的。 */
  async remember(people: Person[], listed = false) {
    for (let i = 0; i < people.length; i += 1000) {
      const part = people.slice(i, i + 1000)
      await this.#db.query(
        `insert into tabloom.people as p (email, name, account, department, listed) select e, n, a, d, $5 from unnest($1::text[], $2::text[], $3::text[], $4::text[]) t (e, n, a, d)
         on conflict (email) do update set name = coalesce(excluded.name, p.name), account = coalesce(excluded.account, p.account), department = coalesce(excluded.department, p.department), listed = p.listed or excluded.listed, at = now()`,
        [part.map((p) => p.email), part.map((p) => p.name), part.map((p) => p.account), part.map((p) => p.dept), listed])
    }
  }

  /** 剛邀請的人還沒登入過，先從公司目錄把名字記下來。查不到也不影響邀請。 */
  async met(emails: string[]) {
    if (!this.#directory) return
    try {
      const { rows } = await this.#db.query<{ email: string }>('select e as email from unnest($1::text[]) e where not exists (select from tabloom.people p where p.email = e and p.name is not null)', [emails.map((e) => e.trim().toLowerCase())])
      for (const { email } of rows) await this.remember(await this.#directory.byEmail(email))
    } catch (e) { console.error(`記不下同事的名字：${(e as Error).message}`) }
  }

  // ---- 名冊（系統管理員） ----

  async book(): Promise<{ listed: number; named: number; directory: DirectoryState }> {
    const { rows: [r] } = await this.#db.query<{ listed: number; named: number }>(`select count(*) filter (where listed)::int as listed, count(*) filter (where name is not null)::int as named from tabloom.people`)
    return { ...r!, directory: await this.#directory?.check() ?? 'off' }
  }

  async fill(people: Person[]) {
    const bad = people.find((p) => !isEmail(p.email))
    if (bad) throw new UserError(`「${bad.email}」不是正確的 email。`)
    await this.remember(mergePeople(people.map((p) => ({ ...p, email: p.email.toLowerCase() }))), true)
  }

  async clear() { await this.#db.query('delete from tabloom.people where listed') }
}
