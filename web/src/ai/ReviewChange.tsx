import { useEffect, useState } from 'react'
import { byGap, gapOf } from '../../../shared/ai/change.ts'
import { CODE_NAME } from '../../../shared/import/csv.ts'
import { isBorrowed, type CellValue, type Change, type Field, type FieldEdit, type KeyPreview, type Row, type Table } from '../../../shared/types.ts'
import { whoText } from '../access/Gate.tsx'
import { account, useApi } from '../api.ts'
import { textOf } from '../row/RowHistory.tsx'
import { UsedFiles } from '../row/Originals.tsx'
import { ValueInput } from '../row/ValueInput.tsx'
import { useAction } from '../ui/dialogs.tsx'
import { linkTo } from '../ui/place.ts'
import { Dialog, Hint, isComposing } from '../ui/ui.tsx'
import { RETARGETED } from './AiCells.tsx'

interface Typed { value: CellValue; label: string | null }
/** 點一下就能改的一格。 */
function Editable({ field, edit, typed, onType }: { field: Field; edit: FieldEdit; typed?: Typed; onType: (t: Typed) => void }) {
  const [open, setOpen] = useState(false)
  const value = typed ? typed.value : edit.after
  if (!open) return <button type="button" className="edit-value" title="不對的話，點一下自己改" aria-label={`改「${field.name}」`} onClick={() => setOpen(true)}>{textOf(field, value, typed ? { ...edit, labels: { ...edit.labels, [String(value)]: typed.label } } : edit)}</button>
  return (
    <div className="editing"
      onKeyDown={(e) => { if (!isComposing(e) && (e.key === 'Enter' || e.key === 'Escape')) { e.preventDefault(); e.stopPropagation(); setOpen(false) } }}>
      <ValueInput field={field} value={value} label={typed?.label ?? edit.labels[String(value)] ?? null} autoFocus
        onChange={(v, label = null) => { onType({ value: v, label }); if (['link', 'select', 'person'].includes(field.kind)) setOpen(false) }} />
    </div>
  )
}

/** 換成表裡的另一筆；同名的很多，所以連代號一起列出來。 */
function OtherRow({ table, onPick, onCancel }: { table: Table; onPick: (id: string) => void; onCancel: () => void }) {
  const api = useApi()
  const [search, setSearch] = useState('')
  const [found, setFound] = useState<Row[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const abort = new AbortController()
    const timer = setTimeout(() => api.query(table.name, { match: 'all', filters: [], sorts: [], search: search.trim(), limit: 6, offset: 0 }, abort.signal).then((p) => { setFound(p.rows); setError('') }, (e: Error) => { if (!abort.signal.aborted) setError(e.message) }), search ? 150 : 0)
    return () => { clearTimeout(timer); abort.abort() }
  }, [api, table.name, search])
  const code = table.fields.find((f) => f.name !== table.labelField && f.kind === 'text' && !isBorrowed(f) && CODE_NAME.test(f.name))
  const label = table.fields.find((f) => f.name === table.labelField)
  return (
    <div className="other-row" onKeyDown={(e) => { if (!isComposing(e) && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel() } }}>
      <input autoFocus type="search" aria-label="搜尋要換成哪一筆" placeholder={`搜尋${[code?.name, label?.name].filter(Boolean).join('或') || '內容'}`} value={search} onChange={(e) => setSearch(e.target.value)} />
      {error && <p className="error" role="alert">{error}</p>}
      {found?.map((r) => <button type="button" key={r.id} className="link" onClick={() => onPick(r.id!)}>{(label && (r.labels[label.name] ?? r.values[label.name])) || `#${r.id}`} {code && <span className="code">{r.values[code.name]}</span>}</button>)}
      {found && !found.length && <Hint>找不到，換個字試試。</Hint>}
      <button type="button" className="link" onClick={onCancel}>不換了</button>
    </div>
  )
}

/** 在原文裡標出 AI 用了哪個數字或日期，抄錯時一眼就看得到。 */
function Quote({ text, edits, fields }: { text: string; edits: FieldEdit[]; fields: Field[] }) {
  const used = new Set(edits.flatMap(({ field, after }) => {
    const kind = fields.find((f) => f.name === field)?.kind
    return after === null ? [] : kind === 'date' ? [String(after).split('-').slice(1).map(Number).join('/')] : kind === 'number' ? [String(Number(after))] : []
  }))
  const plain = (s: string) => s.split(/[/月.-]/).map(Number).join('/')
  return text.split(/((?<![\w-])\d{1,2}[/月-]\d{1,2}(?!\d)|(?<![\w.-])\d[\d,]*(?:\.\d+)?)/).map((s, i) => (i % 2 && used.has(/[/月-]/.test(s) ? plain(s) : String(Number(s.replaceAll(',', '')))) ? <mark key={i}>{s}</mark> : s))
}

/** 要本人決定的理由；AI 說的和 tabloom 發現的分開寫，才知道是誰說的。 */
const reasons = (r: KeyPreview['rows'][number]) => [r.doubt && `AI 不確定：${r.doubt}`, r.check && `請留意：${r.check}`, r.repeat && '表裡已經有一樣的，可能是重複送出'].filter(Boolean) as string[]

/** 差多少直接寫出來，不要人自己減。 */
function Gap({ field, edit, value }: { field: Field; edit: FieldEdit; value: CellValue }) {
  const gap = gapOf(field.kind, edit.before, value)
  if (!gap) return null
  return <span className="ai-gap">{field.kind === 'date' ? `${gap > 0 ? '晚' : '早'} ${Math.abs(gap).toLocaleString()} 天` : `${gap > 0 ? '多' : '少'} ${textOf(field, String(Math.abs(gap)), { ...edit, labels: {} })}`}</span>
}

/** 一起先新增的，例如新客戶；和下面的一起決定，所以這裡只看不按。 */
function Before({ first, tables, past }: { first: NonNullable<KeyPreview['first']>; tables: Table[]; past: boolean }) {
  return <>{first.map(({ table, rows }) => {
    const fields = tables.find((t) => t.name === table)?.fields ?? []
    return (
      <section key={table} className="ai-before">
        <h3>{past ? '一起新增了' : '先新增'}「{table}」{rows.length} 筆</h3>
        <ol className="ai-list">{rows.map((r, n) => { const why = past ? [] : reasons(r); return (
          <li key={n} data-asked={why.length > 0 || undefined}><div className="ai-what">
            <dl>{r.edits.map((e) => { const f = fields.find((x) => x.name === e.field); return f && <div key={e.field}><dt>{e.field}</dt><dd><b>{e.fresh ? e.labels.new : textOf(f, e.after, e)}</b></dd></div> })}</dl>
            {why.map((w) => <p key={w} className="ai-why">{w}</p>)}
            {r.source && <p className="quote">依據：<Quote text={r.source} edits={r.edits} fields={fields} /></p>}
          </div></li>
        ) })}</ol>
      </section>
    )
  })}</>
}

type State = 'open' | 'yes' | 'sent' | 'late' | 'no' | 'back'
/** at 是送來時的第幾筆；done 是寫入的那一次，改回去時用。 */
interface Item { at: number; row: KeyPreview['rows'][number]; state: State; done?: { id: string; undo: Change | null } }
const SAID: Record<Exclude<State, 'open' | 'yes'>, string> = { sent: '已送出，等同意', late: '剛才有人改過，沒有動', no: '沒有改', back: '已改回去' }

/**
 * AI 想改、或已經改了什麼：看得到哪一筆、哪一格、前後差多少、依據什麼，點一下就決定。
 * 還沒寫入的是「對」「不要改」，已經寫入的是「對」「改回去」，兩種說法不能混用。
 */
export function ReviewDialog({ db, id, tables, onDone, onRefused, onJump, onClose }: { db: string; id: string; tables: Table[]; onRefused: (message: string) => void; onDone: (table: string, undo: Change | null, message: string, /** 一起先新增的。 */ first: { table: string; ids: string[] }[]) => Promise<void>; /** 去看表格裡的那一格；changed 是已經決定了幾筆。 */ onJump: (changed: boolean) => void; onClose: (changed: boolean) => void }) {
  const api = useApi()
  const [shown, setShown] = useState<KeyPreview | null>(null), [items, setItems] = useState<Item[]>([])
  /** 決定了其中幾筆之後，剩下的換了編號。 */
  const [now, setNow] = useState<string | null>(id)
  const [error, setError] = useState('')
  const [typed, setTyped] = useState<Record<number, Record<string, Typed>>>({})
  const [swapping, setSwapping] = useState<number | null>(null)
  const table = tables.find((t) => t.name === shown?.change.table)
  useEffect(() => {
    api.aiChange(id).then((p) => {
      const kinds = new Map(tables.find((t) => t.name === p.change.table)?.fields.map((f) => [f.name, f.kind]))
      const done = p.change.state === 'done'
      setItems(byGap(p.rows, (n) => kinds.get(n), (r) => reasons(r).length > 0).map((at) => ({ at, row: p.rows[at]!, state: done ? 'yes' : 'open', ...(done && { done: { id, undo: null } }) })))
      setShown(p)
    }, (e: Error) => setError(e.message))
  // 打開之後表格的設定變了，不必重新排。
  }, [api, id])

  const waiting = items.filter((i) => i.state === 'open').sort((a, b) => a.at - b.at)
  const finish = async (all: Item[], left: string | null, first: { table: string; ids: string[] }[] = []) => {
    // 剩下的都是後來有人改過、不能照著寫的，一起收掉。
    if (left) await api.refuseAiChange(left)
    const count = (s: State) => all.filter((i) => i.state === s).length, wrote = count('yes'), sent = count('sent'), late = count('late') + count('open'), no = count('no') + count('back')
    const back = new Set(all.flatMap((i) => (i.state === 'back' ? i.row.id ?? i.done?.undo?.remove ?? [] : [])))
    const undo = [...new Set(all.flatMap((i) => (i.done?.undo && i.state !== 'back' ? i.done.undo : [])))]
    const message = [wrote > 0 && `${adding ? '新增' : '改好'}了 ${wrote} 筆`, sent > 0 && `送出 ${sent} 筆，等同意才會生效`, no > 0 && (wrote || sent || late) && `${no} 筆沒有${adding ? '新增' : '改'}`, late > 0 && `${late} 筆剛才有人改過，所以沒有動`].filter(Boolean).join('，')
    if (!wrote && !sent && !late) onRefused(`沒有${adding ? '新增' : '改'}，「${table!.name}」維持原樣`)
    else {
      const update = undo.flatMap((u) => u.update ?? []).filter((u) => !back.has(u.id)), remove = undo.flatMap((u) => u.remove ?? []).filter((r) => !back.has(r))
      await onDone(table!.name, update.length || remove.length ? { update, remove } : null, [message, ...first.map((f) => `也在「${f.table}」新增了 ${f.ids.length} 筆`)].join('，'), first)
    }
    onClose(false)
  }
  const decide = useAction(async (picked: Item[], yes: boolean) => {
    const mine = new Set(picked.map((i) => i.at)), places = new Map(waiting.map((i, n) => [i.at, n]))
    let left: string | null, next: Item[], first: { table: string; ids: string[] }[] | undefined
    if (yes) {
      const edit = picked.flatMap((i) => (typed[i.at] ? [{ row: places.get(i.at)!, values: Object.fromEntries(Object.entries(typed[i.at]!).map(([n, t]) => [n, t.value])) }] : []))
      const r = await api.acceptAiChange(now!, waiting.flatMap((i, n) => (mine.has(i.at) ? [] : [n])), edit)
      const wrote = new Set(r.undo.update?.map((u) => u.id))
      left = r.left; first = r.first
      // 要新增的沒有編號，只知道一共寫入幾筆。
      const state = (i: Item): State => (i.row.id === undefined ? (r.done ? 'yes' : 'sent') : wrote.has(i.row.id) ? 'yes' : r.proposed ? 'sent' : 'late')
      next = items.map((i) => (mine.has(i.at) ? { ...i, state: state(i), done: { id: r.id, undo: r.undo } } : i))
    } else {
      left = (await api.refuseAiChange(now!, mine.size === waiting.length ? undefined : picked.map((i) => places.get(i.at)!))).left
      next = items.map((i) => (mine.has(i.at) ? { ...i, state: 'no' } : i))
    }
    setNow(left); setItems(next); setSwapping(null)
    if (!next.some((i) => i.state === 'open' && !i.row.stale)) await finish(next, left, first)
  }, () => {})
  const back = useAction(async (picked: Item[]) => {
    const whole = picked.length === items.filter((i) => i.done?.id === picked[0]!.done!.id).length
    const { skipped } = await account.undoAiChange(db, picked[0]!.done!.id, whole ? undefined : picked.map((i) => i.row.id!))
    const next = items.map((i) => (picked.includes(i) ? { ...i, state: 'back' as const } : i))
    setItems(next)
    if (past && !next.some((i) => i.state === 'yes' && !i.row.stale)) { onRefused(`已改回去${skipped ? `，其中 ${skipped} 筆後來又改過，所以沒有動` : ''}`); onClose(false) }
  }, () => {})
  const swap = async (item: Item, to: string) => {
    setError('')
    try {
      await api.retargetAiChange(now!, waiting.indexOf(item), to)
      const p = await api.aiChange(now!)
      setItems((all) => all.map((i) => { const n = waiting.findIndex((w) => w.at === i.at); return n < 0 ? i : { ...i, row: p.rows[n]! } }))
      setSwapping(null)
      dispatchEvent(new Event(RETARGETED))
    } catch (e) { setError((e as Error).message) }
  }

  const right = useAction(async () => { await api.sawAiChange(id); onClose(false) }, () => {})

  const failed = error || right.error || decide.error || back.error, past = shown?.change.state === 'done', adding = shown?.change.action === 'insert'
  const moved = items.some((i) => i.state !== (past ? 'yes' : 'open')), close = () => onClose(moved)
  if (!shown || !table) return <Dialog title="AI 想改資料" onClose={close}>{failed ? <p className="error" role="alert">{failed}</p> : <p className="hint">讀取中…</p>}<div className="actions"><button onClick={close}>關閉</button></div></Dialog>
  const { change } = shown, busy = decide.busy || back.busy
  const able = waiting.filter((i) => !i.row.stale), doubted = able.filter((i) => reasons(i.row).length), clear = able.filter((i) => !reasons(i.row).length)
  // 連在一起的一次決定，不能只要其中一筆。
  const joined = !!shown.first || items.some((i) => i.row.edits.some((e) => e.fresh))
  const one = items.length === 1 || joined, no = adding ? '不要新增' : '不要改', undoing = items.filter((i) => i.state === 'yes' && !i.row.stale)
  const held = !past && table.gate?.holds && (adding ? table.gate.add : shown.fields.some((f) => table.gate!.fields.includes(f)))
  const sourced = items.some((i) => i.row.source)
  // 只有一筆時直接決定它；好幾筆時，有疑問的要一筆一筆按。
  const all = one ? able : clear
  return (
    <Dialog title={`「${change.key}」${past ? (adding ? '新增了' : '改了') : adding ? '想新增' : '想改'}${[...shown.first?.map((f) => `「${f.table}」${f.rows.length} 筆`) ?? [], `「${table.name}」${items.length} 筆`].join('和')}`} onClose={close} wide>
      <p className="ai-stand">{past ? <><strong>已經{adding ? '新增' : '改'}好了</strong>，不對就按「改回去」。</> : <><strong>還沒{adding ? '新增' : '改'}</strong>，按「對」才會{held ? `送出，再等${whoText(table.gate!)}同意` : '寫入'}。</>}
        {items.length > 5 && !adding && ` 一共 ${items.length} 筆，差最多的在最上面。`}{!past && !sourced && ' AI 沒有附依據，請自己核對。'}</p>
      {!one && doubted.length > 0 && <p className="notice warn"><strong>有 {doubted.length} 筆要你一筆一筆看</strong>，排在最上面。</p>}
      {!!shown.missed?.length && <div className="notice warn unhandled"><strong>原文裡有 {shown.missed.length} 句沒有對應的修改，</strong>請看 AI 是不是漏了。
        <ul>{shown.missed.map((m, i) => <li key={i}>{m}</li>)}</ul></div>}
      {shown.first && <><Before first={shown.first} tables={tables} past={past} /><h3 className="ai-then">{past ? '連到它的' : '再新增'}「{table.name}」{items.length} 筆</h3></>}
      <ol className="ai-list">
        {items.map((item) => {
          const { at, row: r, state } = item, why = state === 'open' && !r.stale ? reasons(r) : [], name = r.name ?? `第 ${at + 1} 筆`
          return (
            <li key={at} data-state={state} data-asked={why.length > 0 || undefined}>
              <div className="ai-what">
                <div className="ai-where">{r.id !== undefined ? <a href={linkTo(db, table.name, r.id, r.edits[0]?.field)} title="到表格裡看這一格" onClick={() => onJump(moved)}>{name}</a> : <span>{name}</span>}
                  {r.code && <span className="code">{r.code}</span>}
                  {!adding && !past && state === 'open' && !r.stale && swapping !== at && <button type="button" className="link swap" title="AI 認錯了，換成對的那一筆" aria-label={`「${name}」換一筆`} onClick={() => setSwapping(at)}>換一筆</button>}</div>
                {swapping === at && <OtherRow table={table} onPick={(to) => void swap(item, to)} onCancel={() => setSwapping(null)} />}
                <dl>{r.edits.map((e) => {
                  const f = table.fields.find((x) => x.name === e.field), mine = typed[at]?.[e.field]
                  return f && <div key={e.field}><dt>{e.field}</dt><dd>{!adding && <><del>{textOf(f, e.before, e)}</del> → </>}
                    {e.fresh ? <b>{e.labels.new}</b> : state === 'open' && !r.stale ? <Editable field={f} edit={e} typed={mine} onType={(t) => setTyped((all) => ({ ...all, [at]: { ...all[at], [e.field]: t } }))} /> : <b>{textOf(f, mine ? mine.value : e.after, mine ? { ...e, labels: { ...e.labels, [String(mine.value)]: mine.label } } : e)}</b>}
                    {!adding && <Gap field={f} edit={e} value={mine ? mine.value : e.after} />}</dd></div>
                })}</dl>
                {why.map((w) => <p key={w} className="ai-why">{w}</p>)}
                {r.files && shown.files && <p className="quote"><UsedFiles files={shown.files} ids={r.files} /></p>}
                {r.source ? <p className="quote">依據：<Quote text={r.source} edits={r.edits} fields={table.fields} /></p> : sourced && !past && <p className="quote">AI 沒有附依據</p>}
              </div>
              {r.stale && state !== 'back' ? <span className="ai-state">{past ? '後來又改過，不會動它' : '後來有人改過，會跳過'}</span>
                : state === 'open' ? !one && <div className="ai-act"><button type="button" aria-label={`對：${name}`} disabled={busy} onClick={() => decide.run([item], true)}>對</button><button type="button" aria-label={`${no}：${name}`} disabled={busy} onClick={() => decide.run([item], false)}>{no}</button></div>
                : state === 'yes' ? <div className="ai-act">{!past && <span className="ai-state">{adding ? '新增' : '改'}好了</span>}{!(past && one) && (r.id !== undefined || items.filter((i) => i.done?.id === item.done!.id).length === 1) && <button type="button" aria-label={`改回去：${name}`} disabled={busy} onClick={() => back.run([item])}>改回去</button>}</div>
                : <span className="ai-state">{state === 'no' && adding ? '沒有新增' : SAID[state]}</span>}
            </li>
          )
        })}
      </ol>
      {!items.length && <Hint>那幾筆已經刪除，或你看不到了。</Hint>}
      {failed && <p className="error" role="alert">{failed}</p>}
      <div className="actions">{past
        ? <><button disabled={busy || !undoing.length} onClick={() => back.run(undoing)}>{one ? '改回去' : '全部改回去'}</button><button className="primary" disabled={busy || right.busy} onClick={moved ? close : right.run}>對</button></>
        : <><button onClick={close}>晚點再看</button><button disabled={busy || !waiting.length} onClick={() => decide.run(waiting, false)}>{one ? no : '全部不要'}</button>
          {all.length > 0 && <button className="primary" disabled={busy} onClick={() => decide.run(all, true)}>{one ? '對' : `${all.length < items.length ? '其他 ' : ''}${all.length} 筆都對`}</button>}</>}</div>
    </Dialog>
  )
}
