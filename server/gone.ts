import type pg from 'pg'
import type { Deleted, GoneTable, RowLimit, Table } from '../shared/types.ts'
import { Catalog } from './catalog.ts'
import { quote, type Db } from './db.ts'
import { UserError } from './errors.ts'
import { applyLimit, type Managed } from './limits.ts'
import { checkDroppable, dropTable, fit, renameTable } from './schema.ts'
import { tableOid } from './trash.ts'

// 刪除表格後 7 天內救得回來。做法是換一個名稱、在設定裡記下來，之後 catalog.ts 就當作沒有這張表；
// 內容、權限、連結、畫面與規則都原封不動，救回時只要把名稱改回來。

export const KEPT_DAYS = 7

/** 這個交易裡現在的樣子，包括刪除的。 */
const whole = (tx: Db, cat: Catalog) => Catalog.load(tx, cat.schema, cat.meta, null, true)

async function names(tx: Db, schema: string) {
  const { rows } = await tx.query<{ name: string }>('select relname as name from pg_class where relnamespace = $1::regnamespace', [quote(schema)])
  return new Set(rows.map((r) => r.name))
}

/** 每一格的內容另外存成明細表的，跟著一起。who 是這時候已經在這個資料庫裡的人。 */
export async function putAside(tx: Db, cat: Catalog, table: Table, by: { id: string; email: string }, who: string[]): Promise<string> {
  const main = String(await tableOid(tx, cat, table)), at = new Date().toISOString()
  for (const name of [table.name, ...checkDroppable(cat, table)]) {
    const oid = String(await tableOid(tx, cat, name)), all = await whole(tx, cat)
    // 直接連資料庫的人、以及要刪除整個資料庫時，看名稱就知道是什麼。
    const aside = await renameTable(tx, all, all.table(name), `${fit(`已刪除：${name}`, 62 - oid.length)} ${oid}`)
    const deleted: Deleted = { oid, name, at, by: by.id, email: by.email, who, ...(oid !== main && { of: main }) }
    await cat.meta.saveDeleted(aside, deleted)
  }
  return main
}

/** 能救回或永久刪除的：管理者是全部，其他人是自己刪除的。 */
export const mine = (cat: Catalog, me: string, owner: boolean): GoneTable[] =>
  cat.gone.filter((g) => owner || g.by === me).map(({ oid, name, at, by, email }) => ({ id: oid, name, at, ...(by !== me && { by: email }) }))

function find(cat: Catalog, id: string, me: string, owner: boolean) {
  const found = cat.gone.find((g) => g.oid === id && (owner || g.by === me))
  if (!found) throw new UserError('找不到這張刪除的表格，可能已經救回，或過了 7 天。', 404)
  return found
}

/** 回傳救回後的名稱；原本的名稱被用掉時會加上數字。people 是現在由 tabloom 管權限的每一個人。 */
export async function bringBack(tx: pg.PoolClient, cat: Catalog, id: string, me: string, owner: boolean, people: Managed[]): Promise<string> {
  const main = find(cat, id, me, owner), back: string[] = []
  for (const g of [main, ...cat.aside.filter((x) => x.of === main.oid)]) {
    const used = await names(tx, cat.schema)
    let name = g.name
    for (let i = 2; used.has(name); i++) name = `${fit(g.name, 62 - String(i).length)} ${i}`
    const all = await whole(tx, cat)
    await cat.meta.saveDeleted(g.table, null)
    back.push(await renameTable(tx, all, all.table(g.table), name))
  }
  // 刪除之後才加入的人沒有人替他決定過，先不給看。明細表跟著寬表。
  const now = await Catalog.load(tx, cat.schema, cat.meta), hidden: RowLimit = { match: 'all', filters: [], hidden: true }
  for (const p of people) {
    if (main.who.includes(p.user)) continue
    await cat.meta.saveLimit(back[0]!, p.user, hidden)
    await applyLimit(tx, now, now.table(back[0]!), hidden, p)
  }
  return back[0]!
}

export async function dropForGood(tx: Db, cat: Catalog, id: string, me: string, owner: boolean) {
  const { table: name } = find(cat, id, me, owner), all = await whole(tx, cat), table = all.table(name)
  const parts = [name, ...table.fields.flatMap((f) => f.cell?.table ?? [])]
  const from = parts.flatMap((p) => all.incomingLinks(p)).find((l) => !parts.includes(l.table.name))
  if (from) throw new UserError(`「${cat.aside.find((g) => g.table === from.table.name)?.name ?? from.table.name}」還連到這張表，請先永久刪除它。`, 409)
  await dropTable(tx, all, table)
}

/** 過了 7 天的，照刪除的順序。 */
export const overdue = (cat: Catalog, now = Date.now()) =>
  cat.gone.filter((g) => Date.parse(g.at) < now - KEPT_DAYS * 86_400_000).sort((a, b) => a.at.localeCompare(b.at)).map((g) => g.oid)
