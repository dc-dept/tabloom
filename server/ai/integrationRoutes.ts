// 系統對接的 API。做的事都在 integrations.ts，AI 用的工具也呼叫同一份。
import { ASK_KINDS } from '../../shared/ai/integration.ts'
import { UserError } from '../errors.ts'
import { days, id, list, name, object, type DatabaseParams, type DbRequest } from '../formats.ts'
import type { Context } from '../editing.ts'
import { integrating } from './integrations.ts'

export const askBody = object({
  kind: { type: 'string', enum: ASK_KINDS }, system: { type: 'string', maxLength: 100 }, purpose: { type: 'string', maxLength: 500 }, days,
  tables: list(object({ table: name, match: list(name, 5), fields: list(name, 500) }, ['table', 'match', 'fields']), 200), create: { type: 'boolean' }, remove: { type: 'boolean' }, access: { type: 'string', enum: ['view', 'edit'] }, shown: { type: 'boolean' },
}, ['kind', 'system', 'purpose', 'days', 'tables', 'create', 'remove', 'access'])

export const integrationRoutes = (ctx: Context) => {
  const { app } = ctx, links = integrating(ctx)
  const who = (req: DbRequest) => ({ database: (req.params as DatabaseParams).db, me: req.me! })
  const one = object({ db: id, id }, ['db', 'id']), link = object({ db: id, kind: { type: 'string', enum: ASK_KINDS }, id }, ['db', 'kind', 'id'])
  const kindOf = (p: { kind: string }) => p.kind as (typeof ASK_KINDS)[number]

  app.get('/api/databases/:db/integrations', async (req) => links.list(who(req)))
  app.get('/api/databases/:db/integrations/news', async (req) => links.news(who(req)))
  app.post('/api/databases/:db/integrations', { schema: { body: object({ ask: askBody, of: id }, ['ask']) } }, async (req) => links.save(who(req), req.body.ask, { of: req.body.of ?? null }))
  app.put('/api/databases/:db/integrations/:id', { schema: { params: one, body: object({ ask: askBody }, ['ask']) } }, async (req) => links.save(who(req), req.body.ask, { id: req.params.id }))
  app.delete('/api/databases/:db/integrations/:id', { schema: { params: one } }, async (req) => { await links.drop(who(req), req.params.id); return {} })
  app.post('/api/databases/:db/integrations/:id/approve', { schema: { params: one } }, async (req) => links.approve(who(req), req.params.id))
  app.post('/api/databases/:db/integrations/:id/refuse', { schema: { params: one, body: object({ reply: { type: 'string', maxLength: 500 } }, ['reply']) } },
    async (req) => { await links.refuse(who(req), req.params.id, req.body.reply); return {} })

  app.post('/api/databases/:db/links/:kind/:id/token', { schema: { params: link, body: object({ keep: { type: 'boolean' } }, ['keep']) } }, async (req, reply) => { void reply.header('cache-control', 'no-store'); return links.token(who(req), kindOf(req.params), req.params.id, req.body.keep) })
  app.post('/api/databases/:db/links/:kind/:id/extend', { schema: { params: link, body: object({ days }, ['days']) } }, async (req) => links.extend(who(req), kindOf(req.params), req.params.id, req.body.days))
  app.post('/api/databases/:db/links/:kind/:id/:act', async (req) => {
    const { act, id: at } = req.params, kind = ASK_KINDS.find((k) => k === req.params.kind), run = act === 'got' || act === 'keep' || act === 'pause' || act === 'resume' || act === 'cut' || act === 'take' ? links[act] : null
    if (!kind || !run || !/^\d{1,18}$/.test(at)) throw new UserError('沒有這個功能。', 404)
    await run(who(req), kind, at)
    return {}
  })
  app.delete('/api/databases/:db/links/:kind/:id', { schema: { params: link } }, async (req) => links.remove(who(req), kindOf(req.params), req.params.id))
}
