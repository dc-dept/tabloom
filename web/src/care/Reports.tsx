import { useSees } from '../access/Sees.tsx'
import { useEffect, useRef, useState } from 'react'
import { canCorrect, type CellValue, type Report, type Row, type Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { sentText, toApprove, useWaiting } from '../access/Gate.tsx'
import { forgetChange, recordFor } from '../row/history.ts'
import { useReady } from '../table/Made.tsx'
import { useMissing } from './Missing.tsx'
import { useShared } from '../ui/shared.ts'
import { linkTo } from '../ui/place.ts'
import type { Duty } from '../notify/Reminders.tsx'
import { textOf } from '../row/RowHistory.tsx'
import { Hint, Waiting } from '../ui/ui.tsx'
import { useDoing } from '../platform/usage.ts'
import { ValueInput } from '../row/ValueInput.tsx'

const short = (email: string | null) => email?.split('@')[0] ?? '已經離開的同事'
const day = new Intl.DateTimeFormat('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

/** 大家說哪裡有錯：維護的人看到要處理的，說的人看到處理好了沒有。 */
export const useReports = () => useShared(useApi(), 'reports', (api) => api.reports())

export const toFix = (all: Report[], table?: string) => all.filter((r) => r.keep && !r.done && (table === undefined || r.table === table))

/** 左邊「要處理的」旁邊的件數。 */
export function ReportCount({ duties }: { duties: Duty[] }) {
  return <Waiting n={useWorkCount(duties)} says="件要處理" />
}
/** 有幾件要做：左邊、首頁與「要處理的」都用這一個數字。 */
export function useWorkCount(duties: Duty[]) {
  const lacking = useMissing().length, filled = useReady().length, { list, seen } = useWaiting(), wrong = toFix(useReports()).length, asks = toApprove(list).length, back = list.filter((p) => p.mine && p.state === 'refused' && !seen.includes(p.id)).length, { asked, still } = useSees(), n = wrong + asks + back + lacking + filled + asked.length + still.length
  return n + duties.reduce((sum, d) => sum + d.count, 0)
}

type OnDone = (text: string, undo: (() => Promise<void>) | null) => void

/** 同事說的一件：填了對的內容就按一下照著改，也可以不改並說為什麼。 */
function Said({ db, table, item: r, named, onOpen, onDone }: { db: string; table: Table; item: Report; /** 不在那一筆的畫面上時，要說是哪一筆。 */ named?: boolean; onOpen?: () => void; onDone: OnDone }) {
  const api = useApi()
  const [keeping, setKeeping] = useState(false)
  const [why, setWhy] = useState('')
  const who = short(r.by), gone = r.label === null
  const field = (name: string) => table.fields.find((f) => f.name === name)
  const edits = r.edits.filter((e) => field(e.field)), text = (e: Report['edits'][number], v: CellValue) => textOf(field(e.field)!, v, e)
  /** 已經有人改成這樣的那幾格不用再改。 */
  const left = edits.filter((e) => text(e, e.before) !== text(e, e.after))
  const act = useAction(async (how: 'applied' | 'done' | 'kept') => {
    if (how !== 'applied') {
      await api.settleReport(r.id, how, why.trim())
      return onDone(how === 'kept' ? `沒有改，已經把原因告訴 ${who}` : `已經告訴 ${who} 處理好了`, null)
    }
    const { undo, skipped, proposed } = await api.change(r.table, { update: [{ id: r.row, values: Object.fromEntries(left.map((e) => [e.field, e.after])), expect: Object.fromEntries(left.map((e) => [e.field, e.before])) }] })
    if (skipped) throw new Error('剛剛有人改了這一筆，所以沒有動。請看過現在的內容，再按一次。')
    recordFor(db, r.table, undo)
    // 自己改的也要別人同意時，表上還沒變，這一件先留著。
    if (proposed) return onDone(sentText(proposed, !!undo?.update?.length, table.gate), null)
    // 已經改好了；這時剛好有別人按了處理好，不算沒做成。
    await api.settleReport(r.id, 'applied').catch(() => {})
    onDone(`已照 ${who} 寫的改好${left.map((e) => `「${e.field}」`).join('')}`, undo && (async () => { await api.change(r.table, undo); forgetChange(db, r.table, undo); await api.reopenReport(r.id) }))
  }, () => {})
  return (
    <div className="asked">
      <div className="asked-head">
        <span>{who}{r.ai ? ' 透過 AI ' : /[!-~]$/.test(who) && ' '}說{gone ? `「${r.table}」已經刪除的一筆有錯` : named ? <>「{r.table}」的<a href={linkTo(db, r.table, r.row)}>「{r.label}」</a>有錯</> : '這一筆有錯'} <span className="hint">{day.format(new Date(r.at))}</span></span>
        <span className="ask-actions">
          {left.length > 0 && !gone ? <button type="button" className="todo-fix" disabled={act.busy} onClick={() => act.run('applied')}>照這樣改</button>
            : <button type="button" disabled={act.busy} onClick={() => act.run('done')}>處理好了</button>}
          {!gone && <button type="button" disabled={act.busy} aria-expanded={keeping} onClick={() => setKeeping(!keeping)}>不改</button>}
          {onOpen && !gone && <button type="button" className="link" onClick={onOpen}>打開來改</button>}
        </span>
      </div>
      {edits.length > 0 && <dl className="asked-edits">{edits.map((e) => (
        <div key={e.field}><dt>{e.field}</dt>
          <dd>{left.includes(e) ? <>{!gone && <><s>{text(e, e.before)}</s> → </>}<b>{text(e, e.after)}</b></> : <><b>{text(e, e.after)}</b> <span className="hint">現在已經是這樣</span></>}
            {'was' in e && left.includes(e) && <span className="todo-why">他寫的時候是「{text(e, e.was ?? null)}」，後來又有人改過。</span>}</dd></div>
      ))}</dl>}
      {r.note && <p className="asked-note">{r.note}</p>}
      {act.error && <p className="error" role="alert">{act.error}</p>}
      {keeping && (
        <div className="report-form">
          <label>為什麼不改？<textarea rows={2} maxLength={1000} autoFocus value={why} onChange={(e) => setWhy(e.target.value)} placeholder="例如：下個月才交接，現在還是原本的人" /></label>
          <div className="actions"><button type="button" onClick={() => setKeeping(false)}>取消</button><button type="button" className="primary" disabled={act.busy || !why.trim()} onClick={() => act.run('kept')}>告訴 {who}</button></div>
        </div>
      )}
    </div>
  )
}

/** 「要處理的」裡，一件一件列出同事說了什麼。 */
export function ReportLines({ db, tables, reports, onOpen, onDone }: { db: string; tables: Table[]; reports: Report[]; onOpen: (r: Report) => void; onDone: OnDone }) {
  return reports.map((r) => {
    const table = tables.find((t) => t.name === r.table)
    return table && <div className="todo-card" key={r.id}><Said db={db} table={table} item={r} named onOpen={() => onOpen(r)} onDone={onDone} /></div>
  })
}

/** 他說了什麼，寫成一句。 */
const saidText = (table: Table, r: Report) => [...r.edits.flatMap((e) => { const f = table.fields.find((x) => x.name === e.field); return f ? `${e.field}改成「${textOf(f, e.after, e)}」` : [] }), r.note].filter(Boolean).join('；')

/** 打開一筆時最上面：同事說了什麼，或自己說的有結果了。 */
export function RowReports({ db, table, row, onDone }: { db: string; table: Table; row: string; onDone: (text: string) => void }) {
  const api = useApi()
  const here = useReports().filter((r) => r.table === table.name && r.row === row), todo = toFix(here), mine = here.filter((r) => r.mine && !r.keep && r.done)
  const fresh = mine.filter((r) => r.how && !r.seen).map((r) => r.id).join()
  useEffect(() => { if (fresh) void api.sawReports(fresh.split(',')).catch(() => {}) }, [api, fresh])
  if (!todo.length && !mine.length) return null
  return (
    <div className="row-reports" role="group" aria-label="同事說的錯">
      {todo.map((r) => <Said key={r.id} db={db} table={table} item={r} onDone={onDone} />)}
      {mine.map((r) => r.how === 'kept'
        ? <p className="notice" key={r.id} role="status">維護的人看過，沒有改：{r.reply}<span className="todo-context">你說的是：{saidText(table, r)}</span></p>
        : <p className="hint" key={r.id} role="status">✓ {r.how === 'applied' ? '已照你寫的改好' : '維護的人處理過了'}：{saidText(table, r)}</p>)}
    </div>
  )
}

interface Half { note: string; draft: Record<string, CellValue> }
const half = new Map<string, Half>()
/** 寫到一半的，再打開時接著寫。 */
export const halfWritten = (table: string, row: string) => half.has(`${table}/${row}`)
const EMPTY: Half = { note: '', draft: {} }
const blank = (v: CellValue | undefined): CellValue => (v === undefined || v === '' ? null : v)

/** 不能改的人說這筆有錯：挑哪一欄不對，直接填對的；填不了的用文字說。 */
export function SayWrong({ table, row, writing, onWriting }: { table: Table; row: Row; /** 按了最下面的「這筆有錯」。 */ writing: boolean; onWriting: (on: boolean) => void }) {
  const api = useApi()
  const waiting = useReports().filter((r) => r.table === table.name && r.row === row.id && r.mine && !r.done)
  // 寫到一半關掉，再打開這一筆時還在。
  const key = `${table.name}/${row.id}`
  const [{ note, draft }, write] = useState(half.get(key) ?? EMPTY)
  const set = (next: Partial<Half>) => write((now) => { const all = { ...now, ...next }; if (all.note.trim() || Object.keys(all.draft).length) half.set(key, all); else half.delete(key); return all })
  const [keeper, setKeeper] = useState('')
  useEffect(() => { if (writing || waiting.length) api.care(table.name).then((c) => setKeeper(c?.left === 'nobody' ? '' : c?.who ?? ''), () => {}) }, [api, table.name, writing, waiting.length > 0])
  useDoing('report', writing)
  const close = () => { half.delete(key); write(EMPTY); onWriting(false) }
  const fields = table.fields.filter(canCorrect), picked = fields.filter((f) => f.name in draft)
  const others = table.fields.filter((f) => !canCorrect(f) && !f.primaryKey && f.kind !== 'masked')
  const changes = picked.filter((f) => blank(draft[f.name]) !== blank(row.values[f.name])).map((f) => ({ field: f.name, value: blank(draft[f.name]) }))
  const send = useAction(async () => { await api.report(table.name, row.id!, note.trim(), changes); close() }, () => {})
  // 多出一格要填的時候，下面的按鈕還是看得到。
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { if (writing) end.current?.scrollIntoView({ block: 'nearest' }) }, [writing, picked.length])
  const pick = (name: string) => {
    if (name in draft) { const { [name]: _, ...rest } = draft; return set({ draft: rest }) }
    const f = fields.find((x) => x.name === name)!, now = row.values[name] ?? null
    // 打勾的不對，就是相反。
    set({ draft: { ...draft, [name]: f.kind === 'checkbox' ? now !== true : now } })
  }
  if (!writing && !waiting.length) return null
  return (
    <div className="row-reports">
      {waiting.map((r) => <p className="sent" key={r.id} role="status"><strong>✓ 已經告訴維護的人{keeper && `（${keeper}）`}</strong>，等他處理：{saidText(table, r)}</p>)}
      {writing ? (
        // 外面是整筆資料的表單，在這裡按 Enter 不能送出那一個。
        <div className="report-form" onKeyDown={(e) => { if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault() }}>
          {fields.length > 0 && (
            <div role="group" aria-label="哪一欄不對？"><span>哪一欄不對？</span>
              <div className="wrong-fields">{fields.map((f) => <button type="button" key={f.name} aria-pressed={f.name in draft} onClick={() => pick(f.name)}>{f.name}</button>)}</div></div>
          )}
          {picked.map((f) => {
            const i = fields.indexOf(f)
            return <div className="wrong-field" key={f.name} /* 先填著原本的，直接打字就整個換掉。 */ onFocus={(e) => { if (e.target instanceof HTMLInputElement && e.target.type !== 'checkbox') e.target.select() }}><label htmlFor={`wrong-${i}`}>「{f.name}」應該是 <span className="hint">現在是「{textOf(f, row.values[f.name] ?? null, { field: f.name, before: null, after: null, labels: {} })}」</span></label>
              <ValueInput id={`wrong-${i}`} field={f} autoFocus value={draft[f.name]!} onChange={(v) => write((now) => { const all = { ...now, draft: { ...now.draft, [f.name]: v } }; half.set(key, all); return all })} /></div>
          })}
          <label>{picked.length ? '還有要說的嗎？（可以不寫）' : fields.length ? '或用文字說' : '哪裡不對？'}<textarea rows={2} maxLength={1000} value={note} onChange={(e) => set({ note: e.target.value })} placeholder={picked.length ? '例如：上週已經交接' : '例如：這台已經報廢了'} /></label>
          {others.length > 0 && fields.length > 0 && <Hint>{others.slice(0, 3).map((f) => `「${f.name}」`).join('')}{others.length > 3 && `等 ${others.length} 欄`}不對的話，用文字說。</Hint>}
          <Hint>維護的人同意後，表上才會改。</Hint>
          {send.error && <p className="error" role="alert">{send.error}</p>}
          <div className="actions" ref={end}><button type="button" onClick={close}>取消</button><button type="button" className="primary" disabled={send.busy || (!note.trim() && !changes.length)} onClick={send.run}>告訴維護的人</button></div>
        </div>
      ) : null}
    </div>
  )
}
