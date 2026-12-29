import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Database, DatabaseContents, OpenForm, View } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/roles.ts'

// 開放給每個人填的表單：沒受邀的人只能送出，看不到、也猜不出表格裡的內容。
// 不該看到的內容與名稱一律含有「密」。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_forms'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
let app: Awaited<ReturnType<typeof createApp>>['app']
let owner: string, editor: string, guest: string, db: string, other: string
const config = { match: 'all', filters: [], sorts: [], hidden: [] }
type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

const send = async (method: Method, url: string, payload?: object, who = owner) => {
  const res = await app.inject({ method, url: encodeURI(url), payload, headers: { host: 'localhost:3000', ...(who && { cookie: who }) } })
  return { status: res.statusCode, text: res.body }
}
const ok = async <T = any>(...args: Parameters<typeof send>): Promise<T> => {
  const { status, text } = await send(...args)
  expect([status, status === 200 ? '' : text], `${args[0]} ${args[1]}`).toEqual([200, ''])
  return JSON.parse(text)
}
const drop = async () => {
  const { rows } = await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_fmember_'`)
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
  for (const r of rows) await dropRole(pool, r.rolname)
}
const makeForm = (fields: string[], required: string[] = [], intro = '請填') =>
  ok<View>('POST', `/api/databases/${db}/tables/報修密單/views`, { kind: 'form', name: '報修', config: { ...config, form: { intro, fields, required } } })
const open = (id: string, anyone = true, who = owner) => send('PUT', `/api/databases/${db}/views/${id}/anyone`, { anyone }, who)
const read = (id: string, who = guest, at = db) => send('GET', `/api/databases/${at}/forms/${id}`, undefined, who)
const fill = (id: string, values: object, who = guest, at = db) => send('POST', `/api/databases/${at}/forms/${id}`, { values }, who)
const table = async (name = '報修密單') => (await ok<DatabaseContents>('GET', `/api/databases/${db}/tables`)).tables.find((t) => t.name === name)!
const rows = async () => (await pool.query(`select * from ${SCHEMA}."報修密單" order by id`)).rows

beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  await drop()
  const created = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  app = created.app
  const signUp = async (email: string, admin = false) => `tabloom_session=${(await created.auth.acceptInvite(await created.auth.invite(email, admin), 'correct horse battery')).token}`
  owner = await signUp('owner@example.com', true)
  editor = await signUp('fmember@example.com')
  guest = await signUp('guest@example.com')
  await pool.query(`create schema ${SCHEMA}`)
  const target = { host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password }
  db = (await ok<Database>('POST', '/api/databases', { name: '密庫', ...target })).id
  other = (await ok<Database>('POST', '/api/databases', { name: '別的', ...target })).id
  await ok('POST', `/api/databases/${db}/members`, { email: 'fmember@example.com', access: 'edit' })
  await ok('POST', `/api/databases/${db}/tables`, { name: '密設備', fields: [{ name: '名稱', kind: 'text' }] })
  await ok('POST', `/api/databases/${db}/tables`, { name: '報修密單', fields: [
    { name: '問題', kind: 'text' }, { name: '數量', kind: 'number' }, { name: '類別', kind: 'select', options: ['電腦', '冷氣'] }, { name: '急件', kind: 'checkbox' },
    { name: '密處理', kind: 'text' }, { name: '單號', kind: 'text' }, { name: '密設備', kind: 'link', linkTable: '密設備' }, { name: '密負責', kind: 'person' }] })
  await ok('POST', `/api/databases/${db}/tables/密設備/rows`, { values: { 名稱: '密機一號' } })
  await ok('POST', `/api/databases/${db}/tables/報修密單/rows`, { values: { 問題: '密問題', 單號: '密A1', 密處理: '密' } })
  await pool.query(`create unique index on ${SCHEMA}."報修密單" (lower("單號"))`)
}, 60_000)
afterAll(async () => { await drop(); await app.close(); await pool.end() })

test('開放後，沒受邀的人只拿得到問題與選項，送出後記下是誰填的', async () => {
  const { id } = await makeForm(['問題', '數量', '類別', '急件'], ['問題'])
  expect((await read(id)).status).toBe(404)
  expect((await fill(id, { 問題: 'x' })).status).toBe(404)
  await ok('PUT', `/api/databases/${db}/views/${id}/anyone`, { anyone: true })
  const got = await read(id)
  expect(JSON.parse(got.text) satisfies OpenForm).toEqual({ name: '報修', intro: '請填', questions: [
    { name: '問題', kind: 'text', required: true }, { name: '數量', kind: 'number', required: false },
    { name: '類別', kind: 'select', required: false, options: ['電腦', '冷氣'] }, { name: '急件', kind: 'checkbox', required: false }] })
  const before = (await rows()).length
  const sent = await fill(id, { 問題: '螢幕不亮', 數量: '2', 類別: '電腦', 急件: true })
  expect(sent).toEqual({ status: 200, text: '{}' })
  const all = await rows()
  expect(all).toHaveLength(before + 1)
  expect(all.at(-1)).toMatchObject({ 問題: '螢幕不亮', 類別: '電腦', 急件: true })
  const history = await ok('GET', `/api/databases/${db}/tables/報修密單/rows/${all.at(-1).id}/history`)
  expect(JSON.stringify(history)).toContain('guest@example.com')
  // 填過也不會變成成員。
  expect((await ok<Database[]>('GET', '/api/databases', undefined, guest))).toEqual([])
  expect((await send('GET', `/api/databases/${db}/tables`, undefined, guest)).status).toBe(404)
  expect((await read(id, '')).status).toBe(401)
  expect((await fill(id, { 問題: 'x' }, '')).status).toBe(401)
  // 關掉就馬上不能填。
  await ok('PUT', `/api/databases/${db}/views/${id}/anyone`, { anyone: false })
  expect((await read(id)).status).toBe(404)
  expect((await fill(id, { 問題: 'x' })).status).toBe(404)
})

test('只有管理者能開放；能改畫面的同事不能順便打開', async () => {
  const { id, config: saved } = await makeForm(['問題'])
  expect((await open(id, true, editor)).status).toBe(403)
  expect((await open(id, true, guest)).status).toBe(404)
  await ok('PATCH', `/api/databases/${db}/views/${id}`, { config: { ...saved, anyone: true } }, editor)
  expect((await read(id)).status).toBe(404)
  const made = await ok<View>('POST', `/api/databases/${db}/tables/報修密單/views`, { kind: 'form', name: 'x', config: { ...saved, anyone: true } }, editor)
  expect((await read(made.id)).status).toBe(404)
  // 開放之後同事改說明，還是開著，也不能靠修改關掉或漏掉。
  expect((await open(id)).status).toBe(200)
  await ok('PATCH', `/api/databases/${db}/views/${id}`, { config: { ...saved, form: { ...saved.form, intro: '新的說明' } } }, editor)
  expect(JSON.parse((await read(id)).text).intro).toBe('新的說明')
})

test('會交出別張表、同事名單，或猜得出已有內容的欄位，不能開放', async () => {
  for (const [field, why] of [['密設備', '從別張表'], ['密負責', '從別張表'], ['單號', '不能重複']] as const) {
    const { id } = await makeForm(['問題', field])
    const { status, text } = await open(id)
    expect([field, status]).toEqual([field, 200])
    expect(JSON.parse(text)).toEqual({ problem: expect.stringContaining(why), drop: [field] })
    expect((await read(id)).status).toBe(404)
  }
  // 開放之後才加上去的，整份先停下來，也不說是哪一題。
  const { id, config: saved } = await makeForm(['問題'])
  expect((await open(id)).status).toBe(200)
  for (const field of ['密設備', '密負責', '單號']) {
    await ok('PATCH', `/api/databases/${db}/views/${id}`, { config: { ...saved, form: { intro: '', fields: ['問題', field], required: [] } } }, editor)
    for (const { status, text } of [await read(id), await fill(id, { 問題: 'x', [field]: '1' })]) {
      expect(status).toBe(409)
      expect(text).not.toMatch(/密|單號/)
    }
  }
})

test('不能從別的欄位、別份表單或別的資料庫送進來，錯誤也不透露內容', async () => {
  const { id } = await makeForm(['問題', '數量', '類別'], ['問題'], '')
  expect((await open(id)).status).toBe(200)
  const before = await rows()
  const asked: [object, number][] = [
    [{ 問題: 'x', 密處理: '試試' }, 409], [{ 問題: 'x', 不存在: '1' }, 409], [{ 問題: 'x', id: '1' }, 409], [{ 問題: 'x', 單號: '密A1' }, 409], [{ 問題: 'x', 密設備: '1' }, 409],
    [{}, 400], [{ 問題: '  ' }, 400], [{ 問題: 'x', 類別: '沒有' }, 400], [{ 問題: 'x', 數量: '一堆' }, 400], [{ 問題: 'x', 數量: '9'.repeat(300_000) }, 413],
  ]
  const answers = new Map<string, string>()
  for (const [values, status] of asked) {
    const got = await fill(id, values)
    expect([Object.keys(values), got.status]).toEqual([Object.keys(values), status])
    expect(got.text).not.toMatch(/密|報修/)
    answers.set(Object.keys(values).at(-1) ?? '', got.text)
  }
  // 有這一欄和沒有這一欄，說的一樣。
  expect(answers.get('密處理')).toBe(answers.get('不存在'))
  expect(await rows()).toEqual(before)
  // 別的資料庫、別種畫面、別人的草稿、亂猜的編號，都和沒有一樣。
  const grid = await ok<View>('POST', `/api/databases/${db}/tables/報修密單/views`, { name: '密表', config: { ...config, form: { intro: '', fields: ['問題'], required: [] } } })
  expect((await open(grid.id)).status).toBe(400)
  const same = new Set<string>()
  for (const [view, at] of [[id, other], [grid.id, db], ['999999', db], [id, '999999']] as const) {
    for (const got of [await read(view, guest, at), await fill(view, { 問題: 'x' }, guest, at)]) { expect(got.status).toBe(404); same.add(got.text) }
  }
  expect(same.size).toBe(1)
  for (const bad of ['0x1', "1' or '1'='1", '-1', '1;drop']) expect((await send('GET', `/api/databases/${db}/forms/${bad}`, undefined, guest)).status).toBe(404)
  expect(await rows()).toEqual(before)
})

test('資料庫擋下來時，不寫出原因', async () => {
  const { id } = await makeForm(['問題'])
  expect((await open(id)).status).toBe(200)
  await pool.query(`create function ${SCHEMA}.stop() returns trigger language plpgsql as $$ begin raise exception '密：已經有 %', (select count(*) from ${SCHEMA}."報修密單"); end $$;
    create trigger stop before insert on ${SCHEMA}."報修密單" for each row execute function ${SCHEMA}.stop()`)
  const { status, text } = await fill(id, { 問題: 'x' })
  await pool.query(`drop trigger stop on ${SCHEMA}."報修密單"`)
  expect(status).toBe(409)
  expect(text).not.toMatch(/密|已經有/)
})

test('同一個人短時間送太多會先停', async () => {
  const { id } = await makeForm(['問題'])
  expect((await open(id)).status).toBe(200)
  let status = 200
  for (let i = 0; i < 40 && status === 200; i++) status = (await fill(id, { 問題: `第 ${i} 份` }, editor)).status
  expect(status).toBe(429)
  expect((await fill(id, { 問題: '別人' }, guest)).status).toBe(200)
  expect((await table()).fields.length).toBeGreaterThan(5)
})
