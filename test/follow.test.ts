import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Change, DatabaseContents, Filter, View } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { followFilters } from '../server/table/meta.ts'
import { dropRole } from '../server/access/roles.ts'

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_test'
let tabloom: Awaited<ReturnType<typeof createApp>>
let owner: string, editor: string, editorId: string, db: string, depts: string[]

async function call<T = any>(method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, payload?: object, cookie = owner): Promise<T> {
  const res = await tabloom.app.inject({ method, url: encodeURI(`/api/databases/${db}${path}`), payload, headers: { host: 'localhost:3000', cookie } })
  expect(res.statusCode, res.body).toBe(200)
  return res.json()
}
const change = (table: string, c: Change, cookie = owner) => call('POST', `/tables/${table}/changes`, c, cookie)
const rename = (id: string, to: string, cookie = owner) => change('部門', { update: [{ id, values: { 名稱: to } }] }, cookie)
const view = async (table: string, name: string, filters: Filter[], more: object = {}, cookie = owner) =>
  (await call<View>('POST', `/tables/${table}/views`, { kind: 'grid', name, config: { match: 'all', filters, sorts: [], hidden: [], remind: true, ...more } , ...(name === '自己的' && { mine: true }) }, cookie)).id
const filtersOf = async (table: string, id: string, cookie = owner) =>
  (await call<DatabaseContents>('GET', '/tables', undefined, cookie)).tables.find((t) => t.name === table)!.views.find((v) => v.id === id)!.config.filters.map((f) => `${f.field} ${f.op} ${f.value}`)
const count = async (table: string, filters: Filter[], cookie = owner) => (await call('POST', `/tables/${table}/query`, { match: 'all', filters, sorts: [], search: '', limit: 1, offset: 0 }, cookie)).total
const is = (field: string, value: string, op: Filter['op'] = 'is'): Filter => ({ field, op, value })

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  tabloom = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  const signUp = async (token: string) => `tabloom_session=${(await tabloom.auth.acceptInvite(token, 'correct horse battery')).token}`
  owner = await signUp(await tabloom.auth.invite('owner@example.com', true))
  const { hostname: host, port, pathname, username, password } = new URL(TEST_URL)
  const made = await tabloom.app.inject({ method: 'POST', url: '/api/databases', headers: { host: 'localhost:3000', cookie: owner }, payload: { name: '測試', host, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password } })
  db = made.json().id
  const table = async (name: string, fields: object[], rows: Record<string, unknown>[]) => {
    await call('POST', '/tables', { name, fields })
    const ids: string[] = []
    for (const values of rows) ids.push((await call('POST', `/tables/${name}/rows`, { values })).id)
    return ids
  }
  depts = await table('部門', [{ name: '名稱', kind: 'text' }, { name: '等級', kind: 'select', options: ['甲', '乙'] }, { name: '代號', kind: 'text' }], [{ 名稱: '業務部', 等級: '甲', 代號: 'S1' }, { 名稱: '資訊部', 等級: '乙', 代號: 'S2' }, { 名稱: '會計部', 等級: '乙', 代號: 'S3' }])
  await table('設備', [{ name: '品名', kind: 'text' }, { name: '狀態', kind: 'select', options: ['待修', '正常', '送修'] }, { name: '部門', kind: 'link', linkTable: '部門' }, { name: '廠牌', kind: 'text' }],
    Array.from({ length: 6 }, (_, i) => ({ 品名: `d${i}`, 狀態: ['待修', '正常', '送修'][i % 3], 部門: depts[i % 3], 廠牌: ['Acme', 'ACME', 'Beta'][i % 3] })))
  await call('PUT', '/tables/設備/fields/部門/lookups', { fields: ['等級'] })
  editor = await signUp((await call('POST', '/members', { email: 'editor@example.com', access: 'edit' })).token)
  editorId = (await call('GET', '/members')).members.find((m: { email: string }) => m.email === 'editor@example.com').userId
})
afterAll(async () => {
  const { rows } = await pool.query<{ username: string }>('select username from tabloom.members where access is not null')
  await tabloom.app.close()
  for (const r of rows) await dropRole(pool, r.username)
  await pool.end()
})

test('條件裡的名稱怎麼換', () => {
  const swap = (filters: Filter[], merged: false | 'all' | 'any' = false) => followFilters(filters, '狀態', new Map([['甲', '乙'], ['丙', '甲']]), merged).map((f) => `${f.op} ${f.value}`)
  expect(swap([is('狀態', '甲'), is('狀態', '丙'), is('別的', '甲'), is('狀態', '丁、甲', 'oneOf'), is('狀態', '丁')])).toEqual(['is 乙', 'is 甲', 'is 甲', 'oneOf 丁、乙', 'is 丁'])
  // 併進原本就有的另一種時，兩個名稱都留著。
  expect(swap([is('狀態', '甲'), is('狀態', '甲', 'isNot'), is('狀態', '乙、甲', 'oneOf')], 'all')).toEqual(['oneOf 乙、甲', 'isNot 甲', 'isNot 乙', 'oneOf 乙、甲'])
  expect(swap([is('狀態', '甲', 'isNot')], 'any')).toEqual(['isNot 甲'])
})

test('選項改名：篩選、任何一個、只有自己看得到的、別張表帶過來的，都跟著改', async () => {
  const one = await view('設備', '待修的', [is('狀態', '待修')])
  const some = await view('設備', '修理中', [is('狀態', '待修、送修', 'oneOf')])
  const mine = await view('設備', '自己的', [is('狀態', '待修')], {}, editor)
  const far = await view('設備', '甲級部門的', [is('等級', '甲')])
  await call('PATCH', '/tables/設備/fields/狀態', { options: [{ name: '等待維修', was: '待修' }, { name: '正常', was: '正常' }, { name: '送修', was: '送修' }] })
  expect(await filtersOf('設備', one)).toEqual(['狀態 is 等待維修'])
  expect(await filtersOf('設備', some)).toEqual(['狀態 oneOf 等待維修、送修'])
  expect(await filtersOf('設備', mine, editor)).toEqual(['狀態 is 等待維修'])
  await call('PATCH', '/tables/部門/fields/等級', { options: [{ name: 'A 級', was: '甲' }, { name: '乙', was: '乙' }] })
  expect(await filtersOf('設備', far)).toEqual(['等級 is A 級'])
  expect((await call<{ view: string; count: number }[]>('POST', '/reminders', { today: '2026-12-28', timeZone: 'Asia/Taipei' })).filter((r) => [one, some, far].includes(r.view)).map((r) => r.count)).toEqual([2, 4, 2])
})

test('連結的對象改名：提醒跟著改，復原也跟著回來；同名的還有別筆時不動', async () => {
  const id = await view('設備', '業務部的', [is('部門', '業務部')])
  const done = await rename(depts[0]!, '業務一部', editor)
  expect(done.followed).toBe(true)
  expect(await filtersOf('設備', id)).toEqual(['部門 is 業務一部'])
  expect(await count('設備', [is('部門', '業務一部')])).toBe(2)
  await change('部門', done.undo, editor)
  expect(await filtersOf('設備', id)).toEqual(['部門 is 業務部'])
  // 互換名稱：條件跟著原本那一筆。
  await change('部門', { update: [{ id: depts[0]!, values: { 名稱: '資訊部' } }, { id: depts[1]!, values: { 名稱: '業務部' } }] })
  expect(await filtersOf('設備', id)).toEqual(['部門 is 資訊部'])
  await change('部門', { update: [{ id: depts[0]!, values: { 名稱: '業務部' } }, { id: depts[1]!, values: { 名稱: '資訊部' } }] })
  // 改成已經有的名稱：兩個都找，復原以後還是找得到。
  const both = await rename(depts[0]!, '會計部')
  expect(await filtersOf('設備', id)).toEqual(['部門 oneOf 會計部、業務部'])
  await change('部門', both.undo)
  expect(await count('設備', [is('部門', '會計部、業務部', 'oneOf')])).toBe(4)
  const twin = await call('POST', '/tables/部門/rows', { values: { 名稱: '資訊部' } })
  const it = await view('設備', '資訊部的', [is('部門', '資訊部')])
  await rename(twin.id, '資訊二部')
  expect(await filtersOf('設備', it)).toEqual(['部門 is 資訊部'])
  // 沒有條件用到時不必多說。
  expect((await rename(twin.id, '資訊三部')).followed).toBeUndefined()
})

test('一次改好幾張表時，別張表的名稱改了，條件也跟著改', async () => {
  const id = await view('設備', '一起改的', [is('部門', '業務部')])
  const done = await change('設備', { update: [], others: [{ table: '部門', update: [{ id: depts[0]!, values: { 名稱: '業務九部' } }] }] })
  expect(done.followed).toBe(true)
  expect(await filtersOf('設備', id)).toEqual(['部門 is 業務九部'])
  await change('設備', done.undo)
  expect(await filtersOf('設備', id)).toEqual(['部門 is 業務部'])
})
test('同一種內容換寫法才跟著改；只是內容變了就不動', async () => {
  const id = await view('設備', 'Acme 的', [is('廠牌', 'Acme')])
  const { rows } = await call('POST', '/tables/設備/query', { match: 'all', filters: [is('廠牌', 'Acme')], sorts: [], search: '', limit: 10, offset: 0 })
  const update = rows.map((r: { id: string }) => ({ id: r.id, values: { 廠牌: 'ACME' } }))
  const plain = await change('設備', { update })
  expect(await filtersOf('設備', id)).toEqual(['廠牌 is Acme'])
  await change('設備', plain.undo)
  await change('設備', { update, same: '廠牌' })
  expect(await filtersOf('設備', id)).toEqual(['廠牌 oneOf ACME、Acme'])
  expect(await count('設備', [is('廠牌', 'ACME、Acme', 'oneOf')])).toBe(4)
})

/** 不給改的，回傳說明；資料要原封不動。 */
const refused = async (path: string, payload: object, cookie = owner) => {
  const before = await pool.query(`select id, 名稱 from ${SCHEMA}.部門 order by id`)
  const res = await tabloom.app.inject({ method: 'POST', url: encodeURI(`/api/databases/${db}/tables/部門/${path}`), payload, headers: { host: 'localhost:3000', cookie } })
  expect([403, 409], res.body).toContain(res.statusCode)
  expect((await pool.query(`select id, 名稱 from ${SCHEMA}.部門 order by id`)).rows).toEqual(before.rows)
  return res.json().error as string
}

test('用名稱限制同事看得到的資料時，別人改名後看到的還是同一批，會變的就不給改', async () => {
  const other = await (async () => {
    const { token } = await call('POST', '/members', { email: 'other@example.com', access: 'edit' })
    return `tabloom_session=${(await tabloom.auth.acceptInvite(token, 'correct horse battery')).token}`
  })()
  const limit = (...filters: Filter[]) => call('PUT', `/members/${editorId}/limits/設備`, { match: 'all', filters })
  const seen = async () => (await call('POST', '/tables/設備/query', { match: 'all', filters: [], sorts: [], search: '', limit: 10, offset: 0 }, editor)).rows.map((r: { values: { 品名: string } }) => r.values.品名)
  const to = (...names: [number, string | null][]) => ({ update: names.map(([i, 名稱]) => ({ id: depts[i]!, values: { 名稱 } })) })
  await limit(is('部門', '業務部'))
  expect(await seen()).toEqual(['d0', 'd3'])
  // 單純改名：不管誰改，看到的都是同一批，復原也是。
  for (const who of [owner, other]) {
    const done = await rename(depts[0]!, '業務一部', who)
    expect(await seen()).toEqual(['d0', 'd3'])
    await change('部門', done.undo, who)
    expect(await seen()).toEqual(['d0', 'd3'])
  }
  // 別的部門改成條件用的名稱、併進別的名稱、清空、互換。
  const cases: Change[] = [to([1, '業務部']), to([0, '會計部']), to([0, null]), to([1, '會計部'], [2, '業務部'])]
  for (const c of cases) {
    // 一般同事不知道是誰受限制、條件是什麼。
    const said = await refused('changes', c, other)
    expect(said).toContain('請管理者處理')
    expect(said).not.toMatch(/editor|業務部|設備/)
    expect(await refused('changes', c)).toContain('editor@example.com')
  }
  expect(await refused('changes', to([0, '資訊部'], [1, '業務部']), other)).toContain('請管理者處理')
  // 和別張表一起改，也一樣要檢查。
  expect(await refused('changes', { others: [{ table: '部門', update: to([1, '業務部']).update }] }, other)).toContain('請管理者處理')
  // 貼上與匯入也一樣，匯入在檢查時就說。
  const zone = { timeZone: 'Asia/Taipei' }
  await refused('paste', { fields: ['名稱'], ids: [depts[1]], rows: [['業務部']], ...zone }, other)
  for (const check of [true, false]) await refused('import', { fields: ['代號', '名稱'], rows: [['S2', '業務部']], match: '代號', check, ...zone }, other)
  // 原本叫這個名稱的已經不在，也不能換別的來用。
  await rename(depts[0]!, '業務一部')
  await limit(is('部門', '業務部'))
  expect(await seen()).toEqual([])
  await refused('changes', to([1, '業務部']), other)
  await limit(is('部門', '業務一部', 'isNot'))
  expect(await seen()).toEqual(['d1', 'd2', 'd4', 'd5'])
  // 管理者改名時條件和資料一起換，一直都看不到。
  await rename(depts[0]!, '業務部')
  expect(await seen()).toEqual(['d1', 'd2', 'd4', 'd5'])
  await refused('changes', to([0, '法務部']), other)
  // 「包含」可能同時指好幾個，跟不了；結果不變的才給改。
  await limit(is('部門', '業務', 'contains'))
  await rename(depts[0]!, '業務二部', other)
  expect(await seen()).toEqual(['d0', 'd3'])
  await refused('changes', to([0, '銷售部']), other)
  await refused('changes', to([1, '資訊業務部']), other)
  await limit(is('部門', '會計部、業務二部', 'oneOf'))
  await rename(depts[2]!, '財務部', other)
  expect(await seen()).toEqual(['d0', 'd2', 'd3', 'd5'])
  await refused('changes', to([2, '會、計']), other)
  // 和條件無關的改名不受影響。
  await rename(depts[1]!, '資訊處', other)
  expect(await seen()).toEqual(['d0', 'd2', 'd3', 'd5'])
})
