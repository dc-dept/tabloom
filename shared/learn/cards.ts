// 名片記哪些欄位：範本與 AI 幫忙建的都照這一份，才不會各記各的。
import type { EditableKind } from '../table/kinds.ts'

/** 印在名片上的。每張印的不一樣，所以常見的各一欄，其餘放「其他資訊」。 */
export const CARD_FIELDS = {
  姓名: 'text', 公司: 'text', 職稱: 'text', 手機: 'text', 電話: 'text', Email: 'text', 地址: 'text', 網站: 'text', 名片圖: 'image', 背面: 'image', 其他資訊: 'longtext',
} as const satisfies Record<string, EditableKind>
