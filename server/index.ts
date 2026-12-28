import { startFromEnv } from './config.ts'

const { app, auth, port, url } = await startFromEnv()
await app.listen({ port, host: process.env.HOST ?? '127.0.0.1' })
console.log(`tabloom 已啟動：${url}`)

// 第一位管理員由看得到伺服器輸出的人建立，之後都從介面邀請。
if (!(await auth.hasUsers())) {
  const email = process.env.ADMIN_EMAIL
  if (email) console.log(`建立第一位管理員（3 天內有效）：${url}/#invite/${await auth.invite(email, true)}`)
  else console.log('還沒有任何帳號。請設定 ADMIN_EMAIL 後重新啟動，取得管理員的設定連結。')
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void app.close() })
