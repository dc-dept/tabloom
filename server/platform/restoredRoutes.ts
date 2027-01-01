// 還原備份之後先沒有恢復的，由能決定的人勾選。
import { id, list, object } from '../formats.ts'
import type { Context } from '../editing.ts'

export const restoredRoutes = ({ app, restored }: Context) => {
  const ids = list(id, 5000)
  app.get('/api/restored', async (req) => restored.page(req.me!))
  app.post('/api/restored', { schema: { body: object({ give: ids, leave: ids, seen: { type: 'boolean' } }, ['give', 'leave']) } }, async (req) => restored.decide(req.me!, req.body))
}
