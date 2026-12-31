// 看懂同一個值的各種寫法：民國日期、金額、百分比、打勾。沒有相依套件，前後端都能用。

const two = (n: number) => String(n).padStart(2, '0')
/** 全形轉半形，去掉前後與零寬的空白。 */
const plain = (s: string) => s.normalize('NFKC').replace(/[\u200b-\u200d\u2060\ufeff]/g, '').trim()

/** 沒有填的各種寫法；數字與日期的欄位當成空白。 */
const NOTHING = /^([-–—―−_/\\.]+|n\/?a|nan|nil|null|none|無|空白|未填)$/i
export const isNothing = (v: string) => NOTHING.test(plain(v))

// ---- 日期 ----

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const month = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?'
const DAY_NAME = /[(\[]?\s*(?:(?:星期|週|周|禮拜)[一二三四五六日天]|\b(?:mon|tue|wed|thu|fri|sat|sun)(?:[a-z]*day)?\b\.?|(?<=[(\[]\s*)[一二三四五六日天](?=\s*[)\]]))\s*[)\]]?,?/gi
const NUMERIC = /^(\d{1,4})\s*(?:[-/.]|年)\s*(\d{1,2})\s*(?:[-/.]|月)\s*(\d{1,2})\s*日?$/
const YEAR_LAST = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/
const NAMED = [new RegExp(`^${MONTH}\\s*(\\d{1,2})(?:st|nd|rd|th)?,?\\s*(\\d{4})$`, 'i'), new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?[-\\s]*${MONTH}[-,\\s]*(\\d{4})$`, 'i')]
/** Excel 英文版預設的寫法：3-Dec-26。 */
const SHORT_NAMED = new RegExp(`^(\\d{1,2})[-\\s]${MONTH}[-\\s](\\d{2})$`, 'i')

export interface DateOptions {
  /** 14/05/2024 這種寫法，日在前面。 */
  dayFirst?: boolean
  /** 這一欄確定是日期，所以 1130501、74/7/21 也算。 */
  sure?: boolean
}

function ymd(y: number, m: number, d: number) {
  const date = new Date(Date.UTC(2000, 0, 1))
  date.setUTCFullYear(y, m - 1, d)
  return y >= 1 && m >= 1 && m <= 12 && d >= 1 && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? `${String(y).padStart(4, '0')}-${two(m)}-${two(d)}` : null
}
/** 民國年，或寫成兩位數的西元年：民國 39 年以前的很少見，24/5/1 比較可能是 2024 年。 */
const fullYear = (y: number, digits: number, roc: boolean) => (roc ? y + 1911 : digits === 4 ? y : digits === 3 || y >= 40 ? y + 1911 : y + 2000)

function readDay(text: string, { dayFirst, sure }: DateOptions): string | null {
  const roc = /民國|r\.?o\.?c\.?/i.test(text)
  const s = text.replace(/中華民國|民國|西元|r\.?o\.?c\.?/gi, '').trim()
  let m = YEAR_LAST.exec(s)
  if (m) { const [a, b, y] = m.slice(1).map(Number) as [number, number, number]; return dayFirst ? ymd(y, b, a) : ymd(y, a, b) }
  m = NUMERIC.exec(s)
  if (m) {
    const digits = m[1]!.length
    // 1-4/4 是第 1 到 4 之 4，不是日期。
    if (digits < 4 && !/[年月]/.test(s) && new Set(s.match(/[-/.]/g)).size > 1) return null
    // 1.2.3 可能是版本，24/5/1 可能是別的順序；欄位確定是日期才算。
    if (digits < 3 && !roc && !sure && !s.includes('年')) return null
    if (digits === 3 && !roc && Number(m[1]) > 200) return null
    return ymd(fullYear(Number(m[1]), digits, roc), Number(m[2]), Number(m[3]))
  }
  if ((m = NAMED[0]!.exec(s))) return ymd(Number(m[3]), month(m[1]!), Number(m[2]))
  if ((m = NAMED[1]!.exec(s))) return ymd(Number(m[3]), month(m[2]!), Number(m[1]))
  if ((m = SHORT_NAMED.exec(s))) return ymd(2000 + Number(m[3]), month(m[2]!), Number(m[1]))
  if (!sure) return null
  // 沒有套用日期格式時，Excel 只留下從 1900 年起算的天數。
  if (/^[2-7]\d{4}$/.test(s)) return new Date(Date.UTC(1899, 11, 30) + Number(s) * 86400000).toISOString().slice(0, 10)
  if (/^[2-7]\d{4}\.\d+$/.test(s)) {
    // 小數是一天裡的時間：0.5 是中午。
    const at = new Date(Date.UTC(1899, 11, 30) + Math.round(Number(s) * 1440) * 60000).toISOString()
    return `${at.slice(0, 10)} ${at.slice(11, 16)}`
  }
  if ((m = /^((?:19|20)\d\d)(\d\d)(\d\d)$/.exec(s))) return ymd(Number(m[1]), Number(m[2]), Number(m[3]))
  if ((m = /^(0\d\d|[1-9]\d|1\d\d)(\d\d)(\d\d)$/.exec(s))) return ymd(Number(m[1]) + 1911, Number(m[2]), Number(m[3]))
  return null
}

/** 九點半、十一點、3點半。 */
const CLOCK = /([一二兩三四五六七八九十]{1,3}|\d{1,2})\s*點(半)?/
const hourOf = (h: string) => { if (/^\d/.test(h)) return h; const n = (c = '') => ' 一二三四五六七八九'.indexOf(c.replace('兩', '二')); const [tens, ones] = h.split('十'); return ones === undefined ? n(h) : (tens ? n(tens) : 1) * 10 + (ones ? n(ones) : 0) }

const TIME = /^(.*?)[\sT]*(上午|下午|早上|中午|晚上|凌晨|am|pm|a\.m\.|p\.m\.)?\s*(\d{1,2})\s*(?::|點|時)\s*(?:(\d{1,2})\s*分?)?(?::(\d{2})(?:\.\d+)?)?\s*(am|pm|a\.m\.|p\.m\.)?$/i

/** 看得懂的話是 2026-12-28 或 2026-12-28 09:30；有時區的寫法不處理，交給 PostgreSQL。 */
export function readDate(value: string, options: DateOptions = {}): string | null {
  const s = plain(value).replace(DAY_NAME, ' ').replace(CLOCK, (_, h: string, half?: string) => `${hourOf(h)}點${half ? '30分' : ''}`).replace(/\s+/g, ' ').trim()
  const day = readDay(s, options)
  if (day) return day
  const m = TIME.exec(s)
  // 後面有時間時，20241104 一定是日期。
  const date = m && readDay(m[1]!.trim(), /^(19|20)\d{6}$/.test(m[1]!.trim()) ? { ...options, sure: true } : options)
  if (!m || !date) return null
  let hour = Number(m[3])
  const [minute, second] = [Number(m[4] ?? 0), Number(m[5] ?? 0)]
  const half = (m[2] ?? m[6] ?? '').toLowerCase()
  if (hour > 23 || minute > 59 || second > 59) return null
  // 晚上 12 點是當天開始還是結束，看不出來。
  if (half === '晚上' && hour === 12) return null
  if (/下午|晚上|中午|^p/.test(half) && hour < 12 && !(half === '中午' && hour === 11)) hour += 12
  else if (/上午|早上|凌晨|^a/.test(half) && hour === 12) hour = 0
  return `${date} ${two(hour)}:${two(minute)}${second ? `:${two(second)}` : ''}`
}

/** 14/05/2024 是日在前面；都看不出來時是 null。 */
export function dayComesFirst(values: string[]): boolean | null {
  let [day, month] = [false, false]
  for (const v of values) {
    const m = YEAR_LAST.exec(plain(v).split(' ')[0]!)
    if (m && Number(m[1]) > 12) day = true
    if (m && Number(m[2]) > 12) month = true
  }
  return day === month ? null : day
}
export const yearLast = (v: string) => YEAR_LAST.test(plain(v).split(' ')[0]!)

// ---- 數字 ----

/** 只收數量的單位；3 樓、5 號這類是名稱，不是數字。 */
const UNIT = /^(台|頂|下|臺|個|件|支|枝|張|本|冊|箱|盒|包|組|套|瓶|罐|條|份|人次|人份|人|票|噸|公噸|盤|位|名|次|筆|天|日|小時|分鐘|分|秒|坪|頁|片|顆|粒|隻|輛|部|桶|袋|雙|打|個月|歲|公斤|公克|公里|公尺|公分|公升|元整|元|圓|塊|kg|km|cm|mm|m|g|mg|ml|l|℃|°c|度|kw|w|v|碼|斤|台斤|兩|尺|吋|大卡|毫克|公頃|平方公尺|立方公尺|堂|節|間|戶|棟|座|株|趟|場|杯|碗|桌|串|卷|捲|包裝|kcal|cc|mg\/dl|g\/dl|mmhg|bpm|ppm|rpm|hz|kwh|gb|mb|pcs?|hrs?|百萬元?|千萬元?|萬元|萬|百元?|千元?|億元|億)$/i
/** 沒看過的單位（48件/箱、2.1kg/cm²）；3 樓、5 號、2 年級這類是名稱。整欄都用同一個單位時才採用。 */
const ANY_UNIT = /^(?![^/／]*(樓|車|號|級|班|鄰|里|巷|弄|段|期|月|日|年|點|時|區|室|排|代|版|折|星|等|街|路|村|廠|館|店|科|課|線|字|成|多|餘|半|幾)$|dozen|doz$|dz$)(?:[\u4e00-\u9fff]|[a-z]{2,5}|[^\d\s()（）:：,，/／]{1,4}[/／][^\d\s()（）:：,，]{1,6})$/i
export const TIMES: Record<string, number> = { 萬: 4, 萬元: 4, 千元: 3, 千: 3, 百: 2, 百元: 2, 百萬: 6, 百萬元: 6, 千萬: 7, 千萬元: 7, 億: 8, 億元: 8, K: 3, k: 3, M: 6 }
export interface Amount { value: string; /** 寫在數字旁邊、不會留下的字。 */ unit: string; /** 外幣不能和台幣加在一起。 */ money: string }

/** 移動小數點，不經過浮點數。 */
function move(digits: string, by: number) {
  const [whole = '0', part = ''] = digits.split('.')
  const all = by >= 0 ? whole + part.padEnd(by, '0') : whole.padStart(1 - by, '0') + part
  const at = by >= 0 ? whole.length + by : Math.max(whole.length, 1 - by) + by
  const fraction = all.slice(at).replace(/0+$/, '')
  return `${all.slice(0, at).replace(/^0+(?=\d)/, '')}${fraction && `.${fraction}`}`
}

/** 欄位本來就用 25 表示 25% 時，25% 是 25；其他的欄位是 0.25。打字和貼上要一樣。 */
export const wholePercent = (field: { look?: { style?: string } }, text: string) =>
  (['percent', 'bar'].includes(field.look?.style ?? '') ? /^(-?\d+(?:\.\d+)?)%$/.exec(plain(text).replace(/[\s,]/g, ''))?.[1] : undefined)

export function readNumber(value: string, anyUnit = false): Amount | null {
  value = value.replace('㎡', '平方公尺').replace('㎥', '立方公尺')
  // cm² 轉成半形會變成 cm2，和數字混在一起。
  let s = plain(value.replace(/(?<=[a-z\u4e00-\u9fff])²/gi, '平方').replace(/(?<=[a-z\u4e00-\u9fff])³/gi, '立方')).replace(/[−–]/g, '-').replace(/\s+/g, ' ')
  // 1億7,255萬
  const large = /^(-?)(\d+)億\s*([\d,]+(?:\.\d+)?)萬(元)?$/.exec(s)
  if (large) return { value: `${large[1]}${BigInt(large[2]!) * 100000000n + BigInt(move(large[3]!.replaceAll(',', ''), 4).split('.')[0]!)}`, unit: '億', money: '' }
  let minus = false
  const wrapped = /^\((.+)\)$/.exec(s)
  if (wrapped) { s = wrapped[1]!.trim(); minus = true }
  // Excel 把很小或很大的數字寫成 1.2E-02；1E5 可能是代號，欄位確定是數字才算。
  const power = /^(-?)(\d+(?:\.\d+)?)e([-+]?\d{1,2})$/i.exec(s)
  if (power && (anyUnit || /[.+-]/.test(s.slice(1)))) { const digits = move(power[2]!, Number(power[3])); return { value: ((power[1] === '-') !== minus && Number(digits) ? '-' : '') + digits, unit: '', money: '' } }
  // 8.3萬公里、2億元。
  const scaled = /^([\d,.\s]*\d\s*)([萬億])(?!元)(\S+)$/.exec(s)
  if (scaled && UNIT.test(scaled[3]!.replace(/\/.*$/, ''))) { const n = readNumber(scaled[1]! + scaled[2]!); return n && { ...n, unit: scaled[2]! + scaled[3]!, value: minus && Number(n.value) ? `-${n.value}` : n.value } }
  const m = /^([-△▲+]?)\s*(新[台臺]幣|台幣|nt\$|ntd|twd|us\$|usd|rmb|cny|jpy|eur|hk\$|[$¥€£])?\s*([-△▲]?)\s*(\d+|\d{1,3}(?:,\d{3})+)(\.\d+)?\s*(\.?-)?\s*(%|[^\d\s%.,-][^\d%]*)?$/i.exec(s)
  if (!m) return null
  const [, before, money = '', after, whole, part = '', tail, unit = ''] = m
  // 元/月、次/分：每一段都是單位；$9,500/月 省略了元。
  if (unit && !/^\/hr$/i.test(unit) && !(money && /^\/(月|年|日|天|週|時|小時|人|次|件|個|坪|台|kg|h)$/i.test(unit)) && unit !== '%' && unit !== '年' && !(unit in TIMES) && !UNIT.test(unit.replace(/\/(月|年|日|天|週|時|小時|分|人|次|件|個|公斤|坪|台|kg|h)$/i, '')) && !(anyUnit && /^(?![a-z]$)/i.test(unit) && ANY_UNIT.test(unit))) return null
  // 耐用 5 年是數量，113 年是年份。
  if (unit === '年' && Number(whole) >= 100) return null
  if (/^0\d/.test(whole!)) return null
  // +20 是增加 20；很長的是電話。
  if (before === '+' && whole!.length > 7) return null
  if (/[-△▲]/.test(before! + after!) || tail === '-') minus = !minus
  // 6204-ZZ 是型號，1688- 才是負數。
  if (tail && unit) return null
  let digits = whole!.replaceAll(',', '') + part
  if (digits.replace('.', '').length > 30) return null
  const by = unit === '%' ? -2 : TIMES[unit] ?? 0
  if (by) digits = move(digits, by)
  return { value: (minus && Number(digits) !== 0 ? '-' : '') + digits, unit, money: /^(新[台臺]幣|台幣|nt\$|ntd|twd|\$)?$/i.test(money) ? '' : money.toUpperCase() }
}

// ---- 勾選 ----

const PAIRS = [['true', 'false'], ['yes', 'no'], ['y', 'n'], ['是', '否'], ['✓✔√☑✅vˇ★', '✗✘✕×╳xㄨ☐❌✖'], ['○◯〇●o', '×╳✗✕xㄨ'], ['■☑☒', '□☐']] as const
const has = (set: string, v: string) => (set.length > 1 && /[^a-z]/.test(set) && set.length !== 1 ? [...set].includes(v) : set === v)
const mark = (v: string) => plain(v).toLowerCase()

/** 這一欄用的是哪一組記號；不是勾選就是 null。 */
export function markPair(values: string[]) {
  const seen = [...new Set(values.map(mark))]
  if (!seen.length) return null
  const pair = PAIRS.find(([yes, no]) => seen.every((v) => has(yes, v) || has(no, v)))
  if (!pair) return null
  // 只有 x 或 o 時，可能是代號或血型。
  return seen.length === 1 && /^[xo×ㄨ╳]$/.test(seen[0]!) ? null : pair
}

/** 勾選的寫法；看不懂時是 null。 */
export function readMark(value: string): boolean | null {
  const v = mark(value)
  if (v === '1') return true
  if (v === '0') return false
  return PAIRS.some(([yes]) => has(yes, v)) ? true : PAIRS.some(([, no]) => has(no, v)) ? false : null
}
