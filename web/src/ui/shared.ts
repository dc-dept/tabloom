import { useCallback, useSyncExternalStore } from 'react'
import { CHANGED, type DatabaseApi } from '../api.ts'

interface Kept { value: unknown[]; users: Set<() => void>; look: () => void; stop: () => void }
const NONE: never[] = []
const all = new WeakMap<DatabaseApi, Map<string, Kept>>()

/**
 * 左邊、首頁和「要處理的」都要用的清單只留一份，數字才會一樣；各問各的，晚打開的會比較新。
 * 每分鐘、切回來、資料改了，以及又有一個地方要用時重新問。問不到時留著上一次的。
 */
export function useShared<T>(api: DatabaseApi | null, name: string, read: (api: DatabaseApi) => Promise<T[]>): T[] {
  const subscribe = useCallback((changed: () => void) => {
    if (!api) return () => {}
    const lists = all.get(api) ?? new Map<string, Kept>()
    all.set(api, lists)
    let kept = lists.get(name)
    if (!kept) {
      let turn = 0
      const made: Kept = { value: NONE, users: new Set(), stop: () => {}, look: () => {
        const mine = ++turn
        read(api).then((value) => { if (mine === turn) { made.value = value; for (const tell of made.users) tell() } }, () => {})
      } }
      lists.set(name, kept = made)
    }
    const { users, look } = kept
    if (!users.size) {
      const timer = setInterval(() => { if (!document.hidden) look() }, 60_000)
      addEventListener(CHANGED, look); addEventListener('focus', look)
      kept.stop = () => { clearInterval(timer); removeEventListener(CHANGED, look); removeEventListener('focus', look) }
    }
    users.add(changed)
    look()
    return () => { users.delete(changed); if (!users.size) lists.get(name)?.stop() }
  }, [api, name])
  return useSyncExternalStore(subscribe, () => ((api && all.get(api)?.get(name)?.value) ?? NONE) as T[])
}
