import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Database, DatabaseContents, OpenForm, View } from '../shared/types.ts'
import { inOrder, questionsNow } from '../shared/view/formRules.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'

// 開放給每個人填的表單：沒受邀的人只能送出，看不到、也猜不出表格裡的內容。
// 不該看到的內容與名稱一律含有「密」。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_forms'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
let app: Awaited<ReturnType<typeof createApp>>['app']
let owner: string, editor: string, guest: string, db: string, other: string
const config = { match: 'all', filters: [], sorts: [], hidden: [] }
type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

const send = async (method: Method, url: string, payload?: object, who = owner) => {
  const res = await app.inject({ method, url: encodeURI(url), payload, headers: { host: 'localhost:3000', ...(who && { cookie: who }) } })
  return { status: res.statusCode, text: res.body }
}
const ok = async <T = any>(...args: Parameters<typeof send>): Promise<T> => {
  const { status, text } = await send(...args)
  expect([status, status === 200 ? '' : text], `${args[0]} ${args[1]}`).toEqual([200, ''])
  return JSON.parse(text)
}
const drop = async () => {
  const { rows } = await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_fmember_'`)
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
  for (const r of rows) await dropRole(pool, r.rolname)
}
const makeForm = (fields: string[], required: string[] = [], intro = '請填') =>
  ok<View>('POST', `/api/databases/${db}/tables/報修密單/views`, { kind: 'form', name: '報修', config: { ...config, form: { intro, fields, required } } })
const open = (id: string, anyone = true, who = owner) => send('PUT', `/api/databases/${db}/views/${id}/anyone`, { anyone }, who)
const read = (id: string, who = guest, at = db) => send('GET', `/api/databases/${at}/forms/${id}`, undefined, who)
const fill = (id: string, values: object, who = guest, at = db) => send('POST', `/api/databases/${at}/forms/${id}`, { values }, who)
const table = async (name = '報修密單') => (await ok<DatabaseContents>('GET', `/api/databases/${db}/tables`)).tables.find((t) => t.name === name)!
const rows = async () => (await pool.query(`select * from ${SCHEMA}."報修密單" order by id`)).rows

beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  await drop()
  const created = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  app = created.app
  const signUp = async (email: string, admin = false) => `tabloom_session=${(await created.auth.acceptInvite(await created.auth.invite(email, admin), 'correct horse battery')).token}`
  owner = await signUp('owner@example.com', true)
  editor = await signUp('fmember@example.com')
  guest = await signUp('guest@example.com')
  await pool.query(`create schema ${SCHEMA}`)
  const target = { host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password }
  db = (await ok<Database>('POST', '/api/databases', { name: '密庫', ...target })).id
  other = (await ok<Database>('POST', '/api/databases', { name: '別的', ...target })).id
  await ok('POST', `/api/databases/${db}/members`, { email: 'fmember@example.com', access: 'edit' })
  await ok('POST', `/api/databases/${db}/tables`, { name: '密設備', fields: [{ name: '名稱', kind: 'text' }] })
  await ok('POST', `/api/databases/${db}/tables`, { name: '報修密單', fields: [
    { name: '問題', kind: 'text' }, { name: '數量', kind: 'number' }, { name: '類別', kind: 'select', options: ['電腦', '冷氣'] }, { name: '急件', kind: 'checkbox' },
    { name: '密處理', kind: 'text' }, { name: '單號', kind: 'text' }, { name: '密設備', kind: 'link', linkTable: '密設備' }, { name: '密負責', kind: 'person' }] })
  await ok('POST', `/api/databases/${db}/tables/密設備/rows`, { values: { 名稱: '密機一號' } })
  await ok('POST', `/api/databases/${db}/tables/報修密單/rows`, { values: { 問題: '密問題', 單號: '密A1', 密處理: '密' } })
  await pool.query(`create unique index on ${SCHEMA}."報修密單" (lower("單號"))`)
}, 60_000)
afterAll(async () => { await drop(); await app.close(); await pool.end() })

test('開放後，沒受邀的人只拿得到問題與選項，送出後記下是誰填的', async () => {
  const { id } = await makeForm(['問題', '數量', '類別', '急件'], ['問題'])
  expect((await read(id)).status).toBe(404)
  expect((await fill(id, { 問題: 'x' })).status).toBe(404)
  await ok('PUT', `/api/databases/${db}/views/${id}/anyone`, { anyone: true })
  const got = await read(id)
  expect(JSON.parse(got.text) satisfies OpenForm).toEqual({ name: '報修', intro: '請填', questions: [
    { name: '問題', kind: 'text', required: true }, { name: '數量', kind: 'number', required: false },
    { name: '類別', kind: 'select', required: false, options: ['電腦', '冷氣'] }, { name: '急件', kind: 'checkbox', required: false }] })
  const before = (await rows()).length
  const sent = await fill(id, { 問題: '螢幕不亮', 數量: '2', 類別: '電腦', 急件: true })
  expect(sent).toEqual({ status: 200, text: '{}' })
  const all = await rows()
  expect(all).toHaveLength(before + 1)
  expect(all.at(-1)).toMatchObject({ 問題: '螢幕不亮', 類別: '電腦', 急件: true })
  const history = await ok('GET', `/api/databases/${db}/tables/報修密單/rows/${all.at(-1).id}/history`)
  expect(JSON.stringify(history)).toContain('guest@example.com')
  // 填過也不會變成成員。
  expect((await ok<Database[]>('GET', '/api/databases', undefined, guest))).toEqual([])
  expect((await send('GET', `/api/databases/${db}/tables`, undefined, guest)).status).toBe(404)
  expect((await read(id, '')).status).toBe(401)
  expect((await fill(id, { 問題: 'x' }, '')).status).toBe(401)
  // 關掉就馬上不能填。
  await ok('PUT', `/api/databases/${db}/views/${id}/anyone`, { anyone: false })
  expect((await read(id)).status).toBe(404)
  expect((await fill(id, { 問題: 'x' })).status).toBe(404)
})

test('只有管理者能開放；能改畫面的同事不能順便打開', async () => {
  const { id, config: saved } = await makeForm(['問題'])
  expect((await open(id, true, editor)).status).toBe(403)
  expect((await open(id, true, guest)).status).toBe(404)
  await ok('PATCH', `/api/databases/${db}/views/${id}`, { config: { ...saved, anyone: [{ name: '問題', kind: 'text' }] } }, editor)
  expect((await read(id)).status).toBe(404)
  const made = await ok<View>('POST', `/api/databases/${db}/tables/報修密單/views`, { kind: 'form', name: 'x', config: { ...saved, anyone: [{ name: '問題', kind: 'text' }] } }, editor)
  expect((await read(made.id)).status).toBe(404)
  // 開放之後同事改說明，還是開著，也不能靠修改關掉或漏掉。
  expect((await open(id)).status).toBe(200)
  await ok('PATCH', `/api/databases/${db}/views/${id}`, { config: { ...saved, form: { ...saved.form, intro: '新的說明' } } }, editor)
  expect(JSON.parse((await read(id)).text).intro).toBe('新的說明')
})

test('會交出別張表、同事名單，或猜得出已有內容的欄位，不能開放', async () => {
  for (const [field, why] of [['密設備', '整份名單'], ['密負責', '整份名單'], ['單號', '不能重複']] as const) {
    const { id } = await makeForm(['問題', field])
    const { status, text } = await open(id)
    expect([field, status]).toEqual([field, 200])
    expect(JSON.parse(text)).toEqual({ problem: expect.stringContaining(why), drop: [field] })
    expect((await read(id)).status).toBe(404)
  }
  // 開放之後同事才加的，沒受邀的人看不到，也送不進來；其他題照樣能填。
  const { id, config: saved } = await makeForm(['問題'])
  expect((await open(id)).status).toBe(200)
  const only = [{ name: '問題', kind: 'text', required: false }]
  for (const field of ['密設備', '密負責', '單號', '類別', '密處理']) {
    await ok('PATCH', `/api/databases/${db}/views/${id}`, { config: { ...saved, form: { intro: '', fields: ['問題', field], required: [field] } } }, editor)
    expect(JSON.parse((await read(id)).text).questions).toEqual(only)
    expect((await fill(id, { 問題: 'x' })).status).toBe(200)
    const refused = await fill(id, { 問題: 'x', [field]: '1' })
    expect([refused.status, /密|單號|類別/.test(refused.text)]).toEqual([409, false])
  }
  // 管理者自己加的就是同意了；會洩漏的還是不給。
  await ok('PATCH', `/api/databases/${db}/views/${id}`, { config: { ...saved, form: { intro: '', fields: ['問題', '類別', '單號', '密設備'], required: [] } } })
  expect(JSON.parse((await read(id)).text).questions.map((q: { name: string }) => q.name)).toEqual(['問題', '類別'])
})

test('換類型、新的選項、改名與後來加的規定', async () => {
  const base = `/api/databases/${db}/tables/報修密單`
  await ok('POST', `${base}/fields`, { name: '姓名', kind: 'text' })
  await ok('POST', `${base}/rows`, { values: { 問題: 'x', 姓名: '密王小明' } })
  const { id } = await makeForm(['問題', '姓名', '類別'])
  expect((await open(id)).status).toBe(200)
  const asked = async () => JSON.parse((await read(id)).text).questions as { name: string; options?: string[] }[]
  // 改成單選時，選項是從已有的內容來的。
  await ok('PATCH', `${base}/fields/姓名`, { kind: 'select' })
  expect((await asked()).map((q) => q.name)).toEqual(['問題', '類別'])
  await ok('PATCH', `${base}/fields/類別`, { options: [{ was: '電腦', name: '電腦' }, { was: '冷氣', name: '冷氣' }, { name: '密專案' }] })
  expect((await asked())[1]!.options).toEqual(['電腦', '冷氣'])
  const [secret, wrong] = [await fill(id, { 問題: 'x', 類別: '密專案' }), await fill(id, { 問題: 'x', 類別: '沒有的' })]
  expect([secret.status, secret.text]).toEqual([400, wrong.text])
  // 管理者只改說明時，還在等的不會跟著放出去；他這次自己加的才算。
  const saved = (await table()).views.find((v) => v.id === id)!.config
  await ok('PATCH', `/api/databases/${db}/views/${id}`, { config: { ...saved, form: { ...saved.form!, intro: '改錯字' } } })
  expect((await asked()).map((q) => [q.name, q.options])).toEqual([['問題', undefined], ['類別', ['電腦', '冷氣']]])
  await ok('PATCH', `/api/databases/${db}/views/${id}`, { config: { ...saved, form: { ...saved.form!, fields: [...saved.form!.fields, '數量'] } } })
  expect((await asked()).map((q) => q.name).toSorted()).toEqual(['問題', '類別', '數量'].toSorted())
  // 管理者再同意一次，就看得到了。
  expect((await open(id)).status).toBe(200)
  expect((await asked()).find((q) => q.name === '類別')!.options).toEqual(['電腦', '冷氣', '密專案'])
  await ok('PATCH', `${base}/fields/類別`, { name: '種類' })
  expect((await asked()).map((q) => q.name)).toContain('種類')
  // 同意過的題目後來不能重複，整份先停下來，也不說是哪一題。
  await pool.query(`create unique index late on ${SCHEMA}."報修密單" ("種類") where id > 100000`)
  for (const got of [await read(id), await fill(id, { 問題: 'x' })]) expect([got.status, /種類|密/.test(got.text)]).toEqual([409, false])
  await pool.query(`drop index ${SCHEMA}.late`)
  // 資料庫規定要填、管理者還沒看過的，也先停下來。
  await pool.query(`alter table ${SCHEMA}."報修密單" add column "密必填" text; update ${SCHEMA}."報修密單" set "密必填" = 'x'; alter table ${SCHEMA}."報修密單" alter column "密必填" set not null`)
  const stopped = await read(id)
  await pool.query(`alter table ${SCHEMA}."報修密單" drop column "密必填"`)
  expect([stopped.status, stopped.text.includes('密')]).toEqual([409, false])
  await ok('PATCH', `${base}/fields/種類`, { name: '類別' })
})

test('算出來的欄位不能重複，或資料庫另外規定要在別張表裡的，也不能開放', async () => {
  const on = async (name: string, fields: string[]) => {
    const { id } = await ok<View>('POST', `/api/databases/${db}/tables/${name}/views`, { kind: 'form', name: '表', config: { ...config, form: { intro: '', fields, required: [] } } })
    return (await ok('PUT', `/api/databases/${db}/views/${id}/anyone`, { anyone: true })).drop
  }
  await ok('POST', `/api/databases/${db}/tables`, { name: '價', fields: [{ name: '品名', kind: 'text' }, { name: '單價', kind: 'number' }, { name: '量', kind: 'number' }] })
  await ok('PUT', `/api/databases/${db}/tables/價/formulas`, { name: '總', formula: { first: '單價', steps: [{ op: '*', field: '量' }] } })
  expect(await on('價', ['單價', '量'])).toBeUndefined()
  await ok('POST', `/api/databases/${db}/tables/價/rules`, { kind: 'unique', fields: ['總'] })
  expect(await on('價', ['品名', '單價', '量'])).toEqual(['單價', '量'])
  await pool.query(`create table ${SCHEMA}.codes (id int generated always as identity primary key, code text unique, a text, b text, unique (a, b));
    create table ${SCHEMA}.ext (id int generated always as identity primary key, near text references ${SCHEMA}.codes (code), a text, b text, note text, raw text,
      up text generated always as (upper(raw)) stored references ${SCHEMA}.codes (code), foreign key (a, b) references ${SCHEMA}.codes (a, b))`)
  expect(new Set(await on('ext', ['near', 'a', 'b', 'note', 'raw']))).toEqual(new Set(['near', 'a', 'b', 'raw']))
  expect(await on('ext', ['note'])).toBeUndefined()
  // 規定只在其中一個分區上。
  await pool.query(`create table ${SCHEMA}.parted (id int not null, code text, note text, primary key (id)) partition by range (id);
    create sequence ${SCHEMA}.parted_id; alter table ${SCHEMA}.parted alter column id set default nextval('${SCHEMA}.parted_id');
    create table ${SCHEMA}.parted_a partition of ${SCHEMA}.parted for values from (1) to (1000); create unique index on ${SCHEMA}.parted_a (code)`)
  expect(await on('parted', ['code', 'note'])).toEqual(['code'])
})

test('看不到某一欄的同事，不能靠表單讀到它或試出它存在', async () => {
  const { id, config: saved } = await makeForm(['問題'])
  expect((await open(id)).status).toBe(200)
  const { rows: [m] } = await pool.query(`select m.username from tabloom.members m join tabloom.users u on u.id = m.user_id where u.email = 'fmember@example.com' and m.database_id = $1`, [db])
  await pool.query(`revoke select on ${SCHEMA}."報修密單" from "${m.username}"; grant select (id, "問題") on ${SCHEMA}."報修密單" to "${m.username}"`)
  try {
    const said = new Set<string>()
    for (const name of ['類別', '密設備', '不存在']) {
      const got = await send('PATCH', `/api/databases/${db}/views/${id}`, { config: { ...saved, form: { intro: '', fields: ['問題', name], required: [name] } } }, editor)
      said.add(`${got.status} ${(await read(id)).text}`)
      expect((await pool.query('select config from tabloom.views where id = $1', [id])).rows[0].config.form).toEqual({ intro: '', fields: ['問題'], required: [] })
      const made = await ok<View>('POST', `/api/databases/${db}/tables/報修密單/views`, { kind: 'form', name: 'x', config: { ...saved, form: { intro: '', fields: ['問題', name], required: [] } } }, editor)
      expect((await pool.query('select config from tabloom.views where id = $1', [made.id])).rows[0].config.form.fields).toEqual(['問題'])
    }
    expect(said.size).toBe(1)
  } finally { await pool.query(`grant select on ${SCHEMA}."報修密單" to "${m.username}"`) }
})

test('不能從別的欄位、別份表單或別的資料庫送進來，錯誤也不透露內容', async () => {
  const { id } = await makeForm(['問題', '數量', '類別'], ['問題'], '')
  expect((await open(id)).status).toBe(200)
  const before = await rows()
  const asked: [object, number][] = [
    [{ 問題: 'x', 密處理: '試試' }, 409], [{ 問題: 'x', 不存在: '1' }, 409], [{ 問題: 'x', id: '1' }, 409], [{ 問題: 'x', 單號: '密A1' }, 409], [{ 問題: 'x', 密設備: '1' }, 409],
    [{}, 400], [{ 問題: '  ' }, 400], [{ 問題: 'x', 類別: '沒有' }, 400], [{ 問題: 'x', 數量: '一堆' }, 400], [{ 問題: 'x', 數量: '9'.repeat(300_000) }, 413],
  ]
  const answers = new Map<string, string>()
  for (const [values, status] of asked) {
    const got = await fill(id, values)
    expect([Object.keys(values), got.status]).toEqual([Object.keys(values), status])
    expect(got.text).not.toMatch(/密|報修/)
    answers.set(Object.keys(values).at(-1) ?? '', got.text)
  }
  // 有這一欄和沒有這一欄，說的一樣。
  expect(answers.get('密處理')).toBe(answers.get('不存在'))
  expect(await rows()).toEqual(before)
  // 別的資料庫、別種畫面、別人的草稿、亂猜的編號，都和沒有一樣。
  const grid = await ok<View>('POST', `/api/databases/${db}/tables/報修密單/views`, { name: '密表', config: { ...config, form: { intro: '', fields: ['問題'], required: [] } } })
  expect((await open(grid.id)).status).toBe(400)
  const same = new Set<string>()
  for (const [view, at] of [[id, other], [grid.id, db], ['999999', db], [id, '999999']] as const) {
    for (const got of [await read(view, guest, at), await fill(view, { 問題: 'x' }, guest, at)]) { expect(got.status).toBe(404); same.add(got.text) }
  }
  expect(same.size).toBe(1)
  for (const bad of ['0x1', "1' or '1'='1", '-1', '1;drop']) expect((await send('GET', `/api/databases/${db}/forms/${bad}`, undefined, guest)).status).toBe(404)
  expect(await rows()).toEqual(before)
})

test('資料庫擋下來時，不寫出原因', async () => {
  const { id } = await makeForm(['問題'])
  expect((await open(id)).status).toBe(200)
  await pool.query(`create function ${SCHEMA}.stop() returns trigger language plpgsql as $$ begin raise exception '密：已經有 %', (select count(*) from ${SCHEMA}."報修密單"); end $$;
    create trigger stop before insert on ${SCHEMA}."報修密單" for each row execute function ${SCHEMA}.stop()`)
  const { status, text } = await fill(id, { 問題: 'x' })
  await pool.query(`drop trigger stop on ${SCHEMA}."報修密單"`)
  expect(status).toBe(409)
  expect(text).not.toMatch(/密|已經有/)
})

test('同一個人短時間送太多會先停', async () => {
  const { id } = await makeForm(['問題'])
  expect((await open(id)).status).toBe(200)
  let status = 200
  for (let i = 0; i < 40 && status === 200; i++) status = (await fill(id, { 問題: `第 ${i} 份` }, editor)).status
  expect(status).toBe(429)
  expect((await fill(id, { 問題: '別人' }, guest)).status).toBe(200)
  expect((await table()).fields.length).toBeGreaterThan(5)
})

// ---- 依前面的答案決定後面問什麼 ----

type Rule = { field: string; op: string; values?: string[] }
const ruled = (fields: string[], rules: { when?: Record<string, Rule>; must?: Record<string, Rule> }, required: string[] = [], who = owner) =>
  ok<View>('POST', `/api/databases/${db}/tables/報修密單/views`, { kind: 'form', name: '報修', config: { ...config, form: { intro: '', fields, required, ...rules } } }, who)
const saved = async (id: string) => (await pool.query('select config from tabloom.views where id = $1', [id])).rows[0].config.form
const last = async () => (await rows()).at(-1)

test('判斷：接在藏起來的題目後面的也藏起來；決定別題的排前面；互相決定時不會兩題都不見', () => {
  const q = (name: string, kind = 'text', options?: string[]) => ({ name, kind, required: false, ...(options && { options }) }) as Parameters<typeof questionsNow>[0][number]
  const all = [q('原因'), q('類別', 'select', ['甲', '乙']), q('細節'), q('金額', 'number'), q('主管'), q('同意', 'checkbox'), q('標籤', 'multi', ['x', 'y'])]
  const form = { required: ['細節'], when: { 原因: { field: '類別', op: 'is', values: ['甲'] }, 細節: { field: '原因', op: 'filled' }, 主管: { field: '金額', op: 'gte', values: ['5000'] } }, must: { 原因: { field: '標籤', op: 'is', values: ['x'] }, 主管: { field: '同意', op: 'isTrue' } } } as const
  const now = (values: object) => questionsNow(all, form as never, values as never).map((s) => s.field.name + (s.must ? '*' : ''))
  expect(inOrder(all, form as never).map((f) => f.name)).toEqual(['類別', '標籤', '原因', '細節', '金額', '同意', '主管'])
  expect(now({})).toEqual(['類別', '標籤', '金額', '同意'])
  expect(now({ 類別: '甲', 標籤: 'y\nx' })).toEqual(['類別', '標籤', '原因*', '金額', '同意'])
  expect(now({ 類別: '甲', 原因: 'a' })).toContain('細節*')
  // 類別改掉以後，原因雖然還填著，後面的細節也不問。
  expect(now({ 類別: '乙', 原因: 'a' })).toEqual(['類別', '標籤', '金額', '同意'])
  expect([now({ 金額: '4999' }).includes('主管'), now({ 金額: '5000' }).includes('主管'), now({ 金額: '6000', 同意: true }).includes('主管*')]).toEqual([false, true, true])
  const loop = { required: [], when: { 原因: { field: '細節', op: 'filled' }, 細節: { field: '原因', op: 'filled' }, 主管: { field: '主管', op: 'filled' } } } as const
  expect(questionsNow(all, loop as never, {}).map((s) => s.field.name)).toContain('主管')
  expect(questionsNow(all, loop as never, { 細節: 'a', 原因: 'b' })).toHaveLength(all.length)
  expect(questionsNow(all, loop as never, {}).length).toBe(all.length - 1)
})

test('藏起來的題目不必填、送了也不存；問到的時候才必填，伺服器也會擋', async () => {
  const rules = { when: { 問題: { field: '類別', op: 'is', values: ['電腦'] }, 急件: { field: '問題', op: 'filled' } }, must: { 數量: { field: '類別', op: 'is', values: ['冷氣'] } } }
  const { id } = await ruled(['問題', '數量', '類別', '急件'], rules, ['問題'])
  expect((await open(id)).status).toBe(200)
  expect(JSON.parse((await read(id)).text)).toMatchObject({ ...rules, questions: [{ name: '問題', required: true }, {}, {}, {}] })
  const base = `/api/databases/${db}/tables/報修密單/rows`
  // 沒受邀的人與成員走不同的路，規定要一樣。
  const ways: ((values: object) => Promise<{ status: number; text: string }>)[] = [(v) => fill(id, v), (v) => send('POST', base, { values: v, form: id }, editor)]
  for (const go of ways) {
    const before = (await rows()).length
    expect((await go({ 類別: '電腦' })).text).toContain('請填寫「問題」')
    expect((await go({ 類別: '冷氣' })).text).toContain('請填寫「數量」')
    expect((await go({ 類別: '電腦', 問題: 'x', 急件: 't' })).status).toBe(400)
    expect(await rows()).toHaveLength(before)
    expect((await go({ 類別: '冷氣', 數量: '2', 問題: '之前打的', 急件: true })).status).toBe(200)
    const row = await last()
    expect([row.類別, Number(row.數量), row.問題, row.急件]).toEqual(['冷氣', 2, null, null])
    expect((await go({ 類別: '電腦', 問題: '不亮', 急件: true })).status).toBe(200)
    expect(await last()).toMatchObject({ 問題: '不亮', 急件: true })
    expect((await go({})).status).toBe(200)
    expect((await go({ 類別: '電腦', 問題: 'x', 密處理: '1' })).status).toBe(409)
  }
  expect((await send('POST', base, { values: { 問題: 'x' }, form: '999999' }, editor)).status).toBe(409)
})

test('資料庫規定要填的一直都要問，不會因為藏起來而送不出去', async () => {
  await ok('POST', `/api/databases/${db}/tables`, { name: '必填表', fields: [{ name: '甲', kind: 'text' }, { name: '乙', kind: 'text' }] })
  await pool.query(`alter table ${SCHEMA}."必填表" alter column "乙" set not null`)
  const { id } = await ok<View>('POST', `/api/databases/${db}/tables/必填表/views`, { kind: 'form', name: '表', config: { ...config, form: { intro: '', fields: ['甲'], required: [], when: { 乙: { field: '甲', op: 'filled' } } } } })
  expect((await open(id)).status).toBe(200)
  const sheet = JSON.parse((await read(id)).text)
  expect([sheet.when, sheet.questions[1]]).toEqual([undefined, { name: '乙', kind: 'text', required: true }])
  expect((await fill(id, {})).text).toContain('請填寫「乙」')
  expect((await fill(id, { 乙: 'x' })).status).toBe(200)
})

test('條件不會帶出沒有開放的題目與選項', async () => {
  const base = `/api/databases/${db}/tables/報修密單`
  const { id, config: was } = await ruled(['問題', '類別'], {})
  expect((await open(id)).status).toBe(200)
  // 同事後來加的條件，用到沒問的、還沒同意的題目，和還沒同意的選項。
  await ok('PATCH', `${base}/fields/類別`, { options: [{ was: '電腦', name: '電腦' }, { was: '冷氣', name: '冷氣' }, { name: '密案' }] })
  const put = (rules: object, fields = ['問題', '類別']) => ok('PATCH', `/api/databases/${db}/views/${id}`, { config: { ...was, form: { intro: '', fields, required: [], ...rules } } }, editor)
  for (const fields of [['問題', '類別'], ['問題', '類別', '密處理']]) {
    await put({ when: { 問題: { field: '密處理', op: 'filled' }, 密處理: { field: '問題', op: 'filled' } }, must: { 類別: { field: '密處理', op: 'filled' } } }, fields)
    const { text } = await read(id)
    expect([text.includes('密'), JSON.parse(text).when]).toEqual([false, undefined])
  }
  await put({ when: { 問題: { field: '類別', op: 'is', values: ['密案', '電腦'] } } })
  expect(JSON.parse((await read(id)).text).when).toEqual({ 問題: { field: '類別', op: 'is', values: ['電腦'] } })
  // 只剩沒開放的選項時，那一題就不會出現，也不說是哪個選項。
  await put({ when: { 問題: { field: '類別', op: 'is', values: ['密案'] } } })
  const { text } = await read(id)
  expect([text.includes('密'), JSON.parse(text).when.問題.values]).toEqual([false, []])
  // 條件用不到的內容不交出去。
  await put({ when: { 問題: { field: '數量', op: 'gte', values: ['密'] } }, must: { 問題: { field: '數量', op: 'filled', values: ['密'] } } }, ['問題', '類別', '數量'])
  expect((await open(id)).status).toBe(200)
  const sheet = JSON.parse((await read(id)).text)
  expect([sheet.when, sheet.must]).toEqual([{ 問題: { field: '數量', op: 'gte', values: [] } }, { 問題: { field: '數量', op: 'filled' } }])
  await ok('PATCH', `${base}/fields/類別`, { options: [{ was: '電腦', name: '電腦' }, { was: '冷氣', name: '冷氣' }] })
})

test('欄位或選項改名，條件跟著改；決定的那一題刪除後，就變成一直都問', async () => {
  const base = `/api/databases/${db}/tables/報修密單`
  await ok('POST', `${base}/fields`, { name: '種類', kind: 'select', options: ['甲', '乙'] })
  const { id } = await ruled(['問題', '數量', '種類'], { when: { 問題: { field: '種類', op: 'is', values: ['甲'] } }, must: { 數量: { field: '種類', op: 'is', values: ['乙'] } } })
  await ok('PATCH', `${base}/fields/種類`, { options: [{ was: '甲', name: '甲、丙' }, { was: '乙', name: '乙' }] })
  await ok('PATCH', `${base}/fields/種類`, { name: '分類' })
  await ok('PATCH', `${base}/fields/數量`, { name: '幾個' })
  expect(await saved(id)).toMatchObject({ when: { 問題: { field: '分類', values: ['甲、丙'] } }, must: { 幾個: { field: '分類', values: ['乙'] } } })
  await ok('PATCH', `${base}/fields/幾個`, { name: '數量' })
  await ok('DELETE', `${base}/fields/分類`)
  expect(await saved(id)).toEqual({ intro: '', fields: ['問題', '數量'], required: [] })
})

test('看不到某一欄的同事改表單時，用到那一欄的條件照舊，也看不到', async () => {
  const { id, config: was } = await ruled(['問題', '數量', '類別'], { when: { 問題: { field: '類別', op: 'is', values: ['電腦'] } } })
  const { rows: [m] } = await pool.query(`select m.username from tabloom.members m join tabloom.users u on u.id = m.user_id where u.email = 'fmember@example.com' and m.database_id = $1`, [db])
  await pool.query(`revoke select on ${SCHEMA}."報修密單" from "${m.username}"; grant select (id, "問題", "數量") on ${SCHEMA}."報修密單" to "${m.username}"`)
  try {
    const seen = (await ok<DatabaseContents>('GET', `/api/databases/${db}/tables`, undefined, editor)).tables.find((t) => t.name === '報修密單')!.views.find((v) => v.id === id)!
    expect(JSON.stringify(seen)).not.toMatch(/類別|電腦/)
    await ok('PATCH', `/api/databases/${db}/views/${id}`, { config: { ...was, form: { intro: '新的', fields: ['問題', '數量'], required: [], when: { 數量: { field: '類別', op: 'filled' } }, must: { 數量: { field: '問題', op: 'filled' } } } } }, editor)
    expect(await saved(id)).toEqual({ intro: '新的', fields: ['問題', '數量', '類別'], required: [], when: { 問題: { field: '類別', op: 'is', values: ['電腦'] } }, must: { 數量: { field: '問題', op: 'filled' } } })
  } finally { await pool.query(`grant select on ${SCHEMA}."報修密單" to "${m.username}"`) }
})
