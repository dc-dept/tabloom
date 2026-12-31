import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import type { Database } from '../shared/types.ts'
import { askedIn, briefOf, type Inbox, type Voices } from '../shared/platform/feedback.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { Sorting } from '../server/platform/sorting.ts'

// 管理員的 AI 把意見整理成待辦：只有打開的那一位可以，看不到是誰提的，也不會自己回覆。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_sorting', { hostname, port, pathname, username, password } = new URL(TEST_URL)
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
let app: Awaited<ReturnType<typeof createApp>>['app'], auth: Awaited<ReturnType<typeof createApp>>['auth']
const cookie: Record<string, string> = {}, token: Record<string, string> = {}

const call = async (method: 'GET' | 'POST' | 'DELETE' | 'PATCH', url: string, payload: object | undefined, headers: Record<string, string>) => {
  const res = await app.inject({ method, url, payload, headers: { host: 'localhost:3000', ...headers } })
  return { status: res.statusCode, body: res.json() }
}
const ok = async <T = any>(who: string, method: 'GET' | 'POST' | 'DELETE' | 'PATCH', url: string, payload?: object): Promise<T> => {
  const r = await call(method, url, payload, { cookie: cookie[who]! }); expect([url, r.status, r.body.error]).toEqual([url, 200, undefined]); return r.body
}
const rpc = async (who: string, method: string, params: object = {}) => (await call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method, params }, { authorization: `Bearer ${token[who]}` })).body.result
const sort = async (who = 'owner', args: object = {}) => { const r = await rpc(who, 'tools/call', { name: 'sort_feedback', arguments: args }); return r.isError ? { bad: r.content[0].text as string } : r.structuredContent }
const say = async (who: string, text: string, more: object = {}) => { await ok(who, 'POST', '/api/feedback', { text, screen: 'grid', named: true, ...more }); return (await inbox()).items.find((f) => f.text === text)!.id }
const inbox = (who = 'owner') => ok<Inbox>(who, 'GET', '/api/feedback/inbox')
const answer = (ids: string[], state: string, reply: string) => ok('owner', 'POST', '/api/feedback/answer', { ids, state, reply })
const todo = (title: string, ids: string[], more: object = {}) => ({ title, kind: 'polish', why: '最多人遇到', reply: '會改好', ids, ...more })
const turn = (on: boolean, who = 'owner') => ok(who, 'POST', '/api/feedback/sorter', { on })

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}; create table ${SCHEMA}.a (id int primary key, name text)`);
  ({ app, auth } = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' }))
  for (const who of ['owner', 'boss', 'amy', 'ben']) cookie[who] = `tabloom_session=${(await auth.acceptInvite(await auth.invite(`${who}@example.com`, who === 'owner' || who === 'boss'), 'correct horse battery')).token}`
  for (const who of ['owner', 'boss']) {
    const { id } = await ok<Database>(who, 'POST', '/api/databases', { name: who, host: hostname, port: Number(port || 5432), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })
    token[who] = (await ok(who, 'POST', `/api/databases/${id}/my-keys`, { name: 'AI', tables: ['a'], write: false, create: false, days: 90 })).token
  }
}, 60_000)
beforeEach(async () => { await pool.query('delete from tabloom.feedback; delete from tabloom.feedback_todos; delete from tabloom.feedback_sorter') })
afterAll(async () => { await app.close(); await pool.query(`drop schema if exists ${SCHEMA} cascade`); await pool.end() })

test('只有打開的那位管理員的 AI 可以整理；關掉、不再是管理員、很久沒看都馬上不行', async () => {
  const has = async (who: string) => (await rpc(who, 'tools/list')).tools.some((t: { name: string }) => t.name === 'sort_feedback')
  await say('amy', '找不到匯出')
  expect([await has('owner'), (await sort()).bad]).toEqual([false, expect.stringContaining('打開「讓 AI 整理」')])
  expect((await call('POST', '/api/feedback/sorter', { on: true }, { cookie: cookie.amy! })).status).toBe(403)
  await turn(true)
  expect([await has('owner'), await has('boss')]).toEqual([true, false])
  expect((await sort('boss')).bad).toBeTruthy()
  await pool.query(`update tabloom.users set admin = false where email = 'owner@example.com'`)
  expect((await sort()).bad).toBeTruthy()
  await pool.query(`update tabloom.users set admin = true where email = 'owner@example.com'`)
  // 別人看不算；本人打開「大家的意見」才延長。
  await pool.query(`update tabloom.feedback_sorter set until = now() + interval '1 hour'`)
  await inbox('boss'); const left = async () => (await pool.query<{ d: number }>('select extract(day from until - now())::int as d from tabloom.feedback_sorter')).rows[0]!.d
  expect(await left()).toBe(0); await inbox(); expect(await left()).toBeGreaterThan(30)
  await pool.query(`update tabloom.feedback_sorter set until = now()`); await inbox()
  expect((await sort()).bad).toBeTruthy()
  await turn(true); expect((await sort()).waiting).toHaveLength(1)
  await turn(true, 'boss'); expect([(await sort()).bad, (await sort('boss')).waiting.length]).toEqual([expect.any(String), 1])
  await turn(false, 'boss'); expect((await sort('boss')).bad).toBeTruthy()
})

test('在平台上看不出誰是管理員，照打開的紀錄；停用的不行', async () => {
  const hosted = new Sorting(pool, true), { rows: [amy] } = await pool.query<{ id: string }>(`select id::text from tabloom.users where email = 'amy@example.com'`)
  await hosted.set(amy!.id); expect([await hosted.allowed(amy!.id), await new Sorting(pool, false).allowed(amy!.id)]).toEqual([true, false])
  await pool.query('update tabloom.users set active = false where id = $1', [amy!.id])
  expect(await hosted.on()).toBe(false)
  await pool.query('update tabloom.users set active = true where id = $1', [amy!.id])
})

test('AI 看不到是誰提的與截圖；同一件事合成一張，按了才回覆每一個人', async () => {
  await turn(true)
  const a = await say('amy', '手機找不到匯出，請寄到 amy@example.com', { shots: [PNG] }), b = await say('ben', '下載在哪裡'), c = await say('ben', '想換成紫色')
  const got = await sort()
  expect(got.waiting).toEqual([{ id: a, text: '手機找不到匯出，請寄到 （email）' }, { id: b, text: '下載在哪裡' }, { id: c, text: '想換成紫色' }])
  expect(JSON.stringify(got)).not.toMatch(/amy|ben|png/i)
  const done = await sort('owner', { todos: [todo('手機上找得到匯出', [a, b]), todo('換顏色', [c], { kind: 'change', advice: 'skip', reply: '可以自己換' })] })
  expect(done).toMatchObject({ left: 0, message: expect.stringContaining('新的待辦 2 張') })
  const box = await inbox()
  expect(box.todos.map((t) => [t.title, t.state, t.advice])).toEqual([['手機上找得到匯出', 'new', 'do'], ['換顏色', 'new', 'skip']])
  expect(box.items.every((f) => f.state === 'new' && f.reply === null)).toBe(true)
  expect((await ok<Voices>('owner', 'GET', '/api/feedback')).todos).toBe(2)
  expect(await ok<Voices>('amy', 'GET', '/api/feedback')).not.toHaveProperty('todos')

  await answer(askedIn(box.items, box.todos[0]!.id).map((f) => f.id), 'planned', '下個月會加')
  for (const who of ['amy', 'ben']) expect((await ok<Voices>(who, 'GET', '/api/feedback')).mine.at(-1)).toMatchObject({ state: 'planned', reply: '下個月會加' })
  const after = await inbox()
  expect(after.todos.find((t) => t.title === '手機上找得到匯出')).toMatchObject({ state: 'planned', reply: '下個月會加' })
  expect(briefOf(after.items.filter((f) => f.id === b), after.todos)).toContain('待辦「手機上找得到匯出」')
})

test('決定過的又有人提，只能放進去，不改標題；改好、還沒解決都跟著待辦', async () => {
  await turn(true)
  const a = await say('amy', '一'), { left } = await sort('owner', { todos: [todo('甲', [a])] }); expect(left).toBe(0)
  await answer([a], 'planned', '會改')
  const b = await say('ben', '二'), t = (await sort()).todos[0]
  expect(t).toMatchObject({ title: '甲', state: '會改', count: 1 })
  expect((await sort('owner', { todos: [{ todo: t.todo, title: '乙' }] })).bad).toContain('已經決定了')
  await sort('owner', { todos: [{ todo: t.todo, title: '乙', ids: [b] }] })
  let box = await inbox()
  expect([box.todos[0]!.title, box.todos[0]!.state, askedIn(box.items, t.todo).map((f) => f.id)]).toEqual(['甲', 'planned', [b]])
  // 只回其中一則時，待辦還沒變。
  await answer([a], 'done', ''); expect((await inbox()).todos[0]!.state).toBe('planned')
  await answer([b], 'done', '好了'); box = await inbox(); expect(box.todos[0]).toMatchObject({ state: 'done', reply: '好了' })
  await ok('amy', 'POST', `/api/feedback/${a}/solved`, { solved: true, more: '' }); await ok('ben', 'POST', `/api/feedback/${b}/solved`, { solved: false, more: '還是沒有' })
  box = await inbox()
  expect([askedIn(box.items, t.todo).map((f) => f.id), (await sort()).waiting]).toEqual([[b], []])
  await answer([b], 'planned', '再改一次'); expect((await inbox()).todos[0]!.state).toBe('planned')
})

test('合錯的拿出來，下次不能再放回同一張；順序照最近一次整理', async () => {
  await turn(true)
  const [a, b, c] = [await say('amy', '一'), await say('ben', '二'), await say('ben', '三')]
  await sort('owner', { todos: [todo('甲', [a, b]), todo('乙', [c])] })
  const first = (await inbox()).todos[0]!.id, last = (await inbox()).todos[1]!.id
  await ok('owner', 'POST', '/api/feedback/apart', { ids: [b, c] })
  expect((await inbox()).todos.map((t) => t.title)).toEqual(['甲'])
  expect((await sort()).waiting).toEqual([{ id: b, text: '二', kind: 'polish', notIn: [first] }, { id: c, text: '三', kind: 'polish', notIn: [last] }])
  expect((await sort('owner', { todos: [{ todo: first, ids: [b] }] })).bad).toContain('不是同一件事')
  await sort('owner', { todos: [todo('丙', [b])] })
  expect((await inbox()).todos.map((t) => t.title)).toEqual(['丙', '甲'])
  await sort('owner', { todos: [{ todo: first }, todo('丁', [c])] })
  expect((await inbox()).todos.map((t) => t.title)).toEqual(['甲', '丁', '丙'])
  await ok('owner', 'POST', `/api/feedback/todos/${first}/title`, { title: ' 新名字 ' })
  expect((await inbox()).todos[0]!.title).toBe('新名字')
})

test('寫錯時整批不存，並說出哪裡錯', async () => {
  await turn(true)
  const a = await say('amy', '一'), b = await say('ben', '二')
  for (const [todos, why] of [
    [[todo('甲', [a]), todo('乙', [a])], '兩張待辦'], [[todo('甲', [a]), todo('乙', ['999999'])], '999999'], [[todo('甲', [a]), { title: '乙', ids: [b] }], '第 2 張'],
    [[todo('甲', [a]), { todo: '999999', ids: [b] }], '999999'], [[todo('字'.repeat(41), [a])], '參數不正確'],
  ] as const) expect((await sort('owner', { todos })).bad, why).toContain(why)
  expect((await inbox()).todos).toEqual([])
  expect((await sort()).waiting).toHaveLength(2)
})

test('滿一週又有還沒整理的才提醒', async () => {
  const due = async () => (await ok<Voices>('owner', 'GET', '/api/feedback')).due ?? false
  await say('amy', '一'); expect(await due()).toBe(false)
  await turn(true); expect(await due()).toBe(true)
  await sort('owner', { todos: [todo('甲', [(await inbox()).items[0]!.id])] }); await say('amy', '二'); expect(await due()).toBe(false)
  await pool.query(`update tabloom.feedback_sorter set sorted_at = now() - interval '8 days'`); expect(await due()).toBe(true)
  expect((await inbox()).sorter).toMatchObject({ mine: true, unsorted: 1, due: true })
})
