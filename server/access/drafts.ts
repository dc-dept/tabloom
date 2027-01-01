import type pg from 'pg'
import { DRAFT_AGAIN, DRAFT_ASK, DRAFT_WAIT, type RowLimit, type StaleDraft } from '../../shared/types.ts'
import type { Catalog } from '../table/catalog.ts'
import { type Db } from '../db.ts'
import type { Message } from '../notify/deliver.ts'
import { UserError } from '../errors.ts'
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

// ---- 放了一陣子的草稿 ----
// 只提醒，不自動公開也不自動刪除：公開之後收不回來，刪掉的是別人的資料。

interface Waiting { database: string; table: string; days: number; again: boolean; mailed: number; owner: string; keeper: string; who: string }

/** 該問的草稿，放最久的在前面。負責的人不在了，就問管理者。 */
async function waiting(db: Db, database: string | null = null) {
  const { rows } = await db.query<Waiting>(
    `select d.database_id::text as database, d.table_name as "table", floor(extract(epoch from now() - d.at) / 86400)::int as days,
            coalesce(d.since, d.at) <= now() - interval '${DRAFT_ASK + DRAFT_AGAIN} days' as again, d.mailed::int as mailed, b.owner_id::text as owner, u.id::text as keeper, u.email as who
       from tabloom.drafts d join tabloom.databases b on b.id = d.database_id and b.state = 'active'
       join tabloom.users u on u.id = coalesce((select g.user_id from tabloom.managers g join tabloom.users x on x.id = g.user_id and x.active join tabloom.members m on m.database_id = g.database_id and m.user_id = g.user_id
         where g.database_id = d.database_id and g.table_name = d.table_name limit 1), b.owner_id)
      where ($1::bigint is null or d.database_id = $1) and coalesce(d.since, d.at) <= now() - interval '${DRAFT_ASK} days' order by d.at, d.table_name`, [database])
  return rows
}
/** 他能決定的：由他負責的，以及再問一次時的管理者。 */
const decides = (w: Waiting, user: string) => w.keeper === user || (w.again && w.owner === user)
const canPublish = (cat: Catalog, name: string) => cat.tables.some((t) => t.name === name && t.draft && !t.draft.of && t.can.alter)

/** 放了一陣子、該由他決定的草稿。 */
export async function staleDrafts(db: Db, cat: Catalog, { database, user }: { database: string; user: string }): Promise<StaleDraft[]> {
  if (!cat.tables.some((t) => t.draft)) return []
  return (await waiting(db, database)).filter((w) => decides(w, user) && canPublish(cat, w.table)).map(({ table, days, again, keeper, who }) => ({ table, days, again, mine: keeper === user, who }))
}

/** 還在準備：過一陣子再問。alone 是只給自己用的（例如自己的名片），不再問，也不會問管理者。 */
export async function waitDraft(db: Db, database: string, name: string, alone = false) {
  const { rowCount } = await db.query(`update tabloom.drafts set since = now() + interval '${alone ? 36_500 : DRAFT_WAIT - DRAFT_ASK} days', mailed = 0 where database_id = $1 and table_name = $2`, [database, name])
  if (!rowCount) throw new UserError(`「${name}」已經不是草稿了，請重新整理。`, 409)
}

/** 每小時一次：該問的寄信給負責的人，第二次也寄給管理者；每一次只寄一封。連結要登入才打得開，打開後也要自己按才會變成正式。 */
export async function remindDrafts(db: Db, open: (database: string, user: string) => Promise<{ cat: Catalog; email: string }>, send: (email: string, database: string, message: (link: (table?: string) => string) => Message) => Promise<void>) {
  const due = (await waiting(db)).filter((w) => w.mailed < (w.again ? 2 : 1)), to = new Map<string, Waiting[]>()
  for (const w of due) for (const user of new Set([w.keeper, ...(w.again ? [w.owner] : [])])) { const key = JSON.stringify([w.database, user]); to.set(key, [...to.get(key) ?? [], w]) }
  // 先記下來再寄，同時有兩個 tabloom 在執行時才不會寄兩次；都沒寄出去的下次再試。
  const claimed = new Set<Waiting>(), sent = new Set<Waiting>()
  for (const w of due) if ((await db.query('update tabloom.drafts set mailed = $3 where database_id = $1 and table_name = $2 and mailed = $4', [w.database, w.table, w.again ? 2 : 1, w.mailed])).rowCount) claimed.add(w)
  for (const [key, all] of to) {
    const [database, user] = JSON.parse(key) as [string, string]
    try {
      const { cat, email } = await open(database, user), list = all.filter((w) => claimed.has(w) && canPublish(cat, w.table))
      if (!list.length) continue
      const mine = list.every((w) => w.keeper === user), one = list.length === 1 ? list[0]! : null
      await send(email, database, (link) => ({
        title: mine ? (one ? `「${one.table}」準備好了嗎？` : `有 ${list.length} 張草稿，準備好了嗎？`) : one ? `「${one.table}」還是草稿，要留著嗎？` : `有 ${list.length} 張草稿，要留著嗎？`,
        lines: list.map((w) => ({ text: w.table, note: `放了 ${w.days} 天，還是草稿${w.keeper === user ? '' : `（由 ${w.who} 負責）`}`, url: link(w.table) })),
        more: `現在只有負責的人和受邀的人看得到。打開後按「變成正式」，大家才看得到；不會自動公開，也不會自動刪除。${mine ? '還沒好的話，按「還在準備」，過一陣子再問你。' : '也可以交給別人負責，或刪除。'}`,
        link: { text: one ? '打開這張草稿' : '打開 tabloom', url: link(one?.table) },
      }))
      for (const w of list) sent.add(w)
    } catch (e) { console.error(`沒有寄出草稿的提醒：${(e as Error).message}`) }
  }
  for (const w of claimed) if (!sent.has(w)) await db.query('update tabloom.drafts set mailed = $3 where database_id = $1 and table_name = $2 and mailed = $4', [w.database, w.table, w.mailed, w.again ? 2 : 1])
}
