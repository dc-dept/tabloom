import { randomBytes } from 'node:crypto'
import type pg from 'pg'
import type { Task } from './tasks.ts'

const rows = async <T extends pg.QueryResultRow>(db: pg.Pool, sql: string) => (await db.query<T>(sql)).rows
const unless = (ok: unknown, why: string) => (ok ? null : why)
const pdf = (title: string) => Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\n%${title} ${randomBytes(400).toString('hex')}\ntrailer<</Root 1 0 R>>\n%%EOF`)

const tools: Task['before'] = async (call) => {
  await call('POST', '/tables', { name: '工具', fields: [{ name: '品名', kind: 'text' }, { name: '型號', kind: 'text' }, { name: '保管人', kind: 'text' }] })
  for (const [品名, 型號, 保管人] of [['電鑽', 'DR-18', '王小明'], ['砂輪機', 'GR-100', '林志明'], ['雷射測距儀', 'LM-40', '黃雅婷']]) await call('POST', '/tables/工具/rows', { values: { 品名, 型號, 保管人 } })
}
const arriving: Task['before'] = async (call) => {
  await call('POST', '/tables', { name: '入庫紀錄', fields: [{ name: '品名', kind: 'text' }, { name: '數量', kind: 'number' }] })
  await call('POST', '/tables', { name: '進貨單', fields: [{ name: '品名', kind: 'text' }, { name: '數量', kind: 'number' }, { name: '進度', kind: 'select', options: ['已下單', '運送中', '已到貨'] }] })
  for (const [品名, 數量, 進度] of [['手套', 200, '運送中'], ['安全帽', 30, '已下單'], ['反光背心', 50, '運送中']]) await call('POST', '/tables/進貨單/rows', { values: { 品名, 數量, 進度 } })
}
const projectOf = async (db: pg.Pool, name: string) => (await db.query<{ id: string }>('select id::text from public."專案" where "名稱" = $1', [name])).rows[0]!.id

/** 今晚一起合併的功能，放在一起時一般人做不做得到。 */
export const MIXED: Task[] = [
  {
    id: '附上規格書',
    goal: '你管公司的工具。同事常來問你要說明書，你想讓大家自己在「工具」清單裡就拿得到。電鑽的說明書在桌面上，叫「電鑽說明書.pdf」。請把它跟電鑽放在一起，之後其他工具也可以這樣放。',
    files: { '電鑽說明書.pdf': pdf('drill') },
    limit: 9, before: tools,
    async check(db) {
      const having = (await rows<{ row: Record<string, unknown> }>(db, 'select to_jsonb(t) as row from public."工具" t')).map((r) => r.row).filter((r) => Object.values(r).some((v) => /tabloom:file\/.*電鑽說明書\.pdf/.test(String(v))))
      return unless(having.length === 1, '沒有放進檔案') ?? unless(having[0]!['品名'] === '電鑽', '放到別的工具了')
    },
  },
  {
    id: '到貨不用再抄一次',
    goal: '每次「進貨單」的東西到了，你都要把進度改成已到貨，再到「入庫紀錄」抄一次品名和數量，常常忘記。請讓它以後自己加好。設定好以後，手套真的到了，請登記，並確認入庫紀錄裡有手套 200。',
    limit: 14, before: arriving,
    async check(db) {
      const made = await rows<{ 品名: string; 數量: string }>(db, 'select "品名", "數量"::text from public."入庫紀錄"')
      const [first] = await rows<{ active: boolean }>(db, 'select active from tabloom.automations')
      return unless(first?.active, '沒有設定自動新增') ?? unless(made.length === 1, `入庫紀錄有 ${made.length} 筆`) ?? unless(made[0]!.品名 === '手套' && Number(made[0]!.數量) === 200, '品名或數量不對')
    },
  },
  {
    id: '三張表排在一起',
    goal: '主管想要一張清單：每一件工作，旁邊直接看得到它是哪個專案、專案的預算、以及是哪個客戶的。這些現在分在三張表裡。請做出來，讓主管下次打開還在。最後把「錄製示範課程」是哪個客戶的寫在 done 後面。',
    limit: 14,
    async check(db, { answer }) {
      const views = await rows<{ config: object }>(db, `select config from tabloom.views where config::text like '%預算%'`)
      return unless(/青田/.test(answer), '客戶不對') ?? unless(views.length || (await rows(db, `select 1 from tabloom.fields where kind = 'lookup'`)).length, '沒有留下來')
    },
  },
  {
    id: '請同事看這一筆',
    goal: '你在「專案」裡看到「會員系統更新」的預算好像太低，想請同事 mei 確認一下。請直接在這個工具裡、就在這一筆旁邊問 mei，讓 mei 打開就會看到。',
    limit: 7,
    before: async (_, __, colleague) => { await colleague!('mei@example.com') },
    async check(db) {
      const said = await rows<{ row: string; who: string }>(db, `select c.row_id as row, u.email as who from tabloom.comments c join tabloom.comment_readers m on m.comment_id = c.id and m.mentioned join tabloom.users u on u.id = m.user_id`)
      return unless(said.length, '沒有提到同事') ?? unless(said.some((s) => s.who === 'mei@example.com'), '提到別人了')
    },
  },
  {
    id: '有人找我',
    goal: '你早上打開工具，聽說 mei 有事問你，但不知道是哪一筆。請找出來，看看問什麼，並在同一個地方回答：「預算已經確認過，沒有錯」。',
    limit: 7,
    async before(_, db, colleague) {
      const mei = await colleague!('mei@example.com'), [me] = await rows<{ id: string }>(db, `select id::text from tabloom.users where email = 'me@example.com'`)
      await mei('POST', `/tables/專案/rows/${await projectOf(db, '線上課程平台')}/comments`, { text: '@me 這一筆的預算是對的嗎？', to: [{ user: me!.id, mention: true, fields: [] }] })
    },
    async check(db) {
      const [n] = await rows<{ rows: number; said: number }>(db, 'select count(distinct row_id)::int as rows, count(*)::int as said from tabloom.comments')
      return unless(n!.said >= 2, '沒有回答') ?? unless(n!.rows === 1, '回答在別筆')
    },
  },
]
