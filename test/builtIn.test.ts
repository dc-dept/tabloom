import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { BUILT_IN, builtInFor } from '../shared/ai/builtIn.ts'
import { MAX_NAME, MAX_WHEN } from '../shared/ai/skills.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'

// tabloom 內建的步驟：寫的按鈕畫面上真的有、每個人只看得到自己做得到的、同名時照本人的。會清空測試資料庫，說明見 api.test.ts。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_builtin', WHO = ['bview', 'bedit', 'bkeep'] as const
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
let made: Awaited<ReturnType<typeof createApp>>, db: string
const cookie: Record<string, string> = {}, token: Record<string, string> = {}
async function ok<T = any>(method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, payload?: object, who = 'owner'): Promise<T> {
  const res = await made.app.inject({ method, url: encodeURI(`/api/databases${path}`), payload, headers: { host: 'localhost:3000', cookie: cookie[who] } })
  expect([res.statusCode, res.statusCode === 200 ? '' : res.body]).toEqual([200, ''])
  return res.json()
}
async function tool(name: string, args: object, who: string) {
  const res = await made.app.inject({ method: 'POST', url: '/mcp', headers: { host: 'localhost:3000', authorization: `Bearer ${token[who]}` }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } })
  const { result } = res.json()
  return result.isError ? { error: result.content[0].text as string } : result.structuredContent
}
const shown = async (who: string) => (await ok<{ skills: { key: string }[] }>('GET', `/${db}/built-in-skills`, undefined, who)).skills.map((s) => s.key)
const known = async (who: string) => ((await tool('list_tables', {}, who)).skills ?? []) as { skill: string; builtIn?: true; trial?: true }[]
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
  for (const who of ['owner', ...WHO]) cookie[who] = `tabloom_session=${(await made.auth.acceptInvite(await made.auth.invite(`${who}@example.com`, who === 'owner'), 'correct horse battery')).token}`
  db = (await ok('POST', '', { name: '測試', host: hostname, port: Number(port || 5432), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  for (const who of WHO) await ok('POST', `/${db}/members`, { email: `${who}@example.com`, access: who === 'bview' ? 'view' : 'edit' })
  await ok('POST', `/${db}/tables`, { name: '名片', fields: [{ name: '姓名', kind: 'text' }] })
  await ok('POST', `/${db}/tables`, { name: '我的', fields: [{ name: '姓名', kind: 'text' }], draft: false }, 'bkeep')
  for (const who of ['owner', ...WHO]) token[who] = (await ok('POST', `/${db}/my-keys`, { name: '我的助理', tables: ['名片'], write: who !== 'bview', create: false, days: 30 }, who)).token
}, 60_000)
afterAll(async () => { await made?.app.close(); await clean(); await pool.end() })

test('步驟提到的按鈕與選單，畫面上都有', () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(dir, f.name)) : /\.tsx?$/.test(f.name) ? [join(dir, f.name)] : []))
  // 說明也會寫按鈕的名稱，不能拿它來證明有。
  const screen = files(new URL('../web/src', import.meta.url).pathname).filter((f) => !f.includes('/learn/')).map((f) => readFileSync(f, 'utf8')).join('\n')
  const gone = BUILT_IN.flatMap((b) => [...b.steps.matchAll(/「([^」]+)」/g)].map((m) => m[1]!).filter((t) => !screen.includes(t)).map((t) => `${b.name}：${t}`))
  expect(gone).toEqual([])
})

test('名稱與網址不重複，長度符合個人步驟的限制，複製才存得進去', () => {
  for (const list of [BUILT_IN.map((b) => b.key), BUILT_IN.map((b) => b.name)]) expect(new Set(list).size).toBe(list.length)
  for (const b of BUILT_IN) { expect(b.name.length).toBeLessThanOrEqual(MAX_NAME); expect(b.when.length).toBeLessThanOrEqual(MAX_WHEN); expect(b.key).toMatch(/^[a-z-]*[a-z]$/) }
})

test('每個人只看得到自己做得到的，網頁與 AI 一樣', async () => {
  const keys = (...roles: Parameters<typeof builtInFor>[0]) => builtInFor(roles).map((b) => b.key)
  expect(await shown('bview')).toEqual([])
  expect(await shown('bedit')).toEqual(keys('create', 'edit'))
  expect(await shown('bkeep')).toEqual(keys('create', 'edit', 'keep'))
  expect(await shown('owner')).toEqual(BUILT_IN.map((b) => b.key))
  for (const who of ['owner', ...WHO]) expect((await known(who)).filter((s) => s.builtIn).length).toBe((await shown(who)).length)
  expect((await tool('use_skill', { skill: '部門調整' }, 'bedit')).error).toContain('沒有「部門調整」')
  expect((await tool('use_skill', { skill: '部門調整' }, 'owner')).steps).toContain('貼上名單')
})

test('用內建的不會讓修改多等一次；自己有同名的一份時照自己的，停用後又是內建的', async () => {
  expect(await tool('use_skill', { skill: '把 Excel 搬進來' }, 'bedit')).toMatchObject({ builtIn: true, note: expect.stringContaining('tabloom 內建') })
  expect((await pool.query('select from tabloom.skill_uses')).rowCount).toBe(0)
  const { id } = await ok('POST', `/${db}/skills`, { name: '把 Excel 搬進來', when: '搬的時候', steps: '一、我的做法。' }, 'bedit')
  expect((await known('bedit')).filter((s) => s.skill === '把 Excel 搬進來')).toEqual([{ skill: '把 Excel 搬進來', when: '搬的時候', trial: true }])
  expect((await tool('use_skill', { skill: '把 Excel 搬進來' }, 'bedit')).steps).toBe('一、我的做法。')
  await ok('PATCH', `/${db}/skills/${id}`, { state: 'off' }, 'bedit')
  expect((await tool('use_skill', { skill: '把 Excel 搬進來' }, 'bedit')).builtIn).toBe(true)
})

test('同事分享的和內建同名時，兩份都在，標著是誰的；不會取代內建的', async () => {
  const name = '把 Excel 搬進來', { id } = await ok('POST', `/${db}/skills`, { name, when: '搬的時候', steps: '一、同事的做法。' }, 'bkeep')
  await ok('PATCH', `/${db}/skills/${id}`, { state: 'on' }, 'bkeep')
  await ok('PUT', `/${db}/skills/${id}/readers`, { emails: ['bedit@example.com'] }, 'bkeep')
  await ok('POST', `/${db}/skills/${id}/join`, { n: 1 }, 'bedit')
  expect((await known('bedit')).filter((s) => s.skill.startsWith(name))).toEqual([{ skill: `${name}（bkeep）`, when: '搬的時候', sharedBy: 'bkeep' }, expect.objectContaining({ skill: name, builtIn: true })])
  expect((await tool('use_skill', { skill: name }, 'bedit')).builtIn).toBe(true)
  expect(await tool('use_skill', { skill: `${name}（bkeep）` }, 'bedit')).toMatchObject({ sharedBy: 'bkeep', steps: '一、同事的做法。' })
})
