import { afterAll, beforeAll, expect, test } from 'vitest'
import type { DatabaseContents, Members, News, WatchList, Pin, ShelfItem, Suspect, Week } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'
import { tug, zeros } from '../server/care/slips.ts'
import { fit, spellings, typo } from '../server/care/suspects.ts'

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_test'
let tabloom: Awaited<ReturnType<typeof createApp>>
let owner: string, editor: string, reader: string, db: string

async function send(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, payload?: object, cookie = owner) {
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
  // 負責的表已經另外通知，不說兩次；關掉通知才列在這裡。
  expect((await call<News>('GET', `/databases/${db}/news`)).tables).toEqual([])
  const { watches: [mine] } = await call<WatchList>('GET', `/databases/${db}/watches`)
  await call('DELETE', `/databases/${db}/watches/${mine!.id}`)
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
  const shelf = (cookie: string, only = '') => call<{ pins: ShelfItem[]; recent: ShelfItem[] }>('GET', `/databases/${db}/shelf${only}`, undefined, cookie)
  const saw = (table: string, row: string, cookie = reader) => send('POST', `/databases/${db}/recent`, { table, row } satisfies Pin, cookie)
  await call('PUT', at, { ...pin, on: true }, reader)
  await call('PUT', at, { ...pin, on: true }, reader)
  expect(await call('GET', at, undefined, reader)).toEqual([pin])
  expect(await call('GET', at, undefined, editor)).toEqual([])
  expect((await send('PUT', at, { table: '設備', row: '999999', on: true }, reader)).status).toBe(404)
  // 最近看過的跟著帳號，新的在前面；刪掉的、編號不對的略過，沒有的表記不進去。
  for (const row of ['4', '999999', 'x', '5', '6', '4']) expect((await saw('設備', row)).status).toBe(200)
  expect((await saw('沒有', '1')).status).toBe(404)
  const got = await shelf(reader)
  expect(got.pins.map((p) => p.row.id)).toEqual(['3'])
  expect(got.recent.map((p) => p.row.id)).toEqual(['4', '6', '5'])
  expect((await shelf(reader, '?only=pins')).recent).toEqual([])
  expect((await shelf(editor)).recent).toEqual([])
  // 只留最近的十二筆。
  for (let row = 1; row <= 14; row++) await saw('設備', String(row), editor)
  expect((await shelf(editor)).recent.map((p) => p.row.id)).toEqual(Array.from({ length: 12 }, (_, i) => String(14 - i)))
  await call('PUT', at, { ...pin, on: false }, reader)
  expect((await shelf(reader)).pins).toEqual([])
})

test('常問的問題只有本人看得到，改了表名還在，最多二十個', async () => {
  const at = `/databases/${db}/questions`
  const keep = (text: string, on = true, table = '設備') => send('PUT', at, { table, text, on }, reader)
  expect((await keep('報廢: 的有哪些')).status).toBe(200)
  expect((await keep('報廢: 的有哪些')).status).toBe(200)
  expect(await call('GET', at, undefined, reader)).toEqual([{ table: '設備', text: '報廢: 的有哪些' }])
  expect(await call('GET', at, undefined, editor)).toEqual([])
  expect((await keep('x', true, '沒有')).status).toBe(404)
  for (let i = 1; i < 20; i++) expect((await keep(`第 ${i} 題`)).status).toBe(200)
  expect((await keep('第 20 題')).body.error).toContain('最多存 20 個')
  expect((await keep('第 1 題')).status).toBe(200)
  for (let i = 1; i < 20; i++) await keep(`第 ${i} 題`, false)
  await keep('報廢: 的有哪些', false)
  expect(await call('GET', at, undefined, reader)).toEqual([])
})

test('每張表停在哪個畫面跟著帳號，改了表名還在，別人看不到', async () => {
  const last = async (cookie = reader) => (await call<DatabaseContents>('GET', `/databases/${db}/tables`, undefined, cookie)).last
  const at = `/databases/${db}/tables`
  await call('POST', at, { name: '停在哪裡', fields: [{ name: '編號', kind: 'text' }] })
  const see = (view: string | null, table = '停在哪裡') => send('PUT', `${at}/${table}/last`, { view }, reader)
  for (const view of ['11', '12', '11', null]) expect((await see(view)).status).toBe(200)
  expect(await last()).toEqual({ 停在哪裡: { view: null, seen: ['12', '11'], at: expect.any(String) } })
  expect(await last(editor)).toEqual({})
  await pool.query(`alter table ${SCHEMA}.停在哪裡 rename to 停在這裡`)
  await see('12', '停在這裡')
  expect(await last()).toEqual({ 停在這裡: { view: '12', seen: ['11', '12'], at: expect.any(String) } })
  expect((await see('x', '停在這裡')).status).toBe(400)
  expect((await see(null, '沒有')).status).toBe(404)
  await pool.query(`drop table ${SCHEMA}.停在這裡`)
  expect(await last()).toEqual({})
})

test('從怎麼改的看出改錯的：清空、差一個零、兩個人改來改去、新增時漏填；平常就會這樣改的不說', async () => {
  const at = `/databases/${db}/tables`
  await call('POST', at, { name: '料號', fields: [{ name: '編號', kind: 'text' }, { name: '單價', kind: 'number' }, { name: '窗口', kind: 'text' }, { name: '版本', kind: 'text' }, { name: '歸還日', kind: 'date' }, { name: '狀態', kind: 'select', options: ['在庫', '借出'] }, { name: '設備', kind: 'link', linkTable: '設備' }] })
  await pool.query(`insert into ${SCHEMA}.料號 (編號, 單價, 窗口, 版本, 歸還日, 狀態, 設備) select 'P-' || lpad(i::text, 4, '0'), 1000 + i * 40, '窗口' || i % 5, 'v' || i, date '2026-01-01' + i, '在庫', i from generate_series(1, 200) i`)
  const change = (id: number | string, values: object, cookie = owner) => call('POST', `${at}/料號/changes`, { update: [{ id: String(id), values }] }, cookie)
  await change(1, { 窗口: null })
  await change(2, { 設備: null }, editor)
  await change(3, { 單價: '11200' })                            // 1120，沒有超出整欄的範圍，只有怎麼改的看得出來
  await change(4, { 版本: 'A1' }); await change(4, { 版本: 'B2' }, editor); await change(4, { 版本: 'A1' })
  await change(5, { 窗口: null }); await change(5, { 窗口: '窗口0' })   // 清掉又填回
  await change(6, { 單價: '1300' })                             // 一般的調價
  for (const id of [11, 12, 13]) { await change(id, { 狀態: '借出' }); await change(id, { 狀態: '在庫' }, editor); await change(id, { 狀態: '借出' }) }
  const add = async (values: object) => (await call('POST', `${at}/料號/rows`, { values })).id as string
  const full = { 單價: '2000', 窗口: '窗口1', 狀態: '在庫', 設備: '7' }
  for (const i of [1, 2, 3]) await add({ ...full, 編號: `P-030${i}`, 版本: `n${i}` })
  const lacks = await add({ 編號: 'P-0304', 單價: '2000', 版本: 'n4', 狀態: '在庫', 設備: '7' })
  const slip = async (cookie = owner) => { const b = brief(await suspects('料號', cookie)); return Object.fromEntries(Object.entries(b).filter(([k]) => /cleared|zeros|tug|missing/.test(k))) }
  // 剛新增的可能還沒填完，隔天才說。
  expect(await slip()).toEqual({ 'cleared 窗口': [['1', '窗口1']], 'cleared 設備': [['2', '2']], 'zeros 單價': [['3', '1120']], 'tug 版本': [['4', null]] })
  await pool.query(`update tabloom.history set at = at - interval '2 days' where action = 'insert'`)
  const list = await suspects('料號')
  expect([...list.flatMap((s) => (s.field === '窗口' ? s.items.flatMap((i) => i.ids) : []))].toSorted()).toEqual(['1', lacks].toSorted())
  expect(list.find((s) => s.kind === 'cleared' && s.field === '設備')!.items[0]).toMatchObject({ fix: { label: 'EQ-00002' }, past: [{ before: '2', after: null, by: 'editor@example.com' }] })
  expect(list.find((s) => s.kind === 'tug')!.items[0]!.past!.map((p) => p.after)).toEqual(['A1', 'B2', 'A1'])

  // 標成對的就不再說；直接在資料庫補好的也不說。
  await call('POST', `${at}/料號/settle`, { keys: [list.find((s) => s.kind === 'tug')!.items[0]!.key] })
  await pool.query(`update ${SCHEMA}.料號 set 窗口 = '窗口9' where id = 1`)
  const left = await slip()
  expect([left['tug 版本'], left['cleared 窗口'], left['zeros 單價']]).toEqual([undefined, undefined, [['3', '1120']]])
  // 過了兩週就不再提。
  await pool.query(`update tabloom.history set at = at - interval '20 days'`)
  expect(await slip()).toEqual({})
  await pool.query(`update tabloom.history set at = at + interval '20 days'`)
})

test('差一個零、改來改去的判斷', () => {
  expect([zeros('1200', '12000'), zeros('12000', '1200'), zeros('10', '100'), zeros('500', '1200'), zeros(null, '10'), zeros('0', '1000'), zeros('120.5', '1205')]).toEqual([true, true, false, false, false, false, true])
  const say = (...list: [string, string][]) => tug(list.map(([by, after]) => ({ by, after })))
  expect([say(['甲', 'A'], ['乙', 'B'], ['甲', 'A']), say(['甲', 'A'], ['乙', 'B']), say(['甲', 'A'], ['甲', 'B'], ['甲', 'A']), say(['甲', 'A'], ['乙', 'B'], ['甲', 'C'])]).toEqual([true, false, false, false])
})

test('每週整理：上週每張表新增、修改、刪除了什麼，只列能修改也看得到的；看過就記住', async () => {
  const at = `/databases/${db}`, ask = (cookie = owner, more: object = {}) => call<Week>('POST', `${at}/weekly`, { clock: { today: '2026-06-17', timeZone: 'Asia/Taipei' }, ago: 0, ...more }, cookie)
  await call('POST', `${at}/tables`, { name: '通報', fields: [{ name: '事項', kind: 'text' }, { name: '單位', kind: 'text' }, { name: '負責', kind: 'text' }] })
  const rows = `${at}/tables/通報/rows`, change = (body: object, cookie = owner) => call('POST', `${at}/tables/通報/changes`, body, cookie)
  const [a, b, c] = [(await call('POST', rows, { values: { 事項: '漏水', 單位: '總務', 負責: '甲' } })).id, (await call('POST', rows, { values: { 事項: '跳電', 單位: '研發', 負責: '乙' } })).id, (await call('POST', rows, { values: { 事項: '門鎖', 單位: '總務', 負責: '丙' } })).id]
  // 這三筆是更早就有的；其他的改在上週，2026-06-08 到 06-14。
  const move = (when: string) => pool.query(`update tabloom.history set at = $1 where at > now() - interval '1 hour' and table_oid = '${SCHEMA}.通報'::regclass::oid`, [when])
  await move('2026-06-01T00:00:00Z')
  await change({ update: [{ id: a, values: { 負責: '丁' } }] }, editor); await change({ update: [{ id: a, values: { 負責: '戊' } }] })
  await change({ update: [{ id: b, values: { 負責: '己' } }] }); await change({ update: [{ id: b, values: { 負責: '乙' } }] })
  await change({ remove: [c] })
  const added = (await call('POST', rows, { values: { 事項: '燈管', 單位: '研發' } }, editor)).id
  // 臺北的星期一凌晨，在格林威治還是星期日。
  await move('2026-06-07T17:00:00Z')
  await change({ update: [{ id: b, values: { 負責: '這週的' } }] })
  await move('2026-06-14T17:00:00Z')

  const week = await ask()
  expect(week).toMatchObject({ from: '2026-06-08', to: '2026-06-14', seen: false })
  expect(week.tables).toEqual([{ table: '通報', added: 1, names: [{ row: added, name: '燈管' }], changed: 1, removed: 1, people: expect.arrayContaining(['owner@example.com', 'editor@example.com']), fields: [{ field: '負責', rows: 1 }],
    edits: [expect.objectContaining({ row: a, name: '漏水', field: '負責', before: '甲', after: '戊', by: 'owner@example.com' })] }])
  expect((await ask(owner, { ago: 1 })).tables[0]).toMatchObject({ added: 2, changed: 0 })
  expect((await ask(reader)).tables).toEqual([])

  const id = (await call('GET', `${at}/members`)).members.find((m: { email: string }) => m.email === 'editor@example.com').userId
  await call('PUT', `${at}/members/${id}/limits/通報`, { match: 'all', filters: [{ field: '單位', op: 'is', value: '研發' }] })
  // 只看得到一部分的人，不會知道別的被改過或刪除過。
  expect((await ask(editor)).tables).toEqual([expect.objectContaining({ added: 1, changed: 0, removed: 0, edits: [], people: ['editor@example.com'] })])

  expect((await ask(owner, { unseen: true })).tables).toHaveLength(1)
  await call('POST', `${at}/weekly/seen`, { today: '2026-06-17', timeZone: 'Asia/Taipei' })
  expect(await ask(owner, { unseen: true })).toMatchObject({ seen: true, tables: [] })
  expect((await ask()).tables).toHaveLength(1)
  expect(await ask(editor)).toMatchObject({ seen: false })
  expect(await ask(owner, { clock: { today: '2026-06-22', timeZone: 'Asia/Taipei' }, unseen: true })).toMatchObject({ from: '2026-06-15', seen: false, tables: [{ changed: 1 }] })
})

test('左側清單：分組大家一樣，釘選與收合只影響自己，看不到的表與組不列出', async () => {
  const at = `/databases/${db}`, list = (cookie = owner) => call<DatabaseContents>('GET', `${at}/tables`, undefined, cookie)
  for (const name of ['獎金', '範本-客戶', '範本-訂單']) await call('POST', `${at}/tables`, { name, fields: [{ name: '名稱', kind: 'text' }] })
  // 從範本建立的自動收在一起；特地拿出來的不再收回去。
  expect((await list()).groups).toEqual({ '範本-客戶': '範本', '範本-訂單': '範本' })
  await call('PUT', `${at}/groups`, { tables: ['範本-訂單'], group: null })
  await call('PUT', `${at}/groups`, { tables: ['獎金'], group: ' 人事 ' }, editor)
  expect((await list(reader)).groups).toEqual({ '範本-客戶': '範本', 獎金: '人事' })
  // 只能看的人不能改大家的分組，但可以釘選與收合。
  expect((await send('PUT', `${at}/groups`, { tables: ['獎金'], group: '別的' }, reader)).status).toBe(403)
  expect((await send('PUT', `${at}/groups`, { tables: ['獎金'], group: '  ' })).status).toBe(400)
  expect((await send('PUT', `${at}/groups`, { tables: ['沒有'], group: '別的' })).status).toBe(404)
  for (const t of ['設備', '獎金', '設備']) await call('PUT', `${at}/tables/${t}/pin`, { on: true }, reader)
  await call('PUT', `${at}/folded`, { groups: ['人事', '範本', '不存在'] }, reader)
  expect(await list(reader)).toMatchObject({ pinned: ['設備', '獎金'], folded: ['人事', '範本'] })
  expect(await list()).toMatchObject({ pinned: [], folded: [] })
  // 改表名後分組與釘選都還在；「範本-」拿掉就是自己的表了。
  await tabloom.app.inject({ method: 'PATCH', url: encodeURI(`/api${at}/tables/獎金`), payload: { name: '年終' }, headers: { host: 'localhost:3000', cookie: owner } })
  await tabloom.app.inject({ method: 'PATCH', url: encodeURI(`/api${at}/tables/範本-客戶`), payload: { name: '客戶' }, headers: { host: 'localhost:3000', cookie: owner } })
  expect(await list(reader)).toMatchObject({ groups: { 年終: '人事' }, pinned: ['設備', '年終'], folded: ['人事'] })
  // 整張藏起來後，組名、釘選與收合都看不出來。
  const { members } = await call<Members>('GET', `${at}/members`)
  await call('PUT', `${at}/members/${members.find((m) => m.email === 'reader@example.com')!.userId}/limits/年終`, { hidden: true, match: 'all', filters: [] })
  expect(await list(reader)).toMatchObject({ groups: {}, pinned: ['設備'], folded: [] })
  await call('PUT', `${at}/tables/設備/pin`, { on: false }, reader)
  expect((await list(reader)).pinned).toEqual([])
})
