import { useCallback, useState } from 'react'
import type { Change, ChangeResult } from '../../shared/types.ts'
import { useApi } from './api.ts'

const LIMIT = 100
interface Stacks { undo: Change[]; redo: Change[] }
// 放在元件之外，切換檢視或表格再回來仍然可以復原。
const stacks = new Map<string, Stacks>()

const stackOf = (db: string, table: string) => {
  const key = JSON.stringify([db, table])
  if (!stacks.has(key)) stacks.set(key, { undo: [], redo: [] })
  return stacks.get(key)!
}

/** 在別的畫面改了這張表：先記下來，打開表格時顯示訊息，並且可以復原。 */
let arrival: { place: string; text: string; undo: boolean } | null = null
export function arrive(db: string, table: string, undo: Change | null, text: string) {
  if (undo) {
    const s = stackOf(db, table)
    s.redo.length = 0
    s.undo.push(undo)
  }
  arrival = { place: JSON.stringify([db, table]), text, undo: undo !== null }
}
export const arrivalAt = (db: string, table: string) => (arrival?.place === JSON.stringify([db, table]) ? arrival : null)
export const clearArrival = (db: string, table: string) => { if (arrivalAt(db, table)) arrival = null }

/** 某張表的修改紀錄。所有會改動資料的操作都經過這裡，才能復原。 */
export function useHistory(db: string, table: string) {
  const api = useApi()
  const [, render] = useState(0)
  const s = stackOf(db, table)

  const push = (to: Change[], undo: Change | null) => {
    if (undo && Object.values(undo).some((v) => v.length)) to.push(undo)
    if (to.length > LIMIT) to.shift()
    render((n) => n + 1)
  }
  /** 記下已經完成的修改。 */
  const record = useCallback((undo: Change | null) => { s.redo.length = 0; push(s.undo, undo) }, [s])
  const apply = useCallback(async (change: Change) => {
    const result = await api.change(table, change)
    record(result.undo)
    return result
  }, [api, table, record])

  const step = async (from: Change[], to: Change[]): Promise<ChangeResult | null> => {
    const change = from.pop()
    if (!change) return null
    // 失敗的那一步直接丟掉，例如欄位已經刪除，否則會一直卡在同一步。
    render((n) => n + 1)
    const result = await api.change(table, change)
    push(to, result.undo)
    return result
  }
  return {
    apply, record,
    undo: s.undo.length ? () => step(s.undo, s.redo) : null,
    redo: s.redo.length ? () => step(s.redo, s.undo) : null,
  }
}
export type History = ReturnType<typeof useHistory>
