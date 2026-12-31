import { MADE_VIA } from '../../../shared/table/project.ts'
import { SPOKEN_VIA } from '../../../shared/ask/say.ts'
import { useEffect, useState, type ReactNode } from 'react'
import { MAX_CHANGES } from '../../../shared/types.ts'
import type { Change, Table, TableAdd, TableEdit, TableImport, ImportReverted } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { linkTo } from '../ui/place.ts'
import { AUTOMATIC, isAgreed, textOf, viaText } from './RowHistory.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'

const when = new Intl.DateTimeFormat('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
/** 同一個人在一分鐘內接著新增的放在一起，例如 AI 一次加了好幾筆。 */
const together = (a: TableAdd, b: TableAdd) => a.by === b.by && a.via === b.via && Date.parse(a.at) - Date.parse(b.at) < 60_000
const FEW = 5
/** 自己改的和透過 AI 改的分開列。 */
const whoOf = (e: Pick<TableEdit, 'by' | 'via'>) => (e.via ? `${e.by.split('@')[0]} ${viaText(e.via)}` : e.by)
const keyOf = (e: TableEdit) => `${e.id} ${e.field}`

function Added({ db, table, rows, checked, onCheck, onGo }: { db: string; table: string; rows: TableAdd[]; checked: boolean; /** 不能刪除時沒有。 */ onCheck: ((on: boolean) => void) | null; onGo: () => void }) {
  const [all, setAll] = useState(false)
  const { at, by, via } = rows[0]!
  return (
    <li><div className="toggle">{onCheck ? <input type="checkbox" aria-label={`刪除新增的 ${rows.length} 筆`} checked={checked} onChange={(e) => onCheck(e.target.checked)} /> : <span className="no-check" />}<span>
      <strong>新增</strong>了{rows.length > 1 && ` ${rows.length} 筆：`}
      {(all ? rows : rows.slice(0, FEW)).map((r, i) => <span key={r.id}>{i > 0 && '、'}<a href={linkTo(db, table, r.row)} onClick={onGo}>{r.name || '未命名'}</a></span>)}
      {!all && rows.length > FEW && <>…<button type="button" className="link" onClick={() => setAll(true)}>列出全部</button></>}
      <span className="hint">{when.format(new Date(at))}　{by.split('@')[0]}{via && `　透過「${via}」`}</span>
    </span></div></li>
  )
}

/** 一次匯入的整個檔案：先說清楚會發生什麼，再整批改回。 */
function Imported({ db, table, batch, busy, onRevert, onGo, children }: { db: string; table: Table; batch: TableImport; busy: boolean; /** 不能修改時沒有。 */ onRevert: (() => void) | null; onGo: () => void; children?: ReactNode }) {
  const [asking, setAsking] = useState(false)
  const { added, updated, names, at, by, file } = batch
  return (
    <li className="imported">
      <div><strong>{file ? `匯入「${file}」` : '匯入檔案'}</strong>{[updated && `更新了 ${updated.toLocaleString()} 筆`, added && `新增了 ${added.toLocaleString()} 筆`].filter(Boolean).join('、')}
        {names.length > 0 && <>：{names.map((r, i) => <span key={r.row}>{i > 0 && '、'}<a href={linkTo(db, table.name, r.row)} onClick={onGo}>{r.name || '未命名'}</a></span>)}{added > names.length && '…'}</>}
        <span className="hint">{when.format(new Date(at))}　{by.split('@')[0]}</span>
        {children}
      </div>
      {onRevert && !asking && <button type="button" disabled={busy} onClick={() => setAsking(true)}>整批改回</button>}
      {onRevert && asking && (
        <div className="notice warn" role="group" aria-label="確認整批改回">
          {[added && `刪除新增的 ${added.toLocaleString()} 筆`, updated && `把更新的 ${updated.toLocaleString()} 筆改回原本的內容`].filter(Boolean).join('，')}。後來又改過或被連到的不動。{added > MAX_CHANGES && '筆數很多，改回後不能一次復原。'}
          <div className="inline"><button type="button" className="primary" disabled={busy} onClick={onRevert}>{busy ? '改回中…' : '確定整批改回'}</button><button type="button" disabled={busy} onClick={() => setAsking(false)}>先不要</button></div>
        </div>
      )}
    </li>
  )
}

/** 整張表最近改了什麼。改錯好幾筆時，勾一勾就一次改回去。 */
export function RecentDialog({ db, table, onMyAi, onClose, onRevert, onRevertImport }: { db: string; table: Table; onRevertImport: (result: ImportReverted) => void; onMyAi: () => void; onClose: () => void; onRevert: (update: NonNullable<Change['update']>, remove: string[]) => Promise<void> }) {
  const api = useApi()
  const [edits, setEdits] = useState<TableEdit[] | null>(null)
  const [added, setAdded] = useState<TableAdd[]>([])
  const [imports, setImports] = useState<TableImport[]>([])
  const [error, setError] = useState('')
  const [who, setWho] = useState(''), [field, setField] = useState('')
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => { api.recentEdits(table.name).then((r) => { setAdded(r.added); setImports(r.imports); setEdits(r.edits) }, (e: Error) => setError(e.message)) }, [api, table.name])
  const fieldOf = (e: TableEdit) => table.fields.find((f) => f.name === e.field)!
  const pick = (list: TableEdit[]) => list.filter((e) => (!who || whoOf(e) === who) && (!field || e.field === field))
  // 同一次改了好幾欄的放在一起，勾一下就整次改回。
  const grouped = (list: TableEdit[]) => list.reduce<TableEdit[][]>((all, e) => { const last = all.at(-1); if (last?.[0]!.id === e.id) last.push(e); else all.push([e]); return all }, [])
  const shown = pick(edits ?? []), groups = grouped(shown)
  // 匯入的整批列一次，要看改了哪些再打開。
  const batches = imports.map((b) => ({ ...b, edits: pick(b.edits), whole: b })).filter((b) => (!who || b.by === who) && (!field || b.edits.length > 0))
  // 篩選欄位時只看修改；新增的是整筆，不屬於哪一欄。
  const adds = (field ? [] : added).filter((a) => !who || whoOf(a) === who).reduce<TableAdd[][]>((all, a) => { const last = all.at(-1); if (last && together(last.at(-1)!, a)) last.push(a); else all.push([a]); return all }, [])
  const list = [...groups.map((edits) => ({ edits, adds: null, batch: null, at: edits[0]!.at })), ...adds.map((adds) => ({ edits: null, adds, batch: null, at: adds[0]!.at })), ...batches.map((batch) => ({ edits: null, adds: null, batch, at: batch.at }))].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  const can = (e: TableEdit) => e.latest && table.can.update && !fieldOf(e).readonly
  const open = shown.filter(can), chosen = [...open, ...batches.flatMap((b) => b.edits.filter(can))].filter((e) => picked.has(keyOf(e)))
  // 新增的也能一起收回；刪掉的救得回來才行。
  const removable = table.can.delete && table.restorable ? adds.flat() : [], removing = removable.filter((a) => picked.has(a.id))
  const all = [...open.map(keyOf), ...removable.map((a) => a.id)], back = new Set(chosen.map((e) => e.row).filter((id) => !removing.some((a) => a.row === id))).size
  const revert = useAction(async () => {
    const rows = new Map<string, NonNullable<Change['update']>[number]>()
    const gone = new Set(removing.map((a) => a.row))
    for (const e of chosen) {
      if (gone.has(e.row)) continue
      const row = rows.get(e.row) ?? { id: e.row, values: {}, expect: {} }
      row.values[e.field] = e.before
      row.expect![e.field] = e.after
      rows.set(e.row, row)
    }
    await onRevert([...rows.values()], [...gone])
  }, onClose)
  const undoing = useAction(async (id: string) => onRevertImport(await api.revertImport(table.name, id)), onClose)
  const every = [...(edits ?? []), ...imports.flatMap((b) => b.edits)]
  const people = [...new Set([...(edits ?? []), ...added, ...imports.map((b) => ({ by: b.by, via: null }))].map(whoOf))], fields = [...new Set(every.map((e) => e.field))]
  const line = (g: TableEdit[]) => {
    const e = g[0]!, mine = g.filter(can)
    const toggle = (on: boolean) => { const next = new Set(picked); for (const x of mine) if (on) next.add(keyOf(x)); else next.delete(keyOf(x)); setPicked(next) }
    return (
      <li key={e.id}>
        <label className="toggle">
          {mine.length ? <input type="checkbox" checked={mine.every((x) => picked.has(keyOf(x)))} onChange={(x) => toggle(x.target.checked)} /> : <span className="no-check" />}
          <span><strong>{e.name || '未命名'}</strong>的{g.map((x) => <span key={x.field} className="edit">「{x.field}」<del>{textOf(fieldOf(x), x.before, x)}</del> → {textOf(fieldOf(x), x.after, x)}{!x.latest && mine.length > 0 && <span className="later">　後來又改過</span>}</span>)}
            <span className="hint">{when.format(new Date(e.at))}　{e.by.split('@')[0]}{e.via && `　${viaText(e.via)}`}{!mine.length && !e.latest && '　後來又改過'}</span></span>
        </label>
      </li>
    )
  }
  return (
    <Dialog title={`「${table.name}」最近改了什麼`} onClose={onClose}>
      {!edits && !error && <p className="hint">讀取中…</p>}
      {edits?.length === 0 && !added.length && !imports.length && <p>最近一年還沒有人在 tabloom 裡新增或改過資料。</p>}
      {edits && edits.length + added.length + imports.length > 0 && (
        <>
          <Hint>最新的在最上面。{all.length > 0 && `勾起來就能一次改回原本的內容${removable.length ? '，新增的會刪掉' : ''}。`}刪掉的在「最近刪除的資料」。</Hint>
          {[...edits, ...added].some((e) => e.via && e.via !== AUTOMATIC && e.via !== MADE_VIA && e.via !== SPOKEN_VIA && !isAgreed(e.via)) && <Hint>AI 一次改了好幾張表時，到<button type="button" className="link" onClick={onMyAi}>我的 AI 做了什麼</button>一起復原。</Hint>}
          <div className="recent-tools">
            {people.length > 1 && <select aria-label="誰改的" value={who} onChange={(e) => setWho(e.target.value)}><option value="">所有人改的</option>{people.map((p) => <option key={p}>{p}</option>)}</select>}
            {fields.length > 1 && <select aria-label="改了哪一欄" value={field} onChange={(e) => setField(e.target.value)}><option value="">每一欄</option>{fields.map((f) => <option key={f}>{f}</option>)}</select>}
            {all.length > 1 && <label className="toggle"><input type="checkbox" checked={all.every((k) => picked.has(k))} onChange={(e) => setPicked(new Set(e.target.checked ? all : []))} />全部勾選</label>}
          </div>
          <ul className="recent">
            {list.map(({ edits: g, adds, batch }) => {
              if (batch) return (
                <Imported key={batch.id} db={db} table={table} batch={batch.whole} busy={undoing.busy} onGo={onClose}
                  onRevert={batch.added > 0 && table.can.delete && table.restorable || batch.whole.edits.some(can) ? () => undoing.run(batch.id) : null}>
                  {batch.edits.length > 0 && <details><summary>看改了哪些</summary><ul>{grouped(batch.edits).map(line)}</ul>{batch.whole.edits.length < batch.updated && <Hint>只列出前面的。</Hint>}</details>}
                </Imported>
              )
              if (!g) return <Added key={adds![0]!.id} db={db} table={table.name} rows={adds!} onGo={onClose} checked={adds!.every((a) => picked.has(a.id))} onCheck={removable.length ? (on) => { const next = new Set(picked); for (const a of adds!) if (on) next.add(a.id); else next.delete(a.id); setPicked(next) } : null} />
              return line(g)
            })}
          </ul>
        </>
      )}
      {(error || revert.error || undoing.error) && <p className="error" role="alert">{error || revert.error || undoing.error}</p>}
      <div className="actions"><button onClick={onClose}>關閉</button>{all.length + chosen.length > 0 && <button className="primary" disabled={revert.busy || !(back || removing.length)} onClick={revert.run}>{[back && `把這 ${back} 筆改回去`, removing.length && `刪除新增的 ${removing.length} 筆`].filter(Boolean).join('，') || '改回去'}</button>}</div>
    </Dialog>
  )
}
