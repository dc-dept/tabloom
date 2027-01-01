import { useEffect, useRef, useState } from 'react'
import { kindOfFile, MAX_ORIGINAL, type Basis, type Found as Passage, type Original, type Piece, type Shelf } from '../../../shared/row/originals.ts'
import { useApi, type DatabaseApi } from '../api.ts'
import { RemoveButton } from '../database/DatabaseDialogs.tsx'
import { saveFile } from '../ui/files.ts'
import { usePhone } from '../ui/phone.ts'
import { linkTo } from '../ui/place.ts'
import { Dialog, Hint } from '../ui/ui.tsx'
import { base64, dragsFile, uploadPicture } from './pictures.tsx'

// 原檔：傳上來的檔案照原樣留著。AI 從這裡讀，匯入之後也查得到是從哪一份來的（server/row/originals.ts）。

const MB = 1024 * 1024
const sizeOf = (bytes: number) => (bytes >= MB ? `${(bytes / MB).toFixed(1).replace(/\.0$/, '')} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`)
const when = new Intl.DateTimeFormat('zh-TW', { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' })

/** 存一份原檔，回傳編號；圖片順便縮小一張，才放得進圖片欄位。 */
export async function keepOriginal(api: DatabaseApi, file: File): Promise<string> {
  if (file.size > MAX_ORIGINAL) throw new Error(`「${file.name}」有 ${sizeOf(file.size)}，一個最多 ${MAX_ORIGINAL / MB} MB。`)
  if (!file.size) throw new Error(`「${file.name}」是空的，或是一個資料夾。`)
  const picture = kindOfFile(file.name) === 'picture' ? await uploadPicture(api, file) : undefined
  return (await api.keepOriginal(file.name, await base64(file), picture)).id
}

/** 下載整份；看不到的人沒有這個按鈕。 */
function Download({ id, name }: { id: string; name: string }) {
  const api = useApi(), [state, setState] = useState('')
  return <><button type="button" className="link" disabled={state === '…'} aria-label={`下載「${name}」`} onClick={() => { setState('…'); api.original(id).then((b) => { saveFile(b, name); setState('') }, (e: Error) => setState(e.message)) }}>下載</button>{state && state !== '…' && <span className="error" role="alert">{state}</span>}</>
}

/** 讀好的文字或圖。 */
function Inside({ file }: { file: Original }) {
  const api = useApi()
  const [pieces, setPieces] = useState<Piece[]>([]), [next, setNext] = useState<number | null>(0), [said, setSaid] = useState(''), [src, setSrc] = useState('')
  const more = (from: number) => api.originalText(file.id, from).then((r) => { setPieces((all) => [...all, ...r.pieces]); setNext(r.next); setSaid(r.file.said ?? (r.file.read === 'waiting' ? '還在讀，等一下再打開。' : r.file.kind === 'other' ? '這種檔案看不到內容，請下載後打開。' : '')) }, (e: Error) => { setSaid(e.message); setNext(null) })
  useEffect(() => {
    if (file.kind !== 'picture') return void more(0)
    let url = ''
    api.original(file.id).then((b) => { url = URL.createObjectURL(b); setSrc(url) }, (e: Error) => setSaid(e.message))
    return () => URL.revokeObjectURL(url)
  }, [])
  return (
    <div className="original-inside">
      {src && <img src={src} alt={file.name} />}
      {pieces.map((p, i) => <div key={i}>{p.title && p.title !== pieces[i - 1]?.title && <h4>{p.title}</h4>}{p.head && p.head !== pieces[i - 1]?.head && <b>{p.head}</b>}<p>{p.body}</p></div>)}
      {said && <Hint>{said}</Hint>}
      {!!next && <button type="button" className="link" onClick={() => void more(next)}>再看下面的</button>}
    </div>
  )
}

/** 清掉之後會怎樣，先說清楚。 */
const losing = (f: Original) => (f.tables.length ? `${f.tables.map((t) => `「${t.name}」`).join('、')}的資料都還在，只是之後不能再打開這份原檔。確定？` : '還沒放進任何表，清掉就沒有了。確定？')

function Item({ file, onImport, onChanged }: { file: Original; onImport?: (file: File) => void; onChanged: () => void }) {
  const api = useApi()
  const [open, setOpen] = useState(false), [error, setError] = useState('')
  const put = () => { setError(''); api.original(file.id).then((b) => onImport!(new File([b], file.name)), (e: Error) => setError(e.message)) }
  return (
    <li>
      <div className="original-row">
        <button type="button" className="link ellipsis" title={file.name} aria-expanded={open} disabled={!!file.cleared} onClick={() => setOpen(!open)}>{file.name}</button>
        <span className="hint">{file.cleared ? '原檔清掉了' : sizeOf(file.size)}・{when.format(new Date(file.at))}{file.tables.length > 0 && `・放進了${file.tables.map((t) => `「${t.name}」`).join('、')}`}</span>
      </div>
      {!file.cleared && <div className="original-do">
        {onImport && file.kind === 'sheet' && <button type="button" className="link" aria-label={`把「${file.name}」放進表格`} onClick={put}>放進表格</button>}
        <Download id={file.id} name={file.name} />
        <RemoveButton label={`清掉「${file.name}」`} text="清掉" confirm={losing(file)} action={async () => { await api.clearOriginal(file.id); onChanged() }} />
      </div>}
      {error && <p className="error" role="alert">{error}</p>}
      {open && <Inside file={file} />}
    </li>
  )
}

/** 我傳過的檔案：放進來、找內容、下載與清掉。 */
export function FilesDialog({ db, canUpload, onImport, onClose }: { db: string; canUpload: boolean; onImport?: (file: File) => void; onClose: () => void }) {
  const api = useApi(), phone = usePhone()
  const [shelf, setShelf] = useState<Shelf | null>(null), [error, setError] = useState(''), [sending, setSending] = useState(''), [over, setOver] = useState(false)
  const [search, setSearch] = useState(''), [found, setFound] = useState<Passage[] | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const load = () => api.originals().then(setShelf, (e: Error) => setError(e.message))
  useEffect(() => { void load() }, [api])
  useEffect(() => {
    setFound(null)
    if (!search.trim()) return
    let live = true
    const wait = setTimeout(() => api.findOriginals(search.trim()).then((r) => { if (live) setFound(r.found) }, (e: Error) => { if (live) setError(e.message) }), 300)
    return () => { live = false; clearTimeout(wait) }
  }, [api, search])
  const take = async (files: File[]) => {
    if (!files.length || sending) return
    setError('')
    const failed: string[] = []
    for (const [i, f] of files.entries()) {
      setSending(files.length > 1 ? `${f.name}（${i + 1}／${files.length}）` : f.name)
      try { await keepOriginal(api, f) } catch (e) { failed.push((e as Error).message) }
    }
    setSending('')
    if (failed.length) setError([...new Set(failed)].join(' '))
    await load()
  }
  return (
    <Dialog title="檔案" onClose={onClose} wide>
      {canUpload && <div className="picture-input original-drop" data-over={over || undefined}
        onPaste={(e) => { const all = [...e.clipboardData.files]; if (all.length) { e.preventDefault(); void take(all) } }}
        onDragOver={(e) => { if (dragsFile(e.dataTransfer)) { e.preventDefault(); setOver(true) } }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); void take([...e.dataTransfer.files]) }}>
        <button type="button" className="primary" aria-disabled={!!sending} onClick={() => { if (!sending) picker.current!.click() }}>{sending ? '上傳中…' : '選檔案或圖片'}</button>
        <span className="hint" role="status">{sending ? `正在上傳「${sending}」` : `${phone ? '' : '也可以拖進來。'}傳好之後，回到 AI 的對話說要怎麼用。`}</span>
        <input ref={picker} className="picture-file" type="file" multiple tabIndex={-1} aria-label="要傳的檔案或圖片" onChange={(e) => { void take([...e.target.files ?? []]); e.target.value = '' }} />
      </div>}
      {error && <p className="error" role="alert">{error}</p>}
      <input type="search" aria-label="找檔案裡的內容" placeholder="找檔案裡的內容，例如：保固多久" value={search} onChange={(e) => setSearch(e.target.value)} />
      {found ? <ul className="originals">{found.map((f, i) => (
        <li key={i}><p className="original-said">{f.text}</p>
          <span className="hint">{f.file.name}{f.title && `・${f.title}`}{f.by === 'meaning' && '・意思相近'}</span>{' '}
          {f.rows.map((r) => <a key={`${r.table}/${r.id}`} href={linkTo(db, r.table, r.id)} onClick={onClose}>看「{r.table}」的這一筆</a>)}
          {f.file.whole && <Download id={f.file.id} name={f.file.name} />}</li>
      ))}{!found.length && <li><Hint>你看得到的檔案裡沒有找到。</Hint></li>}</ul>
        : shelf && <><ul className="originals">{shelf.files.map((f) => <Item key={f.id} file={f} onImport={onImport} onChanged={() => void load()} />)}</ul>
          {!shelf.files.length && <Hint>還沒有傳過檔案。</Hint>}
          {shelf.files.length > 0 && <p className="hint original-used" data-full={shelf.used > shelf.most * 0.9 || undefined}>用了 {sizeOf(shelf.used)}，每人最多 {sizeOf(shelf.most)}</p>}</>}
      <div className="actions"><button onClick={onClose}>關閉</button></div>
    </Dialog>
  )
}

/** 這一筆當初是從哪份檔案來的；沒有就不出現。 */
export function FromFiles({ table, row }: { table: string; row: string }) {
  const api = useApi(), [all, setAll] = useState<Basis[]>([])
  useEffect(() => {
    let live = true
    setAll([])
    // 只是補充說明，讀不到時不必打擾。
    api.rowOriginals(table, row).then((b) => { if (live) setAll(b) }, () => {})
    return () => { live = false }
  }, [api, table, row])
  if (!all.length) return null
  return (
    <section className="from-files">
      <h3>從這些檔案來的</h3>
      <ul className="originals">{all.map((b) => <li key={b.id}>{b.picture && <Small id={b.id} name={b.name} />}<span>{b.name}</span> <span className="hint">{when.format(new Date(b.at))}{b.cleared && '・原檔清掉了'}</span> {b.whole && <Download id={b.id} name={b.name} />}{b.quote && <p className="quote">{b.quote}</p>}</li>)}</ul>
    </section>
  )
}

/** 確認 AI 的修改時，直接看得到那張圖；檔案寫出名稱，點一下就下載來對。 */
export function UsedFiles({ files, ids }: { files: { id: string; name: string; picture: boolean; cleared?: true }[]; ids: string[] }) {
  return <span className="used-files">{files.filter((f) => ids.includes(f.id)).map((f) => <span key={f.id}>{f.picture && !f.cleared && <Small id={f.id} name={f.name} />}<span>{f.name}</span> {f.cleared ? <span className="hint">原檔清掉了</span> : <Download id={f.id} name={f.name} />}</span>)}</span>
}
function Small({ id, name }: { id: string; name: string }) {
  const api = useApi(), [src, setSrc] = useState('')
  useEffect(() => {
    let url = '', live = true
    api.original(id).then((b) => { if (live) { url = URL.createObjectURL(b); setSrc(url) } }, () => {})
    return () => { live = false; URL.revokeObjectURL(url) }
  }, [api, id])
  return src ? <img src={src} alt={name} /> : null
}
