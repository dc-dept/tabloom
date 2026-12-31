import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react'
import type { Chapter, TourAt } from '../../../shared/learn/tour.ts'
import { ACCOUNT, chaptersFor, DATABASE, doorsOf, LIST, ROW, type Place, type Step, type Who } from './chapters.ts'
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

/** 按鈕上寫什麼；後面的圖示、筆數和說明不算，只要第一段字。 */
function textOf(e: HTMLElement) {
  let text = e.closest<HTMLElement>('th[data-field]')?.dataset.field ?? ''
  for (const all = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); !text && all.nextNode();) if (all.currentNode.nodeValue!.trim().length > 1) text = all.currentNode.nodeValue!.trim()
  return (text || e.getAttribute('aria-label') || '').replace(/\s*▾$/, '')
}
/** 圈起來的按鈕，畫面上寫什麼。 */
function labelOf(step: Step) {
  const e = find(step), text = e ? textOf(e) : ''
  if (e?.matches('input[type=checkbox]')) return '勾選要改的'
  return !text ? '按這裡' : text.includes('「') ? `按${text}` : `按「${text}」`
}
const NAMED: Record<string, string> = { [ROW[0]!]: '打開一筆', [DATABASE[0]!]: '資料庫旁的 ⋯', [ACCOUNT[0]!]: '你的名字' }

/** 走到這一步要按過哪些。人記得的是位置，所以每一步都看得到。 */
interface Way { path: string[]; /** 左邊從哪一項進來的；換了畫面還一直標著。 */ from?: string }
/** 示範按下去的地方。 */
interface Press { e: HTMLElement; tag: string }
interface Going {
  phone: boolean; table: string; onVisit: (to: Place | undefined) => void; left: () => boolean
  onWay: (way: Way) => void; /** 圈給他看要按哪裡，再接著做；不示範時馬上接著做。 */ press: (e: HTMLElement, tag: string, ms: number) => Promise<void>
}

const LOAD = 8000, APPEAR = 2500, /** 換地方時停多久；按「下一步」會直接跳過。 */ DOOR = 1000, NEXT = 500
/** 照著打開那個畫面，一路說出按了哪些。只按「打開」的按鈕，不送出任何東西。 */
async function arrive(step: Step, { phone, table, onVisit, left, onWay, press }: Going): Promise<boolean> {
  await tidy()
  if (left()) return false
  const way: Way = { path: [phone ? '所有表格' : '左側'], ...(phone && { from: LIST }) }
  const say = (selector: string, e: HTMLElement) => { const name = e.matches('input[type=checkbox]') ? '勾選' : NAMED[selector] ?? textOf(e); if (name !== way.path.at(-1)) way.path = [...way.path, name]; onWay({ ...way }) }
  onWay({ ...way })
  // 換地方前先停在左邊，看到按了哪一項才換畫面。
  const doors = doorsOf(step.go, table), here = !!doors.length && look(doors.at(-1)!, false)?.getAttribute('aria-current') === 'page'
  if (phone && !here && !document.querySelector('.sidebar[data-open=true]')) {
    const list = look(LIST)
    if (list) { await press(list, '先打開清單', DOOR); if (!left()) { list.click(); await pause(40) } }
  }
  for (const [i, door] of doors.entries()) {
    const e = here || i === 0 ? look(door, !here) : await until(() => look(door), 1000)
    // 收在分組裡的看不到，就直接過去。
    if (!e || left()) break
    if (i === 0 && !phone) way.from = door
    say(door, e)
    if (here) continue
    await press(e, i ? '再按這裡' : '從這裡進', i ? NEXT : DOOR)
    if (i < doors.length - 1 && !left()) { e.click(); await pause(40) }
  }
  if (left()) return false
  if (doors.length > 1) await tidy()
  onVisit(step.go)
  await pause(60)
  if (step.go === 'list' && !await until(() => look('.sidebar'), LOAD)) return false
  const plain = !step.go || typeof step.go === 'object' && !step.go.view
  if (plain && !await until(() => look('.grid || .cards'), LOAD)) return false
  if (typeof step.go === 'object' && step.go.view) {
    const tab = await until(() => look('.tabs [aria-current=page]'), APPEAR)
    if (tab) { say('', tab); await press(tab, '再按這裡', NEXT) }
  }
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
    if (!phone && !way.from && button.closest('.sidebar')) way.from = selector
    const first = way.path.length === 1
    say(selector, button)
    // 「打開」平常看不到，圈整列才認得出是哪一筆。
    await press(selector === ROW[0] ? button.closest('tr') ?? button : button, first ? '從這裡進' : '再按這裡', first ? DOOR : NEXT)
    if (left()) return false
    button.click()
    await pause(40)
  }
  return !!await until(() => step.at.map(reach).find((e) => e), step.open || step.go ? LOAD / 2 : APPEAR)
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
  const [shown, setShown] = useState<{ step: Step; chapter: number; n: number; ready: boolean; /** 要說的就在左邊。 */ side?: Way | false } | null>(null)
  const [way, setWay] = useState<Way>({ path: [] }), [pressing, setPressing] = useState<Press | null>(null)
  /** 等不及的人按「下一步」，示範就不停了。 */
  const hurry = useRef(() => {})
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
      const n = Math.min(at.n, chapter.steps.length - 1)
      // 往回看的、自己要找的，和「帶我看」已經一個一個圈的，都不必示範。
      const demo = !solo && !at.back && !step.quiz
      let rushed = false
      const press = async (e: HTMLElement, tag: string, ms: number) => {
        if (!demo || rushed || gone) return
        e.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        // 要去的那一步先不說，標題、圈起來的和畫面才對得起來。
        setShown({ step, chapter: at.chapter, n, ready: false })
        setPressing({ e, tag })
        await Promise.race([pause(ms), new Promise<void>((done) => { hurry.current = () => { rushed = true; done() } })])
        hurry.current = () => { rushed = true }
      }
      hurry.current = () => { rushed = true }
      const same = opened.current === key && !!find(step)
      const there = same || await arrive(step, { phone: who.phone, table: who.table.name, onVisit: (to) => visit.current(to), left: () => gone, onWay: (to) => { if (!gone) setWay(to) }, press })
      if (gone) return
      setPressing(null)
      opened.current = there ? key : 'none'
      if (there) {
        if (!solo) onAt({ chapter: chapter.id, n })
        // 要說的就在左邊時只圈它，不再標剛才那張表，才不會有兩個框。
        const e = find(step), side = !who.phone && !step.go && !step.open && !!e?.matches('.sidebar button, .sidebar a') && { path: ['左側', textOf(e)] }
        return setShown({ step, chapter: at.chapter, n, ready: true, side })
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
    <TourCard step={shown.step} solo={solo} busy={!shown.ready || shown.step !== step} way={shown.side || way} pressing={pressing} onHurry={() => hurry.current()} n={shown.n} of={now.steps.length} name={now.name} no={shown.chapter + 1} all={chapters.length} next={chapters[shown.chapter + 1]?.name}
      onForward={forward} onBack={shown.chapter + shown.n > 0 ? back : undefined}
      onStop={() => { if (shown.n === now.steps.length - 1) finish(); onEnd() }} />
  )
}

function TourCard({ step, solo, busy, way, pressing, onHurry, n, of, name, no, all, next: following, onForward, onBack, onStop }: {
  step: Step; solo: Solo | undefined; /** 正在打開下一步的畫面。 */ busy: boolean; way: Way; pressing: Press | null; onHurry: () => void; n: number; of: number; name: string; no: number; /** 總共幾章。 */ all: number; /** 下一章的名稱。 */ next: string | undefined
  onForward: () => void; /** 第一步沒有上一步。 */ onBack: (() => void) | undefined; onStop: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null), card = useRef<HTMLDivElement>(null), ring = useRef<HTMLDivElement>(null), from = useRef<HTMLDivElement>(null), next = useRef<HTMLButtonElement>(null), corner = useRef('')
  const last = n === of - 1
  /** 換他自己找：找到了沒，或是請我們指給他看。 */
  const [answer, setAnswer] = useState<{ step: Step; misses: number; got?: 'hit' | 'told' }>()
  const mine = answer?.step === step ? answer : { step, misses: 0 }, asking = !!step.quiz && !mine.got
  // 找到以後，路徑才寫出要按的那一項。
  const found = mine.got && find(step), path = found ? [...way.path, NAMED[step.at.find((s) => look(s) === found) ?? ''] ?? textOf(found)] : way.path
  const tell = () => setAnswer({ ...mine, got: 'told' })
  const guess = (e: MouseEvent) => {
    if (!asking || busy || card.current!.contains(e.target as Node)) return
    const hit = step.at.some((s) => { const at = look(s), b = at && boxOf(at); return b && e.clientX > b.left - 6 && e.clientX < b.right + 6 && e.clientY > b.top - 6 && e.clientY < b.bottom + 6 })
    setAnswer({ ...mine, misses: mine.misses + 1, ...(hit ? { got: 'hit' } : mine.misses > 0 && { got: 'told' }) })
  }
  useEffect(() => {
    // 底下的選單按到外面、按 Esc 就會關，所以這裡的動作不讓它們知道。
    const box = dialog.current!, keep = (e: Event) => e.stopPropagation()
    box.addEventListener('pointerdown', keep)
    return () => box.removeEventListener('pointerdown', keep)
  }, [])
  // 畫面會因為資料讀完、轉方向而移動，所以一直跟著。
  useLayoutEffect(() => {
    if (busy && !pressing) return
    const box = dialog.current!, target = () => pressing?.e ?? find(step)
    // 後開的視窗會蓋在上面，重新打開才會回到最前面。
    if (box.open && document.querySelector('dialog[open]:not(.tour)')) box.close()
    if (!box.open) box.showModal()
    target()?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    next.current!.focus()
    let frame = 0, before = '', pulls = 0
    const above = () => [...document.querySelectorAll('dialog[open]:not(.tour)')], under = new Set(above())
    const follow = () => {
      frame = requestAnimationFrame(follow)
      // 讀完資料才換上的視窗也會蓋到上面。
      if (above().some((d) => !under.has(d))) { above().forEach((d) => under.add(d)); box.close(); box.showModal(); next.current!.focus() }
      const e = target()
      let b = e && boxOf(e)
      // 上面的內容晚一點才讀完，會把它擠到看不到的地方。
      if (b && (b.bottom - b.top < 24 || b.right - b.left < 24) && pulls++ < 60) { e!.scrollIntoView({ block: 'nearest', inline: 'nearest' }); b = boxOf(e!) }
      if (b && (b.bottom <= b.top || b.right <= b.left)) b = undefined
      const { offsetWidth: w, offsetHeight: h } = card.current!
      const door = way.from && !e?.closest(way.from.split('::')[0]!) ? look(way.from) : undefined, d = door && !door.contains(e ?? null) && !e?.contains(door) ? boxOf(door) : undefined
      const now = JSON.stringify([b, d, w, h, innerWidth, innerHeight])
      if (now === before) return
      before = now
      // 要指的東西不見了，說明仍留在畫面中間。
      const at = b ?? { left: innerWidth / 2, right: innerWidth / 2, top: innerHeight / 2, bottom: innerHeight / 2 }
      const px = (o: object) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, `${v}px`]))
      const { corner: to, ...spot } = placeFor(at, w, h, corner.current)
      // 被視窗或說明蓋住的就不標，不然看起來像標在別的東西上。
      const over = (o: Box) => !!d && o.left < d.right && o.right > d.left && o.top < d.bottom && o.bottom > d.top
      const me = { left: innerWidth - spot.right - w, right: innerWidth - spot.right, top: innerHeight - spot.bottom - h, bottom: innerHeight - spot.bottom }
      from.current!.hidden = !d || d.bottom <= d.top || over(me) || [...document.querySelectorAll('dialog[open]:not(.tour), .popover, .panel')].some((o) => !o.contains(door!) && over(o.getBoundingClientRect()))
      if (d) Object.assign(from.current!.style, px({ left: d.left, top: d.top, width: d.right - d.left, height: d.bottom - d.top }))
      corner.current = to
      Object.assign(card.current!.style, px(spot))
      const out = b ? 4 : 0, left = Math.max(at.left - out, 2), top = Math.max(at.top - out, 2)
      Object.assign(ring.current!.style, px({ left, top, width: Math.min(at.right + out, innerWidth - 2) - left, height: Math.min(at.bottom + out, innerHeight - 2) - top }))
    }
    follow()
    return () => cancelAnimationFrame(frame)
  }, [step, busy, pressing, way])
  const forward = () => (busy ? onHurry() : asking ? tell() : onForward())
  const press = useRef<(e: KeyboardEvent) => void>(() => {})
  press.current = (e) => {
    if ((e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.isComposing) return
    // 正在打字或在表格裡移動的，方向鍵是它們的。
    if ((e.target as Element).closest?.('input, textarea, select, [contenteditable=true], .grid')) return
    e.preventDefault(); e.stopPropagation()
    // 全部走完那一步要按「走完了」才關，連續按右鍵不會不小心關掉。
    if (e.key === 'ArrowRight') { if (busy || asking || !last || following) forward() } else if (!busy) onBack?.()
  }
  // 按到說明外面，焦點就不在這裡了，左右鍵還是要能用。
  useEffect(() => {
    const hear = (e: KeyboardEvent) => press.current(e)
    addEventListener('keydown', hear, true)
    return () => removeEventListener('keydown', hear, true)
  }, [])
  return (
    <dialog ref={dialog} className="tour" onClick={guess} aria-label="系統導讀" aria-busy={busy} onCancel={(e) => { e.preventDefault(); onStop() }}
      onKeyDown={(e) => e.nativeEvent.stopPropagation()}>
      {/* 從左邊哪裡進來的，換了畫面還標著。 */}
      <div ref={from} className="tour-from" data-asking={asking || undefined} hidden />
      {/* 看到圈起來的會想按，按了就往下一步。 */}
      <div ref={ring} className="tour-ring" data-asking={asking || undefined} data-pressing={pressing ? way.path.length % 2 : undefined} data-above={!!pressing && pressing.e.getBoundingClientRect().right > innerWidth - 130 || undefined} onClick={forward}>{pressing && <b>{pressing.tag}</b>}</div>
      <div ref={card} className="tour-card">
        {!solo && <div className="tour-bar" aria-hidden="true">{Array.from({ length: all }, (_, i) => <i key={i} style={{ '--part': i + 1 < no ? 1 : i + 1 === no ? (n + 1) / of : 0 } as CSSProperties} />)}</div>}
        <p className="hint tour-chapter"><span>{name}</span><span className="tour-count">{n + 1} / {of}</span></p>
        <div aria-live="polite">
          <h2>{busy && pressing ? `先按「${way.path.at(-1)}」` : asking ? `換你按按看：${step.title}` : mine.got === 'hit' ? '對了，就是這裡' : mine.got ? '在這裡' : step.title || labelOf(step)}</h2>
          {busy && pressing ? null : asking ? mine.misses > 0 && <p className="tour-you">不是這裡，再找一次。</p> : step.quiz ? following && <p>接下來是「{following}」。</p> : step.text && <p>{step.text}</p>}
        </div>
        {!asking && path.length > 1 && <ol className="tour-path" aria-label="從哪裡進去">{path.map((p, i) => <li key={i}>{p}</li>)}</ol>}
        <div className="tour-foot">
          {solo ? last ? solo.onTry && <button className="link" onClick={() => { onStop(); solo.onTry!() }}>換我動手試試</button> : <button className="link" onClick={onStop}>不看了</button>
            : (!last || following) && <button className="link" title="下次從這裡接著看" onClick={onStop}>今天先練到這裡</button>}
          <span />
          {onBack && <button disabled={busy} aria-keyshortcuts="ArrowLeft" onClick={onBack}><kbd aria-hidden="true">←</kbd>上一步</button>}
          <button ref={next} className="primary" aria-keyshortcuts="ArrowRight" onClick={forward}>{asking ? '看答案' : !last ? '下一步' : following ? '下一章' : solo ? '知道了' : '走完了'}{(!last || following) && <kbd aria-hidden="true">→</kbd>}</button>
        </div>
      </div>
    </dialog>
  )
}
