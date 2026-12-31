import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { SplitSuggestion, Table } from '../../shared/types.ts'
import { HowMany } from './Advice.tsx'
import { useApi } from './api.ts'
import { tableHref } from './place.ts'
import { arrange, lineKey, linksOf, neighborsOf, sentenceOf, togetherOf, type Edge } from './diagram.ts'
import { Diagram, keyOf, type Focus } from './RelationDiagram.tsx'
import { useAction } from './dialogs.tsx'
import { forgetFor } from './history.ts'
import { SplitDialog } from './SplitDialog.tsx'
import { Dialog, Hint } from './ui.tsx'

/** 用一句話說明一條線，不必看懂圖上的符號。 */
const explain = (e: Edge) => (e.many
  ? `一筆「${e.from}」可以挑好幾筆「${e.to}」，一筆「${e.to}」也可以被好幾筆「${e.from}」挑到`
  : `每一筆「${e.from}」挑一筆「${e.to}」，一筆「${e.to}」可以有好幾筆「${e.from}」`)

/** 一排最多列幾張，其餘的到圖上看。 */
const SHOWN = 3

export const hasLinks = (table: string, tables: Table[]) => { const { to, from } = neighborsOf(table, linksOf(tables)); return to.length + from.length > 0 }

/** 表名下面的一行：左邊是這張表挑的，右邊是挑這張表的；按了就過去。箭頭和關係圖上的一樣，指向被挑的。 */
export function LinkedRow({ db, table, tables, onMap }: { db: string; table: Table; tables: Table[]; onMap: () => void }) {
  const edges = useMemo(() => linksOf(tables), [tables]), { to, from } = neighborsOf(table.name, edges)
  if (!to.length && !from.length) return null
  const side = (names: string[], out: boolean) => (
    <>
      {names.slice(0, SHOWN).map((n) => <a key={n} href={tableHref(db, n)} title={edges.filter((e) => (out ? e.from === table.name && e.to === n : e.from === n && e.to === table.name)).map(explain).join('；')}>{n}</a>)}
      {names.length > SHOWN && <button className="link" onClick={onMap}>還有 {names.length - SHOWN} 張</button>}
    </>
  )
  return (
    <nav className="linked-row" aria-label="和這張表有關聯的表格">
      <span className="hint">關聯</span>
      {to.length > 0 && <>{side(to, true)}<span className="points" aria-label="被挑選">←</span></>}
      <strong aria-current="page">{table.name}</strong>
      {from.length > 0 && <><span className="points" aria-label="被挑選">←</span>{side(from, false)}</>}
      <button className="link" onClick={onMap}>看關係圖</button>
    </nav>
  )
}

/** 不必打開表格，就列出哪些表連在一起；一行一塊，太多的到圖上看。 */
export function Together({ db, tables, onMap }: { db: string; tables: Table[]; onMap: () => void }) {
  const groups = useMemo(() => { const own = tables.filter((t) => !t.archived); return togetherOf(own.map((t) => t.name), linksOf(own)).filter((g) => g.length > 1) }, [tables])
  if (!groups.length) return null
  const [most, longest] = [6, 6]
  return (
    <section className="find-table linked-groups" aria-label="連在一起的表格">
      <h2>連在一起的表格 <button className="link" onClick={onMap}>看關係圖</button></h2>
      <ul>
        {groups.slice(0, most).map((g) => <li key={g[0]}>{g.slice(0, longest).map((n) => <a key={n} href={tableHref(db, n)}>{n}</a>)}{g.length > longest && <span className="hint">還有 {g.length - longest} 張</span>}</li>)}
      </ul>
      {groups.length > most && <button className="link" onClick={onMap}>還有 {groups.length - most} 組，到關係圖看</button>}
    </section>
  )
}

/** 畫出每張表記了什麼、怎麼連在一起，也在這裡連起兩張表或拆開重複的內容。 */
export function Relations({ db, tables, start, near, canCreate, reload, onOpen, onClose }: {
  db: string; /** 從哪張表打開的，先亮出和它有關的。 */ start: string | null; /** 正在看的表，圖從這裡開始看。 */ near: string | null; tables: Table[]; canCreate: boolean; reload: () => Promise<void>
  onOpen: (table: string) => void; onClose: () => void
}) {
  const api = useApi()
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  /** 圖大約有多大的地方，決定往右排還是往下排；打開之後不再變，圖才不會自己換方向。 */
  const map = useRef<HTMLDivElement>(null), [room, setRoom] = useState<{ width: number; height: number } | null>(null)
  useLayoutEffect(() => { const wide = innerWidth > 760; setRoom({ width: (map.current?.clientWidth || (wide ? innerWidth - 300 : innerWidth - 32)) - 2, height: innerHeight * (wide ? 0.62 : 0.46) - 2 }) }, [])
  const diagram = useMemo(() => arrange(tables, open, room ?? undefined), [tables, open, room])
  const { boxes, edges, alone } = diagram
  const [focus, setFocus] = useState<Focus>(null)
  const [wanted, setPicked] = useState(start)
  /** 沒有連結的表不在圖上，不能亮。 */
  const picked = boxes.some((b) => b.table.name === wanted) ? wanted : null
  const [lined, setLined] = useState<string | null>(null)
  const line = diagram.lines.find((l) => lineKey(l) === lined)
  const told = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (lined) told.current?.scrollIntoView({ block: 'nearest' }) }, [lined])
  const pick = (name: string | null) => { setPicked(name); setLined(null) }
  const toggle = (name: string) => setOpen((o) => { const next = new Set(o); if (!next.delete(name)) next.add(name); return next })
  const listed = picked ? edges.filter((e) => e.from === picked || e.to === picked) : edges
  const [connecting, setConnecting] = useState(false)
  const [splitting, setSplitting] = useState<SplitSuggestion | null>(null)
  const [done, setDone] = useState('')
  const [found, setFound] = useState<SplitSuggestion[]>([])
  const editable = tables.some((t) => t.can.alter && t.primaryKey)
  useEffect(() => {
    if (!canCreate || !editable) return
    let current = true
    // 只是建議，找不到或出錯都不影響看圖。
    api.splits().then((s) => { if (current) setFound(s) }, () => {})
    return () => { current = false }
  }, [api, tables, canCreate, editable])
  const suggestions = found.filter((s) => tables.some((t) => t.name === s.table))

  const watch = (at: NonNullable<Focus>) => ({ onMouseEnter: () => setFocus(at), onMouseLeave: () => setFocus(null), onFocus: () => setFocus(at), onBlur: () => setFocus(null) })
  const splitTable = tables.find((t) => t.name === splitting?.table)

  return (
    <section className="relations" aria-label="表格之間的關係">
      <header>
        <h1>表格之間的關係</h1>
        {editable && tables.some((t) => t.primaryKey) && <button className="primary" onClick={() => setConnecting(true)}>＋ 連起兩張表</button>}
        <button className="icon" aria-label="關閉" onClick={onClose}>✕</button>
      </header>
      {done && <p className="notice" role="status">{done}</p>}
      {suggestions.length > 0 && (
        <section className="tidy">
          <h2>可以整理的地方</h2>
          <ul>
            {suggestions.map((s) => (
              <li key={s.table}>
                <span>「{s.table}」裡同一個「{s.by}」出現很多次，{s.fields.slice(0, 3).map((f) => `「${f}」`).join('、')}{s.fields.length > 3 ? '等' : ''}也跟著一直重複。拆成另一張表，以後只要改一次。</span>
                <button onClick={() => setSplitting(s)}>看看怎麼拆</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {boxes.length > 0 ? (
        <div className="relation-map" data-aside={alone.length > 0 || undefined}>
          <div ref={map}>
            {room && <Diagram diagram={diagram} near={start ?? near} focus={focus} picked={picked} line={line ? lined : null} open={open} onFocus={setFocus} onPick={pick} onToggle={toggle}
              onLine={(l) => { setLined(lineKey(l)); if (picked && l.from !== picked && l.to !== picked) setPicked(null) }} />}
            <div role="status" className="told">{line && <p ref={told}>{sentenceOf(line)}<span className="hint">（{line.from}的{line.fields.map((f) => `「${f}」`).join('、')}）</span></p>}</div>
            <div className="picked-head">
              <h2>{picked ? `「${picked}」怎麼連` : '怎麼連的'}</h2>
              {picked && <><button onClick={() => onOpen(picked)}>打開「{picked}」</button><button className="link" onClick={() => pick(null)}>看全部</button></>}
            </div>
            <ul className="links">
              {listed.map((e) => <li key={keyOf(e)} tabIndex={0} {...watch({ edge: keyOf(e) })}>{explain(e)}<span className="hint">（{e.from}的「{e.field}」）</span></li>)}
            </ul>
          </div>
          {alone.length > 0 && (
            <aside>
              <h2>沒有連到別張表</h2>
              <ul className="alone">{alone.map((t) => <li key={t.name}><button onClick={() => onOpen(t.name)}>{t.name}</button></li>)}</ul>
            </aside>
          )}
        </div>
      ) : (
        <>
          <p>還沒有連在一起的表格。{editable && '例如每一筆借用紀錄挑一台設備，連起來之後，設備的資料只要記一次。'}</p>
          {alone.length > 0 && <ul className="alone">{alone.map((t) => <li key={t.name}><button onClick={() => onOpen(t.name)}>{t.name}</button></li>)}</ul>}
        </>
      )}
      {connecting && <ConnectDialog tables={tables} onClose={() => setConnecting(false)} onDone={async (text) => { await reload(); setDone(text) }} />}
      {splitting && splitTable && (
        <SplitDialog table={splitTable} tables={tables} start={splitting} onClose={() => setSplitting(null)}
          onDone={async (created) => { forgetFor(db, splitTable.name); await reload(); setPicked(created); setDone(`已從「${splitTable.name}」拆出「${created}」，兩張表也連好了。`) }} />
      )}
    </section>
  )
}

/** 用一個句子連起兩張表，不必先懂要在哪一張加欄位。 */
function ConnectDialog({ tables, onClose, onDone }: { tables: Table[]; onClose: () => void; onDone: (text: string) => Promise<void> }) {
  const api = useApi()
  const sources = tables.filter((t) => t.can.alter && t.primaryKey)
  const targets = tables.filter((t) => t.primaryKey)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [many, setMany] = useState(false)
  const [name, setName] = useState<string | null>(null)
  const source = tables.find((t) => t.name === from)
  const taken = (n: string) => source?.fields.some((f) => f.name === n)
  const title = name ?? (!to ? '' : [to, `挑選的${to}`, `${to} 2`].find((n) => !taken(n)) ?? '')
  const { error, busy, run } = useAction(async () => {
    const field = await api.addField(from, { name: title, kind: many ? 'links' : 'link', linkTable: to })
    await onDone(`已經連好。打開「${from}」，在「${field.name}」那一欄挑選「${to}」。`)
  }, onClose)
  return (
    <Dialog title="連起兩張表" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <Hint>例如每一筆「借用紀錄」要挑一筆「設備」。</Hint>
        <label>哪一張表的每一筆，需要挑選？
          <select autoFocus value={from} onChange={(e) => setFrom(e.target.value)}>{!from && <option value="" disabled>請選擇，例如借用紀錄</option>}{sources.map((t) => <option key={t.name}>{t.name}</option>)}</select>
        </label>
        <label>從哪一張表裡挑？
          <select value={to} onChange={(e) => setTo(e.target.value)}>{!to && <option value="" disabled>請選擇，例如設備</option>}{targets.map((t) => <option key={t.name}>{t.name}</option>)}</select>
        </label>
        {from && to && <HowMany table={from} to={to} many={many} onPick={setMany} />}
        {from && to && (
          <>
            <label>「{from}」會多一欄，叫什麼？<input value={title} onChange={(e) => setName(e.target.value)} /></label>
            <Hint className="notice" role="status">{explain({ from, to, field: title, many })}。</Hint>
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={busy || !from || !to || !title.trim()}>連起來</button></div>
      </form>
    </Dialog>
  )
}
