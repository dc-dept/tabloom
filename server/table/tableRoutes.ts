// 有哪些表格、建立、改名、刪除與救回，以及左側清單的分組。
import type { DatabaseContents } from '../../shared/types.ts'
import * as gone from './gone.ts'
import { Catalog } from './catalog.ts'
import { UNSEEN_LINK, UserError } from '../errors.ts'
import { unseenTables } from './similar.ts'
import * as schemaOps from './schema.ts'
import { tableOid } from '../row/trash.ts'
import { type Params, object, name, type TableParams, list, newField, viewParams, type ViewParams } from '../formats.ts'
import type { Context } from '../editing.ts'

export const tableRoutes = ({ pool, app, prefs, databases, metaOf, load, isManager, canCreate, owner, checkArrange, viewName, newTable, alter, own }: Context) => {
  app.get('/api/databases/:db/tables', async (req): Promise<DatabaseContents> => {
    const { target, cat, access } = await load(req)
    const groups = await cat.meta.groups(cat.tables)
    return { gone: gone.mine(cat, req.me!.id, await isManager(req)), tables: cat.tables, canCreateTables: await canCreate(target, cat, access), last: await prefs.views(target, cat, owner(req)),
      groups, pinned: await prefs.tables(target, cat, owner(req)), folded: await prefs.folded(owner(req), Object.values(groups)) }
  })

  app.put<Params & { Body: { tables: string[]; group: string | null } }>('/api/databases/:db/groups',
    { schema: { body: object({ tables: { type: 'array', items: name, minItems: 1, maxItems: 500 }, group: { anyOf: [{ type: 'string', maxLength: 60 }, { type: 'null' }] } }, ['tables', 'group']) } },
    async (req) => {
      const { cat } = await load(req)
      const tables = req.body.tables.map((t) => cat.table(t))
      for (const table of tables) checkArrange(table)
      await cat.meta.saveGroup([...new Set(tables.map((t) => t.name))], req.body.group === null ? null : viewName(req.body.group))
      return {}
    })
  app.put<{ Params: TableParams; Body: { on: boolean } }>('/api/databases/:db/tables/:table/pin', { schema: { body: object({ on: { type: 'boolean' } }, ['on']) } }, async (req) => {
    const { target, cat } = await load(req)
    await prefs.pinTable(await tableOid(target, cat, cat.table(req.params.table)), owner(req), req.body.on)
    return {}
  })
  app.put<Params & { Body: { groups: string[] } }>('/api/databases/:db/folded', { schema: { body: object({ groups: { type: 'array', items: { type: 'string', maxLength: 60 }, maxItems: 200 } }, ['groups']) } }, async (req) => {
    await load(req)
    await prefs.fold(owner(req), req.body.groups)
    return {}
  })
  app.post<Params & { Body: { name: string; fields?: schemaOps.NewField[]; hiddenFrom?: string[]; draft?: boolean } }>('/api/databases/:db/tables',
    { schema: { body: object({ name, fields: list(newField), hiddenFrom: list(name), draft: { type: 'boolean' } }, ['name']) } }, (req) => newTable(req))

  app.patch<{ Params: TableParams; Body: { name: string } }>('/api/databases/:db/tables/:table', { schema: { body: object({ name }, ['name']) } },
    (req) => alter(req, (mine) => { own(req, mine) }, async (tx, cat) => ({ name: await schemaOps.renameTable(tx, cat, cat.table(req.params.table), req.body.name) })))

  app.delete<{ Params: TableParams }>('/api/databases/:db/tables/:table',
    async (req) => {
      let mine: Catalog | undefined
      return alter(req, (c) => { mine = c; own(req, c) }, async (tx, cat) => {
        const unseen = mine && cat.incomingLinks(req.params.table).some((l) => !mine!.tables.some((t) => t.name === l.table.name))
        if (unseen) throw new UserError(UNSEEN_LINK, 409)
        const id = await gone.putAside(tx, cat, cat.table(req.params.table), req.me!, await databases.present(req.params.db))
        return { id }
      })
    })
  const goneParams = { schema: { params: viewParams } }
  /** 刪除的表格 7 天內救得回來：刪除的人與管理者都可以。 */
  app.post<{ Params: ViewParams }>('/api/databases/:db/gone/:id/restore', goneParams, async (req) => {
    const owner = await isManager(req)
    return alter(req, () => {}, async (tx, cat) => ({ name: await gone.bringBack(tx, cat, req.params.id, req.me!.id, owner) }))
  })
  app.delete<{ Params: ViewParams }>('/api/databases/:db/gone/:id', goneParams, async (req) => {
    const owner = await isManager(req)
    let mine: Catalog | undefined
    return alter(req, (c) => { mine = c }, async (tx, cat) => { await gone.dropForGood(tx, cat, req.params.id, req.me!.id, owner, (name) => mine!.tables.some((t) => t.name === name)); return {} })
  })

  app.put<{ Params: TableParams; Body: { table?: string; fields?: Record<string, string> } }>('/api/databases/:db/tables/:table/notes',
    { schema: { body: object({ table: { type: 'string', maxLength: 1000 }, fields: { type: 'object', additionalProperties: { type: 'string', maxLength: 1000 } } }) } },
    (req) => alter(req, (mine) => { const table = own(req, mine); for (const f of Object.keys(req.body.fields ?? {})) mine.field(table, f) }, async (tx, cat) => {
      await schemaOps.saveNotes(tx, cat, cat.table(req.params.table), req.body)
      return {}
    }))

  /** 看得到的表由畫面自己比；這裡只補上沒有權限的。find 是搜尋時打的一個詞。 */
  app.post<Params & { Body: { name: string; fields: string[]; find?: boolean } }>('/api/databases/:db/similar',
    { schema: { body: object({ name: { type: 'string', maxLength: 200 }, fields: list({ type: 'string', maxLength: 200 }, 200), find: { type: 'boolean' } }, ['name', 'fields']) } },
    async (req) => {
      const { cat } = await load(req), { db } = req.params, manager = await databases.manager(db)
      if (manager.user === req.me!.id) return { unseen: [] }
      return { unseen: await unseenTables(pool, db, await Catalog.load(manager.pool, manager.schema, metaOf(pool, db, manager.user)), cat, req.body) }
    })
}
