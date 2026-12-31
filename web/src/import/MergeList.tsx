import { Hint } from '../ui/ui.tsx'
import { useState } from 'react'
import { normalizeCell } from '../../../shared/import/csv.ts'
import type { ImportResult, Table } from '../../../shared/types.ts'
import { display, rowTitle } from '../ui/format.ts'
import { odd } from './odd.ts'
import { pictureOf, TextOrPicture, Thumb } from '../row/pictures.tsx'

type Merge = NonNullable<ImportResult['merge']>
const FIRST = 20

/** 更新完的一句話，可以直接轉給主管。 */
export const mergeText = ({ updated, added, touched }: Merge) =>
  `已更新 ${updated.toLocaleString()} 筆${touched.length ? `（改了${touched.slice(0, 4).map((t) => `${t.field} ${t.count.toLocaleString()}`).join('、')}${touched.length > 4 ? '等' : ''}）` : ''}，新增 ${added.toLocaleString()} 筆`

/** 新版檔案和表格不一樣的地方：只列出要更新與新增的，每一筆都可以不要。 */
export function MergeList({ looking = false, table, match, merge, cell, skip, onSkip }: { /** 只核對：不能勾選，也不說會更新。 */ looking?: boolean; table: Table; /** 用來找出同一筆的欄位。 */ match: string; merge: Merge; cell: (at: number, field: string) => string; skip: number[]; onSkip: (skip: number[]) => void }) {
  const [only, setOnly] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const [text, setText] = useState('')
  const { changes = [], fresh = [], touched, doubts = [], alike = [] } = merge
  if (!changes.length && !fresh.length) return null

  const field = (name: string) => table.fields.find((x) => x.name === name)!
  const strange = (c: (typeof changes)[number], f: string) => ['text', 'number'].includes(field(f).kind) && odd(String(c.row.values[f] ?? ''), cell(c.at, f))
  /** 和原本的內容用同樣的寫法，才看得出改了什麼：115/11/1 寫成 2026/11/01。 */
  const read = (at: number, f: string) => {
    const { kind } = field(f), v = cell(at, f)
    return ['date', 'number'].includes(kind) ? display(field(f), { id: null, labels: {}, values: { [f]: normalizeCell(v, kind) } }) || v : v
  }
  const words = text.trim().toLowerCase()
  const has = (at: number, ...more: string[]) => !words || [...table.fields.map((f) => cell(at, f.name)), ...more].some((s) => s.toLowerCase().includes(words))
  // 看起來不對的排最前面，才不會埋在後面。
  const apart = new Map(doubts.map((d) => [d.at, d.fields]))
  const near = new Map(alike.map((a) => [a.at, a.name]))
  const off = new Set(changes.filter((c) => c.fields.some((f) => strange(c, f)) && !apart.has(c.at)))
  const rank = (c: (typeof changes)[number]) => (apart.has(c.at) ? 2 : off.has(c) ? 1 : 0)
  const listed = changes.filter((c) => (only === null || c.fields.includes(only)) && has(c.at, rowTitle(table, c.row), ...c.fields.map((f) => display(field(f), c.row))))
    .toSorted((a, b) => rank(b) - rank(a))
  // 只改到一兩個短的欄位時，每一筆的同一欄對齊，一眼就看得出哪一筆不對勁。
  const lined = (touched.length <= 2 && (!match || match === table.labelField) && touched.every((t) => !['longtext', 'image', 'file', 'multi'].includes(field(t.field).kind))) || undefined
  const added = fresh.filter((at) => has(at))
  const toggle = (at: number) => onSkip(skip.includes(at) ? skip.filter((x) => x !== at) : [...skip, at])
  const pick = (at: number, name: string) => !looking && <input type="checkbox" aria-label={`放進「${name}」`} checked={!skip.includes(at)} onChange={() => toggle(at)} />
  // 新的那幾筆還沒有名稱，用檔案裡的內容稱呼它。
  const named = (at: number) => (table.labelField && cell(at, table.labelField)) || table.fields.map((f) => cell(at, f.name)).find(Boolean) || '未命名'
  const rest = (n: number) => !all && n > FIRST && <button type="button" className="link" onClick={() => setAll(true)}>再列出 {(n - FIRST).toLocaleString()} 筆</button>
  const shown = <T,>(list: T[]) => (all ? list : list.slice(0, FIRST))

  return (
    <div className="merge-list">
      {changes.length + fresh.length > 10 && <input type="search" aria-label="在不一樣的裡面找" placeholder={`在這 ${(changes.length + fresh.length).toLocaleString()} 筆裡找${match ? `，例如${match}` : ''}`} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} />}
      {!looking && doubts.length > 0 && <div className="notice warn" role="status"><strong>有 {doubts.length.toLocaleString()} 筆的「{match}」一樣，內容卻不像同一筆</strong>，先不更新。確定是同一筆的，把勾打上。
        <div className="inline"><button type="button" onClick={() => onSkip(doubts.every((d) => !skip.includes(d.at)) ? [...skip, ...doubts.map((d) => d.at)] : skip.filter((at) => !apart.has(at)))}>{doubts.every((d) => !skip.includes(d.at)) ? '這幾筆都先不更新' : '都是同一筆，全部更新'}</button></div></div>}
      {off.size > 0 && <p className="notice warn" role="status"><strong>有 {off.size.toLocaleString()} 筆和原本差很多</strong>，可能是檔案打錯。</p>}
      {changes.length > 0 && <section aria-label={looking ? '內容不同的' : '會更新的'}>
        <h3>{looking ? '內容不同的' : '會更新的'} {merge.updated.toLocaleString()} 筆 <small>{looking ? '前面是表格裡的，後面是檔案裡的' : '取消勾選就不更新'}</small></h3>
        {touched.length > 1 && changes.length > 5 && <p className="merge-fields"><span>只看改到：</span>
          {touched.map((t) => <button type="button" key={t.field} aria-pressed={only === t.field} onClick={() => setOnly(only === t.field ? null : t.field)}>{t.field} {t.count.toLocaleString()}</button>)}
        </p>}
        <ul data-lined={lined}>{shown(listed).map((c) => {
          const { at, row, fields } = c
          const name = rowTitle(table, row)
          return <li key={at} data-off={!looking && skip.includes(at)} data-far={off.has(c) || undefined}><label>{pick(at, name)}<span><strong>{name}</strong>{match && match !== table.labelField && <span className="edit key">{cell(at, match)}</span>}{fields.map((f) => {
            const old = display(field(f), row)
            return <span key={f} className="edit" style={lined ? { gridColumn: 2 + touched.findIndex((t) => t.field === f) } : undefined}>{f} {pictureOf(field(f), row.values[f]) ? <del><Thumb value={pictureOf(field(f), row.values[f])!} title={f} /></del> : old ? <del>{old}</del> : <small>原本空白</small>} → <b data-odd={strange(c, f)}><TextOrPicture text={read(at, f)} title={f} /></b>{strange(c, f) && <span className="odd"> 差很多</span>}</span>
          })}</span></label></li>
        })}</ul>
        {rest(listed.length)}
        {merge.updated > changes.length && <Hint>只列出前 {changes.length.toLocaleString()} 筆，{looking ? '其他的請縮小範圍再看。' : '其他的也會更新。'}</Hint>}
      </section>}
      {fresh.length > 0 && <section aria-label={looking ? '只在名單上的' : '會新增的'}>
        <h3>{looking ? '只在名單上的' : '會新增的'} {merge.added.toLocaleString()} 筆</h3>
        {!looking && alike.length > 0 && <p className="notice warn" role="status"><strong>其中 {alike.length.toLocaleString()} 筆，表裡已經有很像的</strong>，排在最前面。其實是同一筆的話，把勾拿掉。</p>}
        <ul>{shown(added).map((at) => {
          const name = named(at)
          return <li key={at} data-off={!looking && skip.includes(at)}><label>{pick(at, name)}<span><strong>{name}</strong>{near.has(at) && <span className="edit">表裡有很像的「<b>{near.get(at)}</b>」</span>}{table.fields.filter((f) => f.name !== table.labelField && cell(at, f.name) && cell(at, f.name) !== name).slice(0, 4).map((f) => <span key={f.name} className="edit">{f.name} {read(at, f.name)}</span>)}</span></label></li>
        })}</ul>
        {rest(added.length)}
        {merge.added > fresh.length && <Hint>只列出前 {fresh.length.toLocaleString()} 筆，{looking ? '其他的請縮小範圍再看。' : '其他的也會新增。'}</Hint>}
      </section>}
    </div>
  )
}
