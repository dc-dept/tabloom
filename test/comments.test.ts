import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import type { Commenter, Mention, Row, RowComment } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'

// 一筆資料上的留言：誰看得到、能提到誰，以及編號換成別筆用時不會接錯。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_comments'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)

let app: Awaited<ReturnType<typeof createApp>>['app']
let db: string
const cookie: Record<string, string> = {}, ids: Record<string, string> = {}
/** amy 看得到全部；row 只看得到公開的；col 看不到薪水、內部連絡遮住；out 看不到這張表。 */
const WHO = { boss: null, amy: 'edit', seer: 'view', row: 'edit', col: 'edit', out: 'edit', /* 沒有個別邀請，從群組進來。 */ g1: null, g2: null } as const
type Who = keyof typeof WHO
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
const url = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
const send = async (method: Method, path: string, payload?: object, who: Who = 'boss') => {
  const res = await app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', cookie: cookie[who]! } })
  return { status: res.statusCode, body: res.json() }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, body } = await send(...args)
  expect([status, status === 200 ? '' : body], `${args[0]} ${decodeURIComponent(args[1])}`).toEqual([200, ''])
  return body
}
const on = (row: string, table = '人員') => url('tables', table, 'rows', row, 'comments')
const change = (payload: object, who?: Who, table = '人員') => ok('POST', url('tables', table, 'changes'), payload, who)
const add = (代碼: string, values: object = {}) => ok<Row>('POST', url('tables', '人員', 'rows'), { values: { 代碼, 級: '公開', 薪水: '7777', 連絡: '密電話', ...values } })
const to = (who: Who, fields: string[] = [], mention = true) => ({ user: ids[who]!, mention, fields })
const say = (row: string, text: string, who: Who = 'boss', ...people: ReturnType<typeof to>[]) => ok<RowComment>('POST', on(row), { text, to: people }, who)
const read = async (row: string, who: Who = 'boss') => (await ok<RowComment[]>('GET', on(row), undefined, who)).map((c) => c.text)
const people = async (row: string, who: Who = 'boss') => Object.fromEntries((await ok<Commenter[]>('GET', url('tables', '人員', 'rows', row, 'readers'), undefined, who)).map((p) => [p.email.split('@')[0], p.missing]))
const mentions = (who: Who) => ok<Mention[]>('GET', url('mentions'), undefined, who)
const limit = (who: Who, body: object, table = '人員') => ok('PUT', url('members', ids[who]!, 'limits', table), { match: 'all', filters: [], ...body })

const drop = async () => {
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
  for (const { rolname } of (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(amy|seer|row|col|out|group)_'`)).rows) await dropRole(pool, rolname).catch(() => {})
}
beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  await drop()
  await pool.query(`create schema ${SCHEMA};
    create table ${SCHEMA}."人員" ("代碼" text primary key, "級" text, "薪水" numeric, "連絡" text);
    create table ${SCHEMA}."借用" (id bigint generated always as identity primary key, "誰" text references ${SCHEMA}."人員" on update cascade)`)
  const created = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  // 這些測試不看敏感欄位的建議（test/grades.test.ts 在看），所以先關掉，分享給群組時才不會自動收起來。
  await pool.query(`insert into tabloom.grade_policy (policy) values ('{"topics":[],"words":[]}')`)
  app = created.app
  for (const who of Object.keys(WHO)) cookie[who] = `tabloom_session=${(await created.auth.acceptInvite(await created.auth.invite(`${who}@example.com`, who === 'boss'), 'correct horse battery')).token}`
  db = (await ok('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  for (const [who, access] of Object.entries(WHO)) if (access) await ok('POST', url('members'), { email: `${who}@example.com`, access })
  for (const m of (await ok('GET', url('members'))).members) ids[m.email.split('@')[0]] = m.userId
  await limit('row', { filters: [{ field: '級', op: 'is', value: '公開' }] })
  await limit('col', { columns: { 薪水: 'hide', 連絡: 'mask' } })
  await limit('out', { hidden: true })
}, 60_000)
beforeEach(async () => { await pool.query(`truncate ${SCHEMA}."人員", ${SCHEMA}."借用"; delete from tabloom.comments; delete from tabloom.history; delete from tabloom.trash`) })
afterAll(async () => { await drop(); await app.close(); await pool.end() })

test('看得到那一筆的人都能留言、讀到，內容加密保存；自己的可以刪，管理者都可以', async () => {
  await add('A')
  expect((await send('POST', on('A'), { text: '  ' })).status).toBe(400)
  expect((await send('POST', on('沒有'), { text: '嗨' })).status).toBe(404)
  await say('A', '下週會換人', 'amy')
  await say('A', '收到', 'seer')
  expect(await ok('GET', on('A'), undefined, 'seer')).toMatchObject([{ text: '下週會換人', by: 'amy@example.com', mine: false, mentions: [] }, { text: '收到', by: 'seer@example.com', mine: true }])
  expect(await read('A', 'row')).toEqual(['下週會換人', '收到'])
  const { rows } = await pool.query('select body from tabloom.comments')
  expect(rows.some((r) => r.body.toString('utf8').includes('下週'))).toBe(false)
  const [first, second] = await ok<RowComment[]>('GET', on('A'))
  expect((await send('DELETE', url('comments', first!.id), undefined, 'seer')).status).toBe(404)
  await ok('DELETE', url('comments', second!.id), undefined, 'seer')
  await ok('DELETE', url('comments', first!.id))
  expect(await read('A')).toEqual([])
})

test('看不到那一筆、那張表的人讀不到，也不能被提到', async () => {
  await add('密A', { 級: '機密' })
  await say('密A', '這是機密')
  expect(await people('密A')).toEqual({ amy: [], seer: [], col: ['薪水', '連絡'] })
  for (const who of ['row', 'out'] as const) {
    expect((await send('GET', on('密A'), undefined, who)).status).toBe(404)
    expect((await send('POST', on('密A'), { text: '猜的' }, who)).status).toBe(404)
    expect((await send('GET', url('tables', '人員', 'rows', '密A', 'readers'), undefined, who)).status).toBe(404)
    expect((await send('POST', on('密A'), { text: '@他', to: [to(who, ['薪水', '連絡'])] })).status).toBe(409)
  }
  expect(await read('密A')).toEqual(['這是機密'])
  // 提到之後才看不到的，提醒跟著消失。
  await add('B')
  await say('B', '@row 看一下', 'boss', to('row'))
  expect(await mentions('row')).toMatchObject([{ table: '人員', row: 'B', by: 'boss@example.com' }])
  await change({ update: [{ id: 'B', values: { 級: '機密' } }] })
  expect(await mentions('row')).toEqual([])
})

test('有欄位看不到的人，只讀得到寫的人也看不到那幾欄的，或確認過沒有寫到的', async () => {
  await add('A')
  await say('A', '薪水 7777 太低')
  await say('A', '我看不到薪水', 'col')
  expect(await read('A', 'col')).toEqual(['我看不到薪水'])
  expect(await read('A', 'row')).toEqual(['薪水 7777 太低', '我看不到薪水'])
  // 沒有確認就不送，並說明是哪幾欄；確認少了一欄也一樣。
  for (const fields of [[], ['薪水']]) {
    const { status, body } = await send('POST', on('A'), { text: '@col 請確認', to: [to('col', fields)] })
    expect([status, body.error]).toEqual([409, expect.stringContaining('「連絡」')])
  }
  expect((await pool.query('select count(*)::int as n from tabloom.comments')).rows[0].n).toBe(2)
  await say('A', '@col 請確認', 'boss', to('col', ['薪水', '連絡']))
  expect(await read('A', 'col')).toEqual(['我看不到薪水', '@col 請確認'])
  expect(await mentions('col')).toMatchObject([{ row: 'A' }])
  // 確認過給他看，但不通知。
  await say('A', '補充一下', 'boss', to('col', ['薪水', '連絡'], false))
  expect(await read('A', 'col')).toContain('補充一下')
  expect(await mentions('col')).toHaveLength(1)
  // 看不到的人留言時，不會知道別人看不到什麼；欄位改名後照舊。
  expect(await people('A', 'col')).toEqual({ boss: [], amy: [], seer: [], row: [] })
  await ok('PATCH', url('tables', '人員', 'fields', '薪水'), { name: '月薪' })
  expect(await read('A', 'col')).toEqual(['我看不到薪水', '@col 請確認', '補充一下'])
  await ok('PATCH', url('tables', '人員', 'fields', '月薪'), { name: '薪水' })
  // 後來又多藏了一欄，以前寫的不知道有沒有寫到，所以收起來；自己寫的還在。
  await limit('col', { columns: { 薪水: 'hide', 連絡: 'mask', 級: 'hide' } })
  expect(await read('A', 'col')).toEqual(['我看不到薪水'])
  expect(await mentions('col')).toEqual([])
  await limit('col', { columns: { 薪水: 'hide', 連絡: 'mask' } })
})

test('藏起來的欄位刪除，或用同一個名稱重新建立之後，以前的留言還是讀不到', async () => {
  await add('A')
  await say('A', '獎金 5000', 'amy')
  await ok('POST', url('tables', '人員', 'fields'), { name: '獎金', kind: 'number' })
  await limit('col', { columns: { 薪水: 'hide', 連絡: 'mask', 獎金: 'hide' } })
  await say('A', '獎金 6000', 'amy')
  // 只遮住一部分的人寫的，整欄看不到的人也不能讀。
  await limit('seer', { columns: { 薪水: 'mask' } })
  await say('A', '大概是四位數', 'seer')
  expect(await read('A', 'col')).toEqual([])
  await ok('DELETE', url('tables', '人員', 'fields', '獎金'))
  expect(await read('A', 'col')).toEqual([])
  await limit('col', { columns: { 薪水: 'hide', 連絡: 'mask' } })
  await ok('POST', url('tables', '人員', 'fields'), { name: '獎金', kind: 'number' })
  await limit('col', { columns: {} })
  // 第一則寫的時候還沒有這一欄，其他的欄位他現在都看得到。
  expect(await read('A', 'col')).toEqual(['獎金 5000'])
  await limit('col', { columns: { 連絡: 'mask' } })
  await limit('seer', { columns: {} })
  await ok('DELETE', url('tables', '人員', 'fields', '獎金'))
  expect(await read('A', 'col')).toEqual([])
  expect(await read('A', 'amy')).toHaveLength(3)
  // 藏起來的全部刪掉，限制跟著沒有了，也一樣。
  await ok('POST', url('tables', '人員', 'fields'), { name: '底薪', kind: 'number' })
  await limit('col', { columns: { 底薪: 'hide' } })
  await say('A', '底薪 7777', 'amy')
  await ok('DELETE', url('tables', '人員', 'fields', '底薪'))
  expect(await read('A', 'col')).toEqual(['獎金 5000'])
  expect(await read('A', 'amy')).toHaveLength(4)
  await limit('col', { columns: { 薪水: 'hide', 連絡: 'mask' } })
})

test('連到看不到的資料，也算看不到全部的欄位；換掉連結也讀不到', async () => {
  await add('甲', { 級: '機密' })
  await add('乙')
  const { rows: [r] } = await pool.query(`insert into ${SCHEMA}."借用" ("誰") values ('甲') returning id::text`)
  await ok('POST', on(r.id, '借用'), { text: '甲借走了' })
  expect(await ok('GET', on(r.id, '借用'), undefined, 'amy')).toHaveLength(1)
  const shown = await send('GET', on(r.id, '借用'), undefined, 'row')
  expect([shown.status, JSON.stringify(shown.body)]).toEqual([200, '[]'])
  // 他自己把連結換成看得到的，或管理者清空，留言寫的還是以前那一位。
  for (const [who, 誰] of [['row', '乙'], ['boss', null]] as const) {
    await change({ update: [{ id: r.id, values: { 誰 } }] }, who, '借用')
    expect(await ok('GET', on(r.id, '借用'), undefined, 'row')).toEqual([])
  }
  // 沒有讓他看的那一欄照樣能提到他，要先確認。
  const say = (fields: string[]) => send('POST', on(r.id, '借用'), { text: '@row 請歸還', to: [to('row', fields)] })
  expect((await say([])).status).toBe(409)
  expect((await say(['誰'])).status).toBe(200)
  expect(await mentions('row')).toHaveLength(1)
})

test('連過去的表換了代表名稱的欄位，寫的還是以前那個名稱', async () => {
  await ok('POST', url('tables'), { name: '名單', fields: [{ name: '名稱', kind: 'text' }, { name: '別名', kind: 'text' }, { name: '數', kind: 'number' }] })
  await ok('POST', url('tables'), { name: '物品', fields: [{ name: '品名', kind: 'text' }, { name: '屬', kind: 'link', linkTable: '名單' }] })
  await ok('PUT', url('tables', '物品', 'fields', '屬', 'lookups'), { fields: ['別名'] })
  const { id: who } = await ok<Row>('POST', url('tables', '名單', 'rows'), { values: { 名稱: '密客', 別名: '小客' } })
  const { id } = await ok<Row>('POST', url('tables', '物品', 'rows'), { values: { 品名: '筆電', 屬: who } })
  await limit('col', { columns: { 名稱: 'hide' } }, '名單')
  await ok('POST', on(id!, '物品'), { text: '屬於密客' }, 'amy')
  const seen = async (as: Who) => (await ok('GET', on(id!, '物品'), undefined, as)).length
  expect([await seen('col'), await seen('amy')]).toEqual([0, 1])
  // 改名還是同一欄，看得到全部欄位的人照樣讀得到；row 在別張表有限制。
  await ok('PUT', url('tables', '名單', 'rollups'), { name: '件數', rollup: { table: '物品', link: '屬' } })
  await ok('PUT', url('tables', '名單', 'formulas'), { name: '兩倍', formula: { first: '數', steps: [{ op: '*', number: '2' }] } })
  await ok('POST', on(who!, '名單'), { text: '兩件' }, 'amy')
  const about = async () => (await ok('GET', on(who!, '名單'), undefined, 'row')).length
  expect([await seen('row'), await about()]).toEqual([1, 1])
  await ok('PATCH', url('tables', '名單', 'fields', '別名'), { name: '暱稱' })
  await ok('PATCH', url('tables', '名單', 'fields', '數'), { name: '數量' })
  await ok('PATCH', url('tables', '物品', 'fields', '屬'), { name: '歸屬' })
  await ok('PATCH', url('tables', '物品'), { name: '用品' })
  expect(await about()).toBe(1)
  await ok('PATCH', url('tables', '用品'), { name: '物品' })
  expect(await seen('row')).toBe(1)
  await ok('DELETE', url('tables', '名單', 'fields', '名稱'))
  expect([await seen('col'), await seen('amy')]).toEqual([0, 1])
  // 之後寫的，照新的名稱，他看得到。
  await ok('POST', on(id!, '物品'), { text: '屬於小客' }, 'amy')
  expect(await seen('col')).toBe(1)
})

test('隔好幾層帶過來、統計上來的，最底下那一層看不到全部也算', async () => {
  const make = (name: string, ...fields: object[]) => ok('POST', url('tables'), { name, fields: [{ name: '名稱', kind: 'text' }, ...fields] })
  await make('底', { name: '密碼數', kind: 'number' })
  await make('中', { name: '底', kind: 'link', linkTable: '底' })
  await make('上', { name: '中', kind: 'link', linkTable: '中' })
  await ok('PUT', url('tables', '中', 'fields', '底', 'lookups'), { fields: ['密碼數'] })
  const brought = (await ok('GET', url('tables'))).tables.find((t: any) => t.name === '中').fields.find((f: any) => f.lookup).name
  await ok('PUT', url('tables', '上', 'fields', '中', 'lookups'), { fields: [brought] })
  const row = async (table: string, values: object) => (await ok<Row>('POST', url('tables', table, 'rows'), { values })).id!
  const low = await row('底', { 名稱: '底一', 密碼數: '42' }), mid = await row('中', { 名稱: '中一', 底: low }), top = await row('上', { 名稱: '上一', 中: mid })
  await limit('row', { filters: [{ field: '名稱', op: 'is', value: '別的' }] }, '底')
  await ok('POST', on(top, '上'), { text: '是 42' }, 'seer')
  const seen = async (who: Who) => (await ok('GET', on(top, '上'), undefined, who)).length
  expect([await seen('row'), await seen('amy')]).toEqual([0, 1])
  // 中間的連結清空，還是讀不到。
  await change({ update: [{ id: mid, values: { 底: null } }] }, 'boss', '中')
  expect(await seen('row')).toBe(0)
})

test('提到同事：只有他看到提醒，打開看過就消失', async () => {
  await add('A')
  const said = await say('A', '@amy 幫忙看一下', 'seer', to('amy'))
  expect(said.mentions).toEqual(['amy@example.com'])
  expect(await mentions('amy')).toEqual([expect.objectContaining({ id: said.id, table: '人員', row: 'A', by: 'seer@example.com' })])
  expect(JSON.stringify(await mentions('amy'))).not.toContain('幫忙')
  expect(await mentions('boss')).toEqual([])
  expect(await ok('GET', on('A'), undefined, 'amy')).toMatchObject([{ unseen: true }])
  await ok('POST', url('mentions', 'seen'), { ids: [said.id] }, 'boss')
  expect(await mentions('amy')).toHaveLength(1)
  await ok('POST', url('mentions', 'seen'), { ids: [said.id] }, 'amy')
  expect(await mentions('amy')).toEqual([])
  expect((await send('POST', on('A'), { text: '@我', to: [to('boss')] })).status).toBe(409)
  expect((await send('POST', on('A'), { text: '@兩次', to: [to('amy'), to('amy')] })).status).toBe(400)
})

test('刪除後救回，留言還在；編號給了別筆，以前的留言不會跟過去', async () => {
  await add('A', { 級: '機密' })
  await say('A', '密：以前那一筆', 'boss', to('amy'))
  const { undo } = await change({ remove: ['A'] })
  expect(await mentions('amy')).toEqual([])
  await change(undo)
  expect(await read('A')).toEqual(['密：以前那一筆'])
  const again = await change({ remove: ['A'] })
  await add('A')
  expect(await read('A', 'row')).toEqual([])
  await say('A', '新的這一筆')
  // 新的也刪掉，再救回以前那一筆，只接回它自己的。
  await change({ remove: ['A'] })
  await change(again.undo)
  expect(await read('A')).toEqual(['密：以前那一筆'])
  expect(await mentions('amy')).toHaveLength(1)
})

test('改了編號，留言跟著走；空出來的編號再用也不會接到', async () => {
  for (const id of ['A', 'B']) { await add(id); await say(id, `原本的 ${id}`) }
  await change({ update: [{ id: 'A', values: { 代碼: 'C' } }] })
  expect([await read('C'), (await send('GET', on('A'))).status]).toEqual([['原本的 A'], 404])
  await add('A')
  expect(await read('A')).toEqual([])
  await change({ remove: ['B'] })
  await change({ update: [{ id: 'C', values: { 代碼: 'B' } }] })
  expect(await read('B')).toEqual(['原本的 A'])
  // 直接在資料庫刪掉的 tabloom 不知道，匯入同一個編號時也不能接上。
  await pool.query(`delete from ${SCHEMA}."人員" where "代碼" = 'B'`)
  await ok('POST', url('tables', '人員', 'import'), { fields: ['代碼', '級'], rows: [['B', '公開']], check: false, file: '一.xlsx', timeZone: 'Asia/Taipei' })
  expect(await read('B')).toEqual([])
})

test('沒有刪成的，留言還在', async () => {
  await add('A')
  await say('A', '還在')
  await pool.query(`create table ${SCHEMA}."鎖" (a text references ${SCHEMA}."人員" deferrable initially deferred); insert into ${SCHEMA}."鎖" values ('A')`)
  try {
    expect((await send('POST', url('tables', '人員', 'changes'), { remove: ['A'] })).status).toBeGreaterThanOrEqual(400)
    expect(await read('A')).toEqual(['還在'])
  } finally { await pool.query(`drop table ${SCHEMA}."鎖"`) }
})

test('透過群組使用的同事也能被提到，看不到的欄位照群組的設定；移出群組就提不到', async () => {
  const joined: Record<string, string> = {}
  const { id: group } = await ok('POST', '/api/groups', { name: '業務部' })
  await ok('POST', `/api/groups/${group}/people`, { emails: ['g1@example.com', 'g2@example.com'] })
  await ok('POST', url('groups'), { group, access: 'view' })
  const { rows } = await pool.query(`select s.id::text as share, u.id::text as user, u.email from tabloom.shares s, tabloom.users u where s.group_id = $1 and u.email ~ '^g[12]@'`, [group])
  for (const r of rows) joined[r.email.split('@')[0]] = r.user
  Object.assign(ids, joined)
  await add('A')
  expect(await people('A')).toMatchObject({ g1: [], g2: [] })
  await ok('PUT', url('members', `group:${rows[0].share}`, 'limits', '人員'), { match: 'all', filters: [{ field: '級', op: 'is', value: '公開' }], columns: { 薪水: 'hide' } })
  await add('B', { 級: '機密' })
  expect(await people('A')).toMatchObject({ g1: ['薪水'], g2: ['薪水'] })
  expect(Object.keys(await people('B'))).not.toContain('g1')
  await say('A', '密薪水 7777')
  expect(await read('A', 'g1')).toEqual([])
  await say('A', '請看電話', 'boss', to('g1', ['薪水']))
  expect(await read('A', 'g1')).toEqual(['請看電話'])
  expect(await read('A', 'g2')).toEqual([])
  expect(await mentions('g1')).toHaveLength(1)
  await ok('DELETE', `/api/groups/${group}/people/${joined.g1}`)
  const left = await people('A')
  expect(left).toHaveProperty('g2')
  expect(left).not.toHaveProperty('g1')
  // 期限到了的同事也提不到。
  await pool.query(`update tabloom.members set until = now() - interval '1 minute' where user_id = $1`, [ids.amy])
  expect(await people('A')).not.toHaveProperty('amy')
  await pool.query('update tabloom.members set until = null where user_id = $1', [ids.amy])
})

test('停用之後讀得到留言，但不能再加、再刪', async () => {
  await add('A')
  const { id } = await say('A', '停用前')
  const state = (state: string) => pool.query('update tabloom.databases set state = $1 where id = $2', [state, db])
  await state('readonly')
  try {
    expect(await read('A')).toEqual(['停用前'])
    expect((await send('POST', on('A'), { text: '停用後' })).status).toBe(409)
    expect((await send('DELETE', url('comments', id))).status).toBe(409)
  } finally { await state('active') }
})

test('改自己的留言：要重新確認誰看得到，看過的不再提醒，新提到的才提醒', async () => {
  const row = (await add('改留言')).id!
  const c = await say(row, '@amy 請看', 'boss', to('amy'))
  await ok('POST', url('mentions', 'seen'), { ids: [c.id] }, 'amy')
  // 改的內容寫到他看不到的欄位時，和新的留言一樣要先確認。
  expect((await send('PATCH', url('comments', c.id), { text: '@col 薪水', to: [to('col')] })).status).toBe(409)
  const edited = await ok<RowComment>('PATCH', url('comments', c.id), { text: '@amy @seer 請再看', to: [to('amy'), to('seer')] })
  expect(edited).toMatchObject({ id: c.id, at: c.at, text: '@amy @seer 請再看', edited: true, mentions: ['amy@example.com', 'seer@example.com'] })
  expect((await ok<RowComment[]>('GET', on(row), undefined, 'amy'))[0]).toMatchObject({ text: '@amy @seer 請再看', edited: true })
  expect((await mentions('amy')).some((m) => m.id === c.id)).toBe(false)
  expect((await mentions('seer')).some((m) => m.id === c.id)).toBe(true)
  // 不再提到的人，提醒也收回；以前確認過的不算數。
  await ok('PATCH', url('comments', c.id), { text: '沒事了' })
  expect((await mentions('seer')).some((m) => m.id === c.id)).toBe(false)
  // 別人不能改，管理者也只能刪。
  const hers = await say(row, '我寫的', 'amy')
  expect((await send('PATCH', url('comments', hers.id), { text: 'x' })).status).toBe(404)
  expect((await send('PATCH', url('comments', c.id), { text: 'x' }, 'amy')).status).toBe(404)
  expect((await send('PATCH', url('comments', c.id), { text: ' ' })).status).toBeGreaterThanOrEqual(400)
})
