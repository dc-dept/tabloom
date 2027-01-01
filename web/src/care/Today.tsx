import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Change, Field, Row, Table } from '../../../shared/types.ts'
import { Said } from '../ui/ui.tsx'
import { CHANGED, useApi } from '../api.ts'
import { daysLeft, display, personName, rowTitle } from '../ui/format.ts'
import { sentText } from '../access/Gate.tsx'
import { forgetChange, recordFor } from '../row/history.ts'
import { DONE, finishOf } from '../../../shared/row/done.ts'
import { doneText } from '../row/next.ts'
import { NextDialog } from '../row/NextDialog.tsx'
import { linkTo } from '../ui/place.ts'
import type { Duty } from '../notify/Reminders.tsx'

/** 每個提醒最多讀這麼多筆；每一段先列幾件。 */
const READ = 100, FEW = 6
interface Item { key: string; table: Table; row: Row; field: Field; days: number }

/** 有日期的提醒，把每一筆攤開來照日期分段；沒有日期的（漏填、要確認）不在這裡。 */
export function useToday(tables: Table[], duties: Duty[]) {
  const api = useApi()
  const [items, setItems] = useState<Item[] | null>(null)
  const views = useMemo(() => tables.flatMap((table) => table.views.flatMap((view) => {
    const field = view.config.remind && table.primaryKey ? table.fields.find((f) => (f.kind === 'date' || f.kind === 'datetime') && view.config.filters.some((x) => x.field === f.name)) : undefined
    return field ? [{ table, view, field }] : []
  })), [tables])
  // 件數變了才重讀，沒變就不必再查一次。
  const counts = duties.filter((d) => d.view).map((d) => `${d.view} ${d.count}`).join()
  const read = useCallback(async () => {
    const all = await Promise.all(views.map(async ({ table, view, field }) => {
      const { match, filters } = view.config
      const { rows } = await api.query(table.name, { match, filters, sorts: [{ field: field.name, desc: false }], search: '', limit: READ, offset: 0 })
      const finish = finishOf(table.fields)
      return rows.flatMap((row) => {
        const days = daysLeft(field, row.values[field.name])
        return days === null || !row.id || (finish && DONE.test(String(row.values[finish.field.name] ?? ''))) ? [] : [{ key: `${table.name}\n${row.id}`, table, row, field, days }]
      })
    }))
    const seen = new Set<string>()
    setItems(all.flat().sort((a, b) => a.days - b.days).filter((i) => !seen.has(i.key) && seen.add(i.key)))
  }, [api, views])
  useEffect(() => {
    let live = true
    const load = () => { read().catch(() => { if (live) setItems((now) => now ?? []) }) }
    load()
    addEventListener(CHANGED, load)
    return () => { live = false; removeEventListener(CHANGED, load) }
  }, [read, counts])
  return { items: views.length ? items : [], shown: new Set(views.map((v) => v.view.id)) }
}

const PARTS: { name: string; in: (days: number) => boolean }[] = [
  { name: '過期', in: (d) => d < 0 }, { name: '今天', in: (d) => d === 0 }, { name: '這幾天', in: (d) => d > 0 && d <= 7 }, { name: '之後', in: (d) => d > 7 },
]

/** 「過期 2 件，今天 1 件」：先說最急的。 */
export const todayText = (items: Item[]) => PARTS.flatMap((p) => { const n = items.filter((i) => p.in(i.days)).length; return n ? [`${p.name} ${n} 件`] : [] })

const left = (days: number) => (days < 0 ? `過期 ${-days} 天` : days === 0 ? '今天' : days === 1 ? '明天' : `還有 ${days} 天`)

/** 按一下就把狀態標成做完；沒有這種欄位、不能改時不出現。 */
export function FinishButton({ table, row, disabled, onFinish }: { table: Table; row: Row; disabled: boolean; onFinish: (c: Change, text: string) => void }) {
  const finish = finishOf(table.fields)
  if (!finish || finish.field.readonly || !table.can.update || !row.id) return null
  const { field: { name: field }, option } = finish, name = rowTitle(table, row)
  return <button className="soft" disabled={disabled} aria-label={`「${name}」${option}`} title={`把「${field}」改成「${option}」`}
    onClick={() => onFinish({ update: [{ id: row.id!, values: { [field]: option }, expect: { [field]: row.values[field] ?? null } }] }, `「${name}」的「${field}」改成「${option}」了`)}>{option === '已完成' ? '完成' : option}</button>
}

/** 照日期分段的清單，每一件可以直接標成做完。 */
export function Today({ db, items }: { db: string; items: Item[] }) {
  const api = useApi()
  const [all, setAll] = useState<string[]>([])
  const [next, setNext] = useState<Item | null>(null)
  const [said, setSaid] = useState<{ text: string; undo: (() => Promise<unknown>) | null } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const change = async (table: Table, c: Change, text: string) => {
    setError('')
    const { undo, skipped, proposed } = await api.change(table.name, c)
    recordFor(db, table.name, undo)
    setSaid({ text: proposed ? sentText(proposed, !!undo?.update?.length, table.gate) : skipped ? '沒有改：這一筆剛被別人改過' : text, undo: undo && (async () => { await api.change(table.name, undo); forgetChange(db, table.name, undo) }) })
  }
  const act = (i: Item) => {
    if (!i.table.can.update) return null
    const finish = finishOf(i.table.fields), name = rowTitle(i.table, i.row)
    if (finish && !finish.field.readonly) return <FinishButton table={i.table} row={i.row} disabled={busy === i.key} onFinish={(c, text) => {
      setBusy(i.key)
      void change(i.table, c, text).catch((e: Error) => setError(e.message)).finally(() => setBusy(''))
    }} />
    return doneText(i.table) ? <button className="soft" aria-label={`「${name}」排下一次`} title={doneText(i.table)!} onClick={() => setNext(i)}>排下一次</button> : null
  }
  return (
    <>
      {error && <p className="error" role="alert">{error}</p>}
      {PARTS.map((p) => {
        const list = items.filter((i) => p.in(i.days))
        if (!list.length) return null
        return (
          <section key={p.name} className="today-part" aria-label={p.name}><h2 data-late={p.name === '過期' || undefined}>{p.name}</h2>
            <ul>{list.slice(0, all.includes(p.name) ? undefined : FEW).map((i) => {
              const who = i.table.fields.find((f) => f.kind === 'person' && i.row.values[f.name]) ?? i.table.fields.find((f) => f.kind === 'link' && display(f, i.row))
              return (
                <li key={i.key}>
                  <a href={linkTo(db, i.table.name, i.row.id!)}><strong>{rowTitle(i.table, i.row)}</strong><span className="hint">{i.table.name}{who && `　${who.kind === 'person' ? personName(who, display(who, i.row)) : display(who, i.row)}`}{`　${i.field.name}`}</span></a>
                  <span className="when" data-late={i.days < 0 || undefined} title={`${i.field.name} ${display(i.field, i.row)}`}>{left(i.days)}</span>
                  {act(i)}
                </li>
              )
            })}</ul>
            {list.length > FEW && !all.includes(p.name) && <button className="link" onClick={() => setAll([...all, p.name])}>再看 {list.length - FEW} 件</button>}
          </section>
        )
      })}
      {next && <NextDialog table={next.table} rows={[next.row]} by={next.field.name} place={JSON.stringify([db, next.table.name])} onClose={() => setNext(null)} onSave={(update, text) => change(next.table, { update }, text.replace(/。$/, ''))} />}
      {said && <p className="toast" role="status"><Said text={said.text} />{said.undo && <button className="link" onClick={() => { const { undo } = said; setSaid(null); undo!().catch((e: Error) => setError(e.message)) }}>復原</button>}<button className="icon" aria-label="關閉訊息" onClick={() => setSaid(null)}>✕</button></p>}
    </>
  )
}
