import { OPS, opNeedsValue, PERIODS, type Answer, type AskFilter, type AskPlan, type Clock, type Field, type FilterOp, type Table } from '../shared/types.ts'
import type { Catalog } from './catalog.ts'
import { checkName, emptyPlan, readQuestion, type Understanding } from './askRules.ts'
import { runPlan } from './askRun.ts'
import type { Db } from './db.ts'
import { UserError } from './errors.ts'
import type { Viewer } from './rows.ts'

// 用一句話問資料。問題只會被轉成查詢條件（AskPlan），再用提問的人自己的權限查詢，
// 所以答案一定是表格裡真的有的資料，也看不到權限以外的內容。
// 轉換由 AI 模型或內建的規則（askRules.ts）負責，兩者的結果相同，都由 askRun.ts 執行。

export interface AiOptions {
  /** 相容 OpenAI 格式的服務，例如 https://ai.example.com/v1。 */
  url: string
  model: string
  key?: string
}

export interface AskRequest {
  question: string
  /** 指定要問哪張表。 */
  table?: string
  /** 提問的人調整過的查詢；有的話就不再解讀問題。 */
  plan?: AskPlan
  /** 一次列出幾筆。 */
  limit?: number
  clock?: Clock
}

const SHOWN = 20

export async function ask(db: Db, cat: Catalog, q: AskRequest, viewer: Viewer, ai: AiOptions | null): Promise<Answer> {
  const question = q.question.normalize('NFKC').trim()
  if (!question) throw new UserError('請輸入想問的問題。')
  const tables = q.table === undefined ? cat.tables : [cat.table(q.table)]
  let by: Answer['by'] = 'rules'
  let found: Understanding | null = null
  if (q.plan) found = { ...q.plan, table: cat.table(q.table ?? '').name, unsure: [] }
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
  found ??= await readQuestion(db, cat, tables, question, q.clock)
  const { table: name, unsure, aside = [], which, ...plan } = found
  if (which) return { ...emptyPlan(), table: null, unsure, aside, which, by, rows: [], total: 0, value: null, groups: null, sides: null, near: [], maybe: [] }
  const table = cat.tables.find((t) => t.name === name)
  const maybe = table ? suggest(table, found) : []
  // 沒有任何條件，又有沒看懂的內容時，不能把整張表當成答案。
  if (!table || (!plan.filters.length && !plan.versus && unsure.length)) {
    return { ...emptyPlan(), table: table?.name ?? null, unsure, aside, by, rows: [], total: 0, value: null, groups: null, sides: null, near: [], maybe }
  }
  const run = (p: AskPlan) => runPlan(db, cat, table, p, Math.min(q.limit ?? SHOWN, 500), viewer)
  let result = await run(plan)
  // 「幾天沒確認」只有一筆時才算得出一個數字，不然就列出是哪幾筆。
  if (plan.calc?.days && result.total !== 1) { plan.calc = null; result = await run(plan) }
  // 只有一筆又沒有要求合計時，直接列出那一筆就好。
  if (!q.plan && result.total === 1 && result.value !== null && plan.calc?.op === 'sum' && !plan.calc.times && !plan.calc.copies && !/合計|總|加|共/.test(question)) { plan.calc = null; result = await run(plan) }
  return { ...plan, table: table.name, unsure, aside, by, maybe, ...result }
}

/** 沒看懂的話和某個勾選欄位有相同的字時，可能是換了說法，例如「掛在牆上」與「可壁掛」。只拿來問，不自己當成條件。 */
const suggest = (table: Table, { filters, unsure }: Understanding) => table.fields.flatMap((f) => {
  if (f.kind !== 'checkbox' || filters.some((x) => x.field === f.name)) return []
  const word = unsure.find((w) => [...checkName(f.name)].some((c) => /[\u4e00-\u9fff]/.test(c) && w.includes(c)))
  return word === undefined ? [] : [{ word, field: f.name }]
}).slice(0, 3)

// ---- AI 模型：只送出問題，以及表格、欄位與選項的名稱，不送出任何一筆資料 ----

const PROMPT = `你把使用者的問題轉成查詢條件，只回覆一個 JSON 物件，不要有其他文字：
{"table": 表格名稱或 null, "match": "all" 或 "any", "filters": [{"field": 欄位名稱, "op": 條件, "value": 文字, "link": 連結欄位}], "sort": {"field": 欄位, "desc": true 或 false, "take": 幾筆} 或 null, "calc": {"op": "count"|"sum"|"avg"|"min"|"max", "field": 數字欄位, "by": {"field": 欄位, "link": 連結欄位, "every": "day"|"week"|"month"|"year"}, "top": {"desc": true 或 false, "n": 幾組}} 或 null, "compare": {"sides": [{"label": 名稱, "filters": [...]}], "desc": true 或 false} 或 null, "unsure": [問題裡沒有轉成條件的要求]}
規則：
- table、field 與 op 只能用下面列出的。單選與複選的 value 只能用列出的選項；數字換算成欄位名稱上的單位；日期寫成 YYYY-MM-DD。
- 不需要 value 的條件：isTrue、isFalse、empty、notEmpty、past（日期在今天以前）、isMe（是提問的人自己）。within 的 value 是天數，during 的 value 只能是${PERIODS.join('、')}，oneOf 的 value 用頓號隔開。
- 條件是連結對象的欄位時（例如訂單的客戶在哪一區），link 寫連結欄位的名稱，field 寫對方表格的欄位；其他時候不要寫 link。
- 問哪幾筆時 calc 是 null。問最大、最新的幾筆用 sort。問幾筆、總共、平均用 calc；每一種各多少加上 by；哪一種最多再加上 top。拿兩邊互相比較用 compare，兩邊各自的條件寫在 sides，要比的數字寫在 calc。
- 問題裡的要求找不到對應的欄位時，原文放進 unsure，不要猜，也不要忽略。
- 不要回答問題本身。沒有適合的表格時 table 是 null。`

async function askModel(ai: AiOptions, question: string, tables: Table[], clock?: Clock): Promise<Understanding> {
  const schema = tables.map((t) => ({ table: t.name, fields: t.fields.filter((f) => !f.primaryKey).map((f) => ({
    name: f.name, kind: f.kind, ops: opsFor(f), ...(f.options && f.kind !== 'person' && { options: f.options }), ...(f.kind === 'link' && { linksTo: f.linkTable }) })) }))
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

type Raw = Record<string, unknown>
const list = (v: unknown) => (Array.isArray(v) ? v : []) as Raw[]
/** 模型可能編出不存在的欄位或選項；不能用的條件一律放進 unsure 讓人看到。 */
function checkModel(raw: Raw, tables: Table[]): Understanding {
  const unsure = list(raw.unsure).filter((u): u is Raw & string => typeof u === 'string' && !!(u as string).trim()).slice(0, 20) as string[]
  const plan = emptyPlan()
  const table = tables.find((t) => t.name === raw.table)
  if (!table) return { ...plan, table: null, unsure }
  const ownerOf = (link: unknown) => (typeof link === 'string' && link ? tables.find((t) => t.name === table.fields.find((x) => x.name === link && x.kind === 'link')?.linkTable) : table)
  const readFilters = (v: unknown): AskFilter[] => list(v).flatMap((f) => {
    const field = ownerOf(f?.link)?.fields.find((x) => x.name === f?.field)
    const op = field && opsFor(field).find((o) => o === f.op)
    const value = typeof f?.value === 'string' || typeof f?.value === 'number' ? String(f.value) : ''
    if (field && op && (!opNeedsValue(op) || fits(field, op, value))) return [{ field: field.name, op, ...(opNeedsValue(op) && { value }), ...(ownerOf(f.link) !== table && { link: String(f.link) }) }]
    unsure.push([f?.field, value].filter(Boolean).join(' ') || '一項條件')
    return []
  })
  const count = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 && (v as number) <= 100 ? v as number : 1)
  plan.match = raw.match === 'any' ? 'any' : 'all'
  plan.filters = readFilters(raw.filters)
  const sort = raw.sort as Raw | null | undefined
  if (sort) {
    const field = table.fields.find((f) => f.name === sort.field && !f.primaryKey && ['number', 'date', 'datetime'].includes(f.kind))
    if (field) { plan.sorts = [{ field: field.name, desc: sort.desc !== false }]; plan.take = count(sort.take) } else unsure.push(`依 ${String(sort.field)} 排列`)
  }
  const calc = raw.calc as Raw | null | undefined
  if (calc) {
    const op = (['count', 'sum', 'avg', 'min', 'max'] as const).find((o) => o === calc.op)
    const field = table.fields.find((f) => f.name === calc.field && f.kind === 'number' && !f.primaryKey)
    const by = calc.by as Raw | null | undefined
    const group = by && ownerOf(by.link)?.fields.find((f) => f.name === by.field && !f.primaryKey && !['longtext', 'links', 'other', 'number'].includes(f.kind))
    if (!op || (op !== 'count' && !field) || (by && !group)) unsure.push('要算的內容')
    else {
      const top = calc.top as Raw | null | undefined
      const every = (['day', 'week', 'month', 'quarter', 'year'] as const).find((e) => e === by?.every)
      plan.calc = { op, ...(op !== 'count' && { field: field!.name }), ...(group && { by: { field: group.name, ...(ownerOf(by!.link) !== table && { link: String(by!.link) }), ...(every && { every }) } }), ...(group && top && { top: { desc: top.desc !== false, n: count(top.n) } }) }
    }
  }
  const compared = raw.compare as Raw | null | undefined
  if (compared) {
    const sides = list(compared.sides).map((s) => ({ label: String(s?.label ?? ''), filters: readFilters(s?.filters) }))
    if (sides.length >= 2 && sides.length <= 6 && plan.calc && sides.every((s) => s.label && s.filters.length)) plan.versus = { sides, desc: compared.desc !== false }
    else unsure.push('比較')
  }
  return { ...plan, table: table.name, unsure }
}

function fits(field: Field, op: FilterOp, value: string) {
  if (!value) return false
  if (op === 'within') return /^\d{1,4}$/.test(value)
  if (op === 'during') return PERIODS.includes(value)
  if (field.kind === 'number') return /^-?\d{1,15}(\.\d{1,10})?$/.test(value)
  if (field.kind === 'date' || field.kind === 'datetime') return /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toJSON()?.startsWith(value) === true
  return field.kind === 'select' || field.kind === 'multi' ? (op === 'oneOf' ? value.split('、') : [value]).every((v) => field.options!.includes(v)) : true
}
