/** 按住後跟著指標移動，放開時結束。按 Esc 或被系統中斷就取消。 */
export function track(onMove: (e: PointerEvent) => void, onEnd: (done: boolean) => void) {
  const stop = new AbortController()
  const end = (done: boolean) => () => { stop.abort(); onEnd(done) }
  addEventListener('pointermove', onMove, { signal: stop.signal })
  addEventListener('pointerup', end(true), { signal: stop.signal })
  addEventListener('pointercancel', end(false), { signal: stop.signal })
  addEventListener('keydown', (e) => { if (e.key === 'Escape') end(false)() }, { signal: stop.signal })
}
