import type { Result, Scope, Why, Worked } from './recipe.ts'

// 數字怎麼說，網頁與 AI 說的一樣。

export const WHY: Record<Why, string> = { none: '沒有符合的資料', zero: '除數是 0，算不出來', blank: '有資料，但有些都沒有填，算不出來' }
/** 加上千分位；很長的數字不轉成浮點數，才不會失真。 */
export function numberOf(value: string) {
  const [, sign, whole, rest = ''] = /^(-?)(\d+)(\.\d+)?$/.exec(value) ?? [null, '', value, '']
  return `${sign}${whole!.replace(/\B(?=(\d{3})+$)/g, ',')}${rest}`
}
/** 相除會有很多位小數：百分比只寫一位，其他最多四位。完整的在 value。 */
const short = (value: string) => { const [whole, part = ''] = value.split('.'); return part.length <= 4 ? value : `${whole}.${part.slice(0, 4)}`.replace(/\.?0+$/, '') }
export const valueOf = ({ value, why }: Worked, unit: string, percent?: boolean) => (value === null ? WHY[why ?? 'none'] : `${numberOf(percent ? String(Number(Number(value).toFixed(1))) : short(value))}${percent ? '%' : unit && ` ${unit}`}`)

const before = (day: string) => new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10)
/** 結束的那一天不包含，說的時候寫前一天。剛好一個月或一年時寫得短一點。 */
export function spanOf({ from, until }: Scope) {
  const last = until === undefined ? undefined : before(until)
  if (from !== undefined && until !== undefined && last !== undefined) {
    const [y, m, d] = from.split('-').map(Number) as [number, number, number], next = (months: number) => new Date(Date.UTC(y, m - 1 + months, 1)).toISOString().slice(0, 10)
    if (d === 1 && until === next(1)) return `${y} 年 ${m} 月`
    if (d === 1 && m === 1 && until === next(12)) return `${y} 年`
    return from === last ? from : `${from} 到 ${last}`
  }
  return from !== undefined ? `${from} 起` : last !== undefined ? `到 ${last}` : ''
}
export const leftText = ({ left }: Pick<Result, 'left'>) => left.map((l) => `「${l.table}」有 ${numberOf(String(l.count))} 筆沒有填「${l.field}」，沒有算進去`)
