import { afterAll, beforeAll, expect, test } from 'vitest'
import { AFTER, answersIn, briefOf, contextOf, wishOf, writtenOf, type Feedback, type Inbox, type MyFeedback } from '../shared/platform/feedback.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'

const pool = createPool({ connectionString: process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test' })
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

type Created = Awaited<ReturnType<typeof createApp>>
let app: Created['app'], auth: Created['auth'], admin: string, amy: string, ben: string
const start = async () => { ({ app, auth } = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })) }
const signUp = async (email: string, isAdmin = false) => `tabloom_session=${(await auth.acceptInvite(await auth.invite(email, isAdmin), 'correct horse battery')).token}`
const send = async (method: 'GET' | 'POST' | 'DELETE', url: string, who: string, payload?: object) => {
  const res = await app.inject({ method, url, payload, headers: { host: 'localhost:3000', ...(who.startsWith('Bearer') ? { authorization: who } : { cookie: who }) } })
  return { status: res.statusCode, body: res.json() }
}
const ok = async <T = any>(...args: Parameters<typeof send>): Promise<T> => { const r = await send(...args); expect([args[1], r.status, r.body.error]).toEqual([args[1], 200, undefined]); return r.body }
const say = (who: string, text: string, more: object = {}) => ok('POST', '/api/feedback', who, { text, screen: 'grid', named: true, ...more })
const inbox = () => ok<Inbox>('GET', '/api/feedback/inbox', admin)
const mine = async (who: string) => (await ok<{ mine: MyFeedback[] }>('GET', '/api/feedback', who)).mine
const find = async (text: string) => (await inbox()).items.find((f) => f.text === text)!

beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  await start()
  admin = await signUp('owner@example.com', true); amy = await signUp('amy@example.com'); ben = await signUp('ben@example.com')
})
afterAll(async () => { await app.close(); await pool.end() })

test('提的人看得到自己的意見、回覆與截圖，看不到別人的', async () => {
  await say(amy, '看不清楚欄位', { shots: [PNG, PNG] })
  await say(ben, '不留名', { named: false, shots: [PNG] })
  expect((await send('POST', '/api/feedback', amy, { text: ' ', screen: 'grid', named: true })).status).toBe(400)
  expect((await inbox()).items.map((f) => [f.text, f.email, f.shots, f.state])).toEqual([['不留名', null, 1, 'new'], ['看不清楚欄位', 'amy@example.com', 2, 'new']])
  expect(await ok('GET', '/api/feedback', admin)).toEqual({ mine: [], waiting: 2, pool: null, version: expect.toBeOneOf([null, expect.any(String)]), site: null })
  expect(await ok('GET', '/api/feedback', ben)).toEqual({ mine: [], waiting: 0, pool: null, version: expect.toBeOneOf([null, expect.any(String)]), site: null })

  const { id } = await find('看不清楚欄位'), secret = await find('不留名')
  expect((await ok('GET', `/api/feedback/${id}/shots/1`, amy)).data).toBe(PNG)
  expect((await ok('GET', `/api/feedback/${id}/shots/1`, admin)).data).toBe(PNG)
  expect((await send('GET', `/api/feedback/${id}/shots/1`, ben)).status).toBe(404)
  // 沒有留名的，連本人也認不出來。
  expect((await send('GET', `/api/feedback/${secret.id}/shots/0`, ben)).status).toBe(404)

  await ok('POST', '/api/feedback/answer', admin, { ids: [id, secret.id], state: 'planned', reply: '下個月會放大' })
  expect((await mine(amy)).map((f) => [f.state, f.reply, f.fresh])).toEqual([['planned', '下個月會放大', true]])
  await ok('POST', '/api/feedback/seen', amy)
  expect((await mine(amy))[0]!.fresh).toBe(false)
  // 改好了再通知一次。
  await ok('POST', '/api/feedback/answer', admin, { ids: [id], state: 'done', reply: '' })
  expect((await mine(amy)).map((f) => [f.state, f.reply, f.fresh])).toEqual([['done', null, true]])
})

test('不改一定要說為什麼', async () => {
  await say(amy, '想換成紫色')
  const { id } = await find('想換成紫色')
  expect((await send('POST', '/api/feedback/answer', admin, { ids: [id], state: 'declined', reply: ' ' })).status).toBe(400)
  await ok('POST', '/api/feedback/answer', admin, { ids: [id], state: 'declined', reply: '可以在「顯示方式」自己換' })
  expect((await find('想換成紫色')).state).toBe('declined')
})

test('截圖只收圖片，太多張或太常送會擋下', async () => {
  const text = { text: 'x', screen: 'grid', named: true }
  expect((await send('POST', '/api/feedback', ben, { ...text, shots: [Buffer.from('<svg/>').toString('base64')] })).status).toBe(400)
  expect((await send('POST', '/api/feedback', ben, { ...text, shots: [PNG, PNG, PNG, PNG] })).status).toBe(400)
  const got = []
  for (let i = 0; i < 25; i++) got.push((await send('POST', '/api/feedback', ben, { ...text, named: false })).status)
  // 前面已經送過 1 則；沒留名的也算。
  expect(got.filter((s) => s === 200)).toHaveLength(19)
  expect(got.at(-1)).toBe(429)
})

test('其他系統用金鑰送進來，只能送和查自己送的', async () => {
  const { token } = await ok('POST', '/api/feedback/keys', admin, { name: '客服網站' }), key = `Bearer ${token}`
  const other = `Bearer ${(await ok('POST', '/api/feedback/keys', admin, { name: '別的' })).token}`
  const { id } = await ok('POST', '/api/v1/feedback', key, { text: '網站上的人說找不到按鈕', from: '小林', shots: [PNG] })
  expect(await find('網站上的人說找不到按鈕')).toMatchObject({ id, source: '客服網站', reporter: '小林', email: null, screen: null, shots: 1 })
  await ok('POST', '/api/feedback/answer', admin, { ids: [id], state: 'planned', reply: '會改大' })
  expect(await ok('GET', `/api/v1/feedback/${id}`, key)).toEqual({ id, state: 'planned', reply: '會改大' })
  expect((await send('GET', `/api/v1/feedback/${id}`, other)).status).toBe(404)
  for (const url of ['/api/feedback', '/api/feedback/inbox', '/api/v1/tables', `/api/feedback/${id}/shots/0`]) expect([url, (await send('GET', url, key)).status]).toEqual([url, 401])
  for (const bad of ['Bearer tabloom_in_x', 'Bearer x', amy]) expect((await send('POST', '/api/v1/feedback', bad, { text: 'x' })).status).toBe(401)

  const { keys } = await inbox()
  expect(keys.map((k) => [k.name, !!k.usedAt])).toEqual([['客服網站', true], ['別的', true]])
  await ok('DELETE', `/api/feedback/keys/${keys[0]!.id}`, admin)
  expect((await send('POST', '/api/v1/feedback', key, { text: 'x' })).status).toBe(401)
  expect((await find('網站上的人說找不到按鈕')).source).toBe('客服網站')
})

test('處理完 30 天後刪掉截圖，文字與回覆留著；以前處理好的算改好了', async () => {
  await say(amy, '舊的', { shots: [PNG] }); await say(amy, '還在做', { shots: [PNG] })
  const old = await find('舊的'), doing = await find('還在做')
  await ok('POST', '/api/feedback/answer', admin, { ids: [old.id], state: 'done', reply: '好了' })
  await ok('POST', '/api/feedback/answer', admin, { ids: [doing.id], state: 'planned', reply: '' })
  await pool.query(`update tabloom.feedback set done_at = done_at - interval '31 days', replied_at = replied_at - interval '31 days'`)
  await pool.query(`insert into tabloom.feedback (text, screen, done_at) values ('改版以前的', 'grid', now())`)
  await app.close(); await start()
  expect(await find('舊的')).toMatchObject({ shots: 0, reply: '好了' })
  expect((await find('還在做')).shots).toBe(1)
  expect((await find('改版以前的')).state).toBe('done')
})

test('整理給開發的文字不帶是誰提的；開發寫回來的讀得懂', () => {
  const f: Feedback = { id: '12', text: '請問 amy@example.com 的資料怎麼印', at: '2026-12-30T01:00:00.000Z', shots: 2, state: 'new', reply: null, repliedAt: null, screen: 'grid', email: 'ben@example.com', source: null, reporter: null, kind: 'polish', todo: null, after: false, fixedIn: null, solved: false, open: false }
  const text = briefOf([f, { ...f, id: '13', source: '客服網站', reporter: '小林', screen: null, kind: null, solved: null }])
  expect(text).toContain('#12（2026-12-30，在「表格」，細節打磨，改過一次但他說還沒解決，有 2 張截圖沒有附上）\n請問 （email） 的資料怎麼印')
  expect(text).not.toMatch(/@|小林|客服網站/)
  expect(answersIn('好的，判斷如下：\n#12 會改：下個月加上\n- **#13 這次不改**: 會多一個步驟\n#14 考慮：再說\n12 會改：沒有井號')).toEqual([
    { id: '12', state: 'planned', reply: '下個月加上' }, { id: '13', state: 'declined', reply: '會多一個步驟' }])
})

test('附上布在哪裡與版本；圈起來的每一處照圖上的編號寫', () => {
  expect(contextOf('grid', [], '2026-12-31', '測試區')).toBe('（在「表格」，測試區的 tabloom 2026-12-31）')
  expect(contextOf('grid', [], '2026-12-31')).toBe('（在「表格」，tabloom 2026-12-31）')
  expect(writtenOf([{ part: '「分組」按鈕', note: '找不到這個' }, { part: null, note: '' }], ' 想放大 ')).toBe('① 「分組」按鈕：找不到這個\n② 圈起來的地方\n\n想放大')
})

test('分成兩類；改好時附上改好的畫面，提的人說還沒解決就回到還沒回覆', async () => {
  await say(amy, '按鈕太小', { shots: [PNG] })
  const { id } = await find('按鈕太小'), settle = (who: string, solved: boolean, more = '') => send('POST', `/api/feedback/${id}/solved`, who, { solved, more })
  expect((await send('POST', '/api/feedback/sort', amy, { ids: [id], kind: 'polish' })).status).toBe(403)
  await ok('POST', '/api/feedback/sort', admin, { ids: [id], kind: 'polish' })
  expect((await find('按鈕太小')).kind).toBe('polish')
  expect((await settle(amy, true)).status).toBe(409)
  await ok('POST', '/api/feedback/answer', admin, { ids: [id], state: 'done', reply: '放大了', after: PNG })
  expect((await mine(amy)).find((f) => f.id === id)).toMatchObject({ shots: 1, after: true, solved: null })
  expect((await ok('GET', `/api/feedback/${id}/shots/${AFTER}`, amy)).data).toBe(PNG)
  expect((await send('GET', `/api/feedback/${id}/shots/${AFTER}`, ben)).status).toBe(404)
  // 別人不能替他說。
  expect((await settle(ben, true)).status).toBe(409)
  expect((await settle(amy, false, '手機上還是小')).status).toBe(200)
  expect(await find('按鈕太小\n\n（還沒解決：手機上還是小）')).toMatchObject({ state: 'new', solved: false, kind: 'polish' })
  await ok('POST', '/api/feedback/answer', admin, { ids: [id], state: 'done', reply: '' })
  expect((await mine(amy)).find((f) => f.id === id)).toMatchObject({ after: false, solved: null })
  expect((await settle(amy, true)).status).toBe(200)
  expect((await mine(amy)).find((f) => f.id === id)).toMatchObject({ state: 'done', solved: true })
})

test('許願新功能：不用截圖，送來就是新功能；管理員可以改分類', async () => {
  expect(wishOf(' 自動寄清單 ', '')).toBe('許願新功能：自動寄清單')
  const text = wishOf('自動寄清單', '用 Excel 篩')
  await say(amy, text, { wish: true })
  const f = await find(text)
  expect(f).toMatchObject({ text: '許願新功能：自動寄清單\n現在怎麼做：用 Excel 篩', kind: 'wish', shots: 0 })
  expect(briefOf([f])).toContain('，新功能）')
  await ok('POST', '/api/feedback/sort', admin, { ids: [f.id], kind: 'change' })
  expect((await find(text)).kind).toBe('change')
})
