import type { DirectoryState, Person } from '../shared/people.ts'

/** 從公司的登入服務（Keycloak）查同事。只查，不改；帳號要有 realm-management 的 view-users。說明見 docs/people.md。 */
export interface DirectoryOptions { /** 例如 https://sso.example.com/realms/example。 */ issuer: string; clientId: string; clientSecret: string }

const KEEP = 60_000, WAIT = 4000, REST = 30_000
const text = (v: unknown) => { const one = Array.isArray(v) ? v[0] : v; return typeof one === 'string' && one.trim() ? one.trim().slice(0, 200) : null }
const HAN = /\p{Script=Han}/u

/** 登入服務回答的一位；停用或沒有 email 的不算。 */
export function personOf(u: Record<string, unknown>): Person | null {
  const email = text(u.email)?.toLowerCase(), more = (u.attributes ?? {}) as Record<string, unknown>
  if (!email?.includes('@') || u.enabled === false) return null
  const [first, last] = [text(u.firstName), text(u.lastName)]
  const joined = !first || !last ? first ?? last : HAN.test(first + last) ? last + first : `${first} ${last}`
  return { email, name: text(more.displayName) ?? joined, account: text(u.username)?.toLowerCase() ?? null, dept: text(more.department) }
}

/** Keycloak 把姓和名分開比對，所以「陳怡君」要另外拆成「陳」「怡君」再找一次。 */
export function phrasesOf(typed: string): string[] {
  // 星號、引號與「id:」這類開頭在那邊有特別的意思。
  const words = typed.replace(/["*%\\:]/g, ' ').split(/[\s,]+/).filter(Boolean), one = words.length === 1 ? words[0]! : ''
  const wild = (list: string[]) => list.map((w) => `*${w}*`).join(' ')
  if (!words.length) return []
  const cuts = /^\p{Script=Han}{2,4}$/u.test(one) ? (one.length === 4 ? [1, 2] : [1]) : []
  return [wild(words), ...cuts.map((n) => wild([one.slice(0, n), one.slice(n)]))]
}

export class Directory {
  readonly #options: DirectoryOptions
  readonly #users: string
  readonly #found = new Map<string, { until: number; people: Promise<Person[]> }>()
  #token: { value: string; until: number } | null = null
  #rest = 0
  state: DirectoryState = 'on'

  constructor(options: DirectoryOptions) {
    const issuer = options.issuer.replace(/\/+$/, ''), m = /^(https?:\/\/.+)\/realms\/([^/]+)$/.exec(issuer)
    if (!m) throw new Error('DIRECTORY=keycloak 要用 Keycloak 登入，網址要像 https://sso.example.com/realms/example。')
    this.#options = { ...options, issuer }
    this.#users = `${m[1]}/admin/realms/${m[2]}/users`
  }

  async #bearer() {
    if (this.#token && this.#token.until > Date.now()) return this.#token.value
    const { issuer, clientId, clientSecret } = this.#options
    const res = await fetch(`${issuer}/protocol/openid-connect/token`, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(WAIT), body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }) })
    // 帳號不能用服務的身分登入（沒有開 Service accounts）時是 400 或 401。
    if (res.status === 400 || res.status === 401) throw new Denied(`拿不到服務的票（${res.status}）`)
    const body = await res.json() as { access_token?: unknown; expires_in?: unknown }
    if (!res.ok || typeof body.access_token !== 'string') throw new Error(`拿不到服務的票（${res.status}）`)
    this.#token = { value: body.access_token, until: Date.now() + (Number(body.expires_in) || 60) * 1000 - 20_000 }
    return this.#token.value
  }

  async #ask(params: Record<string, string>): Promise<Person[]> {
    const query = new URLSearchParams({ ...params, enabled: 'true', briefRepresentation: 'false' })
    const get = async () => fetch(`${this.#users}?${query}`, { headers: { authorization: `Bearer ${await this.#bearer()}` }, redirect: 'error', signal: AbortSignal.timeout(WAIT) })
    let res = await get()
    if (res.status === 401) { this.#token = null; res = await get() }
    if (res.status === 401 || res.status === 403) { this.#token = null; throw new Denied(`沒有查詢同事的權限（${res.status}）`) }
    if (!res.ok) throw new Error(`查不到同事（${res.status}）`)
    const list = await res.json() as unknown
    return Array.isArray(list) ? list.flatMap((u) => personOf(u as Record<string, unknown>) ?? []) : []
  }

  /** 查不到時回空的，並記在 state；剛失敗過就先不問，免得每打一個字都要等。 */
  async #safe(key: string, run: () => Promise<Person[]>): Promise<Person[]> {
    const now = Date.now()
    if (this.#rest > now) return []
    for (const [k, f] of this.#found) if (f.until < now) this.#found.delete(k)
    if (this.#found.size > 2000) this.#found.clear()
    const was = this.#found.get(key)?.people ?? run()
    this.#found.set(key, { until: now + KEEP, people: was })
    try {
      const people = await was
      this.state = 'on'
      return people
    } catch (e) {
      this.#found.delete(key)
      if (this.#rest <= now) console.error(`公司目錄：${(e as Error).message}`)
      this.#rest = Date.now() + REST
      this.state = e instanceof Denied ? 'denied' : 'down'
      return []
    }
  }

  search(typed: string, max: number) {
    return this.#safe(`s${max} ${typed.toLowerCase()}`, async () => (await Promise.all(phrasesOf(typed).map((search) => this.#ask({ search, max: String(max) })))).flat())
  }

  byEmail(email: string) { return this.#safe(`e ${email}`, async () => (await this.#ask({ email, exact: 'true', max: '2' })).filter((p) => p.email === email)) }

  /** 管理員看的狀態：真的問一次。 */
  async check(): Promise<DirectoryState> { this.#rest = 0; await this.#safe(`check ${Date.now()}`, () => this.#ask({ max: '1' })); return this.state }
}
class Denied extends Error {}
