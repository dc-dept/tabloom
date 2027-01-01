import { afterAll, beforeAll, expect, test } from 'vitest'
import { planText, resetBy, type Impact, type PlanNotice } from '../shared/table/impact.ts'
import type { DatabaseContents, View } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'

// 改或刪欄位之前，先看會影響誰，也可以先通知他們。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_impact'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)

let app: Awaited<ReturnType<typeof createApp>>['app']
let db: string
const cookie: Record<string, string> = {}, user: Record<string, string> = {}
const PEOPLE = ['boss', 'maker', 'reader', 'other', 'blind'] as const
type Who = (typeof PEOPLE)[number]
const url = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, payload?: object, who: Who = 'boss') =>
  app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', cookie: cookie[who]! } })
async function ok<T = any>(...args: Parameters<typeof call>): Promise<T> {
  const res = await call(...args)
  expect([res.statusCode, res.statusCode === 200 ? '' : res.body], `${args[0]} ${decodeURIComponent(args[1])}`).toEqual([200, ''])
  return res.json()
}
const no = async (status: number, text: string | RegExp, ...args: Parameters<typeof call>) => {
  const res = await call(...args)
  expect([res.statusCode, res.json().error], args[1]).toEqual([status, expect.stringMatching(text)])
}
const zone = 'Asia/Taipei'
const plain = { match: 'all', filters: [], sorts: [], hidden: [] }
const view = (table: string, name: string, config: object, kind = 'grid', who: Who = 'boss', mine = false) => ok<View>('POST', url('tables', table, 'views'), { name, kind, mine, config: { ...plain, ...config } }, who)
const impact = (table: string, field: string, who: Who = 'boss') => ok<Impact>('GET', url('tables', table, 'fields', field, 'impact'), undefined, who)
const plans = (who: Who) => ok<{ plans: PlanNotice[] }>('GET', url('notices'), undefined, who).then((r) => r.plans)
const looked = (table: string, who: Who) => ok('PUT', url('tables', table, 'last'), { view: null }, who)
const named = (i: Impact) => i.uses.map((u) => `${u.kind} ${u.table} ${u.name}`).sort()

const drop = async () => {
  await pool.query(`drop schema if exists ${SCHEMA} cascade`)
  for (const { rolname } of (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(maker|reader|other|blind|key|ai|app)_'`)).rows) await dropRole(pool, rolname).catch(() => {})
}
beforeAll(async () => {
  await pool.query('drop schema if exists tabloom cascade')
  await drop()
  await pool.query(`create schema ${SCHEMA}`)
  const created = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  app = created.app
  for (const who of PEOPLE) cookie[who] = `tabloom_session=${(await created.auth.acceptInvite(await created.auth.invite(`${who}@example.com`, who === 'boss'), 'correct horse battery')).token}`
  db = (await ok('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  for (const who of PEOPLE.slice(1)) await ok('POST', url('members'), { email: `${who}@example.com`, access: 'edit' })
  for (const m of (await ok('GET', url('members'))).members) user[m.email.split('@')[0]] = m.userId
}, 30_000)
afterAll(async () => { await app?.close(); await drop(); await pool.end() })

const table = (name: string, fields: object[], who: Who = 'boss') => ok('POST', url('tables'), { name, fields: [{ name: '名稱', kind: 'text' }, ...fields] }, who)

test('刪除時會被改到的設定，事前都列得出來', async () => {
  await table('設備', [{ name: '地點', kind: 'select', options: ['一樓', '二樓'] }, { name: '金額', kind: 'number' }, { name: '日期', kind: 'date' }, { name: '歸還', kind: 'date' }, { name: '保管人', kind: 'person' }, { name: '備註', kind: 'text' }])
  await table('借用', [{ name: '設備', kind: 'link', linkTable: '設備' }, { name: '數量', kind: 'number' }])
  await ok('PUT', url('tables', '借用', 'fields', '設備', 'lookups'), { fields: ['地點', '金額', '日期'] })
  const cond = (field: string) => ({ field, op: 'notEmpty' })
  const chart = await view('設備', '圖', { by: '地點', chart: { shape: 'bar', total: { op: 'sum', field: '金額' }, split: '保管人' } }, 'chart')
  await view('設備', '並排', { by: '日期', chart: { shape: 'bar', also: ['金額'], total: { op: 'sum', field: '金額' } } }, 'chart')
  await view('設備', '篩選', { filters: [cond('地點')] })
  await view('設備', '比較', { filters: [{ field: '日期', op: 'lt', than: { field: '歸還' } }] })
  await view('設備', '排序', { sorts: [{ field: '日期', desc: false }] })
  await view('設備', '分組', { group: '地點', subgroup: '保管人' })
  await view('設備', '看板', { by: '地點' }, 'kanban')
  await view('設備', '日曆', { by: '日期', timeline: { end: '歸還' } }, 'calendar')
  await view('設備', '時間軸', { by: '日期', timeline: { end: '歸還', lane: '地點', color: '保管人' } }, 'timeline')
  await view('設備', '表單', { form: { intro: '', fields: ['名稱', '地點', '金額'], required: ['地點'], when: { 金額: { field: '地點', op: 'is', values: ['一樓'] } } } }, 'form')
  await view('設備', '寬表', { wide: { rows: ['保管人'], column: '日期', cells: ['金額', '備註'], every: 'month', sheet: '地點' } }, 'wide')
  await view('設備', '排班格', { wide: { rows: ['備註'], column: '歸還', cells: ['保管人'], every: 'day', blocks: true } }, 'wide')
  await view('設備', '合計', { totals: { 金額: 'sum' } })
  await view('設備', '只是顯示', {})
  await view('設備', '藏起來', { hidden: ['地點', '金額', '日期', '歸還', '保管人', '備註'] })
  await view('設備', '報告', { tiles: [{ table: '設備', view: chart.id }, { table: '設備', total: { op: 'sum', field: '金額' }, during: { field: '日期', value: '這個月' } }, { table: '設備', list: true, fields: ['名稱', '保管人'] }] }, 'overview')
  await view('借用', '別張表的報告', { tiles: [{ table: '設備', list: true, fields: ['備註', '名稱'] }] }, 'overview')
  await view('借用', '帶出來的', { filters: [cond('地點')] })
  await view('借用', '跨表', { across: { rows: [], match: 'all', filters: [], sorts: [], columns: [{ id: 'a', path: [], field: '名稱' }, { id: 'b', path: [{ table: '設備', link: '設備' }], field: '歸還' }] } }, 'across')
  await ok('PUT', url('tables', '設備', 'marks'), { marks: [{ field: '地點', op: 'is', value: '一樓', color: 1, row: true }, { field: '名稱', op: 'notEmpty', and: [{ field: '備註', op: 'empty' }], color: 2, row: false }] })
  await ok('POST', url('tables', '設備', 'automations'), { name: '規則', config: { match: 'all', zone, filters: [{ field: '備註', op: 'notEmpty' }], notify: { fields: ['保管人'], people: [] }, create: { table: '借用', values: [{ field: '數量', from: '金額' }] } } })
  await ok('POST', url('tables', '設備', 'rows'), { values: { 名稱: '投影機', 保管人: 'reader@example.com' } })
  await ok('PUT', url('tables', '設備', 'ask'), { field: '保管人', message: '' })
  await ok('PUT', url('tables', '設備', 'gate'), { fields: ['金額'], add: false, del: false, only: [user.other], people: [] })

  const measure = (name: string, more: object) => ok('POST', url('measures'), { name, unit: '', note: '', also: [], recipe: { first: { table: '設備', total: 'count', match: 'all', filters: [], ...more } } })
  await measure('總額', { total: 'sum', field: '金額' }); await measure('這個月的件數', { date: '日期' }); await measure('寫了備註的', { filters: [cond('備註')] })

  // 真的刪掉之後，設定有變的每一個都要列在事前的清單裡。藏起來、欄寬與順序不算在用。
  const read = async () => new Map((await pool.query(`select 'view ' || id as key, case kind when 'base' then '' else name end as name, table_name as "table", config - array['hidden', 'order', 'widths', 'looks'] as config from tabloom.views where database_id = $1
    union all select 'auto ' || id, name, table_name, jsonb_build_object('active', active) from tabloom.automations where database_id = $1
    union all select 'measure ' || m.id, m.name, '設備', v.recipe from tabloom.measures m join tabloom.measure_versions v on v.measure_id = m.id where m.database_id = $1
    union all select 'ask ' || id, '', table_name, 'true' from tabloom.asks where database_id = $1`, [db])).rows.map((r) => [r.key as string, r]))
  let checked = 0
  for (const field of ['地點', '日期', '歸還', '保管人', '備註', '金額']) {
    const found = await impact('設備', field), before = await read()
    expect(found.blocked, field).toBeNull()
    await ok('DELETE', url('tables', '設備', 'fields', field))
    const after = await read()
    for (const [key, was] of before) {
      if (JSON.stringify(after.get(key)) === JSON.stringify(was)) continue
      checked++
      expect(found.uses.map((u) => `${u.table} ${u.name}`), `刪除「${field}」改到「${was.name}」`).toContain(`${was.table} ${was.name}`)
    }
    if (field === '地點') {
      expect(named(found)).toEqual(['base 設備 ', 'field 借用 地點', 'view 借用 帶出來的', 'form 設備 表單', 'report 設備 報告', 'view 設備 分組', 'view 設備 圖', 'view 設備 時間軸', 'view 設備 看板', 'view 設備 篩選', 'view 設備 寬表'].sort())
      expect(found.uses.find((u) => u.name === '帶出來的')).toMatchObject({ how: ['filter'], through: '地點' })
      expect(found.uses.find((u) => u.name === '報告')).toMatchObject({ how: ['graph'] })
      // 比較、排序、日曆、合計、只是顯示。
      expect(found.shown).toBe(5)
      // 換類型時，看板與分組照樣能用。
      expect(resetBy(found.uses).map((u) => u.name).sort()).toEqual(['', '圖', '篩選'])
    }
    if (field === '金額') expect(named(found)).toEqual(expect.arrayContaining(['gate 設備 ', 'measure 設備 總額']))
  }
  expect(checked).toBeGreaterThan(20)
}, 60_000)

test('算式還在用的不能刪，事前就說', async () => {
  await table('訂單', [{ name: '單價', kind: 'number' }, { name: '數量', kind: 'number' }])
  await ok('PUT', url('tables', '訂單', 'formulas'), { name: '小計', formula: { first: '單價', steps: [{ op: '*', field: '數量' }] } })
  const { blocked } = await impact('訂單', '單價')
  expect(blocked).toContain('小計')
  await no(409, blocked!, 'DELETE', url('tables', '訂單', 'fields', '單價'))
  expect((await impact('訂單', '小計')).blocked).toBeNull()
})

test('只說看得到的名稱；看不到的只說幾個', async () => {
  await table('名冊', [{ name: '分機', kind: 'text' }, { name: '電話', kind: 'text' }], 'maker')
  await view('名冊', '大家的', { filters: [{ field: '分機', op: 'notEmpty' }] }, 'grid', 'maker')
  await view('名冊', '我自己的', { sorts: [{ field: '分機', desc: false }] }, 'grid', 'maker', true)
  await view('名冊', '別人的祕密', { filters: [{ field: '分機', op: 'is', value: '1' }] }, 'grid', 'reader', true)
  await table('機密', [])
  await view('機密', '機密報告', { tiles: [{ table: '名冊', list: true, fields: ['分機'] }] }, 'overview')
  await ok('PUT', url('members', user.maker!, 'limits', '機密'), { match: 'all', filters: [], hidden: true })
  await ok('POST', url('keys'), { name: '總機查詢', tables: ['名冊'] })
  await ok('POST', url('keys'), { name: '看不到分機的', tables: ['名冊'], limits: { 名冊: { match: 'all', filters: [], columns: { 分機: 'hide' } } } })
  await ok('POST', url('keys'), { name: '不相干的', tables: ['訂單'] })

  const maker = await impact('名冊', '分機', 'maker')
  expect(named(maker)).toEqual(['view 名冊 大家的', 'view 名冊 我自己的'])
  expect(maker.unseen).toEqual({ mine: 1, ai: 0, other: 2 })
  expect(maker.readers).toEqual([])
  expect(JSON.stringify(maker)).not.toMatch(/祕密|機密|總機/)
  const boss = await impact('名冊', '分機')
  expect(named(boss)).toEqual(['report 機密 機密報告', 'view 名冊 大家的'])
  expect(boss.unseen).toEqual({ mine: 2, ai: 0, other: 0 })
  expect(boss.readers).toEqual([{ kind: 'key', name: '總機查詢', usedAt: null }])
  // 不負責這張表的人不能看。
  await no(403, '只有建立這張表的人', 'GET', url('tables', '名冊', 'fields', '分機', 'impact'), undefined, 'reader')
})

test('先通知用到的同事；看不到這一欄的不會收到', async () => {
  await looked('名冊', 'other')
  await looked('名冊', 'blind')
  await ok('PUT', url('members', user.blind!, 'limits', '名冊'), { match: 'all', filters: [], columns: { 分機: 'hide' } })
  // 有私人畫面的 reader 與最近打開過的 other；自己不算。
  expect((await impact('名冊', '分機', 'maker')).people).toBe(1)
  await ok('POST', url('tables', '名冊', 'fields', '分機', 'plan'), { action: 'delete', on: '2027-01-09', note: '以後看電話' }, 'maker')
  expect((await pool.query('select sent, people::text[] from tabloom.plans')).rows).toEqual([{ sent: 2, people: [user.reader, user.other] }])
  const [got] = await plans('reader')
  expect(got).toMatchObject({ table: '名冊', field: '分機', by: 'maker@example.com', note: '以後看電話', done: false })
  expect(planText(got!)).toBe('「名冊」的「分機」1/9 要刪除')
  expect(await plans('blind')).toEqual([])
  expect(await plans('maker')).toEqual([])
  expect((await impact('名冊', '分機')).plan).toMatchObject({ action: 'delete', on: '2027-01-09', by: 'maker@example.com', people: 1 })

  // 看過就不再列；別人的不能替他按。
  await ok('POST', url('notices', 'seen'), { ids: [], plans: [got!.id] }, 'reader')
  expect(await plans('reader')).toEqual([])
  expect(await plans('other')).toHaveLength(1)
  // 送出之後才藏起來的，也不能從通知看到。
  await ok('PUT', url('members', user.other!, 'limits', '名冊'), { match: 'all', filters: [], columns: { 分機: 'hide' } })
  expect(await plans('other')).toEqual([])
  await ok('DELETE', url('members', user.other!, 'limits', '名冊')).catch(() => ok('PUT', url('members', user.other!, 'limits', '名冊'), { match: 'all', filters: [] }))

  // 再通知一次只換掉原本的；不改了可以收回。
  await ok('POST', url('tables', '名冊', 'fields', '分機', 'plan'), { action: 'rename', to: '內線' }, 'maker')
  expect((await plans('reader')).map(planText)).toEqual(['「名冊」的「分機」最近要改名成「內線」'])
  await no(403, '只有建立這張表的人', 'DELETE', url('tables', '名冊', 'fields', '分機', 'plan'), undefined, 'reader')
  await ok('DELETE', url('tables', '名冊', 'fields', '分機', 'plan'), undefined, 'maker')
  expect(await plans('reader')).toEqual([])
})

test('改好了，還沒看到的人知道已經改了', async () => {
  const send = (field: string, plan: object) => ok('POST', url('tables', '名冊', 'fields', field, 'plan'), plan, 'maker')
  await send('分機', { action: 'rename', to: '內線' })
  await ok('PATCH', url('tables', '名冊', 'fields', '分機'), { name: '內線' }, 'maker')
  expect((await plans('reader')).map(planText)).toEqual(['「名冊」的「分機」已經改名成「內線」'])
  // 說要刪除之後先改了名稱，通知跟著換。
  await send('內線', { action: 'delete' })
  await ok('PATCH', url('tables', '名冊', 'fields', '內線'), { name: '分機號碼' }, 'maker')
  expect((await plans('reader')).map(planText)).toContain('「名冊」的「分機號碼」最近要刪除')
  await ok('DELETE', url('tables', '名冊', 'fields', '分機號碼'), undefined, 'maker')
  expect((await plans('reader')).map(planText)).toContain('「名冊」的「分機號碼」已經刪除')
  expect((await plans('other')).map(planText)).toContain('「名冊」的「分機號碼」已經刪除')
  // 有欄位看不到的人，分不出是刪除還是藏起來，不說。
  expect(await plans('blind')).toEqual([])
  await send('電話', { action: 'kind' })
  await ok('PATCH', url('tables', '名冊', 'fields', '電話'), { kind: 'longtext' }, 'maker')
  expect((await plans('other')).map(planText)).toContain('「名冊」的「電話」已經換成另一種類型')
  // 表格改名、刪除時跟著。
  await ok('PATCH', url('tables', '名冊'), { name: '通訊錄' }, 'maker')
  expect(new Set((await plans('other')).map((p) => p.table))).toEqual(new Set(['通訊錄']))
  await ok('DELETE', url('tables', '通訊錄'), undefined, 'maker')
  expect(await plans('other')).toEqual([])
})

test('訂閱整張表的人也會收到；只訂閱其中一筆，或看不到這一欄的不會', async () => {
  await table('價目', [{ name: '售價', kind: 'number' }])
  const row = await ok('POST', url('tables', '價目', 'rows'), { values: { 名稱: '螺絲' } })
  const watch = (row: string | null, who: Who) => ok('PUT', url('watches'), { table: '價目', row, timeZone: zone }, who)
  await watch(String(row.id), 'other')
  expect((await impact('價目', '售價')).people).toBe(0)
  await ok('PUT', url('members', user.blind!, 'limits', '價目'), { match: 'all', filters: [], columns: { 售價: 'hide' } })
  await watch(null, 'blind')
  await watch(null, 'reader')
  await ok('POST', url('tables', '價目', 'fields', '售價', 'plan'), { action: 'delete' })
  expect((await pool.query(`select people::text[] from tabloom.plans where table_name = '價目'`)).rows).toEqual([{ people: [user.reader] }])
  expect((await plans('reader')).map(planText)).toEqual(['「價目」的「售價」最近要刪除'])
})

test('沒有別人在用就不必通知', async () => {
  await table('新表', [{ name: '甲', kind: 'text' }])
  const found = await impact('新表', '甲')
  expect(found).toMatchObject({ uses: [], people: 0, plan: null })
  await no(409, '不需要通知', 'POST', url('tables', '新表', 'fields', '甲', 'plan'), { action: 'delete' })
  const { tables } = await ok<DatabaseContents>('GET', url('tables'))
  expect(tables.some((t) => t.name === '新表')).toBe(true)
})
