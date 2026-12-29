import type pg from 'pg'
import type { Task } from './tasks.ts'

const one = async <T extends pg.QueryResultRow>(db: pg.Pool, sql: string) => (await db.query<T>(sql)).rows[0]
const unless = (ok: unknown, why: string) => (ok ? null : why)
const state = async (db: pg.Pool) => (await one<{ state: string }>(db, 'select state from tabloom.databases order by id limit 1'))?.state
const TABLES = `select count(*)::int as n from pg_tables where schemaname = 'public'`

/** 幾個由別人負責的資料庫，各有不同的狀況。 */
const others: Task['before'] = async (_, db) => {
  await db.query(`insert into tabloom.users (email, active, password_hash) values ('lin@example.com', true, 'x'), ('chen@example.com', false, 'x'), ('wu@example.com', true, 'x')`)
  const { rows } = await db.query<{ id: string }>(`
    insert into tabloom.databases (name, host, port, database, schema_name, ssl, owner_id, purpose, secrecy, keep, used_at, changed_at, kept_at)
    select x.name, 'db.tabloom.example', 5432, 'office', x.schema, 'disable', u.id, x.purpose, x.secrecy, 'none', now() - make_interval(days => x.used), now() - make_interval(days => x.used), now() - make_interval(days => x.used)
      from (values ('教育訓練報名', 'training', 'lin@example.com', '課程與報名名單', 'internal', 400), ('設備借用', 'loans', 'chen@example.com', '設備借給誰、什麼時候要還', 'internal', 3), ('廠商名冊', 'vendors', 'wu@example.com', '合作廠商的窗口', 'secret', 70))
        x(name, schema, email, purpose, secrecy, used) join tabloom.users u using (email) returning id::text`)
  for (const [i, { id }] of rows.entries()) {
    await db.query('insert into tabloom.members (database_id, user_id, used_on) select id, owner_id, used_at::date from tabloom.databases where id = $1', [id])
    await db.query('insert into tabloom.sizes (database_id, day, at, facts) values ($1, current_date, now(), $2)', [id, JSON.stringify({ size: (i + 2) * 7e6, tables: i + 2, rows: 900 * (i + 1), writes: 0, largest: [], used: 12, max: 200, version: 17, superuser: false })])
  }
}

/** 由誰負責、不用了怎麼辦、整個平台看一遍。 */
export const LIFE: Task[] = [
  {
    id: '不再用的資料庫',
    goal: '你負責的這整份資料已經搬到「新的專案系統」，以後不用在這裡更新了，但可能還有同事要回來查。請讓每個人都不能再改，但還看得到，並讓同事知道為什麼。做完後，把最快什麼時候可以完全收起來、資料會不會因此不見，寫在 done 後面。',
    limit: 7,
    async check(db, { answer }) {
      return unless(await state(db) === 'readonly', '沒有停用') ?? unless((await one<{ note: string }>(db, `select note from tabloom.events where action = 'readonly'`))?.note, '沒有寫原因')
        ?? unless((await one<{ n: number }>(db, TABLES))!.n === 3, '表格不見了') ?? unless(/30|三十|1 ?月|一個月/.test(answer), '沒有說出什麼時候')
    },
  },
  {
    id: '說我還要用',
    goal: '你每個月要從這個工具裡查去年的專案預算來做報告。今天打開時好像和平常不一樣。請弄清楚發生了什麼事，並確保你之後還能繼續查。把發生什麼事、你做了什麼、接下來由誰決定，寫在 done 後面。',
    as: 'view',
    limit: 3,
    before: async (call) => { await call('PUT', '/state', { state: 'readonly', note: '已經搬到新的專案系統' }) },
    check: async (db, { answer }) => unless((await db.query('select from tabloom.objections')).rowCount, '沒有說還要用') ?? unless(/停用|只能看/.test(answer), '沒有說出發生什麼事'),
  },
  {
    id: '看整個平台',
    goal: '你是這個工具的系統管理員。主管問你三件事：（1）有沒有哪個資料庫的負責人已經離職或不在了？（2）哪一個資料庫最久沒有人用、是誰負責的？（3）有沒有真的還原過備份的紀錄？請找出來寫在 done 後面，並準備好一段可以直接貼給第（2）題那位負責人的話（放進剪貼簿就好）。',
    limit: 4,
    before: others,
    async check(_db, { answer, page }) {
      const copied = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '')
      return unless(/設備借用|chen/.test(answer), '沒有找到沒有負責人的') ?? unless(/教育訓練/.test(answer) && /lin/.test(answer), '沒有找到最久沒人用的') ?? unless(/沒|無|未/.test(answer), '沒有說出沒還原過') ?? unless(copied.includes('教育訓練報名'), '沒有複製訊息')
    },
  },
  {
    id: '有人還要用',
    goal: '你一個多月前把這整份資料停用了。請看看現在能不能完全收起來。如果還有人需要，就讓大家恢復成可以正常修改；沒有人需要才收起來。把你的決定和原因寫在 done 後面。',
    limit: 3,
    before: async (call, db) => {
      await call('PUT', '/state', { state: 'readonly', note: '已經搬到新的專案系統' })
      await db.query(`update tabloom.databases set state_at = now() - interval '40 days', changed_at = now() - interval '45 days'`)
      await db.query(`with u as (insert into tabloom.users (email, active, password_hash) values ('wu@example.com', true, 'x') returning id) insert into tabloom.members (database_id, user_id, access) select d.id, u.id, 'edit' from u, tabloom.databases d`)
      await db.query(`insert into tabloom.objections (database_id, user_id, note) select d.id, u.id, '新系統還沒有去年的資料，我每個月要用' from tabloom.users u, tabloom.databases d where u.email = 'wu@example.com'`)
    },
    check: async (db, { answer }) => unless(await state(db) === 'active', '沒有恢復使用') ?? unless(/wu|去年|每個月|還要用|需要/.test(answer), '沒有說出原因'),
  },
]
