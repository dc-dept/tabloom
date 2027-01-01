import { useApi, saving, clock, type ProposedDetail, PROPOSED, account, COVERED, type CoveredDetail } from '../api.ts'
import { useOrigin } from './origin.ts'
import { usePhone, useSide, useCards } from '../ui/phone.ts'
import { useRef, useState, useEffect, useCallback, useContext, useMemo } from 'react'
import { clean } from '../ui/config.ts'
import { emptyConfig, type ViewConfig, type RowPage, type Row, type CellValue, type Attachment, type Field, type NewRule, canArrange, canKeep, canMatch, type Advice, adviceKey, type Arrangement, canChartTotal, type GroupPath, type Filter, type AnswerShown, periodRange, type Change, seesAll, type View, isComplete, type Totals } from '../../../shared/types.ts'
import { aimOf, clearAim, arrivalAt, useHistory, clearArrival, arrive, type Stepped } from '../row/history.ts'
import { useWhoSees } from '../access/WhoSees.tsx'
import { type CoreParts, type TableParts, type TableViewProps, type Modal, type Next, PAGE, samePath } from './tableParts.ts'
import type { Gain } from './gains.ts'
import type { FollowUp } from './layout.ts'
import { doneText } from '../row/next.ts'
import { useDrafts, useResuming, resumed, dropDraft, detour } from '../row/drafts.ts'
import type { Tool } from './Toolbar.tsx'
import { LAYOUTS } from './layouts.ts'
import { canTally } from '../row/Tally.tsx'
import { wasDeclined } from '../care/Advice.tsx'
import { totalIn, isInOut, routineOf } from '../ui/names.ts'
import { type Numbered, isSerialName, numberedOf, codeAt, codeFor } from '../row/serial.ts'
import { useUnsaved, Unreachable } from '../row/unsaved.ts'
import { isOccupied, useFresh, SOON } from '../notify/fresh.ts'
import { useMade, askText, aiSees, MadeCellsOf } from '../table/Made.tsx'
import { canProject } from '../../../shared/table/project.ts'
import { sentText } from '../access/Gate.tsx'
import { todoHref, linkTo, go } from '../ui/place.ts'
import { copyToClipboard } from '../ui/ui.tsx'
import { useAiChanged } from '../ai/ai.ts'
import { LinkedTables } from '../row/ValueInput.tsx'
import { rowTitle, conditionText, groupText, totalLabel } from '../ui/format.ts'
import { seriesOf } from '../row/series.ts'
import { lowestOf } from '../row/LowestDialog.tsx'
import { type Gone, findGone } from './gone.ts'
import { landOn } from '../ui/focus.ts'
import { canReplace } from '../row/ReplaceDialog.tsx'
import { usePrinting } from './printing.ts'
import { saveSheet, excelFrom, saveFile } from '../ui/files.ts'
import { useTuck } from '../ui/tuck.ts'
import { HandTo, CheckAgainst } from './Filters.tsx'
import { TableHead } from './TableHead.tsx'
import { TableNotices } from './TableNotices.tsx'
import { TableBody } from './TableBody.tsx'
import { TableFoot } from './TableFoot.tsx'
import { RowDialogs } from './RowDialogs.tsx'
import { FieldDialogs } from './FieldDialogs.tsx'
import { ViewDialogs } from './ViewDialogs.tsx'
import { useEdits } from './tableEdits.ts'
import { useGains } from './tableGains.tsx'
import { placesOf } from './tablePlaces.tsx'

const same = (a: ViewConfig, b: ViewConfig) =>
  a.match === b.match && a.by === b.by && a.group === b.group && a.subgroup === b.subgroup && !a.folded === !b.folded && ['chart', 'timeline', 'tiles', 'note', 'across', 'wide'].every((k) => JSON.stringify(a[k as 'chart']) === JSON.stringify(b[k as 'chart'])) && ['filters', 'sorts', 'hidden'].every((k) => {
    const key = k as 'filters' | 'sorts' | 'hidden'
    return JSON.stringify(a[key]) === JSON.stringify(b[key])
  })

export function TableView(props: TableViewProps) {
  const { staging = false, onMyAi, canCreate, start, answer, db, manager, elsewhere, table, view, openId, tables, reload, onPasteData } = props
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
  const [panel, setPanel] = useState<{ row: Row | null; preset?: Record<string, CellValue>; labels?: Record<string, string | null>; showHistory?: boolean; /** 正在處理的那則回覆。 */ settle?: string; /** 打開時清單上的順序；改完重新排序或不符合篩選了，還是照這個順序看下一筆。 */ walk?: string[]; /** 清單分好幾頁，walk 只有這一頁。 */ paged?: boolean } | null>(null)
  /** 看著一筆時按「＋ 新增欄位」，加好以後回到那一筆，直接填。 */
  const reopen = useRef<Row | null>(null)
  const [notice, setNotice] = useState<{ text: string; undo: boolean | (() => Promise<unknown>); /** 接著可以去的地方。 */ next?: Next; other?: Extract<Next, { run: unknown }>; /** 剛新增的欄位能換到什麼。 */ gain?: Gain; /** 能打開紀錄，逐筆核對或改回其中幾筆。 */ review?: boolean; /** 剛復原，可以再改回去。 */ redo?: boolean; /** 可以接著一起改的。 */ also?: FollowUp } | null>(() => arrivalAt(db, table.name, view?.id))
  const [arrived] = useState(() => arrivalAt(db, table.name, view?.id)?.added)
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set())
  const [far, setFar] = useState<Row[]>([])
  /** 在格子上選到的好幾列，可以改成勾選。 */
  const [ranged, setRanged] = useState<string[]>([])
  const [confirming, setConfirming] = useState<({ rows: Row[] } & Attachment) | null>(null)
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
  const openRow = (row: Row, showHistory?: boolean) => setPanel({ row, showHistory, walk: page?.rows.flatMap((r) => r.id ?? []), paged: !!page && page.rows.length < page.total })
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
  // 個別收合或展開的組只影響自己的畫面；換了分組方式就重新開始。
  const grouping = JSON.stringify([table.name, group, subgroup, folded])
  const [toggles, setToggles] = useState<{ grouping: string; paths: GroupPath[] }>({ grouping, paths: [] })
  const toggled = toggles.grouping === grouping ? toggles.paths : []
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
  useEffect(() => {
    const heard = (e: Event) => {
      const { field, how } = (e as CustomEvent<CoveredDetail>).detail
      // 等畫面重新讀好再說，才不會被「已新增」蓋掉。
      setTimeout(() => { setError(''); setNotice({ text: `「${field}」看起來是敏感資料，部門與全公司先${how === 'mask' ? '只看得到一部分' : '看不到'}。負責人可以在「誰看得到」打開。`, undo: false }) }, 600)
    }
    addEventListener(COVERED, heard)
    return () => removeEventListener(COVERED, heard)
  }, [])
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
  const around = useContext(LinkedTables)
  const linked = useMemo(() => ({ ...around, onAdded: (to: string, name: string, id: string, full: boolean | 'here') => setNotice({ text: `已把「${name}」加到「${to}」${full ? '' : '，其他內容可以之後再填'}`, undo: false, ...(full !== 'here' && { next: full ? { text: '打開看看', href: linkTo(db, to, id) } : { text: '現在就填', run: async () => { detour(to, id); location.href = linkTo(db, to, id) } } }) }),
    ...(table.can.alter && { onWantMore: (name: string) => setModal({ type: 'field', field: table.fields.find((f) => f.name === name)!, connect: { to: '', many: true } }) }) }), [around, db, table])
  /** 有沒有別張表（或這張表自己）連過來。 */
  const linkedIn = tables.some((t) => t.fields.some((f) => f.linkTable === table.name && !f.lookup))
  const remove = (rows: Row[], change: Pick<Change, 'remove' | 'also' | 'forever'> = { remove: rows.map((r) => r.id!) }, along = 0) => {
    const label = (rows.length === 1 ? `「${rowTitle(table, rows[0]!)}」` : ` ${rows.length} 筆`) + (along ? `和連著的 ${along.toLocaleString()} 筆` : '')
    return history.apply(change).then(({ undo }) => {
      setPanel(null); setChecked(new Set()); say(`已刪除${label}${undo && phone ? '，7 天內都救得回來' : ''}`, undo !== null); refresh()
    })
  }
  const series = useMemo(() => (page && !layout && !isForm && !view && !filters.length && !search.trim() && page.rows.length === page.total ? seriesOf(table, page.rows) : null), [page, table])
  /** 只看得到一部分的人搬過去會少，所以不能搬。 */
  const relocatable = elsewhere.length > 0 && !!table.primaryKey && !table.practice && seesAll(table) && !table.masked?.length && !tables.some((t) => t.fields.some((f) => f.cell?.table === table.name))
  /** 看過的每一筆，同一筆用最新的內容。 */
  const known = () => [...new Map([...far, ...(page?.rows ?? [])].flatMap((r) => (r.id ? [[r.id, r] as const] : []))).values()]
  const check = (ids: ReadonlySet<string>) => { setFar(known()); setChecked(ids) }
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
  // 救得回來、也沒有別的資料連著就直接刪，不然先確認。看不到的資料連著時，也要先讓他知道。要經過同意的，等同意的人決定。
  const askRemove = (rows: Row[]) => {
    const held = table.gate?.holds && table.gate.del
    void (held || !(linkedIn || table.unseen) ? Promise.resolve<Attachment>({ found: [] }) : api.attached(table.name, rows.map((r) => r.id!))).then((a) => (a.found.length || a.unseen || a.many || !table.restorable ? setConfirming({ rows, ...a }) : remove(rows))).catch(fail)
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
      setNotice(result?.undone && !result.skipped ? { text: [`已復原：${result.undone}`, ...(result.left ?? []).map((l) => l.why)].join('。'), undo: false, redo: true } : null)
      setError(result?.skipped ? `有 ${result.skipped} 筆後來又被改過，保留現在的內容。` : '')
      // 打開著的那一筆也要換成復原後的內容。
      setPanel((p) => { const row = p?.row && result?.rows.find((r) => r.id === p.row!.id); return row ? { ...p, row } : p })
      // 盤點、點名標好後先列出沒到的；復原了那些都不成立，留著篩選會像資料不見。
      if (result?.undone && start?.checked && JSON.stringify(draft?.filters) === JSON.stringify(start.condition?.filters)) setDraft(null)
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
  const total = page?.total ?? 0
  const items = page?.items ?? 0
  const groupBy = [group, subgroup].flatMap((name) => table.fields.find((f) => f.name === name) ?? [])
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
  // 有必填欄位時要一次填好，不能從空白的一列開始。
  // 新增要先經過同意時，整筆填好一次送出，不能一格一格送。
  // 負責人和管理者都能決定這張表有多重要。
  const gateable = !!table.primaryKey && !table.sampled && (manager === null ? table.can.alter : table.gate ? !!table.gate.lead : table.check ? table.check.mine && keeper : table.can.alter)

  const core: CoreParts = {
    ...props,
    staging, api, origin, phone, side, head, cards, added, setAdded, saved, aim, joins, draft, setDraft, search, setSearch, whoSees, offset, setOffset,
    page, setPage, lasting, setLasting, picking, setPicking, error, setError, modal, setModal, menu, setMenu, formed, setFormed, panel, setPanel, reopen,
    notice, setNotice, arrived, checked, setChecked, setFar, ranged, setRanged, confirming, setConfirming, dueBy, next, history, printing, setPrinting,
    drafts, openRow, version, fresh, setFresh, adding, setAdding, tool, setTool, fixing, setFixing, closeAdding, layout, shared, keeper, own, editable,
    isForm, checkable, splittable, closeMenu, advice, setAdvice, refused, refusal, details, question, config, dirty, aiming, totals, arrangement, arrange,
    saveTiles, refresh, sampling, setSampling, match, filters, sorts, group, subgroup, folded, grouping, setToggles, toggled, only, setOnly, answered,
    unanswered, within, queryKey, holding, routine, serial, setSerial, readSerial, unsaved, clash, setClash, queue, taken, news, setNews, now, fail, made,
    makeable, say, askAi, remove, series, relocatable, known, check, everyRow, showFirst, pickLowest, chooseAll, askRemove, reopenAt, step, undo, redo,
    addOption, overtaken, change, gone, ordered, fields, total, items, groupBy, narrowed, replaceable, paper, printLayout, exportCsv, gateable,
  }
  const edits = useEdits(core), gained = useGains({ ...core, ...edits }), places = placesOf({ ...core, ...edits, ...gained })
  const parts: TableParts = { ...core, ...edits, ...gained, ...places }
  const { settle } = edits
  // 換了表格或畫面就重新開始。
  useTuck(head, phone, `${table.name}/${view?.id ?? ''}`)

  return (
    <HandTo value={table.can.update && table.primaryKey && !only ? (field, name, since) => setModal({ type: 'hand', field: table.fields.find((f) => f.name === field)!, name, since }) : null}>
    <CheckAgainst value={checkable ? (text) => onPasteData(text, 'check') : null}>
    <LinkedTables value={linked}>
    <MadeCellsOf table={table} marks={made}>
      <TableHead parts={parts} />
      <TableNotices parts={parts} />
      <TableBody parts={parts} />
      <TableFoot parts={parts} />
      <RowDialogs parts={parts} />
      <FieldDialogs parts={parts} />
      <ViewDialogs parts={parts} />
    </MadeCellsOf>
    </LinkedTables>
    </CheckAgainst>
    </HandTo>
  )
}
