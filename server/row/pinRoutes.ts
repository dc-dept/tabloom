// 釘選與最近看過的，只有本人看得到。
import type { Pin } from '../../shared/types.ts'
import { read as readPins } from './pins.ts'
import { tableOid } from './trash.ts'
import { object, name, type Params, type TableParams, id } from '../formats.ts'
import type { Context } from '../editing.ts'

export const pinRoutes = ({ app, pins, prefs, sprouts, load, owner }: Context) => {
  const pin = object({ table: name, row: { type: 'string', maxLength: 300 } }, ['table', 'row'])

  app.get<Params>('/api/databases/:db/pins', async (req) => {
    const { target, cat } = await load(req)
    return pins.list(target, cat, owner(req))
  })

  app.put<Params & { Body: Pin & { on: boolean } }>('/api/databases/:db/pins', { schema: { body: object({ ...pin.properties, on: { type: 'boolean' } }, ['table', 'row', 'on']) } },
    async (req) => {
      const { target, cat } = await load(req)
      await pins.set(target, cat, owner(req), req.body, req.body.on)
      return {}
    })

  /** 打開一筆時記下來。 */
  app.post<Params & { Body: Pin }>('/api/databases/:db/recent', { schema: { body: pin } }, async (req) => {
    const { target, cat } = await load(req)
    const oid = await tableOid(target, cat, cat.table(req.body.table))
    await prefs.sawRow(oid, owner(req), req.body.row)
    sprouts.looked(req.me!.id, req.params.db, oid)
    return {}
  })

  /** 釘選的與最近看過的，用本人的權限讀出內容；左側只要釘選的。 */
  app.get<Params & { Querystring: { only?: 'pins' } }>('/api/databases/:db/shelf', { schema: { querystring: object({ only: { const: 'pins' } }) } },
    async (req) => {
      const { target, cat } = await load(req)
      const [pinned, recent] = await Promise.all([pins.list(target, cat, owner(req)), req.query.only ? [] : prefs.recent(target, cat, owner(req))])
      return { pins: await readPins(target, cat, pinned), recent: await readPins(target, cat, recent) }
    })

  app.put<{ Params: TableParams; Body: { view: string | null } }>('/api/databases/:db/tables/:table/last', { schema: { body: object({ view: { anyOf: [id, { type: 'null' }] } }, ['view']) } }, async (req) => {
    const { target, cat } = await load(req)
    const oid = await tableOid(target, cat, cat.table(req.params.table))
    await prefs.sawView(oid, owner(req), req.body.view)
    sprouts.looked(req.me!.id, req.params.db, oid)
    return {}
  })
}
