import type { MeasureInput } from '../measure/desk.ts'
import type { CellValue, Field, Total } from '../../shared/types.ts'
import { groupFilter } from '../ask/answer.ts'
import { decimal, matches, placesOf, plainText, sameDate, shift, tokensIn, type Token } from './claims.ts'
import { canLookUp } from '../../shared/types.ts'
import { codesOf } from '../row/rows.ts'
import { gapsThisYear, spanAsked } from './covers.ts'
import { bomClaim, checkBom, type BomClaim, type BomFound } from './structure.ts'
import { find, getRecord, queryInput, queryTable, type Caller, type DataQuery, type Reader, measureRecipe } from './data.ts'
import { explainPgError, UserError } from '../errors.ts'
import { answerCode, dayOf, numberText, type Source } from './source.ts'

// AI 送出回答以前，把草稿和每個數字的依據交回來核對。這裡照依據重新查一次，和草稿寫的比，不看 AI 說它查到什麼。
// 能保證的是「這個數字等於這個查詢現在的結果」；草稿有沒有真的送來核對、核對後有沒有照著改，這裡管不到。

type Op = Total | 'count' | 'groups'
const CALC = { sum: '全部加起來', difference: '第一個減掉後面每一個', change: '第一個比第二個增加或減少百分之幾', share: '第一個占第二個的百分之幾' }
/** 文字欄位算出來的合計是數字（amounts.ts）。 */
const asNumber = (f: Field, op: string): Field => (f.kind === 'text' && ['sum', 'avg', 'min', 'max'].includes(op) ? { ...f, kind: 'number' } : f)
/** 數字，或「5包」這種寫在一起的數字與單位；數字欄位沒有單位。 */
const amountOf = (value: unknown) => {
  if (typeof value === 'number') return { n: value, unit: '' }
  const [, n, unit] = typeof value === 'string' && /^(-?\d[\d,]*(?:\.\d+)?)\s*([^\d\s]{0,6})$/.exec(value.normalize('NFKC').trim()) || []
  return n === undefined ? null : { n: Number(n.replaceAll(',', '')), unit: unit! }
}

export interface Claim extends Pick<DataQuery, 'filters' | 'match' | 'related' | 'search' | 'days' | 'groupBy'> {
  text: string
  given?: boolean
  calc?: keyof typeof CALC
  of?: number[]
  table?: string
  /** 用共用的算法算的。 */
  measure?: string
  /** 沒有共用的算法，這次自己寫的。 */
  recipe?: MeasureInput['recipe']
  from?: string
  to?: string
  id?: string
  field?: string
  op?: Op
  /** 用 expand_bom 查到的。 */
  structure?: BomClaim
  group?: string
}
export interface CheckRequest { answer: string; question?: string; numbers?: Claim[] }

const MAX = 40
export const checkInput = (lenient = false) => {
  const { filters, match, related, search, days, groupBy } = queryInput(100, lenient).properties
  return { type: 'object', additionalProperties: false, required: ['answer'], properties: {
    answer: { type: 'string', minLength: 1, maxLength: 20_000, description: '準備送出的回答，整份一字不改' },
    question: { type: 'string', maxLength: 5000, description: '使用者原本的問題，一字不改；用來分辨哪些數字是他自己說的條件' },
    numbers: { type: 'array', maxItems: MAX, description: `回答裡數字與日期的依據，一個一項，最多 ${MAX} 項。一筆一筆列出來時，只要寫總共幾筆那一項與查的條件，每一行寫「名稱或編號 欄位名稱 數字」，tabloom 會自己對每一筆。查詢的條件照當時用 query_table 查的寫`, items: { type: 'object', additionalProperties: false, required: ['text'], properties: {
      text: { type: 'string', minLength: 1, maxLength: 500, description: '從回答裡一字不改抄下那個數字，連同單位，例如「12 台」；同一個數字出現在好幾個地方、意思不同時多抄幾個字。也可以核對名稱或狀態，要和那一格的內容完全相同' },
      table: { type: 'string', maxLength: 200, description: '從哪張表查的' },
      measure: { type: 'string', maxLength: 60, description: '用 work_measure 算的時候寫算法的名稱，不必寫 table；from、to、filters 照當時的寫，分開算的那一組寫成 filters' },
      recipe: { ...measureRecipe(lenient), description: '用 work_measure 的 recipe 算的時候照當時的寫' },
      from: { type: 'string', maxLength: 10, description: '用 measure 時從哪一天' }, to: { type: 'string', maxLength: 10, description: '用 measure 時到哪一天，包含這一天' },
      id: { type: 'string', maxLength: 1000, description: '數字是某一筆的內容時，寫那一筆的 id，並用 field 說是哪一欄' },
      field: { type: 'string', maxLength: 400, description: '哪個欄位；只算筆數時不必寫' },
      op: { type: 'string', enum: ['count', 'groups', 'sum', 'avg', 'min', 'max', 'checked', 'filled', 'empty'], description: '怎麼算的：count 是符合條件的筆數（沒有寫就是這個），groups 是分成幾組，其他是 field 的合計、平均等。寫 id 時不必寫' },
      filters, match, related, search, days, groupBy, structure: bomClaim(lenient),
      group: { type: 'string', maxLength: 1000, description: '用 groupBy 時，是哪一組，照 query_table 回傳的 group 寫；空白的那一組寫空字串' },
      calc: { type: 'string', enum: Object.keys(CALC), description: `由另外幾項算出來的：${Object.entries(CALC).map(([k, v]) => `${k} 是${v}`).join('；')}。由 tabloom 計算，不必寫 table。text 連同方向一起抄，例如「少 1,200 元」「增加 8%」` },
      of: { type: 'array', maxItems: 10, items: { type: 'integer', minimum: 1, maximum: MAX }, description: '用 calc 時，是 numbers 裡的第幾項，從 1 開始，照順序寫。sum 與 difference 可以寫兩項以上，例如剩下的名額是 [名額, 報名的人, 同行的人]；change 與 share 剛好兩項。每一項都要是直接查到的。文字欄位寫成「5包」的，單位都相同時也能加' },
      given: { type: 'boolean', description: 'true 表示這是使用者說的條件，例如「超過 30 天」的 30 天，不是查到的結果。要在 question 或別項的條件裡找得到；會另外列出，不算核對過' },
    } } },
  } }
}

interface Found { value: CellValue | string[]; f: Field | null; means: string; link: string; sources: Source[]; count?: boolean; structure?: BomFound }

/** 「期限最近的」「最多的那家」：只核對那一筆自己的內容，看不出它是不是「最」。「最近更新」不算。 */
const MOST = /最(?:近|早|晚|高|低|大|小|多|少|貴|便宜|久)(?!更新|改|確認|新增|一次|幾|有人|也|可以)/
const KEYED: Op[] = ['count', 'groups']
/** 照依據重新查一次。權限、找不到時怎麼說，都和 query_table、get_row 完全一樣。 */
async function look(reader: Reader, claim: Claim): Promise<Found> {
  const { table, id, field, op = field === undefined ? 'count' : undefined, group, filters, match, related, search, days, groupBy } = claim
  if (table === undefined) throw new UserError('沒有寫依據：從資料查到的要寫 table，由另外幾項算出來的要寫 calc 與 of，使用者說的條件要寫 given。')
  if (claim.structure) { const structure = await checkBom(reader, table, claim.structure, claim.text); const { value, means, link, sources } = structure; return { value, f: null, means, link, sources, count: !['unused', 'loop'].includes(claim.structure.what ?? ''), structure } }
  const known = find(reader.cat, table), fieldOf = (name: string) => known.fields.find((f) => f.name === name) ?? null
  if (id !== undefined) {
    if (field === undefined) throw new UserError('有寫 id 時，要用 field 說是哪一欄。')
    const row = await getRecord(reader, table, id)
    if (!(field in row.values)) throw new UserError(`「${table}」沒有「${field}」這個欄位，或沒有開放給你看。`, 404)
    return { value: row.values[field]!, f: fieldOf(field), means: `「${table}」id 是「${id}」那一筆的「${field}」`, link: row.link ?? reader.link(table), sources: row.sources }
  }
  // 條件剛好只找到一筆時，說的就是那一筆。
  if (op === undefined && !groupBy && filters?.length) {
    const r = await queryTable(reader, table, { filters, match, related, search, days, limit: 1 }, true) as { total: number; rows: { id: string | null }[] }
    if (r.total === 1 && r.rows[0]!.id !== null) return look(reader, { text: claim.text, table, id: r.rows[0]!.id, field })
  }
  if (op === undefined) throw new UserError(`「${field}」要說是哪一筆的（寫 id），還是怎麼算的（寫 op，例如 sum）。`)
  if (!KEYED.includes(op) && field === undefined) throw new UserError(`${op} 要用 field 說是哪一欄。`)
  if (group !== undefined && !groupBy) throw new UserError('有寫 group 時，也要寫 groupBy。')
  if (op === 'groups' && !groupBy) throw new UserError('groups 要用 groupBy 說依哪個欄位分組。')
  if (groupBy && group === undefined && op !== 'groups') throw new UserError('用 groupBy 時，要用 group 說是哪一組；問的是分成幾組時，op 寫 groups。')
  const q: DataQuery = { filters, match, related, search, days, ...(!KEYED.includes(op) && { totals: [{ field: field!, op: op as Total }] }) }
  const f = KEYED.includes(op) ? null : days?.some((d) => d.name === field) ? { name: field!, kind: 'number' } as Field : asNumber(fieldOf(field!) ?? { name: field!, kind: 'text' } as Field, op!)
  const count = !['sum', 'avg', 'min', 'max'].includes(op), key = `${op}(${field})`
  if (!groupBy) {
    const r = await queryTable(reader, table, { ...q, limit: 0 }, true) as { total: number; summary: string; quotes?: string[]; totals?: Record<string, CellValue>; link: string; sources: Source[] }
    return { value: f ? r.totals![key]! : r.total, f, count, means: r.quotes?.[0] ?? r.summary.split('。')[0]!, link: r.link, sources: r.sources }
  }
  /** 問的是其中一組時，連結打開就只有那一組。 */
  const only = (r: { link: string; sources: Source[] }, key: string) => {
    const by = known.fields.find((x) => x.name === groupBy.field), more = by && (match !== 'any' || !filters?.length) && groupFilter(by, key, groupBy.every)
    if (!more) return { link: r.link, sources: r.sources }
    const link = reader.link(table, undefined, answerCode({ ...q, match: 'all', filters: [...filters ?? [], ...more] }))
    return { link, sources: r.sources.map((s) => (s.table === table ? { ...s, link } : s)) }
  }
  for (let offset = 0; ;) {
    const r = await queryTable(reader, table, { ...q, groupBy, limit: 500, offset }, true) as { groupCount: number; summary: string; groups: { group: CellValue; count: number; totals?: Record<string, CellValue> }[]; nextOffset?: number; link: string; sources: Source[] }
    if (op === 'groups') return { value: r.groupCount, f: null, count: true, means: r.summary.split('。')[0]!, link: r.link, sources: r.sources }
    const g = r.groups.find((x) => String(x.group ?? '') === group)
    if (g) return { value: f ? g.totals![key]! : g.count, f, count, means: `${r.summary.split('。')[0]}，其中「${group || '空白'}」這一組的${f ? `「${field}」${op}` : '筆數'}`, ...only(r, group ?? '') }
    if (r.nextOffset === undefined) throw new UserError(`分組的結果裡沒有「${group}」這一組。`)
    offset = r.nextOffset
  }
}

const UNITS: [RegExp, number][] = [[/^百萬/, 6], [/^千萬/, 7], [/^萬/, 4], [/^億/, 8], [/^千/, 3]]
/** 欄位的單位：畫面上設定的，或說明裡寫的「萬元」「單位：千元」。 */
const unitOf = (f: Field | null) => f?.look?.unit ?? /(?:^|單位[是為：:\s]*)((?:百萬|千萬|萬|億|千)[元塊])/.exec(f?.note ?? '')?.[1]
const sameToken = (t: Token, u: Token) => t.kind === u.kind && t.int === u.int && t.exp === u.exp && t.percent === u.percent && JSON.stringify(t.date) === JSON.stringify(u.date)
/** 「4 月」「4/8」說的是「2026-04-08」。 */
const within = ({ date: a }: Token, { date: b }: Token) => !!a && !!b && a.m === b.m && (a.y ?? b.y) === b.y && (a.d ?? b.d) === b.d
const LESS = /[少減降低跌縮]|不到|不如/, MORE = /[多增升高漲]|超過/

/** 沒有對上時回傳 null。 */
function compare(text: string, tokens: Token[], { value, f, count }: Found): 'exact' | 'rounded' | 'part' | null {
  const same = (x: string) => plainText(x).replace(/\s+/g, '') === text.replace(/\s+/g, '')
  if (value === null) return null
  if (Array.isArray(value)) return value.some(same) ? 'exact' : null
  if (typeof value === 'string' && (f?.kind.startsWith('date') || /^\d{4}-\d\d-\d\d/.test(value))) {
    const [date] = tokens
    if (tokens.length !== 1 || date!.kind !== 'date') return same(value) ? 'exact' : null
    // 資料庫給的時間可能是世界標準時間，換成這裡的時間也對得上才不會誤擋。
    const here = f?.kind === 'datetime' && value.includes('T') ? [value, `${dayOf(value)}T${new Date(value).toTimeString().slice(0, 5)}`] : [value]
    return here.some((v) => sameDate(date!, v)) ? 'exact' : null
  }
  const actual = typeof value === 'boolean' ? null : decimal(value)
  if (actual === null || (f && f.kind !== 'number' && !count)) {
    if (same(String(value))) return 'exact'
    // 數字存在文字欄位裡時，草稿會多寫單位。
    if (actual && tokens.length === 1 && matches(tokens[0]!, actual) === 'exact') return 'exact'
    return typeof value === 'string' && f?.kind === 'longtext' && placesOf(plainText(value), text).length ? 'part' : null
  }
  const [n] = tokens
  if (!n || n.kind !== 'number') return null
  const style = f?.look?.style, unit = unitOf(f)
  if (n.percent) {
    if (count) return null
    if (style === 'ratio') return matches(n, shift(actual, 2))
    if (style === 'percent' || style === 'bar' || unit === '%') return matches(n, actual)
    // 看不出這一欄的 0.25 是不是 25% 時，兩種寫法都收。
    return matches(n, actual) ?? matches(n, shift(actual, 2))
  }
  // 欄位的單位是「萬元」時，120 就是一百二十萬。
  const by = UNITS.find(([u]) => unit && u.test(unit))?.[1] ?? 0
  return (by ? matches(n, shift(actual, by)) ?? (n.scaled ? null : matches(n, actual)) : matches(n, actual))
}

const shownValue = ({ value, f, count }: Found) => (value === null ? '空白' : Array.isArray(value) ? value.join('、') : f?.kind === 'number' && !count && typeof value !== 'boolean' ? numberText(f, value) : String(value))
const datesIn = (claim: Claim) => [claim.filters, ...(claim.related ?? []).map((r) => r.filters)].flatMap((list) => (list ?? []).flatMap((x) => {
  const day = String(x.value ?? '').slice(0, 10)
  if (!/^\d{4}-\d\d-\d\d$/.test(day)) return []
  // 「12 月底以前」查的是早於 1/1，草稿會寫 12/31。
  return x.op === 'lt' ? [day, new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10)] : [day]
})).concat(claim.group && /^\d{4}-\d\d-\d\d/.test(claim.group) ? [claim.group] : []).concat((claim.days ?? []).flatMap((d) => [d.from, d.to].filter((x) => /^\d{4}-\d\d-\d\d/.test(x))))

interface Problem { text: string; why: string; actual?: string; means?: string; /** 只寫了哪張表，沒有說是哪一筆或怎麼算的：它是草稿的哪幾個數字。 */ loose?: Token[] }

/** 列出好幾筆時，每一筆的名稱與編號、每一個數字與日期欄位。 */
interface Listed { table: string; rows: { link: string; names: string[]; cells: { field: string; value: string | number }[] }[]; fields: string[] }
/** 一份草稿最多拿這麼多筆來對；更多的照舊要寫出是哪一筆。 */
const LISTED = 200
async function listed(reader: Reader, { table: name, filters, match, related, search, days }: Claim): Promise<Listed | null> {
  const table = find(reader.cat, name!), links = table.fields.filter((f) => f.kind === 'link' && f.linkTable && !f.lookup)
  const codes = links.flatMap((f) => { const to = reader.cat.tables.find((t) => t.name === f.linkTable); return to ? codesOf(to).filter((c) => canLookUp(to.fields.find((x) => x.name === c)!)).map((c) => `${f.name}.${c}`) : [] })
  const own = table.fields.filter((f) => f.name === table.labelField || codesOf(table).includes(f.name)), counted = table.fields.filter((f) => (f.kind === 'number' || f.kind === 'date') && !f.primaryKey)
  if (!own.length && !links.length) return null
  const names = [...own, ...links].map((f) => f.name).concat(codes)
  const r = await queryTable(reader, name!, { filters, match, related, search, days, fields: [...new Set([...names, ...counted.map((f) => f.name)])], limit: LISTED }) as { total: number; rows: { link: string; values: Record<string, CellValue> }[] }
  if (r.total > LISTED) return null
  return { table: name!, fields: counted.map((f) => f.name), rows: r.rows.map(({ link, values }) => ({ link, names: names.flatMap((n) => { const v = values[n]; return typeof v === 'string' && v.trim().length > 1 ? [plainText(v).trim()] : [] }),
    cells: counted.flatMap((f) => { const v = values[f.name]; return typeof v === 'number' || typeof v === 'string' ? [{ field: f.name, value: v }] : [] }) })) }
}

export async function checkAnswer(caller: Caller, { answer: written, question = '', numbers = [] }: CheckRequest) {
  const answer = plainText(written), asked = plainText(question)
  let tokens = tokensIn(answer)
  const texts = numbers.map((c) => plainText(c.text).trim())
  const covered = new Set<Token>(), problems: Problem[] = [], notChecked: { text: string; why: string }[] = []
  const found: (Found | null)[] = numbers.map(() => null), good = numbers.map(() => false)
  const checked: { text: string; actual: string; means: string; link: string; note?: string }[] = []

  /** 這一項說的是草稿裡的哪幾個數字；說不清楚時回傳原因。 */
  const locate = (i: number, one: boolean): Token[] | string => {
    const text = texts[i]!, places = placesOf(answer, text)
    if (!places.length) return '草稿裡找不到這段文字，請一字不改從草稿抄。'
    if (places.length > 1 && /^[\d,.\s%-]+$/.test(text)) return `這個數字在草稿裡出現 ${places.length} 次，看不出是哪一個，請連同單位或前後的字一起抄。`
    const inside = places.map((p) => tokens.filter((t) => t.start >= p && t.end <= p + text.length))
    if (one && inside.some((x) => x.length !== 1)) {
      const number = inside.map((x) => x.filter((t) => t.kind === 'number'))
      if (number.some((x) => x.length !== 1)) return inside.some((x) => x.length > 1) ? '一項只能核對一個數字，請分成好幾項。' : '這段文字裡看不出完整的數字，請連同單位（例如「萬」）一起抄。'
      return number.flat()
    }
    return inside.flat()
  }

  // 先照依據查。資料庫回報錯誤之後，同一次讀取就不能再用，所以從下一項重新開始。
  const errors: (string | null)[] = numbers.map(() => null)
  for (const [i, { measure, recipe, from, to, filters }] of numbers.entries()) if (measure !== undefined || recipe) {
    try {
      const r = await caller.measures!.work({ name: measure, recipe, from, to, filters }) as { value: CellValue; unit?: string; how: string; summary: string; link: string; sources: Source[] }
      found[i] = { value: r.value, f: { name: measure ?? '', kind: 'number', ...(r.unit && { look: { unit: r.unit } }) } as Field, means: `${r.summary}算法：${r.how}`, link: r.link, sources: r.sources }
    } catch (e) { const said = e instanceof UserError ? e : explainPgError(e); if (!said) throw e; errors[i] = said.message }
  }
  for (let i = 0; i < numbers.length;) {
    await caller.read(async (reader) => {
      // 一份草稿常常只問一兩張表，同一張表的負責人只查一次。
      const known = new Map<string, ReturnType<Reader['care']>>()
      const once: Reader = { ...reader, care: (t) => { const k = known.get(t.name) ?? reader.care(t); known.set(t.name, k); return k } }
      while (i < numbers.length) {
        const at = i++, claim = numbers[at]!
        if (claim.given || claim.calc || claim.measure !== undefined || claim.recipe) continue
        try { found[at] = await look(once, claim) } catch (e) {
          const said = e instanceof UserError ? e : explainPgError(e)
          if (!said) throw e
          errors[at] = said.message
          if (!(e instanceof UserError)) return
        }
      }
    })
  }

  // 一筆一筆列出來時，不必每一格都寫依據：寫了查的是哪幾筆，就照同一行前面的名稱或編號找到那一筆來對。
  const plain = (c: Claim) => c.table !== undefined && c.id === undefined && !c.structure && !c.groupBy && !c.calc && !c.given, lists: Listed[] = []
  const wanted = new Map(numbers.filter((c, i) => plain(c) && !errors[i]).map((c) => [JSON.stringify([c.table, c.filters ?? [], c.match, c.related, c.search, c.days]), c]))
  if (wanted.size && tokens.length) await caller.read(async (reader) => { for (const c of [...wanted.values()].slice(0, 6)) { const l = await listed({ ...reader, used: undefined }, c); if (l) lists.push(l) } }).catch((e) => { if (!(e instanceof UserError) && !explainPgError(e)) throw e })
  const called = [...new Set(lists.flatMap((l) => l.rows.flatMap((r) => r.names)))]

  // 「軸承 6203」「葉輪 200」是名稱，裡面的數字不是在說有幾個。
  const inNames = [...new Set(found.flatMap((f) => f?.structure?.names ?? []).map((n) => plainText(n).trim()).concat(called))].filter((n) => /\d/.test(n) && /\D/.test(n)).flatMap((n) => placesOf(answer, n).map((at) => [at, at + n.length] as const))
  tokens = tokens.filter((t) => !inNames.some(([from, to]) => t.start >= from && t.end <= to))

  const settle = (i: number, how: ReturnType<typeof compare>, where: Token[], actual: string, means: string, link: string) => {
    for (const t of where) covered.add(t)
    const only = plain(numbers[i]!) && numbers[i]!.op === undefined && numbers[i]!.field === undefined
    if (!how) return void problems.push({ text: numbers[i]!.text, why: only ? '和查到的不一樣：沒有寫 field 與 op，所以比的是筆數。要核對某一欄的合計，加上 field 與 op，例如 field 金額、op sum；要核對某一筆的內容，加上 id 與 field。' : '和查到的不一樣。', actual, means, ...(only && { loose: where }) })
    good[i] = true
    checked.push({ text: numbers[i]!.text, actual, means, link, ...(how === 'rounded' && { note: '四捨五入以後相同，請寫「約」' }), ...(how === 'part' && { note: '這段文字只是那一格的一部分，請看整句的意思有沒有一樣' }) })
  }
  numbers.forEach((claim, i) => {
    if (claim.given || claim.calc) return
    const fail = (why: string) => { problems.push({ text: claim.text, why }); const w = locate(i, false); if (Array.isArray(w)) for (const t of w) covered.add(t) }
    if (errors[i]) return fail(errors[i]!)
    const f = found[i]!, isNumber = f.count || typeof f.value === 'number' || f.f?.kind === 'number'
    const where = locate(i, isNumber && f.value !== null)
    if (typeof where === 'string') {
      const all = locate(i, false), at = problems.length
      fail(where)
      if (plain(claim) && claim.op === undefined && claim.field === undefined && Array.isArray(all)) problems[at]!.loose = all
      return
    }
    settle(i, compare(texts[i]!, isNumber || where.length > tokensIn(texts[i]!).length ? where.slice(0, tokensIn(texts[i]!).length || 1) : where, f), where, shownValue(f), f.means, f.link)
  })

  // 由另外幾項算出來的，用查到的值算，不用草稿寫的。算出來的不能再拿來算。
  numbers.forEach((claim, i) => {
    if (!claim.calc || claim.given) return
    const fail = (why: string) => { problems.push({ text: claim.text, why }); const w = locate(i, false); if (Array.isArray(w)) for (const t of w) covered.add(t) }
    const parts = (claim.of ?? []).map((n) => found[n - 1] ?? null), many = claim.calc === 'sum' || claim.calc === 'difference'
    if (many ? parts.length < 2 : parts.length !== 2) return fail(`of 要寫${many ? '兩項以上' : '兩項'}直接從資料查到的，從 1 開始數。`)
    if (!parts.every((p) => p !== null)) return fail('of 裡有不是直接從資料查到的。算出來的不能再拿來算，請把要加或要減的每一項都直接寫在 of。')
    if (new Set(claim.of ?? []).size !== parts.length) return fail('of 裡同一項寫了兩次。')
    const a = parts[0]!
    if (!claim.of!.every((n) => good[n - 1])) return fail('它用到的數字還沒對上，請先改好那些。')
    const read = parts.map((p) => amountOf(p.value)), all = read.map((v) => v?.n ?? NaN), [x, y] = all as [number, number], units = [...new Set(read.map((v) => v?.unit ?? ''))]
    if (parts.some((p, n) => p.value === null || Array.isArray(p.value) || !Number.isFinite(all[n]!))) return fail('它用到的不是數字，不能這樣算。')
    if (units.length > 1) return fail(`單位不一樣（${units.map((u) => u || '沒寫單位').join('、')}），不能算在一起。同一種單位的分開算，並說出來。`)
    if (!many && y === 0) return fail('要除的數字是 0，算不出百分比。')
    const where = locate(i, true)
    if (typeof where === 'string') return fail(where)
    const result = claim.calc === 'sum' ? all.reduce((s, v) => s + v, 0) : claim.calc === 'difference' ? all.slice(1).reduce((s, v) => s - v, x) : claim.calc === 'share' ? x / y * 100 : (x - y) / y * 100
    const [n] = where, percent = !many, signed = claim.calc === 'change' || (claim.calc === 'difference' && parts.length === 2), means = `${CALC[claim.calc]}：${parts.map(shownValue).join('、')}`
    const actual = `${Number(result.toFixed(2))}${percent ? '%' : ''}`, real = decimal(Number(result.toPrecision(12)))!
    if (percent !== n!.percent) return settle(i, null, where, actual, means, a.link)
    // 「少 5 件」寫的是 5，方向看前後的字；寫反了比數字錯更糟。
    const line = answer.slice(Math.max(0, n!.start - 12), n!.end + 6), said = texts[i]!, near = LESS.test(said) || MORE.test(said) ? said : line
    const wrongWay = signed && n!.int >= 0n && result !== 0 && (result < 0 ? !LESS.test(near) && MORE.test(near) : LESS.test(near) && !MORE.test(near))
    if (wrongWay) return fail(`方向寫反了：${means}，應該是${result < 0 ? '少' : '多'}了 ${actual.replace('-', '')}。`)
    settle(i, matches(n!, n!.int >= 0n && signed && result < 0 ? { int: -real.int, exp: real.exp } : real), where, actual, means, a.link)
  })

  const conditions = numbers.flatMap((c, i) => (good[i] ? [...(c.filters ?? []), ...(c.related ?? []).flatMap((r) => r.filters ?? [])].map((x) => plainText(String(x.value ?? ''))) : []))
  numbers.forEach((claim, i) => {
    if (!claim.given) return
    const where = locate(i, false), text = texts[i]!
    if (typeof where === 'string') return void problems.push({ text: claim.text, why: where })
    for (const t of where) covered.add(t)
    const same = sameToken
    const from = [asked, ...conditions].flatMap(tokensIn)
    if (!where.length || !where.every((t) => from.some((u) => same(t, u))) && !asked.includes(text)) return void problems.push({ text: claim.text, why: '在使用者的問題和查詢的條件裡都找不到，不能當成他說的。是查到的就要寫依據。' })
    notChecked.push({ text: claim.text, why: '使用者說的條件' })
  })

  // 「做 50 台」的 50 已經寫在依據裡，不必再寫一次。
  for (const [i, f] of found.entries()) if (f?.structure && good[i] && f.structure.made !== '1') for (const t of tokens) {
    if (covered.has(t) || t.kind !== 'number' || t.percent || matches(t, decimal(f.structure.made)!) !== 'exact' || !tokensIn(asked).some((u) => sameToken(t, u))) continue
    covered.add(t); notChecked.push({ text: t.text, why: '使用者說的條件' })
  }

  // 列出好幾種各幾個時，照寫在前面的名稱核對；查的是好幾份時分不出是哪一份，就不自動核對。
  const whole = found.flatMap((f, i) => (f?.structure && good[i] ? [f.structure] : []))
  if (whole.length && new Set(whole.map((s) => s.same)).size === 1) {
    const { totals, link } = whole[0]!, places = totals.flatMap((p) => p.names.flatMap((n) => { const name = plainText(n).trim(); return placesOf(answer, name).map((at) => ({ p, at, end: at + name.length })) }))
    for (const t of tokens) {
      if (covered.has(t) || t.kind !== 'number' || t.percent) continue
      // 同一個位置有「軸承」和「軸承 6203」時，用比較長的。
      const near = places.filter((x) => x.end <= t.start && !/[。；;\n]/.test(answer.slice(x.end, t.start)) && !tokens.some((o) => o !== t && o.start >= x.end && o.end <= t.start)).toSorted((a, b) => b.end - a.end || a.at - b.at)[0]
      const how = near && matches(t, decimal(near.p.total)!)
      if (!near || !how) continue
      covered.add(t)
      checked.push({ text: answer.slice(near.at, t.end), actual: near.p.total, means: near.p.means, link, ...(how === 'rounded' && { note: '四捨五入以後相同，請寫「約」' }) })
    }
  }

  // 草稿裡的這個數字，是同一行前面寫的那一筆的哪一格。
  const spots = lists.flatMap((l) => l.rows.flatMap((r) => r.names.flatMap((n) => placesOf(answer, n).map((at) => ({ l, r, at, end: at + n.length })))))
  /** 一段文字裡最後提到的欄位；「安全庫存」不算提到「庫存」。 */
  const fieldIn = (said: string, fields: string[]) => fields.flatMap((f) => placesOf(said, plainText(f)).map((at) => ({ f, at, end: at + plainText(f).length }))).toSorted((a, b) => b.end - a.end || a.at - b.at)[0]?.f
  const cellOf = (t: Token) => {
    const from = answer.lastIndexOf('\n', t.start - 1) + 1, before = spots.filter((s) => s.at >= from && s.end <= t.start && !/[。;]/.test(answer.slice(s.end, t.start)))
    for (const l of lists) {
      const mine = before.filter((s) => s.l === l).toSorted((a, b) => b.end - a.end || a.at - b.at)
      if (!mine.length) continue
      // 從最近的名稱往前一個一個縮小，「A-11 葉輪組」兩個都要對得上。
      let rows = new Set(mine.filter((s) => s.end === mine[0]!.end && s.at === mine[0]!.at).map((s) => s.r))
      for (const { at, end } of mine) { const both = new Set(mine.filter((s) => s.at === at && s.end === end && rows.has(s.r)).map((s) => s.r)); if (both.size) rows = both }
      const field = fieldIn(answer.slice(mine[0]!.end, t.start), l.fields) ?? (l.fields.length === 1 ? l.fields[0] : fieldIn(asked, l.fields))
      const cells = [...rows].map((r) => r.cells.find((c) => c.field === field))
      if (!field || !cells.length || !cells.every((c) => c && (t.kind === 'date' ? typeof c.value === 'string' && /^\d{4}-/.test(c.value) && sameDate(t, c.value) : t.kind === 'number' && !t.percent && decimal(c.value) && matches(t, decimal(c.value)!) === 'exact'))) continue
      const r = [...rows][0]!
      return { text: answer.slice(mine[0]!.at, t.end), actual: String(cells[0]!.value), means: `「${l.table}」的「${r.names[0]}」那一筆的「${field}」`, link: r.link }
    }
    return null
  }
  for (const p of [...problems]) {
    if (!p.loose) continue
    const cells = p.loose.filter((t) => tokens.includes(t)).map(cellOf), name = plainText(p.text).trim()
    // 抄來的只是名稱或編號，表裡有這一筆。
    if (!cells.length ? !called.some((n) => n === name || name.includes(n)) : !cells.every(Boolean)) continue
    problems.splice(problems.indexOf(p), 1)
    checked.push(...cells.length ? cells.map((c) => c!) : [{ text: p.text, actual: p.text, means: '表裡有這一筆', link: spots.find((s) => name.includes(answer.slice(s.at, s.end)))?.r.link ?? '' }])
  }
  for (const p of problems) delete p.loose
  for (const t of tokens) {
    if (covered.has(t)) continue
    const cell = cellOf(t)
    if (cell) { covered.add(t); checked.push(cell) }
    else if (/^\s*張表/.test(answer.slice(t.end)) && /[這那以]上?$/.test(answer.slice(0, t.start))) { covered.add(t); notChecked.push({ text: t.text, why: '說的是用到幾張表' }) }
    else if (/^\s*筆/.test(answer.slice(t.end)) && found.some((f, i) => good[i] && f?.count && typeof f.value === 'number' && matches(t, decimal(f.value)!) === 'exact')) { covered.add(t); notChecked.push({ text: t.text, why: '前面核對過的筆數' }) }
  }

  const sources = [...new Map(found.flatMap((f) => f?.sources ?? []).map((s) => [s.table, s])).values()]
  // 查詢條件裡的日期，以及照抄來源說明（cite、cautions）裡的日期與天數，不必一個一個寫依據。
  // 沒有數字要核對的回答（例如查不到）也會附上來源那一行，所以草稿裡寫了「來源：「表」」的表也算。
  const named = [...new Set([...answer.matchAll(/來源[:：]\s*「([^」\n]{1,200})」/g)].map((m) => m[1]!))].filter((n) => !sources.some((s) => s.table === n)).slice(0, 5)
  const also: Source[] = []
  for (const table of named) await caller.read(async (reader) => { also.push(...(await queryTable(reader, table, { limit: 0 }) as { sources: Source[] }).sources) }).catch((e) => { if (!(e instanceof UserError) && !explainPgError(e)) throw e })
  /** 剛好是前面兩項相減或相除的結果時，直接寫出怎麼補。 */
  const byTwo = (t: Token) => {
    const plainNumber = (i: number) => { const v = found[i]?.value; return good[i] && !numbers[i]!.calc && v !== null && !Array.isArray(v) && typeof v !== 'boolean' && decimal(v!) ? Number(v) : null }
    const near = answer.slice(Math.max(0, t.start - 12), t.end + 6), less = LESS.test(near) && !MORE.test(near)
    if (t.kind === 'number') for (const a of numbers.keys()) for (const b of numbers.keys()) {
      const x = plainNumber(a), y = plainNumber(b)
      if (a === b || x === null || y === null) continue
      const calc = !t.percent ? (less ? x < y : x > y) && matches(t, decimal(Number(Math.abs(x - y).toPrecision(12)))!) && 'difference' : y !== 0 && matches(t, decimal(Number((x / y * 100).toPrecision(12)))!) && 'share'
      if (calc) return `它和第 ${a + 1} 項${calc === 'share' ? '占' : '減'}第 ${b + 1} 項的結果一樣，是這樣算的就在 numbers 加上 {"text":"連同前後的字一起抄","calc":"${calc}","of":[${a + 1},${b + 1}]}；`
    }
    return '由兩個查到的數字相減或相除的，用 calc 與 of 說是哪兩項；'
  }
  // 問的是今年，查的時候卻沒有寫日期的。
  const undated: string[] = [], loose = [...new Set(numbers.flatMap((c, i) => (found[i] && c.table !== undefined && c.id === undefined && !c.structure ? [c.table] : [])))]
  await caller.read(async (reader) => { for (const name of loose) { const t = find(reader.cat, name); if (numbers.every((c) => c.table !== name || !spanAsked(t, c))) undated.push(...(await gapsThisYear(reader, t, asked)).cautions.map((c) => `「${name}」${c}`)) } })
  const dates = numbers.flatMap((c, i) => (good[i] ? datesIn(c) : [])), quoted = [...[...sources, ...also].map((s) => s.cite), ...undated].flatMap((s) => tokensIn(plainText(s)))
  for (const t of tokens) {
    if (covered.has(t)) continue
    const line = answer.slice(answer.lastIndexOf('\n', t.start - 1) + 1, answer.indexOf('\n', t.end) < 0 ? undefined : answer.indexOf('\n', t.end))
    if (t.kind === 'date' && dates.some((d) => sameDate(t, d))) notChecked.push({ text: t.text, why: '查詢條件裡的日期' })
    else if (/來源|更新|確認|告示|草稿|過期|太舊|負責/.test(line) && quoted.some((u) => sameToken(t, u)) || t.kind === 'date' && /[紀記]錄|沒有?記/.test(line) && quoted.some((u) => within(t, u))) notChecked.push({ text: t.text, why: '來源說明裡的內容' })
    else problems.push({ text: t.text, why: `沒有附依據。在「${answer.slice(Math.max(0, t.start - 10), t.end + 10).replace(/\s+/g, ' ').trim()}」。查到的請補上依據；${byTwo(t)}不是資料就改寫成不用數字的說法。` })
  }

  // 從一串裡挑錯一筆時，那一筆自己的日期與數字都對，所以「最」要另外查一次。
  // 「最低量」這種欄位名稱不算。
  const fields = MOST.test(answer) ? await caller.read(({ cat }) => numbers.flatMap((c) => cat.tables.find((t) => t.name === c.table)?.fields.map((f) => f.name) ?? []).filter((n) => MOST.test(n))) : []
  const most = MOST.exec(fields.reduce((t, n) => t.replaceAll(n, ' '), answer))?.[0]
  if (most && numbers.some((c) => c.table) && !numbers.some((c) => ['min', 'max'].includes(c.op ?? '') || c.groupBy || c.measure !== undefined || c.recipe || c.structure))
    problems.push({ text: most, why: `只核對了那一筆的內容，沒有核對它是不是「${most}」。把那個數字或日期的依據改成 table、field、op 寫 min（最早、最小）或 max（最晚、最大），filters 寫他問的條件；是好幾筆加起來比的，用 groupBy。` })

  const cautions = [...new Set(sources.flatMap((s) => s.cautions.map((c) => `「${s.table}」${c}`)).concat(undated))]
  const ok = !problems.length
  return {
    ok,
    message: !ok ? `有 ${problems.length} 處對不上或沒有依據，先不要送出。照 problems 改成 actual 的內容或補上依據，再核對一次。已經查到的數字不要因為被退回就拿掉，他問的就要回答；資料裡真的沒有的才拿掉並說查不到。`
      : checked.length ? `核對的 ${checked.length} 項都和現在的資料相同。請確認每一項的 means 就是使用者問的，再把 cite 附在最後，照這份草稿送出；核對之後不要再加別的話，例如提醒哪一筆還沒改，要加就先查。` : tokens.length ? '草稿裡只有條件或來源的日期，沒有查到的數字可以核對。' : '草稿裡沒有數字，所以沒有核對任何內容。',
    ...(problems.length > 0 && { problems }), checked, ...(notChecked.length > 0 && { notChecked }),
    ...(sources.length > 0 && { cite: sources.map((s) => s.cite).join('\n'), sources }), ...(cautions.length > 0 && { mustSay: cautions }),
    notCovered: '只核對數字與日期是不是等於依據查到的結果。文字的說法、原因與建議沒有核對；「全部」「大多」「一筆」這類說法、依據是不是使用者問的那一件事，也看不出來。「EQ-005」這種編號裡的數字不算數字，要核對編號就整個抄進 text。',
  }
}
