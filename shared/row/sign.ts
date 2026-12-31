import type { Table } from '../types.ts'

/** 貼在整張表上的告示，例如「盤點中，數量先別引用」；過了 until 那一天就自動拿掉。 */
export interface SignInput {
  text: string
  /** 貼到哪一天，包含那一天。 */
  until: string
  /** 請大家改看的另一張表。看不到那張表的人不會知道有它。 */
  instead?: string
}
export interface Sign extends SignInput { /** 真正拿掉的時間：貼的人那裡，那一天結束的時候。 */ ends: string; at: string; by: string | null }

/** 最久貼一年；一直都對的事應該寫成說明。 */
export const SIGN_DAYS = 366
export const SIGN_LENGTH = 120

/** 先備好的說法，選了還能改。 */
export const SIGNS: { name: string; text: string; /** 要選另一張表。 */ instead?: true }[] = [
  { name: '盤點中', text: '盤點中，數量先別引用' },
  { name: '整理中', text: '正在整理，內容先別引用' },
  { name: '還沒定案', text: '數字還沒定案，先別引用' },
  { name: '有問題', text: '內容有錯，正在修正' },
  { name: '快要改了', text: '這張表快要調整，用到的人請先留意' },
  { name: '改看另一張', text: '這裡不再更新，請改看另一張表', instead: true },
]

export const isUp = (sign: Sign) => Date.parse(sign.ends) > Date.now()

/** 看這張表時該知道的告示：它自己的，以及內容帶過來、統計過來的那些表的。 */
export function signsFor(table: Table, tables: readonly Table[]): { table: string; sign: Sign }[] {
  const from = table.fields.flatMap((f) => [f.rollup?.table, f.cell?.table, f.lookup && table.fields.find((x) => x.name === f.lookup!.link)?.linkTable])
  return [...new Set([table.name, ...from])].flatMap((name) => {
    const sign = name === table.name ? table.sign : tables.find((t) => t.name === name)?.sign
    return name && sign && isUp(sign) ? [{ table: name, sign }] : []
  })
}
