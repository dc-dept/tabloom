// AI 要改的內容：先列出來，本人確認之後才寫入。
import type { AiNews, Change, Me } from '../../shared/types.ts'
import { preview, previewDone, unusedLines, tableNames, writeItems, type Item } from './assistant.ts'
import { applyChange } from '../row/changes.ts'
import { isPgError, UserError } from '../errors.ts'
import type { Entry } from '../row/history.ts'
import * as rows from '../row/rows.ts'
import { explainViolation } from '../table/rules.ts'
import { checkRefs } from '../access/seen.ts'
import { tableOid } from '../row/trash.ts'
import { object, accountParams, list, values, name } from '../formats.ts'
import type { Context } from '../editing.ts'

export const changeRoutes = ({ pool, platform, memberKeys, app, databases, CONFLICTS, history, trash, writeLogged, load, owner, checkRemoval, guard, follow, originals }: Context) => {
  /** 記下每一筆是從哪份原檔來的、抄的是哪一句；等負責人同意的還沒有那一筆，所以不記。 */
  const keepSource = async (who: { database: string; user: string }, oid: number, change: string, items: Item[], { undo }: { undo: Change }) => {
    const edited = new Set(undo.update?.map((u) => u.id)), added = items.filter((i) => i.id === undefined), made = undo.remove ?? []
    // 依據是從第一份抄的；後面的是放進格子裡的圖片與附件（filing.ts 的 place）。
    const by = new Map<string, { id: string; quote?: string }[]>()
    for (const item of items) {
      const row = item.id === undefined ? made.length === added.length ? made[added.indexOf(item)] : undefined : edited.has(item.id) ? item.id : undefined
      if (row !== undefined) for (const [i, f] of (item.files ?? []).entries()) by.set(f, [...by.get(f) ?? [], { id: row, ...(!i && item.source && { quote: item.source }) }])
    }
    for (const [file, rows] of by) await originals.link(who, (await originals.mine(who, file)).id, oid, rows, change)
  }

  /** 本人同意後，寫入一次 AI 送來的內容，並留下怎麼復原。 */
  const perform = async (db: string, me: Me, id: string, table: string, items: Item[], via: string, sources?: string[]) => {
    let t: number | null = null
    const done = await writeLogged({ params: { db, table }, me }, async (tx, cat, at, log) => { cat.held = []; t = await tableOid(tx, cat, at.name); return writeItems(tx, cat, at, items, log) }, via)
    // 已經寫入了，只差不能一次復原，所以不當作失敗。
    await keepSource({ database: db, user: me.id }, t!, id, items, done).catch((e: unknown) => console.error(e))
    await memberKeys.saveUndo(id, { database: db, user: me.id }, done.undo, sources, done.rows.length).catch((e: unknown) => console.error(e))
    return done
  }

  /** 只看得到、也只能處理自己的金鑰送來的。 */
  const proposal = async (req: { params: unknown; me: Me | null }) => {
    const { target, cat, access } = await load(req)
    const { payload, ...change } = await memberKeys.one(owner(req), (req.params as { id: string }).id, await tableNames(target, cat))
    if (change.table === null) throw new UserError('這張表已經刪除，或你看不到它了。', 404)
    return { target, cat, access, change, table: cat.table(change.table), payload }
  }
  app.get('/api/databases/:db/ai-changes', { schema: { querystring: object({ after: { type: 'string', pattern: '^\\d{1,18}$' } }) } }, async (req): Promise<AiNews> => {
    await databases.connect(req.params.db, req.me!.id)
    const { active, used, waiting, latest, advised } = await memberKeys.pulse(owner(req), !!platform?.sameAccess)
    const after = BigInt(req.query.after ?? latest)
    // 每個畫面都會定時來問，大多是沒有，就不必讀整個結構。
    if (!waiting && BigInt(latest) <= after) return { active, used, latest, advised, waiting: [], fresh: [] }
    const { target, cat } = await load(req)
    const all = (await memberKeys.changes(owner(req), await tableNames(target, cat))).map(({ payload: _, ...c }) => c).filter((c) => c.table)
    return { active, used, latest, advised, waiting: all.filter((c) => c.state === 'waiting'), fresh: all.filter((c) => c.state === 'done' && !c.confirmed && BigInt(c.id) > after && BigInt(c.id) <= BigInt(latest)) }
  })
  app.get('/api/databases/:db/ai-changes/:id', accountParams, async (req) => {
    const { target, cat, change, table, payload } = await proposal(req)
    if (change.state === 'done' && payload && 'undo' in payload) return previewDone(target, cat, table, payload.undo, change)
    if (change.state !== 'waiting' || !payload || !('items' in payload)) throw new UserError('這次的修改已經處理過了。', 409)
    const shown = { ...await preview(target, cat, table, payload.items, change), files: await originals.names(owner(req), payload.items.flatMap((i) => i.files ?? [])) }
    if (!payload.letter) return shown
    const { sources } = await memberKeys.around(owner(req), { change: change.id })
    return { ...shown, missed: unusedLines(payload.letter, sources) }
  })
  // 都用送來時的順序：skip 是本人還沒同意的，留著下次決定；edit 是他當場改的內容。
  app.post('/api/databases/:db/ai-changes/:id/accept', { schema: { ...accountParams.schema, body: { ...object({ skip: list({ type: 'integer', minimum: 0 }, 1000), edit: list(object({ row: { type: 'integer', minimum: 0 }, values }, ['row', 'values']), 1000) }), type: ['object', 'null'] } } }, async (req) => {
    const { cat, target, change, table, payload } = await proposal(req)
    rows.checkOpen(table)
    if (!payload || !('items' in payload)) throw new UserError('這次的修改已經處理過了。', 409)
    const skip = new Set(req.body?.skip), edited = new Map(req.body?.edit?.map((e) => [e.row, e.values]))
    const items = payload.items.flatMap((item, i) => (skip.has(i) ? [] : [{ ...item, values: { ...item.values, ...edited.get(i) } }]))
    const left = payload.items.filter((_, i) => skip.has(i))
    if (!items.length) throw new UserError('請至少勾一筆，或選「全部不要」。')
    await memberKeys.move(owner(req), change.id, 'waiting', 'done')
    // 先留下沒同意的再寫入；寫入之後才失敗的話，整批會放回去，再按一次就重複了。
    let rest: string | null = null
    try {
      if (left.length) rest = await memberKeys.leave(owner(req), change.id, left, payload)
      const { rows, skipped, undo, followed, proposed, automated } = await perform(req.params.db, req.me!, change.id, table.name, items, change.key, payload.sources)
      return { done: rows.length, skipped, undo, id: change.id, left: rest, ...(followed && { followed }), ...(proposed && { proposed }), ...(automated && { automated }) }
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
    const { target, cat, access, change, table, payload } = await proposal(req)
    rows.checkOpen(table)
    if (!payload || !('undo' in payload)) throw new UserError('這次的修改不能一次復原。', 409)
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
      return { skipped, ...await follow(req, cat, table, log, undo.same) }
    } catch (e) {
      await memberKeys.putBack(owner(req), change.id, 'done', payload)
      throw e
    }
  })
}
