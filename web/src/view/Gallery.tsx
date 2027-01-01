import { Editable } from './Editable.tsx'
import { Hint, LockIcon } from '../ui/ui.tsx'
import { useState } from 'react'
import { isPictureValue } from '../../../shared/row/pictures.ts'
import { display, linkOf, rowTitle } from '../ui/format.ts'
import { useRows, type LayoutProps } from './layout.ts'
import { cardColor, tint, usePaint } from './marks.ts'
import { Cell } from './Grid.tsx'
import { usePhone } from '../ui/phone.ts'
import { At, Photo } from '../row/pictures.tsx'

const STEP = 48
/** 沒有挑過要放什麼時，只放前面幾項。 */
const SHOWN = 4
const PICKED = 10

/** 每筆一張卡片；by 是放圖片（或圖片網址）的欄位，可以沒有。 */
export function Gallery(props: Omit<LayoutProps, 'by'> & { by?: LayoutProps['by'] }) {
  const { table, by, fields, query, onOpen, onAdd, paper } = props
  const [limit, setLimit] = useState(STEP)
  const phone = usePhone()
  // 只看沒有照片的：補照片的人不必一張一張捲著找。
  const [bare, setBare] = useState(false)
  const none = by && [{ field: by.name, op: 'empty' as const }]
  const lacking = useRows(table, query, none && !paper ? none : null, 1).page?.total ?? 0
  const only = bare && !!none && lacking > 0
  const { page, error } = useRows(table, query, only ? none : [], paper ? 500 : limit)
  const paintRow = usePaint(table)
  // 有些有照片、有些沒有時，沒有的也留同樣高的位置，每一排才會齊。全都沒有就不留，免得整頁空格。
  const mixed = !!by && !phone && !paper && !!page?.rows.some((r) => r.values[by.name]) && page.rows.some((r) => !r.values[by.name])
  const details = fields.filter((f) => f.name !== table.labelField && !f.primaryKey)
  return (
    <div className="gallery">
      <Editable {...props} kind="gallery" opens="點卡片改" open={[table.fields.find((f) => f.name === table.labelField), by, ...details]} now={{ by: by?.name }} />
      {error && <p className="error" role="alert">{error}</p>}
      {page?.total === 0 && <Hint>沒有符合的資料。</Hint>}
      {!paper && (lacking > 0 || phone && table.can.insert) && (
        <div className="gallery-top">
          {lacking > 0 && <span>{lacking.toLocaleString()} 筆還沒有照片 <button className="link" onClick={() => setBare(!only)}>{only ? '看全部' : '只看這些'}</button></span>}
          {phone && table.can.insert && <button onClick={() => onAdd({})}>＋ 新增一筆</button>}
        </div>
      )}
      <ul>
        {page?.rows.map((row) => {
          const title = rowTitle(table, row)
          const shown = details.filter((f) => row.values[f.name] !== false && display(f, row)).slice(0, query.config.hidden.length ? PICKED : SHOWN)
          return (
            <li key={row.id}>
              <button className="card" {...tint(cardColor(paintRow(row)))} onClick={() => onOpen(row)}>
                {by && !!row.values[by.name] && <At table={table.name} row={row.id}><Picture key={String(row.values[by.name])} value={by.kind === 'image' ? String(row.values[by.name] ?? '') : linkOf(by, row.values[by.name]) ?? ''} title={title} now={!!paper} whole={PRINTED.test(by.name)} /></At>}
                {mixed && !row.values[by.name] && <span className="photo" data-vacant>還沒有照片</span>}
                <strong>{title}</strong>
                {by && !mixed && !row.values[by.name] && <span className="hint no-photo">還沒有照片</span>}
                {shown.map((f) => (
                  <span key={f.name} className="detail"><span className="hint">{f.name}{f.readonly && <LockIcon />}</span> {f.kind === 'checkbox' ? '是' : <Cell field={f} row={row} terms={[]} due={false} />}</span>
                ))}
              </button>
            </li>
          )
        })}
      </ul>
      <p>
        {page && page.total > page.rows.length && <button className="link" onClick={() => setLimit(Math.min(500, limit + STEP))}>{limit < 500 ? `再顯示 ${Math.min(STEP, page.total - page.rows.length)} 筆` : '只列出前 500 筆，用搜尋或篩選找其他的'}</button>}
        {table.can.insert && !phone && <button className="link" onClick={() => onAdd({})}>＋ 新增一筆</button>}
      </p>
    </div>
  )
}

/** 上面印著字的圖，裁掉邊就讀不到了。 */
const PRINTED = /名片|背面|證件|證書|收據|發票|單據|截圖/
function Picture({ value, title, now, whole }: { value: string; title: string; /** 整張看得到，不裁掉邊。 */ whole: boolean; /** 列印時馬上讀，不等捲到。 */ now: boolean }) {
  return (
    <span className="photo" data-none={!value || undefined} data-whole={whole || undefined}>
      {isPictureValue(value) ? <Photo value={value} now={now} /> : <span className="no-picture" data-none={!value || undefined}>{value ? [...title][0] : '還沒有照片'}</span>}
    </span>
  )
}
