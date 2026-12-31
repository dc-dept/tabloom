import { MADE_VIA } from '../../../shared/table/project.ts'
import { SPOKEN_VIA } from '../../../shared/ask/say.ts'
import { Hint } from '../ui/ui.tsx'
import { useContext, useEffect, useRef, useState } from 'react'
import { AGREED, splitMulti, type CellValue, type Field, type FieldEdit, type HistoryEntry, type Row, type Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { MyEmail } from '../view/marks.ts'
import { display } from '../ui/format.ts'
import { Attachments } from './attachments.tsx'
import { At, pictureOf, Thumb } from './pictures.tsx'

const when = new Intl.DateTimeFormat('zh-TW', { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' })
const ACTION: Record<HistoryEntry['action'], string> = { insert: '新增了這筆', update: '', delete: '刪除了這筆', restore: '救回了這筆' }

/** 從哪個檔案匯入；沒有檔名時只說是匯入的。 */
/** 經過誰：AI 的金鑰，或同意的負責人。 */
/** 自動化新增的（server/notify/automate.ts 的 VIA）。 */
export const AUTOMATIC = '自動新增'
export const viaText = (via: string) => (via === AUTOMATIC ? via : via === MADE_VIA || via === SPOKEN_VIA ? via.trim() : isAgreed(via) ? `${via.slice(0, -AGREED.length).split('@')[0]}同意` : `透過「${via}」`)
export const isAgreed = (via: string | null | undefined) => !!via?.endsWith(AGREED)
export const fileText = (file: string) => (file ? `匯入自「${file}」` : '匯入的')

export function textOf(field: Field, v: CellValue, { labels }: FieldEdit) {
  if (field.kind === 'checkbox') return v === true ? '已勾選' : '未勾選'
  const label = v === null ? null : field.via ? splitMulti(v).map((id) => labels[id] ?? '').join('\n') : labels[String(v)] ?? null
  return display(field, { id: null, values: { [field.name]: v }, labels: { [field.name]: label } }) || '空白'
}

/** 圖片直接畫出來、舊的檔案也能下載，才看得出改回去是哪一張。 */
export function Was({ field, v, edit }: { field: Field; v: CellValue; edit: FieldEdit }) {
  if (field.kind === 'file' && v) return <Attachments value={v} tab />
  const picture = pictureOf(field, v)
  return picture ? <Thumb value={picture} title={field.name} /> : textOf(field, v, edit)
}

/** 這筆資料的修改紀錄；打開才讀取。 */
export function RowHistory({ table, row, open, onRevert, onRecent }: {
  table: Table; row: Row; open?: boolean
  onRevert: (values: Record<string, CellValue>, done: string) => void
  /** 改看整張表的紀錄。 */
  onRecent?: () => void
}) {
  const api = useApi()
  const me = useContext(MyEmail)
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null)
  const [error, setError] = useState('')
  const box = useRef<HTMLDetailsElement>(null)
  const read = () => { api.rowHistory(table.name, row.id!).then(setEntries, (x: Error) => setError(x.message)) }
  // 改回之後，紀錄也要跟著更新。
  useEffect(() => { if (entries) read() }, [row])
  // 紀錄在面板下方，捲過去才看得到有東西打開了。
  useEffect(() => { if (entries) box.current!.scrollIntoView({ block: 'start' }) }, [entries])
  return (
    <details ref={box} open={open} className="history" onToggle={(e) => { if (e.currentTarget.open) read() }}>
      <summary>誰改過這筆資料{table.can.update && '、改回原本的內容'}</summary>
      {error && <p className="error" role="alert">{error}</p>}
      {onRecent && table.can.update && !!entries?.some((e) => e.changes.length) && <p className="hint">好幾筆都改錯了？<button type="button" className="link" onClick={onRecent}>看整張表最近改了什麼，一次改回</button></p>}
      <At table={table.name} row={row.id} past><ol>
        {entries?.map((e) => {
          const back = e.changes.filter((c) => table.can.update && !table.fields.find((f) => f.name === c.field)!.readonly)
          return (<li key={e.id}>
            <span className="hint">{when.format(new Date(e.at))}　{e.by === me ? '你' : `同事 ${e.by}`}{e.via && `　${viaText(e.via)}`}{e.file !== undefined && `　${fileText(e.file)}`}</span>
            {ACTION[e.action] && <span>{ACTION[e.action]}</span>}
            {e.changes.map((c) => {
              const field = table.fields.find((f) => f.name === c.field)!
              return (
                <span key={c.field}>「{c.field}」<del><Was field={field} v={c.before} edit={c} /></del> → <Was field={field} v={c.after} edit={c} />
                  {table.can.update && !field.readonly && (
                    <button type="button" className="link" aria-label={`把「${c.field}」改回 ${textOf(field, c.before, c)}`}
                      onClick={() => onRevert({ [c.field]: c.before }, `已把「${c.field}」改回 ${textOf(field, c.before, c)}`)}>改回{textOf(field, c.before, c).length <= 12 ? ` ${textOf(field, c.before, c)}` : '原本的'}</button>
                  )}
                </span>
              )
            })}
            {back.length > 1 && (
              <button type="button" className="link" onClick={() => onRevert(Object.fromEntries(back.map((c) => [c.field, c.before])), `已把${back.map((c) => `「${c.field}」`).join('')}改回原本的內容`)}>這 {back.length} 項一起改回</button>
            )}
          </li>)
        })}
      </ol></At>
      {entries && <Hint>只包含最近一年在 tabloom 裡的修改，不含其他程式的修改。</Hint>}
    </details>
  )
}
