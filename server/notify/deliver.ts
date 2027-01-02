import nodemailer, { type Transporter } from 'nodemailer'
import type { Channel, TeamsPreview } from '../../shared/types.ts'
import type { Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { Secrets } from '../secrets.ts'

// 把訊息送出 tabloom：Teams 的頻道與 email。提醒、定時報告都從這裡送。

/** 一行：text 是粗體的名稱，note 接在後面；url 讓名稱可以點。都是純文字，資料裡的符號不會變成連結或格式。 */
export interface Line { text?: string; note?: string; url?: string }
export interface Message { title: string; lines: Line[]; /** 最後面的說明。 */ more?: string; link: { text: string; url: string } }

/** 送出前先給設定的人看的樣子。 */
export const previewOf = ({ title, lines, more }: Message): TeamsPreview =>
  ({ title, lines: [...lines.map((l) => [l.text, l.note].filter(Boolean).join('　')), ...(more ? [more] : [])] })

/** Teams 的「工作流程」給的網址只會在這些網域；限制網域，才不會被拿來連到內部的其他服務。 */
const HOSTS = ['.powerplatform.com', '.logic.azure.com']

export type Post = (url: string, body: string) => Promise<{ status: number }>
const post: Post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, redirect: 'error', signal: AbortSignal.timeout(15_000) })

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

export function teamsUrl(given: string) {
  const url = URL.canParse(given.trim()) ? new URL(given.trim()) : null
  if (url?.hostname.endsWith('.webhook.office.com')) throw new UserError('這是舊的「連接器」網址，Microsoft 已經停用。請照上面的步驟，用「工作流程」取得新的網址。')
  if (url?.protocol !== 'https:' || url.username || !HOSTS.some((h) => url.hostname.endsWith(h))) throw new UserError('這不是 Teams「工作流程」給的網址。請照上面的步驟，在 Teams 複製整段網址再貼上。')
  return url.href
}

/** 公司的郵件伺服器，由架設的人用環境變數設定。 */
export interface MailOptions { host: string; port: number; from: string; user?: string; password?: string }

export class Sender {
  readonly #post: Post
  readonly #mail: Transporter | null
  readonly #from: string

  constructor(send: Post = post, mail: MailOptions | null = null) {
    this.#post = send
    this.#from = mail?.from ?? ''
    this.#mail = mail && nodemailer.createTransport({
      host: mail.host, port: mail.port, secure: mail.port === 465,
      // 有密碼時一定要加密；公司內部不需要登入的郵件伺服器有時沒有加密。
      ...(mail.user && { auth: { user: mail.user, pass: mail.password ?? '' }, requireTLS: mail.port !== 465 }),
      connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000, disableFileAccess: true, disableUrlAccess: true,
    })
  }

  /** 有沒有設定郵件伺服器。 */
  get mails() { return this.#mail !== null }

  /** 確認連得上郵件伺服器，不會寄出任何信。 */
  async checkMail() {
    await this.#mail!.verify().catch((e: Error) => { throw mailError(e) })
  }

  /** 太忙或暫時連不上時再試；網址不對就不必再試。 */
  async teams(url: string, message: Message, pauses: number[] = []) {
    const body = JSON.stringify(card(message))
    for (let i = 0; ; i++) {
      const status = await this.#post(url, body).then((r) => r.status, () => 0)
      if (status >= 200 && status < 300) return
      if (i >= pauses.length || (status >= 400 && status < 500 && status !== 429)) {
        throw new UserError(status === 0 ? '連不到 Teams。請確認伺服器能連到外部網路，或稍後再試。'
          : status === 429 || status >= 500 ? 'Teams 現在太忙，請稍後再試。'
          : 'Teams 沒有接受這個網址。請回到 Teams 確認工作流程還在，再重新複製一次網址。', 502)
      }
      await wait(pauses[i]!)
    }
  }

  /** 一封信只寄給一個人，收件人才不會看到彼此，內容也是照他自己的權限產生的。 */
  async email(to: string, message: Message, pauses: number[] = []) {
    if (!this.#mail) throw new UserError('這個 tabloom 還沒有設定郵件伺服器，請架設的人設定。', 409)
    for (let i = 0; ; i++) {
      try {
        // 收件人用物件傳，地址裡的符號才不會被拆成好幾個收件人。
        await this.#mail.sendMail({ from: this.#from, to: { name: '', address: to }, subject: message.title, text: plain(message), html: html(message), headers: { 'Auto-Submitted': 'auto-generated' } })
        return
      } catch (e) {
        const { responseCode: code } = e as { responseCode?: number }
        if (i >= pauses.length || (code !== undefined && code >= 500)) throw mailError(e as Error)
      }
      await wait(pauses[i]!)
    }
  }

  close() { this.#mail?.close() }
}

/** 說明不帶伺服器的位址，原本的錯誤留在伺服器的紀錄。 */
function mailError(e: Error) {
  console.error(`寄不出 email：${e.message}`)
  const { code, responseCode } = e as { code?: string; responseCode?: number }
  return new UserError(code === 'EAUTH' ? '郵件伺服器不接受設定的帳號密碼，請架設的人確認。'
    : responseCode && responseCode >= 500 ? '郵件伺服器不肯寄給這個地址，請架設的人確認。'
    : '連不上郵件伺服器，請稍後再試，或請架設的人確認設定。', 502)
}

/** Teams 的訊息卡片。用不解讀格式的文字（TextRun）。 */
function card({ title, lines, more, link }: Message) {
  const text = (t: string, rest: object = {}) => ({ type: 'TextRun', text: t, ...rest })
  const line = (...inlines: object[]) => ({ type: 'RichTextBlock', inlines })
  return {
    type: 'message',
    attachments: [{
      contentType: 'application/vnd.microsoft.card.adaptive',
      content: {
        $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', type: 'AdaptiveCard', version: '1.4',
        body: [
          line(text(title, { weight: 'Bolder', size: 'Medium' })),
          ...lines.map((l) => line(
            ...(l.text ? [text(l.text, { weight: 'Bolder', ...(l.url && { selectAction: { type: 'Action.OpenUrl', url: l.url } }) })] : []),
            ...(l.note ? [text(`${l.text ? '　' : ''}${l.note}`)] : []))),
          ...(more ? [line(text(more))] : []),
        ],
        actions: [{ type: 'Action.OpenUrl', title: link.text, url: link.url }],
      },
    }],
  }
}

const plain = (m: Message) => [m.title, '', ...previewOf({ ...m, more: undefined }).lines, ...(m.more ? ['', m.more] : []), '', `${m.link.text}：${m.link.url}`].join('\n')

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const html = ({ title, lines, more, link }: Message) => `<!doctype html><html lang="zh-Hant"><body style="font-family:sans-serif;font-size:15px;line-height:1.7;color:#222">
<h2 style="font-size:18px;margin:0 0 12px">${escape(title)}</h2>
${lines.map((l) => `<div>${l.text ? `<b>${l.url ? `<a href="${escape(l.url)}">${escape(l.text)}</a>` : escape(l.text)}</b>` : ''}${l.note ? `${l.text ? '　' : ''}${escape(l.note).replaceAll('\n', '<br>')}` : ''}</div>`).join('\n')}
<p><a href="${escape(link.url)}">${escape(link.text)}</a></p>
${more ? `<p style="color:#666;font-size:13px">${escape(more)}</p>` : ''}</body></html>`

/** 管理者加過的 Teams 頻道：網址貼一次，之後用挑的。知道網址的人就能在頻道發言，所以加密保存，也不會傳回畫面。 */
export class Channels {
  readonly #db: Db
  readonly #secrets: Secrets
  constructor(db: Db, secret: string) {
    this.#db = db
    this.#secrets = new Secrets(secret, 'tabloom teams channels')
  }

  async list(database: string): Promise<Channel[]> {
    return (await this.#db.query<Channel>('select id::text, name from tabloom.channels where database_id = $1 order by name, id', [database])).rows
  }

  /** 呼叫的人先送一則到 url，確定收得到才存。 */
  async add(database: string, name: string, url: string): Promise<Channel> {
    const { rows: [r] } = await this.#db.query<{ id: string }>('insert into tabloom.channels (database_id, name, url) values ($1, $2, $3) returning id::text',
      [database, name, this.#secrets.encrypt(url, database)])
    return { id: r!.id, name }
  }

  async url(database: string, id: string) {
    const { rows: [r] } = await this.#db.query<{ url: Buffer }>('select url from tabloom.channels where id = $1 and database_id = $2', [id, database])
    if (!r) throw new UserError('這個頻道已經移除，請重新選擇。', 404)
    try { return this.#secrets.decrypt(r.url, database) } catch { throw new UserError('無法讀取保存的網址，請移除這個頻道再加一次。', 409) }
  }

  async rename(database: string, id: string, name: string) {
    const { rowCount } = await this.#db.query('update tabloom.channels set name = $3 where id = $1 and database_id = $2', [id, database, name])
    if (!rowCount) throw new UserError('這個頻道已經移除，請重新整理。', 404)
  }

  async remove(database: string, id: string) {
    await this.#db.query('delete from tabloom.channels where id = $1 and database_id = $2', [id, database])
  }
}

/** 送到頻道時照誰看得到的讀：true 是全公司（沒有分享給全公司時是管理者），whole 是管理者確定頻道裡都是該看的人，照他自己的；false 是照本人。 */
export type Shared = boolean | 'whole'
