// 自動化，以及它送出的通知。
import { canKeep, type AutomationConfig } from '../../shared/types.ts'
import { UserError } from '../errors.ts'
import * as rows from '../row/rows.ts'
import { object, match, fixedFilters, list, name, type DbRequest, type ViewParams, type TableParams, checkZone, viewParams, type Params, id } from '../formats.ts'
import type { Context } from '../editing.ts'

export const automationRoutes = ({ databases, automations, app, hooks, plans, load, isManager }: Context) => {
  const automation = object({ match, filters: fixedFilters, notify: object({ fields: list(name, 20), people: list(name, 50) }, ['fields', 'people']),
    create: object({ table: name, values: list(object({ field: name, from: name, value: { type: 'string', minLength: 1, maxLength: 1000 }, self: { const: true }, days: { type: 'integer', minimum: -3650, maximum: 3650 }, serial: { const: true } }, ['field']), 100) }, ['table', 'values']),
    send: object({ fields: list(name, 100) }, ['fields']), zone: name, seenBy: list(name, 2000) }, ['match', 'filters', 'zone'])
  const automationBody = object({ name: { type: 'string', minLength: 1, maxLength: 100, pattern: '\\S' }, config: automation, url: { type: 'string', minLength: 1, maxLength: 2000 } }, ['name', 'config'])
  const kept = async (req: DbRequest, tableName: string) => {
    const { target, cat } = await load(req)
    const table = cat.table(tableName)
    if ((req as { method?: string }).method !== 'GET') rows.checkOpen(table)
    if (!canKeep(table)) throw new UserError(`只有可以修改「${table.name}」、也看得到全部資料的人能設定自動化。`, 403)
    return { target, cat, table }
  }
  /** 只有管理者能碰的部分：通知其他系統的網址、密鑰與送出的紀錄。 */
  const outside = async (req: DbRequest) => {
    const { db, id } = req.params as ViewParams
    await databases.requireOwner(db, req.me!.id)
    return kept(req, (await automations.find(db, id)).table)
  }
  type AutomationBody = { name: string; config: AutomationConfig; url?: string }
  app.get<{ Params: TableParams }>('/api/databases/:db/tables/:table/automations', async (req) => {
    const { cat, table } = await kept(req, req.params.table)
    return { automations: await automations.list(cat, req.params.db, table), people: await cat.meta.people() }
  })
  app.post<{ Params: TableParams; Body: AutomationConfig }>('/api/databases/:db/tables/:table/automations/check', { schema: { body: automation } }, async (req) => {
    const { target, cat, table } = await kept(req, req.params.table)
    checkZone(req.body.zone)
    return automations.check(target, cat, table, req.body, await isManager(req))
  })
  app.post<{ Params: TableParams; Body: AutomationBody }>('/api/databases/:db/tables/:table/automations', { schema: { body: automationBody } }, async (req) => {
    const { cat, table } = await kept(req, req.params.table)
    checkZone(req.body.config.zone)
    return automations.save(cat, req.params.db, req.me!.id, await isManager(req), table, req.body.name.trim(), req.body.config, null, req.body.url)
  })
  app.put<{ Params: ViewParams; Body: AutomationBody }>('/api/databases/:db/automations/:id', { schema: { params: viewParams, body: automationBody } }, async (req) => {
    const { db, id } = req.params
    const { cat, table } = await kept(req, (await automations.find(db, id)).table)
    checkZone(req.body.config.zone)
    return automations.save(cat, db, req.me!.id, await isManager(req), table, req.body.name.trim(), req.body.config, id, req.body.url)
  })
  app.patch<{ Params: ViewParams; Body: { active: boolean } }>('/api/databases/:db/automations/:id', { schema: { params: viewParams, body: object({ active: { type: 'boolean' } }, ['active']) } }, async (req) => {
    const { db, id } = req.params, { table, sends } = await automations.find(db, id)
    await kept(req, table)
    if (req.body.active && sends) await databases.requireOwner(db, req.me!.id)
    await automations.turn(id, req.body.active)
    return {}
  })
  app.delete<{ Params: ViewParams }>('/api/databases/:db/automations/:id', { schema: { params: viewParams } }, async (req) => {
    await kept(req, (await automations.find(req.params.db, req.params.id)).table)
    await automations.remove(req.params.id)
    return {}
  })
  app.get<{ Params: ViewParams }>('/api/databases/:db/automations/:id/hook', { schema: { params: viewParams } }, async (req) => {
    const { target, cat, table } = await outside(req)
    return { hook: await automations.hook(target, cat, req.params.id, table.name) }
  })
  app.post<{ Params: ViewParams }>('/api/databases/:db/automations/:id/test', { schema: { params: viewParams } }, async (req) => {
    const { target, cat, table } = await outside(req)
    await automations.test(target, cat, req.params.db, table, req.params.id)
    return {}
  })
  app.post<{ Params: ViewParams }>('/api/databases/:db/automations/:id/retry', { schema: { params: viewParams } }, async (req) => {
    await outside(req)
    await hooks.retry(req.params.id)
    return {}
  })
  app.post<{ Params: ViewParams }>('/api/databases/:db/automations/:id/drop', { schema: { params: viewParams } }, async (req) => {
    await outside(req)
    await hooks.drop(req.params.id)
    return {}
  })
  /** 沒送到其他系統、也不會再試的；只有管理者能處理，所以只告訴他。 */
  app.get<Params>('/api/databases/:db/unsent', async (req) => { const { cat } = await load(req); return (await isManager(req)) ? hooks.unsent(req.params.db, cat.tables.map((t) => t.name)) : [] })
  app.get<Params>('/api/databases/:db/notices', async (req) => {
    const { target, cat } = await load(req)
    return { notices: await automations.notices(target, cat, req.params.db, req.me!.id), plans: await plans.list(cat, req.params.db, req.me!.id) }
  })
  app.post<Params & { Body: { ids: string[]; plans?: string[] } }>('/api/databases/:db/notices/seen', { schema: { body: object({ ids: { type: 'array', items: id, maxItems: 1000 }, plans: { type: 'array', items: id, maxItems: 1000 } }, ['ids']) } }, async (req) => {
    await load(req)
    await automations.seen(req.params.db, req.me!.id, req.body.ids)
    if (req.body.plans?.length) await plans.seen(req.params.db, req.me!.id, req.body.plans)
    return {}
  })
}
