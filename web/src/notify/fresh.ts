import { useEffect, useRef } from 'react'
import type { Freshness, Other } from '../../../shared/types.ts'
import { useApi, type DatabaseApi } from '../api.ts'
import { nextTurn, onMove, placeNow, setOthers, TAB } from '../account/together.ts'

/** 想馬上看有沒有新內容時發出，例如再按一次正在看的表格。 */
export const LOOK_AGAIN = 'tabloom:look-again'
const EVERY = 10_000
/** 正在看的那張表問得勤一點，同事改的才會馬上出現。 */
export const SOON = 1500
/** 這麼久沒有動滑鼠或鍵盤，就不必問那麼勤。 */
const IDLE = 5 * 60_000

let active = Date.now()
const wakers = new Set<() => void>()
for (const event of ['pointermove', 'pointerdown', 'keydown', 'wheel']) addEventListener(event, () => {
  const was = active
  active = Date.now()
  if (active - was > IDLE) for (const w of wakers) w()
}, { capture: true, passive: true })
/** 剛離開一張表、馬上又打開另一張時，不必先說離開。 */
let present = 0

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
 * here 是正在看的那張表：順便說自己在哪一格，也問同事在哪一格（together.ts），所以 every 要短。
 */
export function useFresh(tables: string[], onChange: (what: keyof Freshness) => unknown, read: { version?: number; table?: unknown } = {}, here?: { table: string; every: number }, given?: DatabaseApi | null) {
  const near = useApi(), api = given ?? near
  const latest = useRef(onChange)
  latest.current = onChange
  const catchUp = useRef((_: keyof Freshness) => {})
  const key = JSON.stringify([...new Set(tables)].slice(0, 60)), at = here?.table, every = here?.every ?? EVERY
  useEffect(() => {
    if (key === '[]') return
    let known: Freshness | null = null, asking = 0, turn = 0, stopped = false, timer = 0, moved = 0
    // 關掉或換頁時先說離開，接著畫面才變成看不見；那時不能再說一次「我在編輯」，不然同事會一直看到他。
    let gone = false
    let seen: keyof Freshness | null = null
    // 切到別的視窗去查資料時，正在編輯的那一格還是他的。
    const away = () => gone || document.hidden && !(at && placeNow()?.editing)
    const ask = async (): Promise<Freshness & { others?: Other[] }> => (at ? api.together(JSON.parse(key), { tab: TAB, turn: nextTurn(), table: at, ...placeNow() }) : api.fresh(JSON.parse(key)))
    const look = async () => {
      clearTimeout(timer)
      const mine = asking = ++turn, start = performance.now()
      const now = await ask().catch(() => null)
      // 等待的時候自己又改了，以後來問的為準。
      if (stopped || mine !== turn) return
      asking = 0
      // 連不上時不知道同事還在不在，不要留著舊的。
      if (at) setOthers(now?.others ?? [])
      if (now) {
        const was = known, read = seen
        known = now
        seen = null
        const what = !was || read === 'shape' ? null : was.shape !== now.shape ? 'shape' : was.data !== now.data && !read ? 'data' : null
        if (what) await Promise.resolve(latest.current(what)).catch(() => {})
        if (stopped || mine !== turn) return
      }
      // 伺服器忙的時候回得慢，就問得少一點，不要讓它更忙。
      const quiet = !now || document.hidden || Date.now() - active > IDLE
      timer = window.setTimeout(soon, Math.max(quiet ? EVERY : every, Math.min(EVERY, 5 * (performance.now() - start))))
    }
    const soon = () => { if (!asking && !away()) void look() }
    // 自己要看的時候，正在等的那一次可能是改之前問的，所以重新問。
    const again = () => { if (!away()) void look() }
    const seeing = () => { if (at && away()) leave(); else soon() }
    const leave = () => { clearTimeout(timer); setOthers([]); void api.leave(TAB, nextTurn()).catch(() => {}) }
    const go = () => { gone = true; leave() }
    // 按上一頁回來。
    const back = () => { if (gone) { gone = false; again() } }
    // 移到別格時馬上說，但按著方向鍵一路移動時只說最後停的地方。
    const move = () => { clearTimeout(moved); moved = window.setTimeout(() => { if (!away()) void look() }, 200) }
    catchUp.current = (what) => { if (seen !== 'shape') seen = what; void look() }
    void look()
    if (at) present++
    const stopMoves = at ? onMove(move) : undefined
    document.addEventListener('visibilitychange', seeing)
    wakers.add(soon)
    for (const event of ['focus', LOOK_AGAIN]) addEventListener(event, again)
    if (at) { addEventListener('pagehide', go); addEventListener('pageshow', back) }
    return () => {
      stopped = true
      clearTimeout(timer)
      clearTimeout(moved)
      stopMoves?.()
      document.removeEventListener('visibilitychange', seeing)
      wakers.delete(soon)
      for (const event of ['focus', LOOK_AGAIN]) removeEventListener(event, again)
      if (!at) return
      removeEventListener('pagehide', go)
      removeEventListener('pageshow', back)
      present--
      setOthers([])
      setTimeout(() => { if (!present) leave() })
    }
  }, [api, key, at, every])
  const last = useRef(read)
  useEffect(() => {
    const was = last.current
    last.current = read
    if (was.table !== read.table) catchUp.current('shape')
    else if (was.version !== read.version) catchUp.current('data')
  }, [read.version, read.table])
}
