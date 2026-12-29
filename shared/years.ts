// 只寫「3/5」的日期要補上年份，才能排序、篩選與放進日曆。補了哪一年一定要說出來。

const SHORT = /^(\d{1,2})(?:\/|\s*月\s*)(\d{1,2})\s*日?\s*(?:[(（]?\s*(?:週|周|星期|禮拜)?([一二三四五六日天])\s*[)）]?)?(?:\s*(?:[上下]午|早上|中午|晚上)?\s*\d{1,2}[:：]\d{2})?$/
const DAYS = '日一二三四五六'
const DAY = 86_400_000

function parts(cell: string) {
  const m = SHORT.exec(cell.normalize('NFKC').trim())
  if (!m) return null
  const month = Number(m[1]), day = Number(m[2])
  // 2 月 29 日也算，之後再找有這一天的年份。
  if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(2024, month, 0)).getUTCDate()) return null
  return { month, day, weekday: m[3] ? DAYS.indexOf(m[3].replace('天', '日')) : null }
}
/** 是「3/5」「3月5日（四）」這種沒寫年份的日期。 */
export const isShort = (cell: string) => parts(cell) !== null
const at = (year: number, p: { month: number; day: number }) => new Date(Date.UTC(year, p.month - 1, p.day))
const real = (year: number, p: { month: number; day: number }) => at(year, p).getUTCDate() === p.day

/** 「2026 年 5 月班表」「115 年度」寫的是哪一年；「115 學年度」跨兩年，不算。 */
export function yearIn(texts: string[]): number | null {
  const found = new Set(texts.flatMap((t) => [...t.normalize('NFKC').matchAll(/(?<!\d)(20\d\d|1[01]\d|12\d)\s*(?:年(?!級|資|齡|次)|[./-]\d{1,2}(?!\d))/g)].map((m) => (m[1]!.length === 4 ? Number(m[1]) : Number(m[1]) + 1911))))
  return found.size === 1 && !texts.some((t) => /學年/.test(t)) ? [...found][0]! : null
}

/** 整份的日期要放在一起看：3/1 和 3/5 是同一年，12/30 和 1/5 才是跨年。過去的比還沒到的常見。 */
function nearest(all: { month: number; day: number }[], today: Date) {
  const day = (p: { month: number; day: number }) => (at(2024, p).getTime() - Date.UTC(2024, 0, 1)) / DAY
  const days = [...new Set(all.map(day))].sort((a, b) => a - b)
  const last = days.at(-1)!, turn = 366 - last + days[0]!
  // 中間空了很長一段、年底和年初又接得起來時，是跨年的。
  let from = days[0]!, widest = 0
  days.forEach((d, i) => { const gap = i ? d - days[i - 1]! : 0; if (gap > widest && gap > turn * 2 && gap > 180) { widest = gap; from = d } })
  const to = widest ? days[days.indexOf(from) - 1]! + 366 : last
  const now = today.getUTCFullYear(), far = (y: number) => {
    const here = (today.getTime() - Date.UTC(y, 0, 1)) / DAY
    return here < from ? from - here : here > to ? (here - to) / 2 : 0
  }
  const start = [now, now - 1, now + 1].sort((x, y) => far(x) - far(y))[0]!
  return (p: { month: number; day: number }) => (day(p) < from ? start + 1 : start)
}

/** 整欄都是沒寫年份的日期時補上。星期幾對得上的那一年最可靠，其次是標題寫的，都沒有就用離今天最近的。 */
export function addYears(cells: string[], { today = new Date(), year = null, others = [], past = false }: { today?: Date; year?: number | null; /** 同一份資料裡其他的日期。 */ others?: string[]; /** 已經發生的事，例如購入日期，不會是以後。 */ past?: boolean } = {}): { cells: string[]; years: number[]; sure: boolean; weekdays: boolean } | null {
  // 大多數的欄位看第一格就知道不是。
  const one = cells.find((c) => c.trim())
  if (!one || !isShort(one)) return null
  const read = cells.map((c) => (c.trim() ? parts(c) : null))
  if (!read.some(Boolean) || cells.some((c, i) => c.trim() && !read[i])) return null
  const now = today.getUTCFullYear(), weekdays = read.some((p) => p?.weekday != null)
  const guess = year === null ? nearest([...read, ...others.map((c) => parts(c))].filter((p) => p !== null), today) : () => year
  const late = past && year === null && read.some((p) => p && at(guess(p), p) > today) ? 1 : 0
  const near = (p: NonNullable<(typeof read)[number]>) => guess(p) - late
  // 有寫星期幾時，整欄找同一年；跨年的一格一格找。
  const fits = (y: number, p: NonNullable<(typeof read)[number]>) => real(y, p) && (p.weekday === null || at(y, p).getUTCDay() === p.weekday)
  const order = [...new Set([year ?? now, now, now + 1, now - 1, now - 2])]
  const whole = weekdays ? order.find((y) => read.every((p) => !p || fits(y, p))) : undefined
  const chosen = read.map((p) => (!p ? null : whole ?? (weekdays && p.weekday !== null ? order.find((y) => fits(y, p)) : undefined) ?? near(p)))
  if (read.some((p, i) => p && !real(chosen[i]!, p))) return null
  return {
    cells: cells.map((c, i) => (chosen[i] === null ? c : /月/.test(c) ? `${chosen[i]}年${c.trim()}` : `${chosen[i]}/${c.trim()}`)),
    years: [...new Set(chosen.filter((y) => y !== null))].sort(), sure: weekdays && read.every((p, i) => !p || p.weekday !== null && fits(chosen[i]!, p)) || year !== null, weekdays,
  }
}

/** 說出補了哪一年。 */
export const yearNote = (name: string, { years, sure, weekdays }: { years: number[]; sure: boolean; weekdays: boolean }) =>
  `「${name}」沒有寫年份，當成 ${years.join(' 年與 ')} 年${sure && weekdays ? '（星期幾對得上）' : sure ? '' : years.length > 1 ? '（離今天最近的）' : ''}。`

/** 名稱說的是已經發生的事：購入日期、到職日。「預計到貨日」還沒發生。 */
export const isPast = (name: string) => /購入|購買|購置|買入|採購|進貨|驗收|收到|收件|收貨|入庫|借出|借用|領用|領取|到職|入職|離職|報到|建立|建檔|登記|填表|填寫|完成|完工|結案|發生|報修|叫修|開立|訂購|下單|請購|申請|成立|簽約|製表/.test(name) && !/預|應|計畫|計劃|下次|截止|期限|到期/.test(name)

/** 名稱說的是某一天，不是生日。 */
export const DATED = /(?<!出生.*|生|假|平|週|周|工作|上班|出勤|天)日(期|子)?\s*([(（].*)?$|(?<!出生)日期|時間|期限|交期|何時|哪天|\bdate\b|deadline/i
