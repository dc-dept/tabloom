import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'
import { cleanName, fileNames, fileRef, filesOf, isFilesValue, joinFiles, MAX_FILE, MAX_FILES } from '../shared/row/files.ts'

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_files'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)

let app: Awaited<ReturnType<typeof createApp>>['app']
const cookie: Record<string, string> = {}
const ids: Record<string, string> = {}
let db: string

const raw = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, payload?: object, who = 'owner') =>
  app.inject({ method, url: encodeURI(`/api/databases${path}`), payload, headers: { host: 'localhost:3000', ...(cookie[who] && { cookie: cookie[who] }) } })
const at = (path: string) => `/${db}${path}`
async function ok<T = any>(...args: Parameters<typeof raw>): Promise<T> {
  const res = await raw(...args)
  expect([res.statusCode, res.statusCode === 200 ? '' : res.body]).toEqual([200, ''])
  return res.json()
}
const fails = async (...args: Parameters<typeof raw>) => { const res = await raw(...args); return [res.statusCode, res.json().error as string] }

const upload = async (data: Buffer | string, name: string, who?: string) => fileRef({ hash: (await ok<{ hash: string }>('POST', at('/files'), { data: Buffer.from(data).toString('base64') }, who)).hash, name })
const hashOf = (ref: string) => filesOf(ref)[0]!.hash
const all = { match: 'all', filters: [], sorts: [], search: '', limit: 100, offset: 0 }
const rows = async (table: string, who?: string) => (await ok('POST', at(`/tables/${table}/query`), all, who)).rows

const clean = async () => {
  const { rows } = await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(aview|aedit|ahide)_'`)
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
  for (const r of rows) await dropRole(pool, r.rolname)
}

beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  await clean()
  await pool.query(`create schema ${SCHEMA}`)
  const made = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  app = made.app
  for (const who of ['owner', 'aview', 'aedit', 'ahide', 'stranger']) {
    cookie[who] = `tabloom_session=${(await made.auth.acceptInvite(await made.auth.invite(`${who}@example.com`, who === 'owner'), 'correct horse battery')).token}`
  }
  db = (await ok('POST', '', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  for (const [who, access] of [['aview', 'view'], ['aedit', 'edit'], ['ahide', 'edit']] as const) await ok('POST', at('/members'), { email: `${who}@example.com`, access })
  for (const m of (await ok('GET', at('/members'))).members) ids[m.email.split('@')[0]] = m.userId
  await ok('POST', at('/tables'), { name: '產品', fields: [{ name: '型號', kind: 'text' }, { name: '規格書', kind: 'file' }] })
  await ok('PUT', at(`/members/${ids.ahide}/limits/產品`), { match: 'all', filters: [], columns: { 規格書: 'hide' } })
})
afterAll(async () => { await clean(); await app.close(); await pool.end() })

test('檔名裡看不見的字、路徑與太長的，存之前先整理', () => {
  expect(cleanName('報告\u202efdp.exe')).toBe('報告fdp.exe')
  expect(cleanName('../../a\\b\n.pdf')).toBe('.._.._a_b.pdf')
  expect(cleanName('')).toBe('檔案')
  const long = cleanName(`${'規'.repeat(300)}.pdf`)
  expect([long.length, long.endsWith('.pdf')]).toEqual([180, true])
  const all = joinFiles([{ hash: 'a'.repeat(64), name: '一.pdf' }, { hash: 'b'.repeat(64), name: '二/2.docx' }])!
  expect(isFilesValue(all)).toBe(true)
  expect(fileNames(all)).toBe('一.pdf、二_2.docx')
  expect(filesOf('隨便寫')).toEqual([])
  expect(isFilesValue(Array(MAX_FILES + 1).fill(fileRef({ hash: 'a'.repeat(64), name: 'x' })).join('\n'))).toBe(false)
})

test('放進去、下載回來是同一份；瀏覽器只能存檔，不會打開', async () => {
  // 網頁檔是最危險的：在 tabloom 的網址上打開的話，裡面的程式就能用看的人的身分做事。
  const page = '<script>alert(document.cookie)</script>', ref = await upload(page, '說明.html', 'aedit')
  const row = await ok('POST', at('/tables/產品/rows'), { values: { 型號: 'A1', 規格書: ref } }, 'aedit')
  expect(row.values.規格書).toBe(ref)
  const got = await raw('GET', at(`/files/${hashOf(ref)}`), undefined, 'aview')
  expect([got.statusCode, got.body]).toEqual([200, page])
  expect(got.headers).toMatchObject({ 'content-type': 'application/octet-stream', 'content-disposition': 'attachment', 'x-content-type-options': 'nosniff', 'content-length': String(page.length) })
  expect(got.headers['content-security-policy']).toContain('sandbox')
  // 當成圖片讀也讀不到。
  expect((await ok('POST', at('/images/read'), { small: false, images: [{ hash: hashOf(ref) }] })).images).toEqual([null])
  // 使用者的資料庫裡只有代號與檔名。
  expect((await pool.query(`select "規格書" from ${SCHEMA}."產品"`)).rows).toEqual([{ 規格書: ref }])
})

test('分好幾段送的大檔案，內容一樣；太大與空的不收', async () => {
  const data = randomBytes(3 * 1024 * 1024 + 7), ref = await upload(data, '大.pdf')
  await ok('POST', at('/tables/產品/rows'), { values: { 型號: '大', 規格書: ref } })
  expect((await raw('GET', at(`/files/${hashOf(ref)}`))).rawPayload.equals(data)).toBe(true)
  await upload(randomBytes(MAX_FILE), '剛好.zip')
  expect((await raw('POST', at('/files'), { data: randomBytes(MAX_FILE + 1).toString('base64') })).statusCode).toBeGreaterThanOrEqual(400)
  expect(await fails('POST', at('/files'), { data: '' })).toEqual([400, '這個檔案是空的。'])
})

test('不是附件代號的寫不進去；用檔名找得到，用代號找不到', async () => {
  for (const 規格書 of ['規格書.pdf', 'https://example.com/a.pdf', `tabloom:file/${'a'.repeat(64)}/`, `tabloom:file/${'a'.repeat(64)}/a/b`]) {
    expect((await fails('POST', at('/tables/產品/rows'), { values: { 型號: 'x', 規格書 } }))[0]).toBeGreaterThanOrEqual(400)
  }
  const two = joinFiles([...filesOf(await upload('一', '保固條款.pdf')), ...filesOf(await upload('二', '安裝圖.docx'))])!
  await ok('POST', at('/tables/產品/rows'), { values: { 型號: 'B2', 規格書: two } })
  const search = async (query: object) => (await ok('POST', at('/tables/產品/query'), { ...all, ...query })).rows.map((r: { values: Record<string, unknown> }) => r.values.型號)
  expect(await search({ search: '安裝圖' })).toEqual(['B2'])
  expect(await search({ search: 'tabloom' })).toEqual([])
  expect(await search({ filters: [{ field: '規格書', op: 'contains', value: '保固' }] })).toEqual(['B2'])
  const csv = await raw('POST', at('/tables/產品/export'), { ...all, fields: ['型號', '規格書'], timeZone: 'Asia/Taipei', limit: undefined, offset: undefined })
  expect(csv.body).toContain('保固條款.pdf')
})

test('只能看的人不能傳；不是成員的人連知道代號也下載不到；那一欄藏起來的人看不到檔名', async () => {
  const ref = await upload('機密', '報價.xlsx')
  await ok('POST', at('/tables/產品/rows'), { values: { 型號: 'C3', 規格書: ref } })
  expect(await fails('POST', at('/files'), { data: 'eA==' }, 'aview')).toEqual([403, '你只能看，不能上傳檔案。'])
  for (const who of ['stranger', 'nobody']) expect((await raw('GET', at(`/files/${hashOf(ref)}`), undefined, who)).statusCode).toBeGreaterThanOrEqual(400)
  const seen = JSON.stringify(await rows('產品', 'ahide'))
  expect([seen.includes('C3'), seen.includes('報價'), seen.includes('tabloom:file')]).toEqual([true, false, false])
})

test('下載過的人記得代號，權限收回、那一筆刪除之後都下載不到', async () => {
  const ref = joinFiles([...filesOf(await upload('說明', '說明.txt')), ...filesOf(await upload('合約', '合約.pdf'))])!, hash = filesOf(ref)[1]!.hash
  const { id } = await ok('POST', at('/tables/產品/rows'), { values: { 型號: 'E5', 規格書: ref } })
  const spot = `?table=產品&row=${id}`
  const can = async (who: string) => (await Promise.all([spot, '', `${spot}&past=1`].map((q) => raw('GET', at(`/files/${hash}${q}`), undefined, who)))).map((r) => r.statusCode)
  expect(await can('aview')).toEqual([200, 200, 200])
  // 看不到的和不存在的，回答一樣。
  expect(await can('ahide')).toEqual([404, 404, 404])
  expect(await fails('GET', at(`/files/${hash}`), undefined, 'ahide')).toEqual(await fails('GET', at(`/files/${'c'.repeat(64)}`), undefined, 'ahide'))
  await ok('PUT', at(`/members/${ids.aview}/limits/產品`), { match: 'all', filters: [{ field: '型號', op: 'is', value: '別的' }], columns: {} })
  expect(await can('aview')).toEqual([404, 404, 404])
  await ok('PUT', at(`/members/${ids.aview}/limits/產品`), { match: 'all', filters: [], columns: {} })
  await ok('POST', at('/tables/產品/changes'), { update: [{ id, values: { 規格書: null } }] })
  // 換掉以後，只有從修改紀錄下載得到。
  expect(await can('aview')).toEqual([404, 404, 200])
  await ok('POST', at('/tables/產品/changes'), { remove: [id] })
  expect(await can('aview')).toEqual([404, 404, 404])
})

test('記得代號的人，不能寫進自己看得到的格子再打開', async () => {
  const ref = await upload('密內容', '密.pdf'), image = (await ok('POST', at('/images'), { data: Buffer.from('89504e470d0a1a0aff', 'hex').toString('base64') })).value as string
  await ok('POST', at('/tables/產品/fields'), { name: '圖', kind: 'image' })
  await ok('PUT', at(`/members/${ids.ahide}/limits/產品`), { match: 'all', filters: [], columns: { 規格書: 'hide', 圖: 'hide' } })
  const { id } = await ok('POST', at('/tables/產品/rows'), { values: { 型號: 'S1', 規格書: ref, 圖: image } })
  await ok('POST', at('/tables'), { name: '公開', fields: [{ name: '名', kind: 'text' }, { name: '圖', kind: 'image' }, { name: '檔', kind: 'file' }] })
  const row = await ok('POST', at('/tables/公開/rows'), { values: { 名: '甲' } }, 'ahide'), t = '/tables/公開'
  const wide = [...ref].map((c) => (c > ' ' && c <= '~' ? String.fromCharCode(c.charCodeAt(0) + 0xfee0) : c)).join('')
  const { token } = await ok('POST', at('/my-keys'), { name: '我的 AI', tables: ['公開'], write: true, create: false, days: 30 }, 'ahide')
  const v1 = (method: 'POST' | 'PATCH', url: string, payload: object) => app.inject({ method, url: encodeURI(url), payload, headers: { host: 'localhost:3000', authorization: `Bearer ${token}` } })
  const rpc = (args: object) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'add_rows', arguments: args } })
  const tries = [
    raw('POST', at(`${t}/rows`), { values: { 名: '偷', 檔: ref } }, 'ahide'), raw('POST', at(`${t}/rows`), { values: { 圖: image } }, 'ahide'),
    raw('POST', at(`${t}/rows`), { values: { 名: ref } }, 'ahide'), raw('POST', at(`${t}/rows`), { values: { 名: wide } }, 'ahide'), raw('POST', at(`${t}/rows`), { values: { 名: image.replace('/', '/ \u200b') } }, 'ahide'),
    raw('POST', at(`${t}/changes`), { update: [{ id: row.id, values: { 檔: ref } }] }, 'ahide'),
    // 欄位剛好叫 expect，或拿看不到的那張表當藉口，也一樣。
    raw('POST', at(`${t}/changes`), { update: [{ id: row.id, values: { expect: ref } }] }, 'ahide'),
    raw('POST', at(`${t}/changes`), { others: [{ table: '產品', update: [{ id, values: { 型號: ref } }] }] }, 'ahide'),
    raw('POST', at(`${t}/import`), { fields: ['名', '檔'], rows: [['一', ref]], check: false, acceptLoss: 0, timeZone: 'UTC' }, 'ahide'),
    v1('POST', '/api/v1/tables/公開/rows', { rows: [{ values: [{ field: '檔', value: ref }] }] }), v1('PATCH', '/api/v1/tables/公開/rows', { rows: [{ id: row.id, values: [{ field: '圖', value: image }] }] }),
  ]
  for (const [i, r] of (await Promise.all(tries)).entries()) expect.soft([i, r.statusCode, r.json().error], String(i)).toEqual([i, 403, expect.stringContaining('你現在看不到的圖片或檔案')])
  expect((await app.inject({ method: 'POST', url: '/mcp', payload: rpc({ table: '公開', rows: [{ values: [{ field: '檔', value: ref }] }] }), headers: { host: 'localhost:3000', authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' } })).body).toContain('你現在看不到的圖片或檔案')
  expect(await rows('公開')).toHaveLength(1)
  // 不存在的，回答一樣。
  expect(await fails('POST', at(`${t}/rows`), { values: { 檔: ref.replace(/[0-9a-f]{64}/, 'd'.repeat(64)) } }, 'ahide')).toEqual(await fails('POST', at(`${t}/rows`), { values: { 檔: ref } }, 'ahide'))

  // 看得到的人可以抄過去；自己也有這份檔案、重新上傳的人也可以，就算別人先傳過。
  const copy = await ok('POST', at(`${t}/rows`), { values: { 名: '抄', 檔: ref } }, 'aedit')
  await ok('POST', at(`${t}/changes`), { remove: [copy.id] })
  expect(await upload('密內容', '密.pdf', 'ahide')).toBe(ref)
  await ok('POST', at(`${t}/changes`), { update: [{ id: row.id, values: { 檔: ref } }] }, 'ahide')
})

test('文字欄裡寫過的代號，不能從修改紀錄打開；圖片與附件欄位換掉的可以改回去', async () => {
  const ref = await upload('紀錄', '紀錄.pdf', 'aedit'), hash = hashOf(ref), values = { 型號: 'H1', 規格書: ref }
  const { id } = await ok('POST', at('/tables/產品/rows'), { values }, 'aedit')
  const change = (values: object, who: string, expected?: object) => raw('POST', at('/tables/產品/changes'), { update: [{ id, values, ...(expected && { expect: expected }) }] }, who)
  expect((await change({ 規格書: null }, 'aedit')).statusCode).toBe(200)
  // 不是他上傳的，但那一筆以前放過，他也看得到紀錄。
  expect((await change({ 規格書: ref }, 'owner')).statusCode).toBe(200)
  await change({ 規格書: null }, 'aedit')
  expect((await change({ 規格書: ref }, 'ahide')).statusCode).toBe(403)
  // 只拿來比對的不擋，照樣說別人改過了。
  const skipped = await change({ 規格書: null }, 'owner', { 規格書: ref })
  expect([skipped.statusCode, skipped.json().skipped]).toEqual([200, 1])
  await ok('POST', at('/tables'), { name: '筆記', fields: [{ name: '字', kind: 'text' }] })
  const note = await ok('POST', at('/tables/筆記/rows'), { values: { 字: '空' } })
  for (const 字 of [ref, '好']) await ok('POST', at('/tables/筆記/changes'), { update: [{ id: note.id, values: { 字 } }] }, 'aedit')
  expect((await raw('GET', at(`/files/${hash}?table=筆記&row=${note.id}&past=1`), undefined, 'ahide')).statusCode).toBe(404)
})

test('換掉以後可以復原；資料庫移除後，檔案一起清掉', async () => {
  const [one, two] = [await upload('舊', '舊版.pdf'), await upload('新', '新版.pdf')]
  const { id } = await ok('POST', at('/tables/產品/rows'), { values: { 型號: 'D4', 規格書: one } })
  const { undo } = await ok('POST', at('/tables/產品/changes'), { update: [{ id, values: { 規格書: two } }] })
  await ok('POST', at('/tables/產品/changes'), undo)
  expect((await rows('產品')).find((r: { id: string }) => r.id === id).values.規格書).toBe(one)
  await ok('DELETE', at(''))
  expect((await pool.query('select count(*)::int as n from tabloom.files')).rows[0].n).toBe(0)
})
