// 放在公司的應用程式平台時才有的：由平台登入、備份與還原。
import { Readable } from 'node:stream'
import type { FastifyRequest } from 'fastify'
import { UserError } from '../errors.ts'
import { explain, SignInError } from '../account/oidc.ts'
import { object } from '../formats.ts'
import type { Context } from '../editing.ts'

const LAUNCH_PROBLEMS: Record<string, string> = {
  expired: '這次打開用的票已經用過或過期了。請重新整理瀏覽器的頁面，或從平台重新打開 tabloom。',
  unavailable: '現在連不上平台的登入服務，請稍後重新整理瀏覽器的頁面。',
  email: '你的公司帳號沒有 email，所以認不出你是誰，請通知管理員。',
  conflict: '這個 email 已經由另一個公司帳號使用，請通知管理員。',
  inactive: '這個帳號已經停用，請聯絡管理員。',
  changed: '你的 email 和上次不同，tabloom 不能確定是同一個人，請通知管理員。',
  failed: '從平台登入沒有成功，請重新整理瀏覽器的頁面；還是不行時請通知管理員。',
}

export const hostedRoutes = ({ assistant, backup, restart, platform, app, open, auth, remember, wishes }: Context) => {
  let restarting = false

  if (platform) {
    // 平台確認容器還在不在；不查資料庫，免得資料庫忙的時候被重新啟動。還原之後即將換成新的程式，畫面靠它知道新的好了沒。
    app.get('/health', async (_req, reply) => (restarting ? reply.code(503).send({ ok: false }) : { ok: true }))
    app.post('/api/auth/launch', { config: open, schema: { body: object({ ticket: { type: 'string', minLength: 1, maxLength: 10_000 } }, ['ticket']) } }, async (req) => {
      try {
        const { identity, owner, byName, proof } = await platform.redeem(req.body.ticket)
        const { token } = await auth.loginWith(identity, { owner, sameEmail: byName })
        await remember(token, identity)
        const me = await auth.user(token)
        if (me) wishes?.remember(me.id, proof)
        return { me, token }
      } catch (e) {
        if (!(e instanceof SignInError)) throw e
        if (e.cause) console.error(`從平台登入失敗：${explain(e.cause)}`)
        throw new UserError(LAUNCH_PROBLEMS[e.problem] ?? LAUNCH_PROBLEMS.failed!, e.problem === 'unavailable' ? 503 : 403)
      }
    })
  }

  if (assistant) app.get('/assistant.json', { config: open }, async () => assistant)

  if (backup) {
    // 換上備份到換成新的程式之間，權限還沒有比對，所以誰都不回答。
    let switching = false
    app.addHook('onRequest', async (req) => { if (switching && req.url.split('?')[0] !== '/health') throw new UserError('正在還原備份，請過幾分鐘再打開。', 503) })
    // 備份包含每個人的資料，不看 tabloom 裡的權限，所以只給平台的負責人；資料庫的密碼本來就是他填的。
    const ownerOnly = async (req: FastifyRequest) => { if (!req.me?.owner) throw new UserError('只有這個應用程式的負責人可以備份與還原。', 403) }
    app.addContentTypeParser('application/gzip', (_req, payload, done) => done(null, payload))
    app.get('/api/backup', { preHandler: ownerOnly }, async (_req, reply) => reply.type('application/gzip').send(Readable.from(await backup.make(), { objectMode: false })))
    app.put('/api/backup', { preHandler: ownerOnly, bodyLimit: 600 * 1024 * 1024 }, async (req, reply) => {
      if (!(req.body instanceof Readable)) throw new UserError('請選擇備份檔。')
      try { await backup.restore(req.body, () => { switching = true }) } catch (e) { switching = false; throw e }
      restarting = true
      // 備份可能是舊版本留下的，設定表要重新檢查；記在記憶體的內容也都過時了。
      reply.raw.once('close', () => restart?.())
      return {}
    })
  }
}
