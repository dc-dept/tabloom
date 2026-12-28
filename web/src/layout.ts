import { useEffect, useState } from 'react'
import type { CellValue, ChartPick, Field, FieldKind, Filter, Row, RowPage, Table, ViewConfig } from '../../shared/types.ts'
import { useApi, type NewField } from './api.ts'

/** 表格以外的檢視（看板、日曆…）共用的介面。資料由元件自己用 useRows 讀取。 */
export interface LayoutProps {
  table: Table
  /** 版面依據的欄位，例如看板的狀態。 */
  by: Field
  /** 要顯示在卡片上的欄位，不含 by。 */
  fields: Field[]
  query: LayoutQuery
  onOpen: (row: Row) => void
  /** 打開新增表單，先填好部分內容。 */
  onAdd: (values: Record<string, CellValue>) => void
  /** 修改一筆，會記進復原紀錄。done 是完成後的提示。 */
  onChange: (row: Row, values: Record<string, CellValue>, done: string) => Promise<void>
  /** 調整這個檢視的設定；先只影響自己，存成檢視才會共用。 */
  onConfig: (patch: Partial<ViewConfig>) => void
}

interface LayoutQuery { config: ViewConfig; search: string; version: number }

export interface Layout {
  label: string
  hint: string
  /** 只看數字、不列出每一筆，所以不需要排序與隱藏欄位。 */
  summary?: boolean
  /** by 可以用的欄位類型，最適合的排在前面，以及怎麼向使用者說明。 */
  kinds: FieldKind[]
  by: string
  /** 沒有合適的欄位時，可以一起建立的欄位。 */
  starter?: NewField
  component: (props: LayoutProps) => React.ReactNode
}

/** 讀取符合目前篩選的資料；within 是版面自己的條件，例如看板的某一欄。 */
export function useRows(table: Table, { config, search, version }: LayoutQuery, within: Filter[], limit: number, picks?: ChartPick[]) {
  const api = useApi()
  const [page, setPage] = useState<RowPage | null>(null)
  const [error, setError] = useState('')
  const { match, filters, sorts } = config
  const key = JSON.stringify({ match, filters, sorts, search, within, picks, limit, offset: 0 })
  useEffect(() => {
    const abort = new AbortController()
    api.query(table.name, JSON.parse(key), abort.signal).then(
      (p) => { setPage(p); setError('') },
      (e: Error) => { if (!abort.signal.aborted) setError(e.message) })
    return () => abort.abort()
  }, [api, table, key, version])
  return { page, setPage, error }
}
