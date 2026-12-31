import type { ColumnNews } from '../types.ts'
import { KINDS, type FieldKind } from './kinds.ts'

const short = (kind: FieldKind) => KINDS[kind].label.split('（')[0]!

/** 欄位怎麼變了；of 是要一起寫出來的表格。寫在「誰」後面也讀得通。 */
export function columnText({ how, was, name, kinds }: ColumnNews, of?: string) {
  const at = of === undefined ? '欄位' : `「${of}」的欄位`, on = of === undefined ? '欄位' : `「${of}」的`
  if (how !== 'changed') return `${how === 'added' ? '新增' : '刪除'}了${at}「${name}」`
  const kind = kinds && `從${short(kinds[0])}換成${short(kinds[1])}`
  return was !== name ? `把${on}「${was}」改名成「${name}」${kind ? `，並${kind}` : ''}` : `把${on}「${name}」${kind}`
}
