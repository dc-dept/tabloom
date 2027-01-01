import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { DatabaseContents, KeyChange, KeyPreview, Row } from '../shared/types.ts'
import type { Basis, Found, Original, Piece, Shelf } from '../shared/row/originals.ts'
import { CARD_FIELDS, CARD_STEPS } from '../shared/learn/cards.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'
import { Originals } from '../server/row/originals.ts'
import { readApart } from '../server/row/reading.ts'
import { signed, storeFromEnv } from '../server/row/store.ts'

// 原檔：誰看得到、每人放多少、讀出來對不對、找不找得到，以及從對話把檔案與圖片放進表裡。內容都是虛構的。會清空測試資料庫，說明見 api.test.ts。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_originals'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)

let made: Awaited<ReturnType<typeof createApp>>
const cookie: Record<string, string> = {}
const ids: Record<string, string> = {}
let db: string
/** 都能改表：all 看得到全部，part 只看得到山海的訂單，hide 看不到單價，none 看不到訂單。 */
const WHO = ['oall', 'opart', 'ohide', 'onone', 'oview'] as const

const raw = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, payload?: object, who = 'owner', app = made.app) =>
  app.inject({ method, url: encodeURI(`/api/databases${path}`), payload, headers: { host: 'localhost:3000', ...(cookie[who] && { cookie: cookie[who] }) } })
const at = (path: string) => `/${db}${path}`
async function ok<T = any>(...args: Parameters<typeof raw>): Promise<T> {
  const res = await raw(...args)
  expect([res.statusCode, res.statusCode === 200 ? '' : res.body]).toEqual([200, ''])
  return res.json()
}
const fails = async (...args: Parameters<typeof raw>) => { const res = await raw(...args); return [res.statusCode, res.json().error as string] }
const keep = async (name: string, data: Buffer | string, who?: string, app?: typeof made.app) => (await ok<{ id: string }>('POST', at('/originals'), { name, data: Buffer.from(data).toString('base64') }, who, app)).id
const shelf = (who?: string, table?: string) => ok<Shelf>('GET', at(`/originals${table ? `?table=${table}` : ''}`), undefined, who)
const text = async (id: string, who?: string) => (await ok<{ file: Original; pieces: Piece[] }>('GET', at(`/originals/${id}`), undefined, who))
const find = async (search: string, who?: string) => (await ok<{ found: Found[] }>('POST', at('/originals/find'), { search }, who)).found
const all = { match: 'all', filters: [], sorts: [], search: '', limit: 100, offset: 0 }
const rows = async (table: string, who?: string) => (await ok<{ rows: Row[] }>('POST', at(`/tables/${table}/query`), all, who)).rows
const fixture = (name: string) => readFileSync(new URL(`fixtures/${name}`, import.meta.url))
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

const clean = async () => {
  const { rows } = await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(${WHO.join('|')})_'`)
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
  for (const r of rows) await dropRole(pool, r.rolname)
}

beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  await clean()
  await pool.query(`create schema ${SCHEMA}`)
  made = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  for (const who of ['owner', ...WHO, 'stranger']) cookie[who] = `tabloom_session=${(await made.auth.acceptInvite(await made.auth.invite(`${who}@example.com`, who === 'owner'), 'correct horse battery')).token}`
  db = (await ok('POST', '', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  for (const who of WHO) await ok('POST', at('/members'), { email: `${who}@example.com`, access: who === 'oview' ? 'view' : 'edit' })
  for (const m of (await ok('GET', at('/members'))).members) ids[m.email.split('@')[0]] = m.userId
  await ok('POST', at('/tables'), { name: '零件', fields: [{ name: '品名', kind: 'text' }, { name: '照片', kind: 'image' }, { name: '規格書', kind: 'file' }, { name: '庫存', kind: 'number' }] })
  await ok('POST', at('/tables'), { name: '訂單', fields: [{ name: '單號', kind: 'text' }, { name: '客戶', kind: 'text' }, { name: '單價', kind: 'number' }] })
  const limit = (who: string, more: object) => ok('PUT', at(`/members/${ids[who]}/limits/訂單`), { match: 'all', filters: [], ...more })
  await limit('opart', { filters: [{ field: '客戶', op: 'is', value: '山海' }] })
  await limit('ohide', { columns: { 單價: 'hide' } })
  await limit('onone', { hidden: true })
}, 60_000)
afterAll(async () => { await clean(); await made.app.close(); await pool.end() })

test('每一種檔案讀出來的內容都對，而且知道在哪一張工作表、哪一頁', async () => {
  const flat = (p: Piece[]) => p.map((x) => `${x.title}${x.head ?? ''}${x.body}`).join('').replace(/\s/g, '')
  const LINES = ['P-101 離心泵規格說明（示範資料）', '額定流量每小時 120 立方公尺，揚程 45 公尺，轉速 1750 rpm。', '保固期限為交貨後十八個月，不含耗材。', '若振動值超過 7.1 mm/s，請停機檢查軸承與對心。']
  for (const name of ['pump.docx', 'pump.pdf', 'pump.pptx']) {
    const { pieces } = await readApart(fixture(name), name)
    for (const line of LINES) expect(flat(pieces), `${name} ${line}`).toContain(line.replace(/\s/g, ''))
    if (name !== 'pump.docx') expect(pieces.at(-1)!.title).toMatch(/^第 \d+ [頁張]$/)
  }
  expect(flat((await readApart(fixture('pump.docx'), 'pump.docx')).pieces)).toContain('葉輪|不鏽鋼316|1')
  const sheet = (await readApart(fixture('orders.xlsx'), 'orders.xlsx')).pieces
  expect(sheet.find((p) => p.body.includes('SO-1150'))).toMatchObject({ title: '訂單', head: '訂單編號 | 客戶 | 品名 | 數量 | 單價 | 交期' })
  expect(sheet.map((p) => p.body).join('\n')).toContain('SO-1150 | 山海 | 軸封 | 1051 | 1875.25 | 2026-05-31')
  expect((await readApart(Buffer.from('<style>x{}</style><p>甲</p><script>壞()</script>乙'), 'a.html')).pieces.map((p) => p.body)).toEqual(['甲\n乙'])
  await expect(readApart(Buffer.from('不是 zip'), 'a.docx')).rejects.toThrow()
}, 60_000)

test('一個人放多少以實際大小算，差一個位元組也準；清掉就還回來，別人的不受影響', async () => {
  const { app } = made, small = new Originals(pool, { quota: 100 }), seat = { database: db, user: ids.oall! }
  const first = await small.add(seat, '甲.bin', Buffer.alloc(60, 1), null)
  await expect(small.add(seat, '乙.bin', Buffer.alloc(41, 2), null)).rejects.toThrow('放不下了')
  const second = await small.add(seat, '乙.bin', Buffer.alloc(40, 2), null)
  // 同一份再傳一次不重複算。
  expect(await small.add(seat, '甲.bin', Buffer.alloc(60, 1), null)).toBe(first)
  expect((await shelf('oall')).used).toBe(100)
  // 同時傳好幾份也不會一起超過。
  await ok('POST', at(`/originals/${second}/clear`), {}, 'oall')
  const rush = await Promise.allSettled([3, 4, 5, 6].map((n) => small.add(seat, `${n}.bin`, Buffer.alloc(30, n), null)))
  expect(rush.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
  await expect(small.add({ ...seat, user: ids.opart! }, '丙.bin', Buffer.alloc(100, 7), null)).resolves.toBeTruthy()
  for (const who of ['oall', 'opart']) for (const f of (await shelf(who)).files) await ok('POST', at(`/originals/${f.id}/clear`), {}, who)
  expect(await shelf('oall')).toMatchObject({ files: [], used: 0 })
  // 只能看的人不能傳；空的、太大的都說清楚。
  expect(await fails('POST', at('/originals'), { name: 'a.txt', data: 'YQ==' }, 'oview', app)).toEqual([403, '你只能看，不能上傳檔案。'])
  expect((await fails('POST', at('/originals'), { name: 'a.txt', data: '' }))[1]).toContain('空的')
})

const PLAN = '單號,客戶,單價\nA-1,山海,120\nB-7,青田,9999\n'
const importAs = async (who: string, original?: string) => {
  const body = { fields: ['單號', '客戶', '單價'], rows: [['A-1', '山海', '120'], ['B-7', '青田', '9999']], match: '單號', file: '報價.csv', timeZone: 'Asia/Taipei', ...(original && { original }) }
  await ok('POST', at('/tables/訂單/import'), { ...body, check: true }, who)
  return ok('POST', at('/tables/訂單/import'), { ...body, check: false }, who)
}

test('看得到整張表的人才拿得到整份原檔；每一種人、每一個 API 都試過', async () => {
  const id = await keep('報價.csv', PLAN, 'oall')
  // 還沒放進任何表：只有自己看得到，管理者也不行。
  expect(await fails('GET', at(`/originals/${id}`))).toEqual([404, '找不到這個檔案，可能已經清掉，或你現在看不到它。'])
  await importAs('oall', id)
  const [shan, qing] = (await rows('訂單')).map((r) => r.id!) as [string, string]
  const sees = async (who: string) => {
    const got = await Promise.all([raw('GET', at(`/originals/${id}`), undefined, who), raw('GET', at(`/originals/${id}/content`), undefined, who)])
    const listed = (await raw('GET', at('/originals?table=訂單'), undefined, who)), found = (await find('青田 9999', who)).some((f) => f.file.id === id)
    return [...got.map((r) => r.statusCode === 200), listed.statusCode === 200 && listed.json().files.some((f: Original) => f.id === id), found]
  }
  const yes = [true, true, true, true], no = [false, false, false, false]
  expect({ owner: await sees('owner'), oall: await sees('oall'), oview: await sees('oview'), opart: await sees('opart'), ohide: await sees('ohide'), onone: await sees('onone') })
    .toEqual({ owner: yes, oall: yes, oview: yes, opart: no, ohide: no, onone: no })
  expect((await raw('GET', at(`/originals/${id}`), undefined, 'stranger')).statusCode).not.toBe(200)
  // 看不到與不存在，說的一字不差。
  expect(await fails('GET', at(`/originals/${id}`), undefined, 'opart')).toEqual(await fails('GET', at('/originals/999999'), undefined, 'opart'))
  // 每一筆查得到是從哪一份來的；看不到整份的只知道檔名，有看不到的欄位或看不到那一筆的什麼都沒有。
  const basis = async (row: string, who: string) => { const r = await raw('GET', at(`/tables/訂單/rows/${row}/originals`), undefined, who); return r.statusCode === 200 ? (r.json() as Basis[]).map((b) => [b.name, b.whole]) : r.statusCode }
  expect([await basis(shan, 'owner'), await basis(shan, 'opart'), await basis(shan, 'ohide'), await basis(qing, 'opart'), await basis(shan, 'onone')]).toEqual([[['報價.csv', true]], [['報價.csv', false]], [], 404, 404])
  // 別人不能清，也不能拿別人的原檔說是自己的依據。
  expect((await fails('POST', at(`/originals/${id}/clear`), {}, 'owner'))[0]).toBe(404)
  // 下載不會在 tabloom 的網址上打開，內容和傳上來的一樣。
  const got = await raw('GET', at(`/originals/${id}/content`), undefined, 'oview')
  expect([got.headers['content-type'], got.headers['content-disposition'], got.headers['x-content-type-options'], got.body]).toEqual(['application/octet-stream', 'attachment', 'nosniff', PLAN])

  // 權限收回後，下一次就看不到；給回來又看得到。
  await ok('PUT', at(`/members/${ids.oview}/limits/訂單`), { match: 'all', filters: [{ field: '客戶', op: 'is', value: '山海' }] })
  expect(await sees('oview')).toEqual(no)
  await ok('PUT', at(`/members/${ids.oview}/limits/訂單`), { match: 'all', filters: [] })
  expect(await sees('oview')).toEqual(yes)

  // 刪掉又復原，出處跟著回來；清掉原檔之後，資料與檔名還在，內容與段落都沒有了。
  const gone = await ok('POST', at('/tables/訂單/changes'), { remove: [shan] })
  expect(await basis(shan, 'owner')).toBe(404)
  await ok('POST', at('/tables/訂單/changes'), gone.undo)
  expect(await basis(shan, 'owner')).toEqual([['報價.csv', true]])
  await ok('POST', at(`/originals/${id}/clear`), {}, 'oall')
  expect([await basis(shan, 'owner'), (await rows('訂單')).length, await find('青田 9999', 'oall')]).toEqual([[['報價.csv', false]], 2, []])
  expect((await shelf('oall')).files[0]).toMatchObject({ id, tables: [{ name: '訂單', rows: 2 }], cleared: expect.any(String) })
  expect((await pool.query('select data is null as gone, (select count(*)::int from tabloom.original_parts where original_id = o.id) as parts from tabloom.originals o where id = $1', [id])).rows).toEqual([{ gone: true, parts: 0 }])
}, 60_000)

test('寬表只看得到幾筆的人，放進寬表或它的明細表的檔案都拿不到整份，也找不到別筆的內容', async () => {
  await ok('POST', at('/tables'), { name: '備料', fields: [{ name: '料號', kind: 'text' }, { name: '1月', kind: 'number' }, { name: '2月', kind: 'number' }] })
  const add = async (料號: string) => (await ok<{ id: string }>('POST', at('/tables/備料/rows'), { values: { 料號, '1月': 1, '2月': 2 } })).id
  const screw = await add('螺絲')
  await add('密料')
  const { columns, dated, by, values, name: detail } = await ok('POST', at('/tables/備料/spread/suggest'), { fields: ['1月', '2月'] })
  await ok('POST', at('/tables/備料/spread'), { columns, dated, by, values, name: detail })
  for (const who of ['oview', 'oall']) await ok('PUT', at(`/members/${ids[who]}/limits/備料`), { match: 'all', filters: who === 'oview' ? [{ field: '料號', op: 'is', value: '螺絲' }] : [] })
  const put = async (table: string, fields: string[], list: string[][], name: string) => {
    const id = await keep(name, [fields, ...list].map((r) => r.join(',')).join('\n') + '\n')
    await ok('POST', at(`/tables/${table}/import`), { fields, rows: list, file: name, timeZone: 'Asia/Taipei', check: false, original: id })
    return id
  }
  const wide = await put('備料', ['料號'], [['螺帽'], ['密件甲']], '備料.csv')
  const contents = (await ok<DatabaseContents>('GET', at('/tables'))).tables.find((t) => t.name === detail)!, link = contents.fields.find((f) => f.linkTable === '備料')!.name, rest = contents.fields.filter((f) => !f.readonly && f.name !== link)
  const deep = await put(detail, [link, ...rest.map((f) => f.name)], [['密件甲', ...rest.map((f) => f.kind === 'number' ? '98765' : '1月')]], '明細.csv')
  const sees = async (who: string, id: string, what: string) => [...(await Promise.all([raw('GET', at(`/originals/${id}`), undefined, who), raw('GET', at(`/originals/${id}/content`), undefined, who)])).map((r) => r.statusCode === 200), (await find(what, who)).some((f) => f.file.id === id)]
  for (const [id, what] of [[wide, '密件甲'], [deep, '密件甲 98765']] as const) expect({ owner: await sees('owner', id, what), oall: await sees('oall', id, what), oview: await sees('oview', id, what) }).toEqual({ owner: [true, true, true], oall: [true, true, true], oview: [false, false, false] })
  // 看得到的那一筆照樣看得到；別筆的依據說的是找不到。
  const cell = (await rows(detail)).find((r) => r.values[link] !== screw && Object.values(r.values).some((v) => String(v) === '98765'))!
  expect((await raw('GET', at(`/tables/${detail}/rows/${cell.id}/originals`), undefined, 'oview')).statusCode).toBe(404)
  expect((await raw('GET', at(`/tables/備料/rows/${screw}/originals`), undefined, 'oview')).statusCode).toBe(200)
}, 60_000)

// ---- 從對話傳檔案與圖片 ----

const rpc = async (token: string, name: string, args: object) => {
  const res = await made.app.inject({ method: 'POST', url: '/mcp', payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, headers: { host: 'localhost:3000', authorization: `Bearer ${token}` } })
  const { content, structuredContent, isError } = res.json().result
  return { ...structuredContent, content, error: isError ? content[0].text as string : undefined }
}
const keyFor = async (who: string, tables: string[], write = true) => (await ok<{ token: string }>('POST', at('/my-keys'), { name: '我的助理', tables, write, create: write, days: 90 }, who)).token
const cells = (o: Record<string, string>) => Object.entries(o).map(([field, value]) => ({ field, value }))
const waiting = async (who: string) => (await ok<{ changes: KeyChange[] }>('GET', at('/my-keys'), undefined, who)).changes.find((c) => c.state === 'waiting')!

test('客戶管理：傳 Excel，AI 讀完整理成訂單，本人確認後才寫入，之後每一筆都查得到是檔案的哪一句', async () => {
  const token = await keyFor('oall', ['訂單', '零件'])
  const none = await rpc(token, 'find_files', {})
  expect([none.files, none.upload]).toEqual([[], `http://localhost:3000/#${db}?files=1`])
  const id = await keep('新訂單.csv', '單號,客戶,單價\nC-1,日日,350\nC-2,山海,80\n', 'oall')
  expect((await rpc(token, 'find_files', {})).files).toMatchObject([{ file: id, name: '新訂單.csv' }])
  const read = await rpc(token, 'open_file', { file: id })
  expect(read.text).toContain('C-1 | 日日 | 350')
  const before = (await rows('訂單')).length
  const sent = await rpc(token, 'add_rows', { table: '訂單', file: id, rows: [{ values: cells({ 單號: 'C-1', 客戶: '日日', 單價: '350' }), source: 'C-1 | 日日 | 350' }, { values: cells({ 單號: 'C-2', 客戶: '山海', 單價: '80' }), source: 'C-2 | 山海 | 80' }] })
  expect([sent.state, (await rows('訂單')).length]).toEqual(['waiting', before])
  const change = await waiting('oall'), shown = await ok<KeyPreview>('GET', at(`/ai-changes/${change.id}`), undefined, 'oall')
  expect([shown.files, shown.rows.map((r) => [r.files, r.source])]).toEqual([[{ id, name: '新訂單.csv', picture: false }], [[[id], 'C-1 | 日日 | 350'], [[id], 'C-2 | 山海 | 80']]])
  // 先同意一筆，另一筆晚點再決定，出處都還在。
  const half = await ok('POST', at(`/ai-changes/${change.id}/accept`), { skip: [1] }, 'oall')
  await ok('POST', at(`/ai-changes/${half.left}/accept`), {}, 'oall')
  const [c1, c2] = ['C-1', 'C-2'].map(async (n) => (await rows('訂單')).find((r) => r.values['單號'] === n)!.id!)
  expect((await ok<Basis[]>('GET', at(`/tables/訂單/rows/${await c1}/originals`))).map((b) => [b.name, b.quote])).toEqual([['新訂單.csv', 'C-1 | 日日 | 350']])
  // 只看得到山海的人：找得到抄進他那一筆的那一句，找不到日日的。
  expect((await find('C-2 山海', 'opart')).map((f) => [f.text, f.file.whole, f.rows])).toEqual([['C-2 | 山海 | 80', false, [{ table: '訂單', id: await c2 }]]])
  expect(await find('C-1 日日', 'opart')).toEqual([])
  expect(await find('C-2 山海', 'ohide')).toEqual([])
  // 改回去之後，出處也拿掉。
  await ok('POST', at(`/ai-changes/${half.left}/undo`), {}, 'oall')
  expect(await find('C-2 山海', 'opart')).toEqual([])
  const sheetText = (await rpc(token, 'query_table', { table: '訂單', filters: [{ field: '單號', op: 'is', value: 'C-1' }] })).rows
  expect(sheetText[0].values).toMatchObject({ 客戶: '日日', 單價: 350 })
}, 60_000)

test('零件管理：傳照片與規格書，放進表裡，再從對話叫出那一筆的圖與規格', async () => {
  const token = await keyFor('oall', ['零件'])
  const { value } = await ok('POST', at('/images'), { data: PNG.toString('base64') }, 'oall')
  const photo = (await ok('POST', at('/originals'), { name: '葉輪.png', data: PNG.toString('base64'), picture: value }, 'oall')).id
  const spec = await keep('泵規格.pdf', fixture('pump.pdf'), 'oall')
  const seen = await rpc(token, 'open_file', { file: photo })
  expect(seen.content[1]).toEqual({ type: 'image', data: PNG.toString('base64'), mimeType: 'image/png' })
  expect(JSON.stringify(seen.content[0])).not.toContain(PNG.toString('base64'))
  const wrong = await rpc(token, 'add_rows', { table: '零件', rows: [{ values: cells({ 品名: '葉輪', 照片: `檔案:${spec}` }) }] })
  expect(wrong.error).toContain('它不是圖片')
  const sent = await rpc(token, 'add_rows', { table: '零件', rows: [{ values: cells({ 品名: '葉輪', 照片: `檔案:${photo}`, 規格書: `檔案:${spec}`, 庫存: '4' }), source: '葉輪 4 個' }] })
  expect([sent.error, sent.state]).toEqual([undefined, 'waiting'])
  expect((await ok<KeyPreview>('GET', at(`/ai-changes/${(await waiting('oall')).id}`), undefined, 'oall')).files).toEqual([{ id: photo, name: '葉輪.png', picture: true }, { id: spec, name: '泵規格.pdf', picture: false }])
  await ok('POST', at(`/ai-changes/${(await waiting('oall')).id}/accept`), {}, 'oall')
  const row = (await rows('零件'))[0]!
  expect([row.values['照片'], row.values['規格書']]).toEqual([value, expect.stringMatching(/^tabloom:file\/[0-9a-f]{64}\/泵規格\.pdf$/)])
  // 別人的 AI 用他自己的權限也叫得出來；看不到那張表的叫不出來。
  const other = await keyFor('ohide', ['零件'], false)
  const pic = await rpc(other, 'open_file', { table: '零件', id: row.id, field: '照片' })
  expect([pic.content[1]?.type, pic.link]).toEqual(['image', `http://localhost:3000/#${db}/${encodeURIComponent('零件')}?row=${row.id}`])
  expect((await rpc(other, 'open_file', { table: '零件', id: row.id, field: '規格書' })).text).toContain('保固期限為交貨後十八個月')
  await ok('PUT', at(`/members/${ids.ohide}/limits/零件`), { match: 'all', filters: [], columns: { 照片: 'hide' } })
  expect((await rpc(other, 'open_file', { table: '零件', id: row.id, field: '照片' })).error).toBeTruthy()
  // 拿別人的檔案編號來放，和不存在的一樣。
  const thief = await keyFor('opart', ['零件'])
  const stolen = await rpc(thief, 'add_rows', { table: '零件', rows: [{ values: cells({ 品名: '偷', 照片: `檔案:${photo}` }) }] }), nothing = await rpc(thief, 'add_rows', { table: '零件', rows: [{ values: cells({ 品名: '偷', 照片: '檔案:99999' }) }] })
  expect(stolen.error).toBe(nothing.error)
  expect(stolen.error).toContain('找不到這個檔案')
}, 60_000)

test('名片：AI 建的是自己的草稿，打開就有圖庫；原圖跟著那一筆；同一支手機寫法不同也要本人看過；不是管理者也能分享給同事', async () => {
  const token = await keyFor('oall', []), { value } = await ok('POST', at('/images'), { data: PNG.toString('base64') }, 'oall')
  const photo = (await ok('POST', at('/originals'), { name: '名片.png', data: PNG.toString('base64'), picture: value }, 'oall')).id
  // 有照片時，怎麼整理名片會跟著清單一起給，不靠平台把整份說明給 AI 看。
  expect((await rpc(token, 'find_files', {})).cards).toContain(CARD_STEPS)
  const made = await rpc(token, 'create_table', { name: '我的名片', fields: Object.entries(CARD_FIELDS).map(([name, kind]) => ({ name, kind })) })
  expect([made.error, made.table]).toEqual([undefined, '我的名片'])
  const tables = async (who: string) => (await ok<DatabaseContents>('GET', at('/tables'), undefined, who)).tables
  expect((await tables('oall')).find((t) => t.name === '我的名片')!.views.map((v) => [v.kind, v.config.by])).toContainEqual(['gallery', '名片圖'])
  const sees = async () => { const found = []; for (const who of ['oall', 'oview', 'ohide']) if ((await tables(who)).some((t) => t.name === '我的名片')) found.push(who); return found }
  const add = async (values: Record<string, string>, files?: string[]) => {
    const sent = await rpc(token, 'add_rows', { table: '我的名片', rows: [{ values: cells(values), ...(files && { files }) }] }), { id } = await waiting('oall')
    const { rows: [one] } = await ok<KeyPreview>('GET', at(`/ai-changes/${id}`), undefined, 'oall')
    await ok('POST', at(`/ai-changes/${id}/accept`), {}, 'oall')
    return { state: sent.state, check: one!.check, files: one!.files }
  }
  expect(await add({ 姓名: '陳語安', 手機: '0900-000-233', Email: 'yuan@qinghe.example' }, [photo])).toEqual({ state: 'waiting', check: undefined, files: [photo] })
  expect((await add({ 姓名: 'Joanne Chen', 手機: '+886 900 000 233' })).check).toBe('表裡已經有「0900-000-233」')
  expect((await add({ 姓名: '安', Email: 'YUAN@qinghe.example' })).check).toBe('表裡已經有「yuan@qinghe.example」')
  const [first] = (await rows('我的名片', 'oall')).filter((r) => r.values['姓名'] === '陳語安')
  expect(await ok<Basis[]>('GET', at(`/tables/我的名片/rows/${first!.id}/originals`), undefined, 'oall')).toMatchObject([{ id: photo, name: '名片.png', picture: true }])

  const share = (people: string[], more: object = {}) => rpc(token, 'share_with', { people, access: 'view', tables: ['我的名片'], ...more })
  expect((await share(['stranger@example.com'])).error).toContain('還沒有在用這個資料庫')
  expect((await share(['oview@example.com'], { until: '2099-01-01' })).error).toContain('不能設期限')
  const { state, link } = await share(['OVIEW@example.com']), open = (who: string) => raw('POST', at('/ai-asks/open'), { ask: new URLSearchParams(link.split('?')[1]).get('change') }, who)
  expect([state, await sees()]).toEqual(['waiting', ['oall']])
  const asked = (await open('oall')).json()
  expect(asked).toMatchObject({ about: 'guests', table: '我的名片', people: [{ user: ids.oview, email: 'oview@example.com' }] })
  expect((await open('ohide')).statusCode).toBe(404)
  // 按「分享」時，畫面送出的就是這個；沒有分享的人還是看不到。
  await ok('PUT', at('/tables/我的名片/stage'), { draft: true, guests: asked.people.map((p: { user: string }) => p.user) }, 'oall')
  expect(await sees()).toEqual(['oall', 'oview'])
}, 60_000)

test('只開放幾張表的金鑰，讀不到自己放進別張表的檔案；共用的金鑰沒有檔案', async () => {
  const id = (await shelf('oall')).files.find((f) => f.name === '新訂單.csv')!.id
  const [orders, parts] = [await keyFor('oall', ['訂單'], false), await keyFor('oall', ['零件'], false)]
  expect((await rpc(orders, 'open_file', { file: id })).text).toContain('日日')
  expect((await rpc(parts, 'open_file', { file: id })).error).toBe('找不到這個檔案，可能已經清掉，或你現在看不到它。')
  expect(JSON.stringify(await rpc(parts, 'find_files', { search: '日日 350' }))).not.toContain('新訂單')
  expect(JSON.stringify(await rpc(parts, 'find_files', {}))).not.toContain('新訂單')
  const shared = (await ok('POST', at('/keys'), { name: '看板', tables: ['訂單'] })).token
  expect((await rpc(shared, 'find_files', {})).error).toContain('不是某個人')
  const v1 = await made.app.inject({ method: 'POST', url: '/api/v1/files/open', payload: { file: id }, headers: { host: 'localhost:3000', authorization: `Bearer ${orders}` } })
  expect([v1.statusCode, v1.json().text.includes('日日')]).toEqual([200, true])
})

test('用平常的問法找得到對的那一段：二十題至少十八題在前三名', async () => {
  const notes: [string, string][] = [['保固', '保固期限為交貨後十八個月，不含耗材與人為損壞。'], ['軸封', '機械軸封建議每 8000 小時更換一次，材質為碳化矽對石墨。'], ['振動', '振動值超過 7.1 mm/s 時應停機，檢查軸承與聯軸器對心。'], ['潤滑', '軸承箱使用 VG46 潤滑油，每三個月補充，每年全部更換。'],
    ['啟動', '啟動前先灌泵排氣，確認入口閥全開、出口閥關閉。'], ['停機', '長時間停機要排空泵殼內的液體，避免結冰或腐蝕。'], ['流量', '額定流量每小時 120 立方公尺，揚程 45 公尺。'], ['馬達', '馬達功率 22 kW，三相 380 V，防護等級 IP55。'], ['付款', '付款條件為月結六十天，逾期每日加收萬分之五。'], ['交貨', '標準品交期三週，客製品依圖面確認後八週。'],
    ['包裝', '木箱包裝，外箱標示毛重、淨重與吊點。'], ['驗收', '到貨後七日內完成驗收，逾期視同合格。'], ['退貨', '未拆封者十四日內可退貨，運費由買方負擔。'], ['塗裝', '外表塗裝為藍色環氧漆，膜厚 120 微米。'], ['溫度', '輸送液體溫度不可超過攝氏 105 度。'], ['噪音', '距離一公尺處噪音不超過 82 分貝。'], ['備品', '隨機附一組備用軸封與兩只 O 型環。'], ['聯絡', '售後服務專線週一至週五上午九點到下午六點。'], ['圖面', '外型圖圖號 DWG-3321-B，版次第三版。'], ['材質', '葉輪材質為不鏽鋼 316，泵殼為球墨鑄鐵。']]
  const QUESTIONS = ['保固多久', '軸封多久要換', '振動超過多少要停機', '潤滑油用哪一種', '啟動前要做什麼', '長時間停機要注意什麼', '額定流量是多少', '馬達功率多大', '付款條件是什麼', '客製品交期要幾週', '包裝外箱要標示什麼', '幾天內要完成驗收', '可以退貨嗎', '塗裝是什麼顏色', '液體溫度最高可以到幾度', '噪音有多大', '有附備用軸封嗎', '售後服務什麼時候有人接', 'DWG-3321-B 是什麼', '葉輪是什麼材質']
  for (const [i, [name, body]] of notes.entries()) await keep(`${i}-說明.txt`, `${name}說明\n${body}`, 'oall')
  await shelf('oall')
  for (const f of (await shelf('oall')).files) if (!f.cleared) await text(f.id, 'oall')
  // 另外二十題是規則寫好之後才出的，沒有照著調。
  const LATER: [string, number][] = [['保固期限算到哪一天', 0], ['耗材有在保固範圍嗎', 0], ['機械軸封的材質', 1], ['軸承和對心要怎麼檢查', 2], ['VG46 多久補充一次', 3], ['灌泵排氣的步驟', 4], ['冬天泵殼結冰怎麼辦', 5], ['揚程幾公尺', 6], ['馬達是幾伏特的 380 V 嗎', 7], ['IP55', 7],
    ['逾期付款會加收多少', 8], ['標準品交期', 9], ['木箱上有標淨重嗎', 10], ['逾期沒有驗收會怎樣', 11], ['退貨的運費誰付', 12], ['漆的膜厚', 13], ['攝氏 105 度', 14], ['幾分貝', 15], ['O 型環附幾個', 16], ['鑄鐵的是哪個零件', 19]]
  const later = await Promise.all(LATER.map(async ([q, n]) => (await find(q, 'oall')).slice(0, 3).some((f) => f.text.includes(notes[n]![1]))))
  expect(later.filter(Boolean).length, LATER.filter((_, i) => !later[i]).join('、')).toBeGreaterThanOrEqual(18)
  const hit = await Promise.all(QUESTIONS.map(async (q, i) => (await find(q, 'oall')).slice(0, 3).some((f) => f.text.includes(notes[i]![1]))))
  expect(hit.filter(Boolean).length, QUESTIONS.filter((_, i) => !hit[i]).join('、')).toBeGreaterThanOrEqual(18)
  // 沒有的就說沒有，不硬找一段出來。
  expect(await find('員工旅遊補助', 'oall')).toEqual([])
}, 60_000)

// ---- 換一種放法，都要能用 ----

const serve = async (answer: (method: string, url: string, body: Buffer) => [number, (Buffer | string)?]) => {
  const server: Server = createServer((req, res) => { const all: Buffer[] = []; req.on('data', (d: Buffer) => all.push(d)).on('end', () => { const [status, body] = answer(req.method!, req.url!, Buffer.concat(all)); res.writeHead(status).end(body) }) })
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done) })
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise((done) => { server.close(done); server.closeAllConnections() }) }
}

test('簽章和 AWS 文件的範例一字不差；設定少一項就不啟動', () => {
  const at = signed('GET', new URL('https://examplebucket.s3.amazonaws.com/?lifecycle='), Buffer.alloc(0), { key: 'AKIAIOSFODNN7EXAMPLE', secret: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1' }, new Date('2013-05-24T00:00:00Z'))
  expect(at.authorization).toContain('Signature=fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543')
  expect(storeFromEnv({})).toBeNull()
  expect(() => storeFromEnv({ FILES_S3_URL: 'https://s3.example.com/files' })).toThrow('都要設定')
})

test('放在物件儲存：資料庫不留內容，讀得回來；連不上時不說存好了，清不掉的下次再清', async () => {
  const kept = new Map<string, Buffer>()
  let down = false
  const s3 = await serve((method, url, body) => {
    if (down) return [503]
    if (method === 'PUT') { kept.set(url, body); return [200] }
    if (method === 'DELETE') { kept.delete(url); return [204] }
    return kept.has(url) ? [200, kept.get(url)] : [404]
  })
  const { rows: [{ id: old }] } = await pool.query(`select max(id)::text as id from tabloom.originals where state = 'kept'`)
  const originals = new Originals(pool, { store: { url: `${s3.url}/files`, key: 'k', secret: 's', region: 'us-east-1' } }), seat = { database: db, user: ids.oall! }
  const id = await originals.add(seat, '圖說.txt', Buffer.from('壓力桶圖說'), null)
  await originals.settled()
  expect([[...kept.values()].map(String), (await pool.query('select data, state, read from tabloom.originals where id = $1', [id])).rows]).toEqual([['壓力桶圖說'], [{ data: null, state: 'kept', read: 'done' }]])
  expect([String(await (await originals.mine(seat, id)).bytes()), (await (await originals.mine(seat, old)).bytes()).length > 0]).toEqual(['壓力桶圖說', true])
  // 被人換掉內容的，不會當成原檔交出去。
  const [[where]] = [...kept] as [[string, Buffer]]
  kept.set(where, Buffer.from('換過的'))
  await expect((await originals.mine(seat, id)).bytes()).rejects.toThrow('不同')
  down = true
  await expect(originals.add(seat, '斷線.txt', Buffer.from('x'), null)).rejects.toThrow('沒有存成功')
  expect((await pool.query(`select count(*)::int as n from tabloom.originals where name = '斷線.txt'`)).rows[0].n).toBe(0)
  await originals.clear(seat, id)
  expect([kept.size, (await pool.query('select state from tabloom.originals where id = $1', [id])).rows]).toEqual([1, [{ state: 'clearing' }]])
  down = false
  await originals.tick()
  expect([kept.size, (await pool.query('select from tabloom.originals where id = $1', [id])).rowCount]).toEqual([0, 0])
  await s3.close()
})

// 資料庫裝了 pgvector 時走它，沒有時走自己算的，兩種都跑得過。
test('設定了向量模型就能用意思找，沒有 pgvector 也可以；模型壞掉時照樣用字找，仍然只找得到看得到的', async () => {
  // 假的模型：把幾個同義詞當成同一個方向。這裡只驗機制，找得準不準要看接上的模型。
  const SAME = [/軸封|漏水|滲漏/, /保固|保用/, /噪音|很吵/]
  let broken = false
  const model = await serve((_method, _url, body) => (broken ? [500] : [200, JSON.stringify({ data: (JSON.parse(String(body)).input as string[]).map((t, index) => ({ index, embedding: [...SAME.map((w) => (w.test(t) ? 1 : 0)), 0.05] })) })]))
  const originals = new Originals(pool, { embed: { url: model.url, model: '測試-1', least: 0.9 } }), seat = { database: db, user: ids.oall! }
  await originals.tick()
  const { rows: [n] } = await pool.query(`select count(*)::int as n, count(*) filter (where model = '測試-1')::int as done from tabloom.original_parts`)
  expect(n.done).toBe(n.n)
  const { Catalog } = await import('../server/table/catalog.ts'), { Meta } = await import('../server/table/meta.ts')
  const catOf = (user: string) => Catalog.load(pool, SCHEMA, new Meta(pool, db, user, null, async () => new Map() as never))
  const near = async (o: Originals, user = seat.user) => (await o.find(pool, await catOf(user), { database: db, user }, '很吵', 3)).map((f) => [f.by, f.text.includes('82 分貝')])
  expect(await near(originals)).toContainEqual(['meaning', true])
  expect(await near(originals, ids.opart!)).toEqual([])
  broken = true
  expect((await originals.find(pool, await catOf(seat.user), seat, '噪音', 3))[0]).toMatchObject({ by: 'words' })
  await model.close()
}, 60_000)
