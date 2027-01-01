import type { Change, Me, Table } from '../../shared/types.ts'
import type { Context } from '../editing.ts'
import { NEEDS_YES, UserError } from '../errors.ts'
import type { Entry } from '../row/history.ts'
import { holdsAdd } from '../row/rows.ts'
import { tableOid } from '../row/trash.ts'
import { writeFirst, writeItems, type Item } from './assistant.ts'

/** 寫入一次 AI 送來的內容，並留下怎麼復原；本人按了「對」，或他讓這個 AI 直接寫入時用。first 是要先新增的，和其他的一起成功或一起不寫。 */
export const writer = ({ writeLogged, memberKeys, history, originals }: Context) => {
  /** 記下每一筆是從哪份原檔來的、抄的是哪一句；等負責人同意的還沒有那一筆，所以不記。 */
  const keepSource = async (who: { database: string; user: string }, oid: number, change: string, items: Item[], undo: Change) => {
    const edited = new Set(undo.update?.map((u) => u.id)), added = items.filter((i) => i.id === undefined), made = undo.remove ?? []
    // 依據是從第一份抄的；後面的是放進格子裡的圖片與附件（filing.ts 的 place）。
    const by = new Map<string, { id: string; quote?: string }[]>()
    for (const item of items) {
      const row = item.id === undefined ? made.length === added.length ? made[added.indexOf(item)] : undefined : edited.has(item.id) ? item.id : undefined
      if (row !== undefined) for (const [i, f] of (item.files ?? []).entries()) by.set(f, [...by.get(f) ?? [], { id: row, ...(!i && item.source && { quote: item.source }) }])
    }
    for (const [file, rows] of by) await originals.link(who, (await originals.mine(who, file)).id, oid, rows, change)
  }
  return async (db: string, me: Me, id: string, table: string, items: Item[], via: string, sources?: string[], first: { oid: string; table: Table; items: Item[] }[] = []) => {
    let made: string[][] = [], oid = 0
    const done = await writeLogged({ params: { db, table }, me }, async (tx, cat, t, log) => {
      // 少了哪一張都對不起來，所以不能只等其中一張的同意。
      cat.held = first.length || items.some((i) => i.peers) ? null : []
      oid = await tableOid(tx, cat, t.name)
      const at = first.map((f) => ({ ...f, table: cat.table(f.table.name) }))
      if (at.some((f) => holdsAdd(f.table))) throw new UserError(NEEDS_YES, 409)
      const ready = await writeFirst(tx, cat, at, items)
      made = ready.ids
      return writeItems(tx, cat, t, ready.items, log)
    }, via, async function* (tx, cat) {
      for (const [i, f] of first.entries()) yield await history.save(tx, cat, cat.table(f.table.name), made[i]!.map((row): Entry => ({ id: row, action: 'insert' })), { database: db, user: me.id }, via)
    }, () => first.map((f, i) => ({ table: f.table.name, ids: made[i]! })))
    // 已經寫入了，只差出處或不能一次復原，所以不當作失敗。
    const who = { database: db, user: me.id }
    for (const [at, list, undo] of [[oid, items, done.undo], ...first.map((f, i) => [Number(f.oid), f.items, { remove: made[i]! }] as const)] as const) await keepSource(who, at, id, list, undo).catch((e: unknown) => console.error(e))
    await memberKeys.saveUndo(id, { database: db, user: me.id }, done.undo, sources, done.rows.length, first.map((f, i) => ({ table: f.oid, ids: made[i]! }))).catch((e: unknown) => console.error(e))
    return { ...done, first: first.map((f, i) => ({ table: f.table.name, ids: made[i]! })) }
  }
}
