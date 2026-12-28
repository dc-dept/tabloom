import { useEffect, useRef } from 'react'
import type { Freshness } from '../../shared/types.ts'
import { useApi } from './api.ts'

/** 想馬上看有沒有新內容時發出，例如再按一次正在看的表格。 */
export const LOOK_AGAIN = 'tabloom:look-again'
const EVERY = 10_000

// 按著滑鼠或正在拖曳時，畫面不能動。
let held = false
const hold = (value: boolean) => () => { held = value }
for (const [event, value] of [['pointerdown', true], ['pointerup', false], ['pointercancel', false], ['dragstart', true], ['dragend', false], ['drop', false]] as const) addEventListener(event, hold(value), true)

/** 正在操作這塊畫面：選了格子、打字、捲到一半、開著對話框或拖曳中。 */
export function isOccupied() {
  if (held || document.querySelector('dialog[open]') || document.activeElement?.closest('.grid, .panel')) return true
  return [document.scrollingElement, ...document.querySelectorAll('.content, .content > *')].some((el) => el && el.scrollTop > 0)
}

/**
 * 開著的時候定期看這些表格有沒有被改過；切回分頁時馬上看，在背景時不看。
 * shape 表示欄位等結構變了。沒連上就等下一次，不打擾使用者。
 */
export function useFresh(tables: string[], onChange: (what: keyof Freshness) => void) {
  const api = useApi()
  const latest = useRef(onChange)
  latest.current = onChange
  const key = JSON.stringify([...new Set(tables)].slice(0, 60))
  useEffect(() => {
    if (key === '[]') return
    let known: Freshness | null = null, asking = false, stopped = false
    const ask = async () => {
      if (asking || document.hidden) return
      asking = true
      const now = await api.fresh(JSON.parse(key)).catch(() => null)
      asking = false
      if (stopped || !now) return
      const was = known
      known = now
      if (was && was.shape !== now.shape) latest.current('shape')
      else if (was && was.data !== now.data) latest.current('data')
    }
    void ask()
    const timer = setInterval(ask, EVERY)
    document.addEventListener('visibilitychange', ask)
    for (const event of ['focus', LOOK_AGAIN]) addEventListener(event, ask)
    return () => {
      stopped = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', ask)
      for (const event of ['focus', LOOK_AGAIN]) removeEventListener(event, ask)
    }
  }, [api, key])
}
