import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Answer } from '../shared/types.ts'
import { createApp, type AppOptions } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'
import { PRODUCT_FIELDS, PRODUCT_ROWS, PRODUCTS, QUESTIONS } from '../ux/products.ts'

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_test'
type Created = Awaited<ReturnType<typeof createApp>>
let rules: Created, smart: Created
let owner: string, reader: string, db: string

/** 假的模型：記下收到的內容，回覆 reply。 */
let reply: { status?: number; content: string; refuse?: string } = { content: '' }
let received = ''
const model = createServer((req, res) => {
  let body = ''
  req.on('data', (c) => { body += c })
  req.on('end', () => {
    received = body
    expect(req.url).toBe('/v1/chat/completions')
    expect(req.headers.authorization).toBe('Bearer test-key')
    // 有些模型不接受某個設定，會回 400。
    if (reply.refuse && reply.refuse in JSON.parse(body)) { res.writeHead(400, { 'content-type': 'application/json' }).end('{"error":{"message":"…","code":"unsupported"}}'); return }
    res.writeHead(reply.status ?? 200, { 'content-type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content: reply.content } }] }))
  })
})

const start = (options: Partial<AppOptions> = {}) => createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000', ...options })
async function call<T = any>({ app }: Created, method: 'GET' | 'POST' | 'PUT', path: string, payload?: object, cookie = owner, status = 200): Promise<T> {
  const res = await app.inject({ method, url: encodeURI(`/api${path}`), payload, headers: { host: 'localhost:3000', cookie } })
  expect(res.statusCode, res.body).toBe(status)
  return res.json()
}
const ask = (question: string, more: object = {}, app = rules, cookie = owner) => call<Answer>(app, 'POST', `/databases/${db}/ask`, { question, ...more }, cookie)
const found = (a: Answer) => a.rows.map((r) => r.values['型號']).sort()

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  await new Promise<void>((done) => { model.listen(0, '127.0.0.1', done) })
  rules = await start()
  smart = await start({ ai: { url: `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1/`, model: 'test', key: 'test-key' } })
  const signUp = async (token: string) => `tabloom_session=${(await rules.auth.acceptInvite(token, 'correct horse battery')).token}`
  owner = await signUp(await rules.auth.invite('owner@example.com', true))
  const { hostname: host, port, pathname, username, password } = new URL(TEST_URL)
  db = (await call(rules, 'POST', '/databases', { name: '測試', host, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  // 還沒有表格時也不能出錯。
  expect(await ask('有哪些產品')).toMatchObject({ table: null, total: 0 })
  await call(rules, 'POST', `/databases/${db}/tables`, { name: PRODUCTS, fields: PRODUCT_FIELDS })
  for (const values of PRODUCT_ROWS) await call(rules, 'POST', `/databases/${db}/tables/${PRODUCTS}/rows`, { values })
  await call(rules, 'POST', `/databases/${db}/tables`, { name: '通訊錄', fields: [{ name: '姓名', kind: 'text' }, { name: '分機', kind: 'text' }, { name: '部門', kind: 'select', options: ['業務', '採購'] }] })
  for (const [姓名, 分機, 部門] of [['王小明', '1201', '業務'], ['陳美玲', '1305', '採購']]) await call(rules, 'POST', `/databases/${db}/tables/通訊錄/rows`, { values: { 姓名, 分機, 部門 } })
  reader = await signUp((await call(rules, 'POST', `/databases/${db}/members`, { email: 'reader@example.com', access: 'view' })).token)
})
afterAll(async () => {
  const { rows } = await pool.query<{ username: string }>('select username from tabloom.members where access is not null')
  await rules.app.close(); await smart.app.close()
  for (const r of rows) await dropRole(pool, r.username)
  await pool.end()
  model.close()
})

test.each(QUESTIONS)('業務問：$ask', async ({ ask: question, find, unsure = [] }) => {
  const a = await ask(question)
  expect({ found: found(a), unsure: a.unsure }).toEqual({ found: find, unsure })
  expect(a.by).toBe('rules')
})

test('換了說法時不自己猜，問是不是在說某個欄位', async () => {
  const a = await ask('要 27 吋以上、可以掛在牆上、醫療用的螢幕，有哪些型號？')
  expect(a).toMatchObject({ total: 3, unsure: ['掛在牆上'], maybe: [{ word: '掛在牆上', field: '是否可壁掛' }] })
  expect((await ask('OLED、支援觸控')).maybe).toEqual([])
})

test('表格的名稱就在說錢時，各多少和總共多少都是金額', async () => {
  await call(rules, 'POST', `/databases/${db}/tables`, { name: '費用', fields: [{ name: '說明', kind: 'text' }, { name: '類別', kind: 'select', options: ['差旅', '文具'] }, { name: '金額', kind: 'number' }, { name: '日期', kind: 'date' }] })
  for (const [說明, 類別, 金額, 日期] of [['高鐵', '差旅', '1500', '2026-11-02'], ['住宿', '差旅', '2500', '2026-11-03'], ['紙', '文具', '300', '2026-12-01']]) await call(rules, 'POST', `/databases/${db}/tables/費用/rows`, { values: { 說明, 類別, 金額, 日期 } })
  const by = async (q: string) => Object.fromEntries((await ask(q)).groups!.map((g) => [g.label, Number(g.value)]))
  expect(Number((await ask('費用總共多少')).value)).toBe(4300)
  for (const q of ['每個類別的費用各多少', '每個類別的費用是多少', '各類別費用', '每個類別的費用總共多少']) expect(await by(q), q).toEqual({ 差旅: 4000, 文具: 300 })
  expect(await by('哪個類別的費用最多')).toEqual({ 差旅: 4000 })
  expect(await by('每個月的費用各多少')).toEqual({ '2026-11': 4000, '2026-12': 300 })
  expect(await by('每個類別的費用各有幾筆')).toEqual({ 差旅: 2, 文具: 1 })
  await call(rules, 'DELETE' as 'POST', `/databases/${db}/tables/費用`, undefined)
})

test('問花多少、賣最好時，看的是實際支出與訂單，不是預算或售價；答不出來就說', async () => {
  await call(rules, 'POST', `/databases/${db}/tables`, { name: '部門預算', fields: [{ name: '項目', kind: 'text' }, { name: '部門', kind: 'select', options: ['總務', '資訊', '人資'] }, { name: '月份', kind: 'date' }, { name: '預算', kind: 'number' }, { name: '實際支出', kind: 'number' }] })
  for (const [部門, 月份, 預算, 實際支出] of [['總務', '2026-10-01', '1000', '1050'], ['總務', '2026-11-01', '1000', '1150'], ['資訊', '2026-10-01', '900', '700'], ['資訊', '2026-11-01', '900', '1000'], ['人資', '2026-10-01', '1500', '400'], ['人資', '2026-12-01', '1500', '400']] as const)
    await call(rules, 'POST', `/databases/${db}/tables/部門預算/rows`, { values: { 項目: `${月份}${部門}`, 部門, 月份, 預算, 實際支出 } })
  const say = async (q: string) => { const a = await ask(q); return { value: a.value === null ? a.groups?.map((g) => [g.label, Number(g.value)]) : a.value, unsure: a.unsure } }
  for (const q of ['預算花最多的部門', '哪個部門花最多錢', '花費最高的部門', '哪個部門用最多錢', '花超過 2000 的部門']) expect(await say(q), q).toEqual({ value: [['總務', 2200]], unsure: [] })
  expect(await say('平均每個部門花多少')).toEqual({ value: [['總務', 1100], ['資訊', 850], ['人資', 400]], unsure: [] })
  expect(await say('每個部門花了多少')).toEqual({ value: [['總務', 2200], ['資訊', 1700], ['人資', 800]], unsure: [] })
  expect(await say('總務花了多少')).toEqual({ value: '2200', unsure: [] })
  expect(await say('總務還剩多少錢')).toEqual({ value: '-200', unsure: [] })
  // 用了幾趴是兩個合計相除；平均一個月是總數除以有資料的月數。
  expect(await say('總務的預算用了幾趴')).toEqual({ value: '110', unsure: [] })
  expect(await say('哪個部門的預算使用率最低')).toEqual({ value: [['人資', 26.67]], unsure: [] })
  expect(await say('總務平均一個月花多少')).toEqual({ value: '1100', unsure: [] })
  expect(await say('平均一個月花多少')).toEqual({ value: '1566.67', unsure: [] })
  reply = { content: JSON.stringify({ table: '部門預算', filters: [{ field: '部門', op: 'is', value: '總務' }], calc: { op: 'sum', field: '實際支出', per: '預算', unit: '%' } }) }
  expect(await ask('總務的預算用了幾趴', {}, smart)).toMatchObject({ value: '110', unsure: [] })
  // 一次都沒賣過的才是賣最差的，只看訂單看不出來。
  expect((await ask('賣最差的產品')).unsure).not.toEqual([])
  // 這裡沒有訂單，不能拿售價最高的當答案。
  expect((await ask('賣最好的產品')).unsure).not.toEqual([])
  expect(await say('哪個部門超支最多')).toEqual({ value: [['總務', 200]], unsure: [] })
  expect(await say('總務部超支多少')).toEqual({ value: '200', unsure: [] })
  for (const q of ['花費前兩名的部門是哪兩個', '實際支出最多的前兩個部門']) expect(await say(q), q).toEqual({ value: [['總務', 2200], ['資訊', 1700]], unsure: [] })
  await call(rules, 'DELETE' as 'POST', `/databases/${db}/tables/部門預算`, undefined)
})

test('兩個數字一起問：都要回答，而且只算兩個都有填的', async () => {
  // 沒說哪一年的「10 月」是今年，所以資料也放今年。
  const Y = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 4)
  await call(rules, 'POST', `/databases/${db}/tables`, { name: '部門費用', fields: [{ name: '項目', kind: 'text' }, { name: '月份', kind: 'date' }, { name: '部門', kind: 'select', options: ['總務部', '資訊部', '業務部'] }, { name: '預算', kind: 'number' }, { name: '實際支出', kind: 'number' }] })
  for (const [月份, 部門, 預算, 實際支出] of [[`${Y}-09-01`, '總務部', '100', '90'], [`${Y}-10-01`, '總務部', '100', '105'], [`${Y}-09-01`, '資訊部', '300', '360'], [`${Y}-10-01`, '資訊部', '300', '340'], [`${Y}-09-01`, '業務部', '200', '210'], [`${Y}-10-01`, '業務部', '200', '200'], [`${Y}-11-01`, '資訊部', '300', null], [`${Y}-11-01`, '業務部', '200', null]] as const)
    await call(rules, 'POST', `/databases/${db}/tables/部門費用/rows`, { values: { 項目: `${月份}${部門}`, 月份, 部門, 預算, 實際支出 } })
  for (const q of ['每個部門的預算和實際支出各多少', '各部門預算跟實際支出是多少', '每個部門的預算和實際各多少', '每個部門預算、實際支出差多少']) {
    const a = await ask(q)
    expect({ groups: a.groups?.map((g) => [g.label, Number(g.value), Number(g.also)]), skipped: a.skipped, unsure: a.unsure }, q).toEqual({ groups: [['總務部', 200, 195], ['資訊部', 600, 700], ['業務部', 400, 410]], skipped: 2, unsure: [] })
  }
  const all = await ask('預算和實際支出總共各多少')
  expect([Number(all.value), Number(all.also), all.skipped]).toEqual([1200, 1305, 2])
  // 資料是 2026 年的，只說「10 月」指的是今年，所以固定是哪一天問的。
  const over = async (q: string) => { const a = await ask(q, { clock: { today: '2026-12-28', timeZone: 'Asia/Taipei' } }); return { groups: a.groups?.map((g) => [g.label, Number(g.value)]), unsure: a.unsure } }
  for (const q of ['哪個部門超出預算最多', '哪個部門超出預算最多？超出多少', '超支最多的是哪個部門', '哪個部門超支最多']) expect(await over(q), q).toEqual({ groups: [['資訊部', 100]], unsure: [] })
  // 每個部門有好幾筆，要加起來比，不是最大的那一筆。
  for (const q of ['哪個部門實際支出最多', '實際支出最多的部門']) expect(await over(q), q).toEqual({ groups: [['資訊部', 700]], unsure: [] })
  expect(await over('哪些部門還有預算')).toEqual({ groups: [['總務部', 5]], unsure: [] })
  for (const q of ['預算用掉最多的部門', '哪個部門用掉最多預算']) expect(await over(q), q).toEqual({ groups: [['資訊部', 700]], unsure: [] })
  expect(await over('哪些部門的預算還剩超過 3')).toEqual({ groups: [['總務部', 5]], unsure: [] })
  expect(await over('哪些部門的預算還剩超過 10')).toEqual({ groups: [], unsure: [] })
  expect(Number((await ask('總務部還有多少預算')).value)).toBe(5)
  expect(await over('哪個部門剩最少預算')).toEqual({ groups: [['資訊部', -100]], unsure: [] })
  expect(Number((await ask('資訊部的預算還剩多少')).value)).toBe(-100)
  for (const q of ['哪個部門還剩最多預算', '哪個部門預算剩最多']) expect(await over(q), q).toEqual({ groups: [['總務部', 5]], unsure: [] })
  expect(await over('哪個月超出預算最多')).toEqual({ groups: [[`${Y}-09`, 60]], unsure: [] })
  expect(await over('10 月哪個部門超出預算最多')).toEqual({ groups: [['資訊部', 40]], unsure: [] })
  expect(await over('哪些部門超出預算')).toEqual({ groups: [['資訊部', 100], ['業務部', 10]], unsure: [] })
  // 模型也能這樣查；和規則讀得一樣時不必列兩種。
  reply = { content: JSON.stringify({ table: '部門費用', filters: [], calc: { op: 'sum', field: '預算', also: '實際支出', by: { field: '部門' } } }) }
  const smartly = await ask('每個部門的預算和實際支出各多少', {}, smart)
  expect(smartly).toMatchObject({ by: 'ai', skipped: 2 }); expect(smartly.other).toBeUndefined()
  await call(rules, 'DELETE' as 'POST', `/databases/${db}/tables/部門費用`, undefined)
})

test('連過來的資料要符合條件：沒買過、這一季沒下單、合計比庫存多', async () => {
  const table = (name: string, fields: object[]) => call(rules, 'POST', `/databases/${db}/tables`, { name, fields })
  const add = async (name: string, values: object) => (await call(rules, 'POST', `/databases/${db}/tables/${name}/rows`, { values })).id as string
  await table('商品', [{ name: '品名', kind: 'text' }, { name: '類別', kind: 'select', options: ['螢幕', '印表機'] }, { name: '庫存', kind: 'number' }, { name: '重量（公斤）', kind: 'number' }])
  await table('客戶', [{ name: '名稱', kind: 'text' }, { name: '地區', kind: 'select', options: ['北部', '南部'] }])
  await table('訂單', [{ name: '單號', kind: 'text' }, { name: '客戶', kind: 'link', linkTable: '客戶' }, { name: '商品', kind: 'link', linkTable: '商品' }, { name: '數量', kind: 'number' }, { name: '下單日', kind: 'date' }, { name: '狀態', kind: 'select', options: ['報價中', '已下單', '已出貨'] }])
  const [screen, printer] = [await add('商品', { 品名: 'S1', 類別: '螢幕', 庫存: '5', '重量（公斤）': '6' }), await add('商品', { 品名: 'R1', 類別: '印表機', 庫存: '9', '重量（公斤）': '2' })]
  const [east, west, none] = [await add('客戶', { 名稱: '大山', 地區: '北部' }), await add('客戶', { 名稱: '小河', 地區: '南部' }), await add('客戶', { 名稱: '新來', 地區: '北部' })]
  expect(none).toBeTruthy()
  for (const [單號, 客戶, 商品, 數量, 下單日, 狀態] of [['A1', east, screen, '3', '2026-11-02', '已下單'], ['A2', east, screen, '4', '2026-12-02', '已下單'], ['A3', west, printer, '8', '2026-08-02', '已下單'], ['A4', west, printer, '8', '2026-08-05', '已出貨']]) await add('訂單', { 單號, 客戶, 商品, 數量, 下單日, 狀態 })
  const list = async (q: string) => { const a = await ask(q, { clock: { today: '2026-12-28', timeZone: 'Asia/Taipei' } }); return [a.rows.map((r) => r.values['名稱'] ?? r.values['品名']).sort().join(), ...a.unsure] }
  expect(await list('這一季沒下單的客戶')).toEqual(['小河,新來'])
  expect(await list('超過 90 天沒下單的北部客戶')).toEqual(['新來'])
  expect(await list('上一季有下單、這一季沒有的客戶')).toEqual(['小河'])
  expect(await list('沒買過螢幕的客戶')).toEqual(['小河,新來'])
  expect(await list('買過印表機但沒買過螢幕的客戶')).toEqual(['小河'])
  for (const q of ['已下單的量加起來比庫存多的商品', '哪些商品的庫存不夠出已下單的']) expect(await list(q), q).toEqual(['S1'])
  expect(await list('訂單數量加起來超過庫存的商品')).toEqual(['R1,S1'])
  expect(await list('沒買過印表機的客戶，報價跟已出貨的不算')).toEqual(['大山,新來'])
  expect(await list('從來沒買過印表機的客戶，已出貨才算買')).toEqual(['大山,新來'])
  expect(await list('手上沒有任何已出貨訂單的客戶')).toEqual(['大山,新來'])
  // 自己的數字和連過來的合計相減、相除。
  await call(rules, 'POST', `/databases/${db}/tables/商品/rows`, { values: { 品名: 'PR-330', 類別: '印表機', 庫存: '10' } }).then((p) => add('訂單', { 單號: 'A5', 客戶: west, 商品: p.id, 數量: '25', 下單日: '2026-12-05', 狀態: '已下單' }))
  for (const [q, n] of [['PR-330 庫存扣掉已下單的還剩多少', -15], ['PR-330 已下單的加起來比庫存多幾台', 15], ['假設已下單的 PR-330 全部出掉，庫存還剩多少', -15], ['PR-330 已下單的數量是庫存的幾倍', 2.5]] as const) {
    const a = await ask(q); expect([Number(a.value), a.unsure], q).toEqual([n, []])
  }
  expect((await ask('每一支已下單的數量是庫存的幾倍')).groups?.map((g) => [g.label, Number(g.value)])).toEqual([['PR-330', 2.5], ['S1', 1.4], ['R1', 0.89]])
  expect(Number((await ask('PR-330 的庫存是已下單數量的幾倍')).value)).toBe(0.4)
  // 期間、狀態的各種說法都是同一件事。
  const idle = (await ask('10 月 1 號到今天沒下單的客戶，只算已下單和已出貨')).rows.map((r) => r.id)
  expect(idle.length).toBeGreaterThan(0)
  for (const q of ['第四季（10 月 1 號到今天）沒下單的客戶，報價中的不算下單', '哪些客戶 10 月 1 號到今天沒有已下單或已出貨的訂單', '10 月 1 號到今天沒下單的客戶有誰，已下單跟已出貨才算，沒買過的也算進來']) {
    const a = await ask(q); expect([a.rows.map((r) => r.id), a.unsure], q).toEqual([idle, []])
  }
  // 後面說的是只算哪些單，不是拿來比的兩邊。
  const versus = await ask('這個月下單的數量比上個月多多少？只算已下單和已出貨的', { clock: { today: '2026-12-28', timeZone: 'Asia/Taipei' } })
  expect([versus.sides?.items.map((x) => x.label), versus.unsure]).toEqual([['這個月', '上個月'], []])
  // 兩樣都買過，不是買過其中一樣。
  expect(await list('哪些客戶 R1 跟 PR-330 都有買過')).toEqual(['小河'])
  expect(await list('哪些客戶 R1 跟 S1 都有買過')).toEqual([''])
  expect(await list('買過印表機沒買過螢幕的有誰')).toEqual(['小河'])
  // 模型把「最近 30 天」寫成 within 時，不能把更早的也算進來。
  reply = { content: JSON.stringify({ table: '訂單', filters: [{ field: '下單日', op: 'within', value: '30' }] }) }
  expect((await ask('最近 30 天的訂單', { clock: { today: '2026-12-28', timeZone: 'Asia/Taipei' } }, smart)).rows.map((r) => r.values['單號']).sort()).toEqual(['A2', 'A5'])
  // 看不懂的條件要說出來，不能當成從來沒下過單。
  expect((await list('沒買過會發光的客戶')).length).toBeGreaterThan(1)
  expect(await list('5 磅以下的商品')).toEqual(['R1'])
  for (const name of ['訂單', '客戶', '商品']) await call(rules, 'DELETE' as 'POST', `/databases/${db}/tables/${name}`, undefined)
})

test('從問題看出要查哪張表，也可以指定', async () => {
  const a = await ask('王小明的分機')
  expect(a.table).toBe('通訊錄')
  expect(a.rows.map((r) => r.values['分機'])).toEqual(['1201'])
  // 指定的表裡沒有這個人，不能把整張表當成答案。
  expect(await ask('王小明的分機', { table: PRODUCTS })).toMatchObject({ table: PRODUCTS, rows: [], total: 0, unsure: ['王小明的分機'] })
  // 只寫了一部分也找得到。
  expect((await ask('小明的分機')).rows.map((r) => r.values['姓名'])).toEqual(['王小明'])
})

test('沒有完全符合時，說出拿掉哪個條件就有；拿掉後重新查', async () => {
  const a = await ask('OLED 的醫療螢幕')
  expect(a.near.map((n) => [a.filters[n.without]!.field, n.count])).toEqual(expect.arrayContaining([['面板', 3], ['應用', 1]]))
  const b = await ask('OLED 的醫療螢幕', { table: PRODUCTS, plan: { match: 'all', filters: a.filters.filter((f) => f.field === '面板'), sorts: [], take: null, calc: null, versus: null } })
  expect(found(b)).toEqual(['DEMO-2702'])
})

test('表格不叫客戶、也沒有記狀態時，一樣看得懂買過與庫存', async () => {
  const table = (name: string, fields: object[]) => call(rules, 'POST', `/databases/${db}/tables`, { name, fields })
  const add = async (name: string, values: object) => (await call(rules, 'POST', `/databases/${db}/tables/${name}/rows`, { values })).id as string
  await table('買家', [{ name: '名稱', kind: 'text' }]); await table('貨品', [{ name: '名稱', kind: 'text' }, { name: '庫存', kind: 'number' }, { name: '重量（公斤）', kind: 'number' }])
  await table('訂單', [{ name: '名稱', kind: 'text' }, { name: '買家', kind: 'link', linkTable: '買家' }, { name: '貨品', kind: 'link', linkTable: '貨品' }, { name: '數量', kind: 'number' }, { name: '下單日', kind: 'date' }])
  const buyers: string[] = [], goods: string[] = []
  for (const n of ['大同', '永昌', '宏達', '新光']) buyers.push(await add('買家', { 名稱: n }))
  for (const [n, s, g] of [['K100', '50', '1.25'], ['K200', '5', '0.3']]) goods.push(await add('貨品', { 名稱: n, 庫存: s, '重量（公斤）': g }))
  for (const [i, [b, g, n]] of ([[0, 0, '10'], [0, 1, '2'], [1, 0, '5'], [2, 0, '3'], [2, 1, '4']] as const).entries()) await add('訂單', { 名稱: `o${i}`, 買家: buyers[b], 貨品: goods[g], 數量: n, 下單日: '2026-11-01' })
  const get = async (q: string) => { const a = await ask(q); return [a.table, a.value === null ? a.rows.map((r) => r.values['名稱']).sort().join() : Number(a.value), ...a.unsure] }
  expect(await get('買過 K100 也買過 K200 的買家')).toEqual(['買家', '大同,宏達'])
  expect(await get('買過 K100 沒買過 K200 的買家')).toEqual(['買家', '永昌'])
  expect(await get('K100 的庫存扣掉已下單還剩多少')).toEqual(['貨品', 32])
  // 沒有訂單的也要列，庫存一台都沒少。
  await add('貨品', { 名稱: 'K300', 庫存: '9' })
  expect((await ask('每個產品的庫存扣掉已下單還剩多少')).groups?.map((g) => [g.label, Number(g.value)]).sort()).toEqual([['K100', 32], ['K200', -1], ['K300', 9]])
  expect(await get('K100 多重，用公克')).toEqual(['貨品', 1250])
  expect(await get('K100 跟 K200 差幾公克')).toEqual(['貨品', 950])
  for (const name of ['訂單', '貨品', '買家']) await call(rules, 'DELETE' as 'POST', `/databases/${db}/tables/${name}`, undefined)
})

test('兩個都不要、範圍與沒有對應欄位的數字', async () => {
  expect((await ask('壁掛、防眩光都不要')).filters).toEqual([{ field: '是否可壁掛', op: 'isFalse' }, { field: '防眩光', op: 'isFalse' }])
  expect((await ask('IPS，重量 5 公斤以下')).unsure.join()).toContain('公斤以下')
  // 數字不能合併成其中一個，要說出沒用到哪一個。
  expect(await ask('可壁掛，27 吋、55 吋')).toMatchObject({ total: 2, unsure: ['55'] })
  const a = await ask('可壁掛的 IPS 或 OLED')
  expect({ found: found(a), unsure: a.unsure }).toEqual({ found: ['DEMO-2401', 'DEMO-2701', 'DEMO-2702', 'DEMO-3202'], unsure: [] })
})

test('從 Excel 匯入、都是文字的表也問得到', async () => {
  await call(rules, 'POST', `/databases/${db}/tables`, { name: '零件', fields: [{ name: '料號', kind: 'text' }, { name: '規格', kind: 'text' }, { name: '用途', kind: 'text' }, { name: '容量 (TB)', kind: 'number' }] })
  for (const [料號, 規格, 用途, tb] of [['P-1', 'X.2', '開機碟、資料庫', 3.84], ['P-2', 'Y.2 2280', '開機碟', 0.96], ['P-3', 'Y.2 22110', '邊緣運算', 0.96]]) await call(rules, 'POST', `/databases/${db}/tables/零件/rows`, { values: { 料號, 規格, 用途, '容量 (TB)': tb } })
  const parts = async (q: string) => { const a = await ask(q); return [a.rows.map((r) => r.values['料號']).join(), a.unsure.join()] }
  // 一格列出好幾項的也要找到，不能只找剛好一樣的。
  expect(await parts('開機碟有哪些')).toEqual(['P-1,P-2', ''])
  expect(await parts('x2，3840GB 以上')).toEqual(['P-1', ''])
  expect(await parts('Y.2 960G')).toEqual(['P-2,P-3', ''])
  expect(await parts('X.2 或 Y2 22110')).toEqual(['P-1,P-3', ''])
  expect(await parts('X.3 的零件')).toEqual(['', 'X.3'])
  await call(rules, 'POST', `/databases/${db}/tables/零件/query`, { match: 'all', filters: [{ field: '規格', op: 'oneOf', value: 'X.2 、Y.2 2280' }], sorts: [], search: '', limit: 9, offset: 0 }).then((p) => expect(p.total).toBe(2))
  // 只說了一部分、裡面有字母 v 的也找得到。
  await call(rules, 'POST', `/databases/${db}/tables/零件/rows`, { values: { 料號: 'P-9', 用途: 'Evoucher 機台' } })
  expect(await parts('voucher 的有哪些')).toEqual(['P-9', ''])
})

test('只看得到自己權限內的資料', async () => {
  const { members } = await call(rules, 'GET', `/databases/${db}/members`)
  const { userId } = members.find((m: { email: string }) => m.email === 'reader@example.com')
  await call(rules, 'PUT', `/databases/${db}/members/${userId}/limits/${PRODUCTS}`, { match: 'all', filters: [{ field: '應用', op: 'contains', value: '辦公' }] })
  await call(rules, 'PUT', `/databases/${db}/members/${userId}/limits/通訊錄`, { match: 'all', filters: [], hidden: true })
  expect(found(await ask('IPS 的有哪些', {}, rules, reader))).toEqual(['DEMO-2401', 'DEMO-2701'])
  expect((await ask('DEMO-5501 的負責人是誰', {}, rules, reader)).total).toBe(0)
  expect((await ask('王小明的分機', {}, rules, reader)).rows).toEqual([])
  // 送給模型的內容也不能提到看不到的表格。
  reply = { content: '{"table":null}' }
  await ask('王小明的分機', {}, smart, reader)
  expect(received).not.toContain('通訊錄')
})

test('接上模型：只送出名稱，不送出資料；結果仍由資料庫查詢', async () => {
  reply = { content: `好的：\n\`\`\`json\n${JSON.stringify({ table: PRODUCTS, match: 'all', filters: [{ field: '尺寸（吋）', op: 'gte', value: 27 }, { field: '應用', op: 'contains', value: '醫療' }], unsure: ['便宜'] })}\n\`\`\`` }
  const a = await ask('大一點、醫院用的，便宜就好', {}, smart)
  expect(a).toMatchObject({ by: 'ai', unsure: ['便宜'] })
  expect(found(a)).toEqual(['DEMO-2701', 'DEMO-2703', 'DEMO-3202'])
  expect(received).toContain('醫療')
  for (const secret of ['DEMO-', '示範 PM', '王小明', 'example.com']) expect(received).not.toContain(secret)
})

test('模型編出不存在的欄位、選項或表格時不照做，並說出來', async () => {
  reply = { content: JSON.stringify({ table: PRODUCTS, filters: [{ field: '面板', op: 'is', value: 'TN' }, { field: '價格', op: 'lt', value: '5000' }, { field: '面板', op: 'gt', value: 'IPS' }, null] }) }
  expect(await ask('TN 面板 5000 以下', {}, smart)).toMatchObject({ by: 'ai', filters: [], rows: [], total: 0, unsure: ['面板 TN', '價格 5000', '面板 IPS', '一項條件'] })
  reply = { content: JSON.stringify({ table: 'tabloom.users', filters: [] }) }
  expect(await ask('密碼', {}, smart)).toMatchObject({ table: null, rows: [] })
})

test('模型不能用時改用內建的規則', async () => {
  for (const r of [{ status: 500, content: '' }, { content: '我不知道' }]) {
    reply = r
    expect(await ask('有沒有 OLED 的電競螢幕', {}, smart)).toMatchObject({ by: 'fallback', total: 1 })
  }
})

test('要登入而且是成員才能問', async () => {
  await call(rules, 'POST', `/databases/${db}/ask`, { question: 'IPS' }, '', 401)
  await call(rules, 'POST', `/databases/${db}/ask`, { question: '  ' }, owner, 400)
})

test('模型的回覆前面有思考過程，或不接受 temperature 時一樣能用', async () => {
  const plan = JSON.stringify({ table: PRODUCTS, filters: [{ field: '面板', op: 'is', value: 'IPS' }] })
  for (const content of [`<think>{"table": "猜的"} 使用者要 IPS</think>${plan}`, `先想一下 {尺寸} 與 {"a": 1}，所以是：\n${plan}\n以上。`, `${JSON.stringify({ table: '草稿', filters: [] })}\n改成 ${plan}`]) {
    reply = { content }
    expect(found(await ask('IPS 的有哪些', {}, smart))).toEqual(found(await ask('IPS 的有哪些')))
  }
  reply = { content: plan, refuse: 'temperature' }
  expect(await ask('IPS 的有哪些', {}, smart)).toMatchObject({ by: 'ai', filters: [{ field: '面板', op: 'is', value: 'IPS' }] })
})

test('模型不能用時只記下狀態與錯誤代碼，不記問題的內容', async () => {
  const logged: string[] = []
  const log = console.error
  console.error = (...args) => { logged.push(args.join(' ')) }
  try {
    reply = { status: 429, content: '示範客戶的電話' }
    await ask('示範客戶的電話', {}, smart)
  } finally { console.error = log }
  expect(logged.join()).toContain('HTTP 429')
  expect(logged.join()).not.toContain('示範客戶')
})

test('說明裡寫「也叫」的別的說法，問的時候一樣聽得懂，而且不會送出說明', async () => {
  await call(rules, 'PUT', `/databases/${db}/tables/${PRODUCTS}/notes`, { fields: { 面板: '螢幕用的技術。IPS也叫：廣角屏、寬視屏' } })
  expect(found(await ask('廣角屏的有哪些'))).toEqual(found(await ask('IPS 的有哪些')))
  reply = { content: '{"table":null}' }
  await ask('廣角屏的有哪些', {}, smart)
  expect(received).toContain('IPS的有哪些')
  expect(received).not.toContain('螢幕用的技術')
  await call(rules, 'PUT', `/databases/${db}/tables/${PRODUCTS}/notes`, { fields: { 面板: '' } })
  expect(await ask('廣角屏的有哪些')).toMatchObject({ rows: [] })
})

test('模型讀不到資料，名稱寫法不同時換成表格裡有的；找不到就說出來', async () => {
  reply = { content: JSON.stringify({ table: PRODUCTS, filters: [{ field: '型號', op: 'oneOf', value: 'demo2401、DEMO-2701' }] }) }
  const a = await ask('demo2401 跟 DEMO-2701', {}, smart)
  expect(found(a)).toEqual(['DEMO-2401', 'DEMO-2701'])
  expect(a.other).toBeUndefined()
  reply = { content: JSON.stringify({ table: PRODUCTS, filters: [{ field: '型號', op: 'is', value: 'ZZ-1' }] }) }
  expect(await ask('ZZ-1 多大', {}, smart)).toMatchObject({ total: 0, unsure: ['ZZ-1'] })
  // 和某一筆比：數字由程式查，模型看不到。
  const compare = (value: string) => { reply = { content: JSON.stringify({ table: PRODUCTS, filters: [{ field: '尺寸（吋）', op: 'gt', value }] }) } }
  compare('demo2701')
  expect((await ask('比 demo2701 大的', {}, smart)).filters).toEqual([{ field: '尺寸（吋）', op: 'gt', value: '27' }])
  compare('ZZ-1')
  expect(await ask('比 ZZ-1 大的', {}, smart)).toMatchObject({ filters: [], unsure: ['尺寸（吋） ZZ-1'] })
})

test('模型和內建的規則讀得不一樣時，列出另一種讀法', async () => {
  reply = { content: JSON.stringify({ table: PRODUCTS, filters: [{ field: '面板', op: 'is', value: 'OLED' }] }) }
  const a = await ask('IPS 的有哪些', {}, smart)
  expect(a).toMatchObject({ by: 'ai', filters: [{ value: 'OLED' }], other: { table: PRODUCTS, filters: [{ field: '面板', op: 'is', value: 'IPS' }] } })
  reply = { content: JSON.stringify({ table: PRODUCTS, filters: [{ field: '面板', op: 'is', value: 'IPS' }] }) }
  expect((await ask('IPS 的有哪些', {}, smart)).other).toBeUndefined()
})

test('嫌某個型號不好、要找別的時，不拿那個型號當條件', async () => {
  const name = String(PRODUCT_ROWS[0]!['型號'])
  const a = await ask(`${name} 客戶嫌太重，其他 IPS 的有哪些`)
  expect(a.filters).toEqual([expect.objectContaining({ field: '面板', op: 'is', value: 'IPS' })])
  expect((await ask(`${name} 太大了，到底幾吋`)).filters).toEqual([expect.objectContaining({ value: name })])
})

test('先講一段原因再問時，只看最後一句；原因裡說到某一筆的名稱就不會丟掉', async () => {
  const name = String(PRODUCT_ROWS[0]!['型號'])
  const plain = await ask('IPS 的有哪些')
  const a = await ask('我才來兩週，想了解一下公司的規模，IPS 的有哪些')
  expect([a.total, a.filters, a.unsure]).toEqual([plain.total, plain.filters, []])
  const b = await ask(`老闆在問 ${name}，IPS 的有哪些`)
  expect(JSON.stringify([b.filters, b.unsure])).toContain(name)
})

test('模型可以問：合計超過多少的那幾組、有沒有符合條件的資料連過來、和打折後的數字比', async () => {
  const bank = [
    ['建案', [{ name: '名稱', kind: 'text' }, { name: '牌價', kind: 'number' }], [['甲案', 100], ['乙案', 200], ['丙案', 300]]],
    ['成交', [{ name: '編號', kind: 'text' }, { name: '建案', kind: 'link', linkTable: '建案' }, { name: '數量', kind: 'number' }, { name: '實收', kind: 'number' }, { name: '已付款', kind: 'checkbox' }],
      [['S1', '1', 2, 200, true], ['S2', '1', 1, 80, false], ['S3', '2', 1, 150, false]]],
  ] as const
  for (const [name, fields, rows] of bank) {
    await call(rules, 'POST', `/databases/${db}/tables`, { name, fields })
    for (const row of rows) await call(rules, 'POST', `/databases/${db}/tables/${name}/rows`, { values: Object.fromEntries(fields.map((f, i) => [f.name, row[i]])) })
  }
  const say = async (plan: object) => { reply = { content: JSON.stringify(plan) }; return ask('x', {}, smart) }
  const names = (a: Answer, field: string) => a.rows.map((r) => r.values[field]).sort()
  const having = await say({ table: '成交', calc: { op: 'sum', field: '實收', by: { field: '建案' }, having: { op: 'gt', value: 200 } } })
  expect(having.groups).toEqual([{ label: '甲案', value: '280', count: 2 }])
  expect(names(await say({ table: '建案', filters: [{ field: '成交', op: 'isFalse', from: '建案', where: [{ field: '已付款', op: 'isTrue' }] }] }), '名稱')).toEqual(['丙案', '乙案'].sort())
  const than = { field: '牌價', link: '建案', times: '數量' }
  expect(names(await say({ table: '成交', filters: [{ field: '實收', op: 'is', than }] }), '編號')).toEqual(['S1'])
  expect(names(await say({ table: '成交', filters: [{ field: '實收', op: 'lt', than: { ...than, rate: 0.8 } }] }), '編號')).toEqual(['S3'])
  expect((await say({ table: '成交', calc: { op: 'sum', field: '數量', times: { field: '牌價', link: '建案' }, minus: '實收' } })).value).toBe('70')
  const linked = (more: object) => say({ table: '建案', filters: [{ field: '成交', from: '建案', ...more }] }).then((a) => names(a, '名稱'))
  expect(await linked({ op: 'gte', value: 2 })).toEqual(['甲案'])
  expect(await linked({ op: 'is', value: 0 })).toEqual(['丙案'])
  expect(await linked({ op: 'gt', sum: '實收', than: { field: '牌價' } })).toEqual(['甲案'])
  expect(await linked({ op: 'isTrue', where: [{ field: '牌價', link: '建案', op: 'gte', value: '200' }] })).toEqual(['乙案'])
  // 寫錯欄位時說出來，不默默少一個條件。
  expect((await say({ table: '建案', filters: [{ field: '成交', op: 'isFalse', from: '建案', where: [{ field: '沒有這欄', op: 'isTrue' }] }] })).unsure).toEqual(['成交'])
  for (const name of ['成交', '建案']) await call(rules, 'DELETE' as 'POST', `/databases/${db}/tables/${name}`)
})

test('和某一個型號比：前面說了是哪個欄位，或同時比兩個欄位', async () => {
  const [a, b] = [await ask('尺寸比 DEMO-2701 小的有哪些'), await ask('比 DEMO-2701 大的有哪些')]
  expect(a.filters).toEqual([expect.objectContaining({ op: 'lt', value: '27' })])
  expect(b.filters).toEqual([expect.objectContaining({ op: 'gt', value: '27' })])
})

test('佔百分之幾、同一筆的兩個欄位一不一樣', async () => {
  const share = await ask('IPS 的產品佔百分之幾')
  const [ips, all] = [(await ask('IPS 的有哪些')).total, PRODUCT_ROWS.length]
  expect(share).toMatchObject({ calc: { op: 'count', share: [{ field: '面板', op: 'is', value: 'IPS' }] }, unsure: [] })
  expect(Number(share.value)).toBeCloseTo(ips / all * 100, 1)
  const plan = { match: 'all', filters: [{ field: '姓名', op: 'isNot', than: { field: '分機' } }], sorts: [], take: null, calc: null, versus: null }
  expect((await ask('x', { table: '通訊錄', plan })).total).toBe(2)
  expect((await ask('x', { table: '通訊錄', plan: { ...plan, filters: [{ field: '姓名', op: 'is', than: { field: '分機' } }] } })).total).toBe(0)
})

test('欄位名稱裡剛好有對方的選項時，不當成條件；連結欄位的空白與有填', async () => {
  await call(rules, 'POST', `/databases/${db}/tables`, { name: '模組', fields: [{ name: '料號', kind: 'text' }, { name: '廠別', kind: 'select', options: ['主板', '副板'] }] })
  const part = async (料號: string, 廠別: string) => (await call(rules, 'POST', `/databases/${db}/tables/模組/rows`, { values: { 料號, 廠別 } })).id
  const [p1, p2] = [await part('P1', '主板'), await part('P2', '副板')]
  await call(rules, 'POST', `/databases/${db}/tables`, { name: '組合', fields: [{ name: '名稱', kind: 'text' }, { name: '現行主板', kind: 'link', linkTable: '模組' }, { name: '現行副板', kind: 'link', linkTable: '模組' }] })
  for (const [名稱, 現行主板, 現行副板] of [['C1', p1, p2], ['C2', null, p2], ['C3', p1, null], ['C4', null, null]]) await call(rules, 'POST', `/databases/${db}/tables/組合/rows`, { values: { 名稱, 現行主板, 現行副板 } })
  const list = async (q: string) => { const a = await ask(q); return a.unsure.length ? a.unsure : a.rows.map((r) => r.values['名稱']).sort() }
  for (const q of ['沒有現行主板的組合', '現行主板是空白的組合', '還沒填現行主板的組合', '哪些組合沒有現行主板', '缺現行主板的組合']) expect(await list(q), q).toEqual(['C2', 'C4'])
  for (const q of ['有現行主板的組合', '現行主板有填的組合', '廠別是主板的組合']) expect(await list(q), q).toEqual(['C1', 'C3'])
  expect(await list('沒有現行主板也沒有現行副板的組合')).toEqual(['C4'])
  expect((await ask('每個現行主板有幾個組合')).groups).toHaveLength(2)
  for (const name of ['組合', '模組']) await call(rules, 'DELETE' as 'POST', `/databases/${db}/tables/${name}`)
})

test('模型把表格與連結寫反、漏寫連結、換了單位又說沒看懂時，還是讀得懂', async () => {
  await call(rules, 'POST', `/databases/${db}/tables`, { name: '貨品', fields: [{ name: '型號', kind: 'text' }, { name: '類別', kind: 'select', options: ['印表機', '螢幕'] }, { name: '重量（公斤）', kind: 'number' }, { name: '說明', kind: 'longtext' }] })
  await call(rules, 'POST', `/databases/${db}/tables`, { name: '買家', fields: [{ name: '名稱', kind: 'text' }, { name: '附註', kind: 'longtext' }] })
  await call(rules, 'POST', `/databases/${db}/tables`, { name: '單據', fields: [{ name: '單號', kind: 'text' }, { name: '買家', kind: 'link', linkTable: '買家' }, { name: '貨品', kind: 'link', linkTable: '貨品' }, { name: '數量', kind: 'number' }] })
  const add = async (table: string, values: object) => (await call(rules, 'POST', `/databases/${db}/tables/${table}/rows`, { values })).id
  const [g1, g2] = [await add('貨品', { 型號: 'AB-100', 類別: '印表機', '重量（公斤）': '2' }), await add('貨品', { 型號: 'AB-200', 類別: '螢幕', '重量（公斤）': '3' })]
  const [b1, b2] = [await add('買家', { 名稱: '甲店', 附註: '下午送貨' }), await add('買家', { 名稱: '乙店' })]
  for (const [單號, 買家, 貨品] of [['A1', b1, g1], ['A2', b1, g2], ['A3', b2, g1]]) await add('單據', { 單號, 買家, 貨品, 數量: '1' })
  const say = (plan: object, q = 'x') => { reply = { content: JSON.stringify(plan) }; return ask(q, {}, smart) }
  const names = (a: Answer) => a.unsure.length ? a.unsure : a.rows.map((r) => r.values['名稱']).sort()
  const bought = (value: string, op: string, more: object) => ({ op, where: [{ field: '類別', op: 'is', value }], ...more })
  // field 與 from 寫反、只寫 from，where 沒寫 link。
  for (const more of [{ field: '單據', from: '買家' }, { field: '買家', from: '單據' }, { from: '單據' }]) expect(names(await say({ table: '買家', filters: [bought('印表機', 'isTrue', more), bought('螢幕', 'isFalse', more)] })), JSON.stringify(more)).toEqual(['乙店'])
  expect(names(await say({ table: '買家', filters: [{ field: '單據', from: '買家', op: 'isTrue', where: [{ field: '型號', link: '貨品', op: 'is', value: 'ab200' }] }] }))).toEqual(['甲店'])
  const gram = await say({ table: '貨品', filters: [{ field: '型號', op: 'is', value: 'AB-100' }], calc: { op: 'sum', field: '重量（公斤）', unit: '公克' }, unsure: ['幾公克'] })
  expect(gram).toMatchObject({ value: '2000', unsure: [] })
  // 沒有人寫過的事不是「0 筆」，是沒有記錄。
  const speak = await say({ table: '買家', filters: [{ field: '附註', op: 'contains', value: '日文' }] })
  expect([speak.rows.length, speak.unsure]).toEqual([0, ['日文']])
  expect(names(await say({ table: '買家', filters: [{ field: '附註', op: 'contains', value: '下午' }] }))).toEqual(['甲店'])
  for (const name of ['單據', '貨品', '買家']) await call(rules, 'DELETE' as 'POST', `/databases/${db}/tables/${name}`)
})

test('生日不管哪一年；要還的只看應該還的那天；費用表的金額就是花了多少', async () => {
  await call(rules, 'POST', `/databases/${db}/tables`, { name: '同仁', fields: [{ name: '姓名', kind: 'text' }, { name: '生日', kind: 'date' }, { name: '到職日', kind: 'date' }] })
  await call(rules, 'POST', `/databases/${db}/tables`, { name: '器材', fields: [{ name: '器材', kind: 'text' }, { name: '下次校驗日', kind: 'date' }] })
  await call(rules, 'POST', `/databases/${db}/tables`, { name: '花費', fields: [{ name: '項目', kind: 'text' }, { name: '部門', kind: 'select', options: ['業務', '研發'] }, { name: '金額', kind: 'number' }, { name: '日期', kind: 'date' }] })
  const add = async (table: string, values: object) => (await call(rules, 'POST', `/databases/${db}/tables/${table}/rows`, { values })).id
  for (const [姓名, 生日] of [['甲', '1985-12-30'], ['乙', '1990-12-05'], ['丙', '1992-01-08']]) await add('同仁', { 姓名, 生日, 到職日: '2026-12-01' })
  const camera = await add('器材', { 器材: '相機', 下次校驗日: '2027-01-05' })
  for (const [項目, 部門, 金額] of [['出差', '業務', '5000'], ['高鐵', '業務', '2000'], ['聚餐', '研發', '6000']]) await add('花費', { 項目, 部門, 金額, 日期: '2026-12-02' })
  const say = (q: string, table?: string) => ask(q, { ...(table && { table }), clock: { today: '2026-12-29', timeZone: 'Asia/Taipei' } })
  const names = (a: Answer) => [a.unsure, a.rows.map((r) => r.values['姓名'] ?? r.values['單號'] ?? r.values['器材'])]
  // 照幾號排，不是照哪一年生的。
  for (const q of ['這個月生日的人有誰？', '12 月生日的人', '這個月的壽星有誰']) expect(names(await say(q, '同仁')), q).toEqual([[], ['乙', '甲']])
  expect(names(await say('下個月生日的人', '同仁'))).toEqual([[], ['丙']])
  // 不能照某一天找，要說出來。
  expect(names(await say('今天生日的人', '同仁'))).toEqual([['今天'], ['乙', '甲']])
  expect((await say('這個月到職的人', '同仁')).total).toBe(3)
  // 沒有記什麼時候要還，不能拿校驗日代替。
  const back = await say('下星期要還的器材', '器材')
  expect([back.filters, back.rows, back.unsure]).toEqual([[], [], ['下星期要還']])
  expect(names(await say('下星期要校驗的器材', '器材'))).toEqual([[], ['相機']])
  await call(rules, 'POST', `/databases/${db}/tables`, { name: '借出紀錄', fields: [{ name: '單號', kind: 'text' }, { name: '器材', kind: 'link', linkTable: '器材' }, { name: '預計歸還日', kind: 'date' }, { name: '歸還日', kind: 'date' }] })
  for (const [單號, 預計歸還日, 歸還日] of [['B1', '2027-01-06'], ['B2', '2026-12-30'], ['B3', '2027-01-06', '2026-12-20']]) await add('借出紀錄', { 單號, 器材: camera, 預計歸還日, ...(歸還日 && { 歸還日 }) })
  expect(names(await say('下星期要還的', '借出紀錄'))).toEqual([[], ['B1']])
  for (const q of ['花費裡哪個部門花最多', '哪個部門花最多錢']) expect((await say(q, '花費')).groups?.map((g) => [g.label, g.value]), q).toEqual([['業務', '7000']])
  // 模型把生日寫成今年的日期時也一樣。
  reply = { content: JSON.stringify({ table: '同仁', filters: [{ field: '生日', op: 'gte', value: '2026-12-01' }, { field: '生日', op: 'lte', value: '2026-12-31' }] }) }
  expect(names(await ask('這個月生日的人有誰', { clock: { today: '2026-12-29', timeZone: 'Asia/Taipei' } }, smart))).toEqual([[], ['乙', '甲']])
  for (const name of ['借出紀錄', '花費', '器材', '同仁']) await call(rules, 'DELETE' as 'POST', `/databases/${db}/tables/${name}`)
})

test('說的話交給設定的語音模型；沒有設定、看不到這個資料庫或不是聲音時不送', async () => {
  let got: { url?: string; key?: string; body: string } = { body: '' }, answer: [number, object] = [200, { text: ' 系統驗證延後三天。 ' }]
  const service = createServer((req, res) => {
    const parts: Buffer[] = []
    req.on('data', (c: Buffer) => parts.push(c))
    req.on('end', () => { got = { url: req.url, key: req.headers.authorization, body: Buffer.concat(parts).toString('latin1') }; res.writeHead(answer[0], { 'content-type': 'application/json' }).end(JSON.stringify(answer[1])) })
  })
  await new Promise<void>((done) => service.listen(0, '127.0.0.1', done))
  const heard = await start({ voice: { url: `http://127.0.0.1:${(service.address() as AddressInfo).port}/v1/`, model: 'zh-tw', key: 'voice-key' } })
  try {
    const wav = Buffer.concat([Buffer.from('RIFF0000WAVEfmt '), Buffer.alloc(400)]).toString('base64')
    const say = (data: string, app = heard, cookie = owner, status = 200) => call(app, 'POST', `/databases/${db}/voice`, { data, hint: '會提到：系統驗證。' }, cookie, status)
    expect((await call(heard, 'GET', '/me')).voice).toBe(true)
    expect((await call(rules, 'GET', '/me')).voice).toBe(false)
    expect(await say(wav)).toEqual({ text: '系統驗證延後三天。' })
    expect(got).toMatchObject({ url: '/v1/audio/transcriptions', key: 'Bearer voice-key' })
    expect(Buffer.from(got.body, 'latin1').toString()).toMatch(/name="model"\s+zh-tw[\s\S]*name="prompt"\s+會提到：系統驗證。/)
    got = { body: '' }
    await say(wav, rules, owner, 404)
    await say(Buffer.from('<html>').toString('base64'), heard, owner, 400)
    await say(wav, heard, '', 401)
    expect(got.body).toBe('')
    // 連不上時說得出可以改用打字，也不把服務說的話帶出來。
    answer = [500, { error: { message: '系統驗證' } }]
    expect(JSON.stringify(await say(wav, heard, owner, 503))).not.toContain('系統驗證')
  } finally { await heard.app.close(); service.close() }
})
