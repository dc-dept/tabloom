import type { Db } from '../db.ts'
import type { Message } from '../notify/deliver.ts'
import { readGates } from './gates.ts'

// 有修改在等同意時，寄信給可以同意的人；不寄的話，他沒有打開 tabloom 就不會知道，送出的人只能一直等。

const MINUTE = 60_000
/** 第一件送出之後等這麼久才寄，接著送的才會在同一封；之後一小時最多一封。 */
const GATHER = 10 * MINUTE
const HOUR = 60 * MINUTE
/** 沒有新的，但還有人在等：隔這麼久再提醒一次。 */
const AGAIN = 3 * 24 * HOUR
const KEY = 'asked:mail'

/** tried 是上次寄的時間；upto 以前送出的已經說過。 */
interface Told { tried: string; upto: string | null }
interface Group { table: string; by: string; n: number; first: string | null }

/** 每分鐘執行一次。同一個人在同一個資料庫的合成一封，不寫內容。 */
export async function remindAsked(db: Db, url: string, send: (email: string, message: Message) => Promise<void>, now = new Date()) {
  const { rows: open } = await db.query<{ database: string; name: string }>(
    `select d.id::text as database, d.name from tabloom.databases d where d.state = 'active' and exists (select from tabloom.proposals p where p.database_id = d.id and p.state = 'waiting')`)
  for (const { database, name } of open) {
    const gates = await readGates(db, database), people = new Map(gates.flatMap((g) => g.approvers.map((a) => [a.user, a.email] as const)))
    for (const [user, email] of people) {
      const { rows: [saved] } = await db.query<{ value: Told }>('select value from tabloom.prefs where database_id = $1 and user_id = $2 and key = $3', [database, user, KEY]), told = saved?.value
      // 自己送的不能自己同意；範本裡已經離開的同事送的只是示範。
      const { rows } = await db.query<Group>(
        `select p.table_name as table, u.email as by, count(*)::int as n, to_json(min(p.at) filter (where $4::timestamptz is null or p.at > $4)) #>> '{}' as first
           from tabloom.proposals p join tabloom.users u on u.id = p.user_id
          where p.database_id = $1 and p.state = 'waiting' and p.user_id <> $2 and p.table_name = any($3) and p.at <= $5 group by p.table_name, u.email order by p.table_name, u.email`,
        [database, user, gates.filter((g) => g.approvers.some((a) => a.user === user)).map((g) => g.table), told?.upto ?? null, now])
      const first = Math.min(...rows.flatMap((r) => (r.first ? Date.parse(r.first) : []))), since = told ? now.getTime() - Date.parse(told.tried) : Infinity
      if (!rows.length || !(first <= now.getTime() - GATHER ? since >= HOUR : first === Infinity && since >= AGAIN)) continue
      // 先記下來再寄，同時有兩個 tabloom 在執行時才不會寄兩次。
      const save = (next: Told, was: Told | undefined) => db.query(`insert into tabloom.prefs as p (database_id, user_id, key, value) values ($1, $2, $3, $4) on conflict (database_id, user_id, key) do update set value = excluded.value, at = now() where p.value = $5::jsonb`,
        [database, user, KEY, JSON.stringify(next), JSON.stringify(was ?? null)])
      const tried: Told = { tried: now.toISOString(), upto: now.toISOString() }
      if (!(await save(tried, told)).rowCount) continue
      await send(email, letter(rows, name, `${url.replace(/\/+$/, '')}/#${database}`)).catch(async (e: Error) => {
        console.error(`沒有寄出等同意的提醒：${e.message}`)
        // 一小時後再試，這次沒說到的下次還是新的。
        await save({ ...tried, upto: told?.upto ?? null }, tried)
      })
    }
  }
}

function letter(rows: Group[], database: string, home: string): Message {
  const tables = [...new Set(rows.map((r) => r.table))], all = rows.reduce((n, r) => n + r.n, 0).toLocaleString()
  return {
    title: tables.length === 1 ? `「${tables[0]}」有 ${all} 件修改等你同意` : `有 ${all} 件修改等你同意`,
    lines: tables.map((table) => {
      const here = rows.filter((r) => r.table === table)
      return { text: table, url: `${home}/${encodeURIComponent(table)}`, note: `${here.slice(0, 3).map((r) => `${r.by.split('@')[0]} 送出 ${r.n.toLocaleString()} 件`).join('、')}${here.length > 3 ? ` 等 ${here.length} 人` : ''}` }
    }),
    more: `資料庫「${database}」。同意之前，表上維持原本的內容；可以同意的人有一位處理就好。`,
    link: { text: '去處理', url: `${home}?todo=1` },
  }
}
