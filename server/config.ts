import { createApp } from './app.ts'
import { createPool } from './db.ts'

/** 依環境變數啟動 tabloom；伺服器與示範資料共用。 */
export async function startFromEnv() {
  const { DATABASE_URL, TABLOOM_SECRET, TABLOOM_URL, DATABASE_HOSTS } = process.env
  if (!DATABASE_URL || !TABLOOM_SECRET) {
    console.error('請設定 DATABASE_URL 與 TABLOOM_SECRET，可以先複製 .env.example 成 .env。')
    process.exit(1)
  }
  const port = Number(process.env.PORT ?? 3000)
  const url = TABLOOM_URL || `http://localhost:${port}`
  const pool = createPool({ connectionString: DATABASE_URL })
  const { app, auth } = await createApp({
    pool, secret: TABLOOM_SECRET, url,
    databaseHosts: DATABASE_HOSTS ? DATABASE_HOSTS.split(',').map((h) => h.trim()).filter(Boolean) : null,
  })
  app.addHook('onClose', () => pool.end())
  return { app, auth, pool, port, url }
}
