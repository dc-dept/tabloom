import type { IncomingHttpHeaders } from 'node:http'
import { UserError } from '../errors.ts'
import { groupsIn, SignInError, textIn, type Identity } from '../account/oidc.ts'

// 放在公司的應用程式平台裡執行。平台負責登入，並把 tabloom 放在它網站的某個路徑底下。
// 各平台用的名稱不同，所以全部由設定（PLATFORM）提供，程式裡不寫死。說明見 docs/platform.md。

export interface PlatformOptions {
  /** 平台打開 tabloom 時，一次性的票放在網址的哪個參數。換成身分時，也用這個名稱送出。 */
  launch: string
  /** 平台的登入服務（OAuth 2.0），以及 tabloom 在那裡的帳密。 */
  authority: string
  clientId: string
  clientSecret: string
  /** 使用者的票上寫的發行者；沒有設定就不檢查。 */
  issuer?: string
  /** 把一次性的票換成身分的網址。 */
  redeem: string
  /** 換到的身分裡，部門放在哪裡，例如 ad.department；沒有設定就不讀。 */
  groups?: string
  /** 換到的身分裡，使用者證明放在哪個欄位；替本人呼叫平台上其他服務時要帶。沒有設定就不讀。 */
  proof?: string
  /** 平台上回答問題的 AI 助手叫什麼名字；設定以後，畫面不再放「問問看」，改請人去問它。 */
  expert?: string
  /** 平台的 AI 看得到的和本人一樣，不必再勾選表格；沒有設定時，本人要先選好開放哪些。 */
  sameAccess?: boolean
  /** 本人可以讓平台的 AI 直接寫入；tabloom 分不出是哪個 AI 來的，所以只有放虛構資料的地方才設。 */
  autoWrite?: boolean
  /** 平台的 AI 替某個人呼叫時，他的票放在哪個標頭。 */
  userToken: string
  /** 平台給每個請求的編號放在哪個標頭。 */
  requestId: string
  /** 錯誤代碼的開頭，以及 source 要寫什麼。 */
  errorPrefix: string
  errorSource: string
}

type Env = Record<string, string | undefined>
const NAMES = ['launch', 'userToken', 'requestId', 'errorPrefix', 'errorSource'] as const
const VARIABLES = ['authority', 'clientId', 'clientSecret', 'redeem'] as const

/** PLATFORM 是一段 JSON：名稱直接寫，網址與密鑰寫的是平台放在哪個環境變數。沒有設定時是 null。 */
export function platformFromEnv(env: Env): PlatformOptions | null {
  if (!env.PLATFORM) return null
  let given: Record<string, unknown>
  try { given = JSON.parse(env.PLATFORM) as Record<string, unknown> } catch { throw new Error('PLATFORM 不是正確的 JSON。') }
  const text = (key: string) => {
    const value = given?.[key]
    if (typeof value !== 'string' || !value) throw new Error(`PLATFORM 少了「${key}」。`)
    return value
  }
  const variable = (key: string) => {
    const value = env[text(key)]
    if (!value) throw new Error(`PLATFORM 的「${key}」要用環境變數 ${text(key)}，但它沒有內容。`)
    return value
  }
  const options = Object.fromEntries([...NAMES.map((k) => [k, text(k)]), ...VARIABLES.map((k) => [k, variable(k)])]) as unknown as PlatformOptions
  if (!/^\w+$/.test(options.launch)) throw new Error('PLATFORM 的「launch」只能用英文、數字與底線。')
  for (const key of ['authority', 'redeem'] as const) if (!URL.canParse(options[key])) throw new Error(`PLATFORM 的「${key}」要是完整的網址。`)
  if (given.groups !== undefined && (typeof given.groups !== 'string' || !/^[\w-]+(\.[\w-]+)*$/.test(given.groups))) throw new Error('PLATFORM 的「groups」要是欄位的名稱，例如 ad.department。')
  if (given.proof !== undefined && (typeof given.proof !== 'string' || !/^\w+$/.test(given.proof))) throw new Error('PLATFORM 的「proof」要是欄位的名稱。')
  if (given.expert !== undefined && (typeof given.expert !== 'string' || !given.expert.trim())) throw new Error('PLATFORM 的「expert」要是助手的名稱；不要用時把這一項拿掉。')
  if (given.sameAccess !== undefined && typeof given.sameAccess !== 'boolean') throw new Error('PLATFORM 的「sameAccess」只能是 true 或 false。')
  if (given.autoWrite !== undefined && typeof given.autoWrite !== 'boolean') throw new Error('PLATFORM 的「autoWrite」只能是 true 或 false。')
  return { ...options, ...(given.autoWrite === true && { autoWrite: true }), ...(given.proof !== undefined && { proof: given.proof as string }), ...(given.sameAccess === true && { sameAccess: true }), ...(given.expert !== undefined && { expert: (given.expert as string).trim() }), ...(given.groups !== undefined && { groups: given.groups as string }), authority: options.authority.replace(/\/+$/, ''), userToken: options.userToken.toLowerCase(), requestId: options.requestId.toLowerCase(),
    // 寫了卻沒有內容時不啟動，免得以為有檢查。
    ...(given.issuer !== undefined && { issuer: variable('issuer') }) }
}

const headerOf = (headers: IncomingHttpHeaders, name: string) => { const v = headers[name]; return typeof v === 'string' ? v : '' }
const record = (v: unknown) => (v && typeof v === 'object' ? v as Record<string, unknown> : {})
/** 帳號的大小寫不同也是同一個人。 */
const accountOf = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase() : '')

/** 每種錯誤的代碼，以及建議對方怎麼做。 */
const KINDS: Record<number, [code: string, action: string]> = {
  400: ['BAD_REQUEST', 'fix_input'], 401: ['NOT_SIGNED_IN', 'relaunch'], 403: ['NOT_ALLOWED', 'stop'], 404: ['NOT_FOUND', 'fix_input'], 409: ['CONFLICT', 'fix_input'],
  413: ['TOO_LARGE', 'fix_input'], 429: ['TOO_MANY', 'retry'], 503: ['BUSY', 'retry'],
}

export class Platform {
  readonly #options: PlatformOptions
  #service: { token: string; until: number } | null = null
  constructor(options: PlatformOptions) { this.#options = options }

  /** 最近一次換到的身分有哪些欄位；只有名稱，沒有內容。 */
  fields: string[] = []
  get groupsClaim() { return this.#options.groups ?? null }
  get launch() { return this.#options.launch }
  get expert() { return this.#options.expert ?? null }
  get sameAccess() { return this.#options.sameAccess === true }
  get autoWrite() { return this.#options.autoWrite === true }
  get userTokenHeader() { return this.#options.userToken }

  /** 平台統計與轉告錯誤時要看的欄位。編號要原樣帶回去。 */
  failure(headers: IncomingHttpHeaders, status: number, message: string, code?: string) {
    const [name, action] = KINDS[status] ?? (status < 500 ? KINDS[400]! : ['FAILED', 'contact_owner'])
    const id = headerOf(headers, this.#options.requestId)
    return { code: this.#options.errorPrefix + (code ?? name), source: this.#options.errorSource, action, userMessage: message, requestId: id.length <= 64 ? id : '' }
  }

  async #post(url: string, body: string, headers: Record<string, string>) {
    try {
      const res = await fetch(url, { method: 'POST', body, headers, redirect: 'error', signal: AbortSignal.timeout(10_000) })
      return { status: res.status, body: record(await res.json().catch(() => null)) }
    } catch (e) {
      throw new SignInError('unavailable', e)
    }
  }

  /** 送出帳密的表單；密鑰只送到平台的登入服務。 */
  #ask(path: string, fields: Record<string, string>) {
    const { authority, clientId, clientSecret } = this.#options
    return this.#post(`${authority}/protocol/openid-connect/${path}`, new URLSearchParams({ ...fields, client_id: clientId, client_secret: clientSecret }).toString(),
      { 'content-type': 'application/x-www-form-urlencoded' })
  }

  /** 證明自己是 tabloom 的票；快到期才重拿。 */
  async serviceToken() {
    if (this.#service && this.#service.until > Date.now()) return this.#service.token
    const { status, body } = await this.#ask('token', { grant_type: 'client_credentials' })
    if (status !== 200 || typeof body.access_token !== 'string') throw new SignInError('unavailable', new Error(`拿不到服務的票（${status}）`))
    this.#service = { token: body.access_token, until: Date.now() + (Number(body.expires_in) || 60) * 1000 - 30_000 }
    return this.#service.token
  }

  /** 對方說服務的票不能用時，下次重拿。 */
  forgetService() { this.#service = null }

  /** 問登入服務這張票是誰的；失效、別處發的或不是真人時是 null。 */
  async #holder(token: string) {
    const { status, body } = await this.#ask('token/introspect', { token })
    if (status !== 200) throw new SignInError('unavailable', new Error(`登入服務沒有回答這張票是誰的（${status}）`))
    const account = accountOf(body.preferred_username ?? body.username)
    if (body.active !== true || !account || account.startsWith('service-account-')) return null
    if (this.#options.issuer && body.iss !== this.#options.issuer) return null
    // sub 是登入服務給的編號，帳號重新發給別人時會不同；沒有時只好用帳號認人。
    return { account, id: typeof body.sub === 'string' && body.sub ? body.sub : null }
  }

  /** 用打開 tabloom 時的一次性的票，問平台這是誰。owner 是這個應用程式的負責人；byName 是只能用帳號認人。 */
  async redeem(ticket: string): Promise<{ identity: Identity; owner: boolean; byName: boolean; /** 使用者證明，只能留在伺服器。 */ proof: string | null }> {
    const ask = async () => this.#post(this.#options.redeem, JSON.stringify({ [this.#options.launch]: ticket }),
      { 'content-type': 'application/json', authorization: `Bearer ${await this.serviceToken()}` })
    let answer = await ask()
    if (answer.status === 401) { this.#service = null; answer = await ask() }
    const { status, body } = answer
    if (status === 429 || status >= 500 || status === 401) throw new SignInError('unavailable', new Error(`平台沒有回答這是誰（${status}）`))
    if (status !== 200) throw new SignInError('expired', new Error(`票不能用（${status}）`))
    const person = record(body.ad)
    this.fields = Object.entries(body).flatMap(([k, v]) => (k === 'access_token' ? [] : v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v).map((x) => `${k}.${x}`) : [k])).sort()
    const account = accountOf(body.username)
    if (!account) throw new SignInError('failed', new Error('平台沒有提供帳號'))
    // 平台同時給了他自己的票時，用裡面的編號認人，之後 AI 帶著同一種票來才對得上。
    const holder = typeof body.access_token === 'string' && body.access_token ? await this.#holder(body.access_token) : undefined
    if (holder === null || (holder && holder.account !== account)) throw new SignInError('failed', new Error('平台給的帳號和票對不上'))
    // 不用 UPN：它長得像 email，卻可能和別人的 email 相同。
    const email = ['email', 'mail'].map((k) => person[k]).find((v): v is string => typeof v === 'string' && v.includes('@')) ?? null
    return { identity: { issuer: this.#options.authority, subject: holder?.id ?? account, email, account, name: ['displayName', 'display_name', 'name', 'cn'].map((k) => textIn(person[k])).find(Boolean) ?? null, dept: textIn(person.department), ...(this.#options.groups !== undefined && { groups: groupsIn(this.#options.groups.split('.').reduce<unknown>((v, k) => record(v)[k], body)) }) }, owner: Array.isArray(body.roles) && body.roles.includes('owner'), byName: !holder?.id || accountOf(holder.id) === account, proof: this.#options.proof && typeof body[this.#options.proof] === 'string' ? body[this.#options.proof] as string : null }
  }

  /** 平台的 AI 正在替誰做事；沒有帶票、票失效或不是真人時是 null。每次都問，所以在公司登出後馬上失效。 */
  async person(headers: IncomingHttpHeaders): Promise<(Pick<Identity, 'issuer' | 'subject'> & { /** 只有帳號，之後可能重新發給別人。 */ byName: boolean }) | null> {
    const token = headerOf(headers, this.#options.userToken)
    if (!token) return null
    const holder = await this.#holder(token).catch(() => { throw new UserError('現在連不上平台的登入服務，請稍後再試。', 503) })
    return holder && { issuer: this.#options.authority, subject: holder.id ?? holder.account, byName: !holder.id || accountOf(holder.id) === holder.account }
  }
}
