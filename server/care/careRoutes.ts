// 維護的人要處理的：可疑的、建議、定期確認、沒人用的表、誰在看，以及大家說哪裡有錯。
import { CHECK_EVERY, ownsTable, type Advice, type News, type Suggestion, type Week, NEVER, adviceKey, seesAll } from '../../shared/types.ts'
import { suggestConnect } from '../table/connect.ts'
import { Catalog } from '../table/catalog.ts'
import { UserError } from '../errors.ts'
import { lastWeek, weekRange } from '../row/history.ts'
import { suggestSplits } from '../table/split.ts'
import { suggestSpread } from '../table/spread.ts'
import { readGates } from '../access/gates.ts'
import { careOf, keepers, quietOf } from './care.ts'
import { tableOid } from '../row/trash.ts'
import { object, list, name, clock, checkClock, answered, proposed, id } from '../formats.ts'
import type { Context } from '../editing.ts'

export const careRoutes = ({
  pool, app, databases, metaOf, idle, fresh, prefs, suspects, missions, advice, history, handoff, reports, sprouts, load, owner, own, checkable,
}: Context) => {
  /** 還要用、一直留著、收進封存區或拿回來：能調整這張表的人都可以決定。 */
  app.put('/api/databases/:db/tables/:table/idle', { schema: { body: object({ to: { type: 'string', enum: ['use', 'keep', 'free', 'archive', 'restore'] } }, ['to']) } }, async (req) => {
    const { db } = req.params, table = (await load(req)).cat.table(req.params.table)
    if (!ownsTable(table)) throw new UserError('只有建立這張表的人與管理者可以決定。', 403)
    const manager = await databases.manager(db)
    const cat = await Catalog.load(manager.pool, manager.schema, metaOf(pool, db, manager.user)), oids = new Map<string, string | number>()
    for (const t of cat.tables) oids.set(t.name, await tableOid(manager.pool, cat, t))
    await idle.decide(db, cat, cat.table(table.name), oids, req.me!.id, req.body.to)
    fresh.touch(db, true)
    return {}
  })

  /** 打開表格時，最多提一件值得整理的事。 */
  app.get('/api/databases/:db/tables/:table/advice', async (req): Promise<Advice[]> => {
    const { target, cat, access } = await load(req)
    const table = cat.table(req.params.table)
    if (!table.can.alter || !table.primaryKey || !seesAll(table)) return []
    const declined = await prefs.declined(await tableOid(target, cat, table), owner(req))
    const marked = (a: Advice): Advice => (declined.has(JSON.stringify(adviceKey(a))) ? { ...a, declined: true } : a)
    const connect = await suggestConnect(target, cat, table)
    const spread = !connect && access !== 'view' ? await suggestSpread(target, cat, table) : null
    if (spread) return [marked({ spread })]
    const [split] = access === 'view' || access === 'edit' ? [] : await suggestSplits(target, cat, [table])
    return [...(connect ? [marked({ connect })] : []), ...(split ? [marked({ split })] : [])]
  })

  /** 按了「先不要」：跟著帳號，換一台電腦也不再問。 */
  app.post('/api/databases/:db/tables/:table/advice/decline', { schema: { body: object({ keys: list(list(name, 3), 200) }, ['keys']) } }, async (req) => {
    const { target, cat } = await load(req), table = own(req, cat)
    await prefs.decline(await tableOid(target, cat, table), owner(req), req.body.keys)
    if (table.tidied?.state === 'ask' && req.body.keys.some(([kind]) => kind === 'spread')) await cat.meta.saveTidied(table.name, { state: 'left' })
    return {}
  })

  /** 自己維護的表大概有多少人在看；只有級距與部門，不說是誰。 */
  app.get('/api/databases/:db/readers', async (req) => { const { target, cat } = await load(req); return prefs.readers(target, cat, owner(req)) })

  app.post('/api/databases/:db/tables/:table/suspects', async (req) => {
    const { target, cat } = await load(req)
    return suspects.find(target, cat, cat.table(req.params.table), req.params.db)
  })

  app.post('/api/databases/:db/tables/:table/settle',
    { schema: { body: object({ keys: list({ type: 'string', pattern: '^[\\w-]{43}$' }, 500), undo: { type: 'boolean' } }, ['keys']) } },
    async (req) => {
      const { target, cat } = await load(req)
      const table = cat.table(req.params.table)
      if (!table.can.update) throw new UserError('只有可以修改資料的人能決定哪些是對的。', 403)
      await suspects.settle(target, cat, table, owner(req), req.body.keys, !!req.body.undo)
      return {}
    })

  /** 團隊任務：全組做到哪裡，不說誰做了幾項。 */
  app.get('/api/databases/:db/missions', async (req) => { const { target, cat } = await load(req); return missions.list(target, cat, owner(req), cat.meta) })
  app.post('/api/databases/:db/tables/:table/mission', async (req) => { const { target, cat } = await load(req); await missions.start(target, cat, owner(req), req.params.table, cat.meta); return {} })
  app.delete('/api/databases/:db/missions/:id', async (req) => { const { target, cat } = await load(req); await missions.end(target, cat, owner(req), cat.meta, req.params.id); return {} })
  app.put('/api/databases/:db/missions/:id/unknown', { schema: { body: object({ key: { type: 'string', pattern: '^[\\w-]{43}$' }, on: { type: 'boolean' } }, ['key', 'on']) } },
    async (req) => { const { target, cat } = await load(req); await missions.unknown(target, cat, owner(req), cat.meta, req.params.id, req.body.key, req.body.on); return {} })
  app.post('/api/databases/:db/missions/:id/seen', async (req) => { await load(req); await prefs.foldMission(owner(req), req.params.id); return {} })

  /** 我的 AI 對可能有錯的資料提的建議，只有自己看得到。 */
  app.get('/api/databases/:db/suggestions', async (req): Promise<Record<string, Suggestion[]>> => {
    const { target, cat } = await load(req)
    return advice.all(owner(req), target, cat)
  })

  /** 上次看過之後，別人改了什麼。 */
  app.get('/api/databases/:db/news', async (req): Promise<News> => {
    const { target, cat } = await load(req)
    return history.news(target, cat, owner(req))
  })

  app.post('/api/databases/:db/news/seen', { schema: { body: object({ at: { type: 'string', maxLength: 40 } }, ['at']) } },
    async (req) => { await load(req); await history.seen(owner(req), req.body.at); return {} })

  /** 每週整理：一整個星期（星期一到星期日）裡每張表的變化。ago 是往前幾週；unseen 是只有還沒看過才整理。 */
  app.post('/api/databases/:db/weekly', { schema: { body: object({ clock, ago: { type: 'integer', minimum: 0, maximum: 51 }, unseen: { type: 'boolean' } }, ['clock', 'ago']) } },
    async (req): Promise<Week> => {
      checkClock(req.body.clock)
      const { target, cat } = await load(req)
      const { from, to, at } = await weekRange(pool, req.body.clock, req.body.ago)
      const seen = (await prefs.sawWeek(owner(req)) ?? '') >= from
      if (seen && req.body.unseen) return { from, to, seen, tables: [] }
      return { from, to, seen, tables: await history.week(target, cat, owner(req), at) }
    })

  app.post('/api/databases/:db/weekly/seen', { schema: { body: clock } },
    async (req) => { checkClock(req.body); await load(req); await prefs.sawWeek(owner(req), lastWeek(req.body.today).from); return {} })
  app.get('/api/databases/:db/tables/:table/check/people', async (req) => {
    const { meta, table } = await checkable(req)
    return { people: (await meta.checkers(table)).map((p) => p.email) }
  })
  app.put('/api/databases/:db/tables/:table/check',
    { schema: { body: object({ every: { type: 'integer', enum: [...Object.keys(CHECK_EVERY).map(Number), NEVER] }, who: name }, ['every', 'who']) } },
    async (req) => {
      const { meta, table, target, cat } = await checkable(req)
      const who = (await meta.checkers(table)).find((p) => p.email === req.body.who)
      if (!who) throw new UserError('負責的人要能修改這張表，也要看得到全部的資料。')
      const oid = await tableOid(target, cat, table), was = (await keepers(pool, req.params.db)).of(table, oid)
      // 負責人能同意重要的表怎麼改，所以只有他和管理者能換人，不然誰都能先把自己設成負責人。他離開之後，代理人可以自己接。
      const gate = who.id === was.id ? null : (await readGates(pool, req.params.db)).find((g) => g.table === table)
      const mine = gate?.approvers.find((a) => a.user === req.me!.id), takes = mine && who.id === req.me!.id && (await keepers(pool, req.params.db)).assigned(table, oid)?.here === false
      if (gate && !mine?.keeper && !takes) throw new UserError(`「${table}」是重要的表，只有負責人 ${was.email} 和資料庫的管理者能換人負責。`, 403)
      await meta.saveCheck(table, req.body.every, who.id)
      if (gate) await databases.managersChanged(req.params.db)
      if (who.id !== was.id && who.id !== req.me!.id) await handoff.tell(req.params.db, oid, who.id, was.email)
      return {}
    })
  app.post('/api/databases/:db/tables/:table/check', async (req) => {
    const { meta, table } = await checkable(req)
    if (!await meta.confirm(table)) throw new UserError('這張表已經不用定期確認了。', 404)
    return {}
  })
  app.get('/api/databases/:db/tables/:table/care', async (req) => {
    const { target, cat } = await load(req)
    return careOf(pool, target, cat, cat.table(req.params.table), owner(req))
  })
  /** 太久沒有人改、該問問負責的人的表格。 */
  app.get('/api/databases/:db/quiet', async (req) => { const { target, cat } = await load(req); return quietOf(pool, target, cat, owner(req)) })

  app.get('/api/databases/:db/reports', async (req) => { const { target, cat } = await load(req); return reports.list(target, cat, owner(req)) })
  app.post('/api/databases/:db/tables/:table/reports',
    { schema: { body: object({ ...answered, note: { type: 'string', maxLength: 1000 }, changes: proposed }, ['row', 'note']) } },
    async (req) => { const { target, cat } = await load(req); await reports.add(target, cat, owner(req), req.params.table, req.body.row, req.body.note.trim(), req.body.changes ?? []); return {} })
  /** undo 是復原照他寫的改的那一步，這一件也跟著回到還沒處理。 */
  app.post('/api/databases/:db/reports/:id/done',
    { schema: { body: { anyOf: [{ type: 'null' }, object({ how: { type: 'string', enum: ['applied', 'done', 'kept'] }, reply: { type: 'string', maxLength: 1000 }, undo: { type: 'boolean' } })] } } }, async (req) => {
      const { cat } = await load(req), { how = 'done', reply = '', undo } = req.body ?? {}
      if (undo) await reports.reopen(cat, owner(req), req.params.id)
      else {
        const by = await reports.settle(cat, owner(req), req.params.id, how, reply.trim())
        if (how !== 'kept' && by && by !== req.me!.id) sprouts.helped(by, req.params.id)
      }
      return {}
    })
  app.post('/api/databases/:db/reports/seen', { schema: { body: object({ ids: list(id) }, ['ids']) } }, async (req) => { await load(req); await reports.saw(owner(req), req.body.ids); return {} })
}
