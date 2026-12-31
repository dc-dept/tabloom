// 定時送到 Teams 的頻道與 email。
import type { DeliveryPlan } from '../../shared/types.ts'
import { UserError } from '../errors.ts'
import { type DbRequest, type ViewParams, viewParams, object, name, type DatabaseParams, list, type Params } from '../formats.ts'
import type { Context } from '../editing.ts'

export const deliveryRoutes = ({ databases, app, teams, deliveries, viewMeta, knownZone, load, viewName }: Context) => {
  /** 頻道裡的人不一定有權限看這張表，所以只有管理者能決定要不要送。 */
  const teamsView = async (req: DbRequest) => {
    const { db, id } = req.params as { db: string; id: string }
    await databases.requireOwner(db, req.me!.id)
    await viewMeta(req)
    return { db, id }
  }
  app.get<{ Params: ViewParams }>('/api/databases/:db/views/:id/teams', { schema: { params: viewParams } }, async (req) => {
    const { db, id } = await teamsView(req)
    const timeZone = String(req.headers['x-time-zone'] ?? 'UTC')
    return { notice: await teams.read(id), preview: await teams.preview(db, req.me!.id, id, knownZone(timeZone)) }
  })
  app.put<{ Params: ViewParams; Body: { url?: string; hour: number; timeZone: string } }>('/api/databases/:db/views/:id/teams',
    { schema: { params: viewParams, body: object({ url: { type: 'string', minLength: 1, maxLength: 4000 }, hour: { type: 'integer', minimum: 0, maximum: 23 }, timeZone: name }, ['hour', 'timeZone']) } },
    async (req) => {
      const { db, id } = await teamsView(req)
      const { url: given, hour, timeZone } = req.body
      await teams.save(db, req.me!.id, id, given, hour, knownZone(timeZone))
      return {}
    })
  app.delete<{ Params: ViewParams }>('/api/databases/:db/views/:id/teams', { schema: { params: viewParams } }, async (req) => { await teams.remove((await teamsView(req)).id); return {} })

  /** 每週或每月自動送出；what 是報告的編號，或 weekly（每週整理）。 */
  type DeliveryParams = DatabaseParams & { what: string }
  const deliveryParams = object({ db: name, what: { type: 'string', pattern: '^(weekly|\\d{1,18})$' } }, ['db', 'what'])
  const planFields = {
    span: { type: ['string', 'null'], enum: ['上個星期', '上個月', null] }, detail: { type: 'boolean' }, channel: { type: ['string', 'null'], pattern: '^\\d{1,18}$' }, timeZone: name,
  }
  const planBody = object({ ...planFields, every: { type: 'string', enum: ['week', 'month'] }, day: { type: 'integer', minimum: 1, maximum: 28 }, hour: { type: 'integer', minimum: 0, maximum: 23 }, people: { ...list({ type: 'string', pattern: '^\\d{1,18}$' }), maxItems: 200 } },
    ['every', 'day', 'hour', 'span', 'detail', 'channel', 'people', 'timeZone'])
  const deliveryOf = async (req: DbRequest) => {
    const { db, what } = req.params as DeliveryParams
    await databases.requireOwner(db, req.me!.id)
    if (what === 'weekly') return { db, view: null }
    const { cat } = await load(req)
    if (!cat.tables.some((t) => t.views.some((v) => v.id === what && v.kind === 'overview'))) throw new UserError('這份報告已經被刪除。', 404)
    return { db, view: what }
  }
  app.get<{ Params: DeliveryParams }>('/api/databases/:db/deliveries/:what', { schema: { params: deliveryParams } }, async (req) => { const { db, view } = await deliveryOf(req); return deliveries.read(db, view) })
  app.post<{ Params: DeliveryParams; Body: Pick<DeliveryPlan, 'span' | 'detail' | 'channel'> & { timeZone: string } }>('/api/databases/:db/deliveries/:what/preview',
    { schema: { params: deliveryParams, body: object(planFields, ['span', 'detail', 'channel', 'timeZone']) } }, async (req) => {
      const { db, view } = await deliveryOf(req)
      return { preview: await deliveries.preview(db, req.me!.id, view, req.body, knownZone(req.body.timeZone)) }
    })
  app.put<{ Params: DeliveryParams; Body: DeliveryPlan & { timeZone: string } }>('/api/databases/:db/deliveries/:what', { schema: { params: deliveryParams, body: planBody } }, async (req) => {
    const { db, view } = await deliveryOf(req)
    await deliveries.save(db, req.me!.id, view, req.body, knownZone(req.body.timeZone))
    return {}
  })
  app.delete<{ Params: DeliveryParams }>('/api/databases/:db/deliveries/:what', { schema: { params: deliveryParams } }, async (req) => { const { db, view } = await deliveryOf(req); await deliveries.remove(db, view); return {} })
  app.post<Params & { Body: { name: string; url: string } }>('/api/databases/:db/channels', { schema: { body: object({ name, url: { type: 'string', minLength: 1, maxLength: 4000 } }, ['name', 'url']) } }, async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    return deliveries.addChannel(req.params.db, viewName(req.body.name), req.body.url)
  })
  app.patch<{ Params: DatabaseParams & { id: string }; Body: { name: string } }>('/api/databases/:db/channels/:id', { schema: { params: viewParams, body: object({ name }, ['name']) } }, async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    await deliveries.renameChannel(req.params.db, req.params.id, viewName(req.body.name))
    return {}
  })
  app.delete<{ Params: DatabaseParams & { id: string } }>('/api/databases/:db/channels/:id', { schema: { params: viewParams } }, async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    await deliveries.removeChannel(req.params.db, req.params.id)
    return {}
  })
}
