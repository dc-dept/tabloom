import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Ideas, Inbox, MyFeedback } from '../shared/platform/feedback.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'

// 「大家提的」：只看得到管理員看過的標題與進度，看不到原文；提的人同意才公開，做出來才感謝。
const pool = createPool({ connectionString: process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test' })
type Created = Awaited<ReturnType<typeof createApp>>
let app: Created['app'], auth: Created['auth'], admin: string, amy: string, ben: string, cat: string
const signUp = async (email: string, isAdmin = false) => `tabloom_session=${(await auth.acceptInvite(await auth.invite(email, isAdmin), 'correct horse battery')).token}`
const send = async (method: 'GET' | 'POST', url: string, who: string, payload?: object) => {
  const res = await app.inject({ method, url: `/api/feedback${url}`, payload, headers: { host: 'localhost:3000', cookie: who } })
  return { status: res.statusCode, body: res.json() }
}
const ok = async <T = any>(...args: Parameters<typeof send>): Promise<T> => { const r = await send(...args); expect([args[1], r.status, r.body.error]).toEqual([args[1], 200, undefined]); return r.body }
const say = async (who: string, text: string, more: object = {}) => {
  await ok('POST', '', who, { text, screen: 'grid', named: true, open: true, ...more })
  return (await ok<Inbox>('GET', '/inbox', admin)).items.find((f) => f.text === text)!.id
}
const answer = (ids: string[], state: string, title = '') => ok('POST', '/answer', admin, { ids, state, reply: '秘密的回覆', title })
const ideas = (who = cat) => ok<Ideas>('GET', '/ideas', who)
const titles = async (who = cat) => (await ideas(who)).items.map((i) => i.title)

beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade'); ({ app, auth } = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' }))
  admin = await signUp('owner@example.com', true); amy = await signUp('amy@example.com'); ben = await signUp('ben@example.com'); cat = await signUp('cat@example.com')
})
afterAll(async () => { await app.close(); await pool.end() })

test('管理員決定並寫了標題才看得到；不同意公開的、沒寫標題的都看不到，也拿不到原文、回覆與是誰', async () => {
  const mine = await say(amy, '原文裡有客戶名單'), hidden = await say(ben, '不公開的', { open: false }), untitled = await say(ben, '沒有標題的')
  expect((await ideas()).items).toEqual([])
  await answer([mine], 'planned', '字可以放大'); await answer([hidden], 'planned', '不該出現'); await answer([untitled], 'planned')
  expect((await ideas()).items).toEqual([{ id: expect.any(String), title: '字可以放大', kind: 'polish', state: 'planned', fixedIn: null, wants: 1, wanted: false, mine: false, thanks: [] }])
  expect(JSON.stringify(await ideas())).not.toMatch(/amy|客戶|秘密/)
  expect((await ideas(amy)).items[0]!.mine).toBe(true)
})

test('我也想要一個人算一次，自己提的不重複算；看不到的不能按', async () => {
  const { id } = (await ideas()).items[0]!, want = (who: string, on = true, to = id) => send('POST', `/ideas/${to}/want`, who, { on })
  for (const who of [cat, cat, ben, amy]) expect((await want(who)).status).toBe(200)
  expect((await ideas()).items[0]).toMatchObject({ wants: 3, wanted: true })
  await want(cat, false)
  expect((await ideas()).items[0]).toMatchObject({ wants: 2, wanted: false })
  const { rows: [no] } = await pool.query<{ id: string }>(`select id::text from tabloom.feedback_todos where title = '不該出現'`)
  expect((await want(cat, true, no!.id)).status).toBe(404)
  // 管理員先給看或收回；別人不行。
  expect((await send('POST', `/ideas/${id}/shown`, amy, { on: false })).status).toBe(403)
  await ok('POST', `/ideas/${id}/shown`, admin, { on: false }); expect(await titles()).toEqual([])
  await ok('POST', `/ideas/${id}/shown`, admin, { on: true }); expect(await titles()).toEqual(['字可以放大'])
})

test('提的人可以改變主意，別人不能替他改', async () => {
  const [f] = (await ok<{ mine: MyFeedback[] }>('GET', '', amy)).mine
  expect((await send('POST', `/${f!.id}/open`, ben, { on: false })).status).toBe(404)
  await ok('POST', `/${f!.id}/open`, amy, { on: false }); expect(await titles()).toEqual([])
  await ok('POST', `/${f!.id}/open`, amy, { on: true }); expect(await titles()).toEqual(['字可以放大'])
})

test('做出來才感謝：同一件提兩次算一件，不同意公開、不留名、說還沒解決的不列', async () => {
  const twice = [await say(amy, '一'), await say(amy, '二')], anon = await say(ben, '不留名', { named: false }), shy = await say(ben, '不公開', { open: false }), other = await say(ben, '另一件')
  expect((await ideas()).ever).toEqual([])
  await answer([...twice, anon, shy], 'done', '匯出更快'); await answer([other], 'done', '看板分排')
  expect((await ideas()).quarter).toEqual([{ place: 1, name: 'amy', count: 1 }, { place: 1, name: 'ben', count: 1 }])
  expect((await ideas()).items.filter((i) => i.state === 'done').map((i) => [i.title, i.thanks, i.wants])).toEqual([['匯出更快', ['amy'], 2], ['看板分排', ['ben'], 1]])
  await ok('POST', `/${other}/solved`, ben, { solved: false, more: '' })
  expect((await ideas()).ever.map((t) => t.name)).toEqual(['amy'])
  // 上一季做好的只在「全部」。
  await pool.query(`update tabloom.feedback set done_at = done_at - interval '100 days'`)
  expect(await ideas()).toMatchObject({ quarter: [], ever: [{ name: 'amy', count: 1 }] })
})

test('做出來時每人得到一次陽光：不公開的也有，不留名的沒有；說還沒解決、合併或拆開待辦後再改好，都不會多給', async () => {
  const dan = await signUp('dan@example.com'), eve = await signUp('eve@example.com')
  const got = async (email: string) => (await pool.query<{ n: number }>(`select l.n from tabloom.sunshine_ledger l join tabloom.users u on u.id = l.user_id where u.email = $1 and l.kind = 'idea'`, [email])).rows.map((r) => r.n)
  const a = await say(dan, '獎勵一'), b = await say(dan, '獎勵二'), quiet = await say(eve, '獎勵三', { open: false }), anon = await say(eve, '獎勵四', { named: false })
  await answer([a], 'planned'); expect(await got('dan@example.com')).toEqual([])
  await answer([a], 'done'); expect(await got('dan@example.com')).toEqual([30])
  // 還沒解決，後來和另一則併成同一件，再改好一次。
  await ok('POST', `/${a}/solved`, dan, { solved: false, more: '' })
  await answer([a, b, quiet, anon], 'done', '同一件'); expect(await got('dan@example.com')).toEqual([30]); expect(await got('eve@example.com')).toEqual([30])
  // 拆開後，原來那一則不再給。
  await ok('POST', '/apart', admin, { ids: [a] }); await answer([a], 'done'); expect(await got('dan@example.com')).toEqual([30])
  await answer([await say(dan, '獎勵五')], 'done'); expect(await got('dan@example.com')).toEqual([30, 30])
})
