import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { KeyChange, KeyPreview } from '../../../shared/types.ts'
import { useApi } from '../api.ts'

/** 換了一筆時發出：編號沒變，內容變了。 */
export const RETARGETED = 'tabloom:ai-retargeted'
const Context = createContext<KeyPreview[]>([])
/** AI 想改、還在等本人決定的內容；表格用來標出是哪幾格。 */
export const useAiCells = () => useContext(Context)

export function AiCells({ waiting, children }: { waiting: KeyChange[]; children: ReactNode }) {
  const api = useApi(), ids = waiting.filter((c) => c.action === 'update').map((c) => c.id).join(',')
  const [shown, setShown] = useState<KeyPreview[]>([])
  useEffect(() => {
    if (!ids) return setShown([])
    let live = true
    // 標不出來不影響確認，所以不打斷。
    const load = () => Promise.all(ids.split(',').map((id) => api.aiChange(id).catch(() => null))).then((all) => { if (live) setShown(all.filter((p) => p !== null)) })
    void load()
    addEventListener(RETARGETED, load)
    return () => { live = false; removeEventListener(RETARGETED, load) }
  }, [api, ids])
  return <Context value={shown}>{children}</Context>
}
