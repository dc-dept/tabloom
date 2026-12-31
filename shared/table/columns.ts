import type { ColumnNews, FieldKind } from '../types.ts'

export const KIND_LABEL: Record<FieldKind, string> = {
  text: '單行文字', longtext: '多行文字', number: '數字', checkbox: '勾選（是或否）', date: '日期',
  datetime: '日期時間', select: '單選（從自己列的選項挑一個）', multi: '複選（可以挑好幾個選項）', person: '人員（只能挑有 tabloom 帳號的同事）', image: '圖片（上傳、拍照或貼上）', file: '附件（PDF、Word、規格書等檔案）', link: '從另一張表挑一筆', links: '從另一張表挑好幾筆', other: '其他（唯讀）', masked: '管理者把內容遮住了，只看得到一部分',
}

const short = (kind: FieldKind) => KIND_LABEL[kind].split('（')[0]!

/** 欄位怎麼變了；of 是要一起寫出來的表格。寫在「誰」後面也讀得通。 */
export function columnText({ how, was, name, kinds }: ColumnNews, of?: string) {
  const at = of === undefined ? '欄位' : `「${of}」的欄位`, on = of === undefined ? '欄位' : `「${of}」的`
  if (how !== 'changed') return `${how === 'added' ? '新增' : '刪除'}了${at}「${name}」`
  const kind = kinds && `從${short(kinds[0])}換成${short(kinds[1])}`
  return was !== name ? `把${on}「${was}」改名成「${name}」${kind ? `，並${kind}` : ''}` : `把${on}「${name}」${kind}`
}
