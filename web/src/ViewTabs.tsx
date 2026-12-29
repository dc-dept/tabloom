import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { ViewKind } from '../../shared/types.ts'
import { MenuItem, Popover, ViewIcon } from './ui.tsx'

export interface Tab { key: string; name: string; kind?: ViewKind; current?: boolean; mine?: boolean; title?: string; open: () => void }

/** 手機上標籤排成一列左右滑動，看不到的要說出是什麼、有幾個，按了就全部列出來挑。 */
export function ViewTabs({ tabs, children }: { tabs: Tab[]; children: ReactNode }) {
  const bar = useRef<HTMLDivElement>(null)
  /** 還沒看到的那幾個的位置，用逗號隔開。 */
  const [hidden, setHidden] = useState('')
  const [listing, setListing] = useState(false)
  const names = JSON.stringify(tabs.map((t) => [t.name, t.current]))
  useEffect(() => {
    const el = bar.current!
    const count = () => {
      const box = el.getBoundingClientRect()
      // 按鈕上的名稱會跟著換，寬度用最寬的算，才不會來回變。
      const right = box.right - 122
      const slides = el.scrollWidth > el.clientWidth + 1
      // 只露出一部分的先不顯示字，免得留下半個字；也算還沒看到。
      for (const b of el.children) { const t = b.getBoundingClientRect(); b.toggleAttribute('data-cut', slides && !b.hasAttribute('aria-current') && (t.left < box.left - 1 || t.right > right + 1)) }
      setHidden(!slides ? '' : [...el.querySelectorAll(':scope > button')].flatMap((b, i) => { const t = b.getBoundingClientRect(); return t.left < box.left - 1 || t.right > right + 1 ? [i] : [] }).join())
    }
    count()
    el.addEventListener('scroll', count, { passive: true })
    const size = new ResizeObserver(count)
    size.observe(el)
    return () => { el.removeEventListener('scroll', count); size.disconnect() }
  }, [names])
  const unseen = hidden ? hidden.split(',').flatMap((i) => tabs[Number(i)] ?? []) : []
  // 只寫「還有 2 個」看不出是什麼；最常找的是報告。
  const first = unseen.find((t) => t.kind === 'overview') ?? unseen[0]
  // 正在看的那一個不能被按鈕蓋住。
  const covered = !!first
  useEffect(() => {
    if (covered) bar.current!.querySelector(':scope > [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    // 左邊只露出半個字的，整個捲過去。
    if (!covered) return
    const el = bar.current!, box = el.getBoundingClientRect().left
    const cut = [...el.children].find((b) => { const t = b.getBoundingClientRect(); return t.left < box - 1 && t.right > box + 1 })
    if (cut?.nextElementSibling) el.scrollLeft += cut.nextElementSibling.getBoundingClientRect().left - box
  }, [names, covered])
  return (
    <div className="tabs">
      <div className="views" role="navigation" aria-label="存好的畫面" ref={bar}>
        {tabs.map((t) => <button key={t.key} title={t.title} aria-current={t.current ? 'page' : undefined} onClick={t.open}>{t.kind && <ViewIcon kind={t.kind} />}{t.name}{t.mine && <span className="hint only-me" title="只有你看得到">只有我</span>}</button>)}
        {children}
      </div>
      {(first || listing) && (
        <div className="anchor more-tabs">
          <button aria-expanded={listing} onClick={() => setListing(!listing)}>{first ? <><span className="name">{first.name}</span>{unseen.length > 1 ? `等 ${unseen.length} 個 ▾` : ' ▾'}</> : '全部 ▾'}</button>
          {listing && <Popover className="menu" onClose={() => setListing(false)}>{tabs.map((t) => <MenuItem key={t.key} text={t.name} hint={t.current ? '正在看' : undefined} onClick={() => { setListing(false); t.open() }} />)}</Popover>}
        </div>
      )}
    </div>
  )
}
