import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import type { GradeAsks, Graded } from '../shared/access/grades.ts'
import type { WhySees } from '../shared/access/why.ts'
import type { Database, DatabaseContents } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'

// 系統覺得敏感的欄位由表的負責人決定：收起來的，透過群組進來的人看不到，個別邀請的人照舊。人與資料都是編造的。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_grades', PEOPLE = ['amy', 'ben', 'cat', 'dan']
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const target = { name: '業務資料', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password }

type Created = Awaited<ReturnType<typeof createApp>>
let app: Created['app'], auth: Created['auth']
let owner: string, db: string
const ids: Record<string, string> = {}, who: Record<string, string> = {}

async function send(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, payload?: object, cookie = owner) {
  const res = await app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', cookie } })
  return { status: res.statusCode, body: res.json() }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, body } = await send(...args)
  expect([status, body.error]).toEqual([200, undefined])
  return body
}
const url = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
const T = '客戶名單'
const asks = (by: string) => send('GET', url('tables', T, 'grades'), undefined, who[by] ?? owner)
const decide = (by: string, levels: object) => send('PUT', url('tables', T, 'grades'), { levels }, who[by] ?? owner)
/** 他看到的這張表：看得到的欄位，和遮住的欄位。 */
const sight = async (name: string) => {
  const t = (await ok<DatabaseContents>('GET', url('tables'), undefined, who[name])).tables.find((x) => x.name === T)!
  return { fields: t.fields.map((f) => f.name).filter((n) => n !== 'id'), masked: (t.masked ?? []).map((m) => m.name) }
}
/** 把幾個人從個別邀請改成透過群組進來。 */
const group = async (name: string, ...people: string[]) => {
  const { id } = await ok('POST', '/api/groups', { name })
  for (const n of people) await ok('DELETE', url('members', ids[n]!))
  await pool.query('delete from tabloom.blocked')
  await ok('POST', `/api/groups/${id}/people`, { emails: people.map((n) => `${n}@example.com`) })
  await ok('POST', url('groups'), { group: id, access: 'view' })
  return id as string
}
const ALL = ['客戶名稱', '電話', '金額', '身分證字號']

beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await pool.query('drop schema if exists tabloom cascade')
  ;({ app, auth } = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' }))
  const signUp = async (name: string, admin = false) => `tabloom_session=${(await auth.acceptInvite(await auth.invite(`${name}@example.com`, admin), 'correct horse battery')).token}`
  owner = await signUp('owner', true)
  for (const n of PEOPLE) who[n] = await signUp(n)
  for (const u of await ok('GET', '/api/users')) ids[u.email.split('@')[0]] = u.id
})
beforeEach(async () => {
  if (db) await ok('DELETE', `/api/databases/${db}`)
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
  for (const { rolname } of (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(group|${PEOPLE.join('|')})_'`)).rows) await dropRole(pool, rolname)
  await pool.query(`create schema ${SCHEMA}; delete from tabloom.groups`)
  db = (await ok<Database>('POST', '/api/databases', target)).id
  for (const [n, access] of [['amy', 'edit'], ['ben', 'view'], ['cat', 'view'], ['dan', 'view']] as const) await ok('POST', url('members'), { email: `${n}@example.com`, access })
  await ok('POST', url('tables'), { name: T, fields: [{ name: '客戶名稱', kind: 'text' }, { name: '電話', kind: 'text' }, { name: '金額', kind: 'number' }, { name: '身分證字號', kind: 'text' }] }, who.amy)
  for (const [客戶名稱, 電話, 金額, 身分證字號] of [['大山商行', '0912-000-111', 1200, 'A123456789'], ['小河企業', '02-2345-0000', 800, 'B223456789']]) await ok('POST', url('tables', T, 'rows'), { values: { 客戶名稱, 電話, 金額, 身分證字號 } }, who.amy)
})
afterAll(async () => { await ok('DELETE', `/api/databases/${db}`); await pool.query(`drop schema ${SCHEMA} cascade`); await app.close(); await pool.end() })

test('建議只給負責人與管理者看：客戶名稱與電話建議遮住，證件建議看不到，金額不用管', async () => {
  for (const by of ['amy', 'owner']) {
    const { status, body } = await asks(by) as { status: number; body: GradeAsks }
    expect(status).toBe(200)
    expect(Object.fromEntries(body.fields.map((f) => [f.name, f.level]))).toEqual({ 客戶名稱: 'mask', 電話: 'mask', 身分證字號: 'hide' })
    expect(body.pending).toBe(3)
    expect(body.fields.every((f) => f.decided === null && f.why.length > 0)).toBe(true)
  }
  for (const by of ['ben', 'cat']) {
    expect((await asks(by)).status).toBe(403)
    expect((await decide(by, { 客戶名稱: 'open' })).status).toBe(403)
  }
})

test('負責人決定收起來：透過群組進來的人看不到，個別邀請的人照舊；之後才分享到的群組也一樣', async () => {
  await group('業務部', 'dan')
  // 還沒有人決定過的，分享的那一下就照建議先收起來。
  expect(await sight('dan')).toEqual({ fields: ['金額'], masked: ['客戶名稱', '電話'] })
  const { status, body } = await decide('amy', { 客戶名稱: 'mask', 電話: 'open', 身分證字號: 'hide' }) as { status: number; body: Graded }
  expect([status, body]).toEqual([200, { changed: 1, skipped: [] }])
  expect(await sight('dan')).toEqual({ fields: ['電話', '金額'], masked: ['客戶名稱'] })
  expect(await sight('ben')).toEqual({ fields: ALL, masked: [] })
  // 決定記下來了，不再問；電話說了大家看得到，也不再問。
  const again = (await asks('amy')).body as GradeAsks
  expect(again.pending).toBe(0)
  expect(Object.fromEntries(again.fields.map((f) => [f.name, f.decided]))).toEqual({ 客戶名稱: 'mask', 電話: 'open', 身分證字號: 'hide' })
  // 之後才分享到的群組，一進來就是收起來的。
  await group('財務部', 'cat')
  expect(await sight('cat')).toEqual({ fields: ['電話', '金額'], masked: ['客戶名稱'] })
  // 負責人可以在「誰看得到」打開給某一個群組；別的群組不受影響。
  const { rows: [share] } = await pool.query(`select 'group:' || s.id as id from tabloom.shares s join tabloom.groups g on g.id = s.group_id where g.name = '財務部'`)
  await ok('PUT', url('members', share.id, 'limits', T), { match: 'all', filters: [] }, who.amy)
  expect(await sight('cat')).toEqual({ fields: ALL, masked: [] })
  expect(await sight('dan')).toEqual({ fields: ['電話', '金額'], masked: ['客戶名稱'] })
})

test('原本比較嚴的照舊；改回大家看得到不會自動打開', async () => {
  const id = await group('業務部', 'dan')
  const { rows: [share] } = await pool.query(`select 'group:' || id as id from tabloom.shares where group_id = $1`, [id])
  await ok('PUT', url('members', share.id, 'limits', T), { match: 'all', filters: [], columns: { 客戶名稱: 'hide' } }, who.amy)
  expect((await decide('amy', { 客戶名稱: 'mask', 金額: 'mask' })).body).toEqual({ changed: 1, skipped: [] })
  expect(await sight('dan')).toEqual({ fields: ['電話', '身分證字號'], masked: ['金額'] })
  expect((await decide('amy', { 客戶名稱: 'open', 金額: 'open' })).body).toEqual({ changed: 0, skipped: [] })
  expect(await sight('dan')).toEqual({ fields: ['電話', '身分證字號'], masked: ['金額'] })
  // 之後分享到的群組照最新的決定：決定過大家看得到的就看得到，還沒決定的照建議先收起來。
  await group('財務部', 'cat')
  expect(await sight('cat')).toEqual({ fields: ['客戶名稱', '金額'], masked: ['電話'] })
  expect((await decide('amy', { 沒有這欄: 'mask' })).status).toBe(409)
  expect((await decide('amy', { 客戶名稱: 'secret' })).status).toBe(400)
})

test('系統管理員改全公司的原則：只影響之後的建議，負責人決定過的不會變', async () => {
  expect((await send('GET', '/api/grade-policy', undefined, who.amy)).status).toBe(403)
  expect((await send('PUT', '/api/grade-policy', { topics: [], words: [] }, who.amy)).status).toBe(403)
  const was = await ok('GET', '/api/grade-policy')
  expect(was.topics).toContain('customer')
  expect((await decide('amy', { 客戶名稱: 'mask' })).status).toBe(200)
  // 不管客戶與外部的人了，另外指定「金額」要看不到。
  const next = await ok('PUT', '/api/grade-policy', { topics: ['identity'], words: [{ word: ' 金額 ', level: 'hide' }, { word: '金額', level: 'hide' }] })
  expect(next).toEqual({ topics: ['identity'], words: [{ word: '金額', level: 'hide' }] })
  const { fields, pending } = (await asks('amy')).body as GradeAsks
  expect(Object.fromEntries(fields.map((f) => [f.name, [f.level, f.decided]]))).toEqual({ 客戶名稱: ['open', 'mask'], 金額: ['hide', null], 身分證字號: ['hide', null] })
  expect(pending).toBe(2)
  expect((await send('PUT', '/api/grade-policy', { topics: ['nothing'], words: [] })).status).toBe(400)
  await ok('PUT', '/api/grade-policy', was)
})

test('同時在兩個群組的人照比較嚴的那一組，管理者與負責人都看得到是誰', async () => {
  await ok('POST', url('tables'), { name: '公告', fields: [{ name: '標題', kind: 'text' }] })
  for (const n of ['cat', 'dan']) await ok('DELETE', url('members', ids[n]!))
  await pool.query('delete from tabloom.blocked')
  const make = async (name: string, people: string[], share: object) => {
    const { id } = await ok('POST', '/api/groups', { name })
    await ok('POST', `/api/groups/${id}/people`, { emails: people.map((n) => `${n}@example.com`) })
    await ok('POST', url('groups'), { group: id, ...share })
  }
  // 專案組可以改、全部看得到；外包組只能看，而且看不到客戶名單。dan 兩邊都在。
  await make('專案組', ['cat', 'dan'], { access: 'edit' })
  await make('外包組', ['dan'], { access: 'view', hidden: [T] })
  const tables = async (name: string) => (await ok<DatabaseContents>('GET', url('tables'), undefined, who[name])).tables.map((t) => t.name).toSorted()
  expect(await tables('cat')).toEqual([T, '公告'].toSorted())
  expect(await tables('dan')).toEqual(['公告'])
  expect((await send('POST', url('tables', '公告', 'rows'), { values: { 標題: 'x' } }, who.dan)).status).toBe(403)
  expect((await send('POST', url('tables', '公告', 'rows'), { values: { 標題: 'x' } }, who.cat)).status).toBe(200)
  const { groups } = await ok('GET', url('members'))
  expect(Object.fromEntries(groups.map((g: { name: string; people: { email: string }[]; elsewhere: object[] }) => [g.name, [g.people.map((p) => p.email), g.elsewhere]])))
    .toEqual({ 專案組: [['cat@example.com'], [{ email: 'dan@example.com', group: '外包組' }]], 外包組: [['dan@example.com'], []] })
  const { members } = await ok('GET', url('tables', T, 'people'), undefined, who.amy)
  expect(members.filter((m: { userId: string }) => m.userId.startsWith('group:')).map((m: { email: string; away?: { email: string }[] }) => [m.email, m.away?.map((a) => a.email)])).toEqual([['群組「外包組」', undefined], ['群組「專案組」', ['dan@example.com']]])
  // 要讓他多看一點，個別邀請他；先沿用群組的限制，再打開要給他看的。
  await ok('POST', url('members'), { email: 'dan@example.com', access: 'view' })
  expect(await tables('dan')).toEqual(['公告'])
  await ok('PUT', url('members', ids.dan!, 'limits', T), { match: 'all', filters: [] })
  expect(await tables('dan')).toEqual([T, '公告'].toSorted())
})

test('為什麼他看不到：照實際的判斷說出是哪一條，負責人問不到帳號的事', async () => {
  const ask = async (by: string, name: string) => (await send('POST', url('tables', T, 'why'), { who: `${name}@example.com` }, who[by] ?? owner)).body as WhySees
  expect((await send('POST', url('tables', T, 'why'), { who: 'dan@example.com' }, who.ben)).status).toBe(403)
  expect(await ask('amy', 'owner')).toMatchObject({ sees: 'all', lines: ['他是這個資料庫的管理者，看得到全部。'] })
  expect(await ask('amy', 'ben')).toMatchObject({ who: 'ben@example.com', sees: 'all', lines: ['這張表沒有對他收起任何東西，他應該看得到全部。', '他是個別邀請進來的，照他自己的設定，不照群組。'] })
  // 不在這個資料庫：管理者看得到原因，負責人只知道要找管理者。
  expect((await ask('owner', 'nobody')).lines[0]).toContain('找不到 nobody@example.com 這個帳號')
  expect(await ask('amy', 'nobody')).toEqual({ who: 'nobody@example.com', sees: 'none', lines: ['他還不能用這個資料庫。'], fix: '請資料庫的管理者邀請他。' })
  // 調了部門，過了期限沒有人確認：先進不來，要說是這一條。
  await pool.query(`update tabloom.members set asked_at = now() - interval '60 days', asked_why = 'moved' where database_id = $1 and user_id = $2`, [db, ids.ben])
  expect(await ask('owner', 'ben')).toMatchObject({ sees: 'none', fix: '在「邀請同事、設定權限」的權限檢查確認要留下他。' })
  expect((await ask('amy', 'ben')).lines[0]).toContain('換過部門')
  // 過期的人一打開就被整理掉，成員那一筆不在了，還是要說得出是期限到了，不是「沒有邀請過」。
  await send('GET', '/api/databases', undefined, who.ben)
  expect((await pool.query('select from tabloom.members where database_id = $1 and user_id = $2', [db, ids.ben])).rowCount).toBe(0)
  for (const by of ['owner', 'amy']) expect((await ask(by, 'ben')).lines[0]).toContain('期限到了')
  expect((await ask('owner', 'ben')).sees).toBe('none')
  await ok('POST', url('members'), { email: 'ben@example.com', access: 'view' })
  // 移除過的人。
  await ok('DELETE', url('members', ids.cat!))
  expect((await ask('owner', 'cat')).lines[0]).toContain('以前被移除過')
  expect(await ask('amy', 'cat')).toEqual(await ask('amy', 'nobody').then((x) => ({ ...x, who: 'cat@example.com' })))
  // 透過群組進來，負責人把幾欄收起來。
  await group('業務部', 'dan')
  await decide('amy', { 客戶名稱: 'mask', 身分證字號: 'hide' })
  expect(await ask('amy', 'dan')).toMatchObject({ sees: 'part', lines: ['群組「業務部」看這張表時，看不到「身分證字號」，「電話」「客戶名稱」遮住一部分。', '他是透過群組「業務部」進來的。'] })
  // 同時在兩個群組：照比較嚴的，而且說得出來。
  const { id } = await ok('POST', '/api/groups', { name: '外包組' })
  await ok('POST', `/api/groups/${id}/people`, { emails: ['dan@example.com'] })
  await ok('POST', url('groups'), { group: id, access: 'view', hidden: [T] })
  expect(await ask('amy', 'dan')).toMatchObject({ sees: 'none', lines: ['這張表對群組「外包組」設成整張看不到。', '他是透過群組「外包組」進來的。', '他也在「業務部」，同時在兩個群組時照比較嚴的「外包組」。'], fix: '要只讓他多看，個別邀請他，再改他看得到的。' })
  // 草稿：沒有受邀的人看不到。
  await ok('PUT', url('tables', T, 'stage'), { draft: true, guests: [], agreed: true }, who.amy)
  expect(await ask('amy', 'ben')).toMatchObject({ sees: 'none', lines: ['這張表還是草稿，只有建立的人、受邀的人與管理者看得到。', '他是個別邀請進來的，照他自己的設定，不照群組。'] })
})

test('擋一個群組時，同時在別組的人：多半跟著被擋住；擋不住的當場列出來，那邊也擋就擋住', async () => {
  await ok('POST', url('tables'), { name: '公告', fields: [{ name: '標題', kind: 'text' }] })
  await ok('DELETE', url('members', ids.dan!))
  await pool.query('delete from tabloom.blocked')
  const make = async (name: string, hidden: string[] = []) => {
    const { id } = await ok('POST', '/api/groups', { name })
    await ok('POST', `/api/groups/${id}/people`, { emails: ['dan@example.com'] })
    await ok('POST', url('groups'), { group: id, access: 'view', hidden })
    return `group:${(await pool.query('select id from tabloom.shares where group_id = $1', [id])).rows[0].id}`
  }
  const tables = async () => (await ok<DatabaseContents>('GET', url('tables'), undefined, who.dan)).tables.map((t) => t.name).toSorted()
  const away = async () => Object.fromEntries((await ok('GET', url('tables', T, 'people'), undefined, who.amy)).members.filter((m: { userId: string }) => m.userId.startsWith('group:')).map((m: { email: string; away?: object[] }) => [m.email, m.away]))
  const hide = (to: string) => ok('PUT', url('members', to, 'limits', T), { match: 'all', filters: [], hidden: true }, who.amy)
  const a = await make('甲組'), b = await make('乙組')
  expect(await tables()).toEqual([T, '公告'].toSorted())
  // 乙組擋住客戶名單：乙組變成比較嚴的，dan 改照乙組，真的看不到。
  await hide(b)
  expect(await tables()).toEqual(['公告'])
  expect(await away()).toEqual({ '群組「甲組」': [{ email: 'dan@example.com', follows: b }], '群組「乙組」': undefined })
  // 丙組本來就擋了另一張表，和乙組一樣嚴：dan 照誰不一定，所以擋不住的要說出來。
  const c = await make('丙組', ['公告'])
  const seen = await tables(), follows = seen.includes(T) ? c : b
  expect(seen).toEqual(follows === c ? [T] : ['公告'])
  expect((await away())[follows === c ? '群組「乙組」' : '群組「丙組」']).toEqual([{ email: 'dan@example.com', follows }])
  // 兩邊都擋，就一定看不到。
  await hide(c); await hide(a)
  expect((await tables()).includes(T)).toBe(false)
})

test('正式的表後來才加的欄位：看起來敏感的先對群組收起來，告訴加的人，等負責人決定', async () => {
  const add = (name: string, by = owner) => ok('POST', url('tables', T, 'fields'), { name, kind: 'text' }, by)
  // 前面的測試把分享都收掉了，重新分享給一個部門。
  await pool.query('delete from tabloom.blocked')
  const { id } = await ok('POST', '/api/groups', { name: '後勤部' })
  await send('DELETE', url('members', ids.dan!))
  await pool.query('delete from tabloom.blocked')
  await ok('POST', `/api/groups/${id}/people`, { emails: ['dan@example.com'] })
  await ok('POST', url('groups'), { group: id, access: 'view' })
  const before = await sight('dan')
  // 一般的欄位照常看得到；看起來敏感的先收起來。
  expect(await add('備註')).toEqual({ name: '備註' })
  expect(await add('手機')).toEqual({ name: '手機', covered: 'mask' })
  const dan = await sight('dan')
  expect(dan!.fields).toEqual([...before!.fields, '備註'])
  expect(dan!.masked).toEqual([...before!.masked, '手機'])
  // 個別邀請的人在名單上，照舊。
  expect((await sight('ben'))!.fields).toContain('手機')
  // 還沒有人決定，所以「誰看得到」仍然會問；負責人打開之後就不再問。
  const asked = (await asks('amy')).body as GradeAsks
  expect(asked.fields.find((f) => f.name === '手機')).toMatchObject({ level: 'mask', decided: null })
})

test('分享給群組的那一下：還沒有人決定過的敏感欄位也先收起來，並說出有幾欄', async () => {
  await ok('POST', url('tables'), { name: '廠商聯絡', fields: [{ name: '廠商名稱', kind: 'text' }, { name: '聯絡電話', kind: 'text' }, { name: '品項', kind: 'text' }] })
  await ok('POST', url('tables', '廠商聯絡', 'rows'), { values: { 廠商名稱: '大山商行', 聯絡電話: '0912-000-111', 品項: '紙箱' } })
  const { id } = await ok('POST', '/api/groups', { name: '採購部' })
  await send('DELETE', url('members', ids.cat!))
  await pool.query('delete from tabloom.blocked')
  await ok('POST', `/api/groups/${id}/people`, { emails: ['cat@example.com'] })
  const shared = await ok('POST', url('groups'), { group: id, access: 'view' })
  expect(shared.covered).toBeGreaterThanOrEqual(1)
  const t = (await ok<DatabaseContents>('GET', url('tables'), undefined, who.cat)).tables.find((x) => x.name === '廠商聯絡')!
  expect(t.fields.map((f) => f.name).filter((n) => n !== 'id')).toEqual(['廠商名稱', '品項'])
  expect((t.masked ?? []).map((m) => m.name)).toEqual(['聯絡電話'])
  // 仍然會問負責人；他第一次說大家看得到，群組那邊就一起打開。
  const asked = (await ok<GradeAsks>('GET', url('tables', '廠商聯絡', 'grades'))).fields
  expect(asked.find((f) => f.name === '聯絡電話')).toMatchObject({ level: 'mask', decided: null })
  expect(await ok('PUT', url('tables', '廠商聯絡', 'grades'), { levels: { 聯絡電話: 'open' } })).toEqual({ changed: 1, skipped: [] })
  const now = (await ok<DatabaseContents>('GET', url('tables'), undefined, who.cat)).tables.find((x) => x.name === '廠商聯絡')!
  expect(now.fields.map((f) => f.name)).toContain('聯絡電話')
})

test('已經分享給只能看的群組之後才建的正式表：敏感的欄位一開始就收起來，草稿不管，回應的標頭說有幾欄', async () => {
  await group('總務部', 'cat')
  const made = await app.inject({ method: 'POST', url: url('tables'), payload: { name: '員工通訊', fields: [{ name: '姓名', kind: 'text' }, { name: '手機', kind: 'text' }, { name: '座位', kind: 'text' }] }, headers: { host: 'localhost:3000', cookie: owner } })
  expect(made.statusCode).toBe(200)
  const notice = JSON.parse(decodeURIComponent(String(made.headers['x-tabloom-covered'])))
  expect(notice.count).toBeGreaterThanOrEqual(1)
  expect(notice.first.table).toBe('員工通訊')
  const seen = async (name: string) => { const t = (await ok<DatabaseContents>('GET', url('tables'), undefined, who.cat)).tables.find((x) => x.name === name); return t && { fields: t.fields.map((f) => f.name).filter((n) => n !== 'id'), masked: (t.masked ?? []).map((m) => m.name) } }
  const staff = await seen('員工通訊')
  expect(staff!.fields).not.toContain('手機')
  expect(staff!.fields).toContain('座位')
  // 還是草稿的表沒受邀的人本來就看不到，變成正式時會問。
  await ok('POST', url('tables'), { name: '準備中的名單', draft: true, fields: [{ name: '手機', kind: 'text' }] })
  expect(await seen('準備中的名單')).toBeUndefined()
})

test('不經過畫面就變成正式（直接呼叫 API、一起變正式的相連草稿）：伺服器也先收敏感欄位，負責人決定過的照他的', async () => {
  await group('總務部', 'cat')
  const seen = async (name: string) => (await ok<DatabaseContents>('GET', url('tables'), undefined, who.cat)).tables.find((x) => x.name === name)?.fields.map((f) => f.name)
  await ok('POST', url('tables'), { name: '門禁名單', draft: true, fields: [{ name: '姓名', kind: 'text' }, { name: '手機', kind: 'text' }, { name: '身分證字號', kind: 'text' }, { name: '座位', kind: 'text' }] })
  await ok('POST', url('tables'), { name: '門禁紀錄', draft: true, fields: [{ name: '時間', kind: 'text' }, { name: '手機', kind: 'text' }, { name: '誰', kind: 'link', linkTable: '門禁名單' }] })
  expect(await seen('門禁名單')).toBeUndefined()
  // 負責人先說手機大家看得到；身分證字號沒有人決定過。
  await ok('PUT', url('tables', '門禁名單', 'grades'), { levels: { 手機: 'open' } })
  const made = await app.inject({ method: 'PUT', url: url('tables', '門禁名單', 'stage'), payload: { draft: false, also: ['門禁紀錄'] }, headers: { host: 'localhost:3000', cookie: owner } })
  expect(made.statusCode).toBe(200)
  expect(JSON.parse(decodeURIComponent(String(made.headers['x-tabloom-covered']))).count).toBeGreaterThanOrEqual(2)
  const list = await seen('門禁名單'), log = await seen('門禁紀錄')
  expect(list).toEqual(expect.arrayContaining(['手機', '座位']))
  expect(list).not.toContain('身分證字號')
  // 一起變成正式的那一張也收。
  expect(log).toContain('時間')
  expect(log).not.toContain('手機')
})

test('整個群組從看不到變成看得到：和分享的那一下一樣，敏感欄位照樣先收起來', async () => {
  await ok('DELETE', url('members', ids.cat!))
  await pool.query('delete from tabloom.blocked')
  const { id } = await ok('POST', '/api/groups', { name: '總務部' })
  await ok('POST', `/api/groups/${id}/people`, { emails: ['cat@example.com'] })
  await ok('POST', url('groups'), { group: id, access: 'view', hidden: [T] })
  const to = `group:${(await pool.query('select id from tabloom.shares where group_id = $1', [id])).rows[0].id}`
  const seen = async () => (await ok<DatabaseContents>('GET', url('tables'), undefined, who.cat)).tables.find((t) => t.name === T)?.fields.map((f) => f.name)
  expect(await seen()).toBeUndefined()
  // 整張開放（同意「想看這張表」走的也是這一條）：沒有人決定過的身分證字號不會跟著打開。
  await ok('PUT', url('members', to, 'limits', T), { match: 'all', filters: [] }, who.amy)
  const fields = await seen()
  expect(fields).toContain('金額')
  expect(fields).not.toContain('身分證字號')
  // 負責人之後說大家看得到，才打開。
  await ok('PUT', url('tables', T, 'grades'), { levels: { 身分證字號: 'open' } }, who.amy)
  expect(await seen()).toContain('身分證字號')
})

test('群組從能改變成只能看：沒有人決定過的敏感欄位補收一次', async () => {
  await ok('DELETE', url('members', ids.cat!))
  await pool.query('delete from tabloom.blocked')
  const { id } = await ok('POST', '/api/groups', { name: '業務部' })
  await ok('POST', `/api/groups/${id}/people`, { emails: ['cat@example.com'] })
  await ok('POST', url('groups'), { group: id, access: 'edit' })
  const share = (await pool.query('select id::text from tabloom.shares where group_id = $1', [id])).rows[0].id
  const seen = async () => (await ok<DatabaseContents>('GET', url('tables'), undefined, who.cat)).tables.find((t) => t.name === T)?.fields.map((f) => f.name)
  // 能改的群組是一起填資料的人，不自動收。
  expect(await seen()).toContain('身分證字號')
  expect((await ok('PATCH', url('groups', share), { access: 'view' })).covered).toBeGreaterThanOrEqual(1)
  expect(await seen()).toContain('金額')
  expect(await seen()).not.toContain('身分證字號')
})

test('不經 tabloom、直接在資料庫建的表：照樣公開，但看起來敏感的欄位在群組的人看到之前就先收起來', async () => {
  await group('總務部', 'cat')
  const seen = async (name: string) => (await ok<DatabaseContents>('GET', url('tables'), undefined, who.cat)).tables.find((x) => x.name === name)?.fields.map((f) => f.name)
  await pool.query(`create table ${SCHEMA}."外面建的" (id bigint generated always as identity primary key, "姓名" text, "身分證字號" text, "座位" text);
    insert into ${SCHEMA}."外面建的" ("姓名", "身分證字號", "座位") values ('王小明', 'A123456789', '3F-12')`)
  // 第一次看到就已經收好了，沒有先露出來的那一下；其他欄位照樣公開。
  const first = await seen('外面建的')
  expect(first).toEqual(expect.arrayContaining(['姓名', '座位']))
  expect(first).not.toContain('身分證字號')
  // 管理者看得到全部，「為什麼他看不到」說得出來。
  expect((await ok<DatabaseContents>('GET', url('tables'))).tables.find((x) => x.name === '外面建的')!.fields.map((f) => f.name)).toContain('身分證字號')
  // 能決定的人在「要處理的」看得到有欄位等他決定；決定之後就不再列。
  expect((await ok('GET', url('sees'))).covered).toContainEqual({ table: '外面建的', fields: ['身分證字號'] })
  expect((await ok('GET', url('sees'), undefined, who.ben)).covered).toBeUndefined()
  // 負責的人打開之後就一直開著，不會被當成新發現的再收一次。
  await ok('PUT', url('tables', '外面建的', 'grades'), { levels: { 身分證字號: 'open' } })
  expect(await seen('外面建的')).toContain('身分證字號')
  expect(((await ok('GET', url('sees'))).covered ?? []).map((c: { table: string }) => c.table)).not.toContain('外面建的')
  await pool.query(`create table ${SCHEMA}."另一張" (id bigint generated always as identity primary key, "備註" text)`)
  expect(await seen('另一張')).toContain('備註')
  expect(await seen('外面建的')).toContain('身分證字號')
})

test('表用 SQL 刪掉再用同名重建：看不到、只看幾筆、收起來的欄位都還在，個別邀請與群組都一樣', async () => {
  await group('總務部', 'cat')
  const to = `group:${(await pool.query('select id from tabloom.shares')).rows[0].id}`
  const make = (name: string) => pool.query(`drop table if exists ${SCHEMA}."${name}" cascade; create table ${SCHEMA}."${name}" (id bigint generated always as identity primary key, "項目" text, "部門" text, "備註" text);
    insert into ${SCHEMA}."${name}" ("項目", "部門", "備註") values ('甲', '業務', '一'), ('乙', '研發', '二')`)
  const rows = async (name: string, by: string) => { const r = await send('POST', url('tables', name, 'query'), { match: 'all', filters: [], sorts: [], search: '', limit: 50, offset: 0 }, who[by]); return r.status === 200 ? r.body.rows.map((x: { values: Record<string, unknown> }) => x.values) : r.status }
  for (const name of ['整張', '幾筆', '欄位']) await make(name)
  for (const who_ of [ids.ben!, to]) {
    await ok('PUT', url('members', who_, 'limits', '整張'), { match: 'all', filters: [], hidden: true })
    await ok('PUT', url('members', who_, 'limits', '幾筆'), { match: 'all', filters: [{ field: '部門', op: 'is', value: '業務' }] })
    await ok('PUT', url('members', who_, 'limits', '欄位'), { match: 'all', filters: [], columns: { 備註: 'hide' } })
  }
  const check = async () => {
    for (const by of ['ben', 'cat']) {
      expect([by, await rows('整張', by)]).toEqual([by, 404])
      expect([by, (await rows('幾筆', by)).map((v: { 項目: string }) => v.項目)]).toEqual([by, ['甲']])
      expect([by, Object.keys((await rows('欄位', by))[0])]).toEqual([by, expect.not.arrayContaining(['備註'])])
      expect((await rows('欄位', by)).length).toBe(2)
    }
  }
  await check()
  // 排程每晚整張換新：刪掉再用同名重建。
  for (const name of ['整張', '幾筆', '欄位']) await make(name)
  await check()
})

test('用 SQL 在看過的表加欄位：看起來敏感的在群組的人看到之前先收起來，其他的照常', async () => {
  await group('總務部', 'cat')
  const seen = async () => (await ok<DatabaseContents>('GET', url('tables'), undefined, who.cat)).tables.find((t) => t.name === T)!.fields.map((f) => f.name)
  await ok('PUT', url('tables', T, 'grades'), { levels: { 客戶名稱: 'open', 電話: 'open', 身分證字號: 'open' } }, who.amy)
  expect(await seen()).toEqual(expect.arrayContaining(ALL))
  await pool.query(`alter table ${SCHEMA}."${T}" add column "手機" text, add column "護照號碼" text, add column "樓層" text`)
  const now = await seen()
  expect(now).toEqual(expect.arrayContaining([...ALL, '樓層']))
  expect(now).not.toContain('護照號碼')
  // 負責人決定過的不會被再收一次。
  await ok('PUT', url('tables', T, 'grades'), { levels: { 護照號碼: 'open', 手機: 'open' } }, who.amy)
  await pool.query(`alter table ${SCHEMA}."${T}" add column "樓別" text`)
  expect(await seen()).toEqual(expect.arrayContaining([...ALL, '護照號碼', '手機', '樓別']))
})

test('成員正好打開剛用 SQL 建好的表，管理者同時設成整張看不到：兩邊排隊，設好的不會不見', async () => {
  await group('總務部', 'cat')
  const to = `group:${(await pool.query('select id from tabloom.shares')).rows[0].id}`
  const query = { match: 'all', filters: [], sorts: [], search: '', limit: 50, offset: 0 }
  for (const [who_, by] of [[to, 'cat'], [ids.ben!, 'ben']] as const) for (const wait of [0, 15, 40]) {
    const name = `門禁${by}${wait}`
    await pool.query(`create table ${SCHEMA}."${name}" (id bigint generated always as identity primary key, "姓名" text, "手機" text, "身分證字號" text);
      insert into ${SCHEMA}."${name}" ("姓名", "手機", "身分證字號") values ('王小明', '0933-123-456', 'A123456789')`)
    const early = send('POST', url('tables', name, 'query'), query, who[by])
    await new Promise((r) => setTimeout(r, wait))
    const put = await send('PUT', url('members', who_, 'limits', name), { match: 'all', filters: [], hidden: true })
    await early
    expect([name, put.status]).toEqual([name, 200])
    expect([name, (await send('POST', url('tables', name, 'query'), query, who[by])).status]).toEqual([name, 404])
  }
})
