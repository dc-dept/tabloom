import { useEffect, useRef, useState } from 'react'
import { Dialog, Hint } from '../ui/ui.tsx'

/** A4 直的，四邊留 12 公釐，剩下的寬與高（網頁上一公分約 37.8 點）。 */
const WIDTH = 703, HEIGHT = 1031, EDGE = 45
/** 比這更小，印出來的字就看不清楚。 */
const SMALLEST = 0.55
/** 自動挑清單列幾筆時，字至少要這麼大。 */
const CLEAR = 0.7
const ROWS = [20, 10, 5]
const KEY = 'tabloom:print-fit'
/** 紙太多時只畫前幾頁，數字仍然是全部的。 */
const DRAWN = 12

export interface PaperChoice { /** 清單各列幾筆；沒有就是全部。 */ rows?: number; /** 縮成多大，1 是原本的大小。 */ zoom: number }

/** 印之前先看紙上的樣子：會有幾頁、從哪裡換頁，太多時可以縮成一頁或讓清單少列一點。 */
export function ReportPrint({ page, lists, rows, onRows, onClose, onPrint }: {
  /** 畫面上的報告，已經換成紙的寬度。 */ page: () => HTMLElement | null; /** 有沒有清單可以少列一點。 */ lists: boolean
  rows?: number; onRows: (rows?: number) => void; onClose: () => void; onPrint: (zoom: number) => void
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [fit, setFit] = useState(() => localStorage.getItem(KEY) === '1')
  // 自己選過列幾筆，就照選的，不再自動換。
  const [chosen, setChosen] = useState(false)
  const fewer = lists && !chosen ? ROWS.find((n) => n < (rows ?? Infinity)) : undefined
  const latest = useRef({ fewer, onRows })
  latest.current = { fewer, onRows }
  const [size, setSize] = useState<{ /** 原本的大小有幾頁。 */ pages: number; /** 縮成一頁要多小。 */ zoom: number } | null>(null)
  const small = !!size && size.zoom < SMALLEST, zoom = fit && size && !small ? size.zoom : 1

  useEffect(() => {
    const from = page(), to = frame.current?.contentDocument
    if (!from || !to) return
    let timer = 0
    const draw = () => {
      if (from.querySelector('[data-loading]')) return later()
      const next = paperOf(from, to, fit)
      // 字型讀好後字的高低會變，再排一次才和印出來一樣。
      if (to.fonts.status === 'loading') return void to.fonts.ready.then(later)
      // 只印一頁時，先讓清單少列一點，字才不會太小。
      if (fit && next.zoom < CLEAR && latest.current.fewer) return latest.current.onRows(latest.current.fewer)
      setSize(next)
    }
    const later = () => { clearTimeout(timer); timer = window.setTimeout(draw, 300) }
    // 換成紙的寬度後圖會重畫、清單會再讀，畫好了才算得準；還沒畫好就不能印。
    const watch = new MutationObserver(() => { setSize(null); later() })
    watch.observe(from, { childList: true, subtree: true, attributes: true, characterData: true })
    later()
    return () => { clearTimeout(timer); watch.disconnect() }
  }, [fit, rows])

  // 太早按也沒關係，等排好了才印，印出來才會和這裡說的一樣。
  const [wanted, setWanted] = useState(false)
  useEffect(() => { if (wanted && size) onPrint(zoom) }, [wanted, size])

  const turn = (on: boolean) => {
    localStorage.setItem(KEY, on ? '1' : '')
    setFit(on); setSize(null)
    if (!chosen) onRows(undefined)
  }

  return (
    <Dialog title="列印或存成 PDF" onClose={onClose}>
      <form className="paper-form" onSubmit={(e) => { e.preventDefault(); setWanted(true) }}>
        <div className="paper-view"><iframe ref={frame} title="紙上的樣子" tabIndex={-1} /></div>
        <p role="status">{!size ? '正在排版…' : zoom < 1 ? <>印成 <strong>1 頁</strong>（A4），{rows && lists ? `清單各列 ${rows} 筆，` : ''}{zoom >= 0.8 ? '字比原本小一點' : zoom >= CLEAR ? '字小一些，還看得清楚' : '字很小，可以少列幾筆'}。</> : <>印出來大約 <strong>{size.pages} 頁</strong>（A4）。</>}</p>
        {size && (size.pages > 1 || fit) && <label className="toggle"><input type="checkbox" checked={fit} onChange={(e) => turn(e.target.checked)} />只印成一頁</label>}
        {fit && small && <Hint>內容太多，放進一頁字會小到看不清楚，所以照原本的大小印。</Hint>}
        {lists && <label>清單各列幾筆
          <select value={rows ?? ''} onChange={(e) => { setChosen(true); setSize(null); onRows(Number(e.target.value) || undefined) }}>
            <option value="">全部</option>{ROWS.map((n) => <option key={n} value={n}>{n} 筆</option>)}
          </select>
        </label>}
        <Hint>只影響這次印的紙，報告和同事看到的都不會變。{lists && rows && '清單有日期的列最近的；自己排過順序的，照那個順序。'}</Hint>
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" autoFocus aria-busy={wanted || undefined}>印出來</button>
        </div>
      </form>
    </Dialog>
  )
}

/** 把報告照紙上的樣式畫進 to，一頁一張；回傳會有幾頁、縮成一頁要多小。 */
function paperOf(from: HTMLElement, to: Document, fit: boolean) {
  // 空白的 iframe 沒有 doctype，瀏覽器會用舊的排法：表格不照網頁的行高，量出來比真的印出來矮。
  if (to.compatMode !== 'CSS1Compat') { to.open(); to.write('<!doctype html><title>紙上的樣子</title>'); to.close() }
  const copy = from.cloneNode(true) as HTMLElement
  // 複製時不會帶到後來打的字。
  const typed = [...from.querySelectorAll('textarea')]
  copy.querySelectorAll('textarea').forEach((t, i) => { t.textContent = typed[i]!.value })
  copy.style.zoom = ''
  for (const { name, value } of document.documentElement.attributes) to.documentElement.setAttribute(name, value)
  // 樣式沒變就不重寫，字型才不會又重讀一次。
  if (to.head.querySelectorAll('style').length !== 2) to.head.innerHTML = '<style></style><style></style>'
  const [usual, own] = to.head.querySelectorAll('style')
  const css = printed()
  if (usual!.textContent !== css) usual!.textContent = css
  own!.textContent = `html, body { margin: 0; height: auto !important; overflow: visible !important; background: #8a9296 !important; } .paper { display: block; box-sizing: border-box; width: ${WIDTH + EDGE * 2}px; height: ${HEIGHT + EDGE * 2}px !important; padding: ${EDGE}px !important; margin: 0 0 26px; background: #fff; }
    .paper > div { display: block; overflow: hidden !important; } .paper .overview { margin: 0 auto; pointer-events: none; }`
  const sheet = (start: number, end: number, zoom: number) => {
    const paper = to.createElement('div'), hole = to.createElement('div'), body = to.importNode(copy, true)
    paper.className = 'paper'; paper.append(hole); hole.append(body)
    hole.style.setProperty('height', `${end - start}px`, 'important')
    body.style.zoom = String(zoom)
    body.style.marginTop = `${-start}px`
    return paper
  }
  to.body.replaceChildren(sheet(0, HEIGHT, 1))
  const cuts = cutsOf(to.querySelector<HTMLElement>('.overview')!)
  // 瀏覽器印的時候每一列會高一點點，留的空間不夠會多出一頁只有一行字。
  const room = HEIGHT * 0.94
  let zoom = Math.min(1, Math.floor(room / cuts.at(-1)! * 100) / 100)
  // 縮小後字的寬度會差一點，可能多換一行，所以照縮好的樣子再量。
  for (; fit && zoom >= SMALLEST; zoom = Math.round(zoom * 100 - 1) / 100) {
    to.body.replaceChildren(sheet(0, HEIGHT, zoom))
    if (heightOf(to.querySelector<HTMLElement>('.overview')!) <= room) break
  }
  if (!fit || zoom < SMALLEST) to.body.replaceChildren(...cuts.slice(1, DRAWN + 1).map((end, i) => sheet(cuts[i]!, end, 1)))
  return { pages: cuts.length - 1, zoom }
}

/** 內容實際有多高，不算下面的空白。 */
function heightOf(body: HTMLElement) {
  const top = body.getBoundingClientRect().top
  return Math.max(1, ...[...body.querySelectorAll('.report-head, .report-note, .tile')].map((e) => e.getBoundingClientRect().bottom - top))
}

/** 每一頁從哪裡開始；最後一個是全部的高度。圖、數字與清單的一列不會被切成兩半。 */
function cutsOf(body: HTMLElement) {
  const top = body.getBoundingClientRect().top
  const place = (e: Element) => { const r = e.getBoundingClientRect(); return { from: r.top - top, to: r.bottom - top } }
  const whole = [...body.querySelectorAll('.tile:not(.tile-list), .tile-list > div > h2, tr')].map(place).filter((p) => p.to - p.from <= HEIGHT)
  const tables = [...body.querySelectorAll('.tile-list table')].map((t) => ({ ...place(t), head: t.querySelector('thead')?.getBoundingClientRect().height ?? 0 }))
  const height = heightOf(body)
  const cuts = [0]
  for (let start = 0; ;) {
    // 清單接到下一頁時，標題列會再印一次。
    const again = start ? tables.find((t) => t.from < start && t.to > start)?.head ?? 0 : 0
    let end = start + HEIGHT - again
    if (end >= height) return [...cuts, height]
    for (let hit; (hit = whole.find((p) => p.from < end - 0.5 && p.to > end + 0.5 && p.from > start + 0.5));) end = hit.from
    cuts.push(start = end)
  }
}

/** 目前的樣式，把只有列印時才用的打開、只有螢幕用的關掉。 */
function printed() {
  // 字型的網址是照樣式檔的位置寫的，換到預覽裡要寫完整。
  const whole = (css: string, sheet: CSSStyleSheet) => css.replace(/url\("(\.[^"]*)"\)/g, (_, at: string) => `url("${new URL(at, sheet.href ?? document.baseURI).href}")`)
  return [...document.styleSheets].flatMap((s) => [...s.cssRules].map((r) => r instanceof CSSFontFaceRule ? { cssText: whole(r.cssText, s) } : r)).map((r) => (r instanceof CSSMediaRule
    ? /print/.test(r.conditionText) ? r.cssText.replace(r.conditionText, 'all') : /screen/.test(r.conditionText) ? '' : r.cssText
    : r.cssText)).join('\n')
}
