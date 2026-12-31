import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { lookup as resolve } from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import type { HookSend, Unsent } from '../../shared/types.ts'
import type { Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { Secrets } from '../secrets.ts'

// 某一筆變成符合條件時，通知其他系統（webhook）。只有管理者能設定網址。
// 簽章照 Standard Webhooks（standardwebhooks.com），對方有現成的套件可以驗證。

/** 內部與特殊用途的位址；沒有列在 WEBHOOK_HOSTS 的網址不能連過去，才不會被拿來探測內網。 */
const PRIVATE = new BlockList()
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) PRIVATE.addSubnet(net, bits, 'ipv4')
// 2000::/3 以外都不是公開的；裡面包著 IPv4 的位址也不行。
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) PRIVATE.addSubnet(net, bits, 'ipv6')
const PUBLIC6 = new BlockList()
PUBLIC6.addSubnet('2000::', 3, 'ipv6')

export function isPublic(address: string) {
  const v = isIP(address)
  return v === 4 ? !PRIVATE.check(address, 'ipv4') : v === 6 && PUBLIC6.check(address, 'ipv6') && !PRIVATE.check(address, 'ipv6')
}

export const HANDED = '設定的人已經不是管理者。要繼續通知其他系統，請管理者打開它再儲存一次。'
/** 交接給別人之後，還沒送的也先停下來，等新的管理者儲存；網址是前一位設的。停用期間也不送，恢復使用後才繼續。 */
const READY = `a.active and exists (select from tabloom.databases d where d.id = a.database_id and d.owner_id = a.user_id and d.state = 'active') and s.state = 'waiting' and s.next_at <= now()`

const TIMEOUT = 10_000
/** 沒送到時，隔多久再試；都試過就停下來，等人按「重送」。 */
const PAUSES = [1, 5, 30, 120, 720]
/** 內部的位址與連不到說的一樣，才不會被拿來問內網有哪些主機。 */
const TROUBLE = '連不到這個網址，或對方太久沒有回應。如果是內部的系統，請伺服器的管理員確認 WEBHOOK_HOSTS。'
const INSIDE = '這個網址在內部網路，或不是公開的 https 網址。要通知內部的系統，請伺服器的管理員把主機名稱加進 WEBHOOK_HOSTS。'

/** 列在 WEBHOOK_HOSTS 的可以是內部的主機，也可以用 http；沒寫連接埠時只開放 80 與 443。 */
function trusted(url: URL, hosts: string[]) {
  const port = url.port || (url.protocol === 'https:' ? '443' : '80')
  return hosts.some((h) => {
    const [, host, only] = /^(.*?)(?::(\d+))?$/.exec(h.toLowerCase())!
    return (host!.startsWith('.') ? url.hostname.endsWith(host!) : url.hostname === host) && (only ? port === only : port === '80' || port === '443')
  })
}

export function checkUrl(given: string, hosts: string[]) {
  const url = URL.canParse(given.trim()) ? new URL(given.trim()) : null
  if (!url || !/^https?:$/.test(url.protocol)) throw new UserError('這不是網址。請貼上完整的網址，例如 https://api.example.com/hook。')
  if (url.username || url.password) throw new UserError('網址裡不能放帳號密碼。對方要確認是誰送的，請用簽章。')
  url.hash = ''
  if (trusted(url, hosts)) return url
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (url.protocol !== 'https:' || url.port || (isIP(host) ? !isPublic(host) : !host.includes('.'))) throw new UserError(INSIDE)
  return url
}

/** 連線時才查位址，而且只連查到的那一個；先查過再連的話，中間可以被換成內部的位址。 */
const publicOnly: LookupFunction = (host, options, done) => {
  resolve(host, { ...options, all: true }, (e, found) => {
    if (e) return done(e, '')
    if (!found.length || !found.every((a) => isPublic(a.address))) return done(new Error('內部位址'), '')
    if (options.all) return done(null, found)
    done(null, found[0]!.address, found[0]!.family)
  })
}

export type Send = (url: URL, headers: Record<string, string>, body: string, open: boolean) => Promise<number>
/** 不跟著轉址，也不讀對方回了什麼。回傳 0 表示連不到。 */
export const send: Send = (url, headers, body, open) => new Promise((done) => {
  const { request, Agent } = url.protocol === 'https:' ? https : http
  const req = request(url, { method: 'POST', headers: { ...headers, 'content-length': String(Buffer.byteLength(body)) }, agent: new Agent({ keepAlive: false }), signal: AbortSignal.timeout(TIMEOUT), ...(!open && { lookup: publicOnly }) }, (res) => {
    done(res.statusCode ?? 0)
    res.destroy()
  })
  req.on('error', () => done(0))
  req.end(body)
})

export function sign(secret: string, id: string, at: number, body: string) {
  return `v1,${createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64')).update(`${id}.${at}.${body}`).digest('base64')}`
}

const why = (status: number) => (status === 0 ? TROUBLE : status >= 300 && status < 400 ? `對方要求轉到別的網址（${status}），請改填最後的網址。` : `對方沒有接受（${status}）。`)

interface Hook { url: string; secret: string }

export class Hooks {
  readonly #db: Db
  readonly #secrets: Secrets
  readonly #hosts: string[]
  readonly #send: Send
  /** 每個自動化一次只送一則，慢的不會拖到別的。 */
  readonly #busy = new Map<string, Promise<void>>()
  #closed = false
  constructor(db: Db, secret: string, hosts: string[], via: Send = send) {
    this.#db = db
    this.#secrets = new Secrets(secret, 'tabloom webhooks')
    this.#hosts = hosts
    this.#send = via
  }

  async close() {
    this.#closed = true
    await Promise.allSettled(this.#busy.values())
  }

  /** 已經有網址時可以不給，沿用原本的。簽章用的密鑰一直不變，對方才不用重新設定。 */
  async save(db: Db, automation: string, given: string | undefined) {
    if (given === undefined) {
      if (!(await this.#read(automation, db))) throw new UserError('請填要通知的網址。')
      return
    }
    const url = checkUrl(given, this.#hosts)
    await db.query(`insert into tabloom.hooks (automation_id, url, host, secret) values ($1, $2, $3, $4)
      on conflict (automation_id) do update set url = excluded.url, host = excluded.host`,
    [automation, this.#secrets.encrypt(url.href, `${automation}/url`), url.host, this.#secrets.encrypt(`whsec_${randomBytes(32).toString('base64')}`, `${automation}/secret`)])
  }

  async remove(db: Db, automation: string) {
    await db.query('delete from tabloom.hooks where automation_id = $1', [automation])
    await db.query('delete from tabloom.hook_sends where automation_id = $1', [automation])
  }

  async #read(automation: string, db = this.#db): Promise<Hook | null> {
    const { rows: [r] } = await db.query<{ url: Buffer; secret: Buffer }>('select url, secret from tabloom.hooks where automation_id = $1', [automation])
    if (!r) return null
    try {
      return { url: this.#secrets.decrypt(r.url, `${automation}/url`), secret: this.#secrets.decrypt(r.secret, `${automation}/secret`) }
    } catch { throw new UserError('無法讀取保存的網址，請刪除這個自動化，再重新設定。', 409) }
  }

  /** 網址裡可能有對方給的密碼，所以只說是哪一台；簽章用的密鑰要交給對方，所以看得到。 */
  async read(automation: string) {
    const hook = await this.#read(automation)
    if (!hook) return null
    const { rows } = await this.#db.query<HookSend>(
      `select id::text, row_id as row, case when state = 'failed' and body is null then 'dropped' else state end as state, tries, at, error from tabloom.hook_sends where automation_id = $1 order by (state = 'failed') desc, at desc, seq desc limit 50`, [automation])
    return { host: new URL(hook.url).host, secret: hook.secret, sends: rows }
  }

  /** 先排進去，再慢慢送；對方連不上也不會擋住修改。內容加密，送到之後就不留。 */
  async add(automation: string, items: { row: string; body: object }[]) {
    const list = items.map(({ row, body }) => { const id = randomUUID(); return { id, row, body: this.#secrets.encrypt(JSON.stringify(body), id) } })
    await this.#db.query(`insert into tabloom.hook_sends (id, automation_id, row_id, body) select x.id, $1, x.row, x.body from unnest($2::uuid[], $3::text[], $4::bytea[]) with ordinality as x(id, row, body, n) order by x.n`,
      [automation, list.map((i) => i.id), list.map((i) => i.row), list.map((i) => i.body)])
    this.#start(automation)
  }

  #start(automation: string) {
    if (this.#busy.has(automation) || this.#closed) return
    this.#busy.set(automation, this.#drain(automation)
      .catch((e: Error) => console.error(`沒有通知到其他系統：${e.message}`)).finally(() => this.#busy.delete(automation)))
  }

  /** 每分鐘執行一次，送出輪到的。 */
  async tick() {
    const { rows } = await this.#db.query<{ id: string }>(`select distinct s.automation_id::text as id from tabloom.hook_sends s join tabloom.automations a on a.id = s.automation_id where ${READY}`)
    for (const { id } of rows) this.#start(id)
  }

  /** 等正在送的都送完；測試用。 */
  async settled() { while (this.#busy.size) await Promise.all(this.#busy.values()) }

  async #drain(automation: string) {
    while (!this.#closed) {
      // 先往後延再送，同時有兩個 tabloom 在執行時才不會送兩次；送到一半停掉的，之後會再試。
      const { rows: [r] } = await this.#db.query<{ id: string; body: Buffer; tries: number }>(
        `update tabloom.hook_sends set tries = tries + 1, next_at = now() + interval '1 minute' where id = (
           select s.id from tabloom.hook_sends s join tabloom.automations a on a.id = s.automation_id
            where s.automation_id = $1 and ${READY} order by s.seq limit 1 for update of s skip locked)
         returning id::text, body, tries`, [automation])
      if (!r) return
      const status = await this.#deliver(automation, r.id, () => this.#secrets.decrypt(r.body, r.id))
      if (typeof status === 'number' && status >= 200 && status < 300) {
        await this.#db.query(`update tabloom.hook_sends set state = 'sent', body = null, at = now(), error = null where id = $1`, [r.id])
        continue
      }
      const pause = typeof status === 'number' && (status === 0 || status === 408 || status === 429 || status >= 500) ? PAUSES[r.tries - 1] : undefined
      await this.#db.query(`update tabloom.hook_sends set state = $2, next_at = now() + make_interval(mins => $3), at = now(), error = $4 where id = $1`,
        [r.id, pause === undefined ? 'failed' : 'waiting', pause ?? 0, typeof status === 'string' ? status : why(status)])
      // 對方現在有問題，其他的下一分鐘再試，不要一直敲門。
      if (pause !== undefined) return
    }
  }

  async #deliver(automation: string, id: string, read: () => string): Promise<number | string> {
    try {
      const hook = await this.#read(automation)
      if (!hook) return '沒有要通知的網址。'
      // 每次都重新檢查，WEBHOOK_HOSTS 可能改過。
      const url = checkUrl(hook.url, this.#hosts), body = read(), at = Math.floor(Date.now() / 1000)
      return await this.#send(url, { 'content-type': 'application/json; charset=utf-8', 'user-agent': 'tabloom', 'webhook-id': id, 'webhook-timestamp': String(at), 'webhook-signature': sign(hook.secret, id, at, body) }, body, trusted(url, this.#hosts))
    } catch (e) {
      if (!(e instanceof UserError)) console.error(`沒有通知到其他系統：${(e as Error).message}`)
      return e instanceof UserError ? e.message : '無法讀取要送的內容。'
    }
  }

  async test(automation: string, body: object) {
    const status = await this.#deliver(automation, randomUUID(), () => JSON.stringify(body))
    if (typeof status === 'string') throw new UserError(status)
    if (status < 200 || status >= 300) throw new UserError(`沒有送到。${why(status)}`, 502)
  }

  /** 把沒送到的再送一次；用同一個編號，對方才分得出是不是收過。 */
  async retry(automation: string) {
    const { rowCount } = await this.#db.query('select from tabloom.automations a join tabloom.databases d on d.id = a.database_id and d.owner_id = a.user_id where a.id = $1', [automation])
    if (!rowCount) throw new UserError(HANDED, 409)
    await this.#db.query(`update tabloom.hook_sends set state = 'waiting', tries = 0, next_at = now() where automation_id = $1 and state = 'failed' and body is not null`, [automation])
    this.#start(automation)
  }

  /** 不用再送了：紀錄留著，內容刪掉。 */
  async drop(automation: string) {
    await this.#db.query(`update tabloom.hook_sends set body = null where automation_id = $1 and state = 'failed'`, [automation])
  }

  /** 試過都沒送到、要有人決定的，每個自動化一件。 */
  async unsent(database: string, tables: string[]) {
    const { rows } = await this.#db.query<Unsent>(
      `select a.id::text, a.name, a.table_name as table, count(*)::int as count, (array_agg(s.error order by s.at desc))[1] as error
         from tabloom.hook_sends s join tabloom.automations a on a.id = s.automation_id
        where a.database_id = $1 and a.table_name = any($2) and s.state = 'failed' and s.body is not null group by a.id order by a.id`, [database, tables])
    return rows
  }

  async purge() {
    await this.#db.query(`delete from tabloom.hook_sends where at < now() - interval '30 days'`)
  }
}
