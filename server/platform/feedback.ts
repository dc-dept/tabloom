import { createHash, randomBytes } from 'node:crypto'
import { AFTER, MAX_FEEDBACK, MAX_SHOTS, type Verdict, type Feedback, type FeedbackKey, type FeedbackKind, type FeedbackState, type Inbox, type MyFeedback } from '../../shared/platform/feedback.ts'
import { MAX_PICTURE, pictureType } from '../../shared/row/pictures.ts'
import type { Pool } from 'pg'
import { transaction } from '../db.ts'
import { UserError } from '../errors.ts'

/** 截圖裡可能有資料，處理完幾天後刪掉；文字與回覆留著。 */
const KEEP_SHOTS = 30
/** 一小時最多幾則：一個人、一個系統。 */
const PER_PERSON = 20, PER_KEY = 60
const PREFIX = 'tabloom_in_'
const hash = (token: string) => createHash('sha256').update(token).digest()

export interface NewFeedback {
  text: string; screen: string | null; /** 沒有附上 email 時是 null。 */ user: string | null
  shots: string[]; key?: { id: string; name: string }; /** 從哪個系統送來；沒寫時是金鑰的名稱。 */ source?: string; reporter?: string | null; /** 許願的送來時就分好類。 */ kind?: FeedbackKind | null; open?: boolean
}

/** 大家的意見。誰都能送；只有管理員讀得到全部，提的人只看得到自己的與回覆。 */
export class FeedbackBox {
  readonly #db: Pool
  /** 沒有附上 email 的不能記下是誰，所以只在記憶體裡數。 */
  #sent = new Map<string, { hour: number; n: number }>()
  constructor(db: Pool) { this.#db = db }

  /** who 是送的人或系統，只用來限制次數；已經數過的是 null。 */
  async add(who: string | null, f: NewFeedback): Promise<string> {
    const text = f.text.trim()
    if (!text) throw new UserError('請先寫下你的意見。')
    if (f.shots.length > MAX_SHOTS) throw new UserError(`截圖最多 ${MAX_SHOTS} 張。`)
    const shots = f.shots.map(pictureIn)
    if (who !== null) this.count(who, f.key ? PER_KEY : PER_PERSON)
    return transaction(this.#db, async (tx) => {
      const { rows: [r] } = await tx.query<{ id: string }>(
        'insert into tabloom.feedback (text, screen, user_id, key_id, source, reporter, kind, open) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id::text',
        [text, f.screen, f.user, f.key?.id ?? null, f.source ?? f.key?.name ?? null, f.reporter?.trim() || null, f.kind ?? null, f.open === true])
      if (shots.length) await tx.query('insert into tabloom.feedback_shots (feedback_id, n, data) select $1, n - 1, data from unnest($2::bytea[]) with ordinality s (data, n)', [r!.id, shots])
      return r!.id
    })
  }

  count(who: string, most = PER_PERSON) {
    const hour = Math.floor(Date.now() / 3_600_000), now = this.#sent.get(who), n = now?.hour === hour ? now.n : 0
    if (n >= most) throw new UserError(`一小時最多送 ${most} 則，請稍後再送。`, 429)
    this.#sent.set(who, { hour, n: n + 1 })
  }

  async mine(user: string): Promise<MyFeedback[]> {
    const { rows } = await this.#db.query<MyFeedback>(
      `select f.id::text, f.text, f.at, f.state, f.reply, f.replied_at as "repliedAt", (f.replied_at is not null and f.seen_at is null) as fresh, ${SHOTS}
         from tabloom.feedback f where f.user_id = $1 order by f.id desc limit 100`, [user])
    return rows
  }
  async seen(user: string) {
    await this.#db.query('update tabloom.feedback set seen_at = now() where user_id = $1 and replied_at is not null and seen_at is null', [user])
  }
  /** 還沒有人看的有幾則。 */
  async waiting(): Promise<number> {
    return (await this.#db.query<{ n: number }>(`select count(*)::int as n from tabloom.feedback where state = 'new'`)).rows[0]!.n
  }

  async inbox(): Promise<Pick<Inbox, 'items' | 'keys'>> {
    // 還沒處理完的排前面，才不會被做好的擠掉。
    const { rows: items } = await this.#db.query<Feedback>(
      `select f.id::text, f.text, f.at, f.state, f.reply, f.replied_at as "repliedAt", f.screen, u.email, f.source, f.reporter, f.kind, f.todo_id::text as todo, ${SHOTS}
         from tabloom.feedback f left join tabloom.users u on u.id = f.user_id order by f.state in ('done', 'declined'), f.id desc limit 500`)
    const { rows: keys } = await this.#db.query<FeedbackKey>('select id::text, name, used_at as "usedAt" from tabloom.feedback_keys order by id')
    return { items, keys }
  }

  /** 一次回覆好幾則，講同一件事的人都會收到。改好時記下是哪一版，也能附上改好的畫面。 */
  async answer(ids: string[], state: Verdict, reply: string, { version = null, after }: { version?: string | null; after?: string } = {}) {
    // 不改一定要說為什麼，提的人才知道有人認真看過。
    if (state === 'declined' && !reply.trim()) throw new UserError('請寫下為什麼這次不改，提的人會看到。')
    const picture = state === 'done' && after !== undefined ? pictureIn(after) : null
    await transaction(this.#db, async (tx) => {
      await tx.query(
        `update tabloom.feedback set state = $2, reply = $3, replied_at = now(), seen_at = null, solved = null, done_at = case when $2 = 'planned' then null else now() end, fixed_in = case when $2 = 'done' then $4 end where id = any($1::bigint[])`,
        [ids, state, reply.trim() || null, version])
      // 整張待辦都得到同一個答案時，待辦也跟著變；他說解決了的不必再回。
      await tx.query(
        `update tabloom.feedback_todos t set state = $2, reply = $3, decided_at = now(), fixed_in = case when $2 = 'done' then $4 end
          where t.id in (select todo_id from tabloom.feedback where id = any($1::bigint[])) and not exists (select from tabloom.feedback f where f.todo_id = t.id and f.state <> $2 and f.solved is not true)`,
        [ids, state, reply.trim(), version])
      await tx.query('delete from tabloom.feedback_shots where feedback_id = any($1::bigint[]) and n = $2', [ids, AFTER])
      if (picture) await tx.query('insert into tabloom.feedback_shots (feedback_id, n, data) select id, $2, $3 from tabloom.feedback where id = any($1::bigint[])', [ids, AFTER, picture])
    })
  }
  /**
   * 這幾則做好了，要給誰獎勵、算哪一件。不留名的不知道是誰，所以沒有。
   * 一個人同一件提好幾次只算一件。代號用他最早的那一則，不用待辦的：待辦會合併也會拆開，換了代號就會給兩次。
   */
  async earned(ids: string[]): Promise<{ user: string; item: string }[]> {
    return (await this.#db.query<{ user: string; item: string }>(
      `select f.user_id::text as user, 'feedback:' || min(s.id) as item
         from tabloom.feedback f join tabloom.feedback s on s.user_id = f.user_id and (s.id = f.id or s.todo_id = f.todo_id)
        where f.id = any($1::bigint[]) and f.state = 'done'
        group by f.user_id, coalesce(f.todo_id, -f.id)
       having not exists (select from tabloom.sunshine_ledger l where l.user_id = f.user_id and l.kind = 'idea' and l.what = any(array_agg('feedback:' || s.id)))`, [ids])).rows
  }
  async sort(ids: string[], kind: FeedbackKind | null) { await this.#db.query('update tabloom.feedback set kind = $2 where id = any($1::bigint[])', [ids, kind]) }
  /** 提的人自己說解決了沒；還沒的回到「還沒回覆」，管理員才會再看一次。 */
  async settle(id: string, user: string, solved: boolean, more: string) {
    const { rowCount } = await this.#db.query(
      `update tabloom.feedback set solved = $3, state = case when $3 then state else 'new' end, done_at = case when $3 then done_at end,
         text = left(case when $4 = '' then text else text || E'\\n\\n（還沒解決：' || $4 || '）' end, ${MAX_FEEDBACK * 2}) where id = $1 and user_id = $2 and state = 'done'`, [id, user, solved, more.trim()])
    if (!rowCount) throw new UserError('這一則還沒改好，或已經有新的回覆，請重新打開看看。', 409)
  }

  /** 管理員看得到每一張，其他人只看得到自己送的。回傳 base64。 */
  async shot(id: string, n: number, reader: { id: string; admin: boolean }): Promise<string> {
    const { rows: [r] } = await this.#db.query<{ data: Buffer }>(
      'select s.data from tabloom.feedback_shots s join tabloom.feedback f on f.id = s.feedback_id where f.id = $1 and s.n = $2 and ($3 or f.user_id = $4)', [id, n, reader.admin, reader.id])
    if (!r) throw new UserError('找不到這張截圖，可能已經刪除。', 404)
    return r.data.toString('base64')
  }

  // ---- 讓其他系統送進來 ----

  /** 金鑰只能送意見，以及查自己送的那幾則，看不到任何資料。只在這裡回傳一次。 */
  async addKey(name: string): Promise<string> {
    const token = PREFIX + randomBytes(32).toString('base64url')
    if (!name.trim()) throw new UserError('請寫下是哪個系統。')
    await this.#db.query('insert into tabloom.feedback_keys (name, hash) values ($1, $2)', [name.trim(), hash(token)])
    return token
  }
  async dropKey(id: string) { await this.#db.query('delete from tabloom.feedback_keys where id = $1', [id]) }
  async useKey(token: string): Promise<{ id: string; name: string } | null> {
    if (!token.startsWith(PREFIX)) return null
    const { rows: [k] } = await this.#db.query<{ id: string; name: string }>('update tabloom.feedback_keys set used_at = now() where hash = $1 returning id::text, name', [hash(token)])
    return k ?? null
  }
  /** 送進來的那一則後來怎麼了；只認當初的金鑰或本人。 */
  async progress(id: string, by: { key: string } | { user: string }): Promise<{ id: string; state: FeedbackState; reply: string | null }> {
    const { rows: [f] } = await this.#db.query<{ id: string; state: FeedbackState; reply: string | null }>(
      `select id::text, state, reply from tabloom.feedback where id = $1 and ${'key' in by ? 'key_id' : 'user_id'} = $2`, [id, 'key' in by ? by.key : by.user])
    if (!f) throw new UserError('找不到這一則意見。', 404)
    return f
  }

  async purge() {
    await this.#db.query('delete from tabloom.feedback_shots s using tabloom.feedback f where f.id = s.feedback_id and f.done_at < now() - make_interval(days => $1)', [KEEP_SHOTS])
  }
}
const SHOTS = `(select count(*)::int from tabloom.feedback_shots s where s.feedback_id = f.id and s.n <> ${AFTER}) as shots,
  exists (select 1 from tabloom.feedback_shots s where s.feedback_id = f.id and s.n = ${AFTER}) as after, f.fixed_in as "fixedIn", f.solved, f.open`
function pictureIn(encoded: string) {
  const data = Buffer.from(encoded, 'base64')
  if (data.length > MAX_PICTURE) throw new UserError(`圖片太大，一張最多 ${MAX_PICTURE / 1024 / 1024} MB。`, 413)
  if (!pictureType(data)) throw new UserError('這不是看得懂的圖片，請用 JPG、PNG、GIF 或 WebP。')
  return data
}
