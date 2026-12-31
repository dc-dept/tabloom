import { useEffect, useMemo, useState } from 'react'
import type { SplitSuggestion, Table } from '../../../shared/types.ts'
import { HowMany } from '../care/Advice.tsx'
import { useApi } from '../api.ts'
import { tableHref } from '../ui/place.ts'
import { bondsOf, columnsOf, HAS, isSelf, linksOf, MUTUAL, neighborsOf, say, sortOut, togetherOf, type Bond } from './diagram.ts'
import { Diagram } from './RelationDiagram.tsx'
import { useAction } from '../ui/dialogs.tsx'
import { forgetFor } from '../row/history.ts'
import { SplitDialog } from './SplitDialog.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'

/** 一排最多列幾張，其餘的到圖上看。 */
const SHOWN = 3

export const hasLinks = (table: string, tables: Table[]) => { const { to, from } = neighborsOf(table, linksOf(tables)); return to.length + from.length > 0 }

/** 表名下面的一行，念起來和關係圖一樣：客戶 有很多 專案 有很多 工作。按了就過去。 */
export function LinkedRow({ db, table, tables, onMap }: { db: string; table: Table; tables: Table[]; onMap: () => void }) {
  const bonds = useMemo(() => bondsOf(linksOf(tables)).filter((b) => !isSelf(b)), [tables]), me = table.name
  const above = bonds.filter((b) => !b.both && b.kids.some((k) => k.name === me)).map((b) => b.one), below = bonds.filter((b) => !b.both && b.one === me).flatMap((b) => b.kids.map((k) => k.name))
  const beside = [...new Set(bonds.filter((b) => b.both).flatMap((b) => (b.one === me ? b.kids.map((k) => k.name) : b.kids.some((k) => k.name === me) ? [b.one] : [])))]
  if (!above.length && !below.length && !beside.length) return null
  const side = (names: string[]) => (
    <>
      {names.slice(0, SHOWN).map((n) => <a key={n} href={tableHref(db, n)}>{n}</a>)}
      {names.length > SHOWN && <button className="link" onClick={onMap}>還有 {names.length - SHOWN} 張</button>}
    </>
  )
  return (
    <nav className="linked-row" aria-label="和這張表有關聯的表格">
      <span className="hint">關聯</span>
      {above.length > 0 && <>{side(above)}<span className="points">{HAS}</span></>}
      <strong aria-current="page">{me}</strong>
      {below.length > 0 && <><span className="points">{HAS}</span>{side(below)}</>}
      {beside.length > 0 && <><span className="points">{MUTUAL}</span>{side(beside)}</>}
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

/** 點了一張表時，從它來看怎麼連：它有很多誰、它只有一個誰；靠哪一欄連起來的寫在旁邊。 */
function Around({ bonds, me }: { bonds: Bond[]; me: string }) {
  const rows = bonds.flatMap((b) => {
    if (isSelf(b)) return b.one === me ? [{ how: '自己裡面', name: b.both ? '好幾筆' : '另一筆', bond: b }] : []
    if (b.one === me) return b.kids.map((k) => ({ how: b.both ? MUTUAL : HAS, name: k.name, bond: { ...b, kids: [k] } }))
    return b.kids.filter((k) => k.name === me).map((k) => ({ how: b.both ? MUTUAL : '只有一個', name: b.one, bond: { ...b, kids: [k] } }))
  })
  // 同一種說法的排在一起，只寫一次。
  return (
    <ul className="bonds">
      {rows.toSorted((a, b) => ORDER.indexOf(a.how) - ORDER.indexOf(b.how)).map((r, i, all) => (
        <li key={`${r.how}\n${r.name}`}><span className="hint">{all[i - 1]?.how === r.how ? '' : r.how}</span> <strong>{r.name}</strong> <span className="hint">{columnsOf(r.bond).map((c) => <span key={c}>{c}</span>)}</span></li>
      ))}
    </ul>
  )
}
const ORDER = ['只有一個', HAS, MUTUAL, '自己裡面']

/** 一張圖看每張表怎麼連在一起，也在這裡連起兩張表或拆開重複的內容。 */
export function Relations({ db, tables, start, near, canCreate, reload, onOpen, onClose }: {
  db: string; /** 從哪張表打開的，先亮出和它有關的。 */ start: string | null; /** 正在看的表，圖從這裡開始看。 */ near: string | null; tables: Table[]; canCreate: boolean; reload: () => Promise<void>
  onOpen: (table: string) => void; onClose: () => void
}) {
  const api = useApi()
  const { bonds, used, samples, alone } = useMemo(() => { const edges = linksOf(tables); return { bonds: bondsOf(edges), ...sortOut(tables.map((t) => t.name), edges) } }, [tables])
  const [wanted, setPicked] = useState(start)
  /** 沒有連結的表不在圖上，不能亮。 */
  const picked = wanted && (used.includes(wanted) || samples.includes(wanted)) ? wanted : null
  /** 和圖上一樣，一群一群寫。 */
  const written = useMemo(() => { const order = togetherOf([...used, ...samples], linksOf(tables)).flat(); return bonds.filter((b) => order.includes(b.one)).toSorted((a, b) => order.indexOf(a.one) - order.indexOf(b.one)) }, [used, samples, bonds, tables])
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
      {!used.length && !samples.length && <p>還沒有連在一起的表格。{editable && '例如每一筆借用紀錄挑一台設備，連起來之後，設備的資料只要記一次。'}</p>}
      {used.length > 0 && (
        <div className="relation-map">
          <Diagram names={used} bonds={bonds} label="表格怎麼連" picked={picked} near={start ?? near} onPick={setPicked} />
        </div>
      )}
      {samples.length > 0 && (
        <section className="relation-map">
          <h2>範本</h2>
          <Diagram names={samples} bonds={bonds} label="範本怎麼連" picked={picked} near={start ?? near} onPick={setPicked} />
        </section>
      )}
      {alone.length > 0 && (
        <section>
          <h2>沒有連到別張表</h2>
          <ul className="alone">{alone.map((n) => <li key={n}><button onClick={() => onOpen(n)}>{n}</button></li>)}</ul>
        </section>
      )}
      {/* 圖已經說清楚的不再寫一次，這份只給讀螢幕的軟體。 */}
      {!picked && <ul className="unseen" aria-label="怎麼連">{written.map((b) => <li key={`${b.one}\n${b.both}\n${isSelf(b)}`}>{say(b)}（{columnsOf(b).join('，')}）</li>)}</ul>}
      {picked && (
        <section className="picked" aria-label={`「${picked}」怎麼連`}>
          <header><h2>「{picked}」怎麼連</h2><button onClick={() => onOpen(picked)}>打開「{picked}」</button><button className="link" onClick={() => setPicked(null)}>看全部</button></header>
          <Around bonds={bonds} me={picked} />
        </section>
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
            <Hint className="notice" role="status">{bondsOf([{ from, to, field: title, many }]).map(say)}。</Hint>
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={busy || !from || !to || !title.trim()}>連起來</button></div>
      </form>
    </Dialog>
  )
}
