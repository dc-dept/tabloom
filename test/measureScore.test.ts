import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Piece, Recipe, Result, Scope } from '../shared/measure/recipe.ts'
import { dropRole } from '../server/access/roles.ts'
import { createApp } from '../server/app.ts'
import { createPool } from '../server/db.ts'

// 數字的算法的四個指標（docs/scores.md）：算得對、每個人與每個入口一致、算不出來時說出原因、不超過看得到的。
// 隨機出題，答案由這裡另外一筆一筆算，不用程式裡的任何算法。資料都是編的。
const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_test'
const pool = createPool({ connectionString: TEST_URL }), SCHEMA = 'tabloom_measure_score'
const { hostname, port, pathname, username, password } = new URL(TEST_URL)
const clock = { today: '2026-12-31', timeZone: 'Asia/Taipei' }
const WHO = { sed: 'edit', sid: 'view', sam: 'view' } as const
type Who = 'sow' | keyof typeof WHO
let app: Awaited<ReturnType<typeof createApp>>['app'], db: string, key: string, shared: string
const cookies: Record<string, string> = {}, ids: Record<string, string> = {}
const url = (...parts: string[]) => ['/api/databases', db, ...parts.map(encodeURIComponent)].join('/')
async function send(who: Who | null, method: 'GET' | 'POST' | 'PUT', path: string, payload?: object, token?: string) {
  const res = await app.inject({ method, url: encodeURI(decodeURI(path)), payload, headers: { host: 'localhost:3000', ...(who ? { cookie: cookies[who]! } : { authorization: `Bearer ${token}` }) } })
  return { status: res.statusCode, body: res.json() }
}
async function ok<T = any>(...args: Parameters<typeof send>): Promise<T> {
  const { status, body } = await send(...args)
  expect([status, status === 200 ? '' : body]).toEqual([200, ''])
  return body
}

/** 固定的亂數，每次出的題目都一樣。 */
let seed = 20270101
const random = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n) }
const pick = <T,>(items: readonly T[]) => items[random(items.length)]!

interface Row { 狀態: string | null; 區域: string | null; 負責: string | null; 時數: number | null; 人數: number | null; 開始: string | null; 完成: string | null }
const STATES = ['完成', '進行中', '取消'], AREAS = ['北區', '南區', '中區'], PEOPLE = ['安', '貝', '西', '德']
const date = () => new Date(Date.UTC(2026, random(12), 1 + random(28))).toISOString().slice(0, 10)
const some = <T,>(value: () => T): T | null => (random(8) ? value() : null)
/** 時數有兩位小數，也有負的。 */
const rows = (n: number): Row[] => Array.from({ length: n }, () => ({ 狀態: some(() => pick(STATES)), 區域: some(() => pick(AREAS)), 負責: some(() => pick(PEOPLE)), 時數: some(() => (random(20_000) - 2000) / 100), 人數: some(() => random(6)), 開始: some(date), 完成: some(date) }))
const DATA = { 工作: rows(130), 重做: rows(45) }
type Name = keyof typeof DATA

// ---- 另外算一次答案：全部用整數的分數，不用浮點數 ----
interface Num { n: bigint; d: bigint }
const num = (v: number): Num => ({ n: BigInt(Math.round(v * 100)), d: 100n })
const less = (a: Num, b: Num) => a.n * b.d < b.n * a.d
/** 8.50 和 8.5 是同一個數字。 */
const trim = (s: string) => (s.includes('.') ? s.replace(/\.?0+$/, '') : s)
/** 四捨五入到幾位，遠離 0，和 PostgreSQL 相同。 */
const text = (v: Num, places = 8) => {
  const d = v.d < 0n ? -v.d : v.d, n = v.d < 0n ? -v.n : v.n, abs = n < 0n ? -n : n
  const digits = ((abs * 10n ** BigInt(places) * 2n + d) / (2n * d)).toString().padStart(places + 1, '0'), out = trim(`${digits.slice(0, -places)}.${digits.slice(-places)}`)
  return n < 0n && out !== '0' ? `-${out}` : out
}
const parse = (s: string): Num => { const [, sign, a, b = ''] = /^(-?)(\d+)\.?(\d*)$/.exec(s)!; return { n: BigInt(`${sign}${a}${b}`), d: 10n ** BigInt(b.length) } }
const fits = (r: Row, f: { field: string; op: string; value?: string }) => {
  const v = r[f.field as keyof Row]
  return f.op === 'empty' ? v === null : f.op === 'notEmpty' ? v !== null : f.op === 'is' ? String(v) === f.value : f.op === 'isNot' ? String(v) !== f.value : f.op === 'gt' ? v !== null && Number(v) > Number(f.value) : v !== null && Number(v) < Number(f.value)
}
type Part = { count: number; value: string | null }
function onePiece(p: Piece, all: Row[], scope: Scope): Part {
  const used = all.filter((r) => (!p.filters.length || (p.match === 'all' ? p.filters.every((f) => fits(r, f)) : p.filters.some((f) => fits(r, f)))) && (scope.filters ?? []).every((f) => fits(r, f))
    // 依月份分開看時，沒有日期的不算在任何一個月，總數也不含；有幾筆另外寫在 left。
    && (!scope.by || 'field' in scope.by || r[p.date as '開始'] !== null)
    && (scope.from === undefined || (r[p.date as '開始'] !== null && r[p.date as '開始']! >= scope.from)) && (scope.until === undefined || (r[p.date as '開始'] !== null && r[p.date as '開始']! < scope.until)))
  if (p.total === 'count') return { count: used.length, value: String(used.length) }
  if (p.total === 'distinct') return { count: used.length, value: String(new Set(used.map((r) => r[p.field as keyof Row]).filter((v) => v !== null)).size) }
  const values = used.flatMap((r): Num[] => {
    const a = r[p.field as keyof Row], b = p.with && r[p.with.field as keyof Row]
    if (a === null || (p.with && b === null)) return []
    if (p.with?.op === 'since') return [{ n: BigInt((Date.parse(String(a)) - Date.parse(String(b))) / 86_400_000), d: 1n }]
    const [x, y] = [num(Number(a)), p.with ? num(Number(b)) : { n: 1n, d: 1n }]
    return [{ n: x.n * y.n, d: x.d * y.d }]
  })
  if (!values.length) return { count: used.length, value: p.total === 'sum' && !used.length ? '0' : null }
  const sum = values.reduce((s, v) => ({ n: s.n * v.d + v.n * s.d, d: s.d * v.d / 1n }), { n: 0n, d: 1n })
  return { count: used.length, value: p.total === 'sum' ? text(sum) : p.total === 'avg' ? text({ n: sum.n, d: sum.d * BigInt(values.length) }, 2) : text(values.reduce((m, v) => ((p.total === 'min' ? less(v, m) : less(m, v)) ? v : m))) }
}
type Answer = { value: string | null; why: boolean }
function answer({ first, then, percent }: Recipe, scope: Scope, data: Record<Name, Row[]>, group?: (r: Row, p: Piece) => boolean): Answer {
  const parts = [first, ...(then ? [then.piece] : [])].map((p) => onePiece(p, data[p.table as Name].filter((r) => !group || group(r, p)), scope))
  const nothing = parts.every((p) => !p.count) && [first, then?.piece].some((p) => p && !['count', 'distinct'].includes(p.total))
  const [a, b] = parts.map((p) => p.value)
  if (nothing || a === null || a === undefined || (then && b === null)) return { value: null, why: true }
  if (!then) return { value: a, why: false }
  const x = parse(a), y = parse(b!)
  if (then.op === 'minus') return { value: text({ n: x.n * y.d - y.n * x.d, d: x.d * y.d }), why: false }
  return y.n === 0n ? { value: null, why: true } : { value: text({ n: x.n * y.d * (percent ? 100n : 1n), d: x.d * y.n }, 4), why: false }
}

// ---- 出題 ----
const filter = () => pick([() => ({ field: '狀態', op: pick(['is', 'isNot'] as const), value: pick(STATES) }), () => ({ field: '區域', op: 'is' as const, value: pick(AREAS) }), () => ({ field: '時數', op: pick(['gt', 'lt'] as const), value: String(random(150)) }), () => ({ field: pick(['負責', '完成', '人數']), op: pick(['empty', 'notEmpty'] as const) })])()
function piece(): Piece {
  const base = { table: pick(['工作', '重做']), match: pick(['all', 'any'] as const), filters: Array.from({ length: random(3) }, filter), ...(random(6) && { date: pick(['開始', '完成']) }) }, total = pick(['sum', 'avg', 'min', 'max'] as const)
  return pick([() => ({ ...base, total: 'count' as const }), () => ({ ...base, total: 'distinct' as const, field: pick(['負責', '區域', '人數', '開始']) }), () => ({ ...base, total, field: pick(['時數', '人數']) }),
    () => ({ ...base, total, field: '時數', with: { op: 'times' as const, field: '人數' } }), () => ({ ...base, total, field: '完成', with: { op: 'since' as const, field: '開始' } })])()
}
const recipe = (): Recipe => pick([() => ({ first: piece() }), () => ({ first: piece(), then: { op: 'minus' as const, piece: piece() } }), () => ({ first: piece(), then: { op: 'over' as const, piece: piece() }, ...(random(2) && { percent: true as const }) })])()
const scopeFor = (r: Recipe): Scope => {
  const dated = r.first.date && (!r.then || r.then.piece.date), m = random(12)
  return { ...(dated && random(3) && { from: `2026-${String(m + 1).padStart(2, '0')}-01`, ...(random(2) && { until: m === 11 ? '2027-01-01' : `2026-${String(m + 2).padStart(2, '0')}-01` }) }), ...(!random(3) && { filters: [{ field: '區域', op: 'is', value: pick(AREAS) }] }),
    ...(random(2) && { by: dated && random(2) ? { every: 'month' } : { field: pick(['負責', '狀態']) } }) }
}

beforeAll(async () => {
  await pool.query(`drop schema if exists tabloom cascade; drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}`)
  for (const r of (await pool.query(`select rolname from pg_roles where rolname ~ '^tabloom_(${Object.keys(WHO).join('|')})_'`)).rows) await dropRole(pool, r.rolname)
  const started = await createApp({ pool, secret: 'x'.repeat(32), url: 'http://localhost:3000' })
  app = started.app
  for (const name of ['sow', ...Object.keys(WHO)]) cookies[name] = `tabloom_session=${(await started.auth.acceptInvite(await started.auth.invite(`${name}@example.com`, name === 'sow'), 'correct horse battery')).token}`
  for (const u of (await pool.query<{ id: string; email: string }>('select id::text, email from tabloom.users')).rows) ids[u.email.split('@')[0]!] = u.id
  db = (await ok('sow', 'POST', '/api/databases', { name: '測試', host: hostname, port: Number(port), database: pathname.slice(1), schema: SCHEMA, ssl: 'disable', username, password })).id
  for (const [name, access] of Object.entries(WHO)) await ok('sow', 'POST', url('members'), { email: `${name}@example.com`, access })
  for (const [name, all] of Object.entries(DATA)) {
    await ok('sow', 'POST', url('tables'), { name, fields: [{ name: '名稱', kind: 'text' }, { name: '狀態', kind: 'select', options: STATES }, { name: '區域', kind: 'select', options: AREAS }, { name: '負責', kind: 'text' }, { name: '時數', kind: 'number' }, { name: '人數', kind: 'number' }, { name: '開始', kind: 'date' }, { name: '完成', kind: 'date' }] })
    await pool.query(`insert into ${SCHEMA}."${name}" ("狀態", "區域", "負責", "時數", "人數", "開始", "完成") select "狀態", "區域", "負責", "時數", "人數", "開始", "完成" from jsonb_to_recordset($1) as x("狀態" text, "區域" text, "負責" text, "時數" numeric, "人數" numeric, "開始" date, "完成" date)`, [JSON.stringify(all)])
  }
  // sam 只看得到北區的工作。
  await ok('sow', 'PUT', url('members', ids.sam!, 'limits', '工作'), { match: 'all', filters: [{ field: '區域', op: 'is', value: '北區' }] })
  key = (await ok('sid', 'POST', url('my-keys'), { name: 'AI', tables: ['工作', '重做'], write: false, create: false, days: 30 })).token
  shared = (await ok('sow', 'POST', url('keys'), { name: '別的系統', tables: ['工作', '重做'] })).token
}, 60_000)
afterAll(async () => { await app.close(); await pool.end() })

const CASES = 400
test(`算得對：${CASES} 題隨機的算法，和另外一筆一筆算的完全相同；算不出來的都有原因`, { timeout: 120_000 }, async () => {
  let wrong = 0, groups = 0, none = 0, unexplained = 0
  const shown: string[] = []
  for (let i = 0; i < CASES; i++) {
    const r = recipe(), scope = scopeFor(r), who: Who = i % 4 === 3 ? 'sam' : pick(['sow', 'sed', 'sid'] as const), data = who === 'sam' ? { ...DATA, 工作: DATA.工作.filter((x) => x.區域 === '北區') } : DATA
    const { result } = await ok<{ result: Result }>(who, 'POST', url('measures', 'preview'), { recipe: r, scope, clock })
    const check = (got: Pick<Result, 'value' | 'why'>, want: Answer, at: string) => {
      if (got.value === null) { none++; if (!got.why) unexplained++ }
      if ((got.value && trim(got.value)) !== want.value || (got.value === null) !== want.why) { wrong++; if (shown.length < 5) shown.push(JSON.stringify({ i, who, at, r, scope, got: [got.value, got.why], want })) }
    }
    check(result, answer(r, scope, data), '全部')
    for (const g of result.groups ?? []) {
      groups++
      check(g, answer(r, scope, data, (x, p) => { const v = scope.by && 'field' in scope.by ? x[scope.by.field as '負責'] : x[p.date as '開始']; return 'every' in scope.by! ? v !== null && v.slice(0, 7) === g.label!.slice(0, 7) : v === g.label }), String(g.label))
    }
  }
  console.info(`算得對 ${CASES + groups - wrong} / ${CASES + groups}（${CASES} 題，分開看的 ${groups} 組）；算不出來 ${none}，沒有說原因 ${unexplained}`)
  expect(shown).toEqual([])
  expect([wrong, unexplained]).toEqual([0, 0])
  expect(none).toBeGreaterThan(5)
})

test('一致：同一個問題，不同的人、網頁、問問看、AI 與其他系統都是同一個數字', { timeout: 120_000 }, async () => {
  let asked = 0
  const names = ['有效時數', '完成率', '重做比例', '平均天數', '投入人時', '參與人數']
  const at = (table: string, total: Piece['total'], more: Partial<Piece> = {}): Piece => ({ table, total, match: 'all', filters: [], date: '開始', ...more }), done = { filters: [{ field: '狀態', op: 'is' as const, value: '完成' }] }
  const recipes: Recipe[] = [
    { first: at('工作', 'sum', { field: '時數', ...done }), then: { op: 'minus', piece: at('重做', 'sum', { field: '時數' }) } }, { first: at('工作', 'count', done), then: { op: 'over', piece: at('工作', 'count') }, percent: true },
    { first: at('重做', 'count'), then: { op: 'over', piece: at('工作', 'count') } }, { first: at('工作', 'avg', { field: '完成', with: { op: 'since', field: '開始' } }) }, { first: at('工作', 'sum', { field: '時數', with: { op: 'times', field: '人數' } }) }, { first: at('工作', 'distinct', { field: '負責' }) },
  ]
  for (const [i, r] of recipes.entries()) {
    const id = (await ok('sed', 'POST', url('measures'), { name: names[i], unit: '', note: '', also: [`${names[i]}別名`], recipe: r })).id
    for (const m of [1, 5, 11, 12]) {
      const day = (k: number) => new Date(Date.UTC(2026, k - 1, 1)).toISOString().slice(0, 10), scope = { from: day(m), until: day(m + 1) }, to = new Date(Date.parse(day(m + 1)) - 86_400_000).toISOString().slice(0, 10)
      const want = answer(r, scope, DATA).value, got: [string, string | null][] = []
      for (const who of ['sow', 'sed', 'sid'] as const) {
        got.push([`${who} 網頁`, (await ok<Result>(who, 'POST', url('measures', id, 'work'), { scope, clock })).value])
        for (const word of [names[i]!, `${names[i]}別名`]) got.push([`${who} 問問看`, (await ok(who, 'POST', url('measures', 'ask'), { text: `2026 年 ${m} 月的${word}是多少？`, clock })).heard.result.value])
      }
      const outside = { name: names[i], from: day(m), to }
      for (const token of [key, shared]) {
        got.push(['HTTP', (await ok(null, 'POST', '/api/v1/measures/work', outside, token)).value])
        const { result } = await ok(null, 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'work_measure', arguments: outside } }, token)
        got.push(['MCP', result.structuredContent.value])
        // 沒有存起來、當場寫的算法也一樣。
        got.push(['當場寫的', (await ok(null, 'POST', '/api/v1/measures/work', { recipe: r, from: day(m), to }, token)).value])
      }
      asked += got.length
      expect(got.map(([door, v]) => [door, v === null ? null : Number(v)]), `${names[i]} ${m} 月`).toEqual(got.map(([door]) => [door, want === null ? null : Number(want)]))
      // 核對草稿也用同一份；寫錯的擋得下來。
      if (want !== null && Number(want) > 0) {
        const claim = (v: string) => ok(null, 'POST', '/api/v1/answers/check', { answer: `答案是 ${v} 沒錯`, numbers: [{ text: v, measure: names[i], from: day(m), to }] }, key), said = `${want}${r.percent ? '%' : ''}`
        expect([(await claim(said)).ok, (await claim(said.replace(/\d/, (d) => String((Number(d) + 1) % 10)))).ok], `${names[i]} ${said}`).toEqual([true, false])
      }
    }
  }
  // 說得出是這個資料庫共用的算法，不會被當成公司的正式數字。當場寫的不是共用的。
  const said = async (body: object) => (await ok(null, 'POST', '/api/v1/measures/work', body, key)).summary
  expect(await said({ name: names[0] })).toContain(`照這個資料庫裡共用的算法，「${names[0]}」`)
  expect(await said({ recipe: recipes[0] })).not.toContain('共用的算法')
  expect((await ok(null, 'GET', '/api/v1/measures', undefined, key)).message).toContain('不是公司的正式數字')
  console.info(`一致 ${asked} / ${asked}`)
})
