import type { PasteRequest } from '../../shared/row/api.ts'
export type { PasteRequest }
import type pg from 'pg'
import { unescapeFormula } from '../../shared/import/csv.ts'
import { groupBy } from '../../shared/table/spread.ts'
import { isBorrowed, splitMulti, type CellValue, type Change, type ChangeResult, type PasteResult, type Row, type Table } from '../../shared/types.ts'
import type { Catalog } from '../table/catalog.ts'
import { transaction } from '../db.ts'
import { assignNumbers } from '../table/serial.ts'
import { explainPgError, NEEDS_YES, UserError } from '../errors.ts'
import { addNewNames, convert, findNewNames } from '../import/import.ts'
import { quote } from '../db.ts'
import { checkOpen, getRows, holdAdd, holdEdit, holdsAdd, insertRows, linkedToAny, writeRows } from './rows.ts'
import type { Entry, RowHistory } from './history.ts'
import type { Along, Fell, Moved, Owner, Restored, Trash } from './trash.ts'
import { linksMoved } from './merge.ts'
import type { Agreed } from './deep.ts'

const pick = (row: Pick<Row, 'values'>, names: string[]) => Object.fromEntries(names.map((n) => [n, row.values[n] ?? null]))

interface Updated { rows: Row[]; undo: NonNullable<Change['update']>; skipped: number }

/** 讀取與寫入都是整批的，幾千筆才不會讓別人等太久。 */
export async function updateRows(tx: pg.PoolClient, cat: Catalog, table: Table, items: NonNullable<Change['update']>, log: Entry[]): Promise<Updated> {
  // 同一筆出現好幾次時，後面的要看到前面改過的內容。
  if (new Set(items.map((i) => i.id)).size !== items.length) {
    const all: Updated = { rows: [], undo: [], skipped: 0 }
    for (const item of items) {
      const one = await updateRows(tx, cat, table, [item], log)
      all.rows.push(...one.rows)
      all.undo.push(...one.undo)
      all.skipped += one.skipped
    }
    return all
  }
  if (!items.length) return { rows: [], undo: [], skipped: 0 }
  checkOpen(table)
  const read = async (ids: string[], lock: boolean) => {
    const found = new Map((await getRows(tx, cat, table, ids, lock)).map((r) => [r.id!, r]))
    const gone = ids.filter((id) => !found.has(id)).length
    if (gone) throw new UserError(ids.length === 1 ? '這筆資料已經不存在。' : `這 ${ids.length} 筆裡有 ${gone} 筆已經不存在，可能剛被別人刪掉，所以全部都沒有改。請重新整理後再試一次。`, 404)
    return ids.map((id) => found.get(id)!)
  }
  // 要負責人同意的欄位先收下來，其他的照常寫入。整批都要等同意時沒有要寫的，不必鎖住。
  const gated = new Set(table.gate?.holds ? table.gate.fields : [])
  const before = await read(items.map((i) => i.id), items.some((i) => Object.keys(i.values).some((n) => !gated.has(n))))
  const all = items.flatMap((item, i) => (Object.entries(item.expect ?? {}).some(([n, v]) => before[i]!.values[n] !== v) ? [] : [{ ...item, before: before[i]! }]))
  const wanted: typeof all = []
  for (const item of all) {
    const held = Object.keys(item.values).filter((n) => gated.has(n)), now = (n: string) => item.before.values[n] ?? null
    const [same, differ] = [held.filter((n) => now(n) === (item.values[n] ?? null)), held.filter((n) => now(n) !== (item.values[n] ?? null))]
    if (differ.length || (same.length && cat.held)) await holdEdit(tx, cat, table, item.id, pick(item, differ), pick(item.before, differ), same)
    wanted.push(held.length ? { ...item, values: Object.fromEntries(Object.entries(item.values).filter(([n]) => !gated.has(n))) } : item)
  }
  const ids = await writeRows(tx, cat, table, wanted)
  const rows = await read(ids, false)
  const undo = wanted.map(({ values, before }, i) => {
    const names = Object.keys(values)
    return { id: ids[i]!, values: pick(before, names), expect: pick(rows[i]!, names) }
  }).filter((_, i) => !gated.size || Object.keys(wanted[i]!.values).length)
  log.push(...wanted.flatMap(({ id, before, values }, i) => (gated.size && !Object.keys(values).length ? [] : [{ id: ids[i]!, was: id, action: 'update' as const, before, after: rows[i]! }])))
  return { rows, undo, skipped: items.length - wanted.length }
}

/** 讀出來留在紀錄裡的只要這張表自己的內容，不必算統計與帶出來的。 */
const ownOf = (table: Table): Table => ({ ...table, masked: undefined, fields: table.fields.filter((f) => !isBorrowed(f) || f.cell) })

/**
 * 刪除或救回資料時，連到它的欄位會跟著變空白或接回來。這些不是有人改的，但要記下來，才回得到某一天的樣子。
 * 在刪除之前、救回之後呼叫，兩個時候連結都還在。
 */
async function loosen(tx: pg.PoolClient, cat: Catalog, table: Table, ids: string[], how: 'remove' | 'restore', /** 別張表一起刪除或救回的，整筆都記了，不必再記連結。 */ along: ReadonlyMap<string, ReadonlySet<string>> = new Map()) {
  const found: { table: Table; log: Entry[] }[] = [], gone = new Set(ids)
  for (const { table: source, field } of ids.length ? cat.incomingLinks(table.name) : []) {
    if (!source.primaryKey || field.lookup) continue
    const { rows } = await tx.query<{ id: string }>(field.via
      ? `select distinct j.${quote(field.via.from)}::text as id from ${cat.ref(field.via.table)} j where j.${quote(field.via.to)}::text = any($1)`
      : `select s.${quote(source.primaryKey)}::text as id from ${cat.ref(source)} s where s.${quote(field.name)}::text = any($1)`, [ids])
    const own = await getRows(tx, cat, ownOf(source), rows.map((r) => r.id).filter((id) => (source !== table || !gone.has(id)) && !along.get(source.name)?.has(id)))
    found.push({ table: source, log: own.map((linked) => {
      const v = linked.values[field.name] ?? null
      const apart = { ...linked, values: { ...linked.values, [field.name]: field.via ? splitMulti(v).filter((id) => !gone.has(id)).join('\n') || null : null } }
      return { id: linked.id!, action: 'link' as const, ...(how === 'remove' ? { before: linked, after: apart } : { before: apart, after: linked }) }
    }) })
  }
  return found
}

/** 一起刪的這幾筆，現在要真的還連著要刪的資料；看過之後才改連到別筆的，不能跟著不見。 */
async function checkAttached(tx: pg.PoolClient, cat: Catalog, table: Table, ids: string[], source: Table, along: string[]) {
  const links = cat.incomingLinks(table.name).filter((l) => l.table === source && !l.field.lookup)
  const { rows } = links.length ? await tx.query(`select l.${quote(source.primaryKey!)} from ${cat.ref(source)} l
    where l.${quote(source.primaryKey!)}::text = any($1) and (${links.map((l) => linkedToAny(cat, source, l.field, 'l', '$2')).join(' or ')}) for update of l`, [along, ids]) : { rows: [] }
  if (rows.length !== along.length) throw new UserError(`有幾筆「${source.name}」剛被別人改過或刪掉，所以都沒有刪。請再看一次要刪哪些。`, 409)
}

export const CHANGED = '這幾筆剛被別人改過，還沒有合併。請再看一次要留哪個。'

/** 整批在一個交易裡完成，任何一筆失敗就全部不改。 */
export async function applyChange(target: pg.Pool, trash: Trash, history: RowHistory, cat: Catalog, table: Table, change: Change & { /** 救回時跟著救回的；哪一筆救不回來就留在原地，不擋其他的。 */ along?: Along[] }, owner: Owner, log: Entry[], /** 提交之前檢查改名會不會動到權限。 */ guard: (tx: pg.PoolClient, table: Table, log: Entry[]) => Promise<void>, /** 一起改到的其他表格。 */ elsewhere: { table: Table; log: Entry[] }[] = [], /** 紀錄上寫是經過誰同意的。 */ via: string | null = null, /** 要鎖住、讀過現在的內容才知道怎麼改的，在同一個交易裡補進 change。 */ plan?: (tx: pg.PoolClient) => Promise<void>, /** 透過群組進來的人同意的：用管理者的連線換成他的帳號寫入。 */ agreed: Agreed | null = null): Promise<ChangeResult> {
  for (const at of [table, ...[...change.others ?? [], ...change.also ?? []].map((o) => cat.table(o.table))]) checkOpen(at, at !== table)
  // 好幾步合在一起的（合併、搬走連結、救回、編號），少做一步就對不起來，所以不能只等其中幾步的同意。
  if (change.others?.length || change.also?.length || change.along?.length || change.number?.length || (change.remove?.length && change.update?.length)) cat.held = null
  if (change.restore?.length && table.gate?.holds && (table.gate.add || table.gate.del)) throw new UserError(NEEDS_YES, 409)
  if (!table.primaryKey) throw new UserError(`「${table.name}」沒有單一欄位的主鍵，只能檢視。`, 409)
  /** 別張表一起刪除或救回的。 */
  const also = (change.also ?? []).map((a) => {
    const at = cat.table(a.table), remove = [...new Set(a.remove)]
    if (at === table || (remove.length && a.restore?.length)) throw new UserError('一起刪除的資料對不起來。')
    if (a.restore?.length && at.gate?.holds && (at.gate.add || at.gate.del)) throw new UserError(NEEDS_YES, 409)
    if (remove.length && at.gate?.holds && at.gate.del) throw new UserError(NEEDS_YES, 409)
    if (remove.length && !at.can.delete) throw new UserError(`你不能刪除「${at.name}」的資料。`, 403)
    // 救不回來的不能順便刪；也包含還有他看不到的資料連著的。
    if (remove.length && !(at.restorable && table.restorable)) throw new UserError(`「${at.name}」的這幾筆刪除後救不回來，所以不能一起刪。`, 409)
    return { table: at, remove, restore: a.restore ?? [], kept: [] as string[], at: undefined as string | undefined }
  })
  if (new Set(also.map((a) => a.table)).size !== also.length) throw new UserError('一起刪除的資料對不起來。')
  if (also.some((a) => a.remove.length) && !change.remove?.length) throw new UserError('一起刪除的資料對不起來。')
  let kept: string[] | null = []
  let logged: string[] = []
  /** 這幾筆刪除的時間。 */
  let deletedAt: string | undefined
  let result: ChangeResult
  // 有他看不到的資料連著時，交易用管理者的連線開，平常換成他；備份與放回的那幾步才換回來。
  const hands = change.remove?.length || change.restore?.length || also.length || change.along?.length
    ? await trash.handsFor(target, cat, [...(change.remove?.length ? [table] : []), ...also.filter((a) => a.remove.length).map((a) => a.table)], [...change.restore ?? [], ...also.flatMap((a) => a.restore), ...(change.along ?? []).map((a) => a.trash)], owner) : null
  /** 連帶動到的紀錄：有他看不到的就用管理者看到的結構來記，讀的時候仍然照讀的人的權限。 */
  const noted = async (tx: pg.PoolClient, run: (at: Catalog) => Promise<string[]>) => { logged.push(...hands ? await hands.lend(tx, () => run(hands.cat)) : await run(cat)) }
  /** 跟著刪掉的，沒有刪成時要接回來。 */
  const fallen: { table: Table; ids: string[]; at: string }[] = []
  /** 跟著救回的那幾筆。 */
  const came: Along[] = [], left: NonNullable<ChangeResult['left']> = []
  try {
    result = await transaction(hands?.pool ?? agreed?.pool ?? target, async (tx) => {
      await (agreed ?? hands)?.begin(tx)
      await plan?.(tx)
      let remove = [...new Set(change.remove)]
      if (remove.length && table.gate?.holds && table.gate.del) {
        if (!cat.held) throw new UserError(NEEDS_YES, 409)
        if (!table.can.delete) throw new UserError(`你不能刪除「${table.name}」的資料。`, 403)
        const found = await getRows(tx, cat, ownOf(table), remove)
        cat.held.push(...found.map((r) => ({ table, action: 'del' as const, row: r.id!, values: {}, expect: {} })))
        remove = []
      }
      const others: NonNullable<Change['others']> = []
      const carry = async () => {
        for (const o of change.others ?? []) {
          const at = cat.table(o.table), entries: Entry[] = []
          const done = await updateRows(tx, cat, at, o.update, entries)
          // 少改一筆就會留下連到已經刪掉的資料，所以全部不做。
          if (done.skipped) throw new UserError(`有幾筆「${o.table}」剛被別人改過，所以都沒有動。請再試一次。`, 409)
          await guard(tx, at, entries)
          elsewhere.push({ table: at, log: entries })
          others.unshift({ table: o.table, update: done.undo })
          logged.push(...await history.save(tx, cat, at, entries, owner, via))
        }
      }
      // 又刪又改時（合併），先把連過來的搬走、刪掉多的，留下的才能接手不能重複的內容；復原時順序相反。
      const merging = remove.length > 0 && !!change.update?.length
      let gone = new Map<string, Row>()
      /** 改連結，或改回來：他看不到的由系統改，只記在修改紀錄。後來又改過或刪掉的不動。 */
      const relink = async (links: NonNullable<Change['others']>) => {
        const back: NonNullable<Change['others']> = []
        await noted(tx, async (c) => {
          const saved: string[] = []
          for (const l of links) {
            const at = c.tables.find((t) => t.name === l.table)
            if (!at?.primaryKey) continue
            const here = new Set((await getRows(tx, c, at, l.update.map((u) => u.id))).map((r) => r.id)), entries: Entry[] = []
            const done = await updateRows(tx, c, at, l.update.filter((u) => here.has(u.id) && Object.keys(u.values).every((n) => at.fields.some((f) => f.name === n && !f.readonly))), entries)
            back.unshift({ table: l.table, update: done.undo })
            saved.push(...await history.save(tx, c, at, entries, owner, via))
          }
          return saved
        })
        return back
      }
      let moved: Moved | undefined
      /** 看得到的已經搬走，還連著的就是他看不到的。 */
      const carryUnseen = async (into: string) => {
        if (!hands) return
        if (remove.includes(into) || !table.can.update || !(await getRows(tx, cat, table, [into])).length) throw new UserError(CHANGED, 409)
        const links = await hands.lend(tx, () => linksMoved(tx, hands.cat, hands.cat.table(table.name), into, new Set(remove)))
        moved = { into, links: await relink(links) }
      }
      const drop = async () => {
        if (!remove.length) return
        gone = new Map((await getRows(tx, cat, ownOf(table), remove)).map((r) => [r.id!, r]))
        const along = new Map([[table.name, new Set(remove)], ...also.map((a) => [a.table.name, new Set(a.remove)] as const)])
        const loose: { table: Table; log: Entry[] }[] = []
        const loosening = async (at: Table, ids: string[]) => { const look = (c: Catalog) => loosen(tx, c, c.table(at.name), ids, 'remove', along); loose.push(...hands ? await hands.lend(tx, () => look(hands.cat)) : await look(cat)) }
        /** 跟著刪掉的整筆記下來，不算變空白。 */
        const fell = async (found: Fell, trashed: string[]) => {
          const at = await trash.timeOf(trashed[0]!)
          await noted(tx, async (c) => {
            const ids: string[] = []
            for (const [name, gone] of found) {
              const t = c.tables.find((x) => x.name === name)
              if (!t?.primaryKey) continue
              const set = new Set(gone), rows = await getRows(tx, c, ownOf(t), gone)
              for (const l of loose) if (l.table.name === name) l.log = l.log.filter((e) => !set.has(e.id))
              fallen.push({ table: t, ids: gone, at })
              ids.push(...await history.save(tx, c, t, rows.map((r) => ({ id: r.id!, action: 'delete' as const, before: r, deletedAt: at })), owner, via))
            }
            return ids
          })
        }
        await loosening(table, remove)
        for (const a of also) if (a.remove.length) await checkAttached(tx, cat, table, remove, a.table, a.remove)
        const attached: Entry[][] = []
        for (const a of also) {
          const was = new Map((await getRows(tx, cat, ownOf(a.table), a.remove)).map((r) => [r.id!, r]))
          attached.push(a.remove.map((id) => ({ id, action: 'delete' as const, before: was.get(id) })))
        }
        kept = await trash.remove(tx, cat, table, remove, owner, async () => {
          for (const [i, a] of also.entries()) {
            if (!a.remove.length) continue
            await loosening(a.table, a.remove)
            a.kept = await trash.remove(tx, cat, a.table, a.remove, owner, undefined, { hands, fell }) ?? []
            a.at = await trash.timeOf(a.kept[0]!)
            const entries = attached[i]!.map((e) => ({ ...e, deletedAt: a.at }))
            elsewhere.push({ table: a.table, log: entries })
            logged.push(...await history.save(tx, cat, a.table, entries, owner, via))
          }
        }, { hands, forever: change.forever, fell, moved })
        // 不能復原的也記時間，沒有刪成時才接得回來。
        deletedAt = kept?.length ? await trash.timeOf(kept[0]!) : new Date().toISOString()
        await noted(tx, async (c) => { const ids: string[] = []; for (const l of loose) ids.push(...await history.save(tx, c, l.table, l.log, owner, via)); return ids })
      }
      if (merging) { await carry(); if (change.into) await carryUnseen(change.into); await drop() }
      // 每個部門各編各的時，各自接著自己的最後一號。
      for (const n of change.number ?? []) await assignNumbers(tx, cat, table, n, change.update?.map((u) => u.values).filter((v) => { const code = String(v[n.field] ?? ''); return code.startsWith(n.prefix) && /^\d+$/.test(code.slice(n.prefix.length)) }) ?? [])
      const { rows, undo, skipped } = await updateRows(tx, cat, table, change.update ?? [], log)
      if (merging && skipped) throw new UserError(CHANGED, 409)
      /** 連帶回來的與放不回去的筆數。 */
      const followed: Restored['back'] = []
      let lost = 0, into = change.into
      const was = new Map<Table, Restored['was']>()
      const bring = async (at: Table, ids: string[]) => { const done = await trash.restore(tx, cat, at, ids, owner, hands); followed.push(...done.back); lost += done.lost; if (done.moved) { into = done.moved.into; await relink(done.moved.links) } was.set(at, [...was.get(at) ?? [], ...done.was]); return done.rows }
      const restored = change.restore?.length ? await bring(table, change.restore) : []
      // 先有被連的，連過來的才接得回去。
      const back: { table: Table; rows: { id: string; deletedAt: string }[] }[] = []
      for (const a of also) if (a.restore.length) back.push({ table: a.table, rows: await bring(a.table, a.restore) })
      /** 試著救回，救不回來就當作沒試過，回傳原因。 */
      const attempt = async (at: Table, some: Along[]) => {
        await tx.query('savepoint along')
        try {
          const done = await bring(at, some.map((a) => a.trash))
          await tx.query('release savepoint along')
          came.push(...some)
          const mine = at === table ? restored : back.find((b) => b.table === at)?.rows
          if (mine) mine.push(...done); else back.push({ table: at, rows: done })
          return null
        } catch (e) {
          const why = e instanceof UserError ? e : explainPgError(e)
          if (!why) throw e
          await tx.query('rollback to savepoint along')
          return why.message
        }
      }
      for (const [at, some] of groupBy(change.along ?? [], (a) => a.table)) {
        const stop = (a: Along, why: string) => left.push({ table: at.name, label: a.label, why })
        if (at.gate?.holds && (at.gate.add || at.gate.del)) { for (const a of some) stop(a, '這張表的新增或刪除要先經過同意。'); continue }
        const why = await attempt(at, some)
        if (why && some.length === 1) stop(some[0]!, why)
        else if (why) for (const a of some) { const one = await attempt(at, [a]); if (one) stop(a, one) }
      }
      rows.push(...await getRows(tx, cat, table, restored.map((r) => r.id)))
      let added: string[] = []
      if (change.insert?.length) {
        if (holdsAdd(table)) for (const values of change.insert) await holdAdd(tx, cat, table, values)
        else added = await insertRows(tx, cat, table, change.insert)
        rows.push(...await getRows(tx, cat, table, added))
        log.push(...added.map((id) => ({ id, action: 'insert' as const })))
      }
      await guard(tx, table, log)
      if (!merging) { await carry(); await drop() }
      log.push(...restored.map((r) => ({ ...r, action: 'restore' as const })), ...remove.map((id) => ({ id, action: 'delete' as const, before: gone.get(id), deletedAt })))
      const returned = new Map([[table.name, new Set(restored.map((r) => r.id))], ...back.map((b) => [b.table.name, new Set(b.rows.map((r) => r.id))] as const)])
      for (const f of followed) returned.set(f.table, new Set([...returned.get(f.table) ?? [], ...f.rows.map((r) => r.id)]))
      const rejoined = (at: Table, ids: string[]) => noted(tx, async (c) => {
        const saved: string[] = []
        for (const l of await loosen(tx, c, c.table(at.name), ids, 'restore', returned)) saved.push(...await history.save(tx, c, l.table, l.log, owner, via))
        return saved
      })
      if (followed.length) await noted(tx, async (c) => {
        const saved: string[] = []
        for (const f of followed) { const t = c.tables.find((x) => x.name === f.table); if (t?.primaryKey) saved.push(...await history.save(tx, c, t, f.rows.map((r) => ({ ...r, action: 'restore' as const })), owner, via)) }
        return saved
      })
      for (const b of back) {
        const entries = b.rows.map((r) => ({ ...r, action: 'restore' as const }))
        elsewhere.push({ table: b.table, log: entries })
        logged.push(...await history.save(tx, cat, b.table, entries, owner, via))
        await rejoined(b.table, b.rows.map((r) => r.id))
      }
      await rejoined(table, restored.map((r) => r.id))
      logged.push(...await history.save(tx, cat, table, log, owner, via))
      const together = [...also.map((a) => ({ table: a.table.name, ...(a.kept.length ? { restore: a.kept } : { remove: back.find((b) => b.table === a.table)?.rows.map((r) => r.id) ?? [] }) })),
        ...back.filter((b) => !also.some((a) => a.table === b.table)).map((b) => ({ table: b.table.name, remove: b.rows.map((r) => r.id) }))]
      for (const [at, rows] of was) {
        const fields = await trash.differs(tx, cat, at, rows)
        if (fields.length) left.push({ why: `「${at.name}」救回來了，但${fields.map((f) => `「${f}」`).join('')}和刪除前不一樣：連到的資料已經不在，或資料庫裡的其他程式改了它。` })
      }
      if (lost) left.push({ why: hands ? '連著的資料裡，有些一定要連的對象已經不在了，所以沒有一起回來。' : `跟著刪掉的有 ${lost.toLocaleString()} 筆，一定要連的對象已經不在了，所以沒有一起回來。` })
      return { rows, skipped, ...(came.length && { along: came.map((a) => ({ table: a.table.name, label: a.label })) }), ...(left.length && { left }), undo: kept && { update: undo, remove: [...restored.map((r) => r.id), ...added], restore: kept, ...(into && { into }), ...(others.length && { others }), ...(together.length && { also: together }), ...(change.same && { same: change.same }) } }
    })
  } catch (e) {
    if (kept?.length) await trash.forget(kept, owner)
    for (const a of also) if (a.kept.length) await trash.forget(a.kept, owner)
    await history.forget(logged)
    for (const f of fallen) await history.undelete(hands?.pool ?? target, hands?.cat ?? cat, f.table, owner, f.ids, f.at)
    for (const a of also) if (a.at) await history.undelete(target, cat, a.table, owner, a.remove, a.at)
    if (deletedAt) await history.undelete(target, cat, table, owner, [...new Set(change.remove)], deletedAt)
    throw e
  }
  if (change.restore?.length) await trash.forget(change.restore, owner)
  for (const a of also) if (a.restore.length) await trash.forget(a.restore, owner)
  if (came.length) await trash.forget(came.map((a) => a.trash), owner)
  return result
}

/** 貼上試算表的內容。不符合欄位類型的格子保留原樣，並回報給使用者。 */
export async function paste(tx: pg.PoolClient, cat: Catalog, table: Table, { fields: names, ids, rows, expect, addNames }: PasteRequest, log: Entry[]): Promise<PasteResult> {
  if (new Set(names).size !== names.length || rows.some((r) => r.length !== names.length)) throw new UserError('貼上的內容和欄位對不起來。')
  if (expect && expect.length !== ids.length) throw new UserError('貼上的內容和資料對不起來。')
  const samples: PasteResult['samples'] = []
  let rejected = 0
  const linked = addNames ? await addNewNames(tx, cat, names.map((n) => cat.field(table, n)), names.map((_, c) => rows.map((r) => unescapeFormula(r[c]!)))) : []
  const lacking = addNames ? null : await findNewNames(tx, cat, names.map((n) => cat.field(table, n)), names.map((_, c) => rows.map((r) => unescapeFormula(r[c]!))))
  const newNames = lacking?.list.map(({ all: _, ...n }) => n) ?? []
  const missing = lacking?.fresh.flatMap((cells, c) => [...cells].map((row) => ({ row, field: names[c]! }))) ?? []
  const values: Record<string, CellValue>[] = rows.map(() => ({}))
  for (const [c, name] of names.entries()) {
    const f = cat.field(table, name)
    const cells = rows.map((r) => unescapeFormula(r[c]!))
    for (const [i, v] of (await convert(tx, cat, f, cells)).entries()) {
      if (expect && v === null) continue
      if (v !== undefined) values[i]![name] = f.kind === 'checkbox' ? v === 'true' : v
      else {
        rejected++
        // 加了名稱就能用的另外說明。
        if (samples.length < 3 && !lacking?.fresh[c]!.has(i)) samples.push({ field: name, value: cells[i]!.slice(0, 40) })
      }
    }
  }
  const updated = await updateRows(tx, cat, table, ids.slice(0, rows.length).map((id, i) => ({ id, values: values[i]!, expect: expect?.[i] })), log)
  const placed: (string | null)[] = ids.slice(0, rows.length)
  if (!expect) updated.rows.forEach((r, i) => { placed[i] = r.id })
  const rest = values.slice(ids.length).map((v) => (Object.values(v).some((x) => x !== null && x !== false) ? v : null))
  if (holdsAdd(table)) for (const [i, v] of rest.entries()) if (v) { await holdAdd(tx, cat, table, v); rest[i] = null }
  const added = await getRows(tx, cat, table, await insertRows(tx, cat, table, rest.filter((v) => v !== null)))
  let at = 0
  placed.push(...rest.map((v) => (v ? added[at++]!.id : null)))
  log.push(...added.map((r) => ({ id: r.id!, action: 'insert' as const })))
  return { rows: [...updated.rows, ...added], undo: { update: updated.undo, remove: added.map((r) => r.id!) }, skipped: updated.skipped, linked, newNames, missing, ids: placed, rejected, samples }
}
