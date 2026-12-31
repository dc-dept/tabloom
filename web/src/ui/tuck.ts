import { useEffect, type RefObject } from 'react'

/** 停下來多久才收起或展開；手指還在滑的時候動畫面會跳。 */
const REST = 140

/**
 * 手機上往下捲時，把分頁、搜尋與篩選收起來，只留表格名稱，資料才看得多；往上捲或回到最上面就放回來。
 * 收放時把捲動的位置補回來，正在看的那一筆不會跟著跳。
 */
export function useTuck(header: RefObject<HTMLElement | null>, on: boolean, key: string) {
  useEffect(() => {
    const main = header.current?.parentElement
    if (!main || !on) return
    let box: HTMLElement | null = null, from = 0, timer = 0, finger = 0
    const settle = () => {
      timer = 0
      const el = box, content = main.querySelector<HTMLElement>(':scope > .content')
      box = null
      // 正在拖曳、打字或開著選單時不動。
      if (!el?.isConnected || !content || document.querySelector('.held, dialog[open]') || header.current!.contains(document.activeElement) && document.activeElement!.matches('input, select, textarea') || header.current!.querySelector('.popover')) return
      const tucked = main.dataset.tuck !== undefined, down = el.scrollTop - from
      const want = el.scrollTop <= 8 ? false : down > 24 ? true : down < -24 ? false : tucked
      if (want === tucked) return
      const before = content.getBoundingClientRect().top, at = el.scrollTop
      if (want) main.dataset.tuck = ''; else delete main.dataset.tuck
      const freed = before - content.getBoundingClientRect().top
      // 剩下的不夠捲，收起來反而會跳回最上面。
      if (want && (at < freed || el.scrollHeight - el.clientHeight < at - freed)) { delete main.dataset.tuck; /* 收起來時捲動的位置會被瀏覽器推回最上面。 */ el.scrollTop = at; last.set(el, at); return }
      if (at > 8) el.scrollTop = at - freed
      last.set(el, el.scrollTop)
    }
    const last = new WeakMap<HTMLElement, number>()
    const scrolled = (e: Event) => {
      const el = e.target as HTMLElement
      if (!(el instanceof HTMLElement) || !el.closest('.content') || el.closest('.panel, .edit-rows, dialog')) return
      const was = last.get(el) ?? 0
      last.set(el, el.scrollTop)
      // 左右捲不算。
      if (was === el.scrollTop) return
      // 新增後自動捲到那一筆，不是人在捲，不收。
      if (box !== el) { if (Date.now() - finger > 1000) return; box = el; from = was }
      clearTimeout(timer)
      timer = window.setTimeout(settle, REST)
    }
    const moved = () => { finger = Date.now() }
    main.addEventListener('scroll', scrolled, true)
    main.addEventListener('touchmove', moved, { passive: true })
    main.addEventListener('wheel', moved, { passive: true })
    return () => { main.removeEventListener('scroll', scrolled, true); main.removeEventListener('touchmove', moved); main.removeEventListener('wheel', moved); clearTimeout(timer); delete main.dataset.tuck }
  }, [on, key])
}
