import { readFileSync } from 'node:fs'
import { splitMulti, type Field, type FieldEdit, type KeyPreview, type Row, type Table } from '../../shared/types.ts'
import { UserError } from '../errors.ts'
import { getRows, listRows } from '../row/rows.ts'
import { find, queryInput, queryTable, type Caller, type DataQuery, type Reader, type Tool } from './data.ts'

// 顯示在對話裡的畫面（MCP Apps）：改之前與改之後、可以拖的甘特圖。對方的軟體說畫得出來，才會多給這些；其他的照舊給文字與連結。
// 畫面只能看和提出修改，走的是同一個 update_rows：沒開直接寫入的，按「對」要到 tabloom，因為對話軟體代傳的分不出是不是本人按的；本人開了的，一般的表照樣直接寫入、可以改回去。

export const UI = 'io.modelcontextprotocol/ui'
export const PAGE = { uri: 'ui://tabloom/in-chat', name: 'in-chat', title: 'tabloom', mimeType: 'text/html;profile=mcp-app' }
const html = readFileSync(new URL('inChat.html', import.meta.url), 'utf8')
/** 不連任何網址；什麼都不寫就是最嚴的限制。 */
export const page = () => ({ contents: [{ uri: PAGE.uri, mimeType: PAGE.mimeType, text: html, _meta: { ui: { prefersBorder: true } } }] })
/** 對方的能力裡有沒有說畫得出來。 */
export const draws = (capabilities: unknown) => !!(capabilities as { extensions?: Record<string, { mimeTypes?: string[] }> } | undefined)?.extensions?.[UI]?.mimeTypes?.includes(PAGE.mimeType)
/** 哪些工具的結果有畫面可看。 */
export const DRAWN = ['add_rows', 'update_rows', 'show_timeline']

/** 新增或修改的結果多帶的：改之前與改之後。要畫的時候才去讀。 */
export interface Seen { look?: () => Promise<object> }

const MAX = 30
const shown = (f: Field | undefined, e: FieldEdit, v: FieldEdit['after']) => {
  if (v === null || v === undefined) return ''
  if (f?.kind === 'checkbox') return v === true || v === 'true' ? '是' : '否'
  if (f?.kind === 'link' || e.fresh) return e.labels[String(v)] ?? '看不到的一筆'
  if (f?.kind === 'links') return splitMulti(v).map((x) => e.labels[x] ?? '看不到的一筆').join('、')
  return (f?.kind === 'multi' ? splitMulti(v).join('、') : String(v)).slice(0, 400)
}
/** 改之前與改之後，只有畫面要的。 */
export function changeView(table: Table, others: Table[], { rows, first }: Pick<KeyPreview, 'rows' | 'first'>, action: 'insert' | 'update', state: 'waiting' | 'done', link: string) {
  const list = (t: Table | undefined, all: KeyPreview['rows']) => all.slice(0, MAX).map((r) => ({
    ...(action === 'update' && { name: r.name, ...(r.code && { code: r.code }) }),
    ...((r.doubt || r.check || r.repeat) && { flags: [r.doubt, r.check, r.repeat && '表裡已經有一樣的'].filter(Boolean) }),
    edits: r.edits.map((e) => { const f = t?.fields.find((x) => x.name === e.field); return { field: e.field, ...(action === 'update' && { before: shown(f, e, e.before) }), after: shown(f, e, e.after) } }),
  }))
  return { kind: 'change', table: table.name, action, state, link, total: rows.length, rows: list(table, rows), ...(first?.length && { first: first.map((f) => ({ table: f.table, rows: list(others.find((t) => t.name === f.table), f.rows) })) }) }
}

const BARS = 60
const ENDS = /結束|完成|截止|到期|為止|迄|\bend\b|due|finish/i
const isDay = (f: Field | undefined): f is Field => f?.kind === 'date' || f?.kind === 'datetime'
interface TimelineInput { table: string; start?: string; end?: string; search?: string; match?: 'all' | 'any'; filters?: DataQuery['filters'] }

/** 畫成甘特圖的內容。用哪兩欄、誰屬於誰，照這張表存好的時間軸。 */
async function timelineFor(reader: Reader, q: TimelineInput, can: boolean) {
  const { db, cat } = reader, table = find(cat, q.table), saved = table.views.find((v) => v.kind === 'timeline')
  const pick = (name: string | undefined) => { const f = table.fields.find((x) => x.name === name); return isDay(f) ? f : undefined }
  for (const name of [q.start, q.end]) if (name !== undefined && !pick(name)) throw new UserError(`「${table.name}」的「${name}」不是日期欄位。日期欄位有：${table.fields.filter(isDay).map((f) => `「${f.name}」`).join('、') || '沒有'}。`)
  const start = pick(q.start) ?? pick(saved?.config.by) ?? table.fields.find((f) => isDay(f) && !ENDS.test(f.name) && !f.readonly) ?? table.fields.find(isDay)
  if (!start) throw new UserError(`「${table.name}」沒有日期欄位，畫不成甘特圖。請改用 query_table。`)
  const last = pick(q.end) ?? (pick(saved?.config.timeline?.end) ?? table.fields.find((f) => isDay(f) && f !== start && ENDS.test(f.name))), end = last === start ? undefined : last
  const part = table.fields.find((f) => f.name === saved?.config.timeline?.part && f.kind === 'link' && f.linkTable === table.name && !f.lookup)
  const label = table.fields.find((f) => f.name === table.labelField)
  const found = await queryTable(reader, table.name, { ...(q.filters && { filters: q.filters }), ...(q.match && { match: q.match }), ...(q.search && { search: q.search }), fields: [(label ?? start).name], sorts: [{ field: start.name }], limit: BARS }, true) as { total: number; link: string; rows: { id: string | null }[] }
  const rows = await getRows(db, cat, table, found.rows.flatMap((r) => r.id ?? []))
  const upper = (r: Row) => (part && r.values[part.name] !== null && r.values[part.name] !== undefined ? String(r.values[part.name]) : undefined)
  // 有小項的大項，日期由小項決定，不能自己拖；小項可能不在這一頁，所以另外查。
  const parents = new Set(part ? (await listRows(db, cat, table, { match: 'all', filters: [{ field: part.name, op: 'notEmpty' }], sorts: [], search: '', limit: 1000, offset: 0 }, { email: '' })).rows.flatMap((r) => upper(r) ?? []) : [])
  const day = (r: Row, f: Field | undefined) => { const v = f && r.values[f.name]; return v ? (f.kind === 'datetime' ? new Date(String(v)).toLocaleDateString('sv', { timeZone: process.env.TZ || 'Asia/Taipei' }) : String(v).slice(0, 10)) : null }
  const all = rows.map((r) => {
    const from = day(r, start), to = day(r, end)
    return { id: r.id!, name: String((label && (r.labels[label.name] ?? r.values[label.name])) ?? `#${r.id}`), start: from, end: to && from && to >= from ? to : from, under: upper(r), fixed: parents.has(r.id!) }
  })
  for (const p of all) {
    const kids = p.fixed ? all.filter((k) => k.under === p.id && k.start) : []
    if (kids.length) { p.start = kids.map((k) => k.start!).toSorted()[0]!; p.end = kids.map((k) => k.end!).toSorted().at(-1)! }
  }
  // 小項接在大項下面；大項不在這一頁的，當成自己一件。
  const dated = all.filter((b) => b.start), ids = new Set(dated.map((b) => b.id)), top = dated.filter((b) => !b.under || !ids.has(b.under) || b.under === b.id).map((b) => ({ ...b, under: undefined }))
  const below = (id: string, seen: Set<string>): typeof dated => dated.filter((b) => b.under === id && !seen.has(b.id)).flatMap((b) => { seen.add(b.id); return [b, ...below(b.id, seen)] })
  const seen = new Set(top.map((b) => b.id)), bars = top.toSorted((a, b) => (a.start! < b.start! ? -1 : 1)).flatMap((b) => [b, ...below(b.id, seen)])
  if (!bars.length) throw new UserError(`符合的 ${found.total} 筆都沒有填「${start.name}」，畫不成甘特圖。`)
  const editable = can && table.can.update && start.kind === 'date' && !start.readonly && (!end || (end.kind === 'date' && !end.readonly)), undated = all.length - dated.length
  return { kind: 'timeline', table: table.name, start: start.name, ...(end && { end: end.name }), canEdit: editable, link: saved && !found.link.includes('?') ? `${found.link}/${encodeURIComponent(saved.id)}` : found.link,
    summary: `共 ${found.total} 件${bars.length < found.total ? `，畫出 ${bars.length} 件` : ''}${undated ? `，${undated} 件沒有日期` : ''}${found.total > all.length ? '，其他的到 tabloom 看' : ''}。`,
    note: `他看得到圖，不必再把每一件列一次。${editable ? '他拖了橫條、按「送出修改」才算提出；之後畫面會寫是等他到 tabloom 按「對」，還是已經寫入（他自己開了直接寫入）。' : ''}`,
    rows: bars.map(({ under, fixed, ...b }) => ({ ...b, ...(under && { under }), ...(fixed && { fixed }) })) }
}

const q = queryInput(1), lenient = queryInput(1, true)
const inputOf = ({ properties: { filters, match, search } }: typeof q) => ({ type: 'object', additionalProperties: false, required: ['table'], properties: {
  table: { type: 'string', maxLength: 200, description: '表格名稱，照 list_tables 列出的寫' }, filters, match, search,
  start: { type: 'string', maxLength: 400, description: '開始日是哪一欄；不寫就照這張表存好的時間軸' }, end: { type: 'string', maxLength: 400, description: '結束日是哪一欄；不寫就照這張表存好的時間軸' } } })
export const TIMELINE: Tool = { name: 'show_timeline', title: '畫成甘特圖', description: '把一張表的工作依日期畫成甘特圖，直接顯示在對話裡，他可以拖橫條改日期。他要看進度、排程、時程或甘特圖時使用；只問幾號或幾筆時用 query_table。不會改資料。',
  inputSchema: inputOf(q), accepts: inputOf(lenient), run: (c: Caller, a: TimelineInput) => c.read((r) => timelineFor(r, a, c.can.write)) }
