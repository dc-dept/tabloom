import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { ViewKind } from '../../shared/types.ts'
import { MenuItem, Popover, ViewIcon } from './ui.tsx'

export interface Tab { key: string; name: string; kind?: ViewKind; current?: boolean; mine?: boolean; title?: string; open: () => void }

/** 手機上標籤排成一列左右滑動，看不到的有幾個要說出來，按了就全部列出來挑。 */
export function ViewTabs({ tabs, children }: { tabs: Tab[]; children: ReactNode }) {
  const bar = useRef<HTMLDivElement>(null)
  const more = useRef<HTMLDivElement>(null)
  const [hidden, setHidden] = useState(0)
  const [listing, setListing] = useState(false)
  const names = JSON.stringify(tabs.map((t) => [t.name, t.current]))
  useEffect(() => {
    const el = bar.current!
    const count = () => {
      const box = el.getBoundingClientRect()
      const right = box.right - (more.current?.offsetWidth ?? 0)
      const slides = el.scrollWidth > el.clientWidth + 1
      // 露出不到一半的算還沒看到。
      setHidden(!slides ? 0 : [...el.querySelectorAll(':scope > button')].filter((b) => { const t = b.getBoundingClientRect(), middle = t.left + t.width / 2; return middle < box.left || middle > right }).length)
    }
    count()
    el.addEventListener('scroll', count, { passive: true })
    const size = new ResizeObserver(count)
    size.observe(el)
    return () => { el.removeEventListener('scroll', count); size.disconnect() }
  }, [names])
  return (
    <div className="tabs">
      <div className="views" role="navigation" aria-label="存好的畫面" ref={bar}>
        {tabs.map((t) => <button key={t.key} title={t.title} aria-current={t.current ? 'page' : undefined} onClick={t.open}>{t.kind && <ViewIcon kind={t.kind} />}{t.name}{t.mine && <span className="hint only-me" title="只有你看得到">只有我</span>}</button>)}
        {children}
      </div>
      {(hidden > 0 || listing) && (
        <div className="anchor more-tabs" ref={more}>
          <button aria-expanded={listing} onClick={() => setListing(!listing)}>還有 {hidden} 個 ▾</button>
          {listing && <Popover className="menu" onClose={() => setListing(false)}>{tabs.map((t) => <MenuItem key={t.key} text={t.name} hint={t.current ? '正在看' : undefined} onClick={() => { setListing(false); t.open() }} />)}</Popover>}
        </div>
      )}
    </div>
  )
}
