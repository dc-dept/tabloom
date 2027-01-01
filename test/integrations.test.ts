import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import pg from 'pg'
import type { Link, LinkAsk, LinkNews, Links } from '../shared/ai/integration.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'
import { eventText, type AccessEvent } from '../shared/account/org.ts'

// 系統對接：網頁上申請、核可、拿金鑰、換、停用。核可的人拿不到金鑰，申請的人開不了比自己多的。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_integrations'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const target = { name: '產品測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password }

let app: Awaited<ReturnType<typeof createApp>>['app'], auth: Awaited<ReturnType<typeof createApp>>['auth'], db = ''
const who: Record<string, string> = {}, ids: Record<string, string> = {}
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
const signUp = async (name: string, admin = false) => `tabloom_session=${(await auth.acceptInvite(await auth.invite(`${name}@example.com`, admin), 'correct horse battery')).token}`
async function send(method: Method, path: string, payload?: object, as = 'owner') {
  const headers = as.startsWith('tabloom_') ? { authorization: `Bearer ${as}` } : { cookie: who[as] }
  const res = await app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', ...headers } })
  return { status: res.statusCode, body: res.json(), text: res.body }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, body } = await send(...args)
  expect([status, body.error, body.problems]).toEqual([200, undefined, undefined])
  return body
}
const url = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
const links = (as = 'owner') => ok<Links>('GET', url('integrations'), undefined, as)
const news = async (as = 'owner') => (await ok<LinkNews[]>('GET', url('integrations', 'news'), undefined, as)).map((n) => `${n.why} ${n.system}`)
const ask = (kind: LinkAsk['kind'], more: Partial<LinkAsk> = {}): LinkAsk => ({ kind, system: '速度測試機', purpose: '每晚把結果寫進來', days: 90, tables: [], create: false, remove: false, access: 'view', ...(kind === 'account' && { shown: false }), ...more })
const request = (a: LinkAsk, as = 'maker', of?: string) => ok<{ id: string; made: string | null }>('POST', url('integrations'), { ask: a, ...(of && { of }) }, as)
const act = (l: Pick<Link, 'kind' | 'id'>, what: string, as: string, body: object = {}) => send('POST', url('links', l.kind, l.id, what), body, as)
const query = (token: string, table: string) => send('POST', `/api/v1/tables/${encodeURIComponent(table)}/query`, {}, token)
const put = (token: string, table: string, row: object) => send('PUT', `/api/v1/tables/${encodeURIComponent(table)}/rows`, { rows: [row] }, token)
const WRITE = { table: '測試', match: ['編號'], fields: ['編號', '結果'] }

const clear = async () => {
  const { rows } = await pool.query<{ r: string }>(`select rolname as r from pg_roles where rolname like 'tabloom\\_%' and rolname <> 'tabloom_everyone' and has_schema_privilege(rolname, '${SCHEMA}', 'usage') and not rolsuper`).catch(() => ({ rows: [] }))
  for (const { r } of rows) await dropRole(pool, r, true)
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
}
beforeAll(async () => {
  await clear()
  await pool.query('drop schema if exists tabloom cascade')
  ;({ app, auth } = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' }))
  for (const name of ['owner', 'maker', 'keeper', 'viewer', 'stranger']) who[name] = await signUp(name, name === 'owner')
  for (const r of (await pool.query<{ id: string; email: string }>('select id::text, email from tabloom.users')).rows) ids[r.email.split('@')[0]!] = r.id
})
beforeEach(async () => {
  await pool.query('delete from tabloom.databases; delete from tabloom.access_events')
  await clear()
  await pool.query(`create schema ${SCHEMA}; set search_path to ${SCHEMA};
    create table "測試" (id bigint generated always as identity primary key, "編號" text, "結果" text, "備註" text);
    create table "規格" (id bigint generated always as identity primary key, "料號" text, "上限" numeric, "成本" numeric);
    insert into "測試" ("編號", "結果", "備註") values ('T1', '過', '內部'); insert into "規格" ("料號", "上限", "成本") values ('P1', 80, 5), ('Q1', 90, 6); reset search_path`)
  db = (await ok('POST', '/api/databases', target)).id
  for (const [name, access] of [['maker', 'edit'], ['keeper', 'edit'], ['viewer', 'view']] as const) await ok('POST', url('members'), { email: `${name}@example.com`, access })
})
afterAll(async () => { await app.close(); await clear(); await pool.end() })

/** 送出、核可、拿金鑰。 */
async function open(a: LinkAsk, as = 'maker') {
  const { id, made } = await request(a, as)
  if (!made) await ok('POST', url('integrations', id, 'approve'), undefined)
  const link = (await links(as)).links.find((l) => l.kind === a.kind && l.mine && l.system === a.system)!
  const key = await ok<{ token: string; connection: { username: string; password: string } }>('POST', url('links', a.kind, link.id, 'token'), { keep: false }, as)
  expect((await act(link, 'got', as)).status).toBe(200)
  return { link, ...key }
}

/** 把規格改成重要的表。 */
const gate = async (...people: string[]) => {
  await send('POST', url('tables', '規格', 'rules'), { kind: 'unique', fields: ['料號'] })
  await ok('PUT', url('tables', '規格', 'gate'), { fields: 'all', add: true, del: true, only: null, people })
}
const ungate = () => ok('PUT', url('tables', '規格', 'gate'), { fields: [], add: false, del: false, only: null, people: [] })

test('查詢金鑰用到重要的表：申請、負責的人同意、本人拿；核可的人看不到金鑰，也開不了比申請的人多的', async () => {
  await gate(ids.owner!)
  await ok('PUT', url('members', ids.viewer!, 'limits', '規格'), { match: 'all', filters: [{ field: '料號', op: 'contains', value: 'P' }], columns: { 成本: 'hide' } })
  const a = ask('read', { system: '月報', tables: [{ table: '規格', match: [], fields: ['料號', '上限'] }] })
  expect((await send('POST', url('integrations'), { ask: { ...a, tables: [{ table: '規格', match: [], fields: ['料號', '成本'] }] } }, 'viewer')).status).toBe(404)
  expect((await send('POST', url('integrations'), { ask: { ...a, tables: [{ table: '規格', match: [], fields: ['上限'] }] } }, 'viewer')).body.error).toContain('「料號」決定看得到哪幾筆')
  const { id, made } = await request(a, 'viewer')
  expect(made).toBeNull()
  expect((await links('viewer')).requests).toMatchObject([{ id, state: 'waiting', mine: true, decide: false, approvals: [{ table: '規格', who: ['owner@example.com'], by: null }] }])
  // 沒有關係的同事看不到，也不能替別人決定或收回。
  expect((await links('maker')).requests).toEqual([])
  for (const [what, as] of [['approve', 'viewer'], ['approve', 'maker'], ['refuse', 'maker']] as const) expect((await send('POST', url('integrations', id, what), { reply: '' }, as)).status).toBe(403)
  expect((await send('DELETE', url('integrations', id), undefined, 'maker')).status).toBe(409)
  expect(await news()).toEqual(['decide 月報'])
  const approved = await send('POST', url('integrations', id, 'approve'))
  expect([approved.status, approved.text.includes('tabloom_')]).toEqual([200, false])
  expect((await send('POST', url('integrations', id, 'approve'))).status).toBe(409)

  const [link] = (await links('viewer')).links
  expect(link).toMatchObject({ state: 'fresh', purpose: '每晚把結果寫進來', who: 'viewer@example.com', acts: ['token', 'pause', 'remove'], tables: [{ table: '規格', fields: ['料號', '上限'] }] })
  expect([await news(), await news('viewer')]).toEqual([[], ['ready 月報']])
  expect((await act(link!, 'token', 'owner', { keep: false })).status).toBe(409)
  expect((await send('POST', url('keys', link!.id, 'token'))).body.error).toContain('viewer@example.com 申請的')
  // 打開看了沒複製就關掉：再打開還拿得到，先前那一把不能用。複製或用過才算拿到。
  const lost = await ok('POST', url('links', 'read', link!.id, 'token'), { keep: false }, 'viewer')
  expect([await news('viewer'), (await act(link!, 'got', 'owner')).status, (await act(link!, 'got', 'stranger')).status]).toEqual([['ready 月報'], 409, 404])
  const { token } = await ok('POST', url('links', 'read', link!.id, 'token'), { keep: false }, 'viewer')
  expect((await query(lost.token, '規格')).status).toBe(401)
  const seen = await query(token, '規格')
  expect([seen.status, seen.text.includes('P1'), seen.text.includes('Q1'), seen.text.includes('成本')]).toEqual([200, true, false, false])
  expect((await query(token, '測試')).status).not.toBe(200)
  expect((await links()).links).toMatchObject([{ id: link!.id, mine: false, state: 'active', acts: ['extend', 'pause', 'remove'] }])
})

test('程式金鑰：一般的表自己開，用到重要的表要那張表的負責人同意；直接開也繞不過', async () => {
  const own = await open(ask('write', { tables: [WRITE] }), 'owner')
  expect((await put(own.token, '測試', { 編號: 'T2', 結果: '過' })).body).toMatchObject({ added: 1 })

  // 沒有重要的表，送出就做好。
  const spec = { table: '規格', match: ['料號'], fields: ['料號', '上限'] }
  const plain = await request(ask('write', { system: '一般', tables: [WRITE] }))
  expect(plain.made).not.toBeNull()
  // 規格改成重要的表，由 keeper 同意。
  await ok('POST', url('tables', '規格', 'rules'), { kind: 'unique', fields: ['料號'] })
  await ok('PUT', url('tables', '規格', 'gate'), { fields: 'all', add: true, del: true, only: null, people: [ids.keeper] })
  expect((await send('POST', url('programs'), { name: '繞過', tables: [spec], create: false, remove: false, days: 90 }, 'maker')).body.error).toContain('到「系統對接」申請')
  const { id, made } = await request(ask('write', { system: '規格同步', tables: [WRITE, spec] }))
  expect(made).toBeNull()
  expect(await news('keeper')).toEqual(['decide 規格同步'])
  await ok('POST', url('integrations', id, 'refuse'), { reply: '先問過品保' }, 'keeper')
  expect((await links('maker')).requests).toMatchObject([{ state: 'refused', reply: '先問過品保' }])
  // 改過再送一次，這次同意。
  await ok('PUT', url('integrations', id), { ask: ask('write', { system: '規格同步', tables: [spec] }) }, 'maker')
  expect((await ok('POST', url('integrations', id, 'approve'), undefined, 'keeper')).made).not.toBeNull()
  const link = (await links('maker')).links.find((l) => l.system === '規格同步')!
  const { token } = await ok('POST', url('links', 'write', link.id, 'token'), { keep: false }, 'maker')
  // 金鑰能用，不過改重要的表仍然要先同意。
  expect((await put(token, '規格', { 料號: 'P1', 上限: 99 })).status).toBe(200)
  expect((await pool.query(`select "上限"::int as n from ${SCHEMA}."規格" where "料號" = 'P1'`)).rows).toEqual([{ n: 80 }])
  // 之後多用到欄位要再申請，少用的不必。
  const wider = ask('write', { system: '規格同步', tables: [{ ...spec, fields: ['料號', '上限', '成本'] }] })
  expect((await send('PUT', url('programs', link.id), { name: '規格同步', tables: wider.tables, create: false, remove: false }, 'maker')).status).toBe(409)
  const more = await request(wider, 'maker', link.id)
  expect(more.made).toBeNull()
  expect((await links('maker')).links.find((l) => l.id === link.id && l.kind === 'write')).toMatchObject({ pending: true })
  await ok('POST', url('integrations', more.id, 'approve'), undefined, 'keeper')
  expect((await links('maker')).links.find((l) => l.id === link.id && l.kind === 'write')!.tables[0]!.fields).toEqual(expect.arrayContaining(['成本']))
  expect((await put(token, '規格', { 料號: 'P1', 成本: 7 })).status).toBe(200)
})

test('換金鑰時新舊可以一起用幾天；停用、到期馬上擋下，恢復後程式不用改', async () => {
  for (const [kind, tables] of [['read', [{ table: '規格', match: [], fields: ['料號'] }]], ['write', [WRITE]]] as const) {
    const { link, token: first } = await open(ask(kind, { tables: tables.map((t) => ({ table: t.table, match: [...t.match], fields: [...t.fields] })) }), kind === 'write' ? 'owner' : 'maker'), me = kind === 'write' ? 'owner' : 'maker', table = tables[0]!.table
    const tries = async (...tokens: string[]) => Promise.all(tokens.map(async (t) => (await query(t, table)).status))
    const { token: second } = await ok('POST', url('links', kind, link.id, 'token'), { keep: true }, me)
    expect(await tries(first, second)).toEqual([200, 200])
    expect((await act(link, 'cut', me)).status).toBe(200)
    expect(await tries(first, second)).toEqual([401, 200])
    const { token: third } = await ok('POST', url('links', kind, link.id, 'token'), { keep: false }, me)
    expect(await tries(second, third)).toEqual([401, 200])
    expect((await act(link, 'pause', me)).status).toBe(200)
    expect((await query(third, table)).body.error).toContain('停用')
    expect((await act(link, 'token', me, { keep: false })).status).toBe(409)
    expect((await act(link, 'resume', me)).status).toBe(200)
    expect(await tries(third)).toEqual([200])
    await pool.query(`update tabloom.${kind === 'read' ? 'keys' : 'programs'} set expires_at = now() - interval '1 minute' where id = $1`, [link.id])
    expect((await query(third, table)).body.error).toContain('到期')
    expect((await ok('POST', url('links', kind, link.id, 'extend'), { days: 30 }, me)).waiting).toBe(false)
    expect(await tries(third)).toEqual([200])
  }
  // 管理者停的，本人不能自己恢復。
  const { link } = await open(ask('read', { system: '另一把', tables: [{ table: '規格', match: [], fields: ['料號'] }] }), 'keeper')
  await act(link, 'pause', 'owner')
  expect([(await act(link, 'resume', 'keeper')).status, (await act(link, 'resume', 'stranger')).status, (await act(link, 'pause', 'maker')).status]).toEqual([409, 404, 404])
  expect(await news('keeper')).toEqual(['paused 另一把'])
  expect((await act(link, 'resume', 'owner')).status).toBe(200)
})

test('資料庫帳號：密碼只給申請的人，停用與到期由資料庫擋', async () => {
  const { link, connection: c } = await open(ask('account', { system: 'BI' }), 'maker')
  const login = async (pass = c.password) => { const client = new pg.Client({ host: hostname, port: Number(port), database: target.database, user: c.username, password: pass }); try { await client.connect(); return true } catch { return false } finally { await client.end().catch(() => {}) } }
  expect(await login()).toBe(true)
  expect((await act(link, 'pause', 'owner')).status).toBe(200)
  expect(await login()).toBe(false)
  // 封存再恢復整個資料庫，停用的不會跟著打開。
  expect((await act(link, 'resume', 'owner')).status).toBe(200)
  expect(await login()).toBe(true)
  const { rows: [r] } = await pool.query<{ until: string }>('select rolvaliduntil as until from pg_roles where rolname = $1', [c.username])
  expect(Math.round((Date.parse(r!.until) - Date.now()) / 86_400_000)).toBe(90)
  const next = await ok('POST', url('links', 'account', link.id, 'token'), { keep: true }, 'maker')
  expect([await login(), await login(next.connection.password)]).toEqual([false, true])
  expect((await send('DELETE', url('links', 'account', link.id), undefined, 'maker')).status).toBe(200)
  expect(await login(next.connection.password)).toBe(false)
})

test('負責的人離開後由管理者接手；每一步都在權限紀錄裡，裡面沒有金鑰', async () => {
  const { link, token } = await open(ask('read', { system: '月報', tables: [{ table: '規格', match: [], fields: ['料號'] }] }), 'maker')
  await ok('POST', url('links', 'read', link.id, 'token'), { keep: true }, 'maker')
  await act(link, 'pause', 'maker'); await act(link, 'resume', 'maker')
  await ok('DELETE', url('members', ids.maker!))
  expect((await links()).links).toMatchObject([{ state: 'gone', acts: ['take', 'pause', 'remove'] }])
  expect(await news()).toEqual(['gone 月報'])
  expect((await act(link, 'take', 'owner')).status).toBe(200)
  expect((await links()).links).toMatchObject([{ state: 'active', mine: true, who: 'owner@example.com' }])
  await ok('DELETE', url('links', 'read', link.id))
  const { rows } = await pool.query<AccessEvent>(`select what, person, team, place, about, by_email as by, why, at from tabloom.access_events where about ->> 'name' = '月報' order by id`)
  expect(rows.map((e) => `${e.by?.split('@')[0]} ${eventText(e)}`.replace(/用到 .*/, '用到'))).toEqual([
    'maker 開放「產品測試」給查詢金鑰「月報」', 'maker 查詢金鑰「月報」的範圍改了', 'maker 查詢金鑰「月報」可以用到', 'maker 換了查詢金鑰「月報」', 'maker 換了查詢金鑰「月報」，舊的還能用幾天', 'maker 停用查詢金鑰「月報」', 'maker 恢復查詢金鑰「月報」', 'owner 查詢金鑰「月報」換人負責', 'owner 收回查詢金鑰「月報」'])
  expect(JSON.stringify(rows)).not.toContain(token)
})

test('給出去就記：哪把金鑰、哪張表、幾次、幾筆；看得到那張表的負責人也看得到，其他人看不到', async () => {
  const read = await open(ask('read', { system: '月報', tables: [{ table: '規格', match: [], fields: ['料號', '上限'] }] }), 'viewer')
  await ok('POST', `/api/v1/tables/${encodeURIComponent('規格')}/query`, { limit: 1 }, read.token)
  await ok('POST', `/api/v1/tables/${encodeURIComponent('規格')}/query`, {}, read.token)
  await ok('GET', `/api/v1/tables/${encodeURIComponent('規格')}/rows/1`, undefined, read.token)
  // 只拿合計算一次，不算筆數；問有哪些表、查不到的不算。
  await ok('POST', `/api/v1/tables/${encodeURIComponent('規格')}/query`, { groupBy: { field: '料號' } }, read.token)
  await ok('GET', '/api/v1/tables', undefined, read.token)
  expect((await query(read.token, '測試')).status).not.toBe(200)
  const tookBy = async (as: string, system: string) => (await links(as)).links.find((l) => l.system === system)?.took
  expect(await tookBy('viewer', '月報')).toEqual([{ table: '規格', times: 4, rows: 4 }])
  expect(await tookBy('owner', '月報')).toEqual([{ table: '規格', times: 4, rows: 4 }])
  expect(await tookBy('maker', '月報')).toBeUndefined()
  // 一般的表換人負責之後，他看得到誰在拿，但不能替別人停用。
  await pool.query(`insert into tabloom.managers (database_id, table_name, table_oid, user_id) values ($1, '規格', '${SCHEMA}."規格"'::regclass::oid::bigint, $2)`, [db, ids.keeper])
  const seen = (await links('keeper')).links
  expect(seen).toMatchObject([{ system: '月報', acts: [], took: [{ table: '規格', rows: 4 }] }])
  expect((await act(seen[0]!, 'pause', 'keeper')).status).toBe(404)
  // 程式金鑰來查也算；寫入不算給出去。
  const write = await open(ask('write', { tables: [WRITE] }), 'owner')
  expect((await put(write.token, '測試', { 編號: 'T2', 結果: '過' })).status).toBe(200)
  expect(await tookBy('owner', '速度測試機')).toEqual([])
  await ok('POST', `/api/v1/tables/${encodeURIComponent('測試')}/query`, {}, write.token)
  expect(await tookBy('owner', '速度測試機')).toEqual([{ table: '測試', times: 1, rows: 2 }])
})

test('看得到所有表的帳號：會再給別人看的不發，沒有回答不能送；它拿了什麼記不到，要說出來', async () => {
  const { shown: _, ...silent } = ask('account', { system: 'BI' })
  expect((await send('POST', url('integrations'), { ask: silent }, 'maker')).body.error).toContain('給誰看')
  const no = await send('POST', url('integrations'), { ask: { ...silent, shown: true } }, 'maker')
  expect([no.status, no.body.error]).toEqual([409, expect.stringContaining('查詢資料')])
  const { link } = await open(ask('account', { system: 'BI' }))
  expect(link.took).toBeNull()
})

test('以前開的金鑰沒有期限，照常能用', async () => {
  const { token } = await ok('POST', url('keys'), { name: '以前的', tables: ['規格'] })
  expect((await query(token, '規格')).status).toBe(200)
  expect((await links()).links).toMatchObject([{ state: 'active', expiresAt: null, mine: true, who: 'owner@example.com' }])
  await ok('POST', url('keys'), { name: '有期限', tables: ['規格'], days: 30 })
  expect((await links()).links[1]!.expiresAt).not.toBeNull()
})

test('AI 說明怎麼接、準備申請；送出、核可與金鑰都只在網頁，AI 停掉時照樣做得完', async () => {
  await ok('PUT', url('members', ids.maker!, 'limits', '規格'), { match: 'all', filters: [], columns: { 成本: 'hide' } })
  const { token: mine } = await ok('POST', url('my-keys'), { name: '我的 AI', tables: ['測試', '規格'], write: false, create: false, days: 30 }, 'maker')
  const call = async (name: string, args: object, token = mine) => {
    const { body } = await send('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, token)
    return { failed: !!body.result.isError, text: body.result.content[0].text as string, ...body.result.structuredContent }
  }
  await gate(ids.owner!)
  const guide = await call('connect_guide', { table: '測試' })
  expect(guide.ways.map((w: { way: string }) => w.way)).toEqual(['read', 'write', 'account'])
  expect([guide.text.includes('/api/v1/tables'), guide.text.includes('編號'), guide.mine]).toEqual([true, true, []])
  // 看不到的欄位選不進去，說法和沒有這一欄一樣。
  const a = { way: 'read', system: '月報', purpose: '每月產出報告' }
  const [hidden, none] = [await call('prepare_connection', { ...a, tables: [{ table: '規格', fields: ['成本'] }] }), await call('prepare_connection', { ...a, tables: [{ table: '規格', fields: ['沒有'] }] })]
  expect([hidden.failed, hidden.text.replace('成本', '沒有')]).toEqual([true, none.text])
  const draft = await call('prepare_connection', { ...a, tables: [{ table: '規格' }] })
  expect(draft).toMatchObject({ failed: false, state: 'draft', approvers: ['owner@example.com'] })
  // 再準備一次是改同一份；負責的人還看不到，金鑰也還沒有。
  expect((await call('prepare_connection', { ...a, days: 30, tables: [{ table: '規格', fields: ['料號'] }] })).link).toBe(draft.link)
  expect([(await links()).requests, await news(), await news('maker'), (await links('maker')).links]).toEqual([[], [], ['draft 月報'], []])
  const [r] = (await links('maker')).requests
  expect(r).toMatchObject({ byAi: true, days: 30, tables: [{ table: '規格', fields: ['料號'] }] })
  expect(draft.link).toContain(`?links=${r!.id}`)
  // 本人在網頁送出，負責的人核可；AI 只拿得到領金鑰的連結。
  const { kind, system, purpose, days, tables, create, remove, access } = r!
  await ok('PUT', url('integrations', r!.id), { ask: { kind, system, purpose, days, tables, create, remove, access } }, 'maker')
  await ok('POST', url('integrations', r!.id, 'approve'), undefined)
  const [link] = (await links('maker')).links, ready = await call('connect_guide', {})
  expect(ready.mine).toMatchObject([{ system: '月報', state: '等著拿金鑰' }])
  expect(ready.mine[0].link).toContain(`?links=key-read-${link!.id}`)
  const { token } = await ok('POST', url('links', 'read', link!.id, 'token'), { keep: false }, 'maker')
  expect((await call('connect_guide', {})).text).not.toContain(token)
  // 查詢用的共用金鑰不是某個人，不能替人申請；HTTP 也一樣。
  expect([(await call('prepare_connection', { ...a, tables: [{ table: '測試' }] }, token)).failed, (await send('GET', '/api/v1/connect', undefined, token)).status]).toEqual([true, 403])
  expect((await send('GET', '/api/v1/connect?way=read', undefined, mine)).body.ways).toHaveLength(1)
})

test('查一般的表馬上能用，但永遠不超過申請的人現在看得到的；他離開就停，接手後不用改', async () => {
  const both = [{ table: '規格', match: [], fields: ['料號', '上限', '成本'] }, { table: '測試', match: [], fields: ['編號'] }]
  const { made } = await request(ask('read', { system: '月報', tables: both }), 'viewer')
  expect([made === null, await news()]).toEqual([false, []])
  const { token } = await ok('POST', url('links', 'read', made!, 'token'), { keep: false }, 'viewer'), see = async (table = '規格') => { const r = await query(token, table); return [r.status, ...['P1', 'Q1', '成本', '上限'].filter((x) => r.text.includes(x))] }
  expect(await see()).toEqual([200, 'P1', 'Q1', '成本', '上限'])
  const limit = (columns: object, filters: object[] = [], hidden = false) => ok('PUT', url('members', ids.viewer!, 'limits', '規格'), { match: 'all', filters, columns, ...(hidden && { hidden }) })
  await limit({ 成本: 'hide' })
  expect(await see()).toEqual([200, 'P1', 'Q1', '上限'])
  await limit({ 成本: 'hide' }, [{ field: '料號', op: 'contains', value: 'P' }])
  expect(await see()).toEqual([200, 'P1', '上限'])
  // 他看得到的變多了，金鑰不會自己變多。
  await limit({})
  expect(await see()).toEqual([200, 'P1', '上限'])
  await limit({}, [], true)
  expect([(await see())[0], (await see('測試'))[0]]).toEqual([404, 200])
  await ok('DELETE', url('members', ids.viewer!))
  const gone = await query(token, '測試')
  expect([gone.status, gone.body.error]).toEqual([401, expect.stringContaining('接手')])
  await act({ kind: 'read', id: made! }, 'take', 'owner')
  expect((await see('測試'))[0]).toBe(200)
})

test.each(['read', 'write'] as const)('%s：用到的表後來變成重要的，先照常能用，請負責的人決定留不留；決定以前不能延長', async (kind) => {
  const spec = { table: '規格', match: kind === 'write' ? ['料號'] : [], fields: ['料號', '上限'] }
  await ok('POST', url('tables', '規格', 'rules'), { kind: 'unique', fields: ['料號'] })
  await ok('POST', url('tables', '測試', 'rules'), { kind: 'unique', fields: ['編號'] })
  const { link, token } = await open(ask(kind, { system: '月報', tables: [spec] })), other = await open(ask(kind, { system: '別的', tables: [kind === 'write' ? WRITE : { table: '測試', match: [], fields: ['編號'] }] }))
  const mine = async (as: string) => (await links(as)).links.find((l) => l.id === link.id)
  const extend = async (l: Link = link) => (await ok('POST', url('links', kind, l.id, 'extend'), { days: 30 }, 'maker')).waiting as boolean
  expect([await mine('keeper'), await extend()]).toEqual([undefined, false])
  await gate(ids.keeper!)
  // 沒有用到的不受影響，也不會多出提醒。
  expect([await news('keeper'), await extend(other.link), (await query(token, '規格')).status]).toEqual([['review 月報'], false, 200])
  expect(await mine('maker')).toMatchObject({ unkept: [{ table: '規格' }], state: 'active' })
  expect((await mine('keeper'))!.acts).toEqual(['keep', 'pause'])
  expect([(await act(link, 'keep', 'maker')).status, (await act(link, 'keep', 'viewer')).status, await extend()]).toEqual([409, 404, true])
  expect((await act(link, 'keep', 'keeper')).status).toBe(200)
  await send('DELETE', url('integrations', (await links('maker')).requests[0]!.id), undefined, 'maker')
  expect([await news('keeper'), await extend(), (await mine('maker'))!.unkept]).toEqual([[], false, []])
  // 拿掉又設回來，算新的一次。停掉的，本人不能自己恢復。
  await ungate(); await gate(ids.keeper!)
  expect(await news('keeper')).toEqual(['review 月報'])
  expect((await act(link, 'pause', 'keeper')).status).toBe(200)
  expect([(await query(token, '規格')).status, (await act(link, 'resume', 'maker')).status, (await act(link, 'resume', 'owner')).status, (await act(link, 'resume', 'keeper')).status, (await query(token, '規格')).status]).toEqual([401, 409, 409, 200, 200])
})
