import type { FieldKind } from '../../shared/types.ts'
import { writeXlsx } from '../../shared/writeXlsx.ts'

/** 檔名不能有的字先拿掉，再讓瀏覽器下載。 */
export function saveFile(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name.replace(/[\\/:*?"<>|]/g, '')
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
  return a.download
}

/** 存成 Excel 檔；第一列是標題，kinds 決定每一欄存成文字、數字還是日期。 */
export const saveSheet = (name: string, kinds: FieldKind[], [head, ...rows]: string[][]) => saveFile(writeXlsx(head!, kinds, rows), `${name}.xlsx`)
