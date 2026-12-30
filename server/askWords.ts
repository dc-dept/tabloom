// 「問問看」的內建規則看得懂的說法：數字、日期與常見的概念。都是一般的中文說法，不含任何一張表的內容。

export interface Span { from: number; to: number }

export const USED = '\u0000'
export const escape = (s: string) => s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')

/** X.2、x2、X-2 都算同一個；英文數字前後不能還有字，免得 Y.2 對到 Y.25。 */
export function pattern(raw: string) {
  const text = raw.normalize('NFKC').trim()
  const body = [...text.replace(/[\s.\-_/]+/g, '')].map(escape).join('[\\s.\\-_/]*')
  if (!body) return null
  return new RegExp(`${/^[a-z0-9]/i.test(text) ? '(?<![a-z0-9]|\\d\\.)' : ''}${body}${/[a-z0-9]$/i.test(text) ? '(?![a-z0-9]|\\.\\d)' : ''}`, 'gi')
}

/** 問題裡還沒用到的內容；用過的換成記號，位置才不會跑掉。 */
export class Text {
  rest: string
  readonly all: string
  /** 「有沒有」只是在問，不是「沒有」。 */
  constructor(question: string) { this.all = this.rest = question.replace(/(.)不(?=\1)/g, '  ').replace(/有沒有|有無|是不是|能不能|可不可以|要不要|會不會/g, (w) => ' '.repeat(w.length)) }
  /** 找出 words 出現的位置，並標成用過。 */
  take(words: string) { const re = pattern(words); return re ? this.eat(re) : [] }
  /** 所有符合的地方都標成用過。 */
  eat(re: RegExp): (Span & { m: RegExpExecArray })[] {
    const hits = [...this.rest.matchAll(new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`))].filter((m) => m[0]).map((m) => ({ from: m.index, to: m.index + m[0].length, m }))
    for (const h of hits) this.use(h.from, h.to)
    return hits
  }
  use(from: number, to: number) { this.rest = this.rest.slice(0, from) + USED.repeat(to - from) + this.rest.slice(to) }
}

/** 夾在中文裡的英文單字；型號與表格裡本來就有的字不換。 */
const ENGLISH: [string, string][] = [
  ['out of stock', '沒庫存'], ['in stock', '有庫存'], ['big deals?', '訂單'], ['total amount', '總金額'], ['price range', '售價'], ['unit price', '單價'], ['stock|inventory', '庫存'], ['orders?|deals?', '訂單'], ['customers?|clients?|accounts?', '客戶'],
  ['products?|items?', '產品'], ['total', '總共'], ['amount', '金額'], ['cancel(?:l?ed)?', '取消'], ['shipped', '已出貨'], ['ship|delivery', '出貨'], ['quotes?|quotations?', '報價'], ['water\\s*-?proof', '防水'], ['touch\\s*screen|touch', '觸控'],
  ['status', '狀態'], ['regions?|areas?', '地區'], ['budget', '預算'], ['visit(?:ed)?', '拜訪'], ['list', '列'], ['sales', '業務'], ['price|pricing', '售價'], ['delay(?:ed)?|overdue', '逾期'], ['urgent|rush', '急件'],
  ['outdoors?', '戶外'], ['office', '辦公室'], ['factory', '工廠'], ['school', '學校'], ['monitors?|displays?', '螢幕'], ['laptops?|notebooks?', '筆電'], ['projectors?', '投影機'], ['printers?', '印表機'], ['handle|owner', '負責'],
  ['average|avg', '平均'], ['models?', '型號'], ['size', '尺寸'], ['weight', '重量'], ['category|type', '類別'], ['follow(?:\\s*up)?|check', '追一下'], ['key(?:\\s*in)?', '下'], ['contracts?|sign(?:ed)?', '簽約'], ['notes?|remarks?', '備註'], ['return(?:ed)?', '歸還'],
]
export function plainWords(question: string, known: string[]) {
  const names = known.join('\n').toLowerCase()
  let s = question.replace(/庫[純村純]|褲存/g, '庫存').replace(/說名書/g, '說明書').replace(/\btop\s*(\d{1,2})\b/gi, '前$1名').replace(/(?<![a-z0-9.-])(\d{2,}(?:\.\d+)?)\s*k(?![a-z0-9])/gi, (_, n: string) => String(Number(n) * 1000))
  // 「十四吋」「六十天」
  s = s.replace(/(?<![一二兩三四五六七八九十百千萬])((?:[一二兩三四五六七八九]?十[一二三四五六七八九]?|[一二兩三四五六七八九]百[一二兩三四五六七八九]?十?[一二三四五六七八九]?))(?=\s*(?:吋|公斤|天|台))/g, (w) => String(parseNumber(w) ?? w))
  for (const [en, zh] of ENGLISH) s = s.replace(new RegExp(`(?<![a-z0-9\\-])\\s*(?<![a-z0-9\\-])(?:${en})(?![a-z0-9\\-])(?:\\s*(?=[^\\sa-z0-9]))?`, 'gi'), (w) => (names.includes(w.trim().toLowerCase()) ? w : zh))
  return s
}

// ---- 否定 ----

const NO = '不要算|不用算|不需要|不要求|不支援|不包含|不要|不用|不必|不是|不含|不能|不可以?|不在|不屬於|無需|除了|不算|不計|不列|去掉|扣掉|扣除|排除|撇除|還沒有?|尚未|(?<!了)沒有?|未|非|免|無|不'
const NOT_BEFORE = new RegExp(`(${NO})(?:有|做|支援|在|用在|用於|被|正式|完成|適合|(?:能|想|可以)?(?:拿去|拿來|(?:拿去|用來|去)(?:開|做|辦|當)?|拿到?|放在?|帶到|帶去|擺在?|走到|到)|(?:跟|和|與)(?:我們|咱們|你們))?\\s*(?:[a-z0-9.]+\\s*[和跟與及、/]\\s*)*$`, 'i')
// 後面還接著別的字時，否定的是那個字：「X.2 不需要觸控」不是不要 X.2，「X.2 不要」才是。
const NOT_AFTER = /^(?:[^,，。;；?？其]{0,12}?(?<!連[^,，。]{0,12})都|[的也]?(?:訂單|單子?|資料)?(?:請|就|都|先)*\s*)(不需要|不管|不看|不要算|不用算|不要列|不用列|不(?:用|要)給我?|別列|別算|別算進去|不列入?|先?拿掉|去掉|剔除|刪掉|用不到|用不上|不能用|不適合|不要|不用|不必|沒有|不算|不計|不列入|不包含|不含|扣掉|扣除|排除|除外)(?=[的了喔啊嗎呢吧進去來入在內\s]*(?:有哪|哪|每|各|總共|一共|加起來|合計|其他|其餘|(?<=\s)報價|[,，。;；?？!！)）]|$)|的)|^\s*(以外|之外|除外)/
/** 「取消的也算」「含取消」：說清楚不必篩掉，所以不是條件。 */
const ALSO_AFTER = /^的?(?:訂單|單|資料)?(?:(?:也|都|也都|照)(?:要?算(?:進來|進去|在內)?|包含|包括|一起算)|也都?要?列(?:進來|進去|入|出來)?|都要?列(?:進來|進去|入)|要?[算列](?:進來|進去|在內|入)|也要(?=$|[,，。\s])|包含|包括|一起算|要?算(?!過|好|一|就|而))/
const ALSO_BEFORE = /(?<!不)(?:包含|包括|含|連)\s*$/
export type Polarity = 'yes' | 'no' | 'either'
/** 前後有沒有否定的字；有的話標成用過，但不影響後面的字判斷。 */
export function polarity(t: Text, { from, to }: Span): Polarity {
  const also = ALSO_AFTER.exec(t.all.slice(to)) ?? null
  const with_ = ALSO_BEFORE.exec(t.all.slice(0, from))
  if (also || with_) {
    if (also) t.use(to, to + also[0].length)
    if (with_) t.use(with_.index, from)
    return 'either'
  }
  // 「除了辦公室以外也能放展場」：兩個都要。
  const both = /除了\s*$/.exec(t.all.slice(0, from)), besides = both && /^\s*(?:以外|之外|外)?[,，]?\s*(?:也|還)(?:要|能|可以|適合)/.exec(t.all.slice(to))
  if (both && besides) { t.use(both.index, from); t.use(to, to + besides[0].length); return 'yes' }
  const b = NOT_BEFORE.exec(t.all.slice(0, from))
  if (b) t.use(b.index, b.index + b[0].length)
  const a = NOT_AFTER.exec(t.all.slice(to))
  // 「除了 X.2 以外」前後是同一個否定。
  if (a && (!b || a[2])) t.use(to + a[0].length - (a[1] ?? a[2])!.length, to + a[0].length)
  return a || b ? 'no' : 'yes'
}

// ---- 數字 ----

const DIGITS: Record<string, number> = { 零: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
const TENS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 }
export const NUM = String.raw`(?:\d+(?:,\d{3})*(?:\.\d+)?(?:\s*(?:百萬|千萬|[萬千百億]))?(?![a-z]*\d)|[一二兩三四五六七八九十][一二兩三四五六七八九十百千萬零億]*半?|(?<=破|上|近)(?:[百千]萬|[百千萬]))`
/** 「兩萬五」是 25000，「3.5 萬」是 35000。 */
export function parseNumber(raw: string): number | null {
  const s = raw.replace(/[\s,]/g, '')
  const m = /^(\d+(?:\.\d+)?)(百萬|千萬|[萬千百億])?$/.exec(s)
  if (m) return Number((Number(m[1]) * ({ 百: 1e2, 千: 1e3, 萬: 1e4, 百萬: 1e6, 千萬: 1e7, 億: 1e8 }[m[2] ?? ''] ?? 1)).toPrecision(12))
  let total = 0, section = 0, digit: number | null = null, unit = 1
  for (const c of s) {
    if (c in DIGITS) { digit = DIGITS[c]!; if (c === '零') unit = 1 }
    else if (c in TENS) { section += (digit ?? 1) * TENS[c]!; unit = TENS[c]!; digit = null }
    else if (c === '萬' || c === '億') { const size = c === '萬' ? 1e4 : 1e8; total += (section + (digit ?? 0) || 1) * size; section = 0; digit = null; unit = size }
    else if (c === '半') { section += unit > 1 ? unit / 2 : 0.5 }
    else return null
  }
  return total + section + (digit === null ? 0 : unit > 1 && s.length > 1 && !(s.at(-2)! in DIGITS) ? digit * (unit / 10) : digit)
}

/** 「比 1500 公克還輕」。 */
export const LESS = '輕|少|低|小|便宜|短|近|矮'
export const MORE = '重|多|高|大|貴|長|遠'
export type Compare = 'is' | 'gt' | 'gte' | 'lt' | 'lte'
/** 數字前後的「至少」「以上」這類字。 */
export function compare(before: string, after: string): { op: Compare; back: number; ahead: number } {
  // 「一萬塊有找」
  const change = /^\s*有找/.exec(after)
  if (change) return { op: 'lt', back: 0, ahead: change[0].length }
  const under = /^\s*(?:都|還|也)(?:還)?(?:不到|沒有?(?!有|成交|下|出|回|確|簽|處|拜|去))/.exec(after)
  if (under) return { op: 'lt', back: 0, ahead: under[0].length }
  const a = /^\s*(?:(以上|起跳|起|或更[大多高]|\+|多(?!少))|(以下|以內|之內|內|或更[小少低]))/.exec(after)
  const than = /比\s*$/.test(before) && new RegExp(`^\\s*(?:還要?|更)?(?:要)?(?:(${LESS})|(${MORE}))`).exec(after)
  if (than) return { op: than[1] ? 'lt' : 'gt', back: before.length - before.lastIndexOf('比'), ahead: than[0].length }
  const cap = /(?:不想|不要|不能|不可以|別|不會)(?:花|超過|高於|大於|多於|買)*(?:超過|高於|大於|多於)\s*$|預算(?:只有|是|大概|約|大約|在|一[台個件支]|每[台個件支])*\s*$/.exec(before)
  if (cap) return { op: 'lte', back: cap[0].length, ahead: a ? a[0].length : 0 }
  const b = /(至少|起碼|不低於|不少於|不小於|大於等於|大於或等於|>=|≥)(?:要)?(?:有|是)?\s*$|(大於|超過|高於|多於|重於|破|超出|>)(?:了)?\s*$|(最多|至多|不超過|不高於|不大於|小於等於|小於或等於|<=|≤)(?:只)?(?:能|要)?(?:有|是)?\s*$|(小於|低於|少於|輕於|短於|不到|未滿|不滿|<)\s*$/.exec(before)
  if (b) return { op: b[1] ? 'gte' : b[2] ? 'gt' : b[3] ? 'lte' : 'lt', back: b[0].length, ahead: a && (b[1] || b[3]) ? a[0].length : 0 }
  if (a) return { op: a[1] ? 'gte' : 'lte', back: 0, ahead: a[0].length }
  return { op: 'is', back: 0, ahead: 0 }
}

// ---- 日期 ----

export interface When extends Span { lo?: string; hi?: string; label: string }
const DAY = 86_400_000
const at = (y: number, m: number, d: number) => Date.UTC(y, m, d)
export const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)
export const shift = (day: string, n: number) => iso(Date.parse(`${day}T00:00:00Z`) + n * DAY)
const small = String.raw`(?:\d{1,3}|[一二兩三四五六七八九十]{1,3}|半)`

/** 找出問題裡的日期，標成用過。today 是提問的人的今天。 */
export function dates(t: Text, today: string): When[] {
  const now = Date.parse(`${today}T00:00:00Z`)
  const [Y, M] = [new Date(now).getUTCFullYear(), new Date(now).getUTCMonth()]
  const monday = now - ((new Date(now).getUTCDay() + 6) % 7) * DAY
  const found: (When & { lo: string; hi: string; vague?: boolean })[] = []
  const add = (h: Span & { m: RegExpExecArray }, lo: number, hi: number) => found.push({ from: h.from, to: h.to, lo: iso(lo), hi: iso(hi), label: t.all.slice(h.from, h.to).replace(/\s/g, '') })
  const month = (y: number, m: number): [number, number] => [at(y, m, 1), at(y, m + 1, 0)]
  const n = (s: string | undefined) => (s === '半' ? 0.5 : parseNumber(s ?? '') ?? 1)
  const years: Record<string, number> = { 今: Y, 本: Y, 這: Y, 去: Y - 1, 前: Y - 2, 明: Y + 1, 後: Y + 2 }
  const yearOf = (s: string | undefined) => {
    if (!s) return Y
    const digits = /\d+/.exec(s)?.[0]
    return digits ? (Number(digits) < 200 && /民國/.test(s) ? Number(digits) + 1911 : Number(digits)) : years[s[0]!] ?? Y
  }
  const YEAR = String.raw`(?:(?:西元)?20\d\d\s*年|(?:西元)?20\d\d(?=\s*(?:[上下]半年|第?[一二三四1-4]\s*季|[Qq][1-4]|全年))|民國\s*1\d\d\s*年|今年|去年|前年|明年|後年|本年度?|這年)\s*的?`
  // 沒說哪一年的月份：說「明年」以外的都是今年。
  const step: Record<string, number> = { 上上: -2, 上: -1, 下: 1, 下下: 2 }

  // 「七八月」
  for (const h of t.eat(new RegExp(`(${YEAR})?([一二三四五六七八九])([二三四五六七八九十])\\s*月(?:份)?`))) { const [a, b] = [n(h.m[2]), n(h.m[3])]; if (b === a + 1) add(h, at(yearOf(h.m[1]), a - 1, 1), at(yearOf(h.m[1]), b, 0)) }
  for (const h of t.eat(/(?<!\d)(20\d\d)\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*[日號]?(?!\d)/)) add(h, at(+h.m[1]!, +h.m[2]! - 1, +h.m[3]!), at(+h.m[1]!, +h.m[2]! - 1, +h.m[3]!))
  for (const h of t.eat(new RegExp(`(${YEAR})?(?<!\\d)(\\d{1,2}|[一二三四五六七八九十]{1,3})\\s*月\\s*(\\d{1,2}|[一二三四五六七八九十]{1,3})\\s*[日號]`))) { const d = at(yearOf(h.m[1]), n(h.m[2]) - 1, n(h.m[3])); add(h, d, d) }
  for (const h of t.eat(/(?<![\d.])(\d{1,2})\/(\d{1,2})(?![\d/])/)) if (+h.m[1]! <= 12 && +h.m[2]! <= 31) add(h, at(Y, +h.m[1]! - 1, +h.m[2]!), at(Y, +h.m[1]! - 1, +h.m[2]!))
  for (const h of t.eat(/元旦/)) add(h, at(Y, 0, 1), at(Y, 0, 1))
  // 「10、11、12 月」
  for (const h of t.eat(new RegExp(`(${YEAR})?(?<![\\d.])((?:(?:\\d{1,2}|十[一二]?|[一二三四五六七八九])\\s*月?\\s*[、,跟和]\\s*)+)(\\d{1,2}|十[一二]?|[一二三四五六七八九])\\s*月(?:份)?(?!\\d)`))) {
    const months = [...h.m[2]!.split(/\s*月?\s*[、,跟和]\s*/).filter(Boolean), h.m[3]!].map((x) => n(x))
    if (!/差|比(?!較)|哪(?:一)?個?月(?!.*最)/.test(t.all) && months.every((m, i) => m <= 12 && (!i || m === months[i - 1]! + 1))) add(h, at(yearOf(h.m[1]), months[0]! - 1, 1), at(yearOf(h.m[1]), months.at(-1)!, 0))
    else t.rest = t.rest.slice(0, h.from) + t.all.slice(h.from, h.to) + t.rest.slice(h.to)
  }
  // 「3 到 5 月」
  for (const h of t.eat(new RegExp(`(${YEAR})?(?<![\\d.])(\\d{1,2}|[一二三四五六七八九十]{1,2})\\s*月?份?\\s*(?:到|至|~|-)\\s*(${YEAR})?(\\d{1,2}|[一二三四五六七八九十]{1,2})\\s*月(?:份|底)?`))) {
    const y = yearOf(h.m[1])
    const [a, b] = [n(h.m[2]) - 1, n(h.m[4]) - 1]
    add(h, at(y, a, 1), at((h.m[3] ? yearOf(h.m[3]) : y) + (b < a && !h.m[3] ? 1 : 0), b + 1, 0))
  }
  for (const h of t.eat(new RegExp(`(${YEAR})?(?:(?<![這上下])(?!四季\\s*(?:各|分別))第?([一二三四1-4])季度?|[Qq]([1-4]))`))) { const q = n(h.m[2] ?? h.m[3]) - 1; add(h, at(yearOf(h.m[1]), q * 3, 1), at(yearOf(h.m[1]), q * 3 + 3, 0)) }
  for (const h of t.eat(/(這一?|本|上一?|下一?)季/)) { const q = Math.floor(M / 3) + (h.m[1]![0] === '上' ? -1 : h.m[1]![0] === '下' ? 1 : 0); add(h, at(Y, q * 3, 1), at(Y, q * 3 + 3, 0)) }
  for (const h of t.eat(new RegExp(`(${YEAR})?([上下])半年`))) { const s = h.m[2] === '上' ? 0 : 6; add(h, at(yearOf(h.m[1]), s, 1), at(yearOf(h.m[1]), s + 6, 0)) }
  for (const h of t.eat(new RegExp(`(${YEAR})?(?<![\\d.])(\\d{1,2}|十[一二]?|[一二三四五六七八九])\\s*月(?:份)?(底|初)?(?!\\d)`))) {
    const m = n(h.m[2]) - 1
    if (m < 0 || m > 11) continue
    const [lo, hi] = month(yearOf(h.m[1]), m)
    add(h, h.m[3] === '底' ? hi : lo, h.m[3] === '初' ? lo + 9 * DAY : hi)
  }
  // 「上個月比前一個月」
  if (/上個?月/.test(t.all)) for (const h of t.eat(/(?:再)?前一個月|上上個?月/)) add(h, ...month(Y, M - 2))
  // 「下個月 10 號」
  for (const h of t.eat(/(上上|上|下下|下|這一?|本)個?月(?:的)?\s*(\d{1,2}|[一二三四五六七八九十]{1,3})\s*[號日]/)) { const d = at(Y, M + (step[h.m[1]!] ?? 0), n(h.m[2])); add(h, d, d) }
  for (const h of t.eat(/(上上|上|下下|下|這一?|本|當)個?月(?:份)?(底|初|上旬|中旬|下旬)?/)) {
    const [lo, hi] = month(Y, M + (step[h.m[1]!] ?? 0))
    const part = h.m[2] ?? ''
    add(h, part === '底' ? hi : part === '中旬' ? lo + 10 * DAY : part === '下旬' ? lo + 20 * DAY : lo, /初|上旬/.test(part) ? lo + 9 * DAY : part === '中旬' ? lo + 19 * DAY : hi)
  }
  for (const h of t.eat(/(上上|上|下下|下|這一?|本)個?\s*(?:週|周|星期|禮拜)([一二三四五六日天])?/)) {
    const start = monday + (step[h.m[1]!] ?? 0) * 7 * DAY
    const i = h.m[2] ? '一二三四五六日天'.indexOf(h.m[2]) : -1
    if (i < 0) add(h, start, start + 6 * DAY); else add(h, start + Math.min(i, 6) * DAY, start + Math.min(i, 6) * DAY)
  }
  for (const h of t.eat(new RegExp(`(?:最近|近|過去|這|前)(?:的)?\\s*(${small})\\s*(天|日|個?(?:週|周|星期|禮拜)|個月|年)(?:以?內|之內|以來|裡)?`))) {
    const k = n(h.m[1])
    const lo = /[天日]/.test(h.m[2]!) ? now - k * DAY : h.m[2]!.endsWith('月') ? at(Y, M - k, new Date(now).getUTCDate()) : h.m[2] === '年' ? at(Y, M - k * 12, new Date(now).getUTCDate()) : now - k * 7 * DAY
    add(h, lo, now)
  }
  for (const h of t.eat(new RegExp(`(?:未來|接下來|往後|之後)(?:的)?\\s*(${small})\\s*(天|日|個?(?:週|周|星期|禮拜)|個月)(?:以?內|之內|裡)?|(${small})\\s*(天|日|個?(?:週|周|星期|禮拜)|個月)(?:以?內|之內)`))) {
    const k = n(h.m[1] ?? h.m[3]), u = (h.m[2] ?? h.m[4])!
    // 「60 天內有確認過」說的是過去。
    const back = h.m[3] && /^[^,，。]{0,6}過(?!期)/.test(t.all.slice(h.to)) ? -1 : 1
    const far = /[天日]/.test(u) ? now + back * k * DAY : u.endsWith('月') ? at(Y, M + back * k, new Date(now).getUTCDate()) : now + back * k * 7 * DAY
    add(h, Math.min(now, far), Math.max(now, far))
  }
  for (const h of t.eat(/(大前|前|昨|今|明|後)[天日](?:早上|上午|中午|下午|晚上)?/)) { const d = now + { 大前: -3, 前: -2, 昨: -1, 今: 0, 明: 1, 後: 2 }[h.m[1]!]! * DAY; add(h, d, d) }
  for (const h of t.eat(new RegExp(`${YEAR.replace(/\\s\*的\?$/, '')}(底|初)?`))) {
    const y = yearOf(h.m[0])
    add(h, h.m[1] === '底' ? at(y, 11, 31) : at(y, 0, 1), h.m[1] === '初' ? at(y, 0, 31) : at(y, 11, 31))
  }
  for (const h of t.eat(/(?<![個\d])年底/)) add(h, at(Y, 11, 31), at(Y, 11, 31))
  for (const h of t.eat(/(?<![個\d])年初/)) add(h, at(Y, 0, 1), at(Y, 0, 31))

  found.sort((a, b) => a.from - b.from)
  // 「到今天」已經算進前一段時，不再算一次。
  // 「昨天跟前天」：連在一起的兩段，合成一段；拿來互相比較的不合。
  if (!/比(?!較)|差|各|分別|哪/.test(t.all)) for (let i = 1; i < found.length; i++) {
    const [a, b] = [found[i - 1]!, found[i]!]
    if (!/^\s*[跟和與及或、]?\s*$/.test(t.all.slice(a.to, b.from)) || (shift(a.hi, 1) !== b.lo && shift(b.hi, 1) !== a.lo)) continue
    t.use(a.to, b.from)
    found.splice(i - 1, 2, { from: a.from, to: b.to, lo: a.lo < b.lo ? a.lo : b.lo, hi: a.hi > b.hi ? a.hi : b.hi, label: t.all.slice(a.from, b.to) })
    i--
  }
  const result: When[] = []
  for (const w of found) {
    if (result.at(-1) && w.from < result.at(-1)!.to) continue
    const before = result.at(-1)
    // 「3 月到 5 月」「12/1 到 12/15」合成一段。
    const gap = before && t.all.slice(before.to, w.from)
    if (before?.lo && before.hi && gap !== undefined && /^\s*(?:到|至|~|-|–)\s*$/.test(gap)) {
      t.use(before.to, w.from)
      Object.assign(before, { hi: w.hi, to: w.to, label: `${before.label}到${w.label}` })
      continue
    }
    // 「到今天已經開賣的」
    const until = /(?:截至|截止到|到)\s*$/.exec(t.all.slice(0, w.from))
    if (until && w.lo === w.hi && (w.lo === today || until[0].startsWith('截')) && !/^\s*(?:以|之|開始|起)/.test(t.all.slice(w.to))) { t.use(until.index, w.from); const { lo: _, ...open } = w; result.push(open); continue }
    // 「早於今天」「晚於 12/1」
    const side = /(?:(早於|先於)|(晚於))\s*$/.exec(t.all.slice(0, w.from))
    if (side) {
      t.use(side.index, w.from)
      result.push({ ...w, lo: side[1] ? undefined : shift(w.hi, 1), hi: side[1] ? shift(w.lo, -1) : undefined })
      continue
    }
    const tail = /^\s*(?:(以前|之前|前|為止)|(以後|之後|以來|後|算起|起算|起|開始|至今|到現在|到今天))(?!面)/.exec(t.all.slice(w.to))
    const next: When = { ...w }
    if (tail) {
      t.use(w.to, w.to + tail[0].length)
      next.to = w.to + tail[0].length
      const whole = w.lo !== w.hi
      if (tail[1]) { next.hi = whole && tail[1] !== '為止' ? shift(w.lo, -1) : w.hi; delete next.lo } else if (/至今|到現在|到今天/.test(tail[2]!)) next.hi = w.lo <= today ? today : w.hi
      else { delete next.hi; next.lo = /以後|之後|後/.test(tail[2]!) && !whole ? w.lo : w.lo }
      next.label += tail[0].trim()
    }
    result.push(next)
  }
  return result
}

// ---- 概念：問法不同，但在說同一種欄位 ----

export interface Concept {
  /** 欄位名稱像這樣，就是這種欄位。 */
  field: RegExp
  /** 比較大與比較小的說法。 */
  high: string
  low: string
  /** 直接在問這個數字。 */
  ask: RegExp | null
  /** 數字後面的單位；換算成欄位單位的倍數由 units 決定。 */
  units: RegExp | null
  row?: boolean
}
export const CONCEPTS: Record<'price' | 'stock' | 'amount' | 'weight' | 'size' | 'people', Concept> = {
  price: { field: /價|金額|費用|費$|成本|預算|營收|業績|款項|總額/, high: '貴|高價', low: '便宜|低價|划算', ask: /多少錢|多少元|價錢|價格|售價|單價|定價|金額|總額|營業額|業績|原價|價差|(?:賣|值|花|買)了?多少(?=錢|元|$|[,，。?？\s])|幾塊錢?|多少塊|牌價/, units: /^\s*(?:元|塊錢?|圓|塊)/ },
  stock: { field: /庫存|存貨|存量|在庫/, high: '多|充足', low: '少', ask: /庫存|存貨|(?:還有|還剩|剩下?|現貨|各剩)(?:多少|幾)[台個件支組箱包]?貨?|(?:多少|幾)[台個件支組箱包]貨|現貨|倉庫(?:裡)?(?:面)?(?:現在|目前|還)?(?:總共|一共)?(?:還)?有(?:多少|幾)/, units: /^\s*(?:台|個|件|支|組|箱|包)/ },
  amount: { field: /^(?:訂購|購買|出貨|採購)?數量$|台數|件數/, high: '多', low: '少', ask: /數量|台數/, units: /^\s*(?:台|個|件|支|組|箱|包)/ },
  weight: { field: /重量|淨重|毛重/, high: '重', low: '輕', ask: /多重|重量|(?:幾|多少)公[斤克]重?/, units: /^\s*(?:公斤|公克|kg|克|g(?![a-z]))/i },
  size: { field: /尺寸|大小|坪數|面積|長度|吋/, high: '大', low: '小', ask: /幾吋|吋數|尺寸|多大/, units: /^\s*(?:吋|寸|英吋)/ },
  people: { field: /人數|員工|人口/, high: '多|大', low: '少|小', ask: /幾個員工|幾位員工|多少員工|員工數|人數|多少人|幾人/, units: /^\s*(?:個人|人|位|名|個員工)/ },
}
/** 同一種量的不同單位，換算成最小的。 */
/** 選項換個說法。 */
export const ALIAS: Record<string, string> = {
  戶外: '室外|露天|外面用|外頭', 工廠: '廠房|廠區|產線|廠內', 學校: '校園|教室|校內', 展場: '展覽會場|會場|展館|展覽場地', 辦公室: '辦公用|辦公環境',
  筆電: '筆記型電腦|筆記本電腦|筆記型|(?<![a-z])(?:nb|notebook|laptop)(?![a-z\\-\\s]*\\d)', 螢幕: '顯示器|顯示幕|(?<![a-z])monitor(?![a-z])', 印表機: '列印機|印表的?機器|(?<![a-z])printer(?![a-z])', 投影機: '單槍|投影設備|(?<![a-z])projector(?![a-z])',
  已取消: '(?:被)?(?:取消|砍|退)(?:掉|單)(?:了)?|(?:被)?抽(?:掉|單)(?:了|的)?|不要了', 已出貨: '寄(?:出去?|走)了?|出掉了?|送出去了?|交貨了', 報價中: '報價單|還?在報價(?:階段|中)?|還在談|只有?報價|報價階段|還沒(?:成交|下單|確定)', 已下單: '確定要買|下訂了?',
}
/** 備註這類文字常見的同義詞，查不到原文時換一個再查。 */
export const SYNONYM: [RegExp, string][] = [[/付錢|繳錢|付帳|給錢|錢付得|付錢付得/g, '付款'], [/比較/g, '較'], [/(?<=付款)(?:會|很|都|常常?|老是)?(?:拖[拖拉]*|慢)/g, '較慢']]
export const UNITS: Record<string, [string, number]> = {
  mb: ['b', 1], m: ['b', 1], gb: ['b', 1e3], g: ['b', 1e3], tb: ['b', 1e6], t: ['b', 1e6], pb: ['b', 1e9],
  公斤: ['w', 1000], kg: ['w', 1000], 公克: ['w', 1], 克: ['w', 1], 公噸: ['w', 1e6], 磅: ['w', 453.592], 台斤: ['w', 600],
  公分: ['l', 10], cm: ['l', 10], 公釐: ['l', 1], mm: ['l', 1], 公尺: ['l', 1000], 米: ['l', 1000], 吋: ['l', 25.4], 寸: ['l', 25.4], 英吋: ['l', 25.4],
}

/** 「重量（公斤）」換成公克要乘多少；不是同一類的單位就是 null。 */
export function unitRate(field: string, to: string) {
  const own = UNITS[/[(（]([^()（）]+)[)）]\s*$/.exec(field)?.[1]?.trim().toLowerCase() ?? ''], wanted = UNITS[to.toLowerCase()]
  return own && wanted && own[0] === wanted[0] && own[0] !== 'b' ? own[1] / wanted[1] : null
}

/** 問句裡常見、拿掉也不影響意思的字。會改變條件的字不能放進來。 */
/** 整段拿掉也不影響意思的閒聊；先拿掉，裡面的字才不會被當成別的意思。 */
/** 「主管說要…」「課長問…」：轉述別人的話，後面才是問題。 */
const BOSS = String.raw`(?:老闆|主管|經理|[組課處部店科廠]長|副總|總經理|特助|前輩|學長|學姐)(?:們)?(?:剛剛?|剛才|現在|又)?(?:說|問|要|想|叫|交代|請|在問)+(?:我們?|一下)?(?:說)?(?:要|想|把|去|幫忙)*(?:找出?|查|看|列|知道)?`
export const CHAT = new RegExp([
  // 說完要問的事之後補的一句，或開頭交代的一句。
  /進度(?=到哪|怎麼?樣|如何)|拆開來?(?:看)?|不限類別|指定(?=要)|(?:所以|然後)(?=我|想|庫存|還|也|要)|(?:我)?怕(?:老闆|主管|客戶|我)?(?:寫錯|漏掉|弄錯|搞錯|忘記)|快點(?:客戶|客人)?在等/,
  /(?<=[\s,，?？])(?:老闆|主管)(?:說|想|在問)[^,，?？\d]{0,6}(?:優先談|打電話|看一下|知道)?$/, /方便(?=幫我|請|告訴)/, /(?:啊)?就是根本沒去過的?$/, /我要自己[揹搬載]/, /全年(?=的)/, /規範寫(?:的)?|要?找實績/, /(?:要|來)做年度回顧/, /廣告先別打/,
  /客戶臨時說(?=要)/, /改成(?=要)/, /(?:客戶|客人)說夠用就好/, /我?排一下行程/, /要?等到(?=明年|下個?月)/, /想幫(?:教室|公司|客戶)(?=買|挑|找)/, /(?<=已下單)在等$/, /價格表不敢直接引用/, /(?:可以)?挑一挑|兩個月都(?=不算|要)/,
  new RegExp(`^\\s*${BOSS}`),   /介紹一下/, /^(?:等等|等一下|待會兒?|下午|明天)?要?(?:打|撥)(?:電話)?給(?=\S)/, /想問(?:他|她|對方)[^,，]*/, /(?<=\S)(?:學長|學姐|前輩|大哥|大姐)(?=手上|的|負責)/, /有問題的?話?(?:要|該)?/, /被?(?:算|變|當)成(?=\S)/, /要?先處理$/, /(?:想要)?(?:小|大)台一點的?/, /(?:輕便?)?好(?:帶|攜帶)的?/, /客戶?點頭/, /(?:我)?(?:想)?順路[^,，]*/, /(?<=[\s,，])我先[^,，。\s]{1,8}$/, /(?:可以)?(?:介紹|推薦)給(?:客戶|客人)/, /(?:要)?準備(?=幾|多少)/, /(?:從來)?沒[^,，]{1,4}過的(?:先|就)?不用?(?:算|列|看)(?:進去|進來)?/, /請假(?=[,，])/, /先不要再?叫貨(?:了)?/, /要?(?:趕快|趕緊|盡快)[^,，]{1,4}(?:一下)?$/, /會?要求(?=[三3]家)/, /(?:可以|能)?大量(?:出貨?|買|訂)(?:的)?(?:那種)?/, /(?:有)?(?:包含|含)\s*0/, /(?:的)?貨?(?:全部|都)(?:出掉|出完|出清)/, /我?剛接手?(?=[^,，]{1,6}的)/, /[兩三]個人搬/, /[0零]的也要/, /要?重[盤新]盤?/, /前一手/, /好像不只一[家個筆台]/, /(?:這|那)?一批/, /跟別家/, /(?:麻煩|請)?(?:您|你|妳)?(?:幫|替)(?:我|忙)(?:確認|看|問|找|列)(?:一下|出來?)?/, /我?(?:就)?先從[這那](?:幾|些)[^,，]{0,3}開始/, /感覺(?:有些|好像|有的)?(?:都)?(?:填|寫|key)錯(?:了)?/, /(?<=「[^」]{1,8}」)[兩三四五]個字/, /我們?先把[^,，]*$/, /(?:訂單)?(?:清單|列表)/, /總共(?=[^,，]{0,6}哪幾)/, /還沒收到貨?(?=[,，\s])/, /(?:主管|老闆|經理)(?:說)?要(?=各|每|所有|全部)/, /(?:可以|能|好)帶著(?:跑|走)(?:的)?/, /(?:客戶|客人)(?:都|會|一直)?嫌太?[重貴大小輕]/, /念(?:一下|出來|給我聽)/, /(?:業務|主管|老闆|客戶|客人)要我(?:回覆|回|查|問|找|確認)/, /(?:去|到)?(?:客戶|客人)(?:那邊|那裡|家|公司)?\s*demo|demo/, /(?:所以)?(?:可以)?先不用催(?:的)?/, /如果(?:客戶|客人|對方)?是/, /(?:我)?(?:想知道)?有問題(?:要|該|可以)*(?:去)?(?:找|問)誰/, /(?:我?想看(?:一下)?)?以前的[^,，]{0,3}長什麼樣子?/, /(?:可以)?順便(?:去)?(?:拜訪|看|跑)(?:一下)?/, /(?:我?想知道)?(?:怎麼|要|好|該)*[跟和向](?:客戶|客人)(?:解釋|說明|交代|講|說)/, /沒有?(?:下過單|訂單|買過|訂過)的(?:就)?(?:不用|不必|不要|免)(?:列|算)?(?:出來)?/, /(?:全部|都|一起)?(?:撈|調|翻|抓|拉|叫|列|找|挑)(?:一下|出來|給我)+(?:看看|看)?/, /(?:給我)?看一下|看看|說一下|講一下|查查|瞄一下/,
  /對一?下帳|對帳(?:用)?|做報表(?:用)?|開會要用(?:的)?|報告要用(?:的)?/,
  /為什麼差(?:那麼|這麼)多/, /[兩三]個(?:都|人都)?(?:行|可以|要符合)/, /(?:我|怕|會)*(?:一個人)?搬不動/, /(?:拿來|用來|要|想)?送人(?:用)?(?:好了)?/, /每一?[筆張台件次個](?:都|也)(?:列|給|要|顯示|看)+(?:出來|給我)?/, /搬貨|要?先講/, /幫(?:我|忙)(?:拉|撈|調|翻|抓|查|找|列)(?:一下)?/, /(?:活動)?(?:就)?先(?:不|別)要?(?:放|排|推|上|報|賣|打)(?:了)?(?:廣告)?/, /(?:全部|都)?計入/, /下次(?=活動|展|要)/, /比一下|比比看|比較一下/, /有[^,，(（]{0,4}日期的才算/, /(?<=[台個件])可以出(?!借|租)/, /做[週周月季年]報(?:要用|用)?(?:的)?/, /(?:從)?以前到現在|(?:到|至)(?:今天|現在|目前)(?:為止)?(?=都?還?沒)/, /(?<![過由跟從])經銷商/, /快給我/, /[兩三四]台都要/, /[(（]含\s*\d+[^()（）]{0,3}[)）]/, /我們家|最?\s*premium/, /只要新的/, /(?:主管|老闆|經理|客戶|客人|同事)(?:要|叫|請)我們?/, /先看看/, /price\s*range/, /要?(?:追|對)一下(?:紀錄)?/,
  /(?:我)?(?:一個)?人(?:就)?搬得動(?:的)?/, /(?:老闆|主管|客戶|客人|同事|經理)(?:們)?(?:想|要)(?:要)?(?:知道|看|了解|問|確認)/, /(?:等一?下|待會兒?|明天|下午)?要?(?:跟|向|給)(?:老闆|主管|經理)(?:報告|看|回報|說)/, /^\s*(?:嗯+|呃+|對了|那個|欸+|啊+|喔+|就是)+/, /不好意思|抱歉|打擾了?|方便的話|如果可以的話|可以的話|麻煩(?:您|你|妳)?(?:了)?|拜託(?:您|你|妳)?|您好|你好|哈囉|嗨|謝謝(?:您|你|妳)?|感恩|辛苦了?/,
  /(?:我們?)?(?:想|要)(?:要)?(?:先)?(?:請教|參考|了解|確認|核對|整理|查詢|查|問|請問|知道|挑|選|看)(?:一?下)?/, /一下/, /(?:在)?(?:系統|電腦|資料庫|表格)(?:裡面?|上|內)|系統/, /[(（][^()（）]{0,12}都(?:算|要|可以)[)）]/,
  /(?:就)?(?:抓|算)\s*\d+\s*天(?:就好|來算|算)/, /(?:是)?我(?:是|們是)(?=.{2,8}[啦的,，])/, /[(（]含(?:當天)?[)）]/, /(?:都|再)?(?:要)?附上?$/,
  /(?<=[這那])一?(?:類|種|款|批)(?=的|[^\w]|已|還)/, /幾月幾[日號]/, /一次就?給我/, /(?:春|夏|秋|冬)天那陣子/,
].map((x) => x.source).join('|'))
/** 整句都沒用到、又是在說自己要做什麼的補充，例如「我怕忘記」「客人在等」。說到需要什麼的不算，那可能是條件。 */
export const ASIDE = /^(?:因為|所以|然後|不然|因|反正|順便|等等|等下|待會兒?|明天|下午|晚點|今天|剛剛|剛|結果)*(?:(?:我們?|老闆|主管|客人|客戶|人家|他們?|對方|同事|會計|倉管|大家)(?:正|還|又|也|都|就|很|一直|先|等等|等下|待會|明天|下午|現在)*(?:在(?:背|等|催|問|電話|線上|旁邊|門口|現場|趕|忙)|等(?!級)|問(?:我|起)|催|擔心|怕(?!水|雨|淋|太|吵|熱|冷|重)|想(?:說|先?避開|補|排|做|寫|去|打|心裡|抓|比較一下|(?:先)?(?:知道|了解|看|看看|確認|掌握)(?:一下)?(?:大家|大概|整體|目前)*(?:的)?(?:量|狀況|情況|差別|分布|趨勢|概況))|心裡|(?:要|得)把|(?:要|得|需要)(?:去|來|先|排|備|催|補|回|跟|報|做|寫|準備|開會|打|交|簽呈|追|盤|抓|對|安排|叫|找人|通知|聯絡|整理|印|貼|放進)|(?:會)?先(?:跟|去|來|通知|問(?!題))|忘了|不記得|記不|不確定|搞不|好(?:去|來|安排|準備|排))|要(?:去?(?:排|催|追|盤|補|備|叫)|開會|寫報告|做報表|做簡報|交報告|報告|回報|通知|聯絡|打電話|對帳)|好(?:去|來|讓我|安排|準備|回報|回覆)|(?:客戶|客人|對方)?(?:趕|急)著要(?:回|交|用)?(?!的)|(?:很)?急(?![單件]|著要的)|拜託$|麻煩了?$|謝啦|辛苦了?|想先?(?:了解|知道|確認)(?:一下)?$)/
/** 說明前因後果的一句話，例如「燈泡壞了」「主管要做報告」。像條件的（結尾是「的」，或說到規格、能不能）不算。 */
const CONDITION = /的(?:話)?$|的(?:訂?單|客戶|產品|商品|型號|公司)$|[嗎呢沒]$|哪|誰|幾|多少|(?<!為)什麼|何時|怎|以上|以下|以內|超過|不到(?=\s*[\d一二兩三四五六七八九十百千萬])|至少|\d\s*(?:公[斤克分噸]|吋|流明|小時|年|個月|元|塊|萬|千|台|[a-z])|支援|內建|附|(?<!不)能(?!力)|可以|帶有|要有|需要|只要|不要|不含|保固/
const STORY = /了$|太|很|有點|一直|老是|總是|常常?|比較|反映|抱怨|說|問|催|想|要(?!求)|壞|不在乎|不起來|正在|準備|打算|快要?|可能|每半?[年月週]/
/** 句子裡已經有條件時，剩下的話要更明顯才算。 */
export const STRONG = /了$|太|很|有點|一直|可能|反映|抱怨|有[刮裂]痕|要(?:用|交接|請假|離職|出差|漲價|停產|召回|改版|開會|盤點|驗收|結案|搬家)$/
export const isStory = (clause: string) => clause.length > 2 && !/^(?:還|也|並)要/.test(clause) && !CONDITION.test(clause) && (/^(?:因為|免得|以免)/.test(clause) || STORY.test(clause.replace(new RegExp(`^(?:${BOSS}|(?:請問|想問|問)(?:一下)?)`), '')))
/** 一句話只是在說自己為什麼要問，拿掉也不會少掉條件。 */
export const isPreface = (clause: string) => (!CONDITION.test(clause) || /^(?:我|主管|老闆|同事|有個?客戶|產品問題)[^,，]*(?:想|要|問|說|抓|背|去|不知道)/.test(clause) && !/[嗎呢]$|支援|可以|只要|內建|附|哪些|的$/.test(clause)) && !/\d|不要|不算|只|最|超過|以上|以下|扣掉|排除|還沒(?!有?概念)/.test(clause)
  && (/^(?:因為|剛剛?|最近|今天|昨天|上週|上次)*(?:我們?|主管|老闆|同事|倉庫|會計|財務|客戶|客人|有個?客戶|他們?|開會|最近|在(?:整理|寫|做|準備)|(?:產品|訂單)問題)/.test(clause) || ASIDE.test(clause) || STORY.test(clause))
export const FILLER = /(?:念|唸)(?:一下|給我)?|進帳|換算(?:起來)?|賬上|(?<=[是\u0000])零(?=$)|壓了?(?=多少|\u0000)|(?<=\u0000)自己|跨到?(?=今年|明年)|新品(?=\s*[a-z]{2}-?\d)|怪怪的?|示範用?|考慮停售|拆開來?|貢獻(?=了?多少|\u0000)|跑掉|根本|用得[到上]|(?<!沒)準備|名字(?=有|裡|叫|是)|過點|當(?=$)|最後變成|維護|的?主打|(?:我)?搬得動|平常|留(?=什麼)|好像|事情|什麼事情?|(?:在)?講的|阿(?=$|[\s,，?？])|有勾|填(?=到?\s*[\d一二兩三四五六七八九十])|有史以來|標案|投標|開頭|在跑|排(?=超過)|在?哪一?區(?!最)|如果|當初|前後(?=總共|一共|$)|標榜|掉$|第幾級|擺(?=的|$)|辦$|(?:什麼)?內容|會(?![議場])|幾級|掛(?=在?[哪誰])|以前(?!的)|一般來說|到底|咱們|為止|來著|聽說|其實|特別|注意|大概|大約|重新|出門|裡頭|器材|統計|怎麼|結果|出現|占了?|(?:不|沒)打折|歸|歷來|歷年|因為|選擇|同款|(?:可以|能)介紹(?:給)?|介紹(?=給|一下)|堆|進度|[他她它]們?|會計|放|店裡?|model|活動|先備|所有的?|通通|統統|規格|名單上?|名下|完全|煩請?|介於|且|為何|剛剛?|提到|地方|距今|任何|累計|(?<=[\u0000,，。\s]|^)現(?=\u0000)|早就|哪時候?|幾時|直接|公司|之前(?!的)|後來|起來|少賺|賺|日子|可以選|打來|打電話來?|(?:要|去|來|我)催貨?|催貨?(?=一下|$|[,，\s])|來電|詢問|在問|問到|新進(?:來)?|好攜帶|(?:多|再)?(?:給|提供)|其他(?!地方)|撈出來|撈|調出來|翻出來|對一下|對帳用|對帳|標成|經手|推給|大家|幹嘛|一定|的部分|那種|那些|這些|那個|這個|這台|那台|那張|這張|那幾|有些|某些|幾月|中間|排到|名義|每一?[筆張台件次個](?=都|列|給)|都行|都可以|功能|停留?在|卡(?:在|了|住)|為了|而(?!且)|佔了?|全公司|本來|原本|啥時候?|啥|(?:要)?開始算|所在|說好|約好|講好|寫(?:了)?|想(?:帶|買|要|找)|回去|完整|總共有|過完年|拿著?|推(?!出|薦)|帶(?:走|回去?)?|一般|通常|客人(?:說|問|要|想要?|來說)?|狀況|加一加|落在|之內|左右|有人|某人|哪一?天|幾天|幾日|請問一下|想請問|請問|麻煩|幫我|幫忙|我想要|我想|想要|想找|想問|想知道|需要|客戶(?=一次|要|說|問|想|在|需)|一次要|有沒有人|有沒有|有哪些|有哪幾|哪一[個款種筆張位樣台家支項件]|哪[個款種筆些裡位張台家支項件邊]|哪幾[個款種筆位張台家支項件樣]|哪[一二兩三四五]?|多少|什麼時候|什麼|怎麼樣|怎樣|如何|列出來?|列給我|列一下|列|整個|整理一下|整理|查一下|找一下|看一下|找出|給我看|給我|推薦|符合|適合(?:當作?|用在|用來)?|條件|可以|應該|現在|目前|到現在|至今|謝謝|感謝|還有|而且|並且|但是|不過|同時|以及|就好|即可|分別|全部|所有|資料|紀錄|清單|記錄|的話|裡面|當中|其中|之中|之間|手上|手邊|負責|使用|適用|只看|只算|只|由|說|管|顧|交代|損失|我們|你們|他們|這邊|那邊|剩下?|哪一?天|幾號|哪一?年|總共|一共|已經|曾經|過|是誰|誰|屬於|叫|算|要的|[可我你您他要找查看問有是的嗎呢吧了喔啊哦耶請給用做在和跟與及也都還幾這那呀唷啦嘛欸ㄟ嘿才既些,，。?？!！、:：;；"'“”「」()（）~\s裡被把從到能來去就又但卻個]|\.(?![a-z0-9])/gi
