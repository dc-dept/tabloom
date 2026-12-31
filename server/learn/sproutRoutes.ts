// 每個人自己的絨絨獸，只有本人看得到。
import { REASONS, SLOTS, type Reason } from '../../shared/learn/sprout.ts'
import { FURNITURE, ME, type Spots } from '../../shared/learn/room.ts'
import { object, name } from '../formats.ts'
import type { Context } from '../editing.ts'

export const sproutRoutes = ({ app, sprouts }: Context) => {
  app.get('/api/sprout', async (req) => sprouts.read(req.me!.id))
  app.post('/api/sprout/skins', { schema: { body: object({ skin: name }, ['skin']) } }, async (req) => sprouts.buy(req.me!.id, req.body.skin))
  app.put('/api/sprout/worn', { schema: { body: object(Object.fromEntries(Object.keys(SLOTS).map((s) => [s, name]))) } }, async (req) => sprouts.wear(req.me!.id, req.body))
  app.get('/api/sprout/thanks', async (req) => sprouts.thanks(req.me!.id))
  app.post('/api/sprout/thanks', { schema: { body: object({ to: { type: 'string', pattern: '^\\d{1,18}$' }, why: { type: 'string', enum: Object.keys(REASONS) } }, ['to', 'why']) } },
    async (req) => sprouts.thank(req.me!.id, req.body.to, req.body.why as Reason))
  app.get('/api/sprout/months', async (req) => sprouts.months(req.me!.id))
  app.post('/api/sprout/furniture', { schema: { body: object({ item: name }, ['item']) } }, async (req) => sprouts.furnish(req.me!.id, req.body.item))
  app.put('/api/sprout/room', { schema: { body: object(Object.fromEntries([ME, ...FURNITURE].map((f) => [f.id, { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 }]))) } }, async (req) => sprouts.arrange(req.me!.id, req.body as Spots))
  app.put('/api/sprout/off', { schema: { body: object({ off: { type: 'boolean' } }, ['off']) } }, async (req) => sprouts.hide(req.me!.id, req.body.off))
}
