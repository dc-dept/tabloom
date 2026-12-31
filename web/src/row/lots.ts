import type { Row } from '../../../shared/types.ts'

/** 照順序每幾筆編一號的欄位，例如尾牙的桌次、健檢的梯次。 */
export const LOT_NAME = /桌次|桌號|第幾[桌組梯車隊]|[組隊車班桌]別$|組次|梯次|車次|分[組桌隊車]$/
/** 第一組寫成什麼；數字欄只寫號碼。 */
export const lotStart = (name: string, number: boolean) => { const unit = /[桌組梯車隊班]/.exec(name)?.[0]; return number || !unit ? '1' : `第 1 ${unit}` }
/** 接著的每一組，只有第一個號碼往上加。 */
export const lotText = (start: string, i: number) => start.replace(/\d+/, (n) => String(Number(n) + i).padStart(n.length, '0'))
/** 照順序每 size 筆放一起；together 是先把同樣的（例如同部門）排在一起，先出現的在前面。 */
export function lotsOf(rows: Row[], size: number, together: string | null): Row[][] {
  const key = (r: Row) => String(r.values[together!] ?? '')
  const order = together === null ? rows : [...new Set(rows.map(key))].flatMap((k) => rows.filter((r) => key(r) === k))
  return Array.from({ length: Math.ceil(order.length / size) }, (_, i) => order.slice(i * size, (i + 1) * size))
}
