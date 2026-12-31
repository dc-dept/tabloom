// 換人負責。
import type { Clock } from '../../shared/types.ts'
import { UserError } from '../errors.ts'
import { type TableParams, clock, type Params, object, list, name } from '../formats.ts'
import type { Context } from '../editing.ts'

export const handoffRoutes = ({ app, handoff, databases, registrar, checkable, owner, viewer, isManager, load, FROZEN }: Context) => {
  /** 接手的人要知道的，由現有的紀錄整理。 */
  app.post<{ Params: TableParams; Body: Clock }>('/api/databases/:db/tables/:table/guide', { schema: { body: clock } }, async (req) => {
    const { target, cat, table } = await checkable(req)
    return handoff.guide(target, cat, cat.table(table), owner(req), viewer(req, req.body), await isManager(req))
  })
  app.get<Params>('/api/databases/:db/handed', async (req) => {
    // 每次打開都會問，多半沒有，所以先看有沒有再讀整個結構。
    await databases.connect(req.params.db, req.me!.id)
    if (!await handoff.told(owner(req))) return []
    const { target, cat } = await load(req)
    return handoff.handed(target, cat, owner(req))
  })
  app.post<{ Params: TableParams }>('/api/databases/:db/tables/:table/handed', async (req) => {
    const { target, cat } = await load(req)
    await handoff.saw(target, cat, owner(req), cat.table(req.params.table))
    return {}
  })
  /** 負責的人離開或很久沒進來的表，由管理者決定換給誰。 */
  app.get<Params>('/api/databases/:db/leaving', async (req) => {
    await databases.connect(req.params.db, req.me!.id)
    if (!await isManager(req) || !await handoff.anyLeft(req.params.db)) return []
    const { target, cat } = await load(req)
    return handoff.leaving(target, cat, owner(req))
  })
  /** 這張表可以交給誰。 */
  app.get<{ Params: TableParams }>('/api/databases/:db/tables/:table/heirs', async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    const { target, cat } = await load(req)
    return handoff.heirs(target, cat, owner(req), cat.table(req.params.table))
  })
  app.put<Params & { Body: { items: { table: string; to: string }[] } }>('/api/databases/:db/leaving', { schema: { body: object({ items: { ...list(object({ table: name, to: name }, ['table', 'to']), 1000), minItems: 1 } }, ['items']) } }, async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    const { target, cat } = await load(req)
    if (cat.meta.frozen) throw new UserError(FROZEN, 409)
    const changed = await handoff.assign(target, cat, owner(req), req.body.items)
    if (changed) {
      await databases.managersChanged(req.params.db)
      await registrar.handed(req.params.db, req.me!.email, `${[...new Set(req.body.items.map((i) => i.to))].join('、')}：${changed} 張表`)
    }
    return {}
  })
}
