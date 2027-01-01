import type { Me, Table } from '../../shared/types.ts'
import type { Context } from '../editing.ts'
import { NEEDS_YES, UserError } from '../errors.ts'
import type { Entry } from '../row/history.ts'
import { holdsAdd } from '../row/rows.ts'
import { writeFirst, writeItems, type Item } from './assistant.ts'

/** 寫入一次 AI 送來的內容，並留下怎麼復原；本人按了「對」，或他讓這個 AI 直接寫入時用。first 是要先新增的，和其他的一起成功或一起不寫。 */
export const writer = ({ writeLogged, memberKeys, history }: Context) => async (db: string, me: Me, id: string, table: string, items: Item[], via: string, sources?: string[], first: { oid: string; table: Table; items: Item[] }[] = []) => {
  let made: string[][] = []
  const done = await writeLogged({ params: { db, table }, me }, async (tx, cat, t, log) => {
    // 少了哪一張都對不起來，所以不能只等其中一張的同意。
    cat.held = first.length ? null : []
    const at = first.map((f) => ({ ...f, table: cat.table(f.table.name) }))
    if (at.some((f) => holdsAdd(f.table))) throw new UserError(NEEDS_YES, 409)
    const ready = await writeFirst(tx, cat, at, items)
    made = ready.ids
    return writeItems(tx, cat, t, ready.items, log)
  }, via, async function* (tx, cat) {
    for (const [i, f] of first.entries()) yield await history.save(tx, cat, cat.table(f.table.name), made[i]!.map((row): Entry => ({ id: row, action: 'insert' })), { database: db, user: me.id }, via)
  }, () => first.map((f, i) => ({ table: f.table.name, ids: made[i]! })))
  // 已經寫入了，只差不能一次復原，所以不當作失敗。
  await memberKeys.saveUndo(id, { database: db, user: me.id }, done.undo, sources, done.rows.length, first.map((f, i) => ({ table: f.oid, ids: made[i]! }))).catch((e: unknown) => console.error(e))
  return { ...done, first: first.map((f, i) => ({ table: f.table.name, ids: made[i]! })) }
}
