import { SayBar } from '../ask/Say.tsx'
import { flash, saidText, sayFields, storedOf } from '../ask/sayFields.ts'
import { canListen } from '../ask/listen.ts'
import type { SayChange } from '../../../shared/ask/say.ts'
import { dayKey } from './Calendar.tsx'
import { limitsOf, LowestDialog, lowestOf } from '../row/LowestDialog.tsx'
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { fillIn, titlesIn } from '../../../shared/import/match.ts'
import { type AnswerShown, ANNUALS, isComplete, ruleText, adviceKey, MAX_CHANGES, canMatch, periodRange, type Attached, type Change, type Quiet, type StaleDraft, type Advice, type Split, type Group, canArrange, canChartTotal, canKeep, emptyConfig, type Arrangement, type CellValue, type Condition, type NewNames, type PasteResult, type NewRule, type Field, type Filter, type GroupPath, type Row, type RowPage, type Rollup, type Table, type View, type ViewConfig, type ViewKind, canSplitBy, isShared, OPS, PERIODS, searchTerms, type SpreadSuggestion, type Totals, type KeyChange, markFilters, seesAll, type Database } from '../../../shared/types.ts'
import { NewWideDialog } from './WideSetup.tsx'
import { NewAcrossDialog } from './AcrossFields.tsx'
import { AdviceBar, releasedKeys, wasDeclined, UNIT_WORD } from '../care/Advice.tsx'
import { ViewTabs, type Tab } from './ViewTabs.tsx'
import { ViewMenu } from './ViewMenu.tsx'
import { CHANGED, SAVED, clock, useApi, saving, account, PROPOSED, type ProposedDetail } from '../api.ts'
import { findGone, goneText, type Gone } from './gone.ts'
import { useAiChanged, waitingText } from '../ai/ai.ts'
import { mergeText } from '../import/MergeList.tsx'
import { columnOf } from '../table/samples.ts'
import { clean } from '../ui/config.ts'
import { betterName } from './Chart.tsx'
import { ConfirmDialog, NameDialog, SaveViewDialog } from '../ui/dialogs.tsx'
import { DeleteTableDialog, RenameTableDialog } from '../table/TableDialogs.tsx'
import { FieldDialog } from '../table/FieldDialog.tsx'
import { canFill, FillDialog } from '../row/FillDialog.tsx'
import { excelFrom, saveFile, saveRows, saveSheet } from '../ui/files.ts'
import { useOrigin } from './origin.ts'
import { TellMissing } from '../care/Missing.tsx'
import { partsOf } from '../../../shared/access/seen.ts'
import { minutesOf } from '../../../shared/import/minutes.ts'
import { digitsOf } from '../row/adjust.ts'
import { savedText, sortLabel, conditionText, display, groupText, rowTitle, totalLabel, totalText, copyText, whyFixed } from '../ui/format.ts'
import { FormDialog, FormView, ShareFormDialog } from './FormView.tsx'
import { CrossDialog } from '../row/CrossDialog.tsx'
import { BulkDialog } from '../row/BulkDialog.tsx'
import { CopyDialog } from '../row/CopyDialog.tsx'
import { MergeDialog } from '../row/MergeDialog.tsx'
import { hasLinks, LinkedRow } from '../table/Relations.tsx'
import { RemoveDialog } from '../row/RemoveDialog.tsx'
import { Cards } from './Cards.tsx'
import { closeGains, gainsClosed, gainsOf, type Gain, type GainAction } from './gains.ts'
import { Grid } from './Grid.tsx'
import { acceptedText, aiSees, askText, HowMadeDialog, leftOf, leftText, MadeCellsOf, MakeFieldsDialog, ReviewDialog, useMade } from '../table/Made.tsx'
import { canProject } from '../../../shared/table/project.ts'
import { AutomationDialog } from '../notify/AutomationDialog.tsx'
import { aimAt, aimOf, arrivalAt, arrive, clearAim, clearArrival, forgetFor, recordAgain, recordFor, useHistory, type Stepped } from '../row/history.ts'
import { ImportDialog } from '../import/ImportDialog.tsx'
import { LookDialog } from './LookDialog.tsx'
import { paidOff, settledBy, byTotal, DONE, isInOut, totalIn, moneyIn, rollupName, routineOf, usualRollup, isMoney } from '../ui/names.ts'
import { MarksDialog, MarksLegend } from './MarksDialog.tsx'
import { Again, type Edit, type FollowUp } from './layout.ts'
import { PlanDialog } from './PlanDialog.tsx'
import { LAYOUTS } from './layouts.ts'
import { usePrinting } from './printing.ts'
import { withChart } from './Overview.tsx'
import { NextDialog } from '../row/NextDialog.tsx'
import { seriesOf } from '../row/series.ts'
import { SeriesDialog } from '../row/SeriesDialog.tsx'
import { doneText, renews, repeating } from '../row/next.ts'
import { backFrom, detour, type Draft, draftsNow, dropDraft, resume, resumed, useDrafts, useResuming } from '../row/drafts.ts'
import { Unreachable, untilSaved, useUnsaved } from '../row/unsaved.ts'
import { assign, byKind, codeAt, codeFor, isSerialName, numberedOf, numberingOf, used as usedUp, type Numbered } from '../row/serial.ts'
import { NewViewDialog } from './NewViewDialog.tsx'
import { addAmount, seatsIn } from '../row/amount.ts'
import { toTsv } from '../../../shared/import/csv.ts'
import { CheckAgainst, HandTo, newFilter } from './Filters.tsx'
import { HandOver } from '../care/HandOver.tsx'
import { isOccupied, SOON, useFresh } from '../notify/fresh.ts'
import { go, linkTo, tableHref, viewLink, todoHref } from '../ui/place.ts'
import { PrintDialog, PrintSheet, unitOf, type PrintChoice } from './PrintSheet.tsx'
import { canPart, PartDialog } from '../table/PartDialog.tsx'
import { looksJoined } from '../table/parts.ts'
import { canReplace, ReplaceDialog } from '../row/ReplaceDialog.tsx'
import { RulesDialog } from '../table/RulesDialog.tsx'
import { SamplesBar } from '../learn/Templates.tsx'
import { RecordPanel, stockLeft } from '../row/RecordPanel.tsx'
import { useWhoSees } from '../access/WhoSees.tsx'
import { closable } from '../access/LimitDialog.tsx'
import { ReminderDialog } from '../notify/ReminderDialog.tsx'
import { periodOf, spreadsOf } from '../../../shared/table/spread.ts'
import { SplitDialog } from '../table/SplitDialog.tsx'
import { RelocateDialog } from '../table/RelocateDialog.tsx'
import { SpreadDialog, UnspreadDialog } from '../table/SpreadDialog.tsx'
import type { InviteStart } from '../database/DatabaseDialogs.tsx'
import { AskDialog, MyRowsDialog } from '../notify/AskDialog.tsx'
import { signsFor } from '../../../shared/row/sign.ts'
import { SignDialog, Signs } from '../row/Sign.tsx'
import { ArchivedNotice } from '../care/IdleTables.tsx'
import { CheckDialog, CheckedOn, isStale, QuietNote } from '../care/CheckDialog.tsx'
import { StageDialog, StateTag } from '../access/StageDialog.tsx'
import { GateDialog, GateNote, holdsNew, sentText } from '../access/Gate.tsx'
import { DeliveryDialog, nextText, planText } from '../notify/DeliveryDialog.tsx'
import { clockText, TeamsDialog } from '../notify/TeamsDialog.tsx'
import { FarMatch } from './FarMatch.tsx'
import { NarrowBar } from './NarrowBar.tsx'
import { StatusTabs, statusField } from './StatusTabs.tsx'
import { Toolbar, type Tool } from './Toolbar.tsx'
import { PastDialog } from '../row/PastDialog.tsx'
import { RecentDialog } from '../row/RecentDialog.tsx'
import { TrashDialog } from '../row/TrashDialog.tsx'
import { canTally } from '../row/Tally.tsx'
import { useTuck } from '../ui/tuck.ts'
import { dateText } from '../../../shared/row/look.ts'
import { showCards, useCards, usePhone, useSide } from '../ui/phone.ts'
import { Peers } from '../account/Peers.tsx'
import { NotesDialog } from '../table/NotesDialog.tsx'
import { GuideDialog, HandDraft, HandedNote } from '../care/Handoff.tsx'
import type { Handed } from '../../../shared/care/handoff.ts'
import { ReadersDialog } from '../care/Readers.tsx'
import { WatchDialog, WatchTable } from '../notify/Watches.tsx'
import { copyToClipboard, Dialog, MenuGroup, MenuItem, Popover, Notices, Said } from '../ui/ui.tsx'
import { AddOption, LinkedTables } from '../row/ValueInput.tsx'
import { landOn } from '../ui/focus.ts'

import { CODE_NAME } from '../../../shared/import/csv.ts'

const seatsOf = (table?: Table) => table && seatsIn(table)?.name

/** 匯出時加了單引號避免被當成公式的欄位。 */

const PAGE = 100
/** 已經打開給他看過的確認。 */
const greeted = new Set<string>()

const same = (a: ViewConfig, b: ViewConfig) =>
  a.match === b.match && a.by === b.by && a.group === b.group && a.subgroup === b.subgroup && !a.folded === !b.folded && ['chart', 'timeline', 'tiles', 'note', 'across', 'wide'].every((k) => JSON.stringify(a[k as 'chart']) === JSON.stringify(b[k as 'chart'])) && ['filters', 'sorts', 'hidden'].every((k) => {
    const key = k as 'filters' | 'sorts' | 'hidden'
    return JSON.stringify(a[key]) === JSON.stringify(b[key])
  })

const samePath = (a: GroupPath, b: GroupPath) => a.length === b.length && a.every((k, i) => k === b[i])

/** 訊息旁邊接著可以做的事。 */
type Next = { text: string; href: string } | { text: string; copy: string } | { text: string; run: () => Promise<void>; /** 還有內容沒放進去，等他決定，不會自己消失。 */ stay?: boolean; /** 剛加好的欄位整欄空著，接著就是要填，做成明顯的按鈕。 */ fill?: boolean; /** 哪幾格沒有貼上，原本要貼的是什麼。 */ cells?: ReadonlyMap<string, string> }

/** 自己看得到的範圍，用一句話說明。 */
const limitText = ({ limit, fields }: Table) => conditionText(limit!, fields)

type Modal = { type: 'make'; field?: Field } | { type: 'howMade' | 'review'; id: string } | { type: 'hand-draft' } | { type: 'sign' } | { type: 'guide' } | { type: 'fill'; field: Field; rows: Row[] } | { type: 'automate' } | { type: 'readers' } | { type: 'watch' } | { type: 'gate'; field?: Field } | { type: 'cross'; by: string; sub: string; groups: Group[]; title: string } | { type: 'lowest'; by: string; price: string; limits: Field[] } | { type: 'hand'; field: Field; name: string; since?: string } | { type: 'part'; field: Field } | { type: 'copy' | 'merge'; rows: Row[] } | { type: 'plan'; into?: boolean } | { type: 'series' } | { type: 'spread'; start?: SpreadSuggestion; field?: Field; /** 正要畫圖：整理好就接著畫。 */ draw?: boolean } | { type: 'unspread'; field: Field } | { type: 'field'; field: Field | null; name?: string; computing?: boolean; bringing?: string; remove?: boolean; tell?: boolean; connect?: { to: string; many?: boolean; typed?: boolean } } | { type: 'rules'; field?: Field; kind?: NewRule['kind'] } | { type: 'layout'; kind: ViewKind; by?: string; lane?: string; /** 畫成對照表：上面那一排是什麼、加總哪一欄。 */ cross?: { split: string; sum?: string }; /** 建好後放進正在看的報告。 */ into?: boolean; /** 有明細時，畫這張表自己的。 */ own?: boolean } | { type: 'look'; field: Field } | { type: 'notes'; field?: Field } | { type: 'marks'; field?: Field } | { type: 'next'; rows: Row[] } | { type: 'bulk'; rows: Row[]; field?: Field; /** 要新增來編號的那一欄。 */ name?: string; /** 直接登記成繳清了。 */ settle?: boolean } | { type: 'split'; field?: Field; start?: Split } | { type: 'fields' | 'renameTable' | 'deleteTable' | 'renameView' | 'deleteView' | 'import' | 'trash' | 'newForm' | 'editForm' | 'shareForm' } | { type: 'newView'; /** 不是存目前的畫面，而是存這樣的篩選。 */ name?: string; config?: ViewConfig } | { type: 'remind'; date?: string } | { type: 'teams' } | { type: 'delivery' } | { type: 'print' } | { type: 'replace'; field?: Field; dropped?: string[] } | { type: 'check' } | { type: 'askPeople'; /** 剛改好的內容要再看一眼的地方。 */ note?: { text: string; row: Row } } | { type: 'myRows' } | { type: 'stage' } | { type: 'relocate'; rows?: Row[] } | { type: 'recent' } | { type: 'past' }

/** 剛好同時改到的不蓋掉，但要說出來。 */
/** 哪一欄的合計、照哪個日期算哪段時間。 */
type Month = { by: string; total: string; during: string }
const leftOut = (skipped = 0) => (skipped ? `。其中 ${skipped} 筆剛被同事改過，沒有動` : '')


/** 表名。寫過說明的，按一下就看到這張表記了什麼；手機沒有滑鼠，不能只放在 title。 */
function TableName({ table, onEdit }: { table: Table; onEdit: (() => void) | null }) {
  const [open, setOpen] = useState(false), close = useCallback(() => setOpen(false), [])
  if (!table.note) return <h1 className="ellipsis">{table.name}</h1>
  return (
    <div className="anchor named">
      <h1><button type="button" aria-expanded={open} title={table.note} onClick={() => setOpen(!open)}><span className="ellipsis">{table.name}</span><span className="noted" aria-hidden>ⓘ</span></button></h1>
      {open && <Popover onClose={close} className="about-table"><p>{table.note}</p>{onEdit && <button type="button" className="link" onClick={() => { close(); onEdit() }}>修改說明</button>}</Popover>}
    </div>
  )
}

/** 改完一格就說存好了，過一下自己消失；不然只看得到格子變了，不知道有沒有存進去。 */
function SavedMark() {
  const [at, setAt] = useState(0)
  useEffect(() => { const saved = () => setAt(Date.now()); addEventListener(SAVED, saved); return () => removeEventListener(SAVED, saved) }, [])
  useEffect(() => { if (!at) return; const timer = setTimeout(() => setAt(0), 3000); return () => clearTimeout(timer) }, [at])
  // 位置一直留著，出現和消失時旁邊的按鈕才不會移動。
  return <span className="saved-mark" role="status">{at ? '✓ 已存好' : ''}</span>
}

export function TableView({ onMap, stale, staging = false, handed, onSaw, quiet, waiting, onReview, onMyAi, onFind, me, onInvite, canCreate, start, answer, db, manager, elsewhere, table, view, openId, openField, tables, reload, onPasteData }: { /** 可以把表搬過去的其他資料庫。 */ elsewhere: Database[]; /** 打開關係圖，先亮出這張表。 */ onMap: () => void; /** 放了一陣子的草稿，要我決定。 */ stale?: StaleDraft; /** 從提醒或信裡的連結進來，直接問要不要變成正式。 */ staging?: boolean; /** 剛交到我手上。 */ handed?: Handed; onSaw: () => void; /** 停下來沒人改，要問負責的我。 */ quiet?: Quiet; /** AI 想在這張表做、等我確認的。 */ waiting: KeyChange[]; onReview: (c: KeyChange) => void; onMyAi: () => void; /** 只有管理者能邀請。 */ onInvite: ((start?: InviteStart) => void) | null; /** 自己的 email。 */ me: string; canCreate: boolean; /** 一打開就套用的條件與搜尋，只影響自己的畫面。 */ start?: { condition?: Condition; search?: string }; /** AI 的回答附的連結：打開就是算進去的那幾筆。 */ answer?: string; /** 改到所有表格裡找；只有一張表時是 null。 */ onFind: ((text: string) => void) | null; db: string; /** 從連結打開的那一筆。 */ openId?: string; /** 要看那一筆的哪一欄。 */ openField?: string; /** 自己就是管理者時是 null。 */ manager: string | null; table: Table; view?: View; tables: Table[]; reload: () => Promise<void>; onPasteData: (text?: string, how?: 'here' | 'check') => void }) {
  const api = useApi(), origin = useOrigin()
  const phone = usePhone(), side = useSide()
  const head = useRef<HTMLElement>(null)
  const cards = useCards(), [added, setAdded] = useState<string[]>([])
  const saved = clean(view?.config ?? emptyConfig(), table)
  // 尚未儲存的篩選與排序只影響自己的畫面；按「更新」才會套用給所有人。
  const [aim] = useState(() => aimOf(db, table.name, view?.id))
  useEffect(clearAim, [])
  // 「符合任何一項」的檢視不能直接多加一個條件，放在 only 裡一定要符合。
  const joins = saved.match === 'all' || saved.filters.length <= 1
  const [draft, setDraft] = useState<ViewConfig | null>(() => start?.condition ? { ...emptyConfig(), ...start.condition } : aim?.within.length && joins ? { ...saved, match: 'all', filters: [...saved.filters, ...aim.within] } : null)
  const [aimedAt] = useState(() => (({ match, filters }) => JSON.stringify([match, filters]))(draft ? clean(draft, table) : saved))
  const [search, setSearch] = useState(start?.search ?? view?.config.search ?? '')
  const whoSees = useWhoSees()
  const [offset, setOffset] = useState(0)
  const [page, setPage] = useState<RowPage | null>(null)
  /** 按了一個建議以後，其他的還列著，不必先回到全部資料。 */
  const [lasting, setLasting] = useState(false)
  /** 手機上按了「選取」才出現勾選的格子。 */
  const [picking, setPicking] = useState(false)
  const [error, setError] = useState('')
  const [modal, setModal] = useState<Modal | null>(null)
  const [menu, setMenu] = useState(false)
  /** 表單改過幾次；改完重新開始填。 */
  const [formed, setFormed] = useState(0)
  const [panel, setPanel] = useState<{ row: Row | null; preset?: Record<string, CellValue>; labels?: Record<string, string | null>; showHistory?: boolean; /** 正在處理的那則回覆。 */ settle?: string; /** 打開時清單上的順序；改完重新排序或不符合篩選了，還是照這個順序看下一筆。 */ walk?: string[] } | null>(null)
  /** 剛才在單筆資料改成什麼。一筆一筆點檢時下一筆多半一樣，提最常見的那一種，不是剛好壞掉的那一筆。 */
  const [likes, setLikes] = useState<{ values: string; at: number }[]>([])
  const recent = likes.filter((l) => Date.now() - l.at < 10 * 60_000).map((l) => l.values)
  const times = (v: string) => recent.filter((x) => x === v).length
  const like = recent.length ? recent.reduceRight((best, v) => (times(v) > times(best) ? v : best)) : null
  /** 看著一筆時按「＋ 新增欄位」，加好以後回到那一筆，直接填。 */
  const reopen = useRef<Row | null>(null)
  const [notice, setNotice] = useState<{ text: string; undo: boolean | (() => Promise<unknown>); /** 接著可以去的地方。 */ next?: Next; other?: Extract<Next, { run: unknown }>; /** 剛新增的欄位能換到什麼。 */ gain?: Gain; /** 能打開紀錄，逐筆核對或改回其中幾筆。 */ review?: boolean; /** 剛復原，可以再改回去。 */ redo?: boolean; /** 可以接著一起改的。 */ also?: FollowUp } | null>(() => arrivalAt(db, table.name, view?.id))
  const [arrived] = useState(() => arrivalAt(db, table.name, view?.id)?.added)
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set())
  const [far, setFar] = useState<Row[]>([])
  /** 在格子上選到的好幾列，可以改成勾選。 */
  const [ranged, setRanged] = useState<string[]>([])
  const [confirming, setConfirming] = useState<{ rows: Row[]; found: Attached[] } | null>(null)
  // 在提醒裡處理完，要往後排的是那個提醒看的日期。
  const dueBy = view?.config.remind ? view.config.filters.find((f) => table.fields.find((x) => x.name === f.field)?.kind === 'date')?.field : undefined
  const next = doneText(table, dueBy)
  const history = useHistory(db, table.name)
  const [printing, setPrinting] = useState<{ page: RowPage; title: string; note: string; groupBy: Field[]; each: boolean; sign: boolean } | null>(null)
  /** 還沒換到那一頁的那一筆。 */
  const seeking = useRef(table.primaryKey ? openId : undefined)
  // 從同事給的連結進來，直接打開那一筆。
  useEffect(() => {
    if (openId === undefined || !table.primaryKey) return
    let current = true
    // 表格也換到那一筆所在的那一頁。
    if (now.current.page && !now.current.page.rows.some((r) => r.id === openId)) { seeking.current = openId; refresh() }
    api.query(table.name, { match: 'all', filters: [{ field: table.primaryKey, op: 'is', value: openId }], sorts: [], search: '', offset: 0, limit: 1 }).then(
      ({ rows: [row] }) => { if (!current) return; if (row) setPanel({ row }); else setError('連結裡的那一筆已經不在了，或是你沒有權限看。') },
      (e: Error) => { if (current) setError(e.message) })
    return () => { current = false }
  }, [api, table.name, openId])
  // 手機上畫面標籤排成一列，正在看的那個要看得到。
  useEffect(() => { document.querySelector('.views > [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [view?.id])
  const drafts = useDrafts(), resuming = useResuming()
  /** 還沒儲存、現在也沒有打開著的內容。 */
  // 從這一筆替別張表新增時，那一筆正在眼前填，不算填到一半。
  const unfinished = drafts.filter((d) => d.db === db && !(panel && d.table === table.name && d.row === (panel.row?.id ?? null)) && !(panel?.row && d.table !== table.name && d.row === null)).at(-1)
  useEffect(() => {
    const draft = resumed(db, table.name)
    if (!draft) return
    if (draft.row === null) return setPanel({ row: null })
    api.query(table.name, { match: 'all', filters: [{ field: table.primaryKey!, op: 'is', value: draft.row }], sorts: [], search: '', offset: 0, limit: 1 }).then(({ rows: [row] }) => {
      if (row) return setPanel({ row })
      dropDraft(db, table.name, draft.row)
      setError('那一筆已經不在了，或是你沒有權限看，填到一半的內容用不上了。')
    }, (e: Error) => setError(e.message))
  }, [api, db, table.name, resuming])
  const openRow = (row: Row, showHistory?: boolean) => setPanel({ row, showHistory, walk: page?.rows.flatMap((r) => r.id ?? []) })
  const following = panel?.row && panel.settle === undefined ? panel.walk?.[panel.walk.indexOf(panel.row.id!) + 1] : undefined
  const openNext = async () => {
    const { walk } = panel!
    // 剛被別人刪掉的就跳過。
    for (const id of walk!.slice(walk!.indexOf(following!))) {
      const { rows: [row] } = await api.query(table.name, { match: 'all', filters: [{ field: table.primaryKey!, op: 'is', value: id }], sorts: [], search: '', offset: 0, limit: 1 })
      if (row) return setPanel({ row, walk })
    }
    throw new Error('後面的資料剛被刪除，這是最後一筆了。')
  }
  /** 填到一半先來補這一筆的內容，存好關掉時就回到原本那一筆。 */
  const returning = useRef<Draft | null>(null)
  const closePanel = () => {
    const back = returning.current
    returning.current = null
    setPanel(null)
    if (back) { resume(back); return go(db, back.table) }
    if (openId !== undefined) go(db, table.name, view?.id)
  }
  const [version, setVersion] = useState(0)
  const [fresh, setFresh] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [tool, setTool] = useState<Tool | null>(null)
  // 正在改和規則衝突的那幾筆，改好要接著回去設定。
  const [fixing, setFixing] = useState<{ field?: Field; kind: NewRule['kind'] } | null>(null)
  const closeAdding = useCallback(() => setAdding(false), [])
  const layout = LAYOUTS[view?.kind ?? 'grid']
  const shared = canArrange(table), keeper = canKeep(table)
  /** 能不能更動正在看的這個畫面：大家的要有權限，自己存的都可以。 */
  const own = view?.mine || shared
  const editable = table.can.insert || table.can.update || table.can.delete
  const isForm = view?.kind === 'form'
  /** 有可以拿來對名單的欄位，也有地方寫結果。 */
  const checkable = table.fields.some((f) => canMatch(f) && canTally(table, f.name))
  const splittable = canCreate && table.can.alter && !!table.primaryKey
  const closeMenu = useCallback(() => setMenu(false), [])

  // 一次只問一件值得整理的事；改過結構之後再看還有沒有。
  const [advice, setAdvice] = useState<Advice[]>([])
  /** 剛按「先不要」的；按之前就送出的查詢晚一點才回來時，不能又問一次。 */
  const refused = useRef(new Set<string>()), refusal = (a: Advice) => JSON.stringify([table.name, ...adviceKey(a)])
  useEffect(() => {
    if (!table.can.alter || !table.primaryKey || view) return
    let current = true
    // 只是建議，找不到或出錯都不影響使用。
    api.advice(table.name).then((a) => { if (current) setAdvice(a) }, () => {})
    return () => { current = false }
  }, [api, table, view])
  /** 這張表攤開的欄位存在哪裡。 */
  const details = tables.filter((t) => table.fields.some((f) => f.cell?.table === t.name))
  /** 這張表存的是哪張表攤開的欄位。 */
  const source = tables.find((t) => t.fields.some((f) => f.cell?.table === table.name))
  const question = advice.find((a) => !refused.current.has(refusal(a)) && !wasDeclined(db, table.name, a))

  const config = draft ? clean(draft, table) : saved
  const dirty = draft !== null && !same(config, saved)
  // 欄寬、順序與合計調整後直接存起來；不能修改資料的人只改變自己的畫面。
  const [arranged, setArranged] = useState<Arrangement | null>(null)
  const { widths, order, totals: kept } = arranged ?? view?.config ?? table.layout
  /** 還是報告上那個數字的那幾筆；改了條件就不是了。 */
  const aiming = aim && !search.trim() && JSON.stringify([config.match, config.filters]) === aimedAt ? aim : null
  // 只在自己畫面上多一個合計，不會跟著存給大家。
  const totals = aiming?.total ? { ...kept, [aiming.total.field]: aiming.total.op } : kept
  const arrangement: Arrangement = { ...(widths && { widths }), ...(order && { order }), ...(totals && { totals }) }
  const arrange = (patch: Arrangement) => {
    const { totals: mine, ...others } = { ...arrangement, ...patch }, extra = aiming?.total
    const own_ = extra && mine?.[extra.field] === extra.op && kept?.[extra.field] !== extra.op ? (({ [extra.field]: _, ...rest }) => ({ ...rest, ...(kept?.[extra.field] && { [extra.field]: kept[extra.field]! }) }))(mine) : mine
    const next: Arrangement = { ...others, ...(own_ && { totals: own_ }) }
    setArranged(next)
    if (!own) return
    const save = view ? api.updateView(view.id, { config: { ...saved, ...next } }) : api.saveLayout(table.name, next)
    // 存好後改用重新讀到的設定；這段時間又調整過的話，保留比較新的。
    save.then(reload).then(() => setArranged((now) => (now === next ? null : now)), (e: Error) => setError(`沒有儲存排版：${e.message}`))
  }
  /** 分組時多半是要看每組多少錢，不只是幾筆；已經挑過合計的就照原本的。 */
  const sumUp = () => {
    const money = totalIn(table.fields.filter(canChartTotal))
    if (money && !Object.keys(arrangement.totals ?? {}).length) arrange({ totals: { [money.name]: 'sum' } })
  }
  /** 報告的內容調整後直接存，和欄寬一樣。連續調整時依順序存，後面的包含前面的，才不會互相蓋掉。 */
  const storing = useRef({ from: view?.config, now: saved, count: 0, last: Promise.resolve(true) })
  // now 是最新的內容，不能從畫面上的 saved 拿：等待存檔或建立圖表時，那一份可能已經過時。
  if (!storing.current.count && storing.current.from !== view?.config) Object.assign(storing.current, { from: view?.config, now: saved })
  const saveTiles = (change: Partial<ViewConfig> | ((now: ViewConfig) => Partial<ViewConfig>)) => {
    const s = storing.current
    const next = { ...s.now, ...(typeof change === 'function' ? change(s.now) : change) }
    s.now = next
    s.count++
    setDraft(next)
    s.last = s.last.then(() => api.updateView(view!.id, { config: next })).then(() => (s.count === 1 ? reload() : undefined))
      .then(() => { if (s.count === 1) setDraft(null); return true }, (e: Error) => { setError(`沒有存好：${e.message}`); return false }).finally(() => { s.count-- })
    return s.last
  }
  /** 調整報告時說清楚大家都會看到，並能退回。 */
  const editPage = (patch: Partial<ViewConfig>) => {
    const before = config.tiles
    void saveTiles(patch).then((ok) => { if (ok && patch.tiles) say('已經改好，大家看到的都是這樣', () => saveTiles({ tiles: before })) })
  }
  const refresh = () => setVersion((v) => v + 1)
  /** 範例還在時，先不建議怎麼整理編造的內容。 */
  const [sampling, setSampling] = useState(!!table.sampled && table.can.delete)
  // 在別張表剛按下儲存就換過來時，先查到的筆數可能還沒算進那一筆。
  useEffect(() => {
    if (!saving.size) return
    let live = true
    void Promise.allSettled([...saving]).then(() => { if (live) refresh() })
    return () => { live = false }
  }, [])
  const { match, filters, sorts, group, subgroup, folded } = config
  /** 只看「可借」時新增的，先填好「可借」；不然加完會從眼前消失。 */
  const chosenNow = Object.fromEntries(match === 'all' ? filters.filter((f) => f.op === 'is' && f.value && !f.than && table.fields.some((x) => x.name === f.field && x.kind === 'select' && !x.readonly && x.options?.includes(f.value!))).map((f) => [f.field, f.value!]) : [])
  // 個別收合或展開的組只影響自己的畫面；換了分組方式就重新開始。
  const grouping = JSON.stringify([table.name, group, subgroup, folded])
  const [toggles, setToggles] = useState<{ grouping: string; paths: GroupPath[] }>({ grouping, paths: [] })
  const toggled = toggles.grouping === grouping ? toggles.paths : []
  const toggleGroup = (path: GroupPath) => {
    const rest = toggled.filter((p) => !samePath(p, path))
    setToggles({ grouping, paths: rest.length < toggled.length ? rest : [...toggled, path] })
  }
  /** 只看剛複製出來的那幾筆；條件一改就回到平常的樣子。 */
  const [only, setOnly] = useState<{ count: number; within: Filter[] } | null>(() => (aim?.within.length && !joins ? { count: 0, within: aim.within } : null))
  /** 從 AI 附的連結進來時：答案是什麼，以及照它篩選好的樣子。 */
  const [answered, setAnswered] = useState<{ shown: AnswerShown; config: ViewConfig; only: { count: number; within: Filter[] } | null } | null>(null)
  const [unanswered, setUnanswered] = useState(answer === undefined ? '' : '正在找這個答案用到的那幾筆…')
  useEffect(() => {
    if (answer === undefined) return
    let live = true
    api.answer(table.name, answer).then((shown) => {
      if (!live) return
      const { match, filters, sorts, group, ids } = shown, config = { ...emptyConfig(), match, filters, sorts, ...(group !== undefined && { group, folded: true }) }
      // 一筆都沒有時也要指定，不然會變成整張表。
      const only = ids ? { count: ids.length, within: [{ field: table.primaryKey!, op: 'oneOf' as const, value: ids.join('、') || '-1' }] } : null
      setAnswered({ shown, config, only }); setUnanswered('')
      setDraft(config); setSearch(shown.search); setOnly(only); setOffset(0)
    }, (e: Error) => { if (live) setUnanswered(e.message) })
    return () => { live = false }
  }, [api, table.name, answer])
  const within = only?.within
  // 手機上看進出紀錄，多半是要找剛登記的那幾筆。
  const newest = !!cards && !sorts.length && !group && !!table.primaryKey && table.fields.some((f) => isInOut(table, f, tables))
  const queryKey = JSON.stringify({ match, filters, within, sorts: newest ? [{ field: table.primaryKey!, desc: true }] : sorts, group, subgroup, folded, ...(toggled.length && { toggled }), totals, search, offset })
  // 換了搜尋或篩選就重新選，才不會改到已經看不見的資料。
  const looking = JSON.stringify({ match, filters, search, within })
  // 換成只列出剛改的那幾筆時，勾選要留著，才能接著改別的或下載。
  const holding = useRef(false)
  useEffect(() => { if (holding.current) { holding.current = false; return } setChecked(new Set()); setFar([]) }, [looking])

  /** 每個月輪一次的工作（例如點檢），這個月還有幾筆沒做。有兩個月以前的，就不是每個月做的，不說。 */
  const [routine, setRoutine] = useState<{ field: string; left: number } | null>(null)
  const checking = !layout && !isForm && !view ? table.fields.find((f) => f.kind === 'date' && !f.readonly && routineOf(f.name))?.name : undefined
  useEffect(() => {
    if (!checking) return setRoutine(null)
    let live = true
    const count = async (...filters: Filter[]) => (await api.query(table.name, { match: 'all', filters: filters.map((f) => ({ ...f, field: checking })), sorts: [], search: '', offset: 0, limit: 1 })).total
    const old = periodRange('上個月', clock().today)!.from
    Promise.all([count({ field: checking, op: 'notDuring', value: '這個月' }), count({ field: checking, op: 'lt', value: old }), count({ field: checking, op: 'notEmpty' })])
      .then(([left, stale, filled]) => { if (live) setRoutine(!stale && filled > 1 ? { field: checking, left } : null) }, () => {})
    return () => { live = false }
  }, [api, table.name, checking, version])

  /** 接著編的號碼：新增時先填好，漏掉的可以一次補上。只看得到部分資料的人不知道編到幾號，就不猜。 */
  const [serial, setSerial] = useState<Numbered & { blanks: Row[] } | null>(null)
  const coded = !layout && !isForm && table.can.insert && table.primaryKey && !table.limit ? table.fields.find((f) => f.kind === 'text' && !f.readonly && !f.primaryKey && isSerialName(f.name))?.name : undefined
  const readSerial = useCallback(async () => {
    if (!coded) return null
    const ask = (filters: Filter[], desc: boolean, limit: number) => api.query(table.name, { match: 'all', filters, sorts: [{ field: table.primaryKey!, desc }], search: '', offset: 0, limit })
    const [used, empty] = await Promise.all([ask([{ field: coded, op: 'notEmpty' }], true, 200), ask([{ field: coded, op: 'empty' }], false, 500)])
    const found = numberedOf(used.rows, coded, table.fields, clock().today)
    // 比較早的資料用過這個號碼，就是看錯規律了。
    if (!found || (await ask([{ field: coded, op: 'oneOf', value: Object.values(found.codes).map((c) => codeAt(c)).join('、') }], true, 1)).total > 0) return null
    return { ...found, blanks: empty.rows.filter((r) => codeFor(found, r.values) && Object.entries(r.values).some(([n, v]) => n !== table.primaryKey && v !== null && v !== false && v !== '')) }
  }, [api, table.name, table.primaryKey, coded])
  useEffect(() => {
    let live = true
    readSerial().catch(() => null).then((found) => { if (live) setSerial(found) })
    return () => { live = false }
  }, [readSerial, version])

  const unsaved = useUnsaved()
  /** 存的時候，同事剛把同一格改成別的內容。 */
  const [clash, setClash] = useState<{ row: Row; field: Field; mine: CellValue; label?: string | null; by: string } | null>(null)
  /** 等在後面的修改要和剛存好的比，不是和畫面上的比；saved 是這一輪存好的內容。 */
  const queue = useRef({ saved: new Map<string, Row>(), last: Promise.resolve(), waiting: 0, /** 改過幾次；讀的時候變了，讀到的就可能是改之前的。 */ turn: 0, ids: new Map<string, string>(), keys: new Map<string, string>() }).current

  // 改了一格只重算合計，不重新排列，資料才不會在編輯時跳走。
  // 一筆一筆累加的，改一筆後面都會變，所以算出來的欄位也換成新的。
  const live = table.fields.some((f) => f.formula && isShared(f.formula)) ? table.fields.filter((f) => f.live).map((f) => f.name) : []
  const recount = () => {
    if (group === undefined && !Object.keys(totals ?? {}).length && !live.length) return
    api.query(table.name, { ...JSON.parse(queryKey), limit: PAGE }).then((p) => setPage((now) => now && {
      ...now, totals: p.totals, groups: now.groups.map((g) => p.groups.find((x) => samePath(x.path, g.path)) ?? { ...g, count: 0, totals: {} }),
      ...(live.length > 0 && { rows: now.rows.map((r) => { const f = r.id && p.rows.find((x) => x.id === r.id); return f ? { ...r, values: { ...r.values, ...Object.fromEntries(live.map((n) => [n, f.values[n] ?? null])) } } : r }) }),
    }), () => {})
  }

  useEffect(() => clearArrival(db, table.name, view?.id), [db, table.name])
  /** 下載過了；之後才加的欄位，那份檔案裡沒有。 */
  const taken = useRef(false)
  /** 上次用什麼條件讀的；連續打字搜尋時才要等一下，其他的馬上讀。 */
  const read = useRef(queryKey)
  const loadFailed = useRef(false)
  /** 畫面上的是用哪些條件查的。 */
  const shown = useRef('')
  useEffect(() => {
    if (layout || isForm) return
    const abort = new AbortController()
    let retry = 0
    const timer = setTimeout(() => {
      const at = seeking.current, { turn } = queue
      api.query(table.name, { ...JSON.parse(queryKey), limit: PAGE, ...(at !== undefined && { at }) }, abort.signal).then(
        (p) => {
          // 等的時候自己又改了，存好再讀一次。
          if (queue.turn !== turn) return void queue.last.then(() => { if (!abort.signal.aborted) refresh() })
          if (at !== undefined && seeking.current === at) { seeking.current = undefined; if (!group) setOffset(p.first) }
          // 只清掉讀取失敗的訊息；「沒有儲存」的原因要留著給人看。
          if (loadFailed.current) setError('')
          loadFailed.current = false
          // 最後一頁的資料刪光了就往前一頁。
          if (!p.rows.length && !p.groups.length && offset > 0) setOffset(Math.max(0, Math.floor((p.items - 1) / PAGE) * PAGE))
          else {
            const same = shown.current === queryKey
            shown.current = queryKey
            const keyed = p.rows.map((r) => (queue.keys.has(r.id!) ? { ...r, key: queue.keys.get(r.id!) } : r))
            // 正在格子裡打字時只換內容，不重新排列，打到一半的那一筆才不會跑掉。
            if (!same || !document.activeElement?.closest('.grid .editor') || keyed.map((r) => r.id).join() === now.current.page?.rows.map((r) => r.id).join()) return setPage({ ...p, rows: keyed })
            const fresh = new Map(keyed.map((r) => [r.id, r]))
            setPage((q) => q && { ...q, totals: p.totals, rows: q.rows.map((r) => (r.id && fresh.has(r.id) ? { ...fresh.get(r.id)!, group: r.group } : r)) })
            setNews(true)
          }
        },
        (e: Error) => {
          if (abort.signal.aborted) return
          loadFailed.current = true
          setError(e.message)
          // 換版本重新啟動時只有幾秒連不上，好了就自己讀，不必請人按。
          if (e instanceof Unreachable) retry = window.setTimeout(refresh, 3000)
        })
    }, read.current === queryKey ? 0 : 200)
    read.current = queryKey
    return () => { clearTimeout(timer); clearTimeout(retry); abort.abort() }
    // table 物件在每次重新載入結構後都會更新，藉此重新取得資料。
  }, [api, table, layout, isForm, queryKey, version])

  /** 同事改了內容，但正在操作，等他自己按才重新排列。 */
  const [news, setNews] = useState(false)
  useEffect(() => setNews(false), [queryKey, version, table])
  const busy = () => !!(panel || modal || confirming || adding || printing) || isOccupied(), occupied = () => busy() || checked.size > 0
  // 等待伺服器時畫面可能又變了，要看最新的。
  const now = useRef({ page, queryKey, occupied })
  now.current = { page, queryKey, occupied }
  const catchUp = async () => {
    // 自己的修改還沒存完時，讀到的可能是舊的。
    do await queue.last; while (queue.waiting)
    const { turn } = queue
    const p = await api.query(table.name, { ...JSON.parse(queryKey), limit: PAGE })
    // 自己剛新增的那一筆要先畫到畫面上，才不會被當成別人加的。
    await new Promise((r) => setTimeout(r, 60))
    // 等的時候自己改過而且已經存好，讀到的也是舊的，不能蓋上去。
    if (queue.waiting || queue.turn !== turn) return catchUp()
    const { page: seen, queryKey: asked } = now.current
    if (!seen || asked !== queryKey) return
    if (!table.primaryKey) return now.current.occupied() ? setNews(JSON.stringify(p) !== JSON.stringify(seen)) : setPage(p)
    const rows = new Map(p.rows.map((r) => [r.id, r]))
    setPanel((open) => (open?.row && rows.has(open.row.id) ? { ...open, row: rows.get(open.row.id)! } : open))
    const stays = p.rows.length === seen.rows.length && p.rows.every((r, i) => r.id === seen.rows[i]!.id && JSON.stringify(r.group) === JSON.stringify(seen.rows[i]!.group))
      && JSON.stringify(p.groups.map((g) => g.path)) === JSON.stringify(seen.groups.map((g) => g.path))
    const keyed = (r: Row) => (queue.keys.has(r.id!) ? { ...r, key: queue.keys.get(r.id!) } : r)
    if (stays || !now.current.occupied()) return setPage({ ...p, rows: p.rows.map(keyed) })
    // 位置先不動，只換內容。
    setPage((q) => q && { ...q, totals: p.totals, rows: q.rows.map((r) => (rows.has(r.id) ? { ...keyed(rows.get(r.id)!), group: r.group } : r)) })
    const known = new Set(seen.rows.map((r) => r.id))
    setNews(p.total !== seen.total || p.rows.some((r) => !known.has(r.id)))
  }
  // 視窗關掉、選取也取消以後就自己換上，不用再按一次。
  const reshaped = useRef(false)
  useEffect(() => {
    if (!news || (reshaped.current ? busy() : occupied())) return
    reshaped.current = false
    setNews(false); void reload(); refresh()
  }, [news, panel, modal, confirming, adding, printing, checked.size])
  useFresh([table.name, ...(layout?.page ? (config.tiles ?? []).map((t) => t.table) : []), ...(config.across?.columns ?? []).flatMap((c) => c.path.map((p) => p.table))], (what) => {
    if (isForm) return what === 'shape' && !occupied() ? void reload() : undefined
    // 勾選著的重新載入後還在，加了欄位就直接換上。
    if (what === 'shape' && busy()) reshaped.current = true
    if (what === 'shape' || layout) return (what === 'shape' ? busy() : occupied()) ? setNews(true) : void (what === 'shape' ? reload() : refresh())
    // 沒讀到就等下一次有人改，不打擾正在做的事。
    return catchUp().catch(() => {})
  }, { version, table }, { table: table.name, every: layout?.page ? 5000 : SOON })

  // 沒讀到的內容，連上後再讀一次。
  useEffect(() => {
    const again = () => { if (loadFailed.current) refresh() }
    addEventListener('online', again)
    return () => removeEventListener('online', again)
  })

  const fail = (e: Error) => { setError(e.message); refresh() }
  const made = useMade(table, page?.rows ?? [], version)
  const makeable = table.can.alter && table.can.update && !!table.primaryKey && !only && table.fields.some(canProject)
  // 要等同意的修改：每個動作原本說「改好了」的訊息，換成「已送出」；分成好幾批送的加在一起。
  const sent = useRef<(ProposedDetail & { fresh: boolean }) | null>(null)
  const saySent = ({ count, some }: ProposedDetail) => { setError(''); setNotice({ text: sentText(count, some, table.gate), undo: some, next: { text: '看送出的', href: todoHref(db) } }) }
  useEffect(() => {
    const heard = (e: Event) => {
      const { count, some } = (e as CustomEvent<ProposedDetail>).detail, was = sent.current?.fresh ? sent.current : null
      const now: ProposedDetail & { fresh: boolean } = { count: count + (was?.count ?? 0), some: some || !!was?.some, fresh: true }
      sent.current = now
      setTimeout(() => { now.fresh = false }, 800)
      setTimeout(() => { if (sent.current === now) sent.current = null }, 3000)
      saySent(now)
    }
    addEventListener(PROPOSED, heard)
    return () => removeEventListener(PROPOSED, heard)
  })
  const say = (text: string, undo: boolean | (() => Promise<unknown>) = true, next?: Next, other?: Extract<Next, { run: unknown }>) => {
    if (sent.current) return saySent(sent.current)
    setError(''); setNotice({ text, undo, next, other })
  }
  /** 複製貼給 AI 的那句話；我的 AI 還看不到這張表時，說要先開放。 */
  const askAi = (made: { fields: string[] }) => {
    if (!copyToClipboard(askText(table.name, made))) return
    aiSees(db, table.name).catch(() => true).then((sees) => (sees ? say('已複製。貼到你平常用的 AI，結果會回到這張表上', false)
      : say('已複製，但你的 AI 還看不到這張表', false, { text: '先開放給我的 AI', run: async () => onMyAi(), stay: true })))
  }
  // AI 改好時，開著的表跟著更新，並說出改了什麼。
  useAiChanged((all) => {
    const here = all.filter((c) => c.table === table.name)
    const [c] = here
    if (!c) return
    if (!queue.waiting) refresh()
    say(here.length === 1 ? `「${c.key}」剛${c.action === 'insert' ? '新增' : '修改'}了 ${c.rows} 筆` : `「${c.key}」剛新增或修改了 ${here.reduce((n, x) => n + x.rows, 0)} 筆`,
      here.length === 1 && c.undoable ? async () => { const { skipped } = await account.undoAiChange(db, c.id); refresh(); say(`已復原「${c.key}」剛才的${c.action === 'insert' ? '新增' : '修改'}${skipped ? `，其中 ${skipped} 筆後來又改過，所以沒有動` : ''}`, false) } : false,
      here.some((x) => x.action === 'update') ? { text: '看改了什麼', run: async () => setModal({ type: 'recent' }) } : undefined)
  })
  /** 改成用挑的之後，對方那張表就能算出各被提到幾次。 */
  const countIn = (to: string, link: string, money = false): Extract<Next, { run: unknown }> | undefined => {
    const target = tables.find((t) => t.name === to)
    if (!target?.can.alter || target.fields.some((f) => f.rollup?.table === table.name && f.rollup.link === link)) return
    const usual = usualRollup(target, table, link, money)
    let { name } = usual
    while (target.fields.some((f) => f.name === name)) name += ' 2'
    return { text: money ? `顯示合計${usual.rollup.total!.field}` : usual.rollup.total ? `在「${to}」顯示各剩多少` : `在「${to}」顯示各有幾筆`, run: async () => {
      await api.saveRollup(to, name, usual.rollup)
      await reload()
      say(`「${to}」多了「${name}」，之後會自動更新`, false, { text: `打開「${to}」`, href: tableHref(db, to) })
    } }
  }
  const around = useContext(LinkedTables)
  const linked = useMemo(() => ({ ...around, onAdded: (to: string, name: string, id: string, full: boolean | 'here') => setNotice({ text: `已把「${name}」加到「${to}」${full ? '' : '，其他內容可以之後再填'}`, undo: false, ...(full !== 'here' && { next: full ? { text: '打開看看', href: linkTo(db, to, id) } : { text: '現在就填', run: async () => { detour(to, id); location.href = linkTo(db, to, id) } } }) }),
    ...(table.can.alter && { onWantMore: (name: string) => setModal({ type: 'field', field: table.fields.find((f) => f.name === name)!, connect: { to: '', many: true } }) }) }), [around, db, table])

  // 畫面先更新，再依序存檔。剛新增的資料要等拿到編號，才能存後面填的欄位。
  const enqueue = (key: string, regroup: boolean, save: (id: string) => Promise<Row>) => {
    queue.waiting++; queue.turn++
    queue.last = queue.last.then(async () => {
      try {
        const row = await save(queue.ids.get(key) ?? key)
        queue.waiting--
        if (queue.waiting) queue.saved.set(key, row); else queue.saved.clear()
        // 後面還有沒存完的修改時，畫面上的比伺服器回傳的新。
        setPage((p) => p && { ...p, rows: p.rows.map((r) => ((r.key ?? r.id) !== key ? r : queue.waiting ? { ...r, id: row.id } : { ...row, key: r.key, group: r.group })) })
        if (!queue.waiting) (regroup ? refresh : recount)()
      } catch (e) {
        queue.waiting--
        if (!queue.waiting) queue.saved.clear()
        setError(`沒有儲存：${(e as Error).message}`)
        if (!queue.waiting) refresh()
      }
    })
  }

  // ---- 用說的改：這一頁列出來的都能說，開著的那一筆就是「這一筆」 ----
  const [saying, setSaying] = useState(false)
  const canSay = canListen() && !layout && !isForm && table.can.update && !!table.primaryKey && !!page && page.rows.some((r) => r.id)
  const applySaid = async (list: SayChange[], spoken: boolean): Promise<string> => {
    const shown = [...page?.rows ?? [], ...(panel?.row ? [panel.row] : [])], rowOf = (id: string) => shown.find((r) => r.id === id)!
    const update = list.flatMap((c) => {
      const row = rowOf(c.id), values = Object.fromEntries(Object.entries(storedOf(table.fields, c.values)).filter(([n, v]) => String(row.values[n] ?? '') !== String(v ?? '')))
      return Object.keys(values).length ? [{ id: c.id, values, expect: Object.fromEntries(Object.keys(values).map((n) => [n, row.values[n] ?? null])) }] : []
    })
    if (!update.length) return '本來就是這樣，沒有改。'
    const done = list.map((c) => { const row = rowOf(c.id); return `「${rowTitle(table, row)}」${Object.entries(c.values ?? {}).map(([n, v]) => { const was = display(table.fields.find((f) => f.name === n)!, row); return `${n}${was ? `從「${was}」` : ''}改成「${saidText(v)}」` }).join('，')}` }).join('；')
    try {
      const { skipped, rows } = await history.apply({ update, spoken })
      if (skipped === update.length) { overtaken(); return '還沒改，剛被同事改過。' }
      setPanel((p) => { const row = p?.row && rows.find((r) => r.id === p.row!.id); return row ? { ...p, row } : p })
      settle(rows, [...new Set(update.flatMap((u) => Object.keys(u.values)))])
      say(done + leftOut(skipped)); flash(update)
      return ''
    } catch (e) { return `沒有儲存：${(e as Error).message}` }
  }

  /** 貼上、清除與復原後和打字一樣，留在原位只換內容；多了、少了或換了分組時才重新排列。names 是改了哪些欄位。 */
  const settle = (rows: Row[], names: string[], moved = false) => {
    const changed = new Map(rows.map((r) => [r.id, r])), here = now.current.page?.rows ?? []
    if (moved || names.some((n) => n === group || n === subgroup) || !rows.every((r) => here.some((x) => x.id === r.id))) return refresh()
    // 接著打的還沒存好時，只換這次改的欄位，不蓋掉剛打的。
    const pick = <T,>(old: Record<string, T>, next: Record<string, T>) => (queue.waiting ? { ...old, ...Object.fromEntries(names.filter((n) => n in next).map((n) => [n, next[n]!])) } : next)
    setPage((p) => p && { ...p, rows: p.rows.map((r) => { const x = r.id && changed.get(r.id); return x ? { ...r, values: pick(r.values, x.values), labels: pick(r.labels, x.labels) } : r }) })
    queue.turn++
    recount()
  }

  /** 改了代表這一筆的名稱時，說出別張表有幾筆跟著變，免得還要自己去看。 */
  const renamed = (field: string, row: Row, done: string) => {
    if (field !== table.labelField || !tables.some((t) => t.fields.some((f) => f.linkTable === table.name && !f.lookup))) return
    api.backlinks(table.name, row.id!).then((all) => {
      const used = all.filter((b) => b.total > 0).map((b) => `${b.total.toLocaleString()} 筆「${b.table}」`)
      if (used.length) say(`${done}${used.join('、')}也跟著顯示新的名稱「${rowTitle(table, row)}」`)
    }, () => {})
  }

  /** 分機、座位這類每個人都不同的代號，改完剛好和別筆一樣時說一聲；本來就會重複的不說。 */
  const findTwin = async (row: Row, names: string[]) => {
    for (const f of table.fields) {
      const value = row.values[f.name]
      if (!names.includes(f.name) || f.primaryKey || !['text', 'number'].includes(f.kind) || !CODE_NAME.test(f.name) || value === null || value === undefined || value === '') continue
      const { total, groups } = await api.chart(table.name, { match: 'all', filters: [{ field: f.name, op: 'notEmpty' }] }, '', f.name, {})
      if (total < 5 || total - groups !== 1) continue
      const { rows } = await api.query(table.name, { match: 'all', filters: [{ field: f.name, op: 'is', value: String(value) }], sorts: [], search: '', offset: 0, limit: 2 })
      const other = rows.find((r) => r.id !== row.id)
      if (other && rows.length === 2) return { other, text: `「${rowTitle(table, other)}」的「${f.name}」也是「${display(f, other)}」` }
    }
    return null
  }
  const warnTwin = async (row: Row, names: string[]) => {
    const twin = await findTwin(row, names)
    if (twin) setNotice({ text: `存好了，不過${twin.text}`, undo: true, next: { text: '看那一筆', run: async () => setPanel({ row: twin.other }) } })
  }

  const saveCell = (row: Row | undefined, field: Field, value: CellValue, label?: string | null) => {
    setError('')
    setClash(null)
    // 照試算表的習慣在格子裡打算式：帶去能算的地方，不要只說看不懂。
    if (typeof value === 'string' && table.can.alter && (['number', 'date', 'datetime'].includes(field.kind) ? /^\s*[=＝]/ : /^\s*[=＝]\s*[A-Za-z]{1,9}[\d(]/).test(value))
      return say('算式不用打在格子裡。新增一個自動計算的欄位，每一筆都會自己算好', false, { text: '新增自動計算', run: async () => setModal({ type: 'field', field: null, computing: true }) })
    if (!row) {
      const values: Record<string, CellValue> = { [field.name]: value }
      const next = codeFor(serial, values), numbered = serial && next && serial.field !== field.name ? { field: serial.field, code: next, given: codeAt(next) } : null
      if (serial && numbered) {
        values[serial.field] = numbered.given
        setSerial({ ...serial, ...usedUp(serial, values) })
      }
      const key = `new-${Math.random()}`
      setPage((p) => p && { ...p, rows: [...p.rows, { id: null, key, values, labels: { [field.name]: label ?? null } }], total: p.total + 1, items: p.items + 1 })
      return enqueue(key, false, async () => {
        const created = await untilSaved(() => api.insert(table.name, values, numbered ? numberingOf(numbered.field, numbered.code) : undefined), async () => {
          // 送出後才斷線的話可能已經存好了，再送一次會變成兩筆。
          const { rows: [last] } = await api.query(table.name, { match: 'all', filters: [], sorts: [{ field: table.primaryKey!, desc: true }], search: '', offset: 0, limit: 1 })
          return last && Object.entries(values).every(([n, v]) => n === numbered?.field || String(last.values[n] ?? '') === String(v ?? '')) ? last : null
        })
        queue.ids.set(key, created.id!)
        queue.keys.set(created.id!, key)
        history.record({ remove: [created.id!] })
        const code = numbered && String(created.values[numbered.field] ?? '')
        if (numbered && code !== numbered.given) {
          say(`${numbered.given} 剛被同事用掉了，這一筆是 ${code}`)
          readSerial().then(setSerial, () => {})
        }
        return created
      })
    }
    const values = { [field.name]: value }
    const key = row.key ?? row.id!
    setPage((p) => p && { ...p, rows: p.rows.map((r) => ((r.key ?? r.id) !== key ? r
      : { ...r, values: { ...r.values, ...values }, labels: { ...r.labels, [field.name]: label ?? null } })) })
    enqueue(key, field.name === group || field.name === subgroup, async (id) => {
      const was = (queue.saved.get(key) ?? row).values[field.name] ?? null
      const { rows, skipped } = await untilSaved(() => history.apply({ update: [{ id, values, expect: { [field.name]: was } }] }))
      if (skipped) {
        const [now, past] = await Promise.all([
          api.query(table.name, { match: 'all', filters: [{ field: table.primaryKey!, op: 'is', value: id }], sorts: [], search: '', offset: 0, limit: 1 }), api.rowHistory(table.name, id).catch(() => [])])
        const latest = now.rows[0]
        if (!latest) throw new Error('這筆資料剛被刪除。')
        // 斷線重送，或兩個人剛好改成一樣的內容。
        if (String(latest.values[field.name] ?? '') !== String(value ?? '')) setClash({ row: latest, field, mine: value, label, by: past.find((h) => h.changes.some((c) => c.field === field.name))?.by ?? '' })
        return latest
      }
      // 主鍵本身被修改時，舊的 id 已經不能用了。
      if (rows[0]!.id !== id) queue.ids.set(key, rows[0]!.id!)
      if (field.kind === 'select' && DONE.test(String(value ?? '')) && queue.waiting < 2) endedOn(rows[0]!, String(value))
      if (field.kind === 'text' && value !== was && /^https?:\/\/\S+$/i.test(String(value ?? '').trim()) && queue.waiting < 2) say('網址放好了', true, { text: '只顯示名稱', run: async () => openRow(rows[0]!) })
      if (row.values[field.name] && value) renamed(field.name, rows[0]!, '')
      // 只是提醒，查不到也不影響存檔。
      warnTwin(rows[0]!, [field.name]).catch(() => {})
      return rows[0]!
    })
  }

  /** 改成已結案時，結案日期多半就是今天，問一句，不用再找那一格。 */
  const endedOn = (row: Row, state: string) => {
    const day = table.fields.find((f) => f.kind === 'date' && !f.readonly && /^(實際)?(結案|完成|完工|結束|歸還|處理|修好|付款|關閉)(完成)?(日期?|時間)$/.test(f.name))
    if (!day || row.values[day.name] || !row.id) return
    say(`已改成「${state}」`, true, { text: `「${day.name}」填今天`, run: async () => {
      const { skipped } = await history.apply({ update: [{ id: row.id!, values: { [day.name]: dayKey(new Date()) }, expect: { [day.name]: null } }] })
      say(`「${day.name}」填了今天${leftOut(skipped)}`); refresh()
    } })
  }

  const clear = (rows: Row[], fields: Field[]) => {
    const filled = rows.flatMap((r) => {
      const names = fields.filter((f) => ![null, undefined, '', false].includes(r.values[f.name] as null))
      return names.length && r.id ? [{ id: r.id, values: Object.fromEntries(names.map((f) => [f.name, f.kind === 'checkbox' ? false : null])) }] : []
    })
    const cells = filled.reduce((n, u) => n + Object.keys(u.values).length, 0)
    if (cells) history.apply({ update: filled }).then(({ rows: changed }) => { say(cells === 1 ? `已清除「${Object.keys(filled[0]!.values)[0]}」的內容` : `已清除 ${cells} 格`); settle(changed, [...new Set(filled.flatMap((u) => Object.keys(u.values)))]) }, fail)
  }

  /** 剛才沒貼上的名稱加進名單，再填回原本的格子；還沒新增的那幾列這時才新增。 */
  const addPasted = async (names: NewNames[], columns: { f: Field; i: number }[], cells: string[][], { ids, rows: now }: PasteResult) => {
    const linked = columns.filter(({ f }) => names.some((n) => n.field === f.name))
    const order = cells.map((x, k) => ({ id: ids[k] ?? null, x: linked.map(({ i }) => x[i] ?? '') }))
    const sorted = [...order.filter((o) => o.id), ...order.filter((o) => !o.id && o.x.some((v) => v.trim()))]
    const known = new Map(now.map((r) => [r.id, r.values]))
    // 這段時間自己填好的不要蓋掉。
    const result = await api.merge(table.name, {
      fields: linked.map(({ f }) => f.name), ids: sorted.flatMap((o) => o.id ?? []), rows: sorted.map((o) => o.x), addNames: true,
      expect: sorted.flatMap((o) => (o.id ? [Object.fromEntries(linked.map(({ f }) => [f.name, known.get(o.id)?.[f.name] ?? null]))] : [])),
    })
    history.record(result.undo)
    for (const l of result.linked) recordFor(db, l.table, { remove: l.ids })
    say(`${result.linked.map((l) => `「${l.table}」加了 ${l.ids.length.toLocaleString()} 筆`).join('，')}，剛才的格子也填好了${result.skipped ? `；有 ${result.skipped.toLocaleString()} 筆後來又改過，保留現在的內容` : ''}`)
    if (result.rejected) setError(`還有 ${result.rejected} 格沒有貼上，例如「${result.samples[0]!.value}」。`)
    await reload()
    refresh()
  }

  const unplacedIn = (names: NewNames[], columns: { f: Field; i: number }[], cells: string[][], { ids, missing }: PasteResult) =>
    new Map(missing.flatMap(({ row, field }) => (ids[row] && names.some((n) => n.field === field) ? [[`${ids[row]}\n${field}`, (cells[row]![columns.find(({ f }) => f.name === field)!.i] ?? '').trim()] as const] : [])))

  /** 遮住的和自動產生的欄位收不下貼上的內容。貼的和存好後看到的一樣時，沒有少什麼，就不用說。 */
  const notPasted = (fixed: { f: Field; i: number }[], cells: string[][], existing: number, { ids, rows: now }: PasteResult) => {
    const plain = (text: string) => text.replace(/[,\s]/g, '')
    const saved = new Map([...page!.rows, ...now].map((x) => [x.id, x]))
    const lost = fixed.map(({ f, i }) => ({ f, count: cells.filter((x, k) => {
      const text = plain(x[i] ?? ''), row = ids[k] ? saved.get(ids[k]) : undefined
      // 新增的那幾筆會有自己的編號，本來就不是貼上的。
      return text && !(f.primaryKey && k >= existing) && !(row && text === plain(copyText(f, row)))
    }).length })).filter((x) => x.count)
    if (!lost.length) return ''
    const named = (which: typeof lost) => which.map(({ f }) => `「${f.name}」`).join('、')
    const masked = lost.filter(({ f }) => f.kind === 'masked'), made = lost.filter(({ f }) => f.kind !== 'masked')
    return `有 ${lost.reduce((n, x) => n + x.count, 0).toLocaleString()} 格沒有貼上，因為${[
      masked.length && `${named(masked)}的內容遮住了，你不能修改`, made.length && `${named(made)}是自動產生的`].filter(Boolean).join('；')}。`
  }

  const paste = (r: number, c: number, all: string[][]) => {
    // 從 Excel 連標題一起複製的，標題不是一筆資料。名稱或順序不一樣的，帶到會照名稱對的畫面。
    const titled = titlesIn(all, fields.slice(c).map((f) => f.name), table)
    if (titled === 'look' && table.can.insert && table.can.update) return onPasteData(toTsv(all))
    const cells = titled ? all.slice(1) : all
    // 「王小明：更換燈管（1/5 前）」整行塞進一格沒有用，帶到看得到怎麼分欄的畫面。
    if (table.can.insert && table.can.update && cells.length > 1 && cells.every((x) => x.length === 1) && r >= page!.rows.length && minutesOf(cells.map((x) => x[0]!))) return onPasteData(cells.map((x) => x[0]!).join('\n'))
    const under = fields.slice(c, c + Math.max(...cells.map((x) => x.length))).map((f, i) => ({ f, i }))
    const columns = under.filter(({ f }) => !f.readonly), fixed = under.filter(({ f }) => f.readonly)
    const rows = table.can.insert ? cells : cells.slice(0, page!.rows.length - r)
    if (!columns.length && fixed.length) return setError(`${whyFixed((fixed.find(({ f }) => f.kind === 'masked') ?? fixed[0]!).f)}，所以沒有貼上。`)
    if (!columns.length || !rows.length) return setError('這裡不能貼上，請選擇可以修改的欄位。')
    if (rows.length > 1000) return setError(`一次最多貼上 1,000 列，這裡有 ${rows.length.toLocaleString()} 列。請改用「匯入 Excel 或 CSV」。`)
    const ids = page!.rows.slice(r, r + rows.length).map((x) => x.id!)
    const { rows: written, notes: dated } = fillIn(rows.map((x) => columns.map(({ i }) => x[i] ?? '')), columns.map(({ f }) => ({ name: f.name, kind: f.kind, old: columnOf(page!.rows, f.name) })))
    api.paste(table.name, columns.map(({ f }) => f.name), ids, written).then((result) => {
      history.record(result.undo)
      const added = result.undo?.remove?.length ?? 0
      // 從空白的那一列貼上時，游標停在第一筆新增的。
      const firstNew = !ids.length && result.ids.find((id) => id)
      if (firstNew) queue.keys.set(firstNew, `new-${firstNew}`)
      say([added && `新增了 ${added} 筆`, ids.length && `修改了 ${ids.length} 筆`, ...dated.map((n) => n.text.replace(/。$/, ''))].filter(Boolean).join('，') || '沒有可以貼上的內容')
      const can = result.newNames.filter((n) => n.canAdd)
      if (can.length) {
        const to = [...new Set(can.map((n) => `「${n.table}」`))].join('、')
        const some = can.flatMap((n) => n.names), count = can.reduce((n, x) => n + x.count, 0)
        const edited = result.undo?.update?.filter((u) => Object.keys(u.values).some((n) => u.values[n] !== u.expect?.[n])).length ?? 0
        const done = [added && `新增了 ${added} 筆`, edited && `修改了 ${edited} 筆`].filter(Boolean).join('，')
        say(`${done && `${done}。`}${to}還沒有${some.slice(0, 3).map((n) => `「${n}」`).join('、')}${count > 3 ? `等 ${count.toLocaleString()} 個` : ''}，這幾格沒有貼上`, true,
          { text: `加進${to}並填上`, stay: true, cells: unplacedIn(can, columns, rows, result), run: () => addPasted(can, columns, rows, result) })
      }
      const listed = result.samples.find((x) => table.fields.some((f) => f.name === x.field && f.linkTable))
      const others = result.rejected - result.missing.length
      const cannot = result.newNames.find((n) => !n.canAdd)
      const problem = cannot ? `「${cannot.table}」還沒有「${cannot.names[0]}」，所以沒有貼上。你不能只用名稱加進「${cannot.table}」，請先到那張表新增。`
        : listed ? `有 ${others} 格沒有貼上，例如「${table.fields.find((f) => f.name === listed.field)!.linkTable}」裡對不到「${listed.value}」，或同名的有好幾筆。`
        : others ? `有 ${others} 格和欄位類型不符，沒有貼上，例如${result.samples.map((x) => `「${x.field}」的「${x.value}」`).join('、')}。` : ''
      const left = notPasted(fixed, rows, ids.length, result)
      if (problem || left) setError(problem + left)
      settle(result.rows, columns.map(({ f }) => f.name), added > 0)
    }, fail)
  }

  /** 有沒有別張表（或這張表自己）連過來。 */
  const linkedIn = tables.some((t) => t.fields.some((f) => f.linkTable === table.name && !f.lookup))
  const remove = (rows: Row[], change: Pick<Change, 'remove' | 'also'> = { remove: rows.map((r) => r.id!) }, along = 0) => {
    const label = (rows.length === 1 ? `「${rowTitle(table, rows[0]!)}」` : ` ${rows.length} 筆`) + (along ? `和連著的 ${along.toLocaleString()} 筆` : '')
    return history.apply(change).then(({ undo }) => {
      setPanel(null); setChecked(new Set()); say(`已刪除${label}${undo && phone ? '，7 天內都救得回來' : ''}`, undo !== null); refresh()
    })
  }
  const series = useMemo(() => (page && !layout && !isForm && !view && !filters.length && !search.trim() && page.rows.length === page.total ? seriesOf(table, page.rows) : null), [page, table])
  /** 只看得到一部分的人搬過去會少，所以不能搬。 */
  const relocatable = elsewhere.length > 0 && !!table.primaryKey && !table.practice && seesAll(table) && !table.masked?.length && !tables.some((t) => t.fields.some((f) => f.cell?.table === table.name))
  const copyable = table.can.insert && !!table.fields.find((f) => f.primaryKey)?.readonly
  /** 看過的每一筆，同一筆用最新的內容。 */
  const known = () => [...new Map([...far, ...(page?.rows ?? [])].flatMap((r) => (r.id ? [[r.id, r] as const] : []))).values()]
  /** 勾選的那幾筆；在別頁勾的也算。 */
  const chosen = () => known().filter((r) => checked.has(r.id!))
  const check = (ids: ReadonlySet<string>) => { setFar(known()); setChecked(ids) }
  // 挑幾筆多半就是想知道加起來多少。
  const pickedSum = (() => {
    const f = checked.size > 1 ? moneyIn(table) : undefined, rows = f ? chosen() : []
    if (!f || rows.length !== checked.size) return null
    const sum = rows.reduce((n, r) => n + Number(r.values[f.name] ?? 0), 0).toFixed(digitsOf(rows.map((r) => r.values[f.name])))
    return Number.isFinite(Number(sum)) ? { name: f.name, text: totalText(f, 'sum', sum) } : null
  })()
  /** 篩選與搜尋出來的每一筆，不只這一頁。 */
  const everyRow = async () => {
    const all: Row[] = []
    for (let p: RowPage | null = null; all.length < (p?.total ?? 1);) {
      p = await api.query(table.name, { match, filters, within, sorts, search, offset: all.length, limit: 500 })
      if (!p.rows.length) break
      all.push(...p.rows)
    }
    return all
  }
  /** 一張表只有一個先看到的畫面。 */
  const showFirst = async (to: View | null) => {
    for (const v of table.views) if (v.config.first && v.id !== to?.id) await api.updateView(v.id, { config: { ...v.config, first: undefined } })
    if (to) await api.updateView(to.id, { config: { ...to.config, first: true } })
  }
  const pickLowest = async (by: string, price: string, fits = (_: Row) => true, said = '') => {
    const all = await everyRow(), best = lowestOf(all.filter(fits), by, price), within = [said, filters.length || search.trim() ? '在篩出來的裡面' : ''].filter(Boolean).join('、')
    setFar(all)
    setChecked(new Set(best.map((r) => r.id!)))
    const kinds = new Set(best.map((r) => JSON.stringify(r.values[by]))).size, every = new Set(all.map((r) => JSON.stringify(r.values[by]))).size
    say(best.length ? `已選好 ${best.length} 筆：每個「${by}」${within ? `${within}，` : ''}「${price}」最低的${best.length > kinds ? '，一樣低的都選' : ''}${every > kinds ? `。有 ${every - kinds} 種沒有符合的` : ''}。按「一起修改」可以一次標記` : '沒有符合的', false)
  }
  /** 還有別頁時，選到的每一筆一起選。 */
  const chooseAll = async () => {
    const all = await everyRow()
    setFar(all)
    setChecked(new Set(all.flatMap((r) => r.id ?? [])))
  }
  // 救得回來、也沒有別的資料連著就直接刪，不然先確認。要經過同意的，等同意的人決定。
  const askRemove = (rows: Row[]) => {
    const held = table.gate?.holds && table.gate.del
    void (held || !linkedIn ? Promise.resolve([]) : api.attached(table.name, rows.map((r) => r.id!))).then((found) => (found.length || !table.restorable ? setConfirming({ rows, found }) : remove(rows))).catch(fail)
  }

  const duplicate = async (row: Row) => {
    // 再製的這一筆要有自己的號碼，不能和原來的一樣。
    const latest = await readSerial().catch(() => null)
    // 不能重複的內容先留白，不然一定存不進去。
    const blank = new Set(table.rules.flatMap((r) => (r.kind === 'unique' ? r.fields.slice(-1) : [r.start, r.end])))
    const copy = Object.fromEntries(table.fields.filter((f) => !f.readonly && !f.primaryKey && !blank.has(f.name)).map((f) => [f.name, row.values[f.name] ?? null]))
    const next = codeFor(latest, copy)
    if (latest && next) { copy[latest.field] = codeAt(next); blank.delete(latest.field) }
    api.insert(table.name, copy).then((created) => { if (created.id) history.record({ remove: [created.id] }); say(`已再製「${rowTitle(table, row)}」，放在最後面${blank.size ? `；${[...blank].map((n) => `「${n}」`).join('、')}不能重複，先留白` : ''}`); refresh() }, fail)
  }

  /** 整組表格換過了：重新讀，打開同一張、同名的畫面。 */
  const reopenAt = async (to: { table: string; view?: string }, text: string, undo: true | null) => {
    // 原本的畫面不在了，讀完會先換到整張表；訊息留給要打開的那個畫面。
    arrive(db, to.table, undo, text, undefined, undefined, to.view)
    await reload()
    go(db, to.table, to.view)
    if (to.table === table.name && to.view === view?.id) { say(text, !!undo); refresh() }
  }

  const step = (run: () => Promise<Stepped | null>) => {
    // 等前面的修改都存好，才知道要還原哪一個。
    queue.last = queue.last.then(run).then(async (result) => {
      if (result?.to) return reopenAt(result.to, `已復原：${result.undone}`, null)
      setNotice(result?.undone && !result.skipped ? { text: `已復原：${result.undone}`, undo: false, redo: true } : null)
      setError(result?.skipped ? `有 ${result.skipped} 筆後來又被改過，保留現在的內容。` : '')
      // 打開著的那一筆也要換成復原後的內容。
      setPanel((p) => { const row = p?.row && result?.rows.find((r) => r.id === p.row!.id); return row ? { ...p, row } : p })
      const back = result?.undo
      if (!back?.update || back.remove?.length || back.restore?.length || back.others || result!.skipped) refresh()
      else settle(result!.rows, [...new Set(back.update.flatMap((u) => Object.keys(u.values)))])
    }, fail)
  }
  const { undo, redo } = history
  useEffect(() => {
    if (!notice || (notice.next && 'stay' in notice.next)) return
    const timer = setTimeout(() => setNotice(null), /* 還能接著按的留久一點。 */ notice?.also ? 60_000 : notice?.undo || notice?.next || notice?.gain ? (phone ? 8000 : 12_000) : phone ? 4000 : 6000)
    // 手機畫面小，訊息會蓋住剛改完要看的地方；看過以後繼續做別的事就收起來。
    const done = (e: Event) => { if (!(e.target as Element).closest?.('.toast')) setNotice(null) }
    const seen = phone ? setTimeout(() => { addEventListener('pointerdown', done); addEventListener('wheel', done) }, 2500) : undefined
    return () => { clearTimeout(timer); clearTimeout(seen); removeEventListener('pointerdown', done); removeEventListener('wheel', done) }
  }, [notice, phone])
  // 手機上篩好往下看時，把設定收起來，才看得到一筆以上；正在看的那一筆留在原位。
  const picked = phone && tool === 'filter' && config.filters.length > 0 && config.filters.every(isComplete)
  useEffect(() => {
    if (!picked) return
    const scroll = (e: Event) => {
      const list = e.target as HTMLElement
      if (!list.classList?.contains('cards') || list.scrollTop < 60) return
      const { top } = list.getBoundingClientRect()
      setTool(null)
      requestAnimationFrame(() => requestAnimationFrame(() => { list.scrollTop -= top - list.getBoundingClientRect().top }))
    }
    addEventListener('scroll', scroll, true)
    return () => removeEventListener('scroll', scroll, true)
  }, [picked])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = (e.target as Element).closest?.('input:not([type=checkbox]), textarea, select, dialog')
      if (e.key.toLowerCase() === 's' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && !e.defaultPrevented) {
        // 習慣按 Ctrl+S 的人：正在填的就存，其他的本來就存好了，也不要跳出瀏覽器的「另存網頁」。
        e.preventDefault()
        if (document.querySelector('dialog[open]') || isForm) return
        const store = document.querySelector<HTMLButtonElement>('.panel button.primary[form]:not(:disabled)')
        if (store) return store.click()
        return say('都已經存好了，改完就會自動存，不用按 Ctrl+S', false)
      }
      // 表單上看不到資料，復原了什麼也看不出來。
      if (isForm || typing || !(e.ctrlKey || e.metaKey)) return
      const run = e.key.toLowerCase() === 'z' ? (e.shiftKey ? redo : undo ?? history.undoLater()) : e.key.toLowerCase() === 'y' ? redo : null
      if (run) { e.preventDefault(); step(run) }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })

  /** 單選直接打字就能新增選項。 */
  const addOption = async (field: Field, option: string) => {
    await api.changeField(table.name, field.name, { options: [...field.options!.map((o) => ({ name: o, was: o })), { name: option }] })
    await reload()
  }

  /** 要改的剛好都被同事改過：沒有蓋掉，畫面換成最新的，讓人再決定一次。 */
  const overtaken = (name?: string) => { setNotice(null); fail(new Error(`還沒改。${name ? `「${name}」` : '這一格'}剛被同事改過，畫面已經換成最新的；要照樣改，再做一次。`)) }
  /** 在圖或報告上改資料；別張表的修改只能從訊息復原。 */
  const edit: Edit = (to, change, done, also) => { const work = save(to, change, done, also); return to.name === table.name ? history.track(work) : work }
  const save: Edit = async (to, change, done, also) => {
    try {
      const changed = 'insert' in change ? null : await api.change(to.name, change), made = 'insert' in change ? (await api.insert(to.name, change.insert)).id : null, undo = 'insert' in change ? made ? { remove: [made] } : null : changed!.undo
      if ('update' in change && changed?.skipped && changed.skipped === change.update.length) { overtaken(); return false }
      done += leftOut(changed?.skipped)
      if (to.name === table.name) { history.record(undo); say(done); if (also) setNotice({ text: done, undo: true, also }) } else say(done, undo ? () => api.change(to.name, undo).then(refresh) : false)
      refresh()
      return true
    } catch (e) { fail(new Error(`沒有儲存：${(e as Error).message}`)); return false }
  }
  const change = (next: ViewConfig) => {
    setDraft(next)
    setOffset(0)
    // 分組多半是想知道每組多少錢，不必再自己勾加總。
    if (next.group && !config.group) sumUp()
  }
  const [gone, setGone] = useState<Gone[]>([])
  const conditions = JSON.stringify(config.filters)
  useEffect(() => {
    const abort = new AbortController()
    setGone([])
    findGone(api, tables, table, config.filters, abort.signal).then((g) => { if (!abort.signal.aborted) setGone(g) }, () => {})
    return () => abort.abort()
  }, [api, tables, table, conditions])
  const rank = (f: Field) => { const i = order?.indexOf(f.name) ?? -1; return i < 0 ? Infinity : i }
  const ordered = table.fields.toSorted((a, b) => (rank(a) === rank(b) ? 0 : rank(a) - rank(b)))
  const fields = ordered.filter((f) => !config.hidden.includes(f.name) && !(f.primaryKey && f.readonly))
  const moveField = (from: Field, before: Field | undefined) => {
    const names = ordered.filter((f) => f !== from).map((f) => f.name)
    arrange({ order: names.toSpliced(before ? names.indexOf(before.name) : names.length, 0, from.name) })
  }
  const aimField = aiming?.total && table.fields.find((f) => f.name === aiming.total!.field)
  const total = page?.total ?? 0
  const items = page?.items ?? 0
  const groupBy = [group, subgroup].flatMap((name) => table.fields.find((f) => f.name === name) ?? [])
  const due = new Set(config.filters.filter((f) => f.op === 'within').map((f) => f.field))

  useEffect(landOn, [table.name])
  // 沒有點在格子裡就貼上整份清單：帶到比對的畫面，不會默默沒反應。
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const text = e.clipboardData?.getData('text/plain') ?? ''
      if (e.defaultPrevented || document.activeElement?.closest('input, textarea, select, .grid') || document.querySelector('dialog[open]') || !/[\t\n]/.test(text.trim()) || !(table.can.insert && table.can.update)) return
      e.preventDefault()
      onPasteData(text)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  })

  /** 目前留下了哪些，寫在紙上與檔名裡。 */
  const narrowed = [search.trim() && `搜尋「${search.trim()}」`, config.filters.length > 0 && conditionText(config, table.fields)].filter(Boolean).join('，')

  /** 印出畫面上看到的內容：同樣的篩選、排序與欄位，但包含所有頁。 */
  const printAll = async ({ by, each, sign, named, whole }: PrintChoice) => {
    const asked = { ...JSON.parse(queryKey), ...(by !== (group ?? '') && { group: by || undefined, subgroup: undefined, folded: undefined, toggled: undefined }), ...(whole && { subgroup: undefined, folded: undefined, toggled: undefined }), ...(named && { sorts: [{ field: table.labelField, desc: false }] }) }
    try {
      const size = whole || by !== (group ?? '') ? total : items
      if (size > 2000) return setError(`一次最多列印 2,000 筆，這裡有 ${size.toLocaleString()} 筆。先用搜尋或篩選縮小範圍，或改成下載 Excel 檔。`)
      const first = await api.query(table.name, { ...asked, offset: 0, limit: 500 })
      const pages = [first]
      for (let at = 500; at < first.items; at += 500) pages.push(await api.query(table.name, { ...asked, offset: at, limit: 500 }))
      // 一組跨頁時，每一頁都會列出它，只留一次。
      const groups = new Map(pages.flatMap((p) => p.groups).map((g) => [JSON.stringify(g.path), g]))
      setModal(null)
      setPrinting({ each, sign, groupBy: by === (group ?? '') && !whole ? groupBy : table.fields.filter((f) => f.name === by), page: { ...first, rows: pages.flatMap((p) => p.rows), groups: [...groups.values()] }, title: view ? `${table.name}：${view.name}` : table.name,
        note: [new Date().toLocaleDateString('zh-TW'), `共 ${first.total.toLocaleString()} 筆`, narrowed, table.check?.at && !isStale(table) && `${new Date(table.check.at).toLocaleDateString('zh-TW')} 已確認內容是對的`].filter(Boolean).join('　') })
    } catch (e) {
      setError((e as Error).message)
    }
  }
  // 取代會改整張表，只看新增的那幾筆時不提供，免得動到原本的。
  const replaceable = !only && table.can.update && !!table.primaryKey && !isForm && table.fields.some(canReplace)
  // 用慣 Excel 的人會先按 Ctrl+H。
  useEffect(() => {
    if (!replaceable) return
    const key = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'h' || !(e.ctrlKey || e.metaKey) || document.querySelector('dialog[open]')) return
      e.preventDefault()
      setModal({ type: 'replace' })
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [replaceable])
  const [paper, printLayout] = usePrinting(!!layout?.paper, () => [...document.querySelectorAll<HTMLImageElement>('.content img')].some((i) => !i.complete) || !!document.querySelector('.content [data-waiting]'))
  // 瀏覽器的列印會印出整個畫面，所以 Ctrl+P 也改成只印表格。
  useEffect(() => {
    if (layout || isForm) return
    const key = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'p' || !(e.ctrlKey || e.metaKey) || document.querySelector('dialog[open]')) return
      e.preventDefault()
      setModal({ type: 'print' })
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })

  /** 只下載勾選的那幾筆；已經不符合篩選、不在畫面上的也算。 */
  const downloadChosen = async () => {
    const rows = chosen(), file = saveRows(`${table.name}（選取的 ${rows.length} 筆）`, fields, rows, await origin(table, { what: `選取的 ${rows.length.toLocaleString()} 筆` }))
    say(`已下載「${file}」，共 ${rows.length.toLocaleString()} 筆`, false)
  }
  /** 匯出畫面上看到的內容：同樣的篩選、排序與欄位，但包含所有頁。 */
  /** 只看每組的數字時，下載的也是每組的數字，不是每一筆。 */
  /** 下載的是哪個畫面、照什麼條件。 */
  const from = { ...(view && { view }), condition: { match: config.match, filters: config.filters }, search }
  const exportGroups = async () => {
    const asked = { ...JSON.parse(queryKey), toggled: undefined, limit: 500 }
    const pages = [await api.query(table.name, { ...asked, offset: 0 })]
    for (let at = 500; at < pages[0]!.items; at += 500) pages.push(await api.query(table.name, { ...asked, offset: at }))
    // 換頁時外層的組會再出現一次。
    const groups = [...new Map(pages.flatMap((p) => p.groups).map((g) => [JSON.stringify(g.path), g])).values()]
    const sums = fields.flatMap((f) => (totals?.[f.name] ? [{ f, op: totals[f.name]! }] : []))
    const numbers = (t: Totals) => sums.map(({ f }) => (t[f.name] ?? '') as string)
    const named = (path: GroupPath) => path.map((key, i) => groupText(groupBy[i]!, key, groups.find((g) => samePath(g.path, path.slice(0, i + 1)))?.label ?? null))
    const rows = groups.filter((g) => g.path.length === groupBy.length).map((g) => [...named(g.path), String(g.count), ...numbers(g.totals)])
    const file = saveSheet(`${table.name}${view ? ` - ${view.name}` : ` - 每個${groupBy.map((f) => f.name).join('、')}`}`,
      [...groupBy.map(() => 'text' as const), 'number', ...sums.map(({ f, op }) => (op === 'min' || op === 'max' ? f.kind : 'number'))],
      [[...groupBy.map((f) => f.name), '筆數', ...sums.map(({ f, op }) => `${f.name}（${totalLabel(op, f.kind)}）`)], ...rows,
        ['合計', ...groupBy.slice(1).map(() => ''), String(pages[0]!.total), ...numbers(pages[0]!.totals)]], await origin(table, { ...from, what: '每組的筆數與合計，不是每一筆' }))
    say(`已下載「${file}」，是每組的筆數與合計，共 ${rows.length.toLocaleString()} 組。要每一筆的話，先取消「只看每組的筆數與合計」`, false)
  }
  const exportCsv = () => {
    if (!layout && folded && groupBy.length) return void exportGroups().catch((e: Error) => setError(e.message))
    // 檔名寫出篩選的內容，交給別人時看得出是哪一份。
    const said = [...(dirty ? config.filters : []).flatMap((f) => (f.op === 'is' && f.value && ['text', 'select', 'person'].includes(table.fields.find((x) => x.name === f.field)?.kind ?? '') ? [f.value] : [])), search.trim()]
      .filter(Boolean).join('、').replace(/[\\/:*?"<>|\n]/g, ' ').slice(0, 40)
    api.exportCsv(table.name, layout ? { ...config, group: undefined } : config, search, fields.map((f) => f.name), within).then(async (csv) => {
      const blob = await excelFrom(csv, fields, await origin(table, from))
      const file = saveFile(blob, `${table.name}${view ? ` - ${view.name}` : ''}${dirty && config.filters.length || search.trim() ? said ? `（${said}）` : '（篩選後）' : ''}.${blob === csv ? 'csv' : 'xlsx'}`)
      say(`已下載「${file}」${page ? `，共 ${total.toLocaleString()} 筆` : ''}${blob === csv ? '。資料太多所以存成 CSV，裡面沒有「來源」那一頁' : ''}`, false)
    }, (e: Error) => setError(e.message))
  }

  useEffect(() => { if (staging && table.can.alter && !table.draft?.of) setModal({ type: 'stage' }) }, [staging])
  /** 網址不再停在「要不要變成正式」，下次按同一個提醒才會再打開。 */
  const leaveStage = () => { if (staging) go(db, table.name, view?.id) }

  /** 只算了一部分資料的欄位。 */
  const partly = useMemo(() => partsOf(table, tables).filter((f) => fields.includes(f)), [table, tables, fields])

  // 請我確認、還沒回覆的資料。
  const [mine, setMine] = useState<Row[]>([])
  const [reported, setReported] = useState<string[]>([])
  const asked = table.ask?.id
  useEffect(() => {
    if (!asked) { setMine([]); setReported([]); return }
    let live = true
    const load = () => { api.myAsks().then((all) => { const of = all.find((a) => a.table === table.name); if (!live) return; setMine(of?.rows ?? []); setReported(of?.sent ?? [])
      // 被請來確認的人直接看到自己的那幾筆，不用在整份名冊裡找；每次打開 tabloom 只問一次。
      if (of?.rows.length && !keeper && openId === undefined && !greeted.has(asked)) { greeted.add(asked); setModal((now) => now ?? { type: 'myRows' }) } }, () => {}) }
    load()
    addEventListener(CHANGED, load)
    return () => { live = false; removeEventListener(CHANGED, load) }
  }, [api, table.name, asked])
  const joined = useMemo(() => (table.can.alter && table.can.update && table.primaryKey ? table.fields.filter(canPart) : []).flatMap((field): Gain[] => {
    const parts = looksJoined(page?.rows.map((r) => String(r.values[field.name] ?? '')) ?? [], field.name)
    // 起訖都有自己的欄位了，就是拆過了；原本的寫法還留著。
    if (parts?.[0] === '開始日' && table.fields.filter((f) => f.kind === 'date').length > 1) return []
    return parts ? [{ text: `把「${field.name}」拆成「${parts[0]}」和「${parts[1]}」兩欄`, why: parts[0] === '開始日' ? '起訖寫在同一格，拆開以後才能在快到期時提醒，也能排成時間軸。' : '一格寫了兩件事，拆開以後才能各自查、排序和對照別的名單。', field: field.name, action: { type: 'part', field } }] : []
  }), [table, page])
  /** 起訖寫在同一格的，要先拆開才能當日期用。 */
  const range = joined.find((g) => g.action.type === 'part' && g.why.startsWith('起訖'))
  const split = range && { field: range.field!, text: range.text, run: () => gain(range.action) }
  const already = (fs: Filter[]) => fs.every((f) => config.filters.some((x) => x.field === f.field && x.op === f.op && x.value === f.value))
  const nextMonth = (g: Gain): Gain => (g.action.type === 'look' && g.action.filters[0]!.value === ANNUALS[0] && already(g.action.filters) ? { ...g, text: '看下個月的壽星', action: { ...g.action, filters: [{ ...g.action.filters[0]!, value: ANNUALS[1]! }] } } : g)
  /** 同一個料號本來就會出現好幾次（進出庫、檢驗紀錄），不是登記重複。 */
  const recurs = (name: string) => { const all = page?.rows.map((r) => r.values[name]).filter(Boolean) ?? []; return all.length > 2 && new Set(all).size < all.length * 0.8 }
  const ruled = table.rules.filter((r) => r.own)
  const gains = [...joined, ...gainsOf(table, onInvite !== null, tables)].map(nextMonth).filter(({ action: a }) => (a.type !== 'look' || !already(a.filters)) && !(a.type === 'rules' && a.field && recurs(a.field.name)))
  // 篩選之後才最需要的：先篩交期再挑最便宜的；篩出還沒結案的，再看誰手上最多。
  const once = (by: string) => !!page && total <= page.rows.length && new Set(page.rows.map((r) => JSON.stringify(r.values[by]))).size === page.rows.length
  const further = filters.length === 0 || config.filters.some((f) => table.fields.find((x) => x.name === f.field)?.kind === 'checkbox') ? []
    : gains.filter(({ action: a }) => a.type === 'amount' || (a.type === 'lowest' && !once(a.by)) || (a.type === 'group' && !config.group && (/負責|承辦|擔當|經辦|處理人|業務員/.test(a.field) || table.fields.find((f) => f.name === a.field)?.formula?.bands) && !config.filters.some((f) => f.field === a.field)))
  /** 只是想知道每一類幾筆，不必離開現在的畫面。 */
  const [counts, setCounts] = useState<{ field: string; key: string; groups: Group[]; month?: Month } | null>(null)
  const groupAll = (by: string) => { setSearch(''); change({ ...config, group: by, subgroup: undefined, folded: true }); setTool('group') }
  const countBy = (by: string, month?: Month) => {
    const asked = JSON.parse(queryKey)
    return api.query(table.name, { ...asked, group: by, subgroup: undefined, folded: true, toggled: undefined, offset: 0, limit: 500, totals: month ? { [month.total]: 'sum' } : {},
      ...(month?.during && { within: [...asked.within ?? [], { field: month.by, op: 'during', value: month.during }] }) }).then((p) => {
      if (p.groups.length > 12 && !month) groupAll(by)
      else setCounts({ field: by, key: `${queryKey} ${version}`, groups: p.groups, month })
    }, fail)
  }
  const gainsKey = `${db}/${table.name}`
  /** 只按了上面的「進行中 5」：這是翻著看，不必問要不要存，也不必再列一次條件。 */
  const [pill, setPill] = useState('')
  const byPill = !!pill && pill === JSON.stringify([db, table.name, view?.id, config.filters]) && !tool
  const status = layout || isForm || (view && saved.filters.length) || config.match === 'any' ? undefined : statusField(table)
  const [ideas, setIdeas] = useState(false)
  const [gainsHidden, setGainsHidden] = useState(() => gainsClosed(gainsKey))
  /** 攤開的欄位接著加下一個月；不動表格的結構，所以隨時可以拿掉。 */
  const addCell = (field: Field, { name, at }: { name: string; at: string }) => {
    api.addCell(table.name, { detail: field.cell!.table, name, at, value: field.cell!.value }).then(async (saved) => {
      await reload()
      say(`已經加上「${saved.name}」，直接填就好`, () => api.deleteField(table.name, saved.name))
    }, fail)
  }
  /** 一次加好整年；換年時可以先藏起前一年的，畫面才不會越來越寬。 */
  const addYear = (field: Field, months: { name: string; at: string }[]) => {
    const saved: string[] = [], year = months[0]!.at.slice(0, 4)
    const old = table.fields.filter((f) => f.cell?.table === field.cell!.table && /^\d{4}-/.test(f.cell.at) && f.cell.at < `${year}-` && !config.hidden.includes(f.name)).map((f) => f.name)
    ;(async () => {
      for (const { name, at } of months) saved.push((await api.addCell(table.name, { detail: field.cell!.table, name, at, value: field.cell!.value })).name)
    })().catch(fail).finally(async () => {
      await reload()
      if (saved.length) say(`已經加上「${saved[0]}」到「${saved.at(-1)}」，直接填就好`, async () => { for (const n of saved) await api.deleteField(table.name, n) },
        old.length ? { text: `先藏起 ${year} 年以前的月份`, run: async () => {
          // 只在畫面上藏的話，離開就會恢復，以為沒有做；直接存成一個畫面。
          const name = `${year} 年`, taken = new Set(table.views.map((v) => v.name))
          if (view || taken.has(name)) return setModal({ type: 'newView', name: taken.has(name) ? undefined : name, config: { ...config, hidden: [...new Set([...config.hidden, ...old])] } })
          const v = await api.createView(table.name, 'grid', name, { ...config, ...arrangement, remind: undefined, first: undefined, hidden: [...new Set([...config.hidden, ...old])] }, false)
          arrive(db, table.name, null, `已存成「${name}」這個畫面。以前的月份都還在「全部資料」`); await reload(); go(db, table.name, v.id)
        } } : undefined)
    })
  }
  const settled = useMemo(() => settledBy(table.fields), [table])
  const paying = useRef(new Set<string>())
  /** 登記繳清。畫面上的「還差多少」可能是舊的，照著加會多記錢，所以輪到存的時候先看最新的；和按下時看到的不一樣就不記，讓他再確認。 */
  const payOff = (row: Row) => {
    if (!settled || !row.id || paying.current.has(row.id)) return
    const { owe, paid } = settled, key = row.id
    paying.current.add(key)
    setError('')
    enqueue(row.key ?? key, false, async (id) => {
      const read = async () => {
        const { rows: [now] } = await api.query(table.name, { match: 'all', filters: [{ field: table.primaryKey!, op: 'is', value: id }], sorts: [], search: '', offset: 0, limit: 1 })
        if (!now) throw new Error('這筆資料剛被刪除。')
        return now
      }
      const changed = (now: Row) => { setError(`「${rowTitle(table, now)}」剛被改過，現在還差 ${display(owe, now)}，所以還沒有登記。確認沒錯的話，再按一次「登記繳清」。`); return now }
      try {
        const now = await read(), left = Number(now.values[owe.name] ?? 0)
        if (left !== Number(row.values[owe.name] ?? 0)) return left > 0 ? changed(now) : now
        const to = paidOff(now, settled)
        const { rows, skipped } = await untilSaved(() => history.apply({ update: [{ id, values: { [paid.name]: to }, expect: { [paid.name]: now.values[paid.name] ?? null } }] }))
        // 斷線重送時，其實已經存好了。
        const after = skipped ? await read() : rows[0]!
        if (skipped && Number(after.values[paid.name] ?? 0) !== Number(to)) return changed(after)
        say(`已登記「${rowTitle(table, after)}」繳清，補了 ${display(owe, now)}`)
        return after
      } finally { paying.current.delete(key) }
    })
  }
  /** 一次改好幾筆之前，先等剛才改的存好，再拿最新的內容；別頁勾的也是。 */
  const changeChosen = (settle?: Field) => {
    const picked = chosen()
    queue.last.then(async () => {
      const fresh = new Map<string, Row>()
      for (let at = 0; at < picked.length; at += 200) {
        const { rows } = await api.query(table.name, { match: 'all', filters: [{ field: table.primaryKey!, op: 'oneOf', value: picked.slice(at, at + 200).map((r) => r.id!).join('、') }], sorts: [], search: '', offset: 0, limit: 200 })
        for (const r of rows) fresh.set(r.id!, r)
      }
      setModal({ type: 'bulk', rows: picked.flatMap((r) => fresh.get(r.id!) ?? []), ...(settle && { field: settle, settle: true }) })
    }).catch(fail)
  }
  const gain = (action: GainAction) => {
    setNotice(null)
    if (action.type === 'room') setModal({ type: 'field', field: null, name: action.name })
    else if (action.type === 'lots') everyRow().then((rows) => setModal({ type: 'bulk', rows, name: action.name })).catch(fail)
    else if (action.type === 'part') setModal({ type: 'part', field: action.field })
    else if (action.type === 'remind') setModal({ type: 'remind', date: action.date })
    else if (action.type === 'mark') setModal({ type: 'marks', field: table.fields.find((f) => f.name === action.field) })
    else if (action.type === 'layout') setModal({ type: 'layout', kind: action.kind, by: action.by })
    else if (action.type === 'cross' && action.sub) {
      const asked = JSON.parse(queryKey), sub = action.sub
      api.query(table.name, { ...asked, group: action.field, subgroup: sub, folded: true, toggled: undefined, offset: 0, limit: 500, totals: {} }).then((p) => setModal({ type: 'cross', by: action.field, sub, groups: p.groups, title: action.title ?? `每個「${action.field}」的「${sub}」` }), fail)
    } else if (action.type === 'cross') { setSearch(''); change({ ...config, group: action.field, subgroup: undefined, folded: undefined }); setLasting(true) }
    else if (action.type === 'group') void (action.month ? countBy(action.field, { ...action.month, during: '這個月' }) : action.sum ? (groupAll(action.field), action.total && addUp(action.total)) : countBy(action.field))
    else if (action.type === 'look') { setSearch(''); change({ ...config, match: 'all', filters: action.filters, sorts: [{ field: action.by, desc: false }] }); setLasting(true) }
    else if (action.type === 'rules') setModal({ type: 'rules', field: action.field, kind: action.kind })
    else if (action.type === 'askPeople') setModal({ type: 'askPeople' })
    else if (action.type === 'check') setModal({ type: 'check' })
    else if (action.type === 'newForm') setModal({ type: 'newForm' })
    else if (action.type === 'amount') {
      addAmount(api, table, action.amount, action.amount.name).then(async () => {
        await reload()
        addUp(action.amount.name)
        say(`已經加上「${action.amount.name}」，每一筆都算好了${action.amount.from ? `。「${action.amount.from.table}」的「${action.amount.from.field}」改了，這裡會跟著變` : ''}`, false)
      }, fail)
    } else if (action.type === 'lowest') {
      const limits = limitsOf(table, action.price).filter((f) => !filters.some((x) => x.field === f.name))
      if (limits.length) setModal({ type: 'lowest', by: action.by, price: action.price, limits })
      else pickLowest(action.by, action.price).catch(fail)
    } else if (action.type === 'gap') {
      const run = action.formula.running
      const [step] = action.formula.steps, ended = step?.untilToday && !step.unit ? step.field : undefined
      let name = action.name ?? (run ? '還剩多少' : ended ? '已經幾天' : '差異')
      while (table.fields.some((f) => f.name === name)) name += ' 2'
      api.saveFormula(table.name, name, action.formula).then(async () => { await reload(); if (run) addUp(name); if (run) say(`已經加上「${name}」，照「${run.by}」一筆一筆往下算`, false); else if (action.name) say(`已經加上「${name}」，${step!.untilToday ? '每天自己更新' : `改了「${action.formula.first}」就跟著往後排`}`, false, step!.untilToday ? undefined : { text: '只看已經過了的，最久的在前面', run: async () => { change({ ...config, match: 'all', filters: [...config.filters, { field: name, op: 'past' }], sorts: [{ field: name, desc: false }] }) } }); else if (ended) say(`已經加上「${name}」，還沒有「${ended}」的算到今天，每天自己更新`, false, { text: `只看還沒有「${ended}」的，最久的在前面`, run: async () => {
        const open: ViewConfig = { ...config, match: 'all', filters: [...config.filters, { field: ended, op: 'empty' }], sorts: [{ field: name, desc: true }] }
        change(open)
        say(`只列出還沒有「${ended}」的，最久的在前面`, false, { text: '只看超過 30 天的', run: async () => { change({ ...open, filters: [...open.filters, { field: name, op: 'gt', value: '30' }] }) } })
      } }); else say(`已經加上「${name}」，還沒有數量的先空著`, false, { text: '只看不一樣的，少最多的在前面', run: async () => { change({ ...config, match: 'all', filters: [...config.filters, { field: name, op: 'isNot', value: '0' }, { field: name, op: 'notEmpty' }], sorts: [{ field: name, desc: false }] }) } }) }, fail)
    } else if (action.type === 'people') {
      api.saveFormula(table.name, '總人數', { first: action.field, steps: [{ op: '+', number: '1' }] }).then(async () => {
        await reload()
        // 放在旁邊，兩個數字一起看。
        const names = ordered.map((f) => f.name)
        arrange({ order: names.toSpliced(names.indexOf(action.field) + 1, 0, '總人數') })
        say(`已經加上「總人數」，就是「${action.field}」加本人 1 位`, false)
      }, fail)
    } else if (action.type === 'latest') {
      const { to, from, link, date, only } = action, target = tables.find((t) => t.name === to)!, rollup = { table: from, link, only, total: { op: 'max' as const, field: date } }
      let name = rollupName(target, tables.find((t) => t.name === from)!, rollup)
      while (target.fields.some((f) => f.name === name)) name += ' 2'
      void api.saveRollup(to, name, rollup).then(async () => {
        await reload()
        say(`「${to}」多了「${name}」，空白的就是還沒有的`, false, to === table.name ? undefined : { text: `打開「${to}」`, href: tableHref(db, to) })
      }).catch(fail)
    } else if (action.type === 'sum') {
      const to = tables.find((t) => t.name === action.to)!, from = tables.find((t) => t.name === action.from)!, { through } = action
      const deep: Rollup | undefined = through && { table: from.name, link: action.link, total: { op: 'sum', field: through.name } }
      const usual = deep ? { name: rollupName(to, from, deep), rollup: deep } : usualRollup(to, from, action.link, true)
      const name = to.fields.some((f) => f.name === usual.name) ? `${usual.name} 2` : usual.name
      const first: Promise<unknown> = through ? api.saveRollup(from.name, through.name, through.rollup) : Promise.resolve()
      first.then(() => api.saveRollup(to.name, name, usual.rollup)).then(async () => {
        await reload()
        say(`「${to.name}」多了「${name}」，「${through?.rollup.table ?? action.from}」新增或修改時會自動更新`, false, to.name === table.name ? undefined : { text: `打開「${to.name}」`, href: tableHref(db, to.name) })
      }, fail)
    } else onInvite?.()
  }
  /** 提示上的按鈕晚一點才按，要用加好欄位之後的那一份。 */
  const gainNow = useRef(gain)
  gainNow.current = gain
  // 新增欄位後，等讀到新的結構才知道多了什麼。
  const before = useRef<string[] | null>(null)
  /** 算出金額就是要知道一共多少，合計先放好，不用再自己找。 */
  /** 整欄還空著的單選，一組按一下就填好；其他的用一起修改。 */
  const fillAll = async (field: Field) => { const rows = await everyRow(); setModal({ type: canFill(field, rows) ? 'fill' : 'bulk', rows, field }) }
  const addUp = (...names: string[]) => { const more = names.filter((n) => !arrangement.totals?.[n]); if (more.length) arrange({ totals: { ...arrangement.totals, ...Object.fromEntries(more.map((n) => [n, 'sum' as const])) } }) }
  useEffect(() => {
    const was = before.current
    if (!was || table.fields.length <= was.length) return
    before.current = null
    setAdded(table.fields.flatMap((f) => (was.includes(f.name) ? [] : [f.name])))
    const next = gainsOf({ ...table, fields: table.fields.filter((f) => !was.includes(f.name)) }, false).find((g) => g.field)
    const beside = table.fields.find((f) => f.cell && !was.includes(f.name))
    const byItself = table.fields.find((f) => !was.includes(f.name) && (f.lookup || f.rollup || f.formula))
    // 剛加的單選整欄都是空的，接著一定要填。
    const empty = table.can.update && table.primaryKey && total > 1 && total <= MAX_CHANGES ? table.fields.find((f) => f.kind === 'select' && !f.readonly && !f.cell && !was.includes(f.name)) : undefined
    const amount = table.fields.find((f) => f.formula && f.kind === 'number' && (isMoney(f) || f.formula.share !== undefined) && !was.includes(f.name))
    // 照比例分攤的，分母也一起加總，才好核對。
    if (amount) addUp(amount.name, ...(amount.formula!.share !== undefined ? [amount.formula!.first] : []))
    setNotice({ text: beside ? `已經加上「${beside.name}」，直接填就好` : byItself ? `${table.fields.filter((f) => !was.includes(f.name) && (f.lookup || f.rollup || f.formula)).map((f) => `「${f.name}」`).join('')}已經加好，每一筆都會自己${byItself.lookup ? '帶出來' : '算好'}，不用填${taken.current ? '。剛才下載的檔案裡還沒有這一欄' : ''}` : cards ? '欄位已經加好，打開任何一筆就能填寫' : `欄位已經加好，放在最右邊${taken.current ? '。剛才下載的檔案裡還沒有這一欄' : ''}`, undo: false, ...(taken.current ? { next: { text: '重新下載', run: async () => { exportCsv() } } } : empty ? { next: { text: `一次填好「${empty.name}」`, stay: true, fill: true, run: () => fillAll(empty) } } : { gain: next }) })
  }, [table])

  // 有必填欄位時要一次填好，不能從空白的一列開始。
  // 新增要先經過同意時，整筆填好一次送出，不能一格一格送。
  const gateable = manager === null && table.can.alter && !!table.primaryKey
  const needsForm = table.fields.some((f) => f.required) || !!folded || holdsNew(table)
  const by = table.fields.find((f) => f.name === config.by)
  const lastPage = offset + PAGE >= items

  // 換了表格或畫面就重新開始。
  useTuck(head, phone, `${table.name}/${view?.id ?? ''}`)

  // 攤開的欄位要比較每個月，圖得畫在明細表上；使用者不必知道這件事。
  const drawn = modal?.type === 'layout' && modal.kind === 'chart' && !modal.own && !modal.by && details[0] || table
  const drawnValue = table.fields.find((f) => f.cell?.table === drawn.name && f.kind === 'number')?.cell!.value
  const suggested = advice.flatMap((a) => ('spread' in a ? [a.spread] : []))[0]

  /** 只選兩筆、只有一欄的人或名稱不同時，可以直接對調。 */
  const pairOf = () => {
    const two = checked.size === 2 && table.can.update ? chosen() : []
    const [a, b] = two, same = (f: Field) => (a!.values[f.name] ?? null) === (b!.values[f.name] ?? null)
    const differ = a && b ? table.fields.filter((f) => !f.readonly && ['select', 'person', 'link'].includes(f.kind) && !same(f)) : []
    // 打字的欄位只有在其他內容都一樣時才算，例如值日表只有日期和人；兩筆費用的項目不同，不是要對調。
    const typed = a && b && !differ.length ? table.fields.filter((f) => !f.readonly && !f.primaryKey && f.kind !== 'date' && !same(f)) : []
    if (typed.length === 1 && typed[0]!.kind === 'text') differ.push(typed[0]!)
    return differ.length === 1 && table.fields.some((f) => f.kind === 'date' && !f.readonly && !same(f)) ? { a: a!, b: b!, field: differ[0]! } : null
  }
  const pair = pairOf()
  const swapPair = async ({ a, b, field }: NonNullable<typeof pair>) => {
    const [x, y] = [a.values[field.name] ?? null, b.values[field.name] ?? null]
    await history.apply({ update: [{ id: a.id!, values: { [field.name]: y }, expect: { [field.name]: x } }, { id: b.id!, values: { [field.name]: x }, expect: { [field.name]: y } }] })
    setChecked(new Set())
    say(`已把這兩筆的「${field.name}」對調`)
    refresh()
  }
  /** 一次新增好幾筆：可以復原，也可以只看新增的。 */
  const addMany = async (names: string[], rows: string[][]) => {
    const { undo, rejected, samples } = await api.paste(table.name, names, [], rows)
    history.record(undo)
    setChecked(new Set())
    setFresh(undo?.remove?.[0] ?? null)
    // 沒有排序時新的在最後面，帶過去看。
    if (!layout && !sorts.length && !group && !search.trim() && !filters.length) setOffset(Math.floor(items / PAGE) * PAGE)
    const ids = undo?.remove?.map(Number) ?? []
    const from = Math.min(...ids), to = Math.max(...ids)
    // 號碼連在一起才圈得出來。
    const apart = ids.length > 1 && to - from + 1 === ids.length && !layout && !isForm
    setNotice({ text: `已新增 ${rows.length} 筆，原本的沒有變`, undo: true, next: apart ? { text: `只看這 ${ids.length} 筆`, run: async () => {
      setOffset(0)
      setOnly({ count: ids.length, within: [{ field: table.primaryKey!, op: 'gte', value: String(from) }, { field: table.primaryKey!, op: 'lte', value: String(to) }] })
    } } : undefined })
    if (rejected) setError(`有 ${rejected} 格沒有帶過去，先留白，例如${samples.map((x) => `「${x.field}」的「${x.value}」`).join('、')}。`)
    refresh()
  }

  /** 手機上放在報告下面，圖才不會被往下擠。 */
  const sending = view?.kind === 'overview' && (view.delivery || (!manager && shared && !!view.config.tiles?.length)) && (
      <>{view.delivery && <span className="hint screen-only" title={`下次是 ${nextText(view.delivery)}`}>{planText(view.delivery)}自動送出</span>}
        {!manager && <button className="tool" data-guide="deliver" onClick={() => setModal({ type: 'delivery' })}>{view.delivery ? '修改或停止' : '定時送到 Teams 或 email'}</button>}</>
    )

  // 手機上放在篩選的下面：放在上面的話，一按篩選整頁往下跳，接著按搜尋會按到「回到原本的畫面」。
  const keepBar = dirty && !byPill && (!layout?.page || layout.drafts) && (
            <span className="draft">
              <span title="資料改了就已經存好，這裡存的只是畫面的樣子，例如篩選與顏色">{layout ? '資料都已存好。' : ''}這樣的畫面要常用嗎？</span>
              {own && view && <button onClick={() => api.updateView(view.id, { config: { ...config, ...arrangement, search: search.trim() || undefined } }).then(reload).then(() => {
                setDraft(null)
                // 手機上篩選佔了半個畫面，存好就收起來，才看得到結果。
                if (phone) setTool(null)
                const better = view.kind === 'chart' ? betterName(view.name, config.chart) : null
                say(better ? `已儲存${view.mine ? '' : '，大家都看得到'}` : `已儲存「${view.name}」${view.mine ? '' : '，大家看到的都是這個樣子'}`, false, better ? { text: `改名「${better}」`, run: async () => { await api.updateView(view.id, { name: better }); await reload(); say(`名稱改成「${better}」了`, () => api.updateView(view.id, { name: view.name }).then(reload)) } } : undefined)
              }, (e: Error) => setError(e.message))}>更新「{view.name}」{!view.mine && '，大家都會看到'}</button>}
              <button onClick={() => setModal({ type: 'newView' })}>{view ? '另外存成新的' : '把這個畫面存起來'}</button>
              <button className="link" title="只是把篩選、排序這些設定改回來，填好的資料都還在" onClick={() => { setDraft(null); setOffset(0); setTool(null); setNotice(null) }}>回到原本的畫面</button>
            </span>
          )
  /** 按錯了可以馬上放回來。 */
  const dropView = async (gone: View) => {
    await api.deleteView(gone.id)
    const back = () => api.createView(table.name, gone.kind, gone.name, gone.config, gone.mine, gone.id).then(() => go(db, table.name, gone.id))
    const text = gone.config.remind ? `不再提醒「${gone.name}」了` : `已刪除畫面「${gone.name}」，資料都還在`
    if (view && view.id !== gone.id) say(text, back)
    else { arrive(db, table.name, back, text); go(db, table.name) }
    await reload()
  }
  const tabs: Tab[] = [
      { key: '', name: '全部資料', current: !view, open: () => { if (!view) { setDraft(null); setOffset(0); setTool(null); setSearch('') } go(db, table.name) } },
      ...table.views.map((v) => ({ key: v.id, name: v.name, kind: v.kind, current: v.id === view?.id, mine: v.mine, open: () => go(db, table.name, v.id) })),
      // 每個月的圖存在明細表，從填寫的這張表也找得到。
      ...details.flatMap((d) => d.views.filter((v) => v.kind === 'chart' || v.kind === 'overview').map((v) => ({ key: v.id, name: v.name, kind: v.kind, title: `在「${d.name}」`, open: () => go(db, d.name, v.id) }))),
    ]
  /** 報告裡放了別張表的，那些表的告示也要看得到。 */
  const signs = [...new Map([table, ...(layout?.page ? (config.tiles ?? []).flatMap((x) => tables.find((t) => t.name === x.table) ?? []) : [])].flatMap((t) => signsFor(t, tables)).map((s) => [s.table, s])).values()]
  // 先留好位置，讀到時旁邊的按鈕才不會跳走。
  const careLine = !isForm && <div className="care-line"><CheckedOn table={table} version={version} onEdit={keeper ? () => setModal({ type: 'check' }) : null} /></div>
  /** 電腦上資料上方最多兩排：誰負責、連到哪些表放到最下面，要看時才找得到，平常不和資料搶。 */
  const low = !phone && !isForm
  const switcher = (
    <ViewTabs phone={phone} tight={table.name.length > 3} options={view && own ? [
      { text: '改名', run: () => setModal({ type: 'renameView' }) },
      { text: '刪除', danger: true, run: () => setModal({ type: 'deleteView' }) },
    ] : []} onAdd={shared ? () => { setTool(null); setAdding(true) } : null} tabs={tabs}>
      {shared && <div className="anchor">
        <button className="link" data-guide="views" aria-expanded={adding} onClick={() => { setTool(null); setAdding(!adding) }} title="加上圖表、日曆、看板…">＋<span className="more-kinds"> 圖表、日曆…</span></button>
        {adding && (
          <ViewMenu table={table} tables={tables} canCreate={canCreate} onClose={closeAdding} onPick={(choice) => { setAdding(false); setModal(choice) }} onOpen={(id) => { setAdding(false); go(db, table.name, id) }} />
        )}
      </div>}
    </ViewTabs>
  )
  /** 選了幾筆時，看不到的也要說清楚：還有幾筆沒選、別頁的有沒有算進來。 */
  const pickedNote = (() => {
    if (!page || !checked.size) return ''
    const left = total - checked.size, away = checked.size - page.rows.filter((r) => r.id && checked.has(r.id)).length
    const elsewhere = away > 0 ? `${groupBy.length ? '含別頁和收起來的' : '含別頁'} ${away.toLocaleString()} 筆` : ''
    if (left === 0) return `全部都選了${elsewhere && `，${elsewhere}`}`
    return [left > 0 && left < checked.size && `${left.toLocaleString()} 筆沒選`, elsewhere, total > MAX_CHANGES && checked.size >= PAGE && `一次最多改 ${MAX_CHANGES.toLocaleString()} 筆`].filter(Boolean).join('，')
  })()
  const rangeOffer = !cards && !layout && ranged.length > 1 && <button className="link" data-use="tick-range" onClick={() => { check(new Set([...checked, ...ranged])); setRanged([]) }}>勾選這 {ranged.length} 筆</button>
  const pickable = cards && !layout && !!table.primaryKey && (table.can.update || table.can.delete) && total > 1
  const add = (short: boolean) => cards && !layout && table.can.insert && <button className="fab" data-guide="add" aria-label="＋ 新增一筆" onClick={() => setPanel({ row: null })}>＋ 新增{short ? '' : '一筆'}</button>
  /** 手機上，狀態那一排已經寫了有幾筆，新增放在搜尋那一排，不蓋住狀態。 */
  const beside = phone && cards && !layout && !!status && !table.limit && !checked.size && !picking && (!narrowed || byPill)
  /** 手機上正在勾選：告示、範例和建議先收起來，畫面留給清單。不選了就回來。 */
  const choosing = phone && cards && !layout && !isForm && (picking || checked.size > 0)
  /** 手機上名稱短的表，「換個畫面」放在名稱旁邊，清單上面就少一排。 */
  const brief = table.name.length * (Number(document.documentElement.style.getPropertyValue('--fs')) || 1) ** 2 <= 6
  const tucked = phone && brief && !isForm && tabs.length > 1
  /** 負責人在手機上的位置：名稱旁邊有空就放那裡；沒有狀態那一排就和「選取」同一排；都沒有就放在清單最後。 */
  // 手機的表名超過四個字，那一行就只留表名。
  const long = phone && table.name.length > 4
  const careAt = !phone ? 'title' : !tucked && brief && !long ? 'title' : layout ? (tucked ? 'none' : 'row') : cards && status ? 'foot' : 'row'
  /** 換頁。手機放在最後一張卡片後面，看完才會用到；放在上面會把「新增一筆」擠出畫面。 */
  const turn = (to: number) => { setOffset(to); document.querySelectorAll('.content, .cards').forEach((e) => { e.scrollTop = 0 }) }
  const pager = items > PAGE && (
    <span className="pager">
      <button disabled={offset === 0} aria-label="上一頁" onClick={() => turn(offset - PAGE)}>上一頁</button>
      {Math.floor(offset / PAGE) + 1} / {Math.ceil(items / PAGE)}
      <button disabled={offset + PAGE >= items} aria-label="下一頁" onClick={() => turn(offset + PAGE)}>下一頁</button>
    </span>
  )
  // 手機上放在資料後面，才不會一打開先看到好幾排按鈕。
  /** 輪到我確認內容：約定的時間到了，或停下來很久。 */
  const toConfirm = keeper && (table.check?.mine ? isStale(table) : !!quiet && !table.check)
  const offers = !quiet && !question && !sampling && !(counts && counts.key === `${queryKey} ${version}`) && (!view || (lasting && view.kind === 'grid')) && !gainsHidden && !(table.check?.mine && isStale(table)) && !quiet && !handed && !fixing && (lasting || (!dirty && !tool)) && total > 0 && gains.length > 0 && (
        <section className="gains" aria-label="這張表還能幫你">
          {/* 電腦上最有用的那一個直接看得到、按一下就做；其他的收在後面。 */}
          {!phone && <button className="link" data-use="gain" title={gains[0]!.why} onClick={() => gain(gains[0]!.action)}>{gains[0]!.text}</button>}
          {!phone && <div className="anchor"><button type="button" className="link more-ideas" aria-label="其他建議" aria-expanded={ideas} onClick={() => setIdeas(!ideas)}>{gains.length > 1 ? `還有 ${Math.min(3, gains.length) - 1} 個建議 ▾` : '▾'}</button>
            {ideas && <Popover onClose={() => setIdeas(false)} className="menu up">
              {gains.slice(1, 3).map((g) => <MenuItem key={g.text} text={g.text} hint={g.why ?? ''} onClick={() => { setIdeas(false); gain(g.action) }} />)}
              <MenuItem text="不再顯示這些建議" onClick={() => { setIdeas(false); closeGains(gainsKey); setGainsHidden(true) }} />
            </Popover>}</div>}
          {phone && <strong>還可以</strong>}
          {phone && gains.slice(0, 3).map((g) => <button key={g.text} data-use="gain" title={g.why} onClick={() => gain(g.action)}>{g.text}</button>)}
          {phone && <button className="icon" data-use="gain-close" aria-label="不再顯示這些建議" title="這張表不再顯示這些建議" onClick={() => { closeGains(gainsKey); setGainsHidden(true) }}>✕</button>}
        </section>
      )
  return (
    <HandTo value={table.can.update && table.primaryKey && !only ? (field, name, since) => setModal({ type: 'hand', field: table.fields.find((f) => f.name === field)!, name, since }) : null}>
    <CheckAgainst value={checkable ? (text) => onPasteData(text, 'check') : null}>
    <LinkedTables value={linked}>
    <MadeCellsOf table={table} marks={made}>
      <header className="table-head" ref={head} data-short data-choosing={choosing || undefined}>
        <div className="title">
          <TableName key={table.name} table={table} onEdit={table.can.alter ? () => setModal({ type: 'notes' }) : null} />
          <StateTag table={table} crowded={tabs.length > 1 || long} onOpen={() => { setMenu(false); setModal({ type: 'stage' }) }} />
          {tucked && switcher}
          {phone && careAt === 'title' && careLine}
          <div className="anchor">
            {(editable || own || table.primaryKey) && <button className="icon" aria-label="表格選項" aria-expanded={menu} onClick={() => setMenu(!menu)}>更多 ⋯</button>}
            {!phone && !(editable || own) && table.primaryKey && <WatchTable table={table.name} onOpen={() => setModal({ type: 'watch' })} />}
            {menu && (
              <Popover onClose={closeMenu} className="menu">
                <MenuGroup text="加資料" />
                {table.can.alter && <MenuItem text="新增欄位" hint="每一筆多記一項內容，也可以自動計算" onClick={() => { setMenu(false); setModal({ type: 'field', field: null }) }} />}
                {table.can.insert && !table.can.update && <MenuItem text="匯入 Excel 或 CSV" hint="加進整個檔案，或用新版的檔案更新" onClick={() => { setMenu(false); setModal({ type: 'import' }) }} />}
                {(table.can.insert && table.can.update || !isForm && checkable) && <MenuItem text="匯入、核對名單" hint="貼上或選 Excel 檔，先看差異；盤點、點名也在這裡" onClick={() => { setMenu(false); onPasteData(undefined, 'here') }} />}
                {table.can.insert && (series || (/值日|值班|輪|班表|排班/.test(table.name) && table.fields.some((f) => f.kind === 'date' && !f.readonly))) && <MenuItem text="照順序接著往下排" hint="值日、輪班、固定的工作：照原本的間隔和輪流的順序，再排幾次" onClick={() => { setMenu(false); setModal({ type: 'series' }) }} />}
                <MenuGroup text="救回、紀錄與通知" />
                {table.can.delete && table.restorable && <MenuItem text="最近刪除的資料" hint={manager === null ? '你和同事刪除的資料，7 天內都能救回來' : '你刪除的資料，7 天內都能救回來'} onClick={() => { setMenu(false); setModal({ type: 'trash' }) }} />}
                {table.primaryKey && <MenuItem text="最近改了什麼" hint="誰新增、改了什麼；改錯的可以一次改回去" onClick={() => { setMenu(false); setModal({ type: 'recent' }) }} />}
                {table.primaryKey && <MenuItem text="別人改了通知我" hint="訂閱整張表；只有自己看得到，不影響同事" onClick={() => { setMenu(false); setModal({ type: 'watch' }) }} />}
                {table.primaryKey && <MenuItem text="回看某一天的樣子" hint="整張表那天的內容，和現在並排比較" onClick={() => { setMenu(false); setModal({ type: 'past' }) }} />}
                <MenuGroup text="管理這張表" />
                {whoSees && <MenuItem text="誰看得到" hint="整張表，或其中一欄，不給某些人看" onClick={() => { setMenu(false); if (table.draft) setModal({ type: 'stage' }); else whoSees() }} />}
                {keeper && <MenuItem text="在表上貼告示" hint={table.sign ? `現在貼著：${table.sign.text}` : '例如「盤點中，數量先別引用」，到期自動拿掉'} onClick={() => { setMenu(false); setModal({ type: 'sign' }) }} />}
                {phone && table.can.alter && <MenuItem text="修改或刪除欄位" hint="改名稱、類型；要拿掉的先通知同事" onClick={() => { setMenu(false); setModal({ type: 'fields' }) }} />}
                {keeper && <MenuItem text="負責人與定期確認" hint="有問題要問誰、多久確認一次內容" onClick={() => { setMenu(false); setModal({ type: 'check' }) }} />}
                {keeper && <MenuItem text="看懂這張表" hint="誰在用、固定要做的事、還沒處理的" onClick={() => { setMenu(false); setModal({ type: 'guide' }) }} />}
                {makeable && <MenuItem text="把內容整理成欄位" hint="從大家自己寫的話，分出類型、急迫程度這些" onClick={() => { setMenu(false); setModal({ type: 'make' }) }} />}
                {table.can.alter && table.primaryKey && <MenuItem text={`避免重複或撞期${ruled.length ? `（正在擋 ${ruled.length} 種）` : ''}`} hint={ruled.length ? `正在擋：${ruled.map(ruleText).join('、')}` : '先列出現在重複的，之後也不能再登記兩次'} onClick={() => { setMenu(false); setModal({ type: 'rules' }) }} />}
                {keeper && table.primaryKey && <MenuItem text="自動通知、自動新增" hint="狀態一改，就通知同事或加好下一筆" onClick={() => { setMenu(false); setModal({ type: 'automate' }) }} />}
                {keeper && table.primaryKey && <MenuItem text="請每個人確認自己的資料" hint={table.ask ? '看誰回覆了、哪些要改' : '每個人先看到自己那一筆，按一下就回覆'} onClick={() => { setMenu(false); setModal({ type: 'askPeople' }) }} />}
                {keeper && <MenuItem text="大家在用你的資料" hint="每張表最近大概有多少人看、來自哪些部門" onClick={() => { setMenu(false); setModal({ type: 'readers' }) }} />}
                {gateable && <MenuItem text="修改要先經過同意" hint={table.gate ? '改哪些要先同意、由誰同意' : '改重要的內容時，負責人同意後才會生效'} onClick={() => { setMenu(false); setModal({ type: 'gate' }) }} />}
                {splittable && table.fields.some(canSplitBy) && <MenuItem text="拆成另一張表" hint="同樣的內容一直重複時，搬出去只記一次" onClick={() => { setMenu(false); setModal({ type: 'split' }) }} />}
                {table.can.alter && !table.draft?.of && <MenuItem text={table.draft ? '變成正式，給大家用' : '草稿或正式'} hint={table.draft ? '現在是草稿，只有你、邀請的人和管理者看得到' : '現在是正式；要大改時可以先改回草稿'} onClick={() => { setMenu(false); setModal({ type: 'stage' }) }} />}
                {relocatable && <MenuItem text="搬到另一個資料庫" hint="填錯地方時，連同連結與畫面一起搬，原本那份留著" onClick={() => { setMenu(false); setModal({ type: 'relocate' }) }} />}
                {table.can.alter && <MenuItem text="寫說明" hint="每一欄是什麼意思，讓同事與 AI 助理看得懂" onClick={() => { setMenu(false); setModal({ type: 'notes' }) }} />}
                {table.can.alter && <MenuItem text="重新命名表格" onClick={() => { setMenu(false); setModal({ type: 'renameTable' }) }} />}
                {phone && (editable || own) && hasLinks(table.name, tables) && <MenuItem text="看關係圖" hint="這張表連到哪些表、哪些表連到這裡" onClick={() => { setMenu(false); onMap() }} />}
                {replaceable && <MenuGroup text="修改" />}
                {replaceable && <MenuItem text="尋找與取代" hint="例如把離職同事換成接手的人" onClick={() => { setMenu(false); setModal({ type: 'replace' }) }} />}
                <MenuGroup text="這個畫面" />
                {phone && shared && hasLinks(table.name, tables) && <MenuItem text="和其他表合起來看" hint="把連在一起的好幾張表合成一個畫面" onClick={() => { setMenu(false); setModal({ type: 'layout', kind: 'across' }) }} />}
                {view?.mine && shared && <MenuItem text="讓大家也看得到這個畫面" hint="現在只有你看得到" onClick={() => { setMenu(false); api.updateView(view.id, { mine: false }).then(reload).then(() => say(`大家都看得到「${view.name}」了`, false), fail) }} />}
                {view && shared && !view.mine && !view.config.remind && view.kind !== 'form' && (view.config.first
                  ? <MenuItem text="下次打開不用先看這個畫面" hint={`現在還沒看過的人，打開會先看到「${view.name}」`} onClick={() => { setMenu(false); showFirst(null).then(reload).then(() => say('打開這張表時，會停在各自上次看的地方', false), fail) }} />
                  : <MenuItem text="讓大家下次打開先看到這個畫面" hint="不用自己找，看過一次以後就停在各自上次看的地方" onClick={() => { setMenu(false); showFirst(view).then(reload).then(() => say(`大家下次打開「${table.name}」，會先看到「${view.name}」`, false), fail) }} />)}
                {view && own && <MenuItem text="這個畫面改名" onClick={() => { setMenu(false); setModal({ type: 'renameView' }) }} />}
                {view && own && <MenuItem text="刪除這個畫面" hint="只刪除這個畫面，資料都還在" onClick={() => { setMenu(false); setModal({ type: 'deleteView' }) }} />}
                <MenuGroup text="封存與刪除" />
                {table.can.alter && <MenuItem text="收進封存區" hint="先不用了：只能看，隨時可以拿回來" onClick={() => { setMenu(false); api.decideIdle(table.name, 'archive').then(reload).catch((e: Error) => setError(e.message)) }} />}
                {table.can.alter && <MenuItem danger text="刪除表格" hint="7 天內可以救回" onClick={() => { setMenu(false); setModal({ type: 'deleteTable' }) }} />}
              </Popover>
            )}
          </div>
          <Peers />
        </div>
        {phone && !choosing && (pickable || careAt === 'row') && <div className="pick-line">{careAt === 'row' && careLine}{pickable && <button className="link" onClick={() => setPicking(true)}>選取</button>}</div>}
        {!isForm && !low && !layout?.page && !(phone && (editable || own)) && <LinkedRow db={db} table={table} tables={tables} onMap={onMap} />}
        {/* 比較晚才讀到，所以放在後面，要按的表名才不會移動。 */}
        {!phone && !low && careLine}
        {!tucked && switcher}
        {isForm ? own && (
          <div className="toolbar">
            <button className="tool" onClick={() => setModal({ type: 'editForm' })}>修改表單</button>
            <button className="tool" data-guide="share-form" onClick={() => setModal({ type: 'shareForm' })}>請同事填寫</button>
          </div>
        ) : layout?.page ? null : <Toolbar labelField={table.labelField ?? ''} open={tool} onOpen={setTool} adder={beside && add(true)} say={canSay ? { on: saying, set: setSaying } : null} extra={phone && cards && !layout && <><button className="tool" onClick={() => showCards(false)}>改看表格</button>{table.can.alter && <button className="tool" onClick={() => setModal({ type: 'field', field: null })}>＋ 新增欄位</button>}{table.can.insert && table.can.update && <button className="tool" onClick={() => onPasteData()}>貼上資料</button>}{table.primaryKey && <button className="tool" onClick={() => setModal({ type: 'recent' })}>最近改了什麼</button>}</>} arrangement={arrangement} onArrange={arrange} onAdd={!layout?.summary && !cards && table.can.insert ? () => setPanel({ row: null }) : null} fields={table.fields} config={config} search={search} history={history} onStep={step} onDownload={() => { taken.current = true; exportCsv() }} byGroup={!layout && !!folded && groupBy.length > 0} narrowed={narrowed && page ? total : null} onPrint={layout ? (layout.paper ? printLayout : null) : () => setModal({ type: 'print' })} onCross={shared && !layout ? (by, split, sum) => { setTool(null); setModal({ type: 'layout', kind: 'chart', by, cross: { split, ...(sum && { sum }) }, own: true }) } : null} onMark={shared ? () => setModal({ type: 'marks' }) : null} onRemind={shared ? () => setModal({ type: 'remind' }) : null} marked={table.marks.length > 0} reminded={table.views.some((v) => v.config.remind)} editable={editable} layout={layout} onConfig={change} onSearch={(s) => { setSearch(s); setOffset(0) }} />}
      {beside ? <div className="pill-row" data-total={page ? `共 ${total.toLocaleString()} 筆` : ''}><StatusTabs key={status!.name} table={table} field={status!} config={config} search={search} version={version} onPick={(filters) => { setPill(JSON.stringify([db, table.name, view?.id, filters])); change({ ...config, filters }) }} /></div> : status && <StatusTabs key={status.name} table={table} field={status} config={config} search={search} version={version} onPick={(filters) => { setPill(JSON.stringify([db, table.name, view?.id, filters])); change({ ...config, filters }) }} />}
      {!isForm && !layout?.summary && !layout?.page && <MarksLegend table={table} onPick={(m) => { change({ ...config, match: 'all', filters: markFilters(m) }) }} />}
      {keepBar}
      </header>
      <Signs list={signs} home={table.name} onVisit={(name) => go(db, name)} onEdit={keeper ? () => setModal({ type: 'sign' }) : undefined} />
      {!table.primaryKey && <p className="banner">這張表沒有單一欄位的主鍵，無法辨識每一筆資料，所以只能檢視。</p>}
      {error && <p className="banner error" role="alert">{error} <button className="icon" aria-label="關閉訊息" onClick={() => setError('')}>✕</button></p>}
      {unsaved && <p className="banner error" role="alert">連不上伺服器，剛才改的還沒存好。先不要關掉這一頁，連上後會自動存。</p>}
      {clash && (
        <p className="banner error" role="alert">沒有存：「{rowTitle(table, clash.row)}」的「{clash.field.name}」剛被{clash.by ? ` ${clash.by.split('@')[0]} ` : '同事'}改成「{display(clash.field, clash.row) || '空白'}」。
          <button onClick={() => { const { row, field, mine, label } = clash; saveCell(row, field, mine, label) }}>還是用我填的「{clash.label ?? (String(clash.mine ?? '') || '空白')}」</button>
          <button className="icon" aria-label="關閉訊息" onClick={() => setClash(null)}>✕</button></p>
      )}
      {table.archived && <ArchivedNotice table={table} manager={manager} reload={reload} onDelete={() => setModal({ type: 'deleteTable' })} />}
      <Notices>
        {fixing && (
          <p className="banner" role="status">這裡只列出有衝突的那幾筆。改好後，接著開始擋下。
            <button className="primary" onClick={() => { setFixing(null); setDraft(null); setModal({ type: 'rules', ...fixing }) }}>改好了，繼續設定</button>
            <button className="link" onClick={() => { setFixing(null); setDraft(null) }}>先不設定，看全部資料</button></p>
        )}
        {aiming && !layout && !isForm && page && (only || joins || !aiming.within.length) && (
          <p className="tip" role="status"><span>報告的「{aiming.name}」就是這 {total.toLocaleString()} 筆{aimField && <>，{totalLabel(aiming.total!.op, aimField.kind)} <strong>{totalText(aimField, aiming.total!.op, page.totals[aimField.name])}</strong></>}。</span>{only && <button className="link" onClick={() => { setOffset(0); setOnly(null) }}>看全部資料</button>}</p>
        )}
        {aiming && layout && (only || joins) && (
          <p className="tip" role="status"><span>和報告上的「{aiming.name}」一樣，只算{aiming.when}。</span>{only && <button className="link" onClick={() => setOnly(null)}>看全部資料</button>}</p>
        )}
        {only && !aiming && only !== answered?.only && <p className="banner" role="status">{only.count ? `只列出剛新增的 ${only.count} 筆，在這裡修改不會動到原本的。` : `只列出「${aim!.name}」的那幾筆。`}<button className="primary" onClick={() => { setOffset(0); setOnly(null) }}>看全部資料</button></p>}
        {unanswered && <p className="banner" role="status">{unanswered}</p>}
        {/* 自己改了條件，下面就不是那個答案了。 */}
        {answered && draft === answered.config && search === answered.shown.search && only === answered.only && (
          <div className="banner answered" role="status">
            <div><b>這個答案現在的結果</b>　{answered.shown.said}{table.limit && <span className="hint partial"> 只算你看得到的。</span>}
              {answered.shown.groups.length > 0 && <ul>{answered.shown.groups.map((g) => <li key={g}>{g}</li>)}</ul>}
              {answered.shown.whole && <p className="hint">筆數太多，沒辦法只列出這幾筆，下面是整張表。</p>}</div>
            <button className="link" onClick={() => go(db, table.name)}>看全部資料</button>
          </div>
        )}
        {unfinished && (
          <p className="banner" role="status">{unfinished.table === table.name ? '' : `「${unfinished.table}」的`}{unfinished.row === null ? '新增到一半的那一筆' : `「${unfinished.title}」`}有還沒儲存的內容。
            <button className="primary" onClick={() => { resume(unfinished); if (unfinished.table !== table.name) go(db, unfinished.table) }}>繼續填</button>
            <button className="link" onClick={() => dropDraft(unfinished.db, unfinished.table, unfinished.row)}>不要了</button></p>
        )}
        {question && !sampling && !gainsHidden && !view && !fixing && !dirty && !tool && (
          <AdviceBar advice={question} seats={'connect' in question ? seatsOf(tables.find((t) => t.name === question.connect.to)) : undefined} sums={moneyIn(table)?.name} onDecline={() => { refused.current.add(refusal(question)); setAdvice(advice.map((a) => (a === question ? { ...a, declined: true } : a))); api.decline(table.name, [adviceKey(question)]).catch(fail) }}
            onLook={() => setModal('connect' in question ? { type: 'field', field: table.fields.find((f) => f.name === question.connect.field)!, connect: question.connect } : 'spread' in question ? { type: 'spread', start: question.spread } : { type: 'split', start: question.split })} />
        )}
        {routine && !config.filters.length && !search.trim() && !tool && !checked.size && (
          <p className="tip">{routine.left ? `這個月還有 ${routine.left.toLocaleString()} 筆沒${routineOf(routine.field)}。` : `這個月都${routineOf(routine.field)}完了。`}
            {routine.left > 0 && <button className="link" onClick={() => change({ ...config, match: 'all', filters: [{ field: routine.field, op: 'notDuring', value: '這個月' }] })}>只看這些</button>}</p>
        )}
        {series && !config.filters.length && !search.trim() && !tool && !checked.size && !only && (
          <p className="tip">這張表照順序輪流，目前排到 {dateText(series.last, series.date.look)}。<button className="link" onClick={() => setModal({ type: 'series' })}>接著往下排</button></p>
        )}
        {!tool && made?.list.map((p) => (p.ready
          ? <p key={p.id} className="banner" role="status">AI 送回 {p.ready.toLocaleString()} 筆，你看過才會填上。<button className="primary" onClick={() => setModal({ type: 'review', id: p.id })}>看結果</button></p>
          : leftOf(p) > 0 && <p key={p.id} className="tip">{leftText(p)}。<button className="link" title={askText(table.name, p)} onClick={() => askAi(p)}>複製給 AI 的話</button></p>))}
        {serial && serial.blanks.length > 0 && table.can.update && !dirty && !tool && (
          <Numbers serial={serial} onRun={(change) => history.apply(change).then(() => { say(`已編好 ${serial.blanks.length} 筆的「${serial.field}」`); refresh() }, fail)} />
        )}
        {!layout?.page && <GateNote db={db} table={table} />}
        {mine.length > 0 && (
          <p className="banner" role="status">請確認你在這裡的資料還對不對，有 {mine.length} 筆。<button className="primary" onClick={() => setModal({ type: 'myRows' })}>看我的資料</button></p>
        )}
        {waiting.map((c) => <p key={c.id} className="tip">{waitingText(c)}。<button className="link" onClick={() => onReview(c)}>看過再決定</button></p>)}
        {reported.length > 0 && <p className="tip">你回報了「{reported.join('」「')}」，等 {table.ask?.by?.split('@')[0] ?? '維護的人'} 修改。</p>}
        {table.ask && keeper && (
          <p className="tip">正在請每個人確認自己的資料。<button className="link" onClick={() => setModal({ type: 'askPeople' })}>看誰回覆了</button></p>
        )}
        {handed && keeper && !question && <HandedNote from={handed.from} onOpen={() => { setModal({ type: 'guide' }); if (!toConfirm) onSaw() }} onSaw={onSaw}
          onRight={toConfirm ? async () => { await (quiet && !table.check ? api.saveCheck(table.name, { every: quiet.every, who: me }) : api.confirmCheck(table.name)); await reload(); say('謝謝，大家會看到你今天確認過了', false) } : null} />}
        {quiet && !handed && !table.check && keeper && !question && <QuietNote table={table} quiet={quiet} me={me} onDone={async (text) => { await reload(); say(text, false) }} />}
        {table.check?.mine && isStale(table) && keeper && !handed && (
          <p className="banner" role="status">輪到你確認「{table.name}」了。看過一遍，內容都對就按一下；有錯的直接改。
            <button className="primary" onClick={() => { api.confirmCheck(table.name).then(reload).then(() => say('謝謝，大家會看到你今天確認過了', false), fail) }}>內容都對</button></p>
        )}
        {source && !view && <p className="tip">這裡是「{source.name}」的每一格，在那裡一列一列填比較快，這裡會自動更新。<a href={tableHref(db, source.name)}>打開「{source.name}」</a></p>}
        {gone.length > 0 && !tool && (
          <p className="banner" role="status">{goneText(gone)}，所以這裡少了資料。可能是改了名稱，也可能是刪掉了。{!isForm && <button className="link" onClick={() => setTool('filter')}>改條件</button>}</p>
        )}
        {view?.config.remind && !dirty && page && total === 0 && !search && !gone.length && (
          <p className="banner" role="status">現在沒有要處理的。之後有的話會列在這裡，{side}的「要處理的」也會寫著有幾筆。<button className="link" onClick={() => go(db, table.name)}>看全部資料</button></p>
        )}
        {view?.config.remind && !dirty && !tool && ((total > 0 && next) || typeof view.teams === 'number' || (!manager && shared)) && (
          <p className="tip">{total > 0 && next && `處理完的${cards ? '點開來' : '勾起來'}，按「排下一次」。`}{typeof view.teams === 'number' && `每個工作天${clockText(view.teams)}也會送到 Teams。`}
            {!manager && shared && <button className="link" onClick={() => setModal({ type: 'teams' })}>{typeof view.teams === 'number' ? '修改或停止' : '自動送到 Teams'}</button>}</p>
        )}
      </Notices>
      {table.sampled && table.can.delete && <SamplesBar table={table} tables={tables} db={db} view={view ?? null} version={version} onChanged={async (text, undo, to) => { if (to) { arrive(db, to, async () => { await undo(); await reload(); go(db, to, view?.id) }, text); await reload(); return go(db, to, view?.id) } await reload(); refresh(); say(text, async () => { await undo(); refresh() }, { text: '貼上我的清單', run: async () => onPasteData() }) }} onAgain={async (to, olds, now) => { recordAgain(db, now, { table: table.name, view: view?.id }, olds); await reopenAt(to, '已經回到範本原樣', true) }} reload={reload} onError={fail} onFound={setSampling} />}
      {counts && counts.key === `${queryKey} ${version}` && !question && !layout && !isForm && (() => {
        const field = table.fields.find((f) => f.name === counts.field), month = counts.month, total = month && table.fields.find((f) => f.name === month.total)
        if (!field || (month && !total)) return null
        const amount = (g: Group) => Number(g.totals[month!.total] ?? 0)
        const list = month ? counts.groups.filter(amount).sort((a, b) => amount(b) - amount(a)).slice(0, 12) : counts.groups
        const title = month ? `每個「${field.name}」的「${month.total}」` : `每個「${field.name}」有幾筆`
        return (
          <section className="gains counts" role="status" aria-label={title}>
            {month && <select aria-label="看哪段時間" value={month.during} onChange={(e) => void countBy(field.name, { ...month, during: e.target.value })}>{['這個月', '上個月', '今年', '去年'].map((p, i) => <option key={p} value={p}>{p}（{i < 2 ? `${new Date(new Date().getFullYear(), new Date().getMonth() - i, 1).getMonth() + 1} 月` : `${new Date().getFullYear() - i + 2} 年`}）</option>)}<option value="">全部</option></select>}
            <strong>{title}</strong>
            {list.length === 0 && <span className="hint">沒有資料</span>}
            {list.map((g) => { const v = g.path[0] ?? null, during = month?.during ? [{ field: month.by, op: 'during' as const, value: month.during }] : []; return (
              <button key={String(v)} title="只看這些" onClick={() => change({ ...config, match: 'all', filters: [...(config.match === 'all' ? config.filters : []), ...during, v === null ? { field: field.name, op: 'empty' } : { field: field.name, op: 'is', value: v }] })}>
                {v === null ? '空白' : g.label ?? v} <b>{total ? totalText(total, 'sum', g.totals[total.name]) : g.count.toLocaleString()}</b></button>) })}
            {!month && <button className="link" onClick={() => groupAll(field.name)}>分組來看</button>}
            <button className="icon" aria-label="收起" onClick={() => setCounts(null)}>✕</button>
          </section>)
      })()}
      {!question && !layout && !isForm && !fixing && further.length > 0 && !byPill && (dirty || !!tool) && !checked.size && total > 1 && (
        <section className="gains" aria-label="篩出來的還可以這樣看">{further.map((g) => <button key={g.text} data-use="gain" title={g.why} onClick={() => gain(g.action)}>從這 {total.toLocaleString()} 筆{g.text}</button>)}</section>
      )}
      {!layout && !isForm && !fixing && !tool && !byPill && page && <NarrowBar onEdit={() => setTool('filter')} table={table} config={config} search={search} total={total} named={!!view && !dirty} idle={!gains.length || gainsHidden || !!view} version={version}
        onChange={(filters) => change({ ...config, match: 'all', filters })} />}
      {!layout && !isForm && page && search.trim() && <FarMatch page={page} terms={searchTerms(search)} />}
      {saying && canSay && (() => {
        const named = page!.rows.filter((r) => r.id && rowTitle(table, r)), at = panel?.row?.id ? panel.row : null, all = at && !named.some((r) => r.id === at.id) ? [...named, at] : named, fields = sayFields(table.fields), one = fields.find((f) => f.options?.length) ?? fields[0]
        return <SayBar on={{ today: clock().today, items: all.map((r) => ({ id: r.id!, name: rowTitle(table, r) })), fields, partial: total > page!.rows.length, ...(at?.id && { focus: at.id }) }}
          example={`${all[0] ? rowTitle(table, at ?? all[0]) : ''}${one ? `${one.name}改成${one.options?.at(-1) ?? (one.kind === 'number' ? '十二' : one.kind === 'date' ? '下週五' : one.kind === 'checkbox' ? '是' : '…')}` : ''}`}
          onChange={applySaid} onUndo={undo ? () => step(undo) : null} onClose={() => setSaying(false)} />
      })()}
      <div className="content" data-paper={paper ? layout?.paper : undefined} data-printing={paper || undefined}>
        {paper && <><style>{`@page { size: A4 ${layout!.paper}; margin: 12mm; }`}</style><div className="report-head"><h1>{table.name}：{view!.name}</h1><p>{[new Date().toLocaleDateString('zh-TW'), narrowed].filter(Boolean).join('　')}</p></div></>}
        {layout && (layout.free !== undefined || by && layout.kinds.includes(by.kind) ? (
          <AddOption value={table.can.alter ? addOption : null}>
            <Again value={version}>
            <layout.component less={view?.less} onConfig={(patch) => (layout.page && !layout.drafts ? editPage(patch) : change({ ...config, ...patch }))} paper={paper} table={table} tables={tables} name={view!.name} dirty={dirty} onVisit={(name, v, aim) => { if (aim) aimAt(db, name, v, aim); go(db, name, v) }}
              onShare={(patch, said) => { if (!view || !own || dirty) return change({ ...config, ...patch }); return api.updateView(view.id, { config: { ...saved, ...arrangement, ...patch } }).then(reload).then(() => say(`${said ? `${said}，` : ''}已存到「${view.name}」${view.mine ? '' : '，大家看到的都是這樣'}`, false), fail) }}
              onNewField={table.can.alter ? async (field) => { try { const { name } = await api.addField(table.name, field); await reload(); return name } catch (e) { fail(e as Error); return null } } : null}
              delivery={sending} onNewPlan={shared && canCreate ? () => setModal({ type: 'plan', into: true }) : null} onEdit={edit} onUndo={undo ? () => step(undo) : null} onNewChart={shared ? () => setModal({ type: 'layout', kind: 'chart', into: true }) : null} by={by!} fields={fields.filter((f) => f !== by)} query={{ config, search, version, within }}
              onOpen={(row) => { /* 手機上，上一件的提示會蓋住這一筆的按鈕。 */ if (phone) setNotice(null); setPanel({ row }) }} onAdd={(preset) => { if (phone) setNotice(null); setPanel({ row: null, preset: { ...chosenNow, ...preset } }) }}
              onChange={(row, values, done, next) => history.apply({ update: [{ id: row.id!, values, expect: Object.fromEntries(Object.keys(values).map((n) => [n, row.values[n] ?? null])) }] }).then(({ skipped }) => { if (skipped) return overtaken(rowTitle(table, row)); say(done); if (next) setNotice({ text: `${done}。${next.why}`, undo: true, also: next }); refresh() }, fail)}
              onNewList={async (into, name, filter) => {
                const list = await api.createView(into, 'grid', name, { ...emptyConfig(), filters: [filter] })
                await saveTiles((now) => ({ tiles: [...now.tiles ?? [], { table: into, view: list.id, list: true }] }))
                say('放進來了，也存在表格名稱下面，之後點得到', false)
              }}
              widths={arrangement.widths} onWidths={(w) => arrange({ widths: w })} onTrouble={setError} onReload={reload} onWriting={(done) => { void history.track(done); queue.last = queue.last.then(() => done) }}
              onWritten={(undo, text) => { history.record(undo); if (text) say(text, !!undo); else setError(''); if (undo?.remove?.length || undo?.restore?.length) refresh() }}
              onShift={(update, done, also) => history.apply({ update }).then(({ skipped }) => { say(done + leftOut(skipped)); if (also && !skipped) setNotice({ text: done, undo: true, also }); refresh() }, fail)} />
            </Again>
          </AddOption>
        ) : <div className="empty"><h2>這個{layout.label}原本使用的欄位{table.partial ? '沒有開放給你' : '已經不能用了'}</h2><p>請在上方選擇「{layout.by}」。</p></div>)}
        {isForm && (
          <FormView key={formed} keeper={own} table={table} view={view}
            onSubmit={async (values) => { const row = await api.insert(table.name, values, undefined, view!.id); if (row.id) history.record({ remove: [row.id] }); return row }}
            onWithdraw={table.can.delete && table.restorable ? (row) => history.apply({ remove: [row.id!] }) : null} />
        )}
        {!layout && !isForm && page && (
          <AddOption value={table.can.alter ? addOption : null}>
            {cards ? (
              <Cards foot={<>{pager}{offers}{careAt === 'foot' && careLine}</>} filtered={config.filters.length > 0 || !!search.trim()} sortedByGroup={config.sorts.some((s) => s.field === groupBy[0]?.name)} table={table} fields={fields} page={page} terms={searchTerms(search)} arrangement={arrangement}
                groupBy={groupBy} onToggleGroup={toggleGroup} due={due}
                checked={checked} onCheckAll={!group && total > page.rows.length && total <= MAX_CHANGES ? () => { chooseAll().catch(fail) } : null} total={total}
                onCheck={(picking || checked.size > 0) && table.primaryKey && (table.can.update || table.can.delete) ? check : null} onHold={pickable ? check : null}
                onOpen={(row) => { /* 上一筆的提示會蓋住這一筆下面的按鈕。 */ if (phone) setNotice(null); openRow(row) }} onAddField={() => setModal({ type: 'field', field: null })} wanted={new Set([...added, ...config.filters.map((f) => f.field), ...sorts.map((s) => s.field)])} />
            ) : <Grid filtered={config.filters.length > 0 || !!search.trim()} narrow={panel !== null} brief={!!folded && groupBy.length > 0} table={table} fields={folded && groupBy.length ? byTotal(fields, totals, page.groups.some((g) => g.open)) : fields} page={page} terms={searchTerms(search)} offset={offset}
              groupBy={groupBy} onToggleGroup={toggleGroup}
              due={due}
              arrangement={arrangement} onArrange={arrange} onMoveField={moveField} onAdd={(preset, labels) => setPanel({ row: null, preset, labels })} canAppend={table.can.insert && !needsForm && lastPage}
              checked={checked} onCheckAll={!group && total > page.rows.length && total <= MAX_CHANGES ? () => { chooseAll().catch(fail) } : null} onCheck={check} onRange={(ids) => setRanged((now) => (ids.length || now.length ? ids : now))} onSave={saveCell} onSettle={payOff} onClear={clear} onFixed={(f) => setError(`${whyFixed(f)}。`)} onPaste={paste} unplaced={notice?.next && 'cells' in notice.next ? notice.next.cells : undefined}
              onError={(m) => setError(m)} onOpen={openRow} onDuplicate={duplicate} added={arrived} onContinue={series ? () => setModal({ type: 'series' }) : null} onDelete={askRemove}
              onAddField={() => setModal({ type: 'field', field: null })} aim={openId} aimField={openField}
              onSort={(f, desc) => change({ ...config, sorts: [{ field: f.name, desc }] })} fresh={fresh} onLook={shared ? (field) => setModal({ type: 'look', field }) : null} onMark={shared ? (field) => setModal({ type: 'marks', field }) : null} onHide={(f) => { change({ ...config, hidden: [...config.hidden, f.name] }); setTool('hide') }}
              gains={gains} onGain={(g) => gain(g.action)}
              onChangeAll={table.can.update && table.primaryKey && total > 0 && total <= MAX_CHANGES ? (field) => { fillAll(field).catch(fail) } : null}
              onPart={!only && table.can.update && table.can.alter && table.primaryKey ? (field) => setModal({ type: 'part', field }) : null}
              onMade={makeable ? (field) => setModal({ type: 'make', field }) : null}
              onHowMade={table.can.alter && table.can.update ? (field) => setModal({ type: 'howMade', id: field.ai!.id }) : null}
              onReplace={!only && table.can.update && table.primaryKey ? (field) => setModal({ type: 'replace', field }) : null}
              onFilter={(f) => { change({ ...config, filters: [...config.filters.filter((x) => x.field !== f.name), newFilter(f)] }); setTool('filter') }}
              onGroup={(f) => { change({ ...config, group: f.name, subgroup: undefined }); setTool('group') }}
              onBring={table.can.alter && table.primaryKey ? (field) => setModal({ type: 'field', field: null, bringing: field.name }) : null}
              onConnect={table.can.alter && tables.some((t) => t !== table && t.primaryKey && t.labelField) ? (field) => setModal({ type: 'field', field, connect: { to: '' } }) : null}
              onRelease={table.can.alter ? (field) => setModal({ type: 'field', field, connect: { to: '', typed: true } }) : null}
              onSplit={splittable ? (field) => setModal({ type: 'split', field }) : null}
              onSpread={splittable && !tables.some((t) => t.fields.some((f) => f.cell?.table === table.name)) ? (field) => setModal({ type: 'spread', field }) : null}
              onNextCell={table.can.alter ? (field, next, rest) => { if (rest?.length) addYear(field, rest); else if (next) addCell(field, next); else setModal({ type: 'field', field: null }) } : null}
              onUnspread={table.can.alter ? (field) => setModal({ type: 'unspread', field }) : null}
              onGate={gateable ? (field) => setModal({ type: 'gate', field }) : null}
              onNote={table.can.alter ? (field) => setModal({ type: 'notes', field }) : null}
              onRules={table.can.alter && table.primaryKey ? (field) => setModal({ type: 'rules', field }) : null} onDeleteField={(field) => setModal({ type: 'field', field, remove: true })} onTellField={(field) => setModal({ type: 'field', field, remove: true, tell: true })} onEditField={(field) => setModal({ type: 'field', field: table.fields.find((f) => f.name === field.lookup?.link) ?? field })} />}
          </AddOption>
        )}
        {!layout && !isForm && page?.total === 0 && (search.trim() || config.filters.length > 0) && (
          <div className="none-found" role="status">
            <p>{search.trim() ? `${table.limit ? '在你看得到的部分，' : ''}沒有找到「${search.trim()}」。${config.filters.length ? '目前還有篩選條件，可能把它藏起來了。' : '可以少打幾個字，或換個說法。'}` : '沒有符合篩選條件的資料。'}</p>
            {/^(壽星|生日|(這個|本|下個)月(的)?(壽星|生日))$/.test(search.trim()) && table.fields.filter((f) => OPS[f.kind].includes('during') && /生日|出生/.test(f.name)).map((f) => (
              <button key={f.name} onClick={() => gain({ type: 'look', filters: [{ field: f.name, op: 'during', value: ANNUALS[/^下/.test(search.trim()) ? 1 : 0]! }], by: f.name })}>只看{/^下/.test(search.trim()) ? '下個月' : '這個月'}生日的</button>
            ))}
            {PERIODS.includes(search.trim()) && table.fields.filter((f) => OPS[f.kind].includes('during')).map((f) => (
              <button key={f.name} onClick={() => { setSearch(''); change({ ...config, filters: [...config.filters, { field: f.name, op: 'during', value: search.trim() }] }) }}>只看「{f.name}」是{search.trim()}的</button>
            ))}
            {checkable && search.trim().split(/[\s,，、;；]+/).length > 2 && <button className="primary" onClick={() => { setSearch(''); onPasteData(search.trim().split(/[\s,，、;；]+/).join('\n'), 'check') }}>核對這 {search.trim().split(/[\s,，、;；]+/).length} 個，看誰在、誰不在</button>}
            {search.trim() && onFind && <button onClick={() => onFind(search.trim())}>到所有表格找「{search.trim()}」，寫法很像的也會列出來</button>}
            {search && <button onClick={() => { setSearch(''); setOffset(0) }}>清除搜尋</button>}
            {config.filters.length > 0 && <button onClick={() => { change({ ...config, filters: [] }); setTool(null) }}>不篩選，看全部</button>}
            {search.trim() && <TellMissing key={search} tables={tables} table={table} text={search.trim()} />}
          </div>
        )}
        {panel && (
          <AddOption value={table.can.alter ? addOption : null}>
          <RecordPanel aim={panel.row && panel.row.id === openId ? openField : undefined} onAddField={table.can.alter && panel.row ? () => { reopen.current = panel.row; setPanel(null); setModal({ type: 'field', field: null }) } : undefined} onEditField={table.can.alter && panel.row ? (field) => { reopen.current = panel.row; setPanel(null); setModal({ type: 'field', field }) } : undefined} order={ordered} key={panel.row ? `${panel.row.id} ${panel.showHistory}` : `new ${JSON.stringify(panel.preset)}`} manager={manager} table={table} row={panel.row} preset={panel.preset} more serial={!panel.row && serial ? { field: serial.field, at: (values) => { const code = codeFor(serial, values); return code && codeAt(code) } } : undefined} presetLabels={panel.labels} showHistory={panel.showHistory} done={panel.row?.id && next ? { text: next, run: () => setModal({ type: 'next', rows: [panel.row!] }) } : null} reply={panel.settle} link={(row) => linkTo(db, table.name, row.id!)} onClose={closePanel} onNext={following ? openNext : undefined} like={like ? JSON.parse(like) : undefined} onDelete={() => askRemove([panel.row!])}
            onRecent={() => setModal({ type: 'recent' })} onRelated={(text) => {
              say(text, false); refresh()
              // 統計的欄位也跟著變，不必重新打開。
              if (panel.row?.id) api.query(table.name, { match: 'all', filters: [{ field: table.primaryKey!, op: 'is', value: panel.row.id }], sorts: [], search: '', offset: 0, limit: 1 }).then(({ rows: [row] }) => setPanel((p) => (p && row && p.row?.id === row.id ? { ...p, row } : p)), fail)
            }} onRevert={(values, done) => { history.apply({ update: [{ id: panel.row!.id!, values }], revive: true }).then(({ rows: [row] }) => { setPanel((p) => p && row ? { ...p, row } : p); say(done); refresh() }, fail) }}
            onSave={async (values, told) => {
              let twin: Awaited<ReturnType<typeof findTwin>> = null
              // 上一個動作的提示會蓋住這裡的錯誤訊息。
              setNotice(null)
              let kept = panel.row!
              if (panel.row) {
                const { id } = panel.row, was = panel.row.values
                const { rows, skipped } = await history.apply({ update: [{ id: id!, values, expect: Object.fromEntries(Object.keys(values).map((n) => [n, was[n] ?? null])) }] })
                if (skipped) {
                  const { rows: [latest] } = await api.query(table.name, { match: 'all', filters: [{ field: table.primaryKey!, op: 'is', value: id! }], sorts: [], search: '', offset: 0, limit: 1 })
                  if (!latest) throw new Error('這筆資料剛被刪除，沒有存進去。')
                  setPanel((p) => p && { ...p, row: latest })
                  const changed = table.fields.filter((f) => f.name in values && (latest.values[f.name] ?? null) !== (was[f.name] ?? null))
                  throw new Error(`還沒存。你填寫的時候，同事改了${changed.map((f) => `「${f.name}」，現在是「${display(f, latest) || '空白'}」`).join('；')}。要用你填的，再按一次「儲存」。`)
                }
                kept = rows[0] ?? kept
                // 文字與數字每一筆多半不同，只記得選的、勾的和日期。
                const again = Object.entries(values).filter(([n, v]) => v !== null && v !== '' && table.fields.some((f) => f.name === n && ['select', 'multi', 'person', 'checkbox', 'date'].includes(f.kind)))
                if (again.length) setLikes((now) => [...now, { values: JSON.stringify(Object.fromEntries(again.sort(([a], [b]) => (a < b ? -1 : 1)))), at: Date.now() }])
                // 本人自己改好，就等於確認過了。
                if (mine.some((r) => r.id === panel.row!.id)) await api.answerAsk(table.name, { row: panel.row.id!, ok: true, note: '' })
                if (table.labelField && table.labelField in values) renamed(table.labelField, rows[0]!, '已儲存，')
                if (!panel.settle) warnTwin(rows[0]!, Object.keys(values)).catch(() => {})
                else twin = await findTwin(rows[0]!, Object.keys(values)).catch(() => null)
              }
              else {
                // 填寫的這段時間同事可能也新增了一筆，存的時候由伺服器再看一次編到幾號。
                const next = codeFor(serial, values), given = serial && next && values[serial.field] === codeAt(next) ? codeAt(next) : null
                const created = await api.insert(table.name, values, given ? numberingOf(serial!.field, next!) : undefined)
                if (!created.id) return say('')
                const code = given && String(created.values[serial!.field] ?? '')
                const moved = code !== given ? `。${given} 剛被同事用掉了，這一筆是 ${code}` : ''
                history.record({ remove: [created.id!] })
                setFresh(created.id)
                // 沒有排序時新的在最後面，帶過去看。
                if (!layout && !cards && !sorts.length && !group && !search.trim() && !filters.length) setOffset(Math.floor(items / PAGE) * PAGE)
                refresh()
                const hidden = !layout && (filters.length > 0 || search.trim()) && !(await api.query(table.name, { match, filters, within: [{ field: table.primaryKey!, op: 'is', value: created.id! }], sorts: [], search, offset: 0, limit: 1 }).then((p) => p.total > 0, () => true))
                const left = await stockLeft(api, table, tables, created).catch(() => '')
                return say(`已新增「${rowTitle(table, created)}」${left}${moved}${hidden ? '。和目前的篩選或搜尋不符，所以沒有列出來' : ''}`)
              }
              refresh()
              // 從大家的回覆打開的：改好就結案，回到名單繼續下一位。
              if (panel.settle) {
                await api.settleAsk(table.name, panel.row.id!)
                say('已儲存，這則回覆也處理好了')
                return setModal({ type: 'askPeople', note: twin ? { text: `改好了，不過${twin.text}，請再看一下對不對。`, row: twin.other } : undefined })
              }
              const back = backFrom(table.name, panel.row!.id!), left = back && draftsNow().filter((d) => d.db === db && d.table !== table.name).at(-1)
              if (left) { returning.current = left; return }
              say(savedText(rowTitle(table, kept), table.fields.filter((f) => f.name in values), kept) + (told ? `，也告訴 ${told} 已經處理好了` : ''), true, told ? { text: '回「要處理的」', href: todoHref(db) } : undefined)
            }} />
          </AddOption>
        )}
      </div>
      {/* 選了幾筆時，最下面那一列留給那幾筆的動作，建議另外放一列。 */}
      {checked.size > 0 && !(phone && cards) && offers}
      {/* 報告與跨表沒有下面那一排的工具，只放由誰負責。 */}
      {low && layout?.page && <footer className="status"><div className="about">{careLine}</div></footer>}
      {!isForm && !layout?.page && <footer className="status">
        {checked.size > 0 ? (
          <span className="selected-rows" role="status"><span className="picked-count">已選取 {checked.size.toLocaleString()} 筆{pickedSum && <small>「{pickedSum.name}」合計 <strong>{pickedSum.text}</strong></small>}{pickedNote && <small>{pickedNote}</small>}</span>
            {rangeOffer}
            {total > checked.size && total <= MAX_CHANGES && page!.rows.every((r) => r.id && checked.has(r.id)) && <button onClick={() => { chooseAll().catch(fail) }}>選取全部 {total.toLocaleString()} 筆</button>}
            {table.can.update && <button className="primary" onClick={() => (settled ? changeChosen() : setModal({ type: 'bulk', rows: chosen() }))}>一起修改</button>}
            {table.can.update && settled && !settled.paid.readonly && <button onClick={() => changeChosen(settled.paid)}>登記繳清</button>}
            {table.can.update && table.can.delete && table.restorable && checked.size > 1 && checked.size <= 10 && <button onClick={() => setModal({ type: 'merge', rows: chosen() })}>合併成一筆</button>}
            {pair && <button onClick={() => { swapPair(pair).catch(fail) }}>對調「{pair.field.name}」</button>}
            <button onClick={() => void downloadChosen()}>下載這 {checked.size.toLocaleString()} 筆</button>
            {copyable && checked.size <= 1000 && <button onClick={() => setModal({ type: 'copy', rows: chosen() })}>複製成新的</button>}
            {relocatable && <button onClick={() => setModal({ type: 'relocate', rows: chosen() })}>搬到另一個資料庫</button>}
            {next && (view?.config.remind || repeating(table, dueBy)!.last || repeating(table, dueBy)!.period || renews(table, repeating(table, dueBy)!)) && <button data-use="next" title={`${next}：把「${repeating(table, dueBy)!.next.name}」往後排`} onClick={() => setModal({ type: 'next', rows: chosen() })}>「{repeating(table, dueBy)!.next.name}」排下一次</button>}
            {table.can.delete && <button className="danger" title={table.restorable ? '刪除後可以復原' : undefined} onClick={() => askRemove(chosen())}>刪除 {checked.size} 筆{table.restorable && <small aria-hidden>可復原</small>}</button>}
            <button className="link" onClick={() => { setChecked(new Set()); setPicking(false) }}>取消選取</button></span>
        ) : page && !beside && <span>共 {total.toLocaleString()} 筆{table.limit ? <span className="hint" title={limitText(table)}>。管理者設定你只看得到部分資料</span> : partly.length > 0 && <span className="hint partial">。{partly.map((f) => `「${f.name}」`).join('、')}只算你看得到的資料</span>}</span>}
        {low && !checked.size && <div className="about"><LinkedRow db={db} table={table} tables={tables} onMap={onMap} />{careLine}</div>}
        {!checked.size && rangeOffer}
        {!(phone && cards) && !checked.size && offers}
        {!checked.size && !notice && <SavedMark />}
        {/* 視窗或側邊開著時不說，關掉就會自己換上。 */}
        {news && !panel && !modal && !adding && <button className="link news" onClick={() => { setNews(false); void reload(); refresh() }}>有新的內容，按這裡更新</button>}
        {/* 手機上勾了以後，下面留給那幾筆的動作。 */}
        {!beside && !(phone && checked.size > 0) && add(false)}
        {pickable && (!phone || choosing) && <button className="link" onClick={() => setPicking(!picking)}>{picking ? '不選了' : '選取'}</button>}
        {!layout && phone && !cards && <button className="link" onClick={() => showCards(true)}>改看卡片</button>}
        {!(phone && cards) && pager}
      </footer>}
      {notice && (
        <p className="toast" data-tap={phone || undefined} role="status" onClick={(e) => { /* 手機上按一下訊息就收起來，不必對準小小的 ✕。 */ if (phone && !(e.target as Element).closest('button, a')) setNotice(null) }}><Said text={notice.text} />{typeof notice.undo === 'function'
          ? <button className="link" onClick={() => { const back = notice.undo as () => Promise<unknown>; setNotice(null); back().then(reload).then(refresh).catch((e: Error) => setError(e.message)) }}>復原</button>
          : notice.undo && undo && <button className="link" onClick={() => step(undo)}>復原</button>}
          {notice.review && <button className="link" onClick={() => { setNotice(null); setModal({ type: 'recent' }) }}>只改回其中幾筆</button>}
          {notice.redo && redo && <button className="link" onClick={() => step(redo)}>不要復原</button>}
          {notice.also && <button className="link" onClick={() => { const { update, done } = notice.also!; setNotice(null); history.apply({ update }).then(({ skipped }) => { say(done + leftOut(skipped)); refresh() }, fail) }}>{notice.also.text}</button>}
          {notice.next && !('copy' in notice.next) && ('href' in notice.next ? <a className="link" href={notice.next.href}>{notice.next.text}</a>
            : <button className="link" data-fill={(notice.next as { fill?: boolean }).fill || undefined} onClick={() => { const { run } = notice.next as { run: () => Promise<void> }; setNotice(null); run().catch(fail) }}>{notice.next.text}</button>)}
          {notice.next && 'copy' in notice.next && <button className="link" onClick={() => { if (copyToClipboard((notice.next as { copy: string }).copy)) say('連結已複製，貼給同事就可以了', false) }}>{notice.next.text}</button>}
          {notice.other && <>或<button className="link" onClick={() => { const { run } = notice.other!; setNotice(null); run().catch(fail) }}>{notice.other.text}</button></>}
          {notice.gain && <button className="link" data-use="gain" title={notice.gain.why} onClick={() => gain(notice.gain!.action)}>{notice.gain.text}</button>}
          <button className="icon" aria-label="關閉訊息" onClick={() => setNotice(null)}>✕</button></p>
      )}
      {modal?.type === 'next' && <NextDialog table={table} by={dueBy} rows={modal.rows} place={`${db}/${table.name}`} onClose={() => setModal(null)} onSave={async (update, text) => {
        await history.apply({ update })
        setChecked(new Set())
        setPanel(null)
        setNotice({ text, undo: true, review: update.length > 1 })
        refresh()
      }} />}
      {modal?.type === 'merge' && <MergeDialog table={table} rows={modal.rows} onClose={() => setModal(null)} onSave={async (keep, remove, values, name) => {
        const all = [keep, ...remove]
        const { undo } = await api.mergeRows(table.name, { keep: keep.id!, remove: remove.map((r) => r.id!), values, seen: Object.fromEntries(all.map((r) => [r.id!, r.values])) }).catch(async (e: Error) => {
          // 挑的時候同事改了內容：換成新的內容再讓人挑一次，不直接蓋掉。
          const { rows: now } = await api.query(table.name, { match: 'any', filters: all.map((r) => ({ field: table.primaryKey!, op: 'is' as const, value: r.id! })), sorts: [], search: '', offset: 0, limit: all.length })
          const latest = modal.rows.flatMap((r) => now.find((n) => n.id === r.id) ?? [])
          const changed = latest.flatMap((r) => { const was = modal.rows.find((x) => x.id === r.id)!; return table.fields.filter((f) => f.name in values && String(r.values[f.name] ?? '') !== String(was.values[f.name] ?? '')).map((f) => `「${f.name}」改成「${display(f, r) || '空白'}」`) })
          if (latest.length < all.length || !changed.length) throw e
          setModal({ type: 'merge', rows: latest })
          throw new Error(`還沒合併。你在挑的時候，同事把${changed.join('、')}。請再看一次要留哪個。`)
        })
        history.record(undo)
        setChecked(new Set())
        setFresh(keep.id)
        say(`已合併成「${name}」，少了 ${remove.length} 筆重複的`)
        refresh()
      }} />}
      {modal?.type === 'lowest' && <LowestDialog by={modal.by} price={modal.price} limits={modal.limits} onClose={() => setModal(null)} onPick={(fits, said) => { setModal(null); pickLowest(modal.by, modal.price, fits, said).catch(fail) }} />}
      {modal?.type === 'copy' && <AddOption value={table.can.alter ? addOption : null}><CopyDialog table={table} rows={modal.rows} onClose={() => setModal(null)} onSave={addMany} /></AddOption>}
      {modal?.type === 'series' && <SeriesDialog table={table} onClose={() => setModal(null)} onSave={addMany} />}
      {modal?.type === 'fill' && <FillDialog table={table} field={modal.field} rows={modal.rows} onOther={() => setModal({ type: 'bulk', rows: modal.rows, field: modal.field })} onClose={() => setModal(null)}
        onSave={async (update) => { const { skipped } = await history.apply({ update }); say(`已填好 ${(update.length - (skipped ?? 0)).toLocaleString()} 筆的「${modal.field.name}」${leftOut(skipped)}`); refresh() }} />}
      {modal?.type === 'bulk' && <AddOption value={table.can.alter ? addOption : null}><BulkDialog table={table} rows={modal.rows} first={modal.field} adding={modal.name} settling={modal.settle} fields={ordered.filter((f) => !f.readonly && !f.primaryKey)} onClose={() => setModal(null)}
        onSave={async (changed, update, kept, added) => {
          if (added) await api.addField(table.name, { name: added, kind: 'text' })
          const { rows: done } = await history.apply({ update })
          // 說改好的時候，畫面上就要是新的內容。
          const fresh = new Map(done.map((r) => [r.id, r]))
          setPage((p) => p && { ...p, rows: p.rows.map((r) => ({ ...r, ...fresh.get(r.id!) })) })
          if (added) await reload()
          const missed = update.filter((u) => !done.some((r) => r.id === u.id)).map((u) => rowTitle(table, modal.rows.find((r) => r.id === u.id)!))
          if (kept) {
            // 用存好的那一份，算出來的欄位才是新的。
            setFar(modal.rows.map((r) => fresh.get(r.id!) ?? r))
          } else {
            setChecked(new Set()); setPicking(false)
            // 改掉的內容就是剛才搜尋的，留著會變成一張空表；搜尋別欄的就留著，才看得到改好的樣子。
            const words = searchTerms(search).map((w) => w.toLowerCase())
            if (modal.rows.some((r) => changed.some((f) => { const was = display(f, r).toLowerCase(); return words.some((w) => was.includes(w)) }))) setSearch('')
          }
          // 篩著舊的內容，改完會變成一張空表，看起來像資料不見了；自己臨時加的條件換成「剛改的這幾筆」，存好的畫面不動。
          const by = changed.length === 1 && !update[0]?.expect && new Set(update.map((u) => u.values[changed[0]!.name])).size > 1 ? changed[0]!.name : undefined
          const mark = added && !by ? String(update[0]?.values[added] ?? '') : ''
          const old = config.filters.filter((f) => changed.some((c) => c.name === f.field) && !saved.filters.some((s) => JSON.stringify(s) === JSON.stringify(f)))
          if (old.length) { holding.current = kept; change({ ...config, match: 'all', filters: [{ field: table.primaryKey!, op: 'oneOf', value: modal.rows.map((r) => r.id!).join('、') }] }); setTool(null) }
          say(`已改好 ${done.length} 筆的${changed.map((f) => `「${f.name}」`).join('、')}${old.length ? `，現在只列出這 ${modal.rows.length.toLocaleString()} 筆` : config.filters.some((f) => changed.some((c) => c.name === f.field)) ? '。不再符合篩選的，已經不在這個畫面上' : ''}${missed.length ? `。${missed.slice(0, 3).map((t) => `「${t}」`).join('')}${missed.length > 3 ? `等 ${missed.length} 筆` : ''}剛被別人改過，沒有動` : ''}`, true,
            // 新增一欄做記號，多半接著就要一份只有這幾筆的清單。
            by ? { text: `照「${by}」分開看`, stay: true, run: async () => gainNow.current({ type: 'cross', field: by }) } : mark && !old.length ? { text: `只看標了「${mark}」的`, run: async () => { change({ ...config, match: 'all', filters: [...config.filters, { field: added!, op: 'is', value: mark }] }); setTool('filter') } } : undefined)
          refresh()
        }} /></AddOption>}
      {printing && <PrintSheet {...printing} table={table} fields={fields} arrangement={arrangement} notices={[...signs.map((s) => `${s.table === table.name ? '' : `「${s.table}」：`}${s.sign.text}`), ...(table.limit ? ['只印出印的人看得到的部分，不是全部'] : []), ...(partly.length ? [`${partly.map((f) => `「${f.name}」`).join('、')}只算印的人看得到的資料`] : [])]} onDone={() => setPrinting(null)} />}
      {modal?.type === 'cross' && <CrossDialog title={`${table.name}：${modal.title}`} by={table.fields.find((f) => f.name === modal.by)!} sub={table.fields.find((f) => f.name === modal.sub)!} unit={unitOf(table)} groups={modal.groups} onClose={() => setModal(null)} onSave={shared ? () => setModal({ type: 'layout', kind: 'chart', by: modal.by, cross: { split: modal.sub }, own: true }) : undefined} />}
      {modal?.type === 'print' && <PrintDialog name={table.labelField && !sorts.some((s) => s.field === table.labelField) ? table.labelField : null} order={sorts.map((s) => `「${s.field}」${sortLabel(table.fields.find((f) => f.name === s.field)!.kind, s.desc)}`).join('，再依')} fields={fields} items={items} total={total} folded={!!group && !!config.folded} people={unitOf(table) === '人'} by={group ?? ''} onClose={() => setModal(null)} onPrint={printAll} />}
      {modal?.type === 'part' && <PartDialog table={table} field={modal.field} onClose={() => setModal(null)} onSave={async (rows, parts) => {
        const from = modal.field.name, added = parts.filter((p) => p.name !== from)
        for (const p of added) await api.addField(table.name, { name: p.name, kind: p.kind })
        const { rows: cut, skipped } = await history.apply({ update: rows.map((r, i) => ({ id: r.id!, values: Object.fromEntries(parts.map((p) => [p.name, p.values[i] ?? null])), expect: { [from]: r.values[from] ?? null } })) })
        const names = ordered.map((f) => f.name)
        await reload()
        // 先把拆好的內容放上去，不然要等重新查完，看起來像沒拆成功。
        const by = new Map(cut.map((r) => [r.id, r]))
        setPage((p) => p && { ...p, rows: p.rows.map((r) => ({ ...r, ...by.get(r.id!) })) })
        // 新的欄位放在原本那一欄旁邊，才看得出是從哪裡拆出來的。
        arrange({ order: names.toSpliced(names.indexOf(from) + 1, 0, ...added.map((p) => p.name)) })
        say(`「${from}」拆好了${added.length ? `，新的內容放在${added.map((p) => `「${p.name}」`).join('、')}` : ''}${leftOut(skipped)}`)
        refresh()
      }} />}
      {modal?.type === 'hand' && !modal.field.readonly && <HandOver name={modal.name} since={modal.since} tables={tables} places={[{ table, field: modal.field }]} onClose={() => setModal(null)} onDone={(text, undo) => {
        // 篩的是原本那個人，留著會只剩沒換的幾筆。
        setDraft(null); setTool(null); setOffset(0)
        say(text, undo ? () => undo().then(() => { void reload(); refresh() }) : false)
        void reload(); refresh()
      }} />}
      {modal?.type === 'replace' && <ReplaceDialog table={table} field={modal.field} dropped={modal.dropped} onClose={() => setModal(null)} onSave={async (field, rows, value, text, unused) => {
        await history.apply({ update: rows.map((r) => ({ id: r.id!, values: { [field.name]: value }, expect: { [field.name]: r.values[field.name] ?? null } })), ...(unused.length && { same: field.name }) })
        if (unused.length) {
          await api.changeField(table.name, field.name, { options: field.options!.filter((o) => !unused.includes(o)).map((o) => ({ name: o, was: o })) })
          await reload()
        }
        say(text)
        refresh()
      }} />}
      {modal?.type === 'import' && <ImportDialog reload={reload} into={table} db={db} manager={manager} onClose={() => setModal(null)} onDone={async (r) => {
        history.record(r.undo ?? null)
        const { merge, linked = [] } = r
        for (const l of linked) recordFor(db, l.table, { remove: l.ids })
        const also = linked.map((l) => `，也在「${l.table}」加了 ${l.ids.length.toLocaleString()} 筆`).join('')
        say(merge ? `${mergeText(merge)}${also}` : `已匯入 ${r.rows.toLocaleString()} 筆${also}`, !!r.undo, linked[0] && { text: `打開「${linked[0].table}」`, href: tableHref(db, linked[0].table) })
        refresh()
      }} />}
      {modal?.type === 'field' && <FieldDialog split={split} onMake={makeable ? (field) => setModal({ type: 'make', field }) : null} table={table} tables={tables} seen={page?.rows} field={modal.field} naming={modal.name} computing={modal.computing} bringing={modal.bringing} connect={modal.connect} remove={modal.remove} tell={modal.tell} onClose={() => { setModal(null); if (reopen.current && !modal.field) setTimeout(() => { reopen.current = null }) }}
        // 卡片不列出空白的欄位，要另外說已經加好了。
        onDone={async (connected, released, to, back) => { if (connected) setPage(null); if (released) await api.decline(table.name, releasedKeys({ ...modal.field!, name: back?.field ?? modal.field!.name }, table.fields.filter((f) => f.lookup?.link === modal.field!.name).map((f) => f.name))).catch(() => {}); if (connected) forgetFor(db, table.name); else if (!modal.field) before.current = table.fields.map((f) => f.name); if (back) recordFor(db, table.name, { link: back }); await reload(); if (reopen.current) setPanel({ row: reopen.current }); if (connected) say(connected, !!back, to && countIn(to.table, to.field), to && moneyIn(table) && countIn(to.table, to.field)?.text.endsWith('各有幾筆') ? countIn(to.table, to.field, true) : undefined) }}
        onTold={(text) => { setModal(null); say(text, false) }}
        onRules={table.primaryKey ? (field) => setModal({ type: 'rules', field }) : null}
        onNote={table.can.alter && modal.field && !modal.field.primaryKey ? (field) => setModal({ type: 'notes', field }) : null}
        onLook={shared ? (field) => setModal({ type: 'look', field }) : null}
        onGate={gateable ? (field) => setModal({ type: 'gate', field }) : null}
        onYear={(detail, rest) => { setModal(null); addYear(table.fields.find((f) => f.cell?.table === detail && f.cell.value === rest[0]!.value)!, rest) }}
        onTidied={(field, tidied, many) => { (async () => {
          const to = new Map(tidied.map((t) => [t.from.trim().toLowerCase(), t.to]))
          const fix = (text: string) => (many ? text.split(/(\s*[、,，;；\n]\s*)/) : [text]).map((part) => to.get(part.trim().toLowerCase()) ?? part).join('')
          const update: NonNullable<Change['update']> = []
          for (let at = 0, total = 1; at < total; at += 500) {
            const p = await api.query(table.name, { match: 'all', filters: [{ field: field.name, op: 'notEmpty' }], sorts: [{ field: table.primaryKey!, desc: false }], search: '', offset: at, limit: 500 })
            total = p.total
            for (const r of p.rows) { const old = String(r.values[field.name] ?? ''), next = fix(old); if (next !== old) update.push({ id: r.id!, values: { [field.name]: next }, expect: { [field.name]: old } }) }
          }
          for (let at = 0; at < update.length; at += MAX_CHANGES) await history.apply({ update: update.slice(at, at + MAX_CHANGES) })
          say(`先改好 ${tidied.length.toLocaleString()} 種寫法，共 ${update.length.toLocaleString()} 筆。剩下的，下次再按「${field.name}」選「改成從另一張表挑選」`, update.length > 0)
          refresh()
        })().catch(fail) }}
        onMerged={(field, merged) => { (async () => {
          const update: NonNullable<Change['update']> = []
          for (const { from, to } of merged) {
            for (let at = 0, total = 1; at < total; at += 500) {
              const p = await api.query(table.name, { match: 'all', filters: [{ field: field.name, op: 'is', value: from }], sorts: [{ field: table.primaryKey!, desc: false }], search: '', offset: at, limit: 500 })
              total = p.total
              update.push(...p.rows.map((r) => ({ id: r.id!, values: { [field.name]: to }, expect: { [field.name]: from } })))
            }
          }
          for (let at = 0; at < update.length; at += MAX_CHANGES) await history.apply({ update: update.slice(at, at + MAX_CHANGES) })
          say(`${merged.map((m) => `「${m.from}」已併進「${m.to}」`).join('、')}，共改了 ${update.length.toLocaleString()} 筆`, update.length > 0)
          refresh()
        })().catch(fail) }}
        onDropped={(field, dropped) => { if (replaceable) api.chart(table.name, emptyConfig(), '', field.name, {}).then((d) => {
          const used = dropped.filter((o) => d.keys.some((k) => k.key === o))
          if (used.length) setModal((now) => now ?? { type: 'replace', field, dropped: used })
        }, () => {}) }} />}
      {modal?.type === 'make' && <MakeFieldsDialog table={table} field={modal.field?.name} onClose={() => setModal(null)} onMade={async ({ id, fields }) => {
        await reload(); refresh()
        say(`加好${fields.map((f) => `「${f}」`).join('')}了，接著請你的 AI 來填`, () => api.dropMade(table.name, id, true), { text: '複製給 AI 的話', run: async () => askAi({ fields }) })
      }} />}
      {modal?.type === 'howMade' && <HowMadeDialog onAsk={askAi} table={table} id={modal.id} onClose={() => setModal(null)} onReview={() => setModal({ type: 'review', id: modal.id })}
        onDone={() => { say('存好了。AI 填過的要重填一次', false); refresh() }}
        onLoose={async (p) => { await reload(); say(`${p.fields.map((f) => `「${f}」`).join('')}現在是一般的欄位，內容都留著`, false) }} />}
      {modal?.type === 'review' && <ReviewDialog table={table} id={modal.id} onClose={() => setModal(null)} onAccepted={async (done, more) => {
        history.record(done.undo); refresh()
        say(acceptedText(done), !!done.undo, more ? { text: '看下一批', run: async () => setModal({ type: 'review', id: modal.id }) } : undefined)
      }} />}
      {modal?.type === 'notes' && <NotesDialog table={table} field={modal.field?.name} onClose={() => setModal(null)} onDone={async () => { await reload(); say('說明已經儲存', false) }} />}
      {modal?.type === 'rules' && (
        <RulesDialog table={table} field={modal.field} start={modal.kind} onClose={() => setModal(null)} onDone={async (text, undo) => { await reload(); say(text, undo ?? false) }}
          onShow={(rows, sortBy, kind) => {
            setModal(null); setTool(null); setFixing({ field: modal.field, kind }); setSearch('')
            change({ ...config, match: 'any', group: undefined, hidden: config.hidden.filter((n) => !sortBy.includes(n)),
              filters: rows.map((r) => ({ field: table.primaryKey!, op: 'is', value: r.id! })), sorts: sortBy.map((field) => ({ field, desc: false })) })
          }} />
      )}
      {modal?.type === 'watch' && <WatchDialog db={db} table={table} onClose={() => setModal(null)} />}
      {modal?.type === 'automate' && <AutomationDialog table={table} tables={tables} owner={manager === null} onClose={() => setModal(null)} onDone={(text) => say(text, false)} />}
      {modal?.type === 'look' && <LookDialog table={table} field={modal.field} samples={page?.rows ?? []} onClose={() => setModal(null)} onDone={async () => { await reload(); say(`已改變「${modal.field.name}」的顯示方式，資料本身沒有變`, () => api.saveLook(table.name, modal.field.name, modal.field.look ?? {})) }} />}
      {modal?.type === 'marks' && <MarksDialog table={table} field={modal.field} onClose={() => setModal(null)} onDone={async (n) => { const was = table.marks; await reload(); say(n ? '已經上色，大家看到的都一樣' : '已經取消上色', () => api.saveMarks(table.name, was)) }} />}
      {modal?.type === 'relocate' && <RelocateDialog db={db} table={table} tables={tables} only={modal.rows?.flatMap((r) => r.id ?? [])} elsewhere={elsewhere} onClose={() => setModal(null)} onDone={reload} onOpen={go} />}
      {modal?.type === 'split' && <SplitDialog table={table} tables={tables} start={modal.start} field={modal.field?.name} onClose={() => setModal(null)} onDone={async (created, moved, back) => {
        forgetFor(db, table.name)
        if (back) recordFor(db, table.name, { split: back })
        await reload()
        const rest = moved.slice(1).map((n) => `「${n}」`)
        say(`整理好了，多了「${created}」這張表。要改${rest.length ? `${rest.slice(0, 2).join('、')}這些內容` : '名稱'}，到「${created}」改一次就好`, !!back, { text: `打開「${created}」`, href: `#${[db, created].map(encodeURIComponent).join('/')}` })
      }} />}
      {modal?.type === 'spread' && <SpreadDialog table={table} start={modal.start} field={modal.field?.name} onClose={() => setModal(null)} onDone={async (detail) => {
        await reload()
        say(`改好了，照原本的方式填就好。每一格也會自動存進「${detail}」`, () => api.unspread(table.name, detail), { text: '畫一張圖', run: async () => setModal({ type: 'layout', kind: 'chart' }) })
        // 對話框關掉後才開下一個，不然會被一起關掉。
        if (modal.draw) setTimeout(() => setModal({ type: 'layout', kind: 'chart' }))
      }} />}
      {modal?.type === 'unspread' && <UnspreadDialog table={table} detail={modal.field.cell!.table} onClose={() => setModal(null)} onDone={async () => { await reload(); say('改回原本的樣子了，內容都還在', false) }} />}
      {modal?.type === 'guide' && <GuideDialog db={db} table={table} tables={tables} onClose={() => setModal(null)} onGo={(type) => setModal({ type })} />}
      {modal?.type === 'readers' && <ReadersDialog db={db} onClose={() => setModal(null)} />}
      {modal?.type === 'recent' && <RecentDialog db={db} table={table} onClose={() => setModal(null)} onMyAi={onMyAi} onRevertImport={(r) => {
        history.record(r.undo)
        say([r.removed && `已刪除匯入的 ${r.removed.toLocaleString()} 筆`, r.reverted && `${r.removed ? '' : '已'}把 ${r.reverted.toLocaleString()} 筆改回原本的內容`].filter(Boolean).join('，')
          + (r.first ? `。${r.first.name ? `「${r.first.name}」的` : ''}「${r.first.field}」${r.cells > 1 ? `等 ${r.cells.toLocaleString()} 格` : ''}後來又改過，留著沒動` : '') + (r.changed ? `。匯入的有 ${r.changed.toLocaleString()} 筆後來又改過，留著沒刪` : '') + (r.linked ? `。有 ${r.linked.toLocaleString()} 筆還有別的資料連到，留著沒刪` : ''), !!r.undo)
        refresh()
      }} onRevert={async (update, remove) => { const { skipped } = await history.apply({ update, remove, revive: true }); say([update.length && `已把 ${update.length} 筆改回原本的內容`, remove.length && `${update.length ? '' : '已'}刪除新增的 ${remove.length} 筆`].filter(Boolean).join('，') + leftOut(skipped)); refresh() }} />}
      {modal?.type === 'past' && <PastDialog db={db} table={table} onClose={() => setModal(null)} />}
      {modal?.type === 'trash' && <TrashDialog table={table} keeper={manager === null} onClose={() => setModal(null)} restore={async (restore) => { const done = await history.apply({ restore, whole: true }); setNotice(null); refresh(); return done }} />}
      {confirming && (
        confirming.found.length
          ? <RemoveDialog table={table} tables={tables} {...confirming} onClose={() => setConfirming(null)} onConfirm={(change, along) => remove(confirming.rows, change, along)} />
          : <ConfirmDialog title={confirming.rows.length === 1 ? `刪除「${rowTitle(table, confirming.rows[0]!)}」？` : `刪除 ${confirming.rows.length} 筆資料？`}
            text="這張表的資料刪除後無法復原，連到它的其他資料可能也會一起刪除。" action="刪除" onClose={() => setConfirming(null)} onConfirm={() => remove(confirming.rows)} />
      )}
      {modal?.type === 'fields' && (
        <Dialog title={`「${table.name}」的欄位`} onClose={() => setModal(null)}>
          <ul className="field-list">{table.fields.filter((f) => !f.primaryKey && f.kind !== 'masked').map((f) => (
            <li key={f.name}><span className="ellipsis">{f.name}</span>
              <button aria-label={`修改「${f.name}」`} onClick={() => setModal({ type: 'field', field: table.fields.find((x) => x.name === (f.lookup?.link ?? f.name))! })}>修改</button>
              {whoSees && closable(table).includes(f) && <button aria-label={`誰看得到「${f.name}」`} onClick={() => { setModal(null); whoSees(f.name) }}>誰看得到</button>}
              {!f.lookup && (!f.readonly || !!f.formula || !!f.rollup) && <><button aria-label={`通知同事「${f.name}」要拿掉`} onClick={() => setModal({ type: 'field', field: f, remove: true, tell: true })}>先通知</button><button aria-label={`刪除「${f.name}」`} onClick={() => setModal({ type: 'field', field: f, remove: true })}>刪除…</button></>}</li>
          ))}</ul>
        </Dialog>
      )}
      {modal?.type === 'renameTable' && (
        <RenameTableDialog table={table} onClose={() => setModal(null)} onDone={async (name) => { await reload(); go(db, name, view?.id) }} />
      )}
      {modal?.type === 'plan' && <PlanDialog tables={tables} onClose={() => setModal(null)} onCreated={async (to, id) => {
        if (modal.into) await saveTiles((now) => ({ tiles: withChart(now.tiles ?? [], { table: to, view: id }) }))
        await reload()
        if (modal.into) return say('計畫放進這一頁了。按「改資料」，就能點每個月來調整', false)
        go(db, to, id)
      }} />}
      {modal?.type === 'layout' && modal.kind === 'across' && <NewAcrossDialog table={table} tables={tables} onClose={() => setModal(null)} onCreated={async (id, name, mine) => {
        arrive(db, table.name, null, `「${name}」已經存好，${mine ? '只有你看得到' : '大家都看得到'}`); await reload(); go(db, table.name, id)
      }} />}
      {modal?.type === 'layout' && modal.kind === 'wide' && <NewWideDialog table={table} onReload={reload} onClose={() => setModal(null)} onCreated={async (id, name, mine) => {
        arrive(db, table.name, null, `「${name}」已經存好，${mine ? '只有你看得到' : '大家都看得到'}`); await reload(); go(db, table.name, id)
      }} />}
      {modal?.type === 'layout' && modal.kind !== 'across' && modal.kind !== 'wide' && (
        <NewViewDialog key={drawn.name} table={drawn} kind={modal.kind} by={drawn === table ? modal.by : undefined} lane={modal.lane} cross={drawn === table ? modal.cross : undefined} measure={drawn === table ? modal.cross?.sum : drawnValue}
          about={modal.kind !== 'chart' ? undefined : details[0] ? (
            <fieldset className="fill-choice"><legend>要畫哪一種？</legend>
              <label className="toggle"><input type="radio" checked={drawn !== table} onChange={() => setModal({ ...modal, own: false })} />比較{spreadsOf(table)[0]!.columns.slice(0, 2).map((c) => `「${c.name}」`).join('、')}…每一{UNIT_WORD[periodOf(spreadsOf(table)[0]!.columns[0]!.name)?.unit ?? ''] ?? '個'}</label>
              <label className="toggle"><input type="radio" checked={drawn === table} onChange={() => setModal({ ...modal, own: true })} />用這張表的其他欄位</label></fieldset>
          ) : suggested ? <p className="notice">想比較{suggested.columns.slice(0, 2).map((c) => `「${c.field}」`).join('、')}…？<button type="button" className="link" onClick={() => setModal({ type: 'spread', start: suggested, draw: true })}>畫每一{UNIT_WORD[suggested.unit] ?? '個'}的比較</button></p> : undefined}
          config={drawn === table ? { ...config, remind: undefined, first: undefined, chart: undefined, timeline: undefined, tiles: undefined, note: undefined } : emptyConfig()} onClose={() => setModal(null)}
          into={modal.into ? view?.mine ? 'mine' : 'shared' : undefined}
          onCreated={async (id, name, mine) => {
            if (modal.into) {
              await saveTiles((now) => ({ tiles: withChart(now.tiles ?? [], { table: drawn.name, view: id }) }))
              return say(`「${name}」已經存好，也放進這一頁了`, false)
            }
            arrive(db, drawn.name, null, `「${name}」已經存好，${mine ? '只有你看得到' : '大家都看得到'}`); await reload(); go(db, drawn.name, id) }} />
      )}
      {modal?.type === 'askPeople' && <AskDialog note={modal.note && { text: modal.note.text, open: () => { const { row } = modal.note!; setModal(null); setPanel({ row }) } }} onInvite={onInvite && ((emails) => { setModal(null); onInvite({ emails, only: table.name, back: () => setModal({ type: 'askPeople' }) }) })} table={table} link={`${location.origin}${location.pathname}#${[db, table.name].map(encodeURIComponent).join('/')}`} onClose={() => setModal(null)}
        onChanged={async (text) => { await reload(); if (text) say(text, false) }} onApply={async (fixes) => {
          const { rows, skipped } = await history.apply({ update: fixes.map((f) => ({ id: f.row, values: Object.fromEntries(f.changes.map((c) => [c.field, c.after])), expect: Object.fromEntries(f.changes.map((c) => [c.field, c.before])) })) })
          if (skipped) { refresh(); throw new Error('有幾筆剛被別人改過，沒有動。請重新看一次再改。') }
          for (const f of fixes) await api.settleAsk(table.name, f.row)
          say(`已照${fixes.length === 1 ? `「${fixes[0]!.label}」說的` : ` ${fixes.length} 筆回覆`}改好`); refresh()
          const twins = await Promise.all(rows.slice(0, 20).map((row) => findTwin(row, fixes.find((f) => f.row === row.id)?.changes.map((c) => c.field) ?? []).then((t) => t && { text: `${rowTitle(table, row)}改好了，不過${t.text}，請再看一下對不對。`, row: t.other }, () => null)))
          setModal({ type: 'askPeople', note: twins.find((t) => t) ?? undefined })
        }} onOpenRow={(id, note) => { api.query(table.name, { match: 'all', filters: [{ field: table.primaryKey!, op: 'is', value: id }], sorts: [], search: '', offset: 0, limit: 1 }).then(({ rows: [row] }) => { setModal(null); if (row) setPanel({ row, settle: note }) }, fail) }} />}
      {modal?.type === 'myRows' && mine.length > 0 && <MyRowsDialog table={table} rows={mine} onClose={() => setModal(null)} onAnswered={(text) => say(text, false)}
        onEdit={table.can.update ? (row) => { setModal(null); setPanel({ row }) } : null} />}
      {modal?.type === 'gate' && <GateDialog table={table} field={modal.field?.name} onClose={() => setModal(null)} onDone={async (text) => { await reload(); say(text, false) }} />}
      {modal?.type === 'sign' && <SignDialog table={table} tables={tables} onClose={() => setModal(null)} onDone={async (text) => { await reload(); say(text, false) }} />}
      {modal?.type === 'hand-draft' && <HandDraft table={table.name} days={stale?.days ?? 0} me={me} onClose={() => setModal(null)} onDone={async () => { setModal(null); await reload(); say('已經換人負責', false) }} />}
      {modal?.type === 'stage' && <StageDialog table={table} stale={stale} onHand={manager === null ? () => { leaveStage(); setModal({ type: 'hand-draft' }) } : null} onDelete={() => { leaveStage(); setModal({ type: 'deleteTable' }) }} onClose={() => { leaveStage(); setModal(null) }} onDone={async (text) => { await reload(); say(text, false) }} />}
      {modal?.type === 'check' && <CheckDialog table={table} me={me} onRecent={table.primaryKey ? () => setModal({ type: 'recent' }) : undefined} onSign={() => setModal({ type: 'sign' })} onClose={() => setModal(null)} onDone={async (text) => { await reload(); say(text, false) }} />}
      {modal?.type === 'delivery' && view && <DeliveryDialog what={view.id} name={view.name} tiles={view.config.tiles} onClose={() => setModal(null)} onDone={async (text) => { await reload(); say(text, false) }} />}
      {modal?.type === 'teams' && view && <TeamsDialog view={view} onClose={() => setModal(null)} onDone={async (text) => { await reload(); say(text, false) }} />}
      {modal?.type === 'remind' && <ReminderDialog split={split} onStop={dropView} table={table} view={view} onCheck={keeper ? () => setModal({ type: 'check' }) : null} date={modal.date} onClose={() => setModal(null)} onCreated={async (id) => { await reload(); go(db, table.name, id) }} />}
      {modal?.type === 'newForm' && <FormDialog table={table} onClose={() => setModal(null)} onSaved={async (id) => { await reload(); go(db, table.name, id) }} />}
      {modal?.type === 'editForm' && <FormDialog owner={!!onInvite} table={table} view={view} onClose={() => setModal(null)} onSaved={async (_, asked) => { await reload(); /* 停在「已送出」會看不到剛改的問題。 */ setFormed((n) => n + 1); say(asked.length ? `表單改好了，已加上${asked.map((f) => `「${f}」`).join('')}` : '表單改好了，現在就是同事看到的樣子', false)
        // 新加的題目多半在最下面，直接捲過去讓人看到。
        if (asked.length) setTimeout(() => document.querySelector(`[data-question="${CSS.escape(asked[0]!)}"]`)?.scrollIntoView({ block: 'center' }), 100) }} />}
      {modal?.type === 'shareForm' && <ShareFormDialog tableFields={table.fields} url={viewLink(db, view!.id)} view={view!} onChanged={reload} table={table.name} database={db} onClose={() => setModal(null)} onInvite={onInvite && (() => { setModal(null); onInvite({ emails: [], only: table.name, access: 'edit' }) })} />}
      {modal?.type === 'newView' && (
        <SaveViewDialog shared={shared} initial={modal.name} onClose={() => setModal(null)}
          onSubmit={async (name, mine, first) => { const v = await api.createView(table.name, layout && !modal.config ? view!.kind : 'grid', name, modal.config ?? { ...config, ...arrangement, remind: undefined, first: undefined, search: (!layout && search.trim()) || undefined }, mine); if (first) await showFirst(v)
            arrive(db, table.name, null, mine ? `已存好「${name}」，只有你看得到` : first ? `已存好。大家打開「${table.name}」就先看到「${name}」` : `已存好。大家打開「${table.name}」，按「${name}」就看得到`, undefined, mine ? undefined : { text: '複製連結', copy: viewLink(db, v.id) }); await reload(); go(db, table.name, v.id) }} />
      )}
      {modal?.type === 'renameView' && (
        <NameDialog title="這個畫面改名" action="儲存" initial={view!.name} onClose={() => setModal(null)}
          onSubmit={async (name) => { await api.updateView(view!.id, { name }); await reload() }} />
      )}
      {modal?.type === 'deleteView' && (
        <ConfirmDialog title={`刪除畫面「${view!.name}」？`} text={`${view!.config.remind ? '不會再提醒，資料不受影響。' : '只會刪除這個畫面設定，資料不受影響。'}${typeof view!.teams === 'number' || view!.delivery ? '自動送出也會停掉。' : ''}${view!.config.anyone ? '同事拿到的連結會打不開。' : ''}`} action="刪除這個畫面" onClose={() => setModal(null)}
          onConfirm={() => dropView(view!)} />
      )}
      {modal?.type === 'deleteTable' && (
        <DeleteTableDialog table={table} onClose={() => setModal(null)} onDone={async () => { go(db); await reload() }} />
      )}
    </MadeCellsOf>
    </LinkedTables>
    </CheckAgainst>
    </HandTo>
  )
}

/** 還沒有號碼的，照登記的先後接著編；每個部門各編各的時，各自接著自己的最後一號。 */
function Numbers({ serial, onRun }: { serial: Numbered & { blanks: Row[] }; onRun: (change: Change) => void }) {
  const { field, by, blanks } = serial
  const { codes: list, change } = assign(serial, blanks)
  const kinds = [...byKind(list, (x) => x.code.prefix).values()].map((l) => `${l[0]!.text}${l.length > 1 ? ` 到 ${l.at(-1)!.text}` : ''}`)
  return (
    <p className="tip">有 {blanks.length} 筆還沒有「{field}」。{by === undefined ? '照登記的先後' : `每個「${by}」照自己的最後一號`}<button className="link" onClick={() => onRun(change)}>接著編：{kinds.slice(0, 4).join('、')}{kinds.length > 4 && '…'}</button></p>
  )
}
