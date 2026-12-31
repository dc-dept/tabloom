// 請每個人確認自己的資料。
import { type Proposal, canKeep, type Me } from '../../shared/types.ts'
import { Asks } from './asks.ts'
import { UserError } from '../errors.ts'
import { type TableParams, type DatabaseParams, object, name, answered, proposed } from '../formats.ts'
import type { Context } from '../editing.ts'

export const confirmRoutes = ({ pool, app, load }: Context) => {
  const asksFor = async (req: { params: unknown; me: Me | null }) => {
    const { target, cat } = await load(req)
    const { db, table } = req.params as TableParams
    return { cat, asks: new Asks(pool, db, target), table: cat.table(table) }
  }
  /** 發起與看進度的人要能修改資料，才知道別人說的對不對、也才改得了。 */
  const keeperOf = async (req: { params: unknown; me: Me | null }) => {
    const found = await asksFor(req)
    if (!canKeep(found.table)) throw new UserError('只有可以修改、也看得到全部資料的人能請大家確認。', 403)
    return found
  }
  app.get<{ Params: DatabaseParams }>('/api/databases/:db/asks', async (req) => {
    const { target, cat } = await load(req)
    return new Asks(pool, req.params.db, target).mine(cat, req.me!.email)
  })
  app.put<{ Params: TableParams; Body: { field: string; message: string } }>('/api/databases/:db/tables/:table/ask', { schema: { body: object({ field: name, message: { type: 'string', maxLength: 500 } }, ['field', 'message']) } },
    async (req) => { const { cat, asks, table } = await keeperOf(req); if (table.draft) throw new UserError(`「${table.name}」還是草稿，大家還看不到。變成正式之後再請大家確認。`, 409); await asks.start(cat, table, req.body.field, req.body.message.trim(), req.me!.id); return {} })
  app.get<{ Params: TableParams; Querystring: { field?: string } }>('/api/databases/:db/tables/:table/ask', { schema: { querystring: object({ field: name }) } }, async (req) => {
    const { cat, asks, table } = await keeperOf(req)
    // 管理者替誰藏了這張表，他就打不開連結。
    const blind = async () => (await cat.meta.limits(table.name)).flatMap((l) => (l.limit.hidden ? [l.email.toLowerCase()] : []))
    if (req.query.field !== undefined) return asks.progress(cat, table, { id: null, field: req.query.field }, await cat.meta.people(), await blind())
    if (!table.ask) throw new UserError('這次確認已經結束了。', 404)
    return asks.progress(cat, table, table.ask, await cat.meta.people(), await blind(), await cat.meta.pending())
  })
  app.delete<{ Params: TableParams }>('/api/databases/:db/tables/:table/ask', async (req) => { const { asks, table } = await keeperOf(req); await asks.stop(table.name); return {} })
  app.post<{ Params: TableParams; Body: { row: string; ok: boolean; note: string; changes?: Proposal[] } }>('/api/databases/:db/tables/:table/ask/answers',
    { schema: { body: object({ ...answered, ok: { type: 'boolean' }, note: { type: 'string', maxLength: 1000 }, changes: proposed }, ['row', 'ok', 'note']) } },
    async (req) => {
      const { cat, asks, table } = await asksFor(req)
      const { row, ok, note, changes = [] } = req.body
      if (!ok && !note.trim() && !changes.length) throw new UserError('請寫下哪裡不對。')
      await asks.answer(cat, table, req.me!.email, req.me!.id, row, ok, note.trim(), ok ? [] : changes)
      return {}
    })
  app.post<{ Params: TableParams; Body: { row: string } }>('/api/databases/:db/tables/:table/ask/settle', { schema: { body: object(answered, ['row']) } },
    async (req) => { const { asks, table } = await keeperOf(req); await asks.settle(table, req.body.row); return {} })
}
