import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { MAX_PICTURE, MAX_READ, MAX_THUMB, PICTURE_SIDE, pictureRef, pictureType, refHash, sha256, THUMB_SIDE } from '../../../shared/row/pictures.ts'
import type { CellValue, Field } from '../../../shared/types.ts'
import { ApiContext, useApi, type DatabaseApi, type Spot } from '../api.ts'
import { saveFile } from '../ui/files.ts'
import { PICTURES } from '../ui/names.ts'
import { usePhone } from '../ui/phone.ts'
import { Dialog } from '../ui/ui.tsx'

/** 選檔案時能挑的種類；寫清楚的話，iPhone 會自己把 HEIC 轉成 JPG。 */
export const ACCEPT = 'image/jpeg,image/png,image/gif,image/webp'

/** 準備好、可以上傳的一張圖。 */
export interface Prepared { ref: string; data: Blob; thumb: Blob | null }

// ---- 讀圖 ----

/** 現在畫的是哪張表的哪一筆。 */
const SpotContext = createContext<Spot>({})
export const useSpot = () => useContext(SpotContext)
/** 裡面的圖片與檔案都是這一筆的；沒有寫的沿用外面的。 */
export function At({ table, row, past, asked, children }: { table?: string; row?: string | null; past?: boolean; /** 哪一件等同意的修改。 */ asked?: string; children: ReactNode }) {
  const outside = useSpot()
  return <SpotContext value={{ ...outside, ...(table !== undefined && { table, row: undefined, past: undefined, asked: undefined }), ...(row != null && { row }), ...(past && { past }), ...(asked && { asked }) }}>{children}</SpotContext>
}

/** 自己剛挑的圖，本來就在手上，不必再問伺服器。 */
const mine = new Map<string, Promise<string>>()
/** 讀過的小圖；捲來捲去時不必一直重讀，過一會兒就要重新問還看不看得到。 */
const loaded = new Map<string, { at: number; url: Promise<string> }>()
const KEEP = 60_000
const keyOf = (hash: string, small: boolean) => `${hash}${small ? ' small' : ''}`
/** 剛挑好、或還在匯入檔裡的圖。 */
export function remember({ ref, data, thumb }: Prepared) {
  const hash = refHash(ref)!
  if (mine.has(keyOf(hash, false))) return
  mine.set(keyOf(hash, false), Promise.resolve(URL.createObjectURL(data)))
  mine.set(keyOf(hash, true), Promise.resolve(URL.createObjectURL(thumb ?? data)))
}
/** 還在匯入檔裡的圖：看得到的才解開、縮小。 */
const inFile = new Map<string, { read: () => Promise<Uint8Array<ArrayBuffer>>; ready?: Promise<Prepared> }>()
export function offer(pictures: ReadonlyMap<string, () => Promise<Uint8Array<ArrayBuffer>>> | undefined) {
  for (const [ref, read] of pictures ?? []) if (!inFile.has(ref)) inFile.set(ref, { read })
}
/** 不匯入了，或匯入完了。 */
export const withdraw = () => { inFile.clear(); prepared.clear() }
const readyOf = (ref: string) => { const file = inFile.get(ref); return file && (file.ready ??= file.read().then((bytes) => preparePicture(new Blob([bytes])))) }

/** 準備好的圖，等真的要匯入才上傳。 */
const prepared = new Map<string, Prepared>()
/** 把匯入檔裡的圖都縮小好，回傳檔案裡的代號各要換成什麼；打不開的換成空白。 */
export async function readyPictures(refs: string[], tell: (done: number, all: number) => void): Promise<Map<string, string>> {
  const to = new Map<string, string>(), all = [...new Set(refs)].filter((r) => inFile.has(r))
  for (const [i, ref] of all.entries()) {
    tell(i, all.length)
    const p = await readyOf(ref)!.catch(() => null)
    if (p) { remember(p); prepared.set(p.ref, p) }
    to.set(ref, p?.ref ?? '')
  }
  return to
}
/** 上傳準備好的圖；同時傳三張，慢的網路才不會全部卡住。 */
export async function sendPictures(api: DatabaseApi, refs: string[], tell: (done: number, all: number) => void) {
  const all = [...new Set(refs)].flatMap((r) => prepared.get(r) ?? [])
  let next = 0, done = 0
  tell(0, all.length)
  await Promise.all([1, 2, 3].map(async () => {
    for (let p = all[next++]; p; p = all[next++]) { await sendPicture(api, p); prepared.delete(p.ref); tell(++done, all.length) }
  }))
}

interface Asked { hash: string; spot: Spot; done: (url: string) => void; fail: (e: Error) => void }
/** 同一時間要的小圖湊成一次問。 */
const asking = new Map<DatabaseApi, Asked[]>()
function ask(api: DatabaseApi, hash: string, spot: Spot) {
  return new Promise<string>((done, fail) => {
    const waiting = asking.get(api)
    if (waiting) return void waiting.push({ hash, spot, done, fail })
    const all: Asked[] = [{ hash, spot, done, fail }]
    asking.set(api, all)
    setTimeout(() => {
      asking.delete(api)
      for (let i = 0; i < all.length; i += MAX_READ) void read(api, all.slice(i, i + MAX_READ), true)
    }, 20)
  })
}
async function read(api: DatabaseApi, asked: Asked[], small: boolean) {
  try {
    const { images } = await api.readImages(asked.map((a) => ({ hash: a.hash, ...a.spot })), small)
    for (const [i, a] of asked.entries()) { const data = images[i]; if (data) a.done(urlOf(data)); else a.fail(new Error('圖片打不開')) }
  } catch (e) { for (const a of asked) a.fail(e as Error) }
}
export function urlOf(encoded: string) {
  const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))
  return URL.createObjectURL(new Blob([bytes], { type: pictureType(bytes) ?? 'application/octet-stream' }))
}

function load(api: DatabaseApi, hash: string, small: boolean, spot: Spot): Promise<string> {
  const waiting = readyOf(pictureRef(hash))
  if (waiting) return waiting.then((p) => { remember(p); return mine.get(keyOf(refHash(p.ref)!, small))! })
  const own = mine.get(keyOf(hash, small))
  if (own) return own
  // 放大看的每次都重新問。
  if (!small) return new Promise((done, fail) => void read(api, [{ hash, spot, done, fail }], false))
  const known = loaded.get(hash)
  if (known && Date.now() - known.at < KEEP) return known.url
  // 畫面上的圖已經讀進來了，網址收掉也還在。
  known?.url.then((url) => setTimeout(() => URL.revokeObjectURL(url), 10_000), () => {})
  const url = ask(api, hash, spot)
  loaded.set(hash, { at: Date.now(), url })
  // 斷線或看不到的不要記著，下次再試。
  url.catch(() => { if (loaded.get(hash)?.url === url) loaded.delete(hash) })
  return url
}

/** 內容是傳上來的，不能打字。 */
export const isUpload = (kind: Field['kind']) => kind === 'image' || kind === 'file'
const isUrl = (v: unknown): v is string => typeof v === 'string' && /^https?:\/\/\S+$/i.test(v.trim())
/** 這一格放的是不是圖片：圖片欄位，或名稱看得出來、放網址的文字欄位。 */
export const pictureOf = (field: Field, v: CellValue | undefined): string | null =>
  field.kind === 'image' ? (v ? String(v) : null) : (field.kind === 'text' || field.kind === 'longtext') && PICTURES.test(field.name) && isUrl(v) ? v.trim() : null

/** 捲到了才讀，很多張時才不會一次全部下載。now 是列印時，馬上讀。 */
export function Photo({ value, small = true, now = false, alt = '', onFail }: { value: string; small?: boolean; now?: boolean; alt?: string; onFail?: () => void }) {
  const api = useContext(ApiContext), { table, row, past, asked } = useSpot()
  const hash = refHash(value)
  const [src, setSrc] = useState(hash ? null : value)
  const [failed, setFailed] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  const fail = () => { setFailed(true); onFail?.() }
  useEffect(() => {
    setFailed(false)
    if (!hash) return setSrc(value)
    setSrc(null)
    let live = true
    const read = () => { if (api) load(api, hash, small, { table, row, past, asked }).then((url) => { if (live) setSrc(url) }, () => { if (live) fail() }); else fail() }
    if (now || !box.current) { read(); return () => { live = false } }
    const watch = new IntersectionObserver((all) => { if (all.some((e) => e.isIntersecting)) { watch.disconnect(); read() } }, { rootMargin: '300px' })
    watch.observe(box.current)
    return () => { live = false; watch.disconnect() }
  }, [api, value, small, now, table, row, past, asked])
  if (failed) return <span className="no-picture" data-failed>圖片打不開</span>
  if (!src) return <span className="no-picture" data-waiting ref={box} aria-label="圖片讀取中" />
  return <img src={src} alt={alt} loading={hash || now ? 'eager' : 'lazy'} decoding="async" draggable={false} referrerPolicy="no-referrer" onError={fail} />
}

// ---- 放大看 ----

const OPEN = 'tabloom:picture'
/** 放大看一張圖。 */
export const enlarge = (value: string, title: string, spot: Spot) => dispatchEvent(new CustomEvent(OPEN, { detail: { value, title, spot } }))

interface Shown { value: string; title: string; spot: Spot }

/** 整個畫面只有一個，誰都可以請它打開。 */
export function PictureViewer() {
  const api = useApi()
  const [shown, setShown] = useState<Shown | null>(null)
  useEffect(() => {
    const open = (e: Event) => setShown((e as CustomEvent<Shown>).detail)
    addEventListener(OPEN, open)
    return () => removeEventListener(OPEN, open)
  }, [])
  if (!shown) return null
  const { value, title, spot } = shown, hash = refHash(value)
  const download = async () => {
    const blob = await fetch(await load(api, hash!, false, spot)).then((r) => r.blob())
    const type = pictureType(new Uint8Array(await blob.slice(0, 16).arrayBuffer()))
    saveFile(blob, `${title}.${type === 'image/jpeg' || !type ? 'jpg' : type.slice(6)}`)
  }
  return (
    <Dialog wide title={title} onClose={() => setShown(null)}>
      <div className="big-picture"><SpotContext value={spot}><Photo key={value} value={value} small={false} now alt={title} /></SpotContext></div>
      <div className="actions">
        {hash ? <button onClick={() => void download().catch(() => {})}>{innerWidth < 700 ? '存到手機' : '存到電腦'}</button> : <a className="link" href={value} target="_blank" rel="noopener noreferrer">在新分頁打開</a>}
        <button className="primary" autoFocus onClick={() => setShown(null)}>關閉</button>
      </div>
    </Dialog>
  )
}

/** 格子與卡片裡的小圖，點一下放大。放在按鈕裡時，點下去是那個按鈕的事。 */
export function Thumb({ value, title, now }: { value: string; title: string; now?: boolean }) {
  const spot = useSpot()
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [value])
  return (
    <span className="thumb" data-failed={failed || undefined} title={failed ? '圖片打不開，可能已經移走，或網址不對' : '點一下放大'}
      onClick={(e) => { if (failed || e.currentTarget.closest('button')) return; e.stopPropagation(); enlarge(value, title, spot) }}>
      <Photo value={value} now={now} alt={title} onFail={() => setFailed(true)} />
    </span>
  )
}

/** 一段文字，或檔案裡的一張圖。 */
export const TextOrPicture = ({ text, title }: { text: string; title: string }) => (refHash(text) ? <Thumb value={text} title={title} /> : text)

// ---- 上傳 ----

export const toBlob = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob>((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error('這張圖片太大，讀不進來。'))), 'image/jpeg', quality))
function shrink(image: ImageBitmap, side: number) {
  const scale = Math.min(1, side / Math.max(image.width, image.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.width * scale))
  canvas.height = Math.max(1, Math.round(image.height * scale))
  const pen = canvas.getContext('2d')!
  // JPG 沒有透明，不先塗白的話，透明的地方會變成黑色。
  pen.fillStyle = '#fff'
  pen.fillRect(0, 0, canvas.width, canvas.height)
  pen.imageSmoothingQuality = 'high'
  pen.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas
}

/** 手機拍的照片動輒 5 MB，先在這裡縮小；本來就小的照原樣存，同一張圖才會是同一個代號。 */
export async function preparePicture(file: Blob): Promise<Prepared> {
  const bytes = new Uint8Array(await file.arrayBuffer()), type = pictureType(bytes)
  const image = await createImageBitmap(type ? new Blob([bytes], { type }) : file).catch(() => null)
  if (!image) throw new Error(/hei[cf]/i.test(file.type) ? '這是 iPhone 的 HEIC 格式，這個瀏覽器打不開。請先存成 JPG，或改用手機上傳。' : '這不是看得懂的圖片，請用 JPG、PNG、GIF 或 WebP。')
  const long = Math.max(image.width, image.height)
  // 縮小會讓動畫停住，所以會動的只要放得下就不縮。
  let data = type && (type === 'image/gif' ? bytes.length <= MAX_PICTURE : long <= PICTURE_SIDE && bytes.length <= MAX_PICTURE / 2) ? new Blob([bytes], { type }) : null
  for (const quality of [.88, .7, .5]) if (!data || data.size > MAX_PICTURE) data = await toBlob(shrink(image, PICTURE_SIDE), quality)
  let thumb = data!.size > 30_000 ? await toBlob(shrink(image, THUMB_SIDE), .8) : null
  if (thumb && (thumb.size > MAX_THUMB || thumb.size >= data!.size)) thumb = null
  image.close()
  const sha = async (b: Blob) => sha256(new Uint8Array(await b.arrayBuffer())), whole = await sha(data!)
  // 和伺服器算的一樣，見 server/row/pictures.ts。
  return { ref: pictureRef(thumb ? sha256(new TextEncoder().encode(whole + await sha(thumb))) : whole), data: data!, thumb }
}

export const base64 = (blob: Blob) => new Promise<string>((done, fail) => {
  const reader = new FileReader()
  reader.onload = () => done((reader.result as string).split(',')[1]!)
  reader.onerror = () => fail(new Error('讀不到這個檔案，請再試一次。'))
  reader.readAsDataURL(blob)
})
export const sendPicture = async (api: DatabaseApi, p: Prepared) => (await api.saveImage(await base64(p.data), p.thumb ? await base64(p.thumb) : undefined)).value

/** 縮小、上傳，回傳可以存進格子的代號。 */
export async function uploadPicture(api: DatabaseApi, file: Blob) {
  const ready = await preparePicture(file), value = await sendPicture(api, ready)
  remember({ ...ready, ref: value })
  return value
}

/** 剪貼簿或拖進來的東西裡的第一張圖。 */
export const imageIn = (from: DataTransfer | null): File | null =>
  [...(from?.files ?? [])].find((f) => f.type.startsWith('image/')) ?? null
/** 拖曳途中還讀不到檔案，只知道有沒有。 */
export const dragsFile = (from: DataTransfer) => from.types.includes('Files')

/** 放一張圖：選檔案、手機拍照、拖進來、貼上，或填網址。 */
export function PictureInput({ id, field, value, autoFocus, onChange, onLate }: { id?: string; field: Field; value: string; autoFocus?: boolean; onChange: (value: CellValue) => void; /** 傳到一半就去做別的，後來才失敗。 */ onLate?: (message: string) => void }) {
  const api = useApi()
  const phone = usePhone()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [over, setOver] = useState(false)
  const [typing, setTyping] = useState(isUrl(value))
  const file = useRef<HTMLInputElement>(null)
  // 上傳時不能用 disabled：焦點會掉，格子的編輯框就跟著收起來。
  // 還沒傳完就存檔的話，圖會不見。
  useEffect(() => file.current!.setCustomValidity(busy ? '圖片還在上傳，請等一下。' : ''), [busy])
  const take = (picked: Blob | null | undefined) => {
    if (!picked || busy) return
    setBusy(true)
    setError('')
    uploadPicture(api, picked).then((v) => { setTyping(false); onChange(v) }, (e: Error) => (file.current ? setError(e.message) : onLate?.(`「${field.name}」的圖片沒有放進去：${e.message}`))).finally(() => setBusy(false))
  }
  return (
    <div className="picture-input" data-over={over || undefined} data-uploading={busy || undefined}
      onPaste={(e) => { const image = imageIn(e.clipboardData); if (image && !e.clipboardData.getData('text/plain')) { e.preventDefault(); e.stopPropagation(); take(image) } }}
      onDragOver={(e) => { if (dragsFile(e.dataTransfer)) { e.preventDefault(); setOver(true) } }} onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault(); e.stopPropagation(); setOver(false)
        const image = imageIn(e.dataTransfer)
        if (image) take(image); else setError('拖進來的不是圖片。')
      }}>
      {value && !busy && (refHash(value) || isUrl(value)) && <Thumb value={value} title={field.name} now />}
      <div className="picture-tools">
        <button type="button" id={id} autoFocus={autoFocus} aria-disabled={busy} onClick={() => { if (!busy) file.current!.click() }}>{busy ? '上傳中…' : value ? '換一張' : phone ? '拍照或選圖片' : '選圖片'}</button>
        {value && !busy && <button type="button" className="link" onClick={() => { setTyping(false); onChange(null) }}>拿掉</button>}
        {!typing && !busy && <button type="button" className="link" onClick={() => setTyping(true)}>改填網址</button>}
      </div>
      {typing && <input aria-label="圖片的網址" placeholder="https://…/a.jpg" value={refHash(value) ? '' : value} onChange={(e) => onChange(e.target.value.trim() || null)} />}
      {!value && !typing && !busy && !phone && <span className="hint">也可以把圖片拖進來，或複製圖片後按 Ctrl+V 貼上。</span>}
      {error && <span className="error" role="alert">{error}</span>}
      <input ref={file} className="picture-file" type="file" tabIndex={-1} accept={ACCEPT} aria-label={`「${field.name}」的圖片`} onChange={(e) => { take(e.target.files?.[0]); e.target.value = '' }} />
    </div>
  )
}
