import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import type { DatabaseContents } from '../shared/types.ts'
import { fit, FURNITURE, ME, ROOM, ROOMS } from '../shared/learn/room.ts'
import { FAR, MONTHS, WORLD } from '../shared/learn/places.ts'
import { DRAWINGS } from '../web/src/learn/furniture.ts'
import { GAINS, has, IDEA, isGlory, QUESTS, SETS, SKINS, STAGES, stageOf, TRIED, VISIT, visited, worth, type Sprout } from '../shared/learn/sprout.ts'
import { TASKS } from '../shared/platform/usage.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'
import { byHand } from '../server/learn/sprout.ts'
import { BODIES } from '../web/src/learn/beast.ts'
import { DRAWN } from '../web/src/learn/SproutArt.tsx'

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_test'
let tabloom: Awaited<ReturnType<typeof createApp>>
let owner: string, amy: string, ben: string, db: string

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
const raw = (method: Method, url: string, cookie: string, payload?: object, headers: object = { 'x-time-zone': 'Asia/Taipei' }) =>
  tabloom.app.inject({ method, url: encodeURI(url), payload, headers: { host: 'localhost:3000', cookie, ...headers } })
const ok = async (...args: Parameters<typeof raw>) => { const res = await raw(...args); expect(res.statusCode, res.body).toBe(200); return res.json() }
const at = (path: string) => `/api/databases/${db}/tables/設備${path}`
const sprout = (who: string): Promise<Sprout> => ok('GET', '/api/sprout', who)
/** 像人一樣，每一次隔的時間都不同。 */
let n = 0
const wait = (ms = 3000 + (n++ % 5) * 1700) => vi.setSystemTime(Date.now() + ms)
const add = async (who: string, name: string) => { wait(); return (await ok('POST', at('/rows'), who, { values: { 品名: name } })).id as string }
const edit = (who: string, id: string, name: string) => ok('POST', at('/changes'), who, { update: [{ id, values: { 品名: name } }] })
const open = (who: string) => { wait(); return ok('PUT', at('/last'), who, { view: null }) }
const give = (email: string, n: number) => pool.query(`insert into tabloom.sunshine select id, '2020-01-01', 'tour', $2, '{}' from tabloom.users where email = $1`, [email, n / GAINS.tour.each])

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-30T02:00:00Z') })
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  tabloom = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  const signUp = async (token: string) => `tabloom_session=${(await tabloom.auth.acceptInvite(token, 'correct horse battery')).token}`
  owner = await signUp(await tabloom.auth.invite('owner@example.com', true))
  const { hostname: host, port, pathname, username, password } = new URL(TEST_URL)
  db = (await ok('POST', '/api/databases', owner, { name: '測試', host, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  await ok('POST', `/api/databases/${db}/tables`, owner, { name: '設備', fields: [{ name: '品名', kind: 'text' }] })
  amy = await signUp((await ok('POST', `/api/databases/${db}/members`, owner, { email: 'amy@example.com', access: 'edit' })).token)
  ben = await signUp((await ok('POST', `/api/databases/${db}/members`, owner, { email: 'ben@example.com', access: 'view' })).token)
})
beforeEach(async () => { for (const who of [owner, amy, ben]) await sprout(who); await pool.query('delete from tabloom.sunshine; delete from tabloom.sunshine_ledger; delete from tabloom.sprouts'); vi.setSystemTime(Date.now() + 86_400_000) })
afterAll(async () => {
  const { rows } = await pool.query<{ username: string }>('select username from tabloom.members where access is not null')
  await tabloom.app.close()
  for (const r of rows) await dropRole(pool, r.username)
  await pool.end()
  vi.useRealTimers()
})

test('每個造型都有圖，任務都有獎品，功能的代號都認得', () => {
  expect(DRAWN.toSorted()).toEqual(SKINS.map((k) => k.id).toSorted())
  expect(SKINS.every((k) => k.id.startsWith(`${k.slot}-`) && (isGlory(k) ? k.price === 0 : k.price > 0))).toBe(true)
  for (const q of QUESTS) expect(SKINS.filter((k) => k.quest === q.id)).toHaveLength(1)
  for (const set of Object.keys(SETS)) {
    const all = SKINS.filter((k) => k.set === set), prize = SKINS.filter((k) => k.prize === set)
    expect([all.length, prize.length]).toEqual([12, 1])
    // 同一套不會同一天推出兩款。
    expect(new Set(all.map((k) => k.since)).size).toBe(12)
    const feats = { tours: 0, tries: 0, weeks: 0, days: 0, best: 0, helps: 0, shares: 0, ideas: 0, teams: 0 }, owned = all.map((k) => k.id)
    expect([has({ owned, feats }, prize[0]!), has({ owned: owned.slice(1), feats }, prize[0]!)]).toEqual([true, false])
  }
  expect(TRIED.filter((t) => !(t in TASKS) && !['confirm', 'search'].includes(t))).toEqual([])
  expect(BODIES).toBe(STAGES.length)
  expect([FAR.length, MONTHS.length, WORLD.length, Math.max(...FAR)]).toEqual([STAGES.length, 12, 12, 11])
  expect([0, 39, 40, 5000].map(stageOf)).toEqual([0, 0, 1, STAGES.length - 1])
})

test('分得出人和程式：太快的、間隔都一樣的不算', () => {
  expect(byHand([], 0)).toBe(true)
  expect(byHand([0], 200)).toBe(false)
  expect(byHand([0], 4000)).toBe(true)
  // 每分鐘送一次，差幾毫秒也看得出來。
  expect(byHand([0, 60_010, 120_000, 180_030, 239_990, 300_000], 360_020)).toBe(false)
  expect(byHand([0, 41_000, 120_000, 163_000, 239_000, 300_000], 360_000)).toBe(true)
})

test('整理資料：同一筆一天算一次，有上限；隔天再算', async () => {
  const id = await add(amy, '相機')
  wait(); await edit(amy, id, '相機 A')
  wait(); await edit(amy, id, '相機 B')
  expect((await sprout(amy)).today).toBe(VISIT.first + 2)
  // 存一樣的內容不算修改。
  const { id: other } = await ok('POST', at('/rows'), owner, { values: { 品名: '鏡頭' } })
  wait(); await edit(amy, other, '鏡頭')
  expect((await sprout(amy)).today).toBe(VISIT.first + 2)
  for (let i = 0; i < GAINS.care.most + 5; i++) await add(amy, `第 ${i} 台`)
  expect((await sprout(amy)).today).toBe(VISIT.first + GAINS.care.each * GAINS.care.most)
  vi.setSystemTime(Date.now() + 86_400_000)
  await edit(amy, id, '相機 C')
  expect(await sprout(amy)).toMatchObject({ today: VISIT.first + 2, total: 42, left: 42, visits: 2, feats: { days: 2 } })
})

test('程式一直送、同時送很多個、用 AI 的金鑰改，都不會變多', async () => {
  for (let i = 0; i < 20; i++) { vi.setSystemTime(Date.now() + 100); await ok('POST', at('/rows'), amy, { values: { 品名: `快 ${i}` } }) }
  expect((await sprout(amy)).today).toBe(VISIT.first + 2)
  // 照固定間隔送：前幾次看不出來，之後就不算了。
  vi.setSystemTime(Date.now() + 100_000)
  for (let i = 0; i < 20; i++) { vi.setSystemTime(Date.now() + 60_000); await ok('POST', at('/rows'), amy, { values: { 品名: `慢 ${i}` } }) }
  expect((await sprout(amy)).today).toBeLessThan(VISIT.first + GAINS.care.each * GAINS.care.most)

  vi.setSystemTime(Date.now() + 86_400_000)
  const key = await ok('POST', `/api/databases/${db}/my-keys`, amy, { name: '助理', tables: ['設備'], write: true, create: false, days: 30 })
  const before = (await sprout(amy)).total
  wait()
  const res = await raw('POST', '/api/v1/tables/設備/rows', '', { rows: [{ values: [{ field: '品名', value: 'AI 加的' }] }] }, { authorization: `Bearer ${key.token}`, 'x-time-zone': 'Asia/Taipei' })
  expect(res.statusCode, res.body).toBe(200)
  const { waiting: [change] } = await ok('GET', `/api/databases/${db}/ai-changes`, amy)
  await ok('POST', `/api/databases/${db}/ai-changes/${change.id}/accept`, amy, {})
  const { total } = await ok('POST', at('/query'), amy, { match: 'all', filters: [], sorts: [], search: 'AI 加的', limit: 10, offset: 0 })
  expect(total).toBe(1)
  // 只多了「第一次搜尋」，沒有算成整理資料。
  expect(await sprout(amy)).toMatchObject({ total: before + GAINS.try.each, today: 0 })
})

test('有人看：每位同事一天算一次，自己看自己的不算', async () => {
  await add(amy, '投影機')
  const start = (await sprout(amy)).total
  await open(amy)
  expect((await sprout(amy)).total).toBe(start + GAINS.look.each)
  await open(ben); await open(ben)
  expect(await sprout(ben)).toMatchObject({ total: VISIT.first + GAINS.look.each, seen: null, feats: { best: 0 } })
  expect(await sprout(amy)).toMatchObject({ total: start + GAINS.look.each + GAINS.used.each, feats: { best: 1 } })
})

test('有來的日子：一天的第一件事與每滿 5 天，不必連續；有人看不算他有來', async () => {
  expect([0, 1, 4, 5, 9, 10].map(visited)).toEqual([0, 10, 40, 70, 110, 140])
  expect([1, 10, 11, 30].map((k) => worth('used', k))).toEqual([3, 30, 31, 50])
  const day = (d: string, kind: string, n: number) => pool.query(`insert into tabloom.sunshine select id, $1, $2, $3, '{}' from tabloom.users where email = 'amy@example.com'`, [d, kind, n])
  for (const d of ['2026-01-05', '2026-01-06', '2026-01-20', '2026-02-03']) await day(d, 'look', 1)
  await day('2026-02-04', 'used', 12)
  expect(await sprout(amy)).toMatchObject({ visits: 4, total: 4 + visited(4) + 32, today: 0, seen: 10 })
  await open(amy)
  expect(await sprout(amy)).toMatchObject({ visits: 5, today: GAINS.look.each + VISIT.first + VISIT.more, seen: 10 })
  // 人少的時候不說幾位，沒有人看就不提。
  await pool.query(`update tabloom.sunshine set n = 3 where kind = 'used'`)
  expect((await sprout(amy)).seen).toBe(0)
  await pool.query(`delete from tabloom.sunshine where kind = 'used'`)
  expect((await sprout(amy)).seen).toBe(null)
})

test('分享：加進來的同事真的打開才算，每位只算一次；隔天再開、開更大的權限都不會變多', async () => {
  expect((await sprout(owner)).feats.shares).toBe(0)
  await open(owner)
  expect((await sprout(owner)).feats.shares).toBe(0)
  await open(ben)
  // 開始用的那天只算分享，不再算有人看。
  expect(await sprout(owner)).toMatchObject({ feats: { shares: 1, best: 0 } })
  await ok('PATCH', `/api/databases/${db}/members/${(await ok('GET', '/api/me', ben)).me.id}`, owner, { access: 'edit' })
  vi.setSystemTime(Date.now() + 86_400_000)
  await open(ben)
  expect((await sprout(owner)).feats.shares).toBe(1)
  expect((await sprout(ben)).feats.shares).toBe(0)
  await open(amy)
  expect(await sprout(owner)).toMatchObject({ feats: { shares: 2 } })
  await ok('PATCH', `/api/databases/${db}/members/${(await ok('GET', '/api/me', ben)).me.id}`, owner, { access: 'view' })
})

test('說出有錯的，維護的人處理好才算；自己處理自己的不算', async () => {
  const id = await add(owner, '白板')
  const say = async (who: string) => { await ok('POST', at('/reports'), who, { row: id, note: '名稱不對' }); return (await ok('GET', `/api/databases/${db}/reports`, owner)).find((r: { done: string | null }) => !r.done).id }
  const one = await say(ben)
  expect((await sprout(ben)).feats).toMatchObject({ helps: 0, tries: 1 })
  await ok('POST', `/api/databases/${db}/reports/${one}/done`, owner)
  expect((await sprout(ben)).feats.helps).toBe(1)
  await ok('POST', `/api/databases/${db}/reports/${await say(owner)}/done`, owner)
  expect((await sprout(owner)).feats.helps).toBe(0)
})

test('換造型：陽光不夠、已經有、任務才有的都不能換；同時按兩次只扣一次', async () => {
  const buy = (skin: string) => raw('POST', '/api/sprout/skins', amy, { skin })
  expect((await buy('hat-straw')).json().error).toBe('還差 30 點陽光才能換「草帽」。')
  await give('amy@example.com', 50)
  const both = await Promise.all([buy('hat-straw'), buy('hat-bow')])
  expect(both.map((r) => r.statusCode).sort()).toEqual([200, 400])
  const now = await sprout(amy)
  expect(now).toMatchObject({ total: 50, left: 20 })
  expect(now.owned).toEqual([now.worn.hat])
  expect((await buy(now.owned[0]!)).statusCode).toBe(409)
  expect((await buy('hat-crown')).statusCode).toBe(400)
  expect((await buy('沒有的')).statusCode).toBe(404)
  // 還沒推出的不能先換。
  expect((await buy('scene-sakura')).json().error).toBe('「櫻花樹下」還沒推出。')
  const wear = (worn: object) => raw('PUT', '/api/sprout/worn', amy, worn)
  expect((await wear({ hat: 'hat-crown' })).statusCode).toBe(400)
  expect((await wear({ face: now.owned[0]! })).statusCode).toBe(400)
  expect((await wear({})).json().worn).toEqual({})
  expect((await buy('back-galaxy')).statusCode).toBe(400)
  expect((await wear({ back: 'back-galaxy' })).statusCode).toBe(400)
  // 任務完成就能戴。
  await pool.query(`insert into tabloom.sunshine select id, '2020-02-01', 'used', 5, '{}' from tabloom.users where email = 'amy@example.com'`)
  expect((await wear({ hat: 'hat-crown' })).json().worn).toEqual({ hat: 'hat-crown' })
})

test('謝謝同事：同一位一個月一次，收到的能花不能再送，也不算長大', async () => {
  const id = async (who: string) => (await ok('GET', '/api/me', who)).me.id as string
  const [me, him, boss] = [await id(amy), await id(ben), await id(owner)]
  const thank = (who: string, to: string) => raw('POST', '/api/sprout/thanks', who, { to, why: 'found' })
  expect((await thank(amy, him)).json().error).toContain('不夠')
  await give('amy@example.com', 20)
  const both = await Promise.all([thank(amy, him), thank(amy, him)])
  expect(both.map((r) => r.statusCode).sort()).toEqual([200, 409])
  expect((await thank(amy, me)).statusCode).toBe(404)
  expect(await sprout(amy)).toMatchObject({ total: 20, left: 15 })
  expect(await sprout(ben)).toMatchObject({ total: 0, left: 5, thanked: 1 })
  // 收到的不能再送出去。
  expect((await thank(ben, boss)).statusCode).toBe(400)
  const page = await ok('GET', '/api/sprout/thanks', ben)
  expect(page.got).toMatchObject([{ by: 'amy@example.com', why: 'found' }])
  expect((await ok('GET', '/api/sprout/thanks', amy))).toMatchObject({ times: 4, got: [] })
  // 收起來的人照樣收得到，送的人看不出來。
  await ok('PUT', '/api/sprout/off', owner, { off: true })
  expect((await thank(amy, boss)).statusCode).toBe(200)
  await ok('PUT', '/api/sprout/off', owner, { off: false })
  expect((await sprout(owner)).left).toBe(5)
})

test('收支：每個月的收入、支出與剩下對得起來，沒有日期的算在更早以前', async () => {
  await give('amy@example.com', 50)
  await add(amy, '計算機'); await ok('PUT', '/api/me/toured', amy, { chapter: 'look' })
  await ok('POST', '/api/sprout/skins', amy, { skin: 'hat-straw' })
  await pool.query(`insert into tabloom.sunshine select id, current_date - 400, 'used', 12, '{}' from tabloom.users where email = 'amy@example.com'`)
  const months = await ok('GET', '/api/sprout/months', amy), now = months.at(-1), { left } = await sprout(amy)
  expect(months).toHaveLength(6)
  expect(now).toMatchObject({ gains: { care: GAINS.care.each, first: VISIT.first, tour: GAINS.tour.each }, spent: { skin: 30, thanks: 0 }, end: left })
  expect(months.at(-2).end).toBe(left - GAINS.care.each - VISIT.first - GAINS.tour.each + 30)
})

test('提的意見做好了：同一件只給一次，得到限定造型', async () => {
  const { id } = (await ok('GET', '/api/me', ben)).me
  await tabloom.sprouts.wished([id, id], 'idea:1'); await tabloom.sprouts.wished([id], 'idea:1')
  const now = await sprout(ben)
  expect(now).toMatchObject({ total: IDEA, left: IDEA, feats: { ideas: 1 } })
  expect(has(now, SKINS.find((k) => k.id === 'hat-idea')!)).toBe(true)
  await tabloom.sprouts.wished([id], 'idea:2')
  expect((await ok('GET', '/api/sprout/months', ben)).at(-1).gains.idea).toBe(IDEA * 2)
})

test('小房間：到了日期才能換家具，擺的位置不會超出房間，沒有的不能擺', async () => {
  const furnish = (item: string) => raw('POST', '/api/sprout/furniture', amy, { item }), arrange = (room: object) => raw('PUT', '/api/sprout/room', amy, room)
  await give('amy@example.com', 600)
  expect((await furnish('room-plant')).json().error).toBe('「盆栽」還沒推出。')
  const now = Date.now()
  vi.setSystemTime(Date.parse('2027-04-02T02:00:00Z'))
  try {
    // 時間往後跳，登入會過期，直接呼叫。
    const { id } = (await pool.query<{ id: string }>(`select id::text from tabloom.users where email = 'amy@example.com'`)).rows[0]!
    const { sprouts } = tabloom, before = await sprouts.read(id)
    await sprouts.furnish(id, 'room-plant')
    await expect(sprouts.furnish(id, 'room-plant')).rejects.toThrow('已經有')
    expect(() => sprouts.furnish(id, 'hat-straw')).toThrow('沒有這件家具')
    await sprouts.furnish(id, 'room-size')
    await expect(sprouts.furnish(id, 'room-size')).rejects.toThrow(/還差 \d+ 點/)
    let mine = await sprouts.read(id)
    expect(mine).toMatchObject({ left: before.left - 540, owned: ['room-plant', 'room-size-1'], room: { 'room-plant': [262, 212] } })
    mine = await sprouts.arrange(id, { me: [-50, 0], 'room-plant': [9999, 9999] })
    expect(mine.room).toEqual({ me: [0, ROOM.floor - ME.h], 'room-plant': [ROOMS[1].w - 86, ROOM.bottom - 122] })
    await expect(sprouts.arrange(id, { 'room-bed': [0, 0] })).rejects.toThrow('還沒有這件家具')
    expect((await sprouts.arrange(id, {})).room).toEqual({})
    expect((await sprouts.months(id)).at(-1)).toMatchObject({ spent: { room: 540 }, end: before.left - 540 })
  } finally { vi.setSystemTime(now) }
  expect((await arrange({ me: ['x', 1] })).statusCode).toBe(400)
})
test('每一件家具都有圖，剛換到時放得進它推出時的房間', () => {
  expect(Object.keys(DRAWINGS).toSorted()).toEqual(FURNITURE.map((f) => f.id).toSorted())
  for (const f of FURNITURE) expect([f.id, ...fit(f, f.at, ROOMS.at(-1)!.w)]).toEqual([f.id, ...f.at])
})

test('團隊任務完成了：每一位記一次，不給陽光', async () => {
  const { id } = (await ok('GET', '/api/me', ben)).me
  await tabloom.sprouts.teamed([id, id], 'team:1'); await tabloom.sprouts.teamed([id], 'team:1')
  expect(await sprout(ben)).toMatchObject({ total: 0, left: 0, feats: { teams: 1 } })
})

test('走完一章導覽算一次，重看不會變多，跳過不算', async () => {
  for (const chapter of [null, 'look', 'look', 'find']) await ok('PUT', '/api/me/toured', amy, { chapter })
  expect(await sprout(amy)).toMatchObject({ total: GAINS.tour.each * 2, feats: { tours: 2 } })
})

test('收起來之後不記錄，再打開時原本的還在', async () => {
  await give('amy@example.com', 40)
  await ok('PUT', '/api/sprout/off', amy, { off: true })
  await add(amy, '延長線')
  expect(await sprout(amy)).toMatchObject({ off: true, total: 40 })
  await ok('PUT', '/api/sprout/off', amy, { off: false })
  await add(amy, '插座')
  expect((await sprout(amy)).total).toBe(40 + VISIT.first + GAINS.care.each)
})

test('看得到表格的內容裡不會多出東西，紀錄裡也看不出是哪一筆', async () => {
  const id = await add(amy, '時鐘')
  await sprout(amy)
  const { rows } = await pool.query<{ keys: string[] }>(`select keys from tabloom.sunshine where kind = 'care'`)
  expect(rows[0]!.keys).toHaveLength(1)
  expect(rows[0]!.keys[0]).not.toContain(id + ':')
  expect(((await ok('GET', `/api/databases/${db}/tables`, amy)) as DatabaseContents).tables.map((t) => t.name)).toEqual(['設備'])
})
