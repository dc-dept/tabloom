import { createApp } from './app.ts'
import { createPool } from './db.ts'

const connectionString = process.env.DATABASE_URL
if (!connectionString) {
  console.error('請設定 DATABASE_URL，可以先複製 .env.example 成 .env。')
  process.exit(1)
}

const port = Number(process.env.PORT ?? 3000)
const app = await createApp({
  pool: createPool(connectionString),
  schema: process.env.TABLOOM_SCHEMA ?? 'public',
  allowedHosts: ['localhost', '127.0.0.1'],
})
// 目前沒有登入機制，所以只接受本機連線。
await app.listen({ port, host: '127.0.0.1' })
console.log(`tabloom 已啟動：http://localhost:${port}`)
