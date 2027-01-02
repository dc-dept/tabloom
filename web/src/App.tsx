import { setVoice } from './ask/listen.ts'
import type { Voices } from '../../shared/platform/feedback.ts'
import { GradePolicyDialog } from './access/Grades.tsx'
import { WhoSees } from './access/WhoSees.tsx'
import { SidePins } from './row/Shelf.tsx'
import { mergeText } from './import/MergeList.tsx'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Unsent, Condition, Database, DatabaseContents, Me, OpenForm, WatchNews } from '../../shared/types.ts'
import { useFresh } from './notify/fresh.ts'
import { account, ApiContext, CHANGED, COVERED, databaseApi, REMOVED, SIGNED_OUT, FOLLOWED, type CoveredDetail } from './api.ts'
import { useAiChanged, useAiChanges } from './ai/ai.ts'
import { Ask } from './ask/Ask.tsx'
import { Boundary } from './ui/Boundary.tsx'
import { AboutDialog } from './database/AboutDialog.tsx'
import { IdleQuestion } from './care/IdleTables.tsx'
import { AccessNotice, AccessReviewDialog } from './access/AccessReview.tsx'
import { OrgDialog } from './account/OrgDialog.tsx'
import { Archived, FrozenNotice, OwnerQuestion } from './database/LifeNotice.tsx'
import { OrderDialog, OrderForm, OrdersNotice } from './database/Orders.tsx'
import { Platform } from './platform/Platform.tsx'
import { AddDatabaseDialog, CredentialsForm, leftoverText, MembersDialog, UsersDialog, type InviteStart } from './database/DatabaseDialogs.tsx'
import { ConfirmDialog, NameDialog } from './ui/dialogs.tsx'
import { LEVELS, type Practice } from '../../shared/learn/practice.ts'
import { PracticeDialog, PracticeEntry, PracticePanel, usePractice } from './learn/Practice.tsx'
import { Help, onScreen, pointAt, type HelpAction } from './learn/Help.tsx'
import { BackupDialog } from './platform/BackupDialog.tsx'
import { HostNotice } from './platform/HostNotice.tsx'
import { RestoredNotice } from './platform/Restored.tsx'
import { PlaygroundNotice } from './learn/Playground.tsx'
import { draftsFor } from './row/drafts.ts'
import { MyAiDialog } from './ai/MyAiDialog.tsx'
import { EXPERT, SAME_ACCESS, hosted, reload, stillSignedIn, takeTicket } from './platform/hosted.ts'
import { arrive, forgetAll, forgetFor, recordFor } from './row/history.ts'
import { BooksDialog } from './import/BooksDialog.tsx'
import { ImportDialog } from './import/ImportDialog.tsx'
import { PlanDialog } from './view/PlanDialog.tsx'
import { NewTableDialog } from './table/NewTableDialog.tsx'
import { topsOf } from '../../shared/view/family.ts'
import { Together } from './view/Together.tsx'
import { Structure } from './view/Structure.tsx'
import { bomsOf } from '../../shared/view/bom.ts'
import { Todo } from './care/Todo.tsx'
import { useWeek } from './care/Weekly.tsx'
import { Find } from './row/Find.tsx'
import { Home } from './Home.tsx'
import { BrandDialog, DisplayDialog } from './account/LooksDialogs.tsx'
import { show } from './account/theme.ts'
import { sentText, WaitingProvider } from './access/Gate.tsx'
import { ReportCount } from './care/Reports.tsx'
import { FilledForms, GuestForm } from './view/FormView.tsx'
import { MyEmail } from './view/marks.ts'
import { useCards, usePhone } from './ui/phone.ts'
import { Measures } from './measure/Measures.tsx'
import { Skills, useSkills } from './ai/Skills.tsx'
import { ArrivedNotice } from './care/Missing.tsx'
import { Integrations, useLinkDuties } from './ai/Integrations.tsx'
import { bomHref, findHref, linksHref, measureHref, skillsHref, todoHref, go, lastDatabase, linkTo, PLATFORM, rememberDatabase, tableHref, useLastViews, usePlace, stageHref, togetherHref } from './ui/place.ts'
import { At, PictureViewer } from './row/pictures.tsx'
import { PasteView } from './import/PasteView.tsx'
import { linksOf } from './table/diagram.ts'
import { Relations } from './table/Relations.tsx'
import { HandedDialog, HeirsDialog, useHandoff } from './care/Handoff.tsx'
import { useQuiet } from './care/CheckDialog.tsx'
import { useShared } from './ui/shared.ts'
import { useStaleDrafts } from './access/StageDialog.tsx'
import { useDuties } from './notify/Reminders.tsx'
import { WatchDialog, WatchedDialog } from './notify/Watches.tsx'
import { AutomatedNote, AutomationDialog } from './notify/AutomationDialog.tsx'
import { AccountsDialog } from './ai/AccountsDialog.tsx'
import { ProgramsDialog, useProgramDuties } from './ai/ProgramsDialog.tsx'
import { MyKeysDialog } from './ai/MyKeysDialog.tsx'
import { AskDialog } from './ai/Ask.tsx'
import type { SeeAsk } from '../../shared/ai/ask.ts'
import { ReviewDialog } from './ai/ReviewChange.tsx'
import { FilesDialog } from './row/Originals.tsx'
import { AiCells } from './ai/AiCells.tsx'
import { AcceptInvite, Login } from './account/SignIn.tsx'
import { AskMoreDialog, EndedNotice, NothingYet, untilText, GroupsDialog, RequestPage } from './access/Sharing.tsx'
import { GoneDialog } from './table/GoneDialog.tsx'
import { DROPPED } from './table/TableDialogs.tsx'
import { SproutDialog } from './learn/Sprout.tsx'
import { SideTables } from './table/SideTables.tsx'
import { bareName, TRIES } from '../../shared/learn/templates.ts'
import { madeOf, startTry, TemplatesDialog } from './learn/Templates.tsx'
import { TableView } from './view/TableView.tsx'
import { LinkedTables } from './row/ValueInput.tsx'
import { FeedbackDialog } from './platform/FeedbackDialog.tsx'
import { CollectBar } from './platform/CollectBar.tsx'
import { InboxDialog } from './platform/InboxDialog.tsx'
import { UsageDialog } from './platform/UsageDialog.tsx'
import { begin, finish, useUsage } from './platform/usage.ts'
import { Tour, type Solo } from './learn/Tour.tsx'
import { showFor } from './learn/shows.ts'
import { chaptersFor, mostLinked, type Place, type Who } from './learn/chapters.ts'
import { PRACTISED, type Chapter, type TourAt, type TourProgress } from '../../shared/learn/tour.ts'
import { NewVersion } from './platform/NewVersion.tsx'
import { versionText } from './platform/version.ts'
import { Nudge } from './learn/Nudge.tsx'
import { setWelcomed, Welcome, welcomed } from './learn/Welcome.tsx'
import { NewsDot, Waiting, BarIcon, barIconOf, BrandMark, Dialog, MenuGroup, MenuItem, Popover, SideMenu } from './ui/ui.tsx'
import { SideGrip, SideToggle } from './ui/SideGrip.tsx'

// 票只能用一次，所以在畫面開始前就取出並登入。
const ticket = takeTicket()
const entering = ticket === null ? null : account.launch(ticket)
entering?.catch(() => {})

export function App() {
  const place = usePlace()
  // undefined 表示還在確認登入狀態。
  const [me, setUser] = useState<Me | null | undefined>(undefined)
  const last = useRef<string>(undefined)
  const setMe = useCallback((user: Me | null) => {
    if (user && user.id !== last.current) { last.current = user.id; forgetAll(); draftsFor(user.id) }
    if (user) show({ display: user.display })
    setUser(user)
  }, [])
  const [company, setCompany] = useState(false)
  const [ordering, setOrdering] = useState(false)
  const [error, setError] = useState('')
  const [refused, setRefused] = useState('')

  useEffect(() => {
    if (hosted) {
      setCompany(true)
      account.me().then((r) => { show({ brand: r.brand }); setOrdering(r.ordering); setVoice(r.voice); if (!entering && stillSignedIn) setMe(r.me) }, (e: Error) => { if (!entering && stillSignedIn) setError(e.message) })
      if (entering) entering.then(setMe, (e: Error) => { setRefused(e.message); setMe(null) })
      else if (!stillSignedIn) setMe(null)
    } else account.me().then((r) => { show({ brand: r.brand }); setCompany(r.companySignIn); setOrdering(r.ordering); setVoice(r.voice); setMe(r.me) }, (e: Error) => setError(e.message))
    const signedOut = () => setMe(null)
    addEventListener(SIGNED_OUT, signedOut)
    return () => removeEventListener(SIGNED_OUT, signedOut)
  }, [])

  // 登入用的網址只用一次，登入後不留在網址列。
  const signedIn = (user: Me | null) => { history.replaceState(null, '', `#${place.db === 'invite' ? place.view : ''}`); dispatchEvent(new HashChangeEvent('hashchange')); setMe(user) }

  if (error) return <p className="banner error" role="alert">{error} <button className="link" onClick={reload}>重試</button></p>
  if (place.db === 'invite') {
    return <AcceptInvite token={place.table} onSignedIn={signedIn} />
  }
  if (me === undefined) return null
  if (me === null) return <Login company={company} problem={hosted ? refused : place.db === 'sign-in' ? place.table : undefined} onSignedIn={place.db === 'sign-in' ? signedIn : setMe} />
  return <Workspace key={me.id} me={me} company={company} ordering={ordering} onSignOut={() => setMe(null)} />
}

const AI_SAME = '它看得到的和你一樣，要改資料時先問你'
type Modal = 'gradePolicy' | 'files' | 'practice' | 'gone' | 'sprout' | 'heirs' | 'handed' | 'display' | 'brand' | 'about' | 'groups' | 'org' | 'access' | 'askMore' | 'backup' | 'feedback' | 'inbox' | 'usage' | 'add' | 'order' | 'members' | 'credentials' | 'accounts' | 'myKeys' | 'programs' | 'rename' | 'remove' | 'users' | 'newTable' | 'plan' | 'import' | 'books' | 'templates' | 'watches'

function Workspace({ me, company, ordering, onSignOut }: { me: Me; company: boolean; /** 一般人要申請資料庫，不能自己加入。 */ ordering: boolean; onSignOut: () => void }) {
  const place = usePlace()
  /** 正在看不屬於某張表的畫面。 */
  const overall = me.admin && place.db === PLATFORM
  const away = overall || place.find !== undefined || place.todo !== undefined || place.links !== undefined || place.measure !== undefined || place.skills !== undefined || place.together !== undefined || !!place.bom
  const [databases, setDatabases] = useState<Database[] | null>(null)
  const [error, setError] = useState('')
  const [inviting, setInviting] = useState<InviteStart>()
  const [opening, setOpening] = useState<SeeAsk>()
  const [modal, setModal] = useState<Modal | null>(null)
  /** 從首頁的範例進來時，先選好哪一種功能。 */
  const [trying, setTrying] = useState<string>()
  const [menu, setMenu] = useState(false)
  const closeMenu = useCallback(() => setMenu(false), [])
  // 手機放不下側欄，按了才打開，選好就收起來。
  const [listOpen, setListOpen] = useState(false)
  useEffect(() => { setListOpen(false) }, [place])
  const close = () => setModal(null)
  /** 正在貼上資料；from 是從哪張表打開的。 */
  /** 從「貼上資料」選好的檔案，與從哪張表打開的。 */
  const [picked, setPicked] = useState<{ file: File; from: string | null; here?: boolean } | null>(null)
  const [pasting, setPasting] = useState<{ from: string | null; example?: boolean; text?: string; /** 就和這張表比。 */ here?: boolean; /** 不是要新增，是要核對誰在名單上。 */ check?: boolean } | null>(null)
  /** 正在看表格之間的關係。 */
  /** 關係圖；從某張表打開時是那張表的名稱。 */
  const [relating, setRelating] = useState<boolean | string>(false)
  const [asking, setAsking] = useState(false)
  // 打開過就留著，看完一筆回來時答案還在。
  /** 匯入到正在看的那張表時，重新打開才看得到完成的訊息。 */
  const [books, setBooks] = useState<File[]>([])
  const [imported, setImported] = useState(0)
  /** 正在看 AI 送來的哪一次修改。 */
  const [reviewing, setReviewing] = useState<string | null>(null)
  /** 在「要處理的」裡決定完，要在那一頁說結果。 */
  const [outcome, setOutcome] = useState<{ text: string } | null>(null)
  /** 剛刪除的表格，按一下就救回來。換到別張表就不再提。 */
  const [dropped, setDropped] = useState<{ name: string; error?: string } | null>(null)
  // 剛才的調整讓看起來敏感的欄位先對群組收起來了；不管是加欄位、建表還是匯入，都在這裡說。
  const [covered, setCovered] = useState<CoveredDetail | null>(null)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const heard = (e: Event) => { clearTimeout(timer); setCovered((e as CustomEvent<CoveredDetail>).detail); timer = setTimeout(() => setCovered(null), 15_000) }
    addEventListener(COVERED, heard)
    return () => { removeEventListener(COVERED, heard); clearTimeout(timer) }
  }, [])
  useEffect(() => {
    const heard = (e: Event) => setDropped({ name: (e as CustomEvent<string>).detail })
    addEventListener(DROPPED, heard)
    return () => removeEventListener(DROPPED, heard)
  }, [])
  const [askedOnce, setAskedOnce] = useState(false)
  /** 從「問問看」打開表格時帶著的條件。 */
  const [asked, setAsked] = useState<{ table: string; condition?: Condition; search?: string; /** 剛核對完名單，先列出的那幾筆；復原以後就不必再篩選。 */ checked?: boolean; /** 已經開著那張表時，也要重新照這個條件打開。 */ at?: number } | null>(null)
  /** 帶著哪句話打開「問問看」。 */
  const [question, setQuestion] = useState<{ text: string; table?: string }>()
  const [lastFind, setLastFind] = useState('')
  const [findings, setFindings] = useState(0)
  useEffect(() => { setPasting(null); setRelating(false); setAsking(false) }, [place])
  const startAsk = () => { setListOpen(false); setPasting(null); setRelating(false); setAsking(true); setAskedOnce(true); begin('ask') }
  useEffect(() => { if (!asking) finish('ask') }, [asking])
  const startFind = (text = lastFind) => {
    setListOpen(false); setPasting(null); setRelating(false); setAsking(false); setFindings((n) => n + 1)
    const href = findHref(id!, text)
    if (location.hash !== href) location.hash = href
  }
  const startPaste = (from: string | null, text?: string, how?: 'here' | 'check') => { setListOpen(false); setRelating(false); setAsking(false); setPasting({ from, text, here: !!how, check: how === 'check' }) }

  const reloadDatabases = useCallback(() => account.databases().then((d) => { setDatabases(d); setError('') }, (e: Error) => setError(e.message)), [])
  useEffect(() => {
    void reloadDatabases()
    const removed = () => void reloadDatabases()
    addEventListener(REMOVED, removed)
    return () => removeEventListener(REMOVED, removed)
  }, [reloadDatabases])
  // 有人申請使用時，管理者回到這個分頁就看得到。
  useEffect(() => {
    let last = Date.now()
    const again = () => { if (document.visibilityState === 'visible' && Date.now() - last > 60_000) { last = Date.now(); void reloadDatabases() } }
    document.addEventListener('visibilitychange', again)
    const timer = setInterval(again, 300_000)
    return () => { document.removeEventListener('visibilitychange', again); clearInterval(timer) }
  }, [reloadDatabases])

  // 自己提過的意見與回覆；管理員還有幾則沒看。
  const [voices, setVoices] = useState<Voices>()
  const hear = useCallback(() => void account.feedback().then(setVoices, () => setVoices((now) => now ?? { mine: [], waiting: 0, pool: null, version: null, site: null })), [])
  useEffect(() => { hear(); const timer = setInterval(() => { if (!document.hidden) hear() }, 300_000); return () => clearInterval(timer) }, [hear])
  const replies = voices?.mine.filter((f) => f.fresh).length ?? 0
  // 從群組或別的網站點「給意見」的連結進來。
  useEffect(() => { if (place.db === 'feedback') { setModal('feedback'); history.replaceState(null, '', '#'); dispatchEvent(new HashChangeEvent('hashchange')) } }, [place.db])

  /** 打開的是自己還不能用的資料庫。 */
  const stranger = !!databases && /^\d{1,18}$/.test(place.db) && !databases.some((d) => d.id === place.db)
  const database = databases?.find((d) => d.id === place.db) ?? databases?.find((d) => d.id === lastDatabase()) ?? databases?.find((d) => d.state !== 'archived') ?? databases?.[0]
  const id = database?.id
  /** 管理者設了期限的人，自己也看得到用到哪一天。 */
  const ending = database?.until ? `你可以用到 ${untilText(database.until)}` : null
  const archived = database?.state === 'archived'
  const ready = database?.username != null && !archived
  // 封存的沒有表格可以選，手機上直接看說明。
  useEffect(() => { if (archived) setListOpen(false) }, [archived])
  useEffect(() => { if (id && place.db === id) rememberDatabase(id) }, [id, place.db])
  /** 停用、恢復之後重新問。 */
  const [decided, setDecided] = useState(0)
  const api = useMemo(() => (id ? databaseApi(id) : null), [id])

  const [contents, setContents] = useState<{ db: string } & DatabaseContents | null>(null)
  const refetch = useCallback(async () => {
    if (!id || !api) return
    try {
      const now = await api.tables()
      setContents({ db: id, ...now })
      setError('')
      return now
    } catch (e) {
      setError((e as Error).message)
    }
  }, [id, api])
  const reload = useCallback(async () => { await refetch() }, [refetch])
  // 停在別張表時，同事可能替這張加了欄位：打開時再讀一次，沒有變就不更新畫面。
  const opened = useRef(place.table), had = useRef(contents)
  had.current = contents
  useEffect(() => {
    if (opened.current === place.table) return
    opened.current = place.table
    const was = had.current
    if (!place.table || !api || was?.db !== id) return
    void api.tables().then((now) => { if (had.current === was && JSON.stringify({ db: id, ...now }) !== JSON.stringify(was)) setContents({ db: id!, ...now }) }, () => {})
  }, [api, id, place.table])
  // 首頁、報告這些沒有打開表格的畫面，也要知道自己還是不是成員。
  useFresh(!overall && ready && !place.table && contents?.db === id ? contents!.tables.slice(0, 1).map((t) => t.name) : [], () => {}, {}, undefined, api)
  // 只看平台總覽時不打開資料庫，不然會算成有人用過。
  useEffect(() => { setError(''); if (ready && !overall) void reload() }, [ready, reload, overall, database?.state])
  useEffect(() => {
    const again = () => void reload()
    addEventListener(FOLLOWED, again)
    return () => removeEventListener(FOLLOWED, again)
  }, [reload])
  // 短連結只有檢視的代號，找到是哪張表再打開。
  useEffect(() => {
    if (place.table || !place.view || contents?.db !== place.db) return
    const table = contents.tables.find((t) => t.views.some((v) => v.id === place.view))
    if (!table) {
      let left = false
      const at = JSON.stringify([place.db, place.view])
      account.openForm(place.db, place.view).then((form) => { if (!left) setGuest({ at, form }) }, (e: Error) => {
        if (left) return
        go(place.db)
        setError(e.message)
      })
      return () => { left = true }
    }
    history.replaceState(null, '', `#${[place.db, table.name, place.view].map(encodeURIComponent).join('/')}`)
    dispatchEvent(new HashChangeEvent('hashchange'))
  }, [place, contents])
  // 開放給每個人填的表單：不是成員，或自己看不到那張表時，只打開那一份。
  const [notForm, setNotForm] = useState<{ at: string; why: string } | null>(null)
  const [guest, setGuest] = useState<{ at: string; form: OpenForm } | null>(null)
  const here = JSON.stringify([place.db, place.view])
  const outside = !!place.view && !!databases && !(databases.find((d) => d.id === place.db)?.username != null)
  // 看得到但不能新增的成員，也照沒受邀的人那樣填。
  const lent = !outside && !!place.view && contents?.db === place.db && contents.tables.some((t) => !t.can.insert && t.views.some((v) => v.id === place.view && v.config.anyone))
  useEffect(() => {
    if (!outside && !lent) return
    account.openForm(place.db, place.view).then((form) => setGuest({ at: here, form }), (e: Error) => { if (stranger) setNotForm({ at: here, why: e.message }); else setError(e.message) })
  }, [outside, lent, here])
  const { waiting, written, used: aiUsed, advised } = useAiChanges(api)
  /** 要我看的：等我決定的，和 AI 直接寫入、我還沒看過的。 */
  const toSee = useMemo(() => [...waiting, ...written], [waiting, written])
  // AI 建了新表時，左邊的清單也要跟著出現。
  useAiChanged((all) => { if (all.some((c) => c.action === 'create')) void reload() })

  // 切換資料庫後，舊的內容還沒換掉之前不顯示。
  const current = contents?.db === id && ready ? contents : null
  // 表格改名後，之前分享的檢視連結仍然找得到。
  /** 平常列出來的表；封存的只在封存區，或從連結打開。 */
  const listed = useMemo(() => (current?.tables ?? []).filter((t) => !t.archived), [current])
  const table = current?.tables.find((t) => t.name === place.table)
    ?? current?.tables.find((t) => t.views.some((v) => v.id === place.view)) ?? listed[0] ?? current?.tables[0]
  useEffect(() => { if (place.table) setDropped(null) }, [place.table])
  // 連結上的表不在清單裡：說清楚並回到首頁，不要默默打開別張。剛改名、剛建好的先等清單更新。
  const lost = !!current && !!place.table && !place.view && !current.tables.some((t) => t.name === place.table)
  useEffect(() => {
    if (!lost) return
    const name = place.table!, timer = setTimeout(() => { go(id); setDropped({ name, error: `找不到「${name}」。可能改了名稱、刪除了，或沒有開放給你看。` }) }, 1500)
    return () => clearTimeout(timer)
  }, [lost, place.table, id])
  const view = table?.views.find((v) => v.id === place.view)
  const { practice, put: putPractice, open: practiceOpen, show: showPractice, checking } = usePractice(current?.canCreateTables ? api : null, reload)
  /** 正在走導讀：從哪一章開始、主要用哪張表，走完回到哪裡。 */
  const [touring, setTouring] = useState<{ chapter: Chapter; solo?: Solo; n: number; table: string; back: string } | null>(null)
  const { lastView, rememberView, openedTables } = useLastViews(id, api, current?.last)
  // 網址裡有寫表格時才算是看過，剛登入停在第一張表不算。
  // 提醒從左上角打開；記住它的話，處理完再按表格名稱會看到一張空的表。
  useEffect(() => { if (id && table && place.table === table.name && !view?.config.remind && !touring) rememberView(table.name, view?.id) }, [id, table?.name, place.table, view?.id])
  // 從 AI 給的連結來確認時，先收起開著的視窗，寫入後直接看得到結果。
  useEffect(() => { if (reviewing ?? place.ai ?? place.files ?? place.change) setModal(null) }, [reviewing, place.ai, place.files, place.change])
  // 能建立表格的人第一次進來，先看能得到什麼；從連結打開某張表的人直接看那張表。
  const [skipped, setSkipped] = useState(() => welcomed() || !!place.table)
  const greeting = !!current?.canCreateTables && (!current.tables.length || !skipped) && !pasting && !asking && !relating && !away
  useEffect(() => { if (place.table) { setSkipped(true); setWelcomed() } }, [place.table])
  // 只有一張表時直接看那張表，不用多一層。
  const homely = listed.length > 1
  const homing = homely && !place.table && !place.view && !away && !greeting && !pasting && !asking && !relating
  const startHome = () => { setListOpen(false); setPasting(null); setRelating(false); setAsking(false); go(id) }
  /** 手機下面放最近用的兩張表；位置照原本的順序，才不會每次換地方。 */
  const near = [...new Set([...openedTables(listed), ...listed])].slice(0, homely ? 2 : 1), nearby = listed.filter((t) => near.includes(t))
  /** 正在看訂閱的哪一則改了什麼。 */
  const [watched, setWatched] = useState<WatchNews | null>(null)
  const quiet = useQuiet(api, current?.tables)
  const handoff = useHandoff(api, current?.tables, !!database?.owner, { onHeirs: () => { setListOpen(false); setModal('heirs') }, onHanded: () => { setListOpen(false); setModal('handed') }, onTable: (t) => { setListOpen(false); go(id, t) } })
  // 接手時會一起確認，同一張表不列兩件。
  const stopped = quiet.filter((q) => !handoff.handed.some((h) => h.table === q.table))
  const others = useDuties(api, current, toSee, stopped, handoff.handed, (c) => { setListOpen(false); setReviewing(c.id) }, (r) => { setListOpen(false); go(id, r.table, r.view) },
    (t, row) => { setListOpen(false); location.hash = new URL(linkTo(id!, t, row)).hash }, (n) => { setListOpen(false); setWatched(n) })
  const programs = useProgramDuties(api, () => { setListOpen(false); setModal('programs') })
  const linkDuties = useLinkDuties(api, id)
  const drafts = useStaleDrafts(api, current?.tables)
  // 沒送到其他系統的，不說的話管理者不會知道。
  const unsent = useShared(database?.owner ? api : null, 'unsent', (a) => a.unsent())
  const [resending, setResending] = useState<Unsent | null>(null)
  // 有人提出修改、說數字不對，或算法用到的欄位不在了。
  const measured = useShared(current?.tables.length ? api : null, 'measures', async (a) => [await a.measures()])[0]?.measures
  const taught = useSkills(current ? api : null)
  const asks = useMemo(() => [...(taught ?? []).filter((s) => s.waits === 'draft' || s.waits === 'asked').map((s) => ({ key: `skill ${s.id}`, text: s.from ? `${s.from.split('@')[0]} 分享「${s.name}」的步驟給你的 AI，等你看過` : `AI 寫好「${s.name}」的步驟，等你看過`, count: 1, open: () => startSkills(s.id) })), ...(measured ?? []).filter((m) => m.todo).map((m) => ({ key: `measure ${m.id}`, text: m.n ? `「${m.name}」的算法有 ${m.todo} 件等你決定` : `AI 準備好「${m.name}」的算法，等你確認`, count: m.todo, open: () => startMeasures(m.id) })), ...unsent.map((u) => ({ key: `unsent ${u.id}`, text: `「${u.name}」有 ${u.count.toLocaleString()} 筆沒有送到其他系統`, count: 1, ...(u.error && { title: u.error }), open: () => { setListOpen(false); setResending(u) } })), ...handoff.duties, ...drafts.map((d) => ({ key: `draft ${d.table}`, text: `草稿「${d.table}」`, count: 1, title: `放了 ${d.days} 天，要${d.mine ? '給大家用' : '留著'}嗎？`, open: () => { setListOpen(false); location.hash = stageHref(id!, d.table) } }))], [measured, taught, unsent, handoff.duties, drafts, id])
  const duties = useMemo(() => [...asks, ...linkDuties, ...programs, ...others], [asks, linkDuties, programs, others])
  const finding = place.find !== undefined && !!current?.tables.length && !greeting && !pasting && !asking && !relating
  const keeps = !!current?.tables.some((t) => t.can.update)
  // 只能看的人也會有要確認、要知道的事；一開始就放好，不要讀完才冒出來把下面的表格往下推，害人按到別的。
  const busy = !!current?.tables.length || duties.length > 0
  const doing = place.todo !== undefined && !!current && !greeting && !pasting && !asking && !relating
  const linking = place.links !== undefined && !!current && !greeting && !pasting && !asking && !relating
  const measuring = place.measure !== undefined && !!current && !greeting && !pasting && !asking && !relating
  const teaching = place.skills !== undefined && !!current && !greeting && !pasting && !asking && !relating
  const together = place.together !== undefined && !greeting && !pasting && !asking && !relating ? listed.find((t) => t.name === place.together) : undefined
  const structure = place.bom && !greeting && !pasting && !asking && !relating ? bomsOf(listed, place.table).find((b) => b.table.name === place.bom!.by) : undefined
  const { week, sawWeek } = useWeek(id && keeps ? api : null, id)
  /** 打開整個資料庫的關係圖；給表名時先亮出和它有關的。 */
  const startMap = (from: string | true) => { setListOpen(false); setPasting(null); setAsking(false); setRelating(from) }
  const startPlatform = () => { setListOpen(false); setPasting(null); setRelating(false); setAsking(false); go(PLATFORM) }
  const startTodo = () => { setListOpen(false); setPasting(null); setRelating(false); setAsking(false); location.hash = todoHref(id!) }
  const startLinks = () => { setListOpen(false); setPasting(null); setRelating(false); setAsking(false); location.hash = linksHref(id!) }
  const startSkills = (s = '') => { setListOpen(false); setModal(null); setPasting(null); setRelating(false); setAsking(false); location.hash = skillsHref(id!, s) }
  const startMeasures = (m = '') => { setListOpen(false); setPasting(null); setRelating(false); setAsking(false); location.hash = measureHref(id!, m) }
  useEffect(() => { if (greeting) setListOpen(false) }, [greeting])
  useUsage(overall ? 'platform' : !current ? null : pasting ? 'paste' : asking ? 'ask' : relating ? 'relations' : finding ? 'find' : doing ? 'todo' : linking ? 'links' : measuring ? 'measures' : teaching ? 'skills' : together ? 'together' : structure ? 'bom' : greeting ? 'welcome' : homing ? 'home' : table ? view?.kind ?? 'grid' : null)
  const choose = (m: Modal) => { setMenu(false); setModal(m) }

  const phone = usePhone(), showsCards = useCards()
  const [help, setHelp] = useState(false)
  // 說明照著剛才那張表寫；中途打開「要處理的」這類畫面時不能換掉，正要看的下一步才不會消失。
  const [lastTable, setLastTable] = useState('')
  if ((place.table || place.view) && table && lastTable !== table.name) setLastTable(table.name)
  const helped = place.table || place.view ? table : current?.tables.find((t) => t.name === lastTable) ?? table
  // 手機上說明會蓋住整個畫面，要看指的地方時縮到下面，只留正在看的步驟。
  const [small, setSmall] = useState(false)
  const leaveHelp = () => { setListOpen(false); setSmall(true) }
  const point = (selectors: string[]) => {
    leaveHelp()
    setPasting(null)
    setRelating(false)
    setAsking(false)
    // 開始的畫面、首頁、找所有表格、表單、看板多半沒有這些按鈕，回到表格再指；報告、表單自己的按鈕就在眼前，不必離開。
    if (helped && !onScreen(selectors[0]!) && (greeting || homing || away || view && view.kind !== 'grid')) go(id, helped.name)
    pointAt(selectors)
  }
  const openFromHelp = (action: HelpAction) => {
    leaveHelp()
    setRelating(action === 'relations')
    if (action === 'find') startFind()
    else if (action === 'todo') startTodo()
    else if (action === 'links') startLinks()
    else if (action === 'skills') startSkills()
    else if (action === 'platform') startPlatform()
    else if (action === 'ask') startAsk()
    else if (action === 'relations') { setPasting(null); setAsking(false) }
    else if (action === 'paste' || action === 'example') { setAsking(false); setPasting({ from: null, example: action === 'example' }) }
    else setModal(action)
  }
  /** 練習的表格整組換新了：舊的復原紀錄不能再用，正在看的那張也要重新讀。 */
  const renewed = async (now: Practice) => {
    for (const t of current?.tables ?? []) if (t.practice) forgetFor(id!, t.name)
    putPractice(now)
    setModal(null); setHelp(false); setListOpen(false); setPasting(null); setAsking(false); setRelating(false); setAsked(null)
    await reload()
    setImported((n) => n + 1)
  }
  const practiceStarted = async (to: string | null, now: Practice) => { showPractice(true); await renewed(now); setSkipped(true); go(id, to ?? undefined) }
  const openPractice = () => { setListOpen(false); if (practice?.now && !practiceOpen) { setHelp(false); showPractice(true) } else setModal('practice') }
  /** 指給他看：先回到那張表的「全部資料」，按鈕才在。 */
  const [toured, setToured] = useState(me.toured), [tour, setTour] = useState<TourProgress>(me.tour ?? { times: {} })
  /** 導讀走到哪裡；全部走完就沒有了。 */
  const tourAt = useRef<TourAt | null>(null)
  // 從連結來看某一筆、某個畫面的人，先讓他把事情做完；之後回到首頁才帶。
  const [fetched] = useState(() => !!place.view || place.row !== undefined || place.answer !== undefined || away || !!place.ai || !!place.change)
  const seeing = !!table && !overall && !homing && !greeting && !pasting && !relating && !asking && !finding && !doing && !linking && !measuring && !teaching && place.together === undefined && !place.bom
  /** 導讀換畫面時不另外留紀錄，按一次「上一頁」就回到原本的地方。 */
  const jump = (hash: string) => { history.replaceState({ tour: true }, '', hash || '#'); dispatchEvent(new HashChangeEvent('hashchange')) }
  const guideOn = (name: string | undefined): Who | null => {
    if (!current?.tables.length || !database) return null
    const tables = current.tables
    return { database, table: tables.find((t) => t.name === name) ?? mostLinked([...openedTables(tables), ...tables]), tables, canCreate: current.canCreateTables, admin: me.admin, owner: database.owner, phone, cards: showsCards }
  }
  const startTour = (chapter: Chapter, n = 0, solo?: Solo) => {
    const to = guideOn(place.table || place.view ? table?.name : undefined)!.table
    setHelp(false)
    tourAt.current = null
    setTouring({ chapter, solo, n, table: to.name, back: location.hash })
    history.pushState({ tour: true }, '', location.href)
  }
  /** 「怎麼用」的一件事，按「帶我看」時走的步驟；看完可以接著練的才給練習的入口。 */
  const showing = (title: string) => {
    const who = guideOn(place.table || place.view ? table?.name : undefined), show = who && showFor(title, who)
    const practised = !!practice && !!show?.chapter && !!PRACTISED[show.chapter]
    return show ? () => startTour('look', 0, { name: title, steps: show.steps, ...(practised && { onTry: openPractice }) }) : undefined
  }
  const tourVisit = (to: Place | undefined) => {
    setListOpen(false); setPasting(null); setAsking(false); setRelating(false)
    jump(to === 'home' ? `#${id}` : to === 'find' ? findHref(id!, '') : to === 'todo' ? todoHref(id!) : to === 'platform' ? `#${PLATFORM}`
      : typeof to === 'object' && to.view ? `${tableHref(id!, to.table)}/${encodeURIComponent(to.view)}` : tableHref(id!, typeof to === 'object' ? to.table : touring!.table))
    // 換了網址會先收起這些，所以晚一點才打開。
    if (to === 'ask' || to === 'relations' || to === 'list') setTimeout(() => (to === 'ask' ? startAsk() : to === 'list' ? setListOpen(phone) : setRelating(true)), 30)
  }
  // 沒記到只是下次再出現一次，不必打擾。
  const keepTour = (chapter: Chapter | null, at: TourAt | null) => {
    tourAt.current = at
    setToured((now) => [...new Set([...now ?? [], ...chapter ? [chapter] : []])])
    setTour(({ times }) => ({ at, times: chapter ? { ...times, [chapter]: (times[chapter] ?? (toured?.includes(chapter) ? 1 : 0)) + 1 } : times }))
    account.toured(chapter, at).catch(() => {})
  }
  /** 停在這裡，下次接著看。 */
  const stopTour = () => { if (!toured || tourAt.current) keepTour(null, tourAt.current) }
  const endTour = () => {
    stopTour()
    setListOpen(false); setPasting(null); setAsking(false); setRelating(false)
    jump(touring!.back)
    setTouring(null)
  }
  // 中途按了瀏覽器的「上一頁」，導讀就停在那裡，不把人拉回來。
  useEffect(() => {
    if (!touring) return
    const back = () => { if (!history.state?.tour) { stopTour(); setListOpen(false); setPasting(null); setAsking(false); setRelating(false); setTouring(null) } }
    addEventListener('popstate', back)
    return () => removeEventListener('popstate', back)
  }, [touring, toured])
  const newcomer = !toured && !touring && !practice?.now && (practice || !current?.canCreateTables) && !modal && !reviewing && !help && !listOpen && !menu && !!current?.tables.length && (homing || seeing && !place.view && !fetched)
  useEffect(() => { if (newcomer) startTour('look') }, [newcomer])
  const guided = touring && guideOn(touring.table)
  const linked = useMemo(() => ({
    db: id ?? '', tables: current?.tables ?? [],
    onShow: (name: string, condition: Condition) => { setAsked({ table: name, condition }); go(id!, name) },
  }), [id, current])
  // 找東西是最常做的事，在哪個畫面都能直接開始。
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'k' || !(e.ctrlKey || e.metaKey) || !current?.tables.length || document.querySelector('dialog[open]')) return
      e.preventDefault()
      startFind()
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })
  const practicing = !!practice?.now && practiceOpen && !help && !touring && !overall ? { ...practice, now: practice.now } : null
  const practiceEntry = practice && <PracticeEntry practice={practice} onOpen={openPractice} />
  const helpButton = database && ready && <button className="link help-button" data-use="help" aria-expanded={help} onClick={() => { /* 縮在下面時，按了是要看全部，不是關掉。 */ setHelp(!help || phone && small); setSmall(false); setListOpen(false) }}>怎麼用</button>

  const signOut = () => void account.logout().then((next) => next ? location.assign(next) : onSignOut(), (e: Error) => setError(e.message))
  if (guest?.at === here) return <GuestForm key={here} db={place.db} view={place.view} form={guest.form} email={me.email} onSignOut={signOut} onHome={databases?.length ? () => { setGuest(null); go(databases[0]!.id) } : null} />
  if (stranger && (!place.view || notForm?.at === here)) return <RequestPage key={place.db} db={place.db} why={place.view ? notForm!.why : ''} email={me.email} onSignOut={signOut} onHome={databases!.length ? () => go(databases![0]!.id) : null} onOpen={() => void reloadDatabases()} />
  /** 左邊清單最下面；手機的清單平常收著，所以首頁也放一個。 */
  const adder = (current?.canCreateTables || current?.tables.some((t) => t.can.insert && t.can.update)) && (
    <SideMenu name={current.canCreateTables ? '＋ 新增表格' : '＋ 加資料'} use="new-table">
      <MenuItem text="貼上資料" hint={current.canCreateTables ? '複製過來，或選整個檔案；也能加進現有的表' : '複製過來，或選整個檔案，加進現有的表'} onClick={() => startPaste(homing ? null : table?.name ?? null)} />
      {current.canCreateTables && <>
        <MenuItem text="匯入 Excel 或 CSV" hint="把整個檔案變成一張表" onClick={() => { setPicked(null); setModal('import') }} />
        <MenuItem text="從範本開始" hint="看小圖挑，裡面有範例可以試" onClick={() => { setTrying(undefined); setModal('templates') }} />
        <MenuItem text="從空白開始" hint="自己寫下每一筆要記什麼" onClick={() => setModal('newTable')} />
      </>}
    </SideMenu>
  )
  return (
    <ApiContext value={api}><MyEmail value={me.email}><LinkedTables value={linked}><AiCells waiting={waiting}><WaitingProvider key={id} db={id ?? ''} tables={linked.tables}>
      <div className="app" data-help={help || !!practicing}>
        <div className="topbar"><span className="brand"><BrandMark /></span>{databases?.length === 0 && !hosted && <button className="link" onClick={signOut}>登出 {me.email}</button>}{helpButton}</div>
        {phone && <NewVersion />}
        <nav className="sidebar" aria-label="資料庫與表格" data-open={listOpen && databases?.length !== 0}>
          <div className="brand"><BrandMark />{helpButton}<SideToggle />{table && <button className="icon" aria-label="關閉清單" onClick={() => setListOpen(false)}>✕</button>}</div>
          {database && (
            <div className="database anchor">
              <select aria-label="資料庫" value={id} onChange={(e) => go(e.target.value)}>
                {databases!.map((d) => <option key={d.id} value={d.id}>{d.name}{d.playground && '（示範，可重設）'}{d.id !== id && { active: '', readonly: '（已停用）', archived: '（已封存）' }[d.state]}{d.asking > 0 && d.id !== id ? `（${d.asking} 人申請使用）` : ''}</option>)}
              </select>
              <button className="icon" aria-label="資料庫選項" aria-expanded={menu} onClick={() => setMenu(!menu)}>⋯</button>
              {menu && (
                <Popover onClose={closeMenu} className="menu">
                  {!!current?.tables.length && <MenuItem text="表格之間的關係" hint="一張圖看每張表記了什麼、怎麼連在一起" onClick={() => { closeMenu(); startMap(true) }} />}
                  <MenuItem text={database.owner ? '關於、停用這個資料庫' : '關於這個資料庫'} hint={database.owner ? '由誰負責、要保留多久，不再需要時在這裡停用' : '由誰負責、用來做什麼、要保留多久'} onClick={() => choose('about')} />
                  {ordering && <MenuItem text="申請新的資料庫" hint="給另一個業務或部門用，由系統管理員核准" onClick={() => choose('order')} />}
                  {(!ordering || me.admin) && <MenuItem text="加入另一個資料庫" hint="連到別的 PostgreSQL，再從左上角切換" onClick={() => choose('add')} />}
                  {ready && !database.access && <MenuItem text="更換我的資料庫帳號" hint="密碼換了，或要改用別的帳號連線時" onClick={() => choose('credentials')} />}
                  {ready && <MenuItem text="讓我的 AI 幫忙" hint={SAME_ACCESS ? AI_SAME : '讓你的 AI 助理查資料，也可以讓它新增、修改或建表'} onClick={() => choose('myKeys')} />}
                  {ready && <MenuItem text="系統對接" hint="其他系統要接進來：申請、核可，以及誰在用、換金鑰、停用" onClick={() => { closeMenu(); startLinks() }} />}
                  {ready && !hosted && database.access !== 'view' && <MenuItem text="讓程式寫入" hint="你寫的程式自己建表、把資料寫進來" onClick={() => choose('programs')} />}
                  {database.access === 'view' && database.state === 'active' && <MenuItem text="申請修改權限" hint="你現在只能看；想要能改，請管理者同意" onClick={() => choose('askMore')} />}
                  {database.owner && <MenuItem text="給其他程式或 AI 使用" hint="大家共用的：公司的 AI 平台、其他系統或報表工具" onClick={() => choose('accounts')} />}
                  {database.owner && <MenuItem text="重新命名" hint="只改這裡顯示的名稱，同事也會看到" onClick={() => choose('rename')} />}
                  {!(database.owner && database.given) && <MenuItem danger text={database.owner ? '移除連線' : '離開這個資料庫'} onClick={() => choose('remove')}
                    hint={database.owner ? '只拿掉連線，資料還在；不再需要的話，請先停用' : '之後要由管理者重新邀請才看得到'} />}
                </Popover>
              )}
            </div>
          )}
          {ending && <p className="hint side-until">{ending}</p>}
          <div className="side-scroll">
            {homely && <button className="find-button" aria-current={homing ? 'page' : undefined} title="要你做的、常用的表和常問的問題" onClick={startHome}><BarIcon kind="home" />首頁</button>}
            {(busy || doing) && <button className="find-button" data-guide="todo" aria-current={doing ? 'page' : undefined} title="通知、到期、漏填和可能打錯的，所有表格一次看完" onClick={startTodo}><BarIcon kind="todo" />要處理的{week !== null && !doing && <NewsDot says="上週整理好了" />}<ReportCount key={id} duties={duties} /></button>}
            {!!current?.tables.length && <button className="find-button" data-guide="find" aria-current={finding ? 'page' : undefined} title="在你看得到的每一張表裡找（Ctrl+K）" onClick={() => startFind()}><BarIcon kind="find" />找所有表格</button>}
            {!EXPERT && !!current?.tables.length && <button className="find-button" aria-current={asking ? 'page' : undefined} onClick={startAsk}><BarIcon kind="ask" />問問看</button>}
            {!!current?.tables.length && <button className="find-button" aria-current={measuring ? 'page' : undefined} title="準時完成率這類大家共用的數字怎麼算" onClick={() => startMeasures()}><BarIcon kind="measure" />數字的算法</button>}
            {!!current?.tables.length && <SidePins key={id} db={id!} tables={current.tables} onGo={() => setListOpen(false)} />}
            {!!current?.tables.length && <div className="side-head"><h2>表格</h2>{linksOf(current.tables).length > 0 && <button className="link" title="一張圖看哪些表連在一起；清單上用線括起來的也是" aria-current={relating ? 'page' : undefined} onClick={() => startMap(true)}>看關係圖</button>}</div>}
            {current && <SideTables key={`tables ${id}`} contents={current} reload={reload} onMap={startMap} together={together?.name ?? null} onTogether={(name) => { setListOpen(false); setPasting(null); setRelating(false); setAsking(false); location.hash = togetherHref(id!, name) }} structure={structure?.table.name ?? null} onStructure={(b) => { setListOpen(false); setPasting(null); setRelating(false); setAsking(false); location.hash = bomHref(id!, b.parts.name, b.table.name) }} onMoved={(to) => go(id, to, to && place.view)}
              current={table && !homing && !greeting && !pasting && !relating && !asking && !finding && !doing && !linking && !measuring && !teaching && !together && !place.bom && !overall ? table.name : null}
              onOpen={(t) => { setListOpen(false); setPasting(null); setRelating(false); setAsking(false); setAsked(null); go(id, t.name, lastView(t)) }} />}
            {adder}
            {!!current?.tables.length && <button className="find-button" title="傳過的檔案與圖片：找內容、下載、放進表格" onClick={() => { setListOpen(false); setModal('files') }}><BarIcon kind="file" />檔案</button>}
            {!!current?.gone.length && <button className="find-button side-gone" onClick={() => setModal('gone')}>最近刪除的表格<small>{current.gone.length}</small></button>}
          </div>
          <SideGrip />
          <div className="side-foot">
            {!phone && <NewVersion />}
            {ready && database?.owner && <button className="find-button" onClick={() => { setInviting(undefined); setModal('members') }}><BarIcon kind="invite" />邀請同事、設定權限<Waiting n={database.asking} says="個人申請使用" /></button>}
            <SideMenu name={me.email} label={`你的帳號與設定（${me.email}）${replies > 0 ? '，你的意見有新回覆' : voices?.waiting ? `，${voices.waiting} 則意見還沒回覆` : ''}`} use="account" face={me.email} mark={replies > 0 ? <NewsDot says="你的意見有新回覆" /> : me.admin && <Waiting n={voices?.waiting ?? 0} says="則意見還沒回覆" />}>
              {ready && !!current?.tables.length && <MenuItem text={aiUsed ? '我的 AI 做了什麼' : '讓我的 AI 幫忙'} hint={SAME_ACCESS ? AI_SAME : aiUsed ? undefined : '讓你的 AI 助理查資料、修改或建表'} onClick={() => setModal('myKeys')} />}
              {ready && <MenuItem text="教 AI 怎麼做" hint="把你的做法寫成步驟，AI 下次就照著做" onClick={() => startSkills()} />}
              <MenuItem text="我的絨絨獸" hint="整理資料會得到陽光，可以換造型" onClick={() => setModal('sprout')} />
              {ready && !!current?.tables.length && <MenuItem text="我的訂閱" hint="哪些表或哪一筆改了要通知你、要不要寄信" onClick={() => setModal('watches')} />}
              <MenuItem text="顯示方式" hint="深色、字的大小、每一列多高" onClick={() => setModal('display')} />
              <MenuItem text="給意見" hint={replies ? `有 ${replies} 則新回覆` : '哪裡不好用，或想要新功能'} mark={replies > 0 && <NewsDot says="有新回覆" />} onClick={() => setModal('feedback')} />
              {me.admin && <>
                <MenuGroup text="系統管理" />
                <MenuItem text="平台總覽" hint="每個資料庫由誰負責、有沒有問題" onClick={startPlatform} />
                <MenuItem text="使用者" onClick={() => setModal('users')} />
                <MenuItem text="群組" hint="把同部門的人放在一起，一次分享給整組" onClick={() => setModal('groups')} />
                <MenuItem text="敏感資料的原則" hint="哪幾類資料先收起來，再由各表的負責人決定" onClick={() => setModal('gradePolicy')} />
                <MenuItem text="大家的意見" hint={voices?.waiting ? `${voices.waiting} 則還沒回覆` : undefined} mark={<Waiting n={voices?.waiting ?? 0} says="則還沒回覆" />} onClick={() => setModal('inbox')} />
                <MenuItem text="部門調整" hint="貼上名單、合併拆分，看誰的權限變了" onClick={() => setModal('org')} />
                <MenuItem text="使用狀況" onClick={() => setModal('usage')} />
                <MenuItem text="公司風格" onClick={() => setModal('brand')} />
              </>}
              {hosted?.backup && me.owner && <MenuItem text="備份" onClick={() => setModal('backup')} />}
              {!hosted && <><MenuGroup text="帳號" /><MenuItem text="登出" onClick={signOut} /></>}
              {versionText() && <p className="hint menu-version">版本 {versionText()}</p>}
            </SideMenu>
          </div>
        </nav>
        <main>
          {!overall && database?.playground && <PlaygroundNotice daily={database.playground === 'daily'} admin={me.admin} onDone={async () => { await reloadDatabases(); go(id); await reload() }} />}
          {me.admin && <HostNotice />}
          <RestoredNotice onDone={() => { void reloadDatabases(); void reload(); setDecided((n) => n + 1) }} />
          {ordering && me.admin && !overall && <OrdersNotice onOpen={startPlatform} />}
          {!overall && modal !== 'about' && <OwnerQuestion here={database?.state === 'active' ? undefined : id} version={decided} onStuck={startPlatform} onOpen={(db) => { go(db); setModal('about') }} />}
          {!overall && current && <IdleQuestion key={`idle ${id}`} tables={current.tables} reload={reload} onOpen={(name) => { setListOpen(false); setPasting(null); setRelating(false); setAsking(false); go(id, name) }} />}
          {!overall && !!databases?.length && <EndedNotice key={databases.map((d) => `${d.id} ${d.access}`).join()} onAsk={go} onMore={(db) => { go(db); setModal('askMore') }} />}
          {!overall && modal !== 'org' && modal !== 'access' && <AccessNotice version={decided} onReview={(db) => { go(db); setModal('access') }} onOrg={() => setModal('org')} />}
          {!overall && database?.state === 'readonly' && <FrozenNotice key={decided} database={database} onOpen={() => setModal('about')} />}
          {!overall && current && id && <ArrivedNotice key={`arrived ${id}`} db={id} user={me.id} onShow={(name, search) => { setListOpen(false); setPasting(null); setRelating(false); setAsking(false); setAsked({ table: name, search, at: Date.now() }); go(id, name) }} />}
          {error && <p className="banner error" role="alert">{error} <button className="link" onClick={() => void (databases ? reload() : reloadDatabases())}>重試</button></p>}
          <Boundary at={JSON.stringify([place, !!pasting, relating, asking])}>
          {overall && !asking && !pasting && !relating && <Platform onClose={() => go(id ?? '')} onUsers={() => setModal('users')} />}
          {!overall && archived && <Archived database={database!} onOpen={() => setModal('about')} />}
          {!overall && databases?.length === 0 && (
            <div className="empty">
              {me.admin ? (
                <>
                  <h1>加入第一個資料庫</h1>
                  <p>準備好 PostgreSQL 的主機、帳號與密碼，就能開始使用。</p>
                </>
              ) : (
                <>
                  <NothingYet email={me.email} onAsk={go} onLook={reloadDatabases} />
                </>
              )}
              {!me.admin && <FilledForms email={me.email} />}
              {(!ordering || me.admin) && <button className={me.admin ? 'primary' : undefined} onClick={() => setModal('add')}>{me.admin ? '加入資料庫' : '我有資料庫的帳號密碼'}</button>}
              {ordering && <section className="ordering"><h2>要管理自己部門的資料？申請一個資料庫</h2><OrderForm /></section>}
            </div>
          )}
          {!overall && database && !ready && !archived && (
            <div className="empty narrow">
              <h1>連線到「{database.name}」</h1>
              <CredentialsForm key={id} database={database} onSaved={reloadDatabases} />
            </div>
          )}
          {current && pasting && (
            <PasteView db={id!} manager={database!.owner ? null : database!.manager} contents={current} from={pasting.from} example={pasting.example} check={pasting.check} here={pasting.here} initial={pasting.text} onFiles={(files) => { if (files.length > 1 && current.canCreateTables) { setBooks(files); setModal('books') } else { setPicked({ file: files[0]!, from: pasting.from, here: pasting.here }); setModal('import') } }} key={`${pasting.example} ${pasting.check} ${pasting.here}`} onClose={() => setPasting(null)}
              onDone={async (name, created, condition) => { if (created) await reload(); setAsked(condition ? { table: name, condition, checked: true } : null); if (name === table?.name) setPasting(null); go(id, name) }} reload={reload} />
          )}
          {current && relating && <Relations start={typeof relating === 'string' ? relating : null} near={table?.name ?? null} db={id!} tables={current.tables} canCreate={current.canCreateTables} reload={reload} onClose={() => setRelating(false)}
            onOpen={(name) => { setRelating(false); const to = current.tables.find((t) => t.name === name); go(id, name, to && lastView(to)) }} />}
          {current && askedOnce && <Ask db={id!} onMyAi={() => setModal('myKeys')} key={id} start={question} hidden={!asking} tables={current.tables} onClose={() => setAsking(false)}
            onOpen={(name, row) => { location.hash = new URL(linkTo(id!, name, row)).hash }}
            onShow={(name, condition) => { setAsked({ table: name, condition }); setAsking(false); go(id, name) }} />}
          {homing && <Home until={phone ? ending : null} adder={phone && !listOpen && adder} key={id} onSprout={() => setModal('sprout')} db={id!} tables={listed} archived={current!.tables.filter((t) => t.archived)} opened={openedTables(listed)} viewOf={lastView} duties={duties} week={week} asking={database!.owner ? database!.asking : 0} onPeople={() => { setInviting(undefined); setModal('members') }}
            replies={replies} onReplies={() => setModal('feedback')} voices={voices?.waiting ?? 0} sorted={voices ? { todos: voices.todos ?? 0, due: !!voices.due } : undefined} onVoices={() => setModal('inbox')}
            onTable={(t) => go(id, t.name, lastView(t))} onTodo={startTodo} onFind={startFind} onAsk={EXPERT ? null : (q) => { setQuestion({ ...q }); startAsk() }} practice={practice && !practicing && (practice.now || practice.done.length < LEVELS.length) ? practiceEntry : undefined}
            onTry={current!.canCreateTables ? (what) => {
              // 已經建立過的直接打開，不必再選一次。
              const t = TRIES.find((x) => x.what === what), made = t && madeOf(current!.tables, t.table.name)
              if (made) { startTry(what); go(id, made.name, made.views.find((v) => v.name === t.view)?.id) }
              else { setTrying(what); setModal('templates') }
            } : undefined} />}
          {finding && <Find key={`${id} ${findings}`} tables={current.tables} db={id!} start={place.find!} manager={database!.owner ? null : database!.manager} onText={(text) => { setLastFind(text); /* 按了「首頁」要離開時還會閃過一次，不能把網址改回來。 */ if (location.hash.includes('?find=')) history.replaceState(null, '', findHref(id!, text)) }}
            onShow={(name, search) => { setAsked({ table: name, search }); go(id, name) }} onMap={() => startMap(true)} onAsk={EXPERT ? null : (text) => { setQuestion({ text }); startAsk() }} />}
          {together && <Together key={`${id} ${together.name}`} db={id!} tables={listed} tops={topsOf(listed, together.name)} top={together} chosen={place.row} manager={database!.owner ? null : database!.manager} />}
          {structure && <Structure key={`${id} ${structure.table.name}`} db={id!} bom={structure} chosen={place.row} n={place.bom!.n} up={place.bom!.up} />}
          {place.bom && current && !structure && !greeting && !pasting && !asking && !relating && <p className="error" role="alert">這個結構的表格已經改名、刪除，或是你沒有權限看。</p>}
          {place.together !== undefined && current && !together && !greeting && !pasting && !asking && !relating && <p className="error" role="alert">這張表已經改名、刪除，或是你沒有權限看。</p>}
          {doing && <Todo outcome={outcome} duties={duties} quiet={stopped} waiting={toSee} advised={advised} onReview={(c) => setReviewing(c.id)} key={id} db={id!} owner={database!.owner} tables={listed} onOpen={(r) => go(id, r.table, r.view)} onWeek={sawWeek} />}
          {linking && <Integrations key={`${id} links`} at={place.links!} database={database!} tables={listed} />}
          {teaching && <Skills key={`skills ${id}`} chosen={place.skills!} onPick={(s) => startSkills(s)} />}
          {measuring && <Measures key={`measures ${id}`} tables={listed} chosen={place.measure!} onPick={(m) => startMeasures(m)} />}
          {greeting && <Welcome owner={database!.owner} onPaste={() => startPaste(null)} onExample={() => setPasting({ from: null, example: true })} onImport={() => { setPicked(null); setModal('import') }} onNew={() => setModal('newTable')} onTemplate={() => { setTrying(undefined); setModal('templates') }} onPractice={practice && !practicing ? openPractice : undefined}
            onSkip={listed.length ? () => go(id, listed[0]!.name) : null} />}
          <WhoSees db={id!} owner={!!database?.owner} table={table} given={opening} onGiven={() => setOpening(undefined)} onInvite={() => { setInviting(undefined); setModal('members') }}>
          {seeing && <At table={table.name}><TableView elsewhere={(databases ?? []).filter((d) => d.id !== id && d.state === 'active' && d.username !== null && d.access !== 'view' && !d.playground)} onMap={() => setRelating(table.name)} handed={handoff.handed.find((h) => h.table === table.name)} onSaw={() => handoff.saw(table.name)} stale={drafts.find((d) => d.table === table.name)} staging={place.stage !== undefined} quiet={quiet.find((q) => q.table === table.name)} onMyAi={() => setModal('myKeys')} waiting={toSee.filter((c) => c.table === table.name)} onReview={(c) => setReviewing(c.id)} me={me.email} onInvite={database!.owner ? (who) => { setInviting(who); setModal('members') } : null} canCreate={current!.canCreateTables} key={`${id}/${table.name}/${view?.id ?? ''}/${imported}/${place.answer ?? ''}/${asked?.at ?? ''}`} answer={place.answer} start={asked?.table === table.name && !view ? asked : undefined} onFind={current!.tables.length > 1 ? startFind : null} db={id!} manager={database!.owner ? null : database!.manager} table={table} view={view} openId={place.row} openField={place.field} tables={current!.tables} reload={reload} onPasteData={(text, how) => startPaste(table.name, text, how)} /></At>}
          </WhoSees>
          {!overall && current?.tables.length === 0 && !current.canCreateTables && !pasting && (
            <div className="empty">
              <h1>沒有可以顯示的表格</h1>
              <p>{database!.access ? `管理者（${database!.manager}）還沒有開放任何表格給你，請對方設定。` : `帳號「${database!.username}」還沒有讀取任何表格的權限，請資料庫的管理者開放。`}</p>
            </div>
          )}
          </Boundary>
        </main>
        {(!!databases?.length || (me.admin && databases)) && <nav className="bottombar" aria-label="主要的地方" data-waiting={(id && !current) || undefined}>
          {homely && <button aria-current={homing && !listOpen ? 'page' : undefined} onClick={startHome}><BarIcon kind="home" />首頁{!homing && !listOpen && <ReportCount duties={duties} />}</button>}
          {nearby.map((t) => <button key={t.name} aria-current={t === table && !together && !place.bom && !homing && !greeting && !pasting && !relating && !asking && !finding && !doing && !linking && !measuring && !teaching && !overall && !listOpen ? 'page' : undefined} onClick={() => { setListOpen(false); setPasting(null); setRelating(false); setAsking(false); setAsked(null); go(id, t.name, lastView(t)) }}><BarIcon kind={barIconOf(t.name)} /><span className="ellipsis">{t.name}</span></button>)}
          <button aria-current={listOpen ? 'page' : undefined} onClick={() => { setListOpen(!listOpen); /* 每次都從最上面開始，說明寫的位置才對得上。 */ requestAnimationFrame(() => document.querySelectorAll('.sidebar, .side-scroll').forEach((e) => e.scrollTo(0, 0))) }}><BarIcon kind="list" />{databases?.length ? '所有表格' : '選單'}</button>
        </nav>}
        <AutomatedNote key={`a${id}`} db={id ?? ''} />
        {help && current && <Help database={database!} table={helped} view={table && !homing && !away ? view?.kind : undefined} canCreate={current.canCreateTables} admin={me.admin} small={small} chapters={current.tables.length ? chaptersFor(guideOn(place.table || place.view ? table?.name : undefined)!) : []} toured={toured ?? []} tour={tour} practised={practice?.done} onPractice={openPractice} showing={showing} onTour={startTour} practice={practiceEntry} onExpand={() => setSmall(false)} onPoint={point} onOpen={openFromHelp} onFeedback={() => { setHelp(false); setModal('feedback') }} onClose={() => setHelp(false)} />}
        {practicing && <PracticePanel db={id!} onRedone={putPractice} practice={practicing} checking={checking} tables={current!.tables} table={seeing ? table.name : undefined} onTable={(name) => go(id, name)} onStarted={practiceStarted} onPick={() => setModal('practice')}
          onCleared={async (now) => { await renewed(now); go(id) }} onHide={() => showPractice(false)} />}
        {modal === 'practice' && practice && <PracticeDialog practice={practice} onStarted={practiceStarted} onContinue={() => { close(); setHelp(false); showPractice(true) }} onCleared={async (now) => { close(); await renewed(now); go(id) }} onClose={close} />}
        {!!toured && !touring && !help && !practicing && !!current?.tables.length && <Nudge chapters={chaptersFor(guideOn(place.table || place.view ? table?.name : undefined)!).filter((c) => !toured.includes(c.id))} onTour={startTour} />}
        {guided && <Tour key={touring.back + touring.chapter} {...guided} start={touring.chapter} solo={touring.solo} from={touring.n} onVisit={tourVisit} onAt={(at) => { tourAt.current = at }} onDone={keepTour} onEnd={endTour} />}
        {modal === 'add' && <AddDatabaseDialog onClose={close} onAdded={async (d) => { await reloadDatabases(); go(d.id) }} />}
        {modal === 'sprout' && <SproutDialog onClose={close} />}
        {modal === 'order' && <OrderDialog onClose={close} />}
        {modal === 'watches' && <WatchDialog db={id!} table={null} onClose={close} />}
        {watched && current?.tables.some((t) => t.name === watched.table) && <WatchedDialog db={id!} table={current.tables.find((t) => t.name === watched.table)!} item={watched} onClose={() => setWatched(null)} />}
        {modal === 'heirs' && <HeirsDialog me={me.email} list={handoff.leaving} onClose={close} onDone={async () => { close(); await Promise.all([handoff.load(), reload()]) }} />}
        {resending && current?.tables.some((t) => t.name === resending.table) && <AutomationDialog table={current.tables.find((t) => t.name === resending.table)!} tables={current.tables} owner show={resending.id} onDone={() => {}} onClose={() => { setResending(null); dispatchEvent(new Event(CHANGED)) }} />}
        {modal === 'handed' && <HandedDialog db={id!} list={handoff.handed} onClose={close} />}
        {modal === 'display' && <DisplayDialog onClose={close} />}
        {modal === 'brand' && <BrandDialog onClose={close} />}
        {modal === 'about' && <AboutDialog database={database!} onChanged={async () => { await reloadDatabases(); setDecided((n) => n + 1) }} onClose={close} />}
        {modal === 'feedback' && voices && <FeedbackDialog {...voices} admin={me.admin} onSeen={hear} onSent={hear} onClose={close} />}
        {modal !== 'feedback' && <CollectBar onReview={() => setModal('feedback')} />}
        {modal === 'inbox' && <InboxDialog onChanged={hear} onClose={close} />}
        {modal === 'usage' && <UsageDialog onClose={close} />}
        {modal === 'backup' && <BackupDialog onClose={close} />}
        {modal === 'users' && <UsersDialog me={me} company={company} onGroups={() => setModal('groups')} onClose={close} />}
        {modal === 'groups' && <GroupsDialog company={company} onClose={close} />}
        {modal === 'gradePolicy' && <GradePolicyDialog onClose={close} />}
        {modal === 'org' && <OrgDialog onChanged={() => setDecided((n) => n + 1)} onClose={() => { close(); void reloadDatabases() }} />}
        {modal === 'access' && <AccessReviewDialog key={id} database={database!} onChanged={() => setDecided((n) => n + 1)} onClose={close} />}
        {modal === 'askMore' && <AskMoreDialog db={id!} name={database!.name} onOpen={() => { close(); void reloadDatabases(); void reload() }} onClose={close} />}
        {modal === 'members' && <MembersDialog onHeirs={database!.owner ? () => void handoff.load().then(() => setModal('heirs')) : null} start={inviting} tables={current?.tables ?? []} database={database!} me={me} company={company} onGroups={() => setModal('groups')} onHanded={() => { close(); void reloadDatabases().then(reload) }} onAccounts={() => setModal('accounts')} onReview={() => setModal('access')} onClose={() => { close(); /* 剛邀請的同事，人員欄位馬上就挑得到。 */ void reloadDatabases().then(reload); void handoff.load(); inviting?.back?.() }} />}
        {covered && (
          <p className="toast covered" role="status">
            <span><strong>{covered.count === 1 ? `「${covered.first.field}」看起來是敏感資料` : `新的內容有 ${covered.count} 欄看起來是敏感資料`}</strong>，部門與全公司先{covered.count > 1 ? '收起來了' : covered.first.how === 'mask' ? '只看得到一部分' : '看不到'}。負責人可以在「誰看得到」打開。</span>
            <button className="icon" aria-label="關閉訊息" onClick={() => setCovered(null)}>✕</button>
          </p>
        )}
        {dropped && api && (
          <p className="toast" role="status">{dropped.error ?? `已刪除「${dropped.name}」`}{!dropped.error && <button className="link" onClick={() => {
            const last = current?.gone.filter((g) => g.name === dropped.name).sort((a, b) => b.at.localeCompare(a.at))[0]
            if (last) api.restoreTable(last.id).then(async (back) => { setDropped(null); await reload(); go(id, back.name) }, (e: Error) => setDropped({ ...dropped, error: e.message }))
          }}>復原</button>}<button className="icon" aria-label="關閉訊息" onClick={() => setDropped(null)}>✕</button></p>
        )}
        {modal === 'gone' && <GoneDialog gone={current?.gone ?? []} reload={reload} onClose={close} onBack={(name) => { close(); setListOpen(false); go(id, name) }} />}
        {modal === 'accounts' && <AccountsDialog onMine={() => setModal('myKeys')} database={database!} tables={current?.tables ?? []} onClose={close} />}
        {modal === 'programs' && <ProgramsDialog database={database!} tables={current?.tables ?? []} onClose={close} onChanged={reload} />}
        {modal === 'myKeys' && SAME_ACCESS && <MyAiDialog database={database!} onClose={close} onReview={(c) => { close(); setReviewing(c.id) }} onChanged={async () => { await reload(); setImported((n) => n + 1) }} />}
        {modal === 'myKeys' && !SAME_ACCESS && <MyKeysDialog database={database!} tables={current?.tables ?? []} onClose={close} onReview={(c) => { close(); setReviewing(c.id) }} onChanged={async () => { await reload(); setImported((n) => n + 1) }} />}
        {current && (reviewing ?? place.ai) && <ReviewDialog key={reviewing ?? place.ai} db={id!} id={(reviewing ?? place.ai)!} tables={current.tables}
          onJump={(changed) => { setReviewing(null); if (changed) setImported((n) => n + 1) }}
          onClose={(changed) => { setReviewing(null); if (changed) setImported((n) => n + 1); if (place.ai) go(id, place.table) }}
          onRefused={(done) => { if (doing) setOutcome({ text: done }); else if (table) arrive(id!, table.name, null, done); setImported((n) => n + 1) }}
          onDone={async (name, undo, done, first) => { for (const f of first) recordFor(id!, f.table, { remove: f.ids }); arrive(id!, name, undo, done); await reload(); setImported((n) => n + 1); go(id, name) }} />}
        {current && (modal === 'files' || place.files && !modal) && <FilesDialog key={id} db={id!} canUpload={current.canCreateTables || current.tables.some((t) => t.can.insert || t.can.update || t.can.alter)} onClose={() => { close(); if (place.files) go(id) }}
          onImport={current.canCreateTables || current.tables.some((t) => t.can.insert && t.can.update) ? (file) => { if (place.files) go(id); setPicked({ file, from: null }); setModal('import') } : undefined} />}
        {current && place.change && <AskDialog key={place.change} ask={place.change} tables={current.tables} onPart={reload} onSee={(a) => { go(id, a.table); setOpening(a) }} onShare={({ people, access, tables: see, day, key: by }) => { go(id, place.table); setInviting({ emails: people, access, by, ...(see && { see }), ...(day && { day }) }); setModal('members') }} onClose={() => go(id, place.table)}
          onDone={(name, undo, done) => { arrive(id!, name, undo, done); go(id, name); void reload(); setImported((n) => n + 1) }} />}
        {modal === 'credentials' && (
          <Dialog title="更換我的資料庫帳號" onClose={close}>
            <CredentialsForm database={database!} onSaved={async () => { close(); await reloadDatabases(); await reload() }} />
          </Dialog>
        )}
        {modal === 'rename' && (
          <NameDialog title="重新命名資料庫" action="儲存" initial={database!.name} onClose={close}
            onSubmit={async (name) => { await account.renameDatabase(id!, name); await reloadDatabases() }} />
        )}
        {modal === 'remove' && (
          <ConfirmDialog title={database!.owner ? `移除「${database!.name}」的連線？` : `離開「${database!.name}」？`} action={database!.owner ? '移除連線' : '離開'} onClose={close}
            text={database!.owner ? '所有成員都會失去這個連線，存好的畫面、欄位設定，以及 tabloom 替同事建立的資料庫帳號也會刪除。只是要換人負責的話，請改按「邀請同事、設定權限」，交給另一位同事管理。PostgreSQL 裡的資料不受影響。' : '你保存的帳號密碼會刪除，之後要由管理者重新加入。'}
            onConfirm={async () => { const left = await account.removeDatabase(id!); go(''); await reloadDatabases(); if (left.length) setError(leftoverText(left)) }} />
        )}
        {modal === 'books' && <BooksDialog first={books} db={id!} manager={database!.owner ? null : database!.manager} tables={current?.tables ?? []} onClose={close} onChanged={async () => { await reload(); setImported(imported + 1) }} onOpen={(name) => { close(); go(id, name) }} />}
        {modal === 'import' && <ImportDialog start={picked?.file} near={current?.tables.find((t) => t.name === picked?.from)} canCreate={current?.canCreateTables} onBooks={current?.canCreateTables && !picked?.here ? (files) => { setPicked(null); setBooks(files); setModal('books') } : undefined} reload={reload} into={(picked?.here && current?.tables.find((t) => t.name === picked.from)) || null} db={id!} manager={database!.owner ? null : database!.manager} tables={current ? listed : undefined} onClose={() => { setPicked(null); close() }} onDone={async ({ table: name, undo, rows, merge, linked = [], proposed }, view, notKept) => {
          for (const l of linked) recordFor(id!, l.table, { remove: l.ids })
          const what = proposed ? sentText(proposed, !!(undo?.update?.length || undo?.remove?.length), current?.tables.find((t) => t.name === name)?.gate) : merge ? mergeText(merge) : `已匯入 ${rows.toLocaleString()} 筆`
          arrive(id!, name, undo ?? null, [what, ...linked.map((l) => `也在「${l.table}」加了 ${l.ids.length.toLocaleString()} 筆`), ...(notKept ? [`原檔沒有留下：${notKept}`] : [])].join('，'))
          await reload(); setImported(imported + 1); setPicked(null); setPasting(null); go(id, name, view)
        }} />}
        {modal === 'templates' && <TemplatesDialog start={trying} db={id!} manager={database!.owner ? null : database!.manager} tables={current?.tables ?? []} onClose={close}
          onOpen={(name, view) => { setPasting(null); go(id, name, view) }}
          onUse={async (template, stage, at) => {
            const made = await api!.useTemplate(template, stage), now = await refetch()
            setPasting(null)
            const to = now?.tables.find((t) => t.name === (at ? made.tables.find((n) => bareName(n) === at.table) : made.table))
            go(id, to?.name ?? made.table, to && (at?.view ? to.views.find((v) => v.name === at.view)?.id : at ? undefined : lastView(to)))
          }} />}
        {modal === 'plan' && <PlanDialog tables={current?.tables ?? []} onClose={close} onCreated={async (name, view) => { await reload(); go(id, name, view) }} />}
        {modal === 'newTable' && (
          <NewTableDialog onPlan={() => setModal('plan')} db={id!} manager={database!.owner ? null : database!.manager} tables={current?.tables ?? []} onClose={close} onTemplate={() => { setTrying(undefined); setModal('templates') }}
            onCreate={async (name, fields, stage) => { const t = await api!.createTable(name, fields, stage); await reload(); go(id, t.name) }} />
        )}
      </div>
      <PictureViewer />
    </WaitingProvider></AiCells></LinkedTables></MyEmail></ApiContext>
  )
}
