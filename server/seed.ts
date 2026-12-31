// 為某位使用者加入一個有示範資料的資料庫。
import { startFromEnv } from './config.ts'
import { addDemo } from './learn/demo.ts'

const { app, auth, pool, url } = await startFromEnv()
const email = process.argv[2]
const { rows: [user] } = await pool.query<{ id: string }>('select id::text from tabloom.users where email = lower($1)', [email ?? ''])
if (!user) {
  console.error('用法：npm run seed -- <已經建立帳號的 email>')
  process.exit(1)
}
const created = await addDemo({ app, auth }, pool, url, process.env.DEMO_DATABASE_URL ?? process.env.DATABASE_URL!, user.id)
console.log(created ? '已建立示範資料。' : '資料庫裡已經有表格，只加入連線，不加入示範資料。')
await app.close()
