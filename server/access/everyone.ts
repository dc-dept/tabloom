import type { Tile } from '../../shared/types.ts'
import { reach } from '../account/org.ts'
import type { Db } from '../db.ts'
import { UserError } from '../errors.ts'
import type { Catalog } from '../table/catalog.ts'
import { ACCOUNT, KEY } from '../table/meta.ts'

// 哪些表是全公司本來就看得到的。送到 Teams 頻道、開放給每個人填的表單，這樣的表由負責人設定，不用等管理者；
// 只要有一個人看不到，或有一欄被藏起來，就仍然由管理者決定。設定時與每次送出前都會再看一次。

/** 內容會帶到這些表：連過去的、帶過來的、統計來的，一路往下找。 */
export function reachedFrom(cat: Catalog, names: string[]) {
  const found = new Set(names), left = [...names]
  for (let name = left.pop(); name !== undefined; name = left.pop()) {
    for (const f of cat.tables.find((t) => t.name === name)?.fields ?? []) for (const next of [f.linkTable, f.rollup?.table, f.cell?.table]) if (next !== undefined && !found.has(next)) { found.add(next); left.push(next) }
  }
  return [...found]
}

/** 還在整理、收起來、或有人只看得到一部分的表；沒有就是 null。不看有沒有人還沒加入。 */
export async function limitedIn(cat: Catalog, names: string[]): Promise<string | null> {
  for (const name of names) {
    const table = cat.tables.find((t) => t.name === name)
    if (!table || table.draft || table.archived) return name
    if ((await cat.meta.savedLimits(name)).some((l) => !l.user.startsWith(KEY) && !l.user.startsWith(ACCOUNT))) return name
  }
  return null
}

/** 不是每個人都看得到全部的那一張；每個人都看得到時是 null。cat 是管理者看到的。用自己資料庫帳號的人看得到什麼不歸 tabloom 管，當作看不到。 */
export async function notForAll(db: Db, database: string, cat: Catalog, names: string[]): Promise<string | null> {
  const limited = await limitedIn(cat, names)
  if (limited !== null || !names.length) return limited
  const can = await reach(db), { rows } = await db.query<{ id: string }>('select id::text from tabloom.users where active')
  return rows.every(({ id }) => { const at = can.get(`${id}/${database}`); return at && at.access !== 'own' && !names.some((n) => Object.hasOwn(at.limits, n)) }) ? null : names[0]!
}

/** 負責人設定的，送出前再確認一次；有人後來看不到了就先停下來。 */
export async function stillForAll(db: Db, database: string, cat: Catalog, names: string[]) {
  const name = await notForAll(db, database, cat, reachedFrom(cat, names))
  if (name !== null) throw new UserError(`現在不是每個人都看得到「${name}」的全部內容，所以先不送。要繼續送，請管理者設定。`, 409)
}

export const tablesIn = (table: string, tiles: Tile[] | undefined) => [...new Set([table, ...(tiles ?? []).map((t) => t.table)])]
