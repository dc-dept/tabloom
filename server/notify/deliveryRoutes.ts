// 定時送到 Teams 的頻道與 email。
import { tablesIn } from '../access/everyone.ts'
import { UserError } from '../errors.ts'
import { type DbRequest, viewParams, object, name, type DatabaseParams, list } from '../formats.ts'
import type { Context } from '../editing.ts'

export const deliveryRoutes = ({ databases, app, teams, deliveries, viewMeta, knownZone, load, viewName, sharing }: Context) => {
  /** 分享給全公司的資料庫，頻道裡只會出現全公司看得到的；預覽時告訴設定的人。 */
  const forAll = async (db: string) => (await databases.connectEveryone(db) ? { everyone: true as const } : {})
  /** 頻道裡的人不一定有權限看這張表，所以由管理者決定要不要送；全公司本來就看得到的，負責人也可以。 */
  const teamsView = async (req: DbRequest) => {
    const { db, id } = req.params as { db: string; id: string }
    const { meta, table } = await viewMeta(req)
    return { db, id, meta, by: await sharing.publisher(req, [table.name], { content: true }) }
  }
  app.get('/api/databases/:db/views/:id/teams', { schema: { params: viewParams } }, async (req) => {
    const { db, id, by } = await teamsView(req)
    const zone = knownZone(String(req.headers['x-time-zone'] ?? 'UTC')), all = await forAll(db)
    // 管理者可以例外，所以兩種都給他看，勾之前就知道會多出什麼。
    const whole = all.everyone && by === 'manager' ? await teams.preview(db, req.me!.id, id, zone, true) : undefined
    return { notice: await teams.read(id), preview: { ...await teams.preview(db, req.me!.id, id, zone).catch((e) => { if (whole && e instanceof UserError) return { title: e.message, lines: [] }; throw e }), ...all, ...(whole && { whole }) } }
  })
  app.put('/api/databases/:db/views/:id/teams',
    { schema: { params: viewParams, body: object({ url: { type: 'string', minLength: 1, maxLength: 4000 }, hour: { type: 'integer', minimum: 0, maximum: 23 }, timeZone: name, whole: { type: 'boolean' } }, ['hour', 'timeZone']) } },
    async (req) => {
      const { db, id, meta, by } = await teamsView(req)
      const { url: given, hour, timeZone, whole } = req.body
      if (by === 'keeper') await meta.setKeeper(id, 'teams', true)
      await teams.save(db, req.me!.id, id, given, hour, knownZone(timeZone), by === 'manager' && whole === true)
      if (by === 'manager') await meta.setKeeper(id, 'teams', false)
      return {}
    })
  app.delete('/api/databases/:db/views/:id/teams', { schema: { params: viewParams } }, async (req) => { await teams.remove((await teamsView(req)).id); return {} })

  /** 每週或每月自動送出；what 是報告的編號，或 weekly（每週整理）。 */
  type DeliveryParams = DatabaseParams & { what: string }
  const deliveryParams = object({ db: name, what: { type: 'string', pattern: '^(weekly|\\d{1,18})$' } }, ['db', 'what'])
  const planFields = {
    span: { type: ['string', 'null'], enum: ['上個星期', '上個月', null] }, detail: { type: 'boolean' }, channel: { type: ['string', 'null'], pattern: '^\\d{1,18}$' }, timeZone: name, whole: { type: 'boolean' },
  }
  const planBody = object({ ...planFields, every: { type: 'string', enum: ['week', 'month'] }, day: { type: 'integer', minimum: 1, maximum: 28 }, hour: { type: 'integer', minimum: 0, maximum: 23 }, people: { ...list({ type: 'string', pattern: '^\\d{1,18}$' }), maxItems: 200 } },
    ['every', 'day', 'hour', 'span', 'detail', 'channel', 'people', 'timeZone'])
  const deliveryOf = async (req: DbRequest) => {
    const { db, what } = req.params as DeliveryParams
    if (what === 'weekly') { await databases.requireOwner(db, req.me!.id); return { db, view: null, meta: null, by: 'manager' as const } }
    const { cat } = await load(req), table = cat.tables.find((t) => t.views.some((v) => v.id === what && v.kind === 'overview'))
    if (!table) { await databases.requireOwner(db, req.me!.id); throw new UserError('這份報告已經被刪除。', 404) }
    // 用存好的內容判斷：有他看不到的表時，畫面上的那一份已經拿掉了。
    const { config } = (await cat.meta.view(what))!
    return { db, view: what, meta: cat.meta, by: await sharing.publisher(req, tablesIn(table.name, config.tiles), { content: true }) }
  }
  app.get('/api/databases/:db/deliveries/:what', { schema: { params: deliveryParams } }, async (req) => { const { db, view } = await deliveryOf(req); return { ...await deliveries.read(db, view), ...await forAll(db) } })
  app.post('/api/databases/:db/deliveries/:what/preview',
    { schema: { params: deliveryParams, body: object(planFields, ['span', 'detail', 'channel', 'timeZone']) } }, async (req) => {
      const { db, view, by } = await deliveryOf(req)
      const preview = await deliveries.preview(db, req.me!.id, view, { ...req.body, whole: by === 'manager' && req.body.whole === true }, knownZone(req.body.timeZone))
      return { preview: preview && req.body.channel !== null ? { ...preview, ...await forAll(db) } : preview }
    })
  app.put('/api/databases/:db/deliveries/:what', { schema: { params: deliveryParams, body: planBody } }, async (req) => {
    const { db, view, meta, by } = await deliveryOf(req)
    if (by === 'keeper') await meta!.setKeeper(view!, 'delivery', true)
    await deliveries.save(db, req.me!.id, view, { ...req.body, whole: by === 'manager' && req.body.whole === true }, knownZone(req.body.timeZone))
    if (by === 'manager' && view !== null) await meta!.setKeeper(view, 'delivery', false)
    return {}
  })
  app.delete('/api/databases/:db/deliveries/:what', { schema: { params: deliveryParams } }, async (req) => { const { db, view } = await deliveryOf(req); await deliveries.remove(db, view); return {} })
  app.post('/api/databases/:db/channels', { schema: { body: object({ name, url: { type: 'string', minLength: 1, maxLength: 4000 } }, ['name', 'url']) } }, async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    return deliveries.addChannel(req.params.db, viewName(req.body.name), req.body.url)
  })
  app.patch('/api/databases/:db/channels/:id', { schema: { params: viewParams, body: object({ name }, ['name']) } }, async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    await deliveries.renameChannel(req.params.db, req.params.id, viewName(req.body.name))
    return {}
  })
  app.delete('/api/databases/:db/channels/:id', { schema: { params: viewParams } }, async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    await deliveries.removeChannel(req.params.db, req.params.id)
    return {}
  })
}
