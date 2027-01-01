// 打開使用者選的檔案：Excel 或 CSV，回傳每一張工作表。前後端都能用。
import { parseCsvLines } from './csv.ts'
import { mendCsv } from './mend.ts'
import { openOds } from './ods.ts'
import { tidy, type Grid, type Note } from './tidy.ts'
import { openExcelXml, openHtml } from './webpage.ts'
import { openXls } from './xls.ts'
import { ORIGIN } from './writeXlsx.ts'
import { isOldExcel, isZip, openXlsx, type Sheet, type SheetData } from './xlsx.ts'

/** 去掉空白的列與欄，記得原本的位置。 */
export function toGrid(all: string[][]): Grid {
  const lines = all.flatMap((r, i) => (r.some((c) => c.trim() !== '') ? [i] : []))
  const used = new Set<number>()
  for (const l of lines) all[l]!.forEach((c, i) => { if (c.trim() !== '') used.add(i) })
  const columns = [...used].sort((a, b) => a - b)
  return { rows: lines.map((l) => columns.map((c) => all[l]![c] ?? '')), lines, columns }
}

/** 台灣的 Excel 存 CSV 時常用 Big5，所以不是 UTF-8 時改用 Big5 讀。 */
export function decode(bytes: Uint8Array<ArrayBuffer>) {
  const [a, b] = bytes
  if (a === 0xff && b === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (a === 0xfe && b === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('big5').decode(bytes)
  }
}

/** 從 tabloom 下載的檔案多了一頁「來源」，改完再匯入時不算一張工作表。 */
async function withoutOrigin(sheets: Sheet[]) {
  const at = sheets.findIndex((s) => s.name === ORIGIN.sheet)
  if (at < 1) return sheets
  const { rows } = await sheets[at]!.read()
  return rows[0]?.[0] === ORIGIN.title ? sheets.toSpliced(at, 1) : sheets
}

export async function openBook(bytes: Uint8Array<ArrayBuffer>, name: string): Promise<Sheet[]> {
  if (isZip(bytes)) return withoutOrigin(await openOds(bytes) ?? await openXlsx(bytes))
  if (isOldExcel(bytes)) return openXls(bytes)
  const text = decode(bytes)
  // 有些系統下載的 .xls 其實是網頁，或是 Excel 2003 的 XML。
  if (/^\uFEFF?\s*<\?xml[\s\S]{0,2000}urn:schemas-microsoft-com:office:spreadsheet/i.test(text)) return openExcelXml(text)
  if (/^\uFEFF?\s*<(!doctype|!--|html|\?xml|head|meta|table|style|div)\b/i.test(text)) return openHtml(text, name)
  const { rows, told } = mendCsv(parseCsvLines(text))
  return [{ name, read: async () => ({ ...toGrid(rows), told, uncalculated: 0 }) }]
}

/** 第一張像表格的工作表；只有一欄的常是說明，藏起來的常是舊資料，沒有別張時才用。 */
export async function firstSheet(sheets: Sheet[]): Promise<{ index: number; data: SheetData }> {
  let cover: { index: number; data: SheetData; cells: number } | null = null
  let spare: { index: number; data: SheetData } | null = null
  for (const [index, sheet] of sheets.entries()) {
    const data = await sheet.read()
    if (data.rows.length < 2) continue
    if (data.rows[0]!.length > 1 && !sheet.hidden && tidy(data).rows.length) {
      const cells = data.rows.flat().filter(Boolean).length
      // 兩欄的封面（期間、製表人）或只寫了幾個字的平面圖，後面有大得多的工作表時，用後面那一張。
      if (cover && cells < cover.cells * 4) continue
      if (cover || data.rows[0]!.length > 2 && cells > 9 || sheets.slice(index + 1).every((s) => s.hidden)) return { index, data }
      cover = { index, data, cells }
      continue
    }
    if (!spare || sheets[spare.index]!.hidden && !sheet.hidden) spare = { index, data }
  }
  if (cover) return { index: cover.index, data: cover.data }
  if (!spare) throw new Error('檔案裡沒有資料。要有一列欄位名稱，資料從下一列開始。')
  return spare
}

/** 這次沒有匯入的工作表。 */
export function otherSheets(sheets: Sheet[], index: number): Note[] {
  const others = sheets.filter((_, i) => i !== index)
  return others.length ? [{ text: `這次只匯入「${sheets[index]!.name}」。其他工作表沒有放進來：${others.map((s) => `「${s.name}」${s.hidden ? '（在 Excel 裡是隱藏的）' : ''}`).join('、')}。` }] : []
}
