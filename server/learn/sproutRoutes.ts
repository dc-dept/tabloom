// 每個人自己的小苗，只有本人看得到。
import { SLOTS } from '../../shared/learn/sprout.ts'
import { object, name } from '../formats.ts'
import type { Context } from '../editing.ts'

export const sproutRoutes = ({ app, sprouts }: Context) => {
  app.get('/api/sprout', async (req) => sprouts.read(req.me!.id))
  app.post('/api/sprout/skins', { schema: { body: object({ skin: name }, ['skin']) } }, async (req) => sprouts.buy(req.me!.id, req.body.skin))
  app.put('/api/sprout/worn', { schema: { body: object(Object.fromEntries(Object.keys(SLOTS).map((s) => [s, name]))) } }, async (req) => sprouts.wear(req.me!.id, req.body))
  app.put('/api/sprout/off', { schema: { body: object({ off: { type: 'boolean' } }, ['off']) } }, async (req) => sprouts.hide(req.me!.id, req.body.off))
}
