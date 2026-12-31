import { useEffect, useRef, useState, type PointerEvent as Pointed } from 'react'
import { AFTER } from '../../../shared/platform/feedback.ts'
import { account } from '../api.ts'
import { ACCEPT, urlOf } from '../row/pictures.tsx'
import { usePhone } from '../ui/phone.ts'
import { Hint } from '../ui/ui.tsx'
import { addPictures, change, circled, dropPicture, mark, shown, type Item, type Mark } from './collect.ts'

/** 畫面和圈起來的地方：在圖上拖一下就圈好，旁邊直接寫哪裡有問題。 */
export function ScreenMarks({ item, waiting }: { item: Item; /** 圖還在畫。 */ waiting: boolean }) {
  const phone = usePhone(), file = useRef<HTMLInputElement>(null), latest = useRef<HTMLInputElement>(null)
  const [hide, setHide] = useState(false)
  const rings = circled(item), picture = shown(item)
  // 圈好就能直接打字。
  const count = useRef(rings.length)
  useEffect(() => { if (rings.length > count.current) latest.current?.focus(); count.current = rings.length }, [rings.length])
  const note = (m: Mark, text: string) => change(item.key, { marks: item.marks.map((x) => (x === m ? { ...m, note: text } : x)) })
  if (!picture && waiting) return <p className="hint shot-wait" role="status">正在截下剛才的畫面…</p>
  if (!picture) {
    return (
      <div className="shots">
        <div className="picture-tools"><button type="button" onClick={() => file.current!.click()}>{phone ? '放截圖' : '選圖片'}</button>{!phone && <span className="hint">或按 Ctrl＋V 貼上截圖</span>}</div>
        <Picker box={file} />
      </div>
    )
  }
  return (
    <div className="shots">
      <div className="shot-tools">
        <span>在圖上拖一下：</span>
        <div className="segments">
          <button type="button" aria-pressed={!hide} onClick={() => setHide(false)}>圈出問題</button>
          <button type="button" aria-pressed={hide} onClick={() => setHide(true)}>塗掉資料</button>
        </div>
        {item.marks.length > 0 && <button type="button" className="link" onClick={() => change(item.key, { marks: item.marks.slice(0, -1) })}>退回上一筆</button>}
        <button type="button" className="link" onClick={() => dropPicture(item)}>不附這張圖</button>
      </div>
      <Canvas src={picture.url} marks={item.marks} hide={hide} name="這個畫面" onMark={(m) => mark(item, m)} />
      {item.covered && <label className="toggle"><input type="checkbox" checked={item.cover} onChange={(e) => change(item.key, { cover: e.target.checked })} />蓋住表格裡的內容</label>}
      <Hint>只有管理員看得到圖，處理完 30 天後刪除。{item.covered ? '表名與欄名不會蓋住，不想給看的可以塗掉。' : '不該給他看的先塗掉。'}</Hint>
      {rings.length > 0 && <ol className="shot-notes">{rings.map((m, i) => (
        <li key={i}><label><span>{m.part ?? '圈起來的地方'}</span><input ref={i === rings.length - 1 ? latest : undefined} maxLength={200} value={m.note} placeholder="這裡怎麼了？" onChange={(e) => note(m, e.target.value)} /></label>
          <button type="button" className="icon" aria-label={`拿掉第 ${i + 1} 處`} onClick={() => change(item.key, { marks: item.marks.filter((x) => x !== m) })}>✕</button></li>
      ))}</ol>}
    </div>
  )
}
const Picker = ({ box }: { box: React.RefObject<HTMLInputElement | null> }) => <input ref={box} className="picture-file" type="file" multiple tabIndex={-1} accept={ACCEPT} aria-label="截圖" onChange={(e) => { void addPictures([...e.target.files ?? []]); e.target.value = '' }} />

type Box = Pick<Mark, 'hide' | 'x' | 'y' | 'w' | 'h'>
function Canvas({ src, marks, hide, name, onMark }: { src: string; marks: Mark[]; hide: boolean; name: string; onMark: (m: Box) => void }) {
  const [from, setFrom] = useState<{ x: number; y: number } | null>(null)
  const [now, setNow] = useState<Box | null>(null)
  const at = (e: Pointed<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect(), within = (n: number) => Math.min(1, Math.max(0, n))
    return { x: within((e.clientX - box.left) / box.width), y: within((e.clientY - box.top) / box.height) }
  }
  const stop = () => { setFrom(null); setNow(null) }
  let n = 0
  return (
    <span className="shot" role="img" aria-label={name} onPointerDown={(e) => { if (e.button) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setFrom(at(e)) }}
      onPointerMove={(e) => { if (!from) return; const to = at(e); setNow({ hide, x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) }) }}
      onPointerUp={() => { if (now && now.w > .008 && now.h > .008) onMark(now); stop() }} onPointerCancel={stop}>
      <img src={src} alt="" draggable={false} />
      {[...marks, ...(now ? [now] : [])].map((m, i) => <i key={i} data-hide={m.hide || undefined} style={{ left: `${m.x * 100}%`, top: `${m.y * 100}%`, width: `${m.w * 100}%`, height: `${m.h * 100}%` }}>{!m.hide && <b>{++n}</b>}</i>)}
    </span>
  )
}

/** 送出後的截圖；捲到了才讀，按一下看原來的大小。 */
export function SentShots({ id, count, after }: { id: string; count: number; /** 改好以後的畫面。 */ after?: boolean }) {
  return (count > 0 || after) && <div className="sent-shots">{Array.from({ length: count }, (_, n) => <SentShot key={n} id={id} n={n} name={after ? '改前' : ''} />)}{after && <SentShot id={id} n={AFTER} name="改後" />}</div>
}
function SentShot({ id, n, name }: { id: string; n: number; name: string }) {
  const [src, setSrc] = useState<string | null>(null)
  const [failed, setFailed] = useState(false), [big, setBig] = useState(false)
  const box = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    let live = true, url = ''
    const watch = new IntersectionObserver((all) => {
      if (!all.some((e) => e.isIntersecting)) return
      watch.disconnect()
      account.feedbackShot(id, n).then((data) => { if (live) setSrc(url = urlOf(data)) }, () => { if (live) setFailed(true) })
    }, { rootMargin: '200px' })
    watch.observe(box.current!)
    return () => { live = false; watch.disconnect(); if (url) URL.revokeObjectURL(url) }
  }, [id, n])
  return <figure><button ref={box} type="button" data-big={big || undefined} aria-label={`${name || `截圖 ${n + 1}`}，${big ? '縮小' : '放大'}`} aria-expanded={big} disabled={!src} onClick={() => setBig(!big)}>{src ? <img src={src} alt="" /> : <span className="hint">{failed ? '圖片打不開' : '讀取中'}</span>}</button>{name && <figcaption>{name}</figcaption>}</figure>
}
