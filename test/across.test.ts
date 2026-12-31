import { afterAll, beforeAll, expect, test } from 'vitest'
import { columnTitle, keepUnseenAcross, seenAcross, startsWith, type AcrossColumn, type AcrossConfig, type AcrossGroups, type AcrossPage, type Step } from '../shared/view/across.ts'
import type { Database, DatabaseContents, View } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'
import { dropRole } from '../server/access/roles.ts'

// 跨表畫面：客戶 → 專案 → 訂單 → 明細 → 料號 → 韌體 → 測試，七層串成一條。
// 標準答案由這裡把每張表讀出來、一筆一筆走過去算，不用同一套 SQL；隨機組出幾百種畫面逐一核對。

const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL })
const SCHEMA = 'tabloom_across_test'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)

type Created = Awaited<ReturnType<typeof createApp>>
let app: Created['app']
let auth: Created['auth']
let db: string
const who: Record<string, string> = {}
const ids: Record<string, string> = {}

const url = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
async function send(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, payload?: object, cookie = who.owner!) {
  const res = await app.inject({ method, url: path, payload, headers: { host: 'localhost:3000', cookie } })
  return { status: res.statusCode, text: res.body }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, text } = await send(...args)
  expect([status, status === 200 ? '' : text]).toEqual([200, ''])
  return JSON.parse(text)
}

/** 每次都一樣的亂數，失敗時才重現得出來。 */
let seed = 7
const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
const upTo = (n: number) => Math.floor(random() * n)
const pick = <T>(items: readonly T[]) => items[upTo(items.length)]!

type Cell = string | number | null
type Data = Record<string, Map<string, Record<string, Cell>>>
/** 欄位、類型與連到哪裡。韌體的「取代」連到自己；料號的「標籤」是多對多。 */
const SHAPE: Record<string, { size: number; fields: Record<string, 'text' | 'number' | 'date'>; links: Record<string, string> }> = {
  客戶: { size: 6, fields: { 名稱: 'text', 額度: 'number' }, links: {} },
  專案: { size: 10, fields: { 名稱: 'text', 等級: 'text', 預算: 'number' }, links: { 客戶: '客戶' } },
  訂單: { size: 20, fields: { 名稱: 'text', 運費: 'number', 日期: 'date' }, links: { 專案: '專案' } },
  料號: { size: 7, fields: { 名稱: 'text', 單價: 'number' }, links: {} },
  明細: { size: 40, fields: { 名稱: 'text', 數量: 'number' }, links: { 訂單: '訂單', 料號: '料號' } },
  韌體: { size: 12, fields: { 名稱: 'text', 大小: 'number' }, links: { 料號: '料號', 取代: '韌體' } },
  測試: { size: 25, fields: { 名稱: 'text', 分數: 'number' }, links: { 韌體: '韌體' } },
  標籤: { size: 4, fields: { 名稱: 'text', 權重: 'number' }, links: {} },
}
let world: Data
/** 料號與標籤的配對。 */
let pairs: [string, string][]

const config = (across: Partial<AcrossConfig>): AcrossConfig => ({ rows: [], columns: [], match: 'all', filters: [], sorts: [], ...across })
const back = (table: string, link: string): Step => ({ table, link, back: true })
const to = (table: string, link = table): Step => ({ table, link })
const CHAIN = [back('專案', '客戶'), back('訂單', '專案'), back('明細', '訂單'), to('料號'), back('韌體', '料號'), back('測試', '韌體')]
const run = (base: string, across: AcrossConfig, more: object = {}, as = 'owner') => ok<AcrossPage>('POST', url('tables', base, 'across'), { across, search: '', limit: 500, offset: 0, ...more }, who[as])
const grouped = (base: string, across: AcrossConfig, as = 'owner') => ok<AcrossGroups>('POST', url('tables', base, 'across', 'groups'), { across, search: '', offset: 0 }, who[as])

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  for (const r of (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(part|half|blind|less)_'`)).rows) await dropRole(pool, r.rolname)
  ;({ app, auth } = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' }))
  const signUp = async (name: string, admin = false) => { who[name] = `tabloom_session=${(await auth.acceptInvite(await auth.invite(`${name}@example.com`, admin), 'correct horse battery')).token}` }
  await signUp('owner', true)
  for (const name of ['part', 'half', 'blind', 'less']) await signUp(name)

  world = {}
  for (const [name, { size, fields, links }] of Object.entries(SHAPE)) {
    await pool.query(`create table ${SCHEMA}."${name}" (id int primary key generated always as identity, ${[...Object.entries(fields).map(([f, k]) => `"${f}" ${k === 'number' ? 'numeric' : k}`), ...Object.entries(links).map(([f, t]) => `"${f}" int references ${SCHEMA}."${t}"`)].join(', ')})`)
    world[name] = new Map()
    for (let i = 1; i <= size; i++) {
      const row: Record<string, Cell> = {}
      for (const [f, k] of Object.entries(fields)) row[f] = k === 'number' ? (random() < 0.15 ? null : upTo(50)) : k === 'date' ? (random() < 0.1 ? null : `2026-${String(1 + upTo(12)).padStart(2, '0')}-10`) : f === '等級' ? pick(['一般', '機密', null]) : f === '名稱' && name === '明細' ? pick(['甲', '乙', '丙']) : `${name}${i}`
      for (const [f, t] of Object.entries(links)) row[f] = random() < 0.15 || (t === name && i === 1) ? null : String(1 + upTo(t === name ? i - 1 : SHAPE[t]!.size))
      await pool.query(`insert into ${SCHEMA}."${name}" (${Object.keys(row).map((f) => `"${f}"`).join(', ')}) values (${Object.keys(row).map((_, n) => `$${n + 1}`).join(', ')})`, Object.values(row))
      world[name]!.set(String(i), row)
    }
  }
  db = (await ok<Database>('POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  await ok('POST', url('tables', '料號', 'fields'), { name: '標籤', kind: 'links', linkTable: '標籤' })
  pairs = []
  for (const id of world.料號!.keys()) {
    const tags = [...world.標籤!.keys()].filter(() => random() < 0.5)
    if (tags.length) await ok('POST', url('tables', '料號', 'changes'), { update: [{ id, values: { 標籤: tags.join('\n') } }] })
    pairs.push(...tags.map((t): [string, string] => [id, t]))
  }
  for (const name of ['part', 'half', 'blind']) await ok('POST', url('members'), { email: `${name}@example.com`, access: 'view' })
  await ok('POST', url('members'), { email: 'less@example.com', access: 'edit' })
  for (const m of (await ok('GET', url('members'))).members) ids[m.email.split('@')[0]] = m.userId
  const limit = (name: string, table: string, rule: object) => ok('PUT', url('members', ids[name]!, 'limits', table), { match: 'all', filters: [], ...rule })
  // part 看不到機密的專案；half 另外看不到大部分的料號；blind 整張專案都看不到；less 看不到專案的預算。
  await limit('part', '專案', { filters: [{ field: '等級', op: 'is', value: '一般' }] })
  await limit('half', '專案', { filters: [{ field: '等級', op: 'is', value: '一般' }] })
  await limit('half', '料號', { filters: [{ field: '單價', op: 'gt', value: '20' }] })
  await limit('blind', '專案', { hidden: true })
  await limit('less', '專案', { columns: { 預算: 'hide', 等級: 'mask' } })
}, 60_000)
afterAll(async () => { await app.close(); await pool.end() })

// ---- 標準答案 ----

/** 這個人的世界：看不到的那幾筆當作不存在。 */
const seenBy = (name: string): Data => ({
  ...world,
  ...(['part', 'half'].includes(name) && { 專案: new Map([...world.專案!].filter(([, r]) => r.等級 === '一般')) }),
  ...(name === 'half' && { 料號: new Map([...world.料號!].filter(([, r]) => Number(r.單價 ?? 0) > 20)) }),
})
/** 從某一筆走一步會到哪幾筆。 */
function next(data: Data, from: string, id: string | null, step: Step): string[] {
  if (id === null) return []
  const there = data[step.table]!
  if (step.link === '標籤') return pairs.filter(([a, b]) => (step.back ? b : a) === id).map(([a, b]) => (step.back ? a : b)).filter((x) => there.has(x))
  if (step.back) return [...there].filter(([, r]) => r[step.link] === id).map(([x]) => x)
  const at = data[from]!.get(id)?.[step.link] as string | null
  return at !== null && there.has(at) ? [at] : []
}
const isMany = (s: Step) => !!s.back || s.link === '標籤'
const nameOf = (base: string, path: Step[]) => path.at(-1)?.table ?? base
/** 走到底的每一筆，不重複。 */
function reach(data: Data, base: string, starts: (string | null)[], path: Step[]): string[] {
  let at = [...new Set(starts.filter((x) => x !== null))], from = base
  for (const s of path) { at = [...new Set(at.flatMap((x) => next(data, from, x, s)))]; from = s.table }
  return at
}
const sum = (op: string, values: Cell[]): string | null => {
  if (op === 'count') return String(values.length)
  const there = values.filter((v) => v !== null)
  if (op === 'min' || op === 'max') { const sorted = there.toSorted((a, b) => (a < b ? -1 : 1)); return there.length ? String(op === 'min' ? sorted[0] : sorted.at(-1)) : null }
  const all = there.reduce<number>((a, b) => a + Number(b), 0)
  return op === 'sum' ? String(all) : there.length ? String(Number((all / there.length + 1e-9).toFixed(2))) : null
}

function answer(data: Data, base: string, q: AcrossConfig) {
  // 一列是一條路：每一步各是哪一筆。
  let rows: (string | null)[][] = [...data[base]!.keys()].map((id) => [id])
  q.rows.forEach((step, i) => {
    rows = rows.flatMap((r) => { const found = next(data, nameOf(base, q.rows.slice(0, i)), r[i]!, step); return found.length ? found.map((x) => [...r, x]) : [[...r, null]] })
  })
  /** 這條路在這一列是哪一筆。 */
  const at = (row: (string | null)[], path: Step[]): string | null => {
    let shared = 0
    while (shared < path.length && shared < q.rows.length && startsWith(q.rows, path.slice(0, shared + 1))) shared++
    return reach(data, nameOf(base, path.slice(0, shared)), [row[shared]!], path.slice(shared))[0] ?? null
  }
  const split = (c: AcrossColumn) => {
    const own = c.path.findIndex((s, i) => isMany(s) && !startsWith(q.rows, c.path.slice(0, i + 1)))
    const i = own < 0 ? c.path.findLastIndex(isMany) : own
    return [c.path.slice(0, i), c.path.slice(i)] as const
  }
  const gather = (c: AcrossColumn, starts: (string | null)[], tail: Step[], from: string) =>
    sum(c.op!, reach(data, from, starts, tail).filter((x) => (c.only?.filters ?? []).every((f) => Number(data[nameOf(base, c.path)]!.get(x)![f.field] ?? -1) > Number(f.value))).map((x) => (c.field ? data[nameOf(base, c.path)]!.get(x)![c.field]! : 1)))
  const value = (row: (string | null)[], c: AcrossColumn): string | null => {
    if (c.op) { const [anchor, tail] = split(c), start = at(row, anchor); return start === null ? null : gather(c, [start], tail, nameOf(base, anchor)) }
    const id = at(row, c.path)
    return id === null ? null : text(data[nameOf(base, c.path)]!.get(id)![c.field!]!)
  }
  const kept = rows.map((row) => ({ row, cells: Object.fromEntries(q.columns.map((c) => [c.id, value(row, c)])) }))
    .filter(({ cells }) => q.filters.every((f) => cells[f.field] !== null && Number(cells[f.field]) >= Number(f.value)))
  const totals = (some: typeof kept) => Object.fromEntries(Object.entries(q.totals ?? {}).map(([id, op]) => {
    const c = q.columns.find((x) => x.id === id)!
    if (c.op) { const [anchor, tail] = split(c); return [id, gather(c, some.map(({ row }) => at(row, anchor)), tail, nameOf(base, anchor))] }
    const table = data[nameOf(base, c.path)]!
    return [id, sum(op, [...new Set(some.map(({ row }) => at(row, c.path)))].flatMap((x) => (x === null ? [] : [table.get(x)![c.field!]!])))]
  }))
  const groups = new Map<string | null, typeof kept>()
  if (q.group) for (const k of kept) groups.set(k.cells[q.group]!, [...groups.get(k.cells[q.group]!) ?? [], k])
  return { rows: kept.map((k) => k.cells), totals: totals(kept), groups: Object.fromEntries([...groups].map(([k, some]) => [k ?? '（空白）', { count: some.length, totals: totals(some) }])) }
}
const text = (v: Cell) => (v === null ? null : String(v))

/** 隨機組一個畫面。avoid 是看不到的表。 */
function randomConfig(avoid: string[] = []): [string, AcrossConfig] {
  const tables = Object.keys(SHAPE).filter((t) => !avoid.includes(t)), base = pick(tables)
  const steps = (at: string): Step[] => [
    ...Object.entries(SHAPE[at]!.links).map(([f, t]) => to(t, f)), ...Object.entries(SHAPE).flatMap(([t, s]) => Object.entries(s.links).filter(([, x]) => x === at).map(([f]) => back(t, f))),
    ...(at === '料號' ? [to('標籤')] : []), ...(at === '標籤' ? [back('料號', '標籤')] : []),
  ].filter((s) => !avoid.includes(s.table))
  const wander = (from: Step[], most: number) => { const path = [...from]; for (let i = upTo(most + 1); i > 0; i--) { const more = steps(nameOf(base, path)); if (!more.length) break; path.push(pick(more)) } return path }
  const trim = (path: Step[]) => path.slice(0, path.findLastIndex(isMany) + 1)
  const rows = trim(wander([], 4)), columns: AcrossColumn[] = []
  for (let i = 0; i < 2 + upTo(5); i++) {
    const path = wander(rows.slice(0, upTo(rows.length + 1)), 2), fields = SHAPE[nameOf(base, path)]!.fields, field = pick(Object.keys(fields)), id = `c${i}`
    if (startsWith(rows, trim(path)) && (random() < 0.7 || !path.some(isMany))) { columns.push({ id, path, field }); continue }
    if (!path.some(isMany)) continue
    const numbers = Object.keys(fields).filter((f) => fields[f] === 'number'), op = pick(['count', 'sum', 'avg', 'min', 'max'] as const)
    columns.push({ id, path, op, ...(op !== 'count' && { field: pick(numbers) }), ...(random() < 0.3 && { only: { match: 'all', filters: [{ field: pick(numbers), op: 'gt', value: '15' }] } }) })
  }
  if (!columns.length) columns.push({ id: 'c0', path: [], field: '名稱' })
  const numeric = columns.filter((c) => c.op || SHAPE[nameOf(base, c.path)]!.fields[c.field!] === 'number'), plain = columns.filter((c) => !c.op)
  return [base, config({ rows, columns, totals: Object.fromEntries(numeric.map((c) => [c.id, pick(['sum', 'avg', 'min', 'max'] as const)])),
    ...(numeric.length && random() < 0.4 && { filters: [{ field: pick(numeric).id, op: 'gte', value: '10' }] }), ...(random() < 0.5 && { sorts: [{ field: pick(columns).id, desc: random() < 0.5 }] }), ...(plain.length && { group: pick(plain).id }) })]
}
const sorted = (rows: object[]) => rows.map((r) => JSON.stringify(r)).toSorted()
const plain = (cells: Record<string, unknown>, q: AcrossConfig) => Object.fromEntries(q.columns.map((c) => [c.id, cells[c.id] === null ? null : String(cells[c.id])]))

test.each([['owner', 200], ['part', 120], ['half', 120], ['blind', 80]] as const)('%s：隨機組出的畫面，每一列、合計與分組都和一筆一筆走過去算的相同', async (name, times) => {
  const data = seenBy(name)
  let wide = 0
  for (let i = 0; i < times; i++) {
    const [base, q] = randomConfig(name === 'blind' ? ['專案'] : []), right = answer(data, base, q), label = JSON.stringify([base, q])
    if (right.rows.length > 500) { wide++; continue }
    const { group: _, ...flat } = q
    const got = await run(base, flat, {}, name)
    expect(got.total, label).toBe(right.rows.length)
    expect(sorted(got.rows.map((r) => plain(r.values, q))), label).toEqual(sorted(right.rows))
    expect(got.totals, label).toEqual(right.rows.length ? right.totals : {})
    if (!q.group) continue
    const { groups } = await grouped(base, q, name)
    expect(Object.fromEntries(groups.map((g) => [g.key ?? '（空白）', { count: g.count, totals: g.totals }])), label).toEqual(right.groups)
  }
  expect(wide).toBeLessThan(times / 3)
}, 120_000)

test('七層串成一條：和資料庫直接算的相同，合計不重複算', async () => {
  const q = config({ rows: CHAIN, columns: [
    { id: 'c', path: [], field: '名稱' }, { id: 'p', path: CHAIN.slice(0, 1), field: '預算' }, { id: 'o', path: CHAIN.slice(0, 2), field: '運費' }, { id: 'd', path: CHAIN.slice(0, 3), field: '數量' },
    { id: 'm', path: CHAIN.slice(0, 4), field: '單價' }, { id: 'f', path: CHAIN.slice(0, 5), field: '大小' }, { id: 't', path: CHAIN, field: '分數' }], totals: { p: 'sum', o: 'sum', d: 'sum', t: 'avg' } })
  const got = await run('客戶', q, { limit: 1 })
  const s = `${SCHEMA}.`
  const { rows: [r] } = await pool.query(`select
    (select count(*) from ${s}客戶 c left join ${s}專案 p on p.客戶 = c.id left join ${s}訂單 o on o.專案 = p.id left join ${s}明細 d on d.訂單 = o.id left join ${s}料號 m on m.id = d.料號 left join ${s}韌體 f on f.料號 = m.id left join ${s}測試 t on t.韌體 = f.id)::int as n,
    (select sum(預算) from ${s}專案 where 客戶 is not null)::text as p, (select sum(o.運費) from ${s}訂單 o join ${s}專案 p on p.id = o.專案 where p.客戶 is not null)::text as o,
    (select sum(d.數量) from ${s}明細 d join ${s}訂單 o on o.id = d.訂單 join ${s}專案 p on p.id = o.專案 where p.客戶 is not null)::text as d`)
  expect(got.total).toBe(r.n)
  expect(got.totals).toMatchObject({ p: r.p, o: r.o, d: r.d })
})

test('分頁接得起來；看某一組時，筆數和那一組相同', async () => {
  const q = config({ rows: CHAIN.slice(0, 3), columns: [{ id: 'a', path: CHAIN.slice(0, 1), field: '名稱' }, { id: 'b', path: CHAIN.slice(0, 3), field: '數量' }, { id: 's', path: CHAIN.slice(0, 2), op: 'count' }], sorts: [{ field: 'b', desc: true }], group: 'a', totals: { b: 'sum', s: 'sum' } })
  const whole = await run('客戶', q)
  const pages = []
  for (let offset = 0; offset < whole.total; offset += 7) pages.push(...(await run('客戶', q, { limit: 7, offset })).rows)
  expect(pages).toEqual(whole.rows)
  const { groups } = await grouped('客戶', q)
  for (const g of groups) expect((await run('客戶', q, { inside: { key: g.key }, limit: 1 })).total).toBe(g.count)
  // 每一格都說得出來自哪一筆。
  for (const r of whole.rows) if (r.ids.b) expect(String(world.明細!.get(r.ids.b)!.數量)).toBe(String(r.values.b))
})

test('同一筆算在好幾組時會說出來', async () => {
  // 一種料號出現在好幾張訂單，依訂單分組時，料號的單價在每一組都算一次。
  const q = config({ columns: [{ id: 'g', path: [to('訂單')], field: '名稱' }, { id: 'p', path: [to('料號')], field: '單價' }, { id: 'n', path: [], field: '數量' }], group: 'g', totals: { p: 'sum', n: 'sum' } })
  expect((await grouped('明細', q)).repeated).toEqual(['p'])
})

test('搜尋每一張表的內容、和另一欄比，以及只算符合條件的', async () => {
  const q = config({ rows: [back('明細', '料號')], columns: [{ id: 'a', path: [], field: '名稱' }, { id: 'q', path: [back('明細', '料號')], field: '數量' }, { id: 'w', path: [back('明細', '料號'), to('訂單'), to('專案'), to('客戶')], field: '名稱' }, { id: 'p', path: [], field: '單價' }] })
  const found = await run('料號', q, { search: '客戶1 料號' })
  expect(found.total).toBeGreaterThan(0)
  expect(new Set(found.rows.map((r) => r.values.w))).toEqual(new Set(['客戶1']))
  for (const r of (await run('料號', { ...q, filters: [{ field: 'q', op: 'gt', than: { field: 'p' } }] })).rows) expect(Number(r.values.q)).toBeGreaterThan(Number(r.values.p))
})

test('自動計算、帶出來與統計的欄位，也能從別張表挑', async () => {
  await ok('PUT', url('tables', '明細', 'fields', '料號', 'lookups'), { fields: ['單價'] })
  await ok('PUT', url('tables', '明細', 'formulas'), { name: '小計', formula: { first: '數量', steps: [{ op: '*', field: '單價' }], needAll: true } })
  await ok('PUT', url('tables', '訂單', 'rollups'), { name: '總額', rollup: { table: '明細', link: '訂單', total: { op: 'sum', field: '小計' } } })
  const q = config({ rows: [back('訂單', '專案')], columns: [{ id: 'a', path: [back('訂單', '專案')], field: '總額' }, { id: 'b', path: [back('訂單', '專案'), back('明細', '訂單')], op: 'sum', field: '小計' }, { id: 'c', path: [back('訂單', '專案')], op: 'sum', field: '總額' }], totals: { a: 'sum', b: 'sum', c: 'sum' } })
  const got = await run('專案', q)
  for (const r of got.rows) expect(String(r.values.a)).toBe(String(r.values.b))
  const { rows: [r] } = await pool.query(`select sum(d.數量 * m.單價)::text as v from ${SCHEMA}.明細 d join ${SCHEMA}.料號 m on m.id = d.料號 join ${SCHEMA}.訂單 o on o.id = d.訂單 where o.專案 is not null`)
  expect(got.totals).toEqual({ a: r.v, b: r.v, c: r.v })
  expect((await run('專案', { ...q, filters: [{ field: 'b', op: 'gt', value: '0' }], sorts: [{ field: 'a', desc: true }] })).total).toBe(got.rows.filter((x) => Number(x.values.b) > 0).length)
})

test('下載的內容和畫面相同', async () => {
  const q = config({ rows: CHAIN.slice(0, 2), columns: [{ id: 'a', path: [], field: '名稱' }, { id: 'b', path: CHAIN.slice(0, 2), field: '日期' }, { id: 'n', path: CHAIN.slice(0, 3), op: 'sum', field: '數量' }] })
  const { status, text: csv } = await send('POST', url('tables', '客戶', 'across', 'export'), { across: q, search: '', clock: { today: '2026-12-29', timeZone: 'Asia/Taipei' } })
  const page = await run('客戶', q), lines = csv.replace('\uFEFF', '').trim().split(/\r?\n/)
  expect(status).toBe(200)
  expect(lines[0]).toBe('名稱,訂單的日期,明細的數量加總')
  expect(lines.slice(1)).toEqual(page.rows.map((r) => [r.values.a, r.values.b, r.values.n].map((v) => v ?? '').join(',')))
})

const save = (base: string, across: AcrossConfig, name = '合起來看', as = 'owner') => ok<View>('POST', url('tables', base, 'views'), { kind: 'across', name, config: { match: 'all', filters: [], sorts: [], hidden: [], across } }, who[as])
const read = async (base: string, id: string, as = 'owner') => (await ok<DatabaseContents>('GET', url('tables'), undefined, who[as])).tables.find((t) => t.name === base)!.views.find((v) => v.id === id)!.config.across!

test('中間那一層看不到的人：後面的欄位、條件與名稱都拿不到，硬要也查不到', async () => {
  const q = config({ rows: CHAIN.slice(0, 2), columns: [{ id: 'a', path: [], field: '名稱' }, { id: 'n', path: CHAIN.slice(0, 1), op: 'count' }, { id: 'b', path: CHAIN.slice(0, 2), field: '運費' }], filters: [{ field: 'b', op: 'gt', value: '3' }], group: 'a' })
  const { id } = await save('客戶', q)
  const his = await read('客戶', id, 'blind')
  expect(his).toEqual(config({ columns: [{ id: 'a', path: [], field: '名稱' }], group: 'a' }))
  expect((await run('客戶', his, {}, 'blind')).total).toBe(world.客戶!.size)
  const gone = { ...q, rows: [back('沒有這張', '客戶')], columns: [{ id: 'a', path: [back('沒有這張', '客戶')], field: '名稱' }], filters: [], group: undefined }
  const refused = await send('POST', url('tables', '客戶', 'across'), { across: gone, search: '', limit: 5, offset: 0 }, who.blind)
  // 看不到的和不存在的，回覆一模一樣。
  for (const across of [q, config({ columns: [{ id: 'n', path: CHAIN.slice(0, 1), op: 'count' }] }), config({ columns: [{ id: 'n', path: CHAIN.slice(0, 3), op: 'sum', field: '數量' }] })]) {
    expect(await send('POST', url('tables', '客戶', 'across'), { across, search: '', limit: 5, offset: 0 }, who.blind)).toEqual(refused)
  }
  await ok('DELETE', url('views', id))
})

test('看不到或遮住的欄位不能挑、不能統計，也不能拿來當條件', async () => {
  const columns: AcrossColumn[][] = [[{ id: 'x', path: [back('專案', '客戶')], op: 'sum', field: '預算' }], [{ id: 'x', path: [back('專案', '客戶')], op: 'count', only: { match: 'all', filters: [{ field: '預算', op: 'gt', value: '10' }] } }], [{ id: 'x', path: [back('專案', '客戶')], op: 'count', only: { match: 'all', filters: [{ field: '等級', op: 'is', value: '機密' }] } }]]
  for (const c of columns) expect((await send('POST', url('tables', '客戶', 'across'), { across: config({ columns: c }), search: '', limit: 5, offset: 0 }, who.less)).status).toBe(409)
  // 他改了大家的畫面，看不到的那幾欄仍然留著，也不能自己寫進來。
  const q = config({ rows: [back('專案', '客戶')], columns: [{ id: 'a', path: [], field: '名稱' }, { id: 'b', path: [back('專案', '客戶')], field: '預算' }, { id: 'c', path: [back('專案', '客戶')], field: '名稱' }], filters: [{ field: 'b', op: 'gt', value: '3' }], totals: { b: 'sum' } })
  const { id } = await save('客戶', q)
  const his = await read('客戶', id, 'less')
  expect(his.columns.map((c) => c.id)).toEqual(['a', 'c'])
  await ok('PATCH', url('views', id), { config: { match: 'all', filters: [], sorts: [], hidden: [], across: { ...his, columns: [...his.columns.toReversed(), { id: 'z', path: [back('專案', '客戶')], field: '等級' }], filters: [{ field: 'c', op: 'notEmpty' }] } } }, who.less)
  const now = await read('客戶', id)
  expect(now.columns.map((c) => c.id)).toEqual(['c', 'a', 'b'])
  expect(now.filters).toEqual([{ field: 'c', op: 'notEmpty' }, { field: 'b', op: 'gt', value: '3' }])
  expect(now.totals).toEqual({ b: 'sum' })
  await ok('DELETE', url('views', id))
})

test('表格、欄位與選項改名，畫面跟著改；刪掉的欄位只拿掉用到它的', async () => {
  await ok('POST', url('tables'), { name: '甲表', fields: [{ name: '名稱', kind: 'text' }] })
  await ok('POST', url('tables'), { name: '乙表', fields: [{ name: '名稱', kind: 'text' }, { name: '狀態', kind: 'select', options: ['新', '舊'] }, { name: '量', kind: 'number' }, { name: '歸屬', kind: 'link', linkTable: '甲表' }] })
  const step = back('乙表', '歸屬')
  const { id } = await save('甲表', config({ rows: [step], columns: [{ id: 'a', path: [], field: '名稱' }, { id: 's', path: [step], field: '狀態' }, { id: 'v', path: [step], field: '量' }, { id: 'n', path: [step], op: 'count', only: { match: 'all', filters: [{ field: '狀態', op: 'is', value: '新' }] } }], filters: [{ field: 's', op: 'is', value: '新' }] }))
  await ok('PATCH', url('tables', '乙表'), { name: '丙表' })
  await ok('PATCH', url('tables', '丙表', 'fields', '歸屬'), { name: '屬於' })
  await ok('PATCH', url('tables', '丙表', 'fields', '狀態'), { name: '階段' })
  await ok('PATCH', url('tables', '丙表', 'fields', '階段'), { options: [{ name: '全新', was: '新' }, { name: '舊' }] })
  let now = await read('甲表', id)
  const moved = back('丙表', '屬於')
  expect(now.rows).toEqual([moved])
  expect(now.columns[1]).toEqual({ id: 's', path: [moved], field: '階段' })
  expect(now.columns[3]!.only!.filters[0]).toEqual({ field: '階段', op: 'is', value: '全新' })
  expect(now.filters).toEqual([{ field: 's', op: 'is', value: '全新' }])
  await ok('DELETE', url('tables', '丙表', 'fields', '量'))
  now = await read('甲表', id)
  expect(now.columns.map((c) => c.id)).toEqual(['a', 's', 'n'])
  await ok('DELETE', url('tables', '丙表'))
  expect(await read('甲表', id)).toEqual(config({ columns: [{ id: 'a', path: [], field: '名稱' }] }))
  await ok('DELETE', url('tables', '甲表'))
})

test('同一個代號換成別的欄位，也看不到別人寫的條件；撞到看不到的欄位時，原本的留著', async () => {
  // 整欄看不到：他自己加的一欄剛好也叫 b。
  const p = [back('專案', '客戶')], secret = { field: 'b', op: 'isNot' as const, value: '密條件' }
  const { id } = await save('客戶', config({ rows: p, columns: [{ id: 'a', path: [], field: '名稱' }, { id: 'b', path: p, field: '等級' }], filters: [secret], sorts: [{ field: 'b', desc: true }], group: 'b' }))
  const his = await read('客戶', id, 'less')
  const mine = { ...his, columns: [...his.columns, { id: 'b', path: [], field: '額度' }], filters: [{ field: 'b', op: 'gt' as const, value: '1' }], sorts: [{ field: 'b', desc: false }], totals: { b: 'max' as const } }
  const { text } = await send('PATCH', url('views', id), { config: { match: 'all', filters: [], sorts: [], hidden: [], across: mine } }, who.less)
  expect(text).not.toContain('密條件')
  const after = await read('客戶', id, 'less')
  expect(after).toMatchObject({ columns: [{ id: 'a' }, { id: 'n1', path: [], field: '額度' }], filters: [{ field: 'n1', op: 'gt', value: '1' }], sorts: [{ field: 'n1', desc: false }], totals: { n1: 'max' } })
  const now = await read('客戶', id)
  expect(now.columns.find((c) => c.id === 'b')).toEqual({ id: 'b', path: p, field: '等級' })
  expect(now.filters).toContainEqual(secret)
  expect(now.group).toBe('b')
  await ok('DELETE', url('views', id))

  // 代表名稱的欄位看不到：連結那一欄看得到，條件裡寫的名稱看不到。
  const tables = (await ok<DatabaseContents>('GET', url('tables'))).tables.map((t) => (t.name === '客戶' ? { ...t, unnamed: true as const } : t))
  const link: AcrossColumn = { id: 'x', path: [], field: '客戶' }, name: AcrossColumn = { id: 'n', path: [], field: '名稱' }
  const count = (value: string): AcrossColumn => ({ id: 'k', path: [back('訂單', '專案')], op: 'count', only: { match: 'all', filters: [{ field: '運費', op: 'gt', value }] } })
  const saved = config({ columns: [link, name, count('1')], filters: [{ field: 'x', op: 'contains', value: '密客戶' }, { field: 'x', op: 'is', value: '密乙', than: undefined }] })
  const seen = seenAcross(tables, '專案', saved)
  expect(seen.filters).toEqual([])
  const keep = (columns: AcrossColumn[]) => keepUnseenAcross(tables, '專案', saved, { ...seen, columns }).filters
  // 沒動到那一欄就留著，改名稱、換位置也算沒動。
  expect(keep([name, { ...link, title: '客人' }])).toEqual(saved.filters)
  for (const swapped of [{ id: 'x', path: [], field: '名稱' }, { id: 'x', path: [to('客戶')], field: '額度' }, { ...count('1'), id: 'x' }]) expect(keep([swapped])).toEqual([])
  const compared = config({ columns: [link, name], filters: [{ field: 'x', op: 'is', value: '密', than: { field: 'n' } }] })
  expect(keepUnseenAcross(tables, '專案', compared, { ...seenAcross(tables, '專案', compared), columns: [link, { id: 'n', path: [], field: '等級' }] }).filters).toEqual([])
})

test('名稱分得出是誰的；走不通的設定會整理掉', async () => {
  const columns: AcrossColumn[] = [{ id: 'a', path: [to('訂單')], field: '名稱' }, { id: 'b', path: [to('訂單'), to('專案')], field: '名稱' }, { id: 'c', path: [], field: '名稱' }, { id: 'd', path: [to('料號'), back('韌體', '料號')], op: 'count' }]
  const { tables } = await ok<DatabaseContents>('GET', url('tables'))
  expect(columns.map((c) => columnTitle(tables, '明細', columns, c))).toEqual(['訂單的名稱', '專案的名稱', '名稱', '韌體有幾筆'])
  // 一列還是一筆明細時，韌體有好幾筆，放不下。
  expect(seenAcross(tables, '明細', config({ columns: [...columns, { id: 'e', path: [to('料號'), back('韌體', '料號')], field: '名稱' }] })).columns).toHaveLength(4)
})

test('畫面的名稱不寫出他看不到的欄位；連到看不到的那一筆，直接說看不到', async () => {
  const chart = await ok<View>('POST', url('tables', '專案', 'views'), { kind: 'chart', name: '各等級預算', config: { match: 'all', filters: [], sorts: [], hidden: [], by: '客戶', chart: { shape: 'bar', total: { op: 'sum', field: '預算' } } } })
  const plain = await ok<View>('POST', url('tables', '專案', 'views'), { kind: 'grid', name: '看客戶', config: { match: 'all', filters: [], sorts: [{ field: '客戶', desc: false }], hidden: [] } })
  const names = async (as: string) => { const t = (await ok<DatabaseContents>('GET', url('tables'), undefined, who[as])).tables.find((x) => x.name === '專案')!; return [chart, plain].map(({ id }) => t.views.find((v) => v.id === id)!.name) }
  expect(await names('owner')).toEqual(['各等級預算', '看客戶'])
  expect(await names('less')).toEqual(['圖表', '看客戶'])
  // 他改了設定，原本的名稱還在。
  await ok('PATCH', url('views', plain.id), { config: { match: 'all', filters: [], sorts: [], hidden: [] } }, who.less)
  expect(await names('owner')).toEqual(['各等級預算', '看客戶'])
  // 看到的是中性名稱的人，連名稱一起存回來也不算改名；回給他的也不是原名。
  const back = await ok<View>('PATCH', url('views', chart.id), { name: '圖表' }, who.less)
  expect(back.name).toBe('圖表')
  expect(await names('owner')).toEqual(['各等級預算', '看客戶'])
  for (const { id } of [chart, plain]) await ok('DELETE', url('views', id))

  const rows = async (as: string) => (await ok<{ rows: { id: string; values: Record<string, Cell>; labels: Record<string, string | null> }[] }>('POST', url('tables', '訂單', 'query'), { match: 'all', filters: [], sorts: [], search: '', offset: 0, limit: 500 }, who[as])).rows
  const secret = new Set([...world.專案!].filter(([, r]) => r.等級 !== '一般').map(([id]) => id)), mine = await rows('part')
  expect(mine.some((r) => secret.has(String(r.values.專案)))).toBe(true)
  for (const r of mine) if (r.values.專案 != null) expect(r.labels.專案 === '你看不到的一筆').toBe(secret.has(String(r.values.專案)))
  expect((await rows('owner')).some((r) => r.labels.專案 === '你看不到的一筆')).toBe(false)
})
