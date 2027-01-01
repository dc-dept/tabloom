// 原檔：使用者傳上來的檔案，照原樣留著。資料以表格為準，原檔用來查當初的依據。前後端共用。

/** 一個檔案最多多大。 */
export const MAX_ORIGINAL = 20 * 1024 * 1024

/** picture 是圖片，sheet 是一格一格的，words 是文件，other 是讀不懂的，只留著。 */
export type OriginalKind = 'picture' | 'sheet' | 'words' | 'other'
/** waiting 還在讀，empty 是讀了但沒有文字（例如掃描的 PDF），failed 是打不開。 */
export type Reading = 'waiting' | 'done' | 'empty' | 'failed'

export interface Original {
  id: string
  name: string
  size: number
  at: string
  kind: OriginalKind
  read: Reading
  /** 讀不出來的原因，或只讀了一部分。 */
  said?: string
  /** 放進了哪些表，各幾筆；看不到的不列。 */
  tables: { name: string; rows: number }[]
  mine: boolean
  by: string | null
  /** 能不能下載整份、看全文。 */
  whole: boolean
  /** 原檔清掉的時間；資料還在表裡。 */
  cleared?: string
}
export interface Shelf { files: Original[]; /** 這個人用了多少、最多多少。 */ used: number; most: number }
/** 原檔裡的一段。title 是工作表名稱或第幾頁，head 是那張工作表的欄位名稱。 */
export interface Piece { title: string; head?: string; body: string }
export interface Found {
  file: { id: string; name: string; at: string; whole: boolean; cleared?: true }
  title: string
  text: string
  /** 用字找到的，還是意思相近。 */
  by: 'words' | 'meaning'
  /** 這一段放進了哪幾筆；沒有就是整份檔案裡的一段。 */
  rows: { table: string; id: string }[]
}
/** 一筆資料當初是從哪份檔案來的。 */
export interface Basis { id: string; name: string; at: string; by: string | null; quote: string | null; whole: boolean; /** 是圖，而且打得開。 */ picture?: true; cleared?: true }

export const kindOfFile = (name: string): OriginalKind =>
  /\.(png|jpe?g|gif|webp)$/i.test(name) ? 'picture' : /\.(xlsx|xlsm|xls|ods|csv|tsv)$/i.test(name) ? 'sheet' : /\.(pdf|docx|pptx|txt|md|html?|eml|log|json)$/i.test(name) ? 'words' : 'other'

/** AI 在圖片與附件欄位寫「檔案:12」，代表那一份原檔。 */
export const fileWord = (v: unknown) => (typeof v === 'string' ? /^\s*(?:檔案|file)\s*[:：#]?\s*(\d{1,18})\s*$/i.exec(v)?.[1] ?? null : null)
