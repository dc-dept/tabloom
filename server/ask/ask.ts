import type { AskRequest } from '../../shared/ask/api.ts'
export type { AskRequest }
import { annualMonth, OPS, opNeedsValue, periodRange, PERIODS, type Answer, type AskFilter, type AskPlan, type Clock, type Field, type FilterOp, type Table } from '../../shared/types.ts'
import type { Catalog } from '../table/catalog.ts'
import { checkName, emptyPlan, readQuestion, translate, type Understanding } from './askRules.ts'
import { shift, unitRate } from './askWords.ts'
import { askBom } from './askBom.ts'
import { runPlan } from './askRun.ts'
import type { Db } from '../db.ts'
import { UserError } from '../errors.ts'
import type { Viewer } from '../row/rows.ts'

// 用一句話問資料。問題只會被轉成查詢條件（AskPlan），再用提問的人自己的權限查詢，
// 所以答案一定是表格裡真的有的資料，也看不到權限以外的內容。
// 轉換由 AI 模型或內建的規則（askRules.ts）負責，兩者的結果相同，都由 askRun.ts 執行。

export interface AiOptions {
  /** 相容 OpenAI 格式的服務，例如 https://ai.example.com/v1。 */
  url: string
  model: string
  key?: string
  /** 最多等幾毫秒，超過就改用內建的規則。 */
  timeout?: number
  /** 比較成績時要知道為什麼沒有回應。 */
  onError?: (e: unknown) => void
}

const SHOWN = 20

export async function ask(db: Db, cat: Catalog, q: AskRequest, viewer: Viewer, ai: AiOptions | null): Promise<Answer> {
  const question = q.question.normalize('NFKC').trim()
  if (!question) throw new UserError('請輸入想問的問題。')
  const tables = q.table === undefined ? cat.tables.filter((t) => !t.archived) : [cat.table(q.table)]
  const bom = q.plan ? null : await askBom(db, cat, tables, question)
  if (bom) return { ...emptyPlan(), table: bom.table, unsure: [], by: 'rules', rows: [], total: 0, value: null, groups: null, sides: null, near: [], maybe: [], bom: bom.answer }
  let by: Answer['by'] = 'rules'
  let found: Understanding | null = null
  if (q.plan) found = { ...q.plan, table: cat.table(q.table ?? '').name, unsure: [] }
  else if (ai && tables.length) {
    try {
      found = yearly(lately(await askModel(ai, question, tables, q.clock), question, q.clock), question, q.clock)
      by = 'ai'
      // 「取到小數兩位」只是格式，不是沒看懂的條件。
      found.unsure = found.unsure.filter((u) => !/^(?:四捨五入|取|保留|算)*到?小數(?:點)?(?:後)?[一二兩三\d]位$/.test(u.replace(/\s/g, '')))
    } catch (e) {
      // 不記錄問題的內容，裡面可能有客戶名稱。
      console.error(`AI 服務沒有回應可用的內容：${(e as Error).message}`)
      ai.onError?.(e)
      by = 'fallback'
    }
  }
  const rules = q.plan ? null : yearly(await readQuestion(db, cat, tables, question, q.clock), question, q.clock)
  // 換單位、和連過來的合計比這兩種算法，規則只有整句都看懂才會用；模型說沒看懂時改用規則的。
  if (by === 'ai' && found?.unsure.length && rules && !rules.unsure.length && !rules.which && (rules.calc?.unit || rules.calc?.against) && found.table === rules.table) found = rules
  found ??= rules!
  const { table: name, unsure, aside = [], which, ...plan } = found
  if (which) return { ...emptyPlan(), table: null, unsure, aside, which, by, rows: [], total: 0, value: null, groups: null, sides: null, near: [], maybe: [] }
  const table = cat.tables.find((t) => t.name === name)
  const maybe = table ? suggest(table, found) : []
  // 沒有任何條件，又有沒看懂的內容時，不能把整張表當成答案。
  if (!table || (!plan.filters.length && !plan.versus && unsure.length)) {
    return { ...emptyPlan(), table: table?.name ?? null, unsure, aside, by, rows: [], total: 0, value: null, groups: null, sides: null, near: [], maybe }
  }
  if (by === 'ai' && found !== rules) {
    await settle(db, cat, table, found, viewer)
    // 已經換算好的單位，模型有時還是說沒看懂。
    if (plan.calc?.unit) unsure.splice(0, unsure.length, ...unsure.filter((u) => u.replace(/[幾多少個換算成為是\s]/g, '') !== plan.calc!.unit))
    if (!plan.filters.length && !plan.versus && unsure.length) return { ...emptyPlan(), table: table.name, unsure, aside, by, rows: [], total: 0, value: null, groups: null, sides: null, near: [], maybe }
  }
  const run = (p: AskPlan) => runPlan(db, cat, table, p, Math.min(q.limit ?? SHOWN, 500), viewer)
  let result = await run(plan)
  // 「幾天沒確認」只有一筆時才算得出一個數字，不然就列出是哪幾筆。
  if (plan.calc?.days && result.total !== 1) { plan.calc = null; result = await run(plan) }
  // 只有一筆又沒有要求合計時，直接列出那一筆就好。
  if (!q.plan && result.total === 1 && result.value !== null && plan.calc?.op === 'sum' && !plan.calc.times && !plan.calc.against && plan.calc.unit === undefined && plan.calc.also === undefined && plan.calc.minus === undefined && !plan.calc.copies && !/合計|總|加|共/.test(question)) { plan.calc = null; result = await run(plan) }
  // 欄位記的是公斤、問的是公克：數字沒有換算，要說出來。
  const unit = /(?:多少|幾)個?(公克|公斤|公噸|公分|公尺|毫米|吋|美金|美元|歐元|日圓|人民幣)/.exec(question)?.[1]
  const counted = plan.calc && table.fields.find((f) => f.name === plan.calc!.field)
  const units: Record<string, RegExp> = { 公克: /公克|\(g\)/i, 公斤: /公斤|kg/i, 公噸: /公噸|噸/, 公分: /公分|cm/i, 公尺: /公尺|\(m\)/i, 毫米: /毫米|mm/i, 吋: /吋|英寸|inch/i }
  if (unit && plan.calc?.unit !== unit && !(plan.calc?.times && table.fields.length && cat.tables.some((t) => t.fields.some((f) => f.name === plan.calc!.times!.field && (units[unit] ?? new RegExp(unit)).test(f.name.normalize('NFKC'))))) && !(counted?.kind === 'number' ? [counted] : table.fields).some((f) => f.kind === 'number' && (units[unit] ?? new RegExp(unit)).test(f.name.normalize('NFKC'))) && !unsure.some((u) => u.includes(unit))) unsure.push(unit)
  const answer: Answer = { ...plan, table: table.name, unsure, aside, by, maybe, ...result }
  // 模型和規則讀出來不一樣時，很可能有一邊讀錯了，要讓人看到另一種讀法。
  if (by === 'ai' && rules?.table && !rules.which && (rules.filters.length || rules.versus || !rules.unsure.length)) {
    const { table: name, unsure, aside: _, which: __, ...plan } = rules
    const second = await runPlan(db, cat, cat.table(name), plan, Math.min(q.limit ?? SHOWN, 500), viewer)
    if (shape({ table: name, ...second }) !== shape(answer)) answer.other = { ...plan, table: name, unsure }
  }
  return answer
}

/** 「這個月生日的人」：生日記的是出生那一年，要不管哪一年、只看月份。只能照月份找，問的是某一天或某個星期時列出那個月的，並說出沒有照那一天找。 */
function yearly(found: Understanding, question: string, clock?: Clock): Understanding {
  if (!/生日|壽星|慶生/.test(question) || /出生|民國|年次|(?:19|20)\d\d/.test(question)) return found
  const today = clock?.today ?? new Date().toISOString().slice(0, 10), unsure = [...found.unsure]
  const month = (filters: AskFilter[]): AskFilter[] => {
    const mine = filters.filter((f) => f.from === undefined && f.to === undefined && !f.than && /生日|出生|誕辰/.test(f.field) && ['is', 'gt', 'gte', 'lt', 'lte', 'during', 'past', 'within'].includes(f.op) && !f.value?.endsWith('（每年）'))
    if (!mine.length) return filters
    const range = mine.length === 1 && mine[0]!.op === 'during' ? periodRange(mine[0]!.value!, today) : null
    const end = (ops: string[]) => mine.find((f) => ops.includes(f.op) && /^\d{4}-\d{2}-\d{2}/.test(f.value ?? ''))?.value?.slice(0, 10)
    const from = range?.from ?? end(['is', 'gte']), last = range ? shift(range.to, -1) : end(['is', 'lte'])
    const rest = filters.filter((f) => !mine.includes(f)), said = /(?:[今明後昨]天|[這本上下]一?個?(?:星期|禮拜|週)(?:[一二三四五六日天](?![月個]))?|\d+\s*[月/]\s*\d+\s*[日號]?|今年|明年|去年)/.exec(question)?.[0].trim() ?? '生日'
    if (!from || !last || from.slice(0, 7) !== last.slice(0, 7)) { unsure.push(said); return rest }
    if (from.slice(8) !== '01' || shift(last, 1).slice(8) !== '01') unsure.push(said)
    const n = Number(from.slice(5, 7)), near = /(?:這個?|本|當)月/.test(question) ? '這個月' : /下個?月/.test(question) ? '下個月' : /上個?月/.test(question) ? '上個月' : ''
    const value = near && annualMonth(`${near}（每年）`, today) === n ? `${near}（每年）` : `${n} 月（每年）`
    return [...rest, { field: mine[0]!.field, op: 'during', value, ...(mine[0]!.link !== undefined && { link: mine[0]!.link }) }]
  }
  const filters = month(found.filters), versus = found.versus && { ...found.versus, sides: found.versus.sides.map((s) => ({ ...s, filters: month(s.filters) })) }
  // 照幾號排，才看得出誰先過生日。
  const added = filters.find((f) => f.op === 'during' && f.value?.endsWith('（每年）') && f.link === undefined)
  return { ...found, filters, versus, unsure: [...new Set(unsure)], ...(added && !found.sorts.length && !found.calc && !versus && { sorts: [{ field: added.field, desc: false }] }) }
}

/** within 是「幾天後以前」，沒有往前算的意思；問的是最近幾天時換成真的一段日期。 */
function lately(found: Understanding, question: string, clock?: Clock): Understanding {
  if (!/(?:最近|近|過去|這)\s*(?:\d|[一二兩三四五六七八九十])+\s*(?:天|日)/.test(question)) return found
  const day = (back: number) => { const d = new Date(`${clock?.today ?? new Date().toISOString().slice(0, 10)}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - back); return d.toISOString().slice(0, 10) }
  const past = <F extends { op: string; value?: string }>(filters: F[]): F[] => filters.flatMap((f) => (f.op === 'within' ? [{ ...f, op: 'gte', value: day(Number(f.value)) }, { ...f, op: 'lte', value: day(0) }] : [f]))
  const all = (filters: AskFilter[]) => past(filters).map((f) => (f.where ? { ...f, where: past(f.where) } : f))
  return { ...found, filters: all(found.filters), ...(found.versus && { versus: { ...found.versus, sides: found.versus.sides.map((s) => ({ ...s, filters: all(s.filters) })) } }) }
}

/** 兩個答案給人看到的內容一不一樣。 */
const shape = (a: Pick<Answer, 'table' | 'total' | 'rows' | 'value' | 'groups' | 'sides'>) =>
  JSON.stringify([a.table, a.total, a.rows.map((r) => r.id).sort(), a.value, a.groups?.map((g) => [g.label, g.value]).sort(), a.sides?.items.map((s) => s.value), a.sides?.winner?.toLowerCase()])

/** 模型看不到資料，名稱的寫法可能和表格裡的不同（vm110 與 VM-110、製造業與製造）。換成表格裡有的寫法；怎麼換都找不到時要說出來。 */
async function settle(db: Db, cat: Catalog, table: Table, found: Understanding, viewer: Viewer) {
  const rowsFor = (f: AskFilter, table: Table) => {
    // 連結欄位要看對方有沒有這個名稱：「PJ-110 有幾張單」是 0 張，不是沒有 PJ-110。
    const field = f.link === undefined ? cat.field(table, f.field) : undefined
    const target = field?.kind === 'link' && !field.lookup ? cat.table(field.linkTable!) : undefined
    return runPlan(db, cat, target?.labelField ? target : table, { ...emptyPlan(), filters: [target?.labelField ? { ...f, field: target.labelField } : f] }, 20, viewer)
  }
  const spellings = (v: string) => [...new Set([v, v.toUpperCase(), v.toUpperCase().replace(/([A-Z])[\s-]*(\d)/g, '$1-$2'), v.replace(/([\u4e00-\u9fff])(?=[a-z0-9])/gi, '$1 '), v.replace(/\s+/g, ''), v.replace(/(?:公司|客戶|業|類|區|部|級|的)$/, '')])].filter(Boolean)
  const fix = async (f: AskFilter, table: Table): Promise<AskFilter | null> => {
    // 「買過 pr330 的客戶」：連過來的資料要符合的條件，名稱一樣要換成表格裡的寫法。
    if (f.from !== undefined && f.where) {
      const where = []
      for (const w of f.where) { const x = await fix(w, cat.table(f.field)); if (x) where.push(x) }
      return { ...f, where }
    }
    const owner = f.link === undefined ? table : cat.table(cat.field(table, f.link).linkTable!)
    const compared = f.from === undefined && f.to === undefined && !f.than ? cat.field(owner, f.field) : undefined
    if (compared && f.value && comparesTo(compared, f.op, f.value)) {
      for (const value of owner.labelField ? spellings(f.value) : []) {
        const { total, rows } = await runPlan(db, cat, owner, { ...emptyPlan(), filters: [{ field: owner.labelField!, op: 'is', value }] }, 2, viewer)
        const seen = rows[0]?.values[f.field]
        if (total === 1 && seen !== null && seen !== undefined) return { ...f, value: String(seen) }
      }
      found.unsure.push(`${f.field} ${f.value}`)
      return null
    }
    if (f.from !== undefined || f.to !== undefined || f.than || !['contains', 'is', 'oneOf'].includes(f.op) || !['text', 'longtext', 'link', 'links'].includes(cat.field(owner, f.field).kind)) return f
    const names: string[] = []
    for (const part of f.op === 'oneOf' ? f.value!.split('、').map((p) => p.trim()).filter(Boolean) : [f.value!]) {
      let name: string | undefined
      for (const value of spellings(part)) {
        if ((await rowsFor({ ...f, op: f.op === 'contains' ? 'contains' : 'is', value }, table)).total) { name = value; break }
      }
      // 只寫了名稱的一部分時，符合的只有一個名稱才換。
      if (name === undefined && f.op !== 'contains' && f.link === undefined) {
        const { total, rows } = await rowsFor({ ...f, op: 'contains', value: part }, table)
        const all = new Set(rows.map((r) => r.labels[f.field] ?? r.values[f.field] ?? Object.values(r.values).find((v) => typeof v === 'string' && v.includes(part))))
        const [only] = all
        if (total <= rows.length && all.size === 1 && typeof only === 'string') name = only
      }
      if (name === undefined && !found.unsure.includes(part)) found.unsure.push(part)
      names.push(name ?? part)
    }
    // 備註這類文字裡沒有人寫過的詞，不是查不到，而是沒有記錄；拿掉後只說沒看懂，才不會列出 0 筆。
    const field = cat.field(owner, f.field)
    if (f.op === 'contains' && (field.kind === 'longtext' || (field.kind === 'text' && f.field !== owner.labelField && !/人$|員$|業務|窗口|負責/.test(f.field))) && found.unsure.includes(names[0]!)) return null
    return { ...f, value: names.join('、') }
  }
  // 直接改 found 裡的條件，呼叫的人手上是同一份。
  for (const filters of [found.filters, ...(found.versus?.sides.map((s) => s.filters) ?? [])]) {
    const fixed: AskFilter[] = []
    for (const f of filters) { const x = await fix(f, table); if (x) fixed.push(x) }
    filters.splice(0, filters.length, ...fixed)
  }
}

/** 沒看懂的話和某個勾選欄位有相同的字時，可能是換了說法，例如「掛在牆上」與「可壁掛」。只拿來問，不自己當成條件。 */
const suggest = (table: Table, { filters, unsure }: Understanding) => table.fields.flatMap((f) => {
  if (f.kind !== 'checkbox' || filters.some((x) => x.field === f.name)) return []
  const word = unsure.find((w) => [...checkName(f.name)].some((c) => /[\u4e00-\u9fff]/.test(c) && w.includes(c)))
  return word === undefined ? [] : [{ word, field: f.name }]
}).slice(0, 3)

// ---- AI 模型：只送出問題，以及表格、欄位與選項的名稱，不送出任何一筆資料 ----

const PROMPT = `你把使用者的問題轉成查詢條件，只回覆一個 JSON 物件，不要有其他文字：
{"table": 表格名稱或 null, "match": "all" 或 "any", "filters": [條件], "sort": {"field": 欄位, "to": 日期欄位, "times": 數字欄位, "desc": true 或 false, "take": 幾筆} 或 null, "calc": 計算 或 null, "compare": {"sides": [{"label": 名稱, "filters": [條件]}], "desc": true 或 false} 或 null, "unsure": [問題裡沒有轉成條件的要求]}
條件是 {"field": 欄位名稱, "op": 條件, "value": 文字, "link": 連結欄位, "than": {"field": 數字欄位, "link": 連結欄位, "times": 數字欄位, "rate": 倍數}, "from": 連結欄位, "where": [條件], "sum": 數字欄位, "to": 日期欄位}
計算是 {"op": "count"|"distinct"|"sum"|"avg"|"min"|"max"|"spread", "field": 欄位, "times": {"field": 數字欄位, "link": 連結欄位}, "copies": 數字, "per": 數字欄位, "share": [條件], "minus": 數字欄位, "also": 數字欄位, "against": {"field": 連過來的表格, "from": 那張表連到這張表的欄位, "sum": 那張表的數字欄位, "where": [條件], "as": "left"|"over"|"times"|"cover"}, "unit": 單位, "each": {"field": 日期欄位, "every": "week"|"month"|"quarter"|"year"}, "having": {"op": 條件, "value": 數字}, "to": 日期欄位, "days": "since"|"until", "by": {"field": 欄位, "link": 連結欄位, "every": "day"|"week"|"month"|"quarter"|"year"}, "top": {"desc": true 或 false, "n": 幾組}}
用不到的項目不要寫。
條件的規則：
- table、field 與 op 只能用下面列出的。單選與複選的 value 只能用列出的選項；數字換算成欄位名稱上的單位；日期寫成 YYYY-MM-DD，一段時間用 gte 與 lte 兩個條件。
- 不需要 value 的條件：isTrue、isFalse、empty、notEmpty、past（日期在今天以前）、isMe（是提問的人自己）。within 的 value 是天數，那個欄位的日期在幾天後（含）以前，用在快到期；「最近 N 天」不能用 within，要寫 gte 與 lte 兩個條件；during 的 value 只能是${PERIODS.join('、')}，oneOf 的 value 用頓號隔開。
- 名稱、人名這類文字用 contains，value 只寫問題裡的名稱本身。說了兩個以上的名稱、任何一個都可以時用 oneOf。
- 條件是連結對象的欄位時（例如訂單的客戶在哪一區），link 寫連結欄位的名稱，field 寫對方表格的欄位；其他時候不要寫 link。對方的名稱直接用連結欄位本身，不必寫 link。
- 同一筆的兩個數字或兩個日期互相比較時（例如數量比庫存多、出貨日比下單日早），op 用 gt、gte、lt、lte 其中一個，寫 than，不寫 value。兩個欄位的內容是不是一樣也用 than，op 用 is 或 isNot（例如訂單的業務和客戶的業務不同人）。
- 和某一筆的數字或日期比時（例如「比 VM-225 便宜」），op 用 gt、gte、lt、lte、is 其中一個，value 直接寫那一筆的名稱（{"field": 價格欄位, "op": "lt", "value": "VM-225"}），數字會自動查出來；也比別的欄位時一個欄位寫一個條件。
- 同一筆的兩個日期相差幾天時（例如下單到出貨超過 30 天），field 寫較早的日期欄位，to 寫較晚的，op 用 gt、gte、lt、lte 其中一個，value 是天數。
- 要求可能寫在備註這類文字欄位時，用 contains，value 只寫最短、最關鍵的詞。
- 問某一筆的狀況時（例如某個型號還有沒有貨），條件只寫它的名稱，讓人看到那一筆的內容，不要把要問的事也當成條件。但「現在是誰借走的」說的是還沒歸還的那筆，要加上這個條件。
- 有沒有別張表的資料連過來時（例如沒有下過單的客戶），field 寫那張表的名稱，op 用 isTrue 或 isFalse，from 寫那張表的連結欄位。那些資料還要符合條件時寫在 where，可以用 link 寫那張表連結對象的欄位（例如買過印表機但沒買過螢幕的客戶：table 是客戶，兩個條件的 field 都是訂單、from 都是客戶，一個 isTrue、一個 isFalse，where 各寫 link 是產品的類別）。問的是哪些客戶、哪些型號時，table 要用客戶或產品，不要用訂單。
- 連過來的資料有幾筆、加起來多少時，op 用 gt、gte、lt、lte、is，value 寫數字；要加總就在 sum 寫那張表的數字欄位，要和自己的欄位比就寫 than 不寫 value（例如已下單的數量加起來比庫存多的型號：field 是訂單，from 是產品，where 是狀態已下單，sum 是數量，op 是 gt，than 是庫存）。
- 和「另一個數字 × 數量」或打折後的數字比時，than 加上 times（這張表的欄位）與 rate（九五折是 0.95）。例如金額低於牌價九折：金額 lt，than 是連結對象的售價，times 是數量，rate 是 0.9；完全沒打折是 op 用 is。
- 一週從星期一開始。「最近 N 天」是今天往前 N 天到今天。「超過 N 天沒有…」是日期早於今天減 N 天。逾期是預計的日期早於今天，而且還沒完成。
計算的規則：
- 問哪幾筆，或問某一筆的內容時，calc 是 null。問最大、最新的幾筆用 sort；sort 沒有先後以外的意思時不要寫。
- 要每一筆分別列出來時，calc 是 null。
- 問幾筆、總共、平均、最大差距用 calc，distinct 是有幾種不同的內容，spread 是最大減最小；每一種各多少加上 by；哪一種最多再加上 top。
- 兩個數字先相乘再加總用 times（例如庫存乘售價）；買幾個要多少錢用 copies，有打折就一起乘進去（10 台打 95 折是 9.5）；平均一個多少錢用 per。一個數字占另一個數字的百分之幾（例如預算用了幾趴）用 per 加上 "unit": "%"：field 是實際支出、per 是預算、op 是 sum。平均每個月（週、季、年）多少用 each，op 是 sum 或 count（例如平均一個月花多少），不要用 avg。
- 每一筆相減再加總用 minus（例如總共折讓多少：售價乘數量減金額；哪個部門超出預算最多：實際支出減預算，by 是部門，加上 top 與大於 0 的 having）。
- 自己的數字和連過來的合計相減或相除時用 against（例如某型號的庫存扣掉已下單的量剩多少：table 是產品，op 是 sum，field 是庫存，against 的 field 是訂單、from 是產品、sum 是數量、where 是狀態已下單、as 是 left；問已下單比庫存多幾台用 over，是庫存的幾倍用 times，庫存是已下單的幾倍用 cover；問每個型號時 by 寫型號）。
- 要看的單位和欄位不同時（欄位是「重量（公斤）」、問幾公克、幾磅、幾公分）用 unit 寫要換成的單位，op 是 sum（問某一筆）或 avg 等，不要用 copies 換算，也不要再把單位放進 unsure。只有欄位的單位換不過去時（例如公斤換成美金）才放進 unsure。
- 同時問兩個數字欄位各多少時（例如每個部門的預算和實際支出），field 寫一個，also 寫另一個。
- 分組後只要合計或次數超過多少的那幾組用 having，要和 by 一起寫（例如訂單合計超過 100 萬的客戶、借過三次以上的設備）。
- 佔百分之幾用 share：全部的範圍寫在 filters，占的那一部分的條件寫在 share，op 用 count 或 sum。
- 依兩個日期相差的天數排列時，sort 的 field 寫較早的日期，to 寫較晚的；依兩個數字相乘的結果排列時寫 times。並列的會自動一起列出。
- 兩個日期相差幾天時 field 寫較早的日期欄位，to 寫較晚的；到今天過了幾天用 days: "since"，離今天還有幾天用 "until"，op 用 max。
- 拿兩邊互相比較用 compare，兩邊各自的條件寫在 sides，共同的條件寫在 filters，要比的數字寫在 calc（通常是 sum 或 count）；差多少會自動算，不要用 spread。
其他：
- 問題裡有要求找不到對應的欄位時，把那段原文放進 unsure，不要猜，也不要忽略。招呼、前因後果不是要求，不必放。
- 問的事和這些表格完全無關時，table 是 null，並把問的事放進 unsure。
- 只有問題明白說到寫在備註裡、或表格有名稱相符的文字欄位時，才用 contains 去找內容；沒有欄位記錄的事（例如會講日文、付款慢）放進 unsure，不要當成名稱或備註的條件。
- 不要回答問題本身。
例子（表格與欄位要換成下面真的有的；假設訂單連到產品與客戶）：
- 買過印表機但沒買過螢幕的客戶：{"table": "客戶", "filters": [{"field": "訂單", "from": "客戶", "op": "isTrue", "where": [{"field": "類別", "link": "產品", "op": "is", "value": "印表機"}]}, {"field": "訂單", "from": "客戶", "op": "isFalse", "where": [{"field": "類別", "link": "產品", "op": "is", "value": "螢幕"}]}]}。兩樣都買過就兩個都是 isTrue。field 一定是表格名稱，from 是那張表的連結欄位。
- 某型號的庫存夠不夠出已下單的、出完還剩多少：{"table": "產品", "filters": [{"field": "型號", "op": "is", "value": "AB-100"}], "calc": {"op": "sum", "field": "庫存", "against": {"field": "訂單", "from": "產品", "sum": "數量", "where": [{"field": "狀態", "op": "is", "value": "已下單"}], "as": "left"}}}。已下單的是庫存的幾倍，只把 as 換成 times。
- 某型號是幾公克：{"table": "產品", "filters": [{"field": "型號", "op": "is", "value": "AB-100"}], "calc": {"op": "sum", "field": "重量（公斤）", "unit": "公克"}}
- AB-100 和 AB-200 哪台比較輕：{"table": "產品", "calc": {"op": "sum", "field": "重量（公斤）"}, "compare": {"sides": [{"label": "AB-100", "filters": [{"field": "型號", "op": "is", "value": "AB-100"}]}, {"label": "AB-200", "filters": [{"field": "型號", "op": "is", "value": "AB-200"}]}], "desc": false}}
- 已出貨的單，每個類別各賣幾台：{"table": "訂單", "filters": [{"field": "狀態", "op": "is", "value": "已出貨"}], "calc": {"op": "sum", "field": "數量", "by": {"field": "類別", "link": "產品"}}}
- 早該出貨卻還沒出的單：{"table": "訂單", "filters": [{"field": "預計出貨日", "op": "past"}, {"field": "狀態", "op": "is", "value": "已下單"}]}`

/** 回覆前面可能有思考的過程，裡面也可能有大括號；取最後一個看得懂、有 table 的物件。 */
export function readReply(content: string): Raw | null {
  const text = content.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '')
  let found: Raw | null = null
  for (let from = text.indexOf('{'), tries = 0; from >= 0 && tries < 200; tries++) {
    let depth = 0, quoted = false, to = -1
    for (let i = from; i < text.length && to < 0; i++) {
      const c = text[i]
      if (quoted) { if (c === '\\') i++; else if (c === '"') quoted = false }
      else if (c === '"') quoted = true
      else if (c === '{') depth++
      else if (c === '}' && --depth === 0) to = i + 1
    }
    let read: unknown = null
    if (to > 0) try { read = JSON.parse(text.slice(from, to)) } catch { /* 不是 JSON，往後找。 */ }
    if (read && typeof read === 'object' && 'table' in read) found = read as Raw
    from = text.indexOf('{', read ? to : from + 1)
  }
  return found
}

async function askModel(ai: AiOptions, question: string, tables: Table[], clock?: Clock): Promise<Understanding> {
  const schema = tables.map((t) => ({ table: t.name, fields: t.fields.filter((f) => !f.primaryKey).map((f) => ({
    name: f.name, kind: f.kind, ops: opsFor(f), ...(f.options && f.kind !== 'person' && { options: f.options }), ...(f.kind === 'link' && { linksTo: f.linkTable }) })) }))
  const today = clock?.today ?? new Date().toISOString().slice(0, 10)
  const messages = [
    { role: 'system', content: `${PROMPT}\n今天是 ${today}，星期${'日一二三四五六'[new Date(`${today}T00:00:00Z`).getUTCDay()]}。\n表格：\n${JSON.stringify(schema)}` },
    // 說明裡寫的別的說法先換成表格上的名稱，模型不必看到說明。
    { role: 'user', content: tables[0] ? translate(question, tables[0], tables) : question }]
  const signal = AbortSignal.timeout(ai.timeout ?? 20_000)
  const send = (more: object) => fetch(`${ai.url.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST', signal, redirect: 'error',
    headers: { 'content-type': 'application/json', ...(ai.key && { authorization: `Bearer ${ai.key}` }) },
    body: JSON.stringify({ model: ai.model, ...more, messages }),
  })
  let res = await send({ temperature: 0 })
  // 有些模型不接受 temperature。
  if (res.status === 400) res = await send({})
  if (!res.ok) throw new AiError(res.status, ((await res.json().catch(() => null)) as { error?: { code?: unknown } } | null)?.error?.code, Number(res.headers.get('retry-after')) || undefined)
  const content: unknown = ((await res.json().catch(() => null)) as { choices?: { message?: { content?: unknown } }[] } | null)?.choices?.[0]?.message?.content
  const json = typeof content === 'string' ? readReply(content) : null
  if (!json) throw new Error('回覆裡沒有 JSON')
  return checkModel(json, tables)
}

/** 只留狀態與錯誤代碼；服務回的訊息可能把問題的內容也寫進去。 */
export class AiError extends Error {
  readonly status: number
  readonly retryAfter: number | undefined
  constructor(status: number, code: unknown, retryAfter?: number) {
    super(`HTTP ${status}${typeof code === 'string' && /^[\w.-]{1,60}$/.test(code) ? ` ${code}` : ''}`)
    this.status = status
    this.retryAfter = retryAfter
  }
}

/** 同事的 Email 不送給模型，所以模型只能問是不是自己、有沒有填。 */
const opsFor = (f: Field) => (f.kind === 'person' ? OPS.person.filter((op) => !opNeedsValue(op)) : OPS[f.kind].filter((op) => op !== 'notDuring'))

type Raw = Record<string, unknown>
const list = (v: unknown) => (Array.isArray(v) ? v : []) as Raw[]
const comparesTo = (field: Field, op: string, value: string) =>
  (field.kind === 'number' || field.kind === 'date') && ['is', 'gt', 'gte', 'lt', 'lte'].includes(op) && /[a-z\u4e00-\u9fff]/i.test(value) && value.length <= 100

/** 模型可能編出不存在的欄位或選項；不能用的條件一律放進 unsure 讓人看到。 */
function checkModel(raw: Raw, tables: Table[]): Understanding {
  const unsure = list(raw.unsure).filter((u): u is Raw & string => typeof u === 'string' && !!(u as string).trim()).slice(0, 20) as string[]
  const plan = emptyPlan()
  const table = tables.find((t) => t.name === raw.table)
  if (!table) return { ...plan, table: null, unsure }
  const ownerOf = (link: unknown) => (typeof link === 'string' && link ? tables.find((t) => t.name === table.fields.find((x) => x.name === link && x.kind === 'link')?.linkTable) : table)
  const numberIn = (v: unknown) => { const x = v as Raw | null | undefined; const f = x && ownerOf(x.link)?.fields.find((y) => y.name === x.field && y.kind === 'number' && !y.primaryKey); return f && { field: f.name, ...(ownerOf(x.link) !== table && { link: String(x.link) }) } }
  const readFilters = (v: unknown): AskFilter[] => list(v).flatMap((f): AskFilter[] => {
    // 有沒有別張表的資料連過來。模型常把表格與連結欄位寫反，或只寫其中一個；只有一種可能時照那樣讀。
    if (f && (f.from || f.where || f.sum) && !tables.some((t) => t.name === f.field && t.fields.some((x) => x.name === f.from && x.kind === 'link' && x.linkTable === table.name))) {
      const said = [f.field, f.from], incoming = tables.flatMap((t) => t.fields.filter((x) => x.kind === 'link' && !x.lookup && x.linkTable === table.name).map((x) => ({ t, x })))
      const only = incoming.filter(({ t, x }) => said.some((n) => n === t.name) && said.every((n) => !n || n === t.name || n === x.name || n === table.name))
      if (only.length === 1) f = { ...f, field: only[0]!.t.name, from: only[0]!.x.name }
    }
    if (typeof f?.from === 'string' && f.from) {
      const source = tables.find((t) => t.name === f.field && t.fields.some((x) => x.name === f.from && x.kind === 'link' && x.linkTable === table.name))
      const said = list(f.where), where = source ? said.flatMap((w) => {
        // 寫的是連結對象的欄位（例如類別）卻沒寫 link 時，只有一個地方有就是那裡。
        const reach = !w?.link && !source.fields.some((x) => x.name === w?.field) ? source.fields.filter((x) => x.kind === 'link' && !x.lookup && tables.find((t) => t.name === x.linkTable)?.fields.some((y) => y.name === w?.field && !y.primaryKey)) : []
        const via = w?.link ? source.fields.find((x) => x.name === w.link && x.kind === 'link' && !x.lookup) : reach.length === 1 ? reach[0] : undefined
        const owner = w?.link || via ? tables.find((t) => via && t.name === via.linkTable) : source
        const field = owner?.fields.find((x) => x.name === w?.field), op = field && opsFor(field).find((o) => o === w.op)
        const value = typeof w?.value === 'string' || typeof w?.value === 'number' ? String(w.value) : ''
        return field && op && (!opNeedsValue(op) || fits(field, op, value)) ? [{ field: field.name, op, ...(opNeedsValue(op) && { value }), ...(via && { link: via.name }) }] : []
      }) : []
      if (source && table.primaryKey && where.length === said.length && (f.op === 'isTrue' || f.op === 'isFalse')) return [{ field: source.name, op: f.op, from: f.from, ...(where.length && { where }) }]
      const op = (['is', 'gt', 'gte', 'lt', 'lte'] as const).find((o) => o === f.op), than = numberIn(f.than)
      const added = f.sum ? source?.fields.find((x) => x.name === f.sum && x.kind === 'number' && !x.primaryKey && !x.lookup && !x.rollup) : undefined
      if (source && table.primaryKey && op && where.length === said.length && (!f.sum || added) && (f.than ? than : /^-?\d{1,15}(\.\d{1,6})?$/.test(String(f.value))))
        return [{ field: source.name, op, from: f.from, ...(where.length && { where }), ...(added && { sum: added.name }), ...(than ? { than } : { value: String(f.value) }) }]
      unsure.push(source?.name ?? String(f.field ?? f.from)); return []
    }
    if (f?.than && (f.op === 'is' || f.op === 'isNot') && !(f.than as Raw).times && !(f.than as Raw).rate) {
      const { field, link } = f.than as Raw
      const comparable = (x: Field | undefined) => x && ['text', 'select', 'number', 'date', 'person', 'link'].includes(x.kind) && !x.primaryKey
      const [a, b] = [table.fields.find((x) => x.name === f.field), ownerOf(link)?.fields.find((x) => x.name === field)]
      if (comparable(a) && comparable(b)) return [{ field: a!.name, op: f.op, than: { field: b!.name, ...(ownerOf(link) !== table && { link: String(link) }) } }]
      unsure.push(String(f.field)); return []
    }
    const [mine, theirs] = f?.than ? [table.fields.find((x) => x.name === f.field && x.kind === 'date'), ownerOf((f.than as Raw).link)?.fields.find((x) => x.name === (f.than as Raw).field && x.kind === 'date')] : []
    const when = (['gt', 'gte', 'lt', 'lte'] as const).find((o) => o === f?.op)
    if (f?.than && mine && theirs && when) return [{ field: mine.name, op: when, than: { field: theirs.name, ...(ownerOf((f.than as Raw).link) !== table && { link: String((f.than as Raw).link) }) } }]
    if (f?.than) {
      const [mine, other] = [table.fields.find((x) => x.name === f.field && x.kind === 'number'), numberIn(f.than)]
      const op = (['is', 'isNot', 'gt', 'gte', 'lt', 'lte'] as const).find((o) => o === f.op)
      const { times: by, rate } = f.than as Raw, times = by ? numberIn({ field: by }) : undefined
      const scaled = rate === undefined || rate === null || rate === 1 ? undefined : rate
      if (mine && other && op && (!by || times) && (scaled === undefined || (typeof scaled === 'number' && scaled >= 0.01 && scaled <= 1000)))
        return [{ field: mine.name, op, than: { ...other, ...(times && { times: times.field }), ...(scaled !== undefined && { rate: scaled as number }) } }]
      unsure.push(String(f.field)); return []
    }
    if (f?.to) {
      const [a, b] = [f.field, f.to].map((n) => table.fields.find((x) => x.name === n && x.kind === 'date'))
      const op = (['gt', 'gte', 'lt', 'lte'] as const).find((o) => o === f.op)
      if (a && b && op && /^\d{1,4}$/.test(String(f.value))) return [{ field: a.name, to: b.name, op, value: String(f.value) }]
      unsure.push(String(f.field)); return []
    }
    const field = ownerOf(f?.link)?.fields.find((x) => x.name === f?.field)
    const op = field && opsFor(field).find((o) => o === f.op)
    const value = typeof f?.value === 'string' || typeof f?.value === 'number' ? String(f.value) : ''
    if (field && op && (!opNeedsValue(op) || fits(field, op, value))) return [{ field: field.name, op, ...(opNeedsValue(op) && { value }), ...(ownerOf(f.link) !== table && { link: String(f.link) }) }]
    // 「比 VM-225 便宜」：value 是某一筆的名稱，數字在 settle 用提問者的權限查。
    if (field && op && comparesTo(field, op, value)) return [{ field: field.name, op, value, ...(ownerOf(f.link) !== table && { link: String(f.link) }) }]
    unsure.push([f?.field, value].filter(Boolean).join(' ') || '一項條件')
    return []
  })
  const count = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 && (v as number) <= 100 ? v as number : 1)
  plan.match = raw.match === 'any' ? 'any' : 'all'
  plan.filters = readFilters(raw.filters)
  const sort = raw.sort as Raw | null | undefined
  if (sort) {
    const field = table.fields.find((f) => f.name === sort.field && !f.primaryKey && ['number', 'date', 'datetime'].includes(f.kind))
    const [to, times] = [table.fields.find((f) => f.name === sort.to && f.kind === 'date'), table.fields.find((f) => f.name === sort.times && f.kind === 'number')]
    if (field && (!sort.to || (to && field.kind === 'date')) && (!sort.times || (times && field.kind === 'number'))) { plan.sorts = [{ field: field.name, desc: sort.desc !== false, ...(to && { to: to.name }), ...(times && !to && { times: times.name }) }]; plan.take = count(sort.take) } else unsure.push(`依 ${String(sort.field)} 排列`)
  }
  const calc = raw.calc as Raw | null | undefined
  if (calc) {
    const op = (['count', 'distinct', 'spread', 'sum', 'avg', 'min', 'max'] as const).find((o) => o === calc.op)
    const dated = (f: Field) => f.kind === 'date' || f.kind === 'datetime'
    const field = table.fields.find((f) => f.name === calc.field && !f.primaryKey)
    const to = table.fields.find((f) => f.name === calc.to && dated(f))
    const days = (['since', 'until'] as const).find((d) => d === calc.days)
    const [times, per] = [numberIn(calc.times), numberIn(calc.per ? { field: calc.per } : null)]
    const minus = numberIn(calc.minus ? { field: calc.minus } : null)
    const also = numberIn(calc.also ? { field: calc.also } : null)
    const facing = calc.against as Raw | null | undefined
    const facingTable = facing && tables.find((t) => t.name === facing.field && t.fields.some((x) => x.name === facing.from && x.kind === 'link' && x.linkTable === table.name))
    const read = facingTable ? readFilters([{ field: facing.field, from: facing.from, op: 'gt', value: '0', sum: facing.sum, where: facing.where }])[0] : undefined
    const as = (['left', 'over', 'times', 'cover'] as const).find((o) => o === facing?.as)
    const against = read?.sum && as ? { field: read.field, from: read.from!, sum: read.sum, ...(read.where && { where: read.where }), as } : undefined
    const kept = calc.having as Raw | null | undefined, keep = kept && (['is', 'gt', 'gte', 'lt', 'lte'] as const).find((o) => o === kept.op)
    const having = keep && /^-?\d{1,15}(\.\d{1,6})?$/.test(String(kept.value)) ? { op: keep, value: String(kept.value) } : undefined
    const copies = typeof calc.copies === 'number' && calc.copies > 0 && calc.copies <= 1_000_000 && calc.copies !== 1 ? calc.copies : undefined
    const percent = calc.unit === '%' && op === 'sum' && !!per && !per.link && field?.kind === 'number' && !(list(calc.share).length || to || days || times || copies || calc.minus || calc.also || facing)
    const pace = calc.each as Raw | null | undefined, paceOn = pace && table.fields.find((f) => f.name === pace.field && dated(f)), paceBy = (['week', 'month', 'quarter', 'year'] as const).find((e) => e === pace?.every)
    const each = paceOn && paceBy && (op === 'count' || (op === 'sum' && field?.kind === 'number')) && !(list(calc.share).length || to || days || times || per || copies || calc.minus || calc.also || facing || calc.unit) ? { field: paceOn.name, every: paceBy } : undefined
    const unit = percent ? '%' : typeof calc.unit === 'string' && field?.kind === 'number' && unitRate(field.name, calc.unit) !== null ? calc.unit : undefined
    // 本來就是這個單位時不用換。
    const changed = percent || (unit !== undefined && unitRate(field!.name, unit) !== 1)
    const by = calc.by as Raw | null | undefined
    const said = list(calc.share), share = readFilters(said)
    const group = by && ownerOf(by.link)?.fields.find((f) => f.name === by.field && !f.primaryKey && !['longtext', 'links', 'other'].includes(f.kind))
    const usable = op === 'count' || (field && (op === 'distinct' ? !['longtext', 'links', 'other'].includes(field.kind) : to || days || op === 'min' || op === 'max' ? field.kind === 'number' || dated(field) : field.kind === 'number'))
    if (!op || !usable || (said.length && (share.length < said.length || (op !== 'count' && op !== 'sum'))) || (by && !group) || ((to || days) && !dated(field!)) || (calc.times && !times) || (calc.per && !per) || (calc.to && !to) || (calc.minus && (!minus || to || days || per || copies)) || (facing && (!against || op !== 'sum' || field!.kind !== 'number' || said.length > 0 || calc.also || calc.minus || calc.times || to || days || per || copies)) || (pace && !each) || (calc.unit && (unit === undefined || (changed && !percent && (said.length > 0 || to || days || per || copies || calc.minus || calc.also || facing || op === 'count' || op === 'distinct')))) || (calc.also && (!also || !['sum', 'avg', 'min', 'max'].includes(op) || field!.kind !== 'number' || said.length > 0 || calc.minus || calc.times || to || days || per || copies)) || (kept && (!having || !group))) unsure.push('要算的內容')
    else {
      const top = calc.top as Raw | null | undefined
      const every = (['day', 'week', 'month', 'quarter', 'year'] as const).find((e) => e === by?.every)
      plan.calc = { op, ...(share.length && { share }), ...(op !== 'count' && { field: field!.name, ...(to && { to: to.name }), ...(days && { days }), ...(times && { times }), ...(per && { per: per.field }), ...(copies && { copies }), ...(minus && { minus: minus.field }), ...(also && { also: also.field }), ...(against && { against }), ...(changed && { unit }) }), ...(each && { each }), ...(having && { having }), ...(group && { by: { field: group.name, ...(ownerOf(by!.link) !== table && { link: String(by!.link) }), ...(every && { every }) } }), ...(group && top && top.n !== undefined && { top: { desc: top.desc !== false, n: count(top.n) } }) }
    }
  }
  const compared = raw.compare as Raw | null | undefined
  if (compared) {
    const sides = list(compared.sides).map((s) => ({ label: String(s?.label ?? ''), filters: readFilters(s?.filters) }))
    if (sides.length >= 2 && sides.length <= 6 && plan.calc && sides.every((s) => s.label && s.filters.length)) {
      plan.versus = { sides, desc: compared.desc !== false }
      // 兩邊差多少由 askRun 算，每一邊只要各自的合計。
      if (plan.calc.op === 'spread') plan.calc.op = 'sum'
    }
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
