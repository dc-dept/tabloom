import { useSyncExternalStore } from 'react'

/** 伺服器沒有回應，不知道有沒有存到；和「內容不對所以沒存」不同。 */
export class Unreachable extends Error {
  constructor() { super('連不上伺服器，請確認網路與 tabloom 還在執行。') }
}

let waiting = 0
const listeners = new Set<() => void>()
const add = (n: number) => { waiting += n; listeners.forEach((f) => f()) }
addEventListener('beforeunload', (e) => { if (waiting) e.preventDefault() })

/** 等到網路恢復，或過幾秒再試一次。 */
const pause = (ms: number) => new Promise<void>((resolve) => {
  const go = () => { clearTimeout(timer); removeEventListener('online', go); resolve() }
  const timer = setTimeout(go, ms)
  addEventListener('online', go)
})

/** 連不上時留著，連上後自動存；landed 用來確認斷線前那一次其實已經存到了。 */
export async function untilSaved<T>(save: () => Promise<T>, landed?: () => Promise<T | null>): Promise<T> {
  let lost = false
  try {
    for (let ms = 1000; ; ms = Math.min(ms * 2, 15_000)) {
      try {
        const done = lost && landed ? await landed() : null
        return done ?? await save()
      } catch (e) {
        if (!(e instanceof Unreachable)) throw e
        if (!lost) add(1)
        lost = true
        await pause(ms)
      }
    }
  } finally {
    if (lost) add(-1)
  }
}

export const stillWaiting = () => waiting > 0
/** 現在是不是有修改在等連線恢復。 */
export const useUnsaved = () => useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f) }, () => waiting > 0)
