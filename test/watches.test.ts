import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'
import type { Change, Database, WatchList, WatchNews } from '../shared/types.ts'
import { fakeMail } from '../ux/smtp.ts'

// 訂閱一張表或某一筆，別人改了就通知。測試會清空這個資料庫裡的 tabloom 與 tabloom_test schema。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_test'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
let made: Awaited<ReturnType<typeof createApp>>, plain: typeof made
let mail: Awaited<ReturnType<typeof fakeMail>>
let owner: string, amy: string, bob: string, db: string
let rows: Record<string, string>
const ids: Record<string, string> = {}

const signUp = async (email: string) => `tabloom_session=${(await made.auth.acceptInvite(await made.auth.invite(email, email.startsWith('owner')), 'correct horse battery')).token}`
async function send(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, payload?: object, cookie = owner, on = made) {
  const res = await on.app.inject({ method, url: `/api/databases${path}`, payload, headers: { host: 'localhost:3000', cookie } })
  return { status: res.statusCode, body: res.json() }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, body } = await send(...args)
  expect(status, JSON.stringify(body)).toBe(200)
  return body
}
const at = (...parts: string[]) => `/${[db, ...parts].map(encodeURIComponent).join('/')}`
const change = (c: Change, who = owner) => ok('POST', at('tables', '設備', 'changes'), c, who)
const set = (name: string, values: Record<string, string | null>, who = owner) => change({ update: [{ id: rows[name]!, values }] }, who)
const watch = (row: string | null, who = amy, more = {}) => ok('PUT', at('watches'), { table: '設備', row, timeZone: 'Asia/Taipei', ...more }, who)
const list = (who = amy) => ok<WatchList>('GET', at('watches'), undefined, who)
/** 剛改的先等一下才算，測試裡直接把時間往前推。 */
const settle = (by = '1 minute') => pool.query(`update tabloom.history set at = at - $1::interval`, [by]).then(() => pool.query(`update tabloom.watches set seen_at = seen_at - $1::interval, mailed_at = mailed_at - $1::interval`, [by]))
const news = async (who = amy) => { await settle(); return ok<WatchNews[]>('GET', at('watched'), undefined, who) }
const texts = (n: WatchNews) => n.news.edits.map((e) => `${e.name} ${e.field} ${e.before}→${e.after}`)

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  mail = await fakeMail()
  const base = { pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' }
  made = await createApp({ ...base, mail: mail.options })
  plain = await createApp(base)
  owner = await signUp('owner@example.com')
  db = (await ok<Database>('POST', '', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  await ok('POST', at('tables'), { name: '設備', fields: [{ name: '品名', kind: 'text' }, { name: '狀態', kind: 'text' }, { name: '部門', kind: 'text' }, { name: '價格', kind: 'number' }] })
  amy = await signUp('amy@example.com')
  bob = await signUp('bob@example.com')
  await ok('POST', at('members'), { email: 'amy@example.com', access: 'view' })
  await ok('POST', at('members'), { email: 'bob@example.com', access: 'edit' })
  for (const r of (await pool.query('select id::text, email from tabloom.users')).rows) ids[r.email.split('@')[0]] = r.id
  // bob 只看得到業務部的，也看不到價格。
  await ok('PUT', at('members', ids.bob!, 'limits', '設備'), { match: 'all', filters: [{ field: '部門', op: 'is', value: '業務' }], columns: { 價格: 'hide' } })
}, 60_000)
beforeEach(async () => {
  mail.mails.length = 0; mail.refused.clear()
  await pool.query(`delete from tabloom.watches; delete from tabloom.prefs; delete from tabloom.checks; delete from tabloom.history; delete from tabloom.trash; delete from ${SCHEMA}."設備"`)
  rows = {}
  for (const [品名, 部門] of [['筆電', '業務'], ['投影機', '業務'], ['伺服器', '資訊']]) rows[品名!] = (await ok('POST', at('tables', '設備', 'rows'), { values: { 品名, 部門, 狀態: '在庫', 價格: '100' } })).id
  await settle()
})
afterAll(async () => {
  const { rows: roles } = await pool.query<{ username: string }>('select username from tabloom.members where access is not null')
  await made.app.close(); await plain.app.close()
  for (const r of roles) await dropRole(pool, r.username)
  await pool.end(); await mail.close()
})

test('貼告示：訂閱整張表的人收得到，只改日期不再說，拿掉或自己貼的不算，也會寄信', async () => {
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
  const post = (text: string, until = day(3)) => ok('PUT', at('tables', '設備', 'sign'), { text, until, clock: { today: day(0), timeZone: 'UTC' } })
  const earlier = () => pool.query(`update tabloom.signs set at = at - interval '1 minute'`)
  const told = async (who = amy) => { await earlier(); return (await news(who)).map((n) => [n.row, n.sign?.text, n.news.changed]) }
  await watch(null); await watch(null, bob); await watch(null, owner); await watch(rows.筆電!, bob)
  await post('盤點中，數量先別引用')
  expect(await told()).toEqual([[null, '盤點中，數量先別引用', 0]])
  // 只看得到一部分的人也要知道；貼的人自己不用。
  expect(await told(bob)).toEqual([[null, '盤點中，數量先別引用', 0]])
  expect(await told(owner)).toEqual([])
  const [item] = await news()
  await ok('POST', at('watched', 'seen'), { items: [{ id: item!.id, at: item!.at }] }, amy)
  await post('盤點中，數量先別引用', day(5))
  expect((await ok<WatchNews[]>('GET', at('watched'), undefined, amy))).toEqual([])
  await pool.query('delete from tabloom.history')
  await post('數字還沒定案')
  await set('筆電', { 狀態: '借出' })
  await watch(null, amy, { mail: 'soon' })
  await pool.query(`update tabloom.signs set at = now() - interval '20 minutes'; update tabloom.watches set seen_at = now() - interval '30 minutes', mailed_at = now() - interval '30 minutes'`)
  await settle('5 seconds')
  await made.watches.tick()
  expect(mail.mails).toHaveLength(1)
  const letter = Buffer.from(/base64\s+([A-Za-z0-9+/=\s]+?)\s--/.exec(mail.mails[0]!.data)![1]!, 'base64').toString()
  expect(letter).toContain('貼了告示：數字還沒定案')
  expect(await told()).toEqual([[null, '數字還沒定案', 1]])
  await ok('DELETE', at('tables', '設備', 'sign'))
  expect((await news()).map((n) => [n.sign, n.news.changed])).toEqual([[undefined, 1]])
})

test('改欄位也通知：改名、換類型、新增、刪除合成一則；看不到那一欄的人不知道它的名稱', async () => {
  const field = (...p: string[]) => at('tables', '設備', 'fields', ...p)
  const told = async (who = amy) => (await news(who)).map((n) => (n.columns ?? []).map((c) => [c.how, c.was, c.name, c.kinds, c.by.join()]))
  await watch(null); await watch(null, bob); await watch(null, owner); await watch(rows.筆電!, amy)
  await ok('PATCH', field('部門'), { name: '單位' })
  expect(await told()).toEqual([[['changed', '部門', '單位', undefined, 'owner@example.com']]])
  expect(await told(bob)).toEqual([[['changed', '部門', '單位', undefined, 'owner@example.com']]])
  expect(await told(owner)).toEqual([])
  // bob 看不到價格：改名、換類型、刪除都像沒有發生，連有人改過都不知道。新增的欄位他也還看不到。
  const [item] = await news(bob)
  await ok('POST', at('watched', 'seen'), { items: [{ id: item!.id, at: item!.at }] }, bob)
  await ok('PATCH', field('價格'), { name: '機密成本' })
  await ok('POST', field(), { name: '備註', kind: 'text' })
  await ok('PATCH', field('備註'), { kind: 'number' })
  await ok('PATCH', field('備註'), { name: '數量' })
  expect(await told()).toEqual([[['changed', '部門', '單位', undefined, 'owner@example.com'], ['changed', '價格', '機密成本', undefined, 'owner@example.com'], ['added', '數量', '數量', undefined, 'owner@example.com']]])
  expect(await news(bob)).toEqual([])
  await ok('DELETE', field('機密成本'))
  await ok('DELETE', field('數量'))
  expect(await told()).toEqual([[['changed', '部門', '單位', undefined, 'owner@example.com'], ['deleted', '價格', '價格', undefined, 'owner@example.com']]])
  expect(await news(bob)).toEqual([])
  // 限制因為刪除而消失之後，也不能回頭看到以前的名稱。
  await ok('PUT', at('members', ids.bob!, 'limits', '設備'), { match: 'all', filters: [] })
  expect(JSON.stringify(await news(bob))).not.toMatch(/價格|機密成本/)

  // 換類型和修改資料合在同一則，也寄得出去；改回來就像沒有發生。
  await ok('PATCH', field('單位'), { name: '部門' })
  await ok('POST', field(), { name: '價格', kind: 'text' })
  await pool.query('delete from tabloom.history')
  await pool.query('update tabloom.watches set seen_at = now(), mailed_at = now()')
  await ok('PATCH', field('價格'), { kind: 'number' })
  await set('筆電', { 狀態: '借出' })
  const [both] = await news()
  expect(both).toMatchObject({ news: { changed: 1 }, columns: [{ how: 'changed', name: '價格', kinds: ['text', 'number'] }] })
  await ok('PUT', at('watches'), { table: '設備', row: null, timeZone: 'Asia/Taipei', mail: 'soon' }, amy)
  await pool.query(`update tabloom.watches set mailed_at = now() - interval '1 hour', seen_at = now() - interval '1 hour'; update tabloom.history set at = now() - interval '20 minutes'`)
  await made.watches.tick()
  const letter = Buffer.from(/base64\s+([A-Za-z0-9+/=\s]+?)\s--/.exec(mail.mails.at(-1)!.data)![1]!, 'base64').toString()
  expect(letter).toContain('owner把欄位「價格」從單行文字換成數字')
  // 一般的修改紀錄不受影響。
  expect((await pool.query(`select from tabloom.history where table_oid <> 0 and action = 'columns'`)).rowCount).toBe(0)
  await ok('PUT', at('members', ids.bob!, 'limits', '設備'), { match: 'all', filters: [{ field: '部門', op: 'is', value: '業務' }], columns: { 價格: 'hide' } })
})

test('訂閱整張表：改很多次合成一則，自己改的不算，看過就沒有', async () => {
  await watch(null)
  expect(await news()).toEqual([])
  await set('筆電', { 狀態: '借出' }); await set('筆電', { 狀態: '維修' }); await set('投影機', { 價格: '200' })
  await ok('POST', at('tables', '設備', 'rows'), { values: { 品名: '螢幕' } })
  await change({ remove: [rows.伺服器!] })
  const [one, ...more] = await news()
  expect(more).toEqual([])
  expect(one).toMatchObject({ table: '設備', row: null, news: { added: 1, changed: 2, removed: 1, people: ['owner@example.com'], names: [{ name: '螢幕' }] } })
  expect(texts(one!).toSorted()).toEqual(['投影機 價格 100→200', '筆電 狀態 在庫→維修'])
  // 看的時候又有人改，下次還要通知。
  await set('筆電', { 狀態: '遺失' })
  await ok('POST', at('watched', 'seen'), { items: [{ id: one!.id, at: one!.at }] }, amy)
  expect(texts((await news())[0]!)).toEqual(['筆電 狀態 維修→遺失'])
  // 管理者自己訂閱，自己改的不通知。
  await watch(null, owner)
  await set('筆電', { 狀態: '在庫' })
  expect(await news(owner)).toEqual([])
  await set('筆電', { 狀態: '借出' }, bob)
  expect((await news(owner)).map(texts)).toEqual([['筆電 狀態 在庫→借出']])
})

test('改了又改回原樣不通知；取消之後也不通知', async () => {
  await watch(null)
  await set('筆電', { 狀態: '借出' }); await set('筆電', { 狀態: '在庫' })
  expect(await news()).toEqual([])
  await set('筆電', { 狀態: '借出' })
  await ok('DELETE', at('watches', (await list()).watches[0]!.id), undefined, amy)
  expect(await news()).toEqual([])
  expect((await list()).watches).toEqual([])
})

test('只通知看得到的列和欄：看不到的修改就像沒有發生', async () => {
  await watch(null, bob); await watch(null, amy)
  await set('筆電', { 價格: '999' }); await set('伺服器', { 狀態: '停機' }); await change({ remove: [rows.投影機!] })
  expect(await news(bob)).toEqual([])
  expect((await news(amy))[0]!.news).toMatchObject({ changed: 2, removed: 1 })
  await set('筆電', { 狀態: '借出', 價格: '1000' })
  const [one] = await news(bob)
  expect(texts(one!)).toEqual(['筆電 狀態 在庫→借出'])
  expect(JSON.stringify(one)).not.toMatch(/價格|1000|伺服器/)
  // 看不到的那一筆也不能訂閱，回答和不存在的一樣。
  const hidden = await send('PUT', at('watches'), { table: '設備', row: rows.伺服器!, timeZone: 'Asia/Taipei' }, bob), none = await send('PUT', at('watches'), { table: '設備', row: '999999', timeZone: 'Asia/Taipei' }, bob)
  expect(hidden).toEqual(none)
  expect(hidden.status).toBe(404)
})

test('訂閱之後才收回權限：那一筆不再通知，清單上也看不到名稱', async () => {
  await watch(rows.投影機!, bob)
  await set('投影機', { 部門: '資訊', 狀態: '機密' })
  expect(await news(bob)).toEqual([])
  expect((await list(bob)).watches).toMatchObject([{ row: rows.投影機, label: null }])
  expect(JSON.stringify(await list(bob))).not.toContain('投影機')
})

test('只訂閱一筆：別筆改了不通知；訂了整張表就不再另外通知一次', async () => {
  await watch(rows.筆電!); await watch(rows.筆電!)
  expect((await list()).watches).toMatchObject([{ table: '設備', row: rows.筆電, label: '筆電', mail: 'no' }])
  await set('投影機', { 狀態: '借出' })
  expect(await news()).toEqual([])
  await set('筆電', { 狀態: '借出' })
  expect(await news()).toMatchObject([{ row: rows.筆電, label: '筆電', news: { changed: 1 } }])
  await watch(null)
  await set('筆電', { 狀態: '維修' })
  expect((await news()).map((n) => n.row)).toEqual([null])
  // 取消整張表之後，已經說過的不再由那一筆說一次。
  await ok('DELETE', at('watches', (await list()).watches.find((w) => w.row === null)!.id), undefined, amy)
  expect(await news()).toEqual([])
})

test('訂閱的那一筆刪除時通知一次，救回來接著通知；編號給別筆用時不會接過去', async () => {
  await watch(rows.筆電!)
  const { undo } = await change({ remove: [rows.筆電!] })
  const [gone] = await news()
  expect(gone).toMatchObject({ row: rows.筆電, label: null, news: { removed: 1, edits: [] } })
  await ok('POST', at('watched', 'seen'), { items: [{ id: gone!.id, at: gone!.at }] }, amy)
  expect(await news()).toEqual([])
  const { rows: [deleted] } = await pool.query('select gone from tabloom.watches')
  expect(deleted.gone).not.toBeNull()
  await change({ restore: undo.restore })
  expect((await list()).watches).toMatchObject([{ label: '筆電' }])
  await set('筆電', { 狀態: '借出' })
  expect((await news()).map(texts)).toEqual([['筆電 狀態 在庫→借出']])

  await change({ remove: [rows.筆電!] })
  await pool.query(`alter table ${SCHEMA}."設備" alter id restart with ${rows.筆電}`)
  expect((await ok('POST', at('tables', '設備', 'rows'), { values: { 品名: '別的東西' } })).id).toBe(rows.筆電)
  await pool.query(`select setval(pg_get_serial_sequence('${SCHEMA}."設備"', 'id'), (select max(id) from ${SCHEMA}."設備"))`)
  await set('筆電', { 狀態: '借出' })
  const reused = await news()
  expect(reused).toMatchObject([{ label: null, news: { removed: 1, edits: [] } }])
  expect(JSON.stringify([reused, await list()])).not.toContain('別的東西')
})

test('表格改名之後照樣通知', async () => {
  await watch(null)
  await ok('PATCH', at('tables', '設備'), { name: '資產' })
  try {
    await ok('POST', at('tables', '資產', 'changes'), { update: [{ id: rows.筆電, values: { 狀態: '借出' } }] })
    expect(await news()).toMatchObject([{ table: '資產', news: { changed: 1 } }])
  } finally { await ok('PATCH', at('tables', '資產'), { name: '設備' }) }
})

test('不能替別人取消或標成看過', async () => {
  await watch(null)
  await set('筆電', { 狀態: '借出' })
  const [one] = await news()
  expect((await send('DELETE', at('watches', one!.id), undefined, bob)).status).toBe(404)
  await ok('POST', at('watched', 'seen'), { items: [{ id: one!.id, at: one!.at }] }, bob)
  expect(await news()).toHaveLength(1)
})

const minutes = (n: number) => new Date(Date.now() + n * 60_000)
const tick = (when: Date) => made.watches.tick(when, [0])
const letters = () => mail.mails.map((m) => ({ to: m.to, text: mail.textOf(m.data) }))

test('寄信：等一下再寄、合成一封、一小時最多一封，不寫內容，也不含看不到的', async () => {
  await watch(null, bob, { mail: 'soon' }); await watch(rows.筆電!, amy, { mail: 'soon' })
  await set('筆電', { 狀態: '機密狀態', 價格: '4321' }); await set('伺服器', { 狀態: '停機' })
  await tick(minutes(5))
  expect(mail.mails).toEqual([])
  await tick(minutes(11))
  expect(letters().map((l) => l.to).toSorted()).toEqual(['amy@example.com', 'bob@example.com'])
  const toBob = letters().find((l) => l.to.startsWith('bob'))!.text, toAmy = letters().find((l) => l.to.startsWith('amy'))!.text
  expect(toBob).toContain('・修改：筆電（狀態）')
  expect(toBob).not.toMatch(/價格|伺服器|機密狀態|4321/)
  expect(toAmy).toContain('改了「狀態」「價格」')
  expect(toAmy).not.toMatch(/機密狀態|4321/)
  await tick(minutes(12))
  expect(mail.mails).toHaveLength(2)
  // 真的隔了一段時間之後又改：一小時內不再寄，滿一小時才寄下一封。
  await pool.query(`update tabloom.watches set mailed_at = now() - interval '1 second', sent_at = now()`)
  await set('筆電', { 狀態: '借出' })
  await tick(minutes(30))
  expect(mail.mails).toHaveLength(2)
  await tick(minutes(61))
  expect(mail.mails).toHaveLength(4)
})

test('寄信：都是看不到的修改時不寄；在 tabloom 看過的不寄；沒有寄成的之後再試', async () => {
  await watch(null, bob, { mail: 'soon' })
  await set('伺服器', { 狀態: '停機' }); await set('筆電', { 價格: '1' })
  await tick(minutes(11))
  expect(mail.mails).toEqual([])
  expect((await pool.query('select sent_at from tabloom.watches')).rows).toEqual([{ sent_at: null }])
  await pool.query(`update tabloom.watches set mailed_at = now() - interval '1 second'`)
  await set('筆電', { 狀態: '借出' })
  mail.refused.add('bob@example.com')
  await tick(minutes(11))
  mail.refused.clear()
  await tick(minutes(12))
  expect(mail.mails).toEqual([])
  await tick(minutes(72))
  expect(mail.mails).toHaveLength(1)
  await pool.query(`update tabloom.watches set mailed_at = now() - interval '1 second', sent_at = null, seen_at = now() - interval '1 second'`)
  await set('筆電', { 狀態: '維修' })
  const [one] = await news(bob)
  await ok('POST', at('watched', 'seen'), { items: [{ id: one!.id, at: one!.at }] }, bob)
  await tick(minutes(11))
  expect(mail.mails).toHaveLength(1)
})

test('每天早上一封：當天改的隔天早上 8 點才寄', async () => {
  await watch(null, amy, { mail: 'day' })
  await set('筆電', { 狀態: '借出' })
  // 台北 2030-01-10 10:00 改的。
  await pool.query(`update tabloom.history set at = '2030-01-10T02:00:00Z'`)
  await pool.query(`update tabloom.watches set seen_at = '2030-01-09T00:00:00Z', mailed_at = '2030-01-09T00:00:00Z'`)
  await tick(new Date('2030-01-10T12:00:00Z')); await tick(new Date('2030-01-10T23:59:00Z'))
  expect(mail.mails).toEqual([])
  await tick(new Date('2030-01-11T00:01:00Z')); await tick(new Date('2030-01-11T00:02:00Z'))
  expect(mail.mails).toHaveLength(1)
})

test('停用的帳號、離開的人不寄；沒有郵件伺服器時不能選寄信', async () => {
  await watch(null, amy, { mail: 'soon' })
  await set('筆電', { 狀態: '借出' })
  await pool.query('update tabloom.users set active = false where id = $1', [ids.amy])
  await tick(minutes(11))
  expect(mail.mails).toEqual([])
  await pool.query('update tabloom.users set active = true where id = $1', [ids.amy])
  expect((await list()).mail).toBe(true)
  expect(await ok('GET', at('watches'), undefined, amy, plain)).toMatchObject({ mail: false })
  expect((await send('PUT', at('watches'), { table: '設備', row: null, mail: 'soon', timeZone: 'Asia/Taipei' }, bob, plain)).status).toBe(409)
  await ok('PATCH', at('members', ids.amy!), { access: 'view' })
  await pool.query('delete from tabloom.members where user_id = $1 and database_id = $2', [ids.amy, db]).then(() => made.watches.purge())
  expect((await pool.query('select from tabloom.watches where user_id = $1', [ids.amy])).rowCount).toBe(0)
})

const drop = async (who = owner) => ok('DELETE', at('watches', (await list(who)).watches.find((w) => w.row === null)!.id), undefined, who)
test('負責人不用訂閱就會通知：改很多次合成一則，自己改的不算，預設不寄信', async () => {
  await set('筆電', { 狀態: '維修' })
  expect((await list(owner)).watches).toEqual([])
  await set('筆電', { 狀態: '借出' }, bob); await set('投影機', { 狀態: '借出' }, bob); await set('投影機', { 狀態: '維修' }, bob)
  expect((await list(owner)).watches).toMatchObject([{ table: '設備', row: null, mail: 'no' }])
  expect(await news(owner)).toMatchObject([{ table: '設備', row: null, news: { changed: 2, people: ['bob@example.com'] } }])
  // 已經在這裡說了，就不再列在「別人改了什麼」。
  expect((await ok('GET', at('news'))).tables).toEqual([])
  await tick(minutes(11))
  expect(mail.mails).toEqual([])
})

test('負責人關掉之後，別人再改也不通知；自己再打開才恢復', async () => {
  await set('筆電', { 狀態: '借出' }, bob)
  await drop()
  await set('筆電', { 狀態: '維修' }, bob)
  expect(await news(owner)).toEqual([])
  expect((await list(owner)).watches).toEqual([])
  await watch(null, owner)
  await set('筆電', { 狀態: '在庫' }, bob)
  expect(await news(owner)).toHaveLength(1)
})

test('換人負責之後改成通知新的那一位；原本那位自己訂的留著', async () => {
  await ok('PUT', at('members', ids.bob!, 'limits', '設備'), { match: 'all', filters: [], columns: {} })
  await set('筆電', { 狀態: '借出' }, bob)
  await pool.query(`insert into tabloom.checks (database_id, table_name, user_id, every) values ($1, '設備', $2, 90) on conflict (database_id, table_name) do update set user_id = excluded.user_id`, [db, ids.bob])
  const who = async () => (await pool.query(`select u.email from tabloom.watches w join tabloom.users u on u.id = w.user_id order by 1`)).rows.map((r) => r.email.split('@')[0])
  await set('投影機', { 狀態: '借出' })
  expect(await who()).toEqual(['bob'])
  await watch(null, owner)
  await set('投影機', { 狀態: '在庫' })
  expect(await who()).toEqual(['bob', 'owner'])
})

test('等同意的修改：寄信給可以同意的人，合成一封，不寫內容；沒處理的三天後再提醒一次', async () => {
  const remind = (when: Date) => made.remindAsked(when, [0])
  await ok('PUT', at('tables', '設備', 'gate'), { fields: 'all', add: true, del: true, only: null, people: [] })
  await remind(minutes(0))
  await set('筆電', { 狀態: '機密狀態' }, bob); await set('投影機', { 狀態: '借出' }, bob)
  await remind(minutes(5))
  expect(mail.mails).toEqual([])
  mail.refused.add('owner@example.com')
  await remind(minutes(11))
  mail.refused.clear()
  await remind(minutes(30))
  expect(mail.mails).toEqual([])
  await remind(minutes(72)); await remind(minutes(73)); await remind(minutes(200))
  expect(letters().map((l) => l.to)).toEqual(['owner@example.com'])
  expect(letters()[0]!.text).toMatch(/bob 送出 2 件/)
  expect(letters()[0]!.text).toContain('?todo=1')
  expect(letters()[0]!.text).not.toMatch(/機密狀態|筆電/)
  await remind(minutes(72 + 3 * 24 * 60))
  expect(mail.mails).toHaveLength(2)
  // 代理人也會收到。
  await signUp('cat@example.com')
  await ok('POST', at('members'), { email: 'cat@example.com', access: 'edit' })
  const { rows: [cat] } = await pool.query(`select id::text from tabloom.users where email = 'cat@example.com'`)
  await ok('PUT', at('tables', '設備', 'gate'), { fields: 'all', add: true, del: true, only: null, people: [cat.id] })
  await remind(minutes(74 + 3 * 24 * 60))
  expect(letters().slice(2).map((l) => l.to)).toEqual(['cat@example.com'])
  await ok('DELETE', at('members', cat.id))
  // 處理掉就不再提醒。
  await pool.query('delete from tabloom.proposals')
  await remind(minutes(30 * 24 * 60))
  expect(mail.mails).toHaveLength(3)
  await ok('PUT', at('tables', '設備', 'gate'), { fields: [], add: false, del: false, only: null, people: [] })
})

test('不是改資料的事也走同一條通知：回報寄到了誰，離開的、寄不出去的不算', async () => {
  const say = { title: '算法要換新', lines: [], more: '', link: { text: '去看', url: 'http://localhost:3000/#1' } }
  mail.refused.add('bob@example.com')
  expect(await made.tellPeople(db, [ids['owner']!, ids['bob']!, '999999'], say, [0])).toEqual([ids['owner']])
  expect(letters().map((l) => l.to)).toEqual(['owner@example.com'])
  expect(await plain.tellPeople(db, [ids['owner']!], say, [0])).toEqual([])
})
