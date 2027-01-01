// 原檔放在哪裡。有物件儲存（S3 相容）就放那裡，沒有就放設定資料庫；每一份記得自己放在哪，所以中途換也讀得到舊的。
import { createHash, createHmac } from 'node:crypto'

export interface Store {
  put: (key: string, data: Buffer) => Promise<void>
  get: (key: string) => Promise<Buffer>
  drop: (key: string) => Promise<void>
}
export interface StoreOptions { /** 網址要包含 bucket，例如 https://s3.example.com/tabloom。 */ url: string; key: string; secret: string; region: string }

const sha = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
const mac = (key: Buffer | string, text: string) => createHmac('sha256', key).update(text).digest()

/** AWS 簽章第 4 版，只用得到的部分；內容的雜湊值也簽進去，中途被換掉會被拒絕。 */
export function signed(method: string, at: URL, body: Buffer, { key, secret, region }: Omit<StoreOptions, 'url'>, now: Date, extra: Record<string, string> = {}) {
  const time = now.toISOString().replace(/[-:]|\.\d{3}/g, ''), day = time.slice(0, 8), hash = sha(body)
  const headers: Record<string, string> = { ...extra, host: at.host, 'x-amz-content-sha256': hash, 'x-amz-date': time }
  const names = Object.keys(headers).sort(), scope = `${day}/${region}/s3/aws4_request`
  const request = [method, at.pathname, at.searchParams.toString(), ...names.map((n) => `${n}:${headers[n]}`), '', names.join(';'), hash].join('\n')
  const sign = mac(mac(mac(mac(mac(`AWS4${secret}`, day), region), 's3'), 'aws4_request'), ['AWS4-HMAC-SHA256', time, scope, sha(request)].join('\n')).toString('hex')
  const { host: _, ...sent } = headers
  return { ...sent, authorization: `AWS4-HMAC-SHA256 Credential=${key}/${scope}, SignedHeaders=${names.join(';')}, Signature=${sign}` }
}

export function objectStore(options: StoreOptions): Store {
  const call = async (method: string, key: string, body: Buffer = Buffer.alloc(0)) => {
    const at = new URL(`${options.url.replace(/\/+$/, '')}/${key}`)
    const res = await fetch(at, { method, headers: signed(method, at, body, options, new Date()), ...(method === 'PUT' && { body: new Uint8Array(body) }), signal: AbortSignal.timeout(60_000), redirect: 'error' })
    // 不把對方的回覆給使用者看，裡面可能有內部的位置。
    if (!res.ok && !(method === 'DELETE' && res.status === 404)) { await res.body?.cancel(); throw new Error(`物件儲存回覆 ${res.status}（${method}）`) }
    return res
  }
  return {
    put: async (key, data) => { await (await call('PUT', key, data)).body?.cancel() },
    get: async (key) => Buffer.from(await (await call('GET', key)).arrayBuffer()),
    drop: async (key) => { await (await call('DELETE', key)).body?.cancel() },
  }
}

/** 四項要一起設定，少一項就說清楚，不要悄悄改放資料庫。 */
export function storeFromEnv(env: Record<string, string | undefined>): StoreOptions | null {
  const { FILES_S3_URL: url, FILES_S3_KEY: key, FILES_S3_SECRET: secret, FILES_S3_REGION: region } = env
  if (!url && !key && !secret) return null
  if (!url || !key || !secret || !URL.canParse(url) || new URL(url).pathname === '/') throw new Error('原檔要放物件儲存時，FILES_S3_URL（完整的網址，要包含 bucket）、FILES_S3_KEY 與 FILES_S3_SECRET 都要設定。')
  return { url, key, secret, region: region || 'us-east-1' }
}
