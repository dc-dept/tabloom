// 大家的意見：寫、回覆，以及其他系統送進來的。
import { versionLabel } from '../../shared/platform/version.ts'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { MAX_PICTURE } from '../../shared/row/pictures.ts'
import { UserError } from '../errors.ts'
import { explain, SignInError } from '../account/oidc.ts'
import { contextOf, KINDS, MAX_FEEDBACK, MAX_MORE, MAX_REPLY, MAX_SHOTS, MAX_TODO, MAX_TRAIL, type Said } from '../../shared/platform/feedback.ts'
import { REPORTABLE, SCREENS } from '../../shared/platform/usage.ts'
import { list, object, id, name } from '../formats.ts'
import type { Context } from '../editing.ts'

export const feedbackRoutes = ({ app, version, siteName, wishes, feedback, sorting, ideas, sprouts, adminOnly, platform, auth }: Context) => {
  const said = { type: 'string', maxLength: MAX_FEEDBACK } as const, shot = { type: 'string', maxLength: Math.ceil(MAX_PICTURE / 3) * 4 } as const, shots = list(shot, MAX_SHOTS)
  const SHOTS_LIMIT = MAX_SHOTS * 3 * 1024 * 1024
  // steps 是剛才用過的功能；畫面上先給他看過，沒有附上時就不送。
  app.post('/api/feedback',
    { bodyLimit: SHOTS_LIMIT, schema: { body: object({ text: said, screen: { type: 'string', enum: Object.keys(SCREENS) }, named: { type: 'boolean' }, shots, steps: list({ type: 'string', enum: [...REPORTABLE] }, MAX_TRAIL), pool: { type: 'boolean' }, wish: { type: 'boolean' }, open: { type: 'boolean' } }, ['text', 'screen', 'named']) } },
    async (req): Promise<Said> => {
      const { screen, named, steps, pool: there, shots = [] } = req.body, me = req.me!.id
      if (!req.body.text.trim()) throw new UserError('請先寫下你的意見。')
      const text = steps ? `${req.body.text.trim()}\n\n${contextOf(screen, steps, versionLabel(version), siteName)}` : req.body.text
      if (text.length > MAX_FEEDBACK) throw new UserError('寫太長了，請縮短一點。')
      // 那個服務會記下是誰，所以不留名的、有截圖的一律留在 tabloom。
      const toPool = wishes !== null && there === true && named && !shots.length
      if (toPool) {
        feedback.count(`user/${me}`)
        try { return { pool: { link: await wishes.draft(me, text) } } } catch (e) { console.error(`意見沒有放進收需求的服務，改由 tabloom 收：${explain(e)}`) }
      }
      await feedback.add(toPool ? null : `user/${me}`, { text, screen, user: named ? me : null, shots, kind: req.body.wish ? 'wish' : null, open: req.body.open })
      return toPool ? { missed: true } : {}
    })
  /** 只有打開整理之後才有。 */
  const sorted = async (me: string) => { const s = await sorting.state(me); return s ? { todos: await sorting.open(), ...(s.due && { due: true as const }) } : {} }
  app.get('/api/feedback', async (req) => ({ ...(req.me!.admin && await sorted(req.me!.id)), mine: await feedback.mine(req.me!.id), waiting: req.me!.admin ? await feedback.waiting() : 0, pool: wishes?.name ?? null, version: versionLabel(version), site: siteName }))
  app.get('/api/feedback/pool', async (req) => {
    if (!wishes) throw new UserError('這裡沒有接收需求的服務。', 404)
    try { return await wishes.mine(req.me!.id) } catch (e) {
      console.error(`查不到收需求的服務的進度：${explain(e)}`)
      throw new UserError(e instanceof SignInError && e.problem === 'expired' ? `要看「${wishes.name}」的進度，請從平台重新打開 tabloom。` : `現在查不到「${wishes.name}」的進度，請稍後再試。`, 503)
    }
  })
  app.post('/api/feedback/seen', async (req) => { await feedback.seen(req.me!.id); return {} })
  app.get('/api/feedback/:id/shots/:n', { schema: { params: object({ id, n: { type: 'string', pattern: '^[0-9]$' } }, ['id', 'n']) } },
    async (req) => ({ data: await feedback.shot(req.params.id, Number(req.params.n), req.me!) }))

  app.get('/api/feedback/inbox', { preHandler: adminOnly }, async (req) => {
    await sorting.renew(req.me!.id)
    return { ...await feedback.inbox(), todos: await sorting.todos(), sorter: await sorting.state(req.me!.id) }
  })
  app.post('/api/feedback/sorter', { preHandler: adminOnly, schema: { body: object({ on: { type: 'boolean' } }, ['on']) } }, async (req) => { await sorting.set(req.body.on ? req.me!.id : null); return {} })
  app.post('/api/feedback/todos/:id/title', { preHandler: adminOnly, schema: { params: object({ id }, ['id']), body: object({ title: { type: 'string', maxLength: MAX_TODO } }, ['title']) } },
    async (req) => { await sorting.rename(req.params.id, req.body.title); return {} })
  app.post('/api/feedback/apart', { preHandler: adminOnly, schema: { body: object({ ids: list(id, 500) }, ['ids']) } }, async (req) => { await sorting.apart(req.body.ids); return {} })
  app.post('/api/feedback/answer', { preHandler: adminOnly, bodyLimit: SHOTS_LIMIT, schema: { body: object({ ids: list(id, 500), state: { type: 'string', enum: ['planned', 'done', 'declined'] }, reply: { type: 'string', maxLength: MAX_REPLY }, after: shot, title: { type: 'string', maxLength: MAX_TODO } }, ['ids', 'state', 'reply']) } },
    async (req) => {
      const { ids, state, reply, after, title } = req.body
      if (title) await ideas.title(ids, title)
      await feedback.answer(ids, state, reply, { version: versionLabel(version), after })
      // 回覆已經存好，獎勵沒給成也不能讓管理員以為沒回覆。
      if (state === 'done') try { for (const { user, item } of await feedback.earned(ids)) await sprouts.wished([user], item) } catch (e) { console.error(`意見做好了，獎勵沒有給成：${explain(e)}`) }
      return {}
    })
  app.post('/api/feedback/sort', { preHandler: adminOnly, schema: { body: object({ ids: list(id, 500), kind: { type: 'string', enum: [...Object.keys(KINDS), ''] } }, ['ids', 'kind']) } },
    async (req) => { await feedback.sort(req.body.ids, req.body.kind || null); return {} })
  app.get('/api/feedback/ideas', async (req) => ideas.all(req.me!.id))
  const turn = { params: object({ id }, ['id']), body: object({ on: { type: 'boolean' } }, ['on']) }
  app.post('/api/feedback/ideas/:id/want', { schema: turn }, async (req) => { await ideas.want(req.params.id, req.me!.id, req.body.on); return {} })
  app.post('/api/feedback/ideas/:id/shown', { preHandler: adminOnly, schema: turn }, async (req) => { await ideas.show(req.params.id, req.body.on); return {} })
  app.post('/api/feedback/:id/open', { schema: turn }, async (req) => { await ideas.open(req.params.id, req.me!.id, req.body.on); return {} })
  app.post('/api/feedback/:id/solved', { schema: { params: object({ id }, ['id']), body: object({ solved: { type: 'boolean' }, more: { type: 'string', maxLength: MAX_MORE } }, ['solved', 'more']) } },
    async (req) => { await feedback.settle(req.params.id, req.me!.id, req.body.solved, req.body.more); return {} })
  app.post('/api/feedback/keys', { preHandler: adminOnly, schema: { body: object({ name }, ['name']) } }, async (req) => ({ token: await feedback.addKey(req.body.name) }))
  app.delete('/api/feedback/keys/:id', { preHandler: adminOnly, schema: { params: object({ id }, ['id']) } }, async (req) => { await feedback.dropKey(req.params.id); return {} })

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
  app.post('/api/v1/feedback', { config: { public: true }, onRequest: fromOutside, bodyLimit: SHOTS_LIMIT, schema: { body: object({ text: said, from: name, shots }, ['text']) } },
    async (req) => {
      const by = senders.get(req)!, shots = req.body.shots ?? []
      const sent = 'key' in by ? await feedback.add(`key/${by.key.id}`, { text: req.body.text, screen: null, user: null, shots, key: by.key, reporter: req.body.from })
        : await feedback.add(`user/${by.user}`, { text: req.body.text, screen: null, user: by.user, shots, source: '平台上的其他程式' })
      return { id: sent, state: 'new' }
    })
  app.get('/api/v1/feedback/:id', { config: { public: true }, onRequest: fromOutside, schema: { params: object({ id }, ['id']) } },
    async (req) => { const by = senders.get(req)!; return feedback.progress(req.params.id, 'key' in by ? { key: by.key.id } : by) })
}
