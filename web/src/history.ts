import { useCallback, useState } from 'react'
import type { Change, ChangeResult, Filter, LinkBack, SplitBack, Total } from '../../shared/types.ts'
import { useApi } from './api.ts'

const LIMIT = 100
/** split 是把拆開的表格整次改回去，link 是改回自己打字的欄位接回原本挑的（was 是當時一起改掉的名稱）；這兩種不能重做。 */
export type Step = Change & { split?: SplitBack; link?: LinkBack }
interface Stacks { undo: Step[]; redo: Step[]; /** 還在存的修改。 */ saving: Set<Promise<unknown>> }
// 放在元件之外，切換檢視或表格再回來仍然可以復原。
const stacks = new Map<string, Stacks>()

const stacksOf = (db: string, table: string) => {
  const key = JSON.stringify([db, table])
  if (!stacks.has(key)) stacks.set(key, { undo: [], redo: [], saving: new Set() })
  return stacks.get(key)!
}
function push(to: Step[], undo: Step | null) {
  if (undo && (undo.split || undo.link || undo.update?.length || undo.remove?.length || undo.restore?.length)) to.push(undo)
  if (to.length > LIMIT) to.shift()
}

/** 在表格畫面以外完成的修改，例如從側欄匯入，回到表格後也能復原。 */
export function recordFor(db: string, table: string, undo: Step | null) {
  const s = stacksOf(db, table)
  s.redo.length = 0
  push(s.undo, undo)
}

/** 已經在別的畫面改回去的那一步，不必再留著。 */
export function forgetChange(db: string, table: string, undo: Change) {
  const s = stacksOf(db, table)
  s.undo = s.undo.filter((c) => c !== undo)
}

/** 結構大改之後，之前的修改接不回來，照著復原反而會寫錯。 */
export const forgetFor = (db: string, table: string) => { stacks.delete(JSON.stringify([db, table])) }

/** 這張表現在有沒有可以復原的；正在存的也算。 */
export const canUndo = (db: string, table: string) => { const s = stacks.get(JSON.stringify([db, table])); return !!s && (s.undo.length > 0 || s.saving.size > 0) }

/** 換人登入時，前一個人的修改不能留給下一個人復原。 */
export const forgetAll = () => { stacks.clear(); arrival = null }

/** 在別的畫面改完後要顯示的訊息，打開那張表格時才出現。 */
let arrival: { place: string; text: string; undo: boolean | (() => Promise<unknown>); /** 順便新增的欄位，打開時捲過去。 */ added?: string[]; /** 複製起來傳給同事的連結。 */ next?: { text: string; copy: string } } | null = null
export function arrive(db: string, table: string, undo: Change | (() => Promise<unknown>) | null, text: string, added?: string[], next?: { text: string; copy: string }) {
  if (undo && typeof undo !== 'function') recordFor(db, table, undo)
  arrival = { place: JSON.stringify([db, table]), text, undo: typeof undo === 'function' ? undo : undo !== null, added, next }
}
/** 從報告的數字打開的清單：要剛好是那幾筆，也看得到同一個合計。 */
export interface Aim { /** 報告上怎麼寫那個數字。 */ name: string; /** 哪段時間，例如「今年（2026）」。 */ when?: string; within: Filter[]; total?: { field: string; op: Total } }
let aimed: { place: string; aim: Aim } | null = null
export const aimAt = (db: string, table: string, view: string | undefined, aim: Aim) => { aimed = { place: JSON.stringify([db, table, view ?? '']), aim } }
export const aimOf = (db: string, table: string, view: string | undefined) => (aimed?.place === JSON.stringify([db, table, view ?? '']) ? aimed.aim : null)
export const clearAim = () => { aimed = null }

export const arrivalAt = (db: string, table: string) => (arrival?.place === JSON.stringify([db, table]) ? arrival : null)
export const clearArrival = (db: string, table: string) => { if (arrivalAt(db, table)) arrival = null }

/** undone 是這次復原了什麼；重做時是空的。 */
export interface Stepped extends ChangeResult { undone: string }

/** 按下去會動到什麼；看得出是哪一步，才敢按。 */
export function changeText({ update = [], remove = [], restore = [], others, also = [], split, link }: Step): string {
  if (link) return `「${link.was}」再從「${link.to}」挑選，每一筆都接回原本挑的`
  if (split) return `變回一張表，拿掉左邊的「${split.created}」表格，原本不一樣的內容也都放回來`
  if (others && (restore.length || remove.length)) return restore.length ? `合併的 ${restore.length + 1} 筆分開來` : '再合併一次'
  const fields = [...new Set(update.flatMap((u) => Object.keys(u.values)))]
  const named = fields.slice(0, 3).map((f) => `「${f}」`).join('') + (fields.length > 3 ? `等 ${fields.length} 欄` : '')
  return [update.length && `${update.length.toLocaleString()} 筆的${named}改回原本的內容`, remove.length && `拿掉新增的 ${(remove.length + also.reduce((n, a) => n + (a.remove?.length ?? 0), 0)).toLocaleString()} 筆`, restore.length && `救回刪除的 ${(restore.length + also.reduce((n, a) => n + (a.restore?.length ?? 0), 0)).toLocaleString()} 筆`].filter(Boolean).join('，')
}

/** 某張表的修改紀錄。所有會改動資料的操作都經過這裡，才能復原。 */
export function useHistory(db: string, table: string) {
  const api = useApi()
  const [, render] = useState(0)
  const s = stacksOf(db, table)

  /** 記下已經完成的修改。 */
  const record = useCallback((undo: Change | null) => { recordFor(db, table, undo); render((n) => n + 1) }, [db, table])
  /** 正在存的修改，存好並記下來才算完；這時候按復原，要復原的就是它。 */
  const track = useCallback(<T,>(work: Promise<T>) => {
    const { saving } = stacksOf(db, table), done = () => { saving.delete(work) }
    saving.add(work)
    work.then(done, done)
    return work
  }, [db, table])
  const apply = useCallback((change: Change) => track(api.change(table, change).then((result) => { record(result.undo); return result })), [api, table, record, track])

  /** 被規則擋下時，要說清楚是這一步沒有成功。 */
  const step = (from: Step[], to: Step[]) => run(from, to).catch((e: Error) => { e.message = `${from === s.undo ? '沒有復原' : '沒有重做'}：${e.message}`; throw e })
  const run = async (from: Step[], to: Step[]): Promise<Stepped | null> => {
    // 剛改完馬上按復原：等存好才知道最後一步是哪一個，不然會去還原更早的那一步。
    while (s.saving.size) await Promise.allSettled(s.saving)
    const change = from.pop()
    if (!change) return null
    // 失敗的那一步直接丟掉，例如欄位已經刪除，否則會一直卡在同一步。
    render((n) => n + 1)
    if (change.split) {
      await api.undoSplit(table, change.split)
      return { rows: [], undo: null, skipped: 0, undone: changeText(change) }
    }
    if (change.link) {
      await api.reconnect(table, change.link)
      return { rows: [], undo: null, skipped: 0, undone: changeText(change) }
    }
    const result = await api.change(table, { ...change, revive: true, back: true })
    push(to, result.undo)
    render((n) => n + 1)
    return { ...result, undone: from === s.undo ? changeText(change) : '' }
  }
  return {
    apply, record, track,
    undo: s.undo.length ? () => step(s.undo, s.redo) : null,
    /** 修改還沒存好就按復原時，等存好再復原它；沒有正在存的就是 null。 */
    undoLater: () => (s.saving.size ? () => step(s.undo, s.redo) : null),
    /** 下一次復原會動到什麼。 */
    undoes: s.undo.length ? changeText(s.undo.at(-1)!) : '',
    redo: s.redo.length ? () => step(s.redo, s.undo) : null,
  }
}
export type History = ReturnType<typeof useHistory>
