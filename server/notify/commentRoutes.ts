// 在一筆資料上留言、提到同事。
import type { CommentTo } from '../../shared/types.ts'
import { UserError } from '../errors.ts'
import { type DbRequest, type DatabaseParams, type RowParams, object, list, id, name } from '../formats.ts'
import type { Context } from '../editing.ts'

export const commentRoutes = ({ databases, app, comments, seats, owner, load }: Context) => {
  /** 停用之後只能看，留言也不能再加、再刪。 */
  const canTalk = async (req: DbRequest) => {
    if ((await databases.connect((req.params as DatabaseParams).db, req.me!.id)).frozen) throw new UserError('這個資料庫已經停用，現在只能看，不能留言。', 409)
  }
  app.get<{ Params: RowParams }>('/api/databases/:db/tables/:table/rows/:id/comments', async (req) => {
    const { mine, all } = await seats(req)
    return comments.list(mine, await all(), owner(req), req.params.table, req.params.id)
  })
  app.get<{ Params: RowParams }>('/api/databases/:db/tables/:table/rows/:id/readers', async (req) => {
    const { mine, all, open } = await seats(req)
    return comments.people(mine, await all(), open, owner(req), req.params.table, req.params.id)
  })
  const commentBody = object({ text: { type: 'string', maxLength: 2000 }, to: list(object({ user: id, mention: { type: 'boolean' }, fields: list(name, 2000) }, ['user', 'mention', 'fields']), 50) }, ['text'])
  app.post<{ Params: RowParams; Body: { text: string; to?: CommentTo[] } }>('/api/databases/:db/tables/:table/rows/:id/comments',
    { schema: { body: commentBody } },
    async (req) => {
      await canTalk(req)
      const { mine, all, open } = await seats(req)
      return comments.add(mine, await all(), open, owner(req), req.params.table, req.params.id, req.body.text.trim(), req.body.to ?? [])
    })
  app.patch<{ Params: DatabaseParams & { id: string }; Body: { text: string; to?: CommentTo[] } }>('/api/databases/:db/comments/:id', { schema: { body: commentBody } }, async (req) => {
    await canTalk(req)
    const { mine, all, open } = await seats(req)
    return comments.edit(mine, await all(), open, owner(req), req.params.id, req.body.text.trim(), req.body.to ?? [])
  })
  app.delete<{ Params: DatabaseParams & { id: string } }>('/api/databases/:db/comments/:id', async (req) => {
    await canTalk(req)
    const { mine, all } = await seats(req)
    const whole = await all()
    await comments.remove({ ...owner(req), every: whole === mine }, req.params.id)
    return {}
  })
  app.get<{ Params: DatabaseParams }>('/api/databases/:db/mentions', async (req) => {
    await databases.connect(req.params.db, req.me!.id)
    if (!await comments.anyMention(owner(req))) return []
    const { mine, all } = await seats(req)
    return comments.mentions(mine, all, owner(req))
  })
  app.post<{ Params: DatabaseParams; Body: { ids: string[] } }>('/api/databases/:db/mentions/seen', { schema: { body: object({ ids: list(id, 500) }, ['ids']) } },
    async (req) => { await load(req); await comments.seen(owner(req), req.body.ids); return {} })
}
