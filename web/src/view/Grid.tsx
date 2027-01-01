import { closable } from '../access/LimitDialog.tsx'
import { useWhoSees } from '../access/WhoSees.tsx'
import { isPart } from '../../../shared/access/seen.ts'
import type { Gain } from './gains.ts'
import { canPart } from '../table/PartDialog.tsx'
import { canReplace } from '../row/ReplaceDialog.tsx'
import { Fragment, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { CODE_NAME, parseCsv, toTsv } from '../../../shared/import/csv.ts'
import { isRoom } from '../row/amount.ts'
import { canBeUnique, canGate, canSeal, canGroup, isBorrowed, splitMulti, totalsFor, type Arrangement, type CellValue, type Field, type Group, type GroupPath, type Row, type RowPage, type Table, type Total, canSplitBy, canConnect, type Totals } from '../../../shared/types.ts'
import { useWaitingCells, WaitingMark } from '../access/Gate.tsx'
import { MadeMark } from '../table/Made.tsx'
import { canProject } from '../../../shared/table/project.ts'
import type { Painted } from '../../../shared/row/look.ts'
import { cellPaint, tint, usePaint } from './marks.ts'
import { canSpread, nextColumns, restOfYear, restText } from '../../../shared/table/spread.ts'
import { canDress, copyText, dressLabel, daysLeft, daysText, display, fieldIcon, fieldText, groupText, linkedNames, namedLink, onlyText, rowTitle, sortLabel, totalLabel, totalText } from '../ui/format.ts'
import { RETURN, SETTLED, settledBy, STARTS } from '../ui/names.ts'
import { unitOf } from './PrintSheet.tsx'
import { clock, useApi } from '../api.ts'
import { refHash } from '../../../shared/row/pictures.ts'
import { Attachments, uploadFiles } from '../row/attachments.tsx'
import { At, dragsFile, isUpload, pictureOf, Thumb, uploadPicture } from '../row/pictures.tsx'
import { track } from '../ui/track.ts'
import { Chip, copyToClipboard, Found, isComposing, MenuItem, MenuPart, NamedLink, OpenLink, Hint, skipClick } from '../ui/ui.tsx'
import { linkTo } from '../ui/place.ts'
import { byKey, enter } from '../ui/focus.ts'
import { useSweep } from '../ui/sweep.ts'
import { PeerCell } from '../account/Peers.tsx'
import { usePlace } from '../account/together.ts'
import { LinkedTables, ValueInput } from '../row/ValueInput.tsx'
import { useMoreRight } from './more.ts'
import { usePhone } from '../ui/phone.ts'

/** 寬表借用同一個表格：欄是另一張表排出來的，一格可能有好幾筆，也可能還沒有。 */
export interface WideGrid {
  /** 前面幾欄是列的名稱，往右捲時留住。 */
  lead: number
  /** 這一欄的寬度是自己調的。 */
  tuned: (field: Field) => boolean
  /** 這一格不能直接打字。 */
  fixed: (row: Row | undefined, field: Field) => boolean
  /** 想改不能改的那一格時，說出原因或打開裡面的每一筆。 */
  onFixed: (row: Row | undefined, field: Field) => void
  /** 好幾筆擠在一格時寫什麼、有幾筆。 */
  crowd: (row: Row, field: Field) => { text: string; count: number } | null
  /** 打開這一格裡的資料。 */
  open: (row: Row, field: Field) => void
  /** 「加一欄」的按鈕；不能加時是 null。 */
  add: string | null
  /** 格子放好幾種內容時，寫在欄名上面的是哪一欄，例如「3 月」。 */
  above: (field: Field) => { text: string; own: string; first: boolean } | null
  /** 欄名要寫的字和 field 的名稱不同時才有。 */
  head: (field: Field) => string | null
  /** 點一下就開始打字，給手機用。 */
  tap: boolean
  /** 和旁邊的欄寫在同一格時，是其中的哪一段；自己一格的是 null。 */
  part: (field: Field) => WidePart | null
  /** 這一段前後要寫的字；整格都是空白時是 null。 */
  around: (row: Row, field: Field) => { before: string; after: string } | null
  /** 符合條件的顏色；wash 是整筆都上色。 */
  paint: (row: Row) => Painted & { wash?: Record<string, number> }
  /** 手機上點寫在同一格的，在下面一次填好每一段；自己打開了就是 true。 */
  sheet: (row: Row | undefined, field: Field) => boolean
  /** 貼上的這段字是不是一整格的好幾段。是的話，選取的範圍裡有幾格。 */
  joined: (text: string, from: number, to: number) => number | null
}

export interface WidePart { index: number; count: number; /** 打這個字就跳到下一段，例如「/」。 */ next: string }

interface Props {
  wide?: WideGrid
  /** 右邊開著一筆的內容，表格比較窄。 */
  narrow?: boolean
  /** 這張表還能換到什麼；和欄位有關的列在那一欄的選單。 */
  gains: Gain[]
  onGain: (gain: Gain) => void
  table: Table
  fields: Field[]
  page: RowPage
  /** 正在搜尋的文字，找到的地方會標出來。 */
  terms: string[]
  /** 分組的欄位，由外到內。 */
  groupBy: Field[]
  /** 正在用「幾天內到期」篩選的欄位，旁邊顯示還剩幾天。 */
  due: ReadonlySet<string>
  /** 只看每組的數字。 */
  brief: boolean
  /** 只看其中幾筆。 */
  filtered?: boolean
  /** 收合或展開一組。 */
  onToggleGroup: (path: GroupPath) => void
  arrangement: Arrangement
  onArrange: (patch: Arrangement) => void
  /** before 是 undefined 時移到最後面。 */
  onMoveField: (field: Field, before: Field | undefined) => void
  onAdd: (values: Record<string, CellValue>, labels: Record<string, string | null>) => void
  offset: number
  /** 最後面顯示一列空白的，直接打字就會新增。 */
  canAppend: boolean
  checked: ReadonlySet<string>
  onCheck: (ids: ReadonlySet<string>) => void
  /** 還有別頁時，全選是選到的每一筆，不只這一頁。 */
  onCheckAll: (() => void) | null
  /** 在格子上選了好幾列，可以改成勾選；沒有就是空的。 */
  onRange?: (ids: string[]) => void
  /** row 是 undefined 時新增一筆。 */
  onSave: (row: Row | undefined, field: Field, value: CellValue, label?: string | null) => void
  /** 把還差的補進已繳的那一欄。 */
  onSettle: (row: Row) => void
  onClear: (rows: Row[], fields: Field[]) => void
  /** 想改不能改的那一欄時，說出原因。 */
  onFixed: (field: Field) => void
  onPaste: (row: number, column: number, cells: string[][]) => void
  /** 貼上時對不到、還沒放進來的內容，依「編號\n欄位」。 */
  unplaced?: ReadonlyMap<string, string>
  onError: (message: string) => void
  onOpen: (row: Row, showHistory?: boolean) => void
  /** 在別的畫面剛新增的欄位。 */
  added?: string[]
  onDuplicate: (row: Row) => void
  /** 看得出順序的表，可以接著往下排。 */
  onContinue: (() => void) | null
  onDelete: (rows: Row[]) => void
  onAddField: () => void
  onEditField: (field: Field) => void
  /** 從這個連結欄位帶出對方的其他內容；不能調整表格，或沒有可以帶的是 null。 */
  onBring: ((field: Field) => void) | null
  onDeleteField: (field: Field) => void
  /** 先告訴用到的同事哪天要拿掉；不刪。 */
  onTellField?: (field: Field) => void
  /** 欄位名稱的選單。 */
  onSort: (field: Field, desc: boolean) => void
  onReplace: ((field: Field) => void) | null
  onPart: ((field: Field) => void) | null
  /** 讓 AI 看這一欄，產生新的欄位。 */
  onMade: ((field: Field) => void) | null
  onHowMade: ((field: Field) => void) | null
  /** 選到的每一筆，這一欄一起改。 */
  onChangeAll: ((field: Field) => void) | null
  onFilter: (field: Field) => void
  onGroup: (field: Field) => void
  onHide: (field: Field) => void
  /** 剛新增的那一筆，捲過去並標出來。 */
  fresh: string | null
  /** 從連結打開的那一筆與那一欄，捲過去並標出來。 */
  aim?: string
  aimField?: string
  /** 不能調整大家看到的畫面時是 null。 */
  onLook: ((field: Field) => void) | null
  onMark: ((field: Field) => void) | null
  /** 不能設定規則時是 null。 */
  onRules: ((field: Field) => void) | null
  onNote: ((field: Field) => void) | null
  /** 改這一欄要先經過同意；不是管理者時是 null。 */
  onGate: ((field: Field) => void) | null
  onSeal: ((field: Field) => void) | null
  /** 用這一欄拆成另一張表；不能拆時是 null。 */
  onConnect: ((field: Field) => void) | null
  /** 從另一張表挑的欄位改回自己打字；不能調整欄位時是 null。 */
  onRelease: ((field: Field) => void) | null
  onSplit: ((field: Field) => void) | null
  /** 和別的欄位一起改成一格存一筆；不能調整時是 null。 */
  onSpread: ((field: Field) => void) | null
  /** 攤開的欄位再加一欄；next 是接下來的那個月，看不出來時沒有。 */
  /** rest 是一次加到那一年十二月的每一欄。 */
  onNextCell: ((field: Field, next?: { name: string; at: string }, rest?: { name: string; at: string }[]) => void) | null
  onUnspread: ((field: Field) => void) | null
}

type Pos = { r: number; c: number }
/** row 記住編輯的是哪一筆：編輯時資料可能重新排列，不能只靠位置。 */
const ARROWS: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }
type Edit = Pos & { row: Row | undefined; value: CellValue; label?: string | null }

/** 最左邊勾選與編號那一欄的寬度；和 style.css 的 .grid scroll-padding 一樣。 */
const LEAD = 76
/** 把多出來的寬度照欄寬的比例分給各欄；每一欄最多變成兩倍，長的說明和附件可以到三倍，一欄才不會寬到看不出和旁邊是同一列。 */
export function shareOut(columns: { name: string; width: number; kind: string }[], extra: number) {
  const more = new Map<string, number>(), most = (c: { kind: string }) => (['longtext', 'image', 'file'].includes(c.kind) ? 2 : 1)
  for (let left = extra, open = columns; left > 1 && open.length; ) {
    const all = open.reduce((n, c) => n + c.width * most(c), 0), share = left
    for (const c of open) { const had = more.get(c.name) ?? 0, add = Math.min(c.width * most(c) - had, share * c.width * most(c) / all); more.set(c.name, had + add); left -= add }
    open = open.filter((c) => more.get(c.name)! < c.width * most(c) - 1)
  }
  return new Map([...more].map(([name, n]) => [name, Math.floor(n)]))
}

const WIDTH: Partial<Record<Field['kind'], number>> = { text: 200, longtext: 240, checkbox: 96, number: 128, date: 132, datetime: 210, image: 120, file: 220 }
/** 內容通常只有幾個字的欄位，窄一點才放得下更多欄。 */
const SHORT = /(姓名|部門|單位|類別|分類|地點|保管人|人|人員|窗口|職稱)$/
/** 選項都很短的（葷、素），不必占一整欄；欄位名稱和右邊的 ▾ 要放得下。 */
const tagWidth = (f: Field) => Math.max(112, Math.min(168, Math.max(wide(f.name) * 15 + 72, ...f.options!.map((o) => wide(o) * 14 + 58))))
const wide = (s: string) => [...s].reduce((n, c) => n + (c < '\u0250' ? 0.6 : 1), 0)
/** 有清單或日曆可以挑選的類型，選到格子時顯示 ▾。 */
const PICKED: Field['kind'][] = ['select', 'multi', 'person', 'link', 'links', 'date', 'datetime', 'image', 'file']

/** 手機往右捲時留在左邊的欄位最寬多少；再寬就看不到別的欄。 */
const PINNED = 160, LEADS_ROOM = 230

const keyOf = (row: Row | undefined) => row && (row.key ?? row.id)

export function Grid({ wide: across, filtered, narrow, brief, gains, onGain, table, fields, page, terms, groupBy, due, onToggleGroup, arrangement, onArrange, onMoveField, onAdd, offset, canAppend, checked, onCheck, onCheckAll, onRange, onSave, onSettle, onClear, onFixed, onPaste, unplaced, onError, onOpen, onDuplicate, onContinue, added, onDelete, onAddField, onEditField, onBring, onTellField, onDeleteField, onSort, onReplace, onPart, onMade, onHowMade, onChangeAll, onFilter, onGroup, onHide, onRules, onNote, onGate, onSeal, onLook, onMark, onSplit, onConnect, onRelease, onSpread, onNextCell, onUnspread, fresh, aim, aimField }: Props) {
  const whoSees = useWhoSees()
  const { rows } = page
  const { db, tables } = useContext(LinkedTables)
  /** 挑好的那一筆可以直接打開；看不到的表格不行。 */
  const jumpOf = (f: Field, row: Row) => (f.kind === 'link' && row.values[f.name] && !isBorrowed(f) && tables.some((t) => t.name === f.linkTable && t.primaryKey) ? linkTo(db, f.linkTable!, String(row.values[f.name])) : undefined)
  const paintRow = usePaint(table)
  const settled = settledBy(table.fields)
  const [sel, setSel] = useState<Pos | null>(null)
  // 選取範圍的另一個角；沒有範圍時和 sel 相同。
  const [anchor, setAnchor] = useState<Pos | null>(null)
  /** 按 Ctrl+A 全選之前停在哪一格；接著打字還是寫在那裡，和 Excel 一樣。 */
  const [held, setHeld] = useState<Pos | null>(null)
  const [edit, setEdit] = useState<Edit | null>(null)
  /** 現在打開的那一格；圖片傳完時才問，那時可能已經換了一格。 */
  const opened = useRef(edit)
  opened.current = edit
  const [menu, setMenu] = useState<{ x: number; y: number; row: Row } | null>(null)
  const [headMenu, setHeadMenu] = useState<{ x: number; y: number; field: Field } | null>(null)
  const grid = useRef<HTMLDivElement>(null)
  const again = useRef(false)
  const dragging = useRef(false)
  // finish() 移走焦點時會觸發輸入框的 blur，這時不能再存一次（按 Esc 時更不能存）。
  const finishing = useRef(false)
  const canEdit = table.can.update
  /** 勾起來有事可做的才能勾。 */
  const tickable = !across && !!table.primaryKey && (canEdit || table.can.delete)
  const ids = rows.flatMap((r) => r.id ?? [])
  const sweep = useSweep({ box: grid, ids, checked, onCheck: tickable ? onCheck : null })
  const last = { r: rows.length - (canAppend ? 0 : 1), c: fields.length - 1 }

  // 資料或欄位變少時，選取範圍跟著收回來。
  const clamp = (p: Pos): Pos => ({ r: Math.max(0, Math.min(p.r, last.r)), c: Math.max(0, Math.min(p.c, last.c)) })
  const pos = sel && last.r >= 0 && last.c >= 0 ? clamp(sel) : null
  const from = pos && clamp(anchor ?? pos)
  const range = pos && from && { r1: Math.min(pos.r, from.r), r2: Math.max(pos.r, from.r), c1: Math.min(pos.c, from.c), c2: Math.max(pos.c, from.c) }
  const inRange = (r: number, c: number) => range !== null && r >= range.r1 && r <= range.r2 && c >= range.c1 && c <= range.c2
  // 選了一塊時，打字、Enter 都是改開始選的那一格，不是最後拉到的那一格。
  const active = held && inRange(held.r, held.c) ? held : from
  /** 格子上選到的那幾列。 */
  const ranged = tickable && range ? rows.slice(range.r1, range.r2 + 1).flatMap((r) => r.id ?? []) : []
  /** 都勾了就是取消。 */
  const tickRange = () => { const next = new Set(checked), off = ranged.every((id) => checked.has(id)); for (const id of ranged) if (off) next.delete(id); else next.add(id); onCheck(next) }
  const offered = ranged.length > 1 && !ranged.every((id) => checked.has(id)) ? ranged.join('\n') : ''
  // 拖的時候一直在變，停下來才說。
  useEffect(() => {
    if (!offered) return onRange?.([])
    const timer = setTimeout(() => onRange?.(offered.split('\n')), 150)
    return () => clearTimeout(timer)
  }, [offered])
  useEffect(() => () => onRange?.([]), [])
  const select = (p: Pos, extend = false) => { setHeld(null); setSel(p); if (!extend) setAnchor(p) }
  // 讓同事知道自己在哪一格。新增的還沒有編號，別人的畫面上也沒有那一列。
  const mine = edit ? { row: edit.row, c: edit.c } : active && { row: rows[active.r], c: active.c }
  usePlace('grid', canEdit && mine?.row?.id && fields[mine.c] ? { row: mine.row.id, field: fields[mine.c]!.name, editing: !!edit } : null)
  // 用 Tab 一路往右填，按 Enter 就回到開始的那一欄，接著填下一筆。
  const tabFrom = useRef<number | null>(null)
  /** 正按在最右邊的空白上。 */
  const clicked = useRef(false)

  // 重新排列後，游標跟著原本那一筆走；那一筆不在畫面上了就放開，免得接著打字改到別筆。
  const seen = useRef({ rows, sel, pos, from })
  /** 放開之前停在哪裡；接著按方向鍵就從這裡繼續，不然鍵盤會沒有反應。 */
  const left = useRef<Pos | null>(null)
  useLayoutEffect(() => {
    const was = seen.current
    seen.current = { rows, sel, pos, from }
    if (was.rows === rows || was.sel !== sel || !was.pos || !was.from) return
    const known = new Set(was.rows.map(keyOf))
    const find = (r: number) => {
      const row = was.rows[r]
      if (row) return rows[r] && keyOf(rows[r]) === keyOf(row) ? r : rows.findIndex((x) => keyOf(x) === keyOf(row))
      // 原本在最下面空白的那一列：剛新增的是自己的就停在上面，別人新增的不算。
      const mine = rows.findIndex((x) => x.key && !known.has(keyOf(x)))
      return mine >= 0 ? mine : canAppend ? rows.length : -1
    }
    const [r, far] = [find(was.pos.r), find(was.from.r)]
    if (r === was.pos.r && far === was.from.r) return
    const next = r < 0 ? null : { r, c: was.pos.c }
    if (!next) left.current = was.pos
    setHeld(null)
    setSel(next)
    setAnchor(next && far - r === was.from.r - was.pos.r ? { r: far, c: was.from.c } : next)
  })

  useLayoutEffect(() => {
    // 不是正在這裡操作時（例如剛按了排序），不要捲走。
    if (pos && (document.activeElement === document.body || grid.current?.contains(document.activeElement))) grid.current?.querySelector(`[data-cell="${pos.r}-${pos.c}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [pos?.r, pos?.c])
  const [room, setRoom] = useState(0)
  /** 現在實際有多寬；右邊打開說明時會比 room 小。 */
  const [now, setNow] = useState(0)
  // 右邊打開一筆時表格會變窄，正在看的那一欄不能被擠到畫面外。
  const looking = useRef(pos)
  looking.current = pos
  useEffect(() => {
    const el = grid.current
    if (!el) return
    let width = el.clientWidth
    let screen = 0
    const see = () => {
      setNow(el.clientWidth)
      // 只有視窗變大變小才重新分配；右邊打開一筆時，欄寬不要跟著跳。
      if (window.innerWidth !== screen) { screen = window.innerWidth; setRoom(el.clientWidth) } else setRoom((r) => Math.max(r, el.clientWidth))
    }
    see()
    const watch = new ResizeObserver(() => {
      see()
      const was = width, at = looking.current
      width = el.clientWidth
      if (at && width < was) el.querySelector(`[data-cell="${at.r}-${at.c}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    })
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  // 編輯中的那一筆若已不在畫面上（換頁、篩選），結束編輯。
  // 畫好的當下就做：晚一點才做的話，會把剛停進來時選到的那一格清掉，第一次按方向鍵就沒有往下走。
  useLayoutEffect(() => {
    setEdit(null)
    if (byKey() && last.r >= 0 && document.activeElement === grid.current) select({ r: 0, c: 0 })
    else setSel(null)
  }, [table.name, offset])
  // 剛新增的欄位可能在畫面外，捲過去才看得出已經加好了。
  const known = useRef({ table: table.name, names: fields.map((f) => f.name).filter((n) => !added?.includes(n)) })
  const firstOfYear = useRef('')
  useEffect(() => {
    const was = known.current
    known.current = { table: table.name, names: fields.map((f) => f.name) }
    const all = was.table === table.name && fields.length > was.names.length ? fields.filter((f) => !was.names.includes(f.name)) : []
    // 一次藏起一年的月份後，也回到剩下的第一個月。
    const fewer = was.table === table.name ? was.names.length - fields.length : 0
    const hid = fewer > 0 && (fields.find((f) => f.name === firstOfYear.current) ?? (fewer > 2 && fields.find((f) => f.cell)))
    // 一次加了好幾個月，從第一個月開始填。
    const target = hid || (all[0]?.cell ? all[0] : all.at(-1))
    if (all.length || hid) firstOfYear.current = all.length > 1 && target?.cell ? target.name : ''
    const head = target && grid.current?.querySelector<HTMLElement>(`th[data-field="${CSS.escape(target.name)}"]`)
    if (!head) return
    // 加了下個月，最想看的是旁邊的合計有沒有跟著變，一起捲進來。
    const after = target.cell && all.length === 1 && fields[fields.indexOf(target) + 1]
    if (after) grid.current!.querySelector(`th[data-field="${CSS.escape(after.name)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    // 本來就看得到的話不要捲，不然左邊的欄位會被蓋住，以為不見了。
    const box = grid.current!.getBoundingClientRect(), at = head.getBoundingClientRect()
    if (at.right > box.right || at.left < box.left) head.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    head.setAttribute('data-pointed', '')
    setTimeout(() => head.removeAttribute('data-pointed'), 4000)
  }, [table.name, fields])
  // 空的表格直接把游標放好，可以馬上打字。
  useEffect(() => { if (!rows.length && canAppend && document.activeElement === document.body) grid.current?.focus() }, [])
  useEffect(() => {
    const up = () => { dragging.current = false }
    addEventListener('pointerup', up)
    return () => removeEventListener('pointerup', up)
  }, [])
  const closeMenu = useCallback(() => { setMenu(null); setHeadMenu(null) }, [])

  useEffect(() => {
    const row = fresh !== null && grid.current?.querySelector(`tr[data-id="${CSS.escape(fresh)}"]`)
    if (!row) return
    row.scrollIntoView({ block: 'nearest' })
    row.setAttribute('data-pointed', '')
    const timer = setTimeout(() => row.removeAttribute('data-pointed'), 4000)
    return () => { clearTimeout(timer); row.removeAttribute('data-pointed') }
  }, [fresh, rows.some((x) => x.id === fresh)])

  const aimed = rows.findIndex((x) => aim !== undefined && x.id === aim)
  useEffect(() => {
    if (aimed < 0) return
    const c = fields.findIndex((f) => f.name === aimField)
    // 選起來，右邊打開那一筆讓表格變窄時，這一格還是看得到。
    if (c >= 0) select({ r: aimed, c })
    const at = grid.current!.querySelector(c >= 0 ? `[data-cell="${aimed}-${c}"]` : `tr[data-id="${CSS.escape(aim!)}"]`)
    if (!at) return
    at.scrollIntoView({ block: 'center', inline: 'nearest' })
    at.setAttribute('data-pointed', '')
    const timer = setTimeout(() => at.removeAttribute('data-pointed'), 4000)
    return () => { clearTimeout(timer); at.removeAttribute('data-pointed') }
  }, [aim, aimField, aimed >= 0, offset])

  // 合計排到最前面了，原本捲在右邊的話會看不到。
  useEffect(() => { if (brief) grid.current!.scrollLeft = 0 }, [brief])

  useMoreRight(grid)

  // 被固定的欄位蓋住的欄位，在旁邊寫出來，才不會以為不見了。
  const [passed, setPassed] = useState<string[]>([])
  // 往右捲停下來時對齊欄位的邊緣：被固定的欄位蓋住、只露出一條的欄位，看起來像不見了。
  useEffect(() => {
    const box = grid.current!
    let left = box.scrollLeft
    const count = () => {
      const edge = box.querySelector('thead .frozen-last')?.getBoundingClientRect().right ?? 0
      const passed = [...box.querySelectorAll<HTMLElement>('thead th[data-field]:not(.frozen)')].filter((h) => h.getBoundingClientRect().left < edge - 1).map((h) => h.dataset.label ?? h.dataset.field!)
      setPassed((now) => (now.join('\n') === passed.join('\n') ? now : passed))
    }
    const align = () => {
      if (Math.abs(box.scrollLeft - left) < 1) return
      left = box.scrollLeft
      const edge = box.querySelector('thead .frozen-last')?.getBoundingClientRect().right
      const cut = edge && [...box.querySelectorAll('thead th[data-field]:not(.frozen)')].map((h) => h.getBoundingClientRect()).find((b) => b.left < edge - 1 && b.right > edge + 1)
      if (!cut) return
      const room = box.scrollWidth - box.clientWidth - box.scrollLeft
      const right = cut.right - edge
      // 已經捲到最右邊時，右邊補一點空白才推得過去；退回去會看不到最後一欄。
      if (right > room && room < 2) box.style.setProperty('--spare', `${right + parseFloat(box.style.getPropertyValue('--spare') || '0')}px`)
      left += room < 2 || (right < cut.width / 2 && right <= room) ? right : cut.left - edge
      box.scrollLeft = left
      left = box.scrollLeft
    }
    box.addEventListener('scroll', count)
    box.addEventListener('scrollend', align)
    return () => { box.removeEventListener('scroll', count); box.removeEventListener('scrollend', align) }
  }, [])

  /** 借出去、還沒還的，按一下就填今天。 */
  const back = useMemo(() => { const days = table.fields.filter((f) => f.kind === 'date' && !f.readonly), end = days.find((f) => RETURN.test(f.name)), start = days.find((f) => f !== end && STARTS.test(f.name)); return end && start ? { start, end } : null }, [table])
  const save = (at: Pos, row: Row | undefined, value: CellValue, label?: string | null) => {
    const field = fields[at.c]
    if (field && (row?.values[field.name] ?? null) !== (value === '' && !row ? null : value)) onSave(row, field, value, label)
  }

  const openAt = (row: Row, field: Field) => (across ? across.open(row, field) : onOpen(row))
  const startEdit = (at: Pos, replace = false) => {
    typed.current = replace
    filling.current = false
    const row = rows[at.r], field = fields[at.c]!
    // 不能改的格子，就打開整筆看完整內容。
    if (across?.sheet(row, field)) return
    if (across?.fixed(row, field)) return across.onFixed(row, field)
    if (field.readonly || !(row ? canEdit : canAppend)) {
      if (replace && field.readonly) onFixed(field)
      else if (row && !replace) openAt(row, field)
      return
    }
    if (field.kind === 'checkbox') return save(at, row, row?.values[field.name] !== true)
    // 選單保留原本的值，只打字搜尋而沒有挑選時才不會被清掉。
    const keep = !replace || ['select', 'multi', 'person', 'link', 'links'].includes(field.kind)
    setEdit({ ...at, row, value: keep ? row?.values[field.name] ?? null : '', label: row?.labels[field.name] })
  }

  /** 清除選到的格子；全都不能改時說出原因，不要沒有反應。 */
  const wipe = (picked: Row[], columns: Field[]) => {
    const open = columns.filter((f) => !f.readonly)
    if (open.length) onClear(picked, open)
    else if (picked.length && columns.length) onFixed(columns.find((f) => f.kind === 'masked') ?? columns[0]!)
  }

  /** 直接打字開始的，方向鍵是存好再移過去；用 F2、Enter 或滑鼠點進去改的，方向鍵是在字裡面移。和 Excel 一樣。 */
  const typed = useRef(false)
  /** 按了 Ctrl+Enter：選到的每一格都填一樣的。 */
  const filling = useRef(false)
  const fill = (at: NonNullable<typeof range>, value: string) => {
    const bottom = Math.min(at.r2, rows.length - 1)
    if (canEdit && bottom >= at.r1) onPaste(at.r1, at.c1, Array.from({ length: bottom - at.r1 + 1 }, () => Array.from({ length: at.c2 - at.c1 + 1 }, () => value)))
  }
  /** 打字挑選時按 Tab：選好以後往哪邊移。 */
  const tabbing = useRef(0)
  const finish = (commit: boolean, dr = 0, dc = 0, picked?: Edit) => {
    const e = picked ?? edit
    if (!e) return
    const many = filling.current && commit && e.row && range && (range.r1 !== range.r2 || range.c1 !== range.c2) ? range : null
    filling.current = false
    if (many) {
      const f = fields[e.c]!
      fill(many, copyText(f, { ...e.row!, values: { ...e.row!.values, [f.name]: e.value === '' ? null : e.value }, labels: { ...e.row!.labels, [f.name]: e.label ?? null } }))
    } else if (commit) save(e, e.row, e.value, e.label)
    setEdit(null)
    tabbing.current = 0
    if (many) { finishing.current = true; grid.current?.focus({ preventScroll: true }); finishing.current = false; return }
    if (dc) tabFrom.current ??= e.c
    const c = dr && tabFrom.current !== null ? tabFrom.current : e.c + dc
    if (!dc) tabFrom.current = null
    // 剛新增的那一筆還沒出現在 rows 裡，先不要限制範圍。
    const now = e.row ? rows.findIndex((x) => keyOf(x) === keyOf(e.row)) : e.r
    select({ r: (now < 0 ? e.r : now) + dr, c: Math.max(0, Math.min(c, fields.length - 1)) })
    finishing.current = true
    grid.current?.focus({ preventScroll: true })
    finishing.current = false
  }

  const onGridKey = (e: React.KeyboardEvent) => {
    if (!edit && !pos && e.target === grid.current && last.r >= 0 && e.key.startsWith('Arrow')) { e.preventDefault(); return select(clamp(left.current ?? { r: 0, c: 0 })) }
    if (edit || !pos || !active || e.target !== grid.current) return
    const move = (dr: number, dc: number) => {
      e.preventDefault()
      if (e.key !== 'Tab') tabFrom.current = null
      const extend = e.shiftKey && e.key !== 'Tab', at = extend ? pos : active
      select(clamp({ r: at.r + dr, c: at.c + dc }), extend)
    }
    const field = fields[active.c]!
    // 和 Excel 一樣，按著 Ctrl 直接到最邊緣；最下面那一列空白的不算。
    const far = e.ctrlKey || e.metaKey, at = e.shiftKey ? pos : active
    // 填今天。中文輸入法開著時 key 不一定是「;」，所以看按的是哪一顆。
    if (far && !e.altKey && e.code === 'Semicolon') {
      e.preventDefault()
      const { today } = clock(), one = range!.r1 === range!.r2 && range!.c1 === range!.c2
      if (field.kind !== 'date' && field.kind !== 'datetime') return onError(`「${field.name}」不是日期，Ctrl+; 只能在日期的格子填今天。`)
      if (field.readonly) return onFixed(field)
      if (!(rows[active.r] ? canEdit : canAppend)) return
      return one ? save(active, rows[active.r], today) : fill(range!, today)
    }
    // 一次翻一個畫面，留一列接得上剛才看到哪裡。
    const screen = () => Math.max(1, Math.floor(grid.current!.clientHeight / (grid.current!.querySelector<HTMLElement>('tbody tr[data-id]')?.offsetHeight || 34)) - 2)
    switch (e.key) {
      case 'Home': return move(far ? -at.r : 0, -at.c)
      case 'End': return move(far ? Math.max(0, rows.length - 1 - at.r) : 0, last.c - at.c)
      case 'PageUp': return move(-Math.min(at.r, screen()), 0)
      case 'PageDown': return move(Math.max(0, Math.min(rows.length - 1 - at.r, screen())), 0)
      // Alt+↑ 打開這一欄的選單，不用滑鼠也能排序、改名。
      case 'ArrowUp': if (e.altKey && !across) { e.preventDefault(); return grid.current!.querySelectorAll<HTMLElement>('thead th[data-field] > button[aria-haspopup]')[active.c]?.click() } return move(far ? -at.r : -1, 0)
      case 'ArrowDown': if (e.altKey && PICKED.includes(field.kind)) { e.preventDefault(); return startEdit(active) } return move(far ? Math.max(0, rows.length - 1 - at.r) : 1, 0)
      case 'ArrowLeft': return move(0, far ? -at.c : -1)
      case 'ArrowRight': return move(0, far ? last.c - at.c : 1)
      // 往下填滿：選取範圍的第一列，填到下面每一列。
      case 'd': if (far) {
        e.preventDefault()
        const { r1, r2, c1, c2 } = range!
        const bottom = Math.min(r2, rows.length - 1)
        if (canEdit && bottom > r1) onPaste(r1 + 1, c1, Array.from({ length: bottom - r1 }, () => fields.slice(c1, c2 + 1).map((f) => copyText(f, rows[r1]!))))
        return
      } else break
      // 到了邊界就讓 Tab 離開表格，鍵盤使用者才不會被困住。
      case 'Tab': {
        const next = active.c + (e.shiftKey ? -1 : 1)
        return next < 0 || next >= fields.length ? undefined : move(0, e.shiftKey ? -1 : 1)
      }
      // 勾選格按 Enter 和 Excel 一樣往下走，要勾選按空白鍵；不然填完一路按下去會勾到不該勾的。
      case 'Enter': if (field.kind === 'checkbox' && rows[active.r]) return move(e.shiftKey ? -1 : 1, 0); e.preventDefault(); return startEdit(active)
      case 'F2': e.preventDefault(); return startEdit(active)
      case ' ':
        // 和 Excel 一樣選整列；選了好幾列就一起勾。
        if (e.shiftKey && ranged.length) { e.preventDefault(); return tickRange() }
        if (field.kind !== 'checkbox' && !rows[active.r]) return
        e.preventDefault()
        return field.kind === 'checkbox' ? startEdit(active) : openAt(rows[active.r]!, field)
      case 'Delete': case 'Backspace':
        e.preventDefault()
        if (canEdit) wipe(rows.slice(range!.r1, range!.r2 + 1), fields.slice(range!.c1, range!.c2 + 1))
        return
      case 'a': if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        setHeld(active)
        setAnchor({ r: 0, c: 0 })
        return setSel({ r: Math.max(0, rows.length - 1), c: last.c })
      }
    }
    // 直接打字就開始編輯。同步顯示輸入框，讓這次按鍵（包含中文輸入法）落在裡面。
    const typing = (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) || e.key === 'Process' || e.keyCode === 229
    if (typing && !['checkbox', 'image', 'file', 'other'].includes(field.kind)) flushSync(() => startEdit(active, true))
  }

  /** 正在上傳的格子。 */
  const api = useApi()
  const [sending, setSending] = useState<ReadonlySet<string>>(new Set())
  const sendingKey = (row: Row | undefined, f: Field) => `${String(keyOf(row))}\n${f.name}`
  /** 圖片或檔案直接放進這一格：貼上或拖進來都不必先打開。 */
  const put = (r: number, c: number, files: File[]) => {
    const field = fields[c]!, row = rows[r]
    const image = files.find((f) => f.type.startsWith('image/'))
    if (field.kind === 'image' && !image) return onError('這一欄放的是圖片，這個檔案不是。其他檔案請放在「附件」欄位。')
    if (!isUpload(field.kind) && !image) return onError(`「${field.name}」不是附件欄位，所以放不進去。${table.can.alter ? '可以新增一個「附件」欄位來放；' : ''}要匯入 Excel 或 CSV，請按左邊的「＋ 匯入 Excel 或 CSV」。`)
    if (!isUpload(field.kind)) return onError(`「${field.name}」不是圖片欄位，所以放不進去。${table.can.alter ? field.kind === 'text' ? '點一下欄位名稱，把類型改成「圖片」就可以了；或新增一個圖片欄位。' : '請先新增一個圖片欄位。' : ''}`)
    if (field.readonly) return onFixed(field)
    if (!(row ? canEdit : canAppend)) return onError('你只能看，不能放檔案。')
    const key = sendingKey(row, field)
    if (sending.has(key)) return
    setSending((s) => new Set(s).add(key))
    const sent: Promise<CellValue> = field.kind === 'file' ? uploadFiles(api, files, row?.values[field.name]) : uploadPicture(api, image!)
    sent.then((v) => onSave(row, field, v), (e: Error) => onError(`「${field.name}」的${field.kind === 'file' ? '檔案' : '圖片'}沒有放進去：${e.message}`))
      .finally(() => setSending((s) => { const next = new Set(s); next.delete(key); return next }))
  }
  const [over, setOver] = useState<Pos | null>(null)

  const onCopy = (e: ClipboardEvent, cut = false) => {
    if (document.activeElement !== grid.current || !range || !e.clipboardData) return
    e.preventDefault()
    const picked = rows.slice(range.r1, range.r2 + 1), columns = fields.slice(range.c1, range.c2 + 1)
    e.clipboardData.setData('text/plain', toTsv(picked.map((row) => columns.map((f) => copyText(f, row)))))
    if (cut && canEdit) wipe(picked, columns)
  }

  const onPasteCells = (e: ClipboardEvent) => {
    const focused = document.activeElement
    const text = e.clipboardData?.getData('text/plain')
    const at = edit ?? active
    // 從網頁或截圖複製的圖片沒有文字；Excel 的格子兩種都有，那是要貼內容。
    const pasted = !text && !edit && at && focused === grid.current ? [...e.clipboardData?.files ?? []] : []
    if (pasted.length) { e.preventDefault(); return put(at!.r, at!.c, pasted) }
    if (!at || !text || !(edit ? grid.current!.contains(focused) : focused === grid.current)) return
    // 正在編輯格子時，只有多格的內容才當成表格貼上。
    if (edit && !text.includes('\t') && !(text.trimEnd().includes('\n') && fields[edit.c]!.kind !== 'longtext')) return
    e.preventDefault()
    if (edit) finish(false)
    let cells = parseCsv(text, '\t')
    // 只複製一格、選了一個範圍時，填滿整個範圍。
    if (range && !edit && cells.length === 1 && cells[0]!.length === 1) {
      cells = Array.from({ length: range.r2 - range.r1 + 1 }, () => Array<string>(across?.joined(text.trim(), range.c1, range.c2) ?? range.c2 - range.c1 + 1).fill(cells[0]![0]!))
    }
    onPaste(edit ? at.r : range!.r1, edit ? at.c : range!.c1, cells)
  }

  // 事件的 target 取決於瀏覽器的文字選取位置，不一定在表格裡，所以掛在 document 上。
  useEffect(() => {
    const cut = (e: ClipboardEvent) => onCopy(e, true)
    const copy = (e: ClipboardEvent) => onCopy(e)
    document.addEventListener('copy', copy)
    document.addEventListener('cut', cut)
    document.addEventListener('paste', onPasteCells)
    return () => {
      document.removeEventListener('copy', copy)
      document.removeEventListener('cut', cut)
      document.removeEventListener('paste', onPasteCells)
    }
  })

  // 整欄都空白的備註先窄一點，右邊的金額才看得到。打開時決定，填的時候不變寬。
  const bare = useRef<ReadonlySet<string>>(new Set()), measured = useRef('')
  if (rows.length > 4 && measured.current !== table.name) {
    measured.current = table.name
    bare.current = new Set(table.fields.filter((f) => ['text', 'longtext'].includes(f.kind) && rows.every((r) => !r.values[f.name])).map((f) => f.name))
  }
  const [resizing, setResizing] = useState<{ name: string; width: number } | null>(null)
  const naturalOf = (f: Field) => (resizing?.name === f.name ? resizing.width : arrangement.widths?.[f.name] ?? (settled?.owe === f ? 170 : f.formula?.text ? Math.max(220, Math.min(560, (longest.current.of.get(f.name) ?? 0) * (longest.current.of.get(f.name)! > 24 ? 7 : 15) + 90)) : f.kind === 'text' && (CODE_NAME.test(f.name) || SHORT.test(f.name)) ? Math.max(130, Math.min(240, (longest.current.of.get(f.name) ?? 0) * 15 + 34)) : bare.current.has(f.name) ? Math.max(120, wide(f.name) * 15 + 72) : f.kind === 'select' ? tagWidth(f) : f.kind === 'number' ? Math.max(112, Math.min(150, wide(f.name) * 15 + 72)) : WIDTH[f.kind] ?? 168) + (due.has(f.name) ? 76 : 0) + (f.look?.style === 'weekday' ? 28 : 0))
  // 只差一點就放得下時，把多留的空白收起來，最右邊的金額不用捲動就看得到。內容不會因此被截掉。
  const longest = useRef<{ key: string; of: Map<string, number> }>({ key: '', of: new Map() })
  const key = JSON.stringify([table.name, offset, fields.map((f) => f.name), rows.length > 0, fields.some((f) => rows[0]?.values[f.name] === undefined)])
  if (longest.current.key !== key) longest.current = { key, of: new Map(fields.map((f) => [f.name, rows.slice(0, 200).reduce((n, r) => Math.max(n, wide(String(r.values[f.name] ?? ''))), 0)])) }
  const tightOf = (f: Field) => {
    const natural = naturalOf(f), said = longest.current.of.get(f.name) ?? 0
    if (arrangement.widths?.[f.name] || resizing?.name === f.name) return natural
    const need = f.kind === 'text' || f.kind === 'longtext' ? said * 15 + 28 : f.kind === 'number' ? Math.max(said * 21 + 30, arrangement.totals?.[f.name] ? 128 : 92) : f.kind === 'select' ? Math.max(0, ...f.options!.map((o) => wide(o) * 14 + 48)) : f.kind === 'checkbox' ? 88 : natural
    return Math.min(natural, Math.max(wide(f.name) * 15 + 62, need))
  }
  /** 最左邊放編號與「打開」；寬表只有編號。 */
  const gutter = across ? 40 : LEAD
  const sum = (of: (f: Field) => number) => fields.reduce((n, f) => n + of(f), 0)
  const loose = sum(naturalOf), tight = sum(tightOf)
  // 「＋ 新增欄位」固定在右邊，會蓋住最後一欄；真的放不下時縮成一個「＋」。
  const slim = room > 0 && loose + 194 > room, addWidth = slim ? 40 : 86, space = room - gutter - addWidth
  const squeeze = room && loose > space && tight <= space ? (loose - space) / (loose - tight) : 0
  // 螢幕寬、欄位少時，把右邊空著的寬度分給各欄；字多的分多一點。自己調過寬度的那一欄不變，拖曳時其他欄也不動。
  const grown = useRef<Map<string, number>>(new Map())
  if (!resizing) grown.current = room >= 1000 ? shareOut(fields.filter((f) => (across ? !across.tuned(f) : !arrangement.widths?.[f.name])).map((f) => ({ name: f.name, width: naturalOf(f), kind: f.kind })), space - loose) : new Map()
  /** 往右捲時留住第一欄；工號後面才是姓名的話，連姓名一起留住。 */
  const frozenTo = across ? across.lead - 1 : fields[1]?.name === table.labelField ? 1 : 0
  const phone = usePhone()
  const widthOf = (f: Field) => { const n = naturalOf(f); if (phone && !across && f === fields[frozenTo] && resizing?.name !== f.name) return Math.min(n, PINNED); return resizing || !squeeze ? n + (resizing?.name === f.name ? 0 : grown.current.get(f.name) ?? 0) : Math.floor(n - (n - tightOf(f)) * squeeze) }
  // 分完還有剩就給最後的空欄，每一列的線才會到底。
  const rest = resizing || room < 1000 ? 0 : Math.max(0, Math.min(room, now) - gutter - addWidth - sum(widthOf))
  const [moving, setMoving] = useState<{ from: number; to: number } | null>(null)
  // 拖曳結束時瀏覽器還會送出一次 click，不能當成要修改欄位。
  const moved = useRef(false)

  const setWidth = (f: Field, width: number) => onArrange({ widths: { ...arrangement.widths, [f.name]: Math.max(60, Math.min(1200, Math.round(width))) } })
  const startResize = (e: React.PointerEvent, f: Field) => {
    e.preventDefault()
    e.stopPropagation()
    const x = e.clientX, start = widthOf(f)
    let width = start
    track((m) => { width = Math.max(60, Math.min(1200, start + m.clientX - x)); setResizing({ name: f.name, width }) },
      (done) => { setResizing(null); if (done && width !== start) setWidth(f, width) })
  }
  /** 欄寬剛好放得下這一頁的內容。 */
  const fit = (f: Field, c: number) => {
    const texts = grid.current!.querySelectorAll(`tbody tr:not(.new-row) [data-cell$="-${c}"] > :first-child${across?.part(f) ? '' : `, thead th[data-field="${CSS.escape(f.name)}"] .ellipsis`}`)
    const measure = document.createRange()
    setWidth(f, (across?.part(f) ? 8 : 28) + Math.max(24, ...[...texts].map((el) => { measure.selectNodeContents(el); return measure.getBoundingClientRect().width + (el.closest('th') ? f.sealed ? 74 : 43 : 12) })))
  }
  /** 右邊界在畫面外時，捲過去才看得出已經變寬。 */
  const show = (f: Field) => setTimeout(() => grid.current?.querySelector(`thead th[data-field="${CSS.escape(f.name)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }), 50)
  const startMove = (e: React.PointerEvent<HTMLElement>, from: number) => {
    if (across || e.button !== 0 || e.pointerType === 'touch') return
    moved.current = false
    const x = e.clientX
    let to = from
    track((m) => {
      if (!moved.current && Math.abs(m.clientX - x) < 6) return
      moved.current = true
      const heads = [...grid.current!.querySelectorAll('thead th[data-field]')].map((h) => h.getBoundingClientRect())
      const i = heads.findIndex((h) => m.clientX < h.left + h.width / 2)
      to = i < 0 ? heads.length : i
      setMoving({ from, to })
    }, (done) => {
      setMoving(null)
      if (done && moved.current && to !== from && to !== from + 1) onMoveField(fields[from]!, fields[to])
    })
  }

  /** 合計的格子；整格都能點開選單。 */
  const totalCells = (totals: Totals | undefined, from = 0) => fields.slice(from).map((f, i) => {
    const total = arrangement.totals?.[f.name]
    return (
      <td key={f.name} data-kind={f.kind} className={`total ${from && phone ? '' : frozen(from + i)}`} style={from && phone ? undefined : place(from + i)}>
        {/* 只看其中幾筆時，最後一筆不是現在剩多少，寫出來會被抄錯。 */}
        {total && filtered && f.formula?.running && total === 'sum' ? null : total ? <>{!across && <span className="hint">{totalLabel(total, f.kind, f)}</span>} {totalText(f, total, totals?.[f.name])}</> : across ? from + i === 0 && Object.keys(arrangement.totals ?? {}).length > 0 && <span className="hint">合計</span> : <span className="hint calc">＋ 合計</span>}
        {!across && <select aria-label={`「${f.name}」的合計`} value={total ?? ''} onChange={(e) => {
          const { [f.name]: _, ...rest } = arrangement.totals ?? {}
          onArrange({ totals: e.target.value ? { ...rest, [f.name]: e.target.value as Total } : rest })
        }}>
          <option value="">不顯示</option>
          {totalsFor(f.kind).map((t) => <option key={t} value={t}>{totalLabel(t, f.kind, f)}</option>)}
        </select>}
      </td>
    )
  })
  /** 前面幾欄加起來多寬。 */
  const upTo = (to: number) => fields.slice(0, to).reduce((n, f) => n + widthOf(f), 0)
  // 手機放不下那麼多：一般表格只留看得出是哪一筆的那一欄，寬表留放得下的前幾欄；編號和「打開」捲過去就讓出位置。
  const lastPin = !phone || !across ? frozenTo : Math.max(0, fields.slice(0, frozenTo + 1).findLastIndex((_, c) => upTo(c + 1) <= LEADS_ROOM))
  const pinned = (c: number) => (phone && !across ? c === frozenTo : c <= lastPin)
  const frozen = (c: number) => (pinned(c) ? `frozen${c === lastPin ? ' frozen-last' : ''}` : '')
  const place = (c: number) => (pinned(c) ? { '--left': `${phone ? across ? upTo(c) : 0 : gutter + upTo(c)}px` } as React.CSSProperties : undefined)
  const groupHead = ({ path, label, open, count, totals }: Group) => {
    const depth = path.length - 1
    const field = groupBy[depth]
    // 剛換分組方式、新的資料還沒回來。
    if (!field) return null
    const key = path[depth]!
    const text = groupText(field, key, label)
    const addable = table.can.insert && groupBy.slice(0, path.length).every((f) => !f.readonly)
    // 外層是連結時，名稱在外層那一組。
    const labels = Object.fromEntries(path.map((_, i) => [groupBy[i]!.name, page.groups.find((g) => g.path.length === i + 1 && g.path.every((k, j) => k === path[j]))?.label ?? null]))
    return (
      <tr key={`group ${JSON.stringify(path)}`} className={`group ${depth ? 'inner' : ''}`}>
        <td className="rownum">{addable && (
          <button aria-label={`在「${text}」新增`} title="在這一組新增一筆"
            onClick={() => onAdd(Object.fromEntries(path.map((k, i) => [groupBy[i]!.name, groupBy[i]!.kind === 'checkbox' ? k === 'true' : k])), labels)}>＋</button>
        )}</td>
        <td className={phone ? 'frozen' : frozen(0)} style={phone ? { '--left': '0px' } as React.CSSProperties : place(0)}>
          <button className="group-label" aria-expanded={open} title={open ? '收合' : '展開，看這一組的資料'} onClick={() => onToggleGroup(path)}>
            <span className="fold" aria-hidden>{open ? '▾' : '▸'}</span>
            {key !== null && (field.kind === 'select' || field.kind === 'person') ? <Chip field={field} value={key} /> : <span className={key === null ? 'hint' : 'ellipsis'}>{text}</span>}
            <span className="hint">{count.toLocaleString()} {unitOf(table)}</span>
          </button>
        </td>
        {totalCells(totals, 1)}
        <td className="add" />
      </tr>
    )
  }
  /** 每一組的標題後面接著它的資料；剛新增、還不知道屬於哪一組的留在最後。 */
  const body = () => {
    let r = 0
    const next = () => { const row = rows[r]!; return line(row, r++) }
    const grouped = page.groups.map((g) => {
      const head = groupHead(g)
      const lines = []
      if (g.path.length === groupBy.length) while (rows[r]?.group?.every((k, i) => k === g.path[i])) lines.push(next())
      return <Fragment key={JSON.stringify(g.path)}>{head}{lines}</Fragment>
    })
    const rest = []
    while (r < rows.length) rest.push(next())
    return <>{grouped}{rest}</>
  }

  const menuRows = menu && checked.has(menu.row.id!) ? rows.filter((r) => checked.has(r.id!)) : menu ? [menu.row] : []

  const waiting = useWaitingCells(table)
  const line = (row: Row | undefined, r: number) => {
    const painted: ReturnType<WideGrid['paint']> | undefined = row && (across ? across.paint(row) : paintRow(row))
    return (
    <tr key={row ? row.key ?? row.id ?? r : 'new'} data-id={row?.id ?? undefined} className={row ? row.id && checked.has(row.id) ? 'checked' : '' : 'new-row'}
      onContextMenu={(e) => { if (row?.id && !edit) { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, row }) } }}>
      <td className="rownum" data-tick={(tickable && !!row?.id) || undefined} {...tint(painted?.row)} {...(tickable && row?.id && {
        onPointerDown: (e: React.PointerEvent) => sweep.press(e, row.id!),
        onTouchStart: (e: React.TouchEvent) => sweep.hold(e, row.id!),
        // 按在編號上時焦點不要跑到表格，不然畫面會捲回選到的那一格。
        onMouseDown: (e: React.MouseEvent) => { if (e.button === 0 && !(e.target as Element).closest('input, button')) e.preventDefault() },
        onClick: (e: React.MouseEvent) => { if (!sweep.swept() && !(e.target as Element).closest('input, button')) sweep.tick(row.id!, e.shiftKey) },
      })}>
        {row && (
          <div>
            {tickable && row.id && <input type="checkbox" aria-label={`選取「${rowTitle(table, row)}」`} checked={checked.has(row.id)} onChange={(e) => { if (!sweep.swept()) sweep.tick(row.id!, (e.nativeEvent as MouseEvent).shiftKey) }} />}
            <span>{page.first + r + 1}</span>
            {!across && <button onClick={() => { if (!sweep.swept()) onOpen(row) }} aria-label={`打開「${rowTitle(table, row)}」`} title="打開這筆資料">打開</button>}
          </div>
        )}
      </td>
      {fields.map((f, c) => {
        const editing = edit?.c === c && keyOf(edit.row) === keyOf(row)
        const selected = active?.r === r && active.c === c
        const editable = !f.readonly && (row ? canEdit : canAppend) && !across?.fixed(row, f), crowd = row && across?.crowd(row, f)
        const part = across?.part(f) ?? null, around = part && row ? across!.around(row, f) : null
        // 寫在同一格時只標那一段，整格的底色不變。
        const ink = painted?.cells[f.name], says = row && painted?.says?.[f.name]
        const peer = row?.id && <PeerCell row={row.id} field={f.name} below={r === 0} end={c === fields.length - 1} />
        return (
          <td key={f.name} data-cell={`${r}-${c}`} data-name={f.name === table.labelField || undefined} {...tint((row && painted && !part ? cellPaint(f, row, painted).base : undefined) ?? painted?.wash?.[f.name])} data-kind={f.kind} data-part={part ? part.index === 0 ? 'first' : part.index === part.count - 1 ? 'last' : 'mid' : undefined} role="gridcell" aria-selected={inRange(r, c)}
            className={`${selected ? 'selected' : ''} ${inRange(r, c) && !selected ? 'in-range' : ''} ${editing ? 'editing' : ''} ${f.readonly ? 'readonly' : ''} ${frozen(c)}`}
            style={place(c)}
            onPointerDown={(e) => {
              if (editing || e.button !== 0) return
              dragging.current = true
              tabFrom.current = null
              again.current = selected
              select({ r, c }, e.shiftKey)
            }}
            data-over={over?.r === r && over.c === c || undefined}
            onContextMenu={across && row ? (e) => { e.preventDefault(); across.open(row, f) } : undefined}
            onDragOver={(e) => { if (dragsFile(e.dataTransfer)) { e.preventDefault(); if (over?.r !== r || over.c !== c) setOver({ r, c }) } }}
            onDragLeave={() => setOver(null)}
            onDrop={(e) => {
              if (!dragsFile(e.dataTransfer)) return
              e.preventDefault()
              setOver(null)
              const files = [...e.dataTransfer.files]
              if (files.length) put(r, c, files)
            }}
            onPointerEnter={() => { if (dragging.current && !edit) setSel({ r, c }) }}
            onClick={(e) => {
              if (editing || e.shiftKey || (range && (range.r1 !== range.r2 || range.c1 !== range.c2))) return
              // 只來查資料的人，點一下就看完整內容。
              if (row && !canEdit) return openAt(row, f)
              // 空的附件或圖片：按「選檔案」就直接選，不用在小框裡再按一次。
              if ((e.target as Element).closest('.arrow.put')) { flushSync(() => startEdit({ r, c })); return grid.current?.querySelector<HTMLInputElement>('.editor input[type=file]')?.click() }
              // 勾選，或點 ▾，一下就完成；已經選到的，再點一下格子就打開清單。
              if ((f.kind === 'checkbox' && row && editable) || (e.target as Element).closest('.arrow') || ((again.current || across?.tap) && (editable || row && part) && (across?.tap || PICKED.includes(f.kind)))) startEdit({ r, c })
            }}
            onDoubleClick={() => { if (!editing && (f.kind !== 'checkbox' || !editable)) startEdit({ r, c }) }}>
            {peer}
            {editing ? (
              <div className="editor"
                onPointerDown={() => { typed.current = false }}
                onKeyDownCapture={(e) => { if (e.key === 'Enter' && !isComposing(e)) filling.current = e.ctrlKey || e.metaKey; tabbing.current = e.key === 'Tab' && !isComposing(e) ? (e.shiftKey ? -1 : 1) : 0; if (tabbing.current) e.preventDefault() }}
                onBlur={(e) => {
                  // 打開選檔案的視窗時，焦點還在這裡，不能收起來。
                  if (isUpload(f.kind) && e.currentTarget.contains(document.activeElement)) return
                  if (!finishing.current && !e.currentTarget.contains(e.relatedTarget)) { save(edit, edit.row, edit.value, edit.label); setEdit(null) } }}
                onKeyDown={(e) => {
                  if (isComposing(e)) return
                  const way = typed.current && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && !e.defaultPrevented && ARROWS[e.key]
                  // 清單裡的上下是在挑；打了好幾行的，上下是換行看。
                  if (way && e.target instanceof HTMLElement && e.target.matches('input:not([role=combobox]), textarea') && !(e.target as HTMLInputElement).value.includes('\n')) {
                    e.preventDefault(); tabFrom.current = null
                    finish(true, edit.r + way[0] < 0 ? 0 : way[0], way[1]); tabFrom.current = null
                  } else if (e.key === 'F2') { e.preventDefault(); typed.current = !typed.current }
                  else if (e.key.toLowerCase() === 's' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); finish(true) }
                  else if (e.key === 'Escape') { e.preventDefault(); finish(f.kind === 'multi' || f.kind === 'links') }
                  // 打「/」就到下一段，和看到的寫法一樣；文字裡本來就可能有「/」，所以只有數字這樣。
                  else if (part?.next && e.key === part.next && f.kind === 'number' && part.index < part.count - 1) { e.preventDefault(); finish(true, 0, 1) }
                  else if (e.key === 'Tab') { e.preventDefault(); finish(true, 0, e.shiftKey ? -1 : 1) }
                  else if (e.key === 'Enter' && !(f.kind === 'longtext' && e.shiftKey) && !(isUpload(f.kind) && e.target instanceof HTMLButtonElement)) { e.preventDefault(); finish(true, e.ctrlKey || e.metaKey ? 0 : e.shiftKey ? -1 : 1) }
                }}>
                <At row={row?.id}><ValueInput field={f} value={edit.value} label={edit.label} autoFocus onLate={onError}
                  onChange={(value, label) => {
                    const next = { ...edit, value, label }
                    // 圖片傳完就存；傳的時候可能已經去改別格了，不能打斷。
                    if (f.kind === 'file' || f.kind === 'image' && (value === null || refHash(value))) {
                      const here = opened.current?.c === edit.c && keyOf(opened.current.row) === keyOf(edit.row)
                      save(edit, edit.row, value)
                      setEdit((now) => (now && now.c === edit.c && keyOf(now.row) === keyOf(edit.row) ? null : now))
                      if (here) grid.current?.focus({ preventScroll: true })
                      return
                    }
                    // 選單類型選好就算完成。
                    if (f.kind === 'link' || f.kind === 'select' || f.kind === 'person') finish(true, 0, tabbing.current, next)
                    else setEdit(next)
                  }} /></At>
              </div>
            ) : (
              <>
                {around && <span className="sep" data-side="before">{around.before}</span>}
                {row && f.formula?.text && !!row.values[f.name] && <CopyText text={String(row.values[f.name])} />}
                {crowd ? <><span className="ellipsis">{crowd.text}</span>{crowd.count > 1 && <button type="button" className="many" tabIndex={-1} title="這一格有好幾筆，點開來改" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); across!.open(row, f) }}>{crowd.count} 筆</button>}</> : sending.has(sendingKey(row, f)) ? <span className="hint">上傳中…</span> : row ? part ? around && <span className="bit" {...tint(ink)} title={says ? `${says}` : undefined}>{f.kind === 'checkbox' || display(f, row) ? <Cell name={rowTitle(table, row)} field={f} row={row} terms={terms} due={false} /> : says ?? <span className="hint">—</span>}</span> : says && !display(f, row) ? <span className="ellipsis">{says}</span> : <Cell name={rowTitle(table, row)} field={f} row={row} terms={terms} due={due.has(f.name)} mark={painted && cellPaint(f, row, painted).chip} /> : c === 0 && !selected && <span className="hint new-hint">＋ {across ? '在這裡打字，再加一列' : '在這裡打字新增，按 Tab 填下一格'}</span>}
                {around && <span className="sep" data-side="after">{around.after}</span>}
                {row?.id && c === 0 && <WaitingMark at={waiting.get(row.id)} />}
                {row?.id && <WaitingMark at={waiting.get(`${row.id}\n${f.name}`)} />}
                {row?.id && <MadeMark row={row.id} field={f.name} />}
                {row?.id && unplaced?.has(`${row.id}\n${f.name}`) && <span className="unplaced" title="名單裡還沒有，所以沒有貼上">{unplaced.get(`${row.id}\n${f.name}`)}？</span>}
                {row?.id && settled?.owe === f && canEdit && !settled.paid.readonly && Number(row.values[f.name]) > 0 && <button type="button" className="link copy-text" tabIndex={-1} title={`把差的補進「${settled.paid.name}」`} onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onSettle(row) }}>登記繳清</button>}
                {row && jumpOf(f, row) && <Jump to={jumpOf(f, row)!} name={display(f, row)} />}
                {row && editable && back && f === back.end && !row.values[f.name] && row.values[back.start.name] && String(row.values[back.start.name]) <= clock().today && <button type="button" className="link" tabIndex={-1} onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onSave(row, f, clock().today) }}>{/歸還/.test(f.name) ? '今天歸還' : '今天'}</button>}
                {editable && !part && PICKED.includes(f.kind) && !(row && isUpload(f.kind) && !row.values[f.name]) && <span className="arrow" aria-label="挑選">▾</span>}
                {editable && row && isUpload(f.kind) && !row.values[f.name] && <span className="arrow put">{f.kind === 'image' ? '選圖片' : '選檔案'}</span>}
              </>
            )}
          </td>
        )
      })}
      <td className="add" />
    </tr>
    )
  }

  return (
    <div className={`grid ${canEdit ? '' : 'lookup'}`} ref={grid} tabIndex={0} role="grid" aria-label={table.name} aria-rowcount={rows.length}
      onContextMenu={(e) => {
        // 鍵盤上的選單鍵（或 Shift+F10）：在選到的那一格旁邊打開，和在上面按右鍵一樣。
        const row = active && rows[active.r]
        if (e.target !== grid.current || !byKey() || edit || !row) return
        e.preventDefault()
        if (across) return across.open(row, fields[active.c]!)
        const at = grid.current!.querySelector(`[data-cell="${active.r}-${active.c}"]`)?.getBoundingClientRect()
        if (row.id && at) setMenu({ x: at.left + 12, y: at.bottom, row })
      }}
      style={{ '--first': `${phone && !across ? widthOf(fields[frozenTo] ?? fields[0]!) : upTo(lastPin + 1)}px` } as React.CSSProperties} onKeyDown={onGridKey}
      // 點到右邊的空白不選任何一格，不然接著打字會蓋掉第一筆的名稱；用鍵盤走進來的才先停在第一格。
      onPointerDown={(e) => { if ((e.target as Element).matches('td.add')) { clicked.current = true; setSel(null); setAnchor(null) } }} onPointerUp={() => { clicked.current = false }}
      onFocus={(e) => { if (e.target === grid.current && !sel && last.r >= 0 && !clicked.current) select({ r: 0, c: 0 }) }}>
      <table>
        <colgroup>
          <col style={{ width: gutter }} />
          {fields.map((f) => <col key={f.name} style={{ width: widthOf(f) }} />)}
          <col style={{ width: addWidth + rest }} />
        </colgroup>
        <thead>
          <tr>
            <th className="rownum">
              {tickable && ids.length > 0 && (
                <div><input type="checkbox" aria-label="全選" ref={(e) => { if (e) e.indeterminate = checked.size > 0 && !ids.every((id) => checked.has(id)) }} checked={ids.every((id) => checked.has(id))} onChange={(e) => { /* 別頁勾好的要留著。 */ onCheck(e.target.checked ? new Set([...checked, ...ids]) : new Set()); if (e.target.checked) onCheckAll?.() }} /></div>
              )}
            </th>
            {fields.map((f, c) => { const part = across?.part(f), last = part ? fields[c + part.count - 1]! : f; return part && part.index > 0 ? null : (
              <th key={f.name} data-field={f.name} data-label={across?.head(f) ?? undefined} data-kind={part ? undefined : f.kind} colSpan={part?.count} data-joined={part ? '' : undefined} onPointerDown={(e) => startMove(e, c)} style={place(c)}
                data-first={across?.above(f)?.first || undefined}
                className={`${frozen(c)} ${moving ? (moving.from === c ? 'moving' : moving.to === c ? 'drop-before' : moving.to === c + 1 && c === fields.length - 1 ? 'drop-after' : '') : ''}`}>
                <button aria-haspopup={across ? undefined : 'menu'} onMouseDown={(e) => e.preventDefault()} title={across ? part && across.above(f) ? `${across.above(f)!.text}・${across.above(f)!.own}` : across.head(f) ?? f.name : `${f.note ? `${f.note}\n` : ''}${fieldText(f)}。${isPart(table, f, tables) ? '只算你看得到的資料。' : ''}點一下可以排序${table.can.alter ? '、改名稱或類型' : ''}，拖曳可以移動`}
                  onContextMenu={(e) => { e.preventDefault(); e.currentTarget.click() }}
                  onClick={(e) => {
                    const { left, bottom } = e.currentTarget.getBoundingClientRect()
                    if (!moved.current && !across) setHeadMenu({ x: left, y: bottom, field: f })
                    moved.current = false
                  }}
                  onKeyDown={(e) => {
                    const to = !e.altKey ? null : e.key === 'ArrowLeft' ? c - 1 : e.key === 'ArrowRight' ? c + 2 : null
                    if (to !== null && to >= 0 && to <= fields.length) { e.preventDefault(); onMoveField(f, fields[to]) }
                  }}>
                  <span className="kind" data-kind={f.kind} aria-hidden>{fieldIcon(f)}</span>
                  {across?.above(f) ? <span className="two-heads"><small>{across.above(f)!.text}</small><span className="ellipsis">{across.above(f)!.own}</span></span> : onlyText(f) ? <span className="two-heads" data-only><span className="ellipsis">{f.name}</span><small>{onlyText(f)}</small></span> : <span className="ellipsis">{across?.head(f) ?? f.name}</span>}
                  {f.note && <span className="noted" aria-hidden>ⓘ</span>}
                  {table.gate?.fields.includes(f.name) && <span className="gated" role="img" aria-label="修改要先經過同意" title="修改要先經過同意" />}
                  {f.sealed && <span className="sealed" title="不給其他系統與 AI">機密</span>}
                  {!across && <span className="caret" aria-hidden>▾</span>}
                </button>
                {c === lastPin && passed.length > 0 && (
                  <button className="passed" title={`左邊還有：${passed.join('、')}`} onPointerDown={(e) => e.stopPropagation()} onClick={() => grid.current!.scrollTo({ left: 0 })} aria-label={`左邊還有 ${passed.length} 欄，回到最左邊`}>◂ 還有 {passed.length} 欄</button>
                )}
                <span className="resizer" title="拖曳調整寬度，點兩下自動符合內容" onPointerDown={(e) => startResize(e, last)} onDoubleClick={() => fit(last, fields.indexOf(last))} />
              </th>
            ) })}
            <th className="add" data-loose={due.size > 0 || narrow || undefined}>{across ? across.add && <button aria-label={across.add} title={across.add} onClick={onAddField}>{slim ? '＋' : across.add}</button> : table.can.alter && <button data-guide="add-field" aria-label="＋ 新增欄位" title={slim ? '新增欄位' : undefined} onClick={onAddField}>{slim ? '＋' : '＋ 新增欄位'}</button>}</th>
          </tr>
        </thead>
        <tbody>
          {body()}
          {canAppend && line(undefined, rows.length)}
        </tbody>
        <tfoot>
          <tr>
            <td className="rownum" />
            {totalCells(page.totals)}
            <td className="add" />
          </tr>
        </tfoot>
      </table>
      {headMenu && (({ field: f }) => {
        const item = (text: string, run: (f: Field) => void, hint?: string) => <MenuItem text={text} hint={hint} onClick={() => { closeMenu(); run(f) }} />
        return (
          <RowMenu x={headMenu.x} y={headMenu.y} onClose={closeMenu}>
            {f.note && <p className="hint note">{f.note}</p>}
            <MenuPart text="找資料">
            {f.kind === 'masked' ? <Hint className="hint note">管理者把內容遮住了，所以不能用來排序、篩選或修改。</Hint> : <>{[false, true].map((desc) => <Fragment key={String(desc)}>{item(`${sortLabel(f.kind, desc)}排序`, () => onSort(f, desc))}</Fragment>)}
            {item('篩選這一欄', onFilter)}</>}
            {canGroup(f.kind) && item('依這一欄分組', onGroup)}
            {gains.filter((g) => g.field === f.name && g.action.type !== 'group' && g.action.type !== 'rules').map((g) => <Fragment key={g.text}>{item(g.text, () => onGain(g))}</Fragment>)}
            </MenuPart>
            <MenuPart text="改內容">
            {onNextCell && f.cell && (() => { const next = nextColumns(table, f.cell.table).find((n) => n.value === f.cell!.value); return item(next ? `加上「${next.name}」` : '再加一欄', () => onNextCell(f, next)) })()}
            {onNextCell && f.cell && (() => {
              const next = nextColumns(table, f.cell.table).find((n) => n.value === f.cell!.value), rest = next ? restOfYear(table, next) : []
              return rest.length > 0 && item(restText(rest), () => onNextCell(f, next, rest))
            })()}
            {onChangeAll && !f.readonly && !f.primaryKey && f.kind !== 'other' && item(f.kind === 'number' ? '這一欄一起修改、加減、編號' : f.kind === 'date' ? '這一欄一起修改、加減' : f.kind === 'text' ? '這一欄一起修改、編號' : '這一欄一起修改', onChangeAll)}
            {onReplace && canReplace(f) && item('尋找與取代', onReplace)}
            {onPart && canPart(f) && item('拆成好幾欄', onPart)}
            {onMade && !f.ai && canProject(f) && (f.kind === 'longtext' || f.name !== table.labelField) && item('把內容整理成欄位', onMade)}
            {onBring && f.kind === 'link' && !f.lookup && item(`帶出「${f.name}」的其他內容`, onBring)}
            </MenuPart>
            <MenuPart text="怎麼顯示">
            {onLook && canDress(f) && item(dressLabel(f), onLook)}
            {onMark && f.kind !== 'masked' && item('上色', onMark)}
            {item('欄寬調成剛好', () => { fit(f, fields.indexOf(f)); show(f) })}
            {item('隱藏這一欄（只是畫面不列出）', onHide)}
            {whoSees && closable(table).some((x) => x.name === f.name) && item('不給某些人看這一欄', (f) => whoSees(f.name))}
            </MenuPart>
            <MenuPart text="這一欄的設定">
            {table.can.alter && item(f.lookup ? `改要從「${f.lookup.link}」帶出哪些欄位` : f.formula || f.rollup ? '修改怎麼算、名稱' : '改名稱、類型或選項', onEditField)}
            {onHowMade && f.ai && item('這幾欄怎麼填', onHowMade)}
            {onRules && canBeUnique(f) && item('避免重複或撞期', onRules)}
            {onGate && !f.readonly && canGate(f) && item('修改要先經過同意', onGate)}
            {onSeal && canSeal(f) && f.sealed !== 'made' && item(f.sealed ? '取消機密' : '標成機密', onSeal, f.sealed ? '現在不給其他系統與 AI' : '不給其他系統與 AI')}
            {onNote && !isBorrowed(f) && !f.primaryKey && f.kind !== 'masked' && item(f.note ? '修改說明' : '寫說明', onNote)}
            {onConnect && canConnect(f) && item('改成從另一張表挑選', onConnect)}
            {onRelease && (f.kind === 'link' || f.kind === 'links') && !f.readonly && !f.lookup && !f.primaryKey && item('改回自己打字', onRelease)}
            {onUnspread && f.cell && item('改回原本的樣子', onUnspread)}
            {onSpread && canSpread(f) && f.kind === 'number' && item('和別的欄位一起，改成一格存一筆', onSpread)}
            {onSplit && canSplitBy(f) && item('同樣的內容只記一次（另開一張表）', onSplit)}
            {table.can.alter && !f.lookup && !f.primaryKey && (!f.readonly || !!f.formula || !!f.rollup) && <>{onTellField && item('通知同事這一欄要拿掉', onTellField, '先說一聲，還不會刪')}{item('刪除這一欄', onDeleteField, '先看誰在用')}</>}
            </MenuPart>
          </RowMenu>
        )
      })(headMenu)}
      {menu && (
        <RowMenu x={menu.x} y={menu.y} onClose={closeMenu}>
          <button onClick={() => { closeMenu(); onOpen(menu.row) }}>打開這筆</button>
          <button onClick={() => { closeMenu(); onOpen(menu.row, true) }}>{table.can.update ? '誰改過、改回' : '誰改過'}</button>
          {table.can.insert && <button onClick={() => { closeMenu(); onDuplicate(menu.row) }}>再製一筆相同的</button>}
          {ranged.length > 1 && ranged.includes(menu.row.id!) && <button onClick={() => { closeMenu(); tickRange() }}>{ranged.every((id) => checked.has(id)) ? '取消勾選' : '勾選'}這 {ranged.length} 筆</button>}
          {onContinue && <button onClick={() => { closeMenu(); onContinue() }}>照順序接著往下排</button>}
          {table.can.delete && <button className="danger-text" onClick={() => { closeMenu(); onDelete(menuRows) }}>{menuRows.length > 1 ? `刪除選取的 ${menuRows.length} 筆` : '刪除這筆'}</button>}
        </RowMenu>
      )}
    </div>
  )
}

export function RowMenu({ x, y, onClose, children }: { x: number; y: number; onClose: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState({ left: x, top: y })
  useLayoutEffect(() => {
    const { width, height } = box.current!.getBoundingClientRect()
    setAt({ left: Math.min(x, innerWidth - width - 8), top: Math.max(8, Math.min(y, innerHeight - height - 8)) })
  }, [x, y])
  // 選單畫在整張表格的後面，用鍵盤打開的要直接停進去，不然要按 Tab 走過每一列。
  useEffect(() => { enter(box.current, 'button') }, [])
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (box.current?.contains(e.target as Node)) return
      onClose()
      if (innerWidth < 700) skipClick()
    }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    addEventListener('pointerdown', down)
    addEventListener('keydown', key)
    // 點下去的那一刻，表格可能還在對齊欄位。
    const opened = performance.now()
    // 選單自己也會捲。
    const scroll = (e: Event) => { if (performance.now() - opened > 400 && !box.current?.contains(e.target as Node)) onClose() }
    addEventListener('scroll', scroll, true)
    return () => { removeEventListener('pointerdown', down); removeEventListener('keydown', key); removeEventListener('scroll', scroll, true) }
  }, [onClose])
  return <div ref={box} className="popover menu at-pointer" style={at}>{children}</div>
}

/** 滑鼠移到格子上才出現，按了就到那張表打開這一筆。放在邊上，才不會想選格子卻按到。 */
const Jump = ({ to, name }: { to: string; name: string }) =>
  <a className="goto" href={to} tabIndex={-1} title={`打開「${name}」`} aria-label={`打開「${name}」`} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} />

/** 組好的文字多半要貼到別的地方傳出去。 */
function CopyText({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  useEffect(() => { if (!done) return; const timer = setTimeout(() => setDone(false), 3000); return () => clearTimeout(timer) }, [done])
  return <button type="button" className="link copy-text" tabIndex={-1} title="複製這段文字" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); if (copyToClipboard(text)) setDone(true) }}>{done ? '已複製' : '複製'}</button>
}

/** 圖片已經看得到了，網址只留檔名；搜尋找到的字不在檔名裡時才寫全部。 */
const fileOf = (url: string, terms: string[]) => {
  const file = url.split(/[?#]/)[0]!.split('/').at(-1) || url
  return terms.some((t) => url.toLowerCase().includes(t.toLowerCase()) && !file.toLowerCase().includes(t.toLowerCase())) ? url : file
}

export function Cell({ field, row, terms, due, mark, name }: { /** 放大圖片時的標題要說是哪一筆。 */ name?: string; field: Field; row: Row; terms: string[]; due: boolean; /** 標籤的顏色 */ mark?: number }) {
  const v = row.values[field.name]
  if (v === undefined && (field.formula || field.rollup)) return <span className="hint">計算中</span>
  if (field.kind === 'checkbox') return <span className="check" data-on={v === true}>{v === true ? '✓' : ''}</span>
  const text = display(field, row)
  if (!text) return null
  const picture = pictureOf(field, v), title = name ? `${name}：${field.name}` : field.name
  if (picture) return field.kind === 'image' ? <At row={row.id}><Thumb value={picture} title={title} /></At> : <span className="with-thumb"><Thumb value={picture} title={title} /><span className="ellipsis" title={text}><OpenLink field={field} value={v} /><Found text={fileOf(text, terms)} terms={terms} /></span></span>
  if (field.kind === 'file') return <At row={row.id}><Attachments value={v} terms={terms} /></At>
  if (field.kind === 'select' || field.kind === 'person') return <Chip field={field} value={text} terms={terms} mark={mark} />
  if (field.kind === 'multi') return <span className="chips">{splitMulti(v).map((o) => <Chip key={o} field={field} value={o} terms={terms} />)}</span>
  if (field.kind === 'links') return <span className="chips">{linkedNames(field, row).map((name, i) => <span className="linked" key={i}><Found text={name} terms={terms} /></span>)}</span>
  if (field.kind === 'link') return <span className="linked"><Found text={text} terms={terms} /></span>
  if (namedLink(field, v)) return <span className="ellipsis"><NamedLink field={field} value={v} terms={terms} /></span>
  const days = due ? daysLeft(field, v) : null
  if (field.kind === 'number' && field.look?.style === 'bar') return <span className="meter"><i aria-hidden><i style={{ width: `${Math.max(0, Math.min(100, Number(v)))}%` }} /></i>{text}</span>
  if (field.kind === 'number' && field.look?.style === 'stars' && text.includes('☆') || text === '★★★★★') return <span className="stars" title={String(v)} aria-label={`${v} 顆星`}>{text}</span>
  if (days !== null) return <span className="ellipsis"><Found text={text} terms={terms} /> <span className="due" data-late={days < 0}>{daysText(days)}</span></span>
  // 證照、合約過了到期日，不用先篩選或上色就看得出來。
  const expired = field.kind === 'date' && /到期|有效/.test(field.name) && !/實際|已/.test(field.name) && String(v) < clock().today && !Object.values(row.values).some((x) => typeof x === 'string' && SETTLED.test(x))
  if (isRoom(field) && Number(v) <= 0) return <span className="ellipsis" data-minus>{Number(v) ? <span title={text}>超收 {text.replace('-', '')}</span> : `額滿 ${text}`}</span>
  // 算出來是負的，就是超支或不夠了。
  return <span className={field.formula?.text ? 'ellipsis both' : 'ellipsis'} title={expired ? '已經過了' : field.formula?.text ? text : undefined} data-minus={expired || (!!field.formula && field.kind === 'number' && Number(v) < 0) || undefined}><OpenLink field={field} value={v} /><Found text={text} terms={terms} /></span>
}
