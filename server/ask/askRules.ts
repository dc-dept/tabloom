import { OPS } from '../../shared/types.ts'
import type { AskCalc, AskFilter, AskPlan, AskSide, Clock, Every, Field, FilterOp, Sort, Table } from '../../shared/types.ts'
import type { Catalog } from '../table/catalog.ts'
import type { Db } from '../db.ts'
import { countedText, distinctText, textExpr } from '../row/rows.ts'
import { compare, CONCEPTS, dates, escape, FILLER, iso, NUM, parseNumber, pattern, polarity, shift, Text, ALIAS, ASIDE, isPreface, isStory, STRONG, SYNONYM, CHAT, UNITS, unitRate, USED, plainWords, type Concept, type Span, type When } from './askWords.ts'

// 內建的規則：比對表格裡有的欄位、選項與內容，加上常見的說法，不需要模型。
// 看不懂的字一律留下來告訴提問的人（unsure），不自己猜。

export interface Understanding extends AskPlan {
  table: string | null
  /** 沒有用到的內容；一定要讓提問的人知道。 */
  unsure: string[]
  /** 說明前因後果、不像條件的話；沒有拿來查，也會讓提問的人看到。 */
  aside?: string[]
  /** 好幾張表都說得通時，讓提問的人選。 */
  which?: string[]
}
export const emptyPlan = (): AskPlan => ({ match: 'all', filters: [], sorts: [], take: null, calc: null, versus: null })

/** 「容量（TB）」分成名稱與單位。 */
export function nameParts(raw: string) {
  const name = raw.normalize('NFKC').trim()
  const m = /^(.*?)\s*\(([^()]+)\)$/.exec(name) ?? /^(.*[^\x00-\x7f])\s*([a-z%/"]+)$/i.exec(name)
  const base = m?.[1] ? m[1] : name
  return { name, base, unit: m?.[2]?.trim() ?? '' }
}
export const checkName = (raw: string) => {
  const { base } = nameParts(raw)
  const core = base.replace(/^(?:是否|可否|能否|有無|有沒有)?(?:需要|支援|可以|具備|通過|需|可|有|已)?/, '')
  return core.length > 1 ? core : base
}

const PLANNED = /^(?:預計|預定|預期|應|計畫|計劃)|到期|期限|截止/
const LATEST = /^(?:最近|最後|上次|前次)/
/** 「最近拜訪日」說的是「拜訪」。 */
const SAME: Record<string, string[]> = { 拜訪: ['去看', '去', '跑', '見', '看'], 確認: ['核對', '更新'], 上市: ['推出', '開賣', '發表', 'launch', '要上', '上架'], 出貨: ['交貨', '寄出'] }
const stemOf = (f: Field) => nameParts(f.name).base.replace(PLANNED, '').replace(LATEST, '').replace(/(?:日期|時間|日|時)$/, '')

/** 一個值：這張表自己的，或用連結欄位連到的那張表的。 */
interface Source { f: Field; link?: Field; owner: Table }
interface Hit extends Span { source: Source; value: string; op: FilterOp; no: boolean; either: boolean; label: boolean; /** 表格裡只有這一筆是這個名稱。 */ single: boolean }
type Reading = Understanding & { score: number }

/** 從表格名稱看得出來的動詞與量詞，例如「訂單」會說「下了幾張單」「接的案子」。 */
const JARGON: [RegExp, RegExp][] = [
  [/單|訂|採購|銷售|交易/, /機器|進來|進了|進|做了|做|插|報|跟我們|買過|買了|案子|案|貨|那批|整批|[大小新]單|出掉|待出|備|下單|訂單|訂購|單子|單據|案子|下過單|開單|接單|訂過|訂|單|接|開|下|買|賣|出給|出|成交|東西|筆數|機型|機種/g],
  [/借|租/, /拿走|拿著|拿去|拿來|拿|領|借走|借出去|借出|借用|借去|借過|借|東西|件|出去|用來|用途是|用/g],
  [/客戶|廠商|公司|顧客/, /公司|廠商|顧|跑|[大小]公司|[大小]客戶|人家|跑|見|業界|業者|業|窗口(?=是誰|$)|我們/g],
  [/產品|商品|型號|零件|設備/, /機器|買|管|機型|機種|款式|商品|東西|品項|貨|賣|台|[新老舊]機|[新老舊]款|推出|對角線|單台|一台|倉庫(?:裡面?)?|架上/g],
]
/** 問題說到這些字，多半是在問這一類的表格。 */
const HINTS: [RegExp, RegExp][] = [
  [/單|訂|採購|銷售|交易/, /訂(?!價)|(?<!沒有?|不)賣(?:了|出|掉)(?:去|了)?[^,，]{0,2}(?:幾|多少)[台個件支組]|[下接開](?:了|過)?(?:幾|多少|的)?[張筆]?單|的單|張單|筆單|單子|那一?[張筆]|(?:哪些|什麼|的|新)單(?![價位台獨])|下過|下了|買過|買了|(?<!好)買的/],
  [/借|租/, /借/],
  [/客戶|廠商/, /拜訪過|去拜訪/],
]
/** 勾選欄位換個說法：是與否。 */
const SYNONYMS: [RegExp, RegExp, RegExp][] = [
  [/防水/, /不怕(?:水|淋雨|雨|下雨|淋)|(?:可能)?會?(?:碰|沾|噴|潑)到?水|淋到?雨(?:也)?不會壞|防潑水|可以淋雨/, /怕水|怕淋雨|不能淋雨|怕雨/],
  [/急/, /很急|很趕|趕著要|趕件|(?<!客戶|客人|老闆|對方|人家|我)急著要|急單|加急|緊急|趕的/, /不急|不趕/],
  [/觸控/, /touch|(?:可以|能)?用?(?:手指?)(?:可以)?(?:直接)?(?:在(?:畫面|螢幕)上)?(?:點|按|滑)(?:(?:畫面|螢幕)?操作)?|觸碰/, /不能用手點/],
]
const COUNTERS = '張|筆|家|位|次|款|項|種|樣|間|檔|戶|個|台|件|支|組|箱|包|人|回'
const GOODS = '台|件|支|組|箱|包|個'
/** 總額：不包含「單價」這些說法。 */
const TOTAL: Concept = { ...CONCEPTS.price, ask: /多少錢|多少元|價錢|金額|總額|營業額|業績|(?:賣|值|花|買)了?多少(?=錢|元|$|[,，。?？\s])|(?:做|收)了多少(?=錢|元|$|[,，。?？\s])|幾塊錢?|多少塊/ }
const MONEY = /金額|費用|總額|總價|營收|業績/
/** 每一筆是其中一部分，分組比較時要加起來的數字。 */
const ADDS = /工時|時數|預算|費用|支出|開銷|花費|成本|里程|用量|人次/
/** 表格的名稱本身就在說錢。 */
const MONEY_TABLE = /費用|支出|開銷|花費|營收|業績|收入|預算/

/** 問題裡出現的內容；listed 表示有些格子不只這一項，n 是有幾筆。 */
interface Said { v: string; listed: boolean; n: number }

export async function readTable(db: Db, cat: Catalog, table: Table, question: string, today: string, clock?: Clock, seen: Map<string, Said[]> = new Map()): Promise<Reading> {
  const t = new Text(question)
  const plan = emptyPlan()
  const { filters } = plan
  const extra: string[] = []
  let score = 0
  const { fields } = table
  const own = fields.filter((f) => !f.primaryKey)
  const linked = fields.flatMap((f) => {
    const target = f.kind === 'link' && !f.lookup ? cat.tables.find((x) => x.name === f.linkTable) : undefined
    return target && target !== table && target.primaryKey ? [{ link: f, target }] : []
  })
  const jargon = JARGON.find(([re]) => re.test(table.name))?.[1]
  const has = (re: RegExp) => re.test(t.all)
  const nameOf = (f: Field) => nameParts(f.name).base
  const says = (f: Field) => [f.name, nameOf(f)].some((n) => pattern(n)?.test(t.all))
  const mentioned = new Set(own.filter(says).map((f) => f.name))

  t.eat(CHAT)
  t.eat(/(?<=預算|單價|售價)\s*一[台個件支]/)
  t.eat(/(?<=\s{3})人(?!數|員)/)
  // 「包含還沒上市的」：說清楚不必篩選。
  t.eat(/[(（]?(?:包含|包括|含|連)(?:還沒有?|尚未|未|已經?)[^,，。\s]{1,5}?的(?:也|都)*(?:要?算|要)?(?:進去|進來)?[)）]?/)
  // 「全部狀態都算」：說清楚不必篩選。
  t.eat(/[(（]?含?(?:各種|全部|所有)狀態[)）]|(?:不分|不限|不看)狀態|狀態不分|(?:什麼|哪種|哪個)狀態(?:都|也)(?:要?算|可以|要|行)|狀態(?:不管|不論|不計|不用分|不拘|不限|都可以|不用管)|(?:不管|不論)[^,，]{0,8}(?:了沒|沒有?)(?:都[^,，]{0,6})?|[(（]?(?:不管|不論|無論)[^,，。;；]{0,6}?(?:狀態|都算)(?:都)?(?:要?算(?:進來|進去)?)?[)）]?|[(（]?(?:各種|每種|任何)狀態(?:都|也)(?:要?算(?:進來|進去)?|可以|要)|(?:全部|所有|各種)(?:的)?狀態(?:一起)(?:看|算|列)?|[(（]?(?:全部|所有)(?:的)?(?:狀態|訂單|資料)?(?:都|也)(?:要?算(?:進來|進去)?|一起算)[)）]?|沒有?(?:填)?[^,，。\s]{0,5}日期?的(?:就|先|都)?(?:先)?(?:不用|不要|不算|不必|不管|不看|跳過|略過)(?:算|列|管)?/)

  // ---- 表格裡真的有的內容 ----
  const hits: Hit[] = []
  /** 「出貨了沒」「什麼時候會出貨」：在問狀態，不是條件。 */
  const wondering = ({ from, to }: Span) => {
    const back = /^(?:(?:了|過)(?:沒有?|嗎)|沒有?)(?=[?？,，。\s呢啊]*$)/.exec(t.all.slice(to))
    const front = /(?:什麼時候|何時|哪一?天|幾時|哪時候?|多久)(?:會|可以|要|能|才)*$/.exec(t.all.slice(0, from))
    if (back) t.use(to, to + back[0].length)
    return !!(back || front)
  }
  const hit = (span: Span, source: Source, value: string, op: FilterOp, single = false, status = false) => {
    const p = status && hits.some((h) => h.label) && wondering(span) ? 'either' : polarity(t, span)
    hits.push({ ...span, source, value, op, no: p === 'no', either: p === 'either', label: source.f.name === source.owner.labelField, single })
  }
  const sources: Source[] = [...own.map((f) => ({ f, owner: table })), ...linked.flatMap(({ link, target }) => target.fields.filter((f) => !f.primaryKey && !f.lookup && !f.rollup).map((f) => ({ f, link, owner: target })))]
  const withOptions = sources.filter(({ f }) => (f.kind === 'select' || f.kind === 'multi' || (f.kind === 'person')) && f.options)
  interface Word { text: string; value: string; source: Source; op: FilterOp; single?: boolean }
  const words: Word[] = withOptions.flatMap((source) => source.f.options!.map((o) => ({ text: source.f.kind === 'person' ? o.split('@')[0]! : o, value: o, source, op: (source.f.kind === 'multi' ? 'contains' : 'is') as FilterOp })))
  const textual = sources.filter(({ f }) => ['text', 'link', 'links', 'longtext'].includes(f.kind) && !(f.kind === 'link' && linked.some((l) => l.link === f)))
  if (textual.length) {
    const plain = plainFor(question)
    const params: unknown[] = [question], may = mayBeInside(question, params)
    const inside = (v: string) => `(${may(v)} and strpos(${plain('$1')}, nullif(${plain(v)}, '')) > 0)`
    const wanted = (v: string) => `(${inside(v)} or ${v} ~ '[、,，;；]')`
    // 一格裡用頓號列出好幾項時（從 Excel 匯入的常是這樣），每一項分開比；listed 表示有些格子不只這一項。
    // 好幾張表連到同一張表時，那張表只查一次。
    const keys = textual.map(({ f, owner }) => JSON.stringify([question, owner.name, f.name]))
    const missing = textual.map((s, i) => ({ ...s, i })).filter(({ i }) => !seen.has(keys[i]!))
    if (missing.length) {
      const { rows } = await db.query<{ i: number; v: string; listed: boolean; n: number }>(missing.map(({ f, owner, i }) =>
      `(select ${i} as i, v, bool_or(v <> cell) as listed, max(n)::int as n
          from (${f.lookup ? `select v as cell, 0 as n from (${distinctText(cat, owner, f, wanted)}) d` : `select v as cell, n from (${countedText(cat, owner, f, wanted)}) d`}) x, unnest(case when cell ~ '[、,，;；]' then array[cell] || regexp_split_to_array(cell, '\\s*[、,，;；]\\s*') else array[cell] end) v
         where length(v) between 2 and 200 and ${inside('v')} group by v order by length(v) desc limit 20)`).join(' union all '), params)
      for (const { i } of missing) seen.set(keys[i]!, rows.filter((r) => r.i === i))
    }
    const rows = keys.flatMap((k, i) => seen.get(k)!.map((r) => ({ ...r, i })))
    for (const { i, v, listed, n } of rows) words.push({ single: n === 1, text: v.normalize('NFKC'), value: v, source: textual[i]!, op: textual[i]!.f.kind === 'text' && !listed ? 'is' : 'contains' })
  }
  // 只叫名字：「怡君姐手上有哪些客戶」。
  const people3 = textual.filter(({ f }) => f.kind === 'text' && /人$|員$|業務|窗口|負責/.test(nameOf(f)))
  if (people3.length) {
    const { rows } = await db.query<{ i: number; v: string }>(people3.map(({ f, owner }, i) => `(select distinct ${i} as i, v from (select ${textExpr(cat, owner, f)} as v from ${cat.ref(owner)} r) x where v ~ '^[一-龥]{3}$' and strpos($1, right(v, 2)) > 0 and strpos($1, v) = 0 limit 5)`).join(' union all '), [question])
    for (const { i, v } of rows) if (rows.filter((x) => x.i === i && x.v.slice(1) === v.slice(1)).length === 1) words.push({ text: v.slice(1), value: v, source: people3[i]!, op: 'is' })
  }
  // 長的先比，「Y.2 22110」才不會只對到「Y.2」；一樣長時，這張表自己的優先，其次是代表那一筆的名稱。
  const rank = (w: Word) => (w.source.link ? 0 : 2) + (w.source.f.name === w.source.owner.labelField ? 1 : 0)
  words.sort((a, b) => b.text.length - a.text.length || rank(b) - rank(a))
  // 「會員系統更新」是專案的名稱，裡面的「系統」不是閒聊。
  for (const w of words) if (w.text.length > 2) for (const m of t.all.matchAll(pattern(w.text) ?? /(?!)/g)) t.rest = t.rest.slice(0, m.index) + m[0] + t.rest.slice(m.index + m[0].length)
  /** 只有一個字的選項（例如等級 A），要連著欄位名稱的字才算，例如「A 級」「等級 A」。 */
  /** 「現行主機板」是欄位名稱，裡面的「主機板」不是在說那個選項。 */
  const outsideNames = (text: string) => {
    const spans = own.flatMap((f) => [...new Set([f.name, nameOf(f)])]).filter((n) => n.length > text.length && n.toLowerCase().includes(text.toLowerCase()))
      .flatMap((n) => [...t.all.matchAll(new RegExp(escape(n), 'gi'))].map((m) => ({ from: m.index, to: m.index + m[0].length })))
    if (!spans.length) return t.take(text)
    const kept = spans.map(({ from, to }) => ({ from, text: t.rest.slice(from, to) }))
    for (const { from, text: was } of kept) t.rest = t.rest.slice(0, from) + USED.repeat(was.length) + t.rest.slice(from + was.length)
    const taken = t.take(text)
    for (const { from, text: was } of kept) t.rest = t.rest.slice(0, from) + was + t.rest.slice(from + was.length)
    return taken
  }
  for (const w of words) {
    if (w.text.length > 1) { for (const h of outsideNames(w.text).slice(0, 1)) hit(h, w.source, w.value, w.op, w.single); continue }
    const name = nameOf(w.source.f)
    // 「等級是 A 或 B」「A、B 級的」
    if (!/各|每|分別/.test(t.all)) {
      const all = w.source.f.options?.filter((o) => o.length === 1).map(escape).join('') ?? ''
      const L = `(?<![a-z0-9])[${all}](?:\\s*(?:[或和跟與及、,/]|還是)\\s*[${all}])+(?![a-z0-9])`
      const [run] = all.length > 1 ? t.eat(new RegExp(`${escape(name)}(?:是|為)?\\s*(${L})\\s*(?:都|的)?|(${L})\\s*(?:${escape(name)}|${escape(name.slice(-1))})`, 'i')) : []
      if (run) { for (const o of w.source.f.options!) if ((run.m[1] ?? run.m[2])!.toUpperCase().includes(o.toUpperCase())) hit(run, w.source, o, w.op); continue }
      if (hits.some((h) => h.source === w.source && h.value === w.value)) continue
    }
    const re = new RegExp(`(?<![a-z0-9])${escape(w.text)}(?![a-z0-9])\\s*(?:${escape(name)}|${escape(name.slice(-1))}|(?=客戶|的客戶))|${escape(name)}(?:是|為)?\\s*${escape(w.text)}(?![a-z0-9])`, 'i')
    for (const h of t.eat(re).slice(0, 1)) hit(h, w.source, w.value, w.op)
  }

  // 「雲頂跟白鷺汽車差幾個」：其中一個只說了簡稱，而且只對得到一個名稱。
  for (const h of hits.filter((x) => x.label && !x.no)) {
    const front = /([\u4e00-\u9fff]{2,6})\s*[跟和與]\s*$/.exec(t.rest.slice(0, h.from))
    const behind = /^\s*[跟和與]\s*([\u4e00-\u9fff]{2,6})/.exec(t.rest.slice(h.to))
    for (const [m, from] of [[front, h.from - (front?.[0].length ?? 0)], [behind, h.to + (behind ? behind[0].length - behind[1]!.length : 0)]] as const) {
      if (!m) continue
      const v = textExpr(cat, h.source.owner, h.source.f)
      const { rows } = await db.query<{ v: string; k: string }>(`select distinct ${v} as v, k from ${cat.ref(h.source.owner)} r, unnest($1::text[]) k where starts_with(${v}, k)`, [Array.from({ length: m[1]!.length - 1 }, (_, i) => (m === front ? m[1]!.slice(i) : m[1]!.slice(0, m[1]!.length - i)))])
      const k = rows.map((x) => x.k).sort((a, b) => b.length - a.length)[0]
      const found = rows.filter((x) => x.k === k)
      if (!k || found.length !== 1 || hits.some((x) => x.value === found[0]!.v)) continue
      const start = from + (m === front ? m[1]!.length - k.length : 0)
      t.use(start, start + k.length)
      hits.push({ ...h, from: start, to: start + k.length, value: found[0]!.v })
    }
  }

  // 「平板 01、02、03」「投影機01跟02」：後面的沿用前面的名稱。
  for (const h of [...hits]) {
    const series = h.label && /^(.*?)(\d+|[a-z])$/i.exec(h.value)
    const more = series && /^(?:\s*[跟和與及或、,]\s*(?:\d{1,3}|[a-z])(?![a-z0-9]))+/i.exec(t.all.slice(h.to))
    if (!series || !more) continue
    const names = more[0].match(/\d+|[a-z]/gi)!.map((x) => series[1] + x.toUpperCase())
    const { rows } = await db.query<{ v: string }>(`select distinct ${textExpr(cat, h.source.owner, h.source.f)} as v from ${cat.ref(h.source.owner)} r where ${textExpr(cat, h.source.owner, h.source.f)} = any($1)`, [names])
    if (rows.length !== names.length) continue
    t.use(h.to, h.to + more[0].length)
    for (const { v } of rows) hits.push({ ...h, value: v })
  }
  t.eat(/(?<=\u0000)\s*(?:姐|哥|先生|小姐|經理|主任|老師|大哥|大姐|那邊|那裡)/)

  // 「PR 系列」：型號的開頭。
  const named = own.find((f) => f.name === table.labelField && f.kind === 'text')
  if (named) for (const h of t.eat(/(?<![a-z0-9])([a-z]{2,6})[-\s]?(?:系列|開頭)(?:的)?/i).slice(0, 1)) {
    const found = await containing(db, cat, table, [named], h.m[1]!)
    if (found) { filters.push({ field: named.name, op: polarity(t, h) === 'no' ? 'notContains' : 'contains', value: found.text }); score += 4 } else extra.push(t.all.slice(h.from, h.to))
  }
  // 說明前因後果的句子：裡面的日期與別張表的內容不是條件。
  const clauses = [...t.all.matchAll(/[^,，。?？!！~～;；\s]+(?: +(?:(?=[\da-z])|(?<=[\da-z] +))[^,，。?？!！~～;；\s]+)*/gi)].map((m) => ({ from: m.index, to: m.index + m[0].length, text: m[0] }))
  // 「我下禮拜要去中部，請問中部有哪些客戶」：同一個條件後面又說了一次。
  const repeated = (h: Hit) => t.all.lastIndexOf(t.all.slice(h.from, h.to)) > h.from
  const stories = clauses.length > 1 ? clauses.filter((c) => isStory(c.text) && (STRONG.test(c.text) || !hits.some((h) => !h.source.link && h.from >= c.from && h.from < c.to && !(repeated(h) && /^我/.test(c.text)))) || ASIDE.test(c.text) && !/的$|[嗎沒]$|哪|誰|幾|多少/.test(c.text)) : []
  const inStory = (at: number) => stories.some((c) => at >= c.from && at < c.to)
  for (const h of [...hits]) if (h.source.link && !h.label && inStory(h.from)) {
    const again = [...t.all.matchAll(new RegExp(escape(t.all.slice(h.from, h.to)), 'g'))].find((m) => !inStory(m.index))
    if (again) { h.from = again.index; h.to = again.index + again[0].length } else hits.splice(hits.indexOf(h), 1)
  }
  // 「VM-775 客戶嫌小，有沒有 40 吋以上的」「PJ-330 沒貨了，其他…」：要找的是別的，不是這一個。
  for (const h of [...hits]) {
    if (h.source.link || !h.single) continue
    const m = /^\s*(?:這[款台個支])?(?:的)?(?:客戶|客人|他們|對方)?(?:都)?(?:嫌|覺得|說)?(?:有點|太|嫌|已經)?(?:[大小重輕貴吵舊暗]|沒貨|缺貨|賣完|停產)了?\s*[,，]\s*(?=.*(?:有沒有|其他|別的|換|改|以上|以下|以內|哪(?!天|時|裡|一?年|個月)))/.exec(t.all.slice(h.to))
    if (!m || !/嫌|太|有點|貨|賣完|停產/.test(m[0])) continue
    t.use(h.from, h.to + m[0].length)
    hits.splice(hits.indexOf(h), 1)
  }
  // 「43 吋太大了」
  t.eat(new RegExp(`${NUM}\\s*(?:[a-z]+|公斤|公克|吋|元|塊錢?|台|個人?|人)?(?:的)?(?:有點|太|真的)+(?:大|小|重|輕|貴|便宜|多|少|遠)(?:了)?`))
  // 只是在說自己要做什麼的補充，裡面又沒有任何像條件的字。
  for (const m of t.all.matchAll(/[^,，。?？!！;；、\s()（）「」]+/g)) {
    if (/^(?:出門|出發|出貨)?(?:前)?要?先(?:問|跟|確認|看)/.test(m[0]) && !/哪|誰|幾|多少/.test(m[0]) && !hits.some((h) => !h.source.link && h.to > m.index && h.from < m.index + m[0].length)) { t.use(m.index, m.index + m[0].length); continue }
    if (ASIDE.test(m[0]) && !hits.some((h) => h.to > m.index && h.from < m.index + m[0].length) && !/[\d年月週季]|超過|以上|以下|以內|不到|沒|未|最|哪|誰|幾|多少|什麼|嗎|的$/.test(m[0]) && !own.some((f) => m[0].includes(checkName(f.name))) && !withOptions.some((s) => s.f.options!.some((o) => new RegExp(ALIAS[o] ?? '(?!)', 'i').test(m[0])))) t.use(m.index, m.index + m[0].length)
  }
  // 「讓我有個底」「這幾家我就先不跑」「我還沒概念」：整段都在說自己，沒有任何像條件的字。
  if (clauses.length > 1) for (const c of t.all.matchAll(/[^,，。?？!！;；]+/g)) {
    const s = c[0].trim()
    if (hits.some((h) => h.to > c.index && h.from < c.index + c[0].length) || !/^(?:(?:讓|因為|所以|不然)*我|這幾[家筆個張台]我)/.test(s)) continue
    if (!/要|需|找|查|列|的$|[\d月年週天過最]|哪|誰|多少|沒(?!概念|頭緒|印象)|未|幾(?![家筆個張台]我)|以[上下]|什麼|嗎$/.test(s)) t.use(c.index, c.index + c[0].length)
  }
  // 換個說法：「室外」「單槍」「人資」。
  for (const source of withOptions) for (const o of source.f.options!) {
    if (hits.some((h) => h.source.f === source.f && h.value === o)) { if (ALIAS[o] && !source.link && !o.startsWith('已')) t.eat(new RegExp(`(?:${ALIAS[o]})(?!外|內|周)`, 'i')); if (o.startsWith('已') && o.length > 2) t.eat(new RegExp(`(?:就是|也就是)(?:已|被)?${escape(o.slice(1))}`)); continue }
    // 「業務」多半是在說負責的業務，不是業務部。
    const unit = /^(.{2,})部$/.exec(o)?.[1]
    const region = /^([東西南北中])部$/.exec(o)?.[1]
    const said = [ALIAS[o], unit && !cat.tables.some((x) => x.fields.some((f) => f.name.includes(unit))) && escape(unit), region && `${region}(?:區|台灣|臺灣)`].filter(Boolean).join('|')
    if (said) for (const h of t.eat(new RegExp(said, 'i')).slice(0, 1)) hit(h, source, o, source.f.kind === 'multi' ? 'contains' : 'is')
  }
  // 「被抽單的，就是取消的」
  for (const h of hits) if (h.value.startsWith('已') && h.value.length > 2) t.eat(new RegExp(`(?:就是|也就是)(?:已|被)?${escape(h.value.slice(1))}`))
  // 「用手指點螢幕」說的不是螢幕這一類。
  for (const h of [...hits]) if (/(?:點|按|摸|碰|滑|觸)$/.test(t.all.slice(0, h.from)) && h.source.f.kind === 'select') hits.splice(hits.indexOf(h), 1)
  // 「筆電螢幕有 40 公分以上的」：緊接在一起的兩個選項，說的是前面那個的一部分。
  for (const h of [...hits]) {
    const whole = hits.find((x) => x !== h && x.source.f === h.source.f && x.source.link === h.source.link && x.source.f.kind === 'select' && x.to === h.from)
    if (whole && hits.filter((x) => x.source.f === h.source.f).length === 2) hits.splice(hits.indexOf(h), 1)
  }
  // 「只適合放辦公室」「其他都不建議」：複選裡只有這一個。
  for (const source of withOptions.filter((s) => s.f.kind === 'multi' && !s.link)) {
    const chosen = hits.filter((h) => h.source === source && !h.no)
    if (!chosen.length) continue
    const only = [...t.eat(/(?:只|僅)(?:適合|能|可以|建議)(?:用|放|擺|拿)?(?:在|到)?(?=\u0000)|(?:只|僅)有?(?:寫|填|勾|選|標)(?:了)?(?=\u0000)|(?:只|僅)有?(?=\u0000+(?:這)?[一1][種個項])/), ...t.eat(/其[他它](?:地方|場合|環境)?(?:就)?(?:都|也)?(?:不|沒)(?:建議|適合|能|行|可以|推薦|列|寫|勾)(?:用)?(?:的)?/)]
    if (only.length) t.eat(/(?<=\u0000)(?:這)?[一1][種個項]/)
    if (only.length) for (const o of source.f.options!) if (!chosen.some((h) => h.value === o)) filters.push({ field: source.f.name, op: 'notContains', value: o })
  }

  // 「誰說年底前要到貨」：整段話就寫在備註裡，裡面的日期不是條件。
  const notes = own.filter((f) => f.kind === 'longtext' || (f.kind === 'text' && /備註|說明|附註/.test(f.name)))
  if (notes.length) for (const part of t.rest.replace(/以前/g, '前').replace(/[要收會能拿]+(?=[到出交]貨)/g, '').split(/[\u0000,，。?？!！;；\s]/).filter((s) => s.length >= 5)) {
    const found = await phrase(db, cat, table, notes, part)
    if (!found || found.text.length < 5) continue
    const said = new RegExp([...found.text].map(escape).join('[以要收會能拿]*')).exec(t.all)?.[0]
    if (!said) continue
    const from = t.all.indexOf(said)
    filters.push({ field: found.field.name, op: polarity(t, { from, to: from + said.length }) === 'no' ? 'notContains' : 'contains', value: found.text })
    t.use(from, from + said.length); score += 5
    t.eat(/(?:有|說|交代|要|求|需|附|寫|提到|註明|希望)+(?:要)?(?:附上?|有)?(?=\u0000)/)
  }

  // ---- 日期 ----
  const dated = own.filter((f) => f.kind === 'date' || f.kind === 'datetime')
  const planned = dated.filter((f) => PLANNED.test(nameOf(f)))
  const usual = dated.filter((f) => !PLANNED.test(nameOf(f)) && !LATEST.test(nameOf(f)))
  const mainDate = usual[0] ?? (dated.length === 1 ? dated[0] : undefined)
  /** 每個日期欄位可能的說法；「預計出貨日」要有「預計」「該」才算。 */
  const stems = (f: Field) => {
    const stem = stemOf(f), next = /^下(?:一)?[次回](.{2,})$/.exec(stem)?.[1]
    return [stem, ...(next && !dated.some((d) => d !== f && stemOf(d) === next) ? [next] : []), ...(/單/.test(table.name) && /下單|訂|成立|接單/.test(stem) ? ['下單', '接單', '開單', '訂購', '成交', '[接下開訂](?:的|進來)', '(?<=[月日號就時])報(?!價中)', '[接下開訂](?:了|過)?(?:的|幾|多少)?[張筆]?(?:單|案)', '接', '開'] : []),
      ...(SAME[stem] ?? []).map((x) => (x.length > 1 ? x : `${x}(?:了|過|的)`)), ...(stem.length > 1 ? [stem.slice(0, 1), stem.slice(-1)].filter((c) => /[借還訂買修驗交]/.test(c)) : [])].filter(Boolean)
  }
  const whens: When[] = dated.length ? dates(t, today) : []
  // 「一月要出多少錢，預計出貨在明年一月」：後面那個說得比較清楚。
  for (const w of [...whens]) if (inStory(w.from) && !/訂|單|下[的了過]|借|還|貨|賣|業績|金額|上市|拜訪|確認|預計|出|交|到期/.test(clauses.find((c) => w.from >= c.from && w.from < c.to)!.text.replace(/[訂借]?[設產][備品]/g, ''))) whens.splice(whens.indexOf(w), 1)
  // 「1/10 前要出貨的，今天開始算」：今天是同一段時間的起點。
  for (const w of [...whens]) {
    const end = whens.find((x) => x !== w && !x.lo && x.hi)
    if (!end || w.lo !== today || !/^\s*(?:開始|起|以後|之後)/.test(t.all.slice(w.from).replace(/^今天/, ''))) continue
    whens.splice(whens.indexOf(w), 1); end.lo = today
    if (planned.length && end.hi! < today) end.hi = `${Number(end.hi!.slice(0, 4)) + 1}${end.hi!.slice(4)}`
  }
  // 「第三季下單金額總共多少，今年的」：整年的那段已經包含在內。
  for (const w of [...whens]) if (whens.length > 1 && w.lo && w.hi && /^(?:今年|去年|明年|本年度?)的?$/.test(w.label) && whens.some((x) => x !== w && x.lo && x.hi && x.lo >= w.lo! && x.hi <= w.hi!)) whens.splice(whens.indexOf(w), 1)
  const monthIn = (w: When) => /([\d一二三四五六七八九十]+)月/.exec(w.label)?.[1]
  for (const w of [...whens]) if (w.lo && monthIn(w) && !/年/.test(w.label) && whens.some((x) => x !== w && /年/.test(x.label) && monthIn(x) === monthIn(w))) whens.splice(whens.indexOf(w), 1)
  const stemHits: { f: Field; at: number; end?: number }[] = []
  for (const f of planned) {
    const stem = stemOf(f)
    if (/貨/.test(stem)) for (const h of t.take('交期')) stemHits.push({ f, at: h.from, end: h.to })
    const last = [...new Set([stem, stem.slice(0, 1), stem.slice(-1), ...(/貨/.test(stem) ? ['交貨', '交'] : [])])].filter(Boolean).map(escape).join('|')
    // 「預計這週要出的」「下週應該要還」；中間可以隔著日期。
    const re = new RegExp(`(?:預計|預定|預期|應該要?|應該|約好|說好|講好|答應|才會|會|該|要|得)[^,，。;；]{0,10}?(?:${last})(?:日期?|時間|的?日子|的時間|的日期)?`, 'g')
    for (const m of t.all.matchAll(re)) {
      // 「預計什麼時候出貨」是在問，前面的日期說的不是它。
      if (/什麼時候|何時|哪天|哪一天|幾號|幾時/.test(m[0])) { t.use(m.index, m.index + 2); t.use(m.index + m[0].length - 1, m.index + m[0].length); continue }
      if (/還沒|沒還/.test(m[0]) || !/預|該|好|答應|要|得|會/.test(m[0])) continue
      const strong = /預|該|好|答應/.test(m[0]) || (whens.length > 0 && !/^要(?:找|查|問|看)/.test(m[0]))
      if (!strong || (stem.length > 1 && m[0].endsWith(stem.slice(-1)) && !m[0].endsWith(stem) && /還沒/.test(t.all.slice(m.index - 2, m.index)))) continue
      stemHits.push({ f, at: m.index + m[0].length, end: m.index + m[0].length })
      const word = /^(?:預計|預定|預期|應該要?|應該|約好|說好|講好|答應|才會|會|該|要|得)/.exec(m[0])![0]
      t.use(m.index, m.index + word.length)
      const tail = new RegExp(`(?:${last})(?:日期?|時間|的?日子|的時間|的日期)?$`).exec(m[0])![0]
      t.use(m.index + m[0].length - tail.length, m.index + m[0].length)
    }
    for (const h of t.take(nameOf(f))) stemHits.push({ f, at: h.from, end: h.to })
    // 「出貨日已經過了」：沒有另一個出貨日時，說的就是預計出貨日。
    if (stem.length > 1 && !dated.some((d) => d !== f && nameOf(d).includes(stem))) for (const h of t.eat(new RegExp(`${escape(stem)}(?:日期?|的日子)`))) stemHits.push({ f, at: h.from, end: h.to })
    // 「到期還沒還的」：已經過了那一天。
    if (/還|繳|付|驗/.test(nameOf(f)) && !whens.length) for (const h of t.eat(/到期(?:了)?(?:卻|但)?(?=還沒|沒|未)/)) { filters.push({ field: f.name, op: 'lt', value: today }); score += 3; void h }
    if (/還|繳|付|驗/.test(nameOf(f))) for (const h of t.eat(/(?<!沒有?|未)(?:會|要)?到期(?:日)?(?:的)?/)) stemHits.push({ f, at: h.from })
  }
  for (const f of dated) if (!planned.includes(f)) for (const h of t.take(nameOf(f))) stemHits.push({ f, at: h.from, end: h.to })
  const isPast = (f: Field) => stemHits.some((s) => s.f === f)
  /** 這個日期說的是哪個欄位；說不準時是 null。 */
  const guessed = new Set<When>()
  const dateFor = (where: Span): Field | null => {
    const near = [...stemHits, ...dated.filter((f) => !planned.includes(f)).flatMap((f) => stems(f).flatMap((s) => [...t.all.matchAll(new RegExp(/[[(]/.test(s) ? s : escape(s), 'g'))].filter((m) => !hits.some((h) => h.from <= m.index && m.index < h.to)).map((m) => ({ f, at: m.index, end: undefined as number | undefined }))))]
      .map((s) => ({ f: s.f, far: (s.end !== undefined && s.end <= where.from ? where.from - s.end - 2 : Math.abs(s.at - where.to)) + (planned.includes(s.f) ? 0 : 0.5) })).sort((a, b) => a.far - b.far)
    // 「要到 1 月 15 號以後才出」：前面的「下單」說的是狀態。
    const later = /^(?:以後|之後|以前|之前|後|前)?才(?:會|要|能|可以)?([出交到還歸])/.exec(t.all.slice(where.to))?.[1]
    const due = later && planned.find((f) => nameOf(f).includes(later === '交' || later === '到' ? '貨' : later === '還' ? '還' : later))
    if (due) return due
    if (!near.length && whens.includes(where as When)) guessed.add(where as When)
    return near[0]?.f ?? (usual.length === 1 || (usual.length > 1 && dated.length === usual.length && !LATEST.test(usual[0]!.name)) ? usual.length === 1 ? usual[0]! : null : dated.length === 1 && !LATEST.test(nameOf(dated[0]!)) ? dated[0]! : null)
  }
  const zone = (day: string) => {
    if (!clock) return `${day}T00:00:00Z`
    const wall = Date.parse(`${day}T00:00:00Z`)
    const shown = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: clock.timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(wall).map((p) => [p.type, Number(p.value)]))
    return new Date(wall - (Date.UTC(shown.year!, shown.month! - 1, shown.day, shown.hour, shown.minute) - wall)).toISOString()
  }
  /** 「1 月預計要出的」：說的是還沒到的那個 1 月。 */
  const ahead = (f: Field, w: Pick<When, 'lo' | 'hi'> & { label?: string }) => (planned.includes(f) && w.label && /月|\/|元旦/.test(w.label) && !/[年個上下本這]/.test(w.label) && (w.hi ?? w.lo!) < shift(today, -150)
    ? { lo: w.lo && `${Number(w.lo.slice(0, 4)) + 1}${w.lo.slice(4)}`, hi: w.hi && `${Number(w.hi.slice(0, 4)) + 1}${w.hi.slice(4)}` } : w)
  const between = (f: Field, when: Pick<When, 'lo' | 'hi'> & { label?: string }): AskFilter[] => {
    const { lo, hi } = ahead(f, when)
    return (f.kind === 'date' && lo === hi && lo ? [{ field: f.name, op: 'is', value: lo }]
    : [...(lo ? [{ field: f.name, op: 'gte' as const, value: f.kind === 'date' ? lo : zone(lo) }] : []), ...(hi ? [f.kind === 'date' ? { field: f.name, op: 'lte' as const, value: hi } : { field: f.name, op: 'lt' as const, value: zone(shift(hi, 1)) }] : [])])
  }

  // ---- 勾選，以及「已出貨」「報價中」換個說法 ----
  const record = hits.filter((h) => h.label && h.single && !h.source.link && h.op === 'is' && !h.no)
  /** 指定了某一筆，又在問它的狀況時，問到的內容不是條件。 */
  let asking = record.length > 0 && has(/嗎|沒[有?？\s]*$|了沒|誰|哪|幾|多少|什麼|何時|怎|^.*(?:有沒有|能不能|是不是|可不可以|會不會|有無)/) || (record.length > 0 && /有沒有|能不能|是不是|可不可以|會不會|有無|(.)不\1/.test(question))
  const loose = (o: string) => {
    const core = o.replace(/^已/, '').replace(/中$/, '')
    return core !== o && core.length > 1 && !dated.some((f) => stemOf(f) === core && !planned.includes(f)) ? core : null
  }
  for (const source of withOptions.filter((s) => !s.link)) {
    for (const o of source.f.options!) {
      if (hits.some((h) => h.source.f === source.f && h.value === o)) continue
      if (o.startsWith('已') && o.length > 2) for (const h of t.eat(new RegExp(`已經${escape(o.slice(1))}(?:了|過)?(?!日)`)).slice(0, 1)) hit(h, source, o, source.f.kind === 'multi' ? 'contains' : 'is', false, true)
      if (hits.some((h) => h.source.f === source.f && h.value === o)) continue
      const core = loose(o)
      if (!core) continue
      const re = o.startsWith('已') ? `(?<!待|等|等著|預計|預定|什麼時候|何時|哪天|可以)(?:已經|已|都)?${escape(core)}(?:了|過)?(?!日|要|時|前|後|的時候)` : `(?:還|正)?在?${escape(core)}(?:中|的|階段)?(?!日|單)`
      for (const h of t.eat(new RegExp(re)).slice(0, 1)) hit(h, source, o, source.f.kind === 'multi' ? 'contains' : 'is', false, true)
    }
  }
  for (const source of withOptions.filter((s) => !s.link && s.f.kind === 'select')) for (const o of source.f.options!) {
    const core = o.startsWith('已') ? loose(o) : null
    if (core && !hits.some((h) => h.source.f === source.f && h.value === o)) for (const h of t.eat(new RegExp(`(?:已經|已)${escape(core[0]!)}(?:了|掉|完)`)).slice(0, 1)) hit(h, source, o, 'is', false, true)
  }
  /** 「不要螢幕跟筆電」「取消跟報價的不算」：連在一起說的，否定也一起算。 */
  const joinNegated = () => {
    hits.sort((a, b) => a.from - b.from)
    for (const [i, h] of hits.entries()) {
      const prev = hits[i - 1]
      if (prev && (prev.either || h.either) && prev.source.f === h.source.f && /^(?:的)?\s*[和跟與及或、]\s*$/.test(t.all.slice(prev.to, h.from))) prev.either = h.either = true
      if (prev && prev.no && !h.no && !/^已經/.test(t.all.slice(h.from)) && prev.source.f === h.source.f && /^\s*[和跟與及或、]\s*$/.test(t.all.slice(prev.to, h.from))) h.no = true
      if (prev && !prev.no && h.no && prev.source.f === h.source.f && /^\s*[和跟與及或、]\s*$/.test(t.all.slice(prev.to, h.from))) prev.no = true
    }
  }
  joinNegated()
  // 「已下單跟已出貨都算」：說的是這兩種，不是不分狀態；「取消的也算」才是不必篩掉。
  const together = hits.filter((h) => h.either && !h.source.link && h.source.f.kind === 'select')
  if (together.length > 1 && !together.some((h) => /報價|取消|作廢/.test(h.value)) && !/也(?:要)?算|包[含括]/.test(t.all) && together.every((h) => h.source.f === together[0]!.source.f) && together.length < together[0]!.source.f.options!.length) for (const h of together) h.either = false
  // 「已下單還沒出的」：前面已經說了狀態，「還沒出」只是再說一次。
  for (const source of withOptions.filter((s) => !s.link && s.f.kind === 'select')) {
    for (const o of source.f.options!) {
      const core = loose(o)
      if (!core) continue
      for (const h of t.eat(new RegExp(`(?:但|卻)?(?:還沒有?|尚未|沒|待|等著?)${escape(core[0]!)}(?:貨)?(?=的|[,，\\s]|$|裡)`)).slice(0, 1)) {
        if (hits.some((x) => x.source.f === source.f && !x.no)) continue
        // 選項照先後排列時，「還沒出」說的是前一步（已下單）；另外講到取消或報價時才是「不是已出貨」。
        const before = source.f.options![source.f.options!.indexOf(o) - 1]
        const step = before?.startsWith('已') && !source.f.options!.some((x) => x !== o && x !== before && t.all.includes(loose(x) ?? x))
        hits.push({ ...h, source, value: step ? before! : o, op: 'is', no: !step, either: false, label: false, single: false })
      }
    }
  }
  const checks = own.filter((f) => f.kind === 'checkbox')
  const allChecks: { f: Field; link?: Field }[] = [...checks.map((f) => ({ f })), ...linked.flatMap(({ link, target }) => target.fields.filter((f) => f.kind === 'checkbox' && !f.lookup).map((f) => ({ f, link })))]
  for (const { f, link } of allChecks) {
    const core = checkName(f.name)
    const done = nameOf(f).startsWith('已')
    // 「已歸還」會說「還了」「還沒還」；「已簽約」會說「簽了」。
    const short = done && core.length > 1 ? /還$/.test(core) ? '還' : core[0]! : null
    let span: Span | undefined = t.take(nameOf(f))[0] ?? t.take(core)[0]
    let no: boolean | null = null
    let picked = false
    let pending = false
    for (const [name, yes, not] of SYNONYMS) {
      if (!name.test(core)) continue
      if (span) { t.eat(yes); t.eat(not); continue }
      const [a] = t.eat(yes)
      const [b] = a ? [] : t.eat(not)
      if (a) { span = a; no = false } else if (b) { span = b; no = true }
    }
    if (short) {
      const [un] = t.eat(/^還$/.test(short) ? /(?:還)?沒(?:有)?(?:拿|收|送)回來?/ : new RegExp(`(?:還沒有?|沒有?)(?:跟我們|跟咱們)?${escape(short)}(?:好|了|下來?)?(?:${escape(core.slice(1))}|(?<=下來?))`)).concat(t.eat(new RegExp(`(?:都|也|卻|但|但是|結果)?(?:還沒有?|尚未|沒有?|未)(?:被|有人)?${escape(short)}(?![收名到])(?:回來|回去|了|的)?`)))
      // 「都還了嗎，沒還的列給我」：先問一句，再說要看哪些。
      if (un) { span ??= un; no = true; picked = /的$/.test(t.all.slice(un.from, un.to)) } else {
        const asks = /還$/.test(short) && hits.some((h) => h.label && !h.source.link) ? new RegExp(`${escape(short)}(?:回來)?了(?:嗎|沒)(?=[?？,，\\s]|$)`).exec(t.all) : null
        if (asks) { t.use(asks.index, asks.index + asks[0].length); span ??= { from: asks.index, to: asks.index + asks[0].length }; pending = true }
        const [yes] = t.eat(new RegExp(`(?:已經|已|都)?${escape(short)}(?:好|了|過)${escape(core.slice(1) || '回來')}|(?:已經|已|都)?${escape(short)}(?:回來|了)(?!沒|時)|(?:已經|已)${escape(short)}(?![收名到])|(?<=[又的])${escape(short)}約?的`))
        if (yes && !span) span = yes
        const [ask] = t.eat(new RegExp(`${escape(short)}(?:回來)?了(?:沒|嗎(?=[?？,，\\s]|$))`))
        if (ask) { span ??= ask; pending = true }
      }
      if (/還$/.test(short)) {
        const [out] = t.eat(/(?:還)?在(?:誰(?:的)?手上|誰那[裡邊]?|外面|外)/)
        if (out && no === null && !span) { span = out; no = true }
        // 「目前誰拿走」「某某手上有哪些」
        const now = !span && !linked.some(({ target }) => t.all.includes(target.name)) && !cat.tables.some((x) => x !== table && /客戶|產品/.test(x.name) && t.all.includes(x.name)) && !/過/.test(t.all) && /手上|身上|(?:目前|現在)(?:有人|被人?)?[^,，]{0,2}借(?:出|走|用中|的是|著|去)|(?:目前|現在)有人借|還(?:被|在)?借(?:走|出|著|用)|(?:目前|現在)[^,，]{0,8}(?:誰|哪)|(?:誰|哪)[^,，]{0,4}(?:目前|現在)/.exec(t.all)
        if (now) { span = { from: now.index, to: now.index }; no = true }
      }
    }
    if (!span) continue
    score += link ? 1.5 : 3
    const p = pending || (no === null && done && wondering(span)) ? 'either' : polarity(t, span)
    if ((asking && !picked) || p === 'either') continue
    filters.push({ field: f.name, op: (no ?? p === 'no') ? 'isFalse' : 'isTrue', ...(link && { link: link.name }) })
  }

  // ---- 過期、還沒發生、多久沒有 ----
  const lapse = (f: Field, word: Span) => { filters.push({ field: f.name, op: 'lt', value: today }); score += 2; void word }
  if (planned.length) {
    const f = planned.find(isPast) ?? planned[0]!
    const [late] = t.eat(/(?:已經|已)?(?:逾期|過期|超期|遲還|延遲)(?:了)?|(?:已經|已)?(?:超過|過了|過掉)(?=\u0000)|(?<=\u0000)\s*(?:老?早就|早|已經|已|都|也|卻)*過[了掉](?:了)?(?!多)|(?<=\u0000)\s*(?:都)?已過(?!\d)/)
    if (late && !/\d/.test(t.all.slice(late.to, late.to + 3))) {
      lapse(f, late)
      // 逾期的意思是還沒完成。
      const done = checks.find((c) => nameOf(c).startsWith('已') && stemOf(f).endsWith(checkName(c.name).slice(-1)))
      if (/逾期|過期|超期|遲/.test(late.m[0]) && done && !filters.some((x) => x.field === done.name)) filters.push({ field: done.name, op: 'isFalse' })
    }
  }
  // 「七八月跑過之後就沒再去」：最近一次就在那段時間。
  // 「今年四季各下了多少」「哪個月下單金額最高」先記著，後面決定怎麼分。
  if (whens.length) for (const f of dated.filter((d) => LATEST.test(nameOf(d)))) t.eat(new RegExp(`(?<![天日週周年月期拜])(?:之後|以後|後來)?(?:就)?(?:都)?(?:沒有?|不曾)再?(?:去|來|${[stemOf(f), ...(SAME[stemOf(f)] ?? [])].map(escape).join('|')})(?:過|了)?`))
  // 「該還了卻還沒還」
  for (const f of planned) {
    const last = stemOf(f).slice(-1)
    const m = new RegExp(`(?:早就|已經)?(?:應該|該)(?:要)?${escape(last)}了?(?:卻|但是?|可是|結果|又|還)*(?=還?沒)`).exec(t.all)
    const due = m && { from: m.index, to: m.index + m[0].length }
    if (due) t.use(due.from, due.to)
    if (due && checks.some((c) => filters.some((x) => x.field === c.name && x.op === 'isFalse')) && !whens.length && !filters.some((x) => x.field === f.name)) lapse(f, due)
  }
  // 「從 8 月起就沒再確認」
  for (const w of [...whens]) {
    const f = w.lo && !w.hi ? dated.find((d) => !planned.includes(d) && new RegExp(`^(?:就|都|一直)*(?:沒有?|不曾|未)再?(?:有)?(?:${[stemOf(d), ...(SAME[stemOf(d)] ?? [])].map(escape).join('|')})`).test(t.all.slice(w.to))) : undefined
    if (!f) continue
    filters.push({ field: f.name, op: 'lt', value: f.kind === 'date' ? w.lo! : zone(w.lo!) }); score += 3
    whens.splice(whens.indexOf(w), 1); t.eat(/(?<=\u0000)(?:就|都|一直)*(?:沒有?|不曾|未)再?(?:去|來|看|跑)?過?(?=\u0000|確|拜|的|[,，\s]|$)/)
  }
  // 「超過 90 天沒確認」「90 天以上沒有拜訪」
  for (const h of t.eat(new RegExp(`(?:已經|已)?(超過|至少|大於)?\\s*(${NUM}|半)\\s*(天|日|個?(?:週|周|星期|禮拜)|個月|年)(以上)?(?:都|就)?(?:還)?(?:沒有?|未|不曾)(?:去|再|有|被)?`))) {
    const after = t.all.slice(h.to)
    let f = dated.filter((d) => !planned.includes(d)).map((d) => ({ d, i: after.search(new RegExp([stemOf(d), ...(SAME[stemOf(d)] ?? [])].map(escape).join('|'))) })).filter((x) => x.i >= 0 && x.i < 6).sort((a, b) => a.i - b.i)[0]?.d
    const n = h.m[2] === '半' ? 0.5 : parseNumber(h.m[2]!)
    if (!f && n !== null && usual.length === 1 && !whens.some((w) => !w.lo && w.hi) && /^(?:成交?|動靜|下文|消息|下單|確定|回|簽|處理|結)/.test(after)) f = usual[0]
    // 「超過 60 天沒去了」
    if (!f && /[去]$/.test(h.m[0])) f = dated.find((d) => /拜訪|造訪|訪視/.test(d.name))
    // 「報價超過一個月還沒成交的，就是 11/28 以前下的」：後面說了確切的日期。
    if (!f && /^(?:成交?|動靜|下文|消息|下單|確定|回|簽|處理|結)/.test(after) && whens.some((w) => !w.lo && w.hi)) { t.eat(/(?<=\u0000)(?:成交?|確定|動靜|下文|消息)的?/); continue }
    if (!f || n === null) { extra.push(t.all.slice(h.from, h.to)); continue }
    const u = h.m[3]!
    const [y, m, d] = today.split('-').map(Number) as [number, number, number]
    const day = /[天日]/.test(u) ? shift(today, -n) : u === '年' ? iso(Date.UTC(y, m - 1 - n * 12, d)) : u.endsWith('月') ? iso(Date.UTC(y, m - 1 - n, d)) : shift(today, -7 * n)
    const back = shift(day, h.m[1] === '至少' || (h.m[4] && !h.m[1]) ? 1 : 0)
    filters.push({ field: f.name, op: 'lt', value: f.kind === 'date' ? back : zone(back) })
    t.eat(/(?<=\u0000)(?:成交?|動靜|下文|消息)的?/)
    t.eat(new RegExp([stemOf(f), ...(SAME[stemOf(f)] ?? [])].map(escape).join('|')))
    score += 3
  }
  // 「下單日已經超過 30 天」「最近一次拜訪距今超過 90 天」：到今天為止過了多久。
  for (const f of dated.filter((d) => !planned.includes(d))) {
    const [h] = t.eat(new RegExp(`(?:${escape(nameOf(f))}|${escape(stemOf(f))}(?:日期?)?)(?:到現在|到今天|至今|距今|已經|已|都|也)*(超過|滿|至少|大於|有)\\s*(${NUM})\\s*(天|個?(?:週|周|星期|禮拜)|個月|年)(?:以上|了|以前|前)?`))
      .concat([...t.rest.matchAll(new RegExp(`(?<=\\u0000)(?:到現在|到今天|至今|距今|已經|已|都|也)*(超過|滿|至少|大於|有)\\s*(${NUM})\\s*(天|個?(?:週|周|星期|禮拜)|個月|年)(?:以上|了)?`, 'g'))].filter((m) => stemHits.some((x) => x.f === f && x.end === m.index)).map((m) => { t.use(m.index, m.index + m[0].length); return { from: m.index, to: m.index + m[0].length, m } }))
    if (!h) continue
    const n = parseNumber(h.m[2]!)!
    const [y, m, d] = today.split('-').map(Number) as [number, number, number]
    const day = shift(h.m[3] === '天' ? shift(today, -n) : h.m[3] === '年' ? iso(Date.UTC(y - n, m - 1, d)) : h.m[3]!.endsWith('月') ? iso(Date.UTC(y, m - 1 - n, d)) : shift(today, -7 * n), /滿|至少/.test(h.m[1]!) ? 1 : 0)
    filters.push({ field: f.name, op: 'lt', value: f.kind === 'date' ? day : zone(day) }); score += 3
    t.eat(/最近一次|上一?次/)
  }
  // 「還沒到期的」
  if (planned.length === 1 && /還|繳|付|驗/.test(nameOf(planned[0]!))) for (const h of t.eat(/(?:還沒有?|尚未|未|沒)到期(?:的)?/).slice(0, 1)) { filters.push({ field: planned[0]!.name, op: 'gte', value: today }); score += 3; void h }
  // 「還沒過預計出貨日的」
  for (const f of planned) if (isPast(f)) for (const h of t.eat(/(?:還沒有?|尚未|沒有?|未)(?:超)?過(?=\u0000)/).slice(0, 1)) { filters.push({ field: f.name, op: 'gte', value: today }); score += 3; void h }
  // 「預計歸還日還沒到」
  for (const f of planned) if (isPast(f)) for (const h of t.eat(/(?<=\u0000)\s*(?:都|卻|但|又)?(?:還沒有?|尚未|未|沒)到(?:的)?(?!貨)/).slice(0, 1)) { filters.push({ field: f.name, op: 'gt', value: today }); score += 3; void h }
  // 「下一個要上市的」：還沒到的裡面最近的那個。
  for (const f of dated.filter((d) => d.kind === 'date' && !LATEST.test(nameOf(d)))) {
    const next = plan.take === null && stemOf(f) ? new RegExp(`下一?[個款台支張筆批](?:即將|準備|預計|要|會)*(?=${escape(stemOf(f))})`).exec(t.all) : null
    if (next) {
      t.use(next.index, next.index + next[0].length)
      filters.push({ field: f.name, op: 'gt', value: today }); plan.sorts = [{ field: f.name, desc: false }]; plan.take = 1; score += 5 }
  }
  // 「還沒上市的產品有哪些訂單」：說的是連結對象的日期。
  for (const { link, target } of linked) for (const f of target.fields.filter((x) => x.kind === 'date' && !x.lookup && !LATEST.test(nameOf(x)) && !PLANNED.test(nameOf(x)) && stemOf(x).length > 1)) {
    const [h] = t.eat(new RegExp(`(?:還沒有?|尚未|未)${escape(stemOf(f))}(?:的)?`))
    if (h) { filters.push({ field: f.name, op: 'gt', value: today, link: link.name }); score += 1.5 }
  }
  // 「有拜訪日期的才算」
  for (const f of dated) if (t.eat(new RegExp(`(?:要)?有(?:填)?(?:${escape(nameOf(f))}|${escape(stemOf(f))}日期?)的(?:(?:才|再)(?:要)?(?:算|列|看)|(?:那些|那幾家|那幾個)?就(?:好|行|可以))`)).length || t.eat(/(?:要)?有\u0000+(?:日期?)?的(?:(?:才|再)(?:要)?(?:算|列|看)|(?:那些|那幾家|那幾個)?就(?:好|行|可以))/).length) { filters.push({ field: f.name, op: 'notEmpty' }); break }
  for (const f of dated) {
    const stem = escape(stemOf(f))
    if (!stem) continue
    const name = escape(nameOf(f))
    // 「沒有拜訪紀錄」「還沒填預計出貨日」
    // 「還沒到上市日」
    const [before] = planned.includes(f) ? [] : t.eat(new RegExp(`(?:還沒有?|尚未|沒有?|未)到(?:${name}|(?=\\u0000))(?:的)?`)).filter((h) => t.all.slice(h.from, h.to + name.length).includes(nameOf(f)))
    if (before) { filters.push({ field: f.name, op: 'gt', value: f.kind === 'date' ? today : zone(shift(today, 1)) }); score += 3; continue }
    const blank = planned.includes(f) || LATEST.test(nameOf(f))
    const [none] = [
      ...(blank ? [...t.all.matchAll(new RegExp(`連?${name}(?:都|也)(?:還)?沒有?(?:填|寫)?|(?:還沒有?|沒有?|尚未有)${name}(?:的)?(?![在早晚])`, 'g'))].map((m) => { t.use(m.index, m.index + m[0].length); return m }) : []),
      ...(blank ? t.eat(new RegExp(`連?(?:一次|半次)?${stem}(?:過|紀錄|記錄|日期?)*(?:都|也)(?:還)?沒有?(?:紀錄|記錄|過|填|寫)?`)) : []),
      ...(blank ? t.eat(new RegExp(`(?:完全|都|從來)?(?:還沒有?|尚未|沒有?|未|從未|從沒)(?:去|有|被|做)?(?:任何|半點)?(?:的)?${stem}(?:過|紀錄|記錄|日期?)(?:的)?`)) : []),
      ...[...t.all.matchAll(new RegExp(`(?:還沒有?|尚未|沒有?|未|漏掉?|忘(?:了|記))(?:有)?(?:填寫?|記錄過?|紀錄過?|登記過?|押|寫|設定?|給|排|定|確定|註明|標)(?:上|好|過)?(?:${name}|${stem}日期?|日期)`, 'g'))].map((m) => { t.use(m.index, m.index + m[0].length); return m }),
    ]
    if (none) {
      // 「沒填日期的跳過」
      const at = 'from' in none ? none.to : none.index + none[0].length
      const skip = /^的?(?:就|都|先)?(?:跳過|略過|不算|不用算?|不要|排除)/.exec(t.all.slice(at))
      if (skip) t.use(at, at + skip[0].length)
      filters.push({ field: f.name, op: skip ? 'notEmpty' : 'empty' }); score += 3; continue
    }
    if (blank) continue
    const [later] = t.eat(new RegExp(`(?:還沒有?|尚未|沒有?|未|不要還沒)(?:正式)?${stem}(?:了|過)?(?:的)?(?:請|就|都)?(?:先)?(?:不要算|不用算|別算|不要|不算|除外|扣掉)?`))
    if (later && usual.includes(f)) {
      const skip = /(?:不要|不用|不|別)算$|(?:不要|除外|扣掉)$/.test(later.m[0])
      filters.push({ field: f.name, op: skip ? 'lte' : 'gt', value: f.kind === 'date' ? today : zone(shift(today, 1)) }); score += 3; continue
    }
    const [already] = t.eat(new RegExp(`(?:已經|已)${stem}(?:了|過)?|${stem}了(?!沒|幾|多)`))
    if (already && !whens.length && usual.includes(f)) { filters.push({ field: f.name, op: 'lte', value: f.kind === 'date' ? today : zone(shift(today, 1)) }); score += 2 }
  }

  // 「已經幾天沒確認了」「逾期幾天了」「還有幾天到期」：只有一筆時，直接算出天數。
  const howLong = /(?:幾|多少)天沒|(?:到|至)(?:今天|現在|今)(?:為止)?(?:已經)?(?:過了)?(?:幾|多少)天|(?:幾|多少)天了|(?:逾期|過期|超期|過了|遲了?|晚了?)(?:了)?(?:幾|多少)天|(?:還有|還剩|剩下?|距離)[^,，。]{0,8}(?:幾|多少)天/.exec(t.all)
  if (howLong) {
    const since = !/^(?:還有|還剩|剩|距離)/.test(howLong[0]) || /上次|已經/.test(howLong[0])
    const f = /沒/.test(howLong[0]) ? dated.find((d) => !planned.includes(d) && t.all.includes(stemOf(d))) : planned.find(isPast) ?? dated.find((d) => !planned.includes(d) && t.all.includes(stemOf(d))) ?? planned[0]
    if (f) { plan.calc = { op: 'max', field: f.name, days: since ? 'since' : 'until' }; score += 1; if (/^(?:到|至)/.test(howLong[0])) whens.length = 0; t.eat(/距?離/); t.eat(/(?:已經)?(?:幾|多少)天沒有?|(?:還有?|還剩|剩下?|距離)(?=.{0,8}天)|(?:幾|多少)天/) }
  }

  // 「有寫備註的客戶」
  for (const f of own.filter((x) => ['text', 'longtext', 'number', 'select', 'date', 'link'].includes(x.kind) && !/庫存|數量/.test(x.name))) {
    if (t.eat(new RegExp(`(?<![沒還])有(?:寫|填|留|註明)(?:了|任何)?${escape(nameOf(f))}(?:的)?|${escape(nameOf(f))}(?:欄)?有(?:寫|填|留)(?:東西|內容|字|資料)?(?:的|(?=[,，\\s]|$))`)).length) { filters.push({ field: f.name, op: 'notEmpty' }); score += 3 }
    // 「有現行主機板的組合」：有連到就算。
    else if (f.kind === 'link' && nameOf(f).length > 2 && t.eat(new RegExp(`(?<![沒還])有${escape(nameOf(f))}的`)).length) { filters.push({ field: f.name, op: 'notEmpty' }); score += 3 }
  }
  // 「沒有寫任何備註」
  for (const f of own.filter((x) => ['text', 'longtext', 'number', 'select', 'link', 'person'].includes(x.kind) && !/庫存|數量/.test(x.name))) {
    if (!t.eat(new RegExp(`(?:還沒有?|沒有?|未)(?:寫|填|留|有)?(?:任何|半點)?${f.kind === 'link' ? '' : '(?:的)?'}${escape(nameOf(f))}(?=的|[,，\\s\\u0000]|$|而且|又|也|但|跟|和|或)${f.kind === 'link' ? `|(?<!沒)缺(?:少)?${escape(nameOf(f))}(?=的|[,，\\s]|$)|${escape(nameOf(f))}沒有(?=的|[,，\\s]|$)` : ''}`)).length) continue
    filters.push({ field: f.name, op: 'empty' }); score += 3
  }
  // 「拜訪日跟備註兩個都空的」
  for (const m of [...t.all.matchAll(/([^,，。\s]{1,10})[跟和與及、]([^,，。\s跟和與及、]{1,10}?)(?:兩個|兩格|兩欄)?(?:都|皆)(?:是|還)?(?:空白?|沒有?(?:填|寫))(?:的)?/g)]) {
    const last = (s: string) => own.filter((f) => s.endsWith(nameOf(f)) || (f.kind === 'date' && [`${stemOf(f)}日期`, `${stemOf(f)}日`].some((n) => s.endsWith(n)))).sort((a, b) => nameOf(b).length - nameOf(a).length)[0]
    const [a, b] = [last(m[1]!), last(m[2]!)]
    if (!a || !b || a === b) continue
    t.use(m.index, m.index + m[0].length); score += 6
    for (const f of [a, b]) if (!filters.some((x) => x.field === f.name && x.op === 'empty')) filters.push({ field: f.name, op: 'empty' })
  }
  // 「備註什麼都沒寫」「尺寸那格是空的」「預計出貨日沒填」
  for (const m of [...t.all.matchAll(/(?:那?[一格欄]*(?:什麼)?(?:都|是|還)?)?(?:空白|空的|空著|漏填|漏寫|忘(?:了|記)填|沒有?填|未填|沒有?寫|沒有?押|沒有?值|沒有?資料)(?:的)?/g)]) {
    if (t.rest.slice(m.index, m.index + m[0].length).includes(USED) || (t.rest[m.index + m[0].length] === USED && !m[0].endsWith('的'))) continue
    const before = own.flatMap((f) => [nameOf(f), ...(f.kind === 'date' ? [`${stemOf(f)}日期`, `${stemOf(f)}日`, '日期'] : [])].map((n) => ({ f, at: t.all.lastIndexOf(n, m.index), n }))).filter((x) => x.at >= 0 && m.index - x.at - x.n.length <= 6).sort((a, b) => b.at + b.n.length - a.at - a.n.length || Number(/^日期$/.test(a.n)) - Number(/^日期$/.test(b.n)))[0]
    if (!before) continue
    t.use(before.at, m.index + m[0].length)
    if (before.n === '日期' && filters.some((x) => x.op === 'empty')) continue
    filters.push({ field: before.f.name, op: 'empty' }); score += 3
  }

  // ---- 有沒有別張表的資料連過來 ----
  for (const { table: source, field: link } of cat.incomingLinks(table.name)) {
    // 「某某公司有下過單嗎」問的是那張表的資料，不是這一筆。
    if (record.length || link.kind !== 'link' || source === table || !table.primaryKey) continue
    const verbs = /單|訂|採購|銷售/.test(source.name) ? '下過?單|下過?(?:任何)?訂單|訂過?(?:東西|貨)?|買過?(?:東西)?|成交過?' : /借|租/.test(source.name) ? '借過?|被借過?' : `有過?${escape(source.name)}`
    const [never] = t.eat(new RegExp(`(?:從來|一直|都|到現在都|到現在)*(?:從未|從沒|還沒有?|尚未|沒有?|未)(?:被)?(?:人)?(?:有)?(?:任何|半張|一張)?(?:${verbs}|${escape(source.name)})(?:過)?`))
    const [absentIn] = never ? [] : t.eat(new RegExp(`(?:從來|完全)?(?:沒有?|未|不曾)(?:出現|列|寫|放)(?:過)?在(?:任何|哪)?(?:一)?張?${escape(source.name)}(?:裡|中|上)?(?:面)?(?:過)?|一[張筆](?:訂)?單(?:都|也)沒有?(?:下|訂|買)?(?:過)?|一[次張筆]${/單/.test(source.name) ? '(?:訂)?單' : escape(source.name)}?(?:都|也)?(?:沒有?|未)(?:下|訂|買|借)?(?:過)?|(?:在)?${escape(source.name)}(?:裡|中)?(?:面)?(?:連)?(?:一[筆張次]|半[筆張次])?(?:都|也)沒有?(?:出現)?(?:過)?`))
    if (never || absentIn) { filters.push({ field: source.name, op: 'isFalse', from: link.name }); score += 4; break }
    const [ever] = t.eat(new RegExp(`有(?:過)?(?:下過單|訂過(?:東西|貨)?|買過(?:東西)?|${escape(source.name)})|(?:下過單|買過東西)`))
    // 「還沒上市的型號就已經有訂單了，找出這些單」：要看的是單。
    if (ever) { filters.push({ field: source.name, op: 'isTrue', from: link.name }); score += /單/.test(source.name) && /(?:這|那|哪)(?:些|幾張)(?:訂)?單/.test(t.all) ? -6 : 3; break }
  }

  // 「訂單上的業務跟客戶原本的業務不同人」
  for (const l of linked) {
    const mine = own.find((f) => ['text', 'select', 'person'].includes(f.kind) && l.target.fields.some((x) => x.name === f.name && x.kind === f.kind))
    if (!mine) continue
    const [h] = t.eat(new RegExp(`(?:接單的?|(?:訂|這張)?單(?:子)?上?的)?${escape(mine.name)}(?:人員)?(?:跟|和|與|不是)[^,，。]{0,8}?${escape(l.link.name)}[^,，。]{0,6}?${escape(mine.name)}(?:人員)?(?:是|並)?(不一樣|不同|不是同一|不相同|不符|對不起來|一樣|相同|是同一)(?:個)?(?:人)?(?:的)?`))
    if (h) { filters.push({ field: mine.name, op: h.m[1]!.startsWith('不') || h.m[1] === '對不起來' ? 'isNot' : 'is', than: { field: mine.name, link: l.link.name } }); score += 8; break }
  }

  // ---- 數字欄位：問法 ----
  const numeric = own.filter((f) => f.kind === 'number').map((f) => ({ f, ...nameParts(f.name), concept: (Object.values(CONCEPTS) as Concept[]).find((c) => c.field.test(f.name)) }))
  /** 訂單的金額不是單價。 */
  for (const n of numeric) if (n.concept === CONCEPTS.price && MONEY.test(n.base)) n.concept = TOTAL
  type Numeric = (typeof numeric)[number]
  /** 連結對象的數字，例如訂單的產品有多重；只用在條件與相乘。 */
  const far = linked.flatMap(({ link, target }) => target.fields.filter((f) => f.kind === 'number' && !f.primaryKey && !f.lookup && !f.rollup).map((f) => ({ f, link, ...nameParts(f.name), concept: (Object.values(CONCEPTS) as Concept[]).find((c) => c.field.test(f.name)) })))
  const kindOf = (key: keyof typeof CONCEPTS) => numeric.find((n) => n.concept === CONCEPTS[key] || (key === 'price' && n.concept === TOTAL))
  const [price, stock, amount, people] = [kindOf('price'), kindOf('stock'), kindOf('amount'), kindOf('people')]
  // 「訂的數量比現在庫存還多」「庫存不夠出的訂單」：同一筆的兩個數字互比。
  const theirStock = far.find((x) => x.concept === CONCEPTS.stock)
  if (amount && !stock && theirStock) {
    const A = '(?:訂(?:購|的|貨)*)?(?:的)?(?:數量|台數|數目)', B = '(?:現在|目前|現有|[那這][個支台款]|該|剩下?|的|產品|倉庫)*(?:庫存|存貨|現貨)(?:的)?(?:數量|量|數)?'
    // 「庫存是夠的」
    const [plenty] = /\d+\s*(?:台|支|個|組|臺)/.test(t.all) ? [] : t.eat(/(?:庫存|存貨|現貨)(?:都|是|還)*(?:夠|足夠|充足)(?:出)?(?:的)?/)
    if (plenty) { filters.push({ field: amount.f.name, op: 'lte', than: { field: theirStock.f.name, link: theirStock.link.name } }); score += 7 }
    const [h] = t.eat(new RegExp(`${A}[^,，。]{0,3}?(?:比|超過|大於|多於|高於)(?:了)?${B}(?:還要?|更)?(?:多|大|高)?(?:的)?|${B}(?:比)?(?:不夠|不足|少於|低於|小於|不到|比)(?:訂單|訂購|出貨|出|訂)(?:的)?(?:數量|貨|量)?(?:還要?)?(?:少|低)?(?:的)?`))
    // 要把好幾張單加起來才能比，或問的是多幾台：這裡算不出來，說出來就好。
    if (h && /[多少差](?:了|出)?(?:幾|多少)|總數量?|總共/.test(t.all)) extra.push(t.all.slice(h.from, h.to))
    else if (h) { filters.push({ field: amount.f.name, op: 'gt', than: { field: theirStock.f.name, link: theirStock.link.name } }); score += 7
      // 問的是哪些型號時，要把每張單的數量加起來才知道，這裡只比得出單張。
      if (/哪[些幾][個款種支]?(?:型號|產品|商品|機型|機種)/.test(t.all)) extra.push(t.all.slice(h.from, h.to))
    }
  }
  /** 名稱或問法提到的數字欄位，離 at 最近的優先。 */
  const nearest = (at: number, list = numeric): Numeric | undefined => list.flatMap((n) => [
    ...[n.name, n.base, ...(n.base.length > 2 ? [n.base.slice(0, 2), n.base.slice(-2)] : [])].flatMap((w) => [...t.all.matchAll(pattern(w)!)].map((m) => ({ n, far: Math.abs(m.index - at) }))),
    ...(n.concept?.ask ? [...t.all.matchAll(new RegExp(n.concept.ask.source, 'g'))].map((m) => ({ n, far: Math.abs(m.index - at) + 1 })) : []),
  ]).sort((a, b) => a.far - b.far)[0]?.n

  // ---- 比較 ----
  // 同一個欄位提到兩個值，而且在問差多少或哪個比較…。
  const versusWords = t.eat(/差(?:多少|幾)(?=公|吋|歲|天)|(?<![售定單])價差(?:是)?(?:多少|多大)?|[多少](?:了|出|花|賣|接)*(?:多少|幾)(?:個人|[台張個筆家次元塊人])?|(?:相差|差了?|差距)(?:是)?(?:多少|幾|多大)?(?=[台個張筆家次元塊啊呢呀嗎]|錢|$|[?？(（,，。\s\u0000])|哪(?:一)?個?[月季年週區](?=[^,，最]{0,12}[高多低少好])|(?:哪|誰)[一]?[個台家位款支張項邊]?(?:的)?(?:人|員工)?(?:[賣訂接借買][得的]?)?(?:比較|較)?(?=[貴重輕大小多高低便划常])|比較(?=[貴重輕大小多少高低新舊便划常])|哪(?:一)?[個台款支種](?:的)?(?=(?:庫存|售價|重量|尺寸|價格|存貨|金額|數量|台數)(?:比較|較)?[貴重輕大小多少高低])/)
  const thanWord = /比(?!較|價)/.exec(t.rest)
  const bigger = (s: string): Adjective | null => ADJECTIVES.find((a) => a.re.test(s.replace(/多少|多大|多重|差/g, ''))) ?? null
  // 「急件跟非急件」
  let opposite: AskSide[] | null = null
  for (const f of own.filter((x) => x.kind === 'checkbox')) {
    const name = escape(checkName(f.name))
    const m = new RegExp(`(?:有)?${name}(?:的)?[跟和與](?:非|不是|沒有?|不|無)${name}(?:的)?`).exec(t.all)
    if (!m) continue
    t.use(m.index, m.index + m[0].length)
    for (const x of filters.filter((x) => x.field === f.name)) filters.splice(filters.indexOf(x), 1)
    opposite = [{ label: f.name.startsWith('已') ? f.name : checkName(f.name), filters: [{ field: f.name, op: 'isTrue' }] }, { label: f.name.startsWith('已') ? `未${f.name.slice(1)}` : `非${checkName(f.name)}`, filters: [{ field: f.name, op: 'isFalse' }] }]
  }
  let pair: { sides: AskSide[]; span: Span } | null = null
  const eachPeriod = whens.length === 2 && !!whens[0]!.hi && !!whens[1]!.lo && whens[0]!.hi < whens[1]!.lo && /(?:各|分別)(?:是|有|下|訂|接|賣|借|開|買|做|出)*了?(?:多少|幾)/.test(t.all)
  if (versusWords.length || thanWord || eachPeriod || (opposite && /各|分別/.test(t.all))) {
    const same = hits.filter((h) => !h.no && !h.either && hits.some((x) => x !== h && x.source.f === h.source.f && x.source.link === h.source.link && !x.no && !x.either)).sort((a, b) => a.from - b.from)
    const ranges = whens.filter(() => dated.length)
    if (same.length >= 2) {
      const chosen = same.filter((h) => h.source.f === same[0]!.source.f)
      pair = { sides: chosen.map((h) => ({ label: h.value, filters: [toFilter(h)] })), span: { from: chosen[0]!.from, to: chosen.at(-1)!.to } }
      for (const h of chosen) { hits.splice(hits.indexOf(h), 1); score += h.source.link ? 1.5 : 3 }
    } else if (ranges.length === 2) {
      const f = dateFor(ranges[1]!)
      if (f) {
        // 「今年上半年和下半年」：後面的沿用前面的年份。
        pair = { sides: ranges.map((w) => ({ label: w.label, filters: between(f, w) })), span: { from: ranges[0]!.from, to: ranges[1]!.to } }
        whens.length = 0
        score += 3
      }
    }
    else if (opposite) { pair = { sides: opposite, span: versusWords[0] ?? { from: 0, to: 0 } }; score += 3 }
    if (pair) { t.eat(/相比|比(?!較)/); t.eat(/(?<=\u0000)\s*[和跟與及vsVS、]+\s*(?=\u0000)/) }
  }

  // ---- 每一種各多少 ----
  interface Way { word: string; by: NonNullable<AskCalc['by']>; f: Field; own: boolean }
  const ways: Way[] = []
  let asPurpose: Way | null = null
  const way = (word: string, by: Way['by'], f: Field, own: boolean) => { if (word) ways.push({ word, by, f, own }) }
  const groupable = (f: Field) => ['text', 'select', 'multi', 'person', 'checkbox', 'link'].includes(f.kind) && !f.lookup
  for (const f of own.filter(groupable)) {
    const name = nameOf(f)
    way(name, { field: f.name }, f, true); way(`${table.name}${name}`, { field: f.name }, f, true); way(`${table.name}的${name}`, { field: f.name }, f, true)
    if (name.length === 2 && !/^業務|名稱|型號/.test(name)) { way(name.slice(-1), { field: f.name }, f, true); if (/類|型/.test(name[0]!)) way(name[0]!, { field: f.name }, f, true) }
    if (/場合|場所|環境/.test(name)) for (const w of ['使用場合', '使用環境', '場合', '環境']) way(w, { field: f.name }, f, true)
    if (/類/.test(name)) for (const w of ['類型', '種類', '分類', '品類']) way(w, { field: f.name }, f, true)
    if (/人$|員$|業務|窗口/.test(name)) { way('人', { field: f.name }, f, true); if (/業務/.test(name)) way('業務員', { field: f.name }, f, true) }
    if (f.kind === 'link') { const target = cat.tables.find((x) => x.name === f.linkTable); if (target?.labelField) way(nameParts(target.labelField).base, { field: f.name }, f, true) }
  }
  // 「哪個東西最常被借」「拿去做什麼，各幾次」
  const thing = own.find((f) => groupable(f) && f.kind !== 'checkbox' && (/借|租/.test(table.name) ? /設備|器材|物品|品名/ : /產品|商品|型號|品名/).test(f.name))
  if (thing) for (const w of ['東西', '器材', '物品']) way(w, { field: thing.name }, thing, true)
  const purpose = own.find((f) => groupable(f) && /用途|目的|事由/.test(f.name))
  if (purpose && /各|分別|每/.test(t.all)) for (const h of t.eat(/(?:都)?(?:是)?(?:拿去?|用來|借去|借來|用在)?(?:做|幹)(?:什麼|啥|嘛)/)) { t.use(h.from, h.to); way('', { field: purpose.name }, purpose, true); ways.push({ word: nameOf(purpose), by: { field: purpose.name }, f: purpose, own: true }); asPurpose = ways.at(-1)! }
  for (const { link, target } of linked) for (const f of target.fields.filter((x) => !x.primaryKey && ['text', 'select'].includes(x.kind) && x.name !== target.labelField)) {
    const name = nameOf(f)
    const by = { field: f.name, link: link.name }
    way(`${nameOf(link)}${name}`, by, f, false); way(`${nameOf(link)}的${name}`, by, f, false); way(`${nameOf(link)}所在${name}`, by, f, false); way(`${nameOf(link)}所在的${name}`, by, f, false); way(name, by, f, false)
    if (name.length === 2 && f.kind === 'select') { way(name.slice(-1), by, f, false); if (/類/.test(name[0]!)) way(name[0]!, by, f, false) }
  }
  ways.sort((a, b) => b.word.length - a.word.length || Number(b.own) - Number(a.own))
  /** 在這段話的開頭是哪一種分法。 */
  const wayAt = (s: string) => ways.find((w) => new RegExp(`^${escape(w.word)}`).test(s))
  let by: Way | null = asPurpose
  if (by) score += 3
  // 「每種產品各有幾款」：分的是類別。
  const category = own.find((f) => f.kind === 'select' && /^(?:類別|分類|種類|品類|類型)$/.test(nameOf(f)))
  if (!by && category && /產品|商品/.test(table.name) && /(?:多少|幾)[款個種支]/.test(t.all) && t.eat(/(?:每|各)(?:一)?種(?:產品|商品|機器)/).length) { by = { word: '', by: { field: category.name }, f: category, own: true }; score += 6 }
  // 「產品分哪幾類，各有幾個型號」
  if (!by && category && t.eat(/分(?:成|為)?(?:了)?(?:哪|多少)?幾?[類種](?=[^類種]*(?:各|分別))/).length) { by = { word: '', by: { field: category.name }, f: category, own: true }; score += 5; t.eat(/各有?幾[個款種](?:型號|產品|商品)?/) }
  // 「螢幕每種尺寸各有幾款」
  for (const f of own.filter((x) => x.kind === 'number' && !x.lookup)) {
    const [h] = by ? [] : t.eat(new RegExp(`(?:每一?|各)(?:個|種)?(?:不同)?(?:的)?${escape(nameOf(f))}`))
    if (h) { by = { word: nameOf(f), by: { field: f.name }, f, own: true }; score += 3 }
  }
  const EVERY: [RegExp, Every | 'quarter'][] = [[/^(?:個)?月份?/, 'month'], [/^(?:個)?季度?/, 'quarter'], [/^年/, 'year'], [/^(?:個)?(?:週|周|星期|禮拜)/, 'week'], [/^(?:一)?天|^日/, 'day']]
  for (const m of [...t.all.matchAll(/(?:每|各|按照?|依照?|照(?!\s*(?:售|定|單|牌)))(?:一)?(?:個(?!月)|位|家|種|類(?![別型的])|樣|項|款|間|台|張|名|支|區(?!域))?(?:不同)?(?:的)?/g)]) {
    if (t.rest[m.index] === USED) continue
    // 量詞本身可能就是分法，例如「每區」「每類」。
    for (const cut of /[區類]的?$/.test(m[0]) ? [m[0].search(/[區類]的?$/), m[0].length] : [m[0].length]) {
      const start = m.index + cut
      // 「每一家北部客戶」：中間隔著一個條件。
      const inside = hits.find((h) => h.from === start && !h.label)
      const end = inside ? inside.to + (/^的/.test(t.all.slice(inside.to)) ? 1 : 0) : start
      const rest = t.all.slice(end)
      const every = m[0].startsWith('每') || m[0].startsWith('各') ? EVERY.find(([re]) => re.test(rest)) : undefined
      if (every && mainDate && !by) {
        const f = dateFor({ from: m.index, to: end }) ?? mainDate
        by = { word: every[0].exec(rest)![0], by: { field: f.name, every: every[1] }, f, own: true }
      } else {
        const found = cut > 0 ? wayAt(rest) : undefined
        if (!found || by) continue
        by = found
      }
      t.use(m.index, end + by.word.length)
      score += by.own ? 3 : 2
      break
    }
  }
  // 「哪個部門借幾次」：沒有說最多，就是每一個都要。
  if (!by && !/最|前[\d兩二三四五六七八九十]/.test(t.all)) {
    const m = /哪(?:一)?(?:個|位|些|種|類|家)/.exec(t.all)
    const w = m && wayAt(t.all.slice(m.index + m[0].length))
    if (w && w.word.length > 1 && !/^客戶$|^產品$/.test(w.word) && /^[^,，。]{0,8}(?:多少|幾)(?:次|張|筆|家|件|台|錢)/.test(t.all.slice(m.index + m[0].length + w.word.length))) { by = w; score += w.own ? 3 : 2; t.eat(new RegExp(`哪(?:一)?(?:個|位|些|種|類|家)${escape(w.word)}`)) }
  }
  // 「四個類別的平均售價」「四種產品的平均售價」：剛好是全部的選項。
  if (!by) for (const f of own.filter((x) => x.kind === 'select' && !x.lookup)) {
    const words = [nameOf(f), ...(/類/.test(nameOf(f)) ? [table.name] : [])].map(escape).join('|')
    const h = new RegExp(`([兩三四五六七八九十\\d]{1,2})(?:個|種|大)(?:${words})`).exec(t.rest)
    if (h && parseNumber(h[1]!) === f.options!.length) {
      t.use(h.index, h.index + h[0].length)
      by = { word: '', by: { field: f.name }, f, own: true }; score += 3; break }
  }
  // 「四季各下了多少」
  if (!by && mainDate) for (const h of t.eat(/(?:一整年|一年)?(?:四|4)\s*季(?:度)?(?=\s*(?:各|分別|的))|(?:各|每)(?:一)?(?:個)?季(?:度)?/).slice(0, 1)) { by = { word: '季', by: { field: (dateFor(h) ?? mainDate).name, every: 'quarter' }, f: mainDate, own: true }; score += 3 }
  // 「10、11、12 月各幾張」
  if (!by && mainDate && /各|分別/.test(t.all) && whens.some((w) => /[、,跟和]/.test(w.label) && /月/.test(w.label))) { by = { word: '', by: { field: (dateFor(whens[0]!) ?? mainDate).name, every: 'month' }, f: mainDate, own: true }; score += 3 }
  // 「每一款各剩幾台」
  if (!by && !record.length) {
    const label = own.find((f) => f.name === table.labelField)
    const re = /產品|商品|型號/.test(table.name) ? /每一?款|各款/ : /客戶|公司|廠商/.test(table.name) ? /每一?家|各家/ : /單/.test(table.name) ? /每一?[張筆](?:訂)?單(?=[^,，]{0,4}(?:多少|幾))|各[張筆]單/ : null
    const house = /單/.test(table.name) ? linked.find((l) => /客戶|公司|廠商/.test(l.target.name)) : undefined
    if (house && t.eat(/每一?家|各家/).length) { by = { word: '', by: { field: house.link.name }, f: house.link, own: true }; score += 3 }
    else if (label && re && t.eat(re).length) { by = { word: '', by: { field: label.name }, f: label, own: true }; score += 2 }
  }
  // 「不同等級的客戶各…」「用途分布」「用途統計一下」
  if (!by) for (const w of ways.filter((x) => x.word.length > 1)) {
    const [h] = t.eat(new RegExp(`(?:不同(?:的)?|各種)${escape(w.word)}${/各|分別|每/.test(t.all) ? '' : '(?!)'}|${escape(w.word)}(?:的)?(?:分布|分佈|統計|比例|佔比|占比)(?:一下)?`))
    if (h) { by = w; score += w.own ? 3 : 2; break }
  }
  if (!by) for (const w of ways.filter((x) => x.word.length > 1 && !/^客戶$|^產品$/.test(x.word))) {
    const [h] = t.eat(new RegExp(`(?<!哪些|哪個|[和跟、])${escape(w.word)}(?:們)?(?:手上|名下)?\\s*(?:各自|各別|各|分別)(?=[^\\s,，]*?(?:多少|幾)|\\u0000)`))
    if (h) { by = w; score += w.own ? 3 : 2; break }
  }
  // 「客戶每家各幾筆」
  if (!by) for (const w of ways.filter((x) => x.word.length > 1)) {
    const [h] = t.eat(new RegExp(`${escape(w.word)}每一?[家位個種類項人款]`))
    if (h) { by = w; score += w.own ? 3 : 2; break }
  }
  if (by?.by.every) t.eat(/[按依照]?(?:照)?月份?(?=\u0000|統計|[,，\s]|$)/)
  if (by) t.eat(/每一?[種類個項](?=\s*(?:有|是|各)?(?:多少|幾))/)
  if (by) t.eat(/(?<=\u0000)\s*(?:來)?(?:分組|分類|分|排|看)(?=\s|[,，各幾]|$)|(?:按照?|依照?|照)(?=\s*\u0000)/)
  t.eat(/各(?:自|別)的/)
  t.eat(/各(?=\s*(?:什麼時候|何時|哪天|是))/)
  t.eat(/各(?:自|別)?(?=\s*(?:有|是|多少|幾|剩|賣|買|接|開|下|管|顧|負責|借|出|被|要|佔|\u0000|[^\u0000]{0,4}(?:多少|幾)))/)
  const each = /各|分別|每|分開/.test(t.all)
  if (by) t.eat(/分[布佈](?:在)?|台數/)
  if (by) t.eat(/[兩三四五六七八九十\d]\s*[區種類級](?=[,，\s各])|(?<=\u0000)算/)
  t.eat(/分開(?:來)?(?:加|算|看|列)?/)
  // 「北中南東每一區」「照 ABC 等級分」「客戶分級，每級幾家」：再說一次同一種分法。
  const again = () => {
    if (!by) return
    const { word, f } = by
    const firsts = f.options?.map((o) => escape(o[0]!)).join('')
    if (firsts) t.eat(new RegExp(`(?<![a-z0-9])[${firsts}]{2,}(?:部|區)?(?![a-z0-9])`, 'i'))
    t.eat(/[每各]一?[種類個項區家位人級](?=\s*(?:客戶|業務|訂單|總)?(?:有|是|各|幾|多少|\u0000|[,，\s]|$))/)
    if (firsts) t.eat(new RegExp(`(?<![a-z0-9])[${firsts}](?:\\s*[、,和跟\\s]\\s*[${firsts}])+(?![a-z0-9])`, 'i'))
    if (word) { t.eat(new RegExp(`分${escape(word.slice(-1))}`)); t.eat(new RegExp(`[每各]一?[種類個項區家位]?${escape(word)}`)) }
    t.eat(/(?:按照?|依照?|照)(?=\s*\u0000)|(?:按照?|依照?|照)\u0000*[^,，\s]{0,6}?(?:來)?(?:區分|分類|分組|分|排)(?=[,，\s]|$|\u0000)|(?:做個?)?(?:統計|分析|分布|分佈)(?=[,，\s]|$)|(?<=[級類別區部業\u0000a-z])分(?=[,，\s]|$)/i)
  }
  again()
  // 「ABC 級客戶各多少家」「螢幕、筆電各賣幾台」：把選項一個一個列出來。
  if (!by && each && !pair) {
    for (const source of withOptions.filter((s) => s.f.options!.every((o) => o.length === 1))) {
      const letters = source.f.options!.map(escape).join('')
      const [run] = t.eat(new RegExp(`(?<![a-z0-9])[${letters}](?:\\s*[、,和跟]?\\s*[${letters}])+(?![a-z0-9])(?:[一二兩三四五\\d]*個)?(?:${escape(nameOf(source.f))}|${escape(nameOf(source.f).slice(-1))})?`, 'i'))
      if (!run) continue
      const chosen = source.f.options!.filter((o) => run.m[0].toUpperCase().includes(o.toUpperCase()))
      by = { word: '', by: { field: source.f.name, ...(source.link && { link: source.link.name }) }, f: source.f, own: !source.link }
      if (chosen.length < source.f.options!.length) filters.push({ field: source.f.name, op: 'oneOf', value: chosen.join('、'), ...(source.link && { link: source.link.name }) })
      score += source.link ? 1.5 : 3
    }
    // 「北中南東各有幾家」：每個選項只說第一個字。
    for (const source of withOptions.filter((s) => s.f.options!.length > 2 && new Set(s.f.options!.map((o) => o[0])).size === s.f.options!.length)) {
      const firsts = source.f.options!.map((o) => escape(o[0]!)).join('')
      const [run] = by ? [] : t.eat(new RegExp(`[${firsts}]{3,}(?:部|區)?`))
      if (!run || by || source.f.options!.some((o) => !run.m[0].includes(o[0]!))) continue
      by = { word: '', by: { field: source.f.name, ...(source.link && { link: source.link.name }) }, f: source.f, own: !source.link }
      score += source.link ? 1.5 : 3
    }
    // 「三個負責人…各是多少」「四種類別的庫存分開加」
    if (!by) {
      const named = ways.find((w) => w.word.length > 1 && new RegExp(`[兩三四五六七八九十\\d]\\s*(?:個|位|種|類)${escape(w.word)}`).test(t.all))
      if (named) { by = named; t.eat(new RegExp(`(?:這)?[兩三四五六七八九十\\d]+\\s*(?:個|位|種|類)${escape(named.word)}`)); score += named.own ? 3 : 2 }
    }
    const first = hits.find((h) => !h.no && !h.label && hits.some((x) => x !== h && x.source.f === h.source.f && x.source.link === h.source.link))
    if (!by && first) {
      const same = hits.filter((h) => h.source.f === first.source.f && h.source.link === first.source.link)
      const all = first.source.f.options?.length === same.length
      by = { word: '', by: { field: first.source.f.name, ...(first.source.link && { link: first.source.link.name }) }, f: first.source.f, own: !first.source.link }
      // 列出全部選項等於沒有條件；只列一部分時只看那幾種。
      if (all || first.source.f.kind === 'multi') { for (const h of same) hits.splice(hits.indexOf(h), 1); score += 3; if (!all) by = null }
    }
  }

  again()

  if (by) t.eat(new RegExp(`(?<=\\u0000\\s*)[兩三四五六七八九十\\d]?\\s*個?${escape(nameOf(by.f))}`))
  // 「一共有幾個不同的人借過」
  let distinct: Way | undefined
  if (!by) for (const w of ways.filter((x) => x.own)) {
    const [h] = t.eat(new RegExp(`(?:多少|幾)(?:個|位|種|家|款)?不(?:一樣|同)的?${escape(w.word)}|不(?:一樣|同)的?${escape(w.word)}(?:有|總共|一共|共)*(?:多少|幾)(?:個|位|種|家|款)?`))
    if (h) { distinct = w; score += 3; break }
  }

  // ---- 最貴的三個 ----
  const top = /最(?:便宜|貴|重|輕|大|小|高|低|多|少)的?[^,，\s]{0,6}?\s*(?:[跟和與到及]|還有)\s*最.*差/.test(t.all) ? null : superlative(t)
  // 「業務是誰」「哪個業務」：問的是哪一組。
  const which = (() => {
    // 「金額最大的那張單是哪個客戶的」：最大的是一張單。
    if (top && /單|借/.test(table.name) && /^(?:的那?|那)一?[張筆]/.test(t.all.slice(top.span.to - Number(t.all[top.span.to - 1] === '的')))) return undefined
    const asked = ways.find((w) => w.word.length > 1 && new RegExp(`${escape(w.word)}(?:到底)?是(?:哪|誰)`).test(t.all))
    if (asked) return asked
    for (const m of t.all.matchAll(/哪(?:一)?(?:個|位|家|種|類|樣|款|支|台|項|間)?|第一名的|前[兩二三四五六七八九十\d]+(?:名|大|高)的?/g)) { const kind = m[0].endsWith('類') ? ways.find((w) => /^(?:類別|分類|種類|品類)$/.test(w.word)) : undefined; if (kind) return kind; const w = wayAt(t.all.slice(m.index + m[0].length)); if (w) return w }
    const period = top && mainDate ? /哪(?:一)?個?(月|季)(?:份)?/.exec(t.all) : null
    if (period) { t.use(period.index, period.index + period[0].length); return { word: '', by: { field: (dateFor({ from: period.index, to: period.index + period[0].length }) ?? mainDate!).name, every: period[1] === '季' ? 'quarter' as const : 'month' as const }, f: mainDate!, own: true } }
    if (/誰|哪個人|那個人|哪一?位/.test(t.all)) return ways.find((w) => w.word === '人')
    // 「借最多次的是哪一台」
    if (thing && top && /借/.test(table.name) && /[台個樣件]/.test(/哪(?:一)?(.)/.exec(t.all)?.[1] ?? '') && /次|常/.test(t.all)) return ways.find((w) => w.f === thing)
    return undefined
  })()

  if (top) t.eat(/(?<=\u0000)錢/)
  // ---- 要算什麼 ----
  const average = t.eat(/平均(?:每|一)?(?:[張筆次個台家位])?(?:的)?|均價/).length > 0
  if (average) t.eat(/每一?[張筆個家次](?=\s*(?:的)?(?:\u0000|訂單|單|借))|減(?=\u0000|掉|借|下)/)
  const summing = t.eat(/總共|一共|累積|加起來|加總起來|加總|累計|總價值|合計|小計|共計|總計|總和|總值|共(?=有?[幾多])|總金額|總額|總數量?|總量|總價|總(?=庫存|\u0000)/)
  const sums = summing.length > 0
  const moneySum = summing.some((h) => /金額|額|價/.test(h.m[0])) || /最[多少]錢/.test(t.all)
  const buyers = linked.find(({ link, target: x }) => /客戶|公司|廠商/.test(x.name) && new RegExp(`(?:多少|幾)(?:家|位|個)(?:不同的?)?${escape(nameOf(link))}(?=[^,，]{0,8}(?:下過?單|買過?|訂過?|成交))|(?:下單|訂單|成交|買|訂)(?:過|了)?的?(?:總共|一共)?有(?:多少|幾)(?:家|位|個)(?:不同的?)?${escape(nameOf(link))}`).test(t.all))
  if (buyers && !by && !distinct) { distinct = { word: '', by: { field: buyers.link.name }, f: buyers.link, own: true }; score += 5; for (const m of t.all.matchAll(new RegExp(`(?:多少|幾)(?:家|位|個)(?:不同的?)?${escape(nameOf(buyers.link))}(?:跟我們?)?`, 'g'))) t.use(m.index, m.index + m[0].length) }
  const times = t.eat(/(?:多少|幾)次|次數|(?:訂單|單|客戶|產品|商品|型號|設備|公司|廠商)數(?!量)|筆數|張數|家數|件數|(?:的)?(?:數量|數目)(?=\s*(?:$|[,，?？]|差|比|最))/)
  const counted = new RegExp(`(?<![哪那這])(?:多少|幾)(${COUNTERS})(?!月|天|吋|公)([^,，。?？\\s\\u0000]{0,3})`).exec(t.all)
  // 「各有多少數量」問的是訂了幾台；「訂單數量」才是幾張單。
  if (amount && !stock) for (const x of times.filter((x) => /數量|數目/.test(x.m[0]) && !/(?:單|客戶|次)的?$/.test(t.all.slice(0, x.from)) && /多少$/.test(t.all.slice(0, x.from)))) times.splice(times.indexOf(x), 1)
  const duration = /幾天|多少天|多久|幾日/.test(t.all) && dated.length === 2 && planned.length === 1 && usual.length === 1

  const asked = nearest(counted?.index ?? summing[0]?.from ?? 0, numeric.filter((n) => !filters.some((f) => f.field === n.f.name && f.op === 'empty')))
  const stockAsked = stock && (CONCEPTS.stock.ask!.test(t.all) || /倉庫[^,，。]*(?:多少|幾)[台個件]/.test(t.all))
  let target: Numeric | undefined
  if (moneySum && price) target = price
  else if (stockAsked && !(amount && !stock)) target = stock
  else if (asked) target = asked
  // 「庫存 5 台以下的型號有幾個」數的是型號。
  const goods = counted && !(counted[1] === '個' && /(?:型號|產品|商品|機型|機種|品項|設備)(?:的)?(?:總共|一共)?(?:有)?$/.test(t.all.slice(0, counted.index))) && !(counted[1] === '件' && /急件|案件|案子|單子/.test(t.all)) && new RegExp(`^(?:${GOODS})$`).test(counted[1]!)
  if (goods && !target && amount) target = amount
  if (goods && target === price && amount && !/多少錢|金額|多少元/.test(t.all)) target = amount
  // 「幾張單」問的是筆數；接著的名詞如果是別張表的東西，就不是在算這張表。
  // 「每位業務負責的客戶數」問的是客戶那張表。
  // 「還有幾台可以出」問的是庫存，在產品那張表。
  if (!stock && far.some((x) => x.concept === CONCEPTS.stock) && /還有(?:多少|幾)[台個件]|庫存|存貨|還剩|剩(?:不到|下)|還有貨|有貨但/.test(t.all)) score -= 4
  // 「有幾種螢幕」數的是產品，不是訂單。
  if (counted && /[種款]/.test(counted[1]!) && !by && linked.length && /單|借/.test(table.name) && !/單|訂|買|借/.test(t.all)) score -= 4
  // 「有下過單的客戶，每家訂單金額各多少」：金額在另一張表。
  if (by && !price && MONEY.test(t.all) && filters.some((f) => f.from !== undefined)) score -= 8
  // 「各有幾款」「幾種」數的是產品。
  if (counted && /[款種]/.test(counted[1]!) && /產品|商品/.test(table.name)) score += 1
  // 「每家各幾筆」數的是另一張表。
  if (counted && /[筆張]/.test(counted[1]!) && by && filters.some((f) => f.from !== undefined)) score -= 4
  // 「林怡君名下有哪幾家」：問的也是客戶。
  if (!by && /哪(?:些|幾)?家/.test(t.all) && !/最/.test(t.all) && linked.some((l) => /客戶|公司|廠商/.test(l.target.name)) && /單|借/.test(table.name) && !/單|訂|買|借|成交|出貨/.test(t.all)) score -= 4
  // 「共幾家」問的是客戶，不是訂單。
  if (counted && /[家戶]/.test(counted[1]!) && linked.length && /單|借/.test(table.name) && !/單|訂|買|借/.test(t.all)) score -= 3
  const others = linked.map(({ link }) => `${nameOf(link)}數`).find((w) => t.all.includes(w) && !t.all.includes(`${w}量`))
  if (others) extra.push(others)
  const other = counted && !goods ? linked.find(({ link, target: x }) => [nameOf(link), x.name].some((n) => counted[2]!.startsWith(n))) : undefined
  if (other && !buyers) extra.push(counted![0])
  const countRows = !!counted && !(goods && target && target !== price) && !(counted[1] === '個' && people && /員工|人/.test(counted[2]!)) && !(target === people && people && /幾人|多少人|幾個員工|幾位員工/.test(t.all))
  if (people && /員工|人數/.test(t.all) && !target) target = people
  if (people && top && /人\s*$/.test(t.all.slice(0, top.span.from))) t.eat(/人(?:數)?(?=\s*\u0000)/)

  /** 單價加起來沒有意義。 */
  const unitPrice = target === price && !!price && /單價|售價|定價|價格|價$/.test(price.base) && !sums
  const measure = (f: Numeric): AskCalc => ({ op: average ? 'avg' : 'sum', field: f.f.name })
  /** 沒有特別說要算什麼時，每一種各多少就是各有幾筆。 */
  const fallback = (): AskCalc => (average && duration ? { op: 'avg', field: usual[0]!.name, to: planned[0]!.name }
    : average && target ? measure(target)
    : times.length || (countRows && !moneySum) ? { op: 'count' }
    : target && !unitPrice ? measure(target) : { op: 'count' })

  let loosely = false
  if (pair) {
    const adjective = bigger(t.all.slice(pair.span.to)) ?? bigger(t.all.slice(Math.max(0, pair.span.from)))
    const labels = pair.sides.every((s) => s.filters.some((f) => f.field === table.labelField && !f.link))
    const f = adjective && adjective.concept ? (adjective.only || !target ? numeric.find((n) => adjective.concept!.includes(keyOf(n.concept))) : undefined) ?? target : target
    loosely = !!f && f !== target && !adjective?.only
    const rowsCompared = new RegExp(`${escape(table.name)}(?:數)?(?:比較|較)[多少]`).test(t.all)
    const calc: AskCalc | null = times.length || rowsCompared || (countRows && !moneySum && !labels) ? { op: 'count' } : f ? { op: average ? 'avg' : 'sum', field: f.f.name } : adjective?.count && (!labels || adjective.often) ? { op: 'count' } : null
    const word = adjective && t.eat(new RegExp(`(?:還|更|多)?(?:${adjective.re.source})(?:了|出)?量?`))
    void word
    if (calc) { plan.versus = { sides: pair.sides, desc: adjective?.desc ?? true }; plan.calc = calc; score += 3 } else extra.push('比較')
  } else if (thanWord && record.length === 1 && !versusWords.length) {
    // 「比 X 貴的有哪些」：先查出 X 是多少。
    const after = t.all.slice(record[0]!.to)
    // 「庫存比 X 高的」：前面說了是哪個欄位。
    const said = numeric.find((n) => new RegExp(`${escape(checkName(n.f.name))}(?:要|得|的)?$`).test(t.all.slice(0, thanWord.index).trimEnd()))
    const level = said && /^\s*(?:還|更)?(?:要)?(高|多|大|低|少|小)/.exec(after)
    const adjective: Adjective | null = level ? { re: new RegExp(level[1]!), desc: /[高多大]/.test(level[1]!) } : bigger(after)
    const f = level ? said : adjective?.concept && numeric.find((n) => adjective.concept!.includes(keyOf(n.concept)))
    if (adjective && f && record[0]!.from > thanWord.index) {
      const { rows } = await db.query<{ v: string | null }>(`select ${textExpr(cat, table, f.f)} as v from ${cat.ref(table)} r where ${textExpr(cat, table, record[0]!.source.f)} = $1 limit 2`, [record[0]!.value])
      if (rows.length === 1 && rows[0]!.v !== null) {
        hits.splice(hits.indexOf(record[0]!), 1)
        filters.push({ field: f.f.name, op: adjective.desc ? 'gt' : 'lt', value: rows[0]!.v })
        t.eat(/比(?!較)/); t.eat(new RegExp(`(?:還|更)?(?:要)?(?:${adjective.re.source})`))
        // 「比 X 便宜，但是比它重」「重量又不比它重」：同一筆再比一個欄位。
        const again = new RegExp(`(?:但是?|而且|又|也|、|,|，)([^,，。]{0,5}?)(不)?比(?:它|他|這[台款]|\\s*${escape(record[0]!.value)}\\s*)(?:還|更)?([^,，。\\s的]{1,3})`, 'i').exec(after)
        const level = /^[高低多少]$/.test(again?.[3] ?? '')
        const second: Adjective | null = level ? { re: /./, desc: /[高多]/.test(again![3]!) } : again && bigger(again[3]!)
        const g = level ? numeric.find((n) => again![1]!.includes(checkName(n.f.name)) || (n.concept === price?.concept && /價/.test(again![1]!))) : second?.concept && numeric.find((n) => second.concept!.includes(keyOf(n.concept)))
        if (again && second && g && g !== f) {
          const { rows: [other] } = await db.query<{ v: string | null }>(`select ${textExpr(cat, table, g.f)} as v from ${cat.ref(table)} r where ${textExpr(cat, table, record[0]!.source.f)} = $1 limit 1`, [record[0]!.value])
          if (other?.v != null) {
            filters.push({ field: g.f.name, op: again[2] ? (second.desc ? 'lte' : 'gte') : second.desc ? 'gt' : 'lt', value: other.v })
            t.use(record[0]!.to + again.index, record[0]!.to + again.index + again[0].length)
          }
        }
        score += 6; record.length = 0; asking = false
      }
    }
  }

  // 「庫存全部照售價算值多少」「這張單總重幾公斤」：兩個欄位相乘再加起來。
  const heavy = kindOf('weight')
  const about = (c: keyof typeof CONCEPTS) => new RegExp(`${CONCEPTS[c].ask!.source}|庫存|存貨`).test(t.all)
  const worth = /總值|庫存(?:的)?(?:總)?(?:價值|金額)|(?:乘上?|[×x*]\s*)以?(?=\s*(?:庫存|售價|單價|\u0000))|市值|貨值|值多少|價值|[照用按以](?:售價|單價|定價)(?:來)?算|(?:庫存|存貨)[^,，]{0,6}(?:多少錢|總額|總價|金額)/.test(t.all)
  const weighing = /總重量?|(?:多少|幾)公斤|多重|重量(?:加起來|合計|總共)/.test(t.all) && !/哪|誰|最/.test(t.all)
  if (stock && price && price.concept !== TOTAL && worth && (about('stock') || /倉庫|存貨/.test(t.all)) && !average) {
    if (top && !by && (!which || which.f.name === table.labelField)) { plan.sorts = [{ field: stock.f.name, desc: top.adjective.desc, times: price.f.name }]; plan.take = top.n } else plan.calc = { op: 'sum', field: stock.f.name, times: { field: price.f.name }, ...(by && { by: by.by }) }
    score += 5; t.eat(/(?:庫存|存貨)?(?:的)?(?:總)?(?:價值|金額)|乘上?以?|[×*x]|壓(?:的)?|計算|以(?=\u0000)|售價|單價|定價|庫存|照/)
  }
  else if (stock && heavy && weighing && /庫存|存貨|倉庫/.test(t.all) && !average) { plan.calc = { op: 'sum', field: stock.f.name, times: { field: heavy.f.name } }; score += 4 }
  else if (amount && !heavy && weighing && !average && (record.length > 0 || /總|加起來|整批|合計|全部/.test(t.all))) {
    const x = far.find((n) => n.concept === CONCEPTS.weight)
    if (x) { plan.calc = { op: 'sum', field: amount.f.name, times: { field: x.f.name, link: x.link.name } }; score += 4 }
  }
  if (plan.calc?.to || average && duration) t.eat(/(?:預計)?(?:借用)?天數/)
  if (plan.calc?.times) t.eat(/整批|貨|總重量?|(?:多少|幾)公斤|多重|重量|總值|市值|貨值|值多少錢?|價值|[照用按以]?(?:售價|單價|定價)(?:來)?算?|搬走|搬|庫存|存貨|倉庫(?:裡)?(?:面)?|多少錢|總額|總價|金額|照/)
  // 「最輕跟最重差幾公斤」
  const [ends] = !/差/.test(t.all) ? [] : t.eat(/最(便宜|貴|重|輕|大|小|高|低|多|少)的?[^,，\s]{0,6}?\s*(?:[跟和與到及]|還有)\s*最(便宜|貴|重|輕|大|小|高|低|多|少)的?/)
  if (ends) {
    const [a, b] = [ends.m[1]!, ends.m[2]!].map((w) => ADJECTIVES.find((x) => x.re.test(w))!)
    const f = a!.desc !== b!.desc ? nearest(ends.from, numeric.filter((n) => a!.concept?.includes(keyOf(n.concept)))) ?? a!.concept?.map(kindOf).find(Boolean) : undefined
    if (f) { plan.calc = { op: 'spread', field: f.f.name }; score += 5; t.eat(/(?:相差|差了?|差距|落差)(?:是)?(?:多少|幾|多大)?(?:錢|元|公斤|公克|吋|台|人|塊)?/) } else extra.push(ends.m[0])
  }

  // 「PJ-225 買 3 台要多少錢」
  if (price && price.concept !== TOTAL && record.length === 1 && /多少|合計|總共|總價|幫我算|[算折]/.test(t.all) && !plan.calc) {
    // 「打九折」「95 折」
    const [off] = t.eat(/(?:如果|再)?(?:打|給)?\s*(\d{1,2}|[一二三四五六七八九]{1,2})\s*折(?:是|的話|後|之後)?/)
    const digits = off?.m[1]!.replace(/[一二三四五六七八九]/g, (c) => String('一二三四五六七八九'.indexOf(c) + 1))
    const rate = digits ? Number(digits) / 10 ** digits.length : 1
    const [buy] = t.eat(new RegExp(`(?:買|訂|報|要|拿|來|叫)?\\s*(${NUM})\\s*[${'台個件支組箱包'}]`)).filter((h) => parseNumber(h.m[1]!) !== 1)
    if (buy || off) { plan.calc = { op: 'sum', field: price.f.name, copies: Number(((buy ? parseNumber(buy.m[1]!)! : 1) * rate).toPrecision(8)) }; t.eat(/總價|合計|原價|定價|售價|單價/); score += 5; t.eat(/照(?:著)?(?=\u0000|售|定|單)|算|多少錢?|總共|一共/) }
  }
  // 「SO-2638 的單價」：金額除以數量。
  if (price?.concept === TOTAL && amount && record.length === 1 && !own.some((f) => /單價/.test(f.name)) && t.eat(/(?:平均)?單價(?:是多少)?/).length) { plan.calc = { op: 'avg', field: price.f.name, per: amount.f.name }; score += 5 }
  if (distinct) plan.calc = { op: 'distinct', field: distinct.by.field }
  // 「平均一台多少錢」
  if (price?.concept === TOTAL && amount && !by && /平均(?:每|一)\s*[台個件]|(?:每|一)[台個件](?:平均|大概|是|要|賣)*多少錢/.test(t.all)) { plan.calc = { op: 'avg', field: price.f.name, per: amount.f.name }; score += 3; t.eat(/[每一][台個件]/) }
  // 「SO-2636 從下單到預計出貨隔幾天」
  if (duration && record.length === 1 && !plan.calc && /從[^,，]*到|隔|差/.test(t.all)) { plan.calc = { op: 'max', field: usual[0]!.name, to: planned[0]!.name }; score += 4; t.eat(/(?:中間|相)?[隔差](?:了)?|從/) }
  // 「單次最長借幾天」
  if (usual.length === 1 && planned.length === 1 && dated.length === 2) {
    const [longest] = t.eat(/(?:單次|一次)?最(長|短|久)(?=[^\u0000,，。]{0,4}(?:幾天|多久|多少天|天數))/)
    if (longest) { plan.calc = { op: longest.m[1] === '短' ? 'min' : 'max', field: usual[0]!.name, to: planned[0]!.name }; score += 4 }
  }
  // 「借用天數最久的是哪一筆」
  if (top && usual.length === 1 && planned.length === 1) t.eat(/預計(?=借)/)
  const longestRow = usual.length === 1 && planned.length === 1 && dated.length === 2 && !plan.calc && /天數|期間|借期|減|最[多少長短久]天|隔/.test(t.all) ? top : null
  if (longestRow && /久|長|多|短|少/.test(t.all.slice(longestRow.span.from, longestRow.span.to))) {
    plan.sorts = [{ field: usual[0]!.name, desc: !/短|少/.test(t.all.slice(longestRow.span.from, longestRow.span.to)), to: planned[0]!.name }]; plan.take = longestRow.n; score += 5
    t.eat(/(?:預計)?(?:的)?(?:天數|期間|借期)|(?:中間)?(?:相)?隔(?:了)?|減(?:掉|去)?|從[^,，]{2,6}到[^,，]{2,8}?(?:來)?算|(?<=\u0000)天/)
  }
  const sortTo = (field: Field, desc: boolean, n: number) => { plan.sorts = [{ field: field.name, desc }]; plan.take = n; score += 3 }
  // 「哪個部門借最兇，每個部門借幾次」：每一組都要列，最多的本來就排在前面。
  const listing = top && by && which && by.f === which.f && /[每各](?:一)?(?:個|位|家|種|類)?[^,，\s]{0,6}(?:多少|幾)/.test(t.all)
  if (listing) t.eat(/(?:哪|那)[一]?[個位家種類]/)
  if (top && !plan.versus && !listing && !plan.take) {
    const { adjective, n, span } = top
    // 「哪個客戶的總金額最高」「誰接最多張」「哪樣最常被借」：先分組再比。
    const grouped = by ?? which
    const totals = nearest(span.from)
    const tallied = sums || (!!grouped && !!totals && (totals === amount || totals.concept === TOTAL)) || times.length > 0 || adjective.often || (adjective.count && !nearest(span.from, numeric.filter((x) => x !== amount && x !== price)))
    const near = nearest(span.from)
    // 「哪個專案的工時最多」：同一個專案有好幾筆，要加起來比。
    const adds = !!which && which.f.name !== table.labelField && !!near && ADDS.test(near.base)
    const extreme = by && !tallied && adjective.concept && !adjective.count ? adjective.concept.map(kindOf).find(Boolean) : undefined
    if (extreme) {
      // 「每一類裡面最貴的賣多少」
      plan.calc = { op: adjective.desc ? 'max' : 'min', field: extreme.f.name, by: by!.by }; score += 4
    } else if (grouped && (tallied || adds) && !(near && !adds && !sums && !times.length && !adjective.often && near !== amount && near !== price)) {
      const calc = adjective.often || times.length || (!moneySum && !target && adjective.count) ? { op: 'count' as const } : fallback()
      plan.calc = { ...(adjective.count && !moneySum && !(near && MONEY.test(near.base)) && /最多[台個件支]/.test(t.all) && amount ? { op: 'sum' as const, field: amount.f.name } : calc), by: grouped.by, top: { desc: adjective.desc, n } }
      if (!by) t.eat(new RegExp(escape(grouped.word)))
      by = null
      score += 4
    } else {
      const day = adjective.date ? dateFor(span) ?? mainDate ?? null : null
      const explicit = nearest(span.from, numeric.filter((x) => t.all.slice(Math.max(0, span.from - 8), span.to + 8).match(pattern(x.base.length > 2 ? x.base.slice(0, 2) : x.base)!)))
      const byWord = adjective.concept?.map(kindOf).find(Boolean)
      // 「定價最高的」說的是售價，不是尺寸。
      const spoken = nearest(span.from, numeric.filter((x) => x.concept?.ask && [...t.all.matchAll(new RegExp(x.concept.ask.source, 'g'))].some((m) => Math.abs(m.index + m[0].length - span.from) <= 3)))
      const f = !adjective.only ? explicit ?? spoken ?? byWord : byWord
      if (adjective.date && day) sortTo(day, adjective.desc, n)
      else if (f && !adjective.date) sortTo(f.f, adjective.desc, n)
      else extra.push(t.all.slice(span.from, span.to))
    }
  } else if (top && plan.versus) extra.push(t.all.slice(top.span.from, top.span.to))
  if (whens.length) t.eat(/最後一次|最近一次/)
  if (top) t.eat(/隔/)
  // 「SO-1 跟 SO-2 哪張先出貨」
  const sooner = !top && !plan.versus && !plan.take ? /哪(?:一)?[張筆個台款](?:預計|會|要|比較|訂單|單)*(先|早|晚|後)/.exec(t.all) : null
  if (sooner && hits.filter((h) => h.label && !h.source.link).length > 1) {
    const at = { from: sooner.index, to: sooner.index + sooner[0].length }
    const f = dateFor(at) ?? mainDate
    if (f) { t.use(at.from, at.to); sortTo(f, /晚|後/.test(sooner[1]!), 1) }
  }
  if (!top && !record.length && !plan.versus && !sooner) {
    // 「最近剛拜訪過的三家」
    const [lately] = dated.length && !whens.length ? t.eat(new RegExp(`最近(?:剛)?(?=[^,，。\\d]{0,8}的\\s*([兩二三四五六七八九十\\d]{1,2})\\s*(?:${COUNTERS}))`)) : []
    if (lately) { const f = dateFor(lately) ?? dated[0]!; sortTo(f, true, parseNumber(lately.m[1]!) ?? 1) }
    const [last] = lately || /那幾[次筆張]/.test(t.all) ? [] : t.eat(/(?:最近|最新|(?<!以)上|最後)(?:的)?一?[次張筆回個](?!月)/)
    const [big] = last ? [] : t.eat(/前\s*([兩二三四五六七八九十\d]{1,3})\s*[大高]/)
    if (big) { const f = nearest(big.from) ?? price; if (f) sortTo(f.f, true, parseNumber(big.m[1]!) ?? 1) }
    if (last && /^(?:上|最近)/.test(last.m[0]) && LATEST.test((dateFor(last) ?? mainDate)?.name ?? '') && /什麼時候|何時|哪一?天|幾號/.test(t.all.slice(last.to)) && (/有誰|哪些|哪幾|有哪/.test(t.all) || (/^上/.test(last.m[0]) && hits.some((h) => !h.label)))) { /* 「上次什麼時候去的」：欄位本身就是答案。 */ } else if (last) { const f = dateFor(last) ?? mainDate; if (f) sortTo(f, true, 1); else extra.push(last.m[0]) }
  } else if (record.length) t.eat(/上次|最近一次|最後一次|上一次/)

  if (!plan.calc && !plan.take) {
    if (by) { plan.calc = { ...fallback(), by: by.by }; score += 2 } else if (!record.length || sums || average) {
      if (average && !target && price?.concept === TOTAL && /多少(?![天張筆家個台位次件種])/.test(t.all)) { plan.calc = { op: 'avg', field: price.f.name }; score += 3 }
      else if (average) { const c = fallback(); if (c.op === 'avg') { plan.calc = c; score += 3 } else extra.push('平均') }
      else if (target && (sums || moneySum) && !(countRows && !goods)) { plan.calc = measure(target); score += 3 }
      else if (target && target !== people && !unitPrice && (goods || (target === price && /多少錢|多少元|(?:值|賣|花|買)了?多少|(?:金額|業績|營業額|營收)(?:是|有)?多少|多少(?:金額|業績)/.test(t.all))) && !(goods && target === price)) { plan.calc = measure(target); score += 3 }
      else if (sums && !target && !countRows && price && (price.concept === TOTAL || hits.filter((h) => h.label && !h.no).length > 1) && /(?:合計|總共|一共|加起來|總計)(?:是|有)?多少(?![張筆家個台位次件種])/.test(t.all)) { plan.calc = { op: 'sum', field: price.f.name }; score += 3 }
      else if (countRows || (sums && !target)) { plan.calc = { op: 'count' }; score += 2 }
    }
  } else if (by && plan.take) extra.push(by.word)
  // 「SO-2631 總金額多少」：只有這一筆，列出來就看得到。
  if (plan.calc?.op === 'sum' && record.length === 1 && (!plan.calc.by || /哪[^,，]*幾/.test(t.all)) && !plan.calc.times && plan.calc.copies === undefined && !plan.calc.per && !plan.versus) plan.calc = null
  // 「報價中的那張是哪個型號、幾台」：問的是那一筆的內容，列出來就好。
  if (plan.calc && !plan.versus && !sums && !average && !top && /那一?[張筆](?:單|訂單)?(?:是|訂|買)(?:的是)?(?:哪|什麼|幾)/.test(t.all)) plan.calc = null

  // ---- 數字的條件 ----
  /** 「有沒有破千萬，總共多少」：要的是總數，不是篩選。 */
  const wonder = sums && /有沒有(?:破|超過|到|達到)/.test(question)
  const amounts: { f: Numeric & { link?: Field }; op: FilterOp; value: number; from: number; to: number }[] = []
  // 「2 萬到 3 萬」「3 到 5 萬」：前面的數字借用後面的單位。
  const RANGE = new RegExp(`(${NUM})\\s*([a-z]+|公斤|公克|克|吋|元|塊錢?|台|個|人|天)?\\s*(?:到|至|~|-|–)\\s*(${NUM})`, 'gi')
  const numbers: { from: number; to: number; value: number; low?: number; end: number }[] = []
  for (const m of t.rest.matchAll(RANGE)) {
    const [a, b] = [parseNumber(m[1]!), parseNumber(m[3]!)]
    if (a === null || b === null || a >= b && !/[萬千]$/.test(m[3]!)) continue
    const size = /[萬千百億]+$/.exec(m[3]!.trim())
    const low = size && !/[萬千百億]/.test(m[1]!) && a < 1000 ? parseNumber(`${m[1]!.trim()}${size[0]}`)! : a
    if (low < b) numbers.push({ from: m.index, to: m.index + m[0].length, value: b, low, end: m.index + m[0].length })
  }
  for (const m of t.rest.matchAll(new RegExp(`(?<![a-z0-9.第])${NUM}(?![月號]|天沒|[級區種類])`, 'gi'))) {
    const value = parseNumber(m[0])
    if (value === null || numbers.some((x) => m.index < x.to && m.index + m[0].length > x.from)) continue
    numbers.push({ from: m.index, to: m.index + m[0].length, value, end: m.index + m[0].length })
  }
  const ordersOne = !!amount && !stock
  for (const n of numbers) {
    // 「等等要一個一個打電話」
    if (inStory(n.from) && /^[一二兩三四五六七八九十]/.test(t.all.slice(n.from, n.to))) continue
    // 「剩不到 10 台、但不是 0 的」
    if (stock) for (const h of t.eat(/(?:但|而且)?不(?:是|包含?|含)(?:完全|已經)?(?:沒有?|零|空)(?:貨|庫存|了)*(?:的)?/)) { filters.push({ field: stock.f.name, op: 'gt', value: '0' }); score += 2; void h }
    // 「超過一個月」：數的是時間，不是東西。
    const months = usual.length && /^\s*個月/.test(t.all.slice(n.end)) ? compare(t.all.slice(0, n.from), t.all.slice(n.end).replace(/^\s*個月/, '')) : null
    if (months) {
      if (!/^gte?$/.test(months.op)) continue
      const [y, m, d] = today.split('-').map(Number) as [number, number, number]
      const day = iso(Date.UTC(y, m - 1 - n.value, d))
      t.use(n.from - months.back, n.end + /^\s*個月/.exec(t.all.slice(n.end))![0].length + months.ahead)
      // 後面又說了確切的日期時，以那個為準。
      if (!whens.some((w) => !w.lo && w.hi)) { filters.push({ field: usual[0]!.name, op: months.op === 'gt' ? 'lt' : 'lte', value: usual[0]!.kind === 'date' ? day : zone(day) }); score += 3 }
      continue
    }
    const isnt = /(?:不是|不等於|不為|≠)\s*$/.exec(t.all.slice(0, n.from))
    if (isnt && !t.rest.slice(n.from, n.to).includes(USED)) {
      const f = amounts.at(-1)?.f ?? (n.value === 0 ? stock : undefined)
      if (f) { filters.push({ field: f.f.name, op: 'isNot', value: String(n.value) }); t.use(isnt.index, n.end); score += 1; continue }
    }
    if (t.rest.slice(n.from, n.to).includes(USED)) continue
    const before = t.all.slice(0, n.from), after = t.all.slice(n.end)
    const unit = /^\s*([a-z]+|公斤|公克|公噸|台斤|磅|克|公分|公釐|公尺|米|英吋|吋|寸)/i.exec(after)
    // 「支援 5G」說的不是重量。
    const given = unit && /^G$/.test(unit[1]!) && n.value < 50 ? undefined : unit?.[1]!.toLowerCase()
    const { op, back, ahead: past } = compare(before, unit ? after.slice(unit[0].length).replace(/^\s*半/, '') : after.replace(/^\s*(?:元|塊錢?|個員工|位員工|台|個人|個|人|位|件|支|天|張|筆)/, ''))
    // 「一公斤半」
    const half = unit && /^\s*半/.exec(after.slice(unit[0].length))
    if (half) n.value += 0.5
    const ahead = past + (half ? half[0].length : 0)
    const chinese = /^[一二兩三四五六七八九十]/.test(t.all.slice(n.from, n.to))
    let chosen: (Numeric & { link?: Field }) | undefined, scale = 1, taken = 0, ordered = false
    const lead = (x: Pick<Numeric, 'name' | 'base' | 'unit'>) => new RegExp(`(?:${[x.name, x.base, ...(x.base.length > 2 ? [x.base.slice(0, 2), x.base.slice(-2)] : []), x.unit].filter(Boolean).map((w) => pattern(w)!.source).join('|')})\\s*(?:要|需要|是|為|在|有|剩|剩下|連|又|還|也|都|壓了|落在|:|=|大概|大約)*\\s*(?:破|超出|至少|起碼|不低於|不少於|大於|超過|高於|最多|不超過|小於|低於|少於|不到|未滿|[<>]=?|[≥≤])?\\s*$`, 'i').test(before)
    if (unit && given) {
      const suits = (x: Numeric) => !!x.unit && (x.unit.toLowerCase() === given || (UNITS[x.unit.toLowerCase()] && (given === 'g' && x.unit === '公斤' ? true : UNITS[given]?.[0] === UNITS[x.unit.toLowerCase()]![0])))
      const own = numeric.filter(suits)
      const fits: (Numeric & { link?: Field })[] = own.length ? own : far.filter(suits)
      // 好幾個欄位的單位相同（例如讀取與寫入）而沒有說是哪一個，就不能猜。
      chosen = fits.find(lead) ?? fits.find((x) => mentioned.has(x.f.name)) ?? (fits.length === 1 || !fits.some((x) => x.unit.toLowerCase() === given) ? fits[0] : fits.filter((x) => x.unit.toLowerCase() === given).length === 1 ? fits.find((x) => x.unit.toLowerCase() === given) : undefined)
      if (chosen) {
        taken = unit[0].length
        const [mine, theirs] = [UNITS[chosen.unit.toLowerCase()], given === 'g' && chosen.unit === '公斤' ? UNITS['公克'] : UNITS[given]]
        if (chosen.unit.toLowerCase() !== given) scale = theirs![1] / mine![1]
      }
    }
    if (!chosen && !(unit && given && /[a-z]/.test(given))) {
      const named = numeric.find(lead) ?? far.find((x) => x.concept !== CONCEPTS.stock && lead(x)) ?? (price?.concept === TOTAL && /(?:單價|售價|定價)[^,，。]{0,4}$/.test(before) ? far.find((x) => x.concept === CONCEPTS.price) : undefined)
      const money = /^\s*(元|塊錢?|圓|塊)/.exec(after)
      const goodsUnit = new RegExp(`^\\s*(${GOODS})`).exec(after)
      const staff = /^\s*(個人|人|位員工|個員工|名員工)/.exec(after)
      const big = /[萬億]/.test(t.all.slice(n.from, n.to))
      if (named && !unit) { chosen = named; taken = (money ?? goodsUnit ?? staff)?.[0].length ?? 0 }
      else if ((money || big) && price && !unit) { chosen = price; taken = money?.[0].length ?? 0 }
      else if (staff && (people ?? far.some((x) => x.concept === CONCEPTS.people))) { chosen = people ?? far.find((x) => x.concept === CONCEPTS.people); taken = staff[0].length }
      else if (goodsUnit && amount && !stock && !unit && (/^\s*[台個件支]的?(?:訂?單|那[張筆])/.test(after) || (/那一?[張筆]$/.test(before) && /^\s*[台個件支]的/.test(after)))) { chosen = amount; taken = goodsUnit[0].length; ordered = true }
      else if (goodsUnit && amount && !stock && /(?:訂|買|下|叫|要|出|賣)了?(?:\u0000)?\s*$/.test(before.slice(0, before.length - back)) && !unit) { chosen = amount; taken = goodsUnit[0].length; ordered = true }
      else if (goodsUnit && (op !== 'is' || n.low !== undefined || /夠/.test(t.all)) && !unit) { chosen = stock ?? amount; taken = goodsUnit[0].length }
      else if (op !== 'is' && !unit && !/^\s*[^\s,，。的\u0000以]/.test(after.slice(ahead))) chosen = price && n.value >= 1000 ? price : undefined
      // 「超過 20 天」：從一個日期到另一個日期相差幾天。
      const long = /^\s*(?:天|個?(?:禮拜|星期|週|周))/.exec(after)
      if (!chosen && long && op !== 'is' && dated.length === 2 && planned.length === 1 && usual.length === 1) {
        const o = compare(before, after.slice(long[0].length))
        const days = n.value * (/天/.test(long[0]) ? 1 : 7)
        // 「報價中超過 30 天的單」：從下單到今天，不是到預計出貨日。
        if (!/借|租/.test(table.name) && /^gte?$/.test(o.op) && !/隔|期間|天數|到|交期|出貨/.test(t.all)) {
          filters.push({ field: usual[0]!.name, op: o.op === 'gt' ? 'lt' : 'lte', value: usual[0]!.kind === 'date' ? shift(today, -days) : zone(shift(today, o.op === 'gt' ? -days : 1 - days)) })
          t.use(n.from - o.back, n.end + long[0].length + o.ahead); score += 3
          continue
        }
        filters.push({ field: usual[0]!.name, to: planned[0]!.name, op: o.op, value: String(n.value * (/天/.test(long[0]) ? 1 : 7)) })
        t.eat(/(?:借用|借)?期間|(?:中間)?(?:相|間)?[隔差](?:了)?(?=\s*(?:超過|大於|\d|\u0000))|一借就|(?:預計的?)?天數|原本|預定|就(?=預)/)
        t.use(n.from - o.back, n.end + long[0].length + o.ahead); score += 3
        continue
      }
    }
    // 「信用額度超過一百萬」：數字前面說的是別的東西，不能當成金額。
    if (chosen && !unit && op !== 'is') {
      const lead = /[^\u0000,，。、\s的裡中而且又]+$/.exec(t.rest.slice(0, Math.max(0, n.from - back)))
      if (lead && !own.some((f) => pattern(nameOf(f))?.test(lead[0])) && !far.some((f) => pattern(f.base)?.test(lead[0])) && lead[0].replace(jargon ?? /(?!)/, '').replace(FILLER, '').length >= 3 && !(chosen.concept?.ask?.test(lead[0]))) { extra.push(t.all.slice(lead.index, n.end)); t.use(lead.index, n.end + taken + ahead); continue }
    }
    // 中文數字常常不是條件（「一台」「三家」），沒有比較的字就不算。
    if (!chosen || (chinese && op === 'is' && n.low === undefined && !ordered && !/[萬千百]/.test(t.all.slice(n.from, n.to)))) continue
    if (wonder && (chosen === target || chosen.concept === TOTAL)) { t.use(n.from - back, n.end + taken + ahead); continue }
    const round = (v: number) => Number((v * scale).toPrecision(12))
    const enough = op === 'is' && chosen === stock && /夠/.test(t.all)
    if (enough) t.eat(/(?:庫存)?夠(?:不夠)?(?:的|嗎)?|一次要?/)
    if (n.low !== undefined) amounts.push({ f: chosen, op: 'gte', value: round(n.low), from: n.from, to: n.from + 1 })
    amounts.push({ f: chosen, op: n.low !== undefined ? 'lte' : enough ? 'gte' : op, value: round(n.value), from: n.from - back, to: n.end + taken + ahead })
  }
  if (amounts.length) t.eat(/(?<=\u0000)\s*(?:之間|左右)/)
  for (const a of amounts.sort((x, y) => x.from - y.from)) { t.use(a.from, a.to); filters.push({ field: a.f.f.name, op: a.op, value: String(a.value), ...(a.f.link && { link: a.f.link.name }) }); score += a.f.link ? 1 : 3 }
  if (ordersOne) t.eat(/一次(?:就)?(?=訂|買|下|\u0000|叫|要)/)
  if (people && amounts.some((a) => a.f === people)) t.eat(/[大小](?=公司|客戶|企業|的)|規模/)
  // 「輕一點的，1.5 公斤以下」「嫌太重」：條件已經說清楚，形容詞只是再說一次。
  for (const a of amounts) if (a.f.concept) t.eat(new RegExp(`嫌?(?:賣?得|太|很|要|比較)?(?:${a.f.concept.high}|${a.f.concept.low})(?![量新])(?:一點點?|一些|點)?(?:的)?(?![於過])`))
  if (sums || t.rest.includes('加起來')) t.eat(/各(?:買|要|拿|來)?一[台個件支]/)
  if (filters.some((f) => f.link !== undefined)) for (const { target } of linked) for (const f of target.fields.filter((x) => filters.some((y) => y.field === x.name && y.link !== undefined))) t.eat(new RegExp(`${escape(nameOf(f))}(?:裡面?|欄)?(?:有)?(?:寫|是|註明)?(?=\\u0000)`))
  t.eat(/上?掛(?:著)?(?=\u0000)|(?<=\u0000)的?話/)
  if (by) t.eat(/分[布佈](?:在|於)?/)
  if (amounts.length) t.eat(/嫌/)
  for (const a of amounts) if (a.f.concept?.ask) t.eat(a.f.concept.ask)
  if (amounts.some((a) => a.f === stock && /^l/.test(a.op))) t.eat(/快要?(?:沒有?貨|賣完|缺貨|沒了|沒)(?:了)?(?:的)?/)
  if (amounts.some((a) => a.f.concept === CONCEPTS.weight)) t.eat(/(?:方便|好)?攜帶(?:方便)?/)

  if (stock && t.eat(/(?:還沒有?|沒有?)(?:全部)?賣[完光](?:的)?/).length) filters.push({ field: stock.f.name, op: 'gt', value: '0' })
  // 「有貨」「沒貨」
  if (stock && !asking) t.eat(/(?<!\u0000)\s*還有剩(?=[^\u0000]{0,3}\u0000)/).forEach(() => filters.push({ field: stock.f.name, op: 'gt', value: '0' }))
  if (stock && !stockHandled(filters, stock.f)) {
    const [out] = t.eat(/(?:目前|現在)?(?:沒有?貨|缺貨|無貨|斷貨|賣完|賣光|(?:一[台個件])?都?不剩|空掉|庫存掛零|(?:沒有?|無|零)(?:庫存|現貨)|庫存(?:是|為)?(?:0|零))(?:了)?(?:的)?/)
    if (out) { if (!asking) filters.push({ field: stock.f.name, op: 'lte', value: '0' }); score += 3 } else {
      const [inn] = t.eat(/(?:但|而且)?(?:還有|還要有|要有|有)(?:現)?(?:貨|庫存)(?:的)?|現貨(?:的)?/)
      if (inn) { score += 3; if (!asking && (!plan.calc || plan.calc.op === 'count')) filters.push({ field: stock.f.name, op: 'gt', value: '0' }) }
    }
  } else if (stock) {
    const [inn] = t.eat(/(?:但|而且)?(?:還有|還要有|要有|有)(?:現)?(?:貨|庫存)(?:的)?/)
    if (inn && !asking) filters.push({ field: stock.f.name, op: 'gt', value: '0' })
  }

  if (!stock) {
    const x = far.find((n) => n.concept === CONCEPTS.stock)
    const [out] = x ? t.eat(/(?:目前|現在)?(?:沒有?貨|缺貨|無貨|斷貨|賣完|賣光|沒有?庫存|無庫存|零庫存|庫存(?:是|為)?(?:掛)?(?:0|零))(?:了)?(?:的)?(?:機器|產品|商品|機型|型號)?/) : []
    if (out) { filters.push({ field: x!.f.name, op: 'lte', value: '0', link: x!.link.name }); score += 1.5 }
  }

  // ---- 日期的條件 ----
  const unsaid: { w: When; parts: AskFilter[] }[] = []
  for (const w of whens) {
    let f = dateFor(w)
    // 「下星期要還的設備」：說的是應該還的那天，不是別的日期；已經還了的不必再還。
    const owed = /^\s*(?:以?前|之前|內)?(?:的)?(?:就|都|應該|預計)*(?:要|該|得|會)(?:要)?(歸?還|繳|付|送修)(?!沒|有|是|想|可)(?:回來?|清|錢|款)?/.exec(t.all.slice(w.to))
    if (owed && w.hi && w.hi >= today) {
      const about = new RegExp(owed[1]!.slice(-1)), due = planned.find((d) => about.test(d.name)) ?? planned.find((d) => /到期|期限|截止/.test(d.name) && (!owed[1]!.endsWith('還') || /借/.test(table.name)))
      const done = usual.filter((d) => about.test(d.name))
      if (due) { f = due; for (const d of done) if (!filters.some((x) => x.field === d.name)) filters.push({ field: d.name, op: 'empty' }) }
      else if (done.length === 1) f = done[0]!
      else { extra.push(t.all.slice(w.from, w.to + owed[0].length).trim()); score -= 3; continue }
      t.use(w.to, w.to + owed[0].length)
    }
    if (!f) { extra.push(w.label); continue }
    // 「今年一張單都沒有的產品」：說的是別張表的日期，不是這張表的上市日。
    if (guessed.has(w) && filters.some((x) => x.from !== undefined) && !stems(f).some((s) => new RegExp(s).test(t.all))) { extra.push(w.label); continue }
    // 「這個月還沒去過的」：上一次在這個月以前。
    const notYet = LATEST.test(nameOf(f)) && w.lo && /^(?:以來|都|又|到現在|到今天)*(?:還)?(?:沒有?|未)(?!填|寫)/.exec(t.all.slice(w.to))
    if (notYet) {
      const lo = w.lo!
      t.use(w.to, w.to + notYet[0].length); t.eat(/(?<=\u0000)(?:去|跑|聯絡|聯繫|過)+的?/)
      filters.push({ field: f.name, op: 'lt', value: f.kind === 'date' ? lo : zone(lo) }); score += 3
      continue
    }
    // 「這一季都沒下單的客戶」：這段期間沒有的資料列不出來，不能當成這段期間的資料。
    const none = /^(?:一[張筆次](?:訂)?單?)?(?:以來|都|又|完全|到現在)*(?:還)?(?:沒有?|未)(?:人)?(?:有)?(?:任何)?(?:下|訂|買|借|接|單|成交)/.exec(t.all.slice(w.to))
    if (none && !LATEST.test(nameOf(f))) { extra.push(t.all.slice(w.from, w.to + none[0].length)); score -= 3; continue }
    const parts = between(f, w)
    if (guessed.has(w)) unsaid.push({ w, parts })
    filters.push(...parts); score += stemHits.some((s) => s.f === f) || stems(f).some((s) => new RegExp(s).test(t.all)) ? 3 : 1.5
  }

  // ---- 內容的條件 ----
  // 「不要螢幕跟筆電」：同一個欄位、連在一起說的，否定也一起算。
  joinNegated()
  for (const h of hits) {
    score += record.includes(h) ? 6 : h.label && !h.source.link ? (h.op === 'contains' ? 2.5 : 4) : h.source.link ? (h.label ? 2.5 : 1) : 3
    if (h.either) continue
    if (asking && !h.label) continue
    filters.push(toFilter(h))
  }

  // 「平板 01 預計哪天會還」：問的是還沒還的那一次。
  const back = checks.find((c) => nameOf(c).startsWith('已') && planned.some((f) => stemOf(f).endsWith(checkName(c.name).slice(-1))))
  if (back && hits.some((h) => h.label && !h.source.link) && !plan.calc && !filters.some((x) => x.field === back.name) && new RegExp(`(?:預計|什麼時候|何時|哪天|幾號)[^,，]{0,6}(?:會|要|可以|能)?${escape(checkName(back.name).slice(-1))}(?!了)`).test(t.all)) filters.push({ field: back.name, op: 'isFalse' })
  // 「我的」「我負責的」
  const mine = own.find((f) => f.kind === 'person' && new RegExp(`我(?:${escape(nameOf(f).replace(/[人者]$/, ''))}|的)`).test(question))
  if (mine) { filters.push({ field: mine.name, op: 'isMe' }); score += 1 }

  // ---- 說到的名稱與這張表的慣用說法 ----
  // 「有哪些產品可以推薦」：問的就是這張表。
  if (new RegExp(`(?:哪些|哪幾[個款種家位張筆樣]|什麼)${escape(table.name)}(?!.*(?:訂單|單子))|[的業]${escape(table.name)}(?=嗎|有哪|有幾|有沒有|是哪|聊|[?？]|$)`).test(t.all)) score += 2
  score += [...mentioned].length
  for (const n of [table.name, table.name.replace(/(?:一覽表|清單|名冊|紀錄|表)$/, '')]) if (n.length > 1 && t.take(n).length) { score += 2; break }
  if (jargon && (t.rest.match(jargon) ?? []).some((w) => w.length > 0)) score += 1
  for (const f of own) for (const n of [f.name, nameOf(f)]) if (n.length > 1) t.take(n)
  for (const { link, target: x } of linked) { t.take(x.name); if (x.labelField) t.take(nameParts(x.labelField).base); t.take(nameOf(link)) }
  for (const n of numeric) if (n.concept?.ask && (n === target || record.length || asking)) t.eat(n.concept.ask)
  for (const f of dated) for (const s of stems(f)) if (whens.length || record.length || plan.take || plan.calc || filters.some((x) => x.field === f.name)) t.eat(new RegExp(`(?:有|過|出去|去)?${/[[(]/.test(s) ? s : escape(s)}(?:過|了|出去|走|的|日)?`))
  if (/借/.test(table.name)) t.eat(/[拿借帶領]走了?/)
  if (whens.length || filters.some((f) => usual.some((d) => d.name === f.field))) t.eat(/新(?:品|產品|機|款)/)
  if (hits.some((h) => h.value.startsWith('報價'))) t.eat(/報價單?(?:的)?/)
  // 「明天要去青田國小，他們有什麼要注意的」
  if (record.length && !whens.some((w) => dateFor(w) && filters.some((f) => f.field === dateFor(w)!.name))) for (const m of t.all.matchAll(/(?:明天|後天|下午|待會兒?|等等|下週.?|下禮拜.?)(?:要|會)?去(?=[^,，]{2,10}[,，])/g)) { t.use(m.index, m.index + m[0].length); extra.splice(0, extra.length, ...extra.filter((x) => !m[0].includes(x))) }
  if (record.length) t.eat(/(?<=\s)[重貴輕大高新](?=[,，?？\s]|$)/)
  if (record.length) t.eat(/[^\u0000]{0,2}多大|了沒|沒(?=\s*[?？]?$)|上次|去(?:的)?|顧|管|交代|備註|狀況|資訊|情況/)
  // 「催過兩次」的「兩次」是條件，不能當成沒說。
  t.eat(new RegExp(`(?:多少|幾|[一二兩三四五六七八九十\\d]+)(?:${COUNTERS})`.replace('(?:多少', '(?<!過|了)(?:多少')))
  t.eat(new RegExp(`(?:多少|幾)(?:${COUNTERS})`))
  if (/元|錢/.test(t.rest) && (target === price && price)) t.eat(/多少錢|錢|元/)
  t.eat(/(?<=\u0000)(?:中|類|裡|人)(?=的|有|[,，\u0000\s]|$)/)
  // 「放在戶外」「拿到工廠」：動詞本身不是條件。
  if (whens.length) t.eat(/(?<=\u0000)以?內/)
  if (/借/.test(table.name)) t.eat(/出去?(?=\u0000|$)|身上|(?:有)?人(?=\u0000)|(?:有)?人?借著/)
  t.eat(/(?<=\u0000)上(?=\u0000)|同(?=\u0000)|加(?=\s*\u0000)|老(?=產品|客戶|機|的?\u0000)/)
  if (amounts.some((a) => a.f.concept === CONCEPTS.weight)) t.eat(/(?:超|很)?輕(?:量|巧)/)
  t.eat(/沒有?寫(?=\u0000)|[以含照依](?=\u0000)/)
  if (whens.length) t.eat(/(?<!重)新(?:進來|進|下|增|接|開|簽)?(?:了)?(?=的|\u0000|單)/)
  t.eat(/連(?=\u0000)|(?<=\u0000)人(?=負責|管|顧)|壓了?(?=\u0000)/)
  if (/借/.test(table.name) || [...filters, ...plan.sorts].some((f) => planned.some((d) => d.name === f.field))) t.eat(/欠|拖(?:著|了)?/)
  t.eat(/總(?=\u0000)|(?<=\u0000|了)沒(?=\s*[?？]?$|(?<=了沒)[\s,，])/)
  if (amounts.length) t.eat(/填到?(?=\s*\u0000)/)
  if (!linked.some((l) => /客/.test(l.target.name)) && !/客/.test(table.name)) t.eat(/^\s*客戶(?=(?:要|想|說|在)?(?:放|用|擺)?(?:在)?\u0000)/)
  t.eat(/(?<=\u0000)日(?=還|沒|[,，。?？\s]|$|\u0000)/)
  t.eat(/(?:可以|能|要|適合|想)?(?:放|擺|帶|拿|用)(?:在|到|去)?(?=\u0000)|(?<=\u0000)(?:業)(?=\s*[或和跟、與])/)
  if (own.some((f) => /人$|員$/.test(nameOf(f)))) t.eat(/(?<=[\u0000過的些])人(?=[,，。?？\s]|$|是誰|有|借|\u0000)|[兩三四]個人/)
  t.eat(/(?<=\u0000)業(?=的?\u0000)/)
  t.eat(/完(?=的|\u0000)/)
  if (planned.some((f) => /貨/.test(f.name))) t.eat(/(?:什麼時候|何時|哪天)(?:會|可以|能|要)?(?:交貨|到貨|出貨|送到)|交貨/)
  t.eat(/業(?=客戶|的客戶|$|[\s,，]|\u0000|哪|有)/)

  // 整句都沒用到、又只是在說自己要做什麼的補充。
  if (filters.length || plan.calc || plan.take !== null || plan.versus) {
    for (const m of t.all.matchAll(/[^,，。?？!！;；、\s()（）「」]+/g)) {
      const left = t.rest.slice(m.index, m.index + m[0].length)
      const start = m[0].search(/我|客人|老闆|主管|同事|要|好|急|因為|想/)
      if (!left.includes(USED) ? ASIDE.test(m[0]) : start > 0 && !left.slice(start).includes(USED) && /^(?:我|客人|老闆|主管|同事)/.test(m[0].slice(start)) && ASIDE.test(m[0].slice(start))) t.use(m.index + (left.includes(USED) ? start : 0), m.index + m[0].length)
    }
  }

  if (price && price.concept !== TOTAL && !plan.calc) t.eat(/各?(?:自|別)?(?:賣|要)多少(?:錢)?|價格|價錢|規格/)
  t.eat(/(?<=\u0000)的?話|等(?=\u0000)/)
  // 「IPS 的產品佔百分之幾」：怎麼算在後面決定，這裡先標成用過。
  if (!plan.calc?.by && (hits.length || filters.length)) t.eat(/(?<=\u0000)\s*的?(?:產品|商品|客戶|訂單|單子?)?(?:佔|占)(?:了|全部|整體|所有|總數|總額|總金額|總筆數|金額|筆數|的|產品|客戶|訂單)*(?:的)?(?:百分之(?:幾|多少)|幾\s*(?:%|趴|成)|多少\s*(?:%|趴|比例))/)
  const used = { eaten: t.rest }
  const unsure = [...extra]
  const searchable = own.filter((f) => ['text', 'longtext', 'link', 'links', 'select', 'multi'].includes(f.kind))
  const names = [table.name, ...own.map((f) => f.name), ...linked.map((l) => l.target.name)]
  const noise = (s: string) => (jargon ? s.replace(jargon, USED) : s).replace(FILLER, USED)
  let negated = false
  const kept = (s: string) => (jargon ? s.replace(jargon, '') : s).replace(FILLER, '').length
  for (const part of leftovers(used.eaten, jargon)) {
    // 「需要中文說明書的」：備註裡有這段話。
    const within = searchable.length ? await phrase(db, cat, table, searchable.filter((f) => f.kind === 'text' || f.kind === 'longtext'), part) : null
    // 「付款會拖嗎」：備註寫的是「付款較慢」。
    const reworded = SYNONYM.reduce((s, [re, to]) => s.replace(re, to), part)
    const same = reworded !== part && notes.length ? await phrase(db, cat, table, notes, reworded) : null
    if (same && same.text.length >= 4 && same.text.length > (within?.text.length ?? 0)) { filters.push({ field: same.field.name, op: 'contains', value: same.text }); score += 3; continue }
    if (within) {
      const from = t.all.indexOf(within.text)
      filters.push({ field: within.field.name, op: from >= 0 && polarity(t, { from, to: from + within.text.length }) === 'no' ? 'notContains' : 'contains', value: within.text }); score += 2
    }
    const pieces = (within ? part.replace(within.text, USED).replace(/(?:要|求|需|有|附|寫|說|提到|註明)*(?=\u0000)/g, '') : part).replace(FILLER, USED).split(USED).filter(Boolean)
    const missed: string[] = []
    for (const word of pieces) {
      // 只說了表格或欄位名稱的一部分，例如「負責」。
      if (word.length > 1 && names.some((n) => n.includes(word))) { score += 1; continue }
      // 單獨一個字多半是虛字或動詞；會改變意思的還是要說出來。
      if (word.length === 1 && /[現標吃開打天走人想補催行放弄搞交送寄回趕排後起進先再挑選抓搬]/.test(word) && kept(part) === 1 && !part.includes(`${word}的`)) continue
      if (/^[張筆個台件家位次項種樣款支組人單類中沒]*$/.test(noise(word).split(USED).join('')) && !/^(?:沒|人)$/.test(word)) continue
      const swapped = SYNONYM.reduce((s, [re, to]) => s.replace(re, to), word)
      // 「那次借相機」：拿掉這張表的慣用說法再找。
      const bare = jargon ? word.replace(/類(?:的)?$/, '').replace(jargon, USED).split(USED).filter((x) => x.length > 1) : []
      const tries = [...new Set([word, swapped, ...(bare.length === 1 ? bare : [])])]
      let found: Awaited<ReturnType<typeof containing>> = null
      if (searchable.length && unsure.length < 5 && (word.length > 1 || /\d/.test(word))) for (const w of tries) found ??= await containing(db, cat, table, searchable, w)
      // 單選與複選只能用完整的選項，這裡不猜是哪一個。
      if (found && found.field.kind !== 'select' && found.field.kind !== 'multi') {
        const p = polarity(t, { from: t.all.indexOf(word), to: t.all.indexOf(word) + word.length })
        if (p === 'no') negated = true
        filters.push({ field: found.field.name, op: p === 'no' ? 'notContains' : 'contains', value: found.text }); score += 2
      } else missed.push(word)
    }
    // 整段都沒用到時照原文說，比拆開的字容易懂。
    unsure.push(...(missed.length && missed.length === pieces.length && !within ? [part] : missed))
  }
  // 「備註寫付款較慢的客戶有哪些訂單」：已經用那個欄位查了。
  unsure.splice(0, unsure.length, ...unsure.filter((u) => !filters.some((f) => f.link !== undefined && f.field === u)))
  // 「青田國小算大戶還是散戶」：問的是哪一種，不是條件。
  const whichKind = /(?:算是?|是|屬於)[^,，]{1,6}還是[^,，]{1,6}$/.test(t.all.replace(/[?？\s]+$/, '')) && hits.find((h) => h.label && h.single && !h.source.link)
  if (whichKind) filters.splice(0, filters.length, toFilter(whichKind))
  // 「那幾家客戶下過哪些訂單」「想順路多跑幾家」：問的是哪些，不是有幾個。
  if (plan.calc && !plan.calc.by && !plan.versus && ['count', 'distinct'].includes(plan.calc.op) && /哪些|有哪[幾一]/.test(t.all) && !/多少|(?<![那哪這]|[多再][^,，。]?)幾|總共|一共|筆數|數量/.test(t.all)) plan.calc = null
  // 「各類產品賣出的數量」：賣了幾台，不是幾張單。
  if (plan.calc?.op === 'count' && plan.calc.by && amount && !stock && /(?:賣出?|賣掉|銷售|出貨?|訂購?)(?:了|去)?的?(?:總)?(?:數量|台數)/.test(t.all) && !/單數|幾[張筆]|筆數/.test(t.all)) plan.calc = { ...plan.calc, op: 'sum', field: amount.f.name }
  // 「扣掉已取消、報價也算進去」：後半句只說報價。
  for (const h of hits) if (!h.source.link && h.source.f.kind === 'select' && /(?:扣掉|排除|不含|不算|除了)$/.test(t.all.slice(0, h.from)) && !filters.some((f) => f.field === h.source.f.name)) filters.push({ field: h.source.f.name, op: 'isNot', value: h.value })
  // 「螢幕筆電這些類別各賣多少」：已經照類別分開算，只留一種就不對了。
  const split = plan.calc?.by
  if (split && /這些|這幾|各種/.test(t.all)) { const at = filters.findIndex((f) => f.field === split.field && f.link === split.link && f.op === 'is'); if (at >= 0) filters.splice(at, 1) }
  // 「取消的佔百分之幾」「大戶佔了幾成」：緊接在前面的是占的那一部分，其他的是全部的範圍。
  const share = /(?:佔|占)(?:了|全部|整體|所有|總數|總額|總金額|總筆數|金額|筆數|的|產品|客戶|訂單)*(?:[^,，。\s]{2,4}?(?:金額|的?訂單|筆數)的?)?(?:百分之(?:幾|多少)|幾\s*(?:%|趴|成)|多少\s*(?:%|趴|比例)|(?:多大|多少)?(?:的)?比例|比重)/.exec(t.all)
  const part = share && !plan.calc?.by && hits.filter((h) => !h.no && !h.either && h.to <= share.index && !/[,，。]|裡|當中|之中/.test(t.all.slice(h.to, share.index).replace(/[,，]\s*$/, ''))).at(-1)
  // 「急件佔幾成」：勾選欄位緊接在前面。
  const ticked = share && !part ? filters.filter((f) => (f.op === 'isTrue' || f.op === 'isFalse') && share.index > 0 && t.all.slice(Math.max(0, share.index - 8), share.index).includes(checkName(f.field ?? ''))) : []
  const only = share && !plan.calc?.by && !part ? (filters.length === 1 ? filters[0]! : ticked.length === 1 ? ticked[0]! : null) : null
  if (share && (part || only)) {
    const same = part ? toFilter(part) : only!, at = filters.findIndex((f) => f.field === same.field && f.value === same.value && f.link === same.link && f.op === same.op)
    if (at >= 0) filters.splice(at, 1)
    // 「陳美玲已出貨的佔全部幾成」：說了全部，前面的條件都是占的那一部分。
    // 「佔全部已出貨金額」：分母自己也說了的條件，留在全部的範圍。
    const parts = [...(part && /全部|整體|所有|總/.test(share[0]) ? filters.splice(0) : []), same]
    const base = parts.filter((f) => f.value && share[0].includes(f.value))
    filters.push(...base)
    const shares = parts.filter((f) => !base.includes(f))
    if (shares.length) plan.calc = MONEY.test(t.all) && price ? { op: 'sum', field: price.f.name, share: shares } : amount && !stock && /數量|台數/.test(t.all) ? { op: 'sum', field: amount.f.name, share: shares } : { op: 'count', share: shares }
    for (const text of [share[0], share[0].replace(/^(?:佔|占)/, ''), '百分之', '佔', '占']) { const i = unsure.findIndex((u) => text.includes(u) || u === text); if (i >= 0) unsure.splice(i, 1) }
  }
  if (share && !plan.calc?.share && !unsure.some((u) => share[0].includes(u))) unsure.push(share[0])
  // 「辦公室、學校、展場，每種場合各有幾款」「大戶散戶這些等級各有幾家」：列出來的就是要分的那幾種。
  if (plan.calc?.by && /這些|那些|每一?種|每一?類/.test(t.all)) {
    const group = plan.calc.by, listed = filters.filter((f) => f.field === group.field && f.link === group.link && (f.op === 'is' || f.op === 'contains' || f.op === 'oneOf'))
    if (listed.length) filters.splice(0, filters.length, ...filters.filter((f) => !listed.includes(f)))
  }
  // 「分別列一下」：要看每一筆，不是加起來。
  if (plan.calc && !plan.calc.by && !plan.versus && /(?:分別|一[台筆個張]一[台筆個張]|逐[筆項])(?:幫我)?列/.test(t.all) && !/總共|合計|加起來/.test(t.all)) plan.calc = null
  // 不像條件的前因後果另外說明，不和「沒有用到的條件」混在一起。
  const aside: string[] = []
  for (const u of [...unsure]) {
    const at = t.all.indexOf(u)
    const clause = clauses.find((c) => at >= c.from && at < c.to)
    // 「客人想要白色的 VM-330，有嗎」：和用到的條件在同一句，就不是背景。
    if (at < 0 || /(?:而且|並且|還|也)(?:是|有|要)?$/.test(t.all.slice(0, at)) || !inStory(at) || stories.length === clauses.length || (clause && /的$/.test(t.all.slice(at + u.length, at + u.length + 1)) && hits.some((h) => h.from >= at + u.length && h.from <= at + u.length + 2 && h.to <= clause.to))) continue
    // 「我要他們的地址」「補貨要多久」「今年要做到一千萬」是在問、在要求，不是背景。
    if (clause && /扣掉|扣除|不含|排除|多久|多少|幾|誰|哪|我要[^,，]*的[^,，]+$|[\d一二兩三四五六七八九十百千][\d百千]*萬/.test(clause.text)) continue
    // 說到數字或這裡有的選項，就可能是條件，要讓提問的人知道沒用到。
    if (/\d(?!\d*\s*[號月日點])/.test(u) || own.some((f) => f.options?.some((o) => o.length > 1 && u.includes(o)))) continue
    unsure.splice(unsure.indexOf(u), 1); aside.push(u)
  }
  // 最後再檢查一次：說了「平均」「每」「最」或數字，查詢裡卻沒有對應的部分，就要說出來。
  if (!absentPlan(plan) || filters.length) {
    if (/平均/.test(t.all) && plan.calc?.op !== 'avg') unsure.push('平均')
    if (/(?:沒有?|無)[^,，。]{0,6}紀?錄的?(?:也|都)?(?:要)?算/.test(t.all) && !filters.some((f) => f.op === 'empty')) unsure.push(/(?:從來)?(?:沒有?|無)[^,，。]{0,6}紀?錄/.exec(t.all)![0])
    if (plan.calc?.op === 'count' && plan.calc.by && !plan.calc.share && /賣了?多少錢|多少金額|金額(?:各|是)?多少/.test(t.all)) { unsure.push('多少錢'); score -= 6 }
    // 「物流單號」「收貨地址」：後面接著別的名詞，說的是另一件事。
    for (const h of hits) if (/^(?:單號|編號|公司名稱|費用?|費率)/.test(t.all.slice(h.to)) && h.source.f.kind !== 'link' && !h.label) unsure.push(t.all.slice(h.from, h.to + 2))
    const contact = /(?:聯絡)?窗口(?=是誰|是哪|叫|電話|姓|的)/.exec(t.all)
    if (contact && !own.some((f) => /窗口|聯絡人/.test(f.name))) unsure.push(contact[0])
    if (/(?:訂單|業績|營業|銷售)?金額[,，\s]*(?:要)?(?:包?含|不含|包括)/.test(t.all) && !plan.calc && !plan.versus && price && !record.length && plan.take === null && !/哪|列/.test(t.all) && filters.every((f) => f.op !== 'gt' && f.op !== 'lt' && f.field !== price.f.name)) plan.calc = { op: 'sum', field: price.f.name }
    const arrive = /(?:什麼時候|何時|哪天|幾號)[^,，。]{0,4}(?:到貨|補貨|進貨|補進來|有貨)/.exec(t.all)
    if (arrive && !planned.some((f) => /貨/.test(f.name)) && !unsure.some((u) => arrive[0].includes(u) || u.includes(arrive[0]))) unsure.push(arrive[0])
    if (/最(?!近|新|後)[^,，。]/.test(t.all) && plan.take === null && !plan.calc?.top && !['max', 'min', 'spread'].includes(plan.calc?.op ?? '') && !/加起來最|最好|最多不|最少要|最低要/.test(t.all) && !(by && plan.calc?.by)) unsure.push(/最[^,，。\s]{0,2}/.exec(t.all.replace(/最(?:近|新|後)/g, ''))?.[0] ?? '最')
    const each = /每一?(?:個|位|家|種|類|區)[^,，。\s]{0,4}|各(?:有|自|是|賣|借|管|接|下|買)?(?:多少|幾)[^,，。\s]{0,2}/.exec(t.all)
    if (each && !(/^各[賣要]/.test(each[0]) && price && price.concept !== TOTAL) && !plan.calc?.by && !plan.versus && !record.length) unsure.push(each[0])
  }
  // 問題裡的數字一定要用在某個地方。
  if (!absentPlan(plan) || filters.length) {
    const used = `${JSON.stringify(plan)} ${JSON.stringify(filters)}`
    for (const m of t.all.matchAll(/(?<![a-z0-9.\-/])(\d+)\s*([台個件支張筆天折%趴])(?![a-z0-9])/gi)) if (Number(m[1]) > 1 && !used.includes(m[1]!) && !whens.length && !hits.some((h) => h.from <= m.index && m.index < h.to) && !stories.some((c) => m.index >= c.from && m.index < c.to) && !filters.some((f) => /^\d{4}-/.test(f.value ?? '')) && !unsure.some((u) => u.includes(m[1]!))) unsure.push(m[0])
    if (/差(?:多少|幾|了多少)/.test(t.all) && !plan.versus && plan.calc?.op !== 'spread' && !plan.calc?.to && !unsure.length) unsure.push('差多少')
    for (const m of t.all.matchAll(/進貨|放在?[^,，。]{0,4}哪一?[區層格櫃]/g)) if (!table.fields.some((f) => f.name.includes('進貨'))) unsure.push(m[0])
    if (/(?:紀錄|檔案|文件|資料夾)(?:放|存)?在哪/.test(t.all)) unsure.push(/(?:紀錄|檔案|文件|資料夾)(?:放|存)?在哪裡?/.exec(t.all)![0])
    // 說到某個日期「過了」「還沒到」，查詢卻沒有用到它。
    for (const f of planned) if (isPast(f) && !filters.some((x) => x.field === f.name) && !plan.sorts.some((s) => s.field === f.name || s.to === f.name) && plan.calc?.to !== f.name && plan.calc?.field !== f.name && new RegExp(`${escape(stemOf(f))}日?[^,，。?？]{0,5}(?:過了|過掉|沒到|還早)`).test(t.all)) unsure.push(f.name)
  }
  if (negated) unsure.splice(0, unsure.length, ...unsure.filter((u) => !/^[不沒是非]+$/.test(u)))
  // 「合約明年到期」：日期旁邊有看不懂的字時，說的多半不是這張表的日期。
  const outside = (w: When) => unsure.some((u) => { const at = t.all.indexOf(u); return at >= 0 && ((at < w.from && w.from - at - u.length <= 2) || (at >= w.to && at - w.to <= 2 && !/^[\u4e00-\u9fff]{0,2}過/.test(u) && !/訂|單|借|賣/.test(t.all.slice(w.from)))) })
  if (unsure.length) for (const { w, parts } of unsaid) if (outside(w)) { for (const p of parts) filters.splice(filters.indexOf(p), 1); unsure.push(w.label) }
  // 用部分的名稱找到了某一筆，例如「2634 那張單」，就是在問它的內容。
  if (plan.calc && !plan.calc.by && !plan.versus && !sums && !average && filters.some((f) => f.field === table.labelField && !f.link && f.op === 'contains') && /那|這|的單|張單/.test(t.all) && plan.calc.op === 'sum') plan.calc = null

  // 問的那件事表格裡沒有記錄，例如「可以領多少獎金」「分機號碼是幾號」：其他條件看得懂也沒有用。
  const said = t.all.replace(/\s+/g, '')
  const absent = unsure.some((u) => {
    if (/名字$/.test(u) && /什麼名字/.test(said)) return true
    if (!hits.some((h) => h.label) && /^[^誰哪幾多什]{3,}(?:誰|哪|多少|什麼時候)/.test(u.replace(/現在|目前|的|[是在有]/g, ''))) return true
    if (/哪一?個?(?:月|天|年|季)/.test(u)) return true
    const w = escape(u.replace(/\s+/g, ''))
    return u.length > 1 && !whens.some((x) => x.label === u) && new RegExp(`(?:多少|(?<!哪)幾)(?:錢的?)?(?:個|次|張|位|天)?(?:的)?${w}|${w}(?:(?:的(?!總共|一共|合計|各))?(?:各|總共|大概)*(?:是|要|在)*|(?:各|總共|大概|有|剩)*)(?:多少|幾|什麼時候|何時|哪天|哪裡|誰|怎麼算|給我(?!們))`).test(said)
  })
  // 「NB-770 的電池可以自己換嗎」：認得是哪一筆，但問的事一個字都對不上。
  const beside = record.length > 0 && !plan.calc && !plan.versus && plan.take === null && unsure.some((u) => u.length > 1) && !mentioned.size && filters.every((f) => record.some((h) => h.source.f.name === f.field && h.value === f.value)) && !/一[台個件]多少/.test(t.all) && !numeric.some((n) => n.concept?.ask?.test(t.all)) && !dated.some((f) => stemOf(f) && t.all.includes(stemOf(f))) && !checks.some((f) => t.all.includes(checkName(f.name))) && !whens.length
  if (absent || beside || (loosely && unsure.length)) { Object.assign(plan, emptyPlan()); filters.length = 0 }

  // 欄位不支援的條件不能送去查，說出來就好。
  for (const f of [...filters]) {
    if (f.from !== undefined || f.to !== undefined || f.than !== undefined) continue
    const owner = f.link === undefined ? table : cat.table(cat.field(table, f.link).linkTable!)
    const field = cat.field(owner, f.field)
    if (OPS[field.kind].includes(f.op)) continue
    filters.splice(filters.indexOf(f), 1); unsure.push(field.name)
  }

  const settled = settle(table, cat, { ...plan, table: table.name, filters, unsure: [...new Set(unsure)], aside })
  return { ...settled, score: beside ? score + 3 : score }
}

const absentPlan = (p: AskPlan) => !p.calc && !p.versus && p.take === null
const stockHandled = (filters: AskFilter[], f: Field) => filters.some((x) => x.field === f.name)
const toFilter = (h: Hit): AskFilter => {
  const { f, link } = h.source
  // 代表那一筆的名稱，用連結欄位自己比就好，畫面上也比較好懂。
  const field = link && h.label ? link.name : f.name
  const op: FilterOp = h.op === 'contains' ? (h.no ? 'notContains' : 'contains') : h.no ? 'isNot' : 'is'
  return { field, op, value: h.value, ...(link && !h.label && { link: link.name }) }
}

// ---- 最⋯的 ----

type ConceptKey = keyof typeof CONCEPTS
const keyOf = (c: Concept | undefined) => c === TOTAL ? 'price' : (Object.keys(CONCEPTS) as ConceptKey[]).find((k) => CONCEPTS[k] === c) as ConceptKey
interface Adjective { re: RegExp; desc: boolean; concept?: ConceptKey[]; /** 只能是這種欄位，附近的其他欄位不算。 */ only?: boolean; count?: boolean; often?: boolean; date?: boolean }
const ADJECTIVES: Adjective[] = [
  { re: /便宜|低價|划算/, desc: false, concept: ['price'], only: true },
  { re: /貴|高價/, desc: true, concept: ['price'], only: true },
  { re: /重(?!要|複)/, desc: true, concept: ['weight'], only: true },
  { re: /輕/, desc: false, concept: ['weight'], only: true },
  { re: /常|頻繁|熱門|愛|兇/, desc: true, often: true, count: true },
  { re: /^長$/, desc: true },
  { re: /^短$/, desc: false },
  { re: /久/, desc: false, date: true },
  { re: /新|晚|近/, desc: true, date: true },
  { re: /好|佳/, desc: true, concept: ['price'] },
  { re: /差|糟/, desc: false, concept: ['price'] },
  { re: /早|舊|老|快/, desc: false, date: true },
  { re: /多/, desc: true, concept: ['stock', 'amount', 'people'], count: true },
  { re: /少/, desc: false, concept: ['stock', 'amount', 'people'], count: true },
  { re: /大|高/, desc: true, concept: ['size', 'price', 'people'] },
  { re: /小|低/, desc: false, concept: ['size', 'price', 'people'] },
]

/** 「最貴的三個」「金額最小的五筆」「前三名」。 */
function superlative(t: Text): { adjective: Adjective; n: number; span: Span } | null {
  const found = t.eat(/最\s*(便宜|低價|划算|貴|高價|重|輕|常|頻繁|熱門|愛|兇|長(?![^,，]{0,4}(?:幾天|多久|多少天))|短(?![^,，]{0,4}(?:幾天|多久|多少天))|久|新|晚|近(?!\s*(?:\d|一|的?一?[次張筆]|幾|[兩三四五六七八九十]|\u0000|半))|早|舊|老|快|好|佳|差(?!多)|多|少|大|高|小|低)(?:沒有?|的|了)?/)
  // 說了兩次時（「最大的客戶，就是金額加起來最多的」），用後面講得比較清楚的那個。
  const [rank] = found.length ? [] : t.eat(/(倒數|最後)?\s*(?<!目|之|以|日|天|月)(?:前)\s*([兩二三四五六七八九十]{1,3}|\d{1,3})\s*(?:名|大|高)(?:的)?|(?:倒數|最後)\s*([兩二三四五六七八九十]{1,3}|\d{1,3})\s*名(?:的)?/)
  if (rank) return { adjective: ADJECTIVES.find((a) => a.re.test(rank.m[2] ? '高' : '低'))!, n: parseNumber(rank.m[2] ?? rank.m[3]!) ?? 1, span: rank }
  const h = found.find((x) => /加起來|總|次數/.test(t.all.slice(Math.max(0, x.from - 6), x.from))) ?? found[0]
  if (!h) return null
  const adjective = ADJECTIVES.find((a) => a.re.test(h.m[1]!))!
  const c = String.raw`(\d{1,3}|[兩二三四五六七八九十]{1,3})`
  const [n] = [
    ...t.eat(new RegExp(`(?<=\\u0000)\\s*(?:的)?(?:前)?\\s*${c}\\s*(?:${COUNTERS}|名|大)`)),
    ...t.eat(new RegExp(`前\\s*${c}\\s*(?:${COUNTERS}|名|大)?(?:的)?`)),
    ...t.eat(new RegExp(`哪\\s*${c}\\s*(?:${COUNTERS}|名)`)),
  ]
  // 「最近剛拜訪過的三家」「最便宜的筆電三台」
  const far = n ? null : new RegExp(`^[^,，。?？\\d]{0,8}?${c}\\s*(?:${COUNTERS}|名)(?![以之])`).exec(t.all.slice(h.to))
  t.eat(/(?<=\u0000)\s*(?:的)?(?:是)?(?:哪|那)?一(?:張|筆|個|台|家|位|次|款|支|項|名)/)
  // 「（員工最多）」這種補充說明：前面的「規模最大」也是同一件事。
  t.eat(/規模/)
  return { adjective, n: n ? parseNumber(n.m[1]!) ?? 1 : far ? parseNumber(far[1]!) ?? 1 : 1, span: h }
}

const IGNORED = ' .-_/\t\n\r\f\v\u00a0\u3000'
/** 只有英文字母分大小寫時，才能用 C 的規則轉小寫，資料多時快很多。 */
const isSimple = (asked: string) => [...asked].every((x) => x.toLowerCase() === x.toUpperCase() || /[a-z]/i.test(x))
/** 不管大小寫與標點；找到的候選要再用 pattern 確認前後沒有連著別的字。PostgreSQL 字串裡的 \v 是字母 v，所以寫 \x0b。 */
const plainFor = (asked: string) => (v: string) => `translate(lower((${v})${isSimple(asked) ? ' collate "C"' : ''}), E' .-_/\\t\\n\\r\\f\\x0b\\u00a0\\u3000', '')`

// 整理成 plain 再比很花時間，而大部分的內容看一個字就知道不會符合，所以先看字。
/** 內容要完整出現在問題裡，第一個字就一定在問題裡，或是不看的標點。 */
function mayBeInside(asked: string, params: unknown[]) {
  if (!isSimple(asked)) return () => 'true'
  const at = params.push([...new Set(asked.toLowerCase() + asked.toUpperCase() + IGNORED)].join(''))
  return (v: string) => `strpos($${at}, left((${v}) collate "C", 1)) > 0`
}
/** 內容裡要有這段字，每個字就都要有；看前幾個就夠了。 */
function mayContain(word: string, params: unknown[]) {
  const chars = isSimple(word) ? [...new Set(word.toLowerCase())].filter((c) => !IGNORED.includes(c)).slice(0, 3) : []
  const at = chars.map((c) => [...new Set([c, c.toUpperCase()])].map((x) => params.push(x)))
  return (v: string) => [...at.map((either) => `(${either.map((n) => `strpos((${v}) collate "C", $${n}) > 0`).join(' or ')})`), 'true'].join(' and ')
}

/** 哪個欄位的內容包含這段字；text 是表格裡的寫法。 */
async function containing(db: Db, cat: Catalog, table: Table, fields: Field[], word: string) {
  const re = pattern(word)
  // 「客戶」說的是那張表，不是用途裡剛好寫到的字。
  if (cat.tables.some((x) => x !== table && x.name === word)) return null
  if (!re || /^\s*\d{1,2}\s*$/.test(word)) return null
  const params: unknown[] = [word], plain = plainFor(word), may = mayContain(word, params)
  const { rows } = await db.query<{ i: number; v: string }>(fields.map((f, i) =>
    `(select ${i} as i, v from (${distinctText(cat, table, f, (v) => `${may(v)} and strpos(${plain(v)}, ${plain('$1')}) > 0`)}) x limit 50)`).join(' union all '), params)
  for (const { i, v } of rows.sort((a, b) => a.i - b.i)) {
    // 「2634」要對得到「SO-2634」，所以這裡只看後面有沒有連著別的字。
    const [text] = v.match(re) ?? (/^\d{3,}$/.test(word) && new RegExp(`(?<!\\d)${word}(?!\\d)`).test(v) ? [word] : [])
    if (text) return { field: fields[i]!, text }
  }
  return null
}

/** part 裡最長的一段（三個字以上），剛好也出現在某一格的內容裡。 */
async function phrase(db: Db, cat: Catalog, table: Table, fields: Field[], part: string) {
  // 型號這類英文數字不能切開，免得「X-5501」對到所有的「X-」。
  const cuts = (i: number) => /[a-z0-9.\-_]/i.test(part[i - 1] ?? '') && /[a-z0-9.\-_]/i.test(part[i] ?? '')
  const chunks = [...new Set([...part].flatMap((_, i) => Array.from({ length: Math.max(0, Math.min(12, part.length - i - 2)) }, (_, k) => (cuts(i) || cuts(i + k + 3) ? '' : part.slice(i, i + k + 3)))))].filter((c) => c && c.trim() === c && !/^\d+$/.test(c) && c.replace(FILLER, '') !== '').slice(0, 200)
  if (!fields.length || !chunks.length) return null
  const plain = plainFor(part)
  // 先一次找出含有任何一段開頭的內容，再逐段比；每一段各看一次整張表的話，資料多時會很慢。
  const heads = [...new Set(chunks.map((c) => c.toLowerCase().replace(/[\s.\-_/]/g, '').slice(0, 3)))].filter(Boolean)
  if (!heads.length) return null
  // 直接在原文找，字和字中間可以有不看的標點，就不必先整理每一格。
  const simple = isSimple(part)
  const starts = heads.map((h) => (simple ? [...h].map((c) => (/[a-z]/.test(c) ? `[${c}${c.toUpperCase()}]` : escape(c))).join('[ .\\-_/\\t\\n\\r\\f\\v\\u00a0\\u3000]*') : escape(h))).join('|')
  const { rows: [r] } = await db.query<{ i: number; c: string }>(`select i, c from (${fields.map((f, i) => `(select ${i} as i, v from (${distinctText(cat, table, f, (v) => `${simple ? `(${v}) collate "C"` : plain(v)} ~ $2`)}) d limit 5000)`).join(' union all ')}) x, unnest($1::text[]) c where strpos(${plain('v')}, ${plain('c')}) > 0 order by length(c) desc, i limit 1`, [chunks, starts])
  return r ? { field: fields[r.i]!, text: r.c } : null
}

/** 還沒用到的每一段話。拿掉前後的虛字，中間的留著，讀起來才像提問的人說的。 */
export function leftovers(rest: string, jargon?: RegExp) {
  const parts = rest.split(/[\u0000，。?？!！、;；"'“”「」()（）]|,|\.(?![a-z0-9])/i)
  return [...new Set(parts.map((part) => {
    const blank = (s: string, re: RegExp) => s.replace(re, (w) => USED.repeat(w.length))
    const kept = blank(jargon && !/[^\u0000]/.test(blank(blank(part, FILLER), jargon)) ? blank(part, jargon) : part, FILLER)
    const from = kept.search(/[^\u0000]/)
    return from < 0 ? '' : part.slice(from, kept.replace(/\u0000+$/, '').length)
  }).filter((w) => w && !/^[個款種支筆位台張為家次件項名元錢]$/.test(w)))]
}

/** 「X.2 或 Y.2」：同一個欄位指定了好幾個值，不可能全部符合，所以改成其中一個就好。數字不能這樣合併，先用第一個並說出來。 */
function settle(table: Table, cat: Catalog, u: Understanding): Understanding {
  const kept: AskFilter[] = []
  const missed: string[] = []
  let merged = false
  for (const f of u.filters) {
    if (kept.some((k) => JSON.stringify(k) === JSON.stringify(f))) continue
    const same = f.op === 'is' && f.to === undefined ? kept.findIndex((k) => k.field === f.field && k.link === f.link && (k.op === 'is' || k.op === 'oneOf')) : -1
    if (same < 0) { kept.push(f); continue }
    const owner = f.link ? cat.table(cat.field(table, f.link).linkTable!) : table
    const kind = owner.fields.find((x) => x.name === f.field)!.kind
    if (['text', 'select', 'link'].includes(kind)) { kept[same] = { ...f, op: 'oneOf', value: `${kept[same]!.value}、${f.value}` }; merged = true } else missed.push(f.value!)
  }
  return { ...u, filters: kept, unsure: [...u.unsure.filter((w) => !(merged && /^[或、]$/.test(w))), ...missed] }
}

/** 說明裡寫的別的說法：「也叫：備貨量、現貨」是這張表或這個欄位；「已下單也叫：成交」是其中一個選項。 */
export function aliases(table: Table, own = true): [said: string, means: string][] {
  const read = (note: string | undefined, means: (what: string) => string | null) =>
    [...(note ?? '').normalize('NFKC').matchAll(/([^\s,，。.;；:：、()（）]*?)(?:也叫|又叫|也稱|別名|簡稱|俗稱)(?:做|作|是)?\s*[:：]?\s*([^,，。;；()（）\n]+)/g)].flatMap((m) => {
      const target = means(m[1]!)
      return target === null ? [] : m[2]!.split(/[、/]|\s+或\s*/).map((w) => w.trim().replace(/^[「『"]|[」』"]$/g, '')).filter((w) => w.length > 1 && w !== target).map((w): [string, string] => [w, target])
    })
  // 動詞只在這張表裡這樣解讀：「年底要盤點設備」和產品的盤點日無關。
  // 「盤點日」是最後確認日的別的說法時，「沒盤點」就是沒確認；「帶線人」是負責的業務時，「帶線」就是負責。
  const verbs = (f: Field, said: string): [string, string][] => {
    const verb = said.replace(/(?:日期?|時間|人|員)$/, '')
    if (!own || verb.length < 2 || verb === said) return []
    return ['date', 'datetime'].includes(f.kind) && stemOf(f) ? [[verb, stemOf(f)]] : /[人員]$/.test(said) ? [[verb, '負責']] : []
  }
  return [
    ...read(table.note, (what) => (!what || /^(?:這張表|表格|這裡)$/.test(what) || what === table.name ? table.name : null)),
    ...table.fields.filter((f) => !f.primaryKey).flatMap((f) => read(f.note, (what) => {
      const option = f.options?.find((o) => o.toLowerCase() === what.toLowerCase())
      // 只有一個字的選項（例如等級 A）要連著欄位名稱才認得。
      return option !== undefined ? (option.length > 1 ? option : `${nameParts(f.name).base} ${option} `) : !what || /^(?:這欄|這個欄位|這一欄)$/.test(what) || what === f.name ? (f.kind === 'checkbox' ? checkName(f.name) : nameParts(f.name).base) : null
    }).flatMap(([said, means]) => [[said, means] as [string, string], ...verbs(f, said)])),
  ]
}
/** 把別的說法換成表格上的名稱；這張表自己的優先，其次才是別張表的。 */
export function translate(question: string, table: Table, all: Table[]) {
  const known = new Map<string, string>()
  for (const t of [table, ...all.filter((x) => x !== table)]) for (const [said, means] of aliases(t, t === table)) if (!known.has(said.toLowerCase())) known.set(said.toLowerCase(), means)
  if (!known.size) return question
  const words = [...known.keys()].sort((a, b) => b.length - a.length).map((w) => `${/^[a-z0-9]/.test(w) ? '(?<![a-z0-9])' : ''}${escape(w)}${/[a-z0-9]$/.test(w) ? '(?![a-z0-9])' : ''}`)
  return question.replace(new RegExp(words.join('|'), 'gi'), (w) => known.get(w.toLowerCase())!)
}

/** 問題裡怎麼說這個數字欄位；「實際支出」也可以只說「實際」。 */
const sayNumber = (f: Field) => [f.name, ...(f.name.length > 3 ? [f.name.replace(/(?:支出|費用|金額|數量)$/, '')] : [])].filter((w) => w.length > 1)
const plainNumbers = (table: Table) => table.fields.filter((f) => f.kind === 'number' && !f.primaryKey && !f.lookup && !f.rollup)

/**
 * 兩個數字一起問：「每個部門的預算和實際支出各多少」「哪個部門超出預算最多」。
 * 先換成只問一個數字的說法，條件與分組照原本的規則讀，再把另一個數字放回來。
 */
async function readPair(db: Db, cat: Catalog, tables: Table[], question: string, clock?: Clock): Promise<Understanding | null> {
  for (const table of tables) {
    const numbers = plainNumbers(table)
    const read = async (text: string, field: Field) => {
      const found = tidy(await readSentence(db, cat, [table], text, clock), [table], text)
      return found.table && !found.versus && found.calc?.field === field.name && ['sum', 'avg'].includes(found.calc.op) && !found.calc.times && !found.calc.per ? { ...found, calc: found.calc } : null
    }
    for (const a of numbers) for (const b of numbers) {
      if (a === b) continue
      const said = new RegExp(`(?:${sayNumber(a).map(escape).join('|')})\\s*(?:和|跟|與|及|以及|還有|、|vs\\.?)\\s*(?:${sayNumber(b).map(escape).join('|')})`, 'i').exec(question)
      if (!said || /最/.test(question)) continue
      const text = question.replace(said[0], a.name).replace(/(?:差|相差|差距)(?:了|是)?多少/, '各多少')
      // 「預算和實際支出總共各多少」的「各」說的是這兩個數字，不是每一組。
      const first = await read(text, a)
      const found = first && !first.unsure.length ? first : await read(text.replace(/總共|一共|合計|加起來|各自?|分別/g, '').replace(/(?:是)?多少/, '總共多少'), a) ?? first
      if (found) return { ...found, calc: { ...found.calc, also: b.name } }
    }
    // 「超出預算」「超支」：實際的減掉預算的。
    // 「還剩最多預算」：反過來，預算減掉實際的。
    const left = /(?:還|還有)?剩(?:下|餘)?(?:的)?(?:最[多少])?(?:的)?預算|預算(?:還|還有)?剩(?:下|餘)?(?:的)?(?=最|多少)|還有(?:剩(?:下|餘)?)?(?:多少)?(?:的)?預算/.exec(question)
    const plain = left ? null : /(?:還|還有)?剩(?:下|餘)?(?:多少|最[多少])(?:錢|元)?(?:可以用|可用|能用)?/.exec(question)
    const over = left ?? /(?:超出|超過|超)(?:了)?(?:原本的?)?預算|超支/.exec(question)
    const plan = numbers.filter((f) => /預算/.test(f.name)), real = numbers.filter((f) => /實際|實支|支出|花費|費用/.test(f.name) && !/預算|預估|預計/.test(f.name))
    if (plan.length === 1 && real.length === 1) {
      // 「預算用掉最多的部門」：用掉的是實際支出。
      const spent = /(?:已經)?(?:用掉|花掉|用了|花了)(最多|最少)(?:的)?預算|預算(?:已經)?(?:用掉|花掉|用了|花了)(?:了)?(?=最|多少)/.exec(question)
      if (spent) { const found = await readQuestion(db, cat, [table], question.replace(spent[0], `${real[0]!.name}${spent[1] ?? ''}`), clock); return found.unsure.length ? { ...found, unsure: [spent[0]] } : found }
      // 「哪些部門的預算還剩超過 100」：比的是剩下的，不是預算。
      const limit = /(?:的)?預算(?:還|還有)?剩(?:下|餘)?(?:的)?\s*(超過|大於|多於|不到|少於|低於|至少)\s*([\d,.]+\s*[萬千]?)\s*(?:元|塊)?/.exec(question)
      const value = limit && parseNumber(limit[2]!.replace(/[,\s]/g, ''))
      if (limit && value !== null) {
        const found = await readPair(db, cat, [table], question.replace(limit[0], '還有預算'), clock)
        return found?.calc?.by && !found.unsure.length ? { ...found, calc: { ...found.calc, having: { op: /超過|大於|多於/.test(limit[1]!) ? 'gt' : limit[1] === '至少' ? 'gte' : 'lt', value: String(value) } } } : null
      }
    }
    // 「總務還剩多少錢」：這張表有預算和實際支出，剩的就是兩個相減。
    if (plain && plan.length === 1 && real.length === 1) {
      const found = await readPair(db, cat, [table], question.replace(plain[0], /最[多少]/.exec(plain[0]) ? `預算還剩${/最[多少]/.exec(plain[0])![0]}` : '還有多少預算'), clock)
      if (found && !found.unsure.length && !found.aside?.length) return found
    }
    if (!over || plan.length !== 1 || real.length !== 1 || /超(?:出|過)?(?:了)?預算\s*\d/.test(question)) continue
    const most = /最[多大少小嚴重兇高]+/.test(question), each = /哪[些幾一]?[個家]?|每[一]?[個家]?|各/.exec(question)
    const rest = question.replace(/[,，、]?\s*(?:超(?:出|過|支)?了?|多了?|是)?多少(?:錢|元)?\s*[?？]?\s*$/, '')
    const again = /超支多少/.test(question) && !each && !left ? `${question.replace(/超支多少(?:錢|元)?.*/, '')}${real[0]!.name}總共多少` : most ? rest.replace(over[0], `${real[0]!.name}${/最[多少]/.exec(over[0])?.[0] ?? ''}`) : each && !/哪[些幾]?[筆張項]/.test(question) ? rest.replace(/哪[些幾一]?[個家]?|各(?=[^自])/, '每個').replace(over[0], `${real[0]!.name}各多少`) : !each && left ? `${rest.replace(over[0], real[0]!.name)}總共多少` : !each && /總共|一共|合計|加起來/.test(question) ? question.replace(over[0], real[0]!.name) : !each && /多少/.test(question) && !/筆/.test(question) ? `${rest.replace(over[0], real[0]!.name)}總共多少` : ''
    const found = again && await read(again, real[0]!)
    if (!found || (each && !/哪[些幾]?[筆張項]/.test(question) && !found.calc.by)) continue
    return { ...found, calc: { ...found.calc, op: 'sum', ...(left ? { field: plan[0]!.name, minus: real[0]!.name } : { minus: plan[0]!.name }), ...(found.calc.by && (left ? !most && /哪/.test(question) : most || /哪/.test(question)) && { having: { op: 'gt' as const, value: '0' } }) } }
  }
  return null
}

/** 「PR-115 是幾公克」「VM-660 換成公分是多少」：答案要換成別的單位。 */
async function readUnit(db: Db, cat: Catalog, tables: Table[], question: string, clock?: Clock): Promise<Understanding | null> {
  const names = Object.keys(UNITS).filter((u) => UNITS[u]![0] !== 'b').sort((a, b) => b.length - a.length).join('|')
  const said = new RegExp(`(?:換算?|轉|寫)(?:成|為)\\s*(${names})(?:的?話)?\\s*(?:是|有|等於|大概|約)*\\s*(?:多少|幾(?:${names})?)?|(?:幾|多少)(?:個)?\\s*(${names})|[,，]\\s*用(?:${names})(?:來?[算看]|表示|為單位)?\\s*[?？]?$`, 'i').exec(question)
  const unit = said?.[1] ?? said?.[2] ?? (said ? new RegExp(names, 'i').exec(said[0])?.[0] : undefined)
  if (!unit || new RegExp(`\\d\\s*(?:${names})(?:以[上下內]|到)`, 'i').test(question)) return null
  const found = tables.flatMap((table) => plainNumbers(table).map((f) => ({ table, f, rate: unitRate(f.name, unit) })).filter((x) => x.rate !== null))
  if (found.length !== 1 || found[0]!.rate === 1) return null
  const { table, f } = found[0]!, base = nameParts(f.name).base
  // 「最輕的投影機是幾公克」
  if (/最[輕重大小長]/.test(question) && !/平均/.test(question)) {
    const rest = question.replace(said![0], '').replace(/(?:有|是|的)?\s*[?？]?\s*$/, ''), top = tidy(await readSentence(db, cat, [table], rest, clock), [table], rest)
    if (top.table === table.name && !top.unsure.length && !top.which && !top.versus && !top.calc && top.take === 1 && top.sorts[0]?.field === f.name) return { ...top, sorts: [], take: null, calc: { op: top.sorts[0].desc ? 'max' : 'min', field: f.name, unit } }
  }
  // 「NB-335 跟 NB-555 差幾公克」
  const pairOf = [...new Set(question.match(/[a-z]+-?\d{2,}/gi) ?? [])]
  if (pairOf.length === 2 && /差|比[^,，]*(?:重|大|輕|小|長)(?:多少|幾)/.test(question)) {
    const both = tidy(await readSentence(db, cat, [table], pairOf.join(' 和 '), clock), [table], pairOf.join(' 和 '))
    if (both.table === table.name && !both.unsure.length && !both.which && both.filters.length === 1 && both.filters[0]!.field === table.labelField && both.filters[0]!.op === 'oneOf') return { ...both, versus: null, sorts: [], take: null, calc: { op: 'spread', field: f.name, unit } }
  }
  // 「是 43 吋，換算成公分」：前面說的是表格上的值。
  const text = question.replace(/^[^,，a-z]{0,8}(?:客人|客戶)問(?=\s*[a-z])/i, '').replace(/(?<=[a-z]-?\d{2,})(?:[,，\s]*(?:要|想)[^,，]{1,8}[,，]|螢幕\s*\d+\s*吋)/i, ' ').replace(said![0], ' ').replace(/(?:是|有)?\s*\d+(?:\.\d+)?\s*(?:吋|公斤)[,，\s]*$/, '').replace(new RegExp(`${escape(base)}|(?:總共)?(?:的)?(?:淨|總|多)?重(?!點)量?|大概|大約|要?自己搬(?:上車)?|(?:一[台支個])?(?:是|有)?\\s*(?:的)?(?:螢幕)?\\s*[?？]?\\s*$`, 'g'), ' ').replace(/(?:一[台支個]|的|是|有)*[\s,，?？]*$/, '')
  const average = /平均/.test(text), code = /[a-z]+-?\d{2,}/gi
  if (average ? code.test(question) : (question.match(code) ?? []).length !== 1 || /最|總|加起來|\d\s*[台支]/.test(question)) return null
  const read = tidy(await readSentence(db, cat, [table], average ? `${text}${base}多少` : `${text.trim()}`, clock), [table], text)
  if (read.table !== table.name || read.unsure.length || read.which || read.versus || (average ? read.calc?.op !== 'avg' || read.calc.field !== f.name || read.calc.per || read.calc.times : read.filters.length !== 1 || read.filters[0]!.field !== table.labelField)) return null
  return { ...read, sorts: [], take: null, calc: average ? { ...read.calc!, unit } : { op: 'sum', field: f.name, unit } }
}

const PERIOD = String.raw`(?:(?:今年|去年|上半年|下半年)?\s*(?:第[一二三四]季|[上下]半年|(?:\d+|[一二三四五六七八九十]+)\s*月(?:\s*(?:\d+|[一二三四五六七八九十]+)\s*[號日])?(?:\s*(?:到|至)\s*(?:現在|今天|目前|(?:\d+|[一二三四五六七八九十]+)\s*月(?:\s*(?:\d+|[一二三四五六七八九十]+)\s*[號日])?)|起|以後|之後)?(?:整個月)?)|這一?季|本季|上一?季|這個?月|本月|上個?月|今年|去年|[上下]半年|這個?(?:星期|禮拜|週)|上個?(?:星期|禮拜|週)|(?:最近|近|過去|超過|已經)*(?:有)?\s*(?:半年|(?:\d+|[一二兩三四五六七八九十]+)\s*(?:天|週|個?(?:星期|禮拜)|個月|年))(?:內|以內|以上)?)`
/** 「半年」「超過 60 天」都從今天往回算。 */
const backFrom = (period: string) => period.replace(/(?<![上下])半年/, '6 個月').replace(/^(?:最近|近|過去|超過|已經|有)*\s*(?=(?:\d|[一二兩三四五六七八九十])+\s*(?:天|週|個|年))/, '最近').replace(/(?:內|以內|以上)$/, '')

/**
 * 「這一季沒下單的客戶」「買過印表機但沒買過螢幕的客戶」「已下單的量比庫存多的型號」：條件說的是連過來的那些資料。
 * 換成「沒下過單」讓原本的規則找出是哪張表，再單獨讀出那些資料要符合什麼。
 */
async function readLinked(db: Db, cat: Catalog, tables: Table[], question: string, clock?: Clock): Promise<Understanding | null> {
  const bare = '沒下過單', buyers = tables.find((x) => /客戶|買家|顧客|客人/.test(x.name))?.name ?? '客戶'
  // 「下半年（7 月 1 號到今天）」：括號裡說的才是準確的期間。
  const until = String.raw`(?:就是)?\d+\s*月(?:\s*\d+\s*[號日])?\s*(?:(?:到|至)\s*(?:今天|現在|目前)|起)`
  question = question.replace(new RegExp(`${PERIOD}(?:到今天|到現在)?\\s*[(（]\\s*(${until})\\s*[)）]`), (_, p: string) => p.replace('就是', ''))
    .replace(new RegExp(`${PERIOD}([^,，。]*沒[^,，。]*)[,，]\\s*(${until})(?=[,，。]|$)`), (_, rest: string, p: string) => `${p.replace('就是', '')}${rest}`)
    // 「從來沒有出過貨的客戶，也就是沒有任何已出貨訂單」：後面那句說得比較清楚。
    .replace(new RegExp(`(?:從來|最近|${PERIOD}|都|\\s)*(?:沒有?|沒人)(?:人)?(?:下|出|買|賣|訂)過?(?:單|貨)?([^,，。]*)[,，]\\s*(?:也)?就是((?:${PERIOD})?\\s*(?:都)?沒有(?:任何)?[^,，。]*?)(?:的)?(訂單|單子?)(?=[,，。]|$)`), (_, rest: string, clear: string, end: string) => `${clear}的${end}${/^的/.test(rest) ? rest : rest && `的${rest}`}`)
    .replace(/[,，]?\s*(?:從來?)?沒(?:有)?(?:下|買|賣|訂)過?(?:單)?的(?:也|都)(?:要)?算(?:進[來去]|在內)?/, '')
    .replace(/的(?=是?哪[幾些]?家(?:[?？,，]|$))/, '的客戶').replace(/[,，]\s*[^,，]*(?:報價|取消)[^,，]*也算有?(?:下過|買過|下單)(?:單)?\s*$/, '').replace(/只有(?=[^,，]*取消[^,，]*不算)/, '').replace(/從來沒真的/, '從來沒').replace(/[,，]\s*算(?=已)/, '，只算').replace(/((?:買|訂|下|出)過?.*)的(?=(?:有|是)(?:誰|哪些人))/, (_, front: string) => `${front}的${buyers}`).replace(/一張(已[^,，。]{2,10}?)(?:的)?(?:訂單|單子?)都沒有/, '沒有$1的單').replace(/^誰(?=買過|下過|訂過)/, () => `哪些${tables.find((x) => /客戶|買家|顧客|客人/.test(x.name))?.name ?? '客戶'}`).replace(/沒有新的?(?:訂單|單子?)/, '沒下單').replace(/(買過[^,，。、\s沒但卻可而]{1,3}\s*[^,，。、\s沒但卻可而]{0,10}?)[,，、\s]*(?=(?:從來?)?沒(?:有)?買過)/, '$1但')
    .replace(/(?<=[買訂拿]過?)\s+(?=[a-z]+-?\d)/gi, '').replace(/狀態(?:是|為)?(?=[^,，。]*算)/, '').replace(/算數/, '算').replace(/只有(?=[^,，。]*算(?:[,，。?？\s]|$))/, '只算').replace(/(只算[^,，。]*?)(?:才|的)?算(?=[,，。?？\s]|$)/, '$1')
  // 「沒有已下單或已出貨的單」：說的是這兩種才算。
  const kinds = /沒有(?:任何)?((?:已[^,，。的沒或和跟、訂單]{1,2}單?|報價中)(?:(?:或是?|和|跟|、)(?:已[^,，。的沒或和跟、訂單]{1,2}單?|報價中))*)(?:的)?(?:訂單|單子?)/.exec(question)
  if (kinds && !/(?<!沒)有(?:報價中|已[^,，]{2})的?(?:訂單|單子?)/.test(question) && !/只[算看]|才算|為準/.test(question)) question = `${question.replace(kinds[0], '沒下單').replace(/[?？\s]+$/, '')}，只算${kinds[1]}`
  // 只算哪些已經說了，「報價和取消不算」是同一件事。
  if (/(?:只[算看]|才算|都算買|為準)/.test(question)) question = question.replace(/[,，(（]\s*(?:狀態)?(?:是)?[^,，。(（]*(?:報價|取消)[^,，。(（]*(?:不算|不要算|不用扣|別算|先?不管|不看)(?:有?(?:下單|買過?|成交)|進去)?[)）]?/, '')
  const read = async (text: string, among: Table[]) => tidy(await readSentence(db, cat, among, text, clock), among, text)
  /** 只留下「沒有連過來的資料」這個條件，回傳是哪張表、其他的條件。 */
  const skeleton = async (text: string) => {
    const found = await read(text, tables)
    const at = found.filters.findIndex((f) => f.from !== undefined && f.op === 'isFalse')
    const source = tables.find((x) => x.name === found.filters[at]?.field)
    return at >= 0 && source && !found.which && !found.versus && !found.unsure.length ? { found, source, from: found.filters[at]!.from!, rest: found.filters.toSpliced(at, 1) } : null
  }
  /** 那些資料要符合的條件；有任何沒看懂的就不猜。 */
  const only = async (source: Table, text: string) => {
    if (!text.trim()) return []
    const { filters, unsure, which, calc, versus, take, aside } = await read(`${text}的${source.name}`, [source])
    return !filters.length || unsure.length || which || calc || versus || take !== null || aside?.length || filters.some((f) => f.to !== undefined || f.than || f.from !== undefined) ? null : filters
  }

  question = question.replace(/(?:光是|(?:的)?狀態(?:是|為)?)(?=已下單[^,，]*庫存)/, '')
  // 「已下單的量加起來比庫存多的型號」「庫存不夠出已下單的有哪些型號」
  question = question.replace(/不夠出(?:貨)?[?？,，\s]+(?:拿|用|跟)(?:庫存跟)?(?:狀態)?(?:是)?(已下單|[^,，。]{2,6}?)(?:的)?(?:總)?(?:數量|數|量)(?:加總|合計)?(?:來)?比(?:就好)?(?:[,，][^,，]*(?:報價|取消|出貨)[^,，]*(?:先?不管|不算|不扣))?/, '不夠出$1')
  if (/庫存/.test(question) && /已下單/.test(question)) question = question.replace(/[?？]\s*[^,，?？]*(?:報價|取消|已出貨)[^,，?？]*(?:不算|不要算|不用扣|先?不管)\s*$/, '').replace(/[(（][^()（）]*(?:報價|取消|已出貨)[^()（）]*(?:不算|不要算|不用扣|先?不管)[)）]/, '')
  const more = /(?:的)?(?:訂單|訂購)?(?:的)?(?:總)?(?:數量|台數|量)(?:全部)?(?:加起來|加總|合計|總共|總和)?(?:已經|就|都|還)?(?:比|超過|大於|多於|高於)(?:現有|目前|現在)?(?:的)?(?:庫存|存貨|現貨)(?:量)?(?:還)?(?:要)?(?:多|高|大)?/.exec(question)
  const short = more ? null : /(?:庫存|存貨|現貨)(?:量)?(?:不夠|不足以|撐不住|(?:比|小於|少於|低於)(?=[^,，。]*(?:已|訂)))(?:出貨?|支應|應付|交貨?)?(?:給)?/.exec(question)
  if ((more || short) && !/單子?(?:裡|中)/.test(question) && !/哪[些幾]?張|[的這些]訂?單子?(?:[?？]|$)/.test(question)) {
    const base = question.replace((more ?? short)![0], ' ')
    for (const table of tables) for (const { table: source, field: link } of cat.incomingLinks(table.name)) {
      const stock = plainNumbers(table).filter((f) => /庫存|存貨|現貨/.test(f.name)), amount = plainNumbers(source).filter((f) => /數量|台數/.test(f.name))
      if (stock.length !== 1 || amount.length !== 1 || !tables.includes(source) || link.kind !== 'link') continue
      if (!/型號|產品|機型|機種|料號|商品/.test(question) && !table.fields.some((f) => f.kind === 'select' && f.options?.some((o) => question.includes(o)))) continue
      const state = source.fields.filter((f) => f.kind === 'select').flatMap((f) => (f.options ?? []).filter((o) => o.length > 1 && translate(question, source, cat.tables).includes(o)).map((value) => ({ field: f.name, op: 'is' as const, value })))
      if (state.length > 1 || (!state.length && /還沒|未/.test(question))) return null
      // 其他的條件（例如類別）用同一張表再讀一次。
      const rest = base.replace(state[0]?.value ?? /$^/, '').replace(/還沒出貨?(?:的)?|(?:的)?訂單|加起來|的?(?:數量|台數|量)(?=\s*(?:的|$))/g, '')
      const other = await skeleton(/的\s*(?:型號|產品|機型|機種|料號|商品)/.test(rest) ? rest.replace(/(?:的)\s*(?=(?:型號|產品|機型|機種|料號|商品))/, `${bare}的`) : `${rest.replace(/[?？\s]+$/, '')} ${bare}的${table.name}`)
      const extra = other?.found.table === table.name && other.source === source ? other : null
      if (!extra) return null
      return { ...extra.found, filters: [{ field: source.name, from: link.name, op: 'gt', sum: amount[0]!.name, than: { field: stock[0]!.name }, ...(state.length && { where: state }) }, ...extra.rest] }
    }
  }

  // 「PR-330 的庫存扣掉已下單的還剩多少」「已下單的比庫存多幾台」「每個型號已下單的是庫存的幾倍」
  const spoken = question
  question = translate(question, tables.find((x) => plainNumbers(x).some((f) => /庫存|存貨|現貨/.test(f.name))) ?? tables[0]!, cat.tables).replace(/[,，(（?？]\s*[^,，。(（?？]*(?:報價|取消|已出貨)[^,，。(（]*(?:不用扣|不要扣|先?不扣|先?不管|不要算|別算|不用算|不算)(?:進去)?[)）]?/, '')
  const cover = /庫存(?:量)?(?:是|為|有)[^,，。]{0,12}(?:量|數量|台數|訂單)?的?(?:幾|多少)倍/.test(question)
  const times = cover || /庫存(?:量)?的?(?:幾|多少)倍/.test(question)
  const over = !times && /庫存[^,，。]{0,10}還差(?:幾|多少)|庫存(?:量)?不夠[^,，。]{0,12}[,，]?\s*還?(?:缺|差)(?:幾|多少)|(?:減|扣掉?)(?:掉|去)?庫存|比(?:現在|現有|目前)?(?:的)?庫存(?:還)?多(?:出|了)?(?:幾|多少)|庫存(?:量)?比[,，\s]*還?(?:缺|差|少|不夠)(?:了)?(?:幾|多少)|超過(?:現有|目前|現在)?(?:的)?庫存(?:量)?(?:了)?(?:幾|多少)|庫存(?:量)?(?:還)?(?:要|得|需要)補(?:幾|多少)|庫存(?:量)?(?:夠不夠|夠)[^,，?？]{0,12}[?？,，\s]*(?:還)?(?:缺|差)(?:幾|多少)/.test(question)
  const remain = !times && !over && /已下單[^,，]{0,6}(?:出掉|出完)(?:之後|以後|後)?[^,，]{0,4}剩(?:下)?(?:幾|多少)|(?:出完|出掉)[^,，]{0,4}已下單[^,，]{0,6}[,，\s]*庫存(?:還)?(?:會)?(?:有|剩)(?:幾|多少)|庫存(?:量)?[,，\s]*扣掉?[^,，]{0,10}還(?:有|剩)(?:幾|多少)|扣掉[^,，]{0,6}已[^,，。]{0,10}[,，\s]*庫存(?:還|會)?剩|已[^,，。]{0,8}(?:出掉|出完)[^,，。]{0,6}(?:庫存|架上)(?:還|會)?(?:有|剩)(?:下)?(?:幾|多少)|庫存[^,，。]{0,8}(?:扣掉?|減掉?|減去)|(?:出掉|出完|出貨)[^庫]{0,8}庫存[^,，。]{0,4}剩|(?:出掉|出完|交完)\s*已[^,，。]{0,8}剩(?:下)?(?:幾|多少)/.test(question)
  if (times || over || remain) for (const table of tables) for (const { table: source, field: link } of cat.incomingLinks(table.name)) {
    const stock = plainNumbers(table).filter((f) => /庫存|存貨|現貨/.test(f.name)), amount = plainNumbers(source).filter((f) => /數量|台數/.test(f.name))
    if (stock.length !== 1 || amount.length !== 1 || !tables.includes(source) || link.kind !== 'link' || !table.labelField) continue
    const state = source.fields.filter((f) => f.kind === 'select').flatMap((f) => (f.options ?? []).filter((o) => o.length > 1 && translate(question, source, cat.tables).includes(o)).map((value) => ({ field: f.name, op: 'is' as const, value })))
    const codes = [...new Set(question.match(/[a-z]+-?\d{2,}/gi) ?? [])], each = /每(?:一)?(?:支|款|台|個(?:型號|產品|商品|貨品))|各(?:型號|產品)/.test(question)
    // 還說了別的條件（類別、日期）時不猜。
    // 沒有記狀態的表格，每一筆都是已下單的。
    const every = !state.length && !source.fields.some((f) => f.options?.some((o) => /下單|出貨/.test(o)))
    if ((state.length !== 1 && !every) || codes.length > 1 || (!codes.length && !each) || new RegExp(`${PERIOD}|平均|前[一二三\\d]|最`).test(question) || table.fields.some((f) => f.options?.some((o) => o.length > 1 && question.includes(o)))) return null
    const one = codes[0] ? await read(codes[0], [table]) : null
    if (one && (one.unsure.length || one.which || one.filters.length !== 1 || one.filters[0]!.field !== table.labelField)) return null
    const facing = { field: source.name, from: link.name, ...(state.length && { where: state }) }
    return {
      ...(one ?? await read(`${bare}的${table.name}`, tables)), sorts: [], take: null, versus: null, unsure: [], filters: one ? one.filters : times || /有(?:已|訂單|單)/.test(question) ? [{ ...facing, op: 'isTrue' }] : [],
      calc: { op: 'sum', field: stock[0]!.name, against: { ...facing, sum: amount[0]!.name, as: cover ? 'cover' : times ? 'times' : over ? 'over' : 'left' }, ...(!one && { by: { field: table.labelField } }) },
    }
  }

  question = spoken
  // 「報價跟取消不算」「成交是指已下單或已出貨」：說的是哪些單才算。
  const scope: { wide: boolean; filters: AskFilter[] } = { wide: false, filters: [] }
  for (const table of tables) for (const { table: source } of cat.incomingLinks(table.name)) for (const f of source.fields) {
    if (f.kind !== 'select' || scope.wide || scope.filters.length || !tables.includes(source)) continue
    const stems = (f.options ?? []).map((value) => ({ value, stem: value.replace(/^已|中$/g, '') })).filter((o) => o.stem.length > 1)
    if (!stems.length) continue
    const one = `(?:已)?(?:${stems.map((o) => escape(o.stem)).join('|')})(?:中)?(?:的)?`, many = `${one}(?:\\s*(?:[跟和或、與加及]|以及)\\s*${one})*`
    const values = (text: string) => stems.filter((o) => text.includes(o.stem)).map((o) => o.value)
    const cut = (re: string, fits = (_: string) => true) => { const found = new RegExp(`[,，(（、。\\s]*(?:${re})[)）]?`).exec(question), m = found && fits(found[0]) ? found : null; if (m) question = question.replace(m[0], /^[,，(（。]/.test(m[0]) && m.index + m[0].length < question.length ? '，' : ' ').replace(/[,，\s]+$/, ''); return m }
    const yes = cut(`(?:我)?(?:說的)?(?:成交|買|下單)(?:是|就是)?指?(?:是)?(${many})|(?:只|就|照|按|以|採計標準[：:]?)(?:[算看]|計算)?(${many})(?:的)?(?:單子?|訂單)?(?:的)?(?:為準|來?看|就好|為主)?|(${many})(?:的)?(?:單子?|訂單)?(?:(?:都|才)(?:叫|算)|為準)(?:是|有)?(?:成交|買|下單|數)?過?(?:單)?(?:喔|哦|啦)?`, (m) => !/都[叫算]/.test(m) || !/報價|取消|作廢/.test(m))
    const no = yes ? null : cut(`(${many})(?:都|也|就)?(?:不要算|不算|別算|不看|不含|當作沒[買有]|當沒[買有]|剔除|扣除|視同沒有?)(?:是|在內|進去|數)?(?:有)?(?:成交|買|下單|單)?`) ?? cut(`(${many})(?:訂單|單子?)(?:不要算|不算|別算|不看)`) ?? cut(`(?:不含|不算|不包括|扣掉)(${many})`)
    if (no) cut(`(?:${many})(?:有|也|要|可以)+算`)
    const also = cut(`(?:連)?(?:${many}|各種狀態|所有狀態|全部狀態)(?:都|也)(?:算|看|要)(?:進去)?(?:有單|有|開過|買過|下過)?(?:的)?(?:單)?(?:喔|哦|啦)?|(?:我是說)?連${many}(?:的)?(?:單)?都沒有?(?:的)?(?:那種)?|從來沒(?:成交|買|下)過?(?:的)?也(?:要)?[算列]`)
    if (yes) scope.filters = [{ field: f.name, op: 'oneOf', value: values(yes.slice(1).find(Boolean) ?? yes[0]).join('、') }]
    else if (no) scope.filters = values(no[1] ?? no[0]).map((value) => ({ field: f.name, op: 'isNot' as const, value }))
    scope.wide = !!also
  }

  // 「PR-445 跟 PR-550 都有買過的客戶」：兩樣都要有，不是其中一樣。
  question = question.replace(/買過([^,，。、\s]{2,10}?)[,，\s]*(?:也|又|還|而且|並且|且)+(?:有)?買過\s*([^,，。、\s的]{2,10})(?:的)?/, '$1跟$2都買過的')
  const both = /(?:^|[\s,，]|客戶|人|家|誰)\s*([^\s,，。、哪]{2,8}?)\s*(?:跟|和|與|、)\s*([^\s,，。、]{2,8}?)\s*(?:這?兩[種個樣款]|兩者)?都(?:有)?(?:[跟向]我們)?(?:買|訂)過(?:的)?/.exec(question)
  if (both) {
    const start = both.index + both[0].indexOf(both[1]!)
    const head = question.slice(0, start), tail = question.slice(both.index + both[0].length)
    const shape = await skeleton(both[0].endsWith('的') || tables.some((x) => tail.trim().startsWith(x.name)) ? `${head}${bare}的${tail}` : `${head}${bare}${tail}`)
    const [a, b] = shape ? [await only(shape.source, both[1]!), await only(shape.source, both[2]!)] : []
    if (shape && a?.length === 1 && b?.length === 1) return { ...shape.found, filters: [...[a, b].map((where) => ({ field: shape.source.name, from: shape.from, op: 'isTrue' as const, where: [...where, ...scope.filters] })), ...shape.rest] }
  }

  // 「有報價中的單，但沒有任何已下單訂單的客戶」「已經有出貨過的客戶」
  const held = new RegExp(`(?:手上)?(?:目前|現在)?有([^,，。有沒]{2,5}?)(?:的)?(?:訂單|單子?)[,，\\s]*(?:但是?|可是|卻|而)?(?:目前|現在)?(?:都)?(?:還)?沒有(?:任何)?([^,，。有沒]{2,5}?)(?:的)?(?:訂單|單子?)`).exec(question)
  const sent = held ? null : /(?:已經|曾經?)?有([^\s,，。有沒]{2,4})過的(?=[^\s,，。]{2,4}$)/.exec(question)
  if (held || sent) {
    const said = (held ?? sent)!
    const shape = await skeleton(question.replace(said[0], `${bare}${sent ? '的' : ''}`))
    const [a, b] = shape ? [await only(shape.source, said[1]!), held ? await only(shape.source, held[2]!) : []] : []
    if (shape && a?.length === 1 && a[0]!.op === 'is' && b && (!held || (b.length === 1 && b[0]!.op === 'is'))) {
      const one = (op: 'isTrue' | 'isFalse', where: AskFilter[]) => ({ field: shape.source.name, from: shape.from, op, where })
      return { ...shape.found, filters: [one('isTrue', a), ...(held ? [one('isFalse', b)] : []), ...shape.rest] }
    }
  }

  const verb = '(?:下過?單|開過?單|下過?訂單|訂過?|買過?|拿過?|採購過?|成交過?|交易過?|出過(?:貨)?|訂單|單)'
  const not = new RegExp(`(${PERIOD})?\\s*(?:都|完全|一直|到現在|到今天|也|就|卻|從來|從|根本)*(?:還)?(?<!有)(?:沒有?|未)(?:再|任何|有|人|跟我們|跟我|向我們)*(?:${verb}(?:過)?([^,，。的\\s?？嗎]{0,12}))?`, 'g')
  const asked = question
  question = question.replace(/^(?:我們)?有沒有(客戶|型號|產品|機型)是?/, '$1').replace(/(?<=[^,，。]{2})一[張筆次](?:訂單|單子?)?(?:紀錄)?(?:都|也)沒有?(?:下|買|開)?過?(?:的)?/, '沒下單的')
  let missing = [...question.matchAll(not)].filter((m) => m[1] || m[2] || (scope.filters.length && new RegExp(verb).test(m[0])) || (question !== asked && m[0].includes('下單')))
  // 「手上沒有半張已下單的單」
  if (!missing.length) missing = [...question.matchAll(new RegExp(`(${PERIOD})?\\s*(?:都|完全|目前|現在|手上)*(?:還)?(?<!有)沒有?(?:任何|半張|一張|新的?|有|再)+([^,，。]{0,12}?)(?:的)?(?:訂單|單子?)`, 'g'))].filter((m) => m[1] || m[2] || scope.filters.length)
  if (missing.length !== 1 || /哪[些幾]?張/.test(question)) return null
  const [no] = missing
  const has = new RegExp(`(${PERIOD})?\\s*(?:都|曾經?)?有?(?:跟我們|跟我|向我們)?(?:${verb.replace('|訂單|單', '')}(?:過)?)([^,，。的\\s?？]{0,12}?)(?=的|[,，、\\s]|但|可是|卻|而|$)`, 'g')
  const before = question.slice(0, no!.index)
  const positive = [...before.matchAll(has)].filter((m) => (m[1] || m[2]) && !/[沒未]有?$/.test(before.slice(0, m.index)))
  // 只說「沒下過單」時原本的規則就會。
  const plain = !no![1] && !no![2] && !positive.length && !scope.filters.length && question === asked
  if (plain || positive.length > 1 || (!new RegExp(`${verb}|單`).test(no![0]) && !positive.length)) return null
  const front = positive[0] ? before.replace(positive[0][0], ' ').replace(/(?:但是?|可是|卻|而且?|不過)?\s*$/, '') : before
  const tail = question.slice(no!.index + no![0].length)
  const left = `${front.replace(/[\s,，、]+$/, '')}${bare}${tail}`
  const shape = await skeleton(left)
  if (!shape) return null
  const phrase = (period = '', what = '') => `${backFrom(period.trim())}${period && what ? ' ' : ''}${what.trim()}`
  const [none, some] = [await only(shape.source, phrase(no![1], no![2])), positive[0] ? await only(shape.source, phrase(positive[0][1], positive[0][2])) : []]
  if (!none || !some) return null
  const counts = (where: AskFilter[]) => [...where, ...scope.filters.filter((f) => !where.some((w) => w.field === f.field && w.link === undefined))]
  const linked = (op: 'isTrue' | 'isFalse', where: AskFilter[]) => { const all = counts(where); return { field: shape.source.name, from: shape.from, op, ...(all.length && { where: all }) } }
  return { ...shape.found, filters: [...(positive[0] ? [linked('isTrue', some)] : []), linked('isFalse', none), ...shape.rest] }
}

// 「花、用掉」說的是實際支出，不是預算；「使用、借用」的用不是花錢，「花蓮」是地名。
const SPENDS = String.raw`(?:花費|開銷|燒(?:掉|了)+|花(?!蓮|紋|色|瓶|樣|時間)(?:掉|了|費)*|(?<![使借適有沒好耐信常不費作採公共])用(?:掉了?|了|(?=最[多少]|多少)))(?:的)?(?:錢)?(?:得)?`
const SPENT = new RegExp(`(?:預算\\s*|錢\\s*)?(?:已經|總共|一共|平均|大概|各)*\\s*(${SPENDS})(?:的)?(?:錢|預算)?\\s*(最[多少高低大小兇]|多少|超過|大於|多於|不到|少於|低於)(?:(?:的)?(?:錢|元|塊|預算))?`)
const spentField = (table: Table) => {
  const numbers = plainNumbers(table), real = numbers.filter((f) => /實際|實支|支出|花費|開銷/.test(f.name) && !/預算|預估|預計/.test(f.name))
  if (real.length) return real.length === 1 ? real[0] : undefined
  // 「費用」表的金額、維修紀錄的費用，記的就是花了多少。
  const money = numbers.filter((f) => /金額|費用|總價|總額/.test(f.name))
  return money.length === 1 && !numbers.some((f) => /預算|單價|售價/.test(f.name)) && (/費用|支出|開銷|花費|報銷|報帳|請款/.test(table.name) || /費用$/.test(nameParts(money[0]!.name).base)) ? money[0] : undefined
}

/** 「哪個部門花最多錢」「平均每個部門花多少」：換成表格上記支出的那個欄位再讀。 */
async function readSpent(db: Db, cat: Catalog, tables: Table[], question: string, clock?: Clock): Promise<Understanding | null> {
  const said = SPENT.exec(question)
  if (!said) return null
  for (const table of tables) {
    const real = spentField(table)
    if (!real || question.includes(real.name)) continue
    const how = said[2]!.replace(/[高大兇]/, '多').replace(/[低小]$/, '少'), before = /(?:總共|一共|平均)/.exec(said[0])?.[0] ?? ''
    // 「花最多錢的部門」：同一組有好幾筆，先加起來再比，所以換成「哪個部門…最多」。
    // 「費用裡哪個部門」：說的是在哪張表找。
    const inside = new RegExp(`${escape(table.name)}(?:這張)?表?(?:格)?(?:裡面?|當中|之中|中)`), asked = question.replace(inside, '')
    const spoken = asked.replace(said[0], `${before}${real.name}${how}`)
    // 「總務花了多少」：沒有說怎麼算，就是總共。
    for (const text of how === '多少' && !before && !/每|各/.test(question) ? [asked.replace(said[0], `${real.name}總共多少`), spoken] : [spoken]) {
      const found = await readQuestion(db, cat, [table], text, clock)
      if (found.table !== table.name || found.unsure.length || found.aside?.length || found.which || !JSON.stringify([found.calc, found.sorts, found.filters]).includes(JSON.stringify(real.name))) continue
      // 「花超過 2000 的部門」：比的是每個部門加起來，不是單獨一筆。
      const limit = found.filters.find((f) => f.field === real.name && !f.link && f.value && !f.than && ['gt', 'gte', 'lt', 'lte'].includes(f.op))
      const by = table.fields.find((f) => (f.kind === 'select' || f.kind === 'link') && !f.lookup && f.name !== table.labelField && new RegExp(`(?:的|哪[些幾一]?個?|有)\\s*${escape(f.name)}`).test(question))
      if (limit && by && !found.calc && found.take === null) return { ...found, sorts: [], filters: found.filters.filter((f) => f !== limit), calc: { op: 'sum', field: real.name, by: { field: by.name }, having: { op: limit.op as 'gt', value: limit.value! } } }
      return found
    }
  }
  // 「哪個客戶花最多錢」：沒有記支出的表格時，客戶花的就是訂單金額。
  if (/^最/.test(said[2]!) && /客戶|店家|買家|客人/.test(question)) {
    const found = await readQuestion(db, cat, tables, question.replace(said[0], `訂單金額加起來${said[2]!.replace(/[高大]/, '多').replace(/[低小]$/, '少')}`), clock)
    if (!found.unsure.length && !found.aside?.length && found.calc?.op === 'sum' && found.calc.by) return found
  }
  return null
}

const RATE = /(?:的)?預算(?:的)?(?:使用|執行|消化|動支)率|(?:已經)?(?:用|花)(?:掉|了)*(?:預算)?(?:的)?(?:幾|多少)(?:趴|成|%|百分比)|(?:預算)?(?:已經)?(?:用|花)(?:掉|了)*(?:預算)?(?:的)?百分之(?:幾|多少)/

/** 「總務的預算用了幾趴」「哪個部門的預算使用率最低」：實際支出除以預算。 */
async function readRate(db: Db, cat: Catalog, tables: Table[], question: string, clock?: Clock): Promise<Understanding | null> {
  const said = RATE.exec(question)
  if (!said) return null
  for (const table of tables) {
    const real = spentField(table), plan = plainNumbers(table).filter((f) => /預算/.test(f.name))
    if (!real || plan.length !== 1) continue
    const rest = question.replace(said[0], '花').replace(/預算/g, ''), most = /最/.test(rest)
    const text = most ? rest.replace(/花(?:的)?最(高|低|多|少)/, (_, w: string) => `花最${/高|多/.test(w) ? '多' : '少'}`) : rest.replace(/花(?:各)?(?:自)?(?:是|有|為)?(?:多少|幾)?/, '花多少')
    const found = await readQuestion(db, cat, [table], text, clock)
    if (found.unsure.length || found.which || found.aside?.length || found.versus || found.calc?.op !== 'sum' || found.calc.field !== real.name || found.calc.minus !== undefined || found.calc.having) continue
    return { ...found, calc: { ...found.calc, per: plan[0]!.name, unit: '%' } }
  }
  return null
}

/** 「總務平均一個月花多少」：全部加起來除以有資料的月數，不是每一筆的平均。 */
async function readPace(db: Db, cat: Catalog, tables: Table[], question: string, clock?: Clock): Promise<Understanding | null> {
  const said = /平均(?:下來)?(?:一|每一?)個?(月|季|年|週|星期|禮拜)(?:大概|大約|會|都|要|各)*|(?:一|每一?)個?(月|季|年|週|星期|禮拜)平均(?:大概|大約|會|都|要|各)*/.exec(question)
  if (!said) return null
  const every = ({ 月: 'month', 季: 'quarter', 年: 'year' } as const)[(said[1] ?? said[2]) as '月'] ?? 'week'
  const rest = question.replace(said[0], '')
  // 「K100 平均每個月賣幾台」：只說型號時會列出產品那一筆，這裡要看訂單。
  const texts = [...(/賣(?:了|出)?(?:多少|幾)/.test(rest) && /[a-z]+-?\d/i.test(rest) ? [rest.replace(/賣(?:了|出)?(?=多少|幾)/, '賣了')] : []), /每|各|花|用/.test(rest) ? rest : question.replace(said[0], '總共')]
  let good: { found: Understanding; table: Table; calc: NonNullable<Understanding['calc']> } | null = null
  for (const text of texts) {
    const found = await readQuestion(db, cat, tables, text, clock), table = tables.find((x) => x.name === found.table), { calc } = found
    if (!table || found.unsure.length || found.which || found.aside?.length || found.versus || !calc || !['sum', 'count'].includes(calc.op)) continue
    if (Object.keys(calc).some((k) => !['op', 'field', 'by', 'top', 'having'].includes(k)) || calc.by?.every) continue
    good = { found, table, calc }
    break
  }
  if (!good) return null
  const { found, table, calc } = good
  const dates = table.fields.filter((f) => (f.kind === 'date' || f.kind === 'datetime') && !f.lookup)
  const on = dates.length === 1 ? dates : dates.filter((f) => found.filters.some((x) => x.field === f.name && !x.link))
  const ordered = on.length ? on : dates.filter((f) => /下單|訂購|成交|借出|建立/.test(f.name))
  return ordered.length === 1 ? { ...found, calc: { ...calc, each: { field: ordered[0]!.name, every } } } : null
}

const BEST = /(?:賣|銷售|銷|(?<=(?:客戶|店家|買家|客人|哪一?家|誰)[^,，。]{0,3})(?:買|訂))(?:得|的|出去?的?數量|出去?的?台數)?(?:是)?最(好|多|差|少|爛|不好)(?:的)?(錢|台|件|個(?=的|是|$))?|最(不)?(?:熱賣|熱銷|暢銷|好賣)/

/** 「賣最好的產品」「哪個月賣最好」：把訂單依產品或月份加起來再排，不是比售價或庫存。 */
async function readSold(db: Db, cat: Catalog, tables: Table[], question: string, clock?: Clock): Promise<Understanding | null> {
  const said = BEST.exec(question)
  if (!said) return null
  const sales = tables.filter((x) => /單|訂|銷|交易/.test(x.name) && plainNumbers(x).some((f) => /數量|台數|件數/.test(f.name)))
  if (sales.length !== 1) return null
  const table = sales[0]!, numbers = plainNumbers(table), amount = numbers.filter((f) => /數量|台數|件數/.test(f.name)), money = numbers.filter((f) => /金額|總價|總額|營收/.test(f.name))
  const goods = table.fields.find((f) => f.kind === 'link' && !f.lookup && /產品|商品|型號|品項|料號/.test(`${f.name}${f.linkTable}`))
  const group = /(?:哪|每)?(?:[一幾]?個|[一幾]?款|[一幾]?種)?\s*(月份?|季|類別?|產品|商品|型號|機型|機種|款式|品項|東西|客戶|店家|買家|客人|誰|哪一?家)/.exec(question.replace(/(?:這個?|上個?|下個?|本|\d+\s*個?|[一二三四五六七八九十]+\s*個?)月|(?:這一?|上一?|本|第?[一二三四])季/g, ' '))?.[1]
  const thing = !group || /產品|商品|型號|機型|機種|款式|品項|東西/.test(group)
  const buyer = /客戶|店家|買家|客人|誰|家/.test(group ?? '') ? table.fields.find((f) => f.kind === 'link' && !f.lookup && /客戶|客人|買家/.test(`${f.name}${f.linkTable}`))?.name : undefined
  if (/客戶|店家|買家|客人|誰|家/.test(group ?? '') && !buyer) return null
  const by = thing ? goods?.name : buyer ?? (/月/.test(group) ? '月' : /季/.test(group!) ? '季' : '類別')
  const field = (thing || buyer || /類/.test(group ?? '')) && said[2] !== '錢' ? amount : money
  if (!by || field.length !== 1) return null
  // 一次都沒賣過的才是賣最差的，只加訂單看不到它們，所以不猜。
  const worst = /[差少爛不]/.test(said[1] ?? said[3] ?? '')
  if (worst && !/^[月季]$/.test(by)) return null
  const n = /前\s*(\d+|[一二兩三四五六七八九十])\s*(?:名|個|款|種|台|大)?|(?:最[^,，。]{1,5}|哪)(?:的)?\s*(\d+|[二兩三四五六七八九十])\s*(?:個|款|種)(?!月)/.exec(question)
  const count = n ? parseNumber(n[1] ?? n[2]!) ?? ('一二三四五六七八九十'.indexOf((n[1] ?? n[2]!).replace('兩', '二')) + 1) : 1
  let rest = question.replace(said[0], ' ')
  if (n) rest = rest.replace(new RegExp(`前?\\s*${n[1] ?? n[2]}\\s*(?:名|個|款|種|台|大)?`), ' ')
  if (group) rest = rest.replace(new RegExp(`(?:哪|每)?(?:[一幾]?個|[一幾]?款|[一幾]?種)?\\s*${group}(?!\\d)`), ' ')
  rest = rest.replace(/(?:是)?(?:哪[一些幾]?[個款種台支]?|什麼)|(?:有哪些|有什麼)|我們(?:公司)?|(?:的|是|有)\s*(?=[\s?？]|$)|[?？]/g, ' ').replace(/\s+/g, ' ').trim()
  const found = await readQuestion(db, cat, tables, `${rest}${rest ? ' ' : ''}每${by === '類別' ? '類產品' : `個${by}`}的訂單${field[0]!.name}加起來多少`, clock)
  if (found.table !== table.name || found.unsure.length || found.aside?.length || found.which || found.versus || found.calc?.op !== 'sum' || found.calc.field !== field[0]!.name || !found.calc.by || found.calc.times) return null
  return { ...found, sorts: [], take: null, calc: { ...found.calc, top: { desc: !worst, n: count } } }
}

/** 沒看懂時換成表格上的說法：銷售額是訂單的金額、總務部是總務、爆預算是超支。換了也沒有不同就不必再讀。 */
function restate(question: string, tables: Table[]) {
  let text = question
  for (const table of tables) for (const f of table.fields) if (/部門|單位/.test(f.name)) for (const o of f.options ?? []) if (!/[部處課]$/.test(o) && !f.options!.includes(`${o}部`)) text = text.replace(new RegExp(`${escape(o)}部門?`, 'g'), o)
  if (tables.some((x) => x.fields.some((f) => /預算/.test(f.name)))) text = text
    .replace(/爆(?:了|掉)?(?:的)?預算|預算(?:爆|破)(?:掉|了|表)*|透支|破預算/, '超出預算')
    .replace(/(?:公司)?(?:整體|全部|整個)(?:的)?預算/, '總共預算')
    .replace(/預算(?:還|還有)?剩(?:下)?多少(?:錢)?沒(?:有)?(?:用|花)(?:掉|完)?|預算還有多少(?:錢)?沒(?:有)?(?:用|花)(?:掉|完)?/, '還有多少預算')
    .replace(/(?:分到|編到|拿到|編列|編)(?:的|了)?(?=預算|多少|最)/, '').replace(/總預算(?:有|是)?多少/, '預算總共多少').replace(/(總共)(多少)(?:的)?預算/, '預算$1$2')
  text = text.replace(SPENT_ASKED, '花最多錢')
  if (tables.some((x) => x.fields.some((f) => f.kind === 'date' && /生日|出生/.test(f.name)))) text = text.replace(/的?壽星/, '生日的人')
  const sales = tables.filter((x) => /單|訂|銷|交易/.test(x.name) && plainNumbers(x).some((f) => /金額|總價/.test(f.name)))
  if (sales.length === 1 && !/破|超過|不到|以[上下]|至少/.test(question)) {
    const money = plainNumbers(sales[0]!).find((f) => /金額|總價/.test(f.name))!.name
    text = text.replace(/(?:幫我們|替我們)?(?:賺進|賺了|帶來)(?=最[多少](?:的)?(?:營業額|業績|營收))/, '')
      .replace(/^(.*?)最(多|少)(?:的)?(?:營業額|業績|營收)/, `$1訂單${money}加起來最$2`)
      .replace(/(?:銷售|消費)(?:金額|額)(?:比較|較)(多|高|少|低)/, (_, w: string) => `訂單${money}加起來最${/多|高/.test(w) ? '多' : '少'}`)
      .replace(/^([^,，。]*?)(比[^,，。]+?)(多|少)(?:賣|買)(?:了)?多少(?:錢|元)?/, `$1的訂單${money}$2$3多少`)
      .replace(/平均|分別|各/.test(question) ? /(?!)/ : /(?:總共|一共)賣(?:了|出)*(?=多少(?:錢|元))|賣(?:了|出)+(?=多少(?:錢|元))/, `訂單${money}總共`).replace(/(?:銷售|消費|營業)(?:金額|額)|業績|營收/, `訂單${money}`)
      .replace(new RegExp(`(訂單${escape(money)})(?:是|有)?多少(?!錢|元)`), '$1總共多少').replace(/各(?:自)?(?:是|有)多少/, '各多少')
  }
  // 「總務比資訊多花了多少」「總務超支多少」
  const real = tables.map(spentField).find((f) => f)
  if (real) text = text.replace(/^([^,，。]*?)(比[^,，。]+?)(多|少)(?:花|用)(?:掉|了)*多少(?:錢|元)?/, `$1的${real.name}$2$3多少`)
    .replace(/超支最(?:嚴重|兇|多|大)的(?:是)?哪(?:一)?個(部門|單位)/, '哪個$1超支最多').replace(new RegExp(`(?:${SPENDS})前\\s*([\\d一二兩三四五六七八九十]+)\\s*[名個](?:的)?(部門|單位)(?:是哪.*)?$`), `${real.name}最多的前$1個$2`)
  return text.replace(/(哪(?:一)?家)(?:客戶)?買走的?/, '$1客戶買的').replace(/(?:完全|都|從來|根本)*沒(?:有)?(?:賣(?:出去|過|掉|出)過?)/, '沒人買過').replace(/^(?:是)?哪(?:一|些|幾)?(?:款|個|種)?(?:產品|型號)?沒人買過/, '沒人買過的產品').replace(/各(產品|型號|商品)(?:的)?庫存(?:還)?(?:剩|有)(?:下)?(?:多少|幾)[台個件]?/, '每個$1庫存多少')
}
/** 「最會花錢的部門」 */
const SPENT_ASKED = /最(?:會|能|敢)花錢?/

export async function readQuestion(db: Db, cat: Catalog, tables: Table[], question: string, clock?: Clock): Promise<Understanding> {
  // 還沒有表格時沒有東西可以查。
  if (!tables.length) return { ...emptyPlan(), table: null, unsure: [], aside: [] }
  const found = await readVerbs(db, cat, tables, question, clock)
  if (found.table && !found.unsure.length && !found.which) return found
  const pace = await readPace(db, cat, tables, question, clock)
  if (pace) return pace
  const text = restate(question, tables)
  if (text === question) return found
  const again = await readVerbs(db, cat, tables, text, clock)
  return again.table && !again.unsure.length && !again.which && !again.aside?.length ? again : found
}

/** 「應該要出貨卻還停在已下單」「早該出貨了還沒出」：說的是預計出貨日已經過了。 */
const DUE = /(?:照理說?|按理說?|應該|本來|原本|早)*(?:已經|就)*(?:該|要)(?:要|是)?(?:出貨?|交貨?|寄出?)(?:給[^,，。\s]{1,6})?(?:的|了)?[,，\s]*(?=(?:結果|可是|但是?|卻|還沒|還是|還停|還在|仍|都還|都沒|到現在))/
async function readVerbs(db: Db, cat: Catalog, tables: Table[], question: string, clock?: Clock): Promise<Understanding> {
  const due = DUE.exec(question)
  if (due && /照理|按理|應該|本來|原本|早|該/.test(due[0]) && !/最晚|最早/.test(question)) {
    const before = question.slice(0, due.index), dated = new RegExp(`(?:${PERIOD}|今天|昨天|前天|明天|下個?(?:星期|禮拜|週|月)|\\d+\\s*[號日])(?:就|以前|之前|前)?\\s*$`).test(before)
    const table = tables.find((x) => x.fields.some((f) => f.kind === 'date' && PLANNED.test(f.name) && /出貨|交貨/.test(f.name)))
    const planned = table?.fields.find((f) => f.kind === 'date' && PLANNED.test(f.name) && /出貨|交貨/.test(f.name))
    if (planned && !dated) {
      const found = await readVerbs(db, cat, tables, `${before}${planned.name}已經過了${question.slice(due.index + due[0].length)}`, clock)
      if (found.unsure.length || found.filters.some((f) => f.field === planned.name)) return found
    }
  }
  // 「平均每個月賣幾台」：動詞接在每個月後面，問的是一個月的量，不是每個月裡一張單平均多少。
  const pace = /平均(?:下來)?(?:一|每一?)個?(?:月|季|年|週|星期|禮拜)(?:大概|大約|會|都|要|各)*(?:賣|花|用|接|出|訂|下|買|開)/.test(question) ? await readPace(db, cat, tables, question, clock) : null
  if (pace) return pace
  const found = await readRate(db, cat, tables, question, clock) ?? await readSpent(db, cat, tables, question, clock) ?? await readSold(db, cat, tables, question, clock) ?? await readAsked(db, cat, tables, question, clock)
  const table = tables.find((x) => x.name === found.table)
  if (!table || found.unsure.length) return found
  const uses = (name: string) => JSON.stringify([found.calc, found.sorts, found.filters]).includes(JSON.stringify(name))
  // 問句裡的動詞決定要看哪個數字；答案沒有用到那個數字時一定要說出來，不能拿預算或售價代替。
  const spent = SPENT.exec(question), real = spentField(table)
  if (spent && real && !uses(real.name)) return { ...found, unsure: [spent[0].trim()] }
  const best = BEST.exec(question)
  if (best && !(found.calc?.by && ['sum', 'count'].includes(found.calc.op) && !table.fields.some((f) => /庫存|售價/.test(f.name) && uses(f.name)) && (found.calc.op === 'sum' || table.labelField !== found.calc.by.field))) return { ...found, unsure: [best[0]] }
  const sold = /賣(?:了|掉了?|出去?了?)(?:多少|幾)/.exec(question)
  if (sold && !found.calc && !found.versus) {
    // 「K100 賣了多少」：查到的是產品那一筆，賣了多少要看訂單。
    const again = await readAsked(db, cat, tables, question.replace(sold[0], '的訂單數量加起來多少'), clock)
    return again.calc?.op === 'sum' && !again.unsure.length && !again.aside?.length ? again : { ...found, unsure: [sold[0]] }
  }
  return found
}

async function readAsked(db: Db, cat: Catalog, tables: Table[], question: string, clock?: Clock): Promise<Understanding> {
  // 算到幾位、寫得多精確只是格式。
  question = question.replace(/[兩三四五六]大類(?=產品|商品|的|平均)/, '每類').replace(/(?:整間|整個|全)公司(?=現在|目前|的?庫存)/, '').replace(/[,，、]?\s*(?:百分比)?(?:四捨五入|取|保留|算)*(?:到)?(?:小數(?:點)?(?:後)?\s*[一二兩三\d]\s*位|精確到元|要精確到元)/g, '').replace(/今年度/g, '今年')
  // 「2 萬 5」「3 台斤」先換成一般的寫法。
  question = question.replace(/(\d+)\s*([萬千])\s*(\d)(?!\s*[\d萬千百.])/g, '$1.$3$2')
  question = question
    // 「14 吋以下，含 14 吋」「一樣多的都列」「用下單日看」「什麼狀態都算」：原本就是這樣算的。
    .replace(/((\d+)\s*(\S{1,2}?)以[上下內][^,，(（]*)[,，(（]\s*(?:有?包?含|包括)\s*\2\s*\3(?:的|也算|也可以)?[)）]?/, '$1')
    .replace(/[,，]\s*(?:一樣|同樣)[多少高低重輕大小貴便宜]+的(?:都|也|一起)(?:要)?列(?:出來)?/, '').replace(/[,，]\s*(?:都)?(?:用|以|照|看)下單日期?(?:來)?(?:看|算|為準)?(?=[,，。?？]|$)/, '')
    .replace(/[,，]\s*(?:不管|不論|任何)[^,，]{0,6}狀態[^,，]*(?:都算|都可以|都要)[^,，]{0,4}/, '')
    .replace(/(\d+)\s*月[\s、,，]*(\d+)\s*月[\s、,，和跟]*(\d+)\s*月(?=\s*(?:每個?月|各))/, (w, a: string, b: string, c: string) => (Number(b) === Number(a) + 1 && Number(c) === Number(b) + 1 ? `${a}月到${c}月` : w))
    .replace(/[,，\s]+(?:已)?取消的(?:單子?)?也(?:都)?(?:要|算|可以|一起)(?:看|列|算)?(?:出來|進去)?$/, '')
    .replace(/([下買訂])過(單)?的次數/, '$1$2的次數')
    .replace(/[,，]\s*剛好[^,，]*(?:也|都)(?:算|可以|要)(?:進去)?\s*$/, '').replace(/[,，]\s*其[他它]狀態都算(?:有下單)?\s*$/, '').replace(/只有(?=[^,，]*取消[^,，]*不算)/, '')
    // 「報價和取消的也算有下過」：每一種狀態都算，等於沒有條件。
    .replace(/(從來|完全|都)(.*沒.*)[,，(（]\s*[^,，(（]*(?:報價|取消)[^,，(（]*(?:也|都)算(?:是)?有?(?:下過?|買過?|訂過?)?(?:單)?[)）]?\s*$/, '$1$2')
    .replace(/[(（]含[)）](?=以[上下])/, '').replace(/最([貴重大高])的比最([便輕小低])(宜?)的\1(?=多少|幾)/, '最$1的跟最$2$3的差').replace(/(庫存|存貨|數量)(?:已經)?歸零/, '$1是 0')
    .replace(/(上個?月|這個?月|上週|這週|上個?禮拜|今年|去年)盤過/, '$1盤點過').replace(/沒盤(?=了|過|$)/, '沒盤點').replace(/(?:總共)?入帳(?:了)?(?=多少)/, '總共金額').replace(/全部照(牌價|定價|售價)賣(?:掉|完)(?:的話)?(?:可以|能|會)?(?:收|賣|有)?多少錢/, '乘$1總共多少')
    .replace(/跨到明年才(?:要)?出貨的?/, '預計明年出貨的')
    .replace(/^(?:會議|開會|簡報|活動)要用(?=\S)/, '')
  // 「1 公斤算 2.2 磅」只是在說怎麼換算。
  const asWritten = question
  const ratio = String.raw`(?:公斤|公克|kg|g|磅|台斤|公噸|公分|cm|公釐|mm|公尺|英?吋)`
  question = question.replace(new RegExp(`[,，、?？\\s]*[(（]?(?:用|以)?\\s*(?:一|1)\\s*(${ratio})\\s*(?:算|用|以|是|等於|約|=|＝)*\\s*[\\d.]+\\s*(?!\\1)(${ratio})(?:來?算)?(?:就好)?[)）]?(?=[\\s,，。、)）?？]|$)`, 'gi'), '').replace(/[,，(（\s]+(?:一|1)\s*吋\s*(?:用|以|算|是)?\s*2\.54\s*(?:來)?算?[)）]?/, '')
  question = question.replace(/(\d+(?:\.\d+)?)\s*台斤/g, (_, n: string) => `${Number((Number(n) * 0.6).toFixed(4))} 公斤`)
  const given = new RegExp(`(?:一|1)\\s*(${ratio})\\s*(?:算|用|以|是|等於|約|=|＝)*\\s*([\\d.]+)\\s*(?!\\1)(${ratio})`, 'i').exec(asWritten)
  const changed = await readUnit(db, cat, tables, question, clock)
  // 自己說了怎麼換算就照他的，不用標準的。
  if (changed && given) {
    const { field, unit, ...calc } = changed.calc!, rate = Number(given[2]), own = nameParts(field!).unit?.toLowerCase()
    const same = (a: string, b?: string) => !!b && UNITS[a.toLowerCase()]?.join() === UNITS[b.toLowerCase()]?.join()
    const copies = !(rate > 0) ? 0 : same(given[1]!, own) && same(given[3]!, unit) ? rate : same(given[3]!, own) && same(given[1]!, unit) ? Number((1 / rate).toPrecision(8)) : 0
    return copies && calc.op === 'sum' ? { ...changed, calc: { ...calc, field: field!, copies } } : changed
  }
  if (changed) return changed
  // 「哪一類的平均售價最高」：先算每一類的平均，再挑最高的。
  const mean = /^哪一?(?:類(?:的)?(?:產品|商品)?|[個種]([^\s,，的平]{2,6}))的?(平均[^\s,，最]{2,8})最([高多大重貴低少小輕])/.exec(question)
  if (mean) {
    const each = await readQuestion(db, cat, tables, `每個${mean[1] ?? '類別'}的${mean[2]}`, clock)
    if (each.calc?.by && each.calc.op === 'avg' && !each.unsure.length && !each.which) return { ...each, calc: { ...each.calc, top: { desc: !/[低少小輕]/.test(mean[3]!), n: 1 } } }
  }
  // 「這個月比上個月多多少？只算已下單和已出貨的」：比的是前面那兩段時間，不是這兩種狀態。
  const states = /比.+[,，?？\s]+只[算看]([^,，。?？\s]{2,6}?)(?:和|跟|與|、|或)([^,，。?？\s]{2,6}?)(?:的)?(?:訂單|單子?)?\s*[?？]?$/.exec(question)
  if (states) {
    const two = [states[1]!, states[2]!], rest = question.replace(/[,，?？\s]+只[算看][^,，。?？]*[?？]?$/, '')
    const found = await readQuestion(db, cat, tables, rest, clock), table = tables.find((x) => x.name === found.table)
    const f = table?.fields.find((x) => x.kind === 'select' && two.every((v) => x.options?.includes(v)))
    if (f && found.versus && !found.unsure.length && !found.filters.some((x) => x.field === f.name)) return { ...found, filters: [...found.filters, { field: f.name, op: 'oneOf', value: two.join('、') }] }
  }
  const pair = await readPair(db, cat, tables, question, clock) ?? await readLinked(db, cat, tables, question, clock)
  if (pair) return pair
  const found = tidy(await readSentence(db, cat, tables, question, clock), tables, question)
  // 「我明天下午有什麼會議」：表格裡只有借設備的用途，不是行程。
  if (/有(?:什麼|哪些|幾個|沒有)?會議/.test(question) && !/借|設備/.test(question) && found.filters.some((f) => f.op === 'contains' && f.value?.includes('會議')) && !found.unsure.length) return { ...found, unsure: ['會議'] }
  // 問的是幾公克，查的卻不是重量：前面那段被當成閒聊時不能不說。
  const measure = /(?:換成|幾|多少)\s*(公克|公噸|磅|台斤|公分|公釐)/.exec(question)?.[0]
  if (measure && !found.unsure.length && found.aside?.some((a) => a.includes(measure))) return { ...found, unsure: [measure] }
  // 問的是「…的買家」，查到的卻是和買家無關的表格：不能當成答案。
  const asked = tables.find((x) => new RegExp(`的\\s*${escape(x.name)}(?:有哪些|有誰|是誰|是哪[些幾]?[個家]?)?\\s*[?？]?$|^哪[些幾一]?[個家]?${escape(x.name)}`).test(question))
  const got = tables.find((x) => x.name === found.table)
  if (asked && got && asked !== got && !found.unsure.length && !got.fields.some((f) => f.linkTable === asked.name)) return { ...found, unsure: [asked.name] }
  // 預算減實際沒有算到時，也不能拿預算本身當答案。
  if (/剩(?:下|餘)?(?:多少|最[多少])|剩(?:下|餘)?[^,，。]{0,4}預算|預算(?:還|還有)?剩|還有多少預算/.test(question) && tables.find((x) => x.name === found.table)?.fields.some((f) => /預算/.test(f.name)) && found.calc?.minus === undefined && !found.unsure.length) return { ...found, unsure: ['剩'] }
  // 「從借出日到預計歸還日來看，哪一筆借最久」：目前不會比兩個日期差幾天。
  // 「預算 100 萬最多可以買幾台」「5 台 A 加 2 台 B 要多少」：目前不會這樣算，不能拿別的數字當答案。
  const budget = /(?:最多|預算[^,，。]{1,8}?)(?:可以|能|夠)?買(?:得起)?幾|[\d一二兩三四五六七八九十]+\s*[台個]\s*[a-z]{2,}-?\d+[^,，。]*?[加和跟]\s*[\d一二兩三四五六七八九十]+\s*[台個]/i.exec(question)
  if (budget && !found.unsure.length) return { ...found, unsure: [budget[0]] }
  // 「五款印表機各被訂了幾台」：沒有分開算時要說出來。
  if (found.calc && !found.calc.by && !found.versus && /各(?:自|別)?(?:被|有|是|賣|訂|借|出|多少|幾)/.test(question) && !found.unsure.length) return { ...found, unsure: ['各'] }
  // 「隔最久的一張是幾天」「還沒到期就先還」「價格落在 A 跟 B 中間」「想換更大的」：不會查的要說出來。
  const cannot = [/(?:最近)?(?:打)?電話[^,，的]{0,4}沒人?接/, /隔(?:了)?(?:最|多)[^,，。]{1,4}/, /還沒到[^,，。]{2,8}日?就[^,，。]{1,6}/, /還沒到[^,，。]{0,6}日子?/, /價差[^,，。]{0,8}/, /落在[^,，。]{2,30}(?:中間|之間)/, /更(?:大|小|輕|重|便宜|貴|高|低)[^,，。]{0,2}/].map((x) => x.exec(question)?.[0])
  const compared = found.filters.some((f) => f.op === 'gt' || f.op === 'lt' || f.op === 'gte' || f.op === 'lte')
  const missed = cannot.find((x) => x) ?? (!found.calc?.to ? /交期/.exec(question)?.[0] : undefined)
  // 「大戶、B 級、散戶三種客戶各多少」：分的是那三種，不是每一家。
  const kinds = found.calc?.by && !found.calc.by.link && /[兩二三四五]種/.test(question) ? found.filters.find((f) => f.op === 'oneOf' && f.link === found.calc!.by!.field) : undefined
  if (kinds) return { ...found, calc: { ...found.calc!, by: { field: kinds.field, link: kinds.link! } } }
  if (missed && (!compared || /價差/.test(missed)) && (!found.calc || missed === '交期') && (!found.versus || missed === '交期') && !found.unsure.length) return { ...found, unsure: [missed] }
  // 「最晚的一張預計哪天出」：排的是預計的那個日期。
  const wanted = /最[晚早][^,，。]{0,6}(預[計定])/.exec(question)
  if (wanted && found.sorts.length === 1) {
    const dates = tables.find((x) => x.name === found.table)?.fields.filter((f) => f.kind === 'date') ?? []
    const planned = dates.filter((f) => PLANNED.test(f.name))
    if (planned.length === 1 && dates.some((f) => f.name === found.sorts[0]!.field)) return { ...found, sorts: [{ ...found.sorts[0]!, field: planned[0]!.name }] }
  }
  const span = /從[^,，。]{1,6}日到[^,，。]{1,10}日/.exec(question)
  if (span && found.take !== null) return { ...found, unsure: [...found.unsure, span[0]] }
  const cut = question.replace(/[\s,，。?？!！]+$/, '').search(/[,，。!！][^,，。!！]*$/)
  if (!found.table || found.which || cut < 0) return found
  const [before, last] = [question.slice(0, cut), question.slice(cut + 1)]
  if (!/哪|多少/.test(last) || /其他|別的/.test(last)) return found
  // 「會議室要換螢幕，適合辦公室的最大是哪台」：前面說的選項沒有用到時，放回最後一句再讀一次。
  if (found.aside?.length) for (const table of tables) for (const f of table.fields) for (const o of f.options ?? []) {
    if (o.length < 2 || !translate(before, table, cat.tables).includes(o) || JSON.stringify(found).includes(JSON.stringify(f.name)) || !found.aside.some((a) => before.includes(a))) continue
    const again = await readWhole(db, cat, tables, `${o} ${last.trim()}`, clock)
    if (again.table && !again.which && !again.unsure.length && again.filters.some((x) => x.value === o)) return { ...again, aside: [before] }
    return { ...found, unsure: [...found.unsure, o] }
  }
  // 「老闆在問 VM-775，防水的有哪些」：最後一句自己是一份清單，前面那一筆的名稱不能把它蓋掉。
  const only = found.filters.length === 1 && found.filters[0]!.op === 'is' && absentPlan(found) ? found.filters[0]! : null
  const label = tables.find((x) => x.name === found.table)?.labelField
  if (only?.value && only.field === label && !only.link && !last.includes(only.value) && /的(?:有|是)?哪[些幾]/.test(last.replace(/有哪/, '哪'))) {
    const list = await readWhole(db, cat, tables, last, clock)
    if (list.table === found.table && list.filters.length && !list.unsure.length) return { ...list, unsure: [before.trim()] }
  }
  return found
}

/** 讀完後再檢查一次：明顯不合理的條件改掉，改不了的說出來。 */
function tidy(found: Understanding, tables: Table[], question: string): Understanding {
  const table = tables.find((x) => x.name === found.table)
  if (!table) return found
  const kindOf = (f: AskFilter) => (f.link === undefined && f.from === undefined ? table.fields.find((x) => x.name === f.field)?.kind : undefined)
  const unsure = [...found.unsure]
  // 「過了超過 10 天」：日期不能和天數比。
  let filters = found.filters.filter((f) => {
    const wrong = kindOf(f) === 'date' && f.to === undefined && ['gt', 'gte', 'lt', 'lte', 'is'].includes(f.op) && !/^\d{4}-/.test(f.value ?? '')
    if (wrong) unsure.push(`${f.value} 天`)
    return !wrong
  })
  // 「預計出貨日已經過了超過 10 天」：從那天算到今天，不是從下單算到那天。
  const late = /(?:已經?)?過了?(?:超過)?\s*(\d+)\s*天/.exec(question)
  const span = late && filters.find((f) => f.to !== undefined && f.op === 'gt' && f.value === late[1])
  const past = span && filters.find((f) => f.op === 'lt' && f.field === span.to && f.link === undefined && /^\d{4}-\d{2}-\d{2}$/.test(f.value ?? ''))
  if (span && past) filters = filters.filter((f) => f !== span).map((f) => (f === past ? { ...f, value: shift(f.value!, -Number(late![1])) } : f))
  // 「今天到一月十號」：開始在結束之後，是年份算錯。
  for (const f of filters) if (f.op === 'gte' && kindOf(f) === 'date') {
    const end = filters.find((x) => x.op === 'lte' && x.field === f.field && x.link === f.link)?.value
    const earlier = `${Number(f.value!.slice(0, 4)) - 1}${f.value!.slice(4)}`
    if (end && f.value! > end && earlier <= end) filters = filters.map((x) => (x === f ? { ...f, value: earlier } : x))
  }
  // 「業務是陳美玲的客戶，有哪些單」：說的是客戶的業務，不是單子上的。
  filters = filters.map((f) => {
    if (f.link !== undefined || f.op !== 'is' || !f.value) return f
    const link = table.fields.find((x) => x.kind === 'link' && !x.lookup && tables.find((t) => t.name === x.linkTable)?.fields.some((y) => y.name === f.field) && new RegExp(`(?:是\\s*${escape(f.value!)}\\s*的|${escape(f.value!)}\\s*(?:負責|帶|顧|管)的?(?:那些|這些|那幾家|這幾家)?)(?:店家|夥伴|${escape(x.name)})`).test(question))
    return link ? { ...f, link: link.name } : f
  })
  // 「平板跟相機的借用紀錄」：一格只寫一樣東西，不可能兩個都符合。
  for (const f of filters) if (f.op === 'contains' && kindOf(f) === 'text' && filters.some((x) => x !== f && x.op === 'contains' && x.field === f.field && x.link === undefined) && new RegExp(`${escape(f.value!)}\\s*(?:[跟和或、]|還有)`).test(question)) { unsure.push(f.value!); break }
  if (/還沒出(?!貨日)/.test(question) && filters.some((f) => f.op === 'isNot') && !filters.some((f) => f.op === 'is' && kindOf(f) === 'select')) unsure.push('還沒出')
  // 「下單日到今天超過 30 天」：同樣是算到今天，不是算到預計的那天。
  const open = /到(?:今天|現在|目前)(?:已經|都)?(?:超過|滿)/.test(question) ? filters.find((f) => f.to !== undefined && f.op === 'gt') : undefined
  const now = open && filters.find((f) => f.field === open.field && f.op === 'lte' && f.to === undefined && /^\d{4}-\d{2}-\d{2}$/.test(f.value ?? ''))
  if (open && now) filters = filters.filter((f) => f !== open).map((f) => (f === now ? { ...f, op: 'lt' as const, value: shift(f.value!, -Number(open.value)) } : f))
  // 條件少了要比的數字：「加起來比庫存還多」目前的規則不會算。
  for (const f of filters) if (['gt', 'gte', 'lt', 'lte'].includes(f.op) && !f.value && !f.than) unsure.push(f.field)
  filters = filters.filter((f) => !['gt', 'gte', 'lt', 'lte'].includes(f.op) || f.value || f.than)
  // 「今天就能賣」說的是有現貨、已經上市，不是今天才上市。
  if (/今天就(?:能|可以|要)/.test(question)) filters = filters.map((f) => (f.op === 'is' && kindOf(f) === 'date' ? { ...f, op: 'lte' as const } : f))
  // 「年底以前要出的，已經過了出貨日的也算」
  if (/過了[^,，。]{0,8}(?:也|都)算/.test(question)) filters = filters.filter((f) => !(f.op === 'lt' && filters.some((x) => x.op === 'lte' && x.field === f.field && x.link === f.link)))
  for (const re of [/從來?沒有?(?:買|成交|下|訂)過/, /同時有[^,，。]{1,12}/, /拖(?:最久|了幾天)/]) {
    const said = re.exec(question)
    if (said && !filters.some((f) => f.from !== undefined) && (!said[0].includes('從') || !filters.some((f) => /^(?:isNot|notContains|isFalse)$/.test(f.op) && f.link !== undefined))) unsure.push(said[0])
  }
  let { calc, take, sorts } = found
  const named = table.fields.filter((x) => x.kind === 'link' && !x.lookup && new RegExp(`${escape(x.name)}|${x.name === '客戶' ? '店家|哪[些幾]?家|夥伴' : x.name === '產品' ? '型號|機型|機種|料號' : '(?!)'}`).test(question))
  // 「加起來超過 100 萬的客戶」：比的是每一家的合計，不是單獨一張。
  if (/加起來|合計|累計|加總/.test(question) && filters.some((f) => f.than && kindOf(f) === 'number') && !calc) unsure.push('加起來')
  const total = filters.find((f) => kindOf(f) === 'number' && ['gt', 'gte', 'lt', 'lte'].includes(f.op) && f.value && !f.than && f.to === undefined)
  if (total && /(?:累計|加總|加起來|合計|總共|總額)[^。？?]{0,14}(?:超過|破|不到|以上|以下)/.test(question) && (!calc || calc.by || (calc.op === 'sum' && named.length === 1 && /的(?:客戶|店家|型號|機型)\s*$/.test(question))) && !found.versus) {
    const by = calc?.by ?? (named.length === 1 ? { field: named[0]!.name } : undefined)
    if (by) { filters = filters.filter((f) => f !== total); calc = { op: 'sum', field: total.field, by, having: { op: total.op as 'gt', value: total.value! } } } else unsure.push('加起來')
  }
  // 「完全沒人下過單的產品」「客戶嫌太貴的單」：不會查，也沒有這種欄位。
  for (const re of [/(?:完全|都|從來)?沒有?人[^,，。\s]{0,4}過/, /(?:客戶|客人|對方)嫌[^,，。\s]{1,4}(?=的)/]) {
    const said = re.exec(question)
    if (said && !filters.some((f) => f.from !== undefined || f.op === 'empty')) unsure.push(said[0])
  }
  // 「那幾張報價中的加總是多少」：加起來的是金額。
  const sum = table.fields.filter((f) => f.kind === 'number' && !f.primaryKey && !f.lookup && !f.rollup && MONEY.test(f.name))
  if (calc?.op === 'count' && !calc.by && !calc.share && !found.versus && sum.length === 1 && /加總(?:起來)?(?:是|有)?多少(?![張筆家個台位次件種])/.test(question)) calc = { ...calc, op: 'sum', field: sum[0]!.name }
  // 「水位是 0 的料號，把單找出來」「有出貨、還沒簽約的客戶，幫我抓一下」：要列的是另一張表的。
  const wants = /把(?:訂?單子?)(?:找|列|抓|撈)出來/.exec(question)
  if (wants && !calc && !/單/.test(table.name)) unsure.push(wants[0])
  const who = named.find((x) => x.name === '客戶')
  if (who && !calc && take === null && !found.versus && filters.some((f) => f.link === who.name) && /的客戶[,，]?\s*(?:幫我|請)?(?:抓|列|找|撈)/.test(question)) calc = { op: 'count', by: { field: who.name } }
  // 「費用」表裡，「每個類別的費用各多少」問的是金額，和「費用總共多少」一樣；問幾筆才是筆數。
  const money = MONEY_TABLE.exec(table.name)?.[0]
  const amounts = table.fields.filter((f) => f.kind === 'number' && !f.primaryKey && !f.lookup && !f.rollup && MONEY.test(f.name))
  if (money && calc?.op === 'count' && !calc.share && amounts.length === 1 && question.includes(money) && !/筆|幾[張次項個件]|多少[張次項個件]|次數|件數/.test(question)) calc = { ...calc, op: 'sum', field: amounts[0]!.name }
  // 同時問了另一個數字，但只算了一個，就要說出來。
  if (calc && calc.op !== 'count' && calc.field && !found.versus) for (const f of plainNumbers(table)) {
    const used = JSON.stringify([calc, filters, sorts]).includes(JSON.stringify(f.name))
    if (!used && f.name.length > 1 && question.replaceAll(calc.field, '').includes(f.name) && !table.fields.some((x) => x !== f && x.name.includes(f.name) && question.includes(x.name))) unsure.push(f.name)
  }
  // 「從來沒去過的也算」：沒有填日期的也要列，目前的條件做不到。
  const blank = /(?:從來|都|還)?沒有?[^,，。]{0,6}(?:過|紀錄|填)的?(?:也|都)(?:要)?[算列]/.exec(question)
  if (blank && !filters.some((f) => f.from !== undefined || f.op === 'empty') && filters.some((f) => f.op === 'lt' && kindOf(f) === 'date')) unsure.push(blank[0])
  // 「買過這個、沒買過那個」「從元旦開始算」：沒有讀成條件時要說出來。
  for (const re of [/沒有?(?:跟我們)?(?:買|出|拿|訂|下|成交)過[^,，。?？\s]{0,8}|一次都沒有?買?/, /從元旦[^,，。]{0,4}/]) {
    const said = re.exec(question)
    if (said && !filters.some((f) => f.from !== undefined || f.op === 'isFalse' || f.op === 'empty')) unsure.push(said[0])
  }
  // 「其中去年被客訴過的我想先處理」「因為價格談不攏的那種」：是條件，不是說明。
  if (found.aside?.length) { const said = /其中[^,，。]*|[,，][^,，。]{2,}的那種/.exec(question); if (said) unsure.push(said[0].replace(/^[,，]/, '')) }
  // 「哪一台的總數量比較多」的「一台」不是數量。
  if (/哪一[台個張筆]/.test(question)) filters = filters.filter((f) => !(kindOf(f) === 'number' && f.op === 'is' && f.value === '1'))
  // 「各個尺寸有幾支」：分的就是尺寸，數的是筆數。
  if (calc?.op === 'sum' && calc.by && !calc.by.link && calc.by.field === calc.field) calc = { op: 'count', by: calc.by }
  // 「平均每張單多少」不是每一張分開算。
  if (calc?.op === 'avg' && calc.by?.link === undefined && calc.by?.field === table.labelField) calc = { ...calc, by: undefined }
  // 「那幾家客戶今年各下了幾張單」
  if (calc?.op === 'count' && !calc.by && !calc.share && !found.versus && /客戶[^,，。]{0,8}各[^,，。]{0,6}(?:幾|多少)[張筆]/.test(question) && named.some((x) => x.name === '客戶')) calc = { op: 'count', by: { field: '客戶' } }
  // 「有幾家客戶手上有已下單的單」：數的是客戶，不是單子。
  if (calc?.op === 'count' && !calc.by && !calc.share && !found.versus && /(?:有|是)?(?:幾|多少)[家位]/.test(question) && !/各[^,，。]{0,8}[幾多]/.test(question)) {
    const who = named.find((x) => x.name === '客戶') ?? (named.length === 1 ? named[0] : undefined)
    if (who) calc = { op: 'distinct', field: who.name }
  }
  // 「台數最多的機型是哪個」：先照機型加起來。
  const most = /(?:台數|數量|金額)(?:加起來)?最[多高]的(?:機型|型號|產品|客戶|店家)/.exec(question)
  if (most && take === 1 && !calc && sorts.length === 1 && named.length === 1 && kindOf({ field: sorts[0]!.field, op: 'gt' }) === 'number') {
    calc = { op: 'sum', field: sorts[0]!.field, by: { field: named[0]!.name }, top: { desc: true, n: 1 } }; take = null; sorts = []
  }
  // 「實際支出最多的部門」：同一個部門有好幾筆，也要先加起來。
  if (take !== null && !calc && sorts.length === 1 && ADDS.test(sorts[0]!.field) && kindOf({ field: sorts[0]!.field, op: 'gt' }) === 'number') {
    const group = table.fields.find((f) => (f.kind === 'select' || f.kind === 'link') && !f.lookup && f.name !== table.labelField && new RegExp(`最[多高少低]的(?:是)?(?:哪[一]?[個家]?|前?\\s*[\\d一二兩三四五六七八九十]+\\s*[個家名]?)?${escape(f.name)}`).test(question))
    if (group) { calc = { op: 'sum', field: sorts[0]!.field, by: { field: group.name }, top: { desc: sorts[0]!.desc, n: take } }; take = null; sorts = [] }
  }
  // 「各有幾個型號庫存不到 10 台」問的是幾個，不是庫存加起來。
  if (calc?.op === 'sum' && calc.by && /各?有?幾(?:個|款|支)(?:型號|產品|機型|機種)|各有?幾[個款支]/.test(question) && filters.some((f) => f.field === calc!.field)) calc = { op: 'count', by: calc.by }
  // 「哪三個產業最多」
  const several = /哪([兩二三四五])[個家位]/.exec(question)
  if (several && calc?.top?.n === 1) calc = { ...calc, top: { ...calc.top, n: '兩二三四五'.indexOf(several[1]!) < 2 ? 2 : '兩二三四五'.indexOf(several[1]!) + 1 } }
  return { ...found, filters, calc, take, sorts, unsure: [...new Set(unsure)] }
}

async function readSentence(db: Db, cat: Catalog, tables: Table[], question: string, clock?: Clock): Promise<Understanding> {
  const whole = await readWhole(db, cat, tables, question, clock)
  // 「我才來兩週，想了解公司的規模，我們總共有幾家客戶」：先講了一大段原因，最後一句就問得很完整。
  const cut = question.replace(/[\s,，。?？!！]+$/, '').search(/[,，。!！][^,，。!！]*$/)
  if ((!whole.unsure.length && !whole.aside?.length) || cut < 0) return whole
  const [before, last] = [question.slice(0, cut), question.slice(cut + 1)]
  const prefaces = before.split(/[,，。!！;；、]+/).map((x) => x.trim()).filter(Boolean)
  if (/他|她|它|這|其中|那[家些個台張筆位]/.test(last) || !/哪|誰|幾|多少|嗎|什麼|請|給我|找|列|以[上下內]的?$/.test(last) || !prefaces.every(isPreface)) return named(db, cat, tables, whole, last, clock)
  const clean = (x: Understanding) => x.table && !x.which && !x.unsure.length && (x.filters.length > 0 || !absentPlan(x))
  let tail = await readWhole(db, cat, tables, last, clock)
  // 「我想搞懂客戶都分布在哪裡，每個地區各有幾家」：哪一張表是前面說的。
  if (!clean(tail) && whole.table) tail = await readWhole(db, cat, tables.filter((x) => x.name === whole.table), last, clock)
  if (!clean(tail)) return named(db, cat, tables, whole, last, clock)
  // 前面說到的條件，最後一句沒有再說一次時，就不能只看最後一句。
  const key = (f: AskFilter) => JSON.stringify([f.link, f.field, f.op, f.value])
  const said = new Set(tail.filters.map(key))
  // 「我下禮拜要去北部」的日期說的是自己；最後一句說了同一個欄位時，以最後一句為準。
  // 一句一句讀，合在一起讀時「等等要跟遠山醫院談」會被當成背景。
  for (const p of prefaces.filter((x) => !/^我們?[^,，]*(?:要去|請假|出差|剛到|才來)/.test(x))) {
    const front = await readWhole(db, cat, tables, p, clock)
    if (front.filters.some((f) => !said.has(key(f)) && !tail.filters.some((x) => x.field === f.field))) return named(db, cat, tables, whole, last, clock)
  }
  // 說到這裡有的選項（「客戶急著要投影機」），最後一句又沒有說那個欄位，也不能丟掉。
  const table = tables.find((x) => x.name === tail.table)!
  const text = translate(prefaces.join('，'), table, cat.tables)
  if (table.fields.some((f) => !tail.filters.some((x) => x.field === f.name) && f.options?.some((o) => o.length > 1 && text.includes(o)))) return named(db, cat, tables, whole, last, clock)
  return named(db, cat, tables, { ...tail, aside: [...prefaces, ...(tail.aside ?? [])] }, last, clock)
}

/** 背景裡說到某一筆的名稱（「等等要跟遠山醫院談」），查詢卻沒有用到時，不能只當成背景。 */
async function named(db: Db, cat: Catalog, tables: Table[], found: Understanding, last: string, clock?: Clock): Promise<Understanding> {
  if (!found.aside?.length) return found
  const used = JSON.stringify([found.filters, found.versus])
  const sources = tables.flatMap((x) => x.fields.filter((f) => f.name === x.labelField && f.kind === 'text').map((f) => ({ x, f })))
  if (!sources.length) return found
  const { rows } = await db.query<{ v: string }>(sources.map(({ x, f }) => `(select ${textExpr(cat, x, f)} as v from ${cat.ref(x)} r where length(${textExpr(cat, x, f)}) > 2 and strpos(lower($1), lower(${textExpr(cat, x, f)})) > 0 limit 5)`).join(' union all '), [found.aside.join('，')])
  const lost = found.aside.filter((a) => rows.some(({ v }) => a.toLowerCase().includes(v.toLowerCase()) && !used.includes(v)))
  if (!lost.length) return found
  // 把名稱放回最後一句再讀一次：同一張表、也都看得懂，就是在問這一筆。
  const names = [...new Set(rows.map((x) => x.v))].filter((v) => !used.includes(v))
  const again = names.length === 1 && last && !/其他|別的/.test(last) ? await readWhole(db, cat, tables, `${names[0]} ${last.trim()}`, clock) : null
  if (again && again.table === found.table && !again.unsure.length && !again.which && JSON.stringify(again.filters).includes(names[0]!)) return { ...again, aside: found.aside }
  return { ...found, aside: found.aside.filter((a) => !lost.includes(a)), unsure: [...found.unsure, ...lost] }
}

async function readWhole(db: Db, cat: Catalog, tables: Table[], question: string, clock?: Clock): Promise<Understanding> {
  const today = clock?.today ?? new Date().toISOString().slice(0, 10)
  question = plainWords(question, tables.flatMap((x) => [x.name, ...x.fields.flatMap((f) => [f.name, ...(f.options ?? [])])]))
  // 「超過半年（180 天）」：括號裡講的才是準的。
  question = question.replace(/(?:半|[一兩二三\d]+)\s*(?:年|個月)\s*[(（]\s*(\d+\s*天)\s*[)）]/g, '$1')
  question = question.replace(/^(?:欸|喂|那個)?\s*(?:我)?(?:現在|人)*(?:在|到)(?:客戶|客人)(?:這邊|那邊|這裡|公司|家)(?:了)?/, '')
  question = question.replace(/(?<!每|哪|這|那)[兩二三四五六七八九十]+類(?=[^,，。]*各)/g, '每一類').replace(/^([^哪列每各最,，]*(?:下單|成交|出貨)的)金額(?=[,，\s]*(?:全部|所有|各種|不分)?狀態(?:都算|不分)?$|$)/, '$1總金額')
    .replace(/(?:要|該)去哪一?[間家]\S*?做/g, '哪裡做')
  // 「A、B、C 三台哪台最輕」的「三台」只是再說一次有幾個。
  question = question.replace(/(?<=[a-z0-9]\s*)[兩二三四五六](?:台|款|個|支)(?=(?:裡面?|當中)?哪)/gi, ' ').replace(/[(（]?就是(?:兩個|二者|兩者)都(?:沒有|不要|不用|要|有)[)）]?/g, '')
    .replace(/[,，]\s*(?=跟(?:那個|這個)?客戶)/g, '').replace(/不是同一個?人/g, '不同人').replace(/(?<!哪|這|那|第)(?:[兩二三四五六七八九十]|每一?)款(?=[^,，。\s]{1,6}各)/g, '每款')
  question = question.replace(/(今年|去年|明年|這個月|上個月)出的新(?=[^,，。\s]{2,4}(?:有哪|$))/g, '$1上市的')
  question = question.replace(/[(（]\s*1\s*吋[^()（）]{0,6}公分\s*[)）]/g, '').replace(/到(?:現在|目前)被借(?:走|出)?/g, '到今天借出')
  question = question.replace(/剛好(?:是|有)?\s*(?=\d+\s*[台個件支])/g, '是 ').replace(/(?:有)?上([百千萬])(?=[台個件支元塊])/g, (_, x: string) => `${{ 百: 100, 千: 1000, 萬: 10000 }[x]} 以上`)
    .replace(/(?:的)?(?:比例|比重|占比|佔比)(?:是|有)?(?:多少|幾)(?:趴|\s*[%％])?|(?:的)?幾\s*[%％]/g, '百分之幾').replace(/佔全(?:公司|部門?)(?:的)?/g, '佔全部')
  question = question.replace(/有下單(?=[^,，]{0,3}沒)/g, '已下單')
  question = question.replace(/距離(?:今天|現在)(?=[^,，]{0,4}\d)/g, '距今')
  // 語音輸入：念出來的單號，以及「台中呃應該說整個中部」這種改口。
  question = question.replace(/[零一二三四五六七八九]{4,}/g, (w) => [...w].map((c) => '零一二三四五六七八九'.indexOf(c)).join(''))
    .replace(/(^|[\s,，。])[^\s,，。]{1,8}?[呃欸啊]\s*(?:不是|不對|應該說|應該是|我是說)/g, '$1').replace(/[呃嗯]+/g, ' ')
  question = question.replace(/(庫存|數量)?([又也還都]*)(?:是|只有|剩|只剩)?個位數/, '$1$2不到 10 台').replace(/(?<![\d第每各])一(?=[區級類](?:有)?(?:幾|多少))/, '每')
  // 「超過半年沒確認，就抓 180 天」：後面講的才是準的。
  const exact = /(?:就)?(?:抓|算|用|以)\s*(\d+)\s*天(?:來)?(?:就好|算|為準)?/.exec(question)
  if (exact && /(?:半|[一兩\d]+)\s*(?:年|個月)/.test(question.replace(exact[0], ''))) question = question.replace(exact[0], '').replace(/(?:半|[一兩\d]+)\s*(?:年|個月)/, `${exact[1]}天`)
  let best: (Reading & { worth: number }) | null = null
  const readings: { name: string; worth: number }[] = []
  const seen = new Map<string, Said[]>()
  for (const table of tables) {
    const found = await readTable(db, cat, table, translate(question, table, cat.tables), today, clock, seen)
    // 沒看懂的越多，越不像在問這張表。
    const about = HINTS.filter(([name, words]) => words.test(question) && tables.some((x) => name.test(x.name)))
    const elsewhere = about.length > 0 && !found.filters.some((f) => f.from !== undefined) && !about.some(([name]) => name.test(table.name))
    // 「…，是哪幾個型號」：問的就是這張表的名稱。
    const label = table.labelField ? nameParts(table.labelField).base : ''
    const listing = label.length > 1 && new RegExp(`是哪[些幾一]*[個款支台家]?${escape(label)}[?？\\s]*$`).test(question) || (/單/.test(table.name) && /是哪[些幾一]*張[?？\s]*$/.test(question)) ? 5 : 0
    const worth = listing + found.score - 1.5 * found.unsure.join('').length - (elsewhere ? 5 : 0) - (found.unsure.length && !found.filters.length && !found.calc && !found.versus && found.take === null ? 3 : 0)
    readings.push({ name: table.name, worth })
    if (!best || worth > best.worth) best = { ...found, worth }
  }
  if (!best || (best.score < 2 && tables.length > 1)) return { ...emptyPlan(), table: null, unsure: leftovers(question) }
  const { score, worth, ...plan } = best
  void score
  // 好幾張表一樣說得通，又沒有說是哪張表時，先問一句，不自己挑一張。
  // 有話沒看懂的不問：換一張表也一樣看不懂，照樣說出是哪一段就好。
  const close = readings.filter((x) => worth - x.worth <= 0.01).map((x) => x.name)
  const named = tables.some((x) => question.includes(x.name) || (x.labelField && question.includes(nameParts(x.labelField).base)))
  return close.length > 1 && !named && !plan.unsure.length && (plan.filters.length > 0 || !absentPlan(plan)) ? { ...plan, which: close.slice(0, 4) } : plan
}
export type { Sort }
