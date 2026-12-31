import { createHash, randomBytes } from 'node:crypto'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'
import { isPictureValue, MAX_PICTURE, pictureType, sha256 } from '../shared/row/pictures.ts'

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_pictures'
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

/** 每次都不同的 PNG；只看得懂開頭就夠了，伺服器不解開內容。 */
const png = (size = 40) => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), randomBytes(size)])
const upload = async (data: Buffer, who?: string, thumb?: Buffer) =>
  (await ok<{ value: string }>('POST', at('/images'), { data: data.toString('base64'), ...(thumb && { thumb: thumb.toString('base64') }) }, who)).value
const hashOf = (ref: string) => ref.split('/')[1]!
/** 讀一張圖；看不到或不存在是 null。 */
const look = async (ref: string, who?: string, spot: object = {}, small = false) => {
  const { images: [data] } = await ok('POST', at('/images/read'), { small, images: [{ hash: hashOf(ref), ...spot }] }, who)
  return data === null ? null : Buffer.from(data, 'base64')
}
const all = { match: 'all', filters: [], sorts: [], search: '', limit: 100, offset: 0 }
const rows = async (table: string, who?: string) => (await ok('POST', at(`/tables/${table}/query`), all, who)).rows

const clean = async () => {
  const { rows } = await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(pview|pedit|phide)_'`)
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
  for (const r of rows) await dropRole(pool, r.rolname)
}

beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  await clean()
  await pool.query(`create schema ${SCHEMA}`)
  const made = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  app = made.app
  for (const who of ['owner', 'pview', 'pedit', 'phide', 'stranger']) {
    cookie[who] = `tabloom_session=${(await made.auth.acceptInvite(await made.auth.invite(`${who}@example.com`, who === 'owner'), 'correct horse battery')).token}`
  }
  db = (await ok('POST', '', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  for (const [who, access] of [['pview', 'view'], ['pedit', 'edit'], ['phide', 'edit']] as const) await ok('POST', at('/members'), { email: `${who}@example.com`, access })
  for (const m of (await ok('GET', at('/members'))).members) ids[m.email.split('@')[0]] = m.userId
  await ok('POST', at('/tables'), { name: '車子', fields: [{ name: '車型', kind: 'text' }, { name: '照片', kind: 'image' }] })
  await ok('PUT', at(`/members/${ids.phide}/limits/車子`), { match: 'all', filters: [], columns: { 照片: 'hide' } })
})
afterAll(async () => { await clean(); await app.close(); await pool.end() })

test('自己算的 SHA-256 和標準的一樣', () => {
  for (const n of [0, 1, 55, 56, 63, 64, 65, 1000, 70_001]) {
    const data = randomBytes(n)
    expect(sha256(data)).toBe(createHash('sha256').update(data).digest('hex'))
  }
})

test('只認得真的圖檔與看得懂的內容', () => {
  expect(pictureType(png())).toBe('image/png')
  expect(pictureType(Buffer.from('<svg onload="alert(1)">'))).toBeNull()
  expect(isPictureValue(`tabloom:image/${'a'.repeat(64)}`)).toBe(true)
  expect(isPictureValue('https://example.com/a.jpg')).toBe(true)
  for (const bad of ['tabloom:image/abc', 'javascript:alert(1)', 'https://a b', '照片', '']) expect(isPictureValue(bad)).toBe(false)
})

test('上傳後存進格子，讀回來一模一樣；小圖另外讀', async () => {
  const data = png(), thumb = png(10), ref = await upload(data, 'pedit', thumb)
  const row = await ok('POST', at('/tables/車子/rows'), { values: { 車型: '小貨車', 照片: ref } }, 'pedit')
  expect(row.values.照片).toBe(ref)
  const spot = { table: '車子', row: row.id }
  expect((await look(ref, 'pview', spot))!.equals(data)).toBe(true)
  expect((await look(ref, 'pview', spot, true))!.equals(thumb)).toBe(true)
  // 不知道在哪一筆，或說錯了，也找得到。
  expect((await look(ref, 'pview'))!.equals(data)).toBe(true)
  expect((await look(ref, 'pview', { table: '沒有這張表', row: 'x' }))!.equals(data)).toBe(true)
  expect((await look(ref, 'pview', { table: '車子', row: '不是編號' }))!.equals(data)).toBe(true)
  // 使用者的資料庫裡只有代號，不多出別的東西。
  expect((await pool.query(`select "照片" from ${SCHEMA}."車子"`)).rows).toEqual([{ 照片: ref }])
  // 同一張再傳一次還是同一個代號，只存一份。
  expect(await upload(data, 'owner', thumb)).toBe(ref)
  expect((await pool.query('select count(*)::int as n from tabloom.images')).rows[0].n).toBe(1)
})

test('太大的、不是圖片的、不是圖片代號的都收不進來', async () => {
  expect(await fails('POST', at('/images'), { data: png(MAX_PICTURE).toString('base64') })).toEqual([413, '圖片太大，一張最多 2 MB。'])
  expect((await fails('POST', at('/images'), { data: Buffer.from('<svg/>').toString('base64') }))[0]).toBe(400)
  expect((await fails('POST', at('/tables/車子/rows'), { values: { 車型: 'x', 照片: '我的照片' } }))[0]).toBe(400)
  expect((await fails('POST', at('/tables/車子/rows'), { values: { 車型: 'x', 照片: 'javascript:alert(1)' } }))[0]).toBe(400)
  expect(await look(`tabloom:image/${'b'.repeat(64)}`)).toBe(null)
})

test('只能看的人不能傳；不是成員的人連知道代號也讀不到', async () => {
  const ref = await upload(png())
  expect(await fails('POST', at('/images'), { data: png().toString('base64') }, 'pview')).toEqual([403, '你只能看，不能上傳圖片。'])
  for (const who of ['stranger', 'nobody']) {
    expect((await raw('POST', at('/images/read'), { small: false, images: [{ hash: hashOf(ref) }] }, who)).statusCode).toBeGreaterThanOrEqual(400)
    expect((await raw('POST', at('/images'), { data: png().toString('base64') }, who)).statusCode).toBeGreaterThanOrEqual(400)
  }
})

test('照片那一欄藏起來的人，看不到代號', async () => {
  const ref = await upload(png())
  const { id } = await ok('POST', at('/tables/車子/rows'), { values: { 車型: '休旅車', 照片: ref } })
  expect(JSON.stringify(await rows('車子', 'pedit'))).toContain(ref)
  expect(JSON.stringify(await rows('車子', 'phide'))).not.toContain('tabloom:image')
  expect((await raw('GET', at(`/tables/車子/rows/${id}/history`), undefined, 'phide')).body).not.toContain(ref)
})

test('換一張以後可以復原，修改紀錄也留著原本那一張', async () => {
  const [one, two] = [await upload(png()), await upload(png())]
  const { id } = await ok('POST', at('/tables/車子/rows'), { values: { 車型: '轎車', 照片: one } })
  const { undo } = await ok('POST', at('/tables/車子/changes'), { update: [{ id, values: { 照片: two } }] })
  const now = async () => (await rows('車子')).find((r: { id: string }) => r.id === id).values.照片
  expect(await now()).toBe(two)
  await ok('POST', at('/tables/車子/changes'), undo)
  expect(await now()).toBe(one)
  expect((await raw('GET', at(`/tables/車子/rows/${id}/history`))).body).toContain(two)
  // 換掉的那一張，只有從修改紀錄打開才看得到。
  expect(await look(two, 'pview', { table: '車子', row: id })).toBe(null)
  expect(await look(two, 'pview', { table: '車子', row: id, past: true })).not.toBe(null)
  expect(await look(two, 'phide', { table: '車子', row: id, past: true })).toBe(null)
})

test('看過的人記得代號，權限收回、那一筆刪除之後都打不開', async () => {
  const ref = await upload(png(), 'pedit', png(10))
  const { id } = await ok('POST', at('/tables/車子/rows'), { values: { 車型: '收回', 照片: ref } }, 'pedit')
  const spot = { table: '車子', row: id }
  const can = async (who: string) => (await Promise.all([look(ref, who, spot), look(ref, who, {}, true), look(ref, who, { ...spot, past: true })])).map((x) => x !== null)
  expect(await can('pview')).toEqual([true, true, true])
  // 本來就看不到那一欄的人，知道代號也一樣；回答和不存在的相同。
  expect(await can('phide')).toEqual([false, false, false])
  const limit = (body: object) => ok('PUT', at(`/members/${ids.pview}/limits/車子`), { match: 'all', filters: [], columns: {}, ...body })
  await limit({ columns: { 照片: 'hide' } })
  expect(await can('pview')).toEqual([false, false, false])
  await limit({ filters: [{ field: '車型', op: 'is', value: '別的' }] })
  expect(await can('pview')).toEqual([false, false, false])
  await ok('PUT', at(`/members/${ids.pview}/limits/車子`), { match: 'all', filters: [], columns: {} })
  expect(await can('pview')).toEqual([true, true, true])
  await ok('POST', at('/tables/車子/changes'), { remove: [id] })
  expect(await can('pview')).toEqual([false, false, false])
})

test('別人先傳同一張、配上不同的小圖，不會換掉你的小圖', async () => {
  const data = png(), [fake, real] = [png(10), png(10)]
  const theirs = await upload(data, 'phide', fake), yours = await upload(data, 'owner', real)
  expect(theirs).not.toBe(yours)
  await ok('POST', at('/tables/車子/rows'), { values: { 車型: '小圖', 照片: yours } })
  expect((await look(yours, 'pview', {}, true))!.equals(real)).toBe(true)
})

test('換成圖片時整欄再檢查：接出來的、紀錄與最近刪除裡的代號都打不開；圖片換成文字再換回來可以', async () => {
  let data = png()
  while (!/[1-9]$/.test(hashOf(await upload(data)))) data = png()
  const ref = await upload(data), { id } = await ok('POST', at('/tables/車子/rows'), { values: { 車型: '接', 照片: ref } })
  await ok('PATCH', at(`/members/${ids.phide}`), { access: 'edit' })
  await ok('POST', at('/tables'), { name: '接字', fields: [{ name: '號', kind: 'text' }] }, 'phide')
  const t = '/tables/接字', prefix = ref.slice(0, -1), last = Number(ref.at(-1))
  await pool.query(`insert into ${SCHEMA}."接字" ("號") values ($1)`, [prefix])
  await pool.query(`insert into ${SCHEMA}."接字" ("號") values ($1)`, [ref])
  const image = () => raw('PATCH', at(`${t}/fields/號`), { kind: 'image', acceptLoss: 100 }, 'phide')
  expect((await image()).statusCode).toBe(403)
  expect(last).toBeGreaterThan(0)
  const found = (await ok('POST', at(`${t}/query`), { match: 'all', filters: [], sorts: [], search: '', limit: 100, offset: 0 }, 'phide')).rows
  await ok('POST', at(`${t}/changes`), { update: found.map((r: { id: string }) => ({ id: r.id, values: { 號: '好' } })) }, 'phide')
  // 換成圖片以後，從紀錄打不開；最近刪除的那一筆也不能放回來。
  const add = async () => { const { rows: [r] } = await pool.query<{ id: string }>(`insert into ${SCHEMA}."接字" ("號") values ($1) returning id::text`, [ref]); return r!.id }
  const { undo } = await ok('POST', at(`${t}/changes`), { remove: [await add()] }, 'phide')
  expect((await image()).statusCode).toBe(200)
  for (const { id } of found) expect(await look(ref, 'phide', { table: '接字', row: id, past: true })).toBe(null)
  expect((await raw('POST', at(`${t}/changes`), { restore: undo.restore }, 'phide')).json().error).toContain('當時是文字')
  expect(await look(ref, 'phide')).toBe(null)
  // 本來就是圖片的照常復原。
  const kept = await ok('POST', at('/tables/車子/changes'), { remove: [id] })
  await ok('POST', at('/tables/車子/changes'), { restore: kept.undo.restore })
  expect(await look(ref, 'pview', { table: '車子', row: id })).not.toBe(null)

  // 別人上傳的也換得回來。
  await ok('POST', at('/tables'), { name: '來回', fields: [{ name: '圖', kind: 'image' }] })
  const theirs = await upload(png(), 'pedit')
  await ok('POST', at('/tables/來回/rows'), { values: { 圖: theirs } }, 'pedit')
  for (const kind of ['text', 'image']) await ok('PATCH', at('/tables/來回/fields/圖'), { kind })
  expect(await look(theirs, 'pview')).not.toBe(null)
  await ok('POST', at('/tables/車子/changes'), { remove: [id] })
})

test('整批改回匯入：當時真的是圖片的放得回來，當時是文字的不行', async () => {
  const theirs = await upload(png(), 'pedit'), secret = await upload(png())
  await ok('POST', at('/tables/車子/rows'), { values: { 車型: '改回', 照片: secret } })
  await ok('POST', at('/tables'), { name: '匯入圖', fields: [{ name: '名', kind: 'text' }, { name: '圖', kind: 'image' }] })
  await ok('POST', at('/tables'), { name: '匯入字', fields: [{ name: '名', kind: 'text' }, { name: '圖', kind: 'text' }] }, 'phide')
  await ok('POST', at('/tables/匯入圖/rows'), { values: { 名: '甲', 圖: theirs } }, 'pedit')
  await pool.query(`insert into ${SCHEMA}."匯入字" ("名", "圖") values ('甲', $1)`, [secret])
  const cover = async (table: string, who: string) => {
    await ok('POST', at(`/tables/${table}/import`), { fields: ['名', '圖'], rows: [['甲', 'https://example.com/a.png']], check: false, acceptLoss: 0, timeZone: 'UTC', match: '名', file: '蓋掉.csv' }, who)
    if (table === '匯入字') await ok('PATCH', at('/tables/匯入字/fields/圖'), { kind: 'image' }, who)
    const { rows: [h] } = await pool.query<{ id: string }>(`select id::text from tabloom.history where action = 'import' order by id desc limit 1`)
    return raw('POST', at(`/tables/${table}/history/revert`), { id: h!.id }, who)
  }
  expect([(await cover('匯入圖', 'owner')).statusCode, await look(theirs, 'pview') !== null]).toEqual([200, true])
  expect([(await cover('匯入字', 'phide')).statusCode, await look(secret, 'phide')]).toEqual([403, null])
})

test('放網址的文字欄可以改成圖片，看不懂的會先說', async () => {
  await ok('POST', at('/tables'), { name: '樣品', fields: [{ name: '名稱', kind: 'text' }, { name: '圖', kind: 'text' }] })
  for (const 圖 of ['https://example.com/a.jpg', '還沒拍']) await ok('POST', at('/tables/樣品/rows'), { values: { 名稱: 'x', 圖 } })
  const preview = await ok('GET', at('/tables/樣品/fields/圖/conversion?to=image'))
  expect([preview.total, preview.failing, preview.samples]).toEqual([2, 1, ['還沒拍']])
  await ok('PATCH', at('/tables/樣品/fields/圖'), { kind: 'image', acceptLoss: 1 })
  expect((await rows('樣品')).map((r: { values: Record<string, unknown> }) => r.values.圖)).toEqual(['https://example.com/a.jpg', null])
  await ok('PATCH', at('/tables/樣品/fields/圖'), { kind: 'text' })
  expect((await rows('樣品'))[0].values.圖).toBe('https://example.com/a.jpg')
})

test('匯入時圖片欄收得下代號，其他的說看不懂', async () => {
  const ref = await upload(png())
  const body = { name: '匯入的車', fields: ['車型', '照片'], kinds: ['text', 'image'], rows: [['A', ref], ['B', '沒有']], timeZone: 'Asia/Taipei' }
  expect(JSON.stringify(await ok('POST', at('/import'), { ...body, check: true, acceptLoss: 0 }))).toContain('沒有')
  await ok('POST', at('/import'), { ...body, check: false, acceptLoss: 1 })
  expect((await rows('匯入的車')).map((r: { values: Record<string, unknown> }) => r.values.照片)).toEqual([ref, null])
})

test('資料庫移除後，圖片一起清掉', async () => {
  await ok('DELETE', at(''))
  expect((await pool.query('select count(*)::int as n from tabloom.images')).rows[0].n).toBe(0)
})
