import { useEffect, useRef, useState } from 'react'
import { cleanName, filesOf, joinFiles, MAX_FILE, MAX_FILES, type Attached } from '../../../shared/row/files.ts'
import type { CellValue, Field } from '../../../shared/types.ts'
import { useApi, type DatabaseApi } from '../api.ts'
import { saveFile } from '../ui/files.ts'
import { base64, dragsFile, useSpot } from './pictures.tsx'
import { usePhone } from '../ui/phone.ts'
import { Found } from '../ui/ui.tsx'

/** 自己剛傳的，還沒存進格子也下載得到。 */
const mine = new Map<string, Blob>()

/** 上傳幾個檔案，接在這一格原本的後面；回傳要存進格子的內容。 */
export async function uploadFiles(api: DatabaseApi, files: File[], before: CellValue | undefined, tell?: (name: string) => void) {
  const kept = filesOf(before)
  // 全部先檢查過再傳，才不會傳到一半才說放不下。
  if (kept.length + files.length > MAX_FILES) throw new Error(`一格最多放 ${MAX_FILES} 個檔案。`)
  const large = files.find((f) => f.size > MAX_FILE)
  if (large) throw new Error(`「${large.name}」有 ${Math.ceil(large.size / 1024 / 1024)} MB，一個檔案最多 ${MAX_FILE / 1024 / 1024} MB。`)
  const empty = files.find((f) => !f.size)
  if (empty) throw new Error(`「${empty.name}」是空的，或是一個資料夾。`)
  for (const file of files) {
    tell?.(file.name)
    const { hash } = await api.saveAttachment(await base64(file)), name = cleanName(file.name)
    mine.set(hash, new Blob([file]))
    // 同一個檔案又放一次，留一個就好。
    if (!kept.some((k) => k.hash === hash && k.name === name)) kept.push({ hash, name })
  }
  return joinFiles(kept)
}

/** 一個檔案，點一下就下載；只會存到電腦，不會在瀏覽器裡打開。放在按鈕裡時，點下去是那個按鈕的事。 */
function Attachment({ file, terms = [], tab }: { file: Attached; terms?: string[]; /** 用 Tab 走得到；表格裡是用方向鍵，不要多停好幾次。 */ tab?: boolean }) {
  const api = useApi(), spot = useSpot()
  const [state, setState] = useState<'reading' | string | null>(null)
  const get = () => {
    if (state === 'reading') return
    setState('reading')
    const own = mine.get(file.hash)
    void (own ? Promise.resolve(own) : api.attachment(file.hash, spot)).then((blob) => { saveFile(blob, file.name); setState(null) }, (e: Error) => setState(e.message))
  }
  const failed = state !== null && state !== 'reading'
  return (
    <span className="attachment" role="link" tabIndex={tab ? 0 : undefined} onKeyDown={(e) => { if (tab && e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); get() } }} data-failed={failed || undefined} title={failed ? `下載不了：${state}` : `下載「${file.name}」`}
      onClick={(e) => { if (e.currentTarget.closest('button')) return; e.stopPropagation(); get() }}>
      <span className="ellipsis"><Found text={file.name} terms={terms} /></span>{state && <span className="hint">{failed ? '下載不了' : '下載中…'}</span>}
    </span>
  )
}

/** 一格裡的附件。 */
export const Attachments = ({ value, terms, tab }: { value: CellValue | undefined; terms?: string[]; tab?: boolean }) => (
  <span className="attachments">{filesOf(value).map((f, i) => <Attachment key={`${f.hash}${i}`} file={f} terms={terms} tab={tab} />)}</span>
)

/** 放附件：選檔案、拖進來或貼上，一次可以好幾個。 */
export function FilesInput({ id, field, value, autoFocus, onChange, onLate }: { id?: string; field: Field; value: string; autoFocus?: boolean; onChange: (value: CellValue) => void; /** 傳到一半就去做別的，後來才失敗。 */ onLate?: (message: string) => void }) {
  const api = useApi()
  const phone = usePhone()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [over, setOver] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  // 上傳時不能用 disabled：焦點會掉，格子的編輯框就跟著收起來。
  useEffect(() => picker.current!.setCustomValidity(busy ? '檔案還在上傳，請等一下。' : ''), [busy])
  const take = (picked: File[]) => {
    if (!picked.length || busy) return
    setBusy(picked[0]!.name)
    setError('')
    uploadFiles(api, picked, value, setBusy).then(onChange, (e: Error) => (picker.current ? setError(e.message) : onLate?.(`「${field.name}」的檔案沒有放進去：${e.message}`))).finally(() => setBusy(''))
  }
  const files = filesOf(value)
  return (
    <div className="picture-input files-input" data-over={over || undefined} data-uploading={!!busy || undefined}
      onPaste={(e) => { const all = [...e.clipboardData.files]; if (all.length) { e.preventDefault(); e.stopPropagation(); take(all) } }}
      onDragOver={(e) => { if (dragsFile(e.dataTransfer)) { e.preventDefault(); setOver(true) } }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); take([...e.dataTransfer.files]) }}>
      {files.length > 0 && <ul>{files.map((f, i) => (
        <li key={`${f.hash}${i}`}><Attachment file={f} tab />
          {!busy && <button type="button" className="link" aria-label={`拿掉「${f.name}」`} onClick={() => onChange(joinFiles(files.filter((_, at) => at !== i)))}>拿掉</button>}</li>
      ))}</ul>}
      <button type="button" id={id} autoFocus={autoFocus} aria-disabled={!!busy} onClick={() => { if (!busy) picker.current!.click() }}>{busy ? '上傳中…' : files.length ? '再放一個檔案' : '選檔案'}</button>
      {busy ? <span className="hint">正在上傳「{busy}」</span> : !files.length && !phone && <span className="hint">也可以把檔案拖進來，一次好幾個也行。一個最多 {MAX_FILE / 1024 / 1024} MB。</span>}
      {error && <span className="error" role="alert">{error}</span>}
      <input ref={picker} className="picture-file" type="file" multiple tabIndex={-1} aria-label={`「${field.name}」的檔案`} onChange={(e) => { take([...e.target.files ?? []]); e.target.value = '' }} />
    </div>
  )
}
