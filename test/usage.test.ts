import { readdirSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { CLICKS, DOING, SCREENS, TASKS } from '../shared/platform/usage.ts'
import { Usage } from '../server/platform/usage.ts'

const DB = '/api/databases/:db', TABLE = `${DB}/tables/:table`
/** 每一項功能怎樣算做完。加了新的功能就要在這裡寫，不然「做完」會一直是 0。 */
const DOES: Record<string, [string, object?][]> = {
  import: [[`POST ${DB}/import`], [`POST ${TABLE}/import`], [`POST ${TABLE}/paste`, { expect: [] }]],
  books: [[`POST ${DB}/books`]], table: [[`POST ${DB}/tables`]], template: [[`POST ${DB}/templates`]], again: [[`POST ${DB}/again`]], samples: [[`POST ${TABLE}/changes`, { remove: ['1'] }]],
  relocate: [[`POST ${DB}/moves`]],
  field: [[`POST ${TABLE}/fields`], [`POST ${TABLE}/cells`], [`PUT ${TABLE}/formulas`], [`PUT ${TABLE}/rollups`], [`PUT ${TABLE}/fields/:field/lookups`]],
  view: [[`POST ${TABLE}/views`, { kind: 'kanban' }]], remind: [[`POST ${TABLE}/views`, { config: { remind: {} } }], [`PATCH ${DB}/views/:id`]],
  teams: [[`PUT ${DB}/views/:id/teams`], [`DELETE ${DB}/views/:id/teams`]], delivery: [[`PUT ${DB}/deliveries/:what`], [`DELETE ${DB}/deliveries/:what`]],
  watch: [[`PUT ${DB}/watches`], [`DELETE ${DB}/watches/:id`]], check: [[`PUT ${TABLE}/check`]], sign: [[`PUT ${TABLE}/sign`], [`DELETE ${TABLE}/sign`]],
  stage: [[`PUT ${TABLE}/stage`], [`POST ${TABLE}/stage/wait`]], gate: [[`PUT ${TABLE}/gate`]], 'ask-people': [[`PUT ${TABLE}/ask`], [`DELETE ${TABLE}/ask`]],
  answer: [[`POST ${TABLE}/ask/answers`]], report: [[`POST ${TABLE}/reports`]], comment: [[`POST ${TABLE}/rows/:id/comments`]],
  rule: [[`POST ${TABLE}/rules`], [`PUT ${TABLE}/rules/:rule`]], automate: [[`POST ${TABLE}/automations`], [`PUT ${DB}/automations/:id`]], made: [[`POST ${TABLE}/projections`]],
  invite: [[`POST ${DB}/members`], [`POST ${DB}/groups`]], ask: [[`POST ${DB}/ask`]],
}

/** 做了這些事以後，會寫進資料庫的次數。 */
async function counted(run: (did: (request: string, body?: object, doing?: string, more?: { status?: number; now?: number; user?: string }) => string | null, usage: Usage) => void) {
  const seen: Record<string, number> = {}
  const usage = new Usage({ query: async (_: string, [, events, n]: [string[], string[], number[]]) => { events.forEach((e, i) => { seen[e] = (seen[e] ?? 0) + n[i]! }) } } as never)
  run((request, body, doing, { status = 200, now, user = '1' } = {}) => { const [method, route] = request.split(' '); return usage.finished(user, method!, route, body, status, doing, now) }, usage)
  await usage.flush()
  return seen
}

test('每一項功能都算得到做完', async () => {
  expect(Object.keys(DOES).sort()).toEqual(Object.keys(TASKS).sort())
  for (const [task, ways] of Object.entries(DOES)) for (const [request, body] of ways) {
    expect(await counted((did) => { did(request, body, `${task}.a1`) }), `${task}：${request}`).toEqual({ [`done.${task}`]: 1 })
  }
})

test('這些請求真的存在', () => {
  const app = readFileSync(new URL('../server/app.ts', import.meta.url), 'utf8')
  const paths = new Set([...app.matchAll(/app\.(post|put|patch|delete)\b[^\n]*?\('(\/api\/[^']+)'|app\.(post|put|patch|delete)<[^\n]*\n\s+'(\/api\/[^']+)'/g)].map((m) => `${(m[1] ?? m[3])!.toUpperCase()} ${m[2] ?? m[4]}`))
  expect(Object.values(DOES).flat().map(([request]) => request).filter((r) => !paths.has(r))).toEqual([])
})

test('畫面上會統計打開的，都列在清單裡', () => {
  const dir = new URL('../web/src/', import.meta.url), found = new Set<string>()
  for (const file of readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f))) {
    const text = readFileSync(new URL(file, dir), 'utf8')
    for (const [tag] of text.matchAll(/<Dialog\b[^\n]*/g)) for (const [, plain, picked] of tag.matchAll(/ use=(?:"([\w-]+)"|\{[^}]*?'([\w-]+)'[^}]*\})/g)) found.add((plain ?? picked)!)
    for (const [, name] of text.matchAll(/\b(?:begin|useDoing)\('([\w-]+)'/g)) found.add(name!)
  }
  expect(found.size).toBeGreaterThan(15)
  expect([...found].filter((t) => !(t in TASKS))).toEqual([])
  // 不必打開、直接就能做的。
  expect(Object.keys(TASKS).filter((t) => !found.has(t))).toEqual(['comment'])
})

test('做完不會比打開多', async () => {
  // 打開一次問了三個問題，再打開一次問了一個。
  expect(await counted((did, usage) => {
    usage.report('1', [{ event: 'open.ask', n: 2, seconds: 0 }])
    for (const visit of ['a', 'a', 'a', 'b']) did(`POST ${DB}/ask`, {}, `ask.${visit}`)
  })).toEqual({ 'open.ask': 2, 'done.ask': 2 })
  // 沒有打開視窗就做的，打開也算一次。
  expect(await counted((did) => { did(`POST ${TABLE}/rows/:id/comments`); did(`POST ${TABLE}/rows/:id/comments`) })).toEqual({ 'open.comment': 2, 'done.comment': 2 })
  // 建立看板時順手加的欄位不算另外一件。
  expect(await counted((did) => { expect(did(`POST ${TABLE}/fields`, {}, 'view.a')).toBe('field'); did(`POST ${TABLE}/views`, { kind: 'kanban' }, 'view.a') })).toEqual({ 'done.view': 1 })
  // 錯了再試，錯誤都算，做完算一次；亂寫的標示當作沒有。
  expect(await counted((did) => { did(`POST ${DB}/ask`, {}, 'ask.a', { status: 400 }); did(`POST ${DB}/ask`, {}, 'ask.a') })).toEqual({ 'fail.ask': 1, 'done.ask': 1 })
  expect(await counted((did) => { did(`POST ${DB}/ask`, {}, '誰.x,ask.,constructor.a') })).toEqual({ 'open.ask': 1, 'done.ask': 1 })
  // 清掉範例不算更新資料，平常刪除才算。
  expect(await counted((did) => { did(`POST ${TABLE}/changes`, { remove: ['1'] }) })).toEqual({ 'done.change': 1 })
})

test('首頁與找所有表格的搜尋也算；邊打字邊找只算一次', async () => {
  expect(await counted((did) => {
    did(`POST ${DB}/find`, { text: '王' }, '', { now: 100_000 })
    did(`POST ${DB}/find`, { text: '王小' }, '', { now: 101_000 })
    did(`POST ${DB}/find`, { text: '王小', near: true }, '', { now: 150_000 })
    did(`POST ${DB}/find`, { text: ' ' }, '', { now: 150_000 })
    did(`POST ${TABLE}/query`, { search: '李' }, '', { now: 200_000 })
    did(`POST ${TABLE}/query`, { search: '李', offset: 100 }, '', { now: 250_000 })
    did(`POST ${TABLE}/across`, { search: '張' }, '', { now: 300_000, user: '2' })
  })).toEqual({ 'done.search': 3 })
})

test('代號不重複，標示的名稱是小寫', () => {
  expect(DOING).toBe(DOING.toLowerCase())
  for (const k of [...Object.keys(SCREENS), ...Object.keys(TASKS), ...Object.keys(CLICKS)]) expect(k).toMatch(/^[a-z-]{1,20}$/)
})
