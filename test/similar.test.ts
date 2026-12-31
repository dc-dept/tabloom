import { afterAll, beforeAll, expect, test } from 'vitest'
import { similarTables, subject, tablesAbout, type Unseen } from '../shared/table/similar.ts'
import type { Database, DatabaseContents, MatchResult } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'
import { EXAM, PRACTICE } from '../ux/similar/cases.ts'
import { OTHERS } from '../ux/similar/others.ts'
import { COMPANY, measure } from '../ux/similar/run.ts'

// 建新表以前，先說已經有類似的表。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL }), SCHEMA = 'tabloom_similar'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const target = { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password }
let app: Awaited<ReturnType<typeof createApp>>['app'], db: string
const who: Record<string, string> = {}, ids: Record<string, string> = {}
const send = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, payload?: object, as = 'owner', headers: object = { cookie: who[as] }) => app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', ...headers } })
const ok = async <T = any>(...args: Parameters<typeof send>): Promise<T> => { const r = await send(...args); expect([r.statusCode, r.statusCode === 200 ? '' : r.body], args[1]).toEqual([200, '']); return r.json() }
const at = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
const load = (name: string, fields: string[], rows: string[][], as?: string, more = {}) => ok('POST', at('import'), { name, fields, kinds: fields.map(() => 'text'), rows, check: false, timeZone: 'Asia/Taipei', ...more }, as)
const clean = async () => {
  if (db) await ok('DELETE', `/api/databases/${db}`)
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
  for (const { rolname } of (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(maker|viewer|owner)_'`)).rows) await dropRole(pool, rolname)
}

beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  const made = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  app = made.app
  for (const name of ['owner', 'maker', 'viewer']) who[name] = `tabloom_session=${(await made.auth.acceptInvite(await made.auth.invite(`${name}@example.com`, name === 'owner'), 'correct horse battery')).token}`
  await clean()
  await pool.query(`create schema ${SCHEMA}`)
  for (const u of await ok('GET', '/api/users')) ids[u.email.split('@')[0]] = u.id
  db = (await ok<Database>('POST', '/api/databases', target)).id
  await ok('POST', at('members'), { email: 'maker@example.com', access: 'edit' })
  await ok('POST', at('members'), { email: 'viewer@example.com', access: 'view' })
  await load('設備清冊', ['品名', '編號', '保管人', '放置地點'], ['投影機', '示波器', '烤箱', '筆電', '推車', '螢幕'].map((n, i) => [n, `EQ-00${i + 1}`, ['林小安', '陳大文'][i % 2]!, `${i + 1} 樓`]))
  await load('廠商名單', ['廠商', '服務項目', '窗口', '電話'], [['大成五金', '五金', '林先生', '02-2000-0001'], ['永豐電料', '水電', '陳小姐', '02-2000-0002'], ['安和清潔', '清潔', '王先生', '02-2000-0003']])
  await load('薪資調整', ['姓名', '工號', '密級距', '調整金額'], [['密甲', '密9001', '密A', '密7777']])
  await ok('PUT', at('members', ids.maker!, 'limits', '薪資調整'), { match: 'all', filters: [], hidden: true })
  await load('設備報廢', ['品名', '編號', '報廢日期'], [['舊螢幕', 'X-1', '2026-01-01']], 'owner', { draft: true })
})
afterAll(async () => { await clean(); await app.close(); await pool.end() })

test('考題：該提醒的提醒，不該的不吵', () => {
  const [practice, exam] = [measure(PRACTICE), measure(EXAM)]
  expect([practice.missed, practice.wrong]).toEqual([[], []])
  expect(exam.wrong).toEqual([])
  expect(exam.missed.length).toBeLessThan(3)
  const others = measure(OTHERS)
  expect(others.wrong).toEqual([])
  expect(others.missed.length).toBeLessThan(6)
})

test('名稱說的是什麼：拿掉年份、版本、部門，以及清單、名冊這種字', () => {
  for (const [a, b] of [['2026 業務部設備清冊(新)', '設備'], ['114年度教育訓練', '訓練紀錄'], ['會議室預約', '會議室借用登記表']]) expect([...subject(a!)].toSorted(), a).toEqual([...subject(b!)].toSorted())
  for (const name of ['新表', '工作表1', 'Sheet1', '清單', '']) expect(subject(name).size, name).toBe(0)
  // 範本裡的範例不拿來放真的資料。
  expect(similarTables({ name: '設備', fields: [] }, COMPANY.map((t) => ({ ...t, sampled: true as const })))).toEqual([])
  expect(tablesAbout('安全庫存', COMPANY)).toEqual([{ table: '耗材庫存', why: 'fields', fields: ['安全庫存'] }])
  expect(tablesAbout('調薪', [{ ...COMPANY[0]!, name: '薪資調整' }]).map((t) => t.why)).toEqual(['name'])
  expect(tablesAbout('借', COMPANY)).toEqual([])
})

test('匯入的檔案換了名稱與欄位，內容一樣也認得；只是提到同樣的名稱時不吵', async () => {
  const { tables } = await ok<DatabaseContents>('GET', at('tables'))
  const like = async (name: string, head: string[], rows: string[][]) => similarTables({ name, fields: head, rows: rows.length, matches: (await ok<MatchResult>('POST', at('match'), { rows: [head, ...rows], headed: true })).tables }, tables).map((s) => [s.table, s.why, s.known])
  const devices = [['投影機', 'EQ-001', '林小安', '1 樓'], ['示波器', 'EQ-002', '陳大文', '2 樓'], ['烤箱', 'EQ-003', '林小安', '3 樓'], ['冰箱', 'EQ-104', '陳大文', '9 樓']]
  expect(await like('桌面整理', ['東西', '號碼', '誰保管', '在哪'], devices)).toEqual([['設備清冊', 'rows', 3]])
  expect(await like('桌面整理', ['品名', '編號', '保管人', '放置地點'], devices.map((r) => [`新${r[0]}`, `N${r[1]}`, r[2]!, `${r[3]} 後面`]))).toEqual([['設備清冊', 'fields', 0]])
  expect(await like('請款', ['單號', '廠商', '金額', '請款日'], [['A1', '大成五金', '100', '2026-01-02'], ['A2', '大成五金', '200', '2026-01-03'], ['A3', '永豐電料', '300', '2026-01-04']])).toEqual([])
  expect(await like('報修', ['編號', '問題', '日期'], [['EQ-001', '不亮', '2026-01-02'], ['EQ-002', '冒煙', '2026-01-03'], ['EQ-003', '太燙', '2026-01-04']])).toEqual([])
})

test('沒有權限的表只說有這張、哪幾欄相近、找誰開放；草稿不說，內容怎麼試都一樣', async () => {
  const unseen = async (name: string, fields: string[], as = 'maker', find = false) => (await ok<{ unseen: Unseen[] }>('POST', at('similar'), { name, fields, find }, as)).unseen
  const only = [{ table: '薪資調整', fields: ['姓名', '工號', '調整金額'], ask: 'owner@example.com' }]
  expect(await unseen('調薪', ['姓名', '工號', '調整金額'])).toEqual(only)
  expect(await unseen('薪資調整表', ['姓名', '工號', '調整金額'])).toEqual(only)
  expect(await unseen('薪資調整', [])).toEqual([{ ...only[0], fields: [] }])
  expect(await unseen('薪資', [], 'maker', true)).toEqual([{ ...only[0], fields: [] }])
  // 只回他自己寫得出來的欄位，沒寫到的不提；拿內容來試什麼都問不到。
  for (const text of ['密甲', '密9001', '密A', '密7777']) expect([await unseen(text, [text]), await unseen(text, [], 'maker', true)]).toEqual([[], []])
  expect(JSON.stringify([await unseen('薪資調整', ['姓名', '金額']), await unseen('薪資', [], 'maker', true)])).not.toContain('密')
  // 看得到的、還是草稿的都不列；看得到全部的人也沒有。
  expect(await unseen('設備報廢', ['品名', '編號', '報廢日期'])).toEqual([])
  expect(await unseen('報廢', [], 'viewer', true)).toEqual([])
  expect(await unseen('設備清冊', [])).toEqual([])
  expect(await unseen('薪資調整', [], 'viewer')).toEqual([])
  expect(await unseen('薪資調整', [], 'owner')).toEqual([])
  // 由誰負責就寫誰。
  await load('門禁名單', ['卡號', '持卡人', '區域'], [['C1', '密卡', '密區']], 'maker')
  await ok('PUT', at('members', ids.viewer!, 'limits', '門禁名單'), { match: 'all', filters: [], hidden: true })
  expect(await unseen('門禁', [], 'viewer', true)).toEqual([{ table: '門禁名單', fields: [], ask: 'maker@example.com' }])
})

test('AI 建表前先說已經有類似的，問過本人才能另外建；看不到的連提都不提', async () => {
  const { token } = await ok('POST', at('my-keys'), { name: 'AI', tables: ['廠商名單'], write: true, create: true, days: 30 }, 'maker')
  const create = (body: object) => ok('POST', '/api/v1/tables', body, '', { authorization: `Bearer ${token}` })
  const fields = ['廠商', '電話', '窗口'].map((name) => ({ name, kind: 'text' }))
  expect(await create({ name: '協力廠商', fields })).toMatchObject({ similar: [{ table: '廠商名單', fields: ['廠商', '電話', '窗口'] }], message: expect.stringContaining('還沒有建立') })
  expect((await ok<DatabaseContents>('GET', at('tables'))).tables.map((t) => t.name)).not.toContain('協力廠商')
  expect(await create({ name: '協力廠商', fields, evenIfSimilar: true })).toMatchObject({ table: '協力廠商' })
  // 金鑰沒有選設備清冊，也沒有薪資調整的權限。
  for (const name of ['設備', '薪資調整表']) expect(await create({ name, fields: [{ name: '名稱', kind: 'text' }] })).toMatchObject({ table: name })
})
