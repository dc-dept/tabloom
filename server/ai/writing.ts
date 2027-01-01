import type { Me } from '../../shared/types.ts'
import type { Context } from '../editing.ts'
import { writeItems, type Item } from './assistant.ts'

/** 寫入一次 AI 送來的內容，並留下怎麼復原；本人按了「對」，或他讓這個 AI 直接寫入時用。 */
export const writer = ({ writeLogged, memberKeys }: Context) => async (db: string, me: Me, id: string, table: string, items: Item[], via: string, sources?: string[]) => {
  const done = await writeLogged({ params: { db, table }, me }, (tx, cat, t, log) => { cat.held = []; return writeItems(tx, cat, t, items, log) }, via)
  // 已經寫入了，只差不能一次復原，所以不當作失敗。
  await memberKeys.saveUndo(id, { database: db, user: me.id }, done.undo, sources, done.rows.length).catch((e: unknown) => console.error(e))
  return done
}
