// 從一欄文字整理出幾欄不同面向的內容：這裡定題目與確認，內容由 AI 用 tell_keeper 送回來。
import { Catalog } from './catalog.ts'
import { UserError } from '../errors.ts'
import { MADE_VIA, MAX_MADE, MAX_MADE_OPTIONS, REVIEW_ROWS, type MadeReady, type MadeAnswers, type MadeField, type MadeMarks } from '../../shared/table/project.ts'
import { sourceOf } from './projections.ts'
import type { ChangeResult } from '../../shared/types.ts'
import { list, object, name, type TableParams, id, type DatabaseParams } from '../formats.ts'
import type { Context } from '../editing.ts'

export const projectionRoutes = ({ app, projections, own, alter, load, makes, writeLogged }: Context) => {
  const instruction = { type: 'string', maxLength: 2000 }
  const madeFields = { ...list(object({ name, options: list({ type: 'string', maxLength: 60 }, MAX_MADE_OPTIONS) }, ['name', 'options']), MAX_MADE), minItems: 1 }
  const madeRows = object({ rows: { ...list(object({ id: name, seen: { type: 'string', maxLength: 64 } }, ['id', 'seen']), REVIEW_ROWS), minItems: 1 } }, ['rows'])
  type MadeRows = { rows: { id: string; seen: string }[] }
  type MadeRequest = { Params: TableParams & { id: string } }
  const madeParams = object({ db: id, table: name, id }, ['db', 'table', 'id'])
  /** 只有負責這張表的人能定題目、看送回來的內容與確認。 */
  const making = (req: { params: unknown }, cat: Catalog) => {
    const table = own(req, cat)
    if (!table.can.update) throw new UserError(`你現在不能修改「${table.name}」的資料。`, 403)
    return table
  }

  app.post<{ Params: TableParams; Body: { field: string; instruction: string; fields: MadeField[] } }>('/api/databases/:db/tables/:table/projections',
    { schema: { body: object({ field: name, instruction, fields: madeFields }, ['field', 'instruction', 'fields']) } },
    (req) => alter(req, (mine) => { sourceOf(mine, making(req, mine), req.body.field) }, (tx, cat) => projections.create(tx, cat, cat.table(req.params.table), req.body)))

  app.put<MadeRequest & { Body: { instruction: string } }>('/api/databases/:db/tables/:table/projections/:id', { schema: { params: madeParams, body: object({ instruction }, ['instruction']) } },
    async (req) => {
      const { cat } = await load(req)
      await projections.find(cat, making(req, cat), req.params.id)
      await projections.instruct(cat, req.params.id, req.body.instruction)
      return {}
    })

  app.get<{ Params: DatabaseParams }>('/api/databases/:db/projections/ready', async (req): Promise<MadeReady[]> => {
    const { target, cat } = await load(req), list: MadeReady[] = []
    for (const t of cat.tables) if (makes(t)) for (const p of (await projections.marks(target, cat, t, [], true)).list) if (p.ready) list.push({ table: t.name, id: p.id, fields: p.fields, ready: p.ready })
    return list
  })

  app.get<MadeRequest>('/api/databases/:db/tables/:table/projections/:id/answers', { schema: { params: madeParams } }, async (req): Promise<MadeAnswers> => {
    const { target, cat } = await load(req)
    return projections.answers(target, cat, making(req, cat), req.params.id)
  })

  app.post<MadeRequest & { Body: MadeRows }>('/api/databases/:db/tables/:table/projections/:id/reject', { schema: { params: madeParams, body: madeRows } }, async (req) => {
    const { cat } = await load(req)
    await projections.reject((await projections.find(cat, making(req, cat), req.params.id)).id, req.body.rows.map((r) => r.id))
    return {}
  })

  app.post<MadeRequest & { Body: MadeRows }>('/api/databases/:db/tables/:table/projections/:id/accept', { schema: { params: madeParams, body: madeRows } }, async (req): Promise<ChangeResult & { unknown: number }> => {
    { const { cat } = await load(req); making(req, cat) }
    let back = async () => {}
    try {
      const { back: _, filled, ...done } = await writeLogged(req, async (tx, now, at, log) => {
        const p = await projections.find(now, at, req.params.id)
        const written = await projections.write(tx, now, at, p, await projections.chosen(tx, now, at, p, req.body.rows), log)
        back = written.back
        return written
      }, MADE_VIA)
      return { ...done, skipped: req.body.rows.length - filled }
    } catch (e) {
      await back()
      throw e
    }
  })

  app.delete<MadeRequest & { Querystring: { fields?: string } }>('/api/databases/:db/tables/:table/projections/:id', { schema: { params: madeParams, querystring: object({ fields: { type: 'string', enum: ['remove'] } }) } },
    (req) => alter(req, (mine) => { if (!own(req, mine).fields.some((f) => f.ai?.id === req.params.id)) throw new UserError('這幾欄已經不是由 AI 產生的了，請重新整理。', 404) }, async (tx, cat) => {
      await projections.remove(tx, cat, cat.table(req.params.table), req.params.id, req.query.fields === 'remove')
      return {}
    }))

  // 只是讀取；編號可能很多，所以放在內容裡。
  app.post<{ Params: TableParams; Body: { ids: string[] } }>('/api/databases/:db/tables/:table/projections/marks', { schema: { body: object({ ids: list(name, 1000) }, ['ids']) } }, async (req): Promise<MadeMarks> => {
    const { target, cat } = await load(req), table = cat.table(req.params.table)
    return projections.marks(target, cat, table, req.body.ids, table.can.alter && table.can.update)
  })
}
