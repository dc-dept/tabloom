// 從範本建立、重新做一次，以及清掉範例。
import { ownsTable, type Clock } from '../../shared/types.ts'
import * as gone from '../table/gone.ts'
import { Catalog } from '../table/catalog.ts'
import { UserError } from '../errors.ts'
import * as rows from '../row/rows.ts'
import { buildTemplate, findSamples, findTemplate, type Built } from './templates.ts'
import { bareName, mainTable, TEMPLATES, type Again, type Template } from '../../shared/learn/templates.ts'
import { type DbRequest, type DatabaseParams, type Params, object, name, clock, checkClock, list, type TableParams } from '../formats.ts'
import type { Context } from '../editing.ts'

export const templateRoutes = ({
  pool, comments, reports, proposals, app, databases, history, pictures, files, seats, seatOf, owner, load, create, useTimeZone, isManager, alter,
}: Context) => {
  /** 範本裡的留言，以及一件已經離開的同事送出、等著同意的修改。 */
  const talk = async (req: DbRequest, template: Template, { names, ids }: Built, manager: boolean) => {
    const { mine, all } = await seats(req)
    for (const t of template.tables) {
      const table = mine.cat.table(names.get(t.name)!), id = (row: string) => ids.get(t.name)!.get(row)!
      for (const c of t.comments ?? []) await comments.add(mine, await all(), seatOf((req.params as DatabaseParams).db), owner(req), table.name, id(c.row), c.text, [])
      if (t.wrong) await reports.add(mine.db, mine.cat, { ...owner(req), user: null }, table.name, id(t.wrong.row), t.wrong.note, [{ field: t.wrong.field, value: t.wrong.to }])
      if (!t.gate || !manager) continue
      const { row, field, to } = t.gate.waiting, [now] = await rows.getRows(mine.db, mine.cat, table, [id(row)])
      await proposals.add(mine.db, mine.cat, [{ table, action: 'edit', row: id(row), values: { [field]: to }, expect: { [field]: now!.values[field] ?? null } }], { ...owner(req), user: null })
    }
  }

  /**
   * 回到範本原樣：原本那幾張先收起來（7 天內救得回來），再照範本重新建立一份，全部在同一個交易裡。
   * changed 是按的人看到的「自己加的」和「改過的」一共幾筆；不一樣就是剛剛有人在用，要再看一次。
   */
  app.post<Params & { Body: { table: string; changed: number; clock: Clock; draft?: boolean } }>('/api/databases/:db/again',
    { schema: { body: object({ table: name, changed: { type: 'integer', minimum: 0 }, clock }, ['table', 'changed', 'clock']) } }, async (req) => {
      const { table: from, changed, clock: now } = req.body
      checkClock(now)
      const { target, cat: seen } = await load(req), samples = await findSamples(pool, target, seen, from, false, req.me!.id)
      const template = samples && TEMPLATES.find((t) => t.id === samples.template)
      if (!template) throw new UserError('這張表的範例已經清掉了，不能再回到範本原樣。', 409)
      if (samples.tables.reduce((n, t) => n + t.own + t.edited.length, 0) !== changed) throw new UserError('剛剛有人在裡面改了資料，所以還沒有動。請再看一次。', 409)
      const olds = samples.tables.map((t) => t.name), manager = await databases.isOwner(req.params.db, req.me!.id), who = await databases.present(req.params.db)
      req.body.draft = !!seen.table(from).draft
      let built: Built | undefined
      const done = await create(req, (mine) => { for (const n of olds) if (!ownsTable(mine.table(n))) throw new UserError('只有建立這張表的人與管理者可以調整它。', 403) }, async (tx, cat) => {
        await useTimeZone(tx, now.timeZone)
        const load = () => Catalog.load(tx, cat.schema, cat.meta), put: string[] = [], part = bareName(from)
        for (const n of olds) { const all = await load(); put.push(await gone.putAside(tx, all, all.table(n), req.me!, who)) }
        const made = built = await buildTemplate(tx, await load(), template, now, req.me!.email, history, owner(req), manager, pictures, files), { names, details } = made
        return { result: { table: names.get(part) ?? names.get(mainTable(template).name)!, made: [...names.values()].toReversed(), gone: put.toReversed() }, name: [...names.values(), ...details] }
      })
      if (built) await talk(req, template, built, manager).catch((e: unknown) => req.log.error(e, '範本的留言或等同意的修改沒有放進去'))
      return done
    })
  /** 按錯了：新的那一份收起來，原本的換回來。 */
  app.post<Params & { Body: Again }>('/api/databases/:db/again/undo',
    { schema: { body: object({ made: list(name), gone: list(name) }, ['made', 'gone']) } }, async (req) => {
      const manager = await isManager(req), who = await databases.present(req.params.db), { target, cat: seen } = await load(req)
      // 新的那一份沒有人動過就直接丟掉，反覆練習才不會在「最近刪除的表格」堆一長串。
      const fresh = req.body.made[0] === undefined ? null : await findSamples(pool, target, seen, req.body.made[0], false, req.me!.id)
      const same = !!fresh && fresh.tables.length === req.body.made.length && fresh.tables.every((t) => req.body.made.includes(t.name) && !t.own && !t.edited.length)
      return alter(req, (mine) => { for (const n of req.body.made) if (!ownsTable(mine.table(n))) throw new UserError('只有建立這張表的人與管理者可以調整它。', 403) }, async (tx, cat) => {
        const load = () => Catalog.load(tx, cat.schema, cat.meta)
        const news: string[] = []
        for (const n of req.body.made) { const all = await load(); news.push(await gone.putAside(tx, all, all.table(n), req.me!, who)) }
        for (const id of req.body.gone) await gone.bringBack(tx, await load(), id, req.me!.id, manager)
        if (same) for (const id of news) await gone.dropForGood(tx, await load(), id, req.me!.id, manager)
        return {}
      })
    })

  app.post<Params & { Body: { template: string; clock: Clock; hiddenFrom?: string[]; draft?: boolean } }>('/api/databases/:db/templates',
    { schema: { body: object({ template: name, clock, hiddenFrom: list(name), draft: { type: 'boolean' } }, ['template', 'clock']) } }, async (req) => {
      checkClock(req.body.clock)
      const template = findTemplate(req.body.template)
      const manager = await databases.isOwner(req.params.db, req.me!.id)
      let built: Built | undefined
      const done = await create(req, () => {}, async (tx, cat) => {
        await useTimeZone(tx, req.body.clock.timeZone)
        const made = await buildTemplate(tx, cat, template, req.body.clock, req.me!.email, history, owner(req), manager, pictures, files), { names, details } = made
        built = made
        return { result: { table: names.get(mainTable(template).name)!, tables: [...names.values()] }, name: [...names.values(), ...details] }
      })
      // 留言、同事說的錯和等同意的修改另外存，要等表格建好；沒有放進去也不影響範本。
      if (built) await talk(req, template, built, manager).catch((e: unknown) => req.log.error(e, '範本的留言或等同意的修改沒有放進去'))
      return done
    })

  /** 還剩哪些範例；edited 是改過的要留著還是一起刪。 */
  app.get<{ Params: TableParams; Querystring: { edited: 'keep' | 'remove' } }>('/api/databases/:db/tables/:table/samples', { schema: { querystring: object({ edited: { type: 'string', enum: ['keep', 'remove'] } }, ['edited']) } }, async (req) => {
    const { target, cat } = await load(req)
    return { samples: await findSamples(pool, target, cat, req.params.table, req.query.edited === 'keep', req.me!.id) }
  })
}
