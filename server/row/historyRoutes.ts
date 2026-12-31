// 修改紀錄、回看某一天、改回去，以及刪除的資料。
import { MAX_CHANGES, type PastQuery, type PastTable, type CellValue, type Change, type ImportReverted, type TableHistory } from '../../shared/types.ts'
import { applyChange } from './changes.ts'
import { UserError } from '../errors.ts'
import { tableAt } from './asof.ts'
import type { Entry } from './history.ts'
import * as rows from './rows.ts'
import * as schemaOps from '../table/schema.ts'
import { checkRefs } from '../access/seen.ts'
import { type TableParams, object, str, id, type RowParams } from '../formats.ts'
import type { Context } from '../editing.ts'

export const historyRoutes = ({ pool, app, history, trash, load, rescuer, checkRemoval, owner, guard, follow }: Context) => {
  app.get<{ Params: TableParams }>('/api/databases/:db/tables/:table/history', async (req): Promise<TableHistory> => {
    const { target, cat } = await load(req)
    const table = cat.table(req.params.table)
    const { imports, edits: apart } = await history.imports(target, cat, table, req.params.db)
    const [edits, added] = await Promise.all([history.recent(target, cat, table, req.params.db, undefined, apart), history.added(target, cat, table, req.params.db)])
    return { edits, added, imports }
  })

  /** 整張表在某一刻的樣子，只能看。 */
  app.post<{ Params: TableParams; Body: PastQuery }>('/api/databases/:db/tables/:table/past',
    { schema: { body: object({ at: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}T[\\d:.]+Z$' }, show: { type: 'string', enum: ['changed', 'added', 'removed', 'all'] }, search: str, offset: { type: 'integer', minimum: 0 } }, ['at', 'show']) } },
    async (req): Promise<PastTable> => {
      const { target, cat } = await load(req)
      return tableAt({ db: target, cat, history, owner: await rescuer(req) }, req.params.table, req.body)
    })

  /** 把一次匯入整批改回。之後又有人改過、有別的資料連到的留著，不弄丟別人做的事。 */
  app.post<{ Params: TableParams; Body: { id: string } }>('/api/databases/:db/tables/:table/history/revert', { schema: { body: object({ id }, ['id']) } }, async (req): Promise<ImportReverted> => {
    const { target, cat, access } = await load(req)
    const table = cat.table(req.params.table)
    const { added, changed, edits } = await history.undoImport(target, cat, table, req.params.db, req.body.id)
    const linked = await rows.linkedFrom(target, cat, table, added)
    const remove = table.can.delete && table.restorable ? added.filter((x) => !linked.has(x)) : []
    const update = new Map<string, NonNullable<Change['update']>[number] & { expect: Record<string, CellValue> }>()
    const left: typeof edits = []
    for (const e of edits) {
      if (!e.latest || !table.can.update || cat.field(table, e.field).readonly) { left.push(e); continue }
      const u = update.get(e.row) ?? { id: e.row, values: {}, expect: {} }
      u.values[e.field] = e.before
      u.expect[e.field] = e.after
      update.set(e.row, u)
    }
    if (!remove.length && !update.size) {
      throw new UserError(added.length && !(table.can.delete && table.restorable) ? '你不能刪除這張表的資料，所以不能整批改回。請管理者處理。' : '這次匯入的資料後來都有人改過，或有別的資料連到，所以沒有動。', 409)
    }
    await checkRemoval(req, target, access, table, remove)
    // 當時是文字、後來換成圖片欄位的，不能放回來。
    await checkRefs({ settings: pool, db: target, cat, history, database: req.params.db, user: req.me!.id }, { update: [...update.values()] }, table.name)
    await schemaOps.reviveOptions(cat, table, [...update.values()].map((u) => u.values))
    const log: Entry[] = []
    const done = await applyChange(target, trash, history, cat, table, { update: [...update.values()], remove }, owner(req), log, (tx, at, entries) => guard(req, tx, cat, at, entries))
    return { removed: remove.length, reverted: update.size, changed: changed.size, linked: linked.size, cells: left.length, first: left[0] ? { name: left[0].name, field: left[0].field } : null, undo: remove.length > MAX_CHANGES ? null : done.undo, ...await follow(req, cat, table, log) }
  })

  app.get<{ Params: TableParams }>('/api/databases/:db/tables/:table/trash', async (req) => {
    const { target, cat } = await load(req)
    return trash.list(target, cat, cat.table(req.params.table), await rescuer(req), req.me!.email)
  })

  app.get<{ Params: RowParams }>('/api/databases/:db/tables/:table/rows/:id/history', async (req) => {
    const { target, cat } = await load(req)
    return history.list(target, cat, cat.table(req.params.table), req.params.id, req.params.db)
  })
}
