// 查不到的，缺哪一類資料。
import { MISSING_LENGTH } from './missing.ts'
import { type DatabaseParams, type Params, object, list } from '../formats.ts'
import type { Context } from '../editing.ts'

export const missingRoutes = ({ app, missing, databases, load, owner }: Context) => {
  app.get<{ Params: DatabaseParams }>('/api/databases/:db/missing', async (req) => { const { target, cat } = await load(req); return missing.list(target, cat, req.params.db, await databases.isOwner(req.params.db, req.me!.id)) })
  /** 他自己在畫面上說少了什麼。那筆資料存不存在，回答都一樣。 */
  app.post<Params & { Body: { table: string | null; note: string } }>('/api/databases/:db/missing', { schema: { body: object({ table: { type: ['string', 'null'], minLength: 1, maxLength: 1000 }, note: { type: 'string', minLength: 1, maxLength: MISSING_LENGTH } }, ['table', 'note']) } }, async (req) => {
    const { target, cat } = await load(req), { table, note } = req.body
    await missing.add(target, cat, owner(req), table === null ? null : cat.table(table), note, true)
    return { receipt: await missing.receipt(target, cat, owner(req), table === null ? null : cat.table(table), note) }
  })
  /** 他自己留著的收據，現在找得到了的是哪幾件。 */
  app.post<{ Params: DatabaseParams; Body: { receipts: string[] } }>('/api/databases/:db/missing/arrived', { schema: { body: object({ receipts: list({ type: 'string', maxLength: 5000 }, 20) }) } }, async (req) => {
    const { target, cat } = await load(req)
    return missing.arrived(target, cat, owner(req), req.body.receipts)
  })
  app.post<{ Params: DatabaseParams & { id: string }; Body?: { undo?: boolean } }>('/api/databases/:db/missing/:id/done', { schema: { body: { anyOf: [{ type: 'null' }, object({ undo: { type: 'boolean' } })] } } }, async (req) => {
    const { target, cat } = await load(req)
    await missing.settle(target, cat, req.params.db, await databases.isOwner(req.params.db, req.me!.id), req.params.id, !!req.body?.undo)
    return {}
  })
}
