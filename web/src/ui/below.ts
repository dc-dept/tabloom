import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react'

/** 篩選框與視窗會捲動，清單放在裡面會被切掉，所以固定在輸入框下面；下面放不下就往上開。changed 變了就重新量。 */
export function useBelow(box: RefObject<HTMLElement | null>, open: boolean, changed: unknown) {
  const [fixedAt, setFixedAt] = useState<CSSProperties>()
  useLayoutEffect(() => {
    if (!open || !box.current!.closest('.popover, .dialog, .bar-card, .edit-rows')) return setFixedAt(undefined)
    const place = () => {
      const { left, top, bottom, width } = box.current!.getBoundingClientRect()
      const below = innerHeight - bottom - 8, down = below > 300 || below > top
      setFixedAt({ position: 'fixed', left, right: 'auto', minWidth: width, maxHeight: Math.min(320, down ? below : top - 8), ...(down ? { top: bottom } : { top: 'auto', bottom: innerHeight - top }) })
    }
    place()
    addEventListener('scroll', place, true); addEventListener('resize', place)
    // 視窗置中，裡面的內容晚一點才出現時會長高，輸入框跟著往上移。
    const grown = new ResizeObserver(place), around = box.current!.closest('.dialog')
    if (around) for (const e of [around, ...around.querySelectorAll('.dialog-body')]) grown.observe(e)
    return () => { grown.disconnect(); removeEventListener('scroll', place, true); removeEventListener('resize', place) }
    // 挑了以後，上面的內容可能變多或變少。
  }, [open, changed])
  return fixedAt
}
