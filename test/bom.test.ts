import { afterAll, beforeAll, expect, test } from 'vitest'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'
import { bomIn, sumBom, times, type BomLine, type BomTree } from '../shared/view/bom.ts'
import type { Answer, Database, Field, Table } from '../shared/types.ts'

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL }), SCHEMA = 'tabloom_bom'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
let made: Awaited<ReturnType<typeof createApp>>, db: string, reader: string
const cookies: Record<string, string> = {}
async function send(method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, payload?: object, who = 'owner') {
  const res = await made.app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', cookie: cookies[who]! } })
  return { status: res.statusCode, body: res.json() }
}
const at = (...parts: string[]) => `/api/databases/${[db, ...parts].map(encodeURIComponent).join('/')}`
const tree = async (id: number | string, up = false, who?: string): Promise<BomTree> => (await send('GET', `${at('tables', '料件', 'rows', String(id), 'bom')}${up ? '?up=1' : ''}`, undefined, who)).body
const totals = (t: BomTree, end = false) => Object.fromEntries(t.parts.filter((p) => !end || p.end).map((p) => [p.label, p.total]))
const line = (up: number, down: number, qty: number | string) => ({ 上層: String(up), 用料: String(down), 用量: String(qty) })

// 1 泵：轉子組 1、殼體組 1、底座組 1；螺栓同時用在殼體組與底座組。
const PARTS = ['離心泵', '轉子組', '殼體組', '底座組', '主軸組', '葉輪', '主軸', '軸承', '泵殼', '螺栓', '底板', '潤滑脂']
beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  await pool.query(`set search_path to ${SCHEMA};
    create table "料件" (id int generated always as identity primary key, "品名" text, "料號" text, "單位" text);
    create table "用料表" (id int generated always as identity primary key, "上層" int references "料件"(id) on delete set null, "用料" int references "料件"(id) on delete set null, "用量" numeric, "備註" text);
    insert into "料件" ("品名", "料號", "單位") select n, 'P-' || (100 + i), case when n = '潤滑脂' then '公斤' else '個' end from unnest(array[${PARTS.map((p) => `'${p}'`).join(',')}]) with ordinality x(n, i);
    insert into "用料表" ("上層", "用料", "用量") values (1,2,1), (1,3,1), (1,4,1), (2,6,2), (2,5,1), (5,7,1), (5,8,2), (5,12,0.1), (3,9,1), (3,10,8), (4,11,1), (4,10,4), (2,12,0.2);
    reset search_path`)
  made = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  const { auth } = made
  await auth.acceptInvite(await auth.invite('owner@example.com', true), 'test-password-1')
  const login = async (email: string) => `tabloom_session=${(await auth.startSession((await pool.query('select id::text from tabloom.users where email = $1', [email])).rows[0].id)).token}`
  cookies.owner = await login('owner@example.com')
  const created: Database = (await send('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port || 5432), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).body
  db = created.id
  const { body } = await send('POST', at('members'), { email: 'reader@example.com', access: 'view' })
  await auth.acceptInvite(body.token, 'test-password-2')
  cookies.reader = await login('reader@example.com')
  reader = (await send('GET', at('members'))).body.members.find((m: { email: string }) => m.email === 'reader@example.com').userId
}, 60_000)
afterAll(async () => {
  for (const r of (await pool.query('select username from tabloom.members where access is not null')).rows) await dropRole(pool, r.username).catch(() => {})
  await made?.app.close()
  await pool.end().catch(() => {})
})

const fill = (lines: [number, number, number | null][], size: number) => Promise.all([size, lines]).then(async () => {
  await pool.query(`truncate ${SCHEMA}."用料表", ${SCHEMA}."料件" restart identity cascade`)
  await pool.query(`insert into ${SCHEMA}."料件" ("品名") select 'N' || i from generate_series(1, $1::int) i`, [size])
  await pool.query(`insert into ${SCHEMA}."用料表" ("上層", "用料", "用量") select * from unnest($1::int[], $2::int[], $3::numeric[])`, [0, 1, 2].map((i) => lines.map((l) => l[i])))
  await pool.query(`analyze ${SCHEMA}."用料表"; analyze ${SCHEMA}."料件"`)
})

test('展開到最底層：用在兩個地方的加在一起，小數不失真', async () => {
  const t = await tree(1)
  expect(totals(t, true)).toEqual({ 葉輪: '2', 主軸: '1', 軸承: '2', 泵殼: '1', 螺栓: '12', 底板: '1', 潤滑脂: '0.3' })
  expect(t.parts.find((p) => p.label === '螺栓')).toMatchObject({ places: 2, level: 2, end: true, unit: '個', code: 'P-110' })
  expect(t.parts.find((p) => p.label === '潤滑脂')).toMatchObject({ level: 3, unit: '公斤' })
  expect([t.loop, t.blank, t.partial]).toEqual([null, 0, false])
  expect(totals(await tree(10, true))).toEqual({ 殼體組: '8', 底座組: '4', 離心泵: '12' })
  expect((await tree(10, true)).parts.filter((p) => p.end).map((p) => p.label)).toEqual(['離心泵'])
  expect((await send('GET', at('tables', '料件', 'rows', '999', 'bom'))).status).toBe(404)
  expect((await send('GET', at('tables', '料件', 'bom'))).body).toEqual({ total: 1, rows: [{ id: '1', label: '離心泵', code: 'P-101' }] })
  expect((await send('GET', `${at('tables', '料件', 'bom')}?search=p-110`)).body.rows.map((r: { label: string }) => r.label)).toEqual(['螺栓'])
  expect((await send('GET', at('tables', '用料表', 'bom'))).status).toBe(404)
})

test('每一種存檔方式都擋下繞一圈的，並說是哪一圈；沒有存進去', async () => {
  const count = async () => (await pool.query(`select count(*)::int as n from ${SCHEMA}."用料表"`)).rows[0].n
  const before = await count(), T = at('tables', '用料表')
  const refused = async (r: Promise<{ status: number; body: { error?: string } }>) => {
    const { status, body } = await r
    expect([status, body.error]).toEqual([409, expect.stringMatching(/繞一圈又用到自己|用到自己，/)])
    expect(await count()).toBe(before)
    return body.error!
  }
  expect(await refused(send('POST', `${T}/rows`, { values: line(8, 2, 1) }))).toBe('軸承 → 轉子組 → 主軸組 → 軸承，繞一圈又用到自己，所以沒有存。請換一個，或先改掉其中一筆「用料表」。')
  expect(await refused(send('POST', `${T}/rows`, { values: line(8, 8, 1) }))).toContain('「軸承」用到自己')
  await refused(send('POST', `${T}/import`, { fields: ['上層', '用料', '用量'], rows: [['軸承', '離心泵', '1'], ['泵殼', '底板', '1']], check: false, timeZone: 'Asia/Taipei' }))
  await refused(send('POST', `${T}/changes`, { update: [{ id: '7', values: { 用料: '2' } }] }))
  await refused(send('POST', `${T}/changes`, { update: [{ id: '7', values: { 用料: '2' } }, { id: '8', values: { 用料: '11' } }] }))
  await refused(send('POST', `${T}/paste`, { fields: ['上層', '用料', '用量'], ids: [], rows: [['軸承', '離心泵', '1']], timeZone: 'Asia/Taipei' }))
  await refused(send('POST', `${T}/import`, { fields: ['上層', '用料', '用量'], rows: [['底板', '軸承', '1'], ['軸承', '離心泵', '1']], check: false, timeZone: 'Asia/Taipei' }))
  // 一次送來的兩筆自己繞成一圈。
  await refused(send('POST', `${T}/import`, { fields: ['上層', '用料', '用量'], rows: [['底板', '泵殼', '1'], ['泵殼', '底板', '1']], check: false, timeZone: 'Asia/Taipei' }))
  // 救回刪掉的那一筆時，也可能繞一圈。
  const gone = await send('POST', `${T}/changes`, { remove: ['5'] })
  expect(gone.status).toBe(200)
  const other = await send('POST', `${T}/rows`, { values: line(5, 2, 1) })
  expect(other.status).toBe(200)
  const back = await send('POST', `${T}/changes`, gone.body.undo)
  expect([back.status, back.body.error]).toEqual([409, expect.stringContaining('繞一圈')])
  expect((await send('POST', `${T}/changes`, { remove: [other.body.id] })).status).toBe(200)
  expect((await send('POST', `${T}/changes`, gone.body.undo)).status).toBe(200)
  expect(totals(await tree(1), true)).toMatchObject({ 軸承: '2' })
})

test('刪掉的料救回來時，跟著刪掉或變空白的用量也接回來，會繞一圈的就不救', async () => {
  const P = at('tables', '料件'), T = at('tables', '用料表'), q = (sql: string) => pool.query(sql.replaceAll('@', `${SCHEMA}.`))
  const names = (await q(`select conname, a.attname from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1] where c.contype = 'f' and c.conrelid = '@"用料表"'::regclass`)).rows
  const use = async (rule: string) => { for (const { conname, attname } of names) await q(`alter table @"用料表" drop constraint "${conname}", add constraint "${conname}" foreign key ("${attname}") references @"料件"(id) on delete ${rule}`) }
  const lines = async () => (await q(`select "上層" || '-' || "用料" as l from @"用料表" where "上層" > 100 or "用料" > 100 order by 1`)).rows.map((r) => r.l).filter(Boolean)
  try {
    for (const rule of ['cascade', 'set null']) {
      await use(rule)
      await q(`insert into @"料件" (id, "品名") overriding system value values (101, '甲'), (102, '乙'), (103, '丙'); insert into @"用料表" ("上層", "用料", "用量") values (101, 102, 1), (103, 101, 1)`)
      const gone = await send('POST', `${P}/changes`, { remove: ['101'] })
      expect(gone.status, rule).toBe(200)
      const added = await send('POST', `${T}/rows`, { values: line(102, 103, 1) })
      expect(added.status, rule).toBe(200)
      const back = await send('POST', `${P}/changes`, gone.body.undo)
      expect([rule, back.status, back.body.error]).toEqual([rule, 409, expect.stringContaining('繞一圈')])
      expect(await lines(), rule).toEqual(['102-103'])
      await send('POST', `${T}/changes`, { remove: [added.body.id] })
      expect((await send('POST', `${P}/changes`, gone.body.undo)).status, rule).toBe(200)
      expect(await lines(), rule).toEqual(['101-102', '103-101'])
      await q(`delete from @"用料表" where "上層" > 100 or "用料" > 100; delete from @"料件" where id > 100`)
    }
  } finally { await use('set null') }
})

test('負責人救回別人刪的、合併後把看不到的用量改回來，會繞一圈的也擋下，不說看不到的是什麼', async () => {
  const P = at('tables', '料件'), T = at('tables', '用料表'), q = async (sql: string) => (await pool.query(sql.replaceAll('@', `${SCHEMA}.`))).rows
  const state = async () => [(await q('select id from @"料件" where id > 100 order by 1')).map((r) => r.id), (await q('select "上層" || \'-\' || "用料" as l from @"用料表" where "上層" > 100 or "用料" > 100 order by 1')).flatMap((r) => r.l ?? [])]
  const clear = () => q('delete from @"用料表" where "上層" > 100 or "用料" > 100 or "上層" is null or "用料" is null; delete from @"料件" where id > 100')
  const { auth } = made, { body: { token } } = await send('POST', at('members'), { email: 'keeper@example.com', access: 'edit' })
  cookies.keeper = `tabloom_session=${(await auth.acceptInvite(token, 'test-password-3')).token}`
  const keeper = (await send('GET', at('members'))).body.members.find((m: { email: string }) => m.email === 'keeper@example.com').userId
  await send('PUT', at('tables', '料件', 'check'), { every: 90, who: 'keeper@example.com' })
  try {
    await q('insert into @"料件" (id, "品名") overriding system value values (101, \'甲\'), (102, \'乙\'), (103, \'丙\'); insert into @"用料表" ("上層", "用料", "用量") values (101, 102, 1), (103, 101, 1)')
    expect((await send('POST', `${P}/changes`, { remove: ['101'] })).status).toBe(200)
    const added = await send('POST', `${T}/rows`, { values: line(102, 103, 1) })
    const [kept] = (await send('GET', `${P}/trash`, undefined, 'keeper')).body, rescue = () => send('POST', `${P}/changes`, { restore: [kept.id], whole: true }, 'keeper')
    expect(kept).toMatchObject({ label: '甲', by: 'owner@example.com' })
    const back = await rescue()
    expect([back.status, back.body.error]).toEqual([409, expect.stringContaining('繞一圈')])
    expect(await state()).toEqual([[102, 103], ['102-103']])
    await send('POST', `${T}/changes`, { remove: [added.body.id] })
    expect((await rescue()).status).toBe(200)
    expect(await state()).toEqual([[101, 102, 103], ['101-102', '103-101']])
    await clear()

    // 看不到用料表的人合併料件：連結由系統改，合併的當下與復原時都不能繞一圈。
    expect((await send('PUT', at('members', keeper, 'limits', '用料表'), { match: 'all', filters: [], hidden: true })).status).toBe(200)
    await q('insert into @"料件" (id, "品名") overriding system value values (101, \'甲\'), (102, \'乙\'), (103, \'甲\'), (104, \'丁\'); insert into @"用料表" ("上層", "用料", "用量") values (101, 102, 1), (102, 103, 1)')
    const merge = () => send('POST', `${P}/merge`, { keep: '101', remove: ['103'], values: { 品名: '甲' } }, 'keeper')
    const stopped = async (run: () => ReturnType<typeof send>) => {
      const before = await state(), res = await run()
      expect([res.status, JSON.stringify(res.body).match(/用料表|乙|丁|→/)?.[0], await state()]).toEqual([409, undefined, before])
    }
    await stopped(merge)
    await q('delete from @"用料表" where "上層" > 100; insert into @"用料表" ("上層", "用料", "用量") values (103, 102, 1), (104, 103, 1)')
    const done = await merge()
    expect([done.status, await state()]).toEqual([200, [[101, 102, 104], ['101-102', '104-101']]])
    // 別的程式直接寫入的，把連結改回來就會繞成一圈。
    await q('insert into @"用料表" ("上層", "用料", "用量") values (102, 104, 1)')
    const undo = () => send('POST', `${P}/changes`, done.body.undo, 'keeper')
    await stopped(undo)
    await q('delete from @"用料表" where "上層" = 102')
    expect([(await undo()).status, await state()]).toEqual([200, [[101, 102, 103, 104], ['103-102', '104-103']]])
  } finally { await clear() }
})

test('兩個人同時各加一半，只有一個存得進去', async () => {
  const T = at('tables', '用料表'), both = await Promise.all([send('POST', `${T}/rows`, { values: line(9, 11, 1) }), send('POST', `${T}/rows`, { values: line(11, 9, 1) })])
  expect(both.map((r) => r.status).toSorted()).toEqual([200, 409])
  const ok = both.find((r) => r.status === 200)!
  await send('POST', `${T}/changes`, { remove: [ok.body.id] })
})

test('別的程式直接寫進資料庫的圈，打開時說出來，不給數字；圈裡的還改得了', async () => {
  await pool.query(`insert into ${SCHEMA}."用料表" ("上層", "用料", "用量") values (8, 2, 1)`)
  for (const up of [false, true]) {
    const t = await tree(1, up)
    if (up) { expect(t.parts).toEqual([]); continue }
    expect(t.loop!.map((l) => l.label).toSorted()).toEqual(['主軸組', '軸承', '轉子組'].toSorted())
    expect(t.parts.every((p) => p.total === null)).toBe(true)
  }
  expect((await tree(8, true)).loop!.map((l) => l.label).toSorted()).toEqual(['主軸組', '軸承', '轉子組'].toSorted())
  const { rows: [bad] } = await pool.query(`select id::text from ${SCHEMA}."用料表" where "上層" = 8`), T = at('tables', '用料表')
  expect((await send('POST', `${T}/changes`, { update: [{ id: bad.id, values: { 備註: '查過了' } }] })).status).toBe(200)
  expect((await send('POST', `${T}/rows`, { values: line(4, 9, 1) })).status).toBe(200)
  expect((await send('POST', `${T}/changes`, { update: [{ id: bad.id, values: { 用料: '11' } }] })).status).toBe(200)
  expect((await tree(1)).loop).toBeNull()
  await pool.query(`delete from ${SCHEMA}."用料表" where "上層" = 8 or ("上層" = 4 and "用料" = 9)`)
})

test('沒填用量的說出來，合計標成不完整', async () => {
  await pool.query(`update ${SCHEMA}."用料表" set "用量" = null where "上層" = 4 and "用料" = 10`)
  const t = await tree(1)
  expect([t.blank, t.parts.find((p) => p.label === '螺栓')]).toEqual([1, expect.objectContaining({ total: '8', short: true })])
  expect(t.parts.find((p) => p.label === '軸承')!.short).toBeUndefined()
  await pool.query(`update ${SCHEMA}."用料表" set "用量" = 4 where "上層" = 4 and "用料" = 10`)
})

test('看不到的料和它下面的不列、不說；整欄藏起來就沒有結構', async () => {
  const limit = (table: string, body: object) => send('PUT', at('members', reader, 'limits', table), body)
  expect((await limit('料件', { match: 'all', filters: [{ field: '品名', op: 'isNot', value: '主軸組' }] })).status).toBe(200)
  const t = await tree(1, false, 'reader')
  expect(t.partial).toBe(true)
  expect(JSON.stringify(t)).not.toMatch(/主軸|軸承/)
  expect(totals(t, true)).toEqual({ 葉輪: '2', 泵殼: '1', 螺栓: '12', 底板: '1', 潤滑脂: '0.2' })
  // 看不到的和根本沒有的，說法一樣；名稱也不會從清單、問問看漏出來。
  const hidden = await send('GET', at('tables', '料件', 'rows', '5', 'bom'), undefined, 'reader')
  expect(hidden).toEqual(await send('GET', at('tables', '料件', 'rows', '999', 'bom'), undefined, 'reader'))
  expect((await send('GET', `${at('tables', '料件', 'bom')}?search=P-105`, undefined, 'reader')).body.total).toBe(0)
  for (const q of ['P-105 的結構', 'P-105 用在哪些成品', '離心泵要用幾個 P-105']) expect(JSON.stringify(await ask(q, 'reader')), q).not.toMatch(/主軸|軸承/)
  expect((await ask('離心泵的結構', 'reader')).bom!.notes).toEqual(['只算你看得到的資料'])
  expect((await limit('料件', { match: 'all', filters: [] })).status).toBe(200)
  expect((await limit('用料表', { match: 'all', filters: [], hidden: true })).status).toBe(200)
  const none = await send('GET', at('tables', '料件', 'rows', '1', 'bom'), undefined, 'reader')
  expect([none.status, none.body.error.includes('用料表')]).toEqual([404, false])
  expect((await limit('用料表', { match: 'all', filters: [] })).status).toBe(200)
})

const ask = async (question: string, who?: string) => { const { status, body } = await send('POST', at('ask'), { question }, who); expect(status, JSON.stringify(body)).toBe(200); return body as Answer }
test('問問看：說得出是哪個料件就用同一個算法回答；說不出來就請他挑', async () => {
  expect((await ask('離心泵的結構')).bom).toMatchObject({ row: '1', up: false, say: '做 1 個「離心泵」，往下共 3 層，最底層總共要 7 種：', notes: [], items: expect.arrayContaining([{ id: '10', name: '螺栓', total: '12 個' }, { id: '12', name: '潤滑脂', total: '0.3 公斤' }]) })
  expect((await ask('做 50 台離心泵要哪些料？')).bom).toMatchObject({ n: '50', items: expect.arrayContaining([{ id: '10', name: '螺栓', total: '600 個' }]) })
  expect((await ask('離心泵要用幾個螺栓')).bom!.say).toBe('做 1 個「離心泵」，總共要「螺栓」12 個。')
  expect((await ask('生產 1,200 台 P-101 總共需要多少 P-110')).bom!.say).toBe('做 1,200 個「離心泵」，總共要「螺栓」14,400 個。')
  expect((await ask('螺栓用在哪些成品')).bom).toMatchObject({ up: true, say: '「螺栓」往上共 2 層，最上層有 1 種，每一個總共用：', items: [{ name: '離心泵', total: '12 個' }] })
  expect((await ask('軸承和底板有沒有用到，要幾個')).bom!.say).toContain('沒有用到對方')
  expect((await ask('組的結構')).bom!.names!.map((x) => x.name).toSorted()).toEqual(['底座組', '主軸組', '殼體組', '轉子組'].toSorted())
  // 沒有提到料件的，照平常的方式查。
  for (const q of ['單位是公斤的有哪些', '料件有幾種', '螺栓的料號是多少']) expect((await ask(q)).bom, q).toBeUndefined()
})

test('AI：展開、只問一種、反查、核對數字，都是同一個算法', async () => {
  const key = (await send('POST', at('keys'), { name: '分析', tables: ['料件', '用料表'] })).body.token as string
  expect(key).toBeTruthy()
  const call = async (path: string, payload?: object) => { const r = await made.app.inject({ method: payload ? 'POST' : 'GET', url: `/api/v1${path}`, payload, headers: { host: 'localhost:3000', authorization: `Bearer ${key}` } }); return { status: r.statusCode, body: r.json() } }
  const bom = (body: object) => call(`/tables/${encodeURIComponent('料件')}/query`, { structure: body })
  const listed = (await call('/tables')).body.tables as { name: string; description?: string }[]
  expect(listed.find((t) => t.name === '用料表')!.description).toContain('structure')
  const whole = (await bom({ start: '離心泵', quantity: 50 })).body
  expect(whole).toMatchObject({ levels: 3, kinds: 11, endCount: 7, start: { id: '1', code: 'P-101' } })
  expect(whole.summary).toContain('做 50 個「離心泵」（P-101）往下共 3 層、11 種')
  expect(whole.lowest).toContainEqual(expect.objectContaining({ name: '螺栓', total: 600, places: 2, unit: '個' }))
  expect(whole.tree).toHaveLength(13)
  expect(whole.tree.slice(0, 3).map((t: { name: string; level: number; under: string }) => [t.level, t.under, t.name])).toEqual([[1, '離心泵', '轉子組'], [2, '轉子組', '葉輪'], [2, '轉子組', '主軸組']])
  expect(decodeURIComponent(new URL(whole.link).hash)).toContain('料件?bom=用料表&row=1&n=50')
  expect((await bom({ start: 'p-101', only: '軸承' })).body).toMatchObject({ used: true, item: { total: 2 }, usedBy: [{ under: '主軸組', each: 2 }] })
  expect((await bom({ start: '主軸組', only: '螺栓' })).body).toMatchObject({ used: false })
  expect((await bom({ start: '螺栓', direction: 'up' })).body).toMatchObject({ topmost: [{ name: '離心泵', total: 12 }], kinds: 3 })
  expect((await bom({ start: '心泵' })).body.error).toContain('名稱有點像的：「離心泵」（P-101）id 1')
  expect((await bom({ start: '沒有這個' })).body.error).toBe('在「料件」查不到「沒有這個」：可能寫錯、已經刪除，或沒有開放給你看。')
  const check = (answer: string, structure: object, text: string) => call('/answers/check', { answer, question: '做 50 台離心泵要幾個螺栓', numbers: [{ text, table: '料件', structure }, ...(answer.includes('50 台') ? [{ text: '50 台', given: true }] : [])] })
  expect((await check('做 50 台總共要 600 個螺栓。', { start: '離心泵', quantity: 50, only: '螺栓' }, '600 個')).body.ok).toBe(true)
  expect((await check('做 50 台總共要 400 個螺栓。', { start: '離心泵', quantity: 50, only: '螺栓' }, '400 個')).body).toMatchObject({ ok: false, problems: [{ actual: '600' }] })
  expect((await check('一共 11 種料。', { start: '離心泵', what: 'kinds' }, '11 種')).body.ok).toBe(true)
  // 一份清單只寫一項依據，其他的照名稱核對；有一個寫錯就不通過。
  const list = (bolts: number) => check(`離心泵最底層有 7 種：葉輪 2 個、主軸 1 個、軸承 2 個、潤滑脂 0.3 公斤、泵殼 1 個、螺栓 ${bolts} 個、底板 1 個。`, { start: '離心泵', what: 'ends' }, '7 種')
  expect((await list(12)).body).toMatchObject({ ok: true, checked: expect.arrayContaining([expect.objectContaining({ text: '螺栓 12 個'.slice(0, 5), actual: '12' })]) })
  expect((await list(8)).body.ok).toBe(false)
  expect((await check('離心泵沒有用到這個。', { start: '主軸組', what: 'unused', only: '螺栓' }, '沒有用到')).body.ok).toBe(true)
  expect((await check('離心泵沒有用到這個。', { start: '離心泵', what: 'unused', only: '螺栓' }, '沒有用到')).body.ok).toBe(false)
  expect((await call(`/tables/${encodeURIComponent('料件')}/query`, { structure: { start: '離心泵' }, limit: 3 })).status).toBe(400)
  expect((await check('殼體組每個用 8 個螺栓。', { start: '離心泵', what: 'each', under: '殼體組', only: '螺栓' }, '8 個')).body.ok).toBe(true)
})

test('從欄位名稱認出哪一邊是上層；認不出來就不猜', () => {
  const field = (name: string, kind: Field['kind'] = 'link', note?: string): Field => ({ name, kind, note, pgType: 'int', primaryKey: false, readonly: false, required: false, ...(kind === 'link' && { linkTable: '料件' }) })
  const table = (...fields: Field[]) => ({ name: '用料', primaryKey: 'id', fields } as Table), parts = { name: '料件', primaryKey: 'id', fields: [] as Field[] } as Table
  const sides = (...fields: Field[]) => { const b = bomIn(table(...fields), [parts]); return b && [b.parent.name, b.child.name, b.qty.name] }
  const n = field('用量', 'number')
  expect(sides(field('元件'), field('成品'), n)).toEqual(['成品', '元件', '用量'])
  expect(sides(field('半成品'), field('上層料件'), field('數量', 'number'))).toEqual(['上層料件', '半成品', '數量'])
  expect(sides(field('母件'), field('子件'), field('替代料'), n)).toEqual(['母件', '子件', '用量'])
  expect(sides(field('甲'), field('乙', 'link', '也叫：用料'), n)).toEqual(['甲', '乙', '用量'])
  expect(sides(field('甲'), field('乙'), n)).toBeNull()
  expect(sides(field('元件'), field('替代料'), n)).toBeNull()
  expect(sides(field('上層'), field('用料'))).toBeNull()
})

/** 另一種算法：在資料庫裡把每一條路都走一遍再加總。 */
const byPaths = async (root: number, up: boolean) => {
  const [a, b] = up ? ['用料', '上層'] : ['上層', '用料']
  const { rows } = await pool.query(`with recursive w(id, q) as (select $1::int, 1::numeric union all select e."${b}", w.q * e."用量" from w join ${SCHEMA}."用料表" e on e."${a}" = w.id)
    select 'N' || id as label, trim_scale(sum(q))::text as total from w where id <> $1 group by id`, [root])
  return Object.fromEntries(rows.map((r) => [r.label, r.total]))
}
test('算得對：隨機產生 20 份結構，往下與反查都和逐條路加總完全相同', { timeout: 120_000 }, async () => {
  let seed = 7, checked = 0
  const rand = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n }
  for (let round = 0; round < 20; round++) {
    const size = 40, lines: [number, number, number][] = []
    for (let up = 1; up < size; up++) for (let k = rand(4); k > 0; k--) lines.push([up, up + 1 + rand(size - up), (rand(500) + 1) / [1, 10, 100][rand(3)]!])
    await fill(lines, size)
    for (const [id, up] of [[1, false], [2, false], [3, false], [40, true], [39, true], [30, true]] as const) {
      const got = totals(await tree(id, up)), want = await byPaths(id, up)
      expect(got).toEqual(want)
      checked += Object.keys(want).length
    }
  }
  expect(checked).toBeGreaterThan(1000)
  console.log(`比對了 ${checked} 個合計`)
})

test('夠快：10 層、6 萬筆用料，打開最大的成品與反查都在 1 秒內', { timeout: 120_000 }, async () => {
  // 每一層 1,000 個料，每個用下一層的 6 或 7 個；路徑有上億條，但每個料只算一次。
  const lines: [number, number, number][] = []
  for (let level = 0; level < 9; level++) for (let i = 0; i < 1000; i++) for (let k = 0; k < (level < 6 ? 7 : 6); k++) lines.push([level * 1000 + i + 1, (level + 1) * 1000 + (i * 7 + k * 13) % 1000 + 1, k + 1])
  await fill(lines, 10_000)
  expect(lines.length).toBe(60_000)
  const took: number[] = []
  let most = 0
  for (const [id, up] of [[1, false], [9_999, true], [1, false]] as const) { const from = performance.now(), t = await tree(id, up); took.push(Math.round(performance.now() - from)); most = Math.max(most, t.lines.length); expect(Math.max(...t.parts.map((p) => p.level))).toBe(9) }
  const T = at('tables', '用料表'), from = performance.now()
  expect((await send('POST', `${T}/rows`, { values: line(9_500, 1, 1) })).status).toBe(409)
  took.push(Math.round(performance.now() - from))
  console.log(`展開 ${took[0]}、${took[2]} ms（${most.toLocaleString()} 筆），反查 ${took[1]} ms，擋下繞一圈 ${took[3]} ms`)
  expect(Math.max(...took)).toBeLessThan(1000)
})

test('很長的一串與很長的一圈也算得完', () => {
  const chain = Array.from({ length: 50_000 }, (_, i): BomLine => ({ row: String(i), from: String(i), to: String(i + 1), qty: '1', unit: null }))
  expect(sumBom('0', chain).sums.get('50000')).toMatchObject({ total: '1', level: 50_000 })
  expect(sumBom('0', [...chain, { row: 'x', from: '50000', to: '0', qty: '1', unit: null }]).loop).toHaveLength(50_001)
  expect([times('0.1', '3'), times('-1.50', '2'), times(null, '2'), times('12', '0')]).toEqual(['0.3', '-3', null, '0'])
})
