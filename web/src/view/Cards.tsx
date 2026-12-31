import { useRef, Fragment, type ReactNode } from 'react'
import { useSweep } from '../ui/sweep.ts'
import type { Arrangement, Field, Group, GroupPath, Row, RowPage, Table, Totals } from '../../../shared/types.ts'
import { ENDS, lowOf } from '../ui/names.ts'
import { statusField } from './StatusTabs.tsx'
import { fullName, display, groupText, linkOf, namedLink, personName, rowTitle, totalLabel, totalText } from '../ui/format.ts'
import { useWaitingCells, WaitingMark } from '../access/Gate.tsx'
import { MadeMark } from '../table/Made.tsx'
import { Cell } from './Grid.tsx'
import { cellPaint, tint, usePaint } from './marks.ts'
import { PeerNote } from '../account/Peers.tsx'
import { pictureOf } from '../row/pictures.tsx'
import { Found } from '../ui/ui.tsx'

/** 第二行最多列幾項；搜尋找到的排前面。 */
const SHOWN = 3

interface Props {
  /** 只看得到一部分。 */
  filtered: boolean
  table: Table
  fields: Field[]
  page: RowPage
  terms: string[]
  groupBy: Field[]
  due: ReadonlySet<string>
  arrangement: Arrangement
  /** 已經依分組的欄位排序時，照他排的順序。 */
  sortedByGroup: boolean
  onToggleGroup: (path: GroupPath) => void
  checked: ReadonlySet<string>
  /** 不能修改也不能刪除時，勾起來沒有用。 */
  onCheck: ((ids: ReadonlySet<string>) => void) | null
  /** 長按一張就開始勾；還沒按「選取」時也可以。 */
  onHold: ((ids: ReadonlySet<string>) => void) | null
  /** 連同別頁的一起勾。 */
  onCheckAll: (() => void) | null
  total: number
  onOpen: (row: Row) => void
  onAddField: () => void
  /** 剛加的，以及正在依它篩選或排序的欄位，優先列出來。 */
  wanted: ReadonlySet<string>
  /** 列在資料後面的建議，不佔掉一打開就看得到的位置。 */
  foot?: ReactNode
}

/** 手機上的表格：一筆一張卡片，不必左右捲動就看得到每一項內容。 */
export function Cards({ filtered, table, fields, page, terms, groupBy, due, arrangement, sortedByGroup, checked, onCheck, onHold, onCheckAll, total, onToggleGroup, onOpen, onAddField, wanted, foot }: Props) {
  const box = useRef<HTMLDivElement>(null), sweep = useSweep({ box, ids: page.rows.flatMap((r) => r.id ?? []), checked, onCheck: onHold })
  const paintRow = usePaint(table), waiting = useWaitingCells(table)
  const low = table.fields.some((f) => f.rollup) ? lowOf(table.fields) : null
  const title = fields.find((f) => f.name === table.labelField) ?? fields[0]
  const found = (text: string) => terms.some((t) => text.toLowerCase().includes(t.toLowerCase()))

  // 一筆兩行：左邊是名稱和認得出它的內容，右邊是日期和狀態；其他的點開看。
  const status = statusField(table) ?? fields.find((f) => f.kind === 'select'), end = status && fields.includes(status) && status !== title ? status : undefined
  const dates = fields.filter((f) => (f.kind === 'date' || f.kind === 'datetime') && f !== title), when = dates.find((f) => due.has(f.name)) ?? dates.find((f) => ENDS.test(f.name)) ?? dates[0]
  const plain = (f: Field) => ['person', 'link', 'links', 'text', 'select', 'multi'].includes(f.kind)
  const ahead = (f: Field, row: Row) => Number(found(display(f, row))) * 2 + Number(wanted.has(f.name))
  const listed = (row: Row) => {
    const filled = fields.filter((f) => f !== title && f !== end && f !== when && (f.kind === 'checkbox' ? row.values[f.name] === true : display(f, row) || waiting.has(`${row.id}\n${f.name}`)))
    // 在手機上多半是要打電話，所以能撥的一定列出來；文件的連結、照片、搜尋找到的和等同意的也是。
    const own = filled.filter((f) => pictureOf(f, row.values[f.name]) || waiting.has(`${row.id}\n${f.name}`) || linkOf(f, row.values[f.name])?.startsWith('tel:') || namedLink(f, row.values[f.name]) || f.kind === 'file' || f.kind === 'longtext' && found(display(f, row)))
    return { own, brief: filled.filter((f) => !own.includes(f) && f.kind !== 'longtext').sort((a, b) => ahead(b, row) - ahead(a, row)).slice(0, SHOWN) }
  }
  const card = (row: Row, i: number) => {
    const painted = paintRow(row)
    const { own, brief } = listed(row)
    // 照安全存量看得出不夠的，不用自己比。
    const short = low && Number(row.values[low.level[0]!.name] ?? 0) < Number(row.values[low.floor[0]!.name] ?? 0)
    const name = title ? display(title, row) : ''
    return (
      <li key={row.key ?? row.id ?? i} data-id={row.id ?? undefined} data-hold={(onHold && !!row.id) || undefined} onTouchStart={onHold && row.id ? (e) => { if (!(e.target as Element).closest('a')) sweep.hold(e, row.id!) } : undefined} className="card" {...tint(painted.row ?? (title && painted.cells[title.name]))} onClick={() => onOpen(row)}>
        {onCheck && row.id && (
          <label className="card-check" onClick={(e) => e.stopPropagation()}>
            <input type="checkbox" aria-label={`選取「${name || rowTitle(table, row)}」`} checked={checked.has(row.id)}
              onChange={(e) => sweep.tick(row.id!, (e.nativeEvent as MouseEvent).shiftKey)} />
          </label>
        )}
        <button className="card-title"><span>{name ? <Found text={name} terms={terms} /> : rowTitle(table, row)}{short && <span className="mark-low">低於{low.floor[0]!.name}</span>}<WaitingMark at={waiting.get(row.id ?? '')} />{title && <WaitingMark at={waiting.get(`${row.id}\n${title.name}`)} />}</span></button>
        {when && display(when, row) && <span className="card-when" title={when.name} {...tint(cellPaint(when, row, painted).base)}>{dates.length > 1 && <i>{fullName(when)}</i>}<Cell field={when} row={row} terms={terms} due={due.has(when.name)} /></span>}
        {brief.length > 0 && <p className="card-brief">{brief.map((f) => <span key={f.name} title={f.name} data-whole={!plain(f) || undefined} {...tint(cellPaint(f, row, { cells: painted.cells }).base)}>{!plain(f) && f.kind !== 'checkbox' && <i>{fullName(f)} </i>}{f.kind === 'checkbox' ? `✓ ${f.name.replace(/^是否(?=.)/, '')}` : f.kind === 'person' ? <Found text={personName(f, display(f, row))} terms={terms} /> : <Found text={display(f, row)} terms={terms} />}<MadeMark row={row.id} field={f.name} /></span>)}</p>}
        {end && display(end, row) && <span className="card-end"><Cell field={end} row={row} terms={terms} due={false} mark={cellPaint(end, row, painted).chip} /><MadeMark row={row.id} field={end.name} /></span>}
        {row.id && <PeerNote row={row.id} />}
        {own.length > 0 && (
          <dl>{own.map((f) => {
            const href = linkOf(f, row.values[f.name])
            return (
              <div className="pair" key={f.name}>
                <dt>{fullName(f)}</dt>
                <dd data-kind={f.kind} data-picture={!!pictureOf(f, row.values[f.name]) || undefined} {...tint(cellPaint(f, row, { cells: painted.cells }).base)}>{href && !pictureOf(f, row.values[f.name]) && !namedLink(f, row.values[f.name])
                  ? <a href={href} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}><Found text={display(f, row)} terms={terms} /></a>
                  : <Cell name={rowTitle(table, row)} field={f} row={row} terms={terms} due={due.has(f.name)} mark={cellPaint(f, row, painted).chip} />}<WaitingMark at={waiting.get(`${row.id}\n${f.name}`)} /><MadeMark row={row.id} field={f.name} /></dd>
              </div>
            )
          })}</dl>
        )}
      </li>
    )
  }

  const sums = (totals: Totals) => {
    const list = fields.flatMap((f) => {
      const total = arrangement.totals?.[f.name]
      // 篩選後的最後一筆不是現在的餘額，寫出來會誤會。
      if (filtered && f.formula?.running && total === 'sum') return []
      return total ? [`${fullName(f)}${totalLabel(total, f.kind, f)} ${totalText(f, total, totals[f.name])}`] : []
    })
    return list.length > 0 && <p className="card-totals">{list.join('，')}</p>
  }

  const head = ({ path, label, open, count, totals }: Group) => {
    const field = groupBy[path.length - 1]
    // 剛換分組方式、新的資料還沒回來。
    if (!field) return null
    return (
      <div className={`card-group ${path.length > 1 ? 'inner' : ''}`}>
        <button className="group-label" aria-expanded={open} onClick={() => onToggleGroup(path)}>
          <span className="fold" aria-hidden>{open ? '▾' : '▸'}</span>
          <span className="ellipsis">{groupText(field, path.at(-1)!, label)}</span>
          <span className="hint">{count.toLocaleString()} 筆</span>
        </button>
        {sums(totals)}
      </div>
    )
  }

  // 分了組又有加總時，先把每一組的合計列在一起，不必一張一張捲著比；組太多、這一頁放不下時不列。
  const summed = fields.find((f) => arrangement.totals?.[f.name] === 'sum'), tops = page.groups.filter((g) => g.path.length === 1)
  const inOrder = groupBy[0]?.kind === 'date' || groupBy[0]?.kind === 'datetime' || sortedByGroup
  const compared = summed && groupBy[0] && tops.length > 1 && tops.length <= 12 && tops.reduce((n, g) => n + g.count, 0) === total
    ? tops.map((g) => ({ g, sum: Number(g.totals[summed.name] ?? 0) })) : null
  // 日期照先後看才看得出變化，其他的把大的排前面；全部都在這一頁時，下面的卡片也照同樣的順序。
  const ranked = compared && !inOrder && page.first === 0 && page.items === page.rows.length + page.groups.filter((g) => !g.open).length
  if (compared && !inOrder) compared.sort((a, b) => b.sum - a.sum)
  const order = ranked ? compared.map((c) => c.g) : tops
  const top = compared && Math.max(...compared.map((c) => Math.abs(c.sum)))
  let r = 0
  const groups = page.groups.map((g) => {
    const from = r
    if (g.path.length === groupBy.length) while (page.rows[r]?.group?.every((k, i) => k === g.path[i])) r++
    return { at: ranked ? order.findIndex((o) => o.path[0] === g.path[0]) : 0, node: <Fragment key={JSON.stringify(g.path)}>{head(g)}{r > from && <ul>{page.rows.slice(from, r).map(card)}</ul>}</Fragment> }
  }).toSorted((a, b) => a.at - b.at).map((g) => g.node)
  return (
    <div className="cards" ref={box} aria-label={table.name}>
      {onCheck && page.rows.length > 1 && (onCheckAll || total === page.rows.length) && (
        <label className="check-all"><input type="checkbox" checked={checked.size >= total} onChange={(e) => { if (!e.target.checked) onCheck(new Set()); else if (onCheckAll) onCheckAll(); else onCheck(new Set(page.rows.flatMap((r) => r.id ?? []))) }} />
          全選這 {total.toLocaleString()} 筆，一起改或刪</label>
      )}
      {compared && (
        <ol className="group-sums" aria-label={`每個${groupBy[0]!.name}的${summed!.name}合計`}>
          <li className="hint">每個「{groupBy[0]!.name}」的{summed!.name}合計{!inOrder && '，大的在前'}</li>
          {compared.map(({ g, sum }) => <li key={JSON.stringify(g.path)}><button title="捲到這一組" onClick={(e) => e.currentTarget.closest('.cards')!.querySelectorAll('.card-group:not(.inner)')[order.indexOf(g)]?.scrollIntoView({ block: 'start' })}>
            <span className="ellipsis">{groupText(groupBy[0]!, g.path[0]!, g.label)}</span><span className="bar" aria-hidden><span style={{ width: `${top ? Math.max(0, sum) / top * 100 : 0}%` }} /></span><b>{totalText(summed!, 'sum', g.totals[summed!.name])}</b></button></li>)}
        </ol>
      )}
      {groups}
      {r < page.rows.length && <ul>{page.rows.slice(r).map(card)}</ul>}
      {sums(page.totals)}
      {table.can.alter && !(filtered && !total) && <button className="link" data-guide="add-field" onClick={onAddField}>＋ 新增欄位</button>}
      {foot}
    </div>
  )
}
