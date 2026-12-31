import { createServer, type IncomingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import type { Automated, Automation, AutomationCheck, HookInfo, Unsent, Notice, Row } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { checkUrl, isPublic, sign } from '../server/notify/hooks.ts'
import { dropRole } from '../server/access/roles.ts'

// 某一筆變成符合條件時自動通知、新增，或通知其他系統。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_automate'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)

let app: Awaited<ReturnType<typeof createApp>>['app']
let hooks: Awaited<ReturnType<typeof createApp>>['hooks']
let db: string, hookUrl: string
const cookie: Record<string, string> = {}, user: Record<string, string> = {}
type Who = 'boss' | 'keeper' | 'part'
const url = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, payload?: object, who: Who = 'boss') =>
  app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', cookie: cookie[who]! } })
async function ok<T = any>(...args: Parameters<typeof call>): Promise<T> {
  const res = await call(...args)
  expect([res.statusCode, res.statusCode === 200 ? '' : res.body], `${args[0]} ${decodeURIComponent(args[1])}`).toEqual([200, ''])
  return res.json()
}
const no = async (status: number, text: string | RegExp, ...args: Parameters<typeof call>) => {
  const res = await call(...args)
  expect([res.statusCode, res.json().error], args[1]).toEqual([status, expect.stringMatching(text)])
}

const zone = 'Asia/Taipei'
const done = { match: 'all', filters: [{ field: '狀態', op: 'is', value: '完成' }], zone }
const make = { table: '驗收', values: [{ field: '名稱', from: '名稱' }, { field: '案子', self: true }, { field: '日期', days: 7 }, { field: '結果', value: '待驗收' }] }
const rule = (config: object, who: Who = 'boss', name = '規則', table = '案子', more = {}) => ok<{ id: string }>('POST', url('tables', table, 'automations'), { name, config: { ...done, ...config }, ...more }, who)
const rules = (who: Who = 'boss', table = '案子') => ok<{ automations: Automation[] }>('GET', url('tables', table, 'automations'), undefined, who).then((r) => r.automations)
const add = (values: object, who: Who = 'boss', table = '案子') => ok<Row & { automated?: Automated[] }>('POST', url('tables', table, 'rows'), { values }, who)
const set = (id: string, values: object, who: Who = 'boss', table = '案子') => ok<{ automated?: Automated[] }>('POST', url('tables', table, 'changes'), { update: [{ id, values }] }, who)
const rowsIn = async (table: string) => (await pool.query(`select * from ${SCHEMA}."${table}" order by 1`)).rows
const notices = (who: Who) => ok<{ notices: Notice[] }>('GET', url('notices'), undefined, who).then((r) => r.notices)

const got: { headers: IncomingHttpHeaders; body: string }[] = []
let answer = 200
const receiver = createServer((req, res) => {
  let body = ''
  req.on('data', (c) => { body += c }).on('end', () => { got.push({ headers: req.headers, body }); res.writeHead(answer, answer === 302 ? { location: '/again' } : {}).end('密碼是 123') })
})

const drop = async () => {
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
  for (const { rolname } of (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(keeper|part)_'`)).rows) await dropRole(pool, rolname).catch(() => {})
}
beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  await drop()
  await pool.query(`create schema ${SCHEMA}`)
  await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', r))
  const at = (receiver.address() as AddressInfo).port
  hookUrl = `http://127.0.0.1:${at}/hook?token=not-to-be-shown`
  const created = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000', hookHosts: [`127.0.0.1:${at}`] })
  app = created.app
  hooks = created.hooks
  for (const who of ['boss', 'keeper', 'part']) cookie[who] = `tabloom_session=${(await created.auth.acceptInvite(await created.auth.invite(`${who}@example.com`, who === 'boss'), 'correct horse battery')).token}`
  db = (await ok('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  for (const who of ['keeper', 'part']) await ok('POST', url('members'), { email: `${who}@example.com`, access: 'edit' })
  for (const m of (await ok('GET', url('members'))).members) user[m.email.split('@')[0]] = m.userId
}, 30_000)
beforeEach(async () => {
  got.length = 0
  answer = 200
  for (const { table_name: t } of (await pool.query(`select table_name from information_schema.tables where table_schema = '${SCHEMA}'`)).rows) await pool.query(`drop table if exists ${SCHEMA}."${t}" cascade`)
  await pool.query(`delete from tabloom.automations; delete from tabloom.limits; delete from tabloom.fields`)
  const table = (name: string, fields: object[]) => ok('POST', url('tables'), { name, fields: [{ name: '名稱', kind: 'text' }, ...fields] })
  await table('案子', [{ name: '狀態', kind: 'select', options: ['進行', '完成', '取消'] }, { name: '負責', kind: 'person' }, { name: '標籤', kind: 'multi', options: ['急', '大'] }, { name: '金額', kind: 'number' }, { name: '區', kind: 'text' }])
  await table('驗收', [{ name: '案子', kind: 'link', linkTable: '案子' }, { name: '日期', kind: 'date' }, { name: '結果', kind: 'select', options: ['待驗收', '通過'] }, { name: '單號', kind: 'text' }])
})
afterAll(async () => { receiver.close(); await app?.close(); await drop(); await pool.end() })

test('變成符合時才做，已經符合的再改別的不會重做', async () => {
  const id = (await add({ 名稱: '甲', 狀態: '進行', 負責: 'part@example.com' })).id!
  const old = (await add({ 名稱: '早就完成', 狀態: '完成' })).id!
  await rule({ create: make, notify: { fields: ['負責'], people: [] } })
  expect((await set(old, { 金額: '5' })).automated).toBeUndefined()
  expect((await set(id, { 金額: '5' })).automated).toBeUndefined()
  expect((await set(id, { 狀態: '完成' })).automated).toEqual([{ name: '規則', told: 1, made: { table: '驗收', ids: ['1'] } }])
  expect((await set(id, { 金額: '6' })).automated).toBeUndefined()
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(new Date())
  const [made, ...more] = await rowsIn('驗收')
  expect(more).toEqual([])
  expect(made).toMatchObject({ 名稱: '甲', 案子: id, 結果: '待驗收' })
  const { rows: [{ days }] } = await pool.query(`select "日期" - $1::date as days from ${SCHEMA}."驗收"`, [today])
  expect(days).toBe(7)
  expect(await notices('part')).toMatchObject([{ name: '規則', table: '案子', row: id, label: '甲', by: 'boss@example.com' }])
  const history = await ok('GET', url('tables', '驗收', 'rows', '1', 'history'))
  expect(history).toMatchObject([{ action: 'insert', by: 'boss@example.com', via: '自動新增' }])
  expect((await rules())[0]).toMatchObject({ active: true, by: 'boss@example.com', error: null, last: { made: 1, told: 1 } })
  await ok('POST', url('notices', 'seen'), { ids: (await notices('part')).map((n) => n.id) }, 'boss')
  expect(await notices('part')).toHaveLength(1)
  await ok('POST', url('notices', 'seen'), { ids: (await notices('part')).map((n) => n.id) }, 'part')
  expect(await notices('part')).toEqual([])
})

test('新增、貼上與匯入的也算；複選、全部與其中一項的條件', async () => {
  await rule({ filters: [{ field: '標籤', op: 'contains', value: '急' }, { field: '金額', op: 'gt', value: '100' }], match: 'any', create: make })
  expect((await add({ 名稱: '一', 標籤: '大\n急' })).automated).toMatchObject([{ made: { ids: ['1'] } }])
  const load = await ok('POST', url('tables', '案子', 'import'), { fields: ['名稱', '金額'], rows: [['二', '500'], ['三', '5']], check: false, timeZone: zone })
  expect(load.automated).toMatchObject([{ made: { table: '驗收', ids: ['2'] } }])
  const pasted = await ok('POST', url('tables', '案子', 'paste'), { fields: ['名稱', '標籤'], ids: ['3'], rows: [['三', '大、急'], ['四', '急']], timeZone: zone })
  expect(pasted.automated?.[0].made.ids).toHaveLength(2)
  // 已經有「急」的再加一項，不算變成。
  expect((await set('1', { 標籤: '急' })).automated).toBeUndefined()
  expect((await rowsIn('驗收')).map((r) => r.名稱).toSorted()).toEqual(['一', '三', '二', '四'])
  // 先看看不會真的匯入，也就不會做。
  await ok('POST', url('tables', '案子', 'import'), { fields: ['名稱', '金額'], rows: [['五', '500']], check: true, timeZone: zone })
  expect(await rowsIn('驗收')).toHaveLength(4)
})

test('按錯又改回來不會重複新增；處理過的下一次會再新增', async () => {
  await rule({ create: make })
  const id = (await add({ 名稱: '甲', 狀態: '進行' })).id!
  await set(id, { 狀態: '完成' })
  await set(id, { 狀態: '進行' })
  const again = await set(id, { 狀態: '完成' })
  expect(again.automated).toEqual([{ name: '規則', told: 0, note: '有 1 筆上次新增到「驗收」的還沒有人處理，所以沒有再新增一次' }])
  expect(await rowsIn('驗收')).toHaveLength(1)
  await set('1', { 結果: '通過' }, 'boss', '驗收')
  await set(id, { 狀態: '進行' })
  await set(id, { 狀態: '完成' })
  expect(await rowsIn('驗收')).toHaveLength(2)
})

test('互相觸發也會停下來', async () => {
  await ok('POST', url('tables', '案子', 'fields'), { name: '來自', kind: 'text' })
  await rule({ filters: [{ field: '名稱', op: 'notEmpty' }], create: { table: '驗收', values: [{ field: '名稱', from: '名稱' }] } })
  await rule({ filters: [{ field: '名稱', op: 'notEmpty' }], create: { table: '案子', values: [{ field: '名稱', from: '名稱' }] } }, 'boss', '回來', '驗收')
  await rule({ filters: [{ field: '名稱', op: 'notEmpty' }], create: { table: '案子', values: [{ field: '名稱', from: '名稱' }] } }, 'boss', '自己')
  await add({ 名稱: '甲' })
  expect((await rowsIn('案子')).length + (await rowsIn('驗收')).length).toBe(7)
})

test('一次太多筆就不新增，也說明原因', async () => {
  await rule({ create: make, notify: { fields: [], people: ['part@example.com'] } })
  const r = await ok('POST', url('tables', '案子', 'import'), { fields: ['名稱', '狀態'], rows: Array.from({ length: 101 }, (_, i) => [`案${i}`, '完成']), check: false, timeZone: zone })
  expect(r.automated).toEqual([{ name: '規則', told: 1, note: '沒有新增成功，請到這張表的「自動化」看原因' }])
  expect(await rowsIn('驗收')).toEqual([])
  expect(await notices('part')).toHaveLength(101)
  expect((await rules())[0]).toMatchObject({ active: true, error: expect.stringContaining('101 筆') })
})

test('新增失敗時不影響剛才的修改，下次做成就清掉原因', async () => {
  await ok('POST', url('tables', '驗收', 'rules'), { kind: 'unique', fields: ['名稱'] })
  await rule({ create: make })
  await add({ 名稱: '甲' }, 'boss', '驗收')
  const r = await add({ 名稱: '甲', 狀態: '完成' })
  expect(r.automated![0]!.note).toContain('沒有新增成功')
  expect(await rowsIn('案子')).toHaveLength(1)
  expect((await rules())[0]!.error).toContain('甲')
  await add({ 名稱: '乙', 狀態: '完成' })
  expect((await rules())[0]!.error).toBeNull()
})

test('接著編號', async () => {
  for (const n of ['1', '2', '3']) await add({ 名稱: n, 單號: `驗-00${n}` }, 'boss', '驗收')
  await rule({ create: { table: '驗收', values: [{ field: '名稱', from: '名稱' }, { field: '單號', serial: true }] } })
  await ok('POST', url('tables', '案子', 'import'), { fields: ['名稱', '狀態'], rows: [['a', '完成'], ['b', '完成']], check: false, timeZone: zone })
  expect((await rowsIn('驗收')).slice(3).map((r) => r.單號)).toEqual(['驗-004', '驗-005'])
})

test('設定要合理', async () => {
  const bad = (text: string, config: object, status = 400) => no(status, text, 'POST', url('tables', '案子', 'automations'), { name: 'x', config: { ...done, ...config } })
  await bad('請選要通知誰', {})
  await bad('什麼情況', { filters: [], create: make })
  await bad('不能用這種條件', { filters: [{ field: '名稱', op: 'isMe' }], create: make })
  await bad('放不進', { create: { table: '驗收', values: [{ field: '日期', from: '名稱' }] } })
  await bad('不能這樣填', { create: { table: '驗收', values: [{ field: '日期', from: '名稱', days: 1 }] } })
  await bad('不在「結果」的選項', { create: { table: '驗收', values: [{ field: '結果', value: '亂寫' }] } })
  await bad('不是同事的欄位', { notify: { fields: ['名稱'], people: [] } })
  await bad('已經不在這個資料庫', { notify: { fields: [], people: ['x@example.com'] } })
  await bad('時區', { create: make, zone: 'Mars' })
  await pool.query(`alter table ${SCHEMA}."驗收" alter column "單號" set not null`)
  await bad('「單號」一定要填', { create: make })
  const check = await ok<AutomationCheck>('POST', url('tables', '案子', 'automations', 'check'), { ...done, create: { ...make, values: [...make.values, { field: '單號', value: 'x' }] } })
  expect(check).toEqual({ seenBy: [], now: 0, sample: null })
  await add({ 名稱: '甲', 狀態: '完成' })
  const { sample, now } = await ok<AutomationCheck>('POST', url('tables', '案子', 'automations', 'check'), { ...done, create: { ...make, values: [...make.values, { field: '單號', value: 'x' }] } })
  expect([now, sample?.label, sample?.values[1]]).toEqual([1, '甲', { field: '案子', text: '甲' }])
})

test('欄位、選項與表格改名後照樣能用；刪除就停下來', async () => {
  await rule({ create: make, notify: { fields: ['負責'], people: [] }, send: { fields: ['負責'] } }, 'boss', '規則', '案子', { url: hookUrl })
  await ok('PATCH', url('tables', '案子', 'fields', '狀態'), { name: '進度' })
  await ok('PATCH', url('tables', '案子', 'fields', '負責'), { name: '經辦' })
  await ok('PATCH', url('tables', '驗收', 'fields', '結果'), { name: '結論' })
  await ok('PATCH', url('tables', '驗收'), { name: '驗收單' })
  await ok('PATCH', url('tables', '案子'), { name: '專案' })
  const [r] = await rules('boss', '專案')
  expect(r!.config).toMatchObject({ filters: [{ field: '進度' }], notify: { fields: ['經辦'] }, send: { fields: ['經辦'] }, create: { table: '驗收單', values: [{ from: '名稱' }, { self: true }, {}, { field: '結論', value: '待驗收' }] } })
  expect((await add({ 名稱: '甲', 進度: '完成', 經辦: 'part@example.com' }, 'boss', '專案')).automated).toMatchObject([{ told: 1, sent: 1, made: { table: '驗收單' } }])
  expect(await notices('part')).toHaveLength(1)
  const { id } = await ok('DELETE', url('tables', '驗收單'))
  expect((await rules('boss', '專案'))[0]).toMatchObject({ active: false, error: '「驗收單」已經刪除' })
  expect((await add({ 名稱: '乙', 進度: '完成', 經辦: 'part@example.com' }, 'boss', '專案')).automated).toBeUndefined()
  // 救回來就接著做。
  await ok('POST', url('gone', id, 'restore'))
  expect((await rules('boss', '專案'))[0]).toMatchObject({ active: true, error: null, config: { create: { table: '驗收單' } } })
  expect((await add({ 名稱: '丙', 進度: '完成', 經辦: 'part@example.com' }, 'boss', '專案')).automated).toMatchObject([{ made: { table: '驗收單' } }])
})

test('用設定的人的權限做，不會讓人看到或做到權限以外的事', async () => {
  await ok('PUT', url('members', user.part!, 'limits', '案子'), { match: 'all', filters: [{ field: '區', op: 'is', value: '北' }] })
  // 看不到全部的人不能設定，也看不到有哪些。
  await no(403, '看得到全部資料', 'GET', url('tables', '案子', 'automations'), undefined, 'part')
  await no(403, '看得到全部資料', 'POST', url('tables', '案子', 'automations'), { name: 'x', config: { ...done, create: make } }, 'part')
  // 新增到對方看得到的表，要管理者先同意。
  await no(403, '請管理者設定', 'POST', url('tables', '案子', 'automations'), { name: 'x', config: { ...done, create: make } }, 'keeper')
  await no(409, 'part@example.com', 'POST', url('tables', '案子', 'automations'), { name: 'x', config: { ...done, create: make } })
  expect((await ok<AutomationCheck>('POST', url('tables', '案子', 'automations', 'check'), { ...done, create: make })).seenBy).toEqual(['part@example.com'])
  await rule({ create: make, seenBy: ['part@example.com'], notify: { fields: ['負責'], people: [] } })
  // 通知只列出看得到的。
  await add({ 名稱: '南案', 狀態: '完成', 區: '南', 負責: 'part@example.com' })
  expect(await notices('part')).toEqual([])
  const id = (await add({ 名稱: '北案', 狀態: '完成', 區: '北', 負責: 'part@example.com' })).id!
  expect((await notices('part')).map((n) => n.label)).toEqual(['北案'])
  // 看不到條件用的欄位，就不說是什麼條件。
  await ok('PUT', url('members', user.part!, 'limits', '案子'), { match: 'all', filters: [], columns: { 狀態: 'hide' } })
  expect(await ok('GET', url('tables', '案子', 'rows', id, 'history'), undefined, 'part')).toBeTruthy()
  expect((await notices('part')).map((n) => n.name)).toEqual([null, null])
})

test('連結的名稱、算出來的內容與條件，也算會讓別人多看到', async () => {
  const limit = (table: string, l: object) => ok('PUT', url('members', user.part!, 'limits', table), { match: 'all', filters: [], ...l })
  const sees = async (config: object) => {
    const { seenBy } = await ok<AutomationCheck>('POST', url('tables', '案子', 'automations', 'check'), { ...done, ...config })
    if (seenBy.length) await no(403, '請管理者設定', 'POST', url('tables', '案子', 'automations'), { name: 'x', config: { ...done, ...config } }, 'keeper')
    return seenBy
  }
  const part = ['part@example.com'], plain = [{ field: '名稱', from: '名稱' }]
  const newTable = (name: string, fields: object[] = []) => ok('POST', url('tables'), { name, fields: [{ name: '名稱', kind: 'text' }, ...fields] })
  await newTable('客戶')
  const c = (await add({ 名稱: '密客戶' }, 'boss', '客戶')).id!
  await ok('POST', url('tables', '案子', 'fields'), { name: '客戶', kind: 'link', linkTable: '客戶' })
  await ok('POST', url('tables', '驗收', 'fields'), { name: '客戶', kind: 'link', linkTable: '客戶' })
  await ok('POST', url('tables', '驗收', 'fields'), { name: '內部', kind: 'text' })
  const named = { create: { table: '驗收', values: [...plain, { field: '單號', from: '客戶' }] } }
  const byLink = { filters: [{ field: '客戶', op: 'is', value: c }], create: { table: '驗收', values: plain } }
  expect([await sees(named), await sees(byLink)]).toEqual([[], []])
  // 整張看不到、只看得到幾筆，或只藏名稱那一欄，都一樣。
  for (const l of [{ hidden: true }, { filters: [{ field: '名稱', op: 'is', value: '別的' }] }, { columns: { 名稱: 'hide' } }, { columns: { 名稱: 'mask' } }]) {
    await limit('客戶', l)
    expect([await sees(named), await sees(byLink)], JSON.stringify(l)).toEqual([part, part])
    // 填進連結欄位只存編號，名稱照對方的權限顯示；沒用到的欄位不算。
    expect(await sees({ create: { table: '驗收', values: [...plain, { field: '客戶', from: '客戶' }] } })).toEqual([])
    expect(await sees({ create: { table: '驗收', values: plain } })).toEqual([])
  }
  await limit('客戶', {})
  // 條件看不到時，不管先填哪一欄都要說。
  await limit('案子', { columns: { 狀態: 'hide' } })
  await limit('驗收', { columns: { 內部: 'hide' } })
  const two = [...plain, { field: '內部', value: 'x' }]
  expect([await sees({ create: { table: '驗收', values: two } }), await sees({ create: { table: '驗收', values: [...two].reverse() } })]).toEqual([part, part])
  // 只填到他看不到的欄位時不算；遮住的還看得到一部分，所以算。
  await limit('案子', { columns: { 區: 'hide' } })
  const secret = { create: { table: '驗收', values: [...plain, { field: '內部', from: '區' }] } }
  expect(await sees(secret)).toEqual([])
  await limit('驗收', { columns: { 內部: 'mask' } })
  expect(await sees(secret)).toEqual(part)
  await limit('驗收', { hidden: true })
  expect(await sees(secret)).toEqual([])
  // 算式用到看不到的欄位。
  await limit('驗收', {})
  await ok('PUT', url('tables', '案子', 'formulas'), { name: '加倍', formula: { first: '金額', steps: [{ op: '*', number: '2' }] } })
  await ok('POST', url('tables', '驗收', 'fields'), { name: '數量', kind: 'number' })
  await limit('案子', { columns: { 金額: 'hide' } })
  expect(await sees({ create: { table: '驗收', values: [...plain, { field: '數量', from: '加倍' }] } })).toEqual(part)
})

test('明細表的欄位和寬表同名時，寬表藏起來的不算', async () => {
  const wide = '2026 費用', months = ['1月', '2月', '3月', '合計']
  await ok('POST', url('import'), { name: wide, fields: ['部門', '負責人', ...months], kinds: ['text', 'text', ...months.map(() => 'number')], check: false, timeZone: zone, rows: [['業務部', '林', '100', '0', '5', '105'], ['研發部', '陳', '50', '7', '', '57'], ['人資部', '王', '', '3', '', '3']] })
  const { table: _, unit: __, ...body } = (await ok('GET', url('tables', wide, 'advice')))[0].spread
  await ok('POST', url('tables', wide, 'spread'), body)
  await ok('POST', url('tables', body.name, 'fields'), { name: '負責人', kind: 'text' })
  await ok('POST', url('tables', '案子', 'fields'), { name: '部', kind: 'link', linkTable: wide })
  await ok('PUT', url('members', user.part!, 'limits', '案子'), { match: 'all', filters: [], columns: { 區: 'hide' } })
  const config = { match: 'all', filters: [{ field: '名稱', op: 'notEmpty' }], zone, create: { table: body.name, values: [{ field: '部門', from: '部' }, { field: '月份', days: 365 }, { field: '負責人', from: '區' }] } }
  const seenBy = async () => (await ok<AutomationCheck>('POST', url('tables', '案子', 'automations', 'check'), config)).seenBy
  expect(await seenBy()).toEqual(['part@example.com'])
  await ok('PUT', url('members', user.part!, 'limits', wide), { match: 'all', filters: [], columns: { 負責人: 'hide' } })
  expect(await seenBy()).toEqual(['part@example.com'])
  // 整張寬表看不到時，明細也看不到。
  await ok('PUT', url('members', user.part!, 'limits', wide), { match: 'all', filters: [], hidden: true })
  expect(await seenBy()).toEqual([])
})

test('看不到新增到哪裡的人，也看不到做了什麼', async () => {
  await rule({ create: make })
  const { id } = await add({ 名稱: '甲', 狀態: '完成' })
  await set(id!, { 狀態: '進行' })
  await set(id!, { 狀態: '完成' })
  expect((await rules())[0]!.last).toMatchObject({ made: 0, note: expect.stringContaining('驗收') })
  await ok('PUT', url('members', user.keeper!, 'limits', '驗收'), { match: 'all', filters: [], hidden: true })
  const [seen] = await rules('keeper')
  expect([seen!.config, seen!.last]).toEqual([null, { at: expect.any(String), told: 0 }])
  expect(JSON.stringify(seen)).not.toContain('驗收')
})

test('交接後，還沒送的先停下來，等新的管理者儲存', async () => {
  const { id } = await rule({ send: { fields: ['名稱'] } }, 'boss', '外送', '案子', { url: hookUrl })
  answer = 503
  await add({ 名稱: '甲', 狀態: '完成' })
  await hooks.settled()
  expect(got).toHaveLength(1)
  answer = 200
  const due = async () => { await pool.query(`update tabloom.hook_sends set next_at = now()`); await hooks.tick(); await hooks.settled() }
  await ok('PUT', url('owner'), { user: user.keeper })
  try {
    await due()
    expect(got).toHaveLength(1)
    expect((await rules('keeper'))[0]!.error).toContain('已經不是管理者')
    await no(409, '已經不是管理者', 'POST', url('automations', id, 'retry'), {}, 'keeper')
    await ok('PUT', url('automations', id), { name: '外送', config: { ...done, send: { fields: ['名稱'] } }, url: hookUrl }, 'keeper')
    await due()
    expect(got).toHaveLength(2)
    expect((await rules('keeper'))[0]!.error).toBeNull()
  } finally { await ok('PUT', url('owner'), { user: user.boss }, 'keeper') }
})

test('改權限後會讓別人多看到時先停下來', async () => {
  await rule({ create: make })
  await ok('PUT', url('members', user.part!, 'limits', '案子'), { match: 'all', filters: [{ field: '區', op: 'is', value: '北' }] })
  await add({ 名稱: '南案', 狀態: '完成', 區: '南' })
  expect(await rowsIn('驗收')).toEqual([])
  expect((await rules())[0]!.error).toContain('權限改過')
})

test('看不到新增到哪張表的人，只知道有這個自動化', async () => {
  await rule({ create: make })
  await ok('PUT', url('members', user.keeper!, 'limits', '驗收'), { match: 'all', filters: [], hidden: true })
  const [r] = await rules('keeper')
  expect(r).toMatchObject({ name: '規則', config: null })
  await no(404, '刪除', 'PUT', url('automations', r!.id), { name: 'x', config: { ...done, notify: { fields: ['負責'], people: [] } } }, 'keeper')
  const made = await add({ 名稱: '甲', 狀態: '完成' }, 'keeper')
  expect(made.automated).toBeUndefined()
  expect(await rowsIn('驗收')).toHaveLength(1)
  await ok('PATCH', url('automations', r!.id), { active: false }, 'keeper')
  await add({ 名稱: '乙', 狀態: '完成' })
  expect(await rowsIn('驗收')).toHaveLength(1)
})

test('設定的人離開後停下來，別人再儲存就接手', async () => {
  const { id } = await rule({ create: make }, 'keeper')
  await pool.query('update tabloom.users set active = false where id = $1', [user.keeper])
  try {
    await add({ 名稱: '甲', 狀態: '完成' })
    expect((await rules())[0]!.error).toContain('設定的人已經不在')
    await ok('PUT', url('automations', id), { name: '規則', config: { ...done, create: make } })
    await add({ 名稱: '乙', 狀態: '完成' })
    expect(await rowsIn('驗收')).toHaveLength(1)
  } finally { await pool.query('update tabloom.users set active = true where id = $1', [user.keeper]) }
})

test('通知其他系統：簽章、內容、失敗後重送，只有管理者能設定', async () => {
  const send = { fields: ['名稱', '標籤', '金額'] }
  await no(403, '只有管理者', 'POST', url('tables', '案子', 'automations'), { name: 'x', config: { ...done, send }, url: hookUrl }, 'keeper')
  await no(400, '請填要通知的網址', 'POST', url('tables', '案子', 'automations'), { name: 'x', config: { ...done, send } })
  expect(await rules()).toEqual([])
  const { id } = await rule({ send }, 'boss', '通知', '案子', { url: hookUrl })
  // 誰改的都會送；維護的人看得到有這個自動化，看不到網址，也不能改。
  await add({ 名稱: '甲', 狀態: '完成', 標籤: '急\n大', 金額: '12.5' }, 'keeper')
  await hooks.settled()
  const { hook } = await ok<{ hook: HookInfo }>('GET', url('automations', id, 'hook'))
  expect(hook).toMatchObject({ host: new URL(hookUrl).host, sends: [{ row: '1', label: '甲', state: 'sent', error: null }] })
  expect(JSON.stringify(hook)).not.toContain('not-to-be-shown')
  const [{ headers, body }] = got as [typeof got[0] & {}]
  expect(JSON.parse(body)).toMatchObject({ type: 'row.matched', data: { automation: '通知', table: '案子', id: '1', values: { 名稱: '甲', 標籤: ['急', '大'], 金額: '12.5' } } })
  expect(headers['webhook-signature']).toBe(sign(hook.secret, String(headers['webhook-id']), Number(headers['webhook-timestamp']), body))
  expect((await pool.query('select body from tabloom.hook_sends')).rows).toEqual([{ body: null }])
  for (const [method, path] of [['GET', 'hook'], ['POST', 'test'], ['POST', 'retry']] as const) await no(403, '', method, url('automations', id, path), undefined, 'keeper')
  await no(403, '只有管理者', 'PUT', url('automations', id), { name: 'x', config: { ...done, notify: { fields: ['負責'], people: [] } } }, 'keeper')
  await ok('PATCH', url('automations', id), { active: false }, 'keeper')
  await no(403, '', 'PATCH', url('automations', id), { active: true }, 'keeper')
  await ok('PATCH', url('automations', id), { active: true })

  // 拒絕的不再自動試；按重送才再送，編號不變。
  answer = 400
  await add({ 名稱: '乙', 狀態: '完成' })
  await hooks.settled()
  expect((await rules())[0]!.unsent).toBe(1)
  // 不會再試的，主動告訴管理者；別人處理不了，不必知道。
  const lost = (who: Who = 'boss') => ok<Unsent[]>('GET', url('unsent'), undefined, who)
  expect(await lost()).toEqual([{ id, name: '通知', table: '案子', count: 1, error: '對方沒有接受（400）。' }])
  expect(await lost('keeper')).toEqual([])
  answer = 200
  await ok('POST', url('automations', id, 'retry'))
  await hooks.settled()
  expect(got.at(-1)!.headers['webhook-id']).toBe(got.at(-2)!.headers['webhook-id'])
  expect(got.at(-1)!.body).toBe(got.at(-2)!.body)
  // 對方忙的時候過一會兒自動再試。
  answer = 503
  await add({ 名稱: '丙', 狀態: '完成' })
  await hooks.settled()
  const waiting = () => ok<{ hook: HookInfo }>('GET', url('automations', id, 'hook')).then((r) => r.hook.sends[0])
  expect(await waiting()).toMatchObject({ label: '丙', state: 'waiting', tries: 1, error: '對方沒有接受（503）。' })
  // 還在試的時候照實說，不算送出，也還不用管理者處理。
  expect((await rules())[0]).toMatchObject({ unsent: null, trying: { count: 1, error: '對方沒有接受（503）。' } })
  expect(await lost()).toEqual([])
  answer = 200
  const before = got.length
  await hooks.tick()
  await hooks.settled()
  expect(got).toHaveLength(before)
  await pool.query('update tabloom.hook_sends set next_at = now()')
  await hooks.tick()
  await hooks.settled()
  expect(await waiting()).toMatchObject({ state: 'sent', tries: 2 })
  expect((await rules())[0]!.trying).toBeNull()
  // 說不用再送的就不再提醒，也不會跟著重送；紀錄還在。
  answer = 400
  await add({ 名稱: '丁', 狀態: '完成' })
  await hooks.settled()
  expect(await lost()).toHaveLength(1)
  await no(403, '', 'POST', url('automations', id, 'drop'), undefined, 'keeper')
  await ok('POST', url('automations', id, 'drop'))
  expect([await lost(), (await rules())[0]!.unsent]).toEqual([[], null])
  answer = 200
  const sentSoFar = got.length
  await ok('POST', url('automations', id, 'retry'))
  await hooks.settled()
  expect(got).toHaveLength(sentSoFar)
  expect((await ok<{ hook: HookInfo }>('GET', url('automations', id, 'hook'))).hook.sends.find((s) => s.label === '丁')).toMatchObject({ state: 'dropped' })

  // 沒有給網址就沿用；測試分得出來；不跟著轉址，也不說對方回了什麼。
  await ok('PUT', url('automations', id), { name: '通知', config: { ...done, send: { fields: ['名稱'] } } })
  await ok('POST', url('automations', id, 'test'))
  expect(JSON.parse(got.at(-1)!.body)).toMatchObject({ type: 'test', data: { values: { 名稱: '甲' } } })
  answer = 302
  const count = got.length
  const res = await call('POST', url('automations', id, 'test'))
  expect([res.statusCode, got.length, res.body.includes('密碼')]).toEqual([502, count + 1, false])
  await ok('DELETE', url('automations', id))
  expect((await pool.query('select 1 from tabloom.hooks')).rowCount).toBe(0)
})

test('網址不能連到沒有開放的內部位址', async () => {
  const hosts = ['app.example.com', '.lab.example.com', '10.0.0.5:8080']
  for (const good of ['https://api.example.org/x', 'http://app.example.com/x', 'https://a.lab.example.com/', 'http://10.0.0.5:8080/', 'https://8.8.8.8/']) expect(checkUrl(good, hosts).href).toBe(good)
  for (const bad of ['http://api.example.org/', 'https://api.example.org:8443/', 'https://localhost/', 'https://127.0.0.1/', 'https://127.1/', 'https://2130706433/', 'https://169.254.169.254/latest', 'https://[::1]/', 'https://[::ffff:10.0.0.1]/', 'https://10.0.0.5/',
    'http://app.example.com:22/', 'https://user:pw@api.example.org/', 'ftp://api.example.org/', 'file:///etc/passwd', 'db']) expect(() => checkUrl(bad, hosts), bad).toThrow()
  for (const a of ['10.1.1.1', '172.16.0.1', '192.168.1.1', '100.64.0.1', '0.0.0.0', '::', '::1', '::ffff:8.8.8.8', 'fe80::1', 'fd00::1', '64:ff9b::a00:1', '2002:a00:1::', '2001:db8::1', 'x']) expect([a, isPublic(a)]).toEqual([a, false])
  for (const a of ['8.8.8.8', '2606:4700::1111']) expect(isPublic(a)).toBe(true)
  // 名稱看起來是公開的，查到內部的位址時也不連；沒有寫進 WEBHOOK_HOSTS 就不能用。
  await no(400, 'WEBHOOK_HOSTS', 'POST', url('tables', '案子', 'automations'), { name: 'x', config: { ...done, send: { fields: ['名稱'] } }, url: 'http://127.0.0.1:5432/' })
  const { send } = await import('../server/notify/hooks.ts')
  expect(await send(new URL(hookUrl.replace('127.0.0.1', 'localhost')), {}, '{}', false)).toBe(0)
  expect(got).toEqual([])
  expect(await send(new URL(hookUrl), {}, '{}', true)).toBe(200)
})

test('目標表新增要先經過同意時不能繞過；同意後才新增，狀態改變也照常觸發', async () => {
  const gate = (table: string, config: object) => ok('PUT', url('tables', table, 'gate'), { fields: [], add: false, del: false, only: null, people: [], ...config })
  const waiting = async (who: Who = 'boss') => (await ok('GET', url('proposals'), undefined, who)).list.filter((p: any) => p.state === 'waiting')
  const agree = (...items: any[]) => ok('POST', url('proposals', 'decide'), { items: items.map((p) => ({ id: p.id, version: p.version })), ok: true })
  await gate('驗收', { add: true })
  // 管理者設定的，但改資料的人自己不能直接新增：先送給負責人，用他的名義。
  await rule({ create: { table: '驗收', values: [...make.values, { field: '單號', serial: true }] }, notify: { fields: ['負責'], people: [] } })
  for (const 單號 of ['A-05', 'A-06', 'A-07']) await ok('POST', url('tables', '驗收', 'rows'), { values: { 名稱: '舊的', 單號 } })
  const a = await add({ 名稱: '甲', 狀態: '進行', 負責: 'part@example.com' }, 'keeper')
  const { automated } = await set(a.id!, { 狀態: '完成' }, 'keeper')
  expect(automated).toMatchObject([{ note: expect.stringContaining('先送給負責人') }])
  expect(automated![0]!.made).toBeUndefined()
  expect(await rowsIn('驗收')).toHaveLength(3)
  const [asked] = await waiting()
  expect(asked).toMatchObject({ table: '驗收', action: 'add', by: 'keeper@example.com', approve: true })
  // 改回去又改一次，不會送出兩件。
  await set(a.id!, { 狀態: '進行' }, 'keeper')
  await set(a.id!, { 狀態: '完成' }, 'keeper')
  expect(await waiting()).toHaveLength(1)
  // 等的時候別人先用掉下一號，同意時再接著編。
  await ok('POST', url('tables', '驗收', 'rows'), { values: { 名稱: '插隊', 單號: 'A-08' } })
  expect(await agree(asked)).toMatchObject({ done: 1, left: [] })
  expect((await rowsIn('驗收')).at(-1)).toMatchObject({ 名稱: '甲', 結果: '待驗收', 單號: 'A-09' })
  await set(a.id!, { 狀態: '進行' }, 'keeper')
  await set(a.id!, { 狀態: '完成' }, 'keeper')
  expect(await waiting()).toHaveLength(0)
  // 可以同意的人自己改的直接新增。
  await add({ 名稱: '乙', 狀態: '完成' })
  expect((await rowsIn('驗收')).at(-1)).toMatchObject({ 名稱: '乙' })
  // 設定的人不能直接新增時，誰改的都要同意。
  await pool.query('delete from tabloom.automations')
  await rule({ create: make }, 'keeper')
  await add({ 名稱: '丙', 狀態: '完成' })
  expect((await rowsIn('驗收')).at(-1)).toMatchObject({ 名稱: '乙' })
  expect(await waiting()).toMatchObject([{ by: 'keeper@example.com' }])
  await agree(...await waiting())
  expect((await rowsIn('驗收')).at(-1)).toMatchObject({ 名稱: '丙' })

  // 改狀態本身要同意：送出時什麼都不做，同意後才通知與新增。
  await pool.query('delete from tabloom.automations')
  await gate('驗收', {})
  await gate('案子', { fields: ['狀態'] })
  await rule({ create: make, notify: { fields: ['負責'], people: [] } })
  await pool.query('delete from tabloom.notices')
  const before = (await rowsIn('驗收')).length
  const d = await add({ 名稱: '丁', 負責: 'part@example.com' })
  expect(await set(d.id!, { 狀態: '完成' }, 'keeper')).toMatchObject({ proposed: 1 })
  expect([(await rowsIn('驗收')).length, await notices('part')]).toEqual([before, []])
  const out = await agree(...await waiting())
  expect(out.automated).toMatchObject([{ told: 1, made: { table: '驗收' } }])
  expect((await rowsIn('驗收')).length).toBe(before + 1)
  expect(await notices('part')).toMatchObject([{ label: '丁' }])
  await gate('案子', {})
})

test('停用期間不通知其他系統，恢復後才送', async () => {
  await rule({ send: { fields: ['名稱'] } }, 'boss', '外送', '案子', { url: hookUrl })
  const state = (s: string) => pool.query('update tabloom.databases set state = $1 where id = $2', [s, db])
  answer = 503
  await add({ 名稱: '甲', 狀態: '完成' })
  await hooks.settled()
  expect(got).toHaveLength(1)
  answer = 200
  await pool.query('update tabloom.hook_sends set next_at = now()')
  try {
    await state('readonly')
    await hooks.tick(); await hooks.settled()
    expect(got).toHaveLength(1)
  } finally { await state('active') }
  await hooks.tick(); await hooks.settled()
  expect(got).toHaveLength(2)
})
