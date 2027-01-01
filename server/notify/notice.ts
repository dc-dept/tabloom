import type { Db } from '../db.ts'
import type { Message } from './deliver.ts'

/**
 * 有一件事要告訴幾位同事，又不是改資料（改資料的跟著修改紀錄走，見 care.ts 的 tellKeeper）時，都從這裡寄，不各自寄信。
 * 回傳信真的寄出去的人，要從「送到」起算期限的才知道從哪時算；沒有郵件伺服器、停用、已經離開這個資料庫的都不算送到。
 */
export async function notice(db: Db, send: ((email: string, message: Message) => Promise<void>) | null, database: string, people: string[], message: Message): Promise<string[]> {
  if (!send || !people.length) return []
  const { rows } = await db.query<{ id: string; email: string }>(
    `select u.id::text, u.email from tabloom.members m join tabloom.users u on u.id = m.user_id where m.database_id = $1 and u.active and u.id::text = any($2)`, [database, people])
  const sent = await Promise.all(rows.map((r) => send(r.email, message).then(() => [r.id], (e: Error) => { console.error(`沒有寄出通知：${e.message}`); return [] })))
  return sent.flat()
}
