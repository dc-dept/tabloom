// 欄位、公式、帶出與統計。
import { CONVERTIBLE, isBorrowed, type EditableKind, type Formula, type Me, type Rollup, type Table } from '../../shared/types.ts'
import { findUses, impactOf, peopleFor, readersOf } from './impact.ts'
import { about, MAX_PLAN_NOTE, type Impact, type NewPlan } from '../../shared/table/impact.ts'
import { Catalog } from './catalog.ts'
import { UserError } from '../errors.ts'
import { previewFormula, saveFormula } from './formulas.ts'
import * as schemaOps from './schema.ts'
import { checkColumn, keepColumn } from '../access/seen.ts'
import { type TableParams, newField, formula, zoned, object, name, type FieldParams, kind, list, rollup } from '../formats.ts'
import type { Context } from '../editing.ts'

export const fieldRoutes = ({ pool, app, history, projections, databases, metaOf, plans, alter, own, load, useTimeZone, mentionsUnseen, UNSEEN }: Context) => {
  app.post<{ Params: TableParams; Body: schemaOps.NewField }>('/api/databases/:db/tables/:table/fields',
    { schema: { body: newField } },
    (req) => alter(req, (mine) => { own(req, mine); if (req.body.linkTable !== undefined) mine.table(req.body.linkTable) }, async (tx, cat) => ({ name: await schemaOps.addField(tx, cat, cat.table(req.params.table), req.body) })))
  app.post<{ Params: TableParams; Body: Formula }>('/api/databases/:db/tables/:table/formulas/preview', { schema: { body: formula } }, async (req) => {
    zoned(req.body)
    const { target, cat } = await load(req)
    return previewFormula(target, cat, cat.table(req.params.table), req.body)
  })

  // was 是要修改的欄位；沒有就新增。
  app.put<{ Params: TableParams; Body: { name: string; was?: string; formula: Formula } }>('/api/databases/:db/tables/:table/formulas',
    { schema: { body: object({ name, was: name, formula }, ['name', 'formula']) } },
    (req) => alter(req, (mine) => { const table = own(req, mine); if (req.body.was !== undefined) mine.field(table, req.body.was) }, async (tx, cat) => {
      const table = cat.table(req.params.table)
      const { was } = req.body
      zoned(req.body.formula)
      return { name: await saveFormula(tx, cat, table, was === undefined ? null : cat.field(table, was), req.body.name, req.body.formula) }
    }))

  app.get<{ Params: FieldParams; Querystring: { to: EditableKind } }>('/api/databases/:db/tables/:table/fields/:field/conversion',
    { schema: { querystring: object({ to: kind }, ['to']) } },
    async (req) => {
      const { target, cat } = await load(req)
      const table = cat.table(req.params.table)
      return schemaOps.previewConversion(target, cat, table, cat.field(table, req.params.field), req.query.to)
    })

  app.patch<{ Params: FieldParams; Body: schemaOps.FieldChange & { timeZone?: string } }>('/api/databases/:db/tables/:table/fields/:field',
    { schema: { body: object({ name, kind, options: list(object({ name, was: name }, ['name']), 200), acceptLoss: { type: 'integer', minimum: 0 }, keepOriginal: { type: 'boolean' }, timeZone: name }) } },
    async (req) => {
      const { target, cat: mine } = await load(req), at = own(req, mine), was = mine.field(at, req.params.field), { kind } = req.body
      const reader = { settings: pool, db: target, cat: mine, history, database: req.params.db, user: req.me!.id }
      // 算出來的與存在別張表的本來就不能換，由 changeField 說明。
      const plain = CONVERTIBLE.includes(was.kind) && !was.readonly && !was.cell && !was.formula && !isBorrowed(was)
      const check = plain && kind === 'image' && was.kind !== 'image' ? await checkColumn(reader, at, was) : null
      const keep = plain && kind !== undefined && kind !== 'image' && was.kind === 'image' ? await keepColumn(reader, at, was) : null
      const made = was.ai && await projections.find(mine, at, was.ai.id)
      const done = await alter(req, (mine) => { own(req, mine) }, async (tx, cat) => {
        const table = cat.table(req.params.table)
        if (check) { await tx.query(`lock table ${cat.ref(table)} in access exclusive mode`); await check(tx, cat) }
        // 「下午 3 點」說的是使用者那裡的時間。
        if (req.body.timeZone) await useTimeZone(tx, req.body.timeZone)
        return { name: await schemaOps.changeField(tx, cat, table, cat.field(table, req.params.field), req.body) }
      })
      await keep?.()
      const renamed = new Map((req.body.options ?? []).flatMap((o) => (o.was !== undefined && o.was !== o.name.trim() ? [[o.was, o.name.trim()] as const] : [])))
      if (made && renamed.size) await projections.renamed(made, was.name, renamed)
      return done
    })

  app.put<{ Params: FieldParams; Body: { fields: string[] } }>('/api/databases/:db/tables/:table/fields/:field/lookups', { schema: { body: object({ fields: list(name, 50) }, ['fields']) } },
    (req) => alter(req, (mine) => {
      const { linkTable } = mine.field(own(req, mine), req.params.field)
      for (const f of req.body.fields) mine.field(mine.table(linkTable ?? ''), f)
    }, async (_tx, cat) => {
      const table = cat.table(req.params.table)
      await schemaOps.setLookups(cat, table, cat.field(table, req.params.field), req.body.fields)
      return {}
    }))
  app.put<{ Params: TableParams; Body: { name: string; was?: string; rollup: Rollup } }>('/api/databases/:db/tables/:table/rollups',
    { schema: { body: object({ name, was: name, rollup }, ['name', 'rollup']) } },
    (req) => alter(req, (mine) => {
      const { table: from, link, total, during, only } = req.body.rollup
      const table = own(req, mine)
      if (req.body.was !== undefined) mine.field(table, req.body.was)
      for (const f of [link, ...(total ? [total.field] : []), ...(during ? [during.field] : []), ...(only ? [only.field] : [])]) mine.field(mine.table(from), f)
    }, async (tx, cat) => {
      const table = cat.table(req.params.table)
      const { was } = req.body
      return { name: await schemaOps.saveRollup(tx, cat, table, was === undefined ? null : cat.field(table, was), req.body.name, req.body.rollup) }
    }))

  /** 改或刪之前，用管理者看得到的完整結構找誰在用；他看不到的只說數量。 */
  const usedBy = async (req: { params: FieldParams; me: Me | null }) => {
    const { db, table: at, field } = req.params, me = req.me!.id
    const { cat: mine } = await load(req)
    own(req, mine)
    const manager = await databases.manager(db), owner = manager.user === me
    const cat = owner ? mine : await Catalog.load(manager.pool, manager.schema, metaOf(pool, db, manager.user))
    const table = cat.table(at), found = await findUses(pool, cat, mine, me, table, cat.field(table, field))
    if (hiddenUse(mine, cat, table, table.fields.find((f) => f.name === field)!) || (found.blocked && !owner && mentionsUnseen(found.blocked, mine, cat, req))) found.blocked = UNSEEN
    return { found, owner, managerId: manager.user, people: await peopleFor(pool, manager.pool, cat, me, at, field, found) }
  }
  /** 看不到的表格正在顯示或統計這一欄時，刪掉會連那邊也不見。 */
  const hiddenUse = (mine: Catalog, cat: Catalog, table: Table, field: Table['fields'][number]) =>
    [...schemaOps.lookupsOf(cat, table, field).map((l) => l.table.name), ...schemaOps.rollupsOf(cat, table, field).map((r) => r.table)].some((name) => !mine.tables.some((t) => t.name === name))

  app.get<{ Params: FieldParams }>('/api/databases/:db/tables/:table/fields/:field/impact', async (req): Promise<Impact> => {
    const { db, table, field } = req.params, { found, owner, managerId, people } = await usedBy(req)
    const readers = readersOf(await databases.keys(db, managerId), (await databases.accounts(db, managerId)).accounts, table, field)
    // 開了哪些金鑰與帳號，只有管理者看得到。
    const plan = await plans.of(db, table, field)
    return owner ? impactOf(found, readers, people, plan) : impactOf({ ...found, unseen: { ...found.unseen, other: found.unseen.other + readers.length } }, [], people, plan)
  })
  app.post<{ Params: FieldParams; Body: NewPlan }>('/api/databases/:db/tables/:table/fields/:field/plan',
    { schema: { body: object({ action: { type: 'string', enum: ['delete', 'rename', 'kind'] }, to: name, on: { type: 'string', format: 'date' }, note: { type: 'string', maxLength: MAX_PLAN_NOTE } }, ['action']) } }, async (req) => {
      const { db, table, field } = req.params, { people: { people } } = await usedBy(req)
      if (req.body.action === 'rename' && !req.body.to?.trim()) throw new UserError('請先填新的名稱。')
      if (!people.length) throw new UserError('最近沒有別的同事在用，不需要通知。', 409)
      await plans.send(db, req.me!.id, table, field, req.body, people)
      return { people: about(people.length) }
    })
  /** 不改了：還沒看到的就不會再看到。 */
  app.delete<{ Params: FieldParams }>('/api/databases/:db/tables/:table/fields/:field/plan', async (req) => {
    own(req, (await load(req)).cat)
    await plans.withdraw(req.params.db, req.params.table, req.params.field)
    return {}
  })

  app.delete<{ Params: FieldParams }>('/api/databases/:db/tables/:table/fields/:field',
    async (req) => {
      let mine: Catalog | undefined
      return alter(req, (c) => { mine = c; own(req, c) }, async (tx, cat) => {
        const table = cat.table(req.params.table)
        const field = cat.field(table, req.params.field)
        if (hiddenUse(mine!, cat, table, field)) throw new UserError(UNSEEN, 409)
        await schemaOps.dropField(tx, cat, table, field)
        return {}
      })
    })
}
