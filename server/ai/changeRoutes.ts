// AI 要改的內容：先列出來，本人確認之後才寫入。
import { ownsTable, type AiNews, type Change, type Me } from '../../shared/types.ts'
import { writer } from './writing.ts'
import type { Ask } from '../../shared/ai/ask.ts'
import { preview, previewDone, unusedLines, tableNames, UNSEEN_DAYS } from './assistant.ts'
import { applyChange } from '../row/changes.ts'
import { isPgError, UserError } from '../errors.ts'
import type { Entry } from '../row/history.ts'
import * as rows from '../row/rows.ts'
import { explainViolation } from '../table/rules.ts'
import { checkRefs } from '../access/seen.ts'
import { object, accountParams, list, values, name, type DatabaseParams, type DbRequest } from '../formats.ts'
import { clock } from '../measure/desk.ts'
import type { Context } from '../editing.ts'

const TOGETHER = '這幾筆是連在一起的，要一起決定。'

export const changeRoutes = (context: Context) => {
  const { pool, platform, sharing, memberKeys, app, databases, CONFLICTS, history, trash, load, owner, checkRemoval, guard, follow, originals, reports, missing, measures } = context
  const perform = writer(context)

  /** 只看得到、也只能處理自己的金鑰送來的。 */
  const proposal = async (req: { params: unknown; me: Me | null }) => {
    const { target, cat, access } = await load(req)
    const { payload, ...change } = await memberKeys.one(owner(req), (req.params as { id: string }).id, await tableNames(target, cat))
    if (change.table === null) throw new UserError('這張表已經刪除，或你看不到它了。', 404)
    const names = payload?.first && await tableNames(target, cat), nameOf = (oid: string) => names!.get(oid) ?? (() => { throw new UserError('一起新增的那張表已經刪除，或你看不到它了。', 404) })()
    return { target, cat, access, change, table: cat.table(change.table), payload, /** 一起先新增的，還沒寫入的有 items，寫好的有 ids。 */
      before: payload && 'items' in payload ? payload.first?.map((f) => ({ oid: f.table, table: cat.table(nameOf(f.table)), items: f.items })) ?? [] : [],
      made: payload && 'undo' in payload ? payload.first?.map((f) => ({ table: cat.table(nameOf(f.table)), ids: f.ids })) ?? [] : [] }
  }
  app.get('/api/databases/:db/ai-changes', { schema: { querystring: object({ after: { type: 'string', pattern: '^\\d{1,18}$' } }) } }, async (req): Promise<AiNews> => {
    await databases.connect(req.params.db, req.me!.id)
    const { active, used, waiting, unseen, latest, advised } = await memberKeys.pulse(owner(req), !!platform?.sameAccess)
    const after = BigInt(req.query.after ?? latest)
    // 每個畫面都會定時來問，大多是沒有，就不必讀整個結構。
    if (!waiting && !unseen && BigInt(latest) <= after) return { active, used, latest, advised, waiting: [], written: [], fresh: [] }
    const { target, cat } = await load(req)
    const all = (await memberKeys.changes(owner(req), await tableNames(target, cat))).map(({ payload: _, ...c }) => c).filter((c) => c.table)
    return { active, used, latest, advised, waiting: all.filter((c) => c.state === 'waiting'), written: all.filter((c) => c.undoable && !c.confirmed && Date.parse(c.at) > Date.now() - UNSEEN_DAYS * 86_400_000), fresh: all.filter((c) => c.state === 'done' && !c.confirmed && BigInt(c.id) > after && BigInt(c.id) <= BigInt(latest)) }
  })
  const measuring = async (req: DbRequest & { params: DatabaseParams }) => { const { target, cat, access } = await load(req); return { database: req.params.db, user: req.me!.id, db: target, cat, access, manager: await databases.isOwner(req.params.db, req.me!.id) } }
  /** AI 給的連結裡是一份加密的提議；看得到那張表、自己也能做的人才打得開。真的要做時，畫面呼叫平常動手時的那個功能。 */
  const sealed = { schema: { body: object({ ask: { type: 'string', pattern: '^[\\w-]{40,100000}$' } }, ['ask']) } }
  app.post('/api/databases/:db/ai-asks/open', sealed, async (req): Promise<Ask> => {
    const { cat } = await load(req), asked = await memberKeys.openAsk(owner(req), req.body.ask)
    if (asked.about === 'share') { await databases.requireOwner(req.params.db, req.me!.id); return asked }
    if (asked.about === 'measure') { await measures.find(await measuring(req), asked.measure); return asked }
    if (asked.about === 'tell') { if (asked.table !== undefined) cat.table(asked.table); return asked }
    const table = cat.table(asked.table)
    if (asked.about === 'see') { await sharing.people(req, table.name); return asked }
    if (asked.about === 'fields' && !ownsTable(table)) throw new UserError('只有建立這張表的人與管理者可以調整它。', 403)
    if (asked.about === 'guests') {
      if (!table.draft || !ownsTable(table)) throw new UserError(`「${table.name}」已經不是你的草稿了。要改誰看得到，請到「邀請同事、設定權限」。`, 409)
      return asked
    }
    if (asked.about !== 'fields' && !table.can.delete) throw new UserError('你不能刪除或救回這張表的資料。', 403)
    return asked
  })
  /** 送出的就是連結裡、他剛剛看過的內容，不收畫面另外傳來的。 */
  app.post('/api/databases/:db/ai-asks/send', sealed, async (req) => {
    const { target, cat } = await load(req), asked = await memberKeys.openAsk(owner(req), req.body.ask)
    if (asked.about === 'measure') {
      const at = await measuring(req), { measure, send } = asked
      if (send.do === 'wrong') await measures.doubt(at, measure, send.scope, send.expected, send.note, clock(), true)
      else await measures.change(at, measure, send.base, send.next, { why: send.why, zone: send.zone, ai: true })
      return { again: false }
    }
    if (asked.about !== 'tell') throw new UserError('這個連結不是要送給維護的人的。', 400)
    const { table, row, changes, note } = asked
    if (row !== undefined) return { again: await reports.add(target, cat, owner(req), table!, row, note, changes, true) === 'again' }
    await missing.add(target, cat, owner(req), table === undefined ? null : cat.table(table), note)
    return { again: false }
  })
  /** AI 直接寫入的，本人看過說對，就不再提。 */
  app.post('/api/databases/:db/ai-changes/:id/seen', accountParams, async (req) => { await load(req); await memberKeys.sawDone(owner(req), req.params.id); return {} })
  app.get('/api/databases/:db/ai-changes/:id', accountParams, async (req) => {
    const { target, cat, change, table, payload, before, made } = await proposal(req)
    if (change.state === 'done' && payload && 'undo' in payload) return previewDone(target, cat, table, payload.undo, change, made)
    if (change.state !== 'waiting' || !payload || !('items' in payload)) throw new UserError('這次的修改已經處理過了。', 409)
    const shown = { ...await preview(target, cat, table, payload.items, change, before), files: await originals.names(owner(req), [...before.flatMap((f) => f.items), ...payload.items].flatMap((i) => i.files ?? [])) }
    if (!payload.letter) return shown
    const { sources } = await memberKeys.around(owner(req), { change: change.id })
    return { ...shown, missed: unusedLines(payload.letter, sources) }
  })
  // 都用送來時的順序：skip 是本人還沒同意的，留著下次決定；edit 是他當場改的內容。
  app.post('/api/databases/:db/ai-changes/:id/accept', { schema: { ...accountParams.schema, body: { ...object({ skip: list({ type: 'integer', minimum: 0 }, 1000), edit: list(object({ row: { type: 'integer', minimum: 0 }, values }, ['row', 'values']), 1000) }), type: ['object', 'null'] } } }, async (req) => {
    const { cat, target, change, table, payload, before } = await proposal(req)
    for (const t of [table, ...before.map((f) => f.table)]) rows.checkOpen(t)
    if (!payload || !('items' in payload)) throw new UserError('這次的修改已經處理過了。', 409)
    const skip = new Set(req.body?.skip), edited = new Map(req.body?.edit?.map((e) => [e.row, e.values]))
    if ((before.length || payload.items.some((i) => i.peers)) && (skip.size || payload.items.some((item, i) => Object.keys(edited.get(i) ?? {}).some((n) => item.links?.[n] ?? item.peers?.[n])))) throw new UserError(TOGETHER, 409)
    const items = payload.items.flatMap((item, i) => (skip.has(i) ? [] : [{ ...item, values: { ...item.values, ...edited.get(i) } }]))
    const left = payload.items.filter((_, i) => skip.has(i))
    if (!items.length) throw new UserError('請至少勾一筆，或選「全部不要」。')
    await memberKeys.move(owner(req), change.id, 'waiting', 'done')
    // 先留下沒同意的再寫入；寫入之後才失敗的話，整批會放回去，再按一次就重複了。
    let rest: string | null = null
    try {
      if (left.length) rest = await memberKeys.leave(owner(req), change.id, left, payload)
      const { rows, skipped, undo, followed, proposed, automated, first } = await perform(req.params.db, req.me!, change.id, table.name, items, change.key, payload.sources, before)
      return { done: rows.length, skipped, undo, id: change.id, left: rest, ...(followed && { followed }), ...(proposed && { proposed }), ...(automated && { automated }), ...(first.length && { first }) }
    } catch (e) {
      if (rest) await memberKeys.forget(rest)
      await memberKeys.putBack(owner(req), change.id, 'waiting', payload)
      throw isPgError(e) && CONFLICTS.includes(e.code) ? await explainViolation(target, cat, table, e, String(req.headers['x-time-zone'] ?? 'UTC')).catch(() => null) ?? e : e
    }
  })
  /** AI 認錯筆時，本人換成對的那一筆；要改的內容不變，改之前的內容換成那一筆現在的。 */
  app.post('/api/databases/:db/ai-changes/:id/retarget', { schema: { ...accountParams.schema, body: object({ row: { type: 'integer', minimum: 0 }, to: name }, ['row', 'to']) } }, async (req) => {
    const { cat, target, change, table, payload } = await proposal(req)
    rows.checkOpen(table)
    const { row, to } = req.body, items = payload && 'items' in payload ? payload.items : [], item = items[row]
    if (change.state !== 'waiting' || !item || item.id === undefined) throw new UserError('這次的修改已經處理過了。', 409)
    if (items.some((x, i) => i !== row && x.id === to)) throw new UserError('這次的修改裡已經有那一筆了，請直接改那一筆的內容。', 409)
    const [now] = await rows.getRows(target, cat, table, [to])
    if (!now) throw new UserError(`「${table.name}」裡沒有這一筆，可能已經刪除。`, 404)
    const { doubt: _, ...rest } = item
    await memberKeys.revise(owner(req), change.id, items.with(row, { ...rest, id: to, expect: Object.fromEntries(Object.keys(item.values).map((n) => [n, now.values[n] ?? null])) }), payload!)
    return {}
  })
  // rows 是只不要其中幾筆；剩下的換一個編號繼續等，別的視窗才不會照舊的順序按到別筆。
  app.post('/api/databases/:db/ai-changes/:id/refuse', { schema: { ...accountParams.schema, body: { ...object({ rows: list({ type: 'integer', minimum: 0 }, 1000) }), type: ['object', 'null'] } } }, async (req) => {
    await load(req)
    const only = new Set(req.body?.rows)
    if (!only.size) {
      await memberKeys.move(owner(req), req.params.id, 'waiting', 'refused')
      return { left: null }
    }
    const { change, payload } = await proposal(req)
    if (!payload || !('items' in payload)) throw new UserError('這次的修改已經處理過了。', 409)
    if (payload.first || payload.items.some((i) => i.peers)) throw new UserError(TOGETHER, 409)
    const rest = payload.items.filter((_, i) => !only.has(i))
    await memberKeys.move(owner(req), change.id, 'waiting', 'refused')
    try {
      return { left: rest.length ? await memberKeys.leave(owner(req), change.id, rest, payload) : null }
    } catch (e) {
      await memberKeys.putBack(owner(req), change.id, 'waiting', payload)
      throw e
    }
  })
  // rows 是只改回其中幾筆，寫的是那幾筆的編號。
  app.post('/api/databases/:db/ai-changes/:id/undo', { schema: { ...accountParams.schema, body: { ...object({ rows: list(name, 1000) }), type: ['object', 'null'] } } }, async (req) => {
    const { target, cat, access, change, table, payload, made } = await proposal(req)
    rows.checkOpen(table)
    if (!payload || !('undo' in payload)) throw new UserError('這次的修改不能一次復原。', 409)
    if (made.length && req.body?.rows?.length) throw new UserError(TOGETHER, 409)
    const only = new Set(req.body?.rows), all = payload.undo, part = (keep: boolean): Change => ({ ...all, update: all.update?.filter((u) => only.has(u.id) === keep), remove: all.remove?.filter((r) => only.has(r) === keep) })
    const undo = only.size ? part(true) : all, rest = only.size ? part(false) : {}, left = (rest.update?.length ?? 0) + (rest.remove?.length ?? 0)
    await memberKeys.move(owner(req), change.id, 'done', 'undone')
    try {
      await checkRemoval(req, target, access, table, undo.remove ?? [])
      // 同一個名稱後來可能換成了圖片欄位。
      await checkRefs({ settings: pool, db: target, cat, history, database: req.params.db, user: req.me!.id }, undo, table.name)
      const log: Entry[] = []
      const { skipped } = await applyChange(target, trash, history, cat, table, undo, owner(req), log, (tx, at, entries) => guard(req, tx, cat, at, entries))
      await originals.unlink(owner(req), change.id, only.size ? [...only] : null).catch((e: unknown) => console.error(e))
      // 已經改回去了，只差其他幾筆不能再從這裡改回，所以不當作失敗。
      if (left) await memberKeys.putBack(owner(req), change.id, 'done', { ...payload, undo: rest }, left).catch((e: unknown) => console.error(e))
      // 後來又有別的資料連到的，留著；先改回連過來的，所以從後面往前。
      let kept = 0
      for (const f of made.toReversed()) {
        const used = await rows.linkedRows(target, cat, f.table, f.ids), ids = f.ids.filter((id) => !used.has(id))
        kept += used.size
        if (!ids.length) continue
        try {
          await checkRemoval(req, target, access, f.table, ids)
          await applyChange(target, trash, history, cat, f.table, { remove: ids }, owner(req), [], (tx, at, entries) => guard(req, tx, cat, at, entries))
        } catch (e) { if (!(e instanceof UserError)) throw e; kept += ids.length }
      }
      return { skipped: skipped + kept, ...await follow(req, cat, table, log, undo.same) }
    } catch (e) {
      await memberKeys.putBack(owner(req), change.id, 'done', payload)
      throw e
    }
  })
}
