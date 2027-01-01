// 程式用的金鑰：會改資料的人都能自己開。
import type { ProgramNews } from '../../shared/types.ts'
import { granting } from './granting.ts'
import { list, object, name, type DbRequest, days, accountParams } from '../formats.ts'
import type { Context } from '../editing.ts'

export const programRoutes = (ctx: Context) => {
  const { app, programs, databases, load, canCreate, owner, own, isManager } = ctx
  const programBody = { name: { type: 'string', minLength: 1, maxLength: 100, pattern: '\\S' }, create: { type: 'boolean' }, remove: { type: 'boolean' }, tables: list(object({ table: name, match: list(name, 5), fields: list(name, 500) }, ['table', 'match', 'fields']), 200) }
  const programFields = ['name', 'create', 'remove', 'tables']
  const { granted, important } = granting(ctx)
  app.get('/api/databases/:db/programs', async (req) => {
    const { target, cat, access } = await load(req), manager = await isManager(req)
    const [mine, all] = [await programs.list(req.params.db, req.me!.id, cat), manager ? await programs.list(req.params.db, null, cat) : []]
    return { programs: mine, others: all.filter((p) => !mine.some((m) => m.id === p.id)), made: await programs.tables(target, cat, owner(req)), canCreate: await canCreate(target, cat, access) }
  })
  /** 要提醒的：金鑰快到期或停了，以及自己負責、程式建的表有什麼要補。 */
  app.get('/api/databases/:db/programs/news', async (req): Promise<ProgramNews> => {
    const { target, cat } = await load(req)
    return { due: await programs.due(owner(req), await isManager(req)), tables: (await programs.tables(target, cat, owner(req))).filter((t) => t.mine && (t.noNote || t.like)) }
  })
  app.post('/api/databases/:db/programs', { schema: { body: object({ ...programBody, days }, [...programFields, 'days']) } },
    async (req) => { await important(req, req.body); await granted(req, req.body); return programs.open(owner(req), req.body, req.body.days) })
  app.put('/api/databases/:db/programs/:id', { schema: { ...accountParams.schema, body: object(programBody, programFields) } },
    async (req) => { await important(req, req.body, req.params.id); await programs.change(owner(req), req.params.id, req.body, await granted(req, req.body)); return {} })
  app.post('/api/databases/:db/programs/:id/token', { schema: { ...accountParams.schema, body: object({ days }, ['days']) } },
    async (req) => { await load(req); return programs.renew(owner(req), req.params.id, req.body.days) })
  app.post('/api/databases/:db/programs/:id/resume', { schema: { ...accountParams.schema, body: object({ days }) } },
    async (req) => { await load(req); await programs.resume(owner(req), req.params.id, req.body.days); return {} })
  /** 管理者能停用與刪除每一把，但不能替別人恢復。 */
  const reach = async (req: DbRequest) => { await load(req); return await isManager(req) ? null : req.me!.id }
  app.post('/api/databases/:db/programs/:id/pause', accountParams, async (req) => { await programs.pause(req.params.db, await reach(req), req.params.id); return {} })
  app.delete('/api/databases/:db/programs/:id', accountParams, async (req) => { await programs.remove(req.params.db, await reach(req), req.params.id); return {} })
  app.post('/api/databases/:db/programs/:id/take', accountParams, async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    await programs.take(owner(req), req.params.id)
    return {}
  })
  /** 和很像的那張不是同一件事，不再提醒。 */
  app.post('/api/databases/:db/tables/:table/apart', async (req) => {
    const { cat } = await load(req)
    await programs.apart(req.params.db, own(req, cat).name)
    return {}
  })
}
