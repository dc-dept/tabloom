import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { lastDue } from '../server/notify/deliveries.ts'
import type { Database, DeliveryInfo } from '../shared/types.ts'
import { fakeMail } from '../ux/smtp.ts'

// 每週或每月自動送出報告與每週整理。測試會清空這個資料庫裡的 tabloom 與 tabloom_test schema。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_test', PASSWORD = 'correct horse battery'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const HOOK = 'https://abc.12.environment.api.powerplatform.com/powerautomate/x?sig=y'

const sent: { url: string; text: string }[] = []
let status = 202
let made: Awaited<ReturnType<typeof createApp>>, plain: typeof made
let mail: Awaited<ReturnType<typeof fakeMail>>
let owner: string, amy: string, db: string
const ids: Record<string, string> = {}

const signUp = async (email: string) => `tabloom_session=${(await made.auth.acceptInvite(await made.auth.invite(email, email.startsWith('owner')), PASSWORD)).token}`
async function send(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, payload?: object, cookie = owner, on = made) {
  const res = await on.app.inject({ method, url: `/api/databases${path}`, payload, headers: { host: 'localhost:3000', cookie } })
  return { status: res.statusCode, body: res.json() }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, body } = await send(...args)
  expect(body.error).toBeUndefined()
  expect(status).toBe(200)
  return body
}
const at = (...parts: string[]) => `/${[db, ...parts].map(encodeURIComponent).join('/')}`
const plan = { every: 'week', day: 1, hour: 8, span: null, detail: false, channel: null as string | null, people: [] as string[], timeZone: 'Asia/Taipei' }
const EMPTY = { match: 'all', filters: [], sorts: [], hidden: [] }
const tick = (time: string) => made.deliveries.tick(new Date(time), [0])
/** 卡片上每一行的文字。 */
const post = async (url: string, body: string) => {
  sent.push({ url, text: JSON.parse(body).attachments[0].content.body.map((b: any) => b.inlines.map((i: any) => i.text).join('')).join('\n') })
  return { status }
}

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  mail = await fakeMail()
  const base = { pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' }
  made = await createApp({ ...base, post, mail: mail.options })
  plain = await createApp(base)
  owner = await signUp('owner@example.com')
  db = (await ok<Database>('POST', '', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  await ok('POST', at('tables'), { name: '訂單' })
  for (const f of [{ name: '日期', kind: 'date' }, { name: '金額', kind: 'number' }, { name: '業務', kind: 'text' }]) await ok('POST', at('tables', '訂單', 'fields'), f)
  await ok('POST', at('tables'), { name: '薪資' })
  await ok('POST', at('tables', '薪資', 'fields'), { name: '月薪', kind: 'number' })
  for (const [名稱, 日期, 金額, 業務] of [['十一月甲', '2029-11-05', '100', '小王'], ['十二月甲', '2029-12-03', '200', '小王'], ['十二月乙', '2029-12-20', '1300', '小林'], ['一月甲', '2030-01-02', '7', '小林']]) await ok('POST', at('tables', '訂單', 'rows'), { values: { 名稱, 日期, 金額, 業務 } })
  await ok('POST', at('tables', '薪資', 'rows'), { values: { 名稱: '密薪', 月薪: '88888' } })
  amy = await signUp('amy@example.com')
  await signUp('bob@example.com')
  await ok('POST', at('members'), { email: 'amy@example.com', access: 'edit' })
  await ok('POST', at('members'), { email: 'bob@example.com', access: 'view' })
  for (const r of (await pool.query('select id::text, email from tabloom.users')).rows) ids[r.email.split('@')[0]] = r.id
  for (const who of ['amy', 'bob']) {
    await ok('PUT', at('members', ids[who]!, 'limits', '薪資'), { hidden: true, match: 'all', filters: [] })
  }
  await ok('PUT', at('members', ids.bob!, 'limits', '訂單'), { match: 'all', filters: [{ field: '業務', op: 'is', value: '小王' }] })
}, 60_000)
beforeEach(async () => {
  sent.length = 0; mail.mails.length = 0; status = 202; mail.refused.clear()
  await pool.query('delete from tabloom.deliveries; delete from tabloom.channels; delete from tabloom.views')
})
afterAll(async () => { await made.app.close(); await plain.app.close(); await pool.end(); await mail.close() })

/** 月報：兩個數字、一張圖、一份清單，還有一塊同事看不到的薪資。 */
async function report() {
  const chart = await ok('POST', at('tables', '訂單', 'views'), { name: '各業務金額', kind: 'chart', config: { ...EMPTY, by: '業務', chart: { shape: 'bar', total: { op: 'sum', field: '金額' } } } })
  const during = { field: '日期', value: '這個月' }
  const tiles = [{ table: '訂單', total: { op: 'sum', field: '金額' }, during, unit: '元', goal: { kind: 'most', value: 1000 } }, { table: '訂單', during, title: '接了幾張' }, { table: '訂單', view: chart.id }, { table: '訂單', list: true }, { table: '薪資', total: { op: 'max', field: '月薪' } }]
  const view = await ok('POST', at('tables', '訂單', 'views'), { name: '月報', kind: 'overview', config: { ...EMPTY, tiles, note: '這個月的重點' } })
  return { id: view.id as string, chart: chart.id as string, config: view.config }
}

test('最近一次輪到哪一天：每週、每月，時間還沒到就是上一次', () => {
  const week = { every: 'week', day: 1, hour: 8 } as const, month = { every: 'month', day: 5, hour: 8 } as const
  // 2030-01-07 是星期一。
  expect(lastDue(week, { today: '2030-01-07', hour: 8 })).toBe('2030-01-07')
  expect(lastDue(week, { today: '2030-01-07', hour: 7 })).toBe('2029-12-31')
  expect(lastDue(week, { today: '2030-01-13', hour: 0 })).toBe('2030-01-07')
  expect(lastDue({ ...week, day: 7 }, { today: '2030-01-07', hour: 9 })).toBe('2030-01-06')
  expect(lastDue(month, { today: '2030-01-05', hour: 8 })).toBe('2030-01-05')
  expect(lastDue(month, { today: '2030-01-05', hour: 7 })).toBe('2029-12-05')
  expect(lastDue(month, { today: '2030-03-31', hour: 7 })).toBe('2030-03-05')
  expect(lastDue({ ...month, day: 28 }, { today: '2030-03-01', hour: 7 })).toBe('2030-02-28')
})

test('用到的表貼著告示時，送出去的摘要最前面會寫，只說一次', async () => {
  const { id } = await report()
  const until = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10)
  await ok('PUT', at('tables', '訂單', 'sign'), { text: '金額還沒定案，先別引用', until, clock: { today: until, timeZone: 'UTC' } })
  const see = async () => (await ok('POST', at('deliveries', id, 'preview'), { span: null, detail: false, channel: null, timeZone: 'UTC' })).preview.lines as string[]
  const lines = await see()
  expect(lines[0]).toBe('注意：「訂單」金額還沒定案，先別引用')
  expect(lines.filter((l) => l.includes('還沒定案'))).toHaveLength(1)
  await ok('DELETE', at('tables', '訂單', 'sign'))
  expect((await see())[0]).not.toContain('注意')
})

test('報告每月送到頻道：先試送才存頻道，時間到了送一次，只有摘要', async () => {
  const { id } = await report()
  const add = (url: string) => send('POST', at('channels'), { name: '業務進度', url })
  for (const bad of ['http://a.logic.azure.com/', 'https://localhost/', 'https://a.webhook.office.com/x']) expect((await add(bad)).status).toBe(400)
  expect(sent).toHaveLength(0)
  status = 404
  expect((await add(HOOK)).body.error).toContain('沒有接受')
  status = 202
  const channel = (await add(HOOK)).body
  expect(sent.at(-1)!.text).toContain('接上 tabloom')
  const info = await ok<DeliveryInfo>('GET', at('deliveries', id))
  expect(info).toMatchObject({ saved: null, channels: [{ id: channel.id, name: '業務進度' }], mail: true })
  expect(JSON.stringify(info)).not.toContain('sig')
  expect((await pool.query('select url from tabloom.channels')).rows[0].url.toString('latin1')).not.toContain('powerplatform')

  expect((await send('PUT', at('deliveries', id), plan)).body.error).toContain('請選擇要送到')
  expect((await send('PUT', at('deliveries', id), { ...plan, day: 8, channel: channel.id })).status).toBe(400)
  sent.length = 0
  await ok('PUT', at('deliveries', id), { ...plan, every: 'month', span: '上個月', channel: channel.id })
  // 存的時候不會馬上送。
  await made.deliveries.tick()
  expect(sent).toHaveLength(0)
  expect((await ok('GET', at('tables'))).tables.find((t: any) => t.name === '訂單').views.find((v: any) => v.id === id).delivery).toEqual({ every: 'month', day: 1, hour: 8 })

  await pool.query(`update tabloom.deliveries set sent_on = '2029-12-01'`)
  await tick('2029-12-31T23:59:00Z')
  expect(sent).toHaveLength(0)
  await tick('2030-01-01T00:01:00Z')
  await tick('2030-01-01T00:02:00Z')
  expect(sent.map((s) => s.url)).toEqual([HOOK])
  const { text } = sent[0]!
  expect(text).toContain('月報\n這個月的重點')
  expect(text).toContain('上個月（12 月）　訂單的金額加總　1,500 元（再前一個月 100 元；⚠ 超過預算 1,000 元，多了 500 元）')
  expect(text).toContain('上個月（12 月）　接了幾張　2 筆（再前一個月 1 筆）')
  expect(text).toContain('各業務金額　小林 1,300、小王 200')
  expect(text).toContain('最大一筆月薪　88,888')
  // 清單只說有幾筆，不列名稱。
  expect(text).not.toContain('十二月')

  // 停機錯過的，啟動後補送最近的一次，而且還是算那一天的上個月。
  sent.length = 0
  await tick('2030-03-20T00:00:00Z')
  expect(sent).toHaveLength(1)
  expect(sent[0]!.text).toContain('上個月（2 月）')

  // 失敗會再試，也會記下來。
  status = 503
  await tick('2030-04-01T01:00:00Z')
  expect(sent).toHaveLength(3)
  expect((await ok<DeliveryInfo>('GET', at('deliveries', id))).saved).toMatchObject({ sent: 0, error: expect.stringContaining('太忙') })

  expect((await send('DELETE', at('channels', channel.id))).body.error).toContain('月報')
  await ok('DELETE', at('deliveries', id))
  await ok('PATCH', at('channels', channel.id), { name: ' 專案進度 ' })
  expect((await ok('GET', at('deliveries', 'weekly'))).channels).toEqual([{ id: channel.id, name: '專案進度' }])
  await ok('DELETE', at('channels', channel.id))
})

test('email 每個人收到的只有自己看得到的；看不到報告的人不能選', async () => {
  const { id } = await report()
  const people = [ids.owner!, ids.amy!, ids.bob!]
  await ok('PUT', at('deliveries', id), { ...plan, detail: true, people })
  expect(mail.mails).toHaveLength(0)
  await pool.query(`update tabloom.deliveries set sent_on = '2029-12-24'`)
  await tick('2029-12-31T00:01:00Z')
  const got = Object.fromEntries(mail.mails.map((m) => [m.to.split('@')[0], mail.textOf(m.data)]))
  expect(Object.keys(got).sort()).toEqual(['amy', 'bob', 'owner'])
  expect(got.owner).toContain('88,888')
  expect(got.owner).toContain('這個月（12 月）　訂單的金額加總　1,500 元（上個月 100 元')
  expect(got.owner).toContain('十二月甲')
  expect(got.amy).toContain('1,500 元')
  expect(got.amy).not.toMatch(/薪|88,888/)
  expect(got.bob).toContain('200 元')
  expect(got.bob).not.toMatch(/薪|88,888|1,500|1,300|小林|十二月乙/)
  expect(mail.mails.every((m) => !m.to.includes(','))).toBe(true)

  // 只有自己看得到的報告，寄給別人是空的，先擋下。
  const mine = await ok('POST', at('tables', '訂單', 'views'), { name: '私人', kind: 'overview', mine: true, config: { ...EMPTY, tiles: [{ table: '訂單' }] } })
  await pool.query('update tabloom.views set owner = $2 where id = $1', [mine.id, ids.owner])
  expect((await send('PUT', at('deliveries', mine.id), { ...plan, people: [ids.amy!] })).body.error).toContain('amy@example.com 看不到')
  await ok('PUT', at('deliveries', mine.id), { ...plan, people: [ids.owner!] })
  await ok('DELETE', at('deliveries', mine.id))

  // 一個人寄不到，不影響其他人；離開的人不再寄。
  mail.mails.length = 0
  mail.refused.add('amy@example.com')
  await pool.query('update tabloom.users set active = false where id = $1', [ids.bob])
  await tick('2030-01-07T00:01:00Z')
  expect(mail.mails.map((m) => m.to)).toEqual(['owner@example.com'])
  expect((await ok<DeliveryInfo>('GET', at('deliveries', id))).saved).toMatchObject({ sent: 1, error: expect.stringMatching(/^amy@example.com：郵件伺服器不肯/) })
  await pool.query('update tabloom.users set active = true where id = $1', [ids.bob])
  // 不在這個資料庫的人不能寄。
  await signUp('out@example.com')
  const { rows: [out] } = await pool.query(`select id::text from tabloom.users where email = 'out@example.com'`)
  expect((await send('PUT', at('deliveries', id), { ...plan, people: [out.id] })).status).toBe(409)
})

test('每週整理：每個人是自己能修改的表；沒有變化就不送', async () => {
  const { id } = (await ok('POST', at('tables', '訂單', 'query'), { match: 'all', filters: [], sorts: [], search: '一月甲', limit: 1, offset: 0 })).rows[0]
  await ok('POST', at('tables', '訂單', 'changes'), { update: [{ id, values: { 金額: '8' } }] })
  await ok('POST', at('tables', '薪資', 'rows'), { values: { 名稱: '密新人' } })
  await pool.query(`update tabloom.history set at = '2029-12-26T03:00:00Z'`)
  const info = await ok<DeliveryInfo>('GET', at('deliveries', 'weekly'))
  expect(info.people.map((p) => p.email)).toEqual(['amy@example.com', 'owner@example.com'])
  expect((await send('PUT', at('deliveries', 'weekly'), { ...plan, people: [ids.bob!] })).status).toBe(409)
  expect((await send('PUT', at('deliveries', 'weekly'), { ...plan, every: 'month', people: [ids.amy!] })).status).toBe(400)
  await ok('PUT', at('deliveries', 'weekly'), { ...plan, people: [ids.amy!, ids.owner!] })
  await pool.query(`update tabloom.deliveries set sent_on = '2029-12-24'`)
  await tick('2029-12-31T00:01:00Z')
  const got = Object.fromEntries(mail.mails.map((m) => [m.to.split('@')[0], mail.textOf(m.data)]))
  expect(got.owner).toContain('上週的變化（12/24 到 12/30）')
  expect(got.owner).toMatch(/薪資　新增 \d+ 筆/)
  expect(got.amy).toContain('訂單')
  expect(got.amy).not.toMatch(/薪|密/)
  // 名稱沒有勾選就不列。
  expect(got.owner).not.toContain('密新人')
  mail.mails.length = 0
  await tick('2030-01-07T00:01:00Z')
  expect(mail.mails).toHaveLength(0)
  expect((await ok<DeliveryInfo>('GET', at('deliveries', 'weekly'))).saved).toMatchObject({ sent: 0, error: null })
})

test('只有管理者能設定；同事不能靠改報告或裡面的圖，把別的資料送到頻道', async () => {
  const { id, chart, config } = await report()
  const channel = await ok('POST', at('channels'), { name: '業務', url: HOOK })
  const save = { ...plan, channel: channel.id }
  for (const what of [id, 'weekly']) {
    expect((await send('GET', at('deliveries', what), undefined, amy)).status).toBe(403)
    expect((await send('PUT', at('deliveries', what), save, amy)).status).toBe(403)
    expect((await send('DELETE', at('deliveries', what), undefined, amy)).status).toBe(403)
    expect((await send('POST', at('deliveries', what, 'preview'), { span: null, detail: true, channel: null, timeZone: 'UTC' }, amy)).status).toBe(403)
  }
  expect((await send('POST', at('channels'), { name: 'x', url: HOOK }, amy)).status).toBe(403)
  expect((await send('DELETE', at('channels', channel.id), undefined, amy)).status).toBe(403)
  expect((await send('PATCH', at('channels', channel.id), { name: 'x' }, amy)).status).toBe(403)
  const own = await ok('GET', at('tables'), undefined, amy)
  const seen = own.tables.find((t: any) => t.name === '訂單').views
  const tiles = [...seen.find((v: any) => v.id === id).config.tiles, { table: '訂單', list: true, title: '加的' }]
  const edit = (view: string, patch: object, cookie = amy) => send('PATCH', at('views', view), patch, cookie)
  await ok('PUT', at('deliveries', id), save)
  expect((await edit(id, { config: { ...config, tiles } })).status).toBe(403)
  const picture = seen.find((v: any) => v.id === chart).config
  expect((await edit(chart, { config: { ...picture, by: '名稱' } })).status).toBe(403)
  // 名稱、說明與排序也會送出去。
  expect((await edit(id, { name: '別的話' })).status).toBe(403)
  expect((await edit(chart, { name: '別的話' })).status).toBe(403)
  expect((await edit(id, { config: { ...seen.find((v: any) => v.id === id).config, note: '別的話' } })).status).toBe(403)
  expect((await edit(chart, { config: { ...picture, sorts: [{ field: '業務', desc: true }] } })).status).toBe(403)
  // 不影響送出內容的照樣可以改；管理者可以改；只寄 email 時各看各的，不必擋。
  expect((await edit(chart, { config: { ...picture, chart: { ...picture.chart, shape: 'pie' } } })).status).toBe(200)
  expect((await edit(id, { config: { ...config, note: 'x' } }, owner)).status).toBe(200)
  await ok('PUT', at('deliveries', id), { ...plan, people: [ids.amy!] })
  expect((await edit(id, { config: { ...config, tiles } })).status).toBe(200)
})

test('管理者的帳號停用後不送到頻道；移出再加回來的人不會自己恢復收信', async () => {
  const { id } = await report()
  const channel = (await ok('POST', at('channels'), { name: '業務', url: HOOK })).id
  await ok('PUT', at('deliveries', id), { ...plan, channel, people: [ids.amy!, ids.bob!] })
  sent.length = 0
  await pool.query(`update tabloom.deliveries set sent_on = '2029-12-24'`)
  await pool.query('update tabloom.users set active = false where id = $1', [ids.owner])
  try { await tick('2029-12-31T00:01:00Z') } finally { await pool.query('update tabloom.users set active = true where id = $1', [ids.owner]) }
  expect(sent).toHaveLength(0)
  expect(mail.mails).toHaveLength(2)
  expect((await ok<DeliveryInfo>('GET', at('deliveries', id))).saved).toMatchObject({ sent: 2, error: expect.stringContaining('換人管理') })
  await tick('2030-01-07T00:01:00Z')
  expect(sent).toHaveLength(1)

  const again = async () => {
    await ok('DELETE', at('members', ids.bob!))
    await ok('POST', at('members'), { email: 'bob@example.com', access: 'view' })
  }
  await again()
  expect((await ok<DeliveryInfo>('GET', at('deliveries', id))).saved!.people).toEqual([ids.amy])
  // 沒有剩下任何人，也沒有頻道，就不再排。
  await ok('PUT', at('deliveries', id), { ...plan, people: [ids.bob!] })
  await again()
  expect((await ok<DeliveryInfo>('GET', at('deliveries', id))).saved).toBeNull()
})

test('從群組進來的人離開群組之後，不再收信，加回來也不會自己恢復', async () => {
  const groups = async (method: 'GET' | 'POST' | 'DELETE', path: string, payload?: object) => {
    const res = await made.app.inject({ method, url: `/api/groups${path}`, payload, headers: { host: 'localhost:3000', cookie: owner } })
    expect([res.statusCode, res.json().error]).toEqual([200, undefined])
    return res.json()
  }
  await signUp('cat@example.com')
  const { rows: [cat] } = await pool.query<{ id: string }>(`select id::text from tabloom.users where email = 'cat@example.com'`)
  const group = (await groups('POST', '', { name: '寄信的群組' })).id, join = () => groups('POST', `/${group}/people`, { emails: ['cat@example.com'] })
  await join()
  await ok('POST', at('groups'), { group, access: 'view' })
  const { id } = await report()
  await ok('PUT', at('deliveries', id), { ...plan, people: [ids.amy!, cat!.id] })
  await groups('DELETE', `/${group}/people/${cat!.id}`)
  await join()
  expect((await ok<DeliveryInfo>('GET', at('deliveries', id))).saved!.people).toEqual([ids.amy])
  await groups('DELETE', `/${group}`)
})

test('沒有設定郵件伺服器時，其他照常，只是不能選 email', async () => {
  const { id } = await report()
  expect(await ok<DeliveryInfo>('GET', at('deliveries', id), undefined, owner, plain)).toMatchObject({ mail: false })
  expect((await send('PUT', at('deliveries', id), { ...plan, people: [ids.amy!] }, owner, plain)).body.error).toContain('還沒有設定郵件伺服器')
  // 連不上時存的當下就說。
  const broken = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000', mail: { host: '127.0.0.1', port: 1, from: 'a@example.com' } })
  try {
    const { status, body } = await send('PUT', at('deliveries', id), { ...plan, people: [ids.amy!] }, owner, broken)
    expect([status, body.error]).toEqual([502, expect.stringContaining('連不上郵件伺服器')])
    expect(body.error).not.toContain('127.0.0.1')
  } finally { await broken.app.close() }
})

test('刪掉的畫面放得回來，還在原本的報告裡；會送到頻道的只有管理者能放回來', async () => {
  const { id, chart } = await report()
  const channel = await ok('POST', at('channels'), { name: '業務', url: HOOK })
  await ok('PUT', at('deliveries', id), { ...plan, channel: channel.id })
  const find = async (view: string) => (await ok('GET', at('tables'))).tables.find((t: any) => t.name === '訂單').views.find((v: any) => v.id === view)
  const old = await find(chart)
  await ok('DELETE', at('views', chart))
  expect(await find(chart)).toBeUndefined()
  const again = { kind: 'chart', name: old.name, config: old.config, was: chart }
  expect((await send('POST', at('tables', '訂單', 'views'), again, amy)).status).toBe(403)
  expect((await ok('POST', at('tables', '訂單', 'views'), again)).id).toBe(chart)
  expect((await find(chart)).config).toEqual(old.config)
  // 還在的不會被蓋掉，沒用過的編號也拿不到；之後新增的照樣往下編。
  const more = [again, { ...again, was: '999999' }, { ...again, was: undefined }]
  const ids_ = [] as string[]
  for (const m of more) ids_.push((await ok('POST', at('tables', '訂單', 'views'), m)).id)
  expect(new Set([chart, '999999', ...ids_]).size).toBe(5)
})

test('分享給全公司的資料庫，送到頻道的只含全公司看得到的：收起來的表不出現', async () => {
  const { id } = await report()
  const channel = await ok('POST', at('channels'), { name: '業務', url: HOOK })
  await ok('PUT', at('deliveries', id), { ...plan, every: 'month', span: '上個月', channel: channel.id })
  const whole = (await pool.query(`insert into tabloom.groups (name, claim) values ('全公司', '*') returning id::text`)).rows[0].id
  await ok('POST', at('groups'), { group: whole, access: 'view', hidden: ['薪資'] })
  try {
    sent.length = 0
    await pool.query(`update tabloom.deliveries set sent_on = '2029-12-01'`)
    await tick('2030-01-01T00:01:00Z')
    expect(sent).toHaveLength(1)
    expect(sent[0]!.text).toContain('訂單的金額加總　1,500 元')
    expect(sent[0]!.text).not.toContain('88,888')
    expect(sent[0]!.text).not.toContain('月薪')
    // 預覽也一樣，管理者送出前就看得到頻道裡會出現什麼。
    const preview = await ok('POST', at('deliveries', id, 'preview'), { span: '上個月', detail: false, channel: channel.id, timeZone: 'Asia/Taipei' })
    expect(JSON.stringify(preview)).not.toContain('88,888')
    expect(preview.preview.everyone).toBe(true)
    // 每天的提醒也一樣：全公司看不到的表不送，說出原因；看得到的照送。
    const remind = async (name: string) => (await ok('POST', at('tables', name.replace('的', ''), 'views'), { name: `${name}提醒`, kind: 'grid', config: { ...EMPTY, remind: true } })).id as string
    const teams = (view: string) => send('PUT', at('views', view, 'teams'), { url: HOOK, hour: 8, timeZone: 'Asia/Taipei' })
    expect((await teams(await remind('薪資'))).body.error).toContain('全公司看不到「薪資」')
    const open = await remind('訂單')
    expect((await teams(open)).status).toBe(200)
    expect((await ok('GET', at('views', open, 'teams'))).preview.everyone).toBe(true)
    // 條件用到收起來的欄位：少了條件的數字會多算，所以不列、不送，要說原因；名稱收起來的也不說成沒有填。
    const of = async (name: string, config: object) => (await ok('POST', at('tables', '訂單', 'views'), { name, kind: 'grid', config: { ...EMPTY, ...config } })).id as string
    const king = { filters: [{ field: '業務', op: 'is', value: '小王' }] }, only = await of('小王接的', king), nudge = await of('小王的提醒', { ...king, remind: true })
    const page = (await ok('POST', at('tables', '訂單', 'views'), { name: '業務報告', kind: 'overview', config: { ...EMPTY, tiles: [{ table: '訂單', view: only }, { table: '訂單', title: '全部幾張' }] } })).id
    const lines = async () => (await ok('POST', at('deliveries', page, 'preview'), { span: null, detail: false, channel: channel.id, timeZone: 'Asia/Taipei' })).preview.lines as string[]
    expect(await lines()).toEqual(['小王接的　2 筆', '全部幾張　4 筆'])
    await ok('PUT', at('tables', '訂單', 'grades'), { levels: { 業務: 'hide', 名稱: 'mask' } })
    expect(await lines()).toEqual(['注意：有些數字用到收件的人看不到的欄位，沒有列出來', '全部幾張　4 筆'])
    expect((await teams(nudge)).body.error).toContain('條件用到全公司看不到的欄位')
    expect((await ok('GET', at('views', open, 'teams'))).preview.lines[0]).toMatch(/^名稱沒有公開/)
    // 管理者的例外：他確定頻道裡都是該看的人，那一份就照他看得到的送。預設不開，別人開不了。
    const body = { span: '上個月', detail: false, channel: channel.id, timeZone: 'Asia/Taipei' }
    expect((await ok<DeliveryInfo>('GET', at('deliveries', id))).everyone).toBe(true)
    expect(JSON.stringify(await ok('POST', at('deliveries', id, 'preview'), { ...body, whole: true }))).toContain('88,888')
    expect(JSON.stringify((await send('POST', at('deliveries', id, 'preview'), { ...body, whole: true }, amy)).body)).not.toContain('88,888')
    await ok('PUT', at('deliveries', id), { ...plan, every: 'month', span: '上個月', channel: channel.id, whole: true })
    expect((await ok<DeliveryInfo>('GET', at('deliveries', id))).saved!.whole).toBe(true)
    sent.length = 0
    await pool.query(`update tabloom.deliveries set sent_on = '2029-12-01'`)
    await tick('2030-01-01T00:01:00Z')
    expect(sent[0]!.text).toContain('88,888')
    // 再存一次沒有勾，就回到只送全公司看得到的。
    await ok('PUT', at('deliveries', id), { ...plan, every: 'month', span: '上個月', channel: channel.id })
    expect((await ok<DeliveryInfo>('GET', at('deliveries', id))).saved!.whole).toBe(false)
    // 每天的提醒也可以例外；兩種預覽都給管理者看。
    const pay = await remind('薪資的')
    expect((await send('PUT', at('views', pay, 'teams'), { url: HOOK, hour: 8, timeZone: 'Asia/Taipei' })).status).toBe(409)
    await ok('PUT', at('views', pay, 'teams'), { url: HOOK, hour: 8, timeZone: 'Asia/Taipei', whole: true })
    const seen = await ok('GET', at('views', pay, 'teams'))
    expect(seen.notice.whole).toBe(true)
    expect(seen.preview.title).toContain('全公司看不到「薪資」')
    expect(seen.preview.whole.title).toContain('薪資的提醒')
  } finally {
    const { rows: [s] } = await pool.query(`select id::text from tabloom.shares where group_id = $1`, [whole])
    await ok('DELETE', at('groups', s.id))
    await pool.query('delete from tabloom.groups where id = $1', [whole])
  }
})
