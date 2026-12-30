import type pg from 'pg'
import type { RowLimit } from '../shared/types.ts'
import type { Catalog } from './catalog.ts'
import { type Db } from './db.ts'
import { UserError } from './errors.ts'
import { applyLimit } from './limits.ts'

// 一張表是草稿還是正式。草稿只有負責人與受邀的人讀得到，由 PostgreSQL 的權限執行：其他帳號連讀取的權限都沒有，
// 直接連線、API、AI、搜尋和連過來的表都一樣。每個人原本的限制另外存著，變成正式時照它開放。

const OPEN: RowLimit = { match: 'all', filters: [] }

/** 讓這幾張表在資料庫裡的權限和設定一致；cat 要是剛讀的，而且設定已經存好。已經對的不動，才不會無故鎖住表格。 */
export async function settle(tx: pg.PoolClient, cat: Catalog, names: string[], /** 剛從草稿變成正式的，每個人都重新看一次。 */ opened = false) {
  const drafts = await cat.meta.drafts(), roles = await cat.meta.roles()
  if (!roles.length) return
  for (const name of names) {
    const table = cat.tables.find((t) => t.name === name), draft = drafts.find((d) => d.name === name)
    // 明細表跟著寬表。
    if (!table || draft?.of || cat.cellsIn(name).length || (!draft && !opened)) continue
    const saved = await cat.meta.savedLimits(name)
    const reads = await readers(tx, cat.ref(table), roles.map((r) => r.username))
    for (const member of roles) {
      if (!reads.has(member.username)) continue
      const limit = saved.find((l) => l.user === member.user)?.limit ?? OPEN
      const wanted = draft && !draft.open.includes(member.user) ? false : !limit.hidden
      if (reads.get(member.username) !== wanted) await applyLimit(tx, cat, table, limit, member)
    }
  }
}

/** 每個帳號讀不讀得到這張表；資料庫裡已經沒有的帳號不列。 */
async function readers(tx: Db, ref: string, usernames: string[]) {
  const { rows } = await tx.query<{ name: string; reads: boolean }>(
    `select rolname::text as name, has_any_column_privilege(oid, $2::regclass, 'select, insert, update') as reads from pg_roles where rolname = any($1)`, [usernames, ref])
  return new Map(rows.map((r) => [r.name, r.reads]))
}

/** 用自己的帳號加入的人裡，現在還讀得到這張表的。他們的權限不歸 tabloom 管。 */
export async function outsiders(db: Db, cat: Catalog, name: string, people: { email: string; username: string | null }[]) {
  const reads = await readers(db, cat.ref(name), people.flatMap((p) => p.username ?? []))
  return people.filter((p) => p.username !== null && reads.get(p.username)).map((p) => p.email)
}

/** 明細表和配對表格不能自己決定。 */
export function checkStage(cat: Catalog, name: string) {
  const table = cat.table(name), [cell] = cat.cellsIn(name)
  if (cell) throw new UserError(`「${name}」存的是「${cell.table.name}」的每一格，請到「${cell.table.name}」改，這裡會跟著一樣。`, 409)
  return table
}

/** 和這張表直接或間接相連、也還是草稿的。 */
export function linkedDrafts(cat: Catalog, name: string) {
  const found = new Set([name]), next = (at: string) => cat.tables.flatMap((t) => t.fields.flatMap((f) => (!f.linkTable ? [] : t.name === at ? [f.linkTable] : f.linkTable === at ? [t.name] : [])))
  for (const at of found) for (const to of next(at)) { const t = cat.tables.find((x) => x.name === to); if (t?.draft && !t.draft.of) found.add(to) }
  found.delete(name)
  return [...found]
}
