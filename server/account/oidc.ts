import * as client from 'openid-client'
import { Secrets } from '../secrets.ts'
import { within } from '../site.ts'

export interface OidcOptions {
  /** 登入服務的位址，例如 https://sso.example.com/realms/example。 */
  issuer: string
  clientId: string
  clientSecret: string
  /** 登入服務沒有標示 email 已驗證時也相信它。只有使用者不能自己改 email 時才能開啟。 */
  trustEmail?: boolean
  /** 登入服務把部門或群組放在哪個欄位，例如 groups。沒有設定就不讀。 */
  groupsClaim?: string
}

/** 登入服務確認過的身分；email 是 null 表示沒有提供，或不能相信。 */
export interface Identity { issuer: string; subject: string; email: string | null; /** 所屬的部門或群組；沒有設定要讀時是 undefined。 */ groups?: string[]; /** 姓名、帳號與部門，用來找人；有給才有。 */ name?: string | null; account?: string | null; dept?: string | null }

export const textIn = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, 200) : null)

/** 登入服務給的姓名；中文的姓在前面。 */
export function nameIn(claims: Record<string, unknown>): string | null {
  const first = textIn(claims.given_name), last = textIn(claims.family_name)
  return first && last && /\p{Script=Han}/u.test(first + last) ? last + first : textIn(claims.name)
}

/** 有的服務給一段文字，有的給一份清單；其他寫法一律當成沒有。 */
export const groupsIn = (value: unknown) =>
  [...new Set((Array.isArray(value) ? value : [value]).flatMap((v) => (typeof v === 'string' && v.trim() && v.length <= 200 ? [v.trim()] : [])))].slice(0, 500)

/** 畫面依代碼顯示說明；不把文字放進網址，才不會被人用來顯示假訊息。 */
type SignInProblem = 'unavailable' | 'cancelled' | 'expired' | 'failed' | 'email' | 'conflict' | 'inactive' | 'changed'
export class SignInError extends Error {
  readonly problem: SignInProblem
  constructor(problem: SignInProblem, cause?: unknown) {
    super(problem, { cause })
    this.problem = problem
  }
}

/** 給維護的人看的原因；只取訊息，不把憑證內容寫進紀錄。 */
export function explain(e: unknown): string {
  if (!(e instanceof Error)) return String(e)
  const { error, error_description: detail } = e as { error?: unknown; error_description?: unknown }
  return [e.message, error, detail, e.cause instanceof Error && explain(e.cause)].filter(Boolean).join(' / ')
}

/** 登入途中要記住的內容，加密後放在使用者的 cookie。 */
interface Flow { state: string; nonce: string; verifier: string; to: string; until: number }

export const FLOW_SECONDS = 600
export const CALLBACK = '/api/auth/oidc/callback'

const isLocal = (host: string) => ['localhost', '127.0.0.1', '[::1]'].includes(host)

/** 用標準的 OpenID Connect 登入，不限定哪一套服務。 */
export class Oidc {
  readonly #options: OidcOptions
  readonly #issuer: URL
  readonly #redirect: URL
  readonly #secrets: Secrets
  get groupsClaim() { return this.#options.groupsClaim ?? null }
  #config: Promise<client.Configuration> | null = null
  /** 最近一次登入時給了哪些欄位；只有名稱，沒有內容。 */
  fields: string[] = []

  constructor(options: OidcOptions, secret: string, url: string) {
    if (!URL.canParse(options.issuer)) throw new Error('OIDC_ISSUER 要是完整的網址，例如 https://sso.example.com/realms/example。')
    this.#issuer = new URL(options.issuer)
    // 密鑰與使用者資料會經過這條連線，只有本機測試可以不加密。
    if (this.#issuer.protocol !== 'https:' && !isLocal(this.#issuer.hostname)) throw new Error('OIDC_ISSUER 要用 https。')
    this.#options = options
    this.#redirect = within(url, CALLBACK)
    this.#secrets = new Secrets(secret, 'tabloom oidc sign-in')
  }

  /** 第一次用到時才讀取登入服務的設定；失敗時下次再試，所以登入服務晚點啟動也沒關係。 */
  async connect() {
    const { clientId, clientSecret } = this.#options
    this.#config ??= client.discovery(this.#issuer, clientId, clientSecret, undefined, {
      timeout: 10,
      // 除了 https，再驗一次身分憑證的簽章。
      execute: [client.enableNonRepudiationChecks, ...(this.#issuer.protocol === 'http:' ? [client.allowInsecureRequests] : [])],
    })
    try {
      return await this.#config
    } catch (e) {
      this.#config = null
      throw new SignInError('unavailable', e)
    }
  }

  /** 開始登入：回傳要前往的網址，與要放進 cookie 的內容。to 是登入後要回到的 # 位置。 */
  async begin(to: string) {
    const config = await this.connect()
    const flow: Flow = {
      state: client.randomState(), nonce: client.randomNonce(), verifier: client.randomPKCECodeVerifier(),
      to, until: Date.now() + FLOW_SECONDS * 1000,
    }
    const url = client.buildAuthorizationUrl(config, {
      redirect_uri: this.#redirect.href, scope: 'openid email', state: flow.state, nonce: flow.nonce,
      code_challenge: await client.calculatePKCECodeChallenge(flow.verifier), code_challenge_method: 'S256',
    })
    return { url: url.href, cookie: this.#secrets.encrypt(JSON.stringify(flow), 'flow').toString('base64url') }
  }

  /** 從登入服務回來：確認是同一個瀏覽器開始的登入，再換取身分。 */
  async finish(search: string, cookie: string | undefined): Promise<{ identity: Identity; to: string; idToken: string }> {
    const flow = this.#read(cookie)
    if (!flow || flow.until < Date.now()) throw new SignInError('expired')
    const config = await this.connect()
    const current = new URL(this.#redirect)
    current.search = search
    try {
      const tokens = await client.authorizationCodeGrant(config, current, {
        expectedState: flow.state, expectedNonce: flow.nonce, pkceCodeVerifier: flow.verifier, idTokenExpected: true,
      })
      const claims = tokens.claims()!
      // 有些服務只在 userinfo 提供 email。
      const { groupsClaim } = this.#options, lacks = claims.email === undefined || (groupsClaim !== undefined && claims[groupsClaim] === undefined)
      const more: Record<string, unknown> = lacks && config.serverMetadata().userinfo_endpoint ? await client.fetchUserInfo(config, tokens.access_token, claims.sub) : {}
      this.fields = [...new Set([...Object.keys(claims), ...Object.keys(more)])].sort()
      const { email, email_verified: verified } = claims.email === undefined ? more : claims
      const usable = typeof email === 'string' && (verified === true || this.#options.trustEmail)
      return { identity: { issuer: claims.iss, subject: claims.sub, email: usable ? email as string : null, ...(groupsClaim !== undefined && { groups: groupsIn(claims[groupsClaim] ?? more[groupsClaim]) }), name: nameIn({ ...more, ...claims }), account: textIn(claims.preferred_username ?? more.preferred_username)?.toLowerCase() ?? null }, to: flow.to, idToken: tokens.id_token! }
    } catch (e) {
      throw new SignInError(e instanceof client.AuthorizationResponseError && e.error === 'access_denied' ? 'cancelled' : 'failed', e)
    }
  }

  /**
   * 登出登入服務的網址；不支援時是 null。只登出 tabloom 的話，下次會直接用同一個公司帳號登入，沒辦法換人。
   * 登出後回到同一個回呼網址，登入服務就不必另外登記。沒有 idToken 時，登入服務會先請使用者確認。
   */
  async end(idToken: string | undefined): Promise<string | null> {
    const config = await this.connect()
    if (!config.serverMetadata().end_session_endpoint) return null
    return client.buildEndSessionUrl(config, { post_logout_redirect_uri: this.#redirect.href, ...(idToken && { id_token_hint: idToken }) }).href
  }

  #read(cookie: string | undefined): Flow | null {
    try {
      return cookie ? JSON.parse(this.#secrets.decrypt(Buffer.from(cookie, 'base64url'), 'flow')) : null
    } catch {
      return null
    }
  }
}
