// 部門調整：登入帶來的部門、貼上的名單、合併與拆分。
import type { RegroupInput, RosterInput } from '../../shared/account/org.ts'
import { list, object, name, id, type EventsQuery, eventsQuery } from '../formats.ts'
import type { Context } from '../editing.ts'

export const orgRoutes = ({ oidc, platform, app, adminOnly, org }: Context) => {
  const emailText = { type: 'string', minLength: 3, maxLength: 320 }
  const rosterBody = { rows: list(object({ email: emailText, groups: list(name, 50), gone: { type: 'boolean' } }, ['email', 'groups', 'gone']), 5000), create: list(name, 200) }
  const regroupBody = { from: { ...list(id, 20), minItems: 1 }, to: { ...list(object({ name: { type: 'string', maxLength: 100 }, claim: { type: ['string', 'null'], maxLength: 200 }, people: { anyOf: [list(id, 5000), { type: 'null' }] } }, ['name', 'claim', 'people']), 20), minItems: 1 },
    shares: list(object({ id, to: list({ type: 'integer', minimum: 0 }, 20), keep: { type: 'boolean' } }, ['id', 'to', 'keep']), 2000) }
  const seenCode = { type: 'string', maxLength: 64 }
  const source = oidc ?? platform
  app.get('/api/org', { preHandler: adminOnly }, async () => org.news({ reads: source?.groupsClaim ?? null, fields: source?.fields ?? [] }))
  app.post<{ Body: { claim: string; change: 'lose' | 'gain' } }>('/api/org/accept', { preHandler: adminOnly, schema: { body: object({ claim: name, change: { type: 'string', enum: ['lose', 'gain'] } }, ['claim', 'change']) } },
    async (req) => { await org.accept(req.body.claim, req.body.change); return {} })
  app.post<{ Body: { group: string; claim: string } }>('/api/org/follow', { preHandler: adminOnly, schema: { body: object({ group: id, claim: name }, ['group', 'claim']) } },
    async (req) => { await org.follow(req.body.group, req.body.claim); return {} })
  const large = { bodyLimit: 4 * 1024 * 1024 }
  app.post<{ Body: RosterInput }>('/api/org/roster/preview', { ...large, preHandler: adminOnly, schema: { body: object(rosterBody, ['rows', 'create']) } }, async (req) => org.rosterPreview(req.body, req.me!.id))
  app.post<{ Body: RosterInput & { seen: string; sure: boolean } }>('/api/org/roster', { ...large, preHandler: adminOnly, schema: { body: object({ ...rosterBody, seen: seenCode, sure: { type: 'boolean' } }, ['rows', 'create', 'seen', 'sure']) } },
    async (req) => org.roster(req.body, req.me!.id, req.body.seen, req.body.sure))
  app.post<{ Body: { from: string[] } }>('/api/org/regroup/start', { preHandler: adminOnly, schema: { body: object({ from: regroupBody.from }, ['from']) } }, async (req) => org.regroupStart(req.body.from))
  app.post<{ Body: RegroupInput }>('/api/org/regroup/preview', { ...large, preHandler: adminOnly, schema: { body: object(regroupBody, ['from', 'to', 'shares']) } }, async (req) => org.regroupPreview(req.body))
  app.post<{ Body: RegroupInput & { seen: string } }>('/api/org/regroup', { ...large, preHandler: adminOnly, schema: { body: object({ ...regroupBody, seen: seenCode }, ['from', 'to', 'shares', 'seen']) } },
    async ({ body: { seen, ...input } }) => org.regroup(input, seen))
  app.get<EventsQuery>('/api/org/events', { preHandler: adminOnly, schema: eventsQuery }, async (req) => org.events(null, req.query))
}
