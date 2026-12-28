import { isBorrowed, type Field, type Table } from '../../shared/types.ts'
import type { DatabaseApi } from './api.ts'

/** 金額怎麼算：這張表的數量，乘上單價；單價可能記在挑選的那張表裡。 */
export interface Amount { by: string; /** 單價在這張表裡叫什麼；還沒帶出來時，是帶出來以後的名稱。 */ price: string; /** 還要先帶出來：從哪個連結帶哪個欄位。 */ from?: { link: string; table: string; field: string } }

const COUNT = /數量|[件份個台張箱盒包本組支瓶]數|^數$|人數|時數/, PRICE = /單價|價格|售價|定價|牌價|費率|時薪|日薪/
export const AMOUNT_NAME = /(小計|金額|總價|總額|合計)$/

/** 有數量也有單價，卻還沒有金額；看不出來就是 null。 */
export function amountOf(table: Table, tables: Table[]): Amount | null {
  if (!table.can.alter || table.fields.some((f) => f.formula || (f.kind === 'number' && AMOUNT_NAME.test(f.name)))) return null
  const by = table.fields.find((f) => f.kind === 'number' && !isBorrowed(f) && COUNT.test(f.name) && !PRICE.test(f.name))
  if (!by) return null
  const priced = (f: Field) => f.kind === 'number' && !f.formula && !f.rollup && PRICE.test(f.name)
  const own = table.fields.find(priced)
  if (own) return { by: by.name, price: own.name }
  for (const link of table.fields) {
    if (link.kind !== 'link' || link.lookup) continue
    const from = tables.find((t) => t.name === link.linkTable), field = from?.fields.find((f) => priced(f) && !f.lookup)
    if (field) return { by: by.name, price: table.fields.some((f) => f.name === field.name) ? `${link.name}的${field.name}` : field.name, from: { link: link.name, table: from!.name, field: field.name } }
  }
  return null
}

/** 把單價帶出來，再加上算好的金額。 */
export async function addAmount(api: DatabaseApi, table: Table, { by, price, from }: Amount, name: string) {
  if (from) await api.setLookups(table.name, from.link, [...table.fields.flatMap((f) => (f.lookup?.link === from.link ? [f.lookup.field] : [])), from.field])
  return api.saveFormula(table.name, name, { first: by, steps: [{ op: '*', field: price }] })
}
