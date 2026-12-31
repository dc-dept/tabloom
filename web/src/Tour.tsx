import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import type { Chapter, TourAt } from '../../shared/tour.ts'
import { chaptersFor, type Place, type Step, type Who } from './chapters.ts'
import { touring } from './touring.ts'

/** 找看得到的；「||」依序找，「::」後面是裡面要有的字。 */
function look(selector: string, seen = true): HTMLElement | undefined {
  for (const one of selector.split(' || ')) {
    const [css, text] = one.split('::') as [string, string?]
    const hit = [...document.querySelectorAll<HTMLElement>(css)].find((e) => !e.closest('.tour') && (!seen || e.checkVisibility()) && (!text || e.textContent!.includes(text)))
    if (hit) return hit
  }
}
const find = (step: Step) => { for (const s of step.at) { const e = look(s); if (e) return e } }

interface Box { left: number; top: number; right: number; bottom: number }
/** 目前真的看得到的範圍；比畫面長或寬的，只圈看得到的那一段。 */
function boxOf(e: HTMLElement): Box {
  let { left, top, right, bottom } = e.getBoundingClientRect()
  const cut = (b: Box) => { left = Math.max(left, b.left); top = Math.max(top, b.top); right = Math.min(right, b.right); bottom = Math.min(bottom, b.bottom) }
  // 浮在畫面上的選單不會被外面那一層裁掉。
  for (let up: HTMLElement | null = e; up && up !== document.body && getComputedStyle(up).position !== 'fixed'; up = up.parentElement) if (up !== e && getComputedStyle(up).overflow !== 'visible') cut(up.getBoundingClientRect())
  cut({ left: 0, top: 0, right: innerWidth, bottom: innerHeight })
  return { left, top, right, bottom }
}

const GAP = 14, EDGE = 12
/** 說明固定放在角落、從右下角量，連續按「下一步」時按鈕不會跑；會蓋住圈起來的才換一個角落。四個角落都不行，才放在它旁邊。 */
function placeFor(b: Box, width: number, height: number, last: string): { corner: string; right: number; bottom: number } {
  // 放在公司的平台裡時，右下角有平台的浮動按鈕（style.css 的 --corner），要讓開。
  const keep = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--corner')) || 0
  const under = (left: number) => (keep && left + width > innerWidth - keep ? keep : EDGE)
  const far = { right: innerWidth - width - EDGE, bottom: innerHeight - height - EDGE }
  const corners: Record<string, { right: number; bottom: number }> = { 右下: { right: EDGE, bottom: under(innerWidth - width - EDGE) }, 左下: { right: far.right, bottom: under(EDGE) }, 右上: { right: EDGE, bottom: far.bottom }, 左上: far }
  for (const corner of [last, ...Object.keys(corners)]) {
    const at = corners[corner]
    if (!at) continue
    const right = innerWidth - at.right, bottom = innerHeight - at.bottom
    if (right - width >= b.right + GAP || right <= b.left - GAP || bottom - height >= b.bottom + GAP || bottom <= b.top - GAP) return { corner, ...at }
  }
  const x = Math.min(Math.max(b.left, EDGE), innerWidth - width - EDGE), y = (left: number) => Math.max(EDGE, Math.min(Math.max(b.top, EDGE), innerHeight - height - under(left)))
  const at = (left: number, top: number) => ({ corner: '', right: innerWidth - left - width, bottom: innerHeight - top - height })
  if (b.bottom + GAP + height + under(x) <= innerHeight) return at(x, b.bottom + GAP)
  if (b.right + GAP + width + EDGE <= innerWidth) return at(b.right + GAP, y(b.right + GAP))
  if (b.top - GAP - height >= EDGE) return at(x, b.top - GAP - height)
  if (b.left - GAP - width >= EDGE) return at(b.left - GAP - width, y(b.left - GAP - width))
  // 哪裡都放不下，就貼在畫面邊上，離它遠的那一頭。
  return { corner: '', right: EDGE, bottom: b.top > innerHeight - b.bottom ? far.bottom : under(innerWidth - width - EDGE) }
}

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
/** 等畫面出現；太久就當作這張表沒有。 */
async function until<T>(get: () => T | undefined, ms: number): Promise<T | undefined> {
  for (const end = performance.now() + ms; ;) {
    const got = get()
    if (got || performance.now() > end) return got
    await pause(40)
  }
}

/** 把導讀打開的都關起來，什麼都不留。 */
async function tidy() {
  delete document.querySelector<HTMLElement>('.app')?.dataset.tourTools
  for (let i = 0; i < 6; i++) {
    const dialogs = document.querySelectorAll('dialog[open]:not(.tour)'), popover = document.querySelector('.popover')
    const close = look('.panel > header button[aria-label=關閉] || .selected-rows button::取消選取 || .status button::不選了')
    if (!dialogs.length && !popover && !close) return
    dialogs.forEach((d) => d.dispatchEvent(new Event('cancel', { cancelable: true })))
    if (popover) document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    close?.click()
    await pause(30)
  }
}

const LOAD = 8000, APPEAR = 2500
/** 照著打開那個畫面。只按「打開」的按鈕，不送出任何東西。 */
async function arrive(step: Step, onVisit: (to: Place | undefined) => void, left: () => boolean): Promise<boolean> {
  await tidy()
  if (left()) return false
  onVisit(step.go)
  await pause(60)
  if (step.go === 'list' && !await until(() => look('.sidebar'), LOAD)) return false
  const table = !step.go || typeof step.go === 'object' && !step.go.view
  if (table && !await until(() => look('.grid || .cards'), LOAD)) return false
  // 手機上捲動後收起來的、平常收著的工具，先放出來。
  document.querySelector('[data-tuck]')?.removeAttribute('data-tuck')
  const app = document.querySelector<HTMLElement>('.app')!
  const reach = (selector: string) => {
    const seen = look(selector)
    if (!seen && look(selector, false)?.closest('.toolbar')) app.dataset.tourTools = ''
    return seen
  }
  for (const one of step.open ?? []) {
    const maybe = one.startsWith('?'), selector = maybe ? one.slice(1) : one
    const button = await until(() => reach(selector), maybe ? 60 : APPEAR)
    if (maybe && !button) continue
    if (left() || !button || button.matches(':disabled')) return false
    // 選單照按鈕的位置打開；按鈕捲到看不見時，選單也會開在畫面外。
    button.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    button.click()
    await pause(40)
  }
  return !!await until(() => step.at.map(reach).find((e) => e), step.open || step.go ? LOAD / 2 : APPEAR)
}

/** 圈起來的按鈕，畫面上寫什麼。 */
function labelOf(step: Step) {
  const e = find(step)
  if (e?.matches('input[type=checkbox]')) return '勾選要改的'
  let text = e?.closest<HTMLElement>('th[data-field]')?.dataset.field ?? ''
  // 後面的圖示、筆數和說明不算，只要第一段字。
  for (const all = e && document.createTreeWalker(e, NodeFilter.SHOW_TEXT); !text && all?.nextNode();) if (all.currentNode.nodeValue!.trim().length > 1) text = all.currentNode.nodeValue!.trim()
  text = (text || e?.getAttribute('aria-label') || '').replace(/\s*▾$/, '')
  return !text ? '按這裡' : text.includes('「') ? `按${text}` : `按「${text}」`
}

/** 「怎麼用」裡的一件事；看完可以接著動手練習。 */
export interface Solo { name: string; steps: Step[]; onTry?: () => void }

/** 一步一步圈出畫面上的東西。開著時底下按不到，才不會走到一半換了畫面。 */
export function Tour({ start, solo, from, onVisit, onAt, onDone, onEnd, ...who }: Who & {
  start: Chapter; /** 只帶「怎麼用」裡的一件事，不算在章節裡。 */ solo?: Solo; /** 從第幾步開始，上次停在中間時用。 */ from: number; onVisit: (to: Place | undefined) => void
  /** 走到哪裡，停下來時記住。 */ onAt: (at: TourAt) => void; /** 走完一章，以及接下來從哪裡看；沒有下一章時是 null。 */ onDone: (chapter: Chapter, next: TourAt | null) => void; onEnd: () => void
}) {
  // 走到一半有新的內容讀進來，步驟也不能換。
  const [chapters, setChapters] = useState((): { id: Chapter; name: string; steps: Step[] }[] => (solo ? [{ id: start, ...solo }] : chaptersFor(who)))
  const [at, setAt] = useState({ chapter: Math.max(0, chapters.findIndex((c) => c.id === start)), n: from, back: false })
  /** 已經準備好、正在說的那一步。 */
  const [shown, setShown] = useState<{ step: Step; chapter: number; n: number } | null>(null)
  const visit = useRef(onVisit)
  visit.current = onVisit
  const chapter = chapters[at.chapter]!, step = chapter.steps[Math.min(at.n, chapter.steps.length - 1)]
  const opened = useRef('')
  useEffect(() => {
    // 整章都沒有東西可以說，換下一章。
    if (!step) return at.chapter + 1 < chapters.length ? setAt({ chapter: at.chapter + 1, n: 0, back: false }) : onEnd()
    let gone = false
    const key = JSON.stringify([step.go, step.open])
    void (async () => {
      // 有別的視窗開著時先等著，例如剛登入時的提問。
      if (!opened.current && !await until(() => !document.querySelector('dialog[open]:not(.tour)') || gone, 600_000)) return
      if (gone) return
      const there = opened.current === key && !!find(step) || await arrive(step, (to) => visit.current(to), () => gone)
      if (gone) return
      opened.current = there ? key : 'none'
      if (there) {
        const n = Math.min(at.n, chapter.steps.length - 1)
        if (!solo) onAt({ chapter: chapter.id, n })
        return setShown({ step, chapter: at.chapter, n })
      }
      // 這張表沒有的就不說，接著看下一步。測試會看有沒有跳過不該跳過的。
      console.debug(`TOUR SKIP ${step.title}`)
      setChapters((all) => all.map((c) => (c === chapter ? { ...c, steps: c.steps.filter((s) => s !== step) } : c)))
      setAt((now) => ({ ...now, n: Math.max(0, now.back ? now.n - 1 : now.n) }))
    })()
    return () => { gone = true }
  }, [step])
  useEffect(() => {
    touring.now = true
    return () => { touring.now = false; void tidy() }
  }, [])
  const go = (chapter: number, n: number) => setAt({ chapter, n, back: chapter === at.chapter && n < at.n })
  const now = shown && chapters[shown.chapter]!
  /** 往回看再走一次，同一章只算一次。 */
  const counted = useRef(new Set<Chapter>())
  const finish = () => {
    const next = chapters[shown!.chapter + 1]
    if (!solo && !counted.current.has(now!.id)) onDone(now!.id, next ? { chapter: next.id, n: 0 } : null)
    counted.current.add(now!.id)
    return next
  }
  // 一章接一章走到底；要停的人按「今天先練到這裡」。
  const forward = () => { if (shown!.n < now!.steps.length - 1) go(shown!.chapter, shown!.n + 1); else if (finish()) go(shown!.chapter + 1, 0); else onEnd() }
  const back = () => { if (shown!.n > 0) go(shown!.chapter, shown!.n - 1); else setAt({ chapter: shown!.chapter - 1, n: chapters[shown!.chapter - 1]!.steps.length - 1, back: true }) }
  return shown && now && (
    <TourCard step={shown.step} solo={solo} busy={shown.step !== step} n={shown.n} of={now.steps.length} name={now.name} no={shown.chapter + 1} all={chapters.length} next={chapters[shown.chapter + 1]?.name}
      onForward={forward} onBack={shown.chapter + shown.n > 0 ? back : undefined}
      onStop={() => { if (shown.n === now.steps.length - 1) finish(); onEnd() }} />
  )
}

function TourCard({ step, solo, busy, n, of, name, no, all, next: following, onForward, onBack, onStop }: {
  step: Step; solo: Solo | undefined; /** 正在打開下一步的畫面。 */ busy: boolean; n: number; of: number; name: string; no: number; /** 總共幾章。 */ all: number; /** 下一章的名稱。 */ next: string | undefined
  onForward: () => void; /** 第一步沒有上一步。 */ onBack: (() => void) | undefined; onStop: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null), card = useRef<HTMLDivElement>(null), ring = useRef<HTMLDivElement>(null), next = useRef<HTMLButtonElement>(null), corner = useRef('')
  const last = n === of - 1
  useEffect(() => {
    // 底下的選單按到外面、按 Esc 就會關，所以這裡的動作不讓它們知道。
    const box = dialog.current!, keep = (e: Event) => e.stopPropagation()
    box.addEventListener('pointerdown', keep)
    return () => box.removeEventListener('pointerdown', keep)
  }, [])
  // 畫面會因為資料讀完、轉方向而移動，所以一直跟著。
  useLayoutEffect(() => {
    if (busy) return
    const box = dialog.current!
    // 後開的視窗會蓋在上面，重新打開才會回到最前面。
    if (box.open) box.close()
    box.showModal()
    find(step)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    next.current!.focus()
    let frame = 0, before = '', pulls = 0
    const above = () => [...document.querySelectorAll('dialog[open]:not(.tour)')], under = new Set(above())
    const follow = () => {
      frame = requestAnimationFrame(follow)
      // 讀完資料才換上的視窗也會蓋到上面。
      if (above().some((d) => !under.has(d))) { above().forEach((d) => under.add(d)); box.close(); box.showModal(); next.current!.focus() }
      const target = find(step)
      let b = target && boxOf(target)
      // 上面的內容晚一點才讀完，會把它擠到看不到的地方。
      if (b && (b.bottom - b.top < 24 || b.right - b.left < 24) && pulls++ < 60) { target!.scrollIntoView({ block: 'nearest', inline: 'nearest' }); b = boxOf(target!) }
      if (b && (b.bottom <= b.top || b.right <= b.left)) b = undefined
      const { offsetWidth: w, offsetHeight: h } = card.current!
      const now = JSON.stringify([b, w, h, innerWidth, innerHeight])
      if (now === before) return
      before = now
      // 要指的東西不見了，說明仍留在畫面中間。
      const at = b ?? { left: innerWidth / 2, right: innerWidth / 2, top: innerHeight / 2, bottom: innerHeight / 2 }
      const px = (o: object) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, `${v}px`]))
      const { corner: to, ...spot } = placeFor(at, w, h, corner.current)
      corner.current = to
      Object.assign(card.current!.style, px(spot))
      const out = b ? 4 : 0, left = Math.max(at.left - out, 2), top = Math.max(at.top - out, 2)
      Object.assign(ring.current!.style, px({ left, top, width: Math.min(at.right + out, innerWidth - 2) - left, height: Math.min(at.bottom + out, innerHeight - 2) - top }))
    }
    follow()
    return () => cancelAnimationFrame(frame)
  }, [step, busy])
  const press = useRef<(e: KeyboardEvent) => void>(() => {})
  press.current = (e) => {
    if ((e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.isComposing) return
    // 正在打字或在表格裡移動的，方向鍵是它們的。
    if ((e.target as Element).closest?.('input, textarea, select, [contenteditable=true], .grid')) return
    e.preventDefault(); e.stopPropagation()
    // 全部走完那一步要按「走完了」才關，連續按右鍵不會不小心關掉。
    if (!busy) if (e.key === 'ArrowRight') { if (!last || following) onForward() } else onBack?.()
  }
  // 按到說明外面，焦點就不在這裡了，左右鍵還是要能用。
  useEffect(() => {
    const hear = (e: KeyboardEvent) => press.current(e)
    addEventListener('keydown', hear, true)
    return () => removeEventListener('keydown', hear, true)
  }, [])
  const forward = () => { if (!busy) onForward() }
  return (
    <dialog ref={dialog} className="tour" aria-label="系統導讀" aria-busy={busy} onCancel={(e) => { e.preventDefault(); onStop() }}
      onKeyDown={(e) => e.nativeEvent.stopPropagation()}>
      {/* 看到圈起來的會想按，按了就往下一步。 */}
      <div ref={ring} className="tour-ring" onClick={forward} />
      <div ref={card} className="tour-card">
        <div aria-live="polite">
          {!solo && <div className="tour-bar" aria-hidden="true">{Array.from({ length: all }, (_, i) => <i key={i} style={{ '--part': i + 1 < no ? 1 : i + 1 === no ? (n + 1) / of : 0 } as CSSProperties} />)}</div>}
          <p className="hint tour-chapter">{!solo && `第 ${no} 章　`}{name}</p>
          <h2>{step.title || labelOf(step)}</h2>
          {step.text && <p>{step.text}</p>}
        </div>
        {last && following && <p className="hint">接下來是「{following}」</p>}
        <div className="tour-foot">
          <span className="hint">{n + 1} / {of}</span>
          {onBack && <button disabled={busy} onClick={onBack}>上一步</button>}
          <button ref={next} className="primary" onClick={forward}>{!last ? '下一步' : following ? '下一章' : solo ? '知道了' : '走完了'}</button>
        </div>
        <div className="tour-stop">
          {solo ? last ? solo.onTry && <button className="link" onClick={() => { onStop(); solo.onTry!() }}>換我動手試試</button> : <button className="link" onClick={onStop}>不看了</button>
            : (!last || following) && <button className="link" title="下次從這裡接著看" onClick={onStop}>今天先練到這裡</button>}
          <p className="hint tour-keys">也可以按鍵盤的 <kbd>←</kbd> <kbd>→</kbd></p>
        </div>
      </div>
    </dialog>
  )
}
