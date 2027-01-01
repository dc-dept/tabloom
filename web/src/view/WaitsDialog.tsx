import { useState } from 'react'
import { Dialog, Hint } from '../ui/ui.tsx'

/** 一件事現在要等哪幾件；when 是日期，用來分辨名稱相同的。 */
export interface Wait { id: string; name: string; when: string; waits: string[]; /** 一起開始、一起做完的，這裡不改，但不能繞成一圈。 */ also?: string[] }

/** 會繞回自己的那一件，例如甲等乙、乙又等甲。 */
export function looping<T extends { id: string; waits: string[] }>(list: T[]) {
  const waits = new Map(list.map((w) => [w.id, w.waits]))
  return list.find((w) => {
    const seen = new Set<string>(), go = (id: string): boolean => (waits.get(id) ?? []).some((n) => n === w.id || !seen.has(n) && (seen.add(n), go(n)))
    return go(w.id)
  })
}

/** 照日期列出每一件，直接挑它要等誰，一次存好；不必一件一件打開。 */
export function WaitsDialog({ list, onClose, onSave }: { list: Wait[]; onClose: () => void; onSave: (changed: { id: string; waits: string[] }[]) => Promise<boolean> }) {
  const [picked, setPicked] = useState<Record<string, string[]>>({})
  const [busy, setBusy] = useState(false)
  const now = (w: Wait) => picked[w.id] ?? w.waits
  const nameOf = (id: string) => list.find((w) => w.id === id)?.name ?? `#${id}`
  const changed = list.filter((w) => now(w).join() !== w.waits.join()).map((w) => ({ id: w.id, waits: now(w) }))
  const loop = looping(list.map((w) => ({ ...w, waits: [...now(w), ...w.also ?? []] })))
  return (
    <Dialog title="哪一件要等哪一件做完" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (busy || loop || !changed.length) return; setBusy(true); void onSave(changed).then((ok) => { setBusy(false); if (ok) onClose() }) }}>
        <ul className="waits">{list.map((w) => (
          <li key={w.id}>
            <span><strong>{w.name}</strong> <span className="hint">{w.when}</span></span>
            <label>要等<select aria-label={`「${w.name}」要等`} value={now(w).join()} onChange={(e) => setPicked({ ...picked, [w.id]: e.target.value ? e.target.value.split(',') : [] })}>
              <option value="">不用等</option>
              {/* 已經等好幾件的照原樣留著，要增減就點圖上的那一件。 */}
              {w.waits.length > 1 && <option value={w.waits.join()}>{w.waits.map(nameOf).join('、')}</option>}
              {list.filter((o) => o.id !== w.id).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select></label>
          </li>
        ))}</ul>
        {loop && <p className="error" role="alert">「{loop.name}」等來等去會等到自己，請改掉其中一個。</p>}
        <Hint>一件要等好幾件時，存好後點圖上的那一件再加。</Hint>
        <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={busy || !!loop || !changed.length}>{changed.length ? `儲存 ${changed.length} 件` : '儲存'}</button></div>
      </form>
    </Dialog>
  )
}
