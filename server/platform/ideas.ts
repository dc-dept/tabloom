import type { Pool } from 'pg'
import type { FeedbackKind, Idea, Ideas, Thanked } from '../../shared/platform/feedback.ts'
import { transaction } from '../db.ts'
import { UserError } from '../errors.ts'

// 「大家提的」：同事看得到彼此的意見整理成的待辦，同樣想要的按一下就好；做出來的，感謝提的人。
// 只給整理過的標題、分類與進度。原文、截圖、回覆與還沒做出來的是誰提的，都不在這裡。

/** 管理員決定過才給看，標題有人看過；shown 是他另外決定先給看，或收回。至少有一位提的人同意公開。 */
const VISIBLE = `exists (select from tabloom.feedback f where f.todo_id = t.id and f.open) and coalesce(t.shown, t.state <> 'new')`
/** 想要的人：提的人與按「我也想要」的，一個人算一次。 */
export const WANTS = `(select count(*)::int from (select f.user_id from tabloom.feedback f where f.todo_id = t.id and f.user_id is not null union select w.user_id from tabloom.feedback_wants w where w.todo_id = t.id) x)`
/** 做出來、同意公開，而且沒有說還沒解決的，才感謝他。 */
const THANKED = `f.open and f.state = 'done' and f.solved is distinct from false`
const NAME = `coalesce(p.name, split_part(u.email, '@', 1))`
const WHO = 'join tabloom.users u on u.id = f.user_id and u.active left join tabloom.people p on p.email = u.email'
const MOST = 100, TOP = 10

export class IdeaBoard {
  readonly #db: Pool
  constructor(db: Pool) { this.#db = db }

  async all(reader: string): Promise<Ideas> {
    const [{ rows: items }, quarter, ever] = await Promise.all([
      this.#db.query<Idea>(
        `select t.id::text, t.title, t.kind, t.state, t.fixed_in as "fixedIn", greatest(1, ${WANTS}) as wants,
            exists (select from tabloom.feedback_wants w where w.todo_id = t.id and w.user_id = $1) as wanted,
            exists (select from tabloom.feedback f where f.todo_id = t.id and f.user_id = $1) as mine,
            array(select distinct ${NAME} from tabloom.feedback f ${WHO} where f.todo_id = t.id and t.state = 'done' and ${THANKED}) as thanks
           from tabloom.feedback_todos t where ${VISIBLE}
          order by case t.state when 'done' then 1 when 'declined' then 2 else 0 end, wants desc, t.id desc limit ${MOST}`, [reader]),
      this.#thanked(`and f.done_at >= date_trunc('quarter', now())`), this.#thanked(''),
    ])
    return { items, quarter, ever }
  }
  /** 同一件事提好幾次只算一件；提了但沒做出來的不算。 */
  async #thanked(when: string): Promise<Thanked[]> {
    return (await this.#db.query<Thanked>(
      `select rank() over (order by count(distinct coalesce(f.todo_id, -f.id)) desc)::int as place, ${NAME} as name, count(distinct coalesce(f.todo_id, -f.id))::int as count
         from tabloom.feedback f ${WHO} where ${THANKED} ${when} group by u.id, u.email, p.name order by place, min(f.done_at) limit ${TOP}`)).rows
  }

  async want(id: string, user: string, on: boolean) {
    const { rowCount } = await this.#db.query(`select from tabloom.feedback_todos t where t.id = $1 and ${VISIBLE}`, [id])
    if (!rowCount) throw new UserError('這一件已經收回了，請重新打開看看。', 404)
    await this.#db.query(on ? 'insert into tabloom.feedback_wants (todo_id, user_id) values ($1, $2) on conflict do nothing' : 'delete from tabloom.feedback_wants where todo_id = $1 and user_id = $2', [id, user])
  }
  /** 管理員先給大家看，或收回。 */
  async show(id: string, on: boolean) {
    if (!(await this.#db.query('update tabloom.feedback_todos set shown = $2 where id = $1', [id, on])).rowCount) throw new UserError('找不到這張待辦，請重新打開看看。', 404)
  }
  /** 提的人改變主意。 */
  async open(id: string, user: string, on: boolean) {
    if (!(await this.#db.query('update tabloom.feedback set open = $3 where id = $1 and user_id = $2', [id, user, on])).rowCount) throw new UserError('找不到這一則意見。', 404)
  }
  /** 沒有讓 AI 整理時，管理員回覆前自己寫一句標題，這幾則就成為一張待辦。 */
  async title(ids: string[], title: string) {
    const said = title.trim()
    if (!said) return
    await transaction(this.#db, async (tx) => {
      const { rows } = await tx.query<{ kind: FeedbackKind | null }>('select kind from tabloom.feedback where id = any($1::bigint[]) and todo_id is null order by id for update', [ids])
      if (!rows.length) return
      const { rows: [t] } = await tx.query<{ id: string }>(`insert into tabloom.feedback_todos (title, kind, why, reply, place) values ($1, $2, '', '', 0) returning id::text`, [said, rows.find((r) => r.kind)?.kind ?? 'polish'])
      await tx.query('update tabloom.feedback set todo_id = $2 where id = any($1::bigint[]) and todo_id is null', [ids, t!.id])
    })
  }
}
