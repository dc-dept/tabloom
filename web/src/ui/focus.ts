/** 只用鍵盤也做得完：視窗、選單關掉，或按過的按鈕不見了以後，焦點回到原本的地方，不會掉到畫面外。 */

const OVER = 'dialog, .popover, .panel, .pick, .help, .bar-card'
const CAN = 'a[href], button, input, select, textarea, summary, [tabindex]'

let keyed = false
/** 最近一次是按鍵盤，不是用滑鼠或手指。 */
export const byKey = () => keyed

let back = false
/** 這次是把焦點放回去，不是人自己過來的；選單不必再打開一次。 */
export const returning = () => back

const usable = (e: HTMLElement) => e.isConnected && !e.matches(':disabled') && e.checkVisibility({ visibilityProperty: true })
const stops = (box: ParentNode) => [...box.querySelectorAll<HTMLElement>(CAN)].filter((e) => e.tabIndex >= 0 && usable(e))
const free = () => !document.activeElement || document.activeElement === document.body
const take = (e: HTMLElement | null | undefined) => { back = true; e?.focus({ preventScroll: !!e.matches('.grid, .content') }); back = false; return !!e }

/** 停在這一頁的內容上；不是按鈕的地方平常不能停，臨時讓它可以。 */
function toContent() {
  const at = ready() ?? document.querySelector<HTMLElement>('main')
  if (at && at.tabIndex < 0) at.tabIndex = -1
  return take(at)
}
/** 內容讀好了沒有；還在讀的時候只有一塊空的。 */
const ready = () => document.querySelector<HTMLElement>('main .grid') ?? [...document.querySelectorAll<HTMLElement>('main .content')].find((e) => stops(e).length) ?? null

let arriving = false
/** 用鍵盤打開一張表：畫好以後直接停在內容上，不必從左邊一路按 Tab 過去。 */
export function landOn() { if (keyed && (free() || document.activeElement!.closest('.sidebar'))) arriving = true }

/** 打開一塊畫面時停進去；用滑鼠打開的不動。 */
export function enter(box: HTMLElement | null, first: string) {
  if (!keyed || !box || box.contains(document.activeElement)) return
  const at = [...box.querySelectorAll<HTMLElement>(first)].find(usable)
  if (!at) box.tabIndex = -1
  ;(at ?? box).focus()
}

export function keepFocus() {
  /** 停過的地方，最近的在最後面。 */
  const trail: HTMLElement[] = []
  /** 現在停的地方，和它當時附近有哪些可以停。 */
  let last: { el: HTMLElement; over: HTMLElement | null; page: Element | null; near: HTMLElement[]; index: number } | null = null

  /** 用手指點的時候，打字是螢幕上的鍵盤；按了移動用的鍵，才是接了真的鍵盤。 */
  let touch = false
  addEventListener('keydown', (e) => {
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return
    arriving = false
    if (/^(Tab|Arrow.*|F\d+|ContextMenu|Escape)$/.test(e.key)) touch = false
    if (!touch) keyed = true
  }, true)
  // 選單裡按上下換一項，不必一直按 Tab。
  addEventListener('keydown', (e) => {
    const on = e.target as HTMLElement, by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0, menu = by && on.matches?.('button, a[href]') && on.closest<HTMLElement>('.popover')
    if (!menu || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
    const all = stops(menu)
    e.preventDefault()
    all[(all.indexOf(on) + by + all.length) % all.length]?.focus()
  })
  addEventListener('pointerdown', (e) => { touch = e.pointerType === 'touch'; keyed = false; arriving = false }, true)
  addEventListener('focusin', (e) => {
    const el = e.target as HTMLElement, over = el.closest<HTMLElement>(OVER), near = stops(over ?? document.querySelector('main') ?? document)
    // 直接放在 main 底下的那一塊不見了，就是換了一頁。
    last = { el, over, page: el.closest('main > *'), near, index: near.indexOf(el) }
    const had = trail.indexOf(el)
    if (had >= 0) trail.splice(had, 1)
    trail.push(el)
    if (trail.length > 40) trail.shift()
  })

  /** 換到哪裡才接得下去。 */
  const next = ({ over, page, near, index }: NonNullable<typeof last>) => {
    const modal = [...document.querySelectorAll<HTMLElement>('dialog[open]')].at(-1)
    // 還在同一個視窗或選單裡，只是按過的那一顆換掉了。
    if (over?.isConnected && usable(over)) { const now = stops(over); return now[Math.min(Math.max(index, 0), now.length - 1)] ?? null }
    const been = trail.findLast((e) => usable(e) && (!modal || modal.contains(e)))
    if (modal) return been ?? stops(modal)[0] ?? null
    if (over) return been ?? null
    if (!page?.isConnected) return null
    return near.slice(index).find(usable) ?? near.slice(0, Math.max(index, 0)).findLast(usable) ?? null
  }

  let waiting = false
  const check = () => {
    waiting = false
    if (arriving) { if (ready()) { arriving = false; toContent() } return }
    if (!last || !free()) return
    const { el } = last
    if (el.isConnected) {
      // 送出時按鈕會暫時不能按，等它好了再停回去；其他的是人自己離開的。
      if (el.matches(':disabled')) return
      if (usable(el)) { if (off.has(el) && keyed) { off.delete(el); take(el) } else last = null; return }
    }
    const was = last, to = next(was)
    last = null
    // 用滑鼠的人只有原本在表格上時才放回去，接著打字才有反應。
    if (!keyed) { if (was.over && to?.matches('.grid')) take(to); return }
    if (to) take(to)
    else if (ready() || !document.querySelector('main .content')) toContent()
    else arriving = true
  }
  /** 停著的時候變成不能按的。 */
  const off = new WeakSet<HTMLElement>()
  const soon = () => {
    if (last?.el.matches(':disabled')) off.add(last.el)
    if (waiting) return
    waiting = true
    // 等這次的畫面都排好，該自己拿走焦點的先拿。
    requestAnimationFrame(() => setTimeout(check))
  }
  addEventListener('focusout', soon)
  new MutationObserver(soon).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] })
}
