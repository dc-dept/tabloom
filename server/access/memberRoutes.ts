// 邀請、群組、申請加入、換管理者，以及每位同事看得到哪些資料。
import type { Access, Me, RowLimit, Shared } from '../../shared/types.ts'
import { applyLimit, previewLimit } from './limits.ts'
import { syncGates } from './gates.ts'
import { type Params, object, name, access, list, type DatabaseParams, id, fixedCondition, closedColumns, type TableParams } from '../formats.ts'
import type { Context } from '../editing.ts'

export const memberRoutes = ({ app, databases, auth, staff, requests, registrar, handoff, load, change }: Context) => {
  app.get<Params>('/api/databases/:db/members', async (req) => databases.members(req.params.db, req.me!.id))

  const until = { type: ['string', 'null'], maxLength: 40 }
  type Terms = { access: Access; hidden?: string[]; until?: string | null }
  app.post<Params & { Body: { email: string } & Partial<Terms> }>('/api/databases/:db/members',
    { schema: { body: object({ email: name, access, hidden: list(name, 1000), until }, ['email']) } },
    async (req): Promise<Shared> => {
      // 先確認是管理者，才查詢或建立對方的帳號。
      await databases.requireOwner(req.params.db, req.me!.id)
      const { token, ...member } = await auth.colleague(req.body.email, req.me!.admin)
      const shared = await databases.share(req.params.db, req.me!.id, member, req.body.access ?? null, req.body)
      void staff.met([req.body.email])
      return { token, ...shared }
    })

  app.patch<{ Params: DatabaseParams & { user: string }; Body: Omit<Terms, 'hidden'> }>('/api/databases/:db/members/:user',
    { schema: { params: object({ db: id, user: id }, ['db', 'user']), body: object({ access, until }, ['access']) } },
    async (req): Promise<Shared> => ({ token: null, ...await databases.setAccess(req.params.db, req.me!.id, req.params.user, req.body.access, req.body) }))

  app.delete<{ Params: DatabaseParams & { user: string } }>('/api/databases/:db/members/:user',
    async (req) => ({ leftover: await databases.removeMember(req.params.db, req.me!.id, req.params.user) }))

  app.post<{ Params: DatabaseParams & { user: string } }>('/api/databases/:db/members/:user/follow', { schema: { params: object({ db: id, user: id }, ['db', 'user']) } },
    async (req) => ({ leftover: await databases.followGroup(req.params.db, req.me!.id, req.params.user) }))

  type ShareRequest = { Params: DatabaseParams & { id: string } }
  app.post<Params & { Body: { group: string; access: 'view' | 'edit'; hidden?: string[] } }>('/api/databases/:db/groups',
    { schema: { body: object({ group: id, access, hidden: list(name, 1000) }, ['group', 'access']) } },
    async (req) => databases.addShare(req.params.db, req.me!.id, req.body.group, req.body.access, req.body.hidden ?? []))
  app.patch<ShareRequest & { Body: { access: 'view' | 'edit' } }>('/api/databases/:db/groups/:id', { schema: { params: object({ db: id, id }, ['db', 'id']), body: object({ access }, ['access']) } },
    async (req) => databases.setShare(req.params.db, req.me!.id, req.params.id, req.body.access))
  app.delete<ShareRequest>('/api/databases/:db/groups/:id', { schema: { params: object({ db: id, id }, ['db', 'id']) } },
    async (req) => ({ leftover: await databases.removeShare(req.params.db, req.me!.id, req.params.id) }))

  // 還不是成員的人也能申請，所以不經過 load，也不透露名稱與管理者。
  const accessOf = async (req: { params: unknown; me: Me | null }) => (await databases.list(req.me!.id)).find((d) => d.id === (req.params as DatabaseParams).db)?.access
  app.get<Params>('/api/databases/:db/requests/mine', async (req) => requests.mine(req.params.db, req.me!.id, await accessOf(req)))
  app.post<Params & { Body: { access: 'view' | 'edit'; note: string } }>('/api/databases/:db/requests', { schema: { body: object({ access, note: { type: 'string', maxLength: 500 } }, ['access', 'note']) } },
    async (req) => { await requests.ask(req.params.db, req.me!.id, req.body.access, req.body.note.trim(), await accessOf(req)); return {} })
  app.delete<Params>('/api/databases/:db/requests/mine', async (req) => { await requests.withdraw(req.params.db, req.me!.id); return {} })
  app.get<Params>('/api/databases/:db/requests', async (req) => { await databases.requireOwner(req.params.db, req.me!.id); return requests.list(req.params.db) })
  app.post<ShareRequest & { Body: { access: 'view' | 'edit'; hidden?: string[]; open?: string[]; until?: string | null } }>('/api/databases/:db/requests/:id/approve',
    { schema: { params: object({ db: id, id }, ['db', 'id']), body: object({ access, hidden: list(name, 1000), open: list(name, 1000), until }, ['access']) } },
    async (req): Promise<Shared> => {
      await databases.requireOpen(req.params.db, req.me!.id)
      const member = await requests.waiting(req.params.db, req.params.id)
      const shared = await databases.share(req.params.db, req.me!.id, member, req.body.access, req.body)
      await requests.approve(req.params.id, req.me!.id)
      return { token: null, ...shared }
    })
  app.post<ShareRequest & { Body: { reply: string } }>('/api/databases/:db/requests/:id/refuse', { schema: { params: object({ db: id, id }, ['db', 'id']), body: object({ reply: { type: 'string', maxLength: 500 } }, ['reply']) } },
    async (req) => { await databases.requireOwner(req.params.db, req.me!.id); await requests.refuse(req.params.db, req.params.id, req.me!.id, req.body.reply.trim()); return {} })
  app.put<Params & { Body: { user: string } }>('/api/databases/:db/owner', { schema: { body: object({ user: id }, ['user']) } },
    async (req) => {
      const { to, ...done } = await databases.handOver(req.params.db, req.me!.id, req.body.user)
      await registrar.handed(req.params.db, req.me!.email, to)
      await handoff.tellAll(req.params.db, req.body.user, req.me!.email)
      return done
    })

  app.post<Params>('/api/databases/:db/owner/take', async (req) => {
    const { from, ...done } = await registrar.takeOver(req.params.db, req.me!)
    await handoff.tellAll(req.params.db, req.me!.id, from)
    return done
  })

  const rowLimit = object({ ...fixedCondition, hidden: { type: 'boolean' }, columns: closedColumns }, ['match', 'filters'])
  type LimitRequest = { Params: TableParams & { user: string }; Body: RowLimit }
  app.post<LimitRequest>('/api/databases/:db/members/:user/limits/:table/preview', { schema: { body: rowLimit } }, async (req) => {
    const { email } = await databases.managedMember(req.params.db, req.me!.id, req.params.user)
    const { target, cat } = await load(req)
    return previewLimit(target, cat, cat.table(req.params.table), req.body, email)
  })

  app.put<LimitRequest>('/api/databases/:db/members/:user/limits/:table', { schema: { body: rowLimit } }, async (req) => {
    const member = await databases.managedMember(req.params.db, req.me!.id, req.params.user)
    return change(req, async (tx, cat) => {
      const table = cat.table(req.params.table)
      await cat.meta.saveLimit(table.name, req.params.user, req.body)
      await applyLimit(tx, cat, table, req.body, member)
      // 只看得到一部分的人不能再同意別人的修改。
      await syncGates(tx, cat.meta.db, cat.meta.database, cat.schema)
      return {}
    })
  })
}
