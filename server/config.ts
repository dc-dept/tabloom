import { createApp } from './app.ts'
import { createPool } from './db.ts'
import { setUpTrial } from './trial.ts'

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
  const pool = createPool({ connectionString: DATABASE_URL })
  const hosts = DATABASE_HOSTS?.split(',').map((h) => h.trim()).filter(Boolean)
  const { app, auth } = await createApp({
    pool, secret: TABLOOM_SECRET, url, trustProxy: process.env.TRUST_PROXY === 'true',
    // 試用站只放示範資料，沒有另外設定時不能連到其他資料庫。
    databaseHosts: hosts?.length ? hosts : trial ? [new URL(DATABASE_URL).hostname] : null,
  })
  app.addHook('onClose', () => pool.end())
  if (trial) await setUpTrial({ app, auth }, pool, url, DATABASE_URL)
  return { app, auth, pool, port, url }
}
