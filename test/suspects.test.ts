import { afterAll, beforeAll, expect, test } from 'vitest'
import type { News, Pin, ShelfItem, Suspect } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/roles.ts'
import { fit, spellings, typo } from '../server/suspects.ts'

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_test'
let tabloom: Awaited<ReturnType<typeof createApp>>
let owner: string, editor: string, reader: string, db: string

async function send(method: 'GET' | 'POST' | 'PUT', path: string, payload?: object, cookie = owner) {
  const res = await tabloom.app.inject({ method, url: encodeURI(`/api${path}`), payload, headers: { host: 'localhost:3000', cookie } })
  return { status: res.statusCode, body: res.json() }
}
async function call<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, body } = await send(...args)
  expect(status, JSON.stringify(body)).toBe(200)
  return body
}
const suspects = (table: string, cookie = owner) => call<Suspect[]>('POST', `/databases/${db}/tables/${table}/suspects`, {}, cookie)
/** 每一種問題找到哪幾筆，以及建議改成什麼。 */
const brief = (list: Suspect[]) => Object.fromEntries(list.map((s) => [`${s.kind} ${s.field}`, s.items.map((i) => [i.ids.join('+'), i.fix?.value ?? null])]))

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  tabloom = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  const signUp = async (token: string) => `tabloom_session=${(await tabloom.auth.acceptInvite(token, 'correct horse battery')).token}`
  owner = await signUp(await tabloom.auth.invite('owner@example.com', true))
  const { hostname: host, port, pathname, username, password } = new URL(TEST_URL)
  db = (await call('POST', '/databases', { name: '測試', host, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  await call('POST', `/databases/${db}/tables`, { name: '設備', fields: [
    { name: '編號', kind: 'text' }, { name: '類別', kind: 'select', options: ['螢幕', '伺服器', '螢 幕'] }, { name: '廠牌', kind: 'text' }, { name: '單價', kind: 'number' }, { name: '購入', kind: 'date' }, { name: '保固到期', kind: 'date' }, { name: '保管', kind: 'text' }] })
  await pool.query(`insert into ${SCHEMA}.設備 (編號, 類別, 廠牌, 單價, 購入, 保固到期, 保管)
    select 'EQ-' || lpad(i::text, 5, '0'), case when i % 2 = 0 then '螢幕' else '伺服器' end, (array['山海精機', '青田電子', '安和科技'])[1 + i % 3], case when i % 2 = 0 then 4000 + i * 3 else 90000 + i * 20 end,
      date '2022-01-01' + i, date '2025-01-01' + i, '倉管' from generate_series(1, 600) i`)
  editor = await signUp((await call('POST', `/databases/${db}/members`, { email: 'editor@example.com', access: 'edit' })).token)
  reader = await signUp((await call('POST', `/databases/${db}/members`, { email: 'reader@example.com', access: 'view' })).token)
})
afterAll(async () => {
  const { rows } = await pool.query<{ username: string }>('select username from tabloom.members where access is not null')
  for (const m of rows) await dropRole(pool, m.username)
  await tabloom.app.close(); await pool.end()
})

test('乾淨的資料什麼都不報', async () => {
  expect(brief(await suspects('設備'))).toEqual({})
})

test('每一種打錯都找得到，並說出平常是什麼樣子；標成對的就不再提，改過才重新檢查', async () => {
  const set = (id: number, sql: string) => pool.query(`update ${SCHEMA}.設備 set ${sql} where id = ${id}`)
  await set(10, `單價 = 40300`)         // 螢幕多一個零，和伺服器比還算便宜
  await set(11, `編號 = 'eq0001l'`)
  await set(12, `購入 = '0111-05-06'`)
  await set(13, `保固到期 = '2020-01-01'`)
  await set(14, `廠牌 = '山海精雞'`)
  await set(15, `廠牌 = '青田 電子'`); await set(16, `廠牌 = '青田 電子'`)
  await set(17, `編號 = 'EQ-00018'`)
  await set(19, `保管 = null`)
  const list = await suspects('設備')
  expect(brief(list)).toEqual({
    'number 單價': [['10', '4030']], 'shape 編號': [['11', 'EQ-00011']], 'date 購入': [['12', '2022-05-06']], 'order 保固到期': [['13', null]],
    'spelling 廠牌': [['15+16', '青田電子'], ['14', '山海精機']], 'repeat 編號': [['17+18', null]], 'blank 保管': [['19', null]],
  })
  expect(list.find((s) => s.kind === 'number')).toMatchObject({ other: '類別' })
  // 只能看的人不負責修改，不列給他。
  expect(await suspects('設備', reader)).toEqual([])
  const price = list.find((s) => s.kind === 'number')!.items[0]!.key
  expect((await send('POST', `/databases/${db}/tables/設備/settle`, { keys: [price] }, reader)).status).toBe(403)
  await call('POST', `/databases/${db}/tables/設備/settle`, { keys: [price] }, editor)
  expect(brief(await suspects('設備'))['number 單價']).toBeUndefined()
  // 比較的對象跟著別筆改變時，標過的也不會再出現。
  await pool.query(`update ${SCHEMA}.設備 set 廠牌 = case when 類別 = '螢幕' then '山海精機' else '青田電子' end`)
  expect(brief(await suspects('設備'))['number 單價']).toBeUndefined()
  await set(10, `單價 = 41000`)
  expect(brief(await suspects('設備'))['number 單價']).toEqual([['10', '4100']])
  await set(10, `單價 = 40300`)
  await call('POST', `/databases/${db}/tables/設備/settle`, { keys: [price], undo: true })
  expect(brief(await suspects('設備'))['number 單價']).toEqual([['10', '4030']])
})

test('可疑的資料與平常的範圍，都只依這個人看得到的資料', async () => {
  const members = await call('GET', `/databases/${db}/members`)
  const id = members.members.find((m: { email: string }) => m.email === 'editor@example.com').userId
  await call('PUT', `/databases/${db}/members/${id}/limits/設備`, { match: 'all', filters: [{ field: '類別', op: 'is', value: '伺服器' }] })
  const seen = await suspects('設備', editor)
  expect(JSON.stringify(seen)).not.toContain('螢幕')
  expect(seen.flatMap((s) => s.items.flatMap((i) => i.ids)).filter((i) => Number(i) % 2 === 0)).toEqual([])
  await call('PUT', `/databases/${db}/members/${id}/limits/設備`, { match: 'all', filters: [] })
})

test('別人改了什麼：不含自己改的，看過就清空', async () => {
  const change = (id: string, values: object, cookie: string) => call('POST', `/databases/${db}/tables/設備/changes`, { update: [{ id, values }] }, cookie)
  await change('21', { 保管: '甲' }, editor)
  await change('22', { 保管: '乙' }, owner)
  const news = await call<News>('GET', `/databases/${db}/news`)
  expect(news.tables.map((t) => [t.table, t.edits.map((e) => [e.row, e.field, e.before, e.after, e.by])])).toEqual([['設備', [['21', '保管', '倉管', '甲', 'editor@example.com']]]])
  expect((await call<News>('GET', `/databases/${db}/news`, undefined, reader)).tables).toEqual([])
  await call('POST', `/databases/${db}/news/seen`, { at: news.at })
  expect((await call<News>('GET', `/databases/${db}/news`)).tables).toEqual([])
  expect((await call<News>('GET', `/databases/${db}/news`, undefined, editor)).tables[0]!.edits.map((e) => e.row)).toEqual(['22'])
})

test('只有像打錯的才算不同寫法', () => {
  expect([typo('無塵怖', '無塵布'), typo('山海精雞', '山海精機'), typo('山精海機', '山海精機'), typo('山海精密機', '山海精機')]).toEqual([true, true, true, true])
  expect([typo('一樓倉庫', '二樓倉庫'), typo('設備a', '設備b'), typo('王小明', '王小華'), typo('甲班', '乙班')]).toEqual([false, false, false, false])
  expect(spellings([{ v: '台北倉', n: 9 }, { v: '臺北 倉', n: 2 }, { v: '台中倉', n: 1 }]).map((p) => [p.from.v, p.to.v])).toEqual([['臺北 倉', '台北倉']])
  expect([fit('eq0001l', 'AA-99999'), fit('0988 123456', '9999-999-999'), fit('EQ-123', 'AA-99999')]).toEqual(['EQ-00011', '0988-123-456', null])
})

test('釘選只有本人看得到，內容用本人的權限現讀', async () => {
  const at = `/databases/${db}/pins`, pin = { table: '設備', row: '3' }
  const shelf = (recent: Pin[], cookie: string) => call<{ pins: ShelfItem[]; recent: ShelfItem[] }>('POST', `/databases/${db}/shelf`, { recent }, cookie)
  await call('PUT', at, { ...pin, on: true }, reader)
  await call('PUT', at, { ...pin, on: true }, reader)
  expect(await call('GET', at, undefined, reader)).toEqual([pin])
  expect(await call('GET', at, undefined, editor)).toEqual([])
  expect((await send('PUT', at, { table: '設備', row: '999999', on: true }, reader)).status).toBe(404)
  // 最近看過的照順序；刪掉的、編號不對的與沒有的表都略過。
  const got = await shelf([{ table: '設備', row: '5' }, { table: '沒有', row: '1' }, { table: '設備', row: 'x' }, { table: '設備', row: '999999' }, { table: '設備', row: '4' }], reader)
  expect(got.pins.map((p) => p.row.id)).toEqual(['3'])
  expect(got.recent.map((p) => p.row.id)).toEqual(['5', '4'])
  await call('PUT', at, { ...pin, on: false }, reader)
  expect((await shelf([], reader)).pins).toEqual([])
})
