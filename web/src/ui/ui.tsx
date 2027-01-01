import { createPortal } from 'react-dom'
import { Charm } from '../learn/Festive.tsx'
import { brandName, useLook } from '../account/theme.ts'
import { Children, isValidElement, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type MouseEvent as Clicked, type ReactNode } from 'react'
import type { CellValue, Field, ViewKind } from '../../../shared/types.ts'
import { linkOf, namedLink, optionHue, personName } from './format.ts'
import { useDoing } from '../platform/usage.ts'

/** 視窗打開時，外面的東西都按不到；要一直按得到的放進視窗裡。 */
export const overDialogs: { bar: (() => ReactNode) | null } = { bar: null }

export function Dialog({ title, onClose, wide, own, use, children }: { title: string; onClose: () => void; wide?: boolean; /** 給意見自己的視窗：截畫面時不算在裡面。 */ own?: boolean; /** 統計打開後有沒有做完。 */ use?: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useDoing(use)
  useEffect(() => {
    const box = ref.current!
    if (box.open) return
    box.showModal()
    // 說明後面的「ⓘ」排在前面時，游標仍要停在第一個要填的地方。
    if (document.activeElement?.matches('.why')) [...box.querySelectorAll<HTMLElement>('input, select, textarea, button, a[href]')].find((e) => !e.matches('.why, :disabled') && e.checkVisibility())?.focus()
  }, [])
  // 沒有做成的原因可能寫在要捲才看得到的地方：一出現就帶過去，不然看起來像沒有反應。
  useEffect(() => {
    const box = ref.current!
    const watch = new MutationObserver((all) => {
      const alert = all.flatMap((m) => [...m.addedNodes]).flatMap((n) => (n instanceof Element ? [n, ...n.querySelectorAll('[role=alert]')] : [])).find((e) => e.matches('[role=alert]') && e.isConnected)
      alert?.scrollIntoView({ block: 'center' })
    })
    watch.observe(box, { childList: true, subtree: true })
    return () => watch.disconnect()
  }, [])
  // 填過東西以後，點到外面不能整個關掉：視窗會跟著內容變高變矮，很容易按空。
  const filled = useRef(false), typed = useRef(false)
  const [nudge, setNudge] = useState(false), [asked, setAsked] = useState(false)
  return (
    <dialog ref={ref} data-feedback={own ? '' : undefined} className={`dialog ${wide ? 'wide' : ''} ${nudge ? 'nudge' : ''}`} onInput={(e) => { filled.current = true; if ((e.target as Element).matches('textarea, input:not([type=checkbox], [type=radio], [type=search], [type=file])')) typed.current = true; setAsked(false) }} onAnimationEnd={() => setNudge(false)} onCancel={(e) => {
      // 檔案選擇器取消時也會冒泡同名的事件，不能因此關掉對話框。
      if (e.target !== ref.current) return
      e.preventDefault()
      // 想收起下拉選單時常會多按一次 Esc，填好的就全沒了：打過字時先問一次；只是勾選的不問。
      if (typed.current && !asked) { setNudge(true); setAsked(true) } else onClose()
    }}
      onPointerDown={(e) => { if (e.target === ref.current) { if (filled.current) setNudge(true); else onClose() } }}>
      <div className="dialog-body">
        <h2>{title}</h2>
        {asked && <p className="notice warn" role="status">填的還沒有存。再按一次 Esc 就關掉。</p>}
        {children}
      </div>
      {/* 排在最後面，打開時游標才會先停在要填的地方。 */}
      <button type="button" className="icon dialog-x" aria-label="關掉這個視窗" onClick={onClose}>✕</button>
      {!own && overDialogs.bar && <overDialogs.bar />}
    </dialog>
  )
}

/** 放進剪貼簿。內網沒有加密連線時，瀏覽器不提供新的寫法，改用舊的。 */
/** 說明只留第一句，後面的按「ⓘ」才展開；大段的字沒有人會讀完。
 *  後面有按鈕或連結時不收，免得要用的東西找不到。整段很短時也不收。 */
export function Hint({ children, className = 'hint', ...rest }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={className} {...rest}><Brief>{children}</Brief></p>
}

/** 一段字裡只留第一句。 */
export function Brief({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const parts = Children.toArray(children), first: ReactNode[] = [], more: ReactNode[] = []
  for (const part of parts) {
    if (more.length) { more.push(part); continue }
    const end = typeof part === 'string' ? part.search(/[。？！](?=\s*\S)/) : -1
    if (end >= 0) { first.push((part as string).slice(0, end + 1)); more.push((part as string).slice(end + 1)); continue }
    first.push(part)
    if (typeof part === 'string' && /[。？！]\s*$/.test(part) && part !== parts.at(-1)) more.push('')
  }
  const text = (list: ReactNode[]): string => list.map((p) => (typeof p === 'string' || typeof p === 'number' ? String(p) : isValidElement<{ children?: ReactNode }>(p) ? text(Children.toArray(p.props.children)) : '')).join('')
  const plain = more.every((p) => !isValidElement(p) || p.type === 'b' || p.type === 'strong')
  if (!plain || text(more).trim().length < 8 || text(parts).length < 28) return <>{children}</>
  return (
    <>{first}{open && more}<button type="button" className="why" aria-expanded={open} aria-label={open ? '收起說明' : '更多說明'} title={open ? '收起說明' : '更多說明'} onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(!open) }}>{open ? '收起' : 'ⓘ'}</button></>
  )
}

/** 時間軸、日曆與圖的設定，電腦上和篩選排在同一行，資料才不會被一層一層的工具推到下面。沒有那一行時（例如手機）留在原地。 */
export function ViewTools({ inline, children }: { inline?: boolean; children: ReactNode }) {
  const [slot, setSlot] = useState<Element | null>(null)
  useLayoutEffect(() => { setSlot(inline ? null : document.querySelector('.view-tools')) })
  return slot ? createPortal(children, slot) : <>{children}</>
}

/** 很少改的設定收成一顆按鈕，上面寫出現在的樣子，不用打開就知道。 */
export function LayoutSet({ now, children }: { now: string[]; children: ReactNode }) {
  const [open, setOpen] = useState(false), text = now.join('・')
  return (
    <div className="anchor layout-set">
      <button type="button" className="tool" aria-expanded={open} title={`設定：${text}`} onClick={() => setOpen(!open)}><span>設定</span><span className="ellipsis hint">{text}</span></button>
      {open && <Popover onClose={() => setOpen(false)} className="set-box"><div onClick={(e) => { if ((e.target as Element).closest('button')) setOpen(false) }}>{children}</div></Popover>}
    </div>
  )
}

/** 幾個數字一眼看完：更新 3、新增 1。零的不列。 */
export function Tallies({ list }: { list: [count: number, label: string, tone?: 'main' | 'bad'][] }) {
  return <ul className="tallies">{list.filter(([n]) => n > 0).map(([n, label, tone]) => <li key={label} data-tone={tone}><b>{n.toLocaleString()}</b> {label}</li>)}</ul>
}

/** 表格上方的訊息：一次只露出最要緊的一則，其他的按「還有幾則」才列出來。 */
export function Notices({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const [count, setCount] = useState(0)
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    const measure = () => setCount([...box.current!.children].filter((e) => !e.matches('dialog, .notices-more')).length)
    measure()
    const seen = new MutationObserver(measure)
    seen.observe(box.current!, { childList: true })
    return () => seen.disconnect()
  }, [])
  return (
    <div className="notices" ref={box} data-open={open || undefined}>
      {count > 1 && <button className="notices-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? '收起' : `還有 ${count - 1} 則`}</button>}
      {children}
    </div>
  )
}

export function copyToClipboard(text: string) {
  if (navigator.clipboard) { void navigator.clipboard.writeText(text); return true }
  const box = document.createElement('textarea')
  box.value = text
  document.body.append(box)
  box.select()
  const done = document.execCommand('copy')
  box.remove()
  return done
}

/** 這一次按下去只是關掉選單，不算按到底下的東西。 */
export function skipClick() {
  const stop = (c: MouseEvent) => { c.stopPropagation(); c.preventDefault() }
  document.addEventListener('click', stop, { capture: true })
  document.addEventListener('pointerup', () => setTimeout(() => document.removeEventListener('click', stop, { capture: true }), 60), { once: true })
}

/** 點擊外部或按 Esc 會關閉的浮動面板。 */
export function Popover({ onClose, className = '', stay = false, style, onPick, children }: { onClose: () => void; className?: string; style?: CSSProperties; /** 按了裡面任何一項。 */ onPick?: () => void; /** 不蓋住內容的，點旁邊時留著。 */ stay?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const at = e.target as Element
      if (stay || ref.current?.parentElement?.contains(at)) return
      onClose()
      // 只是想關掉選單時，不要順便打開底下的那一筆。
      // 手機的選單後面整片變暗，按哪裡都只是關掉。
      if (!at.closest('.grid tbody, .cards') && !(innerWidth < 700 && ref.current?.matches('.menu, .layouts'))) return
      skipClick()
    }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('pointerdown', down)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', down)
      document.removeEventListener('keydown', key)
    }
  }, [onClose, stay])
  // 右邊放不下時往左移，才不會有一半在畫面外。
  useLayoutEffect(() => {
    const el = ref.current!, box = el.getBoundingClientRect()
    const over = Math.min(box.right - innerWidth + 12, box.left - 12)
    if (!stay && over > 0) el.style.marginLeft = `${-over}px`
    // 下面放不下時往上捲，選單才看得完整。
    if (stay || !el.classList.contains('menu') || box.bottom <= innerHeight - 8) return
    // 還有夠大的地方就在選單裡面捲，不把整個畫面往上推。
    if (innerHeight - 8 - box.top > 320) el.style.maxHeight = `${innerHeight - 8 - box.top}px`
    else el.scrollIntoView({ block: 'nearest' })
  }, [stay])
  return <div ref={ref} className={`popover ${className}`} style={style} onClick={onPick && ((e) => { if ((e.target as Element).closest('button')) onPick() })}>{children}{stay && <button type="button" className="link close" onClick={onClose}>收起</button>}</div>
}

/** 選檔案。瀏覽器自己的按鈕跟著瀏覽器的語言走，樣子也不一樣，所以蓋在下面；直接把檔案拖進來也可以。 */
export function FilePick({ accept, disabled, autoFocus, name, onPick, onMany }: { accept: string; disabled?: boolean; autoFocus?: boolean; name?: string; onPick: (file: File) => void; /** 有給的話，可以一次選好幾個。 */ onMany?: (files: File[]) => void }) {
  return (
    <span className="file-pick" data-off={disabled || undefined}>
      <input type="file" accept={accept} multiple={!!onMany} disabled={disabled} autoFocus={autoFocus}
        // 修正後再選同一個檔案，也要重新讀取。
        onClick={(e) => { e.currentTarget.value = '' }}
        onChange={(e) => { const files = [...e.target.files ?? []]; if (files.length > 1 && onMany) onMany(files); else if (files[0]) onPick(files[0]) }} />
      <span className="file-button" aria-hidden>選擇檔案</span>
      <span className="hint ellipsis" aria-hidden data-named={name ? '' : undefined}>{name ?? '或把檔案拖到這裡'}</span>
    </span>
  )
}

/** 選單裡的分組，底下一項都沒有時不顯示。 */
export const MenuGroup = ({ text }: { text: string }) => <p className="menu-group" role="presentation">{text}</p>

/** 選單裡的一組：項目多時一組不會被拆到兩欄，掃過小標題就找得到。一項都沒有時不顯示。 */
export const MenuPart = ({ text, children }: { text: string; children: ReactNode }) => <div className="menu-part" role="group" aria-label={text}><MenuGroup text={text} />{children}</div>

/** 選單裡的一項：名稱說不清楚的，下面用一行說明會發生什麼事。 */
/** 等這個人處理的有幾件。做完才會不見；不急的用 NewsDot，不寫數字。 */
export const Waiting = ({ n, says }: { n: number; /** 是什麼事，停一下與報讀時用，例如「個人申請使用」。 */ says: string }) => (n > 0 ? <span className="count" role="img" aria-label={`${n.toLocaleString()} ${says}`} title={`${n.toLocaleString()} ${says}`}>{n.toLocaleString()}</span> : null)
/** 有新的可以看，不急。看過就不見，不寫數字、不閃也不跳出來。 */
export const NewsDot = ({ says }: { says: string }) => <i className="news-dot" role="img" aria-label={says} title={says} />

export const MenuItem = ({ text, hint, danger, use, mark, onClick }: { text: string; hint?: string; danger?: boolean; use?: string; /** 提醒的記號：Waiting 或 NewsDot。 */ mark?: ReactNode; onClick: () => void }) =>
  <button data-use={use} title={hint} onClick={onClick}><span className={danger ? 'danger-text' : undefined}>{text}{mark}</span>{hint && <small className="hint">{hint}</small>}</button>

/** 側欄裡的選單：側欄自己會捲、會裁掉超出的部分，所以貼著按鈕浮在畫面上；下面放不下就往上開。 */
export function SideMenu({ name, label, use, face, mark, children }: { name: string; label?: string; use: string; /** 選單裡有提醒時，外面也標出來，才找得到。 */ mark?: ReactNode; /** 有的話，前面放一個圓圈寫第一個字。 */ face?: string; children: ReactNode }) {
  const [at, setAt] = useState<CSSProperties | null>(null)
  const open = (e: Clicked<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect(), below = innerHeight - r.bottom
    setAt(at ? null : below > 340 ? { left: r.left, top: r.bottom + 4, maxHeight: below - 12 } : { left: r.left, top: 'auto', bottom: innerHeight - r.top + 4, maxHeight: r.top - 12 })
  }
  return (
    <div className="side-menu" data-use={use}>
      <button className="find-button" aria-label={label} title={face && name} aria-expanded={!!at} onClick={open}>{face && <i className="face" aria-hidden>{face[0]!.toUpperCase()}</i>}<span className="ellipsis">{name}</span>{mark}</button>
      {at && <Popover className="menu" style={at} onClose={() => setAt(null)} onPick={() => setAt(null)}>{children}</Popover>}
    </div>
  )
}

/** 把搜尋到的字標出來。 */
export function Found({ text, terms }: { text: string; terms: string[] }) {
  if (!terms.length) return text
  const pattern = new RegExp(`(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi')
  return text.split(pattern).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))
}

/** 選過的顏色畫成實心，才會和預設的淡色分得出來。 */
export const Chip = ({ field, value, terms = [], mark }: { field: Field; value: string; terms?: string[]; /** 依條件上的顏色，優先於選項的顏色。 */ mark?: number }) =>
  <span className="chip" data-hue={mark ?? optionHue(field, value)} data-strong={mark !== undefined || field.look?.colors?.[value] !== undefined || undefined} data-marked={mark !== undefined || undefined} data-initial={field.kind === 'person' ? [...personName(field, value)][0]?.toUpperCase() : undefined} title={value}><Found text={field.kind === 'person' ? personName(field, value) : value} terms={terms} /></span>

/** 網址、Email 與電話旁邊的按鈕；沒有可以打開的內容時不顯示。 */
export function OpenLink({ field, value }: { field: Field; value: CellValue | undefined }) {
  const href = linkOf(field, value)
  const [icon, title] = href?.startsWith('mailto:') ? ['✉', '寫信'] : href?.startsWith('tel:') ? ['☎', '打電話'] : ['↗', '打開網頁']
  return href && (
    <a className="open-link" href={href} target="_blank" rel="noopener noreferrer" tabIndex={-1} title={title}
      onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>{icon}</a>
  )
}

/** 有名稱的連結：點名稱就在原本的系統打開，那邊的權限照舊。搜尋找到的字只在網址裡時，網址也要看得到。 */
export function NamedLink({ field, value, terms = [] }: { field: Field; value: CellValue | undefined; terms?: string[] }) {
  const link = namedLink(field, value)
  if (!link) return null
  const inUrl = terms.some((t) => link.url.toLowerCase().includes(t.toLowerCase()) && !link.name.toLowerCase().includes(t.toLowerCase()))
  return (
    <a className="named-link" href={link.url} target="_blank" rel="noopener noreferrer" tabIndex={-1} title={link.url}
      onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}><Found text={inUrl ? `${link.name} ${link.url}` : link.name} terms={terms} /><i aria-hidden> ↗</i></a>
  )
}

/** 中文輸入法選字時按的 Enter 不算送出。 */
export const isComposing = (e: React.KeyboardEvent) => e.nativeEvent.isComposing || e.keyCode === 229

/** 公司的標誌與名稱；沒有設定時是 tabloom 的。 */
export function BrandMark() {
  const { brand } = useLook()
  return <>{brand.logo ? <img src={brand.logo} alt="" /> : <Logo />}<span className="ellipsis">{brandName(brand)}</span><Charm /></>
}

const BAR = { measure: 'M5 3.5h14v17H5zM8.5 7.5h7M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 16h.01M12 16h.01M15.5 16h.01', filter: 'M4 7h16M7 12h10M10 17h4', sort: 'M8 5v14M4.5 15.5L8 19l3.5-3.5M16 19V5M12.5 8.5L16 5l3.5 3.5', group: 'M4 6h16M8 11h12M4 16h16M8 21h12', hide: 'M4 5h16v14H4zM10 5v14M15 5v14',
  todo: 'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17M8 12.2l2.8 2.8L16 9.5', file: 'M6 3.5h8l4.500 4.500v12.500H6zM14 3.500v4.500h4.500M9 13h6.500M9 16.500h4.500', find: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13M15.3 15.3L20.5 20.5', ask: 'M4 4.5h16v11.5h-9l-4.5 4v-4H4zM9 10.2h.01M12 10.2h.01M15 10.2h.01', invite: 'M9.5 11.5a3.8 3.8 0 1 0 0-7.6 3.8 3.8 0 0 0 0 7.6M2.500 20c0-3.7 3-5.5 7-5.5s7 1.800 7 5.5M19 8v6M16 11h6',
  home: 'M3 11l9-8 9 8M5.5 9.5V20h5v-6h3v6h5V9.5', table: 'M4 5h16v14H4zM4 10h16M10 10v9', list: 'M4 6h16M4 12h16M4 18h16',
  people: 'M12 11.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4.5 20.5c0-4 3.2-6 7.5-6s7.5 2 7.5 6', tasks: 'M4 6.5l1.5 1.5L8.5 5M4 16.5l1.5 1.5L8.5 15M12 7h8M12 17h8', money: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9.5 8.5h5M9.5 12.5h5', things: 'M4 8l8-4.5L20 8v8.5L12 21l-8-4.5zM4 8l8 4.5L20 8M12 12.5V21' }
/** 照表格的名稱挑圖示，下面那一排才分得出是哪一張；看不出來的就用表格。 */
export const barIconOf = (name: string): keyof typeof BAR => (/訂單|採購|帳|費用|付款|收款|發票|預算|合約/.test(name) ? 'money' : /專案|工作|任務|待辦|計畫|行程/.test(name) ? 'tasks' : /客戶|人員|員工|會員|聯絡|廠商|名冊|同事|供應商/.test(name) ? 'people' : /產品|商品|設備|庫存|物品|零件|材料|資產|備品/.test(name) ? 'things' : 'table')
/** 手機下面那一排的圖示。 */
export const BarIcon = ({ kind }: { kind: keyof typeof BAR }) => <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={BAR[kind]} /></svg>

const Logo = () => (
  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden fill="none" strokeWidth="3.5">
    <path className="warp" d="M7 2v8m0 8v4M17 2v4m0 8v8" /><path className="weft" d="M2 7h2m6 0h12M2 17h12m6 0h2" />
  </svg>
)

const VIEW_ICONS: Record<ViewKind, string> = {
  grid: 'M2 3h12v10H2zM2 6.5h12M6.5 3v10', wide: 'M2 3h12v10H2zM6 3v10M8.7 3v10M11.3 3v10', kanban: 'M2 3h3v10H2zM6.5 3h3v6h-3zM11 3h3v8h-3z', calendar: 'M2 4h12v9H2zM2 7h12M5 2v3M11 2v3',
  chart: 'M3 13V8M8 13V3M13 13V6', timeline: 'M2 4h7M5 8h7M8 12h6', gallery: 'M2 3h5v4H2zM9 3h5v4H9zM2 9h5v4H2zM9 9h5v4H9z', overview: 'M2 3h12v3H2zM2 8.5h5V13H2zM9 8.5h5V13H9z', across: 'M2 3h5v4H2zM9 9h5v4H9zM7 5h4.5v4', form: 'M3 2h10v12H3zM5.5 5.5h5M5.5 8.5h5M5.5 11.5h3',
}
/** 從分頁就看得出點進去是圖表、日曆還是表格。 */
export const ViewIcon = ({ kind }: { kind: ViewKind }) =>
  <svg className="view-icon" data-kind={kind} width="14" height="14" viewBox="0 0 16 16" aria-hidden><path d={VIEW_ICONS[kind]} /></svg>

/** 只能看、不能直接改的。 */
export const LockIcon = () => <svg className="lock-icon screen-only" width="12" height="12" viewBox="0 0 16 16" aria-hidden><path d="M3.5 7.5h9V14h-9zM5.5 7.5V5a2.5 2.5 0 0 1 5 0v2.5" /></svg>

/** 做完的訊息：第一句是結果，粗體，掃一眼就知道；後面的補充淡一點。引號裡的標點不算。 */
export function Said({ text }: { text: string }) {
  const head = /^(?:「[^」]*」|[^，；。「])+/.exec(text)?.[0] ?? text
  return <span><strong>{head}</strong>{text.length > head.length && <span className="rest">{text.slice(head.length)}</span>}</span>
}
