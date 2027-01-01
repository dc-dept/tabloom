import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { bareName, mainTable, SAMPLE_PREFIX, sampleDay, sampleYearDay, TEMPLATES, TRIES, type Samples } from '../shared/learn/templates.ts'
import { formulaKind, OPS, type Awaiting, type Change, type ChangeResult, type ChartData, type Database, type DatabaseContents, type Reminder, type Report, type Row, type RowPage, type Table } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_templates'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)

type Created = Awaited<ReturnType<typeof createApp>>
let app: Created['app']
let auth: Created['auth']
let owner: string
let db: string
const clock = { today: '2027-03-17', timeZone: 'Asia/Taipei' }

beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  ;({ app, auth } = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' }))
  owner = await signUp('owner@example.com', true)
  await pool.query(`drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  db = (await ok<Database>('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
})
beforeEach(async () => { await pool.query(`drop schema ${SCHEMA} cascade; create schema ${SCHEMA}; delete from tabloom.fields; delete from tabloom.views; delete from tabloom.history`) })
afterAll(async () => {
  const { rows } = await pool.query<{ username: string }>('select username from tabloom.members where access is not null')
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
  for (const m of rows) await dropRole(pool, m.username)
  await app.close(); await pool.end()
})

const signUp = async (email: string, admin = false) => `tabloom_session=${(await auth.acceptInvite(await auth.invite(email, admin), 'correct horse battery')).token}`
const url = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
async function send(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, payload?: object, cookie = owner) {
  const res = await app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', cookie } })
  return { status: res.statusCode, body: res.json() }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, body } = await send(...args)
  expect(body.error).toBeUndefined()
  expect(status).toBe(200)
  return body
}
const tables = async (cookie?: string) => (await ok<DatabaseContents>('GET', url('tables'), undefined, cookie)).tables
const use = (template: string, more: object = {}, cookie?: string) => ok<{ table: string; tables: string[] }>('POST', url('templates'), { template, clock, ...more }, cookie)
const query = (name: string, q: object = {}, today = clock.today) => ok<RowPage>('POST', url('tables', name, 'query'), { match: 'all', filters: [], sorts: [], search: '', limit: 100, offset: 0, clock: { ...clock, today }, ...q })
const samples = async (name: string, keep = true) => (await ok<{ samples: Samples | null }>('GET', url('tables', name, 'samples') + `?edited=${keep ? 'keep' : 'remove'}`)).samples
const change = (name: string, c: Change) => ok<ChangeResult>('POST', url('tables', name, 'changes'), c)
const clear = async (s: Samples) => { const undo: [string, Change][] = []; for (const t of s.tables) if (t.ids.length) undo.unshift([t.name, (await change(t.name, { remove: t.ids })).undo!]); return undo }

/** 每個檢視用到的欄位都在，條件也都適用。 */
function checkViews(all: Table[], table: Table) {
  const field = (t: Table, name: string) => { const f = t.fields.find((x) => x.name === name); expect(f, `${t.name} 的「${name}」`).toBeDefined(); return f! }
  for (const { name, kind, config } of table.views) {
    for (const f of config.filters) expect(OPS[field(table, f.field).kind], `${name}：${f.field}`).toContain(f.op)
    for (const f of [config.by, config.group, ...config.sorts.map((s) => s.field), ...Object.values(config.timeline ?? {}), ...config.form?.fields ?? [], ...config.form?.required ?? [], config.chart?.split, config.chart?.total?.field, ...config.chart?.also ?? []]) if (f) field(table, f)
    if (kind === 'kanban') expect(field(table, config.by!).kind, `${name} 要照單選分欄`).toBe('select')
    if (['kanban', 'calendar', 'timeline', 'chart'].includes(kind)) expect(config.by, name).toBeDefined()
    for (const t of config.tiles ?? []) {
      const of = all.find((x) => x.name === t.table)!
      expect(of, `${name} 的 ${t.title ?? t.table}`).toBeDefined()
      if (t.view) expect(of.views.some((v) => v.id === t.view)).toBe(true)
      if (t.total) field(of, t.total.field)
      if (t.during) field(of, t.during.field)
    }
  }
}

test.each(TEMPLATES.map((t) => [t.name, t] as const))('%s：表格、範例、畫面都建得起來，而且打開就有東西看', async (_, template) => {
  const made = await use(template.id)
  expect(made.tables).toEqual(template.tables.map((t) => SAMPLE_PREFIX + t.name))
  expect(made.table).toBe(SAMPLE_PREFIX + mainTable(template).name)
  const all = await tables()
  for (const raw of template.tables) {
    const spec = { ...raw, name: SAMPLE_PREFIX + raw.name }
    const table = all.find((t) => t.name === spec.name)!
    expect(table.views.map((v) => v.name).toSorted()).toEqual(spec.views.map((v) => v.name).toSorted())
    expect(table.rules).toHaveLength(spec.rules?.length ?? 0)
    expect(table.marks).toHaveLength(spec.marks?.length ?? 0)
    expect(table.note).toBe(spec.note)
    // 別人連過來時看到的名稱就是第一欄。
    expect(table.labelField).toBe(spec.fields[0]!.name)
    checkViews(all, table)
    for (const t of raw.tries ?? []) if (t.view) expect(table.views.some((v) => v.name === t.view), `${t.what}：${t.view}`).toBe(true)
    const page = await query(spec.name)
    expect(page.total).toBe(spec.rows.length)
    for (const f of [...spec.order ?? [], ...Object.keys(spec.totals ?? {})]) expect(table.fields.map((x) => x.name)).toContain(f)
    // 算出來的欄位至少有一筆算得出來。
    for (const c of template.computed) if (c.table === raw.name) for (const name of 'lookup' in c ? c.lookup : [c.name]) expect(page.rows.some((r) => r.values[name] !== null), `${spec.name} 的「${name}」`).toBe(true)
    for (const f of table.fields) if (f.formula) expect(formulaKind(table.fields, f.formula)).toBe(f.kind)
    for (const v of table.views) {
      // 用畫面存檔時的檢查再走一次，格式不對的就存不回去。
      await ok('PATCH', url('views', v.id), { config: v.config })
      if (v.kind === 'grid') expect((await query(spec.name, { filters: v.config.filters, match: v.config.match, sorts: v.config.sorts })).total, `${spec.name} 的「${v.name}」是空的`).toBeGreaterThan(0)
      if (v.kind === 'across') expect((await ok<{ total: number }>('POST', url('tables', spec.name, 'across'), { across: v.config.across, search: '', limit: 100, offset: 0, clock })).total, v.name).toBeGreaterThan(1)
      const { shape: _, whole: __, also: ___, years: ____, ...how } = v.config.chart ?? { shape: '' }
      if (v.kind === 'chart') expect((await ok<ChartData>('POST', url('tables', spec.name, 'chart'), { match: 'all', filters: [], search: '', by: v.config.by, chart: how, clock })).keys.length, v.name).toBeGreaterThan(1)
    }
  }
  const reminders = await ok<Reminder[]>('POST', url('reminders'), clock)
  expect(reminders.length).toBe(template.tables.flatMap((t) => t.views).filter((v) => v.config.remind).length)
  for (const r of reminders) expect(r.count, r.name).toBeGreaterThan(0)
  // 每個範本都有看板、日曆或時間軸，以及一張報告。
  const kinds = new Set(template.tables.flatMap((t) => t.views.map((v) => v.kind)))
  expect(kinds).toContain('overview')
  expect(kinds).toContain('calendar')
})

test('範本不會有真的聯絡方式或網址', () => {
  const text = JSON.stringify(TEMPLATES)
  // example.com 是保留給示範用的，點了會看到說明頁，不會是打不開。
  for (const [at] of text.matchAll(/[\w.]+@[\w.]+|https?:\/\/[\w.]+/g)) expect(at).toMatch(/\.example$|^https:\/\/example\.com$/)
})

test.each(['2027-01-01', '2027-02-28', '2028-02-29', '2027-10-31'])('任何一天建立都不會撞到規則：%s', async (today) => {
  for (const t of TEMPLATES) await use(t.id, { clock: { ...clock, today } })
}, 60_000)

test('範例的日期都是平日', () => {
  expect(sampleDay('2027-03-17', 3)).toBe('2027-03-22')
  expect(sampleDay('2027-03-20', 0)).toBe('2027-03-22')
  expect(sampleDay('2027-03-22', -1)).toBe('2027-03-19')
  expect(sampleYearDay('2027-01-01', 0.9)).toBe('2027-01-01')
})

test('已經有同名的表格時另外取名，連結、統計與報告都用新的那一組', async () => {
  await use('equipment')
  const again = await use('equipment')
  expect(again.tables).toEqual(['範本-設備清單 2', '範本-設備借用 2'])
  const all = await tables(), table = all.find((t) => t.name === '範本-設備借用 2')!
  expect(table.fields.find((f) => f.name === '設備')!.linkTable).toBe('範本-設備清單 2')
  expect(all.find((t) => t.name === '範本-設備清單 2')!.fields.find((f) => f.name === '借過幾次')!.rollup!.table).toBe('範本-設備借用 2')
  checkViews(all, table)
  expect(new Set(table.views.find((v) => v.kind === 'overview')!.config.tiles!.map((t) => t.table))).toEqual(new Set(['範本-設備借用 2', '範本-設備清單 2']))
  // 兩組的範例分開算。
  expect((await samples('範本-設備借用 2'))!.tables.map((t) => t.name)).toEqual(['範本-設備借用 2', '範本-設備清單 2'])
})

test('清掉範例之後欄位與畫面都還在，也能整批復原', async () => {
  await use('crm')
  const before = await Promise.all(['範本-客戶清單', '範本-商機', '範本-拜訪紀錄'].map((t) => query(t)))
  const undo = await clear((await samples('範本-商機'))!)
  for (const t of ['範本-客戶清單', '範本-商機', '範本-拜訪紀錄']) expect((await query(t)).total).toBe(0)
  expect((await tables()).find((t) => t.name === '範本-商機')!.views).toHaveLength(4)
  expect(await samples('範本-商機')).toBeNull()
  for (const [t, u] of undo) await change(t, u)
  const plain = (p: RowPage) => p.rows.map((r) => r.values)
  expect((await Promise.all(['範本-客戶清單', '範本-商機', '範本-拜訪紀錄'].map((t) => query(t)))).map(plain)).toEqual(before.map(plain))
  // 復原之後又可以再清一次。
  expect((await samples('範本-商機'))!.tables.flatMap((t) => t.ids)).toHaveLength(14)
})

test('自己填的不會被清掉，用到的範例也留著；改過的先問', async () => {
  await use('equipment')
  const find = async (table: string, field: string, value: string): Promise<Row> => (await query(table, { filters: [{ field, op: 'is', value }] })).rows[0]!
  const meter = await find('範本-設備清單', '設備名稱', '數位電表'), laptop = await find('範本-設備清單', '設備名稱', '展示用筆電')
  await ok('POST', url('tables', '範本-設備借用', 'rows'), { values: { 借用人: '我自己', 設備: meter.id!, 借出日: '2027-03-17' } })
  // 把一筆範例改成真的：它用到的筆電也要留著。
  const loan = await find('範本-設備借用', '借用人', '李小華')
  await change('範本-設備借用', { update: [{ id: loan.id!, values: { 借用人: '真的同事' } }] })

  const keep = (await samples('範本-設備借用'))!
  const [loans, list] = keep.tables
  expect(loans).toMatchObject({ name: '範本-設備借用', own: 1, edited: [{ id: loan.id, label: '真的同事' }], busy: [] })
  expect(loans!.ids).toHaveLength(5)
  expect(new Set(list!.busy.map((b) => b.label))).toEqual(new Set(['數位電表', '展示用筆電']))
  const all = (await samples('範本-設備借用', false))!
  expect(all.tables[0]!.ids).toContain(loan.id)
  expect(all.tables[1]!.busy.map((b) => b.id)).toEqual([meter.id])
  expect(all.tables[1]!.ids).toContain(laptop.id)

  await clear(keep)
  expect((await query('範本-設備借用')).rows.map((r) => [r.values.借用人, r.labels.設備]).toSorted()).toEqual([['我自己', '數位電表'], ['真的同事', '展示用筆電']])
})

test('改名之後仍然找得到同一組的範例', async () => {
  await use('budget')
  await ok('PATCH', url('tables', '範本-支出紀錄'), { name: '花費' })
  expect((await samples('花費'))!.tables.map((t) => t.name)).toEqual(['範本-每月預算', '花費', '範本-預算項目'])
})

test('只能看的人不能用範本；可以改的人能用，也能調整建好的每一張', async () => {
  const people = { view: await signUp('view@example.com'), edit: await signUp('edit@example.com') }
  for (const access of ['view', 'edit'] as const) await ok('POST', url('members'), { email: `${access}@example.com`, access })
  expect((await send('POST', url('templates'), { template: 'rooms', clock }, people.view)).status).toBe(403)
  await use('projects', {}, people.edit)
  expect((await tables(people.edit)).every((t) => t.can.alter)).toBe(true)
  const { rows } = await query('範本-專案工作', { filters: [{ field: '負責人', op: 'is', value: 'edit@example.com' }] })
  expect(rows.length).toBeGreaterThan(0)
  // 只能看的人看得到內容，但沒有清掉範例的按鈕。
  expect((await ok('GET', url('tables', '範本-專案工作', 'samples') + '?edited=keep', undefined, people.view)).samples).toBeNull()
  // 建立時就選好不給誰看，每一張都看不到。
  const { members } = await ok<{ members: { userId: string; email: string }[] }>('GET', url('members'))
  const hidden = await use('budget', { hiddenFrom: [members.find((m) => m.email === 'view@example.com')!.userId] })
  const seen = (await tables(people.view)).map((t) => t.name)
  for (const name of hidden.tables) expect(seen).not.toContain(name)
})

test('不存在的範本不會留下東西', async () => {
  expect((await send('POST', url('templates'), { template: 'nope', clock })).status).toBe(404)
  expect(await tables()).toHaveLength(0)
})

test('規格表範本的照片存成圖檔，讀得回來；清掉範例後可以復原', async () => {
  const made = await use('specs')
  const t = (await tables()).find((x) => x.name === made.table)!
  expect(t.views.find((v) => v.config.first)?.kind).toBe('gallery')
  const { rows } = await pool.query(`select "照片" as p from ${SCHEMA}."範本-車款規格" union all select "照片" from ${SCHEMA}."範本-車色與照片"`)
  expect(rows).toHaveLength(12)
  for (const { p } of rows) {
    const hash = /^tabloom:image\/([0-9a-f]{64})$/.exec(p)?.[1]
    const { rows: [image] } = await pool.query('select data from tabloom.images where hash = $1', [hash])
    expect(image.data.subarray(8, 12).toString()).toBe('WEBP')
  }
  const undo = await clear((await samples(made.table))!)
  for (const [name, c] of undo) await change(name, c)
  expect((await pool.query(`select 1 from ${SCHEMA}."範本-車款規格" where "照片" is not null`)).rowCount).toBe(4)
})

test('每一種畫面都有得試，功能不重複，也不會有送到外面的', () => {
  const kinds = new Set(TRIES.flatMap((t) => t.table.views.filter((v) => v.name === t.view).map((v) => v.kind)))
  for (const kind of ['kanban', 'calendar', 'timeline', 'gallery', 'chart', 'overview', 'form', 'across']) expect(kinds).toContain(kind)
  expect(new Set(TRIES.map((t) => t.what)).size).toBe(TRIES.length)
  for (const t of TEMPLATES) for (const a of t.tables.flatMap((x) => x.automations ?? [])) expect(a.config).not.toHaveProperty('send')
  expect([bareName('範本-設備借用 2'), bareName('設備借用')]).toEqual(['設備借用', '設備借用'])
})

test('專案範本的甘特圖有先後、里程碑與大項，工作卡住了就通知負責人，也有一則留言', async () => {
  const made = await use('projects')
  const t = (await tables()).find((x) => x.name === made.table)!
  const chart = t.views.find((v) => v.config.first)!
  expect(chart).toMatchObject({ kind: 'timeline', config: { timeline: { wait: '要等哪幾件', part: '屬於哪個大項', mark: '里程碑' } } })
  expect(t.fields.find((f) => f.name === '要等哪幾件')!.linkTable).toBe(t.name)
  const { rows } = await query(t.name), named = (n: string) => rows.find((r) => r.values.工作內容 === n)!
  expect(named('套用到每一頁').labels.要等哪幾件?.split('\n').toSorted()).toEqual(['拍產品照片', '畫新版首頁'])
  expect(named('上線前測試').labels.屬於哪個大項).toBe('製作與上線')
  expect((await ok<{ text: string }[]>('GET', url('tables', t.name, 'rows', named('拍產品照片').id!, 'comments'))).map((c) => c.text)).toEqual([expect.stringMatching(/^範例留言/)])
  expect((await samples(t.name))!.tables.flatMap((x) => x.edited)).toEqual([])
  const done = await change(t.name, { update: [{ id: named('選攤位').id!, values: { 狀態: '卡住了' } }] })
  expect(done.automated).toMatchObject([{ name: '工作卡住了就通知負責人', self: true }])
})

test('聯絡人範本有一件同事說的錯，也填好了對的；清掉那一筆就不再列', async () => {
  const made = await use('contacts'), list = () => ok<Report[]>('GET', url('reports'))
  const [said] = await list()
  expect(said).toMatchObject({ table: made.table, label: '陳大文', by: null, keep: true, edits: [{ field: '電話', before: '02-5550-0113', after: '02-5550-0123' }] })
  await change(made.table, { remove: [said!.row] })
  expect(await list()).toEqual([])
})

test('檢驗退回時，異常紀錄自動多一筆', async () => {
  await use('production')
  const { rows: [row] } = await query('範本-檢驗紀錄', { filters: [{ field: '判定', op: 'is', value: '合格' }] })
  await change('範本-檢驗紀錄', { update: [{ id: row!.id!, values: { 判定: '退回' } }] })
  expect((await query('範本-異常紀錄')).total).toBe(4)
})

test('窗口用平常的說法找得到；補上窗口就不算沒有答案，分機跟著出現', async () => {
  await use('finder')
  expect((await query('範本-常見事情', { search: '識別證' })).rows.map((r) => r.values.想做什麼)).toEqual(['門禁卡不見了'])
  const open = { filters: [{ field: '找誰', op: 'empty' }] }, { rows: [row] } = await query('範本-常見事情', open)
  const { rows: [who] } = await query('範本-窗口名冊')
  await change('範本-常見事情', { update: [{ id: row!.id!, values: { 找誰: who!.id! } }] })
  expect((await query('範本-常見事情', open)).total).toBe(1)
  expect((await query('範本-常見事情')).rows.find((r) => r.id === row!.id)!.values.分機).toBe(who!.values.分機)
})

test('窗口不在的那天，他負責的事直接看到代理人', async () => {
  await use('finder')
  const away = async () => (await query('範本-常見事情', { filters: [{ field: '今天不在', op: 'isTrue' }] })).rows.map((r) => r.values.想做什麼).toSorted()
  expect(await away()).toEqual(['借公務車', '幫訪客登記'].toSorted())
  const { rows: [who] } = await query('範本-窗口名冊', { filters: [{ field: '窗口', op: 'is', value: '陳大文' }] })
  await change('範本-窗口名冊', { update: [{ id: who!.id!, values: { 今天不在: true } }] })
  const { rows: [row] } = await query('範本-常見事情', { search: '灌軟體' })
  expect([row!.values.今天不在, row!.values.代理人]).toEqual([true, '張志偉'])
})

test('超過 3 天沒回的會挑出來，回了就不在裡面，還差幾份跟著少', async () => {
  await use('chase')
  const late = { filters: [{ field: '最晚哪天回', op: 'past' }, { field: '狀態', op: 'isNot', value: '已回覆' }] }
  const left = async () => Number((await query('範本-要收的事', { search: '第一批試產' })).rows[0]!.values.還差幾份)
  const { rows } = await query('範本-回填清單', late)
  expect(rows.map((r) => r.values.編號).toSorted()).toEqual(['R-001', 'R-003', 'R-006'])
  expect(await left()).toBe(3)
  await change('範本-回填清單', { update: [{ id: rows.find((r) => r.values.編號 === 'R-001')!.id!, values: { 狀態: '已回覆', 回覆內容: '改模具。', 回覆日: clock.today } }] })
  expect((await query('範本-回填清單', late)).total).toBe(2)
  expect(await left()).toBe(2)
})

test('會議待辦改成需要協助，會通知交辦的人', async () => {
  await use('meetings')
  const { rows: [row] } = await query('範本-會議待辦', { filters: [{ field: '狀態', op: 'is', value: '處理中' }] })
  expect((await change('範本-會議待辦', { update: [{ id: row!.id!, values: { 狀態: '需要協助' } }] })).automated).toMatchObject([{ name: '需要協助就通知交辦的人' }])
})

test('同一場活動不能重複報名，換一場可以，剩下的名額跟著變', async () => {
  await use('events')
  const events = (await query('範本-活動清單')).rows, id = (name: string) => events.find((r) => r.values.活動 === name)!.id!
  const join = (活動: string) => send('POST', url('tables', '範本-報名名單', 'rows'), { values: { 姓名: '王小明', 活動: id(活動), 共幾人: 2 } })
  expect((await join('部門聚餐')).status).toBeGreaterThanOrEqual(400)
  expect((await join('新人訓練')).status).toBe(200)
  const left = Object.fromEntries((await query('範本-活動清單')).rows.map((r) => [r.values.活動, r.values.還剩幾個名額 === null ? null : Number(r.values.還剩幾個名額)]))
  expect(left).toMatchObject({ 部門聚餐: 12, 新人訓練: 8 })
})

test('改了單價，最低的是哪一家馬上重新算', async () => {
  await use('quotes')
  const lowest = async () => (await query('範本-廠商報價', { filters: [{ field: '比最低貴', op: 'is', value: '0' }] })).rows.map((r) => r.values.報價編號).toSorted()
  expect(await lowest()).toEqual(['Q-002', 'Q-004', 'Q-006'])
  const row = (await query('範本-廠商報價')).rows.find((r) => r.values.報價編號 === 'Q-003')!
  await change('範本-廠商報價', { update: [{ id: row.id!, values: { 單價: 15 } }] })
  expect(await lowest()).toEqual(['Q-003', 'Q-004', 'Q-006'])
})

test('客戶換到現行版本之後，就不在「還在用停用的版本」裡', async () => {
  await use('releases')
  const old = () => query('範本-客戶用版', { filters: [{ field: '狀態', op: 'is', value: '已停用' }] })
  const { rows } = await old(), release = (await query('範本-釋出紀錄')).rows.find((r) => r.values.版本 === 'TC100 v1.1.0')!
  expect(rows.map((r) => r.values.紀錄).toSorted()).toEqual(['U-002', 'U-004'])
  await change('範本-客戶用版', { update: [{ id: rows[0]!.id!, values: { 用哪一版: release.id! } }] })
  expect((await old()).total).toBe(1)
})

test('預算範本：有一件修改等同意，同意後才生效；每月預算照寬表填，清掉範例也能復原', async () => {
  await use('budget')
  const { list } = await ok<{ list: Awaiting[] }>('GET', url('proposals'))
  expect(list).toMatchObject([{ table: '範本-預算項目', label: '參展', by: null, approve: true, edits: [{ field: '年度預算', before: '400000', after: 450000 }] }])
  const budget = async () => (await query('範本-預算項目', { filters: [{ field: '預算名稱', op: 'is', value: '參展' }] })).rows[0]!.values.年度預算
  expect(Number(await budget())).toBe(400000)
  expect(await ok('POST', url('proposals', 'decide'), { items: list.map(({ id, version }) => ({ id, version })), ok: true })).toMatchObject({ done: 1, left: [] })
  expect(Number(await budget())).toBe(450000)

  const cells = async () => (await query('範本-每月預算的每一格')).total
  expect(await cells()).toBe(36)
  expect(Number((await query('範本-每月預算')).rows[0]!.values['12月'])).toBe(5000)
  const found = (await samples('範本-每月預算', false))!
  expect(found.tables.map((t) => t.name)).not.toContain('範本-每月預算的每一格')
  const undo = await clear(found)
  expect([await cells(), (await query('範本-每月預算')).total]).toEqual([0, 0])
  for (const [name, c] of undo) await change(name, c)
  expect(await cells()).toBe(36)
  for (const t of (await samples('範本-每月預算'))!.tables) await ok('DELETE', url('tables', t.name))
  expect(await tables()).toHaveLength(0)
})

test('清掉範例後把名稱的「範本-」拿掉，畫面、報告和自動化都還接得上', async () => {
  for (const id of ['projects', 'production']) {
    const made = await use(id)
    await clear((await samples(made.table))!)
    for (const n of made.tables) await ok('PATCH', url('tables', n), { name: n.slice(SAMPLE_PREFIX.length) })
  }
  const all = await tables()
  // via 是存配對的表，看不到，名稱不用跟著改。
  for (const t of all) expect(JSON.stringify([t.fields.map(({ via: _, ...f }) => f), t.views]), t.name).not.toContain(SAMPLE_PREFIX)
  for (const t of all) checkViews(all, t)
  const { automations } = await ok<{ automations: { config: { create: { table: string } } }[] }>('GET', url('tables', '檢驗紀錄', 'automations'))
  expect(automations[0]!.config.create.table).toBe('異常紀錄')
})

test('回到範本原樣：內容、欄位和畫面整組換新，復原就換回原本那幾張', async () => {
  const { tables: names } = await use('projects'), [list, work] = [names.find((n) => n.endsWith('專案清單'))!, names.find((n) => n.endsWith('專案工作'))!]
  const again = (changed: number, cookie?: string) => send('POST', url('again'), { table: work, changed, clock }, cookie)
  const before = (await tables()).find((t) => t.name === work)!, rows = (await query(work)).rows
  // 改一筆、加一筆、拿掉一個畫面、多一欄。
  await change(work, { update: [{ id: rows[0]!.id!, values: { 工作內容: '改過了' } }] })
  await ok('POST', url('tables', work, 'rows'), { values: { 工作內容: '我加的' } })
  await ok('DELETE', url('views', before.views[0]!.id))
  await ok('POST', url('tables', work, 'fields'), { name: '多的', kind: 'text' })
  expect(await samples(work, false)).toMatchObject({ others: [] })
  // 看過之後又有人改，就再看一次。
  expect(await again(1)).toMatchObject({ status: 409, body: { error: expect.stringContaining('再看一次') } })
  const now = (await again(2)).body
  expect(now).toMatchObject({ table: work, made: expect.arrayContaining([list, work]) })
  const fresh = (await tables()).find((t) => t.name === work)!, shape = (t: Table) => [t.fields.map((f) => f.name), t.views.map((v) => v.name)]
  expect(shape(fresh)).toEqual(shape(before))
  expect((await query(work)).rows.map((r) => r.values['工作內容'])).toEqual(rows.map((r) => r.values['工作內容']))
  expect((await tables()).map((t) => t.name).sort()).toEqual([...names].sort())
  // 按錯了：改過的、加的都回來，名稱不變。
  await ok('POST', url('again', 'undo'), { made: now.made, gone: now.gone })
  expect((await tables()).map((t) => t.name).sort()).toEqual([...names].sort())
  // 沒人動過的新的那一份直接丟掉。
  expect((await ok<DatabaseContents>('GET', url('tables'))).gone).toEqual([])
  const back = (await query(work)).rows.map((r) => r.values['工作內容'])
  expect(back).toEqual(expect.arrayContaining(['改過了', '我加的']))
  expect((await tables()).find((t) => t.name === work)!.fields.some((f) => f.name === '多的')).toBe(true)
  // 可以一直重來。
  expect((await again(2)).status).toBe(200)
  expect((await again(0)).status).toBe(200)
})

test('回到範本原樣只給範例還在、自己管得到的表：清掉範例的、自己的表、別的表連著的都不動', async () => {
  const { table } = await use('equipment'), again = (name: string, changed = 0) => send('POST', url('again'), { table: name, changed, clock })
  await ok('POST', url('tables'), { name: '我的表', fields: [{ name: '設備', kind: 'link', linkTable: table }] })
  expect(await again('我的表')).toMatchObject({ status: 409 })
  expect(await again(table)).toMatchObject({ status: 409, body: { error: expect.stringContaining('我的表') } })
  await ok('DELETE', url('tables', '我的表'))
  await clear((await samples(table))!)
  expect(await again(table)).toMatchObject({ status: 409, body: { error: expect.stringContaining('已經清掉') } })
})
