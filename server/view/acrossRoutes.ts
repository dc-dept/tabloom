// 跨表畫面。
import type { Clock } from '../../shared/types.ts'
import { exportAcross, groupAcross, listAcross, type AcrossQuery } from './across.ts'
import { across, str, object, clock, type TableParams, offset } from '../formats.ts'
import type { Context } from '../editing.ts'

export const acrossRoutes = ({ app, idle, registrar, load, viewer, sendCsv }: Context) => {
  const acrossQuery = { across, search: str, inside: object({ key: { ...str, type: ['string', 'null'] } }, ['key']), clock }

  app.post<{ Params: TableParams; Body: AcrossQuery & { limit: number; offset: number; clock?: Clock } }>('/api/databases/:db/tables/:table/across',
    { schema: { body: object({ ...acrossQuery, limit: { type: 'integer', minimum: 1, maximum: 500 }, offset }, ['across', 'search', 'limit', 'offset']) } },
    async (req) => {
      const { target, cat } = await load(req)
      for (const c of req.body.across.columns) for (const step of c.path) idle.opened(req.params.db, step.table, req.me!.id)
      return listAcross(target, cat, cat.table(req.params.table), req.body, viewer(req, req.body.clock))
    })
  app.post<{ Params: TableParams; Body: AcrossQuery & { offset: number; clock?: Clock } }>('/api/databases/:db/tables/:table/across/groups',
    { schema: { body: object({ ...acrossQuery, offset }, ['across', 'search', 'offset']) } },
    async (req) => {
      const { target, cat } = await load(req)
      return groupAcross(target, cat, cat.table(req.params.table), req.body, viewer(req, req.body.clock))
    })
  app.post<{ Params: TableParams; Body: AcrossQuery & { clock: Clock } }>('/api/databases/:db/tables/:table/across/export',
    { schema: { body: object(acrossQuery, ['across', 'search', 'clock']) } },
    async (req, reply) => {
      const { target, cat } = await load(req)
      const table = cat.table(req.params.table)
      return sendCsv(reply, target, req.body.clock.timeZone, (tx) => exportAcross(tx, cat, table, req.body, viewer(req, req.body.clock)), (count) => registrar.exported(req.params.db, req.me!.id, table.name, count))
    })
}
