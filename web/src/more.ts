import { useEffect } from 'react'

/** 手機上右邊還有沒看到的欄時，在外框的右邊加一道淡影（style.css），看得出可以往右滑；捲到底就收掉。 */
export function useMoreRight(ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const box = ref.current
    if (!box) return
    const look = () => { box.toggleAttribute('data-more-right', box.scrollWidth - box.clientWidth - box.scrollLeft > 8) }
    const size = new ResizeObserver(look)
    for (const el of [box, box.querySelector('table')]) if (el) size.observe(el)
    box.addEventListener('scroll', look, { passive: true })
    look()
    return () => { size.disconnect(); box.removeEventListener('scroll', look) }
  }, [ref])
}
