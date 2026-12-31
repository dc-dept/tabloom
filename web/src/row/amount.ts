import { isBorrowed, type Field, type Table } from '../../../shared/types.ts'
import type { DatabaseApi } from '../api.ts'

/** 金額怎麼算：這張表的數量，乘上單價；單價可能記在挑選的那張表裡。 */
export interface Amount { by: string; op: '*' | '-'; /** 加上去的欄位叫什麼。 */ name: string; /** 單價在這張表裡叫什麼；還沒帶出來時，是帶出來以後的名稱。 */ price: string; /** 還要先帶出來：從哪個連結帶哪個欄位。 */ from?: { link: string; table: string; field: string } }

const COUNT = /數量|[件份個台張箱盒包本組支瓶]數|^數$|人數|時數/, PRICE = /單價|價格|售價|定價|牌價|費率|時薪|日薪/
export const AMOUNT_NAME = /(小計|金額|總價|總額|合計)$/

/** 有數量也有單價，卻還沒有金額；看不出來就是 null。 */
export function amountOf(table: Table, tables: Table[]): Amount | null {
  if (!table.can.alter || table.fields.some((f) => f.formula || (f.kind === 'number' && AMOUNT_NAME.test(f.name)))) return null
  const by = table.fields.find((f) => f.kind === 'number' && !isBorrowed(f) && COUNT.test(f.name) && !PRICE.test(f.name))
  if (!by) return null
  const priced = (f: Field) => f.kind === 'number' && !f.formula && !f.rollup && PRICE.test(f.name)
  const own = table.fields.find(priced)
  if (own) return { by: by.name, op: '*', name: '金額', price: own.name }
  for (const link of table.fields) {
    if (link.kind !== 'link' || link.lookup) continue
    const from = tables.find((t) => t.name === link.linkTable), field = from?.fields.find((f) => priced(f) && !f.lookup)
    if (field) return { by: by.name, op: '*', name: '金額', price: table.fields.some((f) => f.name === field.name) ? `${link.name}的${field.name}` : field.name, from: { link: link.name, table: from!.name, field: field.name } }
  }
  return null
}

const LIMIT = /預算|額度|上限|配額|名額|應[收付]|可用/, USED = /[已花]|支出|使用|請款|核銷/
export const LEFT_NAME = /^(還?剩|餘)|[剩餘](下|餘|額|多少)?$/

/** 名額、上限這種，減掉已經來了幾筆，就是還能收幾個。 */
export const seatsIn = (table: Table) => table.fields.find((f) => f.kind === 'number' && !isBorrowed(f) && !f.formula && /名額|上限|容納|可坐|床位|配額/.test(f.name))
/** 名稱在問還剩幾個，不是有幾個。 */
export const ROOM_NAME = /剩|空位|缺額|餘額|還可以|還能/

/** 還剩幾個位子的欄位，0 就是不能再收了。 */
export const isRoom = (f: Field) => f.kind === 'number' && !!f.formula && ROOM_NAME.test(f.name) && /名額|位|床|缺額/.test(f.name)

/** 有預算，也有已經花掉的合計，卻還看不到剩多少。 */
export function leftOver(table: Table): Amount | null {
  if (!table.can.alter || table.fields.some((f) => f.kind === 'number' && LEFT_NAME.test(f.name))) return null
  const numbers = table.fields.filter((f) => f.kind === 'number' && !f.primaryKey && !f.formula)
  const limit = numbers.find((f) => !isBorrowed(f) && LIMIT.test(f.name))
  const used = limit && (numbers.find((f) => f.rollup?.total?.op === 'sum') ?? numbers.find((f) => f !== limit && !isBorrowed(f) && USED.test(f.name) && !LIMIT.test(f.name)))
  return used ? { by: limit.name, op: '-', name: '還剩多少', price: used.name } : null
}

/** 把單價帶出來，再加上算好的金額。 */
export async function addAmount(api: DatabaseApi, table: Table, { by, op, price, from }: Amount, name: string) {
  if (from) await api.setLookups(table.name, from.link, [...table.fields.flatMap((f) => (f.lookup?.link === from.link ? [f.lookup.field] : [])), from.field])
  return api.saveFormula(table.name, name, { first: by, steps: [{ op, field: price }] })
}
