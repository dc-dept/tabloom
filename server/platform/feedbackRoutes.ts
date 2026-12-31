// 大家的意見：寫、回覆，以及其他系統送進來的。
import { versionLabel } from '../../shared/platform/version.ts'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { MAX_PICTURE } from '../../shared/row/pictures.ts'
import { UserError } from '../errors.ts'
import { explain, SignInError } from '../account/oidc.ts'
import { contextOf, KINDS, MAX_FEEDBACK, MAX_MORE, MAX_REPLY, MAX_SHOTS, MAX_TRAIL, type Around, type FeedbackKind, type Said, type Verdict } from '../../shared/platform/feedback.ts'
import { REPORTABLE, SCREENS } from '../../shared/platform/usage.ts'
import { list, object, id, name } from '../formats.ts'
import type { Context } from '../editing.ts'

export const feedbackRoutes = ({ app, version, siteName, wishes, feedback, adminOnly, platform, auth }: Context) => {
  const said = { type: 'string', maxLength: MAX_FEEDBACK } as const, shot = { type: 'string', maxLength: Math.ceil(MAX_PICTURE / 3) * 4 } as const, shots = list(shot, MAX_SHOTS)
  const upTo = (maxLength: number) => ({ type: 'string', maxLength })
  const SHOTS_LIMIT = MAX_SHOTS * 3 * 1024 * 1024
  // steps 是剛才用過的功能，around 是當時的情況；畫面上先給他看過，沒有附上時就不送。
  app.post<{ Body: { text: string; screen: string; named: boolean; shots?: string[]; steps?: string[]; around?: Omit<Around, 'site'>; pool?: boolean } }>('/api/feedback',
    { bodyLimit: SHOTS_LIMIT, schema: { body: object({ text: said, screen: { type: 'string', enum: Object.keys(SCREENS) }, named: { type: 'boolean' }, shots, steps: list({ type: 'string', enum: [...REPORTABLE] }, MAX_TRAIL), around: object({ device: upTo(60), role: upTo(20), error: upTo(180) }), pool: { type: 'boolean' } }, ['text', 'screen', 'named']) } },
    async (req): Promise<Said> => {
      const { screen, named, steps, around, pool: there, shots = [] } = req.body, me = req.me!.id
      if (!req.body.text.trim()) throw new UserError('請先寫下你的意見。')
      const text = steps ? `${req.body.text.trim()}\n\n${contextOf(screen, steps, versionLabel(version), { ...around, site: siteName })}` : req.body.text
      if (text.length > MAX_FEEDBACK) throw new UserError('寫太長了，請縮短一點。')
      // 那個服務會記下是誰，所以不留名的、有截圖的一律留在 tabloom。
      const toPool = wishes !== null && there === true && named && !shots.length
      if (toPool) {
        feedback.count(`user/${me}`)
        try { return { pool: { link: await wishes.draft(me, text) } } } catch (e) { console.error(`意見沒有放進收需求的服務，改由 tabloom 收：${explain(e)}`) }
      }
      await feedback.add(toPool ? null : `user/${me}`, { text, screen, user: named ? me : null, shots })
      return toPool ? { missed: true } : {}
    })
  app.get('/api/feedback', async (req) => ({ mine: await feedback.mine(req.me!.id), waiting: req.me!.admin ? await feedback.waiting() : 0, pool: wishes?.name ?? null, version: versionLabel(version), site: siteName }))
  app.get('/api/feedback/pool', async (req) => {
    if (!wishes) throw new UserError('這裡沒有接收需求的服務。', 404)
    try { return await wishes.mine(req.me!.id) } catch (e) {
      console.error(`查不到收需求的服務的進度：${explain(e)}`)
      throw new UserError(e instanceof SignInError && e.problem === 'expired' ? `要看「${wishes.name}」的進度，請從平台重新打開 tabloom。` : `現在查不到「${wishes.name}」的進度，請稍後再試。`, 503)
    }
  })
  app.post('/api/feedback/seen', async (req) => { await feedback.seen(req.me!.id); return {} })
  app.get<{ Params: { id: string; n: string } }>('/api/feedback/:id/shots/:n', { schema: { params: object({ id, n: { type: 'string', pattern: '^[0-9]$' } }, ['id', 'n']) } },
    async (req) => ({ data: await feedback.shot(req.params.id, Number(req.params.n), req.me!) }))

  app.get('/api/feedback/inbox', { preHandler: adminOnly }, async () => feedback.inbox())
  app.post<{ Body: { ids: string[]; state: Verdict; reply: string; after?: string } }>('/api/feedback/answer', { preHandler: adminOnly, bodyLimit: SHOTS_LIMIT, schema: { body: object({ ids: list(id, 500), state: { type: 'string', enum: ['planned', 'done', 'declined'] }, reply: { type: 'string', maxLength: MAX_REPLY }, after: shot }, ['ids', 'state', 'reply']) } },
    async (req) => { await feedback.answer(req.body.ids, req.body.state, req.body.reply, { version: versionLabel(version), after: req.body.after }); return {} })
  app.post<{ Body: { ids: string[]; kind: FeedbackKind | '' } }>('/api/feedback/sort', { preHandler: adminOnly, schema: { body: object({ ids: list(id, 500), kind: { type: 'string', enum: [...Object.keys(KINDS), ''] } }, ['ids', 'kind']) } },
    async (req) => { await feedback.sort(req.body.ids, req.body.kind || null); return {} })
  app.post<{ Params: { id: string }; Body: { solved: boolean; more: string } }>('/api/feedback/:id/solved', { schema: { params: object({ id }, ['id']), body: object({ solved: { type: 'boolean' }, more: upTo(MAX_MORE) }, ['solved', 'more']) } },
    async (req) => { await feedback.settle(req.params.id, req.me!.id, req.body.solved, req.body.more); return {} })
  app.post<{ Body: { name: string } }>('/api/feedback/keys', { preHandler: adminOnly, schema: { body: object({ name }, ['name']) } }, async (req) => ({ token: await feedback.addKey(req.body.name) }))
  app.delete<{ Params: { id: string } }>('/api/feedback/keys/:id', { preHandler: adminOnly, schema: { params: object({ id }, ['id']) } }, async (req) => { await feedback.dropKey(req.params.id); return {} })

  // 其他系統送進來的。放在平台時認平台給的身分，其他時候認只能送意見的金鑰；先認出是誰，才收內容。
  type Outside = { key: { id: string; name: string } } | { user: string }
  const senders = new WeakMap<FastifyRequest, Outside>()
  const fromOutside = async (req: FastifyRequest, reply: FastifyReply) => {
    if (platform) {
      const who = await platform.person(req.headers), me = who && await auth.known(who)
      if (!me) throw new UserError('認不出你是誰，請先從平台打開一次 tabloom。', 401)
      return void senders.set(req, { user: me.id })
    }
    const [, token = ''] = /^Bearer +(\S+)$/i.exec(req.headers.authorization ?? '') ?? [], key = await feedback.useKey(token)
    if (!key) { reply.header('www-authenticate', 'Bearer'); throw new UserError('金鑰不正確或已經失效。請把送意見用的金鑰放在 Authorization: Bearer 標頭。', 401) }
    senders.set(req, { key })
  }
  app.post<{ Body: { text: string; from?: string; shots?: string[] } }>('/api/v1/feedback', { config: { public: true }, onRequest: fromOutside, bodyLimit: SHOTS_LIMIT, schema: { body: object({ text: said, from: name, shots }, ['text']) } },
    async (req) => {
      const by = senders.get(req)!, shots = req.body.shots ?? []
      const sent = 'key' in by ? await feedback.add(`key/${by.key.id}`, { text: req.body.text, screen: null, user: null, shots, key: by.key, reporter: req.body.from })
        : await feedback.add(`user/${by.user}`, { text: req.body.text, screen: null, user: by.user, shots, source: '平台上的其他程式' })
      return { id: sent, state: 'new' }
    })
  app.get<{ Params: { id: string } }>('/api/v1/feedback/:id', { config: { public: true }, onRequest: fromOutside, schema: { params: object({ id }, ['id']) } },
    async (req) => { const by = senders.get(req)!; return feedback.progress(req.params.id, 'key' in by ? { key: by.key.id } : by) })
}
