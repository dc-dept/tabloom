import { OPS, opNeedsValue, PERIODS, type Answer, type Clock, type Condition, type Field, type Filter, type FilterOp, type Table } from '../shared/types.ts'
import type { Catalog } from './catalog.ts'
import type { Db } from './db.ts'
import { UserError } from './errors.ts'
import { distinctText, listRows, type Viewer } from './rows.ts'

// 用一句話問資料。問題只會被轉成篩選條件，再用提問的人自己的權限查詢，
// 所以答案一定是表格裡真的有的資料，也看不到權限以外的內容。
// 轉換由 AI 模型或內建的規則負責，兩者的結果都是 Understanding。

export interface AiOptions {
  /** 相容 OpenAI 格式的服務，例如 https://ai.example.com/v1。 */
  url: string
  model: string
  key?: string
}

interface Understanding extends Condition {
  table: string | null
  /** 沒有用到的內容；一定要讓提問的人知道。 */
  unsure: string[]
}

export interface AskRequest {
  question: string
  /** 指定要問哪張表。 */
  table?: string
  /** 提問的人調整過的條件；有的話就不再解讀問題。 */
  condition?: Condition
  clock?: Clock
}

const SHOWN = 20

export async function ask(db: Db, cat: Catalog, q: AskRequest, viewer: Viewer, ai: AiOptions | null): Promise<Answer> {
  const question = q.question.normalize('NFKC').trim()
  if (!question) throw new UserError('請輸入想問的問題。')
  const tables = q.table === undefined ? cat.tables : [cat.table(q.table)]
  let by: Answer['by'] = 'rules'
  let found: Understanding | null = null
  if (q.condition) found = { table: cat.table(q.table ?? '').name, ...q.condition, unsure: [] }
  else if (ai && tables.length) {
    try {
      found = await askModel(ai, question, tables, q.clock)
      by = 'ai'
    } catch (e) {
      // 不記錄問題的內容，裡面可能有客戶名稱。
      console.error(`AI 服務沒有回應可用的內容：${(e as Error).message}`)
      by = 'fallback'
    }
  }
  found ??= await readQuestion(db, cat, tables, question)
  const { table: name, match, filters, unsure } = found
  const table = cat.tables.find((t) => t.name === name)
  // 沒有任何條件，又有沒看懂的內容時，不能把整張表當成答案。
  if (!table || (!filters.length && unsure.length)) return { table: table?.name ?? null, match, filters: [], unsure, by, rows: [], total: 0, near: [], maybe: table ? suggest(table, found) : [] }

  const base = { match, sorts: [], search: '', offset: 0 }
  const { rows, total } = await listRows(db, cat, table, { ...base, filters, limit: SHOWN }, viewer)
  const near: Answer['near'] = []
  if (!total && match === 'all' && filters.length > 1) {
    for (const [i] of filters.entries()) {
      const { total: count } = await listRows(db, cat, table, { ...base, filters: filters.toSpliced(i, 1), limit: 1 }, viewer)
      if (count) near.push({ without: i, count })
    }
  }
  return { table: table.name, match, filters, unsure, by, rows, total, near, maybe: suggest(table, found) }
}

// ---- 內建的規則：比對表格裡有的欄位、選項與內容，不需要模型 ----

const escape = (s: string) => s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')

/** X.2、x2、X-2 都算同一個；英文數字前後不能還有字，免得 Y.2 對到 Y.25。 */
function pattern(raw: string) {
  const text = raw.normalize('NFKC').trim()
  const body = [...text.replace(/[\s.\-_/]+/g, '')].map(escape).join('[\\s.\\-_/]*')
  if (!body) return null
  return new RegExp(`${/^[a-z0-9]/i.test(text) ? '(?<![a-z0-9]|\\d\\.)' : ''}${body}${/[a-z0-9]$/i.test(text) ? '(?![a-z0-9]|\\.\\d)' : ''}`, 'gi')
}

const USED = '\u0000'

/** 問題裡還沒用到的內容；用過的換成記號，位置才不會跑掉。 */
class Text {
  rest: string
  readonly all: string
  /** 「有沒有」只是在問，不是「沒有」。 */
  constructor(question: string) { this.all = this.rest = question.replace(/有沒有|有無|是不是|能不能|可不可以|要不要|會不會/g, (w) => ' '.repeat(w.length)) }
  /** 找出 words 出現的位置，並標成用過。 */
  take(words: string) {
    const re = pattern(words)
    const hits = re ? [...this.rest.matchAll(re)].map((m) => ({ from: m.index, to: m.index + m[0].length })) : []
    for (const h of hits) this.use(h.from, h.to)
    return hits
  }
  use(from: number, to: number) { this.rest = this.rest.slice(0, from) + USED.repeat(to - from) + this.rest.slice(to) }
}

const NO = '不需要|不要求|不支援|不包含|不要|不用|不必|不是|不含|不能|不可以?|無需|除了|沒有|沒|非|免|無|不'
const NOT_BEFORE = new RegExp(`(${NO})(?:有|做|支援)?\\s*(?:[a-z0-9.]+\\s*[和跟與及、/]\\s*)*$`, 'i')
// 後面還接著別的字時，否定的是那個字：「X.2 不需要觸控」不是不要 X.2，「X.2 不要」才是。
const NOT_AFTER = /^(?:[^,，。;；]{0,12}?都|\s*)(不需要|不要|不用|不必|沒有)(?=[的了喔啊嗎呢吧\s]*(?:有哪|哪|[,，。;；?？!！]|$)|的)|^\s*(以外|之外|除外)/
/** 前後有沒有否定的字；有的話標成用過，但不影響後面的字判斷。 */
function negated(t: Text, { from, to }: { from: number; to: number }) {
  const b = NOT_BEFORE.exec(t.all.slice(0, from))
  if (b) t.use(b.index, b.index + b[1]!.length)
  const a = NOT_AFTER.exec(t.all.slice(to))
  // 「除了 X.2 以外」前後是同一個否定。
  if (a && (!b || a[2])) t.use(to + a[0].length - (a[1] ?? a[2])!.length, to + a[0].length)
  return !!(a || b)
}

/** 「容量（TB）」分成名稱與單位。 */
function nameParts(raw: string) {
  const name = raw.normalize('NFKC').trim()
  const m = /^(.*?)\s*\(([^()]+)\)$/.exec(name) ?? /^(.*[^\x00-\x7f])\s*([a-z%/"]+)$/i.exec(name)
  const base = m?.[1] ? m[1] : name
  return { name, base, unit: m?.[2]?.trim() ?? '' }
}
const checkName = (raw: string) => {
  const { base } = nameParts(raw)
  const core = base.replace(/^(?:是否|可否|能否|有無|有沒有)?(?:需要|支援|可以|具備|通過|需|可|有|已)?/, '')
  return core.length > 1 ? core : base
}

const SIZES: Record<string, number> = { mb: 1, m: 1, gb: 1e3, g: 1e3, tb: 1e6, t: 1e6, pb: 1e9 }

/** 數字前後的「至少」「以上」這類字。 */
function compare(before: string, after: string): { op: FilterOp; back: number; ahead: number } {
  const b = /(至少|起碼|不低於|不少於|不小於|大於等於|大於或等於|>=|≥)\s*$|(大於|超過|高於|多於|>)\s*$|(最多|至多|不超過|不高於|不大於|小於等於|小於或等於|<=|≤)\s*$|(小於|低於|少於|不到|<)\s*$/.exec(before)
  if (b) return { op: b[1] ? 'gte' : b[2] ? 'gt' : b[3] ? 'lte' : 'lt', back: b[0].length, ahead: 0 }
  const a = /^\s*(?:(以上|起|或更[大多高]|\+)|(以下|以內|之內|內|或更[小少低]))/.exec(after)
  if (a) return { op: a[1] ? 'gte' : 'lte', back: 0, ahead: a[0].length }
  return { op: 'is', back: 0, ahead: 0 }
}

const NUMBER = String.raw`\d+(?:,\d{3})*(?:\.\d+)?`

function numbers(t: Text, fields: Field[], mentioned: ReadonlySet<string>): Filter[] {
  const found: { field: string; op: FilterOp; value: string; from: number; to: number }[] = []
  const numeric = fields.filter((f) => f.kind === 'number' && !f.primaryKey).map((f) => ({ f, ...nameParts(f.name) }))
  // 好幾個欄位的單位相同時（例如讀取與寫入），有提到名稱的優先。
  const candidates = numeric.toSorted((a, b) => Number(mentioned.has(b.f.name)) - Number(mentioned.has(a.f.name)))
  for (const m of t.rest.matchAll(new RegExp(`(?<![a-z0-9.])${NUMBER}`, 'gi'))) {
    const at = m.index
    const end = at + m[0].length
    const after = t.all.slice(end)
    const word = /^\s*([a-z]+)/i.exec(after)
    const given = word?.[1]!.toLowerCase()
    for (const { f, base, unit } of candidates) {
      const u = unit.toLowerCase()
      let scale: number | null = null
      let taken = 0
      const own = u ? new RegExp(`^\\s*${escape(u)}(?![a-z0-9])`, 'i').exec(after) : null
      if (own) { scale = 1; taken = own[0].length } else if (given && SIZES[given] && SIZES[u]) { scale = SIZES[given] / SIZES[u]; taken = word![0].length }
      // 「價格 500 以下」：名稱或單位寫在數字前面。
      const lead = [base, unit].filter(Boolean).map((w) => pattern(w)!.source).join('|')
      const named = new RegExp(`(?:${lead})\\s*(?:要|需要|是|為|在|:|=)?\\s*(?:至少|起碼|不低於|不少於|大於|超過|高於|最多|不超過|小於|低於|少於|不到|[<>]=?|[≥≤])?\\s*$`, 'i').test(t.all.slice(0, at))
      // 單位不同就不是在說這個欄位。
      if (scale === null && named && !given) scale = 1
      if (scale === null) continue
      if (own && !named && numeric.some((x) => x.f !== f && x.unit.toLowerCase() === u) && !mentioned.has(f.name)) break
      const { op, back, ahead } = compare(t.all.slice(0, at), t.all.slice(end + taken))
      const value = String(Number((Number(m[0].replaceAll(',', '')) * scale).toPrecision(12)))
      const to = end + taken + ahead
      found.push({ field: f.name, op, value, from: at - back, to })
      break
    }
  }
  // 「1 到 4 TB」：前面的數字借用後面的單位。
  for (const last of found.filter((x) => x.op === 'is')) {
    const m = new RegExp(`(${NUMBER})\\s*(?:[a-z]+)?\\s*(?:到|至|~|-)\\s*$`, 'i').exec(t.all.slice(0, last.from))
    if (!m) continue
    const first = found.find((x) => x !== last && x.from === m.index)
    if (first) { first.op = 'gte'; first.to = last.from } else found.push({ field: last.field, op: 'gte', value: String(Number(m[1]!.replaceAll(',', ''))), from: m.index, to: last.from })
    last.op = 'lte'
  }
  for (const x of found) t.use(x.from, x.to)
  found.sort((a, b) => a.from - b.from)
  return found.map(({ field, op, value }) => ({ field, op, value }))
}

/** 問句裡常見、拿掉也不影響意思的字。會改變條件的字不能放進來。 */
const FILLER = /請問一下|請問|幫我|我想要|我想|想要|想找|想問|需要|客戶要|客戶|有沒有|有哪些|有哪幾|哪一[個款種筆張位]|哪[個款種筆些裡]|哪幾[個款種筆位]|多少|什麼|列出來?|查一下|找一下|看一下|推薦|符合|適合(?:當作?|用在|用來)?|條件|可以|應該|現在|目前|謝謝|還有|而且|並且|同時|以及|就好|即可|分別|全部|所有|資料|型號|產品|[可我你他要找查看問有是的嗎呢吧了喔啊請給用做在和跟與及也都誰幾這那,，。?？!！、:：;；"'“”「」()\s]|\.(?![a-z0-9])/gi

async function readTable(db: Db, cat: Catalog, table: Table, question: string): Promise<{ filters: Filter[]; unsure: string[]; score: number }> {
  const t = new Text(question)
  const filters: Filter[] = []
  let score = 0
  const { fields } = table
  const mentioned = new Set(fields.filter((f) => !f.primaryKey && [f.name, nameParts(f.name).base].some((n) => pattern(n)?.test(question))).map((f) => f.name))

  // 長的選項先比，「Y.2 22110」才不會只對到「Y.2」。
  const options = fields.flatMap((f) => (f.kind === 'select' || f.kind === 'multi' || f.kind === 'person' ? f.options! : []).map((o) => ({ f, o, text: f.kind === 'person' ? o.split('@')[0]! : o })))
    .filter(({ text }) => text.length > 1).toSorted((a, b) => b.text.length - a.text.length)
  const picked: { at: number; filter: Filter }[] = []
  for (const { f, o, text } of options) {
    const [hit] = t.take(text)
    if (!hit) continue
    const no = negated(t, hit)
    picked.push({ at: hit.from, filter: { field: f.name, op: f.kind === 'multi' ? (no ? 'notContains' : 'contains') : no ? 'isNot' : 'is', value: o } })
    score += 3
  }
  filters.push(...picked.sort((a, b) => a.at - b.at).map((p) => p.filter))
  const mine = fields.find((f) => f.kind === 'person' && new RegExp(`我(?:${escape(nameParts(f.name).base.replace(/[人者]$/, ''))}|的)`).test(question))
  if (mine) { filters.push({ field: mine.name, op: 'isMe' }); score += 1 }

  for (const f of fields.filter((x) => x.kind === 'checkbox')) {
    const [hit] = t.take(checkName(f.name))
    if (!hit) continue
    const no = negated(t, hit)
    filters.push({ field: f.name, op: no ? 'isFalse' : 'isTrue' })
    score += 3
  }

  const amounts = numbers(t, fields, mentioned)
  filters.push(...amounts)
  score += amounts.length * 3

  // 問題裡直接寫出來的內容，例如姓名或公司名稱。
  const textual = fields.filter((f) => ['text', 'link', 'links'].includes(f.kind))
  if (textual.length) {
    const plain = plainFor(question)
    const inside = (v: string) => `strpos(${plain('$1')}, nullif(${plain(v)}, '')) > 0`
    // 一格裡用頓號列出好幾項時（從 Excel 匯入的常是這樣），每一項分開比；listed 表示有些格子不只這一項。
    const { rows } = await db.query<{ i: number; v: string; listed: boolean }>(textual.map((f, i) =>
      `(select ${i} as i, v, bool_or(v <> cell) as listed
          from (${distinctText(cat, table, f, (cell) => `(${inside(cell)} or ${cell} ~ '[、,，;；]')`)}) x(cell), unnest(case when cell ~ '[、,，;；]' then array[cell] || regexp_split_to_array(cell, '\\s*[、,，;；]\\s*') else array[cell] end) v
         where length(v) between 2 and 200 and ${inside('v')} group by v order by length(v) desc limit 20)`).join(' union all '), [question])
    const named: { at: number; filter: Filter }[] = []
    for (const { i, v, listed } of rows.toSorted((a, b) => b.v.length - a.v.length || a.i - b.i)) {
      const [hit] = t.take(v.normalize('NFKC'))
      if (!hit) continue
      const f = textual[i]!
      const no = negated(t, hit)
      const exact = f.kind === 'text' && !listed
      named.push({ at: hit.from, filter: { field: f.name, op: exact ? (no ? 'isNot' : 'is') : no ? 'notContains' : 'contains', value: v } })
      // 這張表自己的一筆，比連到它的更像是在問的。
      score += f.name === table.labelField ? 4 : 3
    }
    filters.push(...named.sort((a, b) => a.at - b.at).map((n) => n.filter))
  }

  score += mentioned.size
  for (const n of [table.name, table.name.replace(/(?:一覽表|清單|名冊|紀錄|表)$/, '')]) if (n.length > 1 && t.take(n).length) { score += 2; break }
  for (const f of fields) if (mentioned.has(f.name)) for (const n of [f.name, nameParts(f.name).base]) t.take(n)

  // 剩下的字，看看有沒有哪個欄位包含它，例如只寫了公司的簡稱。
  const unsure: string[] = []
  const searchable = fields.filter((f) => ['text', 'longtext', 'link', 'links', 'select', 'multi'].includes(f.kind))
  const names = [table.name, ...fields.filter((f) => !f.primaryKey).map((f) => f.name)]
  for (const part of leftovers(t.rest)) {
    const words = part.replace(FILLER, USED).split(USED).filter(Boolean)
    const missed: string[] = []
    for (const word of words) {
      // 只說了表格或欄位名稱的一部分，例如「負責」。
      if (word.length > 1 && names.some((n) => n.includes(word))) { score += 1; continue }
      const hit = searchable.length && unsure.length < 5 ? await containing(db, cat, table, searchable, word) : null
      // 單選與複選只能用完整的選項，這裡不猜是哪一個。
      if (hit && hit.field.kind !== 'select' && hit.field.kind !== 'multi') { filters.push({ field: hit.field.name, op: 'contains', value: hit.text }); score += 2 } else missed.push(word)
    }
    // 整段都沒用到時照原文說，比拆開的字容易懂。
    unsure.push(...(missed.length && missed.length === words.length ? [part] : missed))
  }
  return { filters, unsure, score }
}

/** 不管大小寫與標點；找到的候選要再用 pattern 確認前後沒有連著別的字。 */
const plainFor = (asked: string) => {
  // 問題裡只有英文字母分大小寫時，用 C 的規則轉小寫，資料多時快很多。
  const c = [...asked].every((x) => x.toLowerCase() === x.toUpperCase() || /[a-z]/i.test(x)) ? ' collate "C"' : ''
  return (v: string) => `translate(lower((${v})${c}), E' .-_/\\t\\n\\r\\f\\v\\u00a0\\u3000', '')`
}

/** 哪個欄位的內容包含這段字；text 是表格裡的寫法。 */
async function containing(db: Db, cat: Catalog, table: Table, fields: Field[], word: string) {
  const re = pattern(word)
  if (!re) return null
  const plain = plainFor(word)
  const { rows } = await db.query<{ i: number; v: string }>(fields.map((f, i) =>
    `(select ${i} as i, v from (${distinctText(cat, table, f, (v) => `strpos(${plain(v)}, ${plain('$1')}) > 0`)}) x limit 50)`).join(' union all '), [word])
  for (const { i, v } of rows.sort((a, b) => a.i - b.i)) {
    const [text] = v.match(re) ?? []
    if (text) return { field: fields[i]!, text }
  }
  return null
}

/** 還沒用到的每一段話。拿掉前後的虛字，中間的留著，讀起來才像提問的人說的。 */
function leftovers(rest: string) {
  const parts = rest.split(/[\u0000,，。?？!！、;；"'“”「」()]|\.(?![a-z0-9])/i)
  return [...new Set(parts.map((part) => {
    const kept = part.replace(FILLER, (w) => USED.repeat(w.length))
    const from = kept.search(/[^\u0000]/)
    return from < 0 ? '' : part.slice(from, kept.replace(/\u0000+$/, '').length)
  }).filter((w) => w && !/^[個款種支筆位台張為]$/.test(w)))]
}

/** 沒看懂的話和某個勾選欄位有相同的字時，可能是換了說法，例如「掛在牆上」與「可壁掛」。只拿來問，不自己當成條件。 */
const suggest = (table: Table, { filters, unsure }: Understanding) => table.fields.flatMap((f) => {
  if (f.kind !== 'checkbox' || filters.some((x) => x.field === f.name)) return []
  const word = unsure.find((w) => [...checkName(f.name)].some((c) => /[\u4e00-\u9fff]/.test(c) && w.includes(c)))
  return word === undefined ? [] : [{ word, field: f.name }]
}).slice(0, 3)

/** 「X.2 或 Y.2」：同一個欄位指定了好幾個值，不可能全部符合，所以改成其中一個就好。數字不能這樣合併，先用第一個並說出來。 */
function settle(table: Table, filters: Filter[], unsure: string[]): Understanding {
  const kept: Filter[] = []
  const missed: string[] = []
  let merged = false
  for (const f of filters) {
    const same = f.op === 'is' ? kept.findIndex((k) => k.field === f.field && (k.op === 'is' || k.op === 'oneOf')) : -1
    if (same < 0) kept.push(f)
    else if (OPS[table.fields.find((x) => x.name === f.field)!.kind].includes('oneOf')) { kept[same] = { field: f.field, op: 'oneOf', value: `${kept[same]!.value}、${f.value}` }; merged = true } else missed.push(f.value!)
  }
  return { table: table.name, match: 'all', filters: kept, unsure: [...unsure.filter((w) => !(merged && /^[或、]$/.test(w))), ...missed] }
}

async function readQuestion(db: Db, cat: Catalog, tables: Table[], question: string): Promise<Understanding> {
  let best: { table: Table; filters: Filter[]; unsure: string[]; score: number } | null = null
  for (const table of tables) {
    const found = await readTable(db, cat, table, question)
    // 看懂得一樣多時，剩下沒看懂的比較少的那張比較對。
    if (!best || found.score > best.score || (found.score === best.score && found.unsure.length < best.unsure.length)) best = { table, ...found }
  }
  if (!best || (!best.score && tables.length > 1)) return { table: null, match: 'all', filters: [], unsure: leftovers(question) }
  return settle(best.table, best.filters, best.unsure)
}

// ---- AI 模型：只送出問題，以及表格、欄位與選項的名稱，不送出任何一筆資料 ----

const PROMPT = `你把使用者的問題轉成查詢條件，只回覆一個 JSON 物件，不要有其他文字：
{"table": 表格名稱或 null, "match": "all" 或 "any", "filters": [{"field": 欄位名稱, "op": 條件, "value": 文字}], "unsure": [問題裡沒有轉成條件的要求]}
規則：
- table、field 與 op 只能用下面列出的。單選與複選的 value 只能用列出的選項；數字換算成欄位名稱上的單位；日期寫成 YYYY-MM-DD。
- 不需要 value 的條件：isTrue、isFalse、empty、notEmpty、past（日期在今天以前）、isMe（是提問的人自己）。within 的 value 是天數，during 的 value 只能是${PERIODS.join('、')}，oneOf 的 value 用頓號隔開。
- 問題裡的要求找不到對應的欄位時，原文放進 unsure，不要猜，也不要忽略。
- 不要回答問題本身。沒有適合的表格時 table 是 null。`

async function askModel(ai: AiOptions, question: string, tables: Table[], clock?: Clock): Promise<Understanding> {
  const schema = tables.map((t) => ({ table: t.name, fields: t.fields.filter((f) => !f.primaryKey).map((f) => ({
    name: f.name, kind: f.kind, ops: opsFor(f), ...(f.options && f.kind !== 'person' && { options: f.options }) })) }))
  const res = await fetch(`${ai.url.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST', signal: AbortSignal.timeout(20_000), redirect: 'error',
    headers: { 'content-type': 'application/json', ...(ai.key && { authorization: `Bearer ${ai.key}` }) },
    body: JSON.stringify({ model: ai.model, temperature: 0, messages: [
      { role: 'system', content: `${PROMPT}\n今天是 ${clock?.today ?? new Date().toISOString().slice(0, 10)}。\n表格：\n${JSON.stringify(schema)}` },
      { role: 'user', content: question }] }),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const content: unknown = ((await res.json()) as { choices?: { message?: { content?: unknown } }[] }).choices?.[0]?.message?.content
  const json = typeof content === 'string' ? /\{[\s\S]*\}/.exec(content)?.[0] : undefined
  if (!json) throw new Error('回覆裡沒有 JSON')
  return checkModel(JSON.parse(json), tables)
}

/** 同事的 Email 不送給模型，所以模型只能問是不是自己、有沒有填。 */
const opsFor = (f: Field) => (f.kind === 'person' ? OPS.person.filter((op) => !opNeedsValue(op)) : OPS[f.kind])

/** 模型可能編出不存在的欄位或選項；不能用的條件一律放進 unsure 讓人看到。 */
function checkModel(raw: { table?: unknown; match?: unknown; filters?: unknown; unsure?: unknown }, tables: Table[]): Understanding {
  const unsure = (Array.isArray(raw.unsure) ? raw.unsure : []).filter((u): u is string => typeof u === 'string' && !!u.trim()).slice(0, 20)
  const table = tables.find((t) => t.name === raw.table)
  if (!table) return { table: null, match: 'all', filters: [], unsure }
  const filters: Filter[] = []
  for (const f of (Array.isArray(raw.filters) ? raw.filters : []) as Record<string, unknown>[]) {
    const field = table.fields.find((x) => x.name === f?.field)
    const op = field && opsFor(field).find((o) => o === f.op)
    const value = typeof f?.value === 'string' || typeof f?.value === 'number' ? String(f.value) : ''
    if (field && op && (!opNeedsValue(op) || fits(field, op, value))) filters.push({ field: field.name, op, ...(opNeedsValue(op) && { value }) })
    else unsure.push([f?.field, value].filter(Boolean).join(' ') || '一項條件')
  }
  return { table: table.name, match: raw.match === 'any' ? 'any' : 'all', filters, unsure }
}

function fits(field: Field, op: FilterOp, value: string) {
  if (!value) return false
  if (op === 'within') return /^\d{1,4}$/.test(value)
  if (op === 'during') return PERIODS.includes(value)
  if (field.kind === 'number') return /^-?\d{1,15}(\.\d{1,10})?$/.test(value)
  if (field.kind === 'date' || field.kind === 'datetime') return /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toJSON()?.startsWith(value) === true
  return field.kind === 'select' || field.kind === 'multi' ? (op === 'oneOf' ? value.split('、') : [value]).every((v) => field.options!.includes(v)) : true
}
