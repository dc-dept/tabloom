// 改變表格的樣子：連到已經有的表、拆成另一張表、攤開的欄位改成一格存一筆、搬到另一個資料庫。
import { MAX_CHANGES, OPS, type Table, type Split, type SameAs, type Spread, seesAll, type LinkBack, type SplitBack } from '../../shared/types.ts'
import { connectField, disconnectField, previewConnect, MAX_LINKS_BACK, MAX_LINKS_IN_ROW, hintFor, namesIn, reconnectField } from './connect.ts'
import { Catalog } from './catalog.ts'
import { SIGN_LENGTH } from '../../shared/row/sign.ts'
import { UserError } from '../errors.ts'
import { leaveSign, readGivens, relocate } from './relocate.ts'
import type { RelocateDone, RelocateRequest } from '../../shared/table/relocate.ts'
import * as rows from '../row/rows.ts'
import { MAX_BACK, previewSplit, seenBack, splitTable, suggestSplits, undoSplit } from './split.ts'
import { addCell, previewSpread, proposeSpread, spreadTable, unspread } from './spread.ts'
import { narrowedIn } from '../notify/comments.ts'
import { tableOid } from '../row/trash.ts'
import { type FieldParams, object, name, list, type TableParams, type Params, str, id, checkZone, DryRun } from '../formats.ts'
import type { Context } from '../editing.ts'

export const reshapeRoutes = ({ pool, app, databases, metaOf, history, registrar, fresh, load, own, isManager, hushed, alter, create, FROZEN, owner }: Context) => {
  app.post<{ Params: FieldParams; Body: { to: string; many?: boolean } }>('/api/databases/:db/tables/:table/fields/:field/connect/preview', { schema: { body: object({ to: name, many: { type: 'boolean' } }, ['to']) } }, async (req) => {
    const { target, cat } = await load(req)
    const table = own(req, cat)
    const found = await previewConnect(target, cat, table, cat.field(table, req.params.field), req.body.to, !!req.body.many)
    return await isManager(req) ? found : { ...found, seenBy: hushed(found.seenBy) }
  })

  app.post<{ Params: FieldParams; Body: { to: string; add?: boolean; acceptLoss?: number; same?: SameAs[]; many?: boolean; seenBy?: string[] } }>('/api/databases/:db/tables/:table/fields/:field/connect',
    { schema: { body: object({ to: name, same: list(object({ value: { type: 'string' }, id: { type: 'string' } }, ['value', 'id']), 500), add: { type: 'boolean' }, many: { type: 'boolean' }, seenBy: list({ type: 'string' }, 5000), acceptLoss: { type: 'integer', minimum: 0 } }, ['to']) } },
    (req) => alter(req, (mine) => {
      own(req, mine)
      const to = mine.table(req.body.to)
      // 由管理者的帳號執行時看得到全部，所以先確認他自己也看得到、加得進去。
      if (!seesAll(to)) throw new UserError(`你只看得到「${to.name}」的部分資料，所以不能用它來對應。請管理者處理。`, 403)
      if (req.body.add) rows.checkOpen(to, true)
      if (req.body.add && !to.can.insert) throw new UserError(`你不能在「${to.name}」新增資料。`, 403)
    }, async (tx, cat) => {
      const table = cat.table(req.params.table), manager = await isManager(req)
      await connectField(tx, cat, table, cat.field(table, req.params.field), req.body.to, !!req.body.add, req.body.acceptLoss ?? 0, req.body.same, !!req.body.many, [], req.body.seenBy, manager ? undefined : hushed)
      return {}
    }))

  app.post<{ Params: FieldParams }>('/api/databases/:db/tables/:table/fields/:field/disconnect', (req) => alter(req, (mine) => {
    const { linkTable } = mine.field(own(req, mine), req.params.field)
    if (linkTable && !seesAll(mine.table(linkTable))) throw new UserError(`你只看得到「${linkTable}」的部分資料，請管理者處理。`, 403)
  }, async (tx, cat) => {
    const table = cat.table(req.params.table)
    const back = await disconnectField(tx, cat, table, cat.field(table, req.params.field))
    return { ...(back && { back }) }
  }))

  app.post<{ Params: TableParams; Body: LinkBack }>('/api/databases/:db/tables/:table/reconnect', { bodyLimit: 40 * 1024 * 1024, schema: { body: object({
    field: name, was: name, to: name, many: { type: 'boolean' }, lookups: list(object({ name, field: name }, ['name', 'field']), 200),
    cells: list(object({ id: name, now: { anyOf: [{ type: 'string' }, { type: 'null' }] }, links: list(name, MAX_LINKS_IN_ROW) }, ['id', 'now', 'links']), MAX_LINKS_BACK),
  }, ['field', 'was', 'to', 'many', 'lookups', 'cells']) } }, (req) => alter(req, (mine) => {
    const table = own(req, mine), to = mine.table(req.body.to)
    if (!seesAll(to)) throw new UserError(`你只看得到「${to.name}」的部分資料，請管理者處理。`, 403)
    mine.field(table, req.body.field)
    for (const l of req.body.lookups) { mine.field(table, l.name); mine.field(to, l.field) }
  }, async (tx, cat) => {
    await reconnectField(tx, cat, cat.table(req.params.table), req.body)
    return {}
  }))

  /** 打字的欄位改成用挑的時，先選好最吻合的那張表。 */
  app.get<{ Params: FieldParams }>('/api/databases/:db/tables/:table/fields/:field/matches', async (req) => {
    const { target, cat } = await load(req)
    const table = own(req, cat)
    return namesIn(target, cat, table, cat.field(table, req.params.field))
  })

  /** 新增欄位時，看別張表同樣名稱的欄位是從哪裡挑的。 */
  app.get<Params & { Querystring: { field: string } }>('/api/databases/:db/hint', { schema: { querystring: object({ field: name }, ['field']) } }, async (req) => {
    const { target, cat } = await load(req)
    return { hint: await hintFor(target, cat, req.query.field) }
  })

  app.get<Params>('/api/databases/:db/splits', async (req) => {
    const { target, cat, access } = await load(req)
    return access === 'view' || access === 'edit' ? [] : suggestSplits(target, cat)
  })

  const split = { by: name, fields: list(name, 200) }
  const keep = list(object({ key: str, field: name, value: str }, ['key', 'field', 'value']), 100)
  app.post<{ Params: TableParams; Body: Split }>('/api/databases/:db/tables/:table/split/preview', { schema: { body: object(split, ['by', 'fields']) } }, async (req) => {
    const { target, cat } = await load(req)
    return previewSplit(target, cat, own(req, cat), req.body)
  })

  // 看得到原本那張表的人才看得到新的表，所以不必另外選 hiddenFrom。
  app.post<{ Params: TableParams; Body: Split & { name: string; acceptLoss?: number } }>('/api/databases/:db/tables/:table/split',
    { schema: { body: object({ ...split, keep, name, acceptLoss: { type: 'integer', minimum: 0 } }, ['by', 'fields', 'name']) } }, (req) => {
    let table!: Table
    return create(req, (mine) => {
      table = own(req, mine)
      for (const f of [req.body.by, ...req.body.fields]) mine.field(table, f)
    }, async (tx, cat) => {
      const result = await splitTable(tx, cat, cat.table(req.params.table), req.body, req.body.name, req.body.acceptLoss ?? 0)
      return { result: { ...result, ...(result.back && { back: seenBack(result.back, table) }) }, name: result.name }
    })
  })

  const cellText = { anyOf: [{ type: 'string' }, { type: 'null' }] }
  app.post<{ Params: TableParams; Body: SplitBack }>('/api/databases/:db/tables/:table/split/undo', { bodyLimit: 40 * 1024 * 1024, schema: { body: object({
    created: name, link: name,
    fields: list(object({ name, type: name, kind: { type: 'string', enum: Object.keys(OPS) }, options: list(name, 1000), required: { type: 'boolean' } }, ['name', 'type', 'kind', 'options', 'required']), 200),
    cells: list(object({ id: name, field: name, now: cellText, was: cellText }, ['id', 'field', 'now', 'was']), MAX_BACK),
    forms: list(object({ view: id, form: object({ intro: { type: 'string' }, fields: list(name, 2000), required: list(name, 2000) }, ['intro', 'fields', 'required']) }, ['view', 'form']), 500),
  }, ['created', 'link', 'fields', 'cells', 'forms']) } }, (req) => { let seen!: Table; return alter(req, (mine) => {
    seen = own(req, mine)
    if (!mine.table(req.body.created).can.alter) throw new UserError('只有建立這張表的人與管理者可以調整它。', 403)
    if (!seesAll(mine.table(req.body.created))) throw new UserError(`你只看得到「${req.body.created}」的部分資料，請管理者處理。`, 403)
  }, async (tx, cat) => {
    await undoSplit(tx, cat, cat.table(req.params.table), req.body, seen)
    return {}
  }) })

  app.post<{ Params: TableParams; Body: { fields: string[] } }>('/api/databases/:db/tables/:table/spread/suggest', { schema: { body: object({ fields: { ...list(name, 200), minItems: 2 } }, ['fields']) } }, async (req) => {
    const { target, cat } = await load(req)
    return proposeSpread(target, cat, own(req, cat), req.body.fields)
  })

  const spread = {
    columns: { ...list(object({ field: name, at: name, measure: { type: 'string', maxLength: 200 } }, ['field', 'at', 'measure']), 200), minItems: 2 }, dated: { type: 'boolean' }, by: name,
    values: { ...list(object({ measure: { type: 'string', maxLength: 200 }, value: name }, ['measure', 'value']), 20), minItems: 1 },
  }
  app.post<{ Params: TableParams; Body: Spread }>('/api/databases/:db/tables/:table/spread/preview', { schema: { body: object(spread, ['columns', 'dated', 'by', 'values']) } }, async (req) => {
    const { target, cat } = await load(req)
    return previewSpread(target, cat, own(req, cat), req.body)
  })

  // 和拆成另一張表一樣，看得到原本那張表的人才看得到明細。
  app.post<{ Params: TableParams; Body: Spread & { name: string } }>('/api/databases/:db/tables/:table/spread', { schema: { body: object({ ...spread, name }, ['columns', 'dated', 'by', 'values', 'name']) } },
    (req) => create(req, (mine) => { const table = own(req, mine); for (const c of req.body.columns) mine.field(table, c.field) }, async (tx, cat) => {
      const created = await spreadTable(tx, cat, cat.table(req.params.table), req.body, req.body.name)
      return { result: { name: created }, name: created }
    }))

  app.post<{ Params: TableParams; Body: { detail: string; name: string; at: string; value: string } }>('/api/databases/:db/tables/:table/cells', { schema: { body: object({ detail: name, name, at: name, value: name }, ['detail', 'name', 'at', 'value']) } },
    (req) => alter(req, (mine) => { own(req, mine); mine.table(req.body.detail) }, async (_, cat) => ({ name: await addCell(cat, cat.table(req.params.table), req.body) })))

  app.post<{ Params: TableParams; Body: { detail: string } }>('/api/databases/:db/tables/:table/unspread', { schema: { body: object({ detail: name }, ['detail']) } },
    (req) => alter(req, (mine) => { own(req, mine); mine.table(req.body.detail) }, async (tx, cat) => { await unspread(tx, cat, cat.table(req.params.table), req.body.detail); return {} }))

  /** 網址裡的是要搬去的那一個，所以在那裡能不能建立、由誰負責，都和自己建立表格一樣。 */
  app.post<Params & { Body: RelocateRequest }>('/api/databases/:db/moves',
    { bodyLimit: 5 * 1024 * 1024, schema: { body: object({
      from: name, tables: { ...list(object({ name, only: { ...list(name, MAX_CHANGES), minItems: 1 }, fresh: { type: 'boolean', enum: [true] } }, ['name']), 60), minItems: 1 },
      samples: { type: 'boolean' }, sign: { type: 'string', minLength: 1, maxLength: SIGN_LENGTH }, timeZone: name, check: { type: 'boolean' }, seal: name,
    }, ['from', 'tables', 'timeZone', 'check']) } },
    async (req): Promise<RelocateDone> => {
      const { from, check, seal, sign, timeZone } = req.body, to = req.params.db, me = req.me!
      checkZone(timeZone)
      if (from === to) throw new UserError('請選另一個資料庫。')
      if ((await databases.connect(to, me.id)).frozen) throw new UserError(FROZEN, 409)
      const source = await load({ params: { db: from }, me }), manager = await databases.manager(from)
      const { rows: [boss] } = await pool.query<{ email: string }>('select email from tabloom.users where id = $1', [manager.user])
      const all = await Catalog.load(manager.pool, manager.schema, metaOf(pool, from, manager.user))
      const givens = await readGivens(source.target, source.cat, all, boss!.email, req.body, async (tx, table, ids) => history.edited(from, await tableOid(tx, source.cat, table), ids))
      const there = await load(req), narrowed = await narrowedIn(there.target, there.cat)
      let sees!: Catalog, done: RelocateDone | undefined
      // 建好的新表先是草稿，看過再給大家用。
      const ask = { params: req.params, me, body: { ...req.body, draft: true } }
      try {
        await create(ask, (mine) => { sees = mine }, async (tx, cat) => {
          const { result, made } = await relocate(tx, cat, sees, givens, req.body, { cat: source.cat, database: from, narrowed }, history, owner(req))
          done = result
          if (check) throw new DryRun()
          if (seal !== undefined && seal !== result.seal) throw new UserError('核對之後，內容又有人改了，所以還沒有搬。請再核對一次。', 409)
          return { result, name: made }
        })
      } catch (e) {
        if (!(e instanceof DryRun)) throw e
        return { ...done!, tables: done!.tables.map(({ batch: _, ...t }) => t) }
      }
      // 已經搬好了，後面這些沒做成也不算失敗。
      const after = async () => {
        for (const g of givens) await registrar.exported(from, me.id, g.table.name, g.rows.length)
        if (sign?.trim()) done!.signed = await leaveSign(source.target, source.cat, req.body.tables.filter((t) => !t.only).map((t) => t.name), sign.trim(), timeZone)
        for (const t of done!.signed) fresh.signed(from, t)
      }
      await after().catch((e: unknown) => req.log.error(e, '搬好了，但原本的表沒有貼上告示'))
      return done!
    })
}
