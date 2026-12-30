import { useEffect, useState } from 'react'
import { canKeep, type Arrived, type Missing, type Table } from '../../shared/types.ts'
import { CHANGED, useApi } from './api.ts'
import { useAction } from './dialogs.tsx'
import { tableHref } from './place.ts'

/** 同事查不到、說少了的；不知道是誰說的。 */
export function useMissing(): Missing[] {
  const api = useApi()
  const [all, setAll] = useState<Missing[]>([])
  useEffect(() => {
    let live = true
    const load = () => { api.missing().then((r) => { if (live) setAll(r) }, () => {}) }
    load()
    addEventListener(CHANGED, load)
    return () => { live = false; removeEventListener(CHANGED, load) }
  }, [api])
  return all
}

type OnDone = (text: string, undo: () => Promise<void>) => void

function Line({ db, item: { id, table, note, person }, onDone }: { db: string; item: Missing; onDone: OnDone }) {
  const api = useApi()
  const act = useAction(async () => { await api.settleMissing(id); onDone(`不再列出「${note}」`, async () => { await api.settleMissing(id, true) }) }, () => {})
  return (
    <div className="todo-card todo-line">
      <span>{person ? `有同事找不到「${note}」，請你看要不要補` : `有同事用 AI 查不到「${note}」`}。<span className="hint">{table ? <>可以補在<a href={tableHref(db, table)}>「{table}」</a>；已經有的話，可能是他看不到</> : '現在沒有合適的表，只有你看得到這一則'}</span>
        {act.error && <span className="error" role="alert">{act.error}</span>}</span>
      <button disabled={act.busy} onClick={() => act.run()}>不用再列</button>
    </div>
  )
}

/** 「要處理的」裡，列出大家查不到什麼。 */
export const MissingLines = ({ db, missing, onDone }: { db: string; missing: Missing[]; onDone: OnDone }) => missing.map((m) => <Line key={m.id} db={db} item={m} onDone={onDone} />)

// 是誰說的，伺服器不記，所以由他自己的瀏覽器留著收據。內容只有伺服器解得開，放在平台時別的應用程式也看不懂。
const KEPT = 'tabloom:told'
interface Kept { place: string; receipt: string; at: number }
const kept = (): Kept[] => { try { return (JSON.parse(localStorage.getItem(KEPT) ?? '[]') as Kept[]).filter((k) => Date.now() - k.at < 90 * 86_400_000) } catch { return [] } }
const store = (all: Kept[]) => { try { localStorage.setItem(KEPT, JSON.stringify(all.slice(-100))) } catch { /* 存不了，就只是不會告訴他補好了。 */ } }
/** 現在是誰、在哪個資料庫；同一台電腦換人用時分得開。 */
let place = ''
const keep = (receipt: string) => store([...kept(), { place, receipt, at: Date.now() }])

/** 我說過少了的，補好以後在最上面告訴我；看過就不再說。 */
export function ArrivedNotice({ db, user, onShow }: { db: string; user: string; onShow: (table: string, search: string) => void }) {
  const api = useApi(), here = `${user}/${db}`
  const [found, setFound] = useState<(Arrived & { receipt: string })[]>([])
  useEffect(() => { place = here }, [here])
  useEffect(() => {
    let live = true
    const look = () => {
      const mine = kept().filter((k) => k.place === here).slice(-20)
      if (mine.length) api.arrivedMissing(mine.map((k) => k.receipt)).then((all) => { if (live) setFound(all.map((a) => ({ ...a, receipt: mine[a.at]!.receipt }))) }, () => {})
    }
    look()
    addEventListener('focus', look)
    return () => { live = false; removeEventListener('focus', look) }
  }, [api, here])
  const [one] = found
  if (!one) return null
  const done = () => { store(kept().filter((k) => k.receipt !== one.receipt)); setFound(found.slice(1)) }
  return (
    <p className="banner arrived" role="status">你說少了的「{one.note}」，現在「{one.table}」裡找得到了。
      <button className="primary" onClick={() => { done(); onShow(one.table, one.note) }}>打開看</button>
      <button className="link" onClick={done}>知道了</button></p>
  )
}

/** 找不到時，告訴維護的人少了什麼。整張表都由自己維護的人直接補就好，所以不出現。table 是正在看的表。 */
export function TellMissing({ tables, table, text }: { tables: Table[]; table?: Table; /** 剛才找的字。 */ text: string }) {
  const api = useApi()
  const others = tables.filter((t) => !canKeep(t))
  const [open, setOpen] = useState(false), [note, setNote] = useState(''), [to, setTo] = useState('')
  const [told, setTold] = useState<string | null>(null)
  const send = useAction(async () => { const at = table?.name ?? to; const { receipt } = await api.addMissing(at || null, note.trim()); keep(receipt); setTold(at ? `維護「${at}」的人` : '管理者') }, () => {})
  if (table ? canKeep(table) : !others.length) return null
  if (told) return <p className="tell-missing" role="status">✓ 已經告訴{told}（沒有寫出你的名字）</p>
  if (!open) return <button type="button" className="tell-missing" onClick={() => { setNote(text.slice(0, 100)); setOpen(true) }}>告訴維護的人少了這筆</button>
  return (
    <form className="tell-missing" onSubmit={(e) => { e.preventDefault(); send.run() }}>
      <label>少了什麼<input autoFocus required maxLength={100} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      {!table && <label>應該在哪張表<select value={to} onChange={(e) => setTo(e.target.value)}><option value="">不確定，請管理者看</option>{others.map((t) => <option key={t.name}>{t.name}</option>)}</select></label>}
      <p className="hint">只會送出上面寫的，不會寫是誰說的。</p>
      {send.error && <p className="error" role="alert">{send.error}</p>}
      <div className="actions"><button type="button" onClick={() => setOpen(false)}>取消</button><button className="primary" disabled={send.busy || !note.trim()}>告訴維護的人</button></div>
    </form>
  )
}
