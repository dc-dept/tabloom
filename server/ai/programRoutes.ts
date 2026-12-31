// 程式用的金鑰：會改資料的人都能自己開。
import { ownsTable, type ProgramNews, type ProgramSettings } from '../../shared/types.ts'
import { addMatch, checkGrant, ruleOf } from './programs.ts'
import { UserError } from '../errors.ts'
import { careOf } from '../care/care.ts'
import { list, object, name, type DatabaseParams, type DbRequest, type Params, days, accountParams, type TableParams } from '../formats.ts'
import type { Context } from '../editing.ts'

export const programRoutes = ({ pool, platform, fresh, app, programs, databases, load, canCreate, owner, alter, own, isManager }: Context) => {
  const programBody = { name: { type: 'string', minLength: 1, maxLength: 100, pattern: '\\S' }, create: { type: 'boolean' }, remove: { type: 'boolean' }, tables: list(object({ table: name, match: list(name, 5), fields: list(name, 500) }, ['table', 'match', 'fields']), 200) }
  const programFields = ['name', 'create', 'remove', 'tables']
  type ProgramRequest = { Params: DatabaseParams & { id: string } }
  /** 選的要是本人改得到的；認出同一筆的欄位還沒有「不能重複」就順便加上，不必先去設定。 */
  const granted = async (req: DbRequest, body: ProgramSettings) => {
    if (platform) throw new UserError('從平台打開的 tabloom 收不到程式的請求，所以不能開這種金鑰。', 409)
    const { target, cat, access } = await load(req)
    if (body.create && !await canCreate(target, cat, access)) throw new UserError('你不能建立新表，所以程式也不能。', 403)
    for (const t of body.tables) {
      const table = checkGrant(cat, t)
      if (!table) continue
      const at = { params: { ...(req.params as DatabaseParams), table: t.table }, me: req.me, body: {} }
      if (!ownsTable(table)) throw new UserError(`「${t.table}」還沒有設定${t.match.map((m) => `「${m}」`).join('加')}不能重複，程式會分不出是哪一筆。請負責的 ${(await careOf(pool, target, cat, table, owner(req))).who} 在「避免重複或撞期」加上，再開金鑰。`, 409)
      await alter(at, (mine) => { own(at, mine) }, async (tx, now) => { const x = now.table(t.table); if (!ruleOf(x, t.match)) await addMatch(tx, now, x, t.match) }).catch((e: unknown) => {
        throw e instanceof UserError && e.status === 409 && e.message.startsWith('現有的資料') ? new UserError(`「${t.table}」裡已經有重複的${t.match.map((m) => `「${m}」`).join('加')}，程式會分不出是哪一筆。請先整理，或換一欄。`, 409) : e
      })
      fresh.touch((req.params as DatabaseParams).db, true)
    }
    return new Set(cat.tables.map((t) => t.name))
  }
  app.get<Params>('/api/databases/:db/programs', async (req) => {
    const { target, cat, access } = await load(req), manager = await isManager(req)
    const [mine, all] = [await programs.list(req.params.db, req.me!.id, cat), manager ? await programs.list(req.params.db, null, cat) : []]
    return { programs: mine, others: all.filter((p) => !mine.some((m) => m.id === p.id)), made: await programs.tables(target, cat, owner(req)), canCreate: await canCreate(target, cat, access) }
  })
  /** 要提醒的：金鑰快到期或停了，以及自己負責、程式建的表有什麼要補。 */
  app.get<Params>('/api/databases/:db/programs/news', async (req): Promise<ProgramNews> => {
    const { target, cat } = await load(req)
    return { due: await programs.due(owner(req), await isManager(req)), tables: (await programs.tables(target, cat, owner(req))).filter((t) => t.mine && (t.noNote || t.like)) }
  })
  app.post<Params & { Body: ProgramSettings & { days: number } }>('/api/databases/:db/programs', { schema: { body: object({ ...programBody, days }, [...programFields, 'days']) } },
    async (req) => { await granted(req, req.body); return programs.open(owner(req), req.body, req.body.days) })
  app.put<ProgramRequest & { Body: ProgramSettings }>('/api/databases/:db/programs/:id', { schema: { ...accountParams.schema, body: object(programBody, programFields) } },
    async (req) => { await programs.change(owner(req), req.params.id, req.body, await granted(req, req.body)); return {} })
  app.post<ProgramRequest & { Body: { days: number } }>('/api/databases/:db/programs/:id/token', { schema: { ...accountParams.schema, body: object({ days }, ['days']) } },
    async (req) => { await load(req); return programs.renew(owner(req), req.params.id, req.body.days) })
  app.post<ProgramRequest & { Body: { days?: number } }>('/api/databases/:db/programs/:id/resume', { schema: { ...accountParams.schema, body: object({ days }) } },
    async (req) => { await load(req); await programs.resume(owner(req), req.params.id, req.body.days); return {} })
  /** 管理者能停用與刪除每一把，但不能替別人恢復。 */
  const reach = async (req: DbRequest) => { await load(req); return await isManager(req) ? null : req.me!.id }
  app.post<ProgramRequest>('/api/databases/:db/programs/:id/pause', accountParams, async (req) => { await programs.pause(req.params.db, await reach(req), req.params.id); return {} })
  app.delete<ProgramRequest>('/api/databases/:db/programs/:id', accountParams, async (req) => { await programs.remove(req.params.db, await reach(req), req.params.id); return {} })
  app.post<ProgramRequest>('/api/databases/:db/programs/:id/take', accountParams, async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    await programs.take(owner(req), req.params.id)
    return {}
  })
  /** 和很像的那張不是同一件事，不再提醒。 */
  app.post<{ Params: TableParams }>('/api/databases/:db/tables/:table/apart', async (req) => {
    const { cat } = await load(req)
    await programs.apart(req.params.db, own(req, cat).name)
    return {}
  })
}
