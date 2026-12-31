// 測試區的重建。
import { object, list, name } from '../formats.ts'
import type { Context } from '../editing.ts'

export const playgroundRoutes = ({ playground, app, adminOnly }: Context) => {
  if (playground) {
    app.get('/api/playground', { preHandler: adminOnly }, (req) => playground.plan(req.me!))
    app.post<{ Body: { tables: string[] } }>('/api/playground/reset', { preHandler: adminOnly, schema: { body: object({ tables: list(name, 10_000) }, ['tables']) } },
      async (req) => { await playground.reset(req.me!.email, req.body.tables); return {} })
  }
}
