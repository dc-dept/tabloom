// 貼上前的比對、匯入與匯出，以及一次搬好幾份 Excel。
import { MAX_CHANGES, type AddedNames, type ImportResult } from '../../shared/types.ts'
import { Catalog } from '../table/catalog.ts'
import { UNSEEN_LINK, UserError } from '../errors.ts'
import { matchTables } from '../row/compare.ts'
import { buildBooks, keepPercent, undoBooks } from './books.ts'
import type { BooksDone, BooksRequest } from '../../shared/import/moving.ts'
import { importRows, importTable, type ImportRequest, type NewTableImport } from './import.ts'
import * as rows from '../row/rows.ts'
import { type Params, object, cells, type TableParams, match, filters, sorts, name, str, list, clock, DryRun, type DatabaseParams, kind, formula, rollup, viewConfig, zoned } from '../formats.ts'
import type { Context } from '../editing.ts'

export const importRoutes = ({ app, registrar, tryHeld, history, load, sendCsv, viewer, writeLogged, useTimeZone, owner, create, alter, isManager }: Context) => {
  app.post<Params & { Body: { rows: string[][]; headed?: boolean } }>('/api/databases/:db/match',
    { bodyLimit: 10 * 1024 * 1024, schema: { body: object({ rows: cells(1000), headed: { type: 'boolean' } }, ['rows']) } },
    async (req) => {
      const { target, cat } = await load(req)
      return matchTables(target, cat, req.body.rows, req.body.headed)
    })

  app.post<{ Params: TableParams; Body: Omit<rows.RowQuery, 'limit' | 'offset'> & { fields: string[]; timeZone: string; today?: string } }>(
    '/api/databases/:db/tables/:table/export',
    { schema: { body: object({ match, filters, within: filters, sorts, group: name, subgroup: name, search: str, fields: list(name, 2000), ...clock.properties },
      ['match', 'filters', 'sorts', 'search', 'fields', 'timeZone']) } },
    async (req, reply) => {
      const { target, cat } = await load(req)
      const table = cat.table(req.params.table)
      return sendCsv(reply, target, req.body.timeZone, (tx) => rows.exportCsv(tx, cat, table, req.body, viewer(req, req.body.today ? { today: req.body.today, timeZone: req.body.timeZone } : undefined)),
        (count) => registrar.exported(req.params.db, req.me!.id, table.name, count))
    })
  type ImportBody = { check: boolean; acceptLoss?: number; timeZone: string }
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
    file: { type: 'string', maxLength: 200 }, check: { type: 'boolean' }, acceptLoss: { type: 'integer', minimum: 0 }, timeZone: name,
  }
  const bodyLimit = 40 * 1024 * 1024

  app.post<{ Params: TableParams; Body: ImportRequest & ImportBody }>('/api/databases/:db/tables/:table/import',
    { bodyLimit, schema: { body: object({ ...importBody, match: name, addNames: { type: 'boolean' }, seen: { type: 'object', additionalProperties: { type: 'string', maxLength: 20 }, maxProperties: MAX_CHANGES }, skip: { type: 'array', maxItems: 1000, items: { type: 'integer', minimum: 0 } } }, ['fields', 'rows', 'check', 'timeZone']) } },
    (req) => {
      const added: string[] = []
      let linked: AddedNames[] = []
      return dryRun(req, (done) => writeLogged(req, async (tx, cat, table, log, check) => {
        await useTimeZone(tx, req.body.timeZone)
        cat.held = []
        const result = await importRows(tx, cat, table, req.body, log, added)
        linked = result.linked ?? []
        await check()
        if (req.body.check) await tryHeld((req.params as DatabaseParams).db, cat.held)
        return done(result)
      }, null, async function* (tx, cat, table, edits) {
        const file = req.body.file ?? ''
        yield await history.saveImport(tx, cat, table, { file, added, edits }, owner(req))
        for (const l of linked) yield await history.saveImport(tx, cat, cat.table(l.table), { file, added: l.ids, edits: [] }, owner(req))
      }, () => [{ table: req.params.table, ids: added }, ...linked.map((l) => ({ table: l.table, ids: l.ids }))]))
    })

  app.post<Params & { Body: NewTableImport & ImportBody & { /** 數字欄位的單位，寫在數字後面。 */ units?: Record<string, string> } }>('/api/databases/:db/import',
    { bodyLimit, schema: { body: object({ ...importBody, name, kinds: list(kind, 200), hiddenFrom: list(name), draft: { type: 'boolean' }, units: { type: 'object', additionalProperties: { type: 'string', maxLength: 20 }, maxProperties: 200 } }, ['name', 'kinds', 'fields', 'rows', 'check', 'timeZone']) } },
    (req) => dryRun(req, (done) => create(req, () => {}, async (tx, cat) => {
      await useTimeZone(tx, req.body.timeZone)
      const added: string[] = []
      const result = done(await importTable(tx, cat, req.body, () => Catalog.load(tx, cat.schema, cat.meta), added))
      const table = (await Catalog.load(tx, cat.schema, cat.meta)).table(result.table)
      for (const f of table.fields) if (f.kind === 'number' && req.body.units?.[f.name]) await cat.meta.saveLook(table.name, f.name, { unit: req.body.units[f.name]! })
      await keepPercent(cat, table, req.body.fields, req.body.rows)
      await history.saveImport(tx, cat, table, { file: req.body.file ?? '', added, edits: [] }, owner(req), cat.meta.db)
      return { result, name: result.table }
    })))

  const booksSpec = {
    tables: list(object({ name, file: { type: 'string', maxLength: 200 }, fields: list(name, 200), kinds: list(kind, 200), rows: cells(50_000), order: list(name, 400), long: object({ fields: list(name, 200), year: { type: 'integer', minimum: 1900, maximum: 2200 } }, ['fields']) }, ['name', 'file', 'fields', 'kinds', 'rows', 'order']), 60),
    links: list(object({ table: name, name, to: name, by: name, keys: list({ type: 'string' }, 50_000) }, ['table', 'name', 'to', 'by', 'keys']), 200),
    computed: list({ ...object({ table: name, name, lookup: object({ link: name, field: name }, ['link', 'field']), formula, rollup }, ['table', 'name']), oneOf: ['lookup', 'formula', 'rollup'].map((r) => ({ required: [r] })) }, 1000),
    views: list(object({ table: name, name, kind: { type: 'string', enum: ['grid', 'chart'] }, config: viewConfig }, ['table', 'name', 'kind', 'config']), 60),
  }
  app.post<Params & { Body: BooksRequest & ImportBody & { hiddenFrom?: string[]; draft?: boolean } }>('/api/databases/:db/books',
    { bodyLimit, schema: { body: object({ ...booksSpec, check: { type: 'boolean' }, acceptLoss: { type: 'integer', minimum: 0 }, timeZone: name, hiddenFrom: list(name), draft: { type: 'boolean' } }, ['tables', 'links', 'computed', 'views', 'check', 'timeZone']) } },
    (req) => {
      for (const c of req.body.computed) if ('formula' in c) zoned(c.formula)
      return dryRun<BooksDone>(req, (done) => create(req, () => {}, async (tx, cat) => {
        await useTimeZone(tx, req.body.timeZone)
        const { result, details } = await buildBooks(tx, cat, req.body, history, owner(req))
        return { result: done(result), name: [...result.tables.map((t) => t.name), ...details] }
      }))
    })

  app.post<Params & { Body: { tables: { name: string; rows: number }[] } }>('/api/databases/:db/books/undo',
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
