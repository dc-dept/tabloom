import type { ReactNode } from 'react'
import { createContext, useContext, useEffect, useState } from 'react'
import type { Arrangement, CellValue, Change, ChartPick, Field, FieldKind, Filter, Row, RowPage, Table, ViewConfig } from '../../../shared/types.ts'
import { useApi, type NewField } from '../api.ts'
import type { Aim } from '../row/history.ts'

/** 改完後可以接著做的事，例如後面的工作也一起延後。 */
export interface FollowUp { why: string; text: string; update: { id: string; values: Record<string, CellValue>; /** 預期的目前內容；同事改過的就跳過，不蓋掉。 */ expect?: Record<string, CellValue> }[]; done: string }

/** 在圖或報告上改一張表的資料，會記進復原紀錄；沒有存成時回傳 false。 */
export type Edit = (table: Table, change: { update: FollowUp['update']; spoken?: boolean } | { insert: Record<string, CellValue> }, done: string, /** 改完可以接著按的。 */ also?: FollowUp) => Promise<boolean>

/** 表格以外的檢視（看板、日曆…）共用的介面。資料由元件自己用 useRows 讀取。 */
export interface LayoutProps {
  /** 報告定時送出的按鈕。 */
  delivery?: ReactNode
  table: Table
  /** 版面依據的欄位，例如看板的狀態。free 的版面可能沒有。 */
  by: Field
  /** 要顯示在卡片上的欄位，不含 by。 */
  fields: Field[]
  query: LayoutQuery
  onOpen: (row: Row) => void
  /** 打開新增表單，先填好部分內容。 */
  onAdd: (values: Record<string, CellValue>) => void
  /** 修改一筆，會記進復原紀錄。done 是完成後的提示。 */
  onChange: (row: Row, values: Record<string, CellValue>, done: string, next?: FollowUp) => Promise<void>
  /** 復原上一步；沒有可以復原的就是 null。 */
  onUndo?: (() => void) | null
  /** 報告裡可以有別張表的資料，所以要說是哪一張。 */
  onEdit?: Edit
  /** 等自己正在存、正在復原的都做完，回傳有沒有等到。 */
  settled?: () => Promise<boolean>
  /** 調整後直接存起來，大家都看到；正在試別的調整時和 onConfig 一樣只影響自己。 */
  onShare?: (patch: Partial<ViewConfig>, /** 另外做了什麼，寫在訊息最前面。 */ said?: string) => void | Promise<void>
  /** 這個畫面需要一個新的欄位；不能調整欄位時是 null。 */
  onNewField?: ((field: NewField) => Promise<string | null>) | null
  /** 先畫圖再有資料：建立一張計畫表；不能建立表格時是 null。 */
  onNewPlan?: (() => void) | null
  /** 自己寫進去的（例如寬表的格子），記進復原紀錄；有 text 才顯示訊息。 */
  onWritten?: (undo: Change | null, text: string | null) => void
  /** 正在寫入：復原要等它寫完，才知道要還原哪一個。 */
  onWriting?: (done: Promise<void>) => void
  /** 表格自己的設定改了（例如哪幾欄寫在同一格），再讀一次。 */
  onReload?: () => Promise<void>
  /** 沒有存成，或沒有全部放進去。 */
  onTrouble?: (text: string) => void
  /** 欄寬，調整後直接存起來。 */
  widths?: Record<string, number>
  onWidths?: (widths: Record<string, number>) => void
  /** 一次改好幾筆，復原時一起復原。 */
  onShift: (update: FollowUp['update'], done: string, also?: FollowUp) => Promise<void>
  /** 調整這個檢視的設定；先只影響自己，存成檢視才會共用。 */
  onConfig: (patch: Partial<ViewConfig>) => void
  /** 這個檢視的名稱。 */
  name: string
  /** 現在的樣子還沒有存起來。 */
  dirty?: boolean
  /** 這個資料庫看得到的所有表格。 */
  tables: Table[]
  /** 有些內容用到他看不到的欄位，已經拿掉。 */
  less?: boolean
  /** aim 是只看其中哪幾筆，例如報告上那個數字算的。 */
  onVisit: (table: string, view?: string, aim?: Aim) => void
  /** 新增一張圖並放進這個報告；不能調整時是 null。 */
  onNewChart: (() => void) | null
  /** 只列符合條件的清單：存成那張表的檢視，並放進這個報告。 */
  onNewList?: (table: string, name: string, filter: Filter) => Promise<void>
  /** 正要印在紙上：一次看到全部，圖片都要讀完。 */
  paper?: boolean
}

interface LayoutQuery { config: ViewConfig; search: string; version: number; /** 圖表另外一定要符合的條件，例如報告只看某個月。 */ within?: Filter[] }

export interface Layout {
  label: string; /** 大家更常叫的名字。 */ also?: string
  hint: string
  /** 只看數字、不列出每一筆，所以不需要排序與隱藏欄位。 */
  summary?: boolean
  /** 可以印在紙上；值是紙的方向。報告自己處理列印。 */
  paper?: 'portrait' | 'landscape'
  /** 可以不選欄位；文字是不選時的說明。 */
  free?: string
  /** 一筆一張卡片，選的是卡片上放什麼，不是隱藏哪一欄。 */
  cards?: boolean
  /** 不是看這張表的資料，所以沒有篩選、搜尋與筆數。 */
  page?: boolean
  /** 調整後先只影響自己，按了「更新」大家才看到。 */
  drafts?: boolean
  /** 依據的欄位在畫面裡自己選，上面不必再放一個。 */
  own?: boolean
  /** 電腦上選好以後，依據的欄位收進畫面自己的「設定」。 */
  tucks?: boolean
  /** by 可以用的欄位類型，最適合的排在前面，以及怎麼向使用者說明。 */
  kinds: FieldKind[]
  by: string
  /** 沒有合適的欄位時，可以一起建立的欄位。 */
  starter?: NewField
  component: (props: LayoutProps) => React.ReactNode
}

/** 有人改過資料時加一，報告裡的每一塊都重新讀。 */
export const Again = createContext(0)

/** 讀取符合目前篩選的資料；within 是版面自己的條件，例如看板的某一欄，null 表示不必讀。 */
export function useRows(table: Table, { config, search, version }: LayoutQuery, within: Filter[] | null, limit: number, picks?: ChartPick[], totals?: Arrangement['totals']) {
  const api = useApi()
  const [page, setPage] = useState<RowPage | null>(null)
  const [error, setError] = useState('')
  const [got, setGot] = useState(''), [at, setAt] = useState('')
  const again = useContext(Again)
  const { match, filters, sorts } = config
  const turn = `${version} ${again}`, key = JSON.stringify({ match, filters, sorts, search, within, picks, totals, limit, offset: 0 })
  useEffect(() => {
    if (!within) return setPage(null)
    const abort = new AbortController()
    api.query(table.name, JSON.parse(key), abort.signal).then(
      (p) => { setPage(p); setGot(key); setAt(turn); setError('') },
      (e: Error) => { if (!abort.signal.aborted) { setAt(turn); setError(e.message) } })
    return () => abort.abort()
  }, [api, table, key, version, again])
  /** 現在就再讀一次，存之前確認同事有沒有剛改過。 */
  const read = () => api.query(table.name, JSON.parse(key))
  return { page, setPage, error, read, /** 手上的資料就是現在要的那一份，不是換條件之前的。 */ fresh: got === key, /** 改完、復原完要重讀的，已經讀回來了。 */ calm: at === turn }
}
