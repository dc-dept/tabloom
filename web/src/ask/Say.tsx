import { useEffect, useRef, useState } from 'react'
import { fillIn, hints, understand, type SayChange, type SayContext } from '../../../shared/ask/say.ts'
import { useApi } from '../api.ts'
import { canListen, listen, type Listening } from './listen.ts'

/** 同時開著好幾個時，空白鍵只給最後開的那一個。 */
const open: object[] = []

/** 換一件要改時，上一句聽到的不再留著。 */
interface Heard { text: string; why?: string; which?: { word: string; ids: string[] }; spoken?: boolean }

/**
 * 用說的或打的改資料。說話時按著才聽，放開就照字面改，不另外確認；聽不準就說原因，什麼都不改。
 * 各種畫面共用：on 說明這個畫面上有什麼，onChange 用原本的方式存。
 */
export function SayBar({ on, form, example, onChange, onUndo, onClose }: {
  on: SayContext; /** 正在填一份表單，不必說是哪一筆。 */ form?: boolean; /** 用畫面上真的有的內容當例子。 */ example: string
  /** 沒有存成時回傳原因。 */ onChange: (changes: SayChange[], /** 用說的，不是打的。 */ spoken: boolean) => Promise<string>
  /** 沒有可以復原的就是 null。 */ onUndo: (() => void) | null; onClose: () => void
}) {
  const api = useApi()
  const voice = canListen()
  const [text, setText] = useState(''), [heard, setHeard] = useState<Heard | null>(null)
  const [state, setState] = useState<'off' | 'opening' | 'on' | 'reading'>('off')
  const mic = useRef<Listening | null>(null), held = useRef(false), box = useRef<HTMLElement>(null)

  const run = async (said: string, spoken: boolean, picks?: Record<string, string>) => {
    const r = form ? fillIn(said, on.fields ?? [], on.today) : understand(said, { ...on, picks })
    if (r.kind === 'undo') { if (onUndo) onUndo(); return setHeard({ text: said, why: onUndo ? undefined : '沒有可以復原的。' }) }
    if (r.kind === 'none') return setHeard({ text: said, why: r.why })
    if (r.kind === 'which') return setHeard({ text: said, which: r, spoken })
    setHeard({ text: said })
    const why = await onChange(r.changes, spoken)
    if (why) return setHeard({ text: said, why })
    setText('')
  }
  const release = async () => {
    held.current = false
    const now = mic.current
    if (!now) return
    mic.current = null
    setState('reading')
    try {
      const data = await now.stop()
      if (!data) return setHeard({ text: '', why: '沒有聽到聲音。按著說，說完再放開。' })
      const { text: said } = await api.hear(data, hints(on))
      if (said) await run(said, true); else setHeard({ text: '', why: '沒有聽到內容，請再說一次。' })
    } catch (e) { setHeard({ text: '', why: (e as Error).message }) } finally { setState('off') }
  }
  const press = async () => {
    if (held.current || state !== 'off') return
    held.current = true
    setState('opening'); setHeard(null)
    try {
      const now = await listen(() => void release())
      // 第一次要按「允許」，手早就放開了。
      if (!held.current) { now.cancel(); setHeard({ text: '', why: '可以說了：再按住一次，說完放開。' }); return setState('off') }
      mic.current = now
      setState('on')
    } catch { held.current = false; setHeard({ text: '', why: '瀏覽器沒有開放麥克風。請允許使用，或先用打字的。' }); setState('off') }
  }
  const act = useRef({ press, release }); act.current = { press, release }
  useEffect(() => {
    if (!voice) return
    // 按住空白鍵也能說；正在打字或停在別的按鈕上時不搶。
    const free = (e: KeyboardEvent) => e.key === ' ' && !(e.target as Element).closest?.('input, textarea, select, dialog, [contenteditable], a, button:not(.say-hold), [role=button], [role=menuitem]')
    open.push(act)
    const down = (e: KeyboardEvent) => { if (open.at(-1) === act && free(e)) { e.preventDefault(); if (!e.repeat) void act.current.press() } }
    const up = (e: KeyboardEvent) => { if (e.key === ' ' && held.current) { e.preventDefault(); void act.current.release() } }
    // 換到別的視窗時收不到放開，所以不再聽。
    const leave = () => { held.current = false; if (mic.current) { mic.current.cancel(); mic.current = null; setState('off') } }
    addEventListener('keydown', down); addEventListener('keyup', up); addEventListener('blur', leave)
    return () => { open.splice(open.indexOf(act), 1); removeEventListener('keydown', down); removeEventListener('keyup', up); removeEventListener('blur', leave); leave() }
  }, [voice])
  useEffect(() => { (box.current?.querySelector(voice ? '.say-hold' : 'input') as HTMLElement | null)?.focus() }, [])

  return (
    <section className="say" ref={box} aria-label={`${voice ? '用說的' : '打一句話'}${form ? '填' : '改'}`} data-on={state === 'on' || undefined}>
      <div className="say-row">
        {voice && <button type="button" className="say-hold" aria-pressed={state === 'on'} disabled={state === 'reading'}
          onPointerDown={(e) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); void press() }} onPointerUp={() => void release()} onPointerCancel={() => void release()} onContextMenu={(e) => e.preventDefault()}>
          <i aria-hidden />{{ off: '按住說話', opening: '等一下…', on: `正在聽，放開就${form ? '填' : '改'}`, reading: '聽寫中…' }[state]}</button>}
        <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) void run(text.trim(), false) }}>
          <input aria-label={form ? '打一句話填' : '打一句話改'} maxLength={300} value={text} placeholder={`例如「${example}」`} onChange={(e) => setText(e.target.value)} />
          <button disabled={!text.trim()}>{form ? '填' : '改'}</button>
        </form>
        <button type="button" className="icon" aria-label={voice ? '關閉用說的改' : '關閉打一句話改'} onClick={onClose}>✕</button>
      </div>
      <p className="say-heard" role="status" data-empty={!heard && !voice || undefined}>
        {!heard ? voice && (state === 'on' ? '麥克風開著' : '沒有在聽。按著按鈕或空白鍵才會聽。') : <>
          {heard.text && <>聽到「{heard.text}」。</>}
          {heard.why && <strong>{heard.why}</strong>}
          {heard.which && <><strong>{heard.which.ids.length > 1 ? '是哪一件？' : '是這一件嗎？'}</strong>{heard.which.ids.map((id) => <button type="button" key={id} onClick={() => void run(heard.text, !!heard.spoken, { [heard.which!.word]: id })}>{on.items.find((i) => i.id === id)?.name}</button>)}</>}
        </>}
      </p>
    </section>
  )
}
