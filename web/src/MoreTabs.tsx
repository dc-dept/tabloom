import { useEffect, useRef, useState, type ReactNode } from 'react'

/** 按鈕大約有多寬，和 .views 的 scroll-padding 相同。 */
const COVER = 80

/** 手機上標籤排成一列左右滑動，兩邊各還有幾個要說出來，不然看不出後面還有。 */
export function MoreTabs({ watch, children }: { /** 標籤變了就重新數。 */ watch: unknown; children: ReactNode }) {
  const bar = useRef<HTMLDivElement>(null)
  const [hidden, setHidden] = useState({ left: 0, right: 0 })
  useEffect(() => {
    const el = bar.current!
    const count = () => {
      const box = el.getBoundingClientRect()
      const tabs = el.scrollWidth > el.clientWidth + 1 ? [...el.querySelectorAll(':scope > button')].map((b) => b.getBoundingClientRect()) : []
      // 被按鈕蓋住一半以上的，也算還沒看到。
      const middle = (t: DOMRect) => t.left + t.width / 2
      const left = el.scrollLeft > 2 ? tabs.filter((t) => middle(t) < box.left + COVER).length : 0
      const right = el.scrollLeft < el.scrollWidth - el.clientWidth - 2 ? tabs.filter((t) => middle(t) > box.right - COVER).length : 0
      setHidden((h) => (h.left === left && h.right === right ? h : { left, right }))
    }
    count()
    el.addEventListener('scroll', count, { passive: true })
    const size = new ResizeObserver(count)
    size.observe(el)
    return () => { el.removeEventListener('scroll', count); size.disconnect() }
  }, [watch])
  const move = (way: 1 | -1) => bar.current!.scrollBy({ left: way * bar.current!.clientWidth * 0.7, behavior: 'smooth' })
  return (
    <div className="tabs">
      <div className="views" role="navigation" aria-label="存好的畫面" ref={bar}>{children}</div>
      {hidden.left > 0 && <button className="more-tabs left" onClick={() => move(-1)}>‹ 還有 {hidden.left} 個</button>}
      {hidden.right > 0 && <button className="more-tabs" onClick={() => move(1)}>還有 {hidden.right} 個 ›</button>}
    </div>
  )
}
