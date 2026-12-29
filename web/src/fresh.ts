import { useEffect, useRef } from 'react'
import type { Freshness } from '../../shared/types.ts'
import { useApi, type DatabaseApi } from './api.ts'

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
 * read 是畫面上一次重新讀的時候（版本與表格）：那時已經是最新的，自己剛改的不能當成別人改的。
 */
export function useFresh(tables: string[], onChange: (what: keyof Freshness) => void, read: { version?: number; table?: unknown } = {}, given?: DatabaseApi | null) {
  const near = useApi(), api = given ?? near
  const latest = useRef(onChange)
  latest.current = onChange
  const catchUp = useRef((_: keyof Freshness) => {})
  const key = JSON.stringify([...new Set(tables)].slice(0, 60))
  useEffect(() => {
    if (key === '[]') return
    let known: Freshness | null = null, asking = 0, turn = 0, stopped = false
    let seen: keyof Freshness | null = null
    const look = async () => {
      const mine = asking = ++turn
      const now = await api.fresh(JSON.parse(key)).catch(() => null)
      // 等待的時候自己又改了，以後來問的為準。
      if (stopped || mine !== turn) return
      asking = 0
      if (!now) return
      const was = known, read = seen
      known = now
      seen = null
      if (!was || read === 'shape') return
      if (was.shape !== now.shape) latest.current('shape')
      else if (was.data !== now.data && !read) latest.current('data')
    }
    const ask = () => { if (!asking && !document.hidden) void look() }
    catchUp.current = (what) => { if (seen !== 'shape') seen = what; void look() }
    void look()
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
  const last = useRef(read)
  useEffect(() => {
    const was = last.current
    last.current = read
    if (was.table !== read.table) catchUp.current('shape')
    else if (was.version !== read.version) catchUp.current('data')
  }, [read.version, read.table])
}
