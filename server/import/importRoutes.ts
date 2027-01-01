import type { ImportBody } from '../../shared/import/api.ts'
// 貼上前的比對、匯入與匯出，以及一次搬好幾份 Excel。
import { MAX_CHANGES, type AddedNames, type ImportResult } from '../../shared/types.ts'
import { Catalog } from '../table/catalog.ts'
import { UNSEEN_LINK, UserError } from '../errors.ts'
import { matchTables } from '../row/compare.ts'
import { buildBooks, keepPercent, undoBooks } from './books.ts'
import type { BooksDone } from '../../shared/import/moving.ts'
import { importRows, importTable } from './import.ts'
import * as rows from '../row/rows.ts'
import { object, cells, match, filters, sorts, name, str, list, clock, DryRun, type DatabaseParams, kind, formula, rollup, viewConfig, zoned, id, type DbRequest } from '../formats.ts'
import { tableOid } from '../row/trash.ts'
import type { Context } from '../editing.ts'

export const importRoutes = ({ app, registrar, tryHeld, history, load, sendCsv, viewer, writeLogged, useTimeZone, owner, create, alter, isManager, originals, tidyWide }: Context) => {
  app.post('/api/databases/:db/match',
    { bodyLimit: 10 * 1024 * 1024, schema: { body: object({ rows: cells(1000), headed: { type: 'boolean' } }, ['rows']) } },
    async (req) => {
      const { target, cat } = await load(req)
      return matchTables(target, cat, req.body.rows, req.body.headed)
    })

  app.post(
    '/api/databases/:db/tables/:table/export',
    { schema: { body: object({ match, filters, within: filters, sorts, group: name, subgroup: name, search: str, fields: list(name, 2000), ...clock.properties },
      ['match', 'filters', 'sorts', 'search', 'fields', 'timeZone']) } },
    async (req, reply) => {
      const { target, cat } = await load(req)
      const table = cat.table(req.params.table)
      return sendCsv(reply, target, req.body.timeZone, (tx) => rows.exportCsv(tx, cat, table, req.body, viewer(req, req.body.today ? { today: req.body.today, timeZone: req.body.timeZone } : undefined)),
        (count) => registrar.exported(req.params.db, req.me!.id, table.name, count))
    })
  const dryRun = async <R extends ImportResult | BooksDone = ImportResult>(req: { body: ImportBody }, run: (done: (r: R) => R) => Promise<R>): Promise<R> => {
    let result: R | undefined
    try {
      return await run((r) => {
        result = r
        if (req.body.check || 'moved' in r && r.moved) throw new DryRun()
        if (r.blanked > (req.body.acceptLoss ?? 0)) throw new UserError(`有 ${r.blanked} 格的內容不符合欄位類型，請重新檢查。`, 409)
        return r
      })
    } catch (e) {
      if (!(e instanceof DryRun)) throw e
      return { ...result!, undo: null }
    }
  }
  const importBody = {
    fields: list(name, 200), rows: cells(50_000),
    file: { type: 'string', maxLength: 200 }, original: id, check: { type: 'boolean' }, acceptLoss: { type: 'integer', minimum: 0 }, timeZone: name,
  }
  /** 匯入好了才記從哪份原檔來；資料已經存了，這裡沒記成不算匯入失敗。 */
  const keep = async (req: DbRequest & { body: { original?: string; check: boolean } }, table: string, ids: string[]) => {
    const { original } = req.body
    if (!original || req.body.check || !ids.length) return
    try {
      const { target, cat } = await load(req)
      await originals.link(owner(req), (await originals.mine(owner(req), original)).id, await tableOid(target, cat, table), [...new Set(ids)].map((id) => ({ id })))
    } catch (e) { console.error(`沒有記下是從哪份原檔匯入的：${(e as Error).message}`) }
  }
  const bodyLimit = 40 * 1024 * 1024

  app.post('/api/databases/:db/tables/:table/import',
    { bodyLimit, schema: { body: object({ ...importBody, match: name, addNames: { type: 'boolean' }, seen: { type: 'object', additionalProperties: { type: 'string', maxLength: 20 }, maxProperties: MAX_CHANGES }, skip: { type: 'array', maxItems: 1000, items: { type: 'integer', minimum: 0 } } }, ['fields', 'rows', 'check', 'timeZone']) } },
    async (req) => {
      const added: string[] = []
      let linked: AddedNames[] = [], edited: string[] = []
      const result = await dryRun(req, (done) => writeLogged(req, async (tx, cat, table, log, check) => {
        await useTimeZone(tx, req.body.timeZone)
        cat.held = []
        const result = await importRows(tx, cat, table, req.body, log, added)
        linked = result.linked ?? []
        edited = log.map((e) => e.id)
        await check()
        if (req.body.check) await tryHeld((req.params as DatabaseParams).db, cat.held)
        return done(result)
      }, null, async function* (tx, cat, table, edits) {
        const file = req.body.file ?? ''
        yield await history.saveImport(tx, cat, table, { file, added, edits }, owner(req))
        for (const l of linked) yield await history.saveImport(tx, cat, cat.table(l.table), { file, added: l.ids, edits: [] }, owner(req))
      }, () => [{ table: req.params.table, ids: added }, ...linked.map((l) => ({ table: l.table, ids: l.ids }))]))
      await keep(req, req.params.table, [...added, ...edited])
      return result
    })

  app.post('/api/databases/:db/import',
    { bodyLimit, schema: { body: object({ ...importBody, name, kinds: list(kind, 200), hiddenFrom: list(name), draft: { type: 'boolean' }, units: { type: 'object', additionalProperties: { type: 'string', maxLength: 20 }, maxProperties: 200 } }, ['name', 'kinds', 'fields', 'rows', 'check', 'timeZone']) } },
    async (req) => {
      const added: string[] = []
      const made = await dryRun(req, (done) => create(req, () => {}, async (tx, cat) => {
        await useTimeZone(tx, req.body.timeZone)
        const result = done(await importTable(tx, cat, req.body, () => Catalog.load(tx, cat.schema, cat.meta), added))
        const table = (await Catalog.load(tx, cat.schema, cat.meta)).table(result.table)
        for (const f of table.fields) if (f.kind === 'number' && req.body.units?.[f.name]) await cat.meta.saveLook(table.name, f.name, { unit: req.body.units[f.name]! })
        await keepPercent(cat, table, req.body.fields, req.body.rows)
        await history.saveImport(tx, cat, table, { file: req.body.file ?? '', added, edits: [] }, owner(req), cat.meta.db)
        return { result, name: result.table }
      }))
      await keep(req, made.table, added)
      // 確定的當場就改，之後才不會有人先用了寬的樣子。
      if (!req.body.check) await tidyWide.fresh(req.params.db, made.table)
      return made
    })

  const booksSpec = {
    tables: list(object({ name, file: { type: 'string', maxLength: 200 }, fields: list(name, 200), kinds: list(kind, 200), rows: cells(50_000), order: list(name, 400), long: object({ fields: list(name, 200), year: { type: 'integer', minimum: 1900, maximum: 2200 } }, ['fields']) }, ['name', 'file', 'fields', 'kinds', 'rows', 'order']), 60),
    links: list(object({ table: name, name, to: name, by: name, keys: list({ type: 'string' }, 50_000) }, ['table', 'name', 'to', 'by', 'keys']), 200),
    computed: list({ ...object({ table: name, name, lookup: object({ link: name, field: name }, ['link', 'field']), formula, rollup }, ['table', 'name']), oneOf: ['lookup', 'formula', 'rollup'].map((r) => ({ required: [r] })) }, 1000),
    views: list(object({ table: name, name, kind: { type: 'string', enum: ['grid', 'chart'] }, config: viewConfig }, ['table', 'name', 'kind', 'config']), 60),
  }
  app.post('/api/databases/:db/books',
    { bodyLimit, schema: { body: object({ ...booksSpec, check: { type: 'boolean' }, acceptLoss: { type: 'integer', minimum: 0 }, timeZone: name, hiddenFrom: list(name), draft: { type: 'boolean' } }, ['tables', 'links', 'computed', 'views', 'check', 'timeZone']) } },
    (req) => {
      for (const c of req.body.computed) if ('formula' in c) zoned(c.formula)
      return dryRun<BooksDone>(req, (done) => create(req, () => {}, async (tx, cat) => {
        await useTimeZone(tx, req.body.timeZone)
        const { result, details } = await buildBooks(tx, cat, req.body, history, owner(req))
        return { result: done(result), name: [...result.tables.map((t) => t.name), ...details] }
      }))
    })

  app.post('/api/databases/:db/books/undo',
    { schema: { body: object({ tables: { ...list(object({ name, rows: { type: 'integer', minimum: 0 } }, ['name', 'rows']), 60), minItems: 1 } }, ['tables']) } }, (req) => {
      let mine: Catalog | undefined
      return alter(req, (c) => { mine = c; for (const t of req.body.tables) if (!c.table(t.name).can.alter) throw new UserError('只有建立這張表的人與管理者可以調整它。', 403) }, async (tx, cat) => {
        const unseen = req.body.tables.some((t) => cat.incomingLinks(t.name).some((l) => !mine!.tables.some((m) => m.name === l.table.name)))
        if (unseen) throw new UserError(UNSEEN_LINK, 409)
        const manager = await isManager(req)
        await undoBooks(tx, cat, cat.meta.db, req.body.tables, (by) => manager || by === req.me!.id)
        return {}
      })
    })
}
