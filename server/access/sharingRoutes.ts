// 表的負責人決定這張表給誰看：分享、同意申請、調了部門的人要不要留。規則在 sharing.ts。
import { closedColumns, fixedCondition, id, name, object } from '../formats.ts'
import type { Context } from '../editing.ts'

export const sharingRoutes = ({ app, sharing }: Context) => {
  // 管理者與表的負責人走同一個入口；要加上新的分享方式（例如 AI 幫忙準備、本人按一下）也從這裡。
  const rowLimit = object({ ...fixedCondition, hidden: { type: 'boolean' }, columns: closedColumns }, ['match', 'filters'])
  app.post('/api/databases/:db/members/:user/limits/:table/preview', { schema: { body: rowLimit } },
    (req) => sharing.preview(req, req.params.user, req.params.table, req.body))
  app.put('/api/databases/:db/members/:user/limits/:table', { schema: { body: rowLimit } },
    async (req) => { await sharing.open(req, req.params.user, req.params.table, req.body); return {} })
  app.get('/api/databases/:db/tables/:table/people', (req) => sharing.people(req, req.params.table))

  app.get('/api/databases/:db/sees', (req) => sharing.sees(req))
  const note = { type: 'string', maxLength: 500 }
  app.post('/api/databases/:db/sees', { schema: { body: object({ table: name, note }, ['table', 'note']) } },
    async (req) => { await sharing.ask(req, req.body.table, req.body.note.trim()); return {} })
  app.post('/api/databases/:db/sees/answer', { schema: { body: object({ table: name, user: id, to: { type: 'string', pattern: '^(group:)?\\d{1,18}$' }, ok: { type: 'boolean' }, reply: note, limit: rowLimit }, ['table', 'user', 'to', 'ok']) } },
    async (req) => { await sharing.answer(req, { ...req.body, ...(req.body.reply !== undefined && { reply: req.body.reply.trim() }) }); return {} })
  app.post('/api/databases/:db/sees/still', { schema: { body: object({ table: name, user: id, keep: { type: 'boolean' } }, ['table', 'user', 'keep']) } },
    async (req) => { await sharing.still(req, req.body); return {} })
}
