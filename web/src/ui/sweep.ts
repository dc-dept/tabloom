import { useEffect, useRef } from 'react'
import { holdDrag } from './hold.ts'

/** 離上下邊緣多近就開始捲。 */
const EDGE = 24

interface Options {
  /** 會捲動的那一塊；裡面每一筆有 data-id。 */
  box: React.RefObject<HTMLElement | null>
  /** 畫面上的每一筆，由上到下。 */
  ids: string[]
  checked: ReadonlySet<string>
  onCheck: ((ids: ReadonlySet<string>) => void) | null
}

/** 一次勾一段：按住拖過去、Shift＋點，手機是長按再滑。從勾好的開始就是一路取消；往回拖，多勾的會退回原本的樣子。 */
export function useSweep(options: Options) {
  const now = useRef(options)
  now.current = options
  /** 上一次點的那一筆，Shift＋點從這裡算起。 */
  const last = useRef<string | null>(null)
  /** 剛拖完放開，這一下不算點。 */
  const swept = useRef(false)
  const stop = useRef<(() => void) | null>(null)
  useEffect(() => () => stop.current?.(), [])

  /** 從 from 到 to 都變成 on，其他的照 base。資料重新整理後位置會變，所以每次用編號找。 */
  const span = (base: ReadonlySet<string>, from: string, to: string, on: boolean) => {
    const { ids, onCheck } = now.current, a = ids.indexOf(from), b = ids.indexOf(to)
    if (a < 0 || b < 0) return
    const next = new Set(base)
    for (const id of ids.slice(Math.min(a, b), Math.max(a, b) + 1)) if (on) next.add(id); else next.delete(id)
    onCheck?.(next)
  }

  const tick = (id: string, shift = false) => {
    const { checked, ids } = now.current, from = shift && last.current !== null && ids.includes(last.current) ? last.current : id
    // 和試算表、信箱一樣，整段跟著起點那一筆。
    span(checked, from, id, from === id ? !checked.has(id) : checked.has(from))
    last.current = id
  }

  /** 看得到資料的上下範圍；固定在上面的欄名和下面的合計不算。 */
  const view = () => {
    const box = now.current.box.current!, r = box.getBoundingClientRect()
    return { top: box.querySelector('thead th')?.getBoundingClientRect().bottom ?? Math.max(0, r.top), bottom: Math.min(innerHeight, r.bottom, box.querySelector('tfoot td')?.getBoundingClientRect().top ?? Infinity) }
  }
  /** 這個高度是哪一筆；在組名或最下面空白的地方就是最近的那一筆。 */
  const idAt = (y: number) => {
    const { top, bottom } = view(), at = Math.max(top + 2, Math.min(y, bottom - 2))
    let found: string | undefined, near = Infinity
    for (const e of now.current.box.current!.querySelectorAll<HTMLElement>('[data-id]')) {
      const r = e.getBoundingClientRect(), far = Math.max(r.top - at, at - r.bottom, 0)
      if (far < near) { near = far; found = e.dataset.id }
    }
    return found
  }
  const begin = (id: string) => {
    const base = now.current.checked, on = !base.has(id)
    let to = ''
    return (y: number) => {
      const next = idAt(y)
      if (next === undefined || next === to) return
      to = next
      last.current = next
      span(base, id, next, on)
    }
  }

  /** 滑鼠或筆：拖到別筆才開始；只在同一筆放開就是一般的點。 */
  const press = (e: React.PointerEvent, id: string) => {
    swept.current = false
    if (e.button !== 0 || e.pointerType === 'touch' || e.shiftKey || !now.current.onCheck) return
    stop.current?.()
    let y = e.clientY, move: ((y: number) => void) | null = null, frame = 0
    const from = y, floor = view().bottom, end = new AbortController(), { signal } = end
    const finish = () => { end.abort(); cancelAnimationFrame(frame); delete document.documentElement.dataset.sweeping; stop.current = null }
    const scroll = () => {
      const { top, bottom } = view()
      // 勾了以後下面多出一排按鈕，清單變矮；手沒有再往下就不算拖到邊緣。
      const low = bottom < floor && y < floor ? floor : bottom
      const by = y < top + EDGE && y < from ? y - top - EDGE : y > low - EDGE && y > from ? y - low + EDGE : 0
      if (by) { now.current.box.current!.scrollBy(0, Math.sign(by) * Math.min(24, 3 + Math.abs(by) / 4)); move!(y) }
      frame = requestAnimationFrame(scroll)
    }
    stop.current = finish
    addEventListener('pointermove', (m) => {
      if (!(m.buttons & 1)) return finish()
      y = m.clientY
      if (!move) {
        if (Math.abs(y - from) < 4 || idAt(y) === id) return
        move = begin(id)
        swept.current = true
        document.documentElement.dataset.sweeping = ''
        frame = requestAnimationFrame(scroll)
      }
      move(y)
    }, { signal })
    addEventListener('pointerup', finish, { signal })
    addEventListener('pointercancel', finish, { signal })
    addEventListener('blur', finish, { signal })
  }

  /** 手指：長按才開始，馬上滑的仍然是捲動。 */
  const hold = (e: React.TouchEvent, id: string) => {
    if (!now.current.onCheck) return
    let move: ((y: number) => void) | null = null
    holdDrag(e, now.current.box.current!, { onStart: () => { move = begin(id) }, onMove: (_, y) => move?.(y), onEnd: () => {} })
  }

  return { tick, press, hold, swept: () => swept.current }
}
