// 有沒有人改過、訂閱與提醒的數字。
import type { Here, Clock, WatchMail } from '../../shared/types.ts'
import * as rows from '../row/rows.ts'
import { type Params, object, name, list, clock, type DatabaseParams, viewParams, id } from '../formats.ts'
import type { Context } from '../editing.ts'

export const watchRoutes = ({ app, databases, fresh, presence, watches, openAs, load, viewer, owner, knownZone }: Context) => {
  // 畫面開著時會一直問，所以盡量不碰資料庫；但每次都確認他還是成員。
  app.get<Params & { Querystring: { table: string | string[] } }>('/api/databases/:db/fresh', { schema: { querystring: object({ table: { anyOf: [name, list(name, 60)] } }, ['table']) } }, async (req) => {
    const { db } = req.params
    await databases.connect(db, req.me!.id)
    return fresh.read(db, req.me!.id, [req.query.table].flat(), () => load(req), () => databases.manager(db))
  })
  // 同時說自己在哪一格，也問同事在哪裡。不用一直連著的連線，前面有哪一種代理伺服器都能用。
  const cellId = { type: 'string', minLength: 1, maxLength: 200 }
  app.post<Params & { Body: { tables: string[]; here: Here } }>('/api/databases/:db/fresh', { schema: { body: object({
    tables: list(name, 60), here: object({ tab: { type: 'string', pattern: '^[A-Za-z0-9-]{1,40}$' }, turn: { type: 'integer', minimum: 0 }, table: name, row: cellId, field: name, editing: { type: 'boolean' } }, ['tab']),
  }, ['tables', 'here']) } }, async (req) => {
    const { db } = req.params, { id, email } = req.me!, { tables, here } = req.body
    const mine = await databases.connect(db, id)
    presence.say(db, id, email, here)
    const [marks, others] = await Promise.all([
      fresh.read(db, id, tables, () => load(req), () => databases.manager(db)),
      here.table === undefined ? [] : fresh.sights(db, id, [here.table], () => load(req)).then((all) => presence.others(db, id, here.table!, all.get(here.table!), async () => mine)),
    ])
    return { ...marks, others }
  })

  app.post<Params & { Body: Clock }>('/api/databases/:db/reminders', { schema: { body: clock } }, async (req) => {
    const { target, cat } = await load(req)
    return rows.countReminders(target, cat, viewer(req, req.body))
  })

  app.get<Params>('/api/databases/:db/watches', async (req) => {
    const { target, cat } = await load(req)
    return watches.list(target, cat, owner(req))
  })

  app.put<Params & { Body: { table: string; row: string | null; mail?: WatchMail; timeZone: string } }>('/api/databases/:db/watches',
    { schema: { body: object({ table: name, row: { type: ['string', 'null'], maxLength: 300 }, mail: { type: 'string', enum: ['no', 'soon', 'day'] }, timeZone: name }, ['table', 'row', 'timeZone']) } },
    async (req) => {
      const { table, row, mail, timeZone } = req.body
      const { target, cat } = await load(req)
      await watches.set(target, cat, owner(req), { table, row, mail, zone: knownZone(timeZone) })
      return {}
    })

  app.delete<{ Params: DatabaseParams & { id: string } }>('/api/databases/:db/watches/:id', { schema: { params: viewParams } }, async (req) => {
    await databases.connect(req.params.db, req.me!.id)
    await watches.remove(owner(req), req.params.id)
    return {}
  })

  app.get<Params>('/api/databases/:db/watched', async (req) => {
    await databases.connect(req.params.db, req.me!.id)
    const pending = await watches.pending(owner(req))
    return pending.length ? watches.news(await openAs(req.params.db, req.me!.id), owner(req), pending) : []
  })

  app.post<Params & { Body: { items: { id: string; at: string }[] } }>('/api/databases/:db/watched/seen', { schema: { body: object({ items: list(object({ id, at: { type: 'string', maxLength: 40 } }, ['id', 'at']), 200) }, ['items']) } },
    async (req) => { await databases.connect(req.params.db, req.me!.id); await watches.seen(owner(req), req.body.items); return {} })
}
