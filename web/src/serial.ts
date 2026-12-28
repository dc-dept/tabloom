/** 文號、單號這類接著編的號碼。 */
export interface Serial { /** 數字前面的部分，已經換成今年或這個月。 */ prefix: string; width: number; /** 下一個數字。 */ next: number }

const two = (n: number) => String(n).padStart(2, '0')

/** 「收-2026-041」拆成「收-2026-」和「041」；「PO202612003」的年月算在前面。 */
function parts(value: string): { prefix: string; digits: string } | null {
  const m = /^(.*?)(\d+)$/.exec(value.trim())
  if (!m) return null
  const [, head, digits] = m as unknown as [string, string, string]
  const month = digits.length >= 9 ? /^20\d\d(?:0[1-9]|1[0-2])/.exec(digits) : null
  const lead = month?.[0].length ?? (digits.length >= 7 && /^20\d\d/.test(digits) ? 4 : 0)
  return { prefix: head + digits.slice(0, lead), digits: digits.slice(lead) }
}

/** 年或月寫在前面時，到了新的一年（月）就從 1 重新編。 */
function rolled(prefix: string, today: string): string {
  const [y, m] = today.split('-').map(Number) as [number, number]
  const month = /(20\d\d)([-/]?)(0[1-9]|1[0-2])(\D*)$/.exec(prefix)
  if (month) return prefix.slice(0, month.index) + (`${month[1]}${month[3]}` < `${y}${two(m)}` ? `${y}${month[2]}${two(m)}` : `${month[1]}${month[2]}${month[3]}`) + month[4]
  const year = /(?<!\d)(20\d\d|1[0-4]\d)(\D*)$/.exec(prefix)
  if (!year) return prefix
  const now = year[1]!.length === 4 ? y : y - 1911
  return prefix.slice(0, year.index) + (Number(year[1]) < now ? now : year[1]) + year[2]
}

/** 從已經有的號碼（新的在前面）看出規律；看不出來就是 null，不猜。 */
export function serialOf(values: string[], today: string): Serial | null {
  const read = values.map(parts)
  const first = read[0]
  if (values.length < 3 || !first) return null
  // 前面多半不一樣的是分類代碼，全都沒有共同的寫法就不是流水號。
  const shape = (p: string) => p.replace(/\d+/g, '9')
  if (read.filter((r) => r && shape(r.prefix) === shape(first.prefix)).length < values.length * 0.8) return null
  const same = read.filter((r) => r?.prefix === first.prefix).map((r) => Number(r!.digits))
  // 每個號碼只用一次、差不多連著，才是接著編的；分機、統編不是。
  const all = read.flatMap((r) => (r && shape(r.prefix) === shape(first.prefix) ? [`${r.prefix}${Number(r.digits)}`] : []))
  if (new Set(all).size < all.length * 0.95) return null
  const max = Math.max(...same), min = Math.min(...same)
  if (!Number.isSafeInteger(max) || max - min + 1 > same.length * 1.5 + 5) return null
  const prefix = rolled(first.prefix, today)
  return { prefix, width: first.digits.length, next: prefix === first.prefix ? max + 1 : 1 }
}

/** 交給伺服器，號碼剛被用掉時從最後一號接著編。 */
export const numberingOf = ({ field, code: { prefix, width } }: { field: string; code: Serial }) => ({ field, prefix, width })

export const codeAt = ({ prefix, width, next }: Serial, i = 0) => prefix + String(next + i).padStart(width, '0')

/** 名稱看起來是接著編的號碼。 */
export const isSerialName = (name: string) => /號$|編號|^(no|id|code)\.?$|serial|number$/i.test(name) && !/電話|手機|分機|統一編號|傳真|車號|車牌|帳號|門號|型號|座號|批號|身分|房號|樓號|尺寸|貨號|料號/.test(name)
