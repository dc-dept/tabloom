// 一層連一層的資料：展開到最底層，或反查用在哪裡。
import { bomFor, bomList, bomTree } from './bom.ts'
import { name, object, str } from '../formats.ts'
import type { Context } from '../editing.ts'

export const bomRoutes = ({ app, idle, load }: Context) => {
  app.get('/api/databases/:db/tables/:table/bom',
    { schema: { querystring: object({ by: name, search: str, limit: { type: 'integer', minimum: 1, maximum: 200 } }) } }, async (req) => {
      const { target, cat } = await load(req)
      return bomList(target, cat, bomFor(cat, cat.table(req.params.table), req.query.by), req.query.search ?? '', req.query.limit ?? 50)
    })
  app.get('/api/databases/:db/tables/:table/rows/:id/bom', { schema: { querystring: object({ by: name, up: { const: '1' } }) } }, async (req) => {
    const { target, cat } = await load(req), bom = bomFor(cat, cat.table(req.params.table), req.query.by)
    const tree = await bomTree(target, cat, bom, req.params.id, req.query.up === '1')
    idle.opened(req.params.db, bom.table.name, req.me!.id)
    return tree
  })
}
