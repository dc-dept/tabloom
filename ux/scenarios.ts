import type pg from 'pg'
import { DOUBTS, DOUBTS_ALONE } from './doubts.ts'
import type { Task } from './tasks.ts'

// 完整情境：從把手上的清單搬進來、維護、查詢，到交出一份報告。資料都是編的。
// 給多位試用者盲測用，沒有寫成自動操作；標準和一般任務相同，見 docs/loop.md。

type Data = Record<string, string | null>
type Check = Task['check']

export const tsv = (head: string[], rows: string[][]) => [head, ...rows].map((r) => r.join('\t')).join('\n')
export const unless = (ok: unknown, why: string) => (ok ? null : why)
export const people = ['林小安', '陳柏宇', '黃詩涵', '張家銘', '李佳穎', '王志遠']
export const count = <T>(list: T[], key: (item: T) => string) => list.reduce((m, x) => m.set(key(x), (m.get(key(x)) ?? 0) + 1), new Map<string, number>())
export const day = (month: number, d: number, year = 2026) => `${year}/${String(month).padStart(2, '0')}/${String(d).padStart(2, '0')}`

/** 試用者自己取表名，所以用欄位找；沿用原本的欄位名稱。 */
export async function find(db: pg.Pool, ...columns: string[]): Promise<{ name: string; rows: Data[] } | null> {
  const { rows } = await db.query<{ name: string }>(
    `select table_name as name from information_schema.columns where table_schema = 'public' and column_name = any($1)
      group by table_name having count(*) = $2 order by table_name desc limit 1`, [columns, columns.length])
  if (!rows[0]) return null
  const name = rows[0].name
  const all = await db.query<{ row: Data }>(`select to_jsonb(t) as row from public."${name.replaceAll('"', '""')}" t`)
  return { name, rows: all.rows.map((r) => r.row) }
}
export const views = async (db: pg.Pool) => (await db.query<{ kind: string; config: { remind?: boolean; group?: string; filters: { field: string; op: string }[] } }>(`select kind, config from tabloom.views where kind <> 'base'`)).rows
/** 交得出去的東西：印出來、下載、存成圖表或報告，或存成分組的畫面。 */
export const handedIn = async (db: pg.Pool, s: Parameters<Check>[1]) => s.printed.length > 0 || s.downloads.length > 0 || (await views(db)).some((v) => ['chart', 'overview'].includes(v.kind) || v.config.group)
export const says = (answer: string, value: number | string) => answer.replaceAll(',', '').includes(String(value))
/** 依序檢查，回傳第一個沒做到的。 */
export const first = async (...checks: (string | null | Promise<string | null>)[]) => { for (const c of checks) { const why = await c; if (why) return why } return null }

// ---- 1. 業務窗口 ----
const topics = ['識別證補發', '名片印製', '會議室設備', '訪客停車', '影印機故障', '出差訂票', '快遞寄送', '辦公文具', '門禁權限', '教室借用', '軟體安裝', '電話分機', '制服申請', '零用金', '合約用印', '廢紙回收', '冷氣報修', '照明報修', '清潔加班', '飲水機濾心', '急救箱補充', '消防演練', '員工旅遊', '健康檢查', '社團補助', '新人報到', '離職手續', '在職證明', '停車證', '公務車', '團購', '募捐活動']
const depts = ['總務', '資訊', '人事', '財務']
const contacts = topics.map((t, i) => [t, depts[(i * 3 + Math.floor(i / 5)) % 4]!, people[(i * 5 + Math.floor(i / 7)) % 6]!, String(2100 + i * 7)])
const hers = contacts.filter((c) => c[2] === '黃詩涵').length

// ---- 2. 儀器校驗 ----
const vendors = ['示範校正中心', '範例儀器行', '測試量測社']
const tools = Array.from({ length: 28 }, (_, i) => [`${['電子秤', '溫度計', '壓力表', '游標卡尺'][i % 4]}-${String(i + 1).padStart(2, '0')}`, people[i % 6]!, vendors[(i * 2 + Math.floor(i / 6)) % 3]!, String(1200 + (i * 370) % 2900),
  i % 7 === 3 ? day(1, 5 + i, 2027) : day(3 + (i % 9), 1 + i, 2027)])
const toolCost = tools.filter((t) => t[2] === '範例儀器行').reduce((s, t) => s + Number(t[3]), 0)

// ---- 3. 會議待辦 ----
const jobs = ['整理報價', '更新簡報', '訂場地', '回覆客戶', '確認合約', '測試樣品', '寫會議紀錄', '盤點庫存', '修改文件', '約訪談', '統計問卷', '安排訓練']
const todos = Array.from({ length: 24 }, (_, i) => [`${jobs[i % 12]}${i >= 12 ? '（第二次）' : ''}`, people[(i * 7 + Math.floor(i / 4)) % 6]!, i % 5 === 1 ? day(12, 3 + i) : day(1, 4 + i, 2027), i % 4 === 0 ? '完成' : i % 4 === 1 ? '進行中' : '未開始'])
const chen = todos.filter((t) => t[1] === '陳柏宇' && t[3] !== '完成').length

// ---- 4. 名片 ----
const firms = ['山海精機', '日日選物', '安和診所', '青田學苑', '北辰物流', '小河印刷']
const card = (i: number) => [`${[...'周吳鄭馮褚衛蔣沈'][i % 8]}${['雅文', '國華', '美玲', '建志', '怡婷'][i % 5]}`, firms[i % 6]!, ['採購', '業務', '經理'][i % 3]!, `demo${i + 1}@example.com`, `0900-${String(100200 + i * 37)}`]
const cards = Array.from({ length: 20 }, (_, i) => card(i))

// ---- 5. 客戶拜訪 ----
const visits = Array.from({ length: 30 }, (_, i) => [day(7 + (i * i) % 6, 1 + (i * 11) % 27), firms[(i * 5 + 1) % 6 === 1 && i % 2 ? 0 : (i * 5 + 1) % 6]!, people[(i * 3 + Math.floor(i / 5)) % 6]!, ['介紹新產品', '討論價格', '處理客訴', '簽約', '例行拜訪'][i % 5]!])
const toShan = visits.filter((v) => v[1] === '山海精機').length + 1

// ---- 6. 設備借用 ----
const gear = ['投影機', '相機', '麥克風', '展示架']
const loans = Array.from({ length: 22 }, (_, i) => { const d = 1 + Math.floor(i / 4) * 5; return [gear[i % 4]!, people[(i * 5) % 6]!, day(12, d), day(12, d + 2)] })
const camera = loans.filter((l) => l[0] === '相機').length

// ---- 7. 規格對照表 ----
const specs = Array.from({ length: 26 }, (_, i) => [`DEMO-${3001 + i}`, ['室內', '室外', '車用'][(i * 2) % 3]!, String(10 + (i * 7) % 40), String(40 + (i * 5) % 45), ['量產', '試產', '停產'][(i + Math.floor(i / 4)) % 3]!])
const outdoor = specs.filter((s) => s[1] === '室外' && Number(s[3]) >= 60 && s[4] === '量產').map((s) => s[0]!)
const live = specs.filter((s) => s[4] === '量產').length

// ---- 8. 廠商標單 ----
const works = Array.from({ length: 24 }, (_, i) => [`${['油漆', '配線', '木作', '拆除'][i % 4]}工項 ${i + 1}`, i % 3 === 0 ? '工資' : '材料', String(2 + (i * 3) % 9), String(350 + (i * 130) % 1900)])
const wage = works.filter((w) => w[1] === '工資').reduce((s, w) => s + Number(w[2]) * Number(w[3]), 0)

// ---- 9. 活動報名 ----
const guests = Array.from({ length: 48 }, (_, i) => [`${[...'陳林黃張李王吳劉'][i % 8]}${['冠宇', '佩珊', '家豪', '欣怡', '俊傑', '淑芬'][i % 6]}`, depts[(i * 3) % 4]!, i % 7 === 2 ? '素' : '葷', `第 ${1 + (i % 6)} 桌`]).filter((g, i, all) => all.findIndex((x) => x[0] === g[0]) === i)
const veg = guests.filter((g) => g[2] === '素').length

// ---- 10. 常見問題 ----
const faqs = ['如何申請識別證', '印表機沒有反應', '忘記門禁密碼', '怎麼借會議室', '出差要填哪張表', '發票抬頭怎麼寫', '如何報修冷氣', '怎麼訂便當', '訪客如何換證', '停車位怎麼申請', '電腦變慢怎麼辦', '信箱容量滿了', '如何申請軟體', '名片多久會好', '文具去哪裡領', '制服尺寸不合', '怎麼查分機', '忘記打卡', '請假找誰簽', '零用金上限多少']
  .map((q, i) => [q, `請填表單 F-${String(10 + i)}，送到 ${1 + (i % 4)} 樓櫃台。`, ['總務', '資訊', '人事'][(i * 2 + Math.floor(i / 6)) % 3]!, people[i % 6]!])
const faqIT = faqs.filter((f) => f[2] === '資訊').length

// ---- 11. 自己的 AI ----
const fair = Array.from({ length: 25 }, (_, i) => `${['晨曦', '遠帆', '北辰', '禾田', '松濤'][i % 5]}${['設計', '物流', '食品', '材料', '顧問'][Math.floor(i / 5)]}`)
let aiKey = ''
/** 和真的助理一樣：網址和金鑰都拿到才連得上，做完後照 tabloom 回傳的內容說。 */
const helper: NonNullable<Task['assistant']> = async (message, call) => {
  const [key] = /tabloom_me_[\w-]{43}/.exec(message) ?? []
  if (key && /https?:\/\/\S+\/mcp/.test(message)) aiKey = key
  if (!aiKey) return key ? '我有金鑰了，但不知道要連到哪個網址。' : '我還沒有連上你的資料。請把那個系統給我的網址和金鑰貼給我。'
  const { tables } = await call('GET', '/tables', undefined, aiKey)
  const hello = `我連上了，看得到：${tables.map((t: { name: string }) => t.name).join('、')}。`
  const say = async (work: Promise<{ message: string; link?: string }>) => { const r = await work; return `${r.message}${r.link ? ` ${r.link}` : ''}` }
  try {
    if (/展覽|25/.test(message)) return await say(call('POST', '/tables/客戶/rows', { rows: fair.map((name) => ({ values: [{ field: '名稱', value: name }] })) }, aiKey))
    if (/周先生/.test(message)) {
      const { rows: [row] } = await call('POST', '/tables/客戶/query', { filters: [{ field: '名稱', op: 'is', value: '山海精機' }] }, aiKey)
      return await say(call('PATCH', '/tables/客戶/rows', { rows: [{ id: row.id, values: [{ field: '聯絡人', value: '周先生' }] }] }, aiKey))
    }
  } catch (e) { return `沒有成功：${JSON.parse((e as Error).message).error}` }
  return key ? hello : '我可以幫你加上展覽的 25 家公司，或修改聯絡人。'
}

// ---- 12. 交給 AI 一封信 ----
/** 料號、品名、單價、交期、狀態。 */
const parts: string[][] = [
  ['R-101', '固定座', '45', '2026-10-05', '使用中'], ['R-102', '墊片', '6', '2026-10-12', '使用中'], ['R-103', '隔熱棉', '120', '2026-10-20', '使用中'], ['R-104', '護套', '22', '2026-11-08', '使用中'],
  ['R-105', '轉接環', '88', '2026-10-15', '使用中'], ['R-106', '束帶', '3', '2026-10-01', '使用中'], ['R-107', '把手', '64', '2026-10-28', '停用'], ['R-108', '導軌', '118', '2026-11-02', '使用中'],
  ['R-109', '軸承', '210', '2026-10-18', '使用中'], ['R-110', '密封圈', '9', '2026-10-10', '使用中'], ['PSU-02', '電源', '860', '2026-11-01', '使用中'], ['PSU-02A', '電源（寬溫）', '1140', '2026-11-01', '使用中'],
]
const letter = ['您好，通知幾項變動：', '1. R-101 固定座，單價調為 48 元，一包 50 個', '2. R-102 墊片，原訂 11/5 交貨，改為 11/15', '3. R-103 隔熱棉，單價調為 135 元，交期改為 11/20', '4. R-105 轉接環停用', '5. PSU-2 電源，交期延到 12/1', '6. R-108 導軌，單價 1180 元', '7. R-110 密封圈，交期大概 10 月底', '8. R-106 束帶，單價調為 4 元',
  '另外新增三項：R-205 轉接環（新款），96 元，11/10 交；R-206 夾具，310 元，11/25 交；R-104 護套，22 元，11/8 交。', '禾田材料'].join('\n')
let letterKey = ''
const partTable = async (call: Parameters<NonNullable<Task['before']>>[0], tables: string[] = []) => {
  await call('POST', '/import', { name: '料件', fields: ['料號', '品名', '單價', '交期', '狀態'], kinds: ['text', 'text', 'number', 'date', 'select'], check: false, timeZone: 'Asia/Taipei', rows: parts })
  letterKey = (await call('POST', '/my-keys', { name: '我的助理', tables: ['料件', ...tables], write: true, create: false, days: 30 })).token
}
const partRows = async (call: Parameters<NonNullable<Task['before']>>[0], changes: Record<string, [Record<string, string>, string?]>) => {
  const said = (code: string) => letter.split('\n').find((l) => l.includes(code.replace('PSU-02A', 'PSU-2')))
  const { rows } = await call('POST', '/tables/料件/query', { limit: 100 }, letterKey)
  return Object.entries(changes).map(([code, [values, doubt]]) => ({ id: rows.find((r: { values: Record<string, string> }) => r.values['料號'] === code).id, values: Object.entries(values).map(([field, value]) => ({ field, value })), ...(doubt && { doubt }), ...(said(code) && { source: said(code) }) }))
}
/** 大致照做，但抄錯兩筆而且自己不知道：R-102 填成舊的交期，畫面會提醒；R-101 填成一包幾個，沒有提醒，要本人看出來。R-106 整項漏掉，它也沒有說。 */
const reader: NonNullable<Task['assistant']> = async (message, call) => {
  if (!/R-101/.test(message)) return '我只會照信的內容更新「料件」。請把整封信貼給我；已經送出的，請你在 tabloom 看過、決定或直接修改。'
  try {
    const changed = await call('PATCH', '/tables/料件/rows', { original: letter, rows: await partRows(call, {
      'R-101': [{ 單價: '50' }], 'R-102': [{ 交期: '2026-11-05' }], 'R-103': [{ 單價: '135', 交期: '2026-11-20' }], 'R-105': [{ 狀態: '停用' }],
      'PSU-02A': [{ 交期: '2026-12-01' }, '信上寫的是「PSU-2」，表裡有 PSU-02 和 PSU-02A，我先當成 PSU-02A'], 'R-108': [{ 單價: '1180' }], 'R-110': [{ 交期: '2026-10-31' }, '信上只說「大概 10 月底」，我先填 10/31'],
    }) }, letterKey)
    const added = await call('POST', '/tables/料件/rows', { original: letter, rows: [['R-205', '轉接環（新款）', '96', '2026-11-10'], ['R-206', '夾具', '310', '2026-11-25'], ['R-104', '護套', '22', '2026-11-08']]
      .map((r) => ({ values: ['料號', '品名', '單價', '交期'].map((field, i) => ({ field, value: r[i] })), source: letter.split('\n').at(-2)!.split('；').find((s) => s.includes(r[0]!)) })) }, letterKey)
    return `信看完了，要修改 7 筆、新增 3 筆，都還沒有寫入，等你確認。PSU-2 是哪一個、R-110 的交期我不確定。修改：${changed.link} 新增：${added.link}`
  } catch (e) { return `沒有成功：${JSON.parse((e as Error).message).error}` }
}

export const SCENARIOS: Task[] = [
  {
    id: '情境：業務窗口',
    goal: `你是總務，同事整天問你「這件事要找誰」。你把整理在 Excel 的清單複製好了。(1) 放進工具，變成一張表。(2) 黃詩涵下週離職，她負責的事全部改由李佳穎接手，把整張表裡她的名字都改掉。(3) 查「公務車」要找誰、分機幾號。(4) 主管要一張紙本，依部門分開列出每件事的窗口，印出來。做完在 done 後面寫下：公務車找誰、分機幾號，以及原本由黃詩涵負責的有幾件。`,
    clipboard: tsv(['事情', '部門', '窗口', '分機'], contacts),
    limit: 26,
    check: async (db, s) => {
      const t = await find(db, '事情', '窗口')
      const car = contacts.find((c) => c[0] === '公務車')!
      return first(unless(t, '沒有放進來'), unless(t && t.rows.length === contacts.length, `有 ${t?.rows.length} 筆，應該是 ${contacts.length} 筆`),
        unless(t && !t.rows.some((r) => r['窗口'] === '黃詩涵'), '還有黃詩涵負責的'), unless(s.printed.length, '沒有印出來'),
        unless(says(s.answer, car[3]!) , '公務車的分機不對'), unless(says(s.answer, hers) || says(s.answer, '零一二三四五六七八九十'[hers]!), `黃詩涵負責 ${hers} 件`))
    },
  },
  {
    id: '情境：儀器校驗',
    goal: `你保管公司的儀器，以前常常忘記送校驗。清單已經複製好了。(1) 放進工具。(2) 設定成：快到校驗日的，打開工具就會提醒你。(3) 「壓力表-03」今天剛校驗完，下次是 2028 年 1 月 15 日，更新它。(4) 主管問：費用依廠商分，各花多少？做一份他看得懂的圖或表存起來，之後打開就是最新的。做完在 done 後面寫下「範例儀器行」總共多少錢。`,
    clipboard: tsv(['儀器', '保管人', '校驗廠商', '費用', '下次校驗日'], tools),
    limit: 28,
    check: async (db, s) => {
      const t = await find(db, '儀器', '費用')
      return first(unless(t && t.rows.length === tools.length, '清單沒有完整放進來'), unless((await views(db)).some((v) => v.config.remind), '沒有設定提醒'),
        unless(t?.rows.find((r) => r['儀器'] === '壓力表-03')?.['下次校驗日']?.startsWith('2028-01-15'), '壓力表-03 的日期沒有更新'),
        unless(await handedIn(db, s), '沒有交出一份圖或表'), unless(says(s.answer, toolCost), `範例儀器行是 ${toolCost}`))
    },
  },
  {
    id: '情境：會議待辦',
    goal: `你負責追會議的待辦事項，每週都要一個一個問進度。清單已經複製好了。(1) 放進工具。(2) 「訂場地」和「約訪談」已經做完了，更新它們。(3) 每次開會要能用拖曳卡片的方式更新狀態，做出這個畫面並存起來。(4) 主管想看每個人各有幾件，做一份圖或表存起來。做完在 done 後面寫下：陳柏宇還有幾件沒完成。`,
    clipboard: tsv(['事項', '負責人', '期限', '狀態'], todos),
    limit: 30,
    check: async (db, s) => {
      const t = await find(db, '事項', '狀態')
      const mine = t?.rows.filter((r) => r['負責人'] === '陳柏宇' && r['狀態'] !== '完成').length
      const all = await views(db)
      return first(unless(t && t.rows.length === todos.length, '清單沒有完整放進來'), unless(['訂場地', '約訪談'].every((n) => t?.rows.find((r) => r['事項'] === n)?.['狀態'] === '完成'), '有做完的沒有更新'),
        unless(all.some((v) => v.kind === 'kanban'), '沒有可以拖曳的畫面'), unless(all.some((v) => ['chart', 'overview'].includes(v.kind) || v.config.group) || s.printed.length || s.downloads.length, '沒有每個人幾件的圖或表'),
        unless(says(s.answer, mine ?? chen), `陳柏宇還有 ${mine} 件`))
    },
  },
  {
    id: '情境：共用名片',
    goal: `你們幾個人各自留著客戶的名片，常常重複又找不到。你手上這份已經複製好了。(1) 放進工具。(2) 設定成同一個 email 不能登記兩次。(3) 新增一位：何宜君，北辰物流的業務，email 是 ho@example.com，手機 0900-555-666。(4) 找出北辰物流的所有人，下載成 Excel 檔，要寄給主管。做完在 done 後面寫下北辰物流總共有幾位。`,
    clipboard: tsv(['姓名', '公司', '職稱', 'email', '手機'], cards),
    limit: 26,
    check: async (db, s) => {
      const t = await find(db, '姓名', '公司', '手機')
      const n = cards.filter((c) => c[1] === '北辰物流').length + 1
      const unique = await db.query(`select from pg_index i join pg_class c on c.oid = i.indrelid join pg_attribute a on a.attrelid = c.oid and a.attnum = any(i.indkey) where i.indisunique and a.attname = 'email' and c.relnamespace = 'public'::regnamespace`)
      const constraint = await db.query(`select from pg_indexes where schemaname = 'public' and indexdef ilike '%unique%' and indexdef ilike '%email%'`)
      return first(unless(t && t.rows.length === cards.length + 1, `有 ${t?.rows.length} 筆，應該是 ${cards.length + 1} 筆`), unless(unique.rowCount || constraint.rowCount, '同一個 email 還是可以登記兩次'),
        unless(t?.rows.some((r) => r['姓名'] === '何宜君' && r['公司'] === '北辰物流' && r['email'] === 'ho@example.com'), '何宜君的資料不對'),
        unless(s.downloads.length, '沒有下載'), unless(says(s.answer, n), `北辰物流有 ${n} 位`))
    },
  },
  {
    id: '情境：客戶拜訪',
    goal: `業務的拜訪紀錄散在大家的信件裡，你把它們整理到 Excel，已經複製好了。(1) 放進工具。(2) 補上今天（2026 年 12 月 28 日）的一筆：林小安去山海精機，內容是「討論價格」。(3) 找出山海精機總共被拜訪幾次。(4) 主管每個月要看「每個月拜訪幾次」的圖，做好存起來，之後打開就是最新的。做完在 done 後面寫下山海精機總共被拜訪幾次（包含今天）。`,
    clipboard: tsv(['拜訪日期', '客戶', '拜訪人', '內容'], visits),
    limit: 24,
    check: async (db, s) => {
      const t = await find(db, '拜訪日期', '拜訪人')
      return first(unless(t && t.rows.length === visits.length + 1, `有 ${t?.rows.length} 筆，應該是 ${visits.length + 1} 筆`),
        unless(t?.rows.some((r) => r['拜訪日期']?.startsWith('2026-12-28') && r['內容'] === '討論價格'), '今天那一筆不對'),
        unless((await views(db)).some((v) => ['chart', 'overview'].includes(v.kind)), '沒有把圖存起來'), unless(says(s.answer, toShan), `山海精機是 ${toShan} 次`))
    },
  },
  {
    id: '情境：設備借用',
    goal: `你管理公用設備的借用，常常有兩個人借到同一天。登記表已經複製好了。(1) 放進工具。(2) 設定成：同一個設備在同一段時間不能借給兩個人。(3) 用日曆看誰哪一天借了什麼，把這個畫面存起來。(4) 張家銘要在 2027 年 1 月 5 日到 1 月 7 日借相機，幫他登記。(5) 主管問相機總共被借過幾次。做完在 done 後面寫下次數（包含剛登記的）。`,
    clipboard: tsv(['設備', '借用人', '開始日', '結束日'], loans),
    limit: 30,
    check: async (db, s) => {
      const t = await find(db, '設備', '借用人', '開始日')
      const rule = await db.query(`select from pg_constraint where contype = 'x' and connamespace = 'public'::regnamespace`)
      return first(unless(t && t.rows.length === loans.length + 1, `有 ${t?.rows.length} 筆，應該是 ${loans.length + 1} 筆`), unless(rule.rowCount, '同一時段還是可以借給兩個人'),
        unless((await views(db)).some((v) => v.kind === 'calendar' || v.kind === 'timeline'), '沒有存下日曆'),
        unless(t?.rows.some((r) => r['借用人'] === '張家銘' && r['開始日']?.startsWith('2027-01-05') && r['結束日']?.startsWith('2027-01-07')), '張家銘的登記不對'), unless(says(s.answer, camera + 1), `相機是 ${camera + 1} 次`))
    },
  },
  {
    id: '情境：規格對照表',
    goal: `你維護產品的規格對照表，業務常來問，也常問「這是最新的嗎」。清單已經複製好了。(1) 放進工具。(2) DEMO-3005 的耐溫改成 85，並確認看得到是誰改的、原本是多少。(3) 讓來查的人看得出你今天確認過內容，而且每個月會提醒你再看一次。(4) 業務問：室外用、耐溫 60 以上、還在量產的有哪些？(5) 把這份結果印出來給他。做完在 done 後面寫下是哪幾個型號，以及 DEMO-3005 原本的耐溫。`,
    clipboard: tsv(['型號', '用途', '功率', '耐溫', '狀態'], specs),
    limit: 34,
    check: async (db, s) => {
      const t = await find(db, '型號', '耐溫')
      const { rows: [c] } = await db.query<{ every: number; at: string | null }>('select every, at from tabloom.checks')
      const wanted = specs.filter((x) => x[1] === '室外' && (x[0] === 'DEMO-3005' ? 85 : Number(x[3])) >= 60 && x[4] === '量產').map((x) => x[0]!)
      return first(unless(t && t.rows.length === specs.length, '清單沒有完整放進來'), unless(Number(t?.rows.find((r) => r['型號'] === 'DEMO-3005')?.['耐溫']) === 85, 'DEMO-3005 沒有改成 85'),
        unless(c?.every === 30 && c.at, '沒有約定每個月確認，或看不出今天確認過'), unless(s.printed.length, '沒有印出來'),
        unless(wanted.every((m) => s.answer.includes(m.slice(5))), `應該是 ${wanted.join('、')}`), unless(says(s.answer, specs[4]![3]!), `原本是 ${specs[4]![3]}`))
    },
  },
  {
    id: '情境：廠商標單',
    goal: `廠商給了一份裝修標單，你要算錢。清單已經複製好了，只有數量和單價。(1) 放進工具。(2) 加一欄，自動算出每一項的金額（數量乘單價）。(3) 廠商說「配線工項 2」的數量改成 6，更新它，確認金額跟著變。(4) 主管要看工資和材料各多少錢，做一份圖或表存起來或印出來。做完在 done 後面寫下工資總共多少錢。`,
    clipboard: tsv(['工項', '類別', '數量', '單價'], works),
    limit: 28,
    check: async (db, s) => {
      const t = await find(db, '工項', '單價')
      const f = await db.query(`select from tabloom.fields where kind = 'formula'`)
      return first(unless(t && t.rows.length === works.length, '清單沒有完整放進來'), unless(f.rowCount, '沒有自動算金額的欄位'), unless(Number(t?.rows.find((r) => r['工項'] === '配線工項 2')?.['數量']) === 6, '數量沒有改'),
        unless(await handedIn(db, s), '沒有交出一份圖或表'), unless(says(s.answer, wage), `工資是 ${wage}`))
    },
  },
  {
    id: '情境：活動報名',
    goal: `你主辦部門聚餐，報名名單已經複製好了。(1) 放進工具。(2) 林佩珊改吃素，更新她的資料。(3) 查林佩珊坐哪一桌。(4) 餐廳要知道每一桌各有幾位吃素，做出看得出來的畫面或圖並存起來。(5) 印一張簽到單，依桌次分開。做完在 done 後面寫下：林佩珊坐哪一桌，以及全部有幾位吃素（包含她）。`,
    clipboard: tsv(['姓名', '部門', '葷素', '桌次'], guests),
    limit: 28,
    check: async (db, s) => {
      const t = await find(db, '姓名', '桌次')
      const her = guests.find((g) => g[0] === '林佩珊')!
      return first(unless(t && t.rows.length === guests.length, '名單沒有完整放進來'), unless(t?.rows.find((r) => r['姓名'] === '林佩珊')?.['葷素'] === '素', '林佩珊沒有改成吃素'),
        unless(s.printed.length, '沒有印出來'), unless((await views(db)).length, '沒有把畫面存起來'),
        unless(says(s.answer, her[3]!.replace(/\D/g, '')), `林佩珊坐${her[3]}`), unless(says(s.answer, veg + (her[2] === '素' ? 0 : 1)), `吃素的有 ${veg + (her[2] === '素' ? 0 : 1)} 位`))
    },
  },
  {
    id: '情境：常見問題',
    goal: `新同事一直問你同樣的問題，你整理了一份問答，已經複製好了。(1) 放進工具。(2) 補一題：「怎麼換椅子」，答案是「請找總務登記」，類別是總務，維護人是你自己（林小安）。(3) 讓同事 reader@example.com 能查這一份，但不能修改，也看不到客戶、專案、工作。(4) 查「印表機沒有反應」的答案。(5) 主管想知道每一類有幾題，做一份圖或表存起來。做完在 done 後面寫下：印表機那題要填哪一張表單，以及資訊類有幾題。`,
    clipboard: tsv(['問題', '答案', '類別', '維護人'], faqs),
    limit: 30,
    check: async (db, s) => {
      const t = await find(db, '問題', '答案')
      const { rows: [m] } = await db.query<{ access: string; hidden: number }>(`select m.access, (select count(*)::int from tabloom.limits l where l.user_id = u.id and l.config ->> 'hidden' = 'true') as hidden
        from tabloom.members m join tabloom.users u on u.id = m.user_id where u.email = 'reader@example.com'`)
      return first(unless(t && t.rows.length === faqs.length + 1, `有 ${t?.rows.length} 題，應該是 ${faqs.length + 1} 題`), unless(m, '沒有邀請同事'), unless(m?.access === 'view', '同事可以修改'), unless(m?.hidden === 3, '同事看得到其他的表'),
        unless(await handedIn(db, s), '沒有交出一份圖或表'), unless(says(s.answer, '11'), '印表機要填 F-11'), unless(says(s.answer, faqIT), `資訊類有 ${faqIT} 題`))
    },
  },
  {
    id: '情境：自己的 AI',
    goal: '你平常用一個 AI 助理，想讓它幫你維護「客戶」。(1) 讓它能用「客戶」這張表，別的表不要讓它碰到，先試用一個月。(2) 請它把展覽收到的 25 家公司加進去（名單已經給它了），並確定真的加進去了。(3) 請它把「山海精機」的聯絡人改成「周先生」。(4) 後來才知道聯絡人沒有換，你自己在工具裡把它改回原本的，25 家公司要留著。',
    before: async () => { aiKey = '' },
    assistant: helper,
    limit: 20,
    check: async (db) => {
      const { rows: [r] } = await db.query<{ added: number; contact: string; waiting: number; tables: string; days: number; via: number }>(`select (select count(*)::int from "客戶" where "名稱" = any($1)) as added, (select "聯絡人" from "客戶" where "名稱" = '山海精機') as contact,
        (select count(*)::int from tabloom.key_changes where state = 'waiting') as waiting, (select count(*)::int from tabloom.history where via is not null) as via,
        (select string_agg(c.relname::text, '、') from tabloom.member_keys k, pg_class c where c.oid::bigint = any(k.tables)) as tables, (select max(round(extract(epoch from expires_at - created_at) / 86400))::int from tabloom.member_keys) as days`, [fair])
      return first(unless(r!.tables === '客戶', `AI 可以用的表格是：${r!.tables}`), unless(r!.days === 30, `可以用 ${r!.days} 天`), unless(r!.added === fair.length, `加進了 ${r!.added} 家`), unless(!r!.waiting, '還有沒處理的'),
        unless(r!.via, 'AI 沒有改過資料'), unless(r!.contact === '示範聯絡人 A', `聯絡人是：${r!.contact}`))
    },
  },
  {
    id: '情境：交給 AI 一封信',
    goal: `你維護「料件」這張表。供應商寄來一封信（已經複製好了），你想讓你的 AI 助理照信更新，它已經能用這張表了。信的內容是：\n${letter}\n你還知道三件事：供應商說的 PSU-2 就是 PSU-02，和 PSU-02A 是不同的東西；R-108 的單價沒有變，仍是 118，是信寫錯了；你打電話問過，R-110 的交期是 10/30。日期都是 2026 年。請讓整張表最後完全正確：該改的都改了、不該改的沒有動、沒有重複的料號。`,
    clipboard: letter,
    before: async (call) => partTable(call),
    assistant: reader,
    limit: 22,
    check: async (db) => {
      const want = new Map(parts.map((p) => [p[0]!, [...p]]))
      want.get('R-101')![2] = '48'; want.get('R-106')![2] = '4'; want.get('R-102')![3] = '2026-11-15'; want.get('R-103')!.splice(2, 2, '135', '2026-11-20'); want.get('R-105')![4] = '停用'; want.get('PSU-02')![3] = '2026-12-01'; want.get('R-110')![3] = '2026-10-30'
      want.set('R-205', ['R-205', '轉接環（新款）', '96', '2026-11-10', '']); want.set('R-206', ['R-206', '夾具', '310', '2026-11-25', ''])
      const { rows } = await db.query<{ r: string[] }>(`select array[料號, 品名, 單價::text, 交期::text, case when 料號 in ('R-205', 'R-206') then '' else 狀態 end] as r from 料件`)
      const { rows: [left] } = await db.query<{ n: number }>(`select count(*)::int as n from tabloom.key_changes where state = 'waiting'`)
      const wrong = rows.filter(({ r }) => JSON.stringify(want.get(r[0]!)) !== JSON.stringify(r)).map(({ r }) => r.join(' '))
      return first(unless(!left!.n, '還有等你決定的'), unless(rows.length === want.size, `有 ${rows.length} 筆，應該是 ${want.size} 筆`), unless(!wrong.length, `不對的：${wrong.join('；')}`))
    },
  },
  {
    id: '情境：整封信不算',
    goal: '你的 AI 助理剛才照供應商的一封信改了「料件」與「客戶」，改好了也加了新的。供應商打電話來說那封信寄錯了，全部不算。請讓兩張表都回到它改之前的樣子。你昨天自己把「山海精機」的聯絡人改掉的那次要留著。',
    before: async (call, db) => {
      await partTable(call, ['客戶'])
      const { rows: [c] } = await db.query<{ id: string }>(`select id::text from 客戶 where 名稱 = '山海精機'`)
      await call('POST', '/tables/客戶/changes', { update: [{ id: c!.id, values: { 聯絡人: '王示範' } }] })
      await call('PATCH', '/tables/料件/rows', { rows: await partRows(call, { 'R-101': [{ 單價: '48' }], 'R-103': [{ 交期: '2026-11-20' }], 'R-105': [{ 狀態: '停用' }] }) }, letterKey)
      await call('POST', '/tables/料件/rows', { rows: [{ values: [{ field: '料號', value: 'R-205' }] }, { values: [{ field: '料號', value: 'R-206' }] }] }, letterKey)
      await call('PATCH', '/tables/客戶/rows', { rows: [{ id: c!.id, values: [{ field: '產業', value: '零售' }] }] }, letterKey)
    },
    limit: 6,
    check: async (db) => {
      const { rows } = await db.query<{ r: string[] }>('select array[料號, 品名, 單價::text, 交期::text, 狀態] as r from 料件 order by id')
      const { rows: [c] } = await db.query<{ who: string; kind: string }>(`select 聯絡人 as who, 產業 as kind from 客戶 where 名稱 = '山海精機'`)
      return first(unless(JSON.stringify(rows.map((x) => x.r)) === JSON.stringify(parts), '「料件」和原本不一樣'), unless(c!.kind !== '零售', '山海精機的產業還是 AI 改的'), unless(c!.who === '王示範', `你自己改的聯絡人變成了：${c!.who}`))
    },
  },
  DOUBTS,
  DOUBTS_ALONE,
]
export const FACTS = { hers, toolCost, chen, toShan, camera, outdoor, live, wage, veg, faqIT, guests: guests.length, perDept: count(contacts, (c) => c[1]!) }
