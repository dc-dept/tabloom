import type { Field, FieldKind, Table } from '../types.ts'

// 維護的人習慣一列一個東西、每個月一欄；資料庫適合一格存成一筆。
// 這裡從欄位名稱認出「1月、2月、3月…」這種攤開的欄位。產品規格那種每一欄都是不同內容的寬表不算。

export type SpreadUnit = 'month' | 'quarter' | 'year' | 'week' | 'weekday' | 'day' | 'other'
/** at 是這一欄代表哪個月；dated 時是日期。measure 是名稱裡剩下的字，例如「1月 數量」的「數量」。 */
export interface Period { unit: SpreadUnit; at: string; dated: boolean; measure: string }

export const UNIT_NAME: Record<SpreadUnit, string> = { month: '月份', quarter: '季', year: '年度', week: '週次', weekday: '星期', day: '日期', other: '項目' }

const EN = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const EN_MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?'
const ZH = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二']
const numberOf = (s: string) => (/^\d+$/.test(s) ? Number(s) : ZH.indexOf(s) + 1)
/** 民國年換成西元。 */
const yearOf = (s: string) => { const n = Number(s); return s.length === 4 ? n : s.length === 2 && n < 90 ? 2000 + n : n + 1911 }
const pad = (n: number) => String(n).padStart(2, '0')
const real = (y: number, m: number, d: number) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d }

type Rule = [RegExp, (m: RegExpExecArray) => Omit<Period, 'measure'> | null]
const YEAR = '((?:19|20)\\d\\d|1\\d\\d)'
const month = (y: number | null, m: number): Omit<Period, 'measure'> | null => (m < 1 || m > 12 ? null : y === null ? { unit: 'month', at: `${m}月`, dated: false } : { unit: 'month', at: `${y}-${pad(m)}-01`, dated: true })
const quarter = (y: string | undefined, q: number): Omit<Period, 'measure'> => ({ unit: 'quarter', at: `${y ? `${yearOf(y)} ` : ''}第${q}季`, dated: false })
// 由最完整的寫法試起。
const RULES: Rule[] = [
  [new RegExp(`${YEAR}\\s*[年/.-]\\s*(\\d{1,2})\\s*[月/.-]\\s*(\\d{1,2})\\s*日?(?!\\d)`), (m) => { const [y, mo, d] = [yearOf(m[1]!), Number(m[2]), Number(m[3])]; return real(y, mo, d) ? { unit: 'day', at: `${y}-${pad(mo)}-${pad(d)}`, dated: true } : null }],
  [new RegExp(`${YEAR}\\s*年?\\s*(?:Q\\s*([1-4])|第?\\s*([一二三四1-4])\\s*季)`, 'i'), (m) => quarter(m[1], numberOf(m[2] ?? m[3]!))],
  [new RegExp(`${YEAR}\\s*[年/.-]\\s*(\\d{1,2}|十[一二]?|[一二三四五六七八九])\\s*月?份?(?!\\d)`), (m) => month(yearOf(m[1]!), numberOf(m[2]!))],
  [/(?<!\d)(20\d\d)(0[1-9]|1[0-2])(?!\d)/, (m) => month(Number(m[1]), Number(m[2]))],
  [new RegExp(`(?<![a-z])${EN_MONTH}[\\s'’/-]*((?:19|20)?\\d\\d)?(?![a-z\\d])`, 'i'), (m) => month(m[2] ? yearOf(m[2]) : null, EN.indexOf(m[1]!.slice(0, 3).toLowerCase()) + 1)],
  [/(?<!\d)(\d{1,2})\s*[月/]\s*(\d{1,2})\s*日?(?!\d)/, (m) => (real(2024, Number(m[1]), Number(m[2])) ? { unit: 'day', at: `${Number(m[1])}/${Number(m[2])}`, dated: false } : null)],
  [/(?<![\d個])(\d{1,2}|十[一二]?|[一二三四五六七八九])\s*月份?/, (m) => month(null, numberOf(m[1]!))],
  [/(?<![a-z\d])Q\s*([1-4])(?!\d)|第?\s*([一二三四1-4])\s*季/i, (m) => quarter(undefined, numberOf(m[1] ?? m[2]!))],
  [/第\s*(\d{1,2})\s*[週周]|(?<![a-z\d])W(?:K|eek)?\s*(\d{1,2})(?!\d)/i, (m) => { const n = Number(m[1] ?? m[2]); return n >= 1 && n <= 53 ? { unit: 'week', at: `第${n}週`, dated: false } : null }],
  [/(?:星期|[週周]|禮拜)\s*([一二三四五六日天])/, (m) => ({ unit: 'weekday', at: `週${m[1] === '天' ? '日' : m[1]}`, dated: false })],
  [/(?<!\d)((?:19|20)\d\d)\s*年?度?(?!\d)|(?<!\d)(1\d\d)\s*年度?(?!\d)/, (m) => ({ unit: 'year', at: String(yearOf(m[1] ?? m[2]!)), dated: false })],
]

/** 這個名稱說的是哪個月、哪一季…；看不出來是 null。 */
export function periodOf(name: string): Period | null {
  const text = name.normalize('NFKC').trim()
  for (const [pattern, read] of RULES) {
    const m = pattern.exec(text)
    const found = m && read(m)
    if (!found) continue
    const measure = `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`.replace(/^[\s\-_/()（）:：.]+|[\s\-_/()（）:：.]+$/g, '').replace(/\s+/g, ' ')
    return { ...found, measure }
  }
  return null
}

export function groupBy<T, K = string>(items: readonly T[], keyOf: (item: T) => K) {
  const groups = new Map<K, T[]>()
  for (const x of items) { const key = keyOf(x), same = groups.get(key); if (same) same.push(x); else groups.set(key, [x]) }
  return groups
}

export interface SpreadColumn { field: string; at: string; measure: string }
/** 哪幾欄是同一件事攤開的。 */
export interface SpreadGroup { unit: SpreadUnit; dated: boolean; columns: SpreadColumn[] }

/** 內容存成一格一筆時可以用的類型。 */
const CELL_KINDS: FieldKind[] = ['number', 'text', 'longtext', 'select', 'checkbox', 'date', 'person']
/** 可以攤開的欄位：真的存在這張表，而且可以空白。 */
export const canSpread = (f: Field) => !f.primaryKey && !f.readonly && !f.required && !f.formula && !f.lookup && !f.rollup && !f.via && !f.cell && !f.linkTable && !f.fixedOptions && CELL_KINDS.includes(f.kind)

/** 至少三個月（季、年…）才算；empty 是完全沒有內容的欄位，類型可以不同。 */
export function findSpread(fields: Field[], empty: ReadonlySet<string> = new Set()): SpreadGroup | null {
  const groups = new Map<string, { field: Field; period: Period }[]>()
  for (const field of fields.filter(canSpread)) {
    const period = periodOf(field.name)
    if (!period) continue
    const key = `${period.unit}/${period.dated}`
    groups.set(key, [...groups.get(key) ?? [], { field, period }])
  }
  let best: SpreadGroup | null = null
  for (const list of groups.values()) {
    const { unit, dated } = list[0]!.period
    const byMeasure = groupBy(list, (x) => x.period.measure)
    // 「1月 數量、1月 金額」是兩種內容；只出現一兩次的是別的欄位，例如「1月備註」。
    const kept = [...byMeasure.values()].filter((all) => {
      const kinds = new Set(all.filter((x) => !empty.has(x.field.name)).map((x) => x.field.kind))
      return new Set(all.map((x) => x.period.at)).size === all.length && all.length >= 3 && kinds.size <= 1 && !kinds.has('date')
    }).flat()
    if (kept.length > (best?.columns.length ?? 0)) best = { unit, dated, columns: kept.map(({ field, period }) => ({ field: field.name, at: period.at, measure: period.measure })) }
  }
  return best
}

/** 加上年份：「1月」變成那一年的 1 月。 */
export const withYear = (group: SpreadGroup, year: number): SpreadGroup => ({
  ...group, dated: true, columns: group.columns.map((c) => ({ ...c, at: `${year}-${pad(Number.parseInt(c.at, 10))}-01` })),
})

/** 名稱裡提到的年份，例如「2026 部門費用」「115年度預算」。 */
export function yearIn(text: string): number | null {
  const m = /(?<!\d)((?:19|20)\d\d)(?!\d)|(?<!\d)(1\d\d)\s*年/.exec(text.normalize('NFKC'))
  return m ? yearOf(m[1] ?? m[2]!) : null
}

/** 接在最後一欄後面的下一個月（季、年…），名稱照原本的寫法；沒有下一個時是 null。 */
export function nextPeriod(last: { name: string; at: string }): { name: string; at: string } | null {
  const now = periodOf(last.name)
  if (!now) return null
  const name = last.name
  const dated = /^(\d{4})-(\d\d)-(\d\d)$/.exec(last.at)
  if (now.unit === 'month' && dated) {
    const [y, m] = Number(dated[2]) === 12 ? [Number(dated[1]) + 1, 1] : [Number(dated[1]), Number(dated[2]) + 1]
    const at = `${y}-${pad(m)}-01`
    const tail = now.measure && ` ${now.measure}`
    // 名稱裡有年份就照原本的寫法換掉；沒有的話，跨年之後才寫出年份。
    const year = /\d{6}/.test(name) ? name.replace(/\d{6}/, `${y}${pad(m)}`)
      : name.replace(/^(\d{3,4})(\D+)(\d{1,2})/, (_, was: string, between: string, old: string) => `${was.length === 4 ? y : y - 1911}${between}${old.length === 2 && (old[0] === '0' || !/月/.test(name)) ? pad(m) : m}`)
    const same = [year, ...(m === 1 ? [] : [name.replace(/\d{1,2}/, (old) => (old[0] === '0' ? pad(m) : String(m)))]), m === 1 ? `${y}年1月${tail}` : `${m}月${tail}`, `${y}年${m}月${tail}`]
    return { at, name: same.find((s) => { const p = periodOf(s); return s !== name && p?.unit === 'month' && p.measure === now.measure && (p.at === at || p.at === `${m}月`) })! }
  }
  if (now.unit === 'month' || now.unit === 'week') {
    const n = Number.parseInt(last.at.replace(/\D/g, ''), 10) + 1
    if (n > (now.unit === 'month' ? 12 : 53)) return null
    const at = now.unit === 'month' ? `${n}月` : `第${n}週`
    const next = name.replace(/\d+/, String(n))
    return { at, name: periodOf(next)?.at === at ? next : `${at}${now.measure && ` ${now.measure}`}` }
  }
  if (now.unit === 'quarter') {
    const [, year, q] = /^(?:(\d{4}) )?第(\d)季$/.exec(last.at) ?? []
    if (!q || (q === '4' && !year)) return null
    const [y, n] = q === '4' ? [Number(year) + 1, 1] : [year && Number(year), Number(q) + 1]
    const at = `${y ? `${y} ` : ''}第${n}季`
    return { at, name: `${y ? `${y} ` : ''}${/Q/i.test(name) ? `Q${n}` : `第${n}季`}${now.measure && ` ${now.measure}`}` }
  }
  if (now.unit === 'year') {
    const at = String(Number(last.at) + 1)
    const next = name.replace(/\d{4}|\d{3}/, (s) => String(Number(s) + 1))
    return { at, name: periodOf(next)?.at === at ? next : at }
  }
  if (now.unit === 'day' && dated) {
    const d = new Date(`${last.at}T00:00:00Z`)
    d.setUTCDate(d.getUTCDate() + 1)
    const at = d.toISOString().slice(0, 10)
    return { at, name: at.replaceAll('-', '/') }
  }
  return null
}

/** 這張表攤開的欄位，依明細表和內容分開；順序照畫面。 */
export function spreadsOf(table: Table) {
  const order = new Map((table.layout.order ?? []).map((n, i) => [n, i]))
  const cells = table.fields.flatMap((f) => (f.cell ? [{ name: f.name, kind: f.kind, readonly: f.readonly, ...f.cell }] : [])).toSorted((a, b) => (order.get(a.name) ?? Infinity) - (order.get(b.name) ?? Infinity) || 0)
  return [...groupBy(cells, (c) => c.table)].map(([detail, columns]) => ({ table: detail, columns, values: [...new Set(columns.map((c) => c.value))] }))
}

/** 每一種內容接下來要加的那一欄。最後一欄以日期最晚的為準，不看畫面的順序。 */
export function nextColumns(table: Table, detail: string) {
  const { columns = [], values = [] } = spreadsOf(table).find((s) => s.table === detail) ?? {}
  return values.flatMap((value) => {
    const mine = columns.filter((c) => c.value === value)
    const last = mine.every((c) => /^\d{4}-\d\d-\d\d$/.test(c.at)) ? mine.toSorted((a, b) => (a.at < b.at ? -1 : 1)).at(-1)! : mine.at(-1)!
    const next = nextPeriod(last)
    return next && !table.fields.some((f) => f.name === next.name) && !mine.some((c) => c.at === next.at) ? [{ ...next, value }] : []
  })
}

/** 從 first 一路加到那一年的十二月；不是一個月一欄，或只剩一個月時是空的。 */
export function restOfYear(table: Table, first: { name: string; at: string; value: string }) {
  if (periodOf(first.name)?.unit !== 'month' || !/^\d{4}-\d\d-01$/.test(first.at)) return []
  const list = [first]
  while (!list.at(-1)!.at.endsWith('-12-01')) list.push({ ...nextPeriod(list.at(-1)!)!, value: first.value })
  const taken = (n: { name: string; at: string }) => table.fields.some((f) => f.name === n.name || (f.cell?.value === first.value && f.cell.at === n.at))
  return list.length > 1 && !list.some(taken) ? list : []
}

/** 一次加好那幾個月的按鈕怎麼說。 */
export const restText = (rest: { at: string }[]) => (rest.length === 12 ? `加上 ${rest[0]!.at.slice(0, 4)} 年整年，12 個月` : `一次加到 ${rest[0]!.at.slice(0, 4)} 年 12 月，共 ${rest.length} 個月`)

/** 攤開的月份分成哪幾年；只有一年時不必分。 */
export function yearsOf(fields: Field[]): { year: string; fields: string[] }[] {
  const years = groupBy(fields.filter((f) => /^\d{4}-/.test(f.cell?.at ?? '')), (f) => f.cell!.at.slice(0, 4))
  return years.size < 2 ? [] : [...years].map(([year, all]) => ({ year, fields: all.map((f) => f.name) })).sort((a, b) => (a.year < b.year ? -1 : 1))
}

/** 新欄位的名稱是不是接著攤開的那幾欄，例如已經有 1月 到 3月，現在要加「4月」。看不出來是 null。 */
export function placeIn(table: Table, rawName: string): { detail: string; value: string; at: string; like: string[] } | null {
  const name = rawName.trim(), now = name && periodOf(name)
  if (!now) return null
  for (const { table: detail, columns } of spreadsOf(table)) {
    const same = columns.filter((c) => { const p = periodOf(c.name); return p?.unit === now.unit && p.measure === now.measure })
    const taken = same.map((c) => c.at)
    if (!same.length) continue
    const dated = same.every((c) => /^\d{4}-\d\d-\d\d$/.test(c.at))
    let at = now.at
    if (dated && !now.dated) {
      // 名稱沒有寫年份時，接在最後面；同一個月已經有了就是下一年。
      const month = `-${pad(Number.parseInt(now.at, 10))}-01`
      let year = Number(taken.toSorted().at(-1)!.slice(0, 4))
      while (taken.includes(`${year}${month}`)) year++
      at = `${year}${month}`
    } else if (dated !== now.dated) continue
    if (!taken.includes(at)) return { detail, value: same[0]!.value, at, like: same.map((c) => c.name) }
  }
  return null
}

/** 用日期寫出是哪個月；其他的照原本的字。 */
export const periodName = (at: string, unit: string) => (unit === 'month' ? at.replace(/^(\d{4})-0?(\d+)-01$/, '$1/$2') : at.replaceAll('-', '/'))
