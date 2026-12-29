import { useState } from 'react'
import { display, linkOf, rowTitle } from './format.ts'
import { useRows, type LayoutProps } from './layout.ts'
import { cardColor, tint, usePaint } from './marks.ts'
import { Cell } from './Grid.tsx'

const STEP = 48
/** 沒有挑過要放什麼時，只放前面幾項。 */
const SHOWN = 4
const PICKED = 10

/** 每筆一張卡片；by 是放圖片網址的欄位，可以沒有。 */
export function Gallery(props: Omit<LayoutProps, 'by'> & { by?: LayoutProps['by'] }) {
  const { table, by, fields, query, onOpen, onAdd, paper } = props
  const [limit, setLimit] = useState(STEP)
  const { page, error } = useRows(table, query, [], paper ? 500 : limit)
  const paintRow = usePaint(table)
  const details = fields.filter((f) => f.name !== table.labelField && !f.primaryKey)
  return (
    <div className="gallery">
      {error && <p className="error" role="alert">{error}</p>}
      {page?.total === 0 && <p className="hint">沒有符合的資料。</p>}
      <ul>
        {page?.rows.map((row) => {
          const title = rowTitle(table.labelField, row)
          const shown = details.filter((f) => row.values[f.name] !== false && display(f, row)).slice(0, query.config.hidden.length ? PICKED : SHOWN)
          return (
            <li key={row.id}>
              <button className="card" {...tint(cardColor(paintRow(row)))} onClick={() => onOpen(row)}>
                {by && <Picture key={String(row.values[by.name])} url={linkOf(by, row.values[by.name])} title={title} now={!!paper} />}
                <strong>{title}</strong>
                {shown.map((f) => (
                  <span key={f.name} className="detail"><span className="hint">{f.name}</span> {f.kind === 'checkbox' ? '是' : <Cell field={f} row={row} terms={[]} due={false} />}</span>
                ))}
              </button>
            </li>
          )
        })}
      </ul>
      <p>
        {page && page.total > page.rows.length && <button className="link" onClick={() => setLimit(Math.min(500, limit + STEP))}>{limit < 500 ? `再顯示 ${Math.min(STEP, page.total - page.rows.length)} 筆` : '只列出前 500 筆，用搜尋或篩選找其他的'}</button>}
        {table.can.insert && <button className="link" onClick={() => onAdd({})}>＋ 新增一筆</button>}
      </p>
    </div>
  )
}

function Picture({ url, title, now }: { url: string | null; title: string; /** 列印時馬上讀，不等捲到。 */ now: boolean }) {
  const [failed, setFailed] = useState(false)
  const usable = url && /^https?:/.test(url)
  return (
    <span className="photo">
      {usable && !failed
        ? <img src={url} alt="" loading={now ? 'eager' : 'lazy'} referrerPolicy="no-referrer" onError={() => setFailed(true)} />
        : <span className="no-picture" data-failed={failed || undefined} data-none={!url || undefined}>{failed ? '圖片打不開' : url ? [...title][0] : '還沒有照片'}</span>}
    </span>
  )
}
