import { useSyncExternalStore } from 'react'
import type { CellValue } from '../../../shared/types.ts'
import { privateStorage } from '../platform/hosted.ts'

/** 單筆資料填到一半、還沒儲存的內容。關掉、上一頁、重新整理或換到別張表都留著，直到存好或說不要了。 */
export interface Draft {
  db: string
  table: string
  /** 新增到一半的沒有編號。 */
  row: string | null
  title: string
  values: Record<string, CellValue>
  labels: Record<string, string | null>
  /** 開始填的時候原本的內容，用來看出這段時間有沒有別人改過。 */
  was: Record<string, CellValue>
}

// 只留在這個分頁，關掉分頁就沒有了。
const KEY = 'tabloom:drafts'
const read = (): Draft[] => { try { return JSON.parse(privateStorage.getItem(KEY) ?? '[]') as Draft[] } catch { return [] } }
let drafts = read()
/** 按了「繼續填」，等那張表打開後接著填。 */
let resuming: Draft | null = null
const listeners = new Set<() => void>()
const save = (next: Draft[]) => {
  drafts = next
  // 空間不夠時還在記憶體裡，換頁面不會不見。
  try { privateStorage.setItem(KEY, JSON.stringify(next)) } catch { /* 存不下就算了 */ }
  listeners.forEach((f) => f())
}
const same = (d: Draft, db: string, table: string, row: string | null) => d.db === db && d.table === table && d.row === row

export const draftOf = (db: string, table: string, row: string | null) => drafts.find((d) => same(d, db, table, row))
export const keepDraft = (draft: Draft) => save([...drafts.filter((d) => !same(d, draft.db, draft.table, draft.row)), draft].slice(-20))
export const dropDraft = (db: string, table: string, row: string | null) => { if (draftOf(db, table, row)) save(drafts.filter((d) => !same(d, db, table, row))) }
/** 換人登入時，不能留給下一個人；同一個人重新整理就留著。 */
export const draftsFor = (user: string) => {
  let last: string | null = null
  try { last = privateStorage.getItem(`${KEY}:user`); privateStorage.setItem(`${KEY}:user`, user) } catch { /* 沒有暫存空間 */ }
  if (last !== user) { resuming = null; save([]) }
}

/** 填到一半先去補另一筆的內容，補完要回到原本那一筆。 */
let aside: { table: string; row: string } | null = null
export const detour = (table: string, row: string) => { aside = { table, row } }
export const backFrom = (table: string, row: string) => { const is = aside?.table === table && aside.row === row; if (is) aside = null; return is }
export const draftsNow = () => drafts

export const resume = (draft: Draft) => { resuming = draft; listeners.forEach((f) => f()) }
export const resumed = (db: string, table: string) => {
  const found = resuming?.db === db && resuming.table === table ? resuming : null
  if (found) resuming = null
  return found
}

const subscribe = (f: () => void) => { listeners.add(f); return () => listeners.delete(f) }
export const useDrafts = () => useSyncExternalStore(subscribe, () => drafts)
export const useResuming = () => useSyncExternalStore(subscribe, () => resuming)
