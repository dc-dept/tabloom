/** 手指按多久才算要拖；短一點會和捲動、點一下混在一起。 */
const HOLD = 350
/** 靠近邊緣多少就往那邊捲。 */
const EDGE = 28
/** 在邊緣停多久才開始捲；很快放開的，畫面不能在放開前跑掉。 */
const DWELL = 600

interface Held {
  /** 按住夠久，開始拖。 */
  onStart: () => void
  /** 手指現在在哪裡。 */
  onMove: (x: number, y: number) => void
  /** 放開的地方；被打斷時是 null。 */
  onEnd: (at: { x: number; y: number } | null) => void
}

/** 手機上拖東西，拖到 box 的邊緣會自動往那邊捲。
 *  hold：按住再拖，還沒按夠久就移動仍然是捲動。
 *  across、now：已經點選過的，不必按住；across 只有左右移動才算拖，上下仍然是捲動。這兩種要配 CSS 的 touch-action，瀏覽器才不會先捲走。 */
export function holdDrag(e: React.TouchEvent, box: HTMLElement, { onStart, onMove, onEnd }: Held, how: 'hold' | 'across' | 'now' = 'hold') {
  if (e.touches.length > 1) return
  const target = e.target as HTMLElement, stop = new AbortController(), { signal } = stop
  let { clientX: x, clientY: y } = e.touches[0]!, on = false, frame = 0, since = 0
  const [fromX, fromY] = [x, y]
  // 本來就按在邊緣的，要往那邊移動才捲，不然還沒拖畫面就跑掉了。
  const toward = (d: number, moved: number) => (d * moved > 12 ? d : 0)
  const finish = (at: { x: number; y: number } | null) => {
    stop.abort(); clearTimeout(timer); cancelAnimationFrame(frame)
    if (on) onEnd(at)
  }
  const scroll = () => {
    const r = box.getBoundingClientRect(), near = (v: number, low: number, high: number) => (v < low + EDGE ? -1 : v > high - EDGE ? 1 : 0)
    const dx = toward(near(x, Math.max(0, r.left), Math.min(innerWidth, r.right)), x - fromX), dy = toward(near(y, Math.max(0, r.top), Math.min(innerHeight, r.bottom)), y - fromY)
    if (!dx && !dy) since = 0
    else if (!since) since = performance.now()
    if (since && performance.now() - since > DWELL) { box.scrollBy(dx * 3, dy * 5); onMove(x, y) }
    frame = requestAnimationFrame(scroll)
  }
  const begin = () => { on = true; navigator.vibrate?.(12); onStart(); /* 等跟著手指的卡片畫出來。 */ frame = requestAnimationFrame(() => { onMove(x, y); scroll() }) }
  const timer = how === 'hold' ? setTimeout(begin, HOLD) : 0
  // 瀏覽器只有在 passive 是 false 時，才能擋下捲動。
  target.addEventListener('touchmove', (m) => {
    ({ clientX: x, clientY: y } = m.touches[0]!)
    if (!on) {
      const dx = Math.abs(x - fromX), dy = Math.abs(y - fromY)
      if (how === 'hold') { if (Math.hypot(dx, dy) > 8) finish(null); return }
      if (how === 'across' && dy > 8 && dy > dx) return finish(null)
      if (dx < 4) return
      begin()
    }
    m.preventDefault()
    onMove(x, y)
  }, { signal, passive: false })
  // 拖完放開不算點一下。
  // 手機瀏覽器把移動不到 15 像素的當成手抖，中途不會告訴我們；放開時再看一次真正的位置。
  target.addEventListener('touchend', (m) => {
    if (on) { m.preventDefault(); const last = m.changedTouches[0]; if (last && (last.clientX !== x || last.clientY !== y)) { ({ clientX: x, clientY: y } = last); onMove(x, y) } }
    finish({ x, y })
  }, { signal, passive: false })
  target.addEventListener('touchcancel', () => finish(null), { signal })
  addEventListener('keydown', (k) => { if (k.key === 'Escape') finish(null) }, { signal })
}
