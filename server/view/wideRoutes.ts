// 寬表：同一張長表橫著排，直接改。
import { MAX_CHANGES, type Change, type Clock } from '../../shared/types.ts'
import { applyChange } from '../row/changes.ts'
import type { Entry } from '../row/history.ts'
import { planWide, readWide, type WideAsk, type WideNote, type WideQuery } from './wide.ts'
import { type TableParams, object, match, filters, str, wide, offset, clock, list, name, type DatabaseParams } from '../formats.ts'
import type { Context } from '../editing.ts'

export const wideRoutes = ({ app, trash, history, tryHeld, load, viewer, owner, guard, useTimeZone, checkRemoval, followAll, automate, propose }: Context) => {
  const wideKey = { type: ['string', 'null'] }
  app.post<{ Params: TableParams; Body: WideQuery & { clock?: Clock } }>('/api/databases/:db/tables/:table/wide',
    { schema: { body: object({ match, filters, within: filters, search: str, wide, sheet: wideKey, at: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, limit: { type: 'integer', minimum: 1, maximum: 500 }, offset, clock }, ['match', 'filters', 'search', 'wide', 'limit', 'offset']) } },
    async (req) => {
      const { target, cat } = await load(req)
      return readWide(target, cat, cat.table(req.params.table), req.body, viewer(req, req.body.clock))
    })

  app.post<{ Params: TableParams; Body: WideAsk & { clock: Clock } }>('/api/databases/:db/tables/:table/wide/changes',
    { bodyLimit: 10 * 1024 * 1024, schema: { body: object({ wide, clock, sheet: wideKey, fixed: list(object({ field: name, value: str }, ['field', 'value']), 20), edits: list(object({ row: { type: 'array', items: wideKey, minItems: 1, maxItems: 5 }, column: wideKey, field: name, value: { type: ['string', 'number', 'boolean', 'null'] }, text: str, more: { type: 'boolean' },
      seen: { type: ['object', 'null'], additionalProperties: false, required: ['id', 'value'], properties: { id: name, value: { type: ['string', 'number', 'boolean', 'null'] } } } }, ['row', 'column', 'field', 'seen']), MAX_CHANGES) }, ['wide', 'edits', 'clock']) } },
    async (req) => {
      const { target, cat, access } = await load(req)
      const table = cat.table(req.params.table), change: Change = {}, log: Entry[] = []
      const who = viewer(req, req.body.clock)
      let note!: WideNote
      cat.held = []
      const done = await applyChange(target, trash, history, cat, table, change, owner(req), log, async (tx, at, entries) => { await guard(req, tx, cat, at, entries); await tryHeld((req.params as DatabaseParams).db, cat.held) }, [], null, async (tx) => {
        await useTimeZone(tx, req.body.clock.timeZone)
        note = await planWide(tx, cat, table, req.body, change, who, (ids) => checkRemoval(req, target, access, table, ids).then(() => true, () => false))
      })
      return { ...done, ...note, ...await followAll(req, cat, [{ table, log }]), ...await automate(req, cat, [{ table: table.name, log }]), ...await propose(req, target, cat) }
    })
}
