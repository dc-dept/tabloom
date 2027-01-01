import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import type { Attachment, ChangeResult, DeletedRow, PastTable, Row, RowPage } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'

// 刪除一筆時，連著它的資料可以留著，也可以挑幾筆一起刪；不管怎麼刪都要救得回來。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_together'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)

let app: Awaited<ReturnType<typeof createApp>>['app']
let db: string
const cookie: Record<string, string> = {}, person: Record<string, string> = {}
type Who = 'boss' | 'mate' | 'part'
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
const change = (payload: object, who?: Who, table = '設備') => ok<ChangeResult>('POST', url('tables', table, 'changes'), payload, who)
const add = async (table: string, values: object) => (await ok<Row>('POST', url('tables', table, 'rows'), { values })).id!
const attached = async (ids: string[], who?: Who, table = '設備') => (await ok<Attachment>('POST', url('tables', table, 'attached', 'read'), { ids }, who)).found
const trash = async (table: string, who?: Who) => (await ok<DeletedRow[]>('GET', url('tables', table, 'trash'), undefined, who)).map((r) => r.label)
const all = async () => ({
  設備: (await pool.query(`select "名稱" from ${SCHEMA}."設備" order by id`)).rows.map((r) => r['名稱']),
  借用: (await pool.query(`select b."借用人", d."名稱" from ${SCHEMA}."借用" b left join ${SCHEMA}."設備" d on d.id = b."設備" order by b.id`)).rows.map((r) => `${r['借用人']}:${r['名稱'] ?? ''}`),
  歸還: (await pool.query(`select r."狀況", b."借用人" from ${SCHEMA}."歸還" r left join ${SCHEMA}."借用" b on b.id = r."借用" order by r.id`)).rows.map((r) => `${r['狀況']}:${r['借用人'] ?? ''}`),
})

const drop = async () => {
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
  for (const { rolname } of (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(mate|part)_'`)).rows) await dropRole(pool, rolname).catch(() => {})
}
beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  await drop()
  await pool.query(`create schema ${SCHEMA}`)
  const created = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  app = created.app
  for (const who of ['boss', 'mate', 'part']) cookie[who] = `tabloom_session=${(await created.auth.acceptInvite(await created.auth.invite(`${who}@example.com`, who === 'boss'), 'correct horse battery')).token}`
  db = (await ok('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  await ok('POST', url('tables'), { name: '設備', fields: [{ name: '名稱', kind: 'text' }] })
  await ok('POST', url('tables'), { name: '借用', fields: [{ name: '借用人', kind: 'text' }, { name: '日期', kind: 'date' }, { name: '設備', kind: 'link', linkTable: '設備' }] })
  await ok('POST', url('tables'), { name: '歸還', fields: [{ name: '狀況', kind: 'text' }, { name: '借用', kind: 'link', linkTable: '借用' }] })
  await ok('POST', url('tables'), { name: '活動', fields: [{ name: '主題', kind: 'text' }] })
  await ok('POST', url('tables', '活動', 'fields'), { name: '器材', kind: 'links', linkTable: '設備' })
  for (const who of ['mate', 'part']) await ok('POST', url('members'), { email: `${who}@example.com`, access: 'edit' })
  for (const m of (await ok('GET', url('members'))).members) person[m.email.split('@')[0]] = m.userId
  await ok('PUT', url('members', person['part']!, 'limits', '借用'), { match: 'all', filters: [{ field: '借用人', op: 'is', value: '小安' }] })
})
afterAll(async () => { await app.close(); await drop(); await pool.end() })

let 相機: string, 投影機: string, 甲: string, 乙: string, 丙: string
beforeEach(async () => {
  await pool.query(`truncate ${SCHEMA}."設備", ${SCHEMA}."借用", ${SCHEMA}."歸還", ${SCHEMA}."活動" restart identity cascade; truncate tabloom.trash, tabloom.history`)
  相機 = await add('設備', { 名稱: '相機' }); 投影機 = await add('設備', { 名稱: '投影機' })
  甲 = await add('借用', { 借用人: '小安', 日期: '2026-12-01', 設備: 相機 }); 乙 = await add('借用', { 借用人: '小博', 日期: '2026-12-02', 設備: 相機 }); 丙 = await add('借用', { 借用人: '小晴', 設備: 投影機 })
  await add('歸還', { 狀況: '完好', 借用: 甲 })
})
const FULL = { 設備: ['相機', '投影機'], 借用: ['小安:相機', '小博:相機', '小晴:投影機'], 歸還: ['完好:小安'] }

test('刪除前列出連著的資料，認得出是哪一筆', async () => {
  expect(await attached([相機])).toEqual([{ table: '借用', fields: ['設備'], total: 2, rows: [{ id: 乙, label: '小博', about: { 日期: '2026-12-02' } }, { id: 甲, label: '小安', about: { 日期: '2026-12-01' }, deeper: true }], rest: [] }])
  await add('活動', { 主題: '成果展', 器材: 相機 })
  expect((await attached([相機, 投影機])).map((a) => [a.table, a.total])).toEqual([['借用', 3], ['活動', 1]])
  expect(await attached([丙], undefined, '借用')).toEqual([])
})

test('很多筆連著時，內容只列前面的，其餘給編號', async () => {
  for (let i = 0; i < 60; i++) await pool.query(`insert into ${SCHEMA}."借用" ("設備") values ($1)`, [投影機])
  const [a] = await attached([投影機])
  expect([a!.total, a!.rows.length, a!.rest.length]).toEqual([61, 50, 11])
  await change({ remove: [投影機], also: [{ table: '借用', remove: [...a!.rows.map((r) => r.id), ...a!.rest] }] })
  expect((await all()).借用).toEqual(['小安:相機', '小博:相機'])
})

test('只刪這一筆，連著的留下來變空白', async () => {
  await change({ remove: [相機] })
  expect(await all()).toEqual({ 設備: ['投影機'], 借用: ['小安:', '小博:', '小晴:投影機'], 歸還: ['完好:小安'] })
})

test('挑幾筆一起刪，一次復原，也能重做', async () => {
  const { undo } = await change({ remove: [相機], also: [{ table: '借用', remove: [甲] }] })
  const after = { 設備: ['投影機'], 借用: ['小博:', '小晴:投影機'], 歸還: ['完好:'] }
  expect(await all()).toEqual(after)
  const { undo: redo } = await change({ ...undo, revive: true })
  expect(await all()).toEqual(FULL)
  expect([await trash('設備'), await trash('借用')]).toEqual([[], []])
  const { undo: again } = await change({ ...redo, revive: true })
  expect(await all()).toEqual(after)
  await change({ ...again, revive: true })
  expect(await all()).toEqual(FULL)
})

test('分開從最近刪除救回時，先救哪一邊都接得回來', async () => {
  for (const order of [['設備', '借用'], ['借用', '設備']]) {
    await change({ remove: [相機], also: [{ table: '借用', remove: [甲, 乙] }] })
    for (const t of order) await change({ restore: (await ok<DeletedRow[]>('GET', url('tables', t, 'trash'))).map((r) => r.id) }, undefined, t)
    expect(await all(), order.join('、')).toEqual(FULL)
  }
})

const rescue = async (names: string[], who?: Who, table = '設備') => {
  const kept = await ok<DeletedRow[]>('GET', url('tables', table, 'trash'), undefined, who)
  return change({ restore: names.map((n) => kept.find((r) => r.label === n)!.id), whole: true }, who, table)
}

test('從最近刪除救回一筆，當時一起刪的也回來，並說出是哪幾筆；能復原也能重做', async () => {
  await change({ remove: [相機], also: [{ table: '借用', remove: [甲, 乙] }] })
  const done = await rescue(['相機'])
  expect(await all()).toEqual(FULL)
  expect([done.along, done.left]).toEqual([[{ table: '借用', label: '小安' }, { table: '借用', label: '小博' }], undefined])
  expect([await trash('設備'), await trash('借用')]).toEqual([[], []])
  const { undo } = await change({ ...done.undo, revive: true })
  expect(await all()).toEqual({ 設備: ['投影機'], 借用: ['小晴:投影機'], 歸還: ['完好:'] })
  await change({ ...undo, revive: true })
  expect(await all()).toEqual(FULL)
})

test('只救一起刪的：之前、之後分開刪的，和別筆的，都不動', async () => {
  await change({ remove: [乙] }, undefined, '借用')
  await change({ remove: [相機, 投影機], also: [{ table: '借用', remove: [丙] }] })
  await change({ remove: [甲] }, undefined, '借用')
  expect((await rescue(['相機'])).along).toBeUndefined()
  expect((await all()).借用).toEqual([])
  expect((await rescue(['投影機'])).along).toEqual([{ table: '借用', label: '小晴' }])
  expect([(await all()).借用, await trash('借用')]).toEqual([['小晴:投影機'], ['小安', '小博']])
})

test('挑好幾筆的連結、連到自己的，也跟著救回', async () => {
  const id = await add('活動', { 主題: '成果展', 器材: `${相機}\n${投影機}` })
  await change({ remove: [相機], also: [{ table: '活動', remove: [id] }] })
  expect((await rescue(['相機'])).along).toEqual([{ table: '活動', label: '成果展' }])
  const { rows } = await ok<RowPage>('POST', url('tables', '活動', 'query'), { match: 'all', filters: [], sorts: [], search: '', offset: 0, limit: 10 })
  expect(rows[0]!.values['器材']).toBe(`${相機}\n${投影機}`)
  await pool.query(`alter table ${SCHEMA}."設備" add "上層" bigint references ${SCHEMA}."設備" on delete set null`)
  try {
    const 鏡頭 = await add('設備', { 名稱: '鏡頭', 上層: 相機 })
    await change({ remove: [相機, 鏡頭] })
    expect((await rescue(['相機'])).along).toEqual([{ table: '設備', label: '鏡頭' }])
    expect((await pool.query(`select "上層"::text as up from ${SCHEMA}."設備" where id = $1`, [鏡頭])).rows).toEqual([{ up: 相機 }])
  } finally { await pool.query(`alter table ${SCHEMA}."設備" drop "上層"`) }
})

test('有一筆救不回來時，其他的照樣救回，並說出是哪一筆、為什麼；處理好再救，關聯也接得回來', async () => {
  await pool.query(`create unique index only_once on ${SCHEMA}."借用" ("借用人")`)
  try {
    await change({ remove: [相機], also: [{ table: '借用', remove: [甲, 乙] }] })
    const again = await add('借用', { 借用人: '小安' })
    const done = await rescue(['相機'])
    expect([done.along, done.left]).toEqual([[{ table: '借用', label: '小博' }], [{ table: '借用', label: '小安', why: expect.stringContaining('已經有相同的值') }]])
    expect([(await all()).借用.toSorted(), await trash('借用')]).toEqual([['小博:相機', '小安:', '小晴:投影機'].toSorted(), ['小安']])
    await change({ remove: [again] }, undefined, '借用')
    await change({ restore: [(await ok<DeletedRow[]>('GET', url('tables', '借用', 'trash'))).at(-1)!.id] }, undefined, '借用')
    expect((await all()).借用).toContain('小安:相機')
  } finally { await pool.query(`drop index ${SCHEMA}.only_once`) }
})

test('連著的那張表整張刪掉了，只說有幾筆', async () => {
  await ok('POST', url('tables'), { name: '保養', fields: [{ name: '項目', kind: 'text' }, { name: '設備', kind: 'link', linkTable: '設備' }] })
  const id = await add('保養', { 項目: '清潔', 設備: 相機 })
  await change({ remove: [相機], also: [{ table: '保養', remove: [id] }] })
  await ok('DELETE', url('tables', '保養'))
  const done = await rescue(['相機'])
  expect([done.along, done.left]).toEqual([undefined, [{ why: expect.stringContaining('還有 1 筆') }]])
  expect((await all()).設備).toEqual(['相機', '投影機'])
})

test('現在看不到的，不說名稱，也不擋其他的', async () => {
  await change({ remove: [相機], also: [{ table: '借用', remove: [甲, 乙] }] }, 'mate')
  await ok('PUT', url('members', person['mate']!, 'limits', '借用'), { match: 'all', filters: [{ field: '借用人', op: 'is', value: '小安' }] })
  try {
    const done = await rescue(['相機'], 'mate')
    expect(done.along).toEqual([{ table: '借用', label: '小安' }])
    expect(done.left).toEqual([{ why: expect.stringContaining('還有 1 筆') }])
    expect(JSON.stringify(done)).not.toContain('小博')
  } finally { await ok('PUT', url('members', person['mate']!, 'limits', '借用'), { match: 'all', filters: [] }) }
  expect(await trash('借用')).toEqual(['小博'])
})

test('同事一起刪的，管理者救回時也一起回來', async () => {
  await change({ remove: [相機], also: [{ table: '借用', remove: [甲] }] }, 'mate')
  expect((await rescue(['相機'])).along).toEqual([{ table: '借用', label: '小安' }])
  expect(await all()).toEqual(FULL)
})

test('挑好幾筆的連結也能一起刪、一起救回', async () => {
  const id = await add('活動', { 主題: '成果展', 器材: `${相機}\n${投影機}` })
  const { undo } = await change({ remove: [相機], also: [{ table: '活動', remove: [id] }] })
  await change({ ...undo, revive: true })
  const { rows } = await ok<RowPage>('POST', url('tables', '活動', 'query'), { match: 'all', filters: [], sorts: [], search: '', offset: 0, limit: 10 })
  expect(rows[0]!.values['器材']).toBe(`${相機}\n${投影機}`)
})

test('看過之後改連到別筆的，不會跟著不見；整批都不動', async () => {
  await change({ update: [{ id: 甲, values: { 設備: 投影機 } }] }, undefined, '借用')
  const res = await send('POST', url('tables', '設備', 'changes'), { remove: [相機], also: [{ table: '借用', remove: [甲, 乙] }] })
  expect([res.status, res.body.error]).toEqual([409, expect.stringContaining('剛被別人改過')])
  expect([(await all()).設備, (await all()).借用.length, await trash('設備'), await trash('借用')]).toEqual([['相機', '投影機'], 3, [], []])
})

test('只看得到一部分的人，不能把看不到的一起刪，也不知道有幾筆', async () => {
  const [a] = await attached([相機], 'part')
  expect(a).toMatchObject({ total: 1, rows: [{ label: '小安' }] })
  for (const remove of [[乙], [甲, 乙]]) expect((await send('POST', url('tables', '設備', 'changes'), { remove: [相機], also: [{ table: '借用', remove }] }, 'part')).status).toBe(409)
  expect(await all()).toEqual(FULL)
  // 看得到的可以一起刪；看不到的由系統備份，復原後全部接回來。
  const { undo } = await change({ remove: [相機], also: [{ table: '借用', remove: [甲] }] }, 'part')
  expect((await all()).借用).toEqual(['小博:', '小晴:投影機'])
  await change({ ...undo, revive: true }, 'part')
  expect(await all()).toEqual(FULL)
})

test('同事一起刪的，管理者在兩張表都看得到、救得回來', async () => {
  await change({ remove: [相機], also: [{ table: '借用', remove: [甲] }] }, 'mate')
  expect([await trash('設備'), await trash('借用'), await trash('借用', 'mate')]).toEqual([['相機'], ['小安'], ['小安']])
})

test('只能看的人不能靠一起刪來刪別張表', async () => {
  await ok('POST', url('members'), { email: 'mate@example.com', access: 'view' })
  expect((await send('POST', url('tables', '設備', 'changes'), { remove: [相機], also: [{ table: '借用', remove: [甲] }] }, 'mate')).status).toBeGreaterThanOrEqual(400)
  expect((await attached([相機], 'mate'))[0]!.blocked).toBe('can')
  await ok('POST', url('members'), { email: 'mate@example.com', access: 'edit' })
  expect(await all()).toEqual(FULL)
})

test('對不起來的要求不收', async () => {
  for (const also of [[{ table: '設備', remove: [投影機] }], [{ table: '借用', remove: [甲] }, { table: '借用', remove: [乙] }], [{ table: '沒有', remove: ['1'] }], [{ table: '歸還', remove: ['1'] }]]) {
    expect((await send('POST', url('tables', '設備', 'changes'), { remove: [相機], also })).status, JSON.stringify(also)).toBeGreaterThanOrEqual(400)
  }
  expect((await send('POST', url('tables', '設備', 'changes'), { also: [{ table: '借用', remove: [甲] }] })).status).toBeGreaterThanOrEqual(400)
  expect(await all()).toEqual(FULL)
})

test('回看刪除之前，兩張表都是原本的樣子', async () => {
  await new Promise((r) => setTimeout(r, 5))
  const at = new Date((await pool.query('select now() as at')).rows[0].at).toISOString()
  await new Promise((r) => setTimeout(r, 5))
  const { undo } = await change({ remove: [相機], also: [{ table: '借用', remove: [甲] }] })
  const past = async (table: string) => (await ok<PastTable>('POST', url('tables', table, 'past'), { at, show: 'all' })).rows.map((r) => r.was && { ...r.was.values, 設備: r.was.labels['設備'], unsure: r.unsure })
  for (const step of ['刪除後', '救回後']) {
    expect((await past('設備')).map((r) => r && (r as Record<string, unknown>)['名稱']).toSorted(), step).toEqual(['投影機', '相機'])
    const rows = await past('借用')
    expect(rows.map((r) => (r as unknown as Record<string, unknown>)['借用人']).toSorted(), step).toEqual(['小博', '小安', '小晴'].toSorted())
    expect(rows.every((r) => !r!.unsure?.length), step).toBe(true)
    if (step === '刪除後') await change({ ...undo, revive: true })
  }
})
