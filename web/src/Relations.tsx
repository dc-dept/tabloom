import { useEffect, useMemo, useState } from 'react'
import type { SplitSuggestion, Table } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { arrange, BOX, routeAll, type Edge } from './diagram.ts'
import { useAction } from './dialogs.tsx'
import { fieldIcon } from './format.ts'
import { forgetFor } from './history.ts'
import { SplitDialog } from './SplitDialog.tsx'
import { Dialog } from './ui.tsx'

const keyOf = (e: Edge) => JSON.stringify([e.from, e.field])

/** 用一句話說明一條線，不必看懂圖上的符號。 */
const explain = (e: Edge) => (e.many
  ? `一筆「${e.from}」可以挑好幾筆「${e.to}」，一筆「${e.to}」也可以被好幾筆「${e.from}」挑到`
  : `每一筆「${e.from}」挑一筆「${e.to}」，一筆「${e.to}」可以有好幾筆「${e.from}」`)

/** 一端可以有很多筆時畫成叉開的樣子，只有一筆時畫一條短線。 */
function End({ x, y, side, many }: { x: number; y: number; side: number; many: boolean }) {
  return <path d={many ? `M${x + side * 12} ${y} L${x} ${y - 6} M${x + side * 12} ${y} L${x} ${y + 6}` : `M${x + side * 8} ${y - 6} V${y + 6}`} />
}

/** 畫出每張表記了什麼、怎麼連在一起，也在這裡連起兩張表或拆開重複的內容。 */
export function Relations({ db, tables, canCreate, reload, onOpen, onClose }: {
  db: string; tables: Table[]; canCreate: boolean; reload: () => Promise<void>
  onOpen: (table: string) => void; onClose: () => void
}) {
  const api = useApi()
  const { boxes, edges, alone, width, height } = useMemo(() => arrange(tables), [tables])
  const routes = useMemo(() => routeAll(boxes, edges), [boxes, edges])
  const [focus, setFocus] = useState<{ table?: string; edge?: string } | null>(null)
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

  const isOn = (e: Edge) => focus !== null && (focus.edge === keyOf(e) || focus.table === e.from || focus.table === e.to)
  const watch = (at: { table?: string; edge?: string }) => ({ onMouseEnter: () => setFocus(at), onMouseLeave: () => setFocus(null), onFocus: () => setFocus(at), onBlur: () => setFocus(null) })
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
        <>
          <p className="hint legend">
            <svg width="66" height="14" aria-hidden><g className="edge"><path d="M2 7 H64" /><End x={2} y={7} side={1} many /><End x={64} y={7} side={-1} many={false} /></g></svg>
            叉開的那一端可以有很多筆。按表格名稱可以打開它。
          </p>
          <div className="diagram">
            <div style={{ width, height }}>
              <svg width={width} height={height} aria-hidden>
                {edges.map((e, i) => {
                  const r = routes[i]!
                  return (
                    <g key={keyOf(e)} className="edge" data-on={isOn(e)}>
                      <path d={r.path} /><End x={r.x1} y={r.y1} side={r.d1} many /><End x={r.x2} y={r.y2} side={r.d2} many={e.many} />
                    </g>
                  )
                })}
              </svg>
              {boxes.map((b) => (
                <div key={b.table.name} className="table-box" style={{ left: b.x, top: b.y, width: BOX.width, height: b.height }} data-on={focus?.table === b.table.name} {...watch({ table: b.table.name })}>
                  <button className="ellipsis" title={`打開「${b.table.name}」`} style={{ height: BOX.head }} onClick={() => onOpen(b.table.name)}>{b.table.name}</button>
                  <ul>
                    {b.fields.map((f) => <li key={f.name} style={{ height: BOX.row }} data-link={!!f.linkTable} data-name={f.name === b.table.labelField}><span className="kind" data-kind={f.kind} aria-hidden>{fieldIcon(f)}</span><span className="ellipsis" title={f.name}>{f.name}</span></li>)}
                    {b.more > 0 && <li className="hint" style={{ height: BOX.row }}>還有 {b.more} 欄</li>}
                  </ul>
                </div>
              ))}
            </div>
          </div>
          <h2>怎麼連的</h2>
          <ul className="links">
            {edges.map((e) => <li key={keyOf(e)} tabIndex={0} {...watch({ edge: keyOf(e) })}>{explain(e)}<span className="hint">（{e.from}的「{e.field}」）</span></li>)}
          </ul>
        </>
      ) : <p>還沒有連在一起的表格。{editable && '例如每一筆借用紀錄挑一台設備，連起來之後，設備的資料只要記一次。'}</p>}
      {alone.length > 0 && (
        <>
          <h2>沒有和其他表連在一起</h2>
          <ul className="alone">{alone.map((t) => <li key={t.name}><button onClick={() => onOpen(t.name)}>{t.name}</button></li>)}</ul>
        </>
      )}
      {connecting && <ConnectDialog tables={tables} onClose={() => setConnecting(false)} onDone={async (text) => { await reload(); setDone(text) }} />}
      {splitting && splitTable && (
        <SplitDialog table={splitTable} tables={tables} start={splitting} onClose={() => setSplitting(null)}
          onDone={async (created) => { forgetFor(db, splitTable.name); await reload(); setFocus({ table: created }); setDone(`已從「${splitTable.name}」拆出「${created}」，兩張表也連好了。`) }} />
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
        <p className="hint">例如每一筆「借用紀錄」要挑一筆「設備」。</p>
        <label>哪一張表的每一筆，需要挑選？
          <select autoFocus value={from} onChange={(e) => setFrom(e.target.value)}>{!from && <option value="" disabled>請選擇，例如借用紀錄</option>}{sources.map((t) => <option key={t.name}>{t.name}</option>)}</select>
        </label>
        <label>從哪一張表裡挑？
          <select value={to} onChange={(e) => setTo(e.target.value)}>{!to && <option value="" disabled>請選擇，例如設備</option>}{targets.map((t) => <option key={t.name}>{t.name}</option>)}</select>
        </label>
        <fieldset>
          <legend>一次可以挑幾筆？</legend>
          <label className="toggle"><input type="radio" name="many" checked={!many} onChange={() => setMany(false)} />只挑一筆</label>
          <label className="toggle"><input type="radio" name="many" checked={many} onChange={() => setMany(true)} />可以挑好幾筆</label>
        </fieldset>
        {from && to && (
          <>
            <label>「{from}」會多一欄，叫什麼？<input value={title} onChange={(e) => setName(e.target.value)} /></label>
            <p className="notice" role="status">{explain({ from, to, field: title, many })}。</p>
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={busy || !from || !to || !title.trim()}>連起來</button></div>
      </form>
    </Dialog>
  )
}
