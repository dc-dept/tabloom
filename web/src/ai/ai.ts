import { useEffect, useRef, useState } from 'react'
import type { KeyChange } from '../../../shared/types.ts'
import { CHANGED, type databaseApi } from '../api.ts'

/** AI 用自己的金鑰改好資料時發出，內容是改了哪些；開著的表格要跟著更新。 */
const AI_CHANGED = 'tabloom:ai-changed'
const EVERY = 8_000

/** 等我確認的修改、直接寫入但我還沒看過的（written），以及 AI 有沒有做過事（used）。有金鑰的人才需要一直問，畫面不在前面時先停。 */
export function useAiChanges(api: ReturnType<typeof databaseApi> | null) {
  const [waiting, setWaiting] = useState<KeyChange[]>([]), [written, setWritten] = useState<KeyChange[]>([]), [used, setUsed] = useState(false), [advised, setAdvised] = useState<string | null>(null)
  useEffect(() => {
    let live = true, active = false, after: string | undefined, soon: ReturnType<typeof setTimeout>
    setWaiting([]); setWritten([]); setUsed(false); setAdvised(null)
    if (!api) return
    // 問不到時保留上一次的結果，不打斷手上的工作。
    const load = () => api.aiChanges(after).then((r) => {
      if (!live) return
      active = r.active
      after = r.latest
      setAdvised(r.advised)
      setUsed(r.used)
      setWaiting((now) => (JSON.stringify(now) === JSON.stringify(r.waiting) ? now : r.waiting))
      setWritten((now) => (JSON.stringify(now) === JSON.stringify(r.written) ? now : r.written))
      if (r.fresh.length) dispatchEvent(new CustomEvent(AI_CHANGED, { detail: r.fresh }))
    }, () => {})
    const again = () => { clearTimeout(soon); soon = setTimeout(load, 300) }
    void load()
    const timer = setInterval(() => { if (active && !document.hidden) void load() }, EVERY)
    addEventListener(CHANGED, again)
    addEventListener('focus', again)
    return () => { live = false; clearTimeout(soon); clearInterval(timer); removeEventListener(CHANGED, again); removeEventListener('focus', again) }
  }, [api])
  return { waiting, written, used, advised }
}

export function useAiChanged(run: (changes: KeyChange[]) => void) {
  const latest = useRef(run)
  latest.current = run
  useEffect(() => {
    const heard = (e: Event) => latest.current((e as CustomEvent<KeyChange[]>).detail)
    addEventListener(AI_CHANGED, heard)
    return () => removeEventListener(AI_CHANGED, heard)
  }, [])
}

export const waitingText = (c: KeyChange) => (c.state === 'done' ? `已經生效：「${c.key}」在「${c.table}」${c.action === 'insert' ? '新增' : '修改'}了 ${c.rows} 筆` : `等你確認：「${c.key}」想在「${c.table}」${c.action === 'insert' ? '新增' : '修改'} ${c.rows} 筆`)
export const waitingAct = (c: KeyChange) => (c.state === 'done' ? '看改了什麼' : '看過再決定')
