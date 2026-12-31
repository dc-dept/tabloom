import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { ViewKind } from '../../../shared/types.ts'
import { MenuGroup, MenuItem, Popover, ViewIcon } from '../ui/ui.tsx'

export interface Tab { key: string; name: string; kind?: ViewKind; current?: boolean; mine?: boolean; title?: string; open: () => void }

/** 存好的畫面排成一列，放不下的收在最後一顆，寫出是什麼、有幾個；手機上只留正在看的，按了再挑。 */
export function ViewTabs({ tabs, phone, tight, options, onAdd, children }: { tabs: Tab[]; phone: boolean; /** 表名長，沒地方寫還有幾個畫面。 */ tight?: boolean; /** 正在看的這個畫面可以改名、刪除；不能更動時是空的。 */ options: { text: string; danger?: boolean; run: () => void }[]; /** 手機上「＋ 圖表、日曆…」收在同一個選單裡。 */ onAdd: (() => void) | null; children: ReactNode }) {
  const bar = useRef<HTMLDivElement>(null)
  /** 還沒看到的那幾個的位置，用逗號隔開。 */
  const [hidden, setHidden] = useState('')
  const [listing, setListing] = useState(false)
  /** 再按一次正在看的標籤，選單就開在它下面；整排會捲，放在裡面會被切掉。 */
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  /** 這個寬度下，正在看的要不要移到前面；記住才不會量一次換一次。 */
  const front = useRef('')
  /** 這個寬度下量過的答案。 */
  const tried = useRef<{ spot: string; answers: string[] }>({ spot: '', answers: [] })
  const names = JSON.stringify([options.length, tabs.map((t) => [t.name, t.current])])
  useEffect(() => {
    const el = bar.current
    if (!el) return
    const count = () => {
      // 先放開寬度再量。畫面照原本的順序排，換來換去位置才不會跳；正在看的放不下時，才移到「全部資料」後面。
      const spot = `${names} ${(el.closest('.table-head') ?? el.parentElement!).clientWidth}`
      el.toggleAttribute('data-front', front.current === spot)
      el.style.maxWidth = ''; el.style.minWidth = ''; el.removeAttribute('data-tight')
      el.toggleAttribute('data-slides', el.scrollWidth > el.clientWidth + 1)
      const mine = el.querySelector('[aria-current]')
      if (mine && mine.getBoundingClientRect().right > el.getBoundingClientRect().right + 1) { front.current = spot; el.setAttribute('data-front', '') }
      // 正在看的一定要看得到完整的名稱；位置不夠時，連「全部資料」也收起來。
      const now = el.querySelector<HTMLElement>('[aria-current]')
      if (now && now.getBoundingClientRect().right > el.getBoundingClientRect().right + 1) { el.setAttribute('data-tight', ''); el.style.minWidth = `${now.offsetWidth}px` }
      const box = el.getBoundingClientRect()
      const right = box.right
      const slides = el.scrollWidth > el.clientWidth + 1
      // 只露出一部分的先不顯示字，免得留下半個字；也算還沒看到。
      for (const b of el.children) { const t = b.getBoundingClientRect(); b.toggleAttribute('data-cut', slides && !b.hasAttribute('aria-current') && (t.left < box.left - 1 || t.right > right + 1)) }
      return (!slides ? '' : [...el.querySelectorAll(':scope > button')].flatMap((b, i) => { const t = b.getBoundingClientRect(); return t.left < box.left - 1 || t.right > right + 1 ? [i] : [] }).join())
    }
    const fit = () => {
      const all = el.parentElement!
      all.removeAttribute('data-full'); all.removeAttribute('data-tiny')
      let left = count()
      // 還是放不下就收短名稱，「＋」只留符號；不能蓋到旁邊的搜尋。
      if (all.scrollWidth > all.clientWidth + 1) { all.setAttribute('data-full', ''); left = count() }
      // 字調成特大時還是擠，收起來的那些只寫有幾個。
      if (all.scrollWidth > all.clientWidth + 1) { all.setAttribute('data-tiny', ''); left = count() }
      // 「等幾個」那顆出現後位置變少、收掉後又放得下，會一直來回：同樣的寬度下，看過的答案又出現就停在收得最多的那種。
      const spot = `${names} ${(el.closest('.table-head') ?? all).clientWidth}`
      if (tried.current.spot !== spot) tried.current = { spot, answers: [] }
      const { answers } = tried.current
      if (!answers.includes(left)) { answers.push(left); setHidden(left) } else if (answers.at(-1) !== left) setHidden(answers.toSorted((a, b) => b.length - a.length)[0]!)
      const seen = [...el.children].filter((b) => !b.hasAttribute('data-cut')).map((b) => b.getBoundingClientRect().right)
      if (el.hasAttribute('data-slides') && seen.length) el.style.maxWidth = `${Math.max(...seen) - el.getBoundingClientRect().left}px`
    }
    fit()
    const size = new ResizeObserver(fit)
    size.observe(el.parentElement!)
    return () => size.disconnect()
    // 「等幾個」那顆出現或變寬以後，留給畫面名稱的地方也變了，要再量一次。
  }, [names, phone, hidden])
  const unseen = hidden ? hidden.split(',').flatMap((i) => tabs[Number(i)] ?? []) : []
  // 只寫「還有 2 個」看不出是什麼；最常找的是報告。
  const first = unseen.find((t) => t.kind === 'overview') ?? unseen[0]
  const now = tabs.find((t) => t.current) ?? tabs[0]!
  if (phone) return (
    <div className="tabs" data-one={tabs.length < 2 || undefined}>
      {tabs.length > 1 && <div className="anchor more-tabs">
        <button data-guide={onAdd ? 'views' : undefined} aria-label={`換個畫面，正在看「${now.name}」`} aria-expanded={listing} onClick={() => setListing(!listing)}>{now.kind && <ViewIcon kind={now.kind} />}<span className="name">{now.name}</span>{tabs.length > 1 && !tight && <span className="others" title={`還有 ${tabs.length - 1} 個畫面`}>另 {tabs.length - 1} 個</span>} ▾</button>
        {listing && <Popover className="menu" onClose={() => setListing(false)}>
          {tabs.map((t) => <button key={t.key} aria-current={t.current ? 'page' : undefined} onClick={() => { setListing(false); t.open() }}>{t.kind && <ViewIcon kind={t.kind} />}<span>{t.name}</span>{t.mine && <span className="hint mine-tag">只有我</span>}</button>)}
          {onAdd && <button onClick={() => { setListing(false); onAdd() }}><span className="accent">＋ 圖表、日曆…</span></button>}
          {options.length > 0 && <MenuGroup text={`「${now.name}」`} />}
          {options.map((o) => <MenuItem key={o.text} text={o.text} danger={o.danger} onClick={() => { setListing(false); o.run() }} />)}
        </Popover>}
      </div>}
      {children}
    </div>
  )
  const menu = (t: Tab) => !!t.current && options.length > 0
  return (
    <div className="tabs" onPointerDown={(e) => { if (at && !(e.target as Element).closest('.popover, [aria-current]')) setAt(null) }}>
      <div className="views" role="navigation" aria-label="存好的畫面" ref={bar}>
        {tabs.map((t) => <button key={t.key} title={t.title ?? t.name} aria-current={t.current ? 'page' : undefined} aria-haspopup={menu(t) ? 'menu' : undefined} aria-expanded={menu(t) ? !!at : undefined}
          onClick={(e) => { if (!menu(t)) return t.open(); const box = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { left: box.left, top: box.bottom + 4 }) }}>{t.kind && <ViewIcon kind={t.kind} />}<span className="name">{t.name}</span>{t.mine && <span className="hint mine-tag" title="只有你看得到">只有我</span>}{menu(t) && <span className="tab-more" aria-hidden>▾</span>}</button>)}
      </div>
      {at && options.length > 0 && <Popover className="menu" style={at} onClose={() => setAt(null)} onPick={() => setAt(null)}>{options.map((o) => <MenuItem key={o.text} text={o.text} danger={o.danger} onClick={o.run} />)}</Popover>}
      {(first || listing) && (
        <div className="anchor more-tabs">
          <button aria-expanded={listing} onClick={() => setListing(!listing)}>{first ? <><span className="name">{first.name}</span>{unseen.length > 1 ? <><span className="etc">等</span> {unseen.length} 個 ▾</> : ' ▾'}</> : '全部 ▾'}</button>
          {listing && <Popover className="menu" onClose={() => setListing(false)}>{tabs.map((t) => <MenuItem key={t.key} text={t.name} hint={t.current ? '正在看' : undefined} onClick={() => { setListing(false); t.open() }} />)}</Popover>}
        </div>
      )}
      {children}
    </div>
  )
}
