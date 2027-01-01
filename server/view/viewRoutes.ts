// 存好的畫面、排版、每一欄的樣子與圖表。
import { canArrange, comparable, type Me, isComplete, MAX_PARTS, MAX_SAYS, OPS, type ViewConfig, markFilters } from '../../shared/types.ts'
import { UserError } from '../errors.ts'
import { renameRules, withRules } from '../../shared/view/formRules.ts'
import { agree, openQuestions } from './forms.ts'
import { tablesIn } from '../access/everyone.ts'
import { keepUnseen, keepUnseenLayout, seenName, seenOnly } from '../table/meta.ts'
import * as rows from '../row/rows.ts'
import { seenAcross } from '../../shared/view/across.ts'
import { canBeInSet } from '../../shared/row/sets.ts'
import { object, match, filters, str, name, chartParts, clock, viewConfig, arrangement, look, list, than, color, viewParams } from '../formats.ts'
import type { Context } from '../editing.ts'

export const viewRoutes = ({ app, databases, deliveries, teams, load, viewer, checkArrange, viewName, viewMeta, sharing }: Context) => {
  app.post('/api/databases/:db/tables/:table/chart',
    { schema: { body: object({ match, filters, within: filters, search: str, by: name, chart: object(chartParts), clock }, ['match', 'filters', 'search', 'by', 'chart']) } },
    async (req) => {
      const { target, cat } = await load(req)
      return rows.chart(target, cat, cat.table(req.params.table), req.body, viewer(req, req.body.clock))
    })

  app.post('/api/databases/:db/tables/:table/views',
    { schema: { body: object({ kind: { type: 'string', enum: ['grid', 'kanban', 'calendar', 'timeline', 'gallery', 'chart', 'overview', 'form', 'across', 'wide'] }, name, config: viewConfig, mine: { type: 'boolean' }, was: { type: 'string', pattern: '^\\d{1,18}$' } }, ['name', 'config']) } },
    async (req) => {
      const { cat } = await load(req)
      const table = cat.table(req.params.table)
      // 只給自己看的不影響別人，看得到這張表就能存；表單是要給別人填的。
      const mine = !!req.body.mine && req.body.kind !== 'form'
      if (!mine) checkArrange(table)
      // 用回原本的編號，就會出現在原本放它的報告裡；報告會送到頻道時，和修改一樣只有管理者能決定。
      if (req.body.was && !await databases.isOwner(req.params.db, req.me!.id) && (await deliveries.toChannel(req.params.db, req.body.was)).length) throw new UserError('這會自動送到 Teams 的頻道，所以只有管理者能放回來。', 403)
      // 看不到的題目不能寫進來，之後開放時才不會帶出去。
      const { form } = req.body.config, known = (name: string) => table.fields.some((f) => f.name === name)
      const view = await cat.meta.createView(table.name, req.body.kind ?? 'grid', viewName(req.body.name), { ...req.body.config, form: form && { ...withRules(form, renameRules(form, (name) => (known(name) ? name : null))), fields: form.fields.filter(known), required: form.required.filter(known) }, across: req.body.config.across && seenAcross(cat.tables, table.name, req.body.config.across), anyone: undefined }, mine, req.body.was)
      return { ...view, config: seenOnly(table, view.config, cat.tables) }
    })

  app.put('/api/databases/:db/tables/:table/layout', { schema: { body: object(arrangement) } },
    async (req) => {
      const { cat } = await load(req)
      const table = cat.table(req.params.table)
      checkArrange(table)
      await cat.meta.saveLayout(table.name, keepUnseenLayout(table, await cat.meta.layout(table.name), req.body))
      return {}
    })

  app.put('/api/databases/:db/tables/:table/fields/:field/look', { schema: { body: look } },
    async (req) => {
      const { cat } = await load(req)
      const table = cat.table(req.params.table)
      checkArrange(table)
      await cat.meta.saveLook(table.name, cat.field(table, req.params.field).name, req.body)
      return {}
    })

  app.put('/api/databases/:db/tables/:table/marks',
    { schema: { body: object({ marks: list(object({ field: name, op: name, value: str, than, and: list(object({ field: name, op: name, value: str, than }, ['field', 'op']), 5), color, row: { type: 'boolean' }, says: { type: 'string', maxLength: MAX_SAYS } }, ['field', 'op', 'color', 'row']), 50) }, ['marks']) } },
    async (req) => {
      const { cat } = await load(req)
      const table = cat.table(req.params.table)
      checkArrange(table)
      for (const m of req.body.marks.flatMap(markFilters)) {
        const f = cat.field(table, m.field)
        if (!OPS[f.kind].includes(m.op)) throw new UserError(`「${f.name}」不支援這種條件。`)
        if (m.than !== undefined && !comparable(table.fields, m).some((x) => x.name === m.than!.field)) throw new UserError(`「${f.name}」不能和「${m.than.field}」比。`)
        if (!isComplete(m)) throw new UserError(`請填好「${f.name}」的條件。`)
      }
      await cat.meta.saveMarks(table, req.body.marks, cat.tables)
      return {}
    })

  const around = { type: 'string', maxLength: 10 }
  app.put('/api/databases/:db/tables/:table/sets',
    { schema: { body: object({ sets: list(object({ id: { type: 'string', pattern: '^[a-z0-9]{1,20}$' }, name: { type: 'string', maxLength: 40 }, parts: list(object({ field: name, before: around, after: around }, ['field']), MAX_PARTS) }, ['id', 'name', 'parts']), 20) }, ['sets']) } },
    async (req) => {
      const { cat } = await load(req)
      const table = cat.table(req.params.table), { sets } = req.body, used = new Set<string>()
      checkArrange(table)
      if (new Set(sets.map((s) => s.id)).size !== sets.length) throw new UserError('有兩組的編號一樣，請重新整理後再試。')
      for (const s of sets) {
        // 有些欄位他看不到，原本就只剩一欄的照舊。
        if (!s.parts.length || s.parts.length < 2 && !table.sets.some((x) => x.id === s.id && x.parts.length === 1)) throw new UserError('寫在同一格至少要有兩欄。')
        for (const { field } of s.parts) {
          const f = cat.field(table, field)
          if (!canBeInSet(f)) throw new UserError(`「${f.name}」不能和別的欄位寫在同一格。`)
          if (used.has(f.name)) throw new UserError(`「${f.name}」已經和別的欄位寫在同一格了，一欄只能在一組裡。`)
          used.add(f.name)
        }
      }
      await cat.meta.saveSets(table, sets)
      return {}
    })

  app.patch('/api/databases/:db/views/:id',
    { schema: { params: viewParams, body: object({ name, config: viewConfig, mine: { type: 'boolean', const: false } }) } },
    async (req) => {
      const { meta, cat, table, saved, mine, called, known } = await viewMeta(req)
      // 他看到的是中性的名稱時，原樣送回來不算改名。
      const { config } = req.body, name = known !== called && req.body.name === known ? undefined : req.body.name
      if (mine && req.body.mine === false) { checkArrange(table); await meta.shareView(req.params.id) }
      // 頻道裡會出現什麼由管理者決定：不能靠改條件把別的資料送出去，也不能用名稱與說明以 tabloom 的名義送出別的話。
      const shown = (c: ViewConfig) => JSON.stringify([c.match, c.filters, c.sorts])
      const reported = (c: ViewConfig) => JSON.stringify([c.match, c.filters, c.sorts, c.by, c.chart?.total, c.chart?.every, c.tiles, c.note])
      const next = config && keepUnseen(table, saved, config, cat.tables), renamed = name !== undefined && viewName(name) !== called
      // 全公司本來就看得到的表，負責人改了照樣送；改成由他設定的，之後每次送出前都會再確認。
      const reports = renamed || (next && reported(next) !== reported(saved)) ? await deliveries.toChannel(req.params.db, req.params.id) : []
      if (reports.length && await sharing.publisher(req, [...new Set([table.name, ...reports.flatMap((r) => tablesIn(r.table, r.tiles ?? [])), ...tablesIn(table.name, next?.tiles)])], { content: true,
        otherwise: '這會自動送到 Teams 的頻道，頻道裡的人不一定有權限，所以只有管理者能改內容。想自己試的話，可以另外存一份。' }) === 'keeper') for (const r of reports) await meta.setKeeper(r.id, 'delivery', true)
      if ((renamed || (next && shown(next) !== shown(saved))) && await teams.read(req.params.id) && await sharing.publisher(req, [table.name], { content: true }) === 'keeper') await meta.setKeeper(req.params.id, 'teams', true)
      const view = await meta.updateView(req.params.id, { name: name === undefined ? undefined : viewName(name), config: next }, true)
      // 管理者這次自己加的題目，就是他同意給大家看的；別人加的、改過類型的仍然等他按「也給同事看」。
      const agrees = config && view?.config.anyone ? await sharing.publisher(req, [table.name], { content: false }).catch(() => null) : null
      if (config && view?.config.anyone && agrees) {
        if (agrees === 'keeper') await meta.setKeeper(req.params.id, 'anyone', true)
        const { asked, leaks } = await openQuestions((await load(req)).target, cat, table, view.config)
        const added = asked.filter((f) => !saved.form?.fields.includes(f.name) && view.config.form?.fields.includes(f.name))
        view.config.anyone = [...view.config.anyone.filter((a) => asked.some((f) => f.name === a.name) && !added.some((f) => f.name === a.name)), ...agree(added, leaks)]
        await meta.setAnyone(req.params.id, view.config.anyone, true)
      }
      if (!view) throw new UserError('這個畫面已經被刪除。', 404)
      return { ...view, ...(mine && req.body.mine !== false && { mine }), name: seenName(cat, table, { ...view, mine }), config: seenOnly(table, view.config, cat.tables) }
    })

  app.delete('/api/databases/:db/views/:id', { schema: { params: viewParams } }, async (req) => {
    await (await viewMeta(req)).meta.deleteView(req.params.id)
    return {}
  })

  /** 大家看得到的畫面，能調整的人都能放回來；只給自己看的只有本人。 */
  const goneIn = async (req: { params: { db: string; table: string }; me: Me | null }) => {
    const { cat } = await load(req)
    const table = cat.table(req.params.table)
    return { cat, table, gone: (await cat.meta.goneViews(table.name)).filter((g) => g.owner || canArrange(table)) }
  }
  app.get('/api/databases/:db/tables/:table/views/gone', async (req) => {
    const { cat, table, gone } = await goneIn(req)
    return gone.map((g) => ({ id: g.id, kind: g.kind, name: seenName(cat, table, g), at: g.at, ...(g.owner && { mine: true as const }) }))
  })

  app.post('/api/databases/:db/tables/:table/views/gone/:id', async (req) => {
    const { cat, table, gone } = await goneIn(req), found = gone.find((g) => g.id === req.params.id)
    if (!found) throw new UserError('找不到這個畫面，可能已經放回來，或刪除超過 7 天了。', 404)
    if (!found.owner) checkArrange(table)
    if (!await databases.isOwner(req.params.db, req.me!.id) && (await deliveries.toChannel(req.params.db, found.id)).length) throw new UserError('這會自動送到 Teams 的頻道，所以只有管理者能放回來。', 403)
    const view = await cat.meta.createView(table.name, found.kind, found.name, found.config, !!found.owner, found.id)
    return { ...view, name: seenName(cat, table, { ...view, owner: found.owner }), config: seenOnly(table, view.config, cat.tables) }
  })
}
