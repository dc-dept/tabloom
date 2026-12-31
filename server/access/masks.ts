import type pg from 'pg'
import { COVERED, maskText } from '../../shared/access/mask.ts'
import type { Table } from '../../shared/types.ts'
import { quote } from '../db.ts'

// 遮住的欄位，資料庫不讓對方的帳號讀，所以原文連直接連線也讀不到。
// 畫面上遮過的樣子由這裡用管理者的連線讀出來、遮好才交出去；原文不離開這個檔案。

export type Masks = Map<string, Record<string, string | null>>
/** ids 一定要是對方用自己的權限讀到的，否則會透露他看不到的資料。 */
export type MaskReader = (table: Table, ids: string[]) => Promise<Masks>

export async function readMasks({ pool, schema }: { pool: pg.Pool; schema: string }, table: Table, ids: string[]): Promise<Masks> {
  const masked = table.masked!, pk = quote(table.primaryKey!)
  const type = table.fields.find((f) => f.primaryKey)!.pgType
  // 只有文字需要原文才遮得出來，其他的只要知道有沒有填。
  const columns = masked.map(({ name, kind }) => (kind === 'text' ? `r.${quote(name)}::text` : `case when coalesce(r.${quote(name)}::text, '') not in ('', '{}') then '' end`))
  const { rows } = await pool.query<(string | null)[]>({ text: `select r.${pk}::text, ${columns.join(', ')} from ${quote(schema)}.${quote(table.name)} r where r.${pk} = any($1::text[]::${type}[])`, values: [ids], rowMode: 'array' })
  return new Map(rows.map(([id, ...cells]) => [id!, Object.fromEntries(masked.map(({ name, kind }, i) => [name, cells[i] === null ? null : kind === 'text' ? maskText(kind, cells[i]!) || null : COVERED]))]))
}

/** 讀不到時整個遮住，不能因此看不到其他欄位。 */
export async function covered(read: MaskReader | null, table: Table, ids: string[]): Promise<Masks> {
  if (read) {
    try {
      return await read(table, [...new Set(ids)])
    } catch (e) {
      console.error(`無法產生遮住的內容：${(e as Error).message}`)
    }
  }
  return new Map(ids.map((id) => [id, Object.fromEntries(table.masked!.map((m) => [m.name, COVERED]))]))
}
