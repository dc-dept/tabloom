import { useState } from 'react'
import type { ImportResult, Table } from '../../shared/types.ts'
import { display, rowTitle } from './format.ts'

type Merge = NonNullable<ImportResult['merge']>
const FIRST = 20

/** 新版檔案和表格不一樣的地方：只列出要更新與新增的，每一筆都可以不要。 */
export function MergeList({ table, merge, cell, skip, onSkip }: { table: Table; merge: Merge; cell: (at: number, field: string) => string; skip: number[]; onSkip: (skip: number[]) => void }) {
  const [only, setOnly] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const { changes = [], fresh = [], touched = [] } = merge
  if (!changes.length && !fresh.length) return null

  const listed = only === null ? changes : changes.filter((c) => c.fields.includes(only))
  const toggle = (at: number) => onSkip(skip.includes(at) ? skip.filter((x) => x !== at) : [...skip, at])
  const pick = (at: number, name: string) => <input type="checkbox" aria-label={`放進「${name}」`} checked={!skip.includes(at)} onChange={() => toggle(at)} />
  // 新的那幾筆還沒有名稱，用檔案裡的內容稱呼它。
  const named = (at: number) => (table.labelField && cell(at, table.labelField)) || table.fields.map((f) => cell(at, f.name)).find(Boolean) || '未命名'
  const rest = (n: number) => !all && n > FIRST && <button type="button" className="link" onClick={() => setAll(true)}>再列出 {(n - FIRST).toLocaleString()} 筆</button>
  const shown = <T,>(list: T[]) => (all ? list : list.slice(0, FIRST))

  return (
    <div className="merge-list">
      {changes.length > 0 && <section aria-label="會更新的">
        <h3>會更新的 {merge.updated.toLocaleString()} 筆 <small>不要改的，把勾拿掉。</small></h3>
        {touched.length > 1 && <p className="inline">改到的欄位：
          {touched.map((t) => <button type="button" key={t.field} className="pick" aria-pressed={only === t.field} onClick={() => setOnly(only === t.field ? null : t.field)}>{t.field} {t.count.toLocaleString()}</button>)}
        </p>}
        <ul>{shown(listed).map(({ at, row, fields }) => {
          const name = rowTitle(table.labelField, row)
          return <li key={at} data-off={skip.includes(at)}><label>{pick(at, name)}<span><strong>{name}</strong>{fields.map((f) => {
            const old = display(table.fields.find((x) => x.name === f)!, row)
            return <span key={f} className="edit">{f} {old ? <del>{old}</del> : <small>原本空白</small>} → <b>{cell(at, f)}</b></span>
          })}</span></label></li>
        })}</ul>
        {rest(listed.length)}
        {merge.updated > changes.length && <p className="hint">只列出前 {changes.length.toLocaleString()} 筆，其他的也會更新。</p>}
      </section>}
      {fresh.length > 0 && <section aria-label="會新增的">
        <h3>會新增的 {merge.added.toLocaleString()} 筆</h3>
        <ul>{shown(fresh).map((at) => {
          const name = named(at)
          return <li key={at} data-off={skip.includes(at)}><label>{pick(at, name)}<span><strong>{name}</strong>{table.fields.filter((f) => f.name !== table.labelField && cell(at, f.name) && cell(at, f.name) !== name).slice(0, 4).map((f) => <span key={f.name} className="edit">{f.name} {cell(at, f.name)}</span>)}</span></label></li>
        })}</ul>
        {rest(fresh.length)}
        {merge.added > fresh.length && <p className="hint">只列出前 {fresh.length.toLocaleString()} 筆，其他的也會新增。</p>}
      </section>}
    </div>
  )
}
