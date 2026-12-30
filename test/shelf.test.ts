import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/roles.ts'
import type { Database, DatabaseContents } from '../shared/types.ts'

// 收進封存區的表只能看：每一個會寫入的地方都擋下來，說同一句話；查詢與拿回來照常。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_shelf', T = '零件', SHELVED = '這張表收進封存區了，只能看。要改請先拿回來。', OTHER = `「${T}」收進封存區了，只能看。要改請先拿回來。`
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
let made: Awaited<ReturnType<typeof createApp>>, db: string
const cookies: Record<string, string> = {}
type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
async function send(method: Method, url: string, payload?: object, who = 'owner', headers: Record<string, string> = { cookie: cookies[who]! }) {
  const res = await made.app.inject({ method, url, payload, headers: { host: 'localhost:3000', ...headers } })
  return { status: res.statusCode, body: res.json() }
}
async function ok<R = any>(...args: Parameters<typeof send>): Promise<R> {
  const { status, body } = await send(...args)
  expect([status, body.error], `${args[0]} ${decodeURIComponent(args[1])}`).toEqual([200, undefined])
  return body
}
const at = (...parts: string[]) => `/api/databases/${[db, ...parts].map(encodeURIComponent).join('/')}`
const EMPTY = { match: 'all', filters: [], sorts: [], hidden: [] }
const contents = (who?: string) => ok<DatabaseContents>('GET', at('tables'), undefined, who)
const rows = async (name: string) => (await ok('POST', at('tables', name, 'query'), { search: '', filters: [], sorts: [], match: 'all', limit: 100, offset: 0 })).rows as { id: string; values: Record<string, unknown> }[]
const add = async (values: object, name = T) => (await ok('POST', at('tables', name, 'rows'), { values })).id as string
const shelve = (to: 'archive' | 'restore') => ok('PUT', at('tables', T, 'idle'), { to })
const no = async (said: string, ...args: Parameters<typeof send>) => {
  const { status, body } = await send(...args)
  expect([status, body.error], `${args[0]} ${decodeURIComponent(args[1])}`).toEqual([409, said])
}
const roles = async () => { for (const r of (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_shelf_'`)).rows) await dropRole(pool, r.rolname).catch(() => {}) }

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  await roles()
  made = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  for (const who of ['owner', 'editor', 'viewer']) cookies[who] = `tabloom_session=${(await made.auth.acceptInvite(await made.auth.invite(`shelf_${who}@example.com`, who === 'owner'), 'correct horse battery')).token}`
  db = (await ok<Database>('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  for (const who of ['editor', 'viewer']) await ok('POST', at('members'), { email: `shelf_${who}@example.com`, access: who === 'viewer' ? 'view' : 'edit' })
  await ok('POST', at('tables'), { name: T, fields: [{ name: '名稱', kind: 'text' }, { name: '數量', kind: 'number' }] })
  await ok('POST', at('tables'), { name: '領用', fields: [{ name: '名稱', kind: 'text' }, { name: '零件', kind: 'link', linkTable: T }, { name: '品名', kind: 'text' }] })
}, 60_000)
afterAll(async () => { await ok('DELETE', `/api/databases/${db}`); await pool.query(`drop schema if exists ${SCHEMA} cascade`); await roles(); await made.app.close(); await pool.end() })

/** 不改這張表的：查詢、只影響自己的、拿回來與刪除整張。其他的（包括以後新加的）都要擋。畫面在下面另外試。 */
const OPEN = ['DELETE ', 'PUT /idle', 'PUT /pin', 'PUT /last', 'POST /views', 'POST /query', 'POST /answer', 'POST /chart', 'POST /wide', 'POST /links', 'POST /attached/read', 'POST /compare', 'POST /past', 'POST /narrow',
  'POST /across', 'POST /across/groups', 'POST /across/export', 'POST /projections/marks', 'POST /suspects', 'POST /handed']

test('每一個會寫入這張表的 API 都擋下來，誰來都一樣', async () => {
  const id = await add({ 名稱: '螺絲', 數量: '1' })
  const code = readFileSync(new URL('../server/app.ts', import.meta.url), 'utf8')
  const routes = [...code.matchAll(/\bapp\.(post|put|patch|delete)\b(?:(?!\bapp\.)[\s\S])*?\(\s*'\/api\/databases\/:db\/tables\/:table((?:\/[^']*)?)'/g)].map((m) => ({ method: m[1]!.toUpperCase() as Method, path: m[2]! }))
  expect(routes.length).toBeGreaterThan(60)
  for (const o of OPEN) expect(routes.map((r) => `${r.method} ${r.path}`)).toContain(o)
  await shelve('archive')
  const before = await contents(), was = await rows(T)
  let tried = 0
  for (const { method, path } of routes) {
    if (OPEN.includes(`${method} ${path}`)) continue
    const parts = path.split('/').filter(Boolean).map((p) => (p === ':field' ? '名稱' : p.startsWith(':') ? id : p))
    for (const who of ['owner', 'editor', 'viewer']) await no(SHELVED, method, at('tables', T, ...parts), method === 'DELETE' ? undefined : {}, who)
    tried++
  }
  expect(tried).toBe(routes.length - OPEN.length)
  // 查詢照常，AI 之前附的連結也打得開。
  const link = Buffer.from(JSON.stringify([[['名稱', 'is', '螺絲']]])).toString('base64url')
  for (const who of ['owner', 'editor', 'viewer']) expect(await ok('POST', at('tables', T, 'answer'), { code: link }, who)).toMatchObject({ total: 1 })
  // 內容寫對的也一樣。
  await no(SHELVED, 'POST', at('tables', T, 'changes'), { update: [{ id, values: { 數量: '2' } }] })
  await no(SHELVED, 'POST', at('tables', T, 'changes'), { remove: [id] })
  await no(SHELVED, 'PUT', at('tables', T, 'gate'), { fields: 'all', add: true, del: true, only: null, people: [] })
  expect([await contents(), await rows(T)]).toEqual([before, was])
  await shelve('restore')
  await ok('POST', at('tables', T, 'changes'), { update: [{ id, values: { 數量: '2' } }] })
})

test('從別張表、復原、合併與新增選項繞過來的，也擋下來', async () => {
  const [a, b, c] = [await add({ 名稱: '甲' }), await add({ 名稱: '乙' }), await add({ 名稱: '丙' })]
  const { undo } = await ok('POST', at('tables', T, 'changes'), { remove: [c] })
  const use = await add({ 名稱: '一', 零件: a, 品名: '新的零件' }, '領用'), more = await add({ 名稱: '二' }, '領用')
  await shelve('archive')
  const was = await rows(T)
  await no(SHELVED, 'POST', at('tables', T, 'changes'), undo)
  await no(OTHER, 'POST', at('tables', '領用', 'changes'), { others: [{ table: T, update: [{ id: a, values: { 名稱: '改' } }] }] })
  await no(OTHER, 'POST', at('tables', '領用', 'changes'), { remove: [more], also: [{ table: T, remove: [b] }] })
  await no(OTHER, 'POST', at('tables', '領用', 'changes'), { also: [{ table: T, restore: undo.restore }] })
  await no(OTHER, 'POST', at('tables', '領用', 'fields', '品名', 'connect'), { to: T, add: true })
  expect(await rows(T)).toEqual(was)
  // 只是連到它，改的是別張表，照常。
  await ok('POST', at('tables', '領用', 'changes'), { update: [{ id: use, values: { 零件: b } }] })
  await shelve('restore')
  await ok('POST', at('tables', T, 'changes'), undo)
  // 合併時連過來的在封存的表，也不能改。
  await ok('PUT', at('tables', '領用', 'idle'), { to: 'archive' })
  await no('「領用」收進封存區了，只能看。要改請先拿回來。', 'POST', at('tables', T, 'merge'), { keep: a, remove: [b], values: {} })
  await ok('PUT', at('tables', '領用', 'idle'), { to: 'restore' })
})

test('等著同意的修改與 AI 送來的修改，封存之後都不寫入；拿回來才處理', async () => {
  const id = await add({ 名稱: '待改', 數量: '1' })
  await ok('PUT', at('tables', T, 'gate'), { fields: ['數量'], add: true, del: true, only: null, people: [] })
  await ok('POST', at('tables', T, 'changes'), { update: [{ id, values: { 數量: '9' } }] }, 'editor')
  await ok('POST', at('tables', T, 'changes'), { remove: [id] }, 'editor')
  await ok('POST', at('tables', T, 'rows'), { values: { 名稱: '待加' } }, 'editor')
  const { token } = await ok('POST', at('my-keys'), { name: '助理', tables: [T], write: true, create: false, days: 90, confirm: true }), key = { authorization: `Bearer ${token}` }, api = `/api/v1/tables/${encodeURIComponent(T)}/rows`
  await ok('POST', api, { rows: [{ values: [{ field: '名稱', value: 'AI 加的' }] }] }, '', key)
  const { waiting: [change] } = await ok('GET', at('ai-changes'))
  const { list: asked } = await ok<{ list: { id: string; version: string }[] }>('GET', at('proposals'))
  expect(asked.length).toBe(3)
  await shelve('archive')
  const was = await rows(T)
  for (const { id, version } of asked) await no(SHELVED, 'POST', at('proposals', 'decide'), { items: [{ id, version }], ok: true })
  await no(SHELVED, 'POST', at('ai-changes', change.id, 'accept'), {})
  await no(SHELVED, 'POST', at('ai-changes', change.id, 'retarget'), { row: 0, to: id })
  expect((await send('POST', api, { rows: [{ values: [{ field: '名稱', value: 'x' }] }] }, '', key)).body.error).toBe(SHELVED)
  expect((await send('PATCH', api, { rows: [{ id, values: [{ field: '名稱', value: 'x' }] }] }, '', key)).body.error).toBe(SHELVED)
  expect(await rows(T)).toEqual(was)
  await shelve('restore')
  expect((await ok('GET', at('proposals'))).list.length).toBe(3)
  for (const { id, version } of asked) await ok('POST', at('proposals', 'decide'), { items: [{ id, version }], ok: false, reason: '不用了' })
  await ok('PUT', at('tables', T, 'gate'), { fields: [], add: false, del: false, only: null, people: [] })
  await ok('POST', at('ai-changes', change.id, 'accept'), {})
  await shelve('archive')
  await no(SHELVED, 'POST', at('ai-changes', change.id, 'undo'), {})
  await shelve('restore')
  await ok('POST', at('ai-changes', change.id, 'undo'), {})
})

test('畫面、表單、分組、自動化與留言也只能看', async () => {
  const id = await add({ 名稱: '有留言的' })
  const view = await ok('POST', at('tables', T, 'views'), { kind: 'grid', name: '大家的', config: EMPTY })
  const form = await ok('POST', at('tables', T, 'views'), { kind: 'form', name: '表單', config: { ...EMPTY, form: { intro: '', fields: ['名稱'], required: [] } } })
  await ok('PUT', at('views', form.id, 'anyone'), { anyone: true })
  const said = await ok('POST', at('tables', T, 'rows', id, 'comments'), { text: '先放著' })
  const config = { match: 'all', filters: [{ field: '名稱', op: 'is', value: '完成' }], zone: 'Asia/Taipei', create: { table: '領用', values: [{ field: '名稱', from: '名稱' }] } }
  const rule = await ok('POST', at('tables', T, 'automations'), { name: '規則', config })
  // 這一條在別張表，結果新增到這裡。
  const into = { ...config, create: { table: T, values: [{ field: '名稱', from: '名稱' }] } }
  await ok('POST', at('tables', '領用', 'automations'), { name: '新增零件', config: into })
  await shelve('archive')
  const was = await rows(T)
  await no(SHELVED, 'POST', at('tables', T, 'views'), { kind: 'grid', name: '又一個', config: EMPTY })
  await no(SHELVED, 'PATCH', at('views', view.id), { name: '改名' })
  await no(SHELVED, 'DELETE', at('views', view.id))
  await no(SHELVED, 'PUT', at('views', form.id, 'anyone'), { anyone: true })
  await no(SHELVED, 'PUT', at('groups'), { tables: [T], group: '倉庫' })
  await no(SHELVED, 'PUT', at('automations', rule.id), { name: '改', config })
  await no(SHELVED, 'PATCH', at('automations', rule.id), { active: false })
  await no(SHELVED, 'DELETE', at('automations', rule.id))
  await no(OTHER, 'POST', at('tables', '領用', 'automations'), { name: '又一條', config: into })
  await no(SHELVED, 'PATCH', at('comments', said.id), { text: '改了' })
  await no('這份表單已經停用，不能再填。有問題請找給你連結的人。', 'POST', at('forms', form.id), { values: { 名稱: '填的' } })
  // 觸發了也不會新增；原本那張表照樣存得進去。
  await add({ 名稱: '完成' }, '領用')
  expect(await rows(T)).toEqual(was)
  // 只給自己看的畫面不影響別人。
  const own = await ok('POST', at('tables', T, 'views'), { kind: 'grid', name: '我的', config: EMPTY, mine: true }, 'viewer')
  await ok('DELETE', at('views', own.id), undefined, 'viewer')
  await shelve('restore')
})

test('草稿或正式：不是管理者的，只看得到有幾個程式在用', async () => {
  await ok('POST', at('tables'), { name: '小表', fields: [{ name: '名稱', kind: 'text' }] }, 'editor')
  await ok('POST', at('accounts'), { name: '某報表', access: 'view' })
  await ok('POST', at('keys'), { name: '某總機', tables: ['小表'] })
  expect((await ok('GET', at('tables', '小表', 'stage'))).apps).toEqual({ count: 2, names: ['帳號「某報表」', '金鑰「某總機」'] })
  const theirs = await ok('GET', at('tables', '小表', 'stage'), undefined, 'editor')
  expect(theirs.apps).toEqual({ count: 2, names: [] })
  expect(JSON.stringify(theirs)).not.toMatch(/某報表|某總機/)

  // 把打字的欄位改成用挑的，會提醒誰多看到內容，也一樣只說幾個；確認過就能改。
  await ok('POST', at('tables', '小表', 'fields'), { name: '用到', kind: 'text' }, 'editor')
  await ok('POST', at('tables', '小表', 'rows'), { values: { 名稱: '一', 用到: '沒有的零件' } }, 'editor')
  await ok('POST', at('keys'), { name: '某助理', tables: ['小表', T], limits: { 小表: { match: 'all', filters: [], columns: { 用到: 'hide' } } } })
  const field = ['tables', '小表', 'fields', '用到', 'connect']
  expect((await ok('POST', at(...field, 'preview'), { to: T }, 'editor')).seenBy).toEqual(['1 個其他程式'])
  expect((await ok('POST', at(...field, 'preview'), { to: T })).seenBy).toEqual(['金鑰「某助理」'])
  const { status, body } = await send('POST', at(...field), { to: T, add: true }, 'editor')
  expect([status, body.error]).toEqual([409, expect.stringMatching(/^1 個其他程式 原本看不到/)])
  await ok('POST', at(...field), { to: T, add: true, seenBy: ['1 個其他程式'] }, 'editor')
})
