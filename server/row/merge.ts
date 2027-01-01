import type { MergeRequest } from '../../shared/row/api.ts'
export type { MergeRequest }
import { sortIds, splitMulti, MAX_CHANGES, type Change, type Table } from '../../shared/types.ts'
import type { Catalog } from '../table/catalog.ts'
import { CHANGED } from './changes.ts'
import { quote, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import { checkOpen, getRows, linksTo } from './rows.ts'

/** 把登記了兩次的合併成一筆：連到其他幾筆的資料都改成連到留下的那一筆。這裡只算出要改什麼，不寫入。 */
export async function mergeChange(db: Db, cat: Catalog, table: Table, { keep, remove, values, seen }: MergeRequest): Promise<Change> {
  checkOpen(table)
  const pk = table.primaryKey
  if (!pk || !table.can.update || !table.can.delete) throw new UserError(`你不能修改或刪除「${table.name}」的資料，所以不能合併。`, 403)
  // 他看不到的連結由系統一起改到留下的那一筆（changes.ts 的 into）；連系統都備份不了的才要請管理者。
  if (!table.restorable) throw new UserError(`有些連到「${table.name}」的資料你看不到，合併會動到它們。請管理者處理。`, 403)
  const gone = new Set(remove)
  if (!gone.size || gone.has(keep)) throw new UserError('請選擇要留下哪一筆，以及要併進來的其他筆。')
  const current = await getRows(db, cat, table, [keep, ...gone])
  if (current.length !== gone.size + 1) throw new UserError('其中有資料已經不存在，請重新整理。', 409)
  const own = table.fields.filter((f) => !f.readonly && !f.primaryKey && f.name in values)
  if (seen && current.some((r) => own.some((f) => String(r.values[f.name] ?? '') !== String(seen[r.id!]?.[f.name] ?? '')))) throw new UserError(CHANGED, 409)

  // 照寬表填的格子，同一格只能有一個內容；兩邊都填了就要先決定留哪一個。
  const cells = table.fields.filter((f) => f.cell)
  if (cells.length) {
    const twice = cells.filter((f) => current.filter((r) => r.values[f.name] !== null).length > 1).map((f) => f.name)
    if (twice.length) throw new UserError(`這幾筆的「${twice.slice(0, 3).join('」、「')}」${twice.length > 3 ? `等 ${twice.length} 欄` : ''}都有填，請先把不要的清空，再合併。`, 409)
    values = Object.fromEntries(Object.entries(values).filter(([n]) => !cells.some((f) => f.name === n)))
  }

  const others = await linksMoved(db, cat, table, keep, gone)
  const before = current.find((r) => r.id === keep)!.values
  return { update: [{ id: keep, values, expect: Object.fromEntries(Object.keys(values).map((n) => [n, before[n] ?? null])) }], remove: [...gone], others, ...(cat.deep.get(table.name) === 'system' && { into: keep }) }
}

/** 連到 gone 的都改連到 keep，要改哪些。db 是誰的身分，就只找得到他看得到的。 */
export async function linksMoved(db: Db, cat: Catalog, table: Table, keep: string, gone: ReadonlySet<string>): Promise<NonNullable<Change['others']>> {
  const others: NonNullable<Change['others']> = []
  let count = 0
  for (const { table: source, field } of cat.incomingLinks(table.name)) {
    if (!source.primaryKey) throw new UserError(`「${source.name}」連到這裡，但是它的資料不能修改，所以不能合併。`, 409)
    const ids = new Set<string>()
    for (const id of gone) {
      const { rows } = await db.query<{ id: string }>(`select l.${quote(source.primaryKey)}::text as id from ${cat.ref(source)} l where ${linksTo(cat, source, field, 'l', '$1')}`, [id])
      for (const r of rows) if (source.name !== table.name || !gone.has(r.id)) ids.add(r.id)
    }
    if (!ids.size) continue
    checkOpen(source, source !== table)
    if (!source.can.update || field.readonly) throw new UserError(`有 ${ids.size} 筆「${source.name}」連到這裡，但是你不能修改它們，所以不能合併。請管理者處理。`, 403)
    if ((count += ids.size) > MAX_CHANGES) throw new UserError(`連過來的資料超過 ${MAX_CHANGES.toLocaleString()} 筆，一次改不完。`)
    const update = (await getRows(db, cat, source, [...ids])).map((r) => {
      const now = r.values[field.name] ?? null
      const next = field.via ? sortIds([...new Set(splitMulti(now).map((id) => (gone.has(id) ? keep : id)))]).join('\n') : keep
      return { id: r.id!, values: { [field.name]: next }, expect: { [field.name]: now } }
    })
    others.push({ table: source.name, update })
  }
  return others
}
