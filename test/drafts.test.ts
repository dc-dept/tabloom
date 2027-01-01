import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import type { AppConnection, Database, DatabaseContents, Members, StaleDraft, TableStage } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'
import { fakeMail } from '../ux/smtp.ts'

// 一張表是草稿還是正式：草稿在資料庫裡就讀不到，不只是畫面上沒有。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_drafts'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const target = { name: '業務資料', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password }

type Created = Awaited<ReturnType<typeof createApp>>
let app: Created['app'], auth: Created['auth'], made: Created, mail: Awaited<ReturnType<typeof fakeMail>>
let db: string
/** 負責人、能建表的、只能看的、同一個群組的兩位。 */
const who: Record<string, string> = {}
const ids: Record<string, string> = {}
let share: string, account: AppConnection

const signUp = async (name: string, admin = false) => `tabloom_session=${(await auth.acceptInvite(await auth.invite(`${name}@example.com`, admin), 'correct horse battery')).token}`
async function send(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, payload?: object, as = 'owner', headers: object = { cookie: who[as] }) {
  const res = await app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', ...headers } })
  return { status: res.statusCode, body: res.json(), text: res.body }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, body } = await send(...args)
  expect([status, body.error]).toEqual([200, undefined])
  return body
}
const url = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
const tables = async (as?: string) => (await ok<DatabaseContents>('GET', url('tables'), undefined, as)).tables
const names = async (as?: string) => (await tables(as)).map((t) => t.name)
const stage = (table: string, as?: string) => ok<TableStage>('GET', url('tables', table, 'stage'), undefined, as)
const setStage = (table: string, body: object, as?: string) => send('PUT', url('tables', table, 'stage'), body, as)
const make = (name: string, more: object = {}, as?: string, fields: object[] = []) => ok('POST', url('tables'), { name, fields: [{ name: '名稱', kind: 'text' }, ...fields], ...more }, as)
const add = async (table: string, values: object, as?: string) => (await ok('POST', url('tables', table, 'rows'), { values }, as)).id as string
const everything = { match: 'all', filters: [], sorts: [], search: '', limit: 100, offset: 0 }
/** 資料庫裡，哪些帳號真的讀得到。 */
const reads = async (table: string) => {
  const { rows } = await pool.query(`select rolname::text as role from pg_roles where rolname ~ '^tabloom_(maker|viewer|group|app|key)_' and has_any_column_privilege(oid, $1::regclass, 'select, insert, update') order by 1`, [`${SCHEMA}."${table}"`])
  return rows.map((r) => r.role.split('_')[1])
}

beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  mail = await fakeMail()
  made = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000', mail: mail.options })
  ;({ app, auth } = made)
  who.owner = await signUp('owner', true)
  for (const name of ['maker', 'viewer', 'ann', 'bob']) who[name] = await signUp(name)
  for (const u of await ok('GET', '/api/users')) ids[u.email.split('@')[0]] = u.id
})
const clean = async () => {
  if (db) await ok('DELETE', `/api/databases/${db}`)
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
  for (const { rolname } of (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(maker|viewer|group|app|key|owner)_'`)).rows) await dropRole(pool, rolname)
}
beforeEach(async () => {
  await clean()
  await pool.query(`create schema ${SCHEMA}; delete from tabloom.groups`)
  db = (await ok<Database>('POST', '/api/databases', target)).id
  await ok('POST', url('members'), { email: 'maker@example.com', access: 'edit' })
  await ok('POST', url('members'), { email: 'viewer@example.com', access: 'view' })
  const { id } = await ok('POST', '/api/groups', { name: '業務部' })
  await ok('POST', `/api/groups/${id}/people`, { emails: ['ann@example.com', 'bob@example.com'] })
  await ok('POST', url('groups'), { group: id, access: 'edit' })
  share = `group:${(await ok<Members>('GET', url('members'))).groups[0]!.id}`
  account = (await ok('POST', url('accounts'), { name: '報表', access: 'view' })).connection
  await make('客戶')
})
afterAll(async () => { await clean(); await app.close(); await pool.end(); await mail.close() })

test('草稿只有負責人與建立的人看得到，資料庫裡別的帳號也讀不到；按一下變成正式，資料都還在', async () => {
  await make('報價', { draft: true }, 'maker', [{ name: '客戶', kind: 'link', linkTable: '客戶' }, { name: '相關', kind: 'links', linkTable: '客戶' }])
  const client = await add('客戶', { 名稱: '甲' })
  await add('報價', { 名稱: '密報價', 客戶: client, 相關: client }, 'maker')
  expect((await tables('maker')).find((t) => t.name === '報價')!.draft).toMatchObject({ by: 'maker@example.com' })
  expect(await names()).toContain('報價')
  for (const as of ['viewer', 'ann', 'bob']) {
    expect(await names(as)).toEqual(['客戶'])
    expect((await send('POST', url('tables', '報價', 'query'), everything, as)).status).toBe(404)
    for (const [method, path, body] of [['POST', url('find'), { text: '密報價' }], ['GET', url('tables', '客戶', 'rows', client, 'backlinks'), undefined]] as const) {
      expect((await send(method, path, body, as)).text).not.toMatch(/報價/)
    }
  }
  expect(await reads('報價')).toEqual(['maker'])
  expect(await reads('報價的相關')).toEqual(['maker'])
  // 給其他程式的帳號直接連線也讀不到。
  const direct = createPool({ host: account.host, port: account.port, database: account.database, user: account.username, password: account.password })
  await expect(direct.query(`select * from ${SCHEMA}."報價"`)).rejects.toMatchObject({ code: '42501' })

  expect((await setStage('報價', { draft: false }, 'viewer')).status).toBe(404)
  await ok('PUT', url('tables', '報價', 'stage'), { draft: false }, 'maker')
  expect(await reads('報價')).toEqual(['app', 'group', 'maker', 'viewer'])
  expect(await reads('報價的相關')).toEqual(['app', 'group', 'maker', 'viewer'])
  expect((await direct.query(`select "名稱" from ${SCHEMA}."報價"`)).rows).toEqual([{ 名稱: '密報價' }])
  await direct.end()
  for (const as of ['owner', 'viewer', 'ann']) {
    expect((await tables(as)).find((t) => t.name === '報價')!.draft).toBeUndefined()
    expect((await ok('POST', url('tables', '報價', 'query'), everything, as)).rows[0].values.名稱).toBe('密報價')
  }
  expect((await send('POST', url('tables', '報價', 'rows'), { values: { 名稱: '乙' } }, 'viewer')).status).toBe(403)
  await add('報價', { 名稱: '丙' }, 'ann')
})

test('以前的表和直接在資料庫建立的表都算正式', async () => {
  await pool.query(`create table ${SCHEMA}."舊表" (id bigint primary key, "名稱" text)`)
  expect((await tables()).every((t) => !t.draft)).toBe(true)
  expect(await names('viewer')).toEqual(['客戶', '舊表'])
})

test('邀請同事一起看草稿；群組共用一個帳號，仍然只有受邀的那一位看得到', async () => {
  await make('草案', { draft: true }, 'maker')
  await add('草案', { 名稱: '密' }, 'maker')
  await ok('PUT', url('tables', '草案', 'stage'), { draft: true, guests: [ids.ann, ids.viewer] }, 'maker')
  expect([await names('ann'), await names('bob'), await names('viewer')]).toEqual([['客戶', '草案'], ['客戶'], ['客戶', '草案']])
  expect((await send('POST', url('tables', '草案', 'query'), everything, 'bob')).status).toBe(404)
  // 個人金鑰照本人的。
  const { token } = await ok('POST', url('my-keys'), { name: 'AI', tables: ['客戶', '草案'], write: false, create: false, days: 30 }, 'ann')
  const asAi = async () => (await send('GET', '/api/v1/tables', undefined, 'ann', { authorization: `Bearer ${token}` })).text
  expect(await asAi()).toMatch(/草案.*還是草稿/)
  await ok('PUT', url('tables', '草案', 'stage'), { draft: true, guests: [] }, 'maker')
  expect(await names('ann')).toEqual(['客戶'])
  expect(await asAi()).not.toMatch(/草案/)
  expect(await reads('草案')).toEqual(['maker'])
  // 整個群組。
  await ok('PUT', url('tables', '草案', 'stage'), { draft: true, guests: [share] }, 'maker')
  expect(await names('bob')).toContain('草案')
  // 沒有權限的人不能自己把自己加進去。
  expect((await setStage('草案', { draft: true, guests: [ids.bob] }, 'bob')).status).toBe(403)
})

test('之後才加入的人、換了權限的人與新開的帳號，一樣看不到草稿；移除再加回來不會沿用以前的邀請', async () => {
  await make('草案', { draft: true })
  await ok('PUT', url('tables', '草案', 'stage'), { draft: true, guests: [ids.viewer] })
  await ok('PATCH', url('members', ids.maker!), { access: 'edit' })
  await ok('POST', url('accounts'), { name: '備援', access: 'edit' })
  expect(await names('maker')).toEqual(['客戶'])
  expect(await reads('草案')).toEqual(['viewer'])
  await ok('DELETE', url('members', ids.viewer!))
  await ok('POST', url('members'), { email: 'viewer@example.com', access: 'edit' })
  expect(await names('viewer')).toEqual(['客戶'])
  expect(await reads('草案')).toEqual([])
  await ok('PUT', url('tables', '草案', 'stage'), { draft: false })
  expect(await reads('草案')).toEqual(['app', 'app', 'group', 'maker', 'viewer'])
})

test('變成正式時照每個人原本的限制開放', async () => {
  await make('薪資', { draft: true, hiddenFrom: [ids.viewer] }, undefined, [{ name: '金額', kind: 'number' }, { name: '部門', kind: 'text' }])
  await add('薪資', { 名稱: '甲', 金額: '1', 部門: '業務' })
  await add('薪資', { 名稱: '乙', 金額: '2', 部門: '研發' })
  await ok('PUT', url('members', ids.maker!, 'limits', '薪資'), { match: 'all', filters: [{ field: '部門', op: 'is', value: '業務' }], columns: { 金額: 'hide' } })
  expect(await reads('薪資')).toEqual([])
  expect((await ok<Members>('GET', url('members'))).members.flatMap((m) => m.limits).every((l) => l.active)).toBe(true)
  // 還是草稿時改欄位名稱，限制要跟著走。
  await ok('PATCH', url('tables', '薪資', 'fields', '金額'), { name: '月薪' })
  await ok('PATCH', url('tables', '薪資', 'fields', '部門'), { name: '單位' })
  expect((await stage('薪資')).people.map((p) => [p.name, p.will])).toEqual([['群組「業務部」', 'all'], ['ann@example.com', 'all'], ['bob@example.com', 'all'], ['maker@example.com', 'part'], ['viewer@example.com', 'none']])
  expect((await setStage('薪資', { draft: true, guests: [ids.viewer] })).status).toBe(409)
  await ok('PUT', url('tables', '薪資', 'stage'), { draft: false })
  expect(await names('viewer')).toEqual(['客戶'])
  const mine = (await tables('maker')).find((t) => t.name === '薪資')!
  expect(mine.fields.map((f) => f.name)).toEqual(['id', '名稱', '單位'].map((n) => (n === 'id' ? mine.primaryKey : n)))
  expect((await ok('POST', url('tables', '薪資', 'query'), everything, 'maker')).rows.map((r: any) => r.values.名稱)).toEqual(['甲'])
})

test('改回草稿：先說會影響誰，確認後才改；金鑰先停掉，變成正式時接回來', async () => {
  await add('客戶', { 名稱: '甲' })
  await make('訂單', {}, undefined, [{ name: '客戶', kind: 'link', linkTable: '客戶' }])
  const { token } = await ok('POST', url('keys'), { name: '總機', tables: ['客戶'] })
  const asKey = async () => (await send('GET', '/api/v1/tables', undefined, 'owner', { authorization: `Bearer ${token}` })).text
  const now = await stage('客戶')
  expect(now).toMatchObject({ draft: null, apps: { count: 2, names: ['帳號「報表」', '金鑰「總機」'] }, from: ['訂單'], busy: 0 })
  expect((await setStage('客戶', { draft: true })).status).toBe(409)
  await ok('PUT', url('tables', '客戶', 'stage'), { draft: true, agreed: true })
  expect(await reads('客戶')).toEqual([])
  expect(await asKey()).not.toMatch(/客戶/)
  expect((await tables('viewer')).map((t) => [t.name, t.fields.map((f) => f.name).includes('客戶')])).toEqual([['訂單', false]])
  expect((await stage('客戶')).apps).toEqual({ count: 2, names: ['帳號「報表」', '金鑰「總機」'] })
  const key = (await ok('GET', url('keys')))[0]
  expect((await send('PUT', url('keys', key.id), { tables: ['客戶'] })).status).toBe(409)
  await ok('PUT', url('tables', '客戶', 'stage'), { draft: false })
  expect(await reads('客戶')).toEqual(['app', 'group', 'key', 'maker', 'viewer'])
  expect(await asKey()).toMatch(/客戶/)
})

test('相連的草稿一起變成正式；從草稿拆出來的表和明細表也是草稿', async () => {
  await make('專案', { draft: true }, 'maker', [{ name: '負責部門', kind: 'text' }, { name: '1月', kind: 'number' }, { name: '2月', kind: 'number' }])
  await add('專案', { 名稱: 'A', 負責部門: '業務', '1月': '1', '2月': '2' }, 'maker')
  await add('專案', { 名稱: 'B', 負責部門: '業務', '1月': '3' }, 'maker')
  await ok('POST', url('tables', '專案', 'split'), { by: '負責部門', fields: [], name: '部門' }, 'maker')
  const { columns, dated, by, values, name } = await ok('POST', url('tables', '專案', 'spread', 'suggest'), { fields: ['1月', '2月'] }, 'maker')
  const detail = (await ok('POST', url('tables', '專案', 'spread'), { columns, dated, by, values, name }, 'maker')).name
  expect(await names('viewer')).toEqual(['客戶'])
  for (const t of ['專案', '部門', detail]) expect(await reads(t)).toEqual(['maker'])
  expect((await setStage(detail, { draft: false }, 'maker')).status).toBe(409)
  expect((await stage('專案', 'maker')).linked).toEqual(['部門'])
  await ok('PUT', url('tables', '專案', 'stage'), { draft: false, also: ['部門'] }, 'maker')
  expect((await names('viewer')).toSorted()).toEqual(['客戶', '專案', '部門', detail].toSorted())
})

test('開放給大家填的表單，改回草稿就先不能填；草稿不能開放', async () => {
  const { id } = await ok('POST', url('tables', '客戶', 'views'), { kind: 'form', name: '登記', config: { match: 'all', filters: [], sorts: [], hidden: [], form: { intro: '', fields: ['名稱'], required: [] } } })
  await ok('PUT', url('views', id, 'anyone'), { anyone: true })
  await ok('GET', url('forms', id), undefined, 'bob')
  expect((await stage('客戶')).stops).toEqual(['開放大家填的「登記」'])
  await ok('PUT', url('tables', '客戶', 'stage'), { draft: true, agreed: true })
  expect((await send('GET', url('forms', id), undefined, 'bob')).status).toBe(409)
  await ok('PUT', url('tables', '客戶', 'stage'), { draft: false })
  await ok('GET', url('forms', id), undefined, 'bob')
})

test('大家的畫面，名稱照每個人看得到的表格說；刪除後也一樣', async () => {
  await make('月結'); await make('訂單', {}, 'maker')
  const plain = { match: 'all', filters: [], sorts: [], hidden: [] }, both = { ...plain, tiles: [{ table: '月結' }, { table: '訂單' }] }
  const view = await ok('POST', url('tables', '訂單', 'views'), { kind: 'overview', name: '月結總覽', config: both })
  await ok('POST', url('tables', '訂單', 'views'), { kind: 'overview', name: '每天看的', config: both })
  await pool.query(`insert into tabloom.deliveries (view_id, database_id, every, day, hour, detail, people, zone, sent_on) values ($1, $2, 'week', 1, 9, false, '{}', 'UTC', '2099-01-01')`, [view.id, db])
  // 整張表看不到，和看不到其中一欄一樣；其他的表都看得到全部。
  for (const user of [ids.maker!, share]) await ok('PUT', url('members', user, 'limits', '月結'), { match: 'all', filters: [], hidden: true })
  const called = async (as: string) => (await tables(as)).find((t) => t.name === '訂單')!.views.map((v) => v.name)
  const check = async () => {
    for (const as of ['maker', 'ann']) expect(await called(as), as).toEqual(['報告', '每天看的'])
    expect(await called('owner')).toEqual(['月結總覽', '每天看的'])
    expect([(await stage('訂單', 'maker')).stops, (await stage('訂單')).stops]).toEqual([['定時送出的「報告」'], ['定時送出的「月結總覽」']])
  }
  await check()
  expect(await called('viewer')).toEqual(['月結總覽', '每天看的'])
  await ok('DELETE', url('tables', '月結'))
  await check()
})

test('群組裡的人離開後，那個群組的帳號不再讀得到他的草稿', async () => {
  await make('草案', { draft: true })
  await ok('PUT', url('tables', '草案', 'stage'), { draft: true, guests: [ids.ann] })
  expect(await reads('草案')).toEqual(['group'])
  await ok('DELETE', url('members', ids.ann!))
  await names('bob')
  expect(await reads('草案')).toEqual([])
})

/** 假裝這張草稿是幾天前建立的。 */
const age = (table: string, days: number) => pool.query(`update tabloom.drafts set at = now() - make_interval(days => $2::int, mins => 1), since = null where table_name = $1`, [table, days])
const stale = async (as?: string) => (await ok<StaleDraft[]>('GET', url('drafts'), undefined, as)).map((d) => [d.table, d.days, d.mine, d.again])
const posted = async () => { mail.mails.length = 0; await made.remindStale(); return mail.mails.map((m) => ({ to: m.to.split('@')[0], text: mail.textOf(m.data) })).toSorted((a, b) => a.to!.localeCompare(b.to!)) }

test('草稿放了一週問負責的人，再兩週也問管理者；只提醒，不會自己公開，也不會自己刪除', async () => {
  await make('報價', { draft: true }, 'maker')
  await add('報價', { 名稱: '密報價' }, 'maker')
  expect([await stale('maker'), await stale(), await posted()]).toEqual([[], [], []])
  await age('報價', 6)
  expect([await stale('maker'), await posted()]).toEqual([[], []])
  await age('報價', 8)
  expect([await stale('maker'), await stale(), await stale('viewer')]).toEqual([[['報價', 8, true, false]], [], []])
  // 每一次只寄一封，連結打開就是那張草稿；信裡沒有內容。
  const [first, ...rest] = await posted()
  expect([first!.to, rest]).toEqual(['maker', []])
  expect(first!.text).toContain(`http://localhost:3000/#${db}/${encodeURIComponent('報價')}?stage=1`)
  expect(first!.text).toContain('不會自動公開')
  expect(first!.text).not.toContain('密報價')
  expect(await posted()).toEqual([])
  // 還是沒有處理，管理者也會知道。
  await age('報價', 22)
  expect([await stale('maker'), await stale(), await stale('viewer'), await stale('ann')]).toEqual([[['報價', 22, true, true]], [['報價', 22, false, true]], [], []])
  const second = await posted()
  expect(second.map((m) => m.to)).toEqual(['maker', 'owner'])
  expect(second[1]!.text).toContain('由 maker@example.com 負責')
  expect(await posted()).toEqual([])
  // 放再久都還是草稿。
  await age('報價', 400)
  expect(await posted()).toEqual([])
  expect(await names('viewer')).toEqual(['客戶'])
  expect(await reads('報價')).toEqual(['maker'])
  // 按了才變成正式，之後不再問。
  await ok('PUT', url('tables', '報價', 'stage'), { draft: false }, 'maker')
  expect([await stale('maker'), await stale()]).toEqual([[], []])
  expect(await names('viewer')).toContain('報價')
})

test('說還在準備，兩週後才再問；別人不能替他說；寄不出去的下次再寄', async () => {
  await make('草案', { draft: true }, 'maker')
  await age('草案', 8)
  mail.refused.add('maker@example.com')
  await made.remindStale()
  mail.refused.clear()
  expect((await posted()).map((m) => m.to)).toEqual(['maker'])
  expect((await send('POST', url('tables', '草案', 'stage', 'wait'), {}, 'viewer')).status).toBe(404)
  await ok('POST', url('tables', '草案', 'stage', 'wait'), {}, 'maker')
  expect([await stale('maker'), await posted()]).toEqual([[], []])
  await pool.query(`update tabloom.drafts set at = at - interval '15 days', since = since - interval '15 days'`)
  expect([await stale('maker'), await stale()]).toEqual([[['草案', 23, true, false]], []])
  expect((await posted()).map((m) => m.to)).toEqual(['maker'])
  expect((await send('POST', url('tables', '客戶', 'stage', 'wait'), {})).status).toBe(409)
  // 只給自己用的（例如自己的名片）不再問，也不會問到管理者。
  await ok('POST', url('tables', '草案', 'stage', 'wait'), { alone: true }, 'maker')
  await pool.query(`update tabloom.drafts set at = at - interval '400 days', since = since - interval '400 days'`)
  expect([await stale('maker'), await stale(), await posted()]).toEqual([[], [], []])
}, 60_000)

test('管理者能把放著的草稿交給看得到它的人；接手的人也有時間準備', async () => {
  await ok('POST', url('members'), { email: 'ann@example.com', access: 'edit' })
  await ok('POST', url('members'), { email: 'bob@example.com', access: 'edit' })
  await make('草案', { draft: true }, 'maker')
  await ok('PUT', url('tables', '草案', 'stage'), { draft: true, guests: [ids.ann] }, 'maker')
  await age('草案', 22)
  expect((await send('GET', url('tables', '草案', 'heirs'), undefined, 'maker')).status).toBe(403)
  const { who: now, people } = await ok('GET', url('tables', '草案', 'heirs'))
  expect(now).toBe('maker@example.com')
  expect(people.map((p: { email: string }) => p.email).toSorted()).toEqual(['ann@example.com', 'maker@example.com', 'owner@example.com'])
  expect((await send('PUT', url('leaving'), { items: [{ table: '草案', to: 'bob@example.com' }] })).status).toBe(409)
  await ok('PUT', url('leaving'), { items: [{ table: '草案', to: 'ann@example.com' }] })
  expect([await stale('ann'), await stale('maker'), await stale()]).toEqual([[], [], []])
  await pool.query(`update tabloom.drafts set since = now() - interval '8 days'`)
  expect((await stale('ann')).map((d) => d[0])).toEqual(['草案'])
})

test('平台總覽只有放太久的草稿有幾張，沒有名稱', async () => {
  await make('密草一', { draft: true }); await make('密草二', { draft: true })
  await age('密草一', 30)
  const { text, body } = await send('GET', '/api/registry')
  const risk = body.databases.find((d: { name: string }) => d.name === '業務資料').risks.find((r: { code: string }) => r.code === 'drafts')
  expect(risk).toMatchObject({ code: 'drafts', n: 1 })
  expect(text).not.toContain('密草')
})
