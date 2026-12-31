import type { Wish } from '../../shared/platform/feedback.ts'
import { SignInError } from '../account/oidc.ts'
import type { Platform } from './platform.ts'

// 平台上另一個專門收需求的服務。同事的意見用本人的身分放過去當草稿，他打開看過、自己送出才算數；
// 合併、分派與進度都由那個服務負責，tabloom 不另存一份。服務是哪一個、工具叫什麼，全部由設定（WISHES）提供。

export interface WishesOptions {
  /** 給同事看的名稱。 */
  name: string
  /** 平台轉接那個服務的 MCP 網址。 */
  url: string
  /** 使用者證明放在哪個標頭。 */
  proofHeader: string
  /** 放草稿與查進度的工具。 */
  draft: string
  list: string
}

/** WISHES 是一段 JSON；url 寫的是環境變數的名稱，其他直接寫。沒有設定時是 null，意見照原本的方式收。 */
export function wishesFromEnv(env: Record<string, string | undefined>): WishesOptions | null {
  if (!env.WISHES) return null
  let given: Record<string, unknown>
  try { given = JSON.parse(env.WISHES) as Record<string, unknown> } catch { throw new Error('WISHES 不是正確的 JSON。') }
  const text = (key: string) => {
    const value = given?.[key]
    if (typeof value !== 'string' || !value) throw new Error(`WISHES 少了「${key}」。`)
    return value
  }
  const url = env[text('url')]
  if (!url || !URL.canParse(url)) throw new Error(`WISHES 的「url」要用環境變數 ${text('url')}，內容要是完整的網址。`)
  return { name: text('name'), url, proofHeader: text('proofHeader').toLowerCase(), draft: text('draft'), list: text('list') }
}

const record = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const words = (v: unknown, most: number) => (typeof v === 'string' ? v.slice(0, most) : '')

/** 平台可能直接回 JSON，也可能用事件串流包著。 */
function answerIn(text: string): Record<string, unknown> {
  const pieces = text.trimStart().startsWith('{') ? [text] : text.split(/\r?\n\r?\n/).map((e) => e.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n'))
  for (const piece of pieces) {
    try {
      const message = record(JSON.parse(piece))
      if ('result' in message || 'error' in message) return message
    } catch { /* 不是回答的那一段 */ }
  }
  throw new Error('看不懂回答')
}

/** 使用者證明最多用這麼久，到期要從平台重新打開。 */
const PROOF_HOURS = 24

export class Wishes {
  readonly #options: WishesOptions
  readonly #platform: Platform
  readonly #home: string
  /** 只留在記憶體，不寫進資料庫。 */
  readonly #proofs = new Map<string, { proof: string; until: number }>()
  constructor(options: WishesOptions, platform: Platform, home: string) { this.#options = options; this.#platform = platform; this.#home = new URL(home).origin }

  get name() { return this.#options.name }

  /** 每次從平台打開都換成新的；這次沒有給，就不能沿用以前的。 */
  remember(user: string, proof: string | null) {
    const now = Date.now()
    for (const [id, kept] of this.#proofs) if (kept.until <= now) this.#proofs.delete(id)
    if (proof) this.#proofs.set(user, { proof, until: now + PROOF_HOURS * 3_600_000 })
    else this.#proofs.delete(user)
  }

  async #call(user: string, name: string, args: object): Promise<Record<string, unknown>> {
    const kept = this.#proofs.get(user)
    if (!kept || kept.until <= Date.now()) throw new SignInError('expired', new Error('沒有使用者證明'))
    const ask = async () => fetch(this.#options.url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${await this.#platform.serviceToken()}`, [this.#options.proofHeader]: kept.proof },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    })
    let res = await ask()
    if (res.status === 401) { this.#platform.forgetService(); res = await ask() }
    if (!res.ok) throw new Error(`回應 ${res.status}`)
    const { result, error } = answerIn(await res.text())
    if (error) throw new Error(`協定錯誤 ${Number(record(error).code) || ''}`)
    const { isError, structuredContent, content } = record(result)
    let data = record(structuredContent)
    // 有些轉接只留文字。
    if (!structuredContent && Array.isArray(content)) try { data = record(JSON.parse(words(record(content[0]).text, 1_000_000))) } catch { /* 下面當作沒有內容 */ }
    if (isError) throw new Error(`工具沒有做到 ${words(data.code, 80)}`)
    return data
  }

  /** 只給同一個平台上的網址，免得把人帶到別的地方。 */
  #link(v: unknown): string | null {
    return typeof v === 'string' && URL.canParse(v) && new URL(v).origin === this.#home ? v : null
  }

  /** 放一份草稿，回傳打開它的網址；服務沒有給網址時是 null。 */
  async draft(user: string, text: string): Promise<string | null> {
    const data = await this.#call(user, this.#options.draft, { text })
    if (data.kept !== true) throw new Error('沒有放好')
    return this.#link(data.open_url)
  }

  /** 這個人自己送出過的，以及現在的進度。 */
  async mine(user: string): Promise<{ items: Wish[]; link: string | null }> {
    const data = await this.#call(user, this.#options.list, {})
    if (!Array.isArray(data.wishes)) throw new Error('沒有清單')
    return {
      items: data.wishes.slice(0, 50).map(record).map((w) => ({ title: words(w.title, 200), on: words(w.submitted_on, 40), progress: words(w.progress, 100), waiting: w.waiting_for_you === true })),
      link: this.#link(data.mine_url),
    }
  }
}
