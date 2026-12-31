import { useEffect, useRef, useState, type PointerEvent as Pointed } from 'react'
import { MAX_SHOTS } from '../../../shared/platform/feedback.ts'
import { account } from '../api.ts'
import { ACCEPT, base64, preparePicture, toBlob, urlOf } from '../row/pictures.tsx'
import { usePhone } from '../ui/phone.ts'
import { Hint } from '../ui/ui.tsx'

/** 圈出來或塗掉的一塊，位置是佔整張圖的比例。 */
interface Mark { hide: boolean; x: number; y: number; w: number; h: number }
export interface Shot { key: number; url: string; data: Blob; marks: Mark[] }

const RED = '#e5342a', BLACK = '#111'
let made = 0

/** 圈的與塗的直接畫進圖裡再送出，塗掉的地方不會留下原本的內容。 */
export async function bake(shot: Shot): Promise<string> {
  const image = await createImageBitmap(shot.data), canvas = document.createElement('canvas')
  canvas.width = image.width; canvas.height = image.height
  const pen = canvas.getContext('2d')!
  pen.drawImage(image, 0, 0)
  image.close()
  // 先圈再塗，圈的線才不會蓋不住要塗掉的。
  for (const m of shot.marks.toSorted((a, b) => Number(a.hide) - Number(b.hide))) {
    const at = [m.x * canvas.width, m.y * canvas.height, m.w * canvas.width, m.h * canvas.height] as const
    pen.fillStyle = BLACK; pen.strokeStyle = RED; pen.lineWidth = Math.max(3, canvas.width / 300)
    if (m.hide) pen.fillRect(...at); else pen.strokeRect(...at)
  }
  return base64((await preparePicture(await toBlob(canvas, .9))).data)
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
/** 截這個畫面：先把視窗藏起來，截好再回來。 */
async function capture(): Promise<Blob> {
  const root = document.documentElement
  root.dataset.shooting = ''
  let stream: MediaStream | undefined
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: 'browser' }, preferCurrentTab: true } as DisplayMediaStreamOptions)
    const video = document.createElement('video')
    video.muted = true; video.srcObject = stream
    await video.play()
    // 瀏覽器自己的選擇視窗收起來以後才截。
    await wait(400)
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth; canvas.height = video.videoHeight
    canvas.getContext('2d')!.drawImage(video, 0, 0)
    return await toBlob(canvas, .95)
  } finally { stream?.getTracks().forEach((t) => t.stop()); delete root.dataset.shooting }
}

/** 放截圖：截這個畫面、貼上、選檔案；直接在圖上拖出要圈或要塗的地方。貼上由外面的表單交過來。 */
export function useShots() {
  const [shots, setShots] = useState<Shot[]>([])
  const [problem, setProblem] = useState('')
  const count = useRef(0)
  const add = async (files: Blob[]) => {
    setProblem('')
    for (const file of files) {
      if (count.current >= MAX_SHOTS) return setProblem(`最多放 ${MAX_SHOTS} 張。`)
      count.current++
      try {
        const { data } = await preparePicture(file)
        setShots((now) => [...now, { key: made++, url: URL.createObjectURL(data), data, marks: [] }])
      } catch (e) { count.current--; setProblem((e as Error).message) }
    }
  }
  const drop = (shot: Shot) => { count.current--; URL.revokeObjectURL(shot.url); setShots((now) => now.filter((s) => s.key !== shot.key)) }
  const mark = (key: number, change: (marks: Mark[]) => Mark[]) => setShots((now) => now.map((s) => (s.key === key ? { ...s, marks: change(s.marks) } : s)))
  return { shots, problem, setProblem, add, drop, mark }
}

export function ShotsInput({ shots, problem, setProblem, add, drop, mark }: ReturnType<typeof useShots>) {
  const phone = usePhone(), file = useRef<HTMLInputElement>(null)
  const [hide, setHide] = useState(false)
  // 沒有加密連線或手機上，瀏覽器不提供截圖。
  const canCapture = !phone && !!navigator.mediaDevices?.getDisplayMedia
  const full = shots.length >= MAX_SHOTS
  return (
    <div className="shots">
      {!full && (
        <div className="picture-tools">
          {canCapture && <button type="button" onClick={() => void capture().then((b) => add([b]), () => setProblem('沒有截到。可以按 Win＋Shift＋S 截圖，再回來這裡按 Ctrl＋V。'))}>截這個畫面</button>}
          <button type="button" onClick={() => file.current!.click()}>{phone ? '放截圖' : '選圖片'}</button>
          {!phone && <span className="hint">或按 Ctrl＋V 貼上截圖</span>}
        </div>
      )}
      <input ref={file} className="picture-file" type="file" multiple tabIndex={-1} accept={ACCEPT} aria-label="截圖" onChange={(e) => { void add([...e.target.files ?? []]); e.target.value = '' }} />
      {problem && <p className="error" role="alert">{problem}</p>}
      {shots.length > 0 && (
        <div className="shot-tools">
          <span>在圖上拖一下：</span>
          <div className="segments">
            <button type="button" aria-pressed={!hide} onClick={() => setHide(false)}>圈出問題</button>
            <button type="button" aria-pressed={hide} onClick={() => setHide(true)}>塗掉資料</button>
          </div>
        </div>
      )}
      {shots.length > 0 && <Hint>管理員會看到截圖，不該給他看的先塗掉。處理完 30 天後會刪除截圖。</Hint>}
      {shots.map((s, i) => (
        <figure key={s.key}>
          <Canvas shot={s} hide={hide} name={`截圖 ${i + 1}`} onMark={(m) => mark(s.key, (all) => [...all, m])} />
          <figcaption>
            {s.marks.length > 0 && <button type="button" className="link" onClick={() => mark(s.key, (all) => all.slice(0, -1))}>退回上一筆</button>}
            <button type="button" className="link" aria-label={`拿掉截圖 ${i + 1}`} onClick={() => drop(s)}>拿掉</button>
          </figcaption>
        </figure>
      ))}
    </div>
  )
}

function Canvas({ shot, hide, name, onMark }: { shot: Shot; hide: boolean; name: string; onMark: (m: Mark) => void }) {
  const [from, setFrom] = useState<{ x: number; y: number } | null>(null)
  const [now, setNow] = useState<Mark | null>(null)
  const at = (e: Pointed<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect(), within = (n: number) => Math.min(1, Math.max(0, n))
    return { x: within((e.clientX - box.left) / box.width), y: within((e.clientY - box.top) / box.height) }
  }
  const stop = () => { setFrom(null); setNow(null) }
  return (
    <span className="shot" role="img" aria-label={name} onPointerDown={(e) => { if (e.button) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setFrom(at(e)) }}
      onPointerMove={(e) => { if (!from) return; const to = at(e); setNow({ hide, x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) }) }}
      onPointerUp={() => { if (now && now.w > .008 && now.h > .008) onMark(now); stop() }} onPointerCancel={stop}>
      <img src={shot.url} alt="" draggable={false} />
      {[...shot.marks, ...(now ? [now] : [])].map((m, i) => <i key={i} data-hide={m.hide || undefined} style={{ left: `${m.x * 100}%`, top: `${m.y * 100}%`, width: `${m.w * 100}%`, height: `${m.h * 100}%` }} />)}
    </span>
  )
}

/** 送出後的截圖；捲到了才讀，按一下看原來的大小。 */
export function SentShots({ id, count }: { id: string; count: number }) {
  return count > 0 && <div className="sent-shots">{Array.from({ length: count }, (_, n) => <SentShot key={n} id={id} n={n} />)}</div>
}
function SentShot({ id, n }: { id: string; n: number }) {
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
  return <button ref={box} type="button" data-big={big || undefined} aria-label={`截圖 ${n + 1}，${big ? '縮小' : '放大'}`} aria-expanded={big} disabled={!src} onClick={() => setBig(!big)}>{src ? <img src={src} alt="" /> : <span className="hint">{failed ? '圖片打不開' : '讀取中'}</span>}</button>
}
