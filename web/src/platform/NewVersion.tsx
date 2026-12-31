import { useEffect, useRef, useState } from 'react'
import { versionIn } from '../../../shared/platform/version.ts'
import { saving } from '../api.ts'
import { uncollected } from './collect.ts'
import { unsentComments } from '../notify/Comments.tsx'
import { hosted, reload, reloadHere } from './hosted.ts'
import { stillWaiting } from '../row/unsaved.ts'
import { useNewer } from './version.ts'

/** 打過字的格子。存好或關掉就會從畫面上消失，還在的就是還沒存。 */
const typed = new Set<HTMLInputElement | HTMLTextAreaElement>()
addEventListener('input', (e) => { const el = e.target; if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement && /^(text|number|date|datetime-local|email|url|tel)$/.test(el.type)) typed.add(el) }, true)
/** 單筆資料填到一半的，重新整理後還在（drafts.ts），不必擋。 */
function unfinished() {
  for (const el of typed) if (!el.isConnected || !el.value.trim()) typed.delete(el)
  return unsentComments() > 0 || uncollected() || [...typed].some((el) => !el.closest('.record-field')?.hasAttribute('data-field') && !el.readOnly)
}

/** 新的一版已經拿得到了嗎。還在重新啟動時就重新整理，會看到錯誤頁。 */
const ready = () => fetch('./', { cache: 'no-store' }).then(async (r) => r.ok && versionIn(await r.text()) !== null, () => false)
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** 有新版時才出現；不擋畫面，也不會自己重新整理。 */
export function NewVersion() {
  const newer = useNewer()
  const [state, setState] = useState<'' | 'busy' | 'typing' | 'offline' | 'down'>('')
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  if (!newer) return null
  const update = async (anyway: boolean) => {
    setState('busy')
    // 正在改的那一格，離開時才會存。
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    await pause(50)
    for (let n = 0; saving.size && !stillWaiting() && n < 100; n++) await pause(100)
    if (!alive.current) return
    if (saving.size || stillWaiting()) return setState('offline')
    if (!anyway && unfinished()) return setState('typing')
    if (await ready()) return hosted ? reloadHere() : location.reload()
    // 有的平台不帶票就不給網頁，只好連外面一起重新整理，由平台再給一張票。
    if (hosted && await fetch('health', { cache: 'no-store' }).then((r) => r.ok, () => false)) return reload()
    if (alive.current) setState('down')
  }
  const text = { '': '網站有新版', busy: '更新中…', typing: '還有打到一半的內容，先存好再更新', offline: '有修改還沒存好，等一下再按', down: '新版還在啟動，等幾秒再按' }[state]
  return (
    <p className="new-version" role="status"><span>{text}</span>
      {state !== 'busy' && <button className="link" onClick={() => void update(state === 'typing')}>{state === 'typing' ? '不存，直接更新' : '更新'}</button>}</p>
  )
}
