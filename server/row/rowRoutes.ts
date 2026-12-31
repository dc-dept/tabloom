// 讀取、新增、修改、貼上與合併一筆一筆的資料。
import { MAX_CHANGES, type CellValue, type Change, type Numbering, type Clock, type Row } from '../../shared/types.ts'
import { applyChange, paste, type PasteRequest } from './changes.ts'
import { UserError } from '../errors.ts'
import { askedIn, checkAnswers } from '../view/forms.ts'
import type { Entry } from './history.ts'
import { compareRows, type CompareRequest } from './compare.ts'
import { assignNumbers } from '../table/serial.ts'
import { mergeChange, type MergeRequest } from './merge.ts'
import * as rows from './rows.ts'
import { SPOKEN_VIA } from '../../shared/ask/say.ts'
import * as schemaOps from '../table/schema.ts'
import { type TableParams, object, match, filters, sorts, str, list, name, every, totals, clock, values, numbering, id, ids, type Touched, type DatabaseParams, cells, type RowParams } from '../formats.ts'
import type { Context } from '../editing.ts'

export const rowRoutes = ({
  app, trash, history, tryHeld, projections, load, viewer, writeLogged, checkRemoval, rescuer, owner, guard, followAll, automate, changed, propose,
  useTimeZone, write,
}: Context) => {
  app.post<{ Params: TableParams; Body: rows.RowQuery & { clock?: Clock } }>('/api/databases/:db/tables/:table/query',
    { schema: { body: object({
      match, filters, sorts, search: str, within: filters, picks: list(object({ field: name, every, key: { ...str, type: ['string', 'null'] } }, ['field', 'key']), 2), group: name, subgroup: name, folded: { type: 'boolean' },
      toggled: list({ type: 'array', minItems: 1, maxItems: 2, items: { type: ['string', 'null'] } }, 5000), totals, clock,
      limit: { type: 'integer', minimum: 1, maximum: 500 }, offset: { type: 'integer', minimum: 0 }, at: str,
    }, ['match', 'filters', 'sorts', 'search', 'limit', 'offset']) } },
    async (req) => {
      const { target, cat } = await load(req)
      return rows.listRows(target, cat, cat.table(req.params.table), req.body, viewer(req, req.body.clock))
    })

  app.post<{ Params: TableParams; Body: { values: Record<string, CellValue>; number?: Numbering; /** 照哪一份表單填的，要符合它的規定。 */ form?: string } }>('/api/databases/:db/tables/:table/rows', { schema: { body: object({ values, number: numbering, form: id }, ['values']) } },
    (req) => writeLogged(req, async (tx, cat, table, log): Promise<Row> => {
      const { form } = req.body, view = form === undefined ? undefined : table.views.find((v) => v.id === form && v.kind === 'form' && v.config.form)
      if (form !== undefined && !view) throw new UserError('這份表單已經被刪除，請重新整理。', 409)
      const read = () => (view ? checkAnswers(askedIn(table, view.config), view.config, req.body.values) : req.body.values)
      if (rows.holdsAdd(table)) {
        cat.held = []
        await rows.holdAdd(tx, cat, table, read(), req.body.number)
        return { id: null, values: {}, labels: {} }
      }
      if (req.body.number) await assignNumbers(tx, cat, table, req.body.number, [req.body.values])
      const row = await rows.insertRow(tx, cat, table, read())
      log.push({ id: row.id!, action: 'insert' })
      return row
    }))
  app.post<{ Params: TableParams; Body: Change }>('/api/databases/:db/tables/:table/changes',
    { bodyLimit: 40 * 1024 * 1024, schema: { body: object({ update: list(object({ id: name, values, expect: values }, ['id', 'values']), MAX_CHANGES), remove: ids, restore: list(id, MAX_CHANGES), whole: { type: 'boolean' }, revive: { type: 'boolean' }, back: { type: 'boolean' }, spoken: { type: 'boolean' }, same: name, number: list(numbering, 200),
      others: list(object({ table: name, update: list(object({ id: name, values, expect: values }, ['id', 'values']), MAX_CHANGES) }, ['table', 'update']), 200),
      also: list(object({ table: name, remove: ids, restore: list(id, MAX_CHANGES) }, ['table']), 200) }) } },
    async (req) => {
      const { target, cat, access } = await load(req)
      const table = cat.table(req.params.table)
      await checkRemoval(req, target, access, table, req.body.remove ?? [])
      if (req.body.revive) await schemaOps.reviveOptions(cat, table, req.body.update?.map((u) => u.values) ?? [])
      const log: Entry[] = [], others: Touched = []
      cat.held = []
      const whole = req.body.whole && req.body.restore?.length && !req.body.also?.length ? await trash.along(target, cat, table, req.body.restore, await rescuer(req), req.me!.email) : null
      const done = await applyChange(target, trash, history, cat, table, { ...req.body, along: whole?.found }, req.body.restore?.length || req.body.also?.some((a) => a.restore?.length) ? await rescuer(req) : owner(req), log, async (tx, at, entries) => { await guard(req, tx, cat, at, entries); await tryHeld((req.params as DatabaseParams).db, cat.held) }, others, req.body.spoken ? SPOKEN_VIA : null)
      if (req.body.back && table.fields.some((f) => f.ai)) await projections.back(cat, table, done.rows)
      if (whole?.unseen) (done.left ??= []).push({ why: `還有 ${whole.unseen} 筆在你現在看不到的表格，或那張表已經刪除。` })
      return { ...done, ...await followAll(req, cat, [{ table, log, same: req.body.same }, ...others]), ...await automate(req, cat, changed([{ table, log }, ...others])), ...await propose(req, target, cat) }
    })

  app.post<{ Params: TableParams; Body: PasteRequest & { timeZone: string } }>('/api/databases/:db/tables/:table/paste',
    { bodyLimit: 10 * 1024 * 1024, schema: { body: object({
      fields: list(name, 200), ids, rows: cells(1000), expect: list(values, 1000), addNames: { type: 'boolean' }, timeZone: name,
    }, ['fields', 'ids', 'rows', 'timeZone']) } },
    (req) => writeLogged(req, async (tx, cat, table, log) => {
      await useTimeZone(tx, req.body.timeZone)
      cat.held = []
      return paste(tx, cat, table, req.body, log)
    }))

  app.post<{ Params: TableParams; Body: MergeRequest }>('/api/databases/:db/tables/:table/merge',
    { schema: { body: object({ keep: name, remove: list(name, 20), values, seen: { type: 'object', additionalProperties: values, maxProperties: 21 } }, ['keep', 'remove', 'values']) } },
    async (req) => {
      const { target, cat } = await load(req)
      const table = cat.table(req.params.table)
      const log: Entry[] = [], others: Touched = []
      const done = await applyChange(target, trash, history, cat, table, await mergeChange(target, cat, table, req.body), owner(req), log, (tx, at, entries) => guard(req, tx, cat, at, entries), others)
      return { ...done, ...await followAll(req, cat, [{ table, log }, ...others]), ...await automate(req, cat, changed([{ table, log }, ...others])) }
    })

  /** 合併之前先看有幾筆連到其中任何一筆；同一筆用兩個欄位連過來只算一次。 */
  app.post<{ Params: TableParams; Body: { ids: string[] } }>('/api/databases/:db/tables/:table/links', { schema: { body: object({ ids: list(name, 21) }, ['ids']) } }, async (req) => {
    const { target, cat } = await load(req)
    return rows.linkCounts(target, cat, cat.table(req.params.table), req.body.ids)
  })

  app.post<{ Params: TableParams; Body: CompareRequest & { timeZone: string } }>('/api/databases/:db/tables/:table/compare',
    { bodyLimit: 10 * 1024 * 1024, schema: { body: object({ fields: list(name, 200), rows: cells(1000), key: list(name, 10), timeZone: name }, ['fields', 'rows', 'timeZone']) } },
    (req) => write(req, async (tx, cat) => {
      await useTimeZone(tx, req.body.timeZone)
      return compareRows(tx, cat, cat.table(req.params.table), req.body)
    }))

  app.get<{ Params: RowParams }>('/api/databases/:db/tables/:table/rows/:id/backlinks', async (req) => {
    const { target, cat } = await load(req)
    return rows.backlinks(target, cat, cat.table(req.params.table), req.params.id)
  })

  app.get<{ Params: TableParams; Querystring: { search?: string } }>('/api/databases/:db/tables/:table/choices',
    { schema: { querystring: object({ search: str }) } },
    async (req) => {
      const { target, cat } = await load(req)
      return rows.linkChoices(target, cat, cat.table(req.params.table), req.query.search ?? '')
    })
}
