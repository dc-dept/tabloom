import { withoutRefs } from '../../../shared/row/pictures.ts'
import { parseCsv, unescapeFormula } from '../../../shared/import/csv.ts'
import { type Field, type FieldKind, type Row } from '../../../shared/types.ts'
import { display, toLocalInput } from './format.ts'
import { isUpload } from '../row/pictures.tsx'
import type { Origin } from '../view/origin.ts'
import { writeXlsx } from '../../../shared/import/writeXlsx.ts'

/** 檔名不能有的字先拿掉，再讓瀏覽器下載。 */
export function saveFile(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name.replace(/[\\/:*?"<>|]/g, '')
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
  return a.download
}

/** 存成 Excel 檔；第一列是標題，kinds 決定每一欄存成文字、數字還是日期，origin 是「來源」那一頁。 */
export const saveSheet = (name: string, kinds: FieldKind[], [head, ...rows]: string[][], origin: Origin) => saveFile(writeXlsx(head!, kinds, rows, origin), `${name}.xlsx`)

/** 把幾筆資料存成 Excel 檔。 */
export function saveRows(name: string, fields: Field[], rows: Row[], origin: Origin) {
  const raw = (f: Field, r: Row) => {
    const v = r.values[f.name]
    if (f.kind === 'checkbox') return v ? 'TRUE' : 'FALSE'
    return f.kind === 'number' || f.kind === 'date' ? String(v ?? '') : f.kind === 'datetime' ? v ? toLocalInput(String(v)).replace('T', ' ') : '' : display(f, r)
  }
  return saveSheet(name, fields.map((f) => f.kind), [fields.map((f) => f.name), ...rows.map((r) => fields.map((f) => raw(f, r)))], origin)
}

export const isPlain = (f: Field) => !['number', 'checkbox', 'date', 'datetime'].includes(f.kind)
/** 做成真正的 Excel 檔，工號開頭的 0 與日期打開時才不會變掉；很大的檔案留成 CSV，免得瀏覽器記憶體不夠。 */
export async function excelFrom(csv: Blob, fields: Field[], origin: Origin): Promise<Blob> {
  const cells = csv.size < 30_000_000 ? parseCsv(await csv.text()) : null
  return cells && cells.length <= 1_000_000 ? writeXlsx(cells[0]!, fields.map((f) => f.kind), cells.slice(1).map((r) => r.map((c, i) => (isUpload(fields[i]!.kind) ? withoutRefs(c) : isPlain(fields[i]!) ? unescapeFormula(c) : c))), origin) : csv
}
