import type { CellValue } from '../../../shared/types.ts'
import { plusGap } from './next.ts'

/** 照原本的內容加減，不是都改成一樣。amount 是正數，方向另外選，才不必打負號。 */
export type Adjust =
  | { by: 'percent' | 'amount'; amount: string; down: boolean; /** 算完留幾位小數，負的是取到十位、百位。 */ digits: number }
  | { by: 'day' | 'week' | 'month' | 'year'; amount: string; down: boolean }

const NUMBER = /^(\d+)(?:\.(\d+))?$/
/** 填的數字；看不懂或是 0 就是 null。 */
export function amountOf(text: string): string | null {
  const t = text.normalize('NFKC').replace(/[\s,%]/g, '')
  return NUMBER.test(t) && Number(t) !== 0 ? t : null
}

/** 用整數計算，1.005 這樣的數字才不會因為小數誤差少進一位。 */
const scaled = (text: string, places: number) => {
  const [whole, part = ''] = text.replace('-', '').split('.')
  const n = BigInt(whole! + part.padEnd(places, '0'))
  return text.startsWith('-') ? -n : n
}
function round(n: bigint, places: number, digits: number): string {
  const unit = 10n ** BigInt(places - digits)
  const abs = n < 0n ? -n : n
  // 四捨五入；負數也是離零較遠的那一邊，和 Excel 相同。
  const kept = ((abs * 2n + unit) / (unit * 2n)) * unit
  const text = kept.toString().padStart(places + 1, '0')
  const out = `${text.slice(0, -places)}.${text.slice(-places)}`.replace(/\.?0+$/, '')
  return n < 0n && kept ? `-${out}` : out
}

/** 內容最多有幾位小數；都是整數時調整後也給整數。 */
export const digitsOf = (values: (CellValue | undefined)[]) => Math.min(6, Math.max(0, ...values.map((v) => String(v ?? '').match(/\.(\d*?)0*$/)?.[1]?.length ?? 0)))

/** 調整後的內容；原本沒有內容，或寫法看不懂就是 null，那一筆不動。 */
export function adjusted(value: CellValue | undefined, how: Adjust): string | null {
  const amount = amountOf(how.amount)
  if (value === null || value === undefined || value === '' || !amount) return null
  if (how.by === 'percent' || how.by === 'amount') {
    const text = String(value)
    if (!/^-?\d+(\.\d+)?$/.test(text)) return null
    const places = Math.max(8, text.split('.')[1]?.length ?? 0, amount.split('.')[1]?.length ?? 0)
    const n = scaled(text, places), a = scaled(amount, places)
    const sign = how.down ? -1n : 1n
    return how.by === 'amount' ? round(n + sign * a, places, how.digits)
      : round(n * (100n * 10n ** BigInt(places) + sign * a), places * 2 + 2, how.digits)
  }
  const n = Number(amount) * (how.down ? -1 : 1)
  if (!Number.isInteger(n) || typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) return null
  const moved = plusGap(value, how.by === 'day' ? { n, unit: 'day' } : how.by === 'week' ? { n: n * 7, unit: 'day' } : { n: how.by === 'year' ? n * 12 : n, unit: 'month' })
  return /^\d{4}-/.test(moved) ? moved : null
}
