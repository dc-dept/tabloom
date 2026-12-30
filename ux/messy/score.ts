// 用標準答案檢查讀到的結果。
import type { EditableKind } from '../../shared/types.ts'
import type { Case } from './cases.ts'
import { big5, toCsv, toTsv, toXlsx } from './write.ts'

/** values 是存進資料庫的樣子；undefined 是不符合類型、會變成空白。told 是畫面上告訴使用者的全部文字。 */
export interface Got { header: string[]; kinds: EditableKind[]; values: (string | null | undefined)[][]; told: string }
export interface Score { name: string; right: boolean; why: string[]; /** 沒有讀進來，也沒有告訴使用者。 */ lost: string[] }

export type Input = { bytes: Uint8Array<ArrayBuffer> } | { text: string }
export function input(c: Case): Input {
  if (c.as === 'xlsx') return { bytes: new Uint8Array(toXlsx(c.sheets)) }
  if (c.as === 'paste') return { text: toTsv(c.sheet) }
  const text = toCsv(c.sheet, c.as === 'semicolon' ? ';' : ',')
  return { bytes: new Uint8Array(c.as === 'big5' ? big5(text) : c.as === 'utf16' ? Buffer.from(`\ufeff${text}`, 'utf16le') : Buffer.from(text)) }
}

const long = (k: EditableKind | undefined) => (k === 'longtext' ? 'text' : k)
/** 只比內容，不管寫法：找遺失的資料時，不因為格式不同就算遺失。 */
const bare = (s: string) => s.normalize('NFKC').replace(/[\s,]+/g, '')

export function score(c: Case, got: Got | { failed: string }): Score {
  const why: string[] = [], lost: string[] = []
  const { want } = c.sheet
  if ('failed' in got) return { name: c.name, right: false, why: [got.failed], lost }
  // 沒有放到答案裡的內容：讀進去或說出來都可以。
  const everything = bare([got.header, ...got.values].flat().filter(Boolean).join('\n') + got.told)
  for (const x of c.extras) if (!everything.includes(bare(x))) lost.push(x)
  if (got.header.join('|') !== want.header.join('|')) why.push(`欄位名稱是 ${got.header.join('|')}，應該是 ${want.header.join('|')}`)
  if (got.values.length !== want.rows.length) why.push(`有 ${got.values.length} 筆，應該有 ${want.rows.length} 筆`)
  want.kinds.forEach((k, i) => { if (long(got.kinds[i]) !== long(k)) why.push(`「${want.header[i]}」是 ${got.kinds[i]}，應該是 ${k}`) })
  let shown = 0
  want.rows.forEach((r, i) => r.forEach((v, j) => {
    const g = got.values[i]?.[j]
    if (g === v || want.kinds[j] === 'number' && g && v && Number(g) === Number(v)) return
    if (shown++ < 3) why.push(`第 ${i + 1} 筆「${want.header[j]}」是 ${JSON.stringify(g)}，應該是 ${JSON.stringify(v)}`)
    // 民國 113/5/1 讀成文字不算遺失；整格不見才算。
    if (v !== null && g === null && !everything.includes(bare(v))) lost.push(v)
  }))
  return { name: c.name, right: why.length === 0 && lost.length === 0, why, lost }
}
