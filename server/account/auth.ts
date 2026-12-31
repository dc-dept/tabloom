import { half } from '../../shared/account/emails.ts'
import { PLAIN } from '../../shared/account/theme.ts'
import { createHash, randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto'
import { promisify } from 'node:util'
import type { Me } from '../../shared/types.ts'
import type pg from 'pg'
import type { Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { arrive, flagMoved } from './org.ts'
import { because } from '../access/trail.ts'
import { SignInError, type Identity } from './oidc.ts'

const derive = promisify<string, Buffer, number, ScryptOptions, Buffer>(scrypt)
const COST = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }

const SESSION_DAYS = 14
// 在公司停用帳號後，最多一天就不能再使用；重新登入通常只要按一下。
const COMPANY_SESSION_DAYS = 1
const INVITE_DAYS = 3
const MAX_FAILURES = 10
const FAILURE_WINDOW = 15 * 60_000

const hashToken = (token: string) => createHash('sha256').update(token).digest()
const newToken = () => randomBytes(32).toString('base64url')

async function hashPassword(password: string) {
  const salt = randomBytes(16)
  return `${salt.toString('base64')}:${(await derive(password, salt, 32, COST)).toString('base64')}`
}

async function checkPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(':').map((s) => Buffer.from(s, 'base64'))
  return timingSafeEqual(await derive(password, salt!, 32, COST), hash!)
}

// 帳號不存在時也做一次相同的計算，避免從回應時間猜出哪些 email 有帳號。
const DUMMY = `${randomBytes(16).toString('base64')}:${randomBytes(32).toString('base64')}`

function normalizeEmail(raw: string) {
  const email = half(raw).trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw new UserError('請輸入正確的 email。')
  return email
}

/** 平台的負責人只有這一次登入是系統管理員，所以寫在登入代碼裡；資料庫存的是整段代碼的雜湊，自己加上去不會有用。 */
const OWNER = 'owner.'

export class Auth {
  readonly #db: pg.Pool
  readonly #failures = new Map<string, { count: number; until: number }>()
  readonly #companySignIn: boolean
  readonly #passwords: boolean
  /** passwords 是 false 時只能由公司登入，不產生設定密碼的連結。 */
  constructor(db: pg.Pool, companySignIn = false, passwords = true) {
    this.#db = db
    this.#companySignIn = companySignIn
    this.#passwords = passwords
  }

  async login(rawEmail: string, password: string, ip: string) {
    const email = normalizeEmail(rawEmail)
    const key = `${ip} ${email}`
    const now = Date.now()
    for (const [k, f] of this.#failures) if (f.until < now) this.#failures.delete(k)
    const failure = this.#failures.get(key) ?? { count: 0, until: now + FAILURE_WINDOW }
    if (failure.count >= MAX_FAILURES) throw new UserError('嘗試次數太多，請 15 分鐘後再試。', 429)
    // 先計數再驗證，同時送出的多個請求才不會一起繞過上限。
    failure.count++
    this.#failures.set(key, failure)

    const { rows: [user] } = await this.#db.query<Me & { password_hash: string; active: boolean }>(
      'select id::text, email, admin, active, password_hash from tabloom.users where email = $1', [email])
    const ok = await checkPassword(password, user?.password_hash ?? DUMMY)
    if (!user || !ok || !user.active) throw new UserError('email 或密碼不正確。', 401)
    this.#failures.delete(key)
    return this.startSession(user.id)
  }

  async startSession(userId: string, days = SESSION_DAYS, owner = false) {
    const token = (owner ? OWNER : '') + newToken()
    await this.#db.query(`insert into tabloom.sessions values ($1, $2, now() + make_interval(days => $3))`, [hashToken(token), userId, days])
    return { token, maxAge: days * 86400 }
  }

  /** 用公司帳號登入；第一次會建立帳號，或連結到同一個 email 的帳號。登入本身不會得到任何資料庫。 */
  async loginWith({ issuer, subject, email: rawEmail, groups }: Identity, { owner = false, sameEmail = false }: { /** 平台上的負責人，這次登入能管理帳號；換人後就不再是。 */ owner?: boolean; /** 識別碼可能重新發給別人，所以 email 也要和當初一樣。 */ sameEmail?: boolean } = {}) {
    const find = async () => (await this.#db.query<{ id: string; email: string; active: boolean }>(
      'select id::text, email, active from tabloom.users where oidc_issuer = $1 and oidc_subject = $2', [issuer, subject])).rows[0]
    let user = await find()
    if (!user) {
      const email = rawEmail?.trim().toLowerCase()
      if (!email || !/^[^\s@]+@[^\s@]+$/.test(email)) throw new SignInError('email')
      // 已經連結到同一個登入服務的另一個人時不更改：email 可能是離職後重新發給別人的。
      // 換了登入服務則重新連結。密碼是沒有人知道的亂數，需要時再用邀請連結設定。
      await this.#db.query(
        `insert into tabloom.users as u (email, admin, password_hash, oidc_issuer, oidc_subject)
         values ($1, coalesce((select admin from tabloom.invites where email = $1 and expires_at > now()), false), $2, $3, $4)
         on conflict (email) do update set oidc_issuer = excluded.oidc_issuer, oidc_subject = excluded.oidc_subject
          where u.active and u.oidc_issuer is distinct from excluded.oidc_issuer`,
        [email, await hashPassword(newToken()), issuer, subject])
      user = await find()
      if (!user) {
        const { rows: [other] } = await this.#db.query<{ active: boolean }>('select active from tabloom.users where email = $1', [email])
        throw new SignInError(other?.active ? 'conflict' : 'inactive')
      }
    }
    if (!user.active) throw new SignInError('inactive')
    if (sameEmail && rawEmail?.trim().toLowerCase() !== user.email) {
      // 分不出是換了 email，還是帳號給了別人，所以先擋下；AI 那邊看不到 email，也要一起停。
      await this.#db.query(`with s as (delete from tabloom.sessions where user_id = $1), p as (update tabloom.programs set paused_at = now() where user_id = $1 and paused_at is null), ai as (update tabloom.users set display = display || '{"ai":"off"}' where id = $1) update tabloom.member_keys set expires_at = now() where user_id = $1 and expires_at > now()`, [user.id])
      throw new SignInError('changed')
    }
    // 沒有帶來任何部門時也要記下來，調走的人才會離開原本的群組。
    if (groups) await because('sign-in', () => arrive(this.#db, user.id, groups), user.email)
    return this.startSession(user.id, COMPANY_SESSION_DAYS, owner)
  }

  /** 公司登入服務認出來的人；還沒用過 tabloom 或已經停用時是 null。 */
  async known({ issuer, subject }: Pick<Identity, 'issuer' | 'subject'>): Promise<Me | null> {
    const { rows } = await this.#db.query<Me>('select id::text, email, admin from tabloom.users where oidc_issuer = $1 and oidc_subject = $2 and active', [issuer, subject])
    return rows[0] ?? null
  }

  async user(token: string): Promise<Me | null> {
    const { rows } = await this.#db.query<Me & { display: { toured?: Me['toured']; tour?: Me['tour']; practice?: unknown; lessons?: unknown; ai?: unknown } }>(
      `select u.id::text, u.email, u.admin, u.display from tabloom.sessions s join tabloom.users u on u.id = s.user_id
        where s.token_hash = $1 and s.expires_at > now() and u.active`, [hashToken(token)])
    if (!rows[0]) return null
    const { toured, tour, practice: _, lessons: __, ai: ___, ...display } = rows[0].display
    const me = { ...rows[0], display: { ...PLAIN, ...display }, ...(toured && { toured }), ...(tour && { tour }) }
    return token.startsWith(OWNER) ? { ...me, admin: true, owner: true } : me
  }

  async logout(token: string) {
    await this.#db.query('delete from tabloom.sessions where token_hash = $1', [hashToken(token)])
  }

  /** 這個 email 已經有帳號了嗎，畫面才說得出連結是新帳號還是重設密碼。 */
  async hasAccount(rawEmail: string) {
    return !!(await this.#db.query('select 1 from tabloom.users where email = $1', [normalizeEmail(rawEmail)])).rowCount
  }

  /** 建立邀請；對已經有帳號的人，同一個連結用來重設密碼。 */
  async invite(rawEmail: string, admin: boolean) {
    const email = normalizeEmail(rawEmail)
    const token = newToken()
    await this.#db.query(
      `insert into tabloom.invites values ($1, $2, $3, now() + make_interval(days => $4))
       on conflict (email) do update set token_hash = excluded.token_hash, admin = excluded.admin, expires_at = excluded.expires_at`,
      [email, hashToken(token), admin, INVITE_DAYS])
    return token
  }

  /** 找出同事的帳號；管理員可以直接邀請還沒有帳號的人，這時會附上設定連結。 */
  async colleague(rawEmail: string, admin: boolean): Promise<{ id: string; email: string; token: string | null }> {
    const email = normalizeEmail(rawEmail)
    const find = async () => (await this.#db.query<{ id: string; active: boolean; pending: boolean }>(
      `select id::text, active, u.oidc_subject is null and exists (select from tabloom.invites i where i.email = u.email) as pending
         from tabloom.users u where email = $1`, [email])).rows[0]
    let user = await find()
    if (user && !user.active) throw new UserError('這個帳號已經停用，請先請管理員啟用。', 409)
    if (!user && !admin) {
      throw new UserError(`這個 email 還沒有 tabloom 帳號，請先${this.#companySignIn ? '請對方用公司帳號登入一次，或' : ''}請管理員邀請。`, 404)
    }
    if (!user) {
      // 先放一組沒有人知道的密碼，對方用連結設定後才能登入。
      await this.#db.query(
        `insert into tabloom.users (email, admin, password_hash)
         values ($1, coalesce((select admin from tabloom.invites where email = $1), false), $2) on conflict (email) do nothing`,
        [email, await hashPassword(newToken())])
      user = { ...(await find())!, pending: true }
    }
    return { id: user.id, email, token: this.#passwords && admin && user.pending ? await this.invite(email, false) : null }
  }

  async inviteEmail(token: string) {
    const { rows: [invite] } = await this.#db.query<{ email: string }>(
      'select email from tabloom.invites where token_hash = $1 and expires_at > now()', [hashToken(token)])
    if (!invite) throw new UserError('這個連結已經失效，請管理員重新產生。', 404)
    return invite.email
  }

  async acceptInvite(token: string, password: string) {
    if (password.length < 10) throw new UserError('密碼至少要 10 個字元。')
    await this.inviteEmail(token)
    const hash = await hashPassword(password)
    // 刪除邀請與建立帳號在同一句完成，連結只能用一次。重設密碼不改變原本的管理員身分。
    const { rows: [user] } = await this.#db.query<{ id: string }>(
      `with used as (delete from tabloom.invites where token_hash = $1 and expires_at > now() returning email, admin)
       insert into tabloom.users (email, admin, password_hash) select email, admin, $2 from used
       on conflict (email) do update set password_hash = excluded.password_hash
       returning id::text`, [hashToken(token), hash])
    if (!user) throw new UserError('這個連結已經失效，請管理員重新產生。', 404)
    await this.#lockOut([user.id])
    return this.startSession(user.id)
  }

  async hasUsers() {
    const { rows } = await this.#db.query<{ found: boolean }>('select exists (select from tabloom.users) as found')
    return rows[0]!.found
  }

  async setActive(id: string, active: boolean) {
    const { rows: [was] } = await this.#db.query<{ active: boolean }>('select active from tabloom.users where id = $1', [id])
    await this.#change(id, 'active', active)
    if (!active) await this.#lockOut([id])
    // 離開過的人回來，以前個別開給他的不一定還適合，請負責人確認。
    else if (was && !was.active) await flagMoved(this.#db, [id], 'back')
  }

  async setAdmin(id: string, admin: boolean) {
    await this.#change(id, 'admin', admin)
  }

  /** 至少留一位還在用的系統管理員。先鎖住他們再數（count 會數完每一位），兩個人同時取消對方也不會一位都不剩。 */
  async #change(id: string, what: 'active' | 'admin', on: boolean) {
    const { rowCount } = await this.#db.query(
      `with admins as materialized (select id from tabloom.users where admin and active order by id for update)
       update tabloom.users set ${what} = $2 where id = $1
         and ($2 or not (admin and active) or (select count(*) from admins where id <> $1) > 0)`, [id, on])
    if (rowCount) return
    if ((await this.#db.query('select from tabloom.users where id = $1', [id])).rowCount) throw new UserError('至少要有一位系統管理員。請先把另一個人設為系統管理員。', 409)
    throw new UserError('找不到這位使用者。', 404)
  }

  /** 重設密碼或停用時，之前的登入與個人金鑰全部失效；別人可能趁登入時開了金鑰。 */
  async #lockOut(users: string[], db: Db = this.#db) {
    await db.query(`with sessions as (delete from tabloom.sessions where user_id = any($1)), keys as (delete from tabloom.member_keys where user_id = any($1)),
      -- 程式用的先停下來，不刪：本人回來可以恢復，不回來由管理者接手，程式不用改。
      programs as (update tabloom.programs set paused_at = now() where user_id = any($1) and paused_at is null), advice as (delete from tabloom.advice where user_id = any($1))
      delete from tabloom.key_changes where user_id = any($1) and state = 'waiting'`, [users])
  }

  /** 名單上第一次出現的人。沒有人知道密碼，之後用公司帳號或邀請連結登入。 */
  async register(tx: Db, emails: string[]): Promise<{ id: string; email: string }[]> {
    const hash = await hashPassword(newToken())
    return (await tx.query<{ id: string; email: string }>('insert into tabloom.users (email, password_hash) select unnest($1::text[]), $2 returning id::text, email', [emails.map(normalizeEmail), hash])).rows
  }

  /** 名單上寫著離職的人，馬上失效。系統管理員由呼叫的人先排除。 */
  async stop(tx: Db, users: string[]) {
    if (!users.length) return
    await tx.query('update tabloom.users set active = false where id = any($1) and not admin', [users])
    await this.#lockOut(users, tx)
  }
}
