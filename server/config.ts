import { createApp } from './app.ts'
import type pg from 'pg'
import type { AiOptions } from './ask/ask.ts'
import { Backup } from './platform/backup.ts'
import { createPool } from './db.ts'
import { DEFAULT_QUOTA, type OriginalsOptions } from './row/originals.ts'
import { storeFromEnv } from './row/store.ts'
import type { MailOptions } from './notify/deliver.ts'
import type { OidcOptions } from './account/oidc.ts'
import { Directory, type DirectoryOptions } from './account/directory.ts'
import { platformFromEnv, type PlatformOptions } from './platform/platform.ts'
import { wishesFromEnv } from './platform/wishes.ts'
import { SharedDatabase } from './database/provision.ts'
import { setUpTrial } from './learn/trial.ts'

function oidcFromEnv(): OidcOptions | null {
  const { OIDC_ISSUER: issuer, OIDC_CLIENT_ID: clientId, OIDC_CLIENT_SECRET: clientSecret, OIDC_TRUST_EMAIL, OIDC_GROUPS_CLAIM } = process.env
  if (!issuer && !clientId && !clientSecret) return null
  if (!issuer || !clientId || !clientSecret) {
    console.error('要用公司帳號登入，OIDC_ISSUER、OIDC_CLIENT_ID 與 OIDC_CLIENT_SECRET 三項都要設定。')
    process.exit(1)
  }
  return { issuer, clientId, clientSecret, trustEmail: OIDC_TRUST_EMAIL === 'true', ...(OIDC_GROUPS_CLAIM && { groupsClaim: OIDC_GROUPS_CLAIM }) }
}

/** 找同事時要不要問公司的登入服務；預設用登入那一組帳密，也可以另外給一組只能查詢的。 */
export function directoryFromEnv(env: Record<string, string | undefined>, oidc: OidcOptions | null, platform: PlatformOptions | null): DirectoryOptions | null {
  if (!env.DIRECTORY) return null
  if (env.DIRECTORY !== 'keycloak') throw new Error('DIRECTORY 目前只支援 keycloak。')
  const issuer = oidc?.issuer ?? platform?.authority, { DIRECTORY_CLIENT_ID: id, DIRECTORY_CLIENT_SECRET: secret } = env
  if (!issuer) throw new Error('設定 DIRECTORY 時要用公司帳號登入（OIDC_* 或 PLATFORM）。')
  if (!id !== !secret) throw new Error('DIRECTORY_CLIENT_ID 與 DIRECTORY_CLIENT_SECRET 要一起設定。')
  const options = { issuer, clientId: id || (oidc ?? platform)!.clientId, clientSecret: secret || (oidc ?? platform)!.clientSecret }
  void new Directory(options)
  return options
}

/** 「問問看」（AI_*）、語音輸入（VOICE_*）與用意思找原檔（EMBED_*）各接各的模型，設定的寫法一樣。 */
function modelFromEnv(prefix: 'AI' | 'VOICE' | 'EMBED', what: string): AiOptions | null {
  const [url, model, key, seconds] = ['URL', 'MODEL', 'KEY', 'TIMEOUT'].map((n) => process.env[`${prefix}_${n}`])
  if (!url && !model) return null
  if (!url || !model || !URL.canParse(url)) {
    console.error(`${what}時，${prefix}_URL（完整的網址）與 ${prefix}_MODEL 都要設定。`)
    process.exit(1)
  }
  const timeout = Number(seconds || 20) * 1000
  if (!(timeout >= 1000 && timeout <= 120_000)) { console.error(`${prefix}_TIMEOUT 要寫 1 到 120 秒。`); process.exit(1) }
  return { url, model, key, timeout }
}

/** 原檔放哪裡、每人最多多少，以及用意思找的模型。 */
export function originalsFromEnv(env: Record<string, string | undefined>): OriginalsOptions {
  const most = Number(env.FILE_QUOTA_MB || DEFAULT_QUOTA / 1024 / 1024), least = Number(env.EMBED_LEAST || 0.4)
  if (!(most > 0)) throw new Error('FILE_QUOTA_MB 要寫每人最多幾 MB，例如 500。')
  if (!(least > 0 && least < 1)) throw new Error('EMBED_LEAST 要寫 0 到 1 之間的數字，例如 0.4。')
  const model = modelFromEnv('EMBED', '用意思找原檔的內容')
  return { store: storeFromEnv(env), quota: most * 1024 * 1024, embed: model && { ...model, least } }
}

function mailFromEnv(): MailOptions | null {
  const { MAIL_HOST: host, MAIL_PORT, MAIL_FROM: from, MAIL_USER: user, MAIL_PASSWORD: password } = process.env
  if (!host && !from) return null
  const port = Number(MAIL_PORT || 25)
  if (!host || !from?.includes('@') || !Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('要寄 email 時，MAIL_HOST（郵件伺服器）與 MAIL_FROM（寄件人的地址）都要設定，MAIL_PORT 要是數字。')
    process.exit(1)
  }
  return { host, port, from, ...(user && { user, password }) }
}

/** 資料庫還沒啟動完時等一下；密碼錯誤這種等了也沒用的，由後面的步驟說明。 */
async function untilReady(pool: pg.Pool, ms: number) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((done) => setTimeout(done, 1000))) {
    try { await pool.query('select'); return } catch (e) {
      if (!['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET', '57P03'].includes((e as { code?: string }).code ?? '')) return
    }
  }
}

/** 平台要讀的 AI 助手設定，原樣給出去；格式由平台決定，所以只確認是 JSON。 */
export function assistantFromEnv(env: Record<string, string | undefined>): object | null {
  if (!env.ASSISTANT) return null
  try {
    const value: unknown = JSON.parse(env.ASSISTANT)
    if (value && typeof value === 'object') return value
  } catch { /* 下面一起說明 */ }
  throw new Error('ASSISTANT 不是正確的 JSON。')
}

const PATH = /^\/[^/\\]/
/**
 * 這裡是不是測試區。正式區常沿用同一份設定，所以不是開關，而是寫明哪個網址是測試區：
 * 和 TABLOOM_URL 不一樣，或不是試用站，就當作正式區。
 * 有些平台不准在設定裡寫自己的網址，所以也可以只寫路徑（/apps/tabloom/）；只寫 / 不算，不然哪個網址都一樣。
 */
export function isPlayground(env: Record<string, string | undefined>, url: string): boolean {
  if (!env.PLAYGROUND_URL) return false
  const at = PATH.test(env.PLAYGROUND_URL) ? url : undefined
  const same = URL.canParse(env.PLAYGROUND_URL, at) && new URL(env.PLAYGROUND_URL, at).href === new URL(url).href
  if (same && env.TRIAL === 'true') return true
  console.error(`沒有開啟測試區的功能：${same ? '只有 TRIAL=true 的試用站能開。' : 'PLAYGROUND_URL 和 TABLOOM_URL 不一樣，所以把這裡當作正式區。'}`)
  return false
}

/** 示範資料在這個時間之前放的，啟動時換上新的一次（Playground.renew）。時區一定要寫，才不會在別的時區算錯。 */
export function renewFromEnv(env: Record<string, string | undefined>): Date | null {
  if (!env.PLAYGROUND_RENEW) return null
  const at = new Date(env.PLAYGROUND_RENEW)
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?(Z|[+-]\d\d:\d\d)$/.test(env.PLAYGROUND_RENEW) && !Number.isNaN(at.getTime())) return at
  console.error('PLAYGROUND_RENEW 要寫完整的時間與時區，例如 2026-12-31T20:00:00+08:00；這次不重建。')
  return null
}

/** 依環境變數啟動 tabloom；伺服器與示範資料共用。restart 是還原備份後要重新啟動自己。 */
export async function startFromEnv(restart?: () => void) {
  const { DATABASE_URL, TABLOOM_SECRET, TABLOOM_URL, DATABASE_HOSTS, DATA_URL } = process.env
  const trial = process.env.TRIAL === 'true'
  if (!DATABASE_URL || !TABLOOM_SECRET) {
    console.error('請設定 DATABASE_URL 與 TABLOOM_SECRET，可以先複製 .env.example 成 .env。')
    process.exit(1)
  }
  const port = Number(process.env.PORT ?? 3000)
  const url = TABLOOM_URL || `http://localhost:${port}`
  let platform, wishes
  try { platform = platformFromEnv(process.env); wishes = wishesFromEnv(process.env) } catch (e) { console.error((e as Error).message); process.exit(1) }
  // 只有平台連得到 tabloom，畫面的網址也和 tabloom 自己看到的不同，不能用猜的。
  if (platform && (!TABLOOM_URL || oidcFromEnv())) {
    console.error('設定 PLATFORM 時一定要有 TABLOOM_URL，而且不能同時使用 OIDC_*。')
    process.exit(1)
  }
  if (wishes && !platform?.proof) {
    console.error('設定 WISHES 時一定要有 PLATFORM，而且 PLATFORM 要寫「proof」。')
    process.exit(1)
  }
  let directory
  try { directory = directoryFromEnv(process.env, oidcFromEnv(), platform) } catch (e) { console.error((e as Error).message); process.exit(1) }
  let originals
  try { originals = originalsFromEnv(process.env) } catch (e) { console.error((e as Error).message); process.exit(1) }
  const pool = createPool({ connectionString: DATABASE_URL })
  // 在平台上，資料庫常和 tabloom 一起啟動，第一次還要建立資料；平台等 90 秒。
  if (platform) await untilReady(pool, 80_000)
  const data = DATA_URL || DATABASE_URL
  const hosts = DATABASE_HOSTS?.split(',').map((h) => h.trim()).filter(Boolean)
  let provisioner: SharedDatabase | null
  try { provisioner = process.env.PROVISION_URL ? new SharedDatabase(process.env.PROVISION_URL, process.env.PGPASSWORD) : null } catch (e) {
    console.error(e instanceof TypeError ? 'PROVISION_URL 不是完整的網址。' : (e as Error).message)
    process.exit(1)
  }
  if (provisioner && hosts?.length && !hosts.includes(provisioner.host)) hosts.push(provisioner.host)
  const { app, auth, oidc, playground } = await createApp({
    pool, originals, provisioner, keepersShare: process.env.TABLE_OWNERS_SHARE !== 'false', ordering: provisioner !== null || process.env.DATABASE_REQUESTS === 'true', secret: TABLOOM_SECRET, url, trustProxy: process.env.TRUST_PROXY === 'true', oidc: oidcFromEnv(), ai: modelFromEnv('AI', '「問問看」要使用 AI 模型'), voice: modelFromEnv('VOICE', '要用說的改資料'), mail: mailFromEnv(), platform, directory, wishes, siteName: process.env.SITE_NAME?.trim().slice(0, 40) || null, assistant: assistantFromEnv(process.env), backup: process.env.BACKUP === 'true' ? new Backup(DATABASE_URL) : null, restart, hostFile: process.env.HOST_FILE || null, hookHosts: process.env.WEBHOOK_HOSTS?.split(',').map((h) => h.trim()).filter(Boolean) ?? [],
    playground: isPlayground(process.env, url) ? data : null, playgroundDaily: process.env.PLAYGROUND_DAILY !== 'false',
    // 試用站只放示範資料，沒有另外設定時不能連到其他資料庫。
    databaseHosts: hosts?.length ? hosts : trial ? [new URL(data).hostname, ...(provisioner ? [provisioner.host] : [])] : null,
  })
  app.addHook('onClose', () => pool.end())
  if (trial) await setUpTrial({ app, auth }, pool, url, data)
  return { app, auth, oidc, platform, playground, pool, port, url }
}
