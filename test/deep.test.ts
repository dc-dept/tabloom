import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { seesAll, type Attachment, type ChangeResult, type DeletedRow, type HistoryEntry, type Table } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { dropRole } from '../server/access/roles.ts'
import { createPool } from '../server/db.ts'

// 刪的人看不到的、資料庫連帶刪掉的，也要救得回來；而且不能讓他知道看不到的是什麼。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_deep', OUTSIDE = 'tabloom_deep_outside', BOSS = 'tabloom_deep_boss'
const { hostname, port, pathname } = new URL(TEST_URL)

let app: Awaited<ReturnType<typeof createApp>>['app']
let db: string
const cookie: Record<string, string> = {}, person: Record<string, string> = {}
type Who = 'boss' | 'part'
const url = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
const send = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, payload?: object, who: Who = 'boss') => {
  const res = await app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', cookie: cookie[who]! } })
  return { status: res.statusCode, body: res.json() }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const res = await send(...args)
  expect([res.status, res.status === 200 ? '' : res.body], `${args[0]} ${decodeURIComponent(args[1])}`).toEqual([200, ''])
  return res.body
}
const change = (table: string, payload: object, who?: Who) => ok<ChangeResult>('POST', url('tables', table, 'changes'), payload, who)
const look = (table: string, ids: string[], who?: Who) => ok<Attachment>('POST', url('tables', table, 'attached', 'read'), { ids }, who)
const trash = (table: string, who?: Who) => ok<DeletedRow[]>('GET', url('tables', table, 'trash'), undefined, who)
const meta = async (table: string, who?: Who) => (await ok<{ tables: Table[] }>('GET', url('tables'), undefined, who)).tables.find((t) => t.name === table)!
const limit = (table: string, config: object) => ok('PUT', url('members', person['part']!, 'limits', table), config)
/** 直接從資料庫讀，和任何人的權限無關。 */
const sql = async (text: string) => (await pool.query({ text: text.replaceAll('@', `${SCHEMA}.`), rowMode: 'array' })).rows.map((r) => r.join(':'))

const drop = async () => {
  await pool.query(`drop schema if exists ${SCHEMA} cascade; drop schema if exists ${OUTSIDE} cascade`)
  for (const { rolname } of (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_part_'`)).rows) await dropRole(pool, rolname).catch(() => {})
  if ((await pool.query('select from pg_roles where rolname = $1', [BOSS])).rowCount) await pool.query(`drop owned by ${BOSS} cascade; drop role ${BOSS}`)
}
beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  await drop()
  // 管理者不是超級使用者，才看得出換帳號這件事真的可行。
  await pool.query(`create role ${BOSS} login createrole password 'x'; grant connect, create on database ${pathname.slice(1)} to ${BOSS}; create schema ${SCHEMA} authorization ${BOSS}; create schema ${OUTSIDE} authorization ${BOSS}`)
  const created = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  app = created.app
  for (const who of ['boss', 'part']) cookie[who] = `tabloom_session=${(await created.auth.acceptInvite(await created.auth.invite(`${who}@example.com`, who === 'boss'), 'correct horse battery')).token}`
  db = (await ok('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username: BOSS, password: 'x' })).id
  // 接進來的舊資料庫：訂單與明細跟著客戶刪除，明細用兩欄連到廠別的品項，最新訂單又從客戶連回去。
  await pool.query(`set role ${BOSS};
    create table ${SCHEMA}.客戶 (id int primary key, 名稱 text, 最新訂單 int);
    create table ${SCHEMA}.訂單 (id int primary key, 部門 text, 單號 text unique, 客戶 int not null references ${SCHEMA}.客戶 on delete cascade, 合計 int generated always as (id * 10) stored);
    alter table ${SCHEMA}.客戶 add foreign key (最新訂單) references ${SCHEMA}.訂單 on delete set null;
    create table ${SCHEMA}.品項 (廠別 text, 編號 int, 名稱 text, primary key (廠別, 編號));
    create table ${SCHEMA}.明細 (id int primary key, 訂單 int not null references ${SCHEMA}.訂單 on delete cascade, 客戶 int not null references ${SCHEMA}.客戶 on delete cascade, 廠別 text not null, 品項 int, foreign key (廠別, 品項) references ${SCHEMA}.品項 on delete set null (品項));
    create table ${SCHEMA}.參展 (客戶 int references ${SCHEMA}.客戶 on delete cascade, 展覽 text, primary key (客戶, 展覽));
    create table ${SCHEMA}.備忘 (id int primary key, 內容 text, 客戶 int references ${SCHEMA}.客戶 on delete set null);
    reset role`)
  await ok('POST', url('members'), { email: 'part@example.com', access: 'edit' })
  for (const m of (await ok('GET', url('members'))).members) person[m.email.split('@')[0]] = m.userId
})
afterAll(async () => { await app.close(); await drop(); await pool.end() })

beforeEach(async () => {
  await pool.query(`truncate ${['客戶', '訂單', '品項', '明細', '參展', '備忘'].map((t) => `${SCHEMA}.${t}`).join(', ')}; truncate tabloom.trash, tabloom.history;
    insert into ${SCHEMA}.客戶 values (1, '大同'), (2, '永昌'); insert into ${SCHEMA}.訂單 values (11, '業務', 'A-11', 1), (12, '研發', 'A-12', 1), (21, '業務', 'A-21', 2); update ${SCHEMA}.客戶 set 最新訂單 = id * 10 + 1;
    insert into ${SCHEMA}.品項 values ('北', 1, '螺絲'); insert into ${SCHEMA}.明細 values (1, 11, 1, '北', 1), (2, 12, 1, '北', 1), (3, 21, 2, '北', 1);
    insert into ${SCHEMA}.參展 values (1, '春展'), (2, '春展'); insert into ${SCHEMA}.備忘 values (1, '要回電', 1), (2, '機密備忘', 1), (3, '送禮', 2)`)
  for (const t of ['客戶', '訂單', '備忘', '明細']) await limit(t, { match: 'all', filters: [] })
})
const state = async () => ({
  客戶: await sql('select id, 名稱, 最新訂單 from @客戶 order by 1'), 訂單: await sql('select id, 部門, 客戶, 合計 from @訂單 order by 1'), 明細: await sql('select id, 訂單, 客戶, 廠別, 品項 from @明細 order by 1'),
  參展: await sql('select * from @參展 order by 1'), 備忘: await sql('select id, 內容, 客戶 from @備忘 order by 1'),
})
const only = (部門: string) => limit('訂單', { match: 'all', filters: [{ field: '部門', op: 'is', value: 部門 }] })

test('連帶刪除的好幾層、繞一圈的連結、沒有編號的配對，一次全部復原，也能重做', async () => {
  const before = await state()
  expect(await meta('客戶')).toMatchObject({ restorable: true })
  const { found, unseen, many } = await look('客戶', ['1'])
  expect([found.map((a) => [a.table, a.total, a.falls]).toSorted(), unseen, many]).toEqual([[['備忘', 2, undefined], ['明細', 2, true], ['訂單', 2, true]].toSorted(), undefined, undefined])
  const { undo } = await change('客戶', { remove: ['1'] })
  const after = await state()
  expect(after).toEqual({ 客戶: ['2:永昌:21'], 訂單: ['21:業務:2:210'], 明細: ['3:21:2:北:1'], 參展: ['2:春展'], 備忘: ['1:要回電:', '2:機密備忘:', '3:送禮:2'] })
  const back = await change('客戶', undo!)
  expect([await state(), back.left]).toEqual([before, undefined])
  const again = await change('客戶', back.undo!)
  expect(await state()).toEqual(after)
  await change('客戶', again.undo!)
  expect(await state()).toEqual(before)
  // 一次刪兩筆，從最近刪除分開救回。
  await change('客戶', { remove: ['1', '2'] })
  for (const r of await trash('客戶')) await change('客戶', { restore: [r.id], whole: true })
  expect(await state()).toEqual(before)
})

test('用兩個欄位連的，刪掉後只有品項變空白，復原接得回來；後來改過的保留新的', async () => {
  await pool.query(`alter table ${SCHEMA}.品項 drop constraint "品項_pkey" cascade; alter table ${SCHEMA}.品項 add 序 int generated always as identity primary key, add unique (廠別, 編號);
    alter table ${SCHEMA}.明細 add foreign key (廠別, 品項) references ${SCHEMA}.品項 (廠別, 編號) on delete set null (品項)`)
  const [id] = await sql('select 序 from @品項')
  expect((await meta('品項')).restorable).toBe(true)
  const { undo } = await change('品項', { remove: [id!] })
  expect((await state()).明細).toEqual(['1:11:1:北:', '2:12:1:北:', '3:21:2:北:'])
  await pool.query(`update ${SCHEMA}.明細 set 廠別 = '南' where id = 2`)
  await change('品項', undo!)
  expect((await state()).明細).toEqual(['1:11:1:北:1', '2:12:1:南:', '3:21:2:北:1'])
})

test('看不到的資料由系統備份與接回，不告訴刪的人是什麼、有幾筆', async () => {
  await only('業務')
  await limit('備忘', { match: 'all', filters: [], hidden: true })
  const before = await state()
  expect(await meta('客戶', 'part')).toMatchObject({ restorable: true, unseen: true })
  const seen = await look('客戶', ['1'], 'part')
  expect([seen.unseen, seen.found.find((a) => a.table === '訂單')!.total]).toEqual([true, 1])
  const done = await change('客戶', { remove: ['1'] }, 'part'), kept = await trash('客戶', 'part')
  expect((await state()).訂單).toEqual(['21:業務:2:210'])
  expect((await state()).備忘).toEqual(['1:要回電:', '2:機密備忘:', '3:送禮:2'])
  const back = await change('客戶', { restore: kept.map((r) => r.id), whole: true }, 'part')
  expect(await state()).toEqual(before)
  expect(JSON.stringify([seen, done, kept, back])).not.toMatch(/研發|A-12|機密|備忘|要回電/)
  // 沒有看不到的連著時不說。
  await pool.query(`delete from ${SCHEMA}.備忘 where 客戶 = 2`)
  expect((await look('客戶', ['2'], 'part')).unseen).toBeUndefined()
  // 自己看不到的那一筆，問不出有沒有東西連著，也刪不掉。
  await limit('客戶', { match: 'all', filters: [{ field: '名稱', op: 'is', value: '永昌' }] })
  expect((await look('客戶', ['1'], 'part')).unseen).toBeUndefined()
  expect((await send('POST', url('tables', '客戶', 'changes'), { remove: ['1'] }, 'part')).status).toBe(404)
  expect(await state()).toMatchObject({ 客戶: [before.客戶[0], before.客戶[1]] })
  await limit('客戶', { match: 'all', filters: [] })
  // 管理者看得到連帶的刪除與救回，是誰做的。
  const log = await ok<HistoryEntry[]>('GET', url('tables', '訂單', 'rows', '12', 'history'))
  expect(log.map((e) => [e.action, e.by])).toEqual([['restore', 'part@example.com'], ['delete', 'part@example.com']])
})

test('同事刪的，管理者也救得回來；刪的人後來看不到全部，仍然完整接回', async () => {
  await only('業務')
  const before = await state()
  await change('客戶', { remove: ['1'] }, 'part')
  await change('客戶', { restore: (await trash('客戶')).map((r) => r.id) })
  expect(await state()).toEqual(before)
  await limit('訂單', { match: 'all', filters: [] })
  const { undo } = await change('客戶', { remove: ['1'] }, 'part')
  await only('業務')
  await change('客戶', undo!, 'part')
  expect(await state()).toEqual(before)
})

test('放不回去時整筆都不動、留著下次再救；看不到的不說是什麼', async () => {
  await only('業務')
  const { undo } = await change('客戶', { remove: ['1'] }, 'part')
  await pool.query(`insert into ${SCHEMA}.訂單 values (99, '研發', 'A-12', 2)`)
  const after = await state()
  const res = await send('POST', url('tables', '客戶', 'changes'), undo!, 'part')
  expect([res.status, res.body.error]).toEqual([409, expect.stringContaining('管理者')])
  expect(JSON.stringify(res.body)).not.toMatch(/A-12|訂單|單號|重複/)
  expect([await state(), (await trash('客戶', 'part')).length]).toEqual([after, 1])
  expect((await send('POST', url('tables', '客戶', 'changes'), undo!)).body.error).toContain('相同的值')
  await pool.query(`delete from ${SCHEMA}.訂單 where id = 99`)
  await change('客戶', undo!, 'part')
  expect((await state()).訂單).toHaveLength(3)
})

test('刪不成時什麼都不留下；換成管理者的連線也不能多做', async () => {
  await only('業務')
  const before = await state()
  await pool.query(`create table ${SCHEMA}.合約 (id int primary key, 客戶 int references ${SCHEMA}.客戶); insert into ${SCHEMA}.合約 values (1, 1); alter table ${SCHEMA}.合約 owner to ${BOSS}`)
  try {
    expect((await send('POST', url('tables', '客戶', 'changes'), { remove: ['1'] }, 'part')).status).toBe(409)
    expect([await state(), await trash('客戶'), (await pool.query('select from tabloom.history')).rowCount]).toEqual([before, [], 0])
  } finally { await pool.query(`drop table ${SCHEMA}.合約`) }
  // 同一次要求裡改到看不到的那一筆，一樣擋下。
  for (const payload of [{ remove: ['1'], also: [{ table: '訂單', remove: ['12'] }] }, { remove: ['1'], others: [{ table: '訂單', update: [{ id: '12', values: { 單號: 'x' } }] }] }]) {
    expect((await send('POST', url('tables', '客戶', 'changes'), payload, 'part')).status).toBeGreaterThanOrEqual(400)
  }
  expect(await state()).toEqual(before)
})

test('要同意才能改的表，不因為由系統代做就放行', async () => {
  await only('業務')
  await ok('PUT', url('tables', '訂單', 'gate'), { fields: [], add: false, del: true, people: [], only: null })
  try {
    const res = await send('POST', url('tables', '客戶', 'changes'), { remove: ['1'] }, 'part')
    expect([res.status, res.body.error]).toEqual([409, expect.stringContaining('負責人同意')])
    expect((await state()).客戶).toHaveLength(2)
  } finally { await ok('PUT', url('tables', '訂單', 'gate'), { fields: [], add: false, del: false, people: [], only: null }) }
})

test('備份不了的照實說：別的 schema 連過來的、會觸發其他程式的', async () => {
  await pool.query(`set role ${BOSS}; create table ${OUTSIDE}.別處 (id int primary key, 客戶 int references ${SCHEMA}.客戶 on delete set null); reset role`)
  expect(await meta('客戶')).toMatchObject({ restorable: false })
  expect((await change('客戶', { remove: ['2'] })).undo).toBeNull()
  await pool.query(`drop table ${OUTSIDE}.別處`)
  expect((await meta('客戶')).restorable).toBe(true)
  await pool.query(`set role ${BOSS}; create function ${SCHEMA}.tell() returns trigger language plpgsql as 'begin return null; end'; create trigger tell after delete on ${SCHEMA}.訂單 for each row execute function ${SCHEMA}.tell(); reset role`)
  expect((await meta('客戶')).restorable).toBe(false)
  await pool.query(`drop function ${SCHEMA}.tell cascade`)
  expect((await meta('客戶')).restorable).toBe(true)
})

test('一次牽連太多筆時先不刪；看得到全部的人確認過才能刪，其他人請管理者處理', async () => {
  await pool.query(`insert into ${SCHEMA}.訂單 select 1000 + n, '研發', 'B-' || n, 1 from generate_series(1, 5001) n`)
  expect(await look('客戶', ['1'])).toMatchObject({ many: true })
  await only('業務')
  for (const [who, payload] of [['boss', {}], ['part', {}], ['part', { forever: true }]] as const) {
    const res = await send('POST', url('tables', '客戶', 'changes'), { remove: ['1'], ...payload }, who)
    expect([res.status, res.body.error]).toEqual([409, expect.stringContaining('刪了就沒了')])
  }
  expect([(await state()).客戶, await trash('客戶')]).toEqual([['1:大同:11', '2:永昌:21'], []])
  expect((await change('客戶', { remove: ['1'], forever: true })).undo).toBeNull()
  expect([(await state()).訂單, await trash('客戶')]).toEqual([['21:業務:2:210'], []])
})

test('救回時一定要連的對象已經不在，就不放那一筆，並說出來', async () => {
  await pool.query(`create table ${SCHEMA}.倉 (id int primary key); insert into ${SCHEMA}.倉 values (1); alter table ${SCHEMA}.倉 owner to ${BOSS}; create table ${SCHEMA}.出貨 (id int primary key, 客戶 int not null references ${SCHEMA}.客戶 on delete cascade, 倉 int not null references ${SCHEMA}.倉 on delete cascade); insert into ${SCHEMA}.出貨 values (1, 1, 1); alter table ${SCHEMA}.出貨 owner to ${BOSS}`)
  try {
    const { undo } = await change('客戶', { remove: ['1'] })
    await pool.query(`delete from ${SCHEMA}.倉`)
    const back = await change('客戶', undo!)
    expect([back.left, (await state()).訂單.length]).toEqual([[{ why: expect.stringContaining('有 1 筆') }], 3])
  } finally { await pool.query(`drop table ${SCHEMA}.出貨, ${SCHEMA}.倉`) }
})

test('整批改回匯入時，他看不到的資料連著的那幾筆也留著', async () => {
  await limit('備忘', { match: 'all', filters: [], hidden: true })
  const zone = { timeZone: 'Asia/Taipei', check: false }
  await ok('POST', url('tables', '客戶', 'import'), { fields: ['id', '名稱'], rows: [['7', '新一'], ['8', '新二']], file: '新客戶.xlsx', ...zone }, 'part')
  await pool.query(`insert into ${SCHEMA}.備忘 values (7, '機密約定', 7)`)
  const { imports: [one] } = await ok('GET', url('tables', '客戶', 'history'), undefined, 'part')
  const done = await ok('POST', url('tables', '客戶', 'history', 'revert'), { id: one.id }, 'part')
  expect([done.removed, done.linked, JSON.stringify(done)]).toEqual([1, 1, expect.not.stringMatching(/備忘|機密/)])
  expect([(await state()).客戶.length, (await state()).備忘.at(-1)]).toEqual([3, '7:機密約定:7'])
})

test('合併重複的：看不到的連結由系統改到留下的那一筆，復原與重做都完整，不說是什麼', async () => {
  await only('業務')
  await limit('備忘', { match: 'all', filters: [], hidden: true })
  // 沒有單一主鍵的表改不了，連著時不能合併；最後再接回來試。
  await pool.query(`alter table ${SCHEMA}.參展 drop constraint "參展_客戶_fkey"`)
  const before = await state(), body = { keep: '2', remove: ['1'], values: { 名稱: '永昌' } }
  const done = await ok<ChangeResult>('POST', url('tables', '客戶', 'merge'), body, 'part')
  const after = await state()
  expect([after.客戶.length, after.訂單.map((r) => r.split(':')[2]), after.明細.map((r) => r.split(':')[2]), after.備忘]).toEqual([1, ['2', '2', '2'], ['2', '2', '2'], ['1:要回電:2', '2:機密備忘:2', '3:送禮:2']])
  const back = await change('客戶', done.undo!, 'part')
  expect(await state()).toEqual(before)
  const again = await change('客戶', back.undo!, 'part')
  expect(await state()).toEqual(after)
  // 之後又改過的保留新的，刪掉的不理會。
  await pool.query(`update ${SCHEMA}.備忘 set 客戶 = null where id = 1; delete from ${SCHEMA}.備忘 where id = 2`)
  const last = await change('客戶', again.undo!, 'part')
  expect([(await state()).訂單, (await state()).備忘]).toEqual([before.訂單, ['1:要回電:', '3:送禮:2']])
  expect(JSON.stringify([done, back, again, last])).not.toMatch(/研發|A-12|機密|備忘|要回電/)
  // 看不到的那一邊改不過去，就全部不動，也不說是什麼。
  await pool.query(`alter table ${SCHEMA}.參展 add constraint "參展_客戶_fkey" foreign key (客戶) references ${SCHEMA}.客戶 on delete cascade`)
  await limit('參展', { match: 'all', filters: [], hidden: true })
  const now = await state(), res = await send('POST', url('tables', '客戶', 'merge'), body, 'part')
  expect([res.status >= 400, JSON.stringify(res.body).match(/參展|春展/), await state()]).toEqual([true, null, now])
})

test('寬表只看得到幾筆的人，從每一格的明細表也只救得回、刪得到他看得到的；看不到的由系統接回', async () => {
  const fields = ['1月', '2月', '3月']
  await ok('POST', url('tables'), { name: '倉庫', fields: [{ name: '名稱', kind: 'text' }] })
  await ok('POST', url('tables'), { name: '預算', fields: [{ name: '部門', kind: 'text' }, ...fields.map((name) => ({ name, kind: 'number' }))] })
  for (const [部門, n] of [['業務', 1], ['研發', 9000]] as const) await ok('POST', url('tables', '預算', 'rows'), { values: { 部門, '1月': n, '2月': n + 1, '3月': n + 2 } })
  const { columns, dated, by, values, name: detail } = await ok('POST', url('tables', '預算', 'spread', 'suggest'), { fields })
  await ok('POST', url('tables', '預算', 'spread'), { columns, dated, by, values, name: detail })
  await ok('POST', url('tables', detail, 'fields'), { name: '倉庫', kind: 'link', linkTable: '倉庫' })
  const { id } = await ok('POST', url('tables', '倉庫', 'rows'), { values: { 名稱: '北倉' } })
  const value = values[0].value, cells = () => sql(`select "${value}", 倉庫 from @"${detail}" order by 1`)
  await pool.query(`update ${SCHEMA}."${detail}" set 倉庫 = $1`, [id])
  const before = await cells()
  const of = async (n: number) => (await sql(`select id from @"${detail}" where "${value}" = ${n}`))[0]!
  for (const n of [1, 9000]) await change(detail, { remove: [await of(n)] })
  for (const t of ['預算', detail]) await ok('PUT', url('tables', t, 'check'), { every: 90, who: 'part@example.com' })
  // 每一筆都看得到的負責人，兩筆都救得回來。
  const both = await trash(detail, 'part')
  expect(both).toHaveLength(2)
  expect(seesAll(await meta(detail, 'part'))).toBe(true)
  await limit('預算', { match: 'all', filters: [{ field: '部門', op: 'is', value: '業務' }] })
  expect(seesAll(await meta(detail, 'part'))).toBe(false)
  expect(await trash(detail, 'part')).toEqual([])
  // 他的 AI 只開放明細、沒開放寬表時也一樣。
  const { token } = await ok('POST', url('my-keys'), { name: '助理', tables: [detail], write: true, create: false, days: 30 }, 'part')
  const asked = async () => (await app.inject({ method: 'POST', url: '/mcp', payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'restore_rows', arguments: { table: detail } } }, headers: { host: 'localhost:3000', authorization: `Bearer ${token}` } })).json().result
  expect((await asked()).structuredContent?.rows).toEqual([])
  await limit('預算', { match: 'all', filters: [] })
  expect((await asked()).structuredContent?.rows).toHaveLength(2)
  await limit('預算', { match: 'all', filters: [{ field: '部門', op: 'is', value: '業務' }] })
  for (const t of both) expect((await send('POST', url('tables', detail, 'changes'), { restore: [t.id], whole: true }, 'part')).status).toBe(404)
  await change(detail, { restore: both.map((t) => t.id) })
  expect(await cells()).toEqual(before)
  // 自己以前刪的，現在看不到那一筆了，也就不再列出來。
  await limit('預算', { match: 'all', filters: [] })
  for (const n of [1, 9000]) await change(detail, { remove: [await of(n)] }, 'part')
  const mine = await trash(detail, 'part')
  await limit('預算', { match: 'all', filters: [{ field: '部門', op: 'is', value: '業務' }] })
  expect((await trash(detail, 'part')).length).toBe(1)
  await change(detail, { restore: mine.map((t) => t.id) })
  expect(await cells()).toEqual(before)
  // 刪掉明細連到的那一筆：他看不到的幾格也接得回來，只說有看不到的。
  expect(await look('倉庫', [id], 'part')).toMatchObject({ unseen: true })
  const gone = await change('倉庫', { remove: [id] }, 'part')
  expect(await cells()).toEqual(before.map((c) => `${c.split(':')[0]}:`))
  const back = await change('倉庫', gone.undo!, 'part')
  expect(await cells()).toEqual(before)
  expect(JSON.stringify([gone, back])).not.toMatch(/研發|900\d/)
})
