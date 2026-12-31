// 互相關聯的表當成一組來改。
import { familyList, familyRows } from './family.ts'
import { type TableParams, object, str, type RowParams } from '../formats.ts'
import type { Context } from '../editing.ts'

export const familyRoutes = ({ app, idle, load, viewer }: Context) => {
  app.get<{ Params: TableParams; Querystring: { search?: string; limit?: number } }>('/api/databases/:db/tables/:table/family',
    { schema: { querystring: object({ search: str, limit: { type: 'integer', minimum: 1, maximum: 200 } }) } }, async (req) => {
      const { target, cat } = await load(req)
      return familyList(target, cat, cat.table(req.params.table), req.query.search ?? '', req.query.limit ?? 50)
    })
  app.get<{ Params: RowParams }>('/api/databases/:db/tables/:table/rows/:id/family', async (req) => {
    const { target, cat } = await load(req), result = await familyRows(target, cat, cat.table(req.params.table), req.params.id, viewer(req))
    for (const p of result.parts) if (p.rows.length) idle.opened(req.params.db, p.table, req.me!.id)
    return result
  })
}
