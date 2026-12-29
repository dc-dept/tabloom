import { createApp } from './app.ts'
import type { AiOptions } from './ask.ts'
import { createPool } from './db.ts'
import type { OidcOptions } from './oidc.ts'
import { platformFromEnv } from './platform.ts'
import { setUpTrial } from './trial.ts'

function oidcFromEnv(): OidcOptions | null {
  const { OIDC_ISSUER: issuer, OIDC_CLIENT_ID: clientId, OIDC_CLIENT_SECRET: clientSecret, OIDC_TRUST_EMAIL } = process.env
  if (!issuer && !clientId && !clientSecret) return null
  if (!issuer || !clientId || !clientSecret) {
    console.error('要用公司帳號登入，OIDC_ISSUER、OIDC_CLIENT_ID 與 OIDC_CLIENT_SECRET 三項都要設定。')
    process.exit(1)
  }
  return { issuer, clientId, clientSecret, trustEmail: OIDC_TRUST_EMAIL === 'true' }
}

function aiFromEnv(): AiOptions | null {
  const { AI_URL: url, AI_MODEL: model, AI_KEY: key, AI_TIMEOUT: seconds } = process.env
  if (!url && !model) return null
  if (!url || !model || !URL.canParse(url)) {
    console.error('「問問看」要使用 AI 模型時，AI_URL（完整的網址）與 AI_MODEL 都要設定。')
    process.exit(1)
  }
  const timeout = Number(seconds || 20) * 1000
  if (!(timeout >= 1000 && timeout <= 120_000)) { console.error('AI_TIMEOUT 要寫 1 到 120 秒。'); process.exit(1) }
  return { url, model, key, timeout }
}

/** 依環境變數啟動 tabloom；伺服器與示範資料共用。 */
export async function startFromEnv() {
  const { DATABASE_URL, TABLOOM_SECRET, TABLOOM_URL, DATABASE_HOSTS } = process.env
  const trial = process.env.TRIAL === 'true'
  if (!DATABASE_URL || !TABLOOM_SECRET) {
    console.error('請設定 DATABASE_URL 與 TABLOOM_SECRET，可以先複製 .env.example 成 .env。')
    process.exit(1)
  }
  const port = Number(process.env.PORT ?? 3000)
  const url = TABLOOM_URL || `http://localhost:${port}`
  let platform
  try { platform = platformFromEnv(process.env) } catch (e) { console.error((e as Error).message); process.exit(1) }
  // 只有平台連得到 tabloom，畫面的網址也和 tabloom 自己看到的不同，不能用猜的。
  if (platform && (!TABLOOM_URL || oidcFromEnv() || trial)) {
    console.error('設定 PLATFORM 時一定要有 TABLOOM_URL，而且不能同時使用 OIDC_* 或 TRIAL。')
    process.exit(1)
  }
  const pool = createPool({ connectionString: DATABASE_URL })
  const hosts = DATABASE_HOSTS?.split(',').map((h) => h.trim()).filter(Boolean)
  const { app, auth, oidc } = await createApp({
    pool, secret: TABLOOM_SECRET, url, trustProxy: process.env.TRUST_PROXY === 'true', oidc: oidcFromEnv(), ai: aiFromEnv(), platform, hostFile: process.env.HOST_FILE || null,
    // 試用站只放示範資料，沒有另外設定時不能連到其他資料庫。
    databaseHosts: hosts?.length ? hosts : trial ? [new URL(DATABASE_URL).hostname] : null,
  })
  app.addHook('onClose', () => pool.end())
  if (trial) await setUpTrial({ app, auth }, pool, url, DATABASE_URL)
  return { app, auth, oidc, platform, pool, port, url }
}
