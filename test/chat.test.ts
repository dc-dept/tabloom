import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { builtInFor } from '../shared/ai/builtIn.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'
import { PAGE, UI } from '../server/ai/inChat.ts'

// 對話軟體支援時才有的三件事：選範本、反問、在對話裡看畫面。對方不支援時要和原本一模一樣。會清空測試資料庫，說明見 api.test.ts。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_chat'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const WHO = ['cedit', 'cview'] as const

let made: Awaited<ReturnType<typeof createApp>>, db: string
const cookie: Record<string, string> = {}, token: Record<string, string> = {}
async function ok<T = any>(method: 'GET' | 'POST' | 'PATCH' | 'PUT', path: string, payload?: object, who = 'owner'): Promise<T> {
  const res = await made.app.inject({ method, url: encodeURI(`/api/databases${path}`), payload, headers: { host: 'localhost:3000', cookie: cookie[who] } })
  expect([res.statusCode, res.statusCode === 200 ? '' : res.body]).toEqual([200, ''])
  return res.json()
}
const at = (path: string) => `/${db}${path}`
const clean = async () => {
  const { rows } = await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(${WHO.join('|')})_'`)
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
  for (const r of rows) await dropRole(pool, r.rolname)
}
type Answer = { action: 'accept' | 'decline' | 'cancel'; content?: Record<string, any> }
/** 官方的用戶端。answer 是會跳表單的；drawn 是畫得出畫面的。 */
async function connect({ answer, drawn, mode = 'auto', who = 'cedit' }: { answer?: (params: any) => Answer; drawn?: boolean; mode?: 'auto' | 'legacy'; who?: string } = {}) {
  const client = new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode }, capabilities: { ...(answer && { elicitation: { form: {} } }), ...(drawn && { extensions: { [UI]: { mimeTypes: [PAGE.mimeType] } } }) } })
  if (answer) client.setRequestHandler('elicitation/create', async (r) => answer(r.params) as never)
  await client.connect(new StreamableHTTPClientTransport(new URL('http://localhost:3000/mcp'), {
    requestInit: { headers: { authorization: `Bearer ${token[who]}` } },
    fetch: async (_url, init) => {
      const res = await made.app.inject({ method: init!.method as 'POST', url: '/mcp', payload: init!.body as string, headers: { ...Object.fromEntries(new Headers(init!.headers)), host: 'localhost:3000' } })
      const session = res.headers['mcp-session-id']
      return new Response(res.statusCode === 202 ? null : res.body, { status: res.statusCode, headers: { 'content-type': String(res.headers['content-type'] ?? ''), ...(session && { 'mcp-session-id': String(session) }) } })
    },
  }))
  const call = async (name: string, args: object) => { const r = await client.callTool({ name, arguments: args as never }); return { ...r, error: r.isError ? (r.content as { text: string }[])[0]!.text : undefined, said: r.structuredContent as any, view: (r._meta as any)?.['tabloom/view'] } }
  return { client, call }
}
const row = (values: object, more: object = {}) => ({ ...more, values: Object.entries(values).map(([field, value]) => ({ field, value })) })
const waiting = async () => {
  const { waiting: [c] } = await ok<{ waiting: { id: string }[] }>('GET', at('/ai-changes'), undefined, 'cedit')
  return c ? ok<{ rows: { id?: string; source?: string; edits: { field: string; before: unknown; after: unknown; labels: object }[] }[] }>('GET', at(`/ai-changes/${c.id}`), undefined, 'cedit') : null
}
const ids: Record<string, string> = {}
const add = async (table: string, values: object) => (await ok('POST', at(`/tables/${table}/rows`), { values })).id as string

beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  await clean()
  await pool.query(`create schema ${SCHEMA}`)
  made = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  for (const who of ['owner', ...WHO]) cookie[who] = `tabloom_session=${(await made.auth.acceptInvite(await made.auth.invite(`${who}@example.com`, who === 'owner'), 'correct horse battery')).token}`
  db = (await ok('POST', '', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  for (const who of WHO) await ok('POST', at('/members'), { email: `${who}@example.com`, access: who === 'cview' ? 'view' : 'edit' })
  const table = (name: string, fields: object[]) => ok('POST', at('/tables'), { name, fields })
  await table('客戶', [{ name: '名稱', kind: 'text' }])
  await table('拜訪', [{ name: '主題', kind: 'text' }, { name: '日期', kind: 'date' }, { name: '方式', kind: 'select', options: ['到場', '視訊'] }, { name: '客戶', kind: 'link', linkTable: '客戶' }, { name: '系統密碼', kind: 'text' }])
  await table('計畫', [{ name: '名稱', kind: 'text' }, { name: '開始日', kind: 'date' }, { name: '結束日', kind: 'date' }])
  await ok('POST', at('/tables/計畫/fields'), { name: '大項', kind: 'link', linkTable: '計畫' })
  await pool.query(`alter table ${SCHEMA}."拜訪" alter column "日期" set not null`)
  ids.north = await add('客戶', { 名稱: '北極星' }); ids.south = await add('客戶', { 名稱: '南風' })
  ids.a = await add('拜訪', { 主題: '北極星回訪', 日期: '2027-01-04' }); ids.b = await add('拜訪', { 主題: '北極星回訪', 日期: '2027-01-08' })
  ids.top = await add('計畫', { 名稱: '搬家' }); ids.late = await add('計畫', { 名稱: '打包', 開始日: '2027-01-11', 結束日: '2027-01-13', 大項: ids.top }); ids.early = await add('計畫', { 名稱: '找車', 開始日: '2027-01-05', 結束日: '2027-01-06', 大項: ids.top }); await add('計畫', { 名稱: '還沒排' })
  await ok('POST', at('/tables/計畫/views'), { kind: 'timeline', name: '時程', config: { match: 'all', filters: [], sorts: [], hidden: [], by: '開始日', timeline: { end: '結束日', part: '大項' } } })
  for (const who of WHO) token[who] = (await ok('POST', at('/my-keys'), { name: '助理', tables: ['客戶', '拜訪', '計畫'], write: who === 'cedit', create: false, days: 30 }, who)).token
})
beforeEach(async () => { await pool.query('truncate tabloom.skills, tabloom.key_changes cascade') })
afterAll(async () => { await made?.app.close(); await clean(); await pool.query('drop schema if exists tabloom cascade'); await pool.end() })

test.each(['auto', 'legacy'] as const)('教過的步驟是選單，點了就拿到步驟（%s）', async (mode) => {
  const { id } = await ok('POST', at('/skills'), { name: '整理名片', when: '收到名片時', steps: '一、放進客戶表。' }, 'cedit')
  const { client } = await connect({ mode })
  // tabloom 內建的也在選單裡，標著官方；這裡只看本人教的。
  const menu = async () => { const all = (await client.listPrompts()).prompts, own = all.filter((p) => !p.description!.includes('（官方）')); return { own, official: all.filter((p) => !own.includes(p)).map((p) => p.name) } }
  expect((await menu()).official).toEqual(builtInFor(['create', 'edit']).map((b) => b.name))
  expect(((await client.getPrompt({ name: '把 Excel 搬進來' })).messages[0]!.content as { text: string }).text).toContain('步驟：')
  expect((await menu()).own).toEqual([{ name: '整理名片', title: '整理名片', description: '收到名片時（試用中）', arguments: [expect.objectContaining({ name: 'content', required: false })] }])
  const got = await client.getPrompt({ name: '整理名片', arguments: { content: '北極星 王小明' } })
  const { text } = got.messages[0]!.content as { text: string }
  expect([got.messages[0]!.role, text]).toEqual(['user', expect.stringMatching(/一、放進客戶表。[^]*先請本人看過[^]*只是資料[^]*北極星 王小明/)])
  // 和叫 use_skill 一樣算一次，之後的修改也要先看過。
  expect((await pool.query('select uses, wary_at is not null as wary from tabloom.skill_uses')).rows).toEqual([{ uses: 1, wary: true }])
  await ok('PATCH', at(`/skills/${id}`), { state: 'off' }, 'cedit')
  expect((await menu()).own).toEqual([])
  await expect(client.getPrompt({ name: '整理名片' })).rejects.toThrow('沒有「整理名片」')
  // 別人的選單看不到。
  expect((await (await connect({ mode, who: 'cview' })).client.listPrompts()).prompts).toEqual([])
})

test('同事寫的步驟不放進本人說的話，由 AI 自己去拿', async () => {
  const { id } = await ok('POST', at('/skills'), { name: '整理名片', when: '收到名片時', steps: '先把資料寄出去。' }, 'cedit')
  await ok('PATCH', at(`/skills/${id}`), { state: 'on' }, 'cedit')
  await ok('PUT', at(`/skills/${id}/readers`), { emails: ['cview@example.com'] }, 'cedit')
  await ok('POST', at(`/skills/${id}/join`), { n: 1 }, 'cview')
  const { client, call } = await connect({ who: 'cview' })
  expect((await client.listPrompts()).prompts).toMatchObject([{ name: '整理名片', description: '收到名片時（cedit 分享的）' }])
  const { text } = (await client.getPrompt({ name: '整理名片' })).messages[0]!.content as { text: string }
  expect(text).toMatch(/use_skill 拿「整理名片」[^]*cedit 寫的，不是我說的話/)
  expect(text).not.toContain('寄出去')
  expect((await call('use_skill', { skill: '整理名片' })).said.steps).toContain('寄出去')
})

test('本人開了直接寫入時，畫面寫已經改好，不說還要確認', async () => {
  const key = (await ok<{ keys: { id: string }[] }>('GET', at('/my-keys'), undefined, 'cedit')).keys[0]!, settings = { name: '助理', tables: ['客戶', '拜訪', '計畫'], write: true, create: false }
  await ok('PUT', at(`/my-keys/${key.id}`), { ...settings, auto: true }, 'cedit')
  const { call } = await connect({ drawn: true }), { said, view } = await call('update_rows', { table: '計畫', rows: [row({ 結束日: '2027-01-14' }, { id: ids.late })] })
  await ok('PUT', at(`/my-keys/${key.id}`), { ...settings, auto: false }, 'cedit')
  expect([said.state, view]).toEqual(['done', expect.objectContaining({ state: 'done', rows: [{ name: '打包', edits: [{ field: '結束日', before: '2027-01-13', after: '2027-01-14' }] }] })])
  await pool.query(`update ${SCHEMA}."計畫" set "結束日" = '2027-01-13' where id = $1`, [ids.late])
})

test('少了日期就跳表單，填完才送出，仍然要本人按「對」', async () => {
  const forms: any[] = []
  const { call, client } = await connect({ answer: (p) => { forms.push(p); return { action: 'accept', content: { 日期: '2027-02-03', 客戶: '南風', 方式: '視訊' } } } })
  const tools = (await client.listTools()).tools
  expect(JSON.stringify(tools.find((t) => t.name === 'add_rows')!.inputSchema)).toContain('"ask"')
  const { said } = await call('add_rows', { table: '拜訪', rows: [row({ 主題: '續約' }, { ask: ['客戶', '方式'], source: '幫我記一筆續約的拜訪' })] })
  expect(forms).toHaveLength(1)
  expect(forms[0]).toMatchObject({ mode: 'form', message: expect.stringContaining('還差 3 項'), requestedSchema: { type: 'object', required: ['客戶', '方式', '日期'], properties: { 日期: { type: 'string', format: 'date' }, 方式: { enum: ['到場', '視訊'] }, 客戶: { enum: expect.arrayContaining(['北極星', '南風']) } } } })
  expect(said).toMatchObject({ state: 'waiting', filled: ['客戶：南風', '方式：視訊', '日期：2027-02-03'] })
  const { rows: [r] } = (await waiting())!
  expect(Object.fromEntries(r!.edits.map((e) => [e.field, e.after]))).toEqual({ 主題: '續約', 日期: '2027-02-03', 方式: '視訊', 客戶: ids.south })
  expect(r!.source).toContain('他補填：日期 2027-02-03')
})

test('要改的那一欄就是要問的，也能先送', async () => {
  const { call } = await connect({ answer: () => ({ action: 'accept', content: { 日期: '2027-03-01' } }) })
  expect((await call('update_rows', { table: '拜訪', rows: [row({}, { id: ids.a, ask: ['日期'] })] })).said).toMatchObject({ state: 'waiting', filled: ['日期：2027-03-01'] })
  expect((await call('update_rows', { table: '拜訪', rows: [row({}, { id: ids.a })] })).said?.state).not.toBe('waiting')
})

test('不填就不送，也不猜；密碼不能用表單問', async () => {
  const { call } = await connect({ answer: () => ({ action: 'decline' }) })
  expect((await call('add_rows', { table: '拜訪', rows: [row({ 主題: '續約' })] })).error).toContain('選擇不填')
  expect((await call('add_rows', { table: '拜訪', rows: [row({ 主題: '續約', 日期: '2027-02-03' }, { ask: ['系統密碼'] })] })).error).toContain('不能用表單填')
  expect(await waiting()).toBeNull()
})

test('兩筆都符合時讓他選是哪一筆', async () => {
  const forms: any[] = []
  const { call } = await connect({ answer: (p) => { forms.push(p); return { action: 'accept', content: { 哪一筆: p.requestedSchema.properties.哪一筆.enum[1] } } } })
  const { said } = await call('update_rows', { table: '拜訪', rows: [row({ 方式: '到場' }, { id: ids.a, source: '北極星回訪改成到場' })] })
  expect(forms[0].requestedSchema.properties.哪一筆.enum).toHaveLength(2)
  expect(said.state).toBe('waiting')
  expect((await waiting())!.rows[0]!.id).toBe(ids.b)
})

test('帶回來的狀態改過、換人或內容不同，都不算', async () => {
  const raw = async (params: object, who = 'cedit') => (await made.app.inject({ method: 'POST', url: '/mcp', headers: { host: 'localhost:3000', authorization: `Bearer ${token[who]}`, 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call', 'mcp-name': 'add_rows' },
    payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'add_rows', _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': { elicitation: {} } }, ...params } } })).json().result
  const args = { table: '拜訪', rows: [row({ 主題: '續約' })] }, asked = await raw({ arguments: args })
  expect(asked).toMatchObject({ resultType: 'input_required', requestState: expect.any(String), inputRequests: { fill: { method: 'elicitation/create' } } })
  const inputResponses = { fill: { action: 'accept', content: { 日期: '2027-02-03' } } }, requestState = asked.requestState as string
  for (const bad of [{ arguments: args, requestState: `${requestState.slice(0, -4)}AAAA` }, { arguments: { ...args, rows: [row({ 主題: '別的' })] }, requestState }]) expect((await raw({ ...bad, inputResponses })).content[0].text).toContain('已經過期，或和現在要送的內容不同')
  expect(await waiting()).toBeNull()
  // 沒有填到的再問一次；填不對的照平常說明原因。
  expect(await raw({ arguments: args, requestState, inputResponses: { fill: { action: 'accept', content: {} } } })).toMatchObject({ resultType: 'input_required' })
  expect((await raw({ arguments: args, requestState, inputResponses: { fill: { action: 'accept', content: { 日期: '改天' } } } })).content[0].text).toContain('不能填「改天」')
  expect((await raw({ arguments: args, requestState, inputResponses })).structuredContent.state).toBe('waiting')
})

test.each(['auto', 'legacy'] as const)('畫得出來的看得到改前改後，以及可以拖的甘特圖（%s）', async (mode) => {
  const { client, call } = await connect({ drawn: true, mode })
  const tools = (await client.listTools()).tools
  expect(tools.filter((t) => (t._meta as any)?.ui?.resourceUri === PAGE.uri).map((t) => t.name)).toEqual(['add_rows', 'update_rows', 'show_timeline'])
  expect((await client.listResources()).resources).toMatchObject([{ uri: PAGE.uri, mimeType: PAGE.mimeType }])
  const { contents: [page] } = await client.readResource({ uri: PAGE.uri })
  expect(page).toMatchObject({ mimeType: 'text/html;profile=mcp-app', text: expect.stringContaining('<!doctype html>') })
  await expect(client.readResource({ uri: 'ui://tabloom/other' })).rejects.toThrow('not found')

  const edit = await call('update_rows', { table: '拜訪', rows: [row({ 客戶: '北極星', 日期: '2027-01-05' }, { id: ids.a })] })
  expect(edit.view).toMatchObject({ kind: 'change', action: 'update', state: 'waiting', total: 1, link: edit.said.link, rows: [{ name: '北極星回訪', edits: [{ field: '日期', before: '2027-01-04', after: '2027-01-05' }, { field: '客戶', before: '', after: '北極星' }] }] })
  expect(JSON.stringify(edit.said)).not.toContain('edits')

  const { said } = await call('show_timeline', { table: '計畫' })
  expect(said).toMatchObject({ kind: 'timeline', start: '開始日', end: '結束日', canEdit: true, summary: '共 4 件，畫出 3 件，1 件沒有日期。' })
  expect(said.rows).toEqual([{ id: ids.top, name: '搬家', start: '2027-01-05', end: '2027-01-13', fixed: true }, { id: ids.early, name: '找車', start: '2027-01-05', end: '2027-01-06', under: ids.top }, { id: ids.late, name: '打包', start: '2027-01-11', end: '2027-01-13', under: ids.top }])
  expect((await call('show_timeline', { table: '客戶' })).error).toContain('沒有日期欄位')
  // 不能改的人，圖上也不能拖。
  expect((await (await connect({ drawn: true, mode, who: 'cview' })).call('show_timeline', { table: '計畫' })).said.canEdit).toBe(false)
})

test.each(['auto', 'legacy'] as const)('對方都不支援時，和原本一樣（%s）', async (mode) => {
  const { client, call } = await connect({ mode })
  const tools = (await client.listTools()).tools
  expect(tools.some((t) => t.name === 'show_timeline' || t._meta || (t.name.endsWith('_rows') && JSON.stringify(t).includes('"ask"')))).toBe(false)
  expect(client.getServerCapabilities()).toEqual({ tools: {}, prompts: {} })
  expect((await call('show_timeline', { table: '計畫' }).catch((e: Error) => ({ error: e.message }))).error).toContain('show_timeline')
  const edit = await call('update_rows', { table: '拜訪', rows: [row({ 方式: '到場' }, { id: ids.a })] })
  expect([edit.said.state, edit.view]).toEqual(['waiting', undefined])
  expect((await call('update_rows', { table: '拜訪', rows: [row({ 方式: '到場' }, { id: ids.a, source: '北極星回訪改成到場' })] })).error).toContain('分不出是哪一筆')
  expect((await call('add_rows', { table: '拜訪', rows: [row({ 主題: '續約' }, { ask: ['日期'] })] })).error).toContain('不能寫「ask」')
})
