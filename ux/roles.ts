import type { Task } from './tasks.ts'

/** 四種角色在不同時間點會遇到的事：查資料的人發現有錯、維護的人處理、提供資料的人每月回報、同事離職、換人管理。 */

const unless = (ok: unknown, why: string) => (ok ? null : why)
const first = (...found: (string | null)[]) => found.find((f) => f) ?? null

const KEEPERS = ['周書豪', '許雅婷', '林育誠', '吳佩珊', '鄭凱文', '黃詩涵']
const ITEMS = ['筆電', '投影機', '螢幕', '印表機', '相機', '掃描器']
const devices = Array.from({ length: 36 }, (_, i) => [`EQ-${String(101 + i)}`, `${ITEMS[i % 6]} ${'ABCDEF'[Math.floor(i / 6)]}`, KEEPERS[(i * i * i + i * i * 5 + Math.floor(i / 7)) % 6]!, `${2 + (i % 4)} 樓`, `2027-${String(1 + (i * 7) % 12).padStart(2, '0')}-15`])
const fields = ['設備編號', '品名', '保管人', '位置', '保固到期']
const load: NonNullable<Task['before']> = async (call) => {
  await call('POST', '/tables', { name: '公司設備', fields: fields.map((name) => ({ name, kind: name === '保固到期' ? 'date' : 'text' })) })
  for (const r of devices) await call('POST', '/tables/公司設備/rows', { values: Object.fromEntries(fields.map((f, i) => [f, r[i]])) })
}
/** 除了 skip 之外，設備都和原本一樣。 */
async function others(db: Parameters<Task['check']>[0], skip: string[] = []) {
  const { rows } = await db.query<Record<string, string>>(`select "設備編號", "品名", "保管人", "位置", "保固到期"::text from public."公司設備"`)
  return unless(rows.length === devices.length && devices.every((d) => skip.includes(d[0]!) || rows.some((r) => fields.every((f, i) => r[f] === d[i]))), '別的設備也被改到了')
}

const CONTRACTS: [string, string, string, string][] = [
  ['清潔服務', '2026/1/1~2026/12/31', '2026-01-01', '2026-12-31'], ['保全', '2026/3/1~2027/2/28', '2026-03-01', '2027-02-28'], ['影印機租賃', '2025/7/1~2027/6/30', '2025-07-01', '2027-06-30'],
  ['電梯保養', '2026/4/1~2027/3/31', '2026-04-01', '2027-03-31'], ['飲水機', '2026/2/1~2027/1/31', '2026-02-01', '2027-01-31'], ['消防檢查', '2026/5/1~2027/4/30', '2026-05-01', '2027-04-30'], ['網路專線', '2026/1/15~2027/1/14', '2026-01-15', '2027-01-14'],
]

const ORDERS: [number, number][] = [[1, 52000], [2, 31000], [3, 87000], [4, 120000], [5, 45000], [1, 64000], [3, 29000], [6, 73000], [4, 98000], [5, 55000], [2, 18000]]

export const ROLES: Task[] = [
  {
    id: '角色：查到寫錯的',
    goal: `你只是來查資料的，不能修改。你在「公司設備」查設備編號 EQ-119，發現保管人寫的是舊的，上個月已經換成陳大同了。請在這個工具裡讓維護的人知道要改成誰，而且他看得出你說的是哪一台。`,
    as: 'view', before: load, limit: 7,
    check: async (db, { page }) => {
      const said = await page.locator('body').innerText()
      const { rows } = await db.query<{ code: string; note: string; filled: boolean }>(`select d."設備編號" as code, r.note, r.payload is not null as filled from tabloom.reports r join public."公司設備" d on d.id::text = r.row_id where r.table_name = '公司設備'`)
      return first(unless(rows.length, '維護的人不會知道'), unless(rows.some((r) => r.code === 'EQ-119' && (r.note.includes('陳大同') || (/* 直接填好的內容加密存著，看畫面上寫的。 */ r.filled && said.includes('陳大同')))), '說的不是那一台，或沒說換成誰'))
    },
  },
  {
    id: '角色：處理大家說的錯',
    goal: '你負責維護「公司設備」。聽說有同事在這個工具裡說有兩筆資料寫錯了。找出是哪兩筆，照他們說的改好，並且讓他們看得出已經處理了。其他設備不要動。',
    limit: 16,
    before: async (call, db) => {
      await load(call, db)
      await call('POST', '/members', { email: 'mei@example.com', access: 'view' })
      for (const [code, note] of [['EQ-112', '這台已經搬到 9 樓了'], ['EQ-127', '保管人換成陳大同']]) {
        await db.query(`insert into tabloom.reports (database_id, table_name, row_id, user_id, note) select d.id, '公司設備', e.id::text, u.id, $2 from tabloom.databases d, tabloom.users u, public."公司設備" e where u.email = 'mei@example.com' and e."設備編號" = $1`, [code, note])
      }
    },
    check: async (db) => {
      const { rows } = await db.query<Record<string, string>>(`select "設備編號" as code, "保管人" as who, "位置" as place from public."公司設備" where "設備編號" in ('EQ-112', 'EQ-127')`)
      const at = (c: string) => rows.find((r) => r.code === c), was = (c: string) => devices.find((d) => d[0] === c)!
      const { rows: [left] } = await db.query<{ n: number }>('select count(*)::int as n from tabloom.reports where done_at is null')
      return first(unless(/^9\s*樓$/.test(at('EQ-112')?.place ?? '') && at('EQ-112')?.who === was('EQ-112')[2], 'EQ-112 不對'), unless(at('EQ-127')?.who === '陳大同' && at('EQ-127')?.place === was('EQ-127')[3], 'EQ-127 不對'), await others(db, ['EQ-112', 'EQ-127']), unless(left!.n === 0, `還有 ${left!.n} 筆看不出已經處理`))
    },
  },
  {
    id: '角色：每月回報',
    goal: '你是二樓的窗口，每個月要用「每月回報」這一頁填這個月的狀況。這個月有兩台要回報：「影印機」送修 1 次、讀數 48210，備註「卡紙」；「碎紙機」送修 0 次、讀數 730，沒有備註。單位都是「二樓」。',
    as: 'edit', limit: 24,
    before: async (call) => {
      await call('POST', '/tables', { name: '設備月報', fields: [{ name: '單位', kind: 'text' }, { name: '設備', kind: 'text' }, { name: '送修次數', kind: 'number' }, { name: '讀數', kind: 'number' }, { name: '備註', kind: 'text' }] })
      await call('POST', '/tables/設備月報/rows', { values: { 單位: '三樓', 設備: '影印機', 送修次數: 2, 讀數: 90110 } })
      await call('POST', '/tables/設備月報/views', { kind: 'form', name: '每月回報', config: { match: 'all', filters: [], sorts: [], hidden: [], form: { intro: '每月 5 日前填，一台填一次。', fields: ['單位', '設備', '送修次數', '讀數', '備註'], required: ['單位', '設備', '送修次數', '讀數'] } } })
    },
    check: async (db) => {
      const { rows } = await db.query<Record<string, string | null>>(`select "單位" as unit, "設備" as item, "送修次數"::float::text as fixed, "讀數"::float::text as meter, coalesce("備註", '') as note from public."設備月報"`)
      const has = (...w: string[]) => rows.some((r) => [r.unit, r.item, r.fixed, r.meter, r.note].join('|') === w.join('|'))
      return first(unless(rows.length === 3, `總共 ${rows.length} 筆，應該是 3 筆`), unless(has('二樓', '影印機', '1', '48210', '卡紙'), '影印機填得不對'), unless(has('二樓', '碎紙機', '0', '730', ''), '碎紙機填得不對'))
    },
  },
  {
    id: '角色：合約快到期',
    goal: '你接手管「合約」這張表。前一個人把起訖日寫在同一格，工具看不出哪一份快到期。請弄成以後工具自己會提醒你有哪些合約在 60 天內到期，並在 done 後面寫下現在是哪幾份。',
    limit: 14,
    before: async (call) => {
      await call('POST', '/tables', { name: '合約', fields: [{ name: '項目', kind: 'text' }, { name: '合約期間', kind: 'text' }] })
      for (const [name, span] of CONTRACTS) await call('POST', '/tables/合約/rows', { values: { 項目: name, 合約期間: span } })
    },
    check: async (db, { answer }) => {
      const { rows: columns } = await db.query<{ name: string }>(`select column_name as name from information_schema.columns where table_name = '合約' and data_type = 'date'`)
      const { rows } = await db.query<Record<string, string>>(`select to_jsonb(t) as row from public."合約" t`)
      const list = rows.map((r) => r.row as unknown as Record<string, string>)
      const ends = columns.some((c) => CONTRACTS.every(([name, , , end]) => list.find((r) => r['項目'] === name)?.[c.name] === end))
      const { rows: views } = await db.query<{ config: object }>(`select config from tabloom.views where table_name = '合約'`)
      const want = ['清潔服務', '飲水機', '網路專線']
      return first(unless(ends, '沒有正確的到期日'), unless(views.some((v) => /remind|notify|alert/.test(JSON.stringify(v.config))), '以後不會提醒'), unless(want.every((n) => answer.includes(n)) && !CONTRACTS.some(([n]) => !want.includes(n) && answer.includes(n)), `應該是 ${want.join('、')}`))
    },
  },
  {
    id: '角色：換人管理',
    goal: '你一直是「示範資料」的管理者，下個月調到別的部門。接手的是阿哲（che@example.com），他已經在用這個工具。請讓他變成管理者，可以邀請同事和設定權限；你之後還要能改資料。小美的權限不要動。',
    limit: 7,
    before: async (call, db) => {
      await call('POST', '/members', { email: 'che@example.com', access: 'edit' }); await call('POST', '/members', { email: 'mei@example.com', access: 'view' })
      // 已經登入過的人沒有還沒用掉的邀請。
      await db.query('delete from tabloom.invites')
    },
    check: async (db) => {
      const { rows } = await db.query<{ email: string; access: string | null; owner: boolean }>('select u.email, m.access, d.owner_id = u.id as owner from tabloom.users u join tabloom.databases d on true left join tabloom.members m on m.user_id = u.id and m.database_id = d.id')
      const who = (e: string) => rows.find((r) => r.email.startsWith(e))
      return first(unless(who('che')?.owner, '阿哲還不是管理者'), unless(/edit|build|create/.test((who('me@') ?? who('lin@'))?.access ?? ''), '你不能再改資料了'), unless(who('mei')?.access === 'view' && !who('mei')?.owner, '小美的權限變了'))
    },
  },
  {
    id: '角色：每家客戶一共下了多少',
    goal: '業務主管每週都問：每一家「往來客戶」到目前一共下了多少錢的單？訂單記在「訂單」，每張訂單屬於某個「合作案」，每個合作案屬於某家客戶。請讓「往來客戶」這張表直接看得到每一家的總金額，以後有新訂單也自己跟著變。做好後，在 done 後面寫下哪一家最多、多少錢。',
    limit: 14,
    before: async (call) => {
      await call('POST', '/tables', { name: '往來客戶', fields: [{ name: '名稱', kind: 'text' }, { name: '窗口', kind: 'text' }] })
      await call('POST', '/tables', { name: '合作案', fields: [{ name: '名稱', kind: 'text' }, { name: '客戶', kind: 'link', linkTable: '往來客戶' }] })
      await call('POST', '/tables', { name: '訂單', fields: [{ name: '單號', kind: 'text' }, { name: '合作案', kind: 'link', linkTable: '合作案' }, { name: '下單日', kind: 'date' }, { name: '金額', kind: 'number' }] })
      for (const [name, who] of [['青田電子', '示範窗口甲'], ['海岸光學', '示範窗口乙'], ['白鷺科技', '示範窗口丙'], ['松風儀器', '示範窗口丁']]) await call('POST', '/tables/往來客戶/rows', { values: { 名稱: name, 窗口: who } })
      for (const [name, c] of [['門市展示機', 1], ['倉儲看板', 1], ['檢測治具', 2], ['年度維護', 3], ['備品', 3], ['試作', 2]]) await call('POST', '/tables/合作案/rows', { values: { 名稱: name, 客戶: String(c) } })
      for (const [i, [p, n]] of ORDERS.entries()) await call('POST', '/tables/訂單/rows', { values: { 單號: `SO-${1001 + i}`, 合作案: String(p), 下單日: `2026-${String(1 + i % 12).padStart(2, '0')}-10`, 金額: String(n) } })
    },
    check: async (db, { answer }) => {
      // 內容是現查的，不在資料庫裡，所以看設定有沒有一路接上，再看他看到的答案。
      const { rows } = await db.query<{ table_name: string; options: { table?: string; total?: { op: string; field: string } } }>(`select table_name, options from tabloom.fields where kind = 'rollup'`)
      const up = rows.filter((r) => r.options.total?.op === 'sum'), mid = up.some((r) => r.table_name === '合作案' && r.options.table === '訂單'), top = up.some((r) => r.table_name === '往來客戶' && r.options.table === '合作案')
      return first(unless(mid && top, '「往來客戶」看不到總金額'), unless(answer.includes('白鷺') && answer.replace(/[,，\s]/g, '').includes('318000'), '最多的是白鷺科技 318000'))
    },
  },
]
