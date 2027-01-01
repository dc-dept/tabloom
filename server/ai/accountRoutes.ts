// 共用的帳號與金鑰，給其他系統查詢。
import { previewLimit } from '../access/limits.ts'
import { object, name, accountParams, list, fixedCondition, closedColumns, days } from '../formats.ts'
import type { Context } from '../editing.ts'

export const accountRoutes = ({ app, databases, load }: Context) => {
  app.get('/api/databases/:db/accounts', async (req) => databases.accounts(req.params.db, req.me!.id))

  app.post('/api/databases/:db/accounts',
    { schema: { body: object({ name, access: { type: 'string', enum: ['view', 'edit'] }, days }, ['name', 'access']) } },
    async (req) => databases.addAccount(req.params.db, req.me!.id, req.body.name, req.body.access, { days: req.body.days ?? null }))

  app.post('/api/databases/:db/accounts/:id/password', accountParams,
    async (req) => databases.resetAccount(req.params.db, req.me!.id, req.params.id))

  app.patch('/api/databases/:db/accounts/:id',
    { schema: { ...accountParams.schema, body: object({ name, access: { type: 'string', enum: ['view', 'edit'] }, open: list(name, 1000) }, ['name', 'access']) } },
    async (req) => databases.changeAccount(req.params.db, req.me!.id, req.params.id, req.body.name, req.body.access, req.body.open))

  app.delete('/api/databases/:db/accounts/:id', accountParams,
    async (req) => { await databases.removeAccount(req.params.db, req.me!.id, req.params.id); return {} })

  app.get('/api/databases/:db/keys', async (req) => databases.keys(req.params.db, req.me!.id))

  const keyTables = list(name, 1000)
  const keyLimits = { type: 'object', maxProperties: 1000, propertyNames: name, additionalProperties: object({ ...fixedCondition, columns: closedColumns }, ['match', 'filters']) }
  app.post('/api/databases/:db/keys',
    { schema: { body: object({ name, tables: keyTables, limits: keyLimits, days }, ['name', 'tables']) } },
    async (req) => databases.addKey(req.params.db, req.me!.id, req.body.name, req.body.tables, req.body.limits, { days: req.body.days ?? null }))

  /** 還沒儲存前先看金鑰會看得到幾筆。 */
  app.post('/api/databases/:db/keys/preview/:table', { schema: { body: object({ ...fixedCondition, columns: closedColumns }, ['match', 'filters']) } }, async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    const { target, cat } = await load(req)
    return previewLimit(target, cat, cat.table(req.params.table), req.body, '')
  })

  app.put('/api/databases/:db/keys/:id',
    { schema: { ...accountParams.schema, body: object({ name, tables: keyTables, limits: keyLimits }, ['tables']) } },
    async (req) => { await databases.setKeyTables(req.params.db, req.me!.id, req.params.id, req.body.tables, req.body.limits, req.body.name); return {} })

  app.post('/api/databases/:db/keys/:id/token', accountParams,
    async (req) => databases.renewKey(req.params.db, req.me!.id, req.params.id))

  app.delete('/api/databases/:db/keys/:id', accountParams,
    async (req) => databases.removeKey(req.params.db, req.me!.id, req.params.id))
}
