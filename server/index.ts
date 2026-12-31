import { renewFromEnv, startFromEnv } from './config.ts'
import { CALLBACK, explain } from './account/oidc.ts'
import { siteOf, within } from './site.ts'

const { app, auth, oidc, platform, playground, port, url } = await startFromEnv(() => {
  // 換成全新的程式，容器不會停。
  void app.close().then(() => process.execve!(process.execPath, [process.execPath, ...process.execArgv, ...process.argv.slice(1)]))
})
await app.listen({ port, host: process.env.HOST ?? '127.0.0.1' })
console.log(`tabloom 已啟動：${url}`)

const renew = playground && renewFromEnv(process.env)
if (renew) void playground.renew(renew)

// 先試一次，設定有錯時不必等到有人登入才發現。連不上仍然可以用密碼登入。
oidc?.connect().then(
  () => console.log(`可以用公司帳號登入，回呼網址是 ${within(url, CALLBACK)}`),
  (e: Error) => console.error(`連不上公司帳號的登入服務，請確認 OIDC_ISSUER：${explain(e.cause)}`))

// 第一位管理員由看得到伺服器輸出的人建立，之後都從介面邀請。
if (!(await auth.hasUsers())) {
  const email = process.env.ADMIN_EMAIL
  if (platform) {
    if (email) await auth.invite(email, true)
    console.log('第一位管理員是這個應用程式在平台上的負責人，或 ADMIN_EMAIL 的人；從平台打開 tabloom 就會建立。')
  } else if (email) console.log(`建立第一位管理員（3 天內有效）：${siteOf(url)}#invite/${await auth.invite(email, true)}`)
  else console.log('還沒有任何帳號。請設定 ADMIN_EMAIL 後重新啟動，取得管理員的設定連結。')
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void app.close() })
