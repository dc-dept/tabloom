// 草稿與正式。
import type { TableStage } from '../../shared/types.ts'
import { staleDrafts, waitDraft } from './drafts.ts'
import { object, list, name } from '../formats.ts'
import type { Context } from '../editing.ts'

export const stageRoutes = ({ pool, app, stager, setStage, load, owner, own }: Context) => {
  app.get('/api/databases/:db/tables/:table/stage', async (req): Promise<TableStage> => (await stager(req)).stage)
  app.put('/api/databases/:db/tables/:table/stage', { schema: { body: object({ draft: { type: 'boolean' }, guests: list({ type: 'string', pattern: '^(group:)?\\d{1,18}$' }, 1000), also: list(name, 200), agreed: { type: 'boolean' } }, ['draft']) } }, (req) => setStage(req))

  /** 放了一陣子、該由他決定的草稿。 */
  app.get('/api/databases/:db/drafts', async (req) => { const { cat } = await load(req); return staleDrafts(pool, cat, owner(req)) })
  /** 還在準備，過一陣子再問。 */
  app.post('/api/databases/:db/tables/:table/stage/wait', { schema: { body: { ...object({ alone: { type: 'boolean' } }), type: ['object', 'null'] } } }, async (req) => {
    const { cat } = await load(req)
    await waitDraft(pool, req.params.db, own(req, cat).name, !!req.body?.alone)
    return {}
  })
}
