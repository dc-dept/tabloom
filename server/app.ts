import { versionIn, versionLabel } from '../shared/version.ts'
import { existsSync, readFileSync } from 'node:fs'
import { Readable } from 'node:stream'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import fastifyStatic from '@fastify/static'
import type pg from 'pg'
import { MAX_FILE } from '../shared/files.ts'
import { MAX_PICTURE, MAX_READ } from '../shared/pictures.ts'
import { type Attached, CONVERTIBLE, isBorrowed, type Proposal, canArrange, canKeep, CHECK_EVERY, COLORS, comparable, type FieldSet, isComplete, MAX_CHANGES, MAX_PARTS, MAX_SAYS, OPS, PERIODS, ruleFields, FREE_ROWS, KEY_DAYS, type IdleAction, ownsTable } from '../shared/types.ts'
import { similarTables } from '../shared/similar.ts'
import type { AccessTodo, RegroupInput, ReviewAnswer, RosterInput } from '../shared/org.ts'
import type { MyAi, Here, PastQuery, PastTable, Access, AddedNames, Advice, AppAccount, Arrangement, CellValue, Change, Numbering, Clock, DatabaseContents, EditableKind, Formula, ImportResult, ImportReverted, TableHistory, Look, Mark, Me, NewRule, Rollup, RowLimit, RuleCheck, Shared, Table, TableCheck, User, ViewConfig, Split, SameAs, ViewKind, Spread, News, AiNews, KeySettings, ProgramNews, ProgramSettings, Suggestion, Suspect, Week, DeliveryPlan, CommentTo, SavedQuestion, AutomationConfig, WatchMail, TableStage } from '../shared/types.ts'
import { connectField, disconnectField, previewConnect, suggestConnect, MAX_LINKS_BACK, MAX_LINKS_IN_ROW, hintFor, namesIn, reconnectField } from './connect.ts'
import { Asks } from './asks.ts'
import { ask, type AiOptions, type AskRequest } from './ask.ts'
import { VOICE_BYTES, voiceReader, type VoiceOptions } from './voice.ts'
import { AdviceBook, readAdvice, todoList, type AdviceInput } from './advice.ts'
import { addMatch, checkGrant, findKeys, grantOf, isProgramToken, MAX_ROWS, ProblemsError, Programs, putRows, readBatch, ruleOf, type Sent, type UsedProgram } from './programs.ts'
import { isMemberToken, MemberKeys, preview, repeated, unusedLines, suspicious, readItems, tableNames, writeItems, type Item, type RowInput, type UsedKey } from './assistant.ts'
import { Auth } from './auth.ts'
import { Idle } from './idle.ts'
import { followNames, guardNames, isUsed, movedIn, viewsUse } from './follow.ts'
import * as gone from './gone.ts'
import { Plans } from './plans.ts'
import { findUses, impactOf, peopleFor, readersOf } from './impact.ts'
import { about, MAX_PLAN_NOTE, type Impact, type NewPlan } from '../shared/impact.ts'
import { PLAIN } from '../shared/theme.ts'
import { aiState, everywhere, markBefore, saveAi, startAi } from './aiAccess.ts'
import * as practice from './practice.ts'
import { keepDeciding } from './deciding.ts'
import { applyChange, paste, type PasteRequest } from './changes.ts'
import { Catalog, type Held, forMe } from './catalog.ts'
import { SIGN_DAYS, SIGN_LENGTH, type SignInput } from '../shared/sign.ts'
import { isDate, adviceInput, changesInput, find, getRecord, listTables, openApi, programApi, queryInput, queryTable, record, programTable, rowsInput, tellInput, type Caller, type ChangesInput, type DataQuery, type TableInput, type TellInput } from './data.ts'
import { Databases, type Credentials, type Target } from './databases.ts'
import { begin, restructure, transaction, type Db } from './db.ts'
import { trace, withDoing } from './trail.ts'
import { findEverywhere, narrow } from './find.ts'
import { explainConnectError, explainPgError, isPgError, UNSEEN_LINK, UserError } from './errors.ts'
import { renameRules, withRules } from '../shared/formRules.ts'
import { agree, askedIn, checkAnswers, checkOptions, onlyAgreed, hideReason, NO_FORM, openForm, openQuestions, SendLimit, sheetOf } from './forms.ts'
import { previewFormula, saveFormula } from './formulas.ts'
import { Suspects } from './suspects.ts'
import { tableAt } from './asof.ts'
import { listChanges } from './changed.ts'
import { RowHistory, type Entry, lastWeek, weekRange } from './history.ts'
import { hostBackup, hostProblems } from './host.ts'
import { compareRows, matchTables, type CompareRequest } from './compare.ts'
import { buildBooks, keepPercent, undoBooks } from './books.ts'
import { leaveSign, readGivens, relocate } from './relocate.ts'
import { type RelocateDone, type RelocateRequest } from '../shared/relocate.ts'
import type { BooksDone, BooksRequest } from '../shared/moving.ts'
import { convert, importRows, importTable, type ImportRequest, type NewTableImport } from './import.ts'
import { assignNumbers } from './serial.ts'
import { Fresh } from './fresh.ts'
import { Presence } from './presence.ts'
import { mergeChange, type MergeRequest } from './merge.ts'
import { checkStage, linkedDrafts, outsiders, remindDrafts, settle, staleDrafts, waitDraft } from './drafts.ts'
import { unseenTables } from './similar.ts'
import { applyLimit, keepColumns, previewLimit, touchesUnseen, type Managed } from './limits.ts'
import { readMasks } from './masks.ts'
import { GROUP, keepUnseen, keepUnseenLayout, Meta, seenName, seenOnly } from './meta.ts'
import { siteOf, within } from './site.ts'
import { CALLBACK, explain, FLOW_SECONDS, Oidc, SignInError, type Identity, type OidcOptions } from './oidc.ts'
import { Platform, type PlatformOptions } from './platform.ts'
import { Wishes, type WishesOptions } from './wishes.ts'
import type { Backup } from './backup.ts'
import { Playground } from './playground.ts'
import { mcp, NO_HISTORY, NOBODY, NOT_ALLOWED, READ_ONLY, type RpcBody } from './mcp.ts'
import * as rows from './rows.ts'
import { planWide, readWide, type WideAsk, type WideNote, type WideQuery } from './wide.ts'
import { SPOKEN_VIA } from '../shared/say.ts'
import { MADE_VIA, MAX_MADE, MAX_MADE_OPTIONS, REVIEW_ROWS, type MadeReady, type MadeAnswers, type MadeField, type MadeMarks } from '../shared/project.ts'
import { Projections, sourceOf } from './projections.ts'
import { exportAcross, groupAcross, listAcross, type AcrossQuery } from './across.ts'
import { MAX_COLUMNS, MAX_STEPS, seenAcross } from '../shared/across.ts'
import { checkRule, createRule, dropRule, explainViolation } from './rules.ts'
import * as schemaOps from './schema.ts'
import { MAX_BACK, previewSplit, seenBack, splitTable, suggestSplits, undoSplit } from './split.ts'
import { addCell, previewSpread, proposeSpread, spreadTable, suggestSpread, unspread } from './spread.ts'
import { ensureSettings } from './settings.ts'
import { careOf, keepers, quietOf } from './care.ts'
import { Handoff } from './handoff.ts'
import { answerOf, BROKEN_ANSWER } from './answer.ts'
import { readAnswer } from './source.ts'
import { checkAnswer, checkInput, type CheckRequest } from './check.ts'
import { canBeInSet } from '../shared/sets.ts'
import { NEVER, AGREED, canCorrect, canGate, type Settled, type Automated, type Decided, type GateConfig, type GateMember, type GateSetup, type Row, adviceKey, markFilters, seesAll, type LinkBack, type Pin, type SplitBack, type ChangeResult } from '../shared/types.ts'
import { Pins, read as readPins } from './pins.ts'
import { Files } from './files.ts'
import { Pictures } from './pictures.ts'
import { Comments, narrowedIn } from './comments.ts'
import { MISSING_LENGTH, MissingData } from './missing.ts'
import { Reports } from './reports.ts'
import { Orders } from './orders.ts'
import type { Provisioner } from './provision.ts'
import { Requests } from './requests.ts'
import { Directory, type DirectoryOptions } from './directory.ts'
import { Groups, PEEK } from './groups.ts'
import { People } from './people.ts'
import type { Person } from '../shared/people.ts'
import { Org } from './org.ts'
import { Reviews } from './review.ts'
import { checkAsked, Proposals, rehearse, type Asked } from './proposals.ts'
import { actFor, readGates, syncGates, TEAM } from './gates.ts'
import { Prefs } from './prefs.ts'
import { checkColumn, checkRefs, hasRefs, keepColumn, seen, type Wanted } from './seen.ts'
import { CHAPTERS, type Chapter, type TourAt } from '../shared/tour.ts'
import { readBrand, saveBrand, saveDisplay, saveToured } from './brand.ts'
import { BRAND_NAME, LOGO_LENGTH, LOGO_PATTERN, SIZES, THEMES, type Brand, type Display } from '../shared/theme.ts'
import { familyList, familyRows } from './family.ts'
import { buildTemplate, findSamples, findTemplate, type Built } from './templates.ts'
import { bareName, mainTable, TEMPLATES, type Again, type Template } from '../shared/templates.ts'
import { LEVELS, PRACTICE_DAYS, startAt, type Practice } from '../shared/practice.ts'
import { Trash, tableOid } from './trash.ts'
import { FeedbackBox } from './feedback.ts'
import { Usage } from './usage.ts'
import { contextOf, MAX_FEEDBACK, MAX_REPLY, MAX_SHOTS, MAX_TRAIL, type Said, type Verdict } from '../shared/feedback.ts'
import { Sprouts } from './sprout.ts'
import { SLOTS, type Worn } from '../shared/sprout.ts'
import { Registrar } from './registry.ts'
import { POLICY, SECRECY, type AboutInput, type DbState, type OrderInput, type Policy } from '../shared/registry.ts'
import { Teams } from './teams.ts'
import { Channels, Sender, type MailOptions, type Post } from './deliver.ts'
import { Deliveries } from './deliveries.ts'
import { Watches } from './watches.ts'
import { Automations, type Actor, type Touched as Changed } from './automate.ts'
import { Hooks, type Send } from './hooks.ts'
import { DOING, REPORTABLE, SCREENS, type UsageItem } from '../shared/usage.ts'

const str = { type: 'string', maxLength: 10_000 } as const
const name = { type: 'string', maxLength: 200 } as const
const secretText = { type: 'string', minLength: 1, maxLength: 1000 } as const
const id = { type: 'string', pattern: '^[0-9]{1,18}$' } as const
const object = (properties: Record<string, unknown>, required: string[] = []) =>
  ({ type: 'object', properties, required, additionalProperties: false }) as const
const list = (items: unknown, maxItems = 100) => ({ type: 'array', items, maxItems }) as const

/** 一列一列的文字，來自貼上或匯入的內容。 */
const cells = (max: number) => list({ type: 'array', maxItems: 200, items: { type: 'string' } }, max)

const kind = { type: 'string', enum: ['text', 'longtext', 'number', 'checkbox', 'date', 'datetime', 'select', 'multi', 'person', 'image', 'file', 'link', 'links'] }
/** 每個人看得到哪些資料的條件，要能寫成資料庫的規則，所以只比固定的內容。 */
const fixedFilters = list(object({ field: name, op: name, value: str }, ['field', 'op']))
const than = object({ field: name }, ['field'])
const filters = list(object({ field: name, op: name, value: str, than }, ['field', 'op']))
const sorts = list(object({ field: name, desc: { type: 'boolean' } }, ['field', 'desc']))
const access = { type: 'string', enum: ['view', 'edit'] }
const match = { type: 'string', enum: ['all', 'any'] }
const formRules = { type: 'object', maxProperties: 2000, additionalProperties: object({ field: name, op: { type: 'string', enum: ['is', 'isTrue', 'isFalse', 'gte', 'lt', 'filled'] }, values: list(name, 200) }, ['field', 'op']) }
const formConfig = object({ intro: str, fields: list(name, 2000), required: list(name, 2000), when: formRules, must: formRules }, ['intro', 'fields', 'required'])
const totals = { type: 'object', additionalProperties: { type: 'string', enum: ['sum', 'avg', 'min', 'max', 'checked', 'filled', 'empty'] } }
const arrangement = {
  widths: { type: 'object', additionalProperties: { type: 'integer', minimum: 40, maximum: 2000 } }, order: list(name, 2000), totals,
}
const every = { type: 'string', enum: ['day', 'week', 'month', 'quarter', 'year'] }
const chartParts = { total: object({ op: { type: 'string', enum: ['sum', 'avg', 'min', 'max'] }, field: name }, ['op', 'field']), split: name, every }
// 「問問看」的查詢；欄位與條件在 askRun.ts 檢查。null 會被轉成預設值，所以要明白允許。
const askFilters = list(object({ field: name, op: name, value: str, link: name, to: name, from: name, than: object({ field: name, link: name, times: name, rate: { type: 'number', minimum: 0.01, maximum: 1000 } }, ['field']), where: list(object({ field: name, op: name, value: str, link: name }, ['field', 'op'])), sum: name }, ['field', 'op']))
const maybe = <T extends { type: string }>(schema: T) => ({ ...schema, nullable: true })
const askPlan = object({
  match, filters: askFilters, sorts: list(object({ field: name, desc: { type: 'boolean' }, to: name, times: name }, ['field', 'desc'])), take: maybe({ type: 'integer', minimum: 1, maximum: 500 }),
  calc: maybe(object({
    op: { type: 'string', enum: ['count', 'distinct', 'spread', 'sum', 'avg', 'min', 'max'] }, field: name, to: name, per: name, copies: { type: 'number', minimum: 0.01, maximum: 1000000 }, days: { type: 'string', enum: ['since', 'until'] }, times: object({ field: name, link: name }, ['field']), share: askFilters, minus: name, also: name, unit: name, each: object({ field: name, every: { type: 'string', enum: ['week', 'month', 'quarter', 'year'] } }, ['field', 'every']), against: object({ field: name, from: name, sum: name, where: list(object({ field: name, op: name, value: str, link: name }, ['field', 'op'])), as: { type: 'string', enum: ['left', 'over', 'times', 'cover'] } }, ['field', 'from', 'sum', 'as']),
    by: object({ field: name, link: name, every }, ['field']), top: object({ desc: { type: 'boolean' }, n: { type: 'integer', minimum: 1, maximum: 500 } }, ['desc', 'n']),
    having: object({ op: { type: 'string', enum: ['is', 'gt', 'gte', 'lt', 'lte'] }, value: { type: 'string', pattern: '^-?\\d{1,15}(\\.\\d{1,6})?$' } }, ['op', 'value']),
  }, ['op'])),
  versus: maybe(object({ sides: list(object({ label: str, filters: askFilters }, ['label', 'filters']), 20), desc: { type: 'boolean' } }, ['sides', 'desc'])),
}, ['match', 'filters', 'sorts', 'take', 'calc', 'versus'])
const color = { type: 'integer', minimum: 0, maximum: COLORS.length - 1 }
const look = object({
  style: { type: 'string', enum: ['plain', 'percent', 'ratio', 'bar', 'stars', 'weekday', 'roc'] }, decimals: { type: 'integer', minimum: 0, maximum: 6 },
  prefix: { type: 'string', maxLength: 10 }, unit: { type: 'string', maxLength: 10 }, colors: { type: 'object', additionalProperties: color },
})
const tiles = list(object({ table: name, view: id, total: chartParts.total, during: object({ field: name, value: { type: 'string', enum: PERIODS } }, ['field', 'value']), wide: { type: 'boolean' }, list: { type: 'boolean' }, numbers: { type: 'boolean' }, fields: list(name, 50), title: name, unit: { type: 'string', minLength: 1, maxLength: 20 }, goal: object({ kind: { type: 'string', enum: ['least', 'most'] }, value: { type: 'number' } }, ['kind', 'value']) }, ['table']), 60)
const path = list(object({ table: name, link: name, back: { type: 'boolean', const: true } }, ['table', 'link']), MAX_STEPS)
const rollupOp = { type: 'string', enum: ['sum', 'avg', 'min', 'max'] }
const across = object({
  rows: path, match, filters, sorts, group: name, totals: { type: 'object', maxProperties: MAX_COLUMNS, propertyNames: name, additionalProperties: rollupOp },
  columns: list(object({ id: { type: 'string', minLength: 1, maxLength: 40 }, path, field: name, op: { type: 'string', enum: ['count', ...rollupOp.enum] }, only: object({ match, filters }, ['match', 'filters']), title: name }, ['id', 'path']), MAX_COLUMNS),
}, ['rows', 'columns', 'match', 'filters', 'sorts'])
const wide = object({ rows: { ...list(name, 5), minItems: 1 }, column: name, cells: { ...list(name, 6), minItems: 0 }, sets: list(name, 6), every, only: { type: 'boolean' }, sheet: name, sums: { type: 'boolean' }, blocks: { type: 'boolean' }, span: { type: 'string', enum: ['week', 'month', 'year'] } }, ['rows', 'column', 'cells'])
const viewConfig = object({ search: { type: 'string', maxLength: 200 }, across, wide, match, filters, sorts, hidden: list(name, 2000), by: name, group: name, subgroup: name, folded: { type: 'boolean' }, remind: { type: 'boolean' }, first: { type: 'boolean' }, ...arrangement, form: formConfig, anyone: list({ type: 'object' }, 2000), timeline: object({ end: name, lane: name, color: name, wait: name, part: name, mark: name, planStart: name, planEnd: name }), tiles, note: { type: 'string', maxLength: 5000 }, chart: object({ shape: { type: 'string', enum: ['bar', 'column', 'line', 'pie', 'table'] }, flip: { type: 'boolean' }, years: { type: 'boolean' }, also: list(name, 3), whole: { type: 'boolean' }, ...chartParts }, ['shape']) }, ['match', 'filters', 'sorts', 'hidden'])
const values = { type: 'object', additionalProperties: { type: ['string', 'number', 'boolean', 'null'] } } as const
const clock = object({ today: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, timeZone: name }, ['today', 'timeZone'])
const numbering = object({ field: name, prefix: { type: 'string', maxLength: 100 }, width: { type: 'integer', minimum: 1, maximum: 15 } }, ['field', 'prefix', 'width'])
const newField = object({ name, kind, options: list(name, 200), linkTable: name }, ['name', 'kind'])

const newRule = { oneOf: [
  object({ kind: { const: 'unique' }, fields: { ...list(name, 10), minItems: 1 } }, ['kind', 'fields']),
  object({ kind: { const: 'overlap' }, resource: { ...name, type: ['string', 'null'] }, start: name, end: name, open: { type: 'boolean' } }, ['kind', 'resource', 'start', 'end']),
] }

function checkZone(timeZone: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone })
  } catch {
    throw new UserError('不認得這個時區。')
  }
}
function checkClock({ today, timeZone }: Clock) {
  checkZone(timeZone)
  if (Number.isNaN(Date.parse(today))) throw new UserError('日期不正確。')
}

interface DatabaseParams { db: string }
interface TableParams extends DatabaseParams { table: string }
interface FieldParams extends TableParams { field: string }
interface RowParams extends TableParams { id: string }

/** 每把金鑰每分鐘最多查詢幾次。 */
const KEY_LIMIT = 300
/** 做完以後，有人看得到的表格、欄位或資料列可能不一樣的 API。 */
const SIGHT = /\/(members|credentials|owner|groups|requests|review)\b|\/(tables|fields|formulas|lookups|rollups|connect|disconnect|reconnect|split|undo|spread|unspread|cells|import|projections)$|\/projections\/:id$|\/(tables\/:table|fields\/:field)$|^\/api\/databases\/:db$/
/** 違反規則的錯誤，可以再查出是哪一條、和哪一筆衝突。 */
const CONFLICTS = ['23505', '23P01', '22000']
/** 下載時對方多久沒有繼續收就中斷。 */
const STALLED = 60_000

const explainError = (e: unknown) => (e instanceof UserError ? e : explainConnectError(e) ?? explainPgError(e))

const FROZEN = '這個資料庫已經停用，只能看、不能改。還需要用的話，請按畫面上方的「我還要用」告訴負責人。'

const COOKIE = 'tabloom_session'
const FLOW_COOKIE = 'tabloom_oidc'
// 有這個 cookie 表示是用公司帳號登入，登出時交給登入服務。
const COMPANY_COOKIE = 'tabloom_company'
const LOGOUT = '/api/logout'
const SESSION_HEADER = 'x-tabloom-session'
/** 由平台登入時，不能再用密碼進來。 */
const PASSWORD_ROUTES = ['/api/login', '/api/invite/check', '/api/invite/accept']

const LAUNCH_PROBLEMS: Record<string, string> = {
  expired: '這次打開用的票已經用過或過期了。請重新整理瀏覽器的頁面，或從平台重新打開 tabloom。',
  unavailable: '現在連不上平台的登入服務，請稍後重新整理瀏覽器的頁面。',
  email: '你的公司帳號沒有 email，所以認不出你是誰，請通知管理員。',
  conflict: '這個 email 已經由另一個公司帳號使用，請通知管理員。',
  inactive: '這個帳號已經停用，請聯絡管理員。',
  changed: '你的 email 和上次不同，tabloom 不能確定是同一個人，請通知管理員。',
  failed: '從平台登入沒有成功，請重新整理瀏覽器的頁面；還是不行時請通知管理員。',
}

declare module 'fastify' {
  interface FastifyRequest { me: Me | null; /** 權限變動的紀錄要寫是誰（trail.ts）。 */ doing: { by: string | null; why: null } }
}

export interface AppOptions {
  /** tabloom 自己的設定資料庫。 */
  pool: pg.Pool
  /** 用來加密使用者的資料庫密碼。 */
  secret: string
  /** 使用者看到的網址，例如 https://tabloom.example.com。 */
  url: string
  /** 允許連線的資料庫主機；以 . 開頭表示整個網域。null 表示不限制。 */
  databaseHosts?: string[] | null
  /** 一般人不能自己加入資料庫，要申請，由系統管理員核准（docs/provision.md）。 */
  ordering?: boolean
  /** 核准之後由誰建立資料庫；null 表示由管理員填連線。 */
  provisioner?: Provisioner | null
  /** 前面有反向代理時，從 X-Forwarded-For 取得使用者的 IP。只有代理連得到時才能開啟。 */
  trustProxy?: boolean
  /** 用公司帳號登入；null 表示只用 tabloom 的密碼。 */
  oidc?: OidcOptions | null
  /** 放在公司的應用程式平台裡執行；null 表示自己有網址。 */
  platform?: PlatformOptions | null
  /** 平台上專門收需求的服務，意見改放到那裡；null 表示 tabloom 自己收。 */
  wishes?: WishesOptions | null
  /** 從公司的登入服務查同事；null 表示只找用過 tabloom 的人與名冊。 */
  directory?: DirectoryOptions | null
  /** 平台的 AI 助手要讀的設定，放在 /assistant.json，不用登入。 */
  assistant?: object | null
  /** 能從畫面備份與還原的資料庫；null 表示備份由別的方法負責。 */
  backup?: Backup | null
  /** 還原之後重新啟動自己。 */
  restart?: () => void
  /** 測試區：大家共用、每天重建的示範資料放在哪個資料庫（連線字串）。null 是正式區，這些功能完全不存在。 */
  playground?: string | null
  /** 測試區要不要每天自動重建；false 只在管理員按「現在重建」時才重建。 */
  playgroundDaily?: boolean
  /** 用一句話問資料時負責解讀的模型；null 表示用內建的規則。 */
  ai?: AiOptions | null
  /** 語音轉文字的服務；沒有設定就不出現語音按鈕。 */
  voice?: VoiceOptions | null
  /** VM 留下備份紀錄的檔案（deploy/tabloom）；null 表示不是裝在 VM。 */
  hostFile?: string | null
  /** 自動化可以通知的內部主機（WEBHOOK_HOSTS）。 */
  hookHosts?: string[]
  sendHook?: Send
  /** 送出 Teams 訊息的方法；測試時換掉。 */
  post?: Post
  /** 公司的郵件伺服器；null 表示不能寄 email。 */
  mail?: MailOptions | null
  logger?: boolean
}

export async function createApp({ pool, secret, url, databaseHosts = null, ordering = false, provisioner = null, trustProxy = false, oidc: oidcOptions = null, platform: platformOptions = null, directory: directoryOptions = null, wishes: wishesOptions = null, assistant = null, backup = null, restart, playground: playgroundUrl = null, playgroundDaily = true, ai = null, voice = null, hostFile = null, post, mail = null, hookHosts = [], sendHook, logger = false }: AppOptions) {
  if (secret.length < 32) throw new Error('TABLOOM_SECRET 至少要 32 個字元。')
  const oidc = oidcOptions && new Oidc(oidcOptions, secret, url)
  let restarting = false
  await ensureSettings(pool)
  trace(pool, transaction)
  const platform = platformOptions && new Platform(platformOptions)
  const wishes = platform && wishesOptions && new Wishes(wishesOptions, platform, url)
  const auth = new Auth(pool, oidc !== null || platform !== null, !platform)
  const databases = new Databases(pool, secret, databaseHosts)
  /** 每一次讀結構都從這裡開始，遮住的欄位才補得上內容。 */
  const metaOf = (settings: Db, db: string, user: string, key: string | null = null) => {
    const meta = new Meta(settings, db, user, key, async (table, ids) => readMasks(await databases.manager(db), table, ids))
    meta.frozen = databases.isFrozen(db)
    return meta
  }
  const trash = new Trash(pool, secret)
  const sprouts = new Sprouts(pool, secret)
  const history = new RowHistory(pool, secret, (by, what) => sprouts.cared(by.user, what))
  const fresh = new Fresh()
  const presence = new Presence()
  const suspects = new Suspects(pool, secret, history)
  const projections = new Projections(pool, secret)
  const pins = new Pins(pool)
  const plans = new Plans(pool)
  const pictures = new Pictures(pool), files = new Files(pool)
  const reports = new Reports(pool, secret)
  const missing = new MissingData(pool, secret)
  const comments = new Comments(pool, secret)
  const requests = new Requests(pool)
  const orders = new Orders(pool)
  const groups = new Groups(pool)
  const staff = new People(pool, directoryOptions && new Directory(directoryOptions))
  const proposals = new Proposals(pool, secret)
  const prefs = new Prefs(pool)
  const usage = new Usage(pool)
  const feedback = new FeedbackBox(pool)
  const registrar = new Registrar(pool, databases)
  const handoff = new Handoff(pool, prefs)
  const sender = new Sender(post, mail)
  const idle = new Idle(pool, async (db) => {
    const manager = await databases.manager(db)
    return { ...manager, cat: await Catalog.load(manager.pool, manager.schema, metaOf(pool, db, manager.user)) }
  }, () => registrar.policy(), sender.mails ? async (user, db, message) => {
    const { rows: [u] } = await pool.query<{ email: string }>('select email from tabloom.users where id = $1 and active', [user])
    if (u) await sender.email(u.email, message(`${url.replace(/\/+$/, '')}/#${db}`), [2_000, 10_000])
  } : null)
  const channels = new Channels(pool, secret)
  /** shared 是要送到大家都看得到的地方，所以還是草稿的表都當作沒有。 */
  const openAs = async (db: string, user: string, shared = false) => {
    const { pool: target, schema } = await databases.connect(db, user), meta = metaOf(pool, db, user)
    meta.forEveryone = shared
    const { rows: [u] } = await pool.query<{ email: string }>('select email from tabloom.users where id = $1', [user])
    return { db: target, cat: forMe(await Catalog.load(target, schema, meta), user), email: u!.email }
  }
  const org = new Org(pool, databases, auth), reviews = new Reviews(pool, databases, sender, url)
  const teams = new Teams(pool, secret, url, openAs, sender)
  const deliveries = new Deliveries(pool, url, openAs, sender, channels, history)
  const watches = new Watches(pool, url, openAs, sender, history)
  const hooks = new Hooks(pool, secret, hookHosts, sendHook)
  const automations = new Automations(pool, history, hooks, async (db, user) => {
    const { pool: target, schema } = await databases.connect(db, user)
    return { pool: target, cat: await Catalog.load(target, schema, metaOf(pool, db, user)), owner: await databases.isOwner(db, user) }
  }, (db) => fresh.touch(db), async (target, cat, held, by) => { const ids: string[] = []; await tryHeld(by.database, held); await proposals.add(target, cat, held, by, ids); return ids })
  const memberKeys = new MemberKeys(pool, secret)
  // 設定改變或還原備份之後重新啟動時，也不會把以前開放過範圍的人當成沒選過。
  if (platform) await markBefore(pool)
  const programs = new Programs(pool)
  const advice = new AdviceBook(pool, secret)
  const purgeAll = async () => { await memberKeys.purge(); await advice.purge(); await projections.purge(); await trash.purge(); await history.purge(); await comments.purge(); await watches.purge(); await usage.purge(); await feedback.purge(); await registrar.purge(); await proposals.purge(); await automations.purge(); await sprouts.purge(); await plans.purge(); await reports.purge(); await missing.purge(); await org.purge() }
  await purgeAll()
  /** 刪除超過 7 天的表格這時才真的刪除；連不上、還有別的程式用到的，下次再試。 */
  const purgeTables = async () => {
    const { rows } = await pool.query<{ db: string }>(`select distinct v.database_id::text as db from tabloom.views v join tabloom.databases d on d.id = v.database_id
      where v.kind = 'base' and d.state = 'active' and (v.config -> 'deleted' ->> 'at')::timestamptz < now() - make_interval(days => $1)`, [gone.KEPT_DAYS])
    for (const { db } of rows) try {
      const manager = await databases.manager(db)
      for (const id of gone.overdue(await Catalog.load(manager.pool, manager.schema, metaOf(pool, db, manager.user)))) {
        await transaction(pool, (settings) => restructure(manager.pool, async (tx) => gone.dropForGood(tx, await Catalog.load(tx, manager.schema, metaOf(settings, db, manager.user)), id, manager.user, true)))
          .catch((e: Error) => console.error(`刪除的表格沒有清掉：${e.message}`))
      }
    } catch (e) { console.error(`刪除的表格沒有清掉：${(e as Error).message}`) }
  }
  /** 練習的表格放太久就清掉；有自己的表連到它的先留著。 */
  const purgePractice = async () => {
    const { rows } = await pool.query<{ db: string }>(`select distinct v.database_id::text as db from tabloom.views v join tabloom.databases d on d.id = v.database_id
      where v.kind = 'base' and d.state = 'active' and (v.config #>> '{sample,practice,at}')::timestamptz < now() - make_interval(days => $1)`, [PRACTICE_DAYS])
    for (const { db } of rows) try {
      const manager = await databases.manager(db)
      const old = new Set((await Catalog.load(manager.pool, manager.schema, metaOf(pool, db, manager.user))).tables.flatMap((t) => (t.practice && practice.isStale(t.practice) ? [t.practice.user] : [])))
      for (const user of old) await transaction(pool, (settings) => restructure(manager.pool, async (tx) => practice.clear(tx, () => Catalog.load(tx, manager.schema, metaOf(settings, db, manager.user)), (p) => p.user === user && practice.isStale(p))))
        .catch((e: Error) => console.error(`練習的表格沒有清掉：${e.message}`))
    } catch (e) { console.error(`練習的表格沒有清掉：${(e as Error).message}`) }
  }
  // 期限到了、公司帳號太久沒登入的，一小時整理一次；能不能用不必等整理。
  const purge = setInterval(() => { void databases.expire().catch(() => {}).then(() => databases.sync({})).then(() => reviews.mail()).catch(() => {}); purgeAll().catch(() => {}); purgeTables().catch(() => {}); purgePractice().catch(() => {}) }, 3_600_000).unref()
  const flush = setInterval(() => { usage.flush().catch(() => {}) }, 60_000).unref()
  const beat = setInterval(() => { registrar.beat().then(() => registrar.flush()).then(() => idle.flush()).catch(() => {}) }, 60_000).unref()
  /** 負責的人離開了，寄信給能決定的人；沒有郵件伺服器時只在畫面上提醒。 */
  const remindLeft = async () => { if (sender.mails) await handoff.remind((email, db, message) => sender.email(email, message(`${url.replace(/\/+$/, '')}/#${db}`), [2_000, 10_000])) }
  /** 草稿放了一陣子，寄信問負責的人；沒有郵件伺服器時只在畫面上問。連結打開就是那張草稿。 */
  const remindStale = async () => { if (sender.mails) await remindDrafts(pool, openAs, (email, db, message) => sender.email(email, message((table) => `${url.replace(/\/+$/, '')}/#${db}${table === undefined ? '' : `/${encodeURIComponent(table)}?stage=1`}`), [2_000, 10_000])) }
  const inspect = () => {
    registrar.check().catch((e: Error) => console.error(`沒有檢查完資料庫的狀況：${e.message}`)).then(() => idle.check()).catch((e: Error) => console.error(`沒有檢查完哪些表沒人用：${e.message}`))
    databases.tidyGone().catch((e: Error) => console.error(`無法收回刪除的表格的權限：${e.message}`))
    remindLeft().catch((e: Error) => console.error(`沒有檢查完誰離開了：${e.message}`))
    remindStale().catch((e: Error) => console.error(`沒有檢查完放著的草稿：${e.message}`))
  }
  // 剛啟動時先讓等著的人用。
  const firstLook = setTimeout(inspect, 30_000).unref(), nextLook = setInterval(inspect, 3_600_000).unref()
  let sending: Promise<unknown> | null = null
  const notify = setInterval(() => { sending ??= Promise.allSettled([teams.tick(), deliveries.tick(), watches.tick()]).finally(() => { sending = null }) }, 60_000).unref()
  const deliver = setInterval(() => { hooks.tick().catch(() => {}) }, 60_000).unref()
  const { hostname: publicHost, protocol } = new URL(url)
  const secure = protocol === 'https:'
  const site = siteOf(url)

  // 不自動轉型，否則空字串或數字會在驗證時被悄悄改成別的值。
  // 重新啟動時，把已經收到的要求做完；之後的由 Caddy 等新的一份啟動（deploy/Caddyfile）。
  const app = Fastify({ logger, trustProxy, return503OnClosing: false, ajv: { customOptions: { coerceTypes: false, removeAdditional: false, allowUnionTypes: true } } })

  const playground = playgroundUrl ? new Playground({ app, auth }, pool, url, playgroundUrl, databases, registrar, (db) => { fresh.touch(db, true); fresh.forget(db) }) : null
  const daily = playground && playgroundDaily && setInterval(() => { void playground.tick() }, 60_000).unref()

  app.decorateRequest('me', null)
  app.decorateRequest('doing')
  // 讀完內容之後會換一個執行的脈絡，所以要再接一次。
  app.addHook('onRequest', (req, _reply, done) => { req.doing = { by: null, why: null }; withDoing(req.doing, done) })
  app.addHook('preValidation', (req, _reply, done) => withDoing(req.doing, done))
  app.addHook('onClose', async () => { clearInterval(purge); clearInterval(flush); if (daily) clearInterval(daily); clearInterval(notify); clearInterval(deliver); clearInterval(beat); clearTimeout(firstLook); clearInterval(nextLook); sender.close(); await hooks.close(); await usage.flush().catch(() => {}); await sprouts.settled(); await registrar.flush().catch(() => {}); await idle.flush().catch(() => {}); await databases.close() })
  app.addHook('onResponse', async (req, reply) => {
    // 只算畫面送出的；加入示範資料時也會呼叫這些 API。
    const route = req.routeOptions.url ?? ''
    registrar.finished(req.method, route, reply.statusCode, reply.elapsedTime)
    const { db, table } = (req.params ?? {}) as Partial<TableParams>
    if (req.me && db && table && reply.statusCode === 200) idle.finished(db, table, req.me.id, req.method, route)
    if (req.me && db && route.startsWith('/api/databases/:db/') && reply.statusCode === 200) registrar.opened(db, req.me.id, route)
    if (req.me && req.headers['x-time-zone']) {
      const event = usage.finished(req.me.id, req.method, req.routeOptions.url, req.body, reply.statusCode, req.headers[DOING])
      if (event && reply.statusCode === 200 && req.method !== 'DELETE') sprouts.tried(req.me.id, event)
    }
  })

  // 回覆之前就記下來，改完馬上問的人才會知道。欄位改了也算，不然十秒後會把自己加的欄位說成別人改的。
  app.addHook('onSend', async (req, reply) => {
    const { db, table } = (req.params ?? {}) as Partial<TableParams>
    const url = req.routeOptions.url ?? '', done = reply.statusCode === 200
    if (db && done) {
      const made = req.method === 'POST' && /\/:db\/(tables|import)$/.test(url)
      const content = /\/(rows|changes|paste|import|merge|cells)$/.test(url) && !made
      if (made || table && (content || /\/(fields|formulas|links|connect|disconnect|notes|rules|split|undo|spread|unspread)$/.test(url) || /^(PATCH|DELETE)$/.test(req.method))) { fresh.touch(db, !content); if (table) registrar.opened(db, null, url, true) }
      // 誰看得到什麼可能變了，同事在哪一格也要跟著重新判斷。
      if (req.method !== 'GET' && SIGHT.test(url)) fresh.forget(db)
    }
    // 群組換了人，用到這個群組的每個資料庫都算。
    if (!db && req.method !== 'GET' && /^\/api\/(groups|org)/.test(url)) fresh.forget()
  })

  const readCookie = (req: FastifyRequest, name: string) =>
    req.headers.cookie?.split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1)
  // 平台上的應用程式都在同一個網站，cookie 會跟著別的應用程式送來的請求一起送出，所以改用只放在畫面記憶體裡的代碼。
  const sessionToken = (req: FastifyRequest) => (platform ? req.headers[SESSION_HEADER] as string | undefined : readCookie(req, COOKIE))

  // 設定多個 cookie 時，Fastify 會各自送出。放在子路徑時只送給這個路徑，同一個網域的其他服務收不到。
  const setCookie = (reply: FastifyReply, value: string, maxAge: number, name = COOKIE, path = '/') =>
    reply.header('set-cookie', `${name}=${value}; Path=${within(url, path).pathname}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`)

  app.addHook('onRequest', async (req) => {
    if (platform && PASSWORD_ROUTES.includes(req.routeOptions.url ?? '')) throw new UserError('請從平台打開 tabloom，不用另外登入。', 404)
    // 只有平台連得到 tabloom，送來的主機名稱是平台內部的，所以不檢查。
    if (!platform && req.hostname !== publicHost) throw new UserError('不允許的主機名稱。', 403)
    // 別的網站不能借用使用者的登入狀態送出修改。
    const { origin, host } = req.headers
    if (!platform && origin && !['GET', 'HEAD'].includes(req.method) && (!URL.canParse(origin) || new URL(origin).host !== host)) {
      throw new UserError('不允許從其他網站送出的請求。', 403)
    }
    if (!req.routeOptions.url?.startsWith('/api/')) return
    const token = sessionToken(req)
    if (token) req.me = await auth.user(token)
    if (req.me && req.headers['x-time-zone']) sprouts.here(req.me.id, String(req.headers['x-time-zone']))
    if (req.me) req.doing.by = req.me.email
    if (!req.me && !(req.routeOptions.config as { public?: boolean }).public) throw new UserError('請先登入。', 401)
  })

  const fail = (req: FastifyRequest, reply: FastifyReply, status: number, error: string, more?: object) => reply.code(status).send({ error, ...more, ...platform?.failure(req.headers, status, error) })
  app.setErrorHandler(async (error: Error & { statusCode?: number; validation?: unknown }, req, reply) => {
    const known = error instanceof UserError ? error : await violation(req, error) ?? explainError(error)
    const { db } = (req.params ?? {}) as Partial<DatabaseParams>
    // 停用之後每一種修改都會被擋，原因各有不同的說法；一律說真正的原因。
    if (known && db && req.method !== 'GET' && [403, 503].includes(known.status) && databases.isFrozen(db)) return fail(req, reply, 409, FROZEN)
    if (known) return fail(req, reply, known.status, known.message, known instanceof ProblemsError ? { problems: known.problems } : undefined)
    if (error.statusCode === 413) return fail(req, reply, 413, '內容太多，請分成幾次進行。')
    if (error.statusCode && error.statusCode < 500) return fail(req, reply, error.statusCode, `請求格式不正確：${error.message}`)
    req.log.error(error)
    if (!logger) console.error(error)
    return fail(req, reply, 500, '伺服器發生錯誤，請稍後再試。')
  })
  if (platform) app.setNotFoundHandler((req, reply) => fail(req, reply, 404, '找不到這個網址，請確認路徑。'))

  /** 登入時帶來的姓名、帳號與部門記下來，大家才能用名字找到他。記不下來也照樣登入。 */
  const remember = async (token: string, { name, account, dept }: Identity) => {
    const me = name || account || dept ? await auth.user(token) : null
    if (me) await staff.remember([{ email: me.email, name: name ?? null, account: account ?? null, dept: dept ?? null }]).catch((e: Error) => console.error(`記不下姓名：${e.message}`))
  }

  // ---- 登入與帳號 ----

  const open = { public: true }
  const signIn = (reply: FastifyReply, session: { token: string; maxAge: number }) => {
    // 改用密碼登入後，登出時不必再經過登入服務。
    if (oidc) setCookie(reply, '', 0, COMPANY_COOKIE, LOGOUT)
    setCookie(reply, session.token, session.maxAge)
    return auth.user(session.token)
  }
  const adminOnly = async (req: FastifyRequest) => { if (!req.me!.admin) throw new UserError('只有管理員可以執行這個動作。', 403) }

  app.get('/api/me', { config: open }, async (req) => ({ me: req.me, companySignIn: oidc !== null || platform !== null, ordering, voice: voice !== null, brand: await readBrand(pool) }))

  app.put<{ Body: Display }>('/api/me/display', { schema: { body: object({ mode: { type: 'string', enum: ['auto', 'light', 'dark'] }, size: { type: 'integer', enum: SIZES }, density: { type: 'string', enum: ['compact', 'normal', 'roomy'] }, theme: { enum: [null, ...Object.keys(THEMES)] }, festive: { type: 'boolean' } }, ['mode', 'size', 'density', 'theme']) } },
    async (req) => { await saveDisplay(pool, req.me!.id, req.body); return {} })
  app.put<{ Body: { chapter: Chapter | null; at?: TourAt | null } }>('/api/me/toured', { schema: { body: object({ chapter: { anyOf: [{ type: 'string', enum: Object.keys(CHAPTERS) }, { type: 'null' }] },
    at: { anyOf: [object({ chapter: { type: 'string', enum: Object.keys(CHAPTERS) }, n: { type: 'integer', minimum: 0, maximum: 50 } }, ['chapter', 'n']), { type: 'null' }] } }, ['chapter']) } },
    async (req) => { await saveToured(pool, req.me!.id, req.body.chapter, req.body.at ?? null); if (req.body.chapter) sprouts.toured(req.me!.id, req.body.chapter); return {} })

  app.put<{ Body: Brand }>('/api/brand', { preHandler: adminOnly, schema: { body: object({ name: { type: 'string', maxLength: BRAND_NAME }, color: { anyOf: [{ type: 'string', pattern: '^#[0-9a-f]{6}$' }, { type: 'null' }] }, logo: { anyOf: [{ type: 'string', maxLength: LOGO_LENGTH, pattern: LOGO_PATTERN }, { type: 'null' }] } }, ['name', 'color', 'logo']) } },
    async (req) => { await saveBrand(pool, req.body); return {} })

  app.post<{ Body: { email: string; password: string } }>('/api/login',
    { config: open, schema: { body: object({ email: name, password: secretText }, ['email', 'password']) } },
    async (req, reply) => ({ me: await signIn(reply, await auth.login(req.body.email, req.body.password, req.ip)) }))

  app.post(LOGOUT, async (req, reply) => {
    await auth.logout(sessionToken(req)!)
    if (platform) return { next: null }
    setCookie(reply, '', 0)
    return { next: oidc && readCookie(req, COMPANY_COOKIE) ? within(url, `${LOGOUT}/company`).pathname : null }
  })

  if (oidc) {
    const flowCookie = (reply: FastifyReply, value: string, maxAge: number) => setCookie(reply, value, maxAge, FLOW_COOKIE, CALLBACK)
    // 只接受 # 後面的位置，所以不會被帶到別的網站。
    const home = (hash: string) => { const to = new URL(site); to.hash = hash; return to.href }
    const failed = (reply: FastifyReply, e: unknown) => {
      const problem = e instanceof SignInError ? e.problem : 'failed'
      // 使用者只看到簡短說明，原因留給維護的人。
      if (problem === 'unavailable' || problem === 'failed') console.error(`公司帳號登入失敗：${explain(e instanceof SignInError ? e.cause : e)}`)
      return reply.redirect(home(`sign-in/${problem}`))
    }

    app.get<{ Querystring: { to?: string } }>('/api/auth/oidc/login',
      { config: open, schema: { querystring: object({ to: { type: 'string', maxLength: 1500 } }) } },
      async (req, reply) => {
        try {
          const { url: next, cookie } = await oidc.begin(req.query.to ?? '')
          flowCookie(reply, cookie, FLOW_SECONDS)
          return reply.redirect(next)
        } catch (e) {
          return failed(reply, e)
        }
      })

    app.get(`${LOGOUT}/company`, { config: open }, async (req, reply) => {
      const idToken = readCookie(req, COMPANY_COOKIE)
      setCookie(reply, '', 0, COMPANY_COOKIE, LOGOUT)
      try {
        return reply.redirect(await oidc.end(idToken === 'large' ? undefined : idToken) ?? home(''))
      } catch (e) {
        return failed(reply, e)
      }
    })

    app.get<{ Querystring: { code?: string; error?: string } }>(CALLBACK, { config: open }, async (req, reply) => {
      // 從登入服務登出後也會回到這裡。
      if (!req.query.code && !req.query.error) return reply.redirect(home(''))
      flowCookie(reply, '', 0)
      try {
        const { identity, to, idToken } = await oidc.finish(new URL(req.url, url).search, readCookie(req, FLOW_COOKIE))
        // 瀏覽器不接受超過 4 KB 的 cookie；太大時只記住是公司帳號。被拒絕登入的人也要能換帳號。
        setCookie(reply, idToken.length < 3500 ? idToken : 'large', 86_400, COMPANY_COOKIE, LOGOUT)
        const session = await auth.loginWith(identity)
        await remember(session.token, identity)
        setCookie(reply, session.token, session.maxAge)
        return reply.redirect(home(to))
      } catch (e) {
        return failed(reply, e)
      }
    })
  }

  if (platform) {
    // 平台確認容器還在不在；不查資料庫，免得資料庫忙的時候被重新啟動。還原之後即將換成新的程式，畫面靠它知道新的好了沒。
    app.get('/health', async (_req, reply) => (restarting ? reply.code(503).send({ ok: false }) : { ok: true }))
    app.post<{ Body: { ticket: string } }>('/api/auth/launch', { config: open, schema: { body: object({ ticket: { type: 'string', minLength: 1, maxLength: 10_000 } }, ['ticket']) } }, async (req) => {
      try {
        const { identity, owner, byName, proof } = await platform.redeem(req.body.ticket)
        const { token } = await auth.loginWith(identity, { owner, sameEmail: byName })
        await remember(token, identity)
        const me = await auth.user(token)
        if (me) wishes?.remember(me.id, proof)
        return { me, token }
      } catch (e) {
        if (!(e instanceof SignInError)) throw e
        if (e.cause) console.error(`從平台登入失敗：${explain(e.cause)}`)
        throw new UserError(LAUNCH_PROBLEMS[e.problem] ?? LAUNCH_PROBLEMS.failed!, e.problem === 'unavailable' ? 503 : 403)
      }
    })
  }

  if (assistant) app.get('/assistant.json', { config: open }, async () => assistant)

  if (backup) {
    // 備份包含每個人的資料，不看 tabloom 裡的權限，所以只給平台的負責人；資料庫的密碼本來就是他填的。
    const ownerOnly = async (req: FastifyRequest) => { if (!req.me?.owner) throw new UserError('只有這個應用程式的負責人可以備份與還原。', 403) }
    app.addContentTypeParser('application/gzip', (_req, payload, done) => done(null, payload))
    app.get('/api/backup', { preHandler: ownerOnly }, async (_req, reply) => reply.type('application/gzip').send(Readable.from(await backup.make(), { objectMode: false })))
    app.put<{ Body: Readable }>('/api/backup', { preHandler: ownerOnly, bodyLimit: 600 * 1024 * 1024 }, async (req, reply) => {
      if (!(req.body instanceof Readable)) throw new UserError('請選擇備份檔。')
      await backup.restore(req.body)
      restarting = true
      // 備份可能是舊版本留下的，設定表要重新檢查；記在記憶體的內容也都過時了。
      reply.raw.once('close', () => restart?.())
      return {}
    })
  }

  // 邀請碼放在內容而不是網址裡，才不會留在伺服器紀錄。
  app.post<{ Body: { token: string } }>('/api/invite/check', { config: open, schema: { body: object({ token: name }, ['token']) } },
    async (req) => ({ email: await auth.inviteEmail(req.body.token) }))

  app.post<{ Body: { token: string; password: string } }>('/api/invite/accept',
    { config: open, schema: { body: object({ token: name, password: secretText }, ['token', 'password']) } },
    async (req, reply) => ({ me: await signIn(reply, await auth.acceptInvite(req.body.token, req.body.password)) }))

  // ---- 找同事 ----

  // 打的字放在內容裡，不會留在網址與伺服器紀錄。
  app.post<{ Body: { q: string } }>('/api/people/search', { schema: { body: object({ q: name }, ['q']) } }, async (req) => { await staff.allow(req.me!); return staff.search(req.body.q, req.me!.id) })
  app.post<{ Body: { items: string[] } }>('/api/people/find', { schema: { body: object({ items: list(name, 300) }, ['items']) } }, async (req) => { await staff.allow(req.me!, req.body.items.length); return staff.find(req.body.items, req.me!.id) })
  app.post<{ Body: { emails: string[] } }>('/api/people/names', { schema: { body: object({ emails: list(name, 2000) }, ['emails']) } }, async (req) => staff.names(req.me!, req.body.emails))
  app.get('/api/people/book', { preHandler: adminOnly }, async () => staff.book())
  const maybe = { type: ['string', 'null'], maxLength: 200 }
  app.post<{ Body: { people: Person[] } }>('/api/people/book', { bodyLimit: 8 * 1024 * 1024, preHandler: adminOnly, schema: { body: object({ people: list(object({ email: name, name: maybe, account: maybe, dept: maybe }, ['email', 'name', 'account', 'dept']), 20000) }, ['people']) } },
    async (req) => { await staff.fill(req.body.people); return {} })
  app.delete('/api/people/book', { preHandler: adminOnly }, async () => { await staff.clear(); return {} })

  app.get('/api/users', { preHandler: adminOnly }, async () =>
    (await pool.query<User>('select id::text, email, admin, active from tabloom.users order by email')).rows)

  app.post<{ Body: { email: string; admin: boolean } }>('/api/users/invite',
    { preHandler: adminOnly, schema: { body: object({ email: name, admin: { type: 'boolean' } }, ['email', 'admin']) } },
    async (req) => ({ existing: await auth.hasAccount(req.body.email), token: await auth.invite(req.body.email, req.body.admin) }))

  app.patch<{ Params: { id: string }; Body: { active?: boolean; admin?: boolean } }>('/api/users/:id',
    { preHandler: adminOnly, schema: { params: object({ id }, ['id']), body: object({ active: { type: 'boolean' }, admin: { type: 'boolean' } }, []) } },
    async (req) => {
      const { active, admin } = req.body
      if (req.params.id === req.me!.id) throw new UserError(active === undefined ? '不能更改自己是不是系統管理員，請另一位系統管理員操作。' : '不能停用自己的帳號。')
      if (admin !== undefined) await auth.setAdmin(req.params.id, admin)
      if (active !== undefined) await auth.setActive(req.params.id, active)
      return {}
    })

  app.get<{ Params: { id: string } }>('/api/users/:id/duties', { preHandler: adminOnly, schema: { params: object({ id }, ['id']) } }, async (req) => handoff.duties(req.params.id, req.me!.id))

  // ---- 群組 ----

  type GroupRequest = { Params: { id: string } }
  const groupParams = object({ id }, ['id'])
  // 分享時要選，所以登入的人都看得到有哪些群組；裡面有誰只給系統管理員，或已經分享給它的管理者。
  const groupCode = { type: 'string', maxLength: 40 }
  app.get('/api/groups', async (req) => groups.list(req.me!.admin))
  app.post<{ Body: { name: string; claim?: string; code?: string } }>('/api/groups', { preHandler: adminOnly, schema: { body: object({ name, claim: { type: 'string', minLength: 1, maxLength: 200 }, code: groupCode }, ['name']) } },
    async (req) => groups.create(req.body.name, req.body.claim ?? null, req.body.code))
  app.post<{ Body: { rows: { code: string; name: string }[] } }>('/api/groups/codes', { preHandler: adminOnly, schema: { body: object({ rows: { ...list(object({ code: groupCode, name }, ['code', 'name']), 2000), minItems: 1 } }, ['rows']) } },
    async (req) => { await groups.fill(req.body.rows); return {} })
  app.patch<GroupRequest & { Body: { name: string; code?: string } }>('/api/groups/:id', { preHandler: adminOnly, schema: { params: groupParams, body: object({ name, code: groupCode }, ['name']) } },
    async (req) => { await groups.rename(req.params.id, req.body.name, req.body.code); return {} })
  // 能分享的人先看一下這一組有誰；只給幾位，照看到的位數計次。
  app.get<GroupRequest>('/api/groups/:id/peek', { schema: { params: groupParams } }, async (req) => { await staff.allow(req.me!, PEEK); return groups.peek(req.params.id) })
  app.delete<GroupRequest>('/api/groups/:id', { preHandler: adminOnly, schema: { params: groupParams } },
    async (req) => { const leftover = await databases.endGroup(req.params.id); await groups.remove(req.params.id); return { leftover } })
  app.get<GroupRequest>('/api/groups/:id/people', { preHandler: adminOnly, schema: { params: groupParams } }, async (req) => groups.people(req.params.id))
  app.post<GroupRequest & { Body: { emails: string[] } }>('/api/groups/:id/people', { preHandler: adminOnly, schema: { params: groupParams, body: object({ emails: { ...list(name, 1000), minItems: 1 } }, ['emails']) } },
    async (req) => {
      await groups.open(req.params.id)
      const links: { email: string; token: string }[] = [], failed: string[] = [], users: string[] = []
      for (const raw of req.body.emails) {
        try {
          const { id: user, email, token } = await auth.colleague(raw, true)
          users.push(user)
          if (token) links.push({ email, token })
        } catch (e) {
          if (!(e instanceof UserError)) throw e
          failed.push(`${raw}：${e.message}`)
        }
      }
      await groups.add(req.params.id, users)
      void staff.met(req.body.emails)
      await databases.sync({})
      return { links, failed }
    })
  app.delete<{ Params: { id: string; user: string } }>('/api/groups/:id/people/:user', { preHandler: adminOnly, schema: { params: object({ id, user: id }, ['id', 'user']) } },
    async (req) => { await groups.manual(req.params.id); await groups.drop(req.params.id, req.params.user); await databases.sync({}); return {} })

  // ---- 部門調整與權限檢查 ----

  const emailText = { type: 'string', minLength: 3, maxLength: 320 }
  const rosterBody = { rows: list(object({ email: emailText, groups: list(name, 50), gone: { type: 'boolean' } }, ['email', 'groups', 'gone']), 5000), create: list(name, 200) }
  const regroupBody = { from: { ...list(id, 20), minItems: 1 }, to: { ...list(object({ name: { type: 'string', maxLength: 100 }, claim: { type: ['string', 'null'], maxLength: 200 }, people: { anyOf: [list(id, 5000), { type: 'null' }] } }, ['name', 'claim', 'people']), 20), minItems: 1 },
    shares: list(object({ id, to: list({ type: 'integer', minimum: 0 }, 20), keep: { type: 'boolean' } }, ['id', 'to', 'keep']), 2000) }
  const seenCode = { type: 'string', maxLength: 64 }
  const source = oidc ?? platform
  app.get('/api/org', { preHandler: adminOnly }, async () => org.news({ reads: source?.groupsClaim ?? null, fields: source?.fields ?? [] }))
  app.post<{ Body: { claim: string; change: 'lose' | 'gain' } }>('/api/org/accept', { preHandler: adminOnly, schema: { body: object({ claim: name, change: { type: 'string', enum: ['lose', 'gain'] } }, ['claim', 'change']) } },
    async (req) => { await org.accept(req.body.claim, req.body.change); return {} })
  app.post<{ Body: { group: string; claim: string } }>('/api/org/follow', { preHandler: adminOnly, schema: { body: object({ group: id, claim: name }, ['group', 'claim']) } },
    async (req) => { await org.follow(req.body.group, req.body.claim); return {} })
  const large = { bodyLimit: 4 * 1024 * 1024 }
  app.post<{ Body: RosterInput }>('/api/org/roster/preview', { ...large, preHandler: adminOnly, schema: { body: object(rosterBody, ['rows', 'create']) } }, async (req) => org.rosterPreview(req.body, req.me!.id))
  app.post<{ Body: RosterInput & { seen: string; sure: boolean } }>('/api/org/roster', { ...large, preHandler: adminOnly, schema: { body: object({ ...rosterBody, seen: seenCode, sure: { type: 'boolean' } }, ['rows', 'create', 'seen', 'sure']) } },
    async (req) => org.roster(req.body, req.me!.id, req.body.seen, req.body.sure))
  app.post<{ Body: { from: string[] } }>('/api/org/regroup/start', { preHandler: adminOnly, schema: { body: object({ from: regroupBody.from }, ['from']) } }, async (req) => org.regroupStart(req.body.from))
  app.post<{ Body: RegroupInput }>('/api/org/regroup/preview', { ...large, preHandler: adminOnly, schema: { body: object(regroupBody, ['from', 'to', 'shares']) } }, async (req) => org.regroupPreview(req.body))
  app.post<{ Body: RegroupInput & { seen: string } }>('/api/org/regroup', { ...large, preHandler: adminOnly, schema: { body: object({ ...regroupBody, seen: seenCode }, ['from', 'to', 'shares', 'seen']) } },
    async ({ body: { seen, ...input } }) => org.regroup(input, seen))
  const eventsQuery = { querystring: object({ person: { type: 'string', maxLength: 320 }, before: id }, []) }
  type EventsQuery = { Querystring: { person?: string; before?: string } }
  app.get<EventsQuery>('/api/org/events', { preHandler: adminOnly, schema: eventsQuery }, async (req) => org.events(null, req.query))
  // 先整理到最新，剛到期的才看得到。
  app.get('/api/access/whom', async (req) => { await databases.expire(req.me!.id); return reviews.whom(req.me!.id) })
  app.get('/api/access/todo', async (req): Promise<AccessTodo> => {
    const news = req.me!.admin ? await org.news({ reads: null, fields: [] }) : null
    return { reviews: await reviews.todo(req.me!.id), held: news?.held.reduce((n, h) => n + h.people.length, 0) ?? 0, renamed: news?.renamed.length ?? 0 }
  })
  app.get<Params>('/api/databases/:db/review', async (req) => { await databases.requireOwner(req.params.db, req.me!.id); return reviews.read(req.params.db) })
  const people = list(id, 2000)
  app.post<Params & { Body: ReviewAnswer }>('/api/databases/:db/review', { schema: { body: object({ keep: people, remove: people, follow: people, keepTeams: people, stopTeams: people }, ['keep', 'remove', 'follow', 'keepTeams', 'stopTeams']) } }, async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    return reviews.answer(req.params.db, req.me!.id, req.body)
  })
  app.get<Params & EventsQuery>('/api/databases/:db/access-events', { schema: eventsQuery }, async (req) => { await databases.requireOwner(req.params.db, req.me!.id); return org.events(req.params.db, req.query) })

  const dist = fileURLToPath(new URL('../web/dist', import.meta.url))
  const version = existsSync(join(dist, 'index.html')) ? versionIn(readFileSync(join(dist, 'index.html'), 'utf8')) : null

  // ---- 使用狀況與意見 ----

  const count = (maximum: number) => ({ type: 'integer', minimum: 0, maximum })
  app.post<{ Body: { items: UsageItem[] } }>('/api/usage',
    { schema: { body: object({ items: list(object({ event: name, n: count(1000), seconds: count(3600) }, ['event', 'n', 'seconds'])) }, ['items']) } },
    async (req) => { usage.report(req.me!.id, req.body.items); return {} })

  app.get('/api/usage', { preHandler: adminOnly }, async () => usage.read())
  app.get('/api/host', { preHandler: adminOnly }, () => hostProblems(hostFile))

  const said = { type: 'string', maxLength: MAX_FEEDBACK } as const, shots = list({ type: 'string', maxLength: Math.ceil(MAX_PICTURE / 3) * 4 }, MAX_SHOTS)
  const SHOTS_LIMIT = MAX_SHOTS * 3 * 1024 * 1024
  // steps 是剛才用過的功能；畫面上先給他看過，沒有附上時就不送。
  app.post<{ Body: { text: string; screen: string; named: boolean; shots?: string[]; steps?: string[]; pool?: boolean } }>('/api/feedback',
    { bodyLimit: SHOTS_LIMIT, schema: { body: object({ text: said, screen: { type: 'string', enum: Object.keys(SCREENS) }, named: { type: 'boolean' }, shots, steps: list({ type: 'string', enum: [...REPORTABLE] }, MAX_TRAIL), pool: { type: 'boolean' } }, ['text', 'screen', 'named']) } },
    async (req): Promise<Said> => {
      const { screen, named, steps, pool: there, shots = [] } = req.body, me = req.me!.id
      if (!req.body.text.trim()) throw new UserError('請先寫下你的意見。')
      const text = steps ? `${req.body.text.trim()}\n\n${contextOf(screen, steps, versionLabel(version))}` : req.body.text
      if (text.length > MAX_FEEDBACK) throw new UserError('寫太長了，請縮短一點。')
      // 那個服務會記下是誰，所以不留名的、有截圖的一律留在 tabloom。
      const toPool = wishes !== null && there === true && named && !shots.length
      if (toPool) {
        feedback.count(`user/${me}`)
        try { return { pool: { link: await wishes.draft(me, text) } } } catch (e) { console.error(`意見沒有放進收需求的服務，改由 tabloom 收：${explain(e)}`) }
      }
      await feedback.add(toPool ? null : `user/${me}`, { text, screen, user: named ? me : null, shots })
      return toPool ? { missed: true } : {}
    })
  app.get('/api/feedback', async (req) => ({ mine: await feedback.mine(req.me!.id), waiting: req.me!.admin ? await feedback.waiting() : 0, pool: wishes?.name ?? null, version: versionLabel(version) }))
  app.get('/api/feedback/pool', async (req) => {
    if (!wishes) throw new UserError('這裡沒有接收需求的服務。', 404)
    try { return await wishes.mine(req.me!.id) } catch (e) {
      console.error(`查不到收需求的服務的進度：${explain(e)}`)
      throw new UserError(e instanceof SignInError && e.problem === 'expired' ? `要看「${wishes.name}」的進度，請從平台重新打開 tabloom。` : `現在查不到「${wishes.name}」的進度，請稍後再試。`, 503)
    }
  })
  app.post('/api/feedback/seen', async (req) => { await feedback.seen(req.me!.id); return {} })
  app.get<{ Params: { id: string; n: string } }>('/api/feedback/:id/shots/:n', { schema: { params: object({ id, n: { type: 'string', pattern: '^[0-9]$' } }, ['id', 'n']) } },
    async (req) => ({ data: await feedback.shot(req.params.id, Number(req.params.n), req.me!) }))

  app.get('/api/feedback/inbox', { preHandler: adminOnly }, async () => feedback.inbox())
  app.post<{ Body: { ids: string[]; state: Verdict; reply: string } }>('/api/feedback/answer', { preHandler: adminOnly, schema: { body: object({ ids: list(id, 500), state: { type: 'string', enum: ['planned', 'done', 'declined'] }, reply: { type: 'string', maxLength: MAX_REPLY } }, ['ids', 'state', 'reply']) } },
    async (req) => { await feedback.answer(req.body.ids, req.body.state, req.body.reply); return {} })
  app.post<{ Body: { name: string } }>('/api/feedback/keys', { preHandler: adminOnly, schema: { body: object({ name }, ['name']) } }, async (req) => ({ token: await feedback.addKey(req.body.name) }))
  app.delete<{ Params: { id: string } }>('/api/feedback/keys/:id', { preHandler: adminOnly, schema: { params: object({ id }, ['id']) } }, async (req) => { await feedback.dropKey(req.params.id); return {} })

  // 其他系統送進來的。放在平台時認平台給的身分，其他時候認只能送意見的金鑰；先認出是誰，才收內容。
  type Outside = { key: { id: string; name: string } } | { user: string }
  const senders = new WeakMap<FastifyRequest, Outside>()
  const fromOutside = async (req: FastifyRequest, reply: FastifyReply) => {
    if (platform) {
      const who = await platform.person(req.headers), me = who && await auth.known(who)
      if (!me) throw new UserError('認不出你是誰，請先從平台打開一次 tabloom。', 401)
      return void senders.set(req, { user: me.id })
    }
    const [, token = ''] = /^Bearer +(\S+)$/i.exec(req.headers.authorization ?? '') ?? [], key = await feedback.useKey(token)
    if (!key) { reply.header('www-authenticate', 'Bearer'); throw new UserError('金鑰不正確或已經失效。請把送意見用的金鑰放在 Authorization: Bearer 標頭。', 401) }
    senders.set(req, { key })
  }
  app.post<{ Body: { text: string; from?: string; shots?: string[] } }>('/api/v1/feedback', { config: { public: true }, onRequest: fromOutside, bodyLimit: SHOTS_LIMIT, schema: { body: object({ text: said, from: name, shots }, ['text']) } },
    async (req) => {
      const by = senders.get(req)!, shots = req.body.shots ?? []
      const sent = 'key' in by ? await feedback.add(`key/${by.key.id}`, { text: req.body.text, screen: null, user: null, shots, key: by.key, reporter: req.body.from })
        : await feedback.add(`user/${by.user}`, { text: req.body.text, screen: null, user: by.user, shots, source: '平台上的其他程式' })
      return { id: sent, state: 'new' }
    })
  app.get<{ Params: { id: string } }>('/api/v1/feedback/:id', { config: { public: true }, onRequest: fromOutside, schema: { params: object({ id }, ['id']) } },
    async (req) => { const by = senders.get(req)!; return feedback.progress(req.params.id, 'key' in by ? { key: by.key.id } : by) })

  // ---- 每個人自己的小苗，只有本人看得到 ----

  app.get('/api/sprout', async (req) => sprouts.read(req.me!.id))
  app.post<{ Body: { skin: string } }>('/api/sprout/skins', { schema: { body: object({ skin: name }, ['skin']) } }, async (req) => sprouts.buy(req.me!.id, req.body.skin))
  app.put<{ Body: Worn }>('/api/sprout/worn', { schema: { body: object(Object.fromEntries(Object.keys(SLOTS).map((s) => [s, name]))) } }, async (req) => sprouts.wear(req.me!.id, req.body))
  app.put<{ Body: { off: boolean } }>('/api/sprout/off', { schema: { body: object({ off: { type: 'boolean' } }, ['off']) } }, async (req) => sprouts.hide(req.me!.id, req.body.off))

  // ---- 資料庫連線 ----

  const credentials = { username: { type: 'string', minLength: 1, maxLength: 200 }, password: secretText }
  type Params = { Params: DatabaseParams }

  app.get('/api/databases', async (req) => {
    if (!playground) return databases.list(req.me!.id)
    await playground.join(req.me!)
    const shared = await playground.find(), all = await databases.list(req.me!.id)
    return all.map((d) => (d.id === shared?.id ? { ...d, playground: playgroundDaily ? 'daily' : 'manual' } : d))
  })
  if (playground) {
    app.get('/api/playground', { preHandler: adminOnly }, (req) => playground.plan(req.me!))
    app.post<{ Body: { tables: string[] } }>('/api/playground/reset', { preHandler: adminOnly, schema: { body: object({ tables: list(name, 10_000) }, ['tables']) } },
      async (req) => { await playground.reset(req.me!.email, req.body.tables); return {} })
  }

  const connection = {
    host: { ...name, minLength: 1 }, port: { type: 'integer', minimum: 1, maximum: 65535 }, database: { ...name, minLength: 1 },
    schema: { ...name, minLength: 1 }, ssl: { type: 'string', enum: ['verify', 'require', 'disable'] }, ...credentials,
  }
  app.post<{ Body: { name: string } & Target & Credentials }>('/api/databases',
    { schema: { body: object({ name, ...connection }, ['name', ...Object.keys(connection)]) } },
    async (req) => {
      if (ordering && !req.me!.admin) throw new UserError('這裡的資料庫由系統管理員配發，請按「申請資料庫」。', 403)
      const { name, username, password, ...target } = req.body
      const added = await databases.add(req.me!.id, name, target, { username, password })
      await registrar.log(added, 'add', req.me!.email)
      return added
    })

  app.patch<Params & { Body: { name: string } }>('/api/databases/:db', { schema: { body: object({ name }, ['name']) } },
    async (req) => { await databases.rename(req.params.db, req.me!.id, req.body.name); return {} })

  app.delete<Params>('/api/databases/:db', async (req) => {
    const { db } = req.params, me = req.me!
    const gone = await databases.isOwner(db, me.id) ? (await databases.list(me.id)).find((d) => d.id === db) : null
    // 帳號密碼只有 tabloom 知道，移除連線之後沒有人打得開。
    if (gone?.given) throw new UserError('這是配發的資料庫，移除連線之後沒有人打得開。不再需要時，請到「關於這個資料庫」停用。', 409)
    const leftover = await databases.remove(db, me.id)
    // 資料還在，但以後 tabloom 看不到它；留下位置，資料庫管理者才知道要去哪裡找。
    if (gone) await registrar.log(gone, 'remove', me.email, `${gone.host}:${gone.port}/${gone.database}/${gone.schema}`)
    return { leftover }
  })

  // ---- 依業務申請新的資料庫 ----

  type OrderRequest = { Params: { id: string } }
  const orderParams = object({ id }, ['id'])
  app.get('/api/orders/mine', async (req) => orders.mine(req.me!.id))
  app.post<{ Body: OrderInput }>('/api/orders', { schema: { body: object({ dept: { type: 'string', maxLength: 60 }, name: { type: 'string', maxLength: 60 }, purpose: { type: 'string', maxLength: 500 }, secrecy: { type: ['string', 'null'], enum: [...Object.keys(SECRECY), null] } }, ['dept', 'name', 'purpose', 'secrecy']) } },
    async (req) => {
      if (!ordering) throw new UserError('這裡不用申請，可以自己加入資料庫。', 409)
      await orders.ask(req.me!.id, req.body)
      return {}
    })
  app.delete<OrderRequest>('/api/orders/:id', { schema: { params: orderParams } }, async (req) => { await orders.drop(req.me!.id, req.params.id); return {} })
  app.get('/api/orders', { preHandler: adminOnly }, async () => ({ auto: provisioner !== null, orders: await orders.list() }))
  app.post<OrderRequest & { Body: { connection?: Target & Credentials } }>('/api/orders/:id/approve',
    { preHandler: adminOnly, schema: { params: orderParams, body: object({ connection: object(connection, Object.keys(connection)) }, []) } },
    async (req) => {
      const by = req.me!
      await orders.approve(req.params.id, by.id, async (order) => {
        const give = async (target: Target, credentials: Credentials) => {
          const added = await databases.add(order.user, order.name, target, credentials, true)
          await registrar.log(added, 'give', by.email, `給 ${order.email}`)
          return added
        }
        if (!provisioner) {
          if (!req.body.connection) throw new UserError('請填寫要配發的資料庫連線。')
          const { username, password, ...target } = req.body.connection
          return give(target, { username, password })
        }
        const made = await provisioner.create(order)
        try { return await give(made.target, made.credentials) } catch (e) {
          await provisioner.discard({ ...made.target, username: made.credentials.username }).catch((left: Error) => console.error(`「${made.target.schema}」沒有加入 tabloom，也收不回來，請資料庫管理者刪除：${left.message}`))
          throw e
        }
      })
      return {}
    })
  app.post<OrderRequest & { Body: { reply: string } }>('/api/orders/:id/refuse', { preHandler: adminOnly, schema: { params: orderParams, body: object({ reply: { type: 'string', maxLength: 500 } }, ['reply']) } },
    async (req) => { await orders.refuse(req.params.id, req.me!.id, req.body.reply.trim()); return {} })

  // ---- 負責人、保留多久、停用與刪除 ----

  /** 自己負責的資料庫有哪些要決定；一打開就問，不必等管理員來催。 */
  app.get('/api/questions', async (req) => registrar.questions(req.me!.id, req.me!.admin))
  app.get<Params>('/api/databases/:db/about', async (req) => {
    await databases.requireMember(req.params.db, req.me!.id)
    return registrar.about(req.params.db, req.me!.id)
  })
  const orNull = (values: string[]) => ({ type: ['string', 'null'], enum: [...values, null] })
  app.put<Params & { Body: AboutInput }>('/api/databases/:db/about', { schema: { body: object({
    dept: { type: 'string', maxLength: 60 }, purpose: { type: 'string', maxLength: 500 }, secrecy: orNull(Object.keys(SECRECY)), keep: orNull(['none', 'until', 'forever']),
    keepUntil: { type: ['string', 'null'], pattern: '^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$' }, deputy: { ...id, type: ['string', 'null'] },
  }, ['dept', 'purpose', 'secrecy', 'keep', 'keepUntil', 'deputy']) } }, async (req) => {
    await databases.requireMember(req.params.db, req.me!.id)
    await registrar.saveAbout(req.params.db, req.me!, req.body)
    return {}
  })
  app.post<Params>('/api/databases/:db/kept', async (req) => {
    await databases.requireMember(req.params.db, req.me!.id)
    await registrar.keep(req.params.db, req.me!)
    return {}
  })
  app.put<Params & { Body: { state: DbState; note: string; objections?: number } }>('/api/databases/:db/state', { schema: { body: object({
    state: { type: 'string', enum: ['active', 'readonly', 'archived'] }, note: { type: 'string', maxLength: 500 }, objections: { type: 'integer', minimum: 0 },
  }, ['state', 'note']) } }, async (req) => {
    await databases.requireMember(req.params.db, req.me!.id)
    return registrar.move(req.params.db, req.me!, req.body.state, req.body.note, req.body.objections)
  })
  /** 空白是收回。 */
  app.put<Params & { Body: { note: string } }>('/api/databases/:db/objection', { schema: { body: object({ note: { type: 'string', maxLength: 500 } }, ['note']) } }, async (req) => {
    await databases.requireMember(req.params.db, req.me!.id)
    await registrar.object(req.params.db, req.me!.id, req.body.note)
    return {}
  })
  /** 刪除之前看清楚會刪掉哪些表。 */
  app.get<Params>('/api/databases/:db/data', async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    return { tables: (await databases.tableList(req.params.db, req.me!.id)).map((t) => t.name) }
  })
  app.delete<Params & { Body: { name: string; tables: string[] } }>('/api/databases/:db/data', { schema: { body: object({ name, tables: { type: 'array', items: { type: 'string' } } }, ['name', 'tables']) } }, async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    const place = provisioner && (await databases.list(req.me!.id)).find((d) => d.id === req.params.db && d.given)
    const done = await registrar.destroy(req.params.db, req.me!, req.body.name, req.body.tables)
    // 資料已經刪了；空的地方與帳號沒收回也不影響別人，留給資料庫管理者看。
    if (place) await provisioner!.discard(place).catch((e: Error) => console.error(`「${place.schema}」的資料已經刪除，但空的 schema 與帳號還在，請資料庫管理者處理：${e.message}`))
    return done
  })

  // 平台總覽：只有管理用的資訊，看不到表格名稱與內容。
  app.get('/api/registry', { preHandler: adminOnly }, async () =>
    registrar.read(await hostBackup(hostFile) ?? { by: backup ? 'screen' : 'service', last: null, failed: false, drill: null }))
  app.post('/api/registry/check', { preHandler: adminOnly }, async () => { await registrar.check(); return {} })
  app.put<{ Body: Policy }>('/api/registry/policy', { preHandler: adminOnly, schema: { body: object(Object.fromEntries(Object.keys(POLICY).map((k) => [k, { type: 'integer', minimum: 1, maximum: 3650 }])), Object.keys(POLICY)) } },
    async (req) => { await registrar.setPolicy(req.body, req.me!.email); return {} })
  app.post<{ Body: { note: string } }>('/api/registry/drill', { preHandler: adminOnly, schema: { body: object({ note: { type: 'string', maxLength: 500 } }, ['note']) } },
    async (req) => { await registrar.log(null, 'drill', req.me!.email, req.body.note.trim()); return {} })

  app.put<Params & { Body: Credentials }>('/api/databases/:db/credentials',
    { schema: { body: object(credentials, ['username', 'password']) } },
    async (req) => { await databases.setCredentials(req.params.db, req.me!.id, req.body); return {} })

  app.get<Params>('/api/databases/:db/members', async (req) => databases.members(req.params.db, req.me!.id))

  const until = { type: ['string', 'null'], maxLength: 40 }
  type Terms = { access: Access; hidden?: string[]; until?: string | null }
  app.post<Params & { Body: { email: string } & Partial<Terms> }>('/api/databases/:db/members',
    { schema: { body: object({ email: name, access, hidden: list(name, 1000), until }, ['email']) } },
    async (req): Promise<Shared> => {
      // 先確認是管理者，才查詢或建立對方的帳號。
      await databases.requireOwner(req.params.db, req.me!.id)
      const { token, ...member } = await auth.colleague(req.body.email, req.me!.admin)
      const shared = await databases.share(req.params.db, req.me!.id, member, req.body.access ?? null, req.body)
      void staff.met([req.body.email])
      return { token, ...shared }
    })

  app.patch<{ Params: DatabaseParams & { user: string }; Body: Omit<Terms, 'hidden'> }>('/api/databases/:db/members/:user',
    { schema: { params: object({ db: id, user: id }, ['db', 'user']), body: object({ access, until }, ['access']) } },
    async (req): Promise<Shared> => ({ token: null, ...await databases.setAccess(req.params.db, req.me!.id, req.params.user, req.body.access, req.body) }))

  app.delete<{ Params: DatabaseParams & { user: string } }>('/api/databases/:db/members/:user',
    async (req) => ({ leftover: await databases.removeMember(req.params.db, req.me!.id, req.params.user) }))

  app.post<{ Params: DatabaseParams & { user: string } }>('/api/databases/:db/members/:user/follow', { schema: { params: object({ db: id, user: id }, ['db', 'user']) } },
    async (req) => ({ leftover: await databases.followGroup(req.params.db, req.me!.id, req.params.user) }))

  type ShareRequest = { Params: DatabaseParams & { id: string } }
  app.post<Params & { Body: { group: string; access: 'view' | 'edit'; hidden?: string[] } }>('/api/databases/:db/groups',
    { schema: { body: object({ group: id, access, hidden: list(name, 1000) }, ['group', 'access']) } },
    async (req) => databases.addShare(req.params.db, req.me!.id, req.body.group, req.body.access, req.body.hidden ?? []))
  app.patch<ShareRequest & { Body: { access: 'view' | 'edit' } }>('/api/databases/:db/groups/:id', { schema: { params: object({ db: id, id }, ['db', 'id']), body: object({ access }, ['access']) } },
    async (req) => databases.setShare(req.params.db, req.me!.id, req.params.id, req.body.access))
  app.delete<ShareRequest>('/api/databases/:db/groups/:id', { schema: { params: object({ db: id, id }, ['db', 'id']) } },
    async (req) => ({ leftover: await databases.removeShare(req.params.db, req.me!.id, req.params.id) }))

  // 還不是成員的人也能申請，所以不經過 load，也不透露名稱與管理者。
  const accessOf = async (req: { params: unknown; me: Me | null }) => (await databases.list(req.me!.id)).find((d) => d.id === (req.params as DatabaseParams).db)?.access
  app.get<Params>('/api/databases/:db/requests/mine', async (req) => requests.mine(req.params.db, req.me!.id, await accessOf(req)))
  app.post<Params & { Body: { access: 'view' | 'edit'; note: string } }>('/api/databases/:db/requests', { schema: { body: object({ access, note: { type: 'string', maxLength: 500 } }, ['access', 'note']) } },
    async (req) => { await requests.ask(req.params.db, req.me!.id, req.body.access, req.body.note.trim(), await accessOf(req)); return {} })
  app.delete<Params>('/api/databases/:db/requests/mine', async (req) => { await requests.withdraw(req.params.db, req.me!.id); return {} })
  app.get<Params>('/api/databases/:db/requests', async (req) => { await databases.requireOwner(req.params.db, req.me!.id); return requests.list(req.params.db) })
  app.post<ShareRequest & { Body: { access: 'view' | 'edit'; hidden?: string[]; open?: string[]; until?: string | null } }>('/api/databases/:db/requests/:id/approve',
    { schema: { params: object({ db: id, id }, ['db', 'id']), body: object({ access, hidden: list(name, 1000), open: list(name, 1000), until }, ['access']) } },
    async (req): Promise<Shared> => {
      await databases.requireOpen(req.params.db, req.me!.id)
      const member = await requests.waiting(req.params.db, req.params.id)
      const shared = await databases.share(req.params.db, req.me!.id, member, req.body.access, req.body)
      await requests.approve(req.params.id, req.me!.id)
      return { token: null, ...shared }
    })
  app.post<ShareRequest & { Body: { reply: string } }>('/api/databases/:db/requests/:id/refuse', { schema: { params: object({ db: id, id }, ['db', 'id']), body: object({ reply: { type: 'string', maxLength: 500 } }, ['reply']) } },
    async (req) => { await databases.requireOwner(req.params.db, req.me!.id); await requests.refuse(req.params.db, req.params.id, req.me!.id, req.body.reply.trim()); return {} })
  app.put<Params & { Body: { user: string } }>('/api/databases/:db/owner', { schema: { body: object({ user: id }, ['user']) } },
    async (req) => {
      const { to, ...done } = await databases.handOver(req.params.db, req.me!.id, req.body.user)
      await registrar.handed(req.params.db, req.me!.email, to)
      await handoff.tellAll(req.params.db, req.body.user, req.me!.email)
      return done
    })

  app.post<Params>('/api/databases/:db/owner/take', async (req) => {
    const { from, ...done } = await registrar.takeOver(req.params.db, req.me!)
    await handoff.tellAll(req.params.db, req.me!.id, from)
    return done
  })

  app.get<Params>('/api/databases/:db/accounts', async (req) => databases.accounts(req.params.db, req.me!.id))

  app.post<Params & { Body: { name: string; access: AppAccount['access'] } }>('/api/databases/:db/accounts',
    { schema: { body: object({ name, access: { type: 'string', enum: ['view', 'edit'] } }, ['name', 'access']) } },
    async (req) => databases.addAccount(req.params.db, req.me!.id, req.body.name, req.body.access))

  type AccountRequest = { Params: DatabaseParams & { id: string } }
  const accountParams = { schema: { params: object({ db: id, id }, ['db', 'id']) } }
  app.post<AccountRequest>('/api/databases/:db/accounts/:id/password', accountParams,
    async (req) => databases.resetAccount(req.params.db, req.me!.id, req.params.id))

  app.patch<AccountRequest & { Body: { name: string; access: AppAccount['access']; /** 原本不給它看，現在開放的表。 */ open?: string[] } }>('/api/databases/:db/accounts/:id',
    { schema: { ...accountParams.schema, body: object({ name, access: { type: 'string', enum: ['view', 'edit'] }, open: list(name, 1000) }, ['name', 'access']) } },
    async (req) => databases.changeAccount(req.params.db, req.me!.id, req.params.id, req.body.name, req.body.access, req.body.open))

  app.delete<AccountRequest>('/api/databases/:db/accounts/:id', accountParams,
    async (req) => { await databases.removeAccount(req.params.db, req.me!.id, req.params.id); return {} })

  app.get<Params>('/api/databases/:db/keys', async (req) => databases.keys(req.params.db, req.me!.id))

  const keyTables = list(name, 1000)
  // 金鑰看不到的表格直接不選，所以沒有 hidden。
  const fixedCondition = { match, filters: fixedFilters }, closedColumns = { type: 'object', maxProperties: 2000, propertyNames: name, additionalProperties: { type: 'string', enum: ['mask', 'hide'] } }
  const keyLimits = { type: 'object', maxProperties: 1000, propertyNames: name, additionalProperties: object({ ...fixedCondition, columns: closedColumns }, ['match', 'filters']) }
  type KeyBody = { name?: string; tables: string[]; limits?: Record<string, RowLimit> }
  app.post<Params & { Body: KeyBody & { name: string } }>('/api/databases/:db/keys',
    { schema: { body: object({ name, tables: keyTables, limits: keyLimits }, ['name', 'tables']) } },
    async (req) => databases.addKey(req.params.db, req.me!.id, req.body.name, req.body.tables, req.body.limits))

  /** 還沒儲存前先看金鑰會看得到幾筆。 */
  app.post<{ Params: TableParams; Body: RowLimit }>('/api/databases/:db/keys/preview/:table', { schema: { body: object({ ...fixedCondition, columns: closedColumns }, ['match', 'filters']) } }, async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    const { target, cat } = await load(req)
    return previewLimit(target, cat, cat.table(req.params.table), req.body, '')
  })

  app.put<AccountRequest & { Body: KeyBody }>('/api/databases/:db/keys/:id',
    { schema: { ...accountParams.schema, body: object({ name, tables: keyTables, limits: keyLimits }, ['tables']) } },
    async (req) => { await databases.setKeyTables(req.params.db, req.me!.id, req.params.id, req.body.tables, req.body.limits, req.body.name); return {} })

  app.post<AccountRequest>('/api/databases/:db/keys/:id/token', accountParams,
    async (req) => databases.renewKey(req.params.db, req.me!.id, req.params.id))

  app.delete<AccountRequest>('/api/databases/:db/keys/:id', accountParams,
    async (req) => databases.removeKey(req.params.db, req.me!.id, req.params.id))

  // ---- 表格 ----

  type DbRequest = { params: unknown; me: Me | null }

  const load = async (req: DbRequest) => {
    const { db } = req.params as DatabaseParams
    const { pool: target, schema, access } = await databases.connect(db, req.me!.id)
    return { target, access, cat: forMe(await Catalog.load(target, schema, metaOf(pool, db, req.me!.id)), req.me!.id) }
  }

  /** 收進封存區的表還能做的：查詢、只影響自己的、拿回來，以及設定裡自己會檢查的。沒有列在這裡的都擋下來，以後新加的也一樣。 */
  const ON_SHELF = new Set(['PUT /idle', 'DELETE ', 'PUT /pin', 'PUT /last', 'POST /views', 'POST /query', 'POST /answer', 'POST /chart', 'POST /wide', 'POST /links', 'POST /attached/read', 'POST /compare', 'POST /past', 'POST /narrow',
    'POST /across', 'POST /across/groups', 'POST /across/export', 'POST /projections/marks', 'POST /suspects', 'POST /handed'])
  const OF_TABLE = '/api/databases/:db/tables/:table'
  app.addHook('preValidation', async (req) => {
    const { db, table } = (req.params ?? {}) as Partial<TableParams>, { url: route = '' } = req.routeOptions
    if (!db || !table || !req.me || !/^\d{1,18}$/.test(db) || req.method === 'GET' || req.method === 'HEAD' || !route.startsWith(OF_TABLE) || ON_SHELF.has(`${req.method} ${route.slice(OF_TABLE.length)}`)) return
    const { rows: shelf } = await pool.query<{ name: string }>('select table_name as name from tabloom.table_use where database_id = $1 and archived_at is not null', [db])
    if (!shelf.some((t) => t.name === table)) return
    // 用他自己看得到的來看，看不到的照舊說找不到。
    const at = (await load(req)).cat.tables.find((t) => t.name === table)
    if (at) rows.checkOpen(at)
  })

  // 路徑裡有資料庫的，每一個會寫入的都先看內容裡的圖片與檔案；用金鑰的在 personal。
  app.addHook('preHandler', async (req) => {
    const { db, table } = (req.params ?? {}) as Partial<TableParams>
    if (!db || !req.me || req.method === 'GET' || !hasRefs(req.body)) return
    // 匯入前的檢查什麼都不會寫進去，那時圖片還沒上傳。
    if (req.routeOptions.url!.endsWith('/import') && (req.body as { check?: boolean }).check === true) return
    // 不是成員的人也能填，他本來就不能放圖片。
    if (req.routeOptions.url === '/api/databases/:db/forms/:id') throw new UserError('這份表單不能放圖片或檔案。')
    const { target, cat } = await load(req)
    await checkRefs({ settings: pool, db: target, cat, history, database: db, user: req.me.id }, req.body, table)
  })

  /**
   * 結構與設定分別在兩個資料庫，各開一個交易。先提交使用者的資料庫：
   * 萬一設定沒跟上，只會少了選項或檢視，不會留下指向不存在結構的設定。
   */
  const change = async <T>(req: DbRequest, run: (tx: pg.PoolClient, cat: Catalog) => Promise<T>) => {
    const { db } = req.params as DatabaseParams
    const { pool: target, schema } = await databases.connect(db, req.me!.id)
    return transaction(pool, (settings) => restructure(target, async (tx) =>
      run(tx, await Catalog.load(tx, schema, metaOf(settings, db, req.me!.id)))))
  }

  /** 調整之後，每個人看不到的仍然看不到。 */
  const keeping = async <T>(tx: pg.PoolClient, cat: Catalog, run: () => Promise<T>) => {
    const result = await keepDeciding(tx, cat, () => keepColumns(tx, cat, () => Catalog.load(tx, cat.schema, cat.meta), run))
    // 欄位改名、換類型之後，要同意才能改的還是那幾欄。
    await syncGates(tx, cat.meta.db, cat.meta.database, cat.schema)
    return result
  }

  /**
   * 調整表格的結構。能改的同事在資料庫裡沒有這個權限，由 tabloom 確認後用管理者的帳號代為執行。
   * check 用他自己看得到的結構檢查要求裡提到的表格與欄位，免得碰到或透露看不到的內容。
   * 有些調整只改 tabloom 的設定，PostgreSQL 不會擋，所以用自己帳號執行的人也要檢查。
   */
  const alter = async <T>(req: DbRequest & { body?: unknown }, check: (mine: Catalog) => void, run: (tx: pg.PoolClient, cat: Catalog) => Promise<T>) => {
    try { return await alterAs(req, check, run) } catch (e) {
      const said = e instanceof UserError ? hushed([e.message])[0]! : null
      throw said !== null && said !== (e as Error).message && !await isManager(req) ? new UserError(said, (e as UserError).status) : e
    }
  }
  /** 不是管理者的，只知道有幾個程式在用，看不到它們的名稱。 */
  const hushed = (who: string[]) => {
    const programs = who.filter((w) => PROGRAM.test(w)), whole = programs.filter((w) => w.replace(PROGRAM, '') === '')
    return [...who.filter((w) => !whole.includes(w)).map((w) => w.replace(new RegExp(PROGRAM, 'g'), '給其他程式用的$1')), ...(whole.length ? [`${whole.length} 個其他程式`] : [])]
  }
  const PROGRAM = /(金鑰|帳號)「[^」]*」/
  const alterAs = async <T>(req: DbRequest & { body?: unknown }, check: (mine: Catalog) => void, run: (tx: pg.PoolClient, cat: Catalog) => Promise<T>) => {
    const { db } = req.params as DatabaseParams
    const manager = await databases.asManager(db, req.me!.id)
    const looked = async () => { const { cat } = await load(req); check(cat); return cat }
    const mine = manager && await looked()
    const watching = await watches.reshaping({ database: db, user: req.me!.id }, async () => mine || looked(), (req.params as Partial<TableParams>).table)
    /** 調整好了，記下欄位怎麼變了，訂閱的人才收得到。 */
    const told = async <R>(tx: pg.PoolClient, cat: Catalog, run: () => Promise<R>) => {
      const save = await watching?.(tx, cat), result = await run()
      await save?.(cat.meta.db, await Catalog.load(tx, cat.schema, cat.meta))
      return result
    }
    if (!manager || !mine) return change(req, (tx, cat) => { check(cat); return told(tx, cat, () => keeping(tx, cat, () => run(tx, cat))) })
    let all: Catalog | undefined
    try {
      return await transaction(pool, (settings) => restructure(manager.pool, async (tx) => {
        const cat = all = await Catalog.load(tx, manager.schema, metaOf(settings, db, manager.user))
        const mine = await databases.username(db, req.me!.id)
        if (mine) await actFor(tx, mine)
        return told(tx, cat, () => keeping(tx, cat, () => run(tx, cat)))
      }))
    } catch (e) {
      throw all && e instanceof UserError && mentionsUnseen(e.message, mine, all, req) ? new UserError(UNSEEN, 409) : e
    }
  }

  const UNSEEN = '有你看不到的內容用到它，所以不能這樣改。請管理者處理。'
  /** 用管理者的帳號執行時，說明裡可能寫到他看不到的表格或欄位；他自己寫在要求裡的不算。 */
  const mentionsUnseen = (message: string, mine: Catalog, all: Catalog, req: DbRequest & { body?: unknown }) => {
    const names = (cat: Catalog) => cat.tables.flatMap((t) => [t.name, ...t.fields.map((f) => f.name), ...t.views.map((v) => v.name)])
    // 別人刪除的表格也看不到。
    const deleted = (cat: Catalog, by?: string) => cat.aside.flatMap((g) => (by === undefined || g.by === by ? [g.name, g.table] : []))
    const seen = new Set([...names(mine), ...deleted(mine, req.me!.id)])
    const said = JSON.stringify([req.params, req.body])
    return [...names(all), ...deleted(all)].some((n) => !seen.has(n) && message.includes(`「${n}」`) && !said.includes(JSON.stringify(n)))
  }

  /** 只能調整自己負責的表格。 */
  const own = (req: { params: unknown; method?: string }, mine: Catalog) => {
    const { table: name, field } = req.params as TableParams & { field?: string }
    const table = mine.table(name)
    // 封存的只能拿回來或刪除。
    if (!(req.method === 'DELETE' && field === undefined)) rows.checkOpen(table)
    if (!ownsTable(table)) throw new UserError('只有建立這張表的人與管理者可以調整它。', 403)
    if (field !== undefined) mine.field(table, field)
    return table
  }

  /**
   * 建立表格，並記下由誰負責調整；hiddenFrom 是看不到這張表的同事，只有管理者能指定。draft 是先當草稿。
   * 從一張草稿拆出來的也是草稿，給同樣的人看，不然內容會跟著露出去。
   */
  const create = async <T>(req: DbRequest & { body: unknown }, check: (mine: Catalog) => void, run: (tx: pg.PoolClient, cat: Catalog) => Promise<{ result: T; /** 建立了哪一張，或哪幾張。 */ name: string | string[] }>) => {
    const { db } = req.params as DatabaseParams
    const hidden: Managed[] = []
    for (const user of new Set((req.body as { hiddenFrom?: string[] }).hiddenFrom)) hidden.push(await databases.managedMember(db, req.me!.id, user))
    const { access } = await databases.connect(db, req.me!.id)
    if (access === 'view') throw new UserError('你只能看，不能建立新表。請管理者建立，或改成「可以改」。', 403)
    return alter(req, check, async (tx, cat) => {
      const { result, name } = await run(tx, cat)
      const made = [name].flat()
      if (access) for (const one of made) await cat.meta.addManager(one, await tableOid(tx, cat, one), req.me!.id)
      const from = (req.params as Partial<TableParams>).table, source = from === undefined ? undefined : (await cat.meta.drafts()).find((d) => d.name === from)
      // 和建立表格在同一個交易裡，所以對方從頭到尾都看不到。
      if (source || (req.body as { draft?: boolean }).draft) {
        const now = await Catalog.load(tx, cat.schema, cat.meta), drafts = made.filter((one) => !now.cellsIn(one).length)
        for (const one of drafts) await cat.meta.addDraft(one, req.me!.id, source && [...source.guests, ...(source.maker === null ? [] : [source.maker])])
        await settle(tx, now, drafts)
      }
      if (hidden.length) {
        const now = await Catalog.load(tx, cat.schema, cat.meta)
        const limit: RowLimit = { match: 'all', filters: [], hidden: true }
        for (const member of hidden) for (const one of made) {
          await now.meta.saveLimit(one, member.user, limit)
          await applyLimit(tx, now, now.table(one), limit, member)
        }
      }
      return result
    })
  }

  /** 只動資料、不動結構：不需要占用設定資料庫的交易。 */
  const write = async <T>(req: DbRequest, run: (tx: pg.PoolClient, cat: Catalog) => Promise<T>) => {
    const { db } = req.params as DatabaseParams
    const { pool: target, schema } = await databases.connect(db, req.me!.id)
    return transaction(target, async (tx) => run(tx, await Catalog.load(tx, schema, metaOf(pool, db, req.me!.id))))
  }

  const viewer = (req: DbRequest, clock?: Clock): rows.Viewer => {
    if (clock) checkClock(clock)
    return { email: req.me!.email, clock }
  }

  const owner = (req: DbRequest) => ({ database: (req.params as DatabaseParams).db, user: req.me!.id })
  /** 救回刪除的資料時：管理者本來就看得到整張表，同事刪錯又不在時也能幫忙。建立那張表的同事不算管理者。 */
  const rescuer = async (req: DbRequest) => ({ ...owner(req), every: await databases.owner((req.params as DatabaseParams).db) === req.me!.id })

  /**
   * 名單上的名稱改了，或同一種內容換了寫法（same 是哪一欄），存好的條件跟著改。
   * 用到它的可能是改的人看不到的表格，所以用管理者的帳號。資料已經存好了，這裡失敗也不能說沒存成。
   */
  const follow = async (req: DbRequest, cat: Catalog, table: Table, log: Entry[], same?: string): Promise<{ followed?: true }> => {
    const { db } = req.params as DatabaseParams
    const gone = log.filter((e) => e.action === 'delete').map((e) => e.id)
    if (gone.length) await proposals.drop(db, table.name, gone).catch((e: unknown) => app.log.error(e, '刪除的那幾筆還留著等同意的修改'))
    const moved = [...new Set([table.labelField, same])].flatMap((f) => (f && log.length ? [[f, movedIn(f, log)] as const] : [])).filter(([, m]) => m.size)
    if (!moved.length) return {}
    try {
      const names = new Set(moved.flatMap(([, m]) => [...m.values()].map((x) => x.from)))
      const meta = metaOf(pool, db, req.me!.id)
      if (!await isUsed(meta, names)) return {}
      await meta.outdate(moved.flatMap(([, m]) => [...m].flatMap(([key, x]) => [String(key), x.from])))
      const manager = await databases.manager(db)
      await transaction(pool, (settings) => restructure(manager.pool, async (tx) => {
        const all = await Catalog.load(tx, manager.schema, metaOf(settings, db, manager.user))
        for (const [field, m] of moved) await followNames(tx, all, all.table(table.name), field, m, field === same)
      }))
      // 只在他看得到的畫面用到時才說，免得透露看不到的條件。
      return cat.tables.some((t) => viewsUse(t.views, names)) ? { followed: true } : {}
    } catch (e) {
      app.log.error(e, '條件沒有跟著改名')
      return {}
    }
  }

  /** 一次改到好幾張表時，每一張都要跟著看。 */
  type Touched = { table: Table; log: Entry[]; same?: string }[]
  const followAll = async (req: DbRequest, cat: Catalog, touched: Touched): Promise<{ followed?: true }> => {
    let followed = {}
    for (const t of touched) followed = { ...followed, ...await follow(req, cat, t.table, t.log, t.same) }
    return followed
  }

  /** 已經存好了才做；用的是設定的人的權限，回傳的只有改的人看得到的部分。 */
  const automate = async (req: DbRequest, cat: Catalog | null, touched: Changed[]) => {
    const actor: Actor = { id: req.me!.id, cat }
    const automated = await automations.run((req.params as DatabaseParams).db, actor, touched)
    return automated.length ? { automated } : {}
  }
  const changed = (touched: Touched): Changed[] => touched.map((t) => ({ table: t.table.name, log: t.log }))

  /** 改名會不會讓受限的同事看到不一樣的資料；多半沒有設定限制，不必往下查。 */
  const guard = async (req: DbRequest, tx: pg.PoolClient, cat: Catalog, table: Table, log: Entry[], /** 說明會交給 AI，不能寫出是誰受限制。 */ outside = false) => {
    const label = table.labelField
    if (!label || !log.some((e) => e.action === 'update' && e.before?.values[label] !== e.after?.values[label])) return
    if (!(await cat.meta.limitFilters()).some((f) => f.length)) return
    await metaOf(pool, (req.params as DatabaseParams).db, req.me!.id).outdate(log.flatMap((e) => [e.before?.values[label], e.after?.values[label]]).flatMap((v) => (v === null || v === undefined ? [] : [String(v)])))
    const { db } = req.params as DatabaseParams
    const manager = await databases.manager(db)
    // 管理者自己改的，用同一個連線就看得到全部。
    if (manager.user === req.me!.id) return guardNames(tx, tx, cat, table, log, true, !outside)
    const all = await Catalog.load(manager.pool, manager.schema, metaOf(pool, db, manager.user))
    await guardNames(tx, manager.pool, all, all.table(table.name), log, false)
  }

  /** 送出要負責人同意的修改之前先試寫一次，有問題的馬上說。 */
  const tryHeld = async (db: string, held: Held[] | null) => {
    if (!held?.length) return
    const manager = await databases.manager(db)
    const cat = await Catalog.load(manager.pool, manager.schema, metaOf(pool, db, manager.user))
    class Enough extends Error {}
    await transaction(manager.pool, async (tx) => { await rehearse(tx, cat, held); throw new Enough() }).catch((e: unknown) => { if (!(e instanceof Enough)) throw e })
  }
  const propose = async (req: DbRequest, target: Db, cat: Catalog): Promise<{ proposed?: number }> => {
    if (!cat.held?.length) return {}
    const proposed = await proposals.add(target, cat, cat.held, owner(req))
    return proposed ? { proposed } : {}
  }

  /** 修改資料並留下紀錄。by 是紀錄上寫誰改的，沒有就是本人。check 讓還沒提交就要知道結果的人先檢查。 */
  const writeLogged = async <T>(req: DbRequest, run: (tx: pg.PoolClient, cat: Catalog, table: Table, log: Entry[], check: () => Promise<void>) => Promise<T>, via: string | null = null,
    /** 另外要留的紀錄；edits 是這次修改記在哪幾筆。 */ also?: (tx: pg.PoolClient, cat: Catalog, table: Table, edits: string[]) => AsyncIterable<string[]>, /** 整批新增、不在 log 裡的。 */ came: () => { table: string; ids: string[] }[] = () => [], by = owner(req)) => {
    let logged: string[] = []
    const log: Entry[] = []
    try {
      const done = await write(req, async (tx, cat) => {
        const table = cat.table((req.params as TableParams).table)
        const check = () => guard(req, tx, cat, table, log, via !== null)
        const result = await run(tx, cat, table, log, check)
        await check()
        await tryHeld((req.params as DatabaseParams).db, cat.held)
        logged = await history.save(tx, cat, table, log, by, via)
        if (also) for await (const more of also(tx, cat, table, [...logged])) logged.push(...more)
        return { result, table, cat }
      })
      const followed = await follow(req, done.cat, done.table, log)
      return { ...done.result, ...followed, ...await automate(req, done.cat, [{ table: done.table.name, log }, ...came().map((c) => ({ table: c.table, log: [], came: c.ids }))]), ...(done.cat.held?.length && await propose(req, (await databases.connect((req.params as DatabaseParams).db, req.me!.id)).pool, done.cat)) }
    } catch (e) {
      await history.forget(logged)
      throw e
    }
  }

  // ---- 自動化 ----

  const viewParams = object({ db: name, id }, ['db', 'id'])
  const automation = object({ match, filters: fixedFilters, notify: object({ fields: list(name, 20), people: list(name, 50) }, ['fields', 'people']),
    create: object({ table: name, values: list(object({ field: name, from: name, value: { type: 'string', minLength: 1, maxLength: 1000 }, self: { const: true }, days: { type: 'integer', minimum: -3650, maximum: 3650 }, serial: { const: true } }, ['field']), 100) }, ['table', 'values']),
    send: object({ fields: list(name, 100) }, ['fields']), zone: name, seenBy: list(name, 2000) }, ['match', 'filters', 'zone'])
  const automationBody = object({ name: { type: 'string', minLength: 1, maxLength: 100, pattern: '\\S' }, config: automation, url: { type: 'string', minLength: 1, maxLength: 2000 } }, ['name', 'config'])
  const isManager = (req: DbRequest) => databases.isOwner((req.params as DatabaseParams).db, req.me!.id)
  const kept = async (req: DbRequest, tableName: string) => {
    const { target, cat } = await load(req)
    const table = cat.table(tableName)
    if ((req as { method?: string }).method !== 'GET') rows.checkOpen(table)
    if (!canKeep(table)) throw new UserError(`只有可以修改「${table.name}」、也看得到全部資料的人能設定自動化。`, 403)
    return { target, cat, table }
  }
  /** 只有管理者能碰的部分：通知其他系統的網址、密鑰與送出的紀錄。 */
  const outside = async (req: DbRequest) => {
    const { db, id } = req.params as ViewParams
    await databases.requireOwner(db, req.me!.id)
    return kept(req, (await automations.find(db, id)).table)
  }
  type AutomationBody = { name: string; config: AutomationConfig; url?: string }
  app.get<{ Params: TableParams }>('/api/databases/:db/tables/:table/automations', async (req) => {
    const { cat, table } = await kept(req, req.params.table)
    return { automations: await automations.list(cat, req.params.db, table), people: await cat.meta.people() }
  })
  app.post<{ Params: TableParams; Body: AutomationConfig }>('/api/databases/:db/tables/:table/automations/check', { schema: { body: automation } }, async (req) => {
    const { target, cat, table } = await kept(req, req.params.table)
    checkZone(req.body.zone)
    return automations.check(target, cat, table, req.body, await isManager(req))
  })
  app.post<{ Params: TableParams; Body: AutomationBody }>('/api/databases/:db/tables/:table/automations', { schema: { body: automationBody } }, async (req) => {
    const { cat, table } = await kept(req, req.params.table)
    checkZone(req.body.config.zone)
    return automations.save(cat, req.params.db, req.me!.id, await isManager(req), table, req.body.name.trim(), req.body.config, null, req.body.url)
  })
  app.put<{ Params: ViewParams; Body: AutomationBody }>('/api/databases/:db/automations/:id', { schema: { params: viewParams, body: automationBody } }, async (req) => {
    const { db, id } = req.params
    const { cat, table } = await kept(req, (await automations.find(db, id)).table)
    checkZone(req.body.config.zone)
    return automations.save(cat, db, req.me!.id, await isManager(req), table, req.body.name.trim(), req.body.config, id, req.body.url)
  })
  app.patch<{ Params: ViewParams; Body: { active: boolean } }>('/api/databases/:db/automations/:id', { schema: { params: viewParams, body: object({ active: { type: 'boolean' } }, ['active']) } }, async (req) => {
    const { db, id } = req.params, { table, sends } = await automations.find(db, id)
    await kept(req, table)
    if (req.body.active && sends) await databases.requireOwner(db, req.me!.id)
    await automations.turn(id, req.body.active)
    return {}
  })
  app.delete<{ Params: ViewParams }>('/api/databases/:db/automations/:id', { schema: { params: viewParams } }, async (req) => {
    await kept(req, (await automations.find(req.params.db, req.params.id)).table)
    await automations.remove(req.params.id)
    return {}
  })
  app.get<{ Params: ViewParams }>('/api/databases/:db/automations/:id/hook', { schema: { params: viewParams } }, async (req) => {
    const { target, cat, table } = await outside(req)
    return { hook: await automations.hook(target, cat, req.params.id, table.name) }
  })
  app.post<{ Params: ViewParams }>('/api/databases/:db/automations/:id/test', { schema: { params: viewParams } }, async (req) => {
    const { target, cat, table } = await outside(req)
    await automations.test(target, cat, req.params.db, table, req.params.id)
    return {}
  })
  app.post<{ Params: ViewParams }>('/api/databases/:db/automations/:id/retry', { schema: { params: viewParams } }, async (req) => {
    await outside(req)
    await hooks.retry(req.params.id)
    return {}
  })
  app.post<{ Params: ViewParams }>('/api/databases/:db/automations/:id/drop', { schema: { params: viewParams } }, async (req) => {
    await outside(req)
    await hooks.drop(req.params.id)
    return {}
  })
  /** 沒送到其他系統、也不會再試的；只有管理者能處理，所以只告訴他。 */
  app.get<Params>('/api/databases/:db/unsent', async (req) => { const { cat } = await load(req); return (await isManager(req)) ? hooks.unsent(req.params.db, cat.tables.map((t) => t.name)) : [] })
  app.get<Params>('/api/databases/:db/notices', async (req) => {
    const { target, cat } = await load(req)
    return { notices: await automations.notices(target, cat, req.params.db, req.me!.id), plans: await plans.list(cat, req.params.db, req.me!.id) }
  })
  app.post<Params & { Body: { ids: string[]; plans?: string[] } }>('/api/databases/:db/notices/seen', { schema: { body: object({ ids: { type: 'array', items: id, maxItems: 1000 }, plans: { type: 'array', items: id, maxItems: 1000 } }, ['ids']) } }, async (req) => {
    await load(req)
    await automations.seen(req.params.db, req.me!.id, req.body.ids)
    if (req.body.plans?.length) await plans.seen(req.params.db, req.me!.id, req.body.plans)
    return {}
  })

  // ---- 每位同事看得到哪些資料 ----

  const rowLimit = object({ ...fixedCondition, hidden: { type: 'boolean' }, columns: closedColumns }, ['match', 'filters'])
  type LimitRequest = { Params: TableParams & { user: string }; Body: RowLimit }
  app.post<LimitRequest>('/api/databases/:db/members/:user/limits/:table/preview', { schema: { body: rowLimit } }, async (req) => {
    const { email } = await databases.managedMember(req.params.db, req.me!.id, req.params.user)
    const { target, cat } = await load(req)
    return previewLimit(target, cat, cat.table(req.params.table), req.body, email)
  })

  app.put<LimitRequest>('/api/databases/:db/members/:user/limits/:table', { schema: { body: rowLimit } }, async (req) => {
    const member = await databases.managedMember(req.params.db, req.me!.id, req.params.user)
    return change(req, async (tx, cat) => {
      const table = cat.table(req.params.table)
      await cat.meta.saveLimit(table.name, req.params.user, req.body)
      await applyLimit(tx, cat, table, req.body, member)
      // 只看得到一部分的人不能再同意別人的修改。
      await syncGates(tx, cat.meta.db, cat.meta.database, cat.schema)
      return {}
    })
  })

  app.get('/api/databases/:db/tables', async (req): Promise<DatabaseContents> => {
    const { target, cat, access } = await load(req)
    const groups = await cat.meta.groups(cat.tables)
    return { gone: gone.mine(cat, req.me!.id, await isManager(req)), tables: cat.tables, canCreateTables: await canCreate(target, cat, access), last: await prefs.views(target, cat, owner(req)),
      groups, pinned: await prefs.tables(target, cat, owner(req)), folded: await prefs.folded(owner(req), Object.values(groups)) }
  })

  // ---- 左側的清單：分組大家一樣，釘選與收合只影響自己 ----

  app.put<Params & { Body: { tables: string[]; group: string | null } }>('/api/databases/:db/groups',
    { schema: { body: object({ tables: { type: 'array', items: name, minItems: 1, maxItems: 500 }, group: { anyOf: [{ type: 'string', maxLength: 60 }, { type: 'null' }] } }, ['tables', 'group']) } },
    async (req) => {
      const { cat } = await load(req)
      const tables = req.body.tables.map((t) => cat.table(t))
      for (const table of tables) checkArrange(table)
      await cat.meta.saveGroup([...new Set(tables.map((t) => t.name))], req.body.group === null ? null : viewName(req.body.group))
      return {}
    })
  app.put<{ Params: TableParams; Body: { on: boolean } }>('/api/databases/:db/tables/:table/pin', { schema: { body: object({ on: { type: 'boolean' } }, ['on']) } }, async (req) => {
    const { target, cat } = await load(req)
    await prefs.pinTable(await tableOid(target, cat, cat.table(req.params.table)), owner(req), req.body.on)
    return {}
  })
  app.put<Params & { Body: { groups: string[] } }>('/api/databases/:db/folded', { schema: { body: object({ groups: { type: 'array', items: { type: 'string', maxLength: 60 }, maxItems: 200 } }, ['groups']) } }, async (req) => {
    await load(req)
    await prefs.fold(owner(req), req.body.groups)
    return {}
  })

  /** 自己填帳號連線的人，看資料庫給他什麼權限。 */
  const canCreate = async (target: pg.Pool, { schema, meta: { database } }: Catalog, access: Access | null) => {
    if (databases.isFrozen(database)) return false
    if (access) return access === 'edit'
    const { rows: [r] } = await target.query<{ ok: boolean }>(`select has_schema_privilege($1, 'create') as ok`, [schema])
    return r!.ok
  }

  const newTable = (req: DbRequest & { body: { name: string; fields?: schemaOps.NewField[]; hiddenFrom?: string[]; draft?: boolean } }, /** 在同一個交易裡接著做的，例如寫說明。 */ after?: (tx: pg.PoolClient, cat: Catalog, table: Table) => Promise<unknown>) =>
    create(req, (mine) => { for (const f of req.body.fields ?? []) if (f.linkTable !== undefined) mine.table(f.linkTable) }, async (tx, cat) => {
      const { fields } = req.body
      const created = await schemaOps.createTable(tx, cat, req.body.name, !fields?.length)
      for (const field of fields ?? []) {
        const now = await Catalog.load(tx, cat.schema, cat.meta)
        await schemaOps.addField(tx, now, now.table(created), field)
      }
      if (after) { const now = await Catalog.load(tx, cat.schema, cat.meta); await after(tx, now, now.table(created)) }
      return { result: { name: created }, name: created }
    })
  app.post<Params & { Body: { name: string; fields?: schemaOps.NewField[]; hiddenFrom?: string[]; draft?: boolean } }>('/api/databases/:db/tables',
    { schema: { body: object({ name, fields: list(newField), hiddenFrom: list(name), draft: { type: 'boolean' } }, ['name']) } }, (req) => newTable(req))

  // ---- 草稿與正式 ----

  type StageBody = { params: TableParams; body: StageRequest['Body'] }
  type StageRequest = { Params: TableParams; Body: { draft: boolean; guests?: string[]; /** 一起變成正式的。 */ also?: string[]; /** 看過會影響誰，仍然要改回草稿。 */ agreed?: boolean } }
  /** 改回草稿會影響到的事。owner 是管理資料庫的人，只有他知道每個人看得到什麼。 */
  const stageOf = async (db: string, target: Db, cat: Catalog, name: string, me: string, /** 要給他看的那個人自己的。 */ mine: Catalog): Promise<TableStage> => {
    const table = checkStage(cat, name), owner = await databases.owner(db), whole = me === owner
    const draft = (await cat.meta.drafts()).find((d) => d.name === name), saved = await cat.meta.savedLimits(name), roles = await cat.meta.roles()
    const { rows: people } = await pool.query<{ user: string; email: string; username: string | null; share: string | null; own: boolean }>(
      `select u.id::text as user, u.email, m.username, m.share_id::text as share, m.access is null and m.share_id is null as own from tabloom.members m join tabloom.users u on u.id = m.user_id where m.database_id = $1 and u.active and u.id <> $2 order by u.email`, [db, owner])
    const outside = await outsiders(target, cat, name, people.filter((p) => p.own))
    const entry = (user: string, title: string, role: string, group: boolean) => {
      const limit = saved.find((l) => l.user === role)?.limit
      const later = !limit ? 'all' as const : limit.hidden ? 'none' as const : 'part' as const
      return { user, name: title, group, sees: draft ? draft.open.includes(user) && later !== 'none' : later !== 'none', ...(whole && { will: later }) }
    }
    const groups = roles.filter((r) => r.user.startsWith(GROUP)), apps = await databases.appsOf(target, cat, name)
    const views = (await cat.meta.views(name)).filter((v) => v.kind !== 'base').map((v) => ({ ...v, name: seenName(mine, mine.table(name), v) }))
    const { rows: [n] } = await pool.query<{ n: number }>(`select count(distinct user_id)::int as n from tabloom.history where database_id = $1 and table_oid = $2 and user_id <> $3 and at > now() - interval '30 days'`, [db, await tableOid(target, cat, table), me])
    return {
      draft: draft ? { by: draft.by, at: draft.at, guests: draft.guests } : null, owner: (await pool.query<{ email: string }>('select email from tabloom.users where id = $1', [owner])).rows[0]!.email,
      people: [...groups.map((g) => entry(g.user, g.email, g.user, true)), ...people.filter((p) => !p.own && p.user !== me).map((p) => entry(p.user, p.email, p.share ? GROUP + p.share : p.user, false))],
      outside, apps: { count: apps.length, names: whole ? apps : [] }, linked: linkedDrafts(cat, name),
      stops: views.flatMap((v) => (v.config.anyone ? [`開放大家填的「${v.name}」`] : v.teams !== null || v.delivery ? [`定時送出的「${v.name}」`] : [])),
      from: [...new Set(cat.incomingLinks(name).filter((l) => l.table.name !== name && !l.table.draft).map((l) => l.table.name))], busy: n!.n,
    }
  }
  /** 名單與影響要看得到整個結構才算得出來；能建立新表的同事由管理者的連線代查，只給他自己那張表的。 */
  const stager = async (req: DbRequest) => {
    const { db, table } = req.params as TableParams, { target, cat } = await load(req)
    own(req, cat)
    const manager = await databases.asManager(db, req.me!.id)
    const all = manager && await Catalog.load(manager.pool, manager.schema, metaOf(pool, db, manager.user))
    const stage = await stageOf(db, manager?.pool ?? target, all ?? cat, table, req.me!.id, cat), sees = new Set(cat.tables.map((t) => t.name))
    const mine = (names: string[]) => names.filter((n) => sees.has(n))
    return { cat, stage: { ...stage, linked: mine(stage.linked).filter((n) => cat.table(n).can.alter), from: mine(stage.from) } }
  }
  app.get<{ Params: TableParams }>('/api/databases/:db/tables/:table/stage', async (req): Promise<TableStage> => (await stager(req)).stage)
  app.put<StageRequest>('/api/databases/:db/tables/:table/stage', { schema: { body: object({ draft: { type: 'boolean' }, guests: list({ type: 'string', pattern: '^(group:)?\\d{1,18}$' }, 1000), also: list(name, 200), agreed: { type: 'boolean' } }, ['draft']) } }, (req) => setStage(req))
  const setStage = async (req: DbRequest & StageBody) => {
    const { stage } = await stager(req), { draft, guests, also = [], agreed } = req.body, { db, table } = req.params
    // 只能邀請名單上的人；已經離開的留在原本的名單裡也不算。
    const invited = guests && [...new Set(guests)].filter((g) => stage.people.some((p) => p.user === g))
    if (guests && invited!.length < new Set(guests).size) throw new UserError('有人已經不在這個資料庫，請重新打開再選一次。', 409)
    const barred = stage.people.filter((p) => draft && invited?.includes(p.user) && p.will === 'none').map((p) => p.name)
    if (barred.length) throw new UserError(`${barred.join('、')} 在「邀請同事、設定權限」裡設定成看不到「${table}」，請先開放再邀請。`, 409)
    if (draft && !stage.draft && !agreed && (stage.apps.count || stage.stops.length || stage.people.some((p) => p.sees && !invited?.includes(p.user)))) throw new UserError(`「${table}」已經有人看得到，改回草稿後他們就看不到了。請確認後再試一次。`, 409)
    if (!draft && also.some((n) => !stage.linked.includes(n))) throw new UserError('一起變成正式的表已經改過，請重新打開再試一次。', 409)
    if (!draft && !stage.draft) return {}
    return alter(req, (mine) => { for (const n of [table, ...also]) if (!mine.table(n).can.alter) throw new UserError('只有建立這張表的人與管理者可以調整它。', 403) }, async (tx, cat) => {
      checkStage(cat, table)
      const now = (await cat.meta.drafts()).find((d) => d.name === table)
      if (!!now !== !!stage.draft) throw new UserError('剛才有人改過，請重新打開再試一次。', 409)
      if (!draft) await databases.setStage(tx, cat, [table, ...also], null)
      else if (!now) await databases.setStage(tx, cat, [table], { user: req.me!.id, guests: invited ?? [] })
      else if (invited) { await cat.meta.setGuests(table, invited); await settle(tx, await Catalog.load(tx, cat.schema, cat.meta), [table]) }
      await syncGates(tx, cat.meta.db, cat.meta.database, cat.schema)
      return {}
    }).then((r) => { fresh.touch(db); return r })
  }

  /** 放了一陣子、該由他決定的草稿。 */
  app.get<Params>('/api/databases/:db/drafts', async (req) => { const { cat } = await load(req); return staleDrafts(pool, cat, owner(req)) })
  /** 還在準備，過一陣子再問。 */
  app.post<{ Params: TableParams }>('/api/databases/:db/tables/:table/stage/wait', async (req) => {
    const { cat } = await load(req)
    await waitDraft(pool, req.params.db, own(req, cat).name)
    return {}
  })

  // ---- 範本 ----

  /** 範本裡的留言，以及一件已經離開的同事送出、等著同意的修改。 */
  const talk = async (req: DbRequest, template: Template, { names, ids }: Built, manager: boolean) => {
    const { mine, all } = await seats(req)
    for (const t of template.tables) {
      const table = mine.cat.table(names.get(t.name)!), id = (row: string) => ids.get(t.name)!.get(row)!
      for (const c of t.comments ?? []) await comments.add(mine, await all(), seatOf((req.params as DatabaseParams).db), owner(req), table.name, id(c.row), c.text, [])
      if (t.wrong) await reports.add(mine.db, mine.cat, { ...owner(req), user: null }, table.name, id(t.wrong.row), t.wrong.note, [{ field: t.wrong.field, value: t.wrong.to }])
      if (!t.gate || !manager) continue
      const { row, field, to } = t.gate.waiting, [now] = await rows.getRows(mine.db, mine.cat, table, [id(row)])
      await proposals.add(mine.db, mine.cat, [{ table, action: 'edit', row: id(row), values: { [field]: to }, expect: { [field]: now!.values[field] ?? null } }], { ...owner(req), user: null })
    }
  }

  /**
   * 回到範本原樣：原本那幾張先收起來（7 天內救得回來），再照範本重新建立一份，全部在同一個交易裡。
   * changed 是按的人看到的「自己加的」和「改過的」一共幾筆；不一樣就是剛剛有人在用，要再看一次。
   */
  app.post<Params & { Body: { table: string; changed: number; clock: Clock; draft?: boolean } }>('/api/databases/:db/again',
    { schema: { body: object({ table: name, changed: { type: 'integer', minimum: 0 }, clock }, ['table', 'changed', 'clock']) } }, async (req) => {
      const { table: from, changed, clock: now } = req.body
      checkClock(now)
      const { target, cat: seen } = await load(req), samples = await findSamples(pool, target, seen, from, false, req.me!.id)
      const template = samples && TEMPLATES.find((t) => t.id === samples.template)
      if (!template) throw new UserError('這張表的範例已經清掉了，不能再回到範本原樣。', 409)
      if (samples.tables.reduce((n, t) => n + t.own + t.edited.length, 0) !== changed) throw new UserError('剛剛有人在裡面改了資料，所以還沒有動。請再看一次。', 409)
      const olds = samples.tables.map((t) => t.name), manager = await databases.isOwner(req.params.db, req.me!.id), who = await databases.present(req.params.db)
      req.body.draft = !!seen.table(from).draft
      let built: Built | undefined
      const done = await create(req, (mine) => { for (const n of olds) if (!ownsTable(mine.table(n))) throw new UserError('只有建立這張表的人與管理者可以調整它。', 403) }, async (tx, cat) => {
        await useTimeZone(tx, now.timeZone)
        const load = () => Catalog.load(tx, cat.schema, cat.meta), put: string[] = [], part = bareName(from)
        for (const n of olds) { const all = await load(); put.push(await gone.putAside(tx, all, all.table(n), req.me!, who)) }
        const made = built = await buildTemplate(tx, await load(), template, now, req.me!.email, history, owner(req), manager, pictures, files), { names, details } = made
        return { result: { table: names.get(part) ?? names.get(mainTable(template).name)!, made: [...names.values()].toReversed(), gone: put.toReversed() }, name: [...names.values(), ...details] }
      })
      if (built) await talk(req, template, built, manager).catch((e: unknown) => req.log.error(e, '範本的留言或等同意的修改沒有放進去'))
      return done
    })
  /** 按錯了：新的那一份收起來，原本的換回來。 */
  app.post<Params & { Body: Again }>('/api/databases/:db/again/undo',
    { schema: { body: object({ made: list(name), gone: list(name) }, ['made', 'gone']) } }, async (req) => {
      const manager = await isManager(req), who = await databases.present(req.params.db), { target, cat: seen } = await load(req)
      // 新的那一份沒有人動過就直接丟掉，反覆練習才不會在「最近刪除的表格」堆一長串。
      const fresh = req.body.made[0] === undefined ? null : await findSamples(pool, target, seen, req.body.made[0], false, req.me!.id)
      const same = !!fresh && fresh.tables.length === req.body.made.length && fresh.tables.every((t) => req.body.made.includes(t.name) && !t.own && !t.edited.length)
      return alter(req, (mine) => { for (const n of req.body.made) if (!ownsTable(mine.table(n))) throw new UserError('只有建立這張表的人與管理者可以調整它。', 403) }, async (tx, cat) => {
        const load = () => Catalog.load(tx, cat.schema, cat.meta)
        const news: string[] = []
        for (const n of req.body.made) { const all = await load(); news.push(await gone.putAside(tx, all, all.table(n), req.me!, who)) }
        for (const id of req.body.gone) await gone.bringBack(tx, await load(), id, req.me!.id, manager)
        if (same) for (const id of news) await gone.dropForGood(tx, await load(), id, req.me!.id, manager)
        return {}
      })
    })

  app.post<Params & { Body: { template: string; clock: Clock; hiddenFrom?: string[]; draft?: boolean } }>('/api/databases/:db/templates',
    { schema: { body: object({ template: name, clock, hiddenFrom: list(name), draft: { type: 'boolean' } }, ['template', 'clock']) } }, async (req) => {
      checkClock(req.body.clock)
      const template = findTemplate(req.body.template)
      const manager = await databases.isOwner(req.params.db, req.me!.id)
      let built: Built | undefined
      const done = await create(req, () => {}, async (tx, cat) => {
        await useTimeZone(tx, req.body.clock.timeZone)
        const made = await buildTemplate(tx, cat, template, req.body.clock, req.me!.email, history, owner(req), manager, pictures, files), { names, details } = made
        built = made
        return { result: { table: names.get(mainTable(template).name)!, tables: [...names.values()] }, name: [...names.values(), ...details] }
      })
      // 留言、同事說的錯和等同意的修改另外存，要等表格建好；沒有放進去也不影響範本。
      if (built) await talk(req, template, built, manager).catch((e: unknown) => req.log.error(e, '範本的留言或等同意的修改沒有放進去'))
      return done
    })

  // ---- 動手練習 ----

  const practiced = async (req: DbRequest): Promise<Practice> => {
    const { target, cat } = await load(req)
    return practice.look(pool, target, cat, req.me!.id, await isManager(req),
      async (table, row, values, expect) => { await proposals.add(target, cat, [{ table, action: 'edit', row, values, expect }], { ...owner(req), user: null }) })
  }
  app.get<Params>('/api/databases/:db/practice', practiced)
  /** 開始一關，或把這一關重來：自己練習的表格整組換新。 */
  app.post<Params & { Body: { level: number; clock: Clock } }>('/api/databases/:db/practice',
    { schema: { body: object({ level: { type: 'integer', minimum: 1, maximum: LEVELS.length }, clock }, ['level', 'clock']) } }, async (req) => {
      const { level, clock: now } = req.body
      checkClock(now)
      const setup = practice.setupOf(level), manager = await isManager(req)
      const table = await create(req, () => {}, async (tx, cat) => {
        await useTimeZone(tx, now.timeZone)
        await practice.clear(tx, () => Catalog.load(tx, cat.schema, cat.meta), (p) => p.user === req.me!.id)
        const { names, details } = await buildTemplate(tx, await Catalog.load(tx, cat.schema, cat.meta), setup, now, req.me!.email, history, owner(req), false, pictures, files, req.me!.id)
        // 這幾欄別人改要先問過；只有管理者設得了。
        const { gate } = practice, held = names.get(gate.table)
        if (level === gate.level && held && manager) {
          await cat.meta.db.query('insert into tabloom.gates values ($1, $2, $3)', [req.params.db, held, { fields: gate.fields, add: false, del: false, only: null, people: [] } satisfies GateConfig])
          await syncGates(tx, cat.meta.db, req.params.db, cat.schema)
        }
        return { result: names.get(startAt(level) ?? '') ?? null, name: [...names.values(), ...details] }
      })
      await practice.begin(pool, req.me!.id, req.params.db, level, now.today)
      return { table, practice: await practiced(req) }
    })
  /** 要復原卻已經沒有紀錄了：退回上一步再做一次。 */
  app.put<Params>('/api/databases/:db/practice', async (req) => {
    await write(req, (tx, cat) => practice.redo(pool, tx, cat, req.me!.id))
    return practiced(req)
  })
  /** 練完了：清掉練習的表格，過了哪幾關仍然記得。 */
  app.delete<Params>('/api/databases/:db/practice', async (req) => {
    await alter(req, () => {}, (tx, cat) => practice.clear(tx, () => Catalog.load(tx, cat.schema, cat.meta), (p) => p.user === req.me!.id))
    await practice.stop(pool, req.me!.id)
    return practiced(req)
  })

  /** 還剩哪些範例；edited 是改過的要留著還是一起刪。 */
  app.get<{ Params: TableParams; Querystring: { edited: 'keep' | 'remove' } }>('/api/databases/:db/tables/:table/samples', { schema: { querystring: object({ edited: { type: 'string', enum: ['keep', 'remove'] } }, ['edited']) } }, async (req) => {
    const { target, cat } = await load(req)
    return { samples: await findSamples(pool, target, cat, req.params.table, req.query.edited === 'keep', req.me!.id) }
  })

  app.patch<{ Params: TableParams; Body: { name: string } }>('/api/databases/:db/tables/:table', { schema: { body: object({ name }, ['name']) } },
    (req) => alter(req, (mine) => { own(req, mine) }, async (tx, cat) => ({ name: await schemaOps.renameTable(tx, cat, cat.table(req.params.table), req.body.name) })))

  app.delete<{ Params: TableParams }>('/api/databases/:db/tables/:table',
    async (req) => {
      let mine: Catalog | undefined
      return alter(req, (c) => { mine = c; own(req, c) }, async (tx, cat) => {
        const unseen = mine && cat.incomingLinks(req.params.table).some((l) => !mine!.tables.some((t) => t.name === l.table.name))
        if (unseen) throw new UserError(UNSEEN_LINK, 409)
        const id = await gone.putAside(tx, cat, cat.table(req.params.table), req.me!, await databases.present(req.params.db))
        return { id }
      })
    })
  const goneParams = { schema: { params: viewParams } }
  /** 刪除的表格 7 天內救得回來：刪除的人與管理者都可以。 */
  app.post<{ Params: ViewParams }>('/api/databases/:db/gone/:id/restore', goneParams, async (req) => {
    const owner = await isManager(req)
    return alter(req, () => {}, async (tx, cat) => ({ name: await gone.bringBack(tx, cat, req.params.id, req.me!.id, owner) }))
  })
  app.delete<{ Params: ViewParams }>('/api/databases/:db/gone/:id', goneParams, async (req) => {
    const owner = await isManager(req)
    let mine: Catalog | undefined
    return alter(req, (c) => { mine = c }, async (tx, cat) => { await gone.dropForGood(tx, cat, req.params.id, req.me!.id, owner, (name) => mine!.tables.some((t) => t.name === name)); return {} })
  })

  /** 還要用、一直留著、收進封存區或拿回來：能調整這張表的人都可以決定。 */
  app.put<{ Params: TableParams; Body: { to: IdleAction } }>('/api/databases/:db/tables/:table/idle', { schema: { body: object({ to: { type: 'string', enum: ['use', 'keep', 'free', 'archive', 'restore'] } }, ['to']) } }, async (req) => {
    const { db } = req.params, table = (await load(req)).cat.table(req.params.table)
    if (!ownsTable(table)) throw new UserError('只有建立這張表的人與管理者可以決定。', 403)
    const manager = await databases.manager(db)
    const cat = await Catalog.load(manager.pool, manager.schema, metaOf(pool, db, manager.user)), oids = new Map<string, string | number>()
    for (const t of cat.tables) oids.set(t.name, await tableOid(manager.pool, cat, t))
    await idle.decide(db, cat, cat.table(table.name), oids, req.me!.id, req.body.to)
    fresh.touch(db, true)
    return {}
  })

  app.put<{ Params: TableParams; Body: { table?: string; fields?: Record<string, string> } }>('/api/databases/:db/tables/:table/notes',
    { schema: { body: object({ table: { type: 'string', maxLength: 1000 }, fields: { type: 'object', additionalProperties: { type: 'string', maxLength: 1000 } } }) } },
    (req) => alter(req, (mine) => { const table = own(req, mine); for (const f of Object.keys(req.body.fields ?? {})) mine.field(table, f) }, async (tx, cat) => {
      await schemaOps.saveNotes(tx, cat, cat.table(req.params.table), req.body)
      return {}
    }))

  // ---- 欄位 ----

  app.post<{ Params: TableParams; Body: schemaOps.NewField }>('/api/databases/:db/tables/:table/fields',
    { schema: { body: newField } },
    (req) => alter(req, (mine) => { own(req, mine); if (req.body.linkTable !== undefined) mine.table(req.body.linkTable) }, async (tx, cat) => ({ name: await schemaOps.addField(tx, cat, cat.table(req.params.table), req.body) })))

  const formula = object({ first: name, steps: { ...list(object({ op: { type: 'string', enum: ['+', '-', '*', '/', 'to'] }, field: name, number: name, percent: name, untilToday: name, unit: { type: 'string', enum: ['month', 'year'] } }, ['op']), 50) }, needAll: { type: 'boolean' }, percent: name, bands: list(object({ from: name, label: name }, ['from', 'label']), 20), below: { type: 'string', maxLength: 100 }, running: object({ by: name, each: name, start: name }, ['by']), share: name, text: object({ parts: list(object({ field: name, text: { type: 'string', maxLength: 2000 } }), 60), timeZone: name, over: name }, ['parts', 'timeZone']) }, ['first', 'steps'])
  const zoned = (f: Formula) => { if (f.text) checkZone(f.text.timeZone); for (const s of f.steps) if (s.untilToday !== undefined) checkZone(s.untilToday) }
  app.post<{ Params: TableParams; Body: Formula }>('/api/databases/:db/tables/:table/formulas/preview', { schema: { body: formula } }, async (req) => {
    zoned(req.body)
    const { target, cat } = await load(req)
    return previewFormula(target, cat, cat.table(req.params.table), req.body)
  })

  // was 是要修改的欄位；沒有就新增。
  app.put<{ Params: TableParams; Body: { name: string; was?: string; formula: Formula } }>('/api/databases/:db/tables/:table/formulas',
    { schema: { body: object({ name, was: name, formula }, ['name', 'formula']) } },
    (req) => alter(req, (mine) => { const table = own(req, mine); if (req.body.was !== undefined) mine.field(table, req.body.was) }, async (tx, cat) => {
      const table = cat.table(req.params.table)
      const { was } = req.body
      zoned(req.body.formula)
      return { name: await saveFormula(tx, cat, table, was === undefined ? null : cat.field(table, was), req.body.name, req.body.formula) }
    }))

  app.get<{ Params: FieldParams; Querystring: { to: EditableKind } }>('/api/databases/:db/tables/:table/fields/:field/conversion',
    { schema: { querystring: object({ to: kind }, ['to']) } },
    async (req) => {
      const { target, cat } = await load(req)
      const table = cat.table(req.params.table)
      return schemaOps.previewConversion(target, cat, table, cat.field(table, req.params.field), req.query.to)
    })

  app.patch<{ Params: FieldParams; Body: schemaOps.FieldChange & { timeZone?: string } }>('/api/databases/:db/tables/:table/fields/:field',
    { schema: { body: object({ name, kind, options: list(object({ name, was: name }, ['name']), 200), acceptLoss: { type: 'integer', minimum: 0 }, keepOriginal: { type: 'boolean' }, timeZone: name }) } },
    async (req) => {
      const { target, cat: mine } = await load(req), at = own(req, mine), was = mine.field(at, req.params.field), { kind } = req.body
      const reader = { settings: pool, db: target, cat: mine, history, database: req.params.db, user: req.me!.id }
      // 算出來的與存在別張表的本來就不能換，由 changeField 說明。
      const plain = CONVERTIBLE.includes(was.kind) && !was.readonly && !was.cell && !was.formula && !isBorrowed(was)
      const check = plain && kind === 'image' && was.kind !== 'image' ? await checkColumn(reader, at, was) : null
      const keep = plain && kind !== undefined && kind !== 'image' && was.kind === 'image' ? await keepColumn(reader, at, was) : null
      const made = was.ai && await projections.find(mine, at, was.ai.id)
      const done = await alter(req, (mine) => { own(req, mine) }, async (tx, cat) => {
        const table = cat.table(req.params.table)
        if (check) { await tx.query(`lock table ${cat.ref(table)} in access exclusive mode`); await check(tx, cat) }
        // 「下午 3 點」說的是使用者那裡的時間。
        if (req.body.timeZone) await useTimeZone(tx, req.body.timeZone)
        return { name: await schemaOps.changeField(tx, cat, table, cat.field(table, req.params.field), req.body) }
      })
      await keep?.()
      const renamed = new Map((req.body.options ?? []).flatMap((o) => (o.was !== undefined && o.was !== o.name.trim() ? [[o.was, o.name.trim()] as const] : [])))
      if (made && renamed.size) await projections.renamed(made, was.name, renamed)
      return done
    })

  app.put<{ Params: FieldParams; Body: { fields: string[] } }>('/api/databases/:db/tables/:table/fields/:field/lookups', { schema: { body: object({ fields: list(name, 50) }, ['fields']) } },
    (req) => alter(req, (mine) => {
      const { linkTable } = mine.field(own(req, mine), req.params.field)
      for (const f of req.body.fields) mine.field(mine.table(linkTable ?? ''), f)
    }, async (_tx, cat) => {
      const table = cat.table(req.params.table)
      await schemaOps.setLookups(cat, table, cat.field(table, req.params.field), req.body.fields)
      return {}
    }))

  const rollup = object({ table: name, link: name, total: object({ op: { type: 'string', enum: ['sum', 'avg', 'min', 'max'] }, field: name }, ['op', 'field']), during: object({ field: name, value: name, timeZone: { type: 'string', maxLength: 64 } }, ['field', 'value', 'timeZone']), only: object({ field: name, value: { type: 'string', minLength: 1, maxLength: 1000 } }, ['field', 'value']) }, ['table', 'link'])
  app.put<{ Params: TableParams; Body: { name: string; was?: string; rollup: Rollup } }>('/api/databases/:db/tables/:table/rollups',
    { schema: { body: object({ name, was: name, rollup }, ['name', 'rollup']) } },
    (req) => alter(req, (mine) => {
      const { table: from, link, total, during, only } = req.body.rollup
      const table = own(req, mine)
      if (req.body.was !== undefined) mine.field(table, req.body.was)
      for (const f of [link, ...(total ? [total.field] : []), ...(during ? [during.field] : []), ...(only ? [only.field] : [])]) mine.field(mine.table(from), f)
    }, async (tx, cat) => {
      const table = cat.table(req.params.table)
      const { was } = req.body
      return { name: await schemaOps.saveRollup(tx, cat, table, was === undefined ? null : cat.field(table, was), req.body.name, req.body.rollup) }
    }))

  /** 改或刪之前，用管理者看得到的完整結構找誰在用；他看不到的只說數量。 */
  const usedBy = async (req: { params: FieldParams; me: Me | null }) => {
    const { db, table: at, field } = req.params, me = req.me!.id
    const { cat: mine } = await load(req)
    own(req, mine)
    const manager = await databases.manager(db), owner = manager.user === me
    const cat = owner ? mine : await Catalog.load(manager.pool, manager.schema, metaOf(pool, db, manager.user))
    const table = cat.table(at), found = await findUses(pool, cat, mine, me, table, cat.field(table, field))
    if (hiddenUse(mine, cat, table, table.fields.find((f) => f.name === field)!) || (found.blocked && !owner && mentionsUnseen(found.blocked, mine, cat, req))) found.blocked = UNSEEN
    return { found, owner, managerId: manager.user, people: await peopleFor(pool, manager.pool, cat, me, at, field, found) }
  }
  /** 看不到的表格正在顯示或統計這一欄時，刪掉會連那邊也不見。 */
  const hiddenUse = (mine: Catalog, cat: Catalog, table: Table, field: Table['fields'][number]) =>
    [...schemaOps.lookupsOf(cat, table, field).map((l) => l.table.name), ...schemaOps.rollupsOf(cat, table, field).map((r) => r.table)].some((name) => !mine.tables.some((t) => t.name === name))

  app.get<{ Params: FieldParams }>('/api/databases/:db/tables/:table/fields/:field/impact', async (req): Promise<Impact> => {
    const { db, table, field } = req.params, { found, owner, managerId, people } = await usedBy(req)
    const readers = readersOf(await databases.keys(db, managerId), (await databases.accounts(db, managerId)).accounts, table, field)
    // 開了哪些金鑰與帳號，只有管理者看得到。
    const plan = await plans.of(db, table, field)
    return owner ? impactOf(found, readers, people, plan) : impactOf({ ...found, unseen: { ...found.unseen, other: found.unseen.other + readers.length } }, [], people, plan)
  })
  app.post<{ Params: FieldParams; Body: NewPlan }>('/api/databases/:db/tables/:table/fields/:field/plan',
    { schema: { body: object({ action: { type: 'string', enum: ['delete', 'rename', 'kind'] }, to: name, on: { type: 'string', format: 'date' }, note: { type: 'string', maxLength: MAX_PLAN_NOTE } }, ['action']) } }, async (req) => {
      const { db, table, field } = req.params, { people: { people } } = await usedBy(req)
      if (req.body.action === 'rename' && !req.body.to?.trim()) throw new UserError('請先填新的名稱。')
      if (!people.length) throw new UserError('最近沒有別的同事在用，不需要通知。', 409)
      await plans.send(db, req.me!.id, table, field, req.body, people)
      return { people: about(people.length) }
    })
  /** 不改了：還沒看到的就不會再看到。 */
  app.delete<{ Params: FieldParams }>('/api/databases/:db/tables/:table/fields/:field/plan', async (req) => {
    own(req, (await load(req)).cat)
    await plans.withdraw(req.params.db, req.params.table, req.params.field)
    return {}
  })

  app.delete<{ Params: FieldParams }>('/api/databases/:db/tables/:table/fields/:field',
    async (req) => {
      let mine: Catalog | undefined
      return alter(req, (c) => { mine = c; own(req, c) }, async (tx, cat) => {
        const table = cat.table(req.params.table)
        const field = cat.field(table, req.params.field)
        if (hiddenUse(mine!, cat, table, field)) throw new UserError(UNSEEN, 409)
        await schemaOps.dropField(tx, cat, table, field)
        return {}
      })
    })

  // ---- 從一欄文字整理出幾欄不同面向的內容：這裡定題目與確認，內容由 AI 用 tell_keeper 送回來 ----

  const instruction = { type: 'string', maxLength: 2000 }
  const madeFields = { ...list(object({ name, options: list({ type: 'string', maxLength: 60 }, MAX_MADE_OPTIONS) }, ['name', 'options']), MAX_MADE), minItems: 1 }
  const madeRows = object({ rows: { ...list(object({ id: name, seen: { type: 'string', maxLength: 64 } }, ['id', 'seen']), REVIEW_ROWS), minItems: 1 } }, ['rows'])
  type MadeRows = { rows: { id: string; seen: string }[] }
  type MadeRequest = { Params: TableParams & { id: string } }
  const madeParams = object({ db: id, table: name, id }, ['db', 'table', 'id'])
  /** 只有負責這張表的人能定題目、看送回來的內容與確認。 */
  const making = (req: { params: unknown }, cat: Catalog) => {
    const table = own(req, cat)
    if (!table.can.update) throw new UserError(`你現在不能修改「${table.name}」的資料。`, 403)
    return table
  }

  app.post<{ Params: TableParams; Body: { field: string; instruction: string; fields: MadeField[] } }>('/api/databases/:db/tables/:table/projections',
    { schema: { body: object({ field: name, instruction, fields: madeFields }, ['field', 'instruction', 'fields']) } },
    (req) => alter(req, (mine) => { sourceOf(mine, making(req, mine), req.body.field) }, (tx, cat) => projections.create(tx, cat, cat.table(req.params.table), req.body)))

  app.put<MadeRequest & { Body: { instruction: string } }>('/api/databases/:db/tables/:table/projections/:id', { schema: { params: madeParams, body: object({ instruction }, ['instruction']) } },
    async (req) => {
      const { cat } = await load(req)
      await projections.find(cat, making(req, cat), req.params.id)
      await projections.instruct(cat, req.params.id, req.body.instruction)
      return {}
    })

  app.get<{ Params: DatabaseParams }>('/api/databases/:db/projections/ready', async (req): Promise<MadeReady[]> => {
    const { target, cat } = await load(req), list: MadeReady[] = []
    for (const t of cat.tables) if (makes(t)) for (const p of (await projections.marks(target, cat, t, [], true)).list) if (p.ready) list.push({ table: t.name, id: p.id, fields: p.fields, ready: p.ready })
    return list
  })

  app.get<MadeRequest>('/api/databases/:db/tables/:table/projections/:id/answers', { schema: { params: madeParams } }, async (req): Promise<MadeAnswers> => {
    const { target, cat } = await load(req)
    return projections.answers(target, cat, making(req, cat), req.params.id)
  })

  app.post<MadeRequest & { Body: MadeRows }>('/api/databases/:db/tables/:table/projections/:id/reject', { schema: { params: madeParams, body: madeRows } }, async (req) => {
    const { cat } = await load(req)
    await projections.reject((await projections.find(cat, making(req, cat), req.params.id)).id, req.body.rows.map((r) => r.id))
    return {}
  })

  app.post<MadeRequest & { Body: MadeRows }>('/api/databases/:db/tables/:table/projections/:id/accept', { schema: { params: madeParams, body: madeRows } }, async (req): Promise<ChangeResult & { unknown: number }> => {
    { const { cat } = await load(req); making(req, cat) }
    let back = async () => {}
    try {
      const { back: _, filled, ...done } = await writeLogged(req, async (tx, now, at, log) => {
        const p = await projections.find(now, at, req.params.id)
        const written = await projections.write(tx, now, at, p, await projections.chosen(tx, now, at, p, req.body.rows), log)
        back = written.back
        return written
      }, MADE_VIA)
      return { ...done, skipped: req.body.rows.length - filled }
    } catch (e) {
      await back()
      throw e
    }
  })

  app.delete<MadeRequest & { Querystring: { fields?: string } }>('/api/databases/:db/tables/:table/projections/:id', { schema: { params: madeParams, querystring: object({ fields: { type: 'string', enum: ['remove'] } }) } },
    (req) => alter(req, (mine) => { if (!own(req, mine).fields.some((f) => f.ai?.id === req.params.id)) throw new UserError('這幾欄已經不是由 AI 產生的了，請重新整理。', 404) }, async (tx, cat) => {
      await projections.remove(tx, cat, cat.table(req.params.table), req.params.id, req.query.fields === 'remove')
      return {}
    }))

  // 只是讀取；編號可能很多，所以放在內容裡。
  app.post<{ Params: TableParams; Body: { ids: string[] } }>('/api/databases/:db/tables/:table/projections/marks', { schema: { body: object({ ids: list(name, 1000) }, ['ids']) } }, async (req): Promise<MadeMarks> => {
    const { target, cat } = await load(req), table = cat.table(req.params.table)
    return projections.marks(target, cat, table, req.body.ids, table.can.alter && table.can.update)
  })

  // ---- 把文字欄位連到已經有的表 ----

  app.post<{ Params: FieldParams; Body: { to: string; many?: boolean } }>('/api/databases/:db/tables/:table/fields/:field/connect/preview', { schema: { body: object({ to: name, many: { type: 'boolean' } }, ['to']) } }, async (req) => {
    const { target, cat } = await load(req)
    const table = own(req, cat)
    const found = await previewConnect(target, cat, table, cat.field(table, req.params.field), req.body.to, !!req.body.many)
    return await isManager(req) ? found : { ...found, seenBy: hushed(found.seenBy) }
  })

  app.post<{ Params: FieldParams; Body: { to: string; add?: boolean; acceptLoss?: number; same?: SameAs[]; many?: boolean; seenBy?: string[] } }>('/api/databases/:db/tables/:table/fields/:field/connect',
    { schema: { body: object({ to: name, same: list(object({ value: { type: 'string' }, id: { type: 'string' } }, ['value', 'id']), 500), add: { type: 'boolean' }, many: { type: 'boolean' }, seenBy: list({ type: 'string' }, 5000), acceptLoss: { type: 'integer', minimum: 0 } }, ['to']) } },
    (req) => alter(req, (mine) => {
      own(req, mine)
      const to = mine.table(req.body.to)
      // 由管理者的帳號執行時看得到全部，所以先確認他自己也看得到、加得進去。
      if (!seesAll(to)) throw new UserError(`你只看得到「${to.name}」的部分資料，所以不能用它來對應。請管理者處理。`, 403)
      if (req.body.add) rows.checkOpen(to, true)
      if (req.body.add && !to.can.insert) throw new UserError(`你不能在「${to.name}」新增資料。`, 403)
    }, async (tx, cat) => {
      const table = cat.table(req.params.table), manager = await isManager(req)
      await connectField(tx, cat, table, cat.field(table, req.params.field), req.body.to, !!req.body.add, req.body.acceptLoss ?? 0, req.body.same, !!req.body.many, [], req.body.seenBy, manager ? undefined : hushed)
      return {}
    }))

  app.post<{ Params: FieldParams }>('/api/databases/:db/tables/:table/fields/:field/disconnect', (req) => alter(req, (mine) => {
    const { linkTable } = mine.field(own(req, mine), req.params.field)
    if (linkTable && !seesAll(mine.table(linkTable))) throw new UserError(`你只看得到「${linkTable}」的部分資料，請管理者處理。`, 403)
  }, async (tx, cat) => {
    const table = cat.table(req.params.table)
    const back = await disconnectField(tx, cat, table, cat.field(table, req.params.field))
    return { ...(back && { back }) }
  }))

  app.post<{ Params: TableParams; Body: LinkBack }>('/api/databases/:db/tables/:table/reconnect', { bodyLimit: 40 * 1024 * 1024, schema: { body: object({
    field: name, was: name, to: name, many: { type: 'boolean' }, lookups: list(object({ name, field: name }, ['name', 'field']), 200),
    cells: list(object({ id: name, now: { anyOf: [{ type: 'string' }, { type: 'null' }] }, links: list(name, MAX_LINKS_IN_ROW) }, ['id', 'now', 'links']), MAX_LINKS_BACK),
  }, ['field', 'was', 'to', 'many', 'lookups', 'cells']) } }, (req) => alter(req, (mine) => {
    const table = own(req, mine), to = mine.table(req.body.to)
    if (!seesAll(to)) throw new UserError(`你只看得到「${to.name}」的部分資料，請管理者處理。`, 403)
    mine.field(table, req.body.field)
    for (const l of req.body.lookups) { mine.field(table, l.name); mine.field(to, l.field) }
  }, async (tx, cat) => {
    await reconnectField(tx, cat, cat.table(req.params.table), req.body)
    return {}
  }))

  // ---- 把重複的內容拆成另一張表 ----

  /** 打開表格時，最多提一件值得整理的事。 */
  app.get<{ Params: TableParams }>('/api/databases/:db/tables/:table/advice', async (req): Promise<Advice[]> => {
    const { target, cat, access } = await load(req)
    const table = cat.table(req.params.table)
    if (!table.can.alter || !table.primaryKey || !seesAll(table)) return []
    const declined = await prefs.declined(await tableOid(target, cat, table), owner(req))
    const marked = (a: Advice): Advice => (declined.has(JSON.stringify(adviceKey(a))) ? { ...a, declined: true } : a)
    const connect = await suggestConnect(target, cat, table)
    const spread = !connect && access !== 'view' && access !== 'edit' ? await suggestSpread(target, cat, table) : null
    if (spread) return [marked({ spread })]
    const [split] = access === 'view' || access === 'edit' ? [] : await suggestSplits(target, cat, [table])
    return [...(connect ? [marked({ connect })] : []), ...(split ? [marked({ split })] : [])]
  })

  /** 按了「先不要」：跟著帳號，換一台電腦也不再問。 */
  app.post<{ Params: TableParams; Body: { keys: string[][] } }>('/api/databases/:db/tables/:table/advice/decline', { schema: { body: object({ keys: list(list(name, 3), 200) }, ['keys']) } }, async (req) => {
    const { target, cat } = await load(req)
    await prefs.decline(await tableOid(target, cat, own(req, cat)), owner(req), req.body.keys)
    return {}
  })

  /** 打字的欄位改成用挑的時，先選好最吻合的那張表。 */
  app.get<{ Params: FieldParams }>('/api/databases/:db/tables/:table/fields/:field/matches', async (req) => {
    const { target, cat } = await load(req)
    const table = own(req, cat)
    return namesIn(target, cat, table, cat.field(table, req.params.field))
  })

  /** 新增欄位時，看別張表同樣名稱的欄位是從哪裡挑的。 */
  app.get<Params & { Querystring: { field: string } }>('/api/databases/:db/hint', { schema: { querystring: object({ field: name }, ['field']) } }, async (req) => {
    const { target, cat } = await load(req)
    return { hint: await hintFor(target, cat, req.query.field) }
  })

  // 畫面開著時會一直問，所以盡量不碰資料庫；但每次都確認他還是成員。
  app.get<Params & { Querystring: { table: string | string[] } }>('/api/databases/:db/fresh', { schema: { querystring: object({ table: { anyOf: [name, list(name, 60)] } }, ['table']) } }, async (req) => {
    const { db } = req.params
    await databases.connect(db, req.me!.id)
    return fresh.read(db, req.me!.id, [req.query.table].flat(), () => load(req), () => databases.manager(db))
  })
  // 同時說自己在哪一格，也問同事在哪裡。不用一直連著的連線，前面有哪一種代理伺服器都能用。
  const cellId = { type: 'string', minLength: 1, maxLength: 200 }
  app.post<Params & { Body: { tables: string[]; here: Here } }>('/api/databases/:db/fresh', { schema: { body: object({
    tables: list(name, 60), here: object({ tab: { type: 'string', pattern: '^[A-Za-z0-9-]{1,40}$' }, turn: { type: 'integer', minimum: 0 }, table: name, row: cellId, field: name, editing: { type: 'boolean' } }, ['tab']),
  }, ['tables', 'here']) } }, async (req) => {
    const { db } = req.params, { id, email } = req.me!, { tables, here } = req.body
    const mine = await databases.connect(db, id)
    presence.say(db, id, email, here)
    const [marks, others] = await Promise.all([
      fresh.read(db, id, tables, () => load(req), () => databases.manager(db)),
      here.table === undefined ? [] : fresh.sights(db, id, [here.table], () => load(req)).then((all) => presence.others(db, id, here.table!, all.get(here.table!), async () => mine)),
    ])
    return { ...marks, others }
  })

  app.get<Params>('/api/databases/:db/splits', async (req) => {
    const { target, cat, access } = await load(req)
    return access === 'view' || access === 'edit' ? [] : suggestSplits(target, cat)
  })

  const split = { by: name, fields: list(name, 200) }
  const keep = list(object({ key: str, field: name, value: str }, ['key', 'field', 'value']), 100)
  app.post<{ Params: TableParams; Body: Split }>('/api/databases/:db/tables/:table/split/preview', { schema: { body: object(split, ['by', 'fields']) } }, async (req) => {
    const { target, cat } = await load(req)
    return previewSplit(target, cat, own(req, cat), req.body)
  })

  // 看得到原本那張表的人才看得到新的表，所以不必另外選 hiddenFrom。
  app.post<{ Params: TableParams; Body: Split & { name: string; acceptLoss?: number } }>('/api/databases/:db/tables/:table/split',
    { schema: { body: object({ ...split, keep, name, acceptLoss: { type: 'integer', minimum: 0 } }, ['by', 'fields', 'name']) } }, (req) => {
    let table!: Table
    return create(req, (mine) => {
      table = own(req, mine)
      for (const f of [req.body.by, ...req.body.fields]) mine.field(table, f)
    }, async (tx, cat) => {
      const result = await splitTable(tx, cat, cat.table(req.params.table), req.body, req.body.name, req.body.acceptLoss ?? 0)
      return { result: { ...result, ...(result.back && { back: seenBack(result.back, table) }) }, name: result.name }
    })
  })

  const cellText = { anyOf: [{ type: 'string' }, { type: 'null' }] }
  app.post<{ Params: TableParams; Body: SplitBack }>('/api/databases/:db/tables/:table/split/undo', { bodyLimit: 40 * 1024 * 1024, schema: { body: object({
    created: name, link: name,
    fields: list(object({ name, type: name, kind: { type: 'string', enum: Object.keys(OPS) }, options: list(name, 1000), required: { type: 'boolean' } }, ['name', 'type', 'kind', 'options', 'required']), 200),
    cells: list(object({ id: name, field: name, now: cellText, was: cellText }, ['id', 'field', 'now', 'was']), MAX_BACK),
    forms: list(object({ view: id, form: object({ intro: { type: 'string' }, fields: list(name, 2000), required: list(name, 2000) }, ['intro', 'fields', 'required']) }, ['view', 'form']), 500),
  }, ['created', 'link', 'fields', 'cells', 'forms']) } }, (req) => { let seen!: Table; return alter(req, (mine) => {
    seen = own(req, mine)
    if (!mine.table(req.body.created).can.alter) throw new UserError('只有建立這張表的人與管理者可以調整它。', 403)
    if (!seesAll(mine.table(req.body.created))) throw new UserError(`你只看得到「${req.body.created}」的部分資料，請管理者處理。`, 403)
  }, async (tx, cat) => {
    await undoSplit(tx, cat, cat.table(req.params.table), req.body, seen)
    return {}
  }) })

  // ---- 把攤開的欄位改成一格存一筆 ----

  app.post<{ Params: TableParams; Body: { fields: string[] } }>('/api/databases/:db/tables/:table/spread/suggest', { schema: { body: object({ fields: { ...list(name, 200), minItems: 2 } }, ['fields']) } }, async (req) => {
    const { target, cat } = await load(req)
    return proposeSpread(target, cat, own(req, cat), req.body.fields)
  })

  const spread = {
    columns: { ...list(object({ field: name, at: name, measure: { type: 'string', maxLength: 200 } }, ['field', 'at', 'measure']), 200), minItems: 2 }, dated: { type: 'boolean' }, by: name,
    values: { ...list(object({ measure: { type: 'string', maxLength: 200 }, value: name }, ['measure', 'value']), 20), minItems: 1 },
  }
  app.post<{ Params: TableParams; Body: Spread }>('/api/databases/:db/tables/:table/spread/preview', { schema: { body: object(spread, ['columns', 'dated', 'by', 'values']) } }, async (req) => {
    const { target, cat } = await load(req)
    return previewSpread(target, cat, own(req, cat), req.body)
  })

  // 和拆成另一張表一樣，看得到原本那張表的人才看得到明細。
  app.post<{ Params: TableParams; Body: Spread & { name: string } }>('/api/databases/:db/tables/:table/spread', { schema: { body: object({ ...spread, name }, ['columns', 'dated', 'by', 'values', 'name']) } },
    (req) => create(req, (mine) => { const table = own(req, mine); for (const c of req.body.columns) mine.field(table, c.field) }, async (tx, cat) => {
      const created = await spreadTable(tx, cat, cat.table(req.params.table), req.body, req.body.name)
      return { result: { name: created }, name: created }
    }))

  app.post<{ Params: TableParams; Body: { detail: string; name: string; at: string; value: string } }>('/api/databases/:db/tables/:table/cells', { schema: { body: object({ detail: name, name, at: name, value: name }, ['detail', 'name', 'at', 'value']) } },
    (req) => alter(req, (mine) => { own(req, mine); mine.table(req.body.detail) }, async (_, cat) => ({ name: await addCell(cat, cat.table(req.params.table), req.body) })))

  app.post<{ Params: TableParams; Body: { detail: string } }>('/api/databases/:db/tables/:table/unspread', { schema: { body: object({ detail: name }, ['detail']) } },
    (req) => alter(req, (mine) => { own(req, mine); mine.table(req.body.detail) }, async (tx, cat) => { await unspread(tx, cat, cat.table(req.params.table), req.body.detail); return {} }))

  // ---- 避免重複與撞期 ----

  app.post<{ Params: TableParams; Body: NewRule }>('/api/databases/:db/tables/:table/rules/check', { schema: { body: newRule } },
    async (req): Promise<RuleCheck> => {
      const { target, cat } = await load(req)
      return checkRule(target, cat, cat.table(req.params.table), req.body)
    })

  // 改一條規則：新的檢查過才換掉舊的，不符合時舊的照樣在擋。
  app.put<{ Params: TableParams & { rule: string }; Body: NewRule }>('/api/databases/:db/tables/:table/rules/:rule', { schema: { body: newRule } },
    (req) => alter(req, (mine) => {
      const table = own(req, mine)
      if (!table.rules.some((r) => r.name === req.params.rule)) throw new UserError('這條規則已經移除，或用到你看不到的欄位。', 404)
      for (const f of ruleFields(req.body)) mine.field(table, f)
    }, async (tx, cat) => { await createRule(tx, cat, cat.table(req.params.table), req.body, req.params.rule); return {} }))

  app.post<{ Params: TableParams; Body: NewRule }>('/api/databases/:db/tables/:table/rules', { schema: { body: newRule } },
    (req) => alter(req, (mine) => { const table = own(req, mine); for (const f of ruleFields(req.body)) mine.field(table, f) }, async (tx, cat) => { await createRule(tx, cat, cat.table(req.params.table), req.body); return {} }))

  app.delete<{ Params: TableParams & { rule: string } }>('/api/databases/:db/tables/:table/rules/:rule',
    (req) => alter(req, (mine) => { if (!own(req, mine).rules.some((r) => r.name === req.params.rule)) throw new UserError('這條規則已經移除，或用到你看不到的欄位。', 404) }, async (tx, cat) => { await dropRule(tx, cat, cat.table(req.params.table), req.params.rule); return {} }))

  /** 違反規則時，說出是哪條規則、和哪一筆衝突。查不出來就用一般的說明。 */
  const violation = async (req: FastifyRequest, error: Error) => {
    const { table } = (req.params ?? {}) as Partial<TableParams>
    if (!table || !isPgError(error) || !CONFLICTS.includes(error.code)) return null
    try {
      const { target, cat } = await load(req)
      return await explainViolation(target, cat, cat.table(table), error, String(req.headers['x-time-zone'] ?? 'UTC'))
    } catch {
      return null
    }
  }

  // ---- 資料列 ----

  app.post<{ Params: TableParams; Body: rows.RowQuery & { clock?: Clock } }>('/api/databases/:db/tables/:table/query',
    { schema: { body: object({
      match, filters, sorts, search: str, within: filters, picks: list(object({ field: name, every, key: { ...str, type: ['string', 'null'] } }, ['field', 'key']), 2), group: name, subgroup: name, folded: { type: 'boolean' },
      toggled: list({ type: 'array', minItems: 1, maxItems: 2, items: { type: ['string', 'null'] } }, 5000), totals, clock,
      limit: { type: 'integer', minimum: 1, maximum: 500 }, offset: { type: 'integer', minimum: 0 }, at: str,
    }, ['match', 'filters', 'sorts', 'search', 'limit', 'offset']) } },
    async (req) => {
      const { target, cat } = await load(req)
      return rows.listRows(target, cat, cat.table(req.params.table), req.body, viewer(req, req.body.clock))
    })

  /** 打開 AI 附的連結：用打開的人自己的權限重新查一次。看不到的欄位和沒有這一欄，說法一樣。 */
  const asQuery = queryInput(100, true)
  app.post<{ Params: TableParams; Body: { code: string } }>('/api/databases/:db/tables/:table/answer', { schema: { body: object({ code: { type: 'string', maxLength: 4000 } }, ['code']) } }, async (req) => {
    const { db } = req.params, { target, cat } = await load(req), table = cat.table(req.params.table), q = readAnswer(req.body.code)
    if (q === null || !req.compileValidationSchema(asQuery)(q)) throw new UserError(BROKEN_ANSWER, 404)
    return answerOf({ db: target, cat, link: rowLink(db), care: (t) => careOf(pool, target, cat, t, { database: db, user: req.me!.id }) }, table, q as DataQuery)
  })

  app.post<{ Params: TableParams; Body: rows.ChartQuery & { clock?: Clock } }>('/api/databases/:db/tables/:table/chart',
    { schema: { body: object({ match, filters, within: filters, search: str, by: name, chart: object(chartParts), clock }, ['match', 'filters', 'search', 'by', 'chart']) } },
    async (req) => {
      const { target, cat } = await load(req)
      return rows.chart(target, cat, cat.table(req.params.table), req.body, viewer(req, req.body.clock))
    })

  app.post<{ Params: TableParams; Body: { values: Record<string, CellValue>; number?: Numbering; /** 照哪一份表單填的，要符合它的規定。 */ form?: string } }>('/api/databases/:db/tables/:table/rows', { schema: { body: object({ values, number: numbering, form: id }, ['values']) } },
    (req) => writeLogged(req, async (tx, cat, table, log): Promise<Row> => {
      const { form } = req.body, view = form === undefined ? undefined : table.views.find((v) => v.id === form && v.kind === 'form' && v.config.form)
      if (form !== undefined && !view) throw new UserError('這份表單已經被刪除，請重新整理。', 409)
      const read = () => (view ? checkAnswers(askedIn(table, view.config), view.config, req.body.values) : req.body.values)
      if (rows.holdsAdd(table)) {
        cat.held = []
        await rows.holdAdd(tx, cat, table, read(), req.body.number)
        return { id: null, values: {}, labels: {} }
      }
      if (req.body.number) await assignNumbers(tx, cat, table, req.body.number, [req.body.values])
      const row = await rows.insertRow(tx, cat, table, read())
      log.push({ id: row.id!, action: 'insert' })
      return row
    }))

  // ---- 給 AI 助理與其他系統用 ----

  /** 每把金鑰每分鐘的次數，免得一個寫錯的程式拖慢大家。 */
  const used = new Map<string, { minute: number; count: number }>()
  /** 給人打開的首頁。放在平台時，網址有平台給的路徑。 */
  const home = site.href
  const linkTo = (db: string, table: string, query: Record<string, string> = {}) => {
    const to = new URL(home)
    const said = Object.entries(query).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')
    to.hash = [db, table].map(encodeURIComponent).join('/') + (said && `?${said}`)
    return to.href
  }
  const rowLink = (db: string) => (table: string, row?: string, answer?: string) => linkTo(db, table, row !== undefined ? { row } : answer !== undefined ? { answer } : {})

  const refused = async (): Promise<never> => { throw new UserError(NOT_ALLOWED, 403) }
  const countCalls = (id: string, reply: FastifyReply) => {
    const minute = Math.floor(Date.now() / 60_000)
    const now = used.get(id)
    const count = now?.minute === minute ? now.count + 1 : 1
    used.set(id, { minute, count })
    if (count > KEY_LIMIT) {
      reply.header('retry-after', '60')
      throw new UserError(`查詢太頻繁，每分鐘最多 ${KEY_LIMIT} 次，請稍後再試。`, 429)
    }
  }
  /**
   * 平台確認過是誰，就不用金鑰；但平台上別的應用程式也可能拿著他的票來問，
   * 所以預設只能用本人在「讓我的 AI 幫忙」最後一次勾選的表格；沒有勾選過或已經到期，就什麼都不能做。
   * 設定 sameAccess 時和本人看到的一樣，本人可以整個關掉；以前勾選過的，在他自己改之前照舊。
   */
  const fromPlatform = async (req: FastifyRequest, reply: FastifyReply) => {
    const who = await platform!.person(req.headers)
    if (!who) throw new UserError('認不出你是誰，請重新登入平台。', 401)
    const me = await auth.known(who)
    if (!me) throw new UserError(`你還沒有用過 tabloom，或帳號已經停用。請先從平台打開一次：${home}`, 403)
    const now = await aiState(pool, me.id)
    if (now === 'off') throw new UserError(`平台的 AI 現在是關著的。要用的話，請打開 tabloom，在「讓我的 AI 幫忙」打開：${home}`, 403)
    if (platform!.sameAccess && now === 'same') {
      // 只有帳號、沒有編號時，帳號重新發給別人就會變成那個人的 AI 看得到前一位的全部，所以不開放。
      if (who.byName) throw new UserError('登入服務沒有說清楚是哪一個人，只給了可能重複使用的帳號，所以不能照本人的權限查。請告訴系統管理員。', 403)
      countCalls(`person/${me.id}`, reply)
      await startAi(pool, me.id)
      return asPerson(me)
    }
    const key = await memberKeys.useOf(me.id)
    if (!key && platform!.sameAccess) throw new UserError(`你以前開放給 AI 的已經刪除或到期。要讓它和你看到的一樣，請打開 tabloom，在「讓我的 AI 幫忙」打開：${home}`, 403)
    if (!key) throw new UserError(`請先打開 tabloom，在「讓我的 AI 幫忙」選擇 AI 可以用哪些表格：${home}`, 403)
    countCalls(`me/${key.id}`, reply)
    registrar.opened(key.database, me.id, '/api/v1')
    const mine = personal(key, true)
    // 工具可以寫是哪一個資料庫；寫了別的要說查不到，不能拿這一個的回答。
    return { ...mine, ...(platform!.sameAccess && { spans: true as const, at: async (_input: unknown, database?: string) => {
      if (database !== undefined && database !== key.database && !(await databases.list(me.id)).some((d) => d.id === key.database && d.name === database)) throw new UserError(`你以前只開放了一個資料庫的幾張表給 AI，沒有「${database}」。要和你看到的一樣，請到 tabloom 的「讓我的 AI 幫忙」改。`, 404)
      return mine
    } }) }
  }
  /** 和本人一樣：每一次都用本人在那個資料庫的帳號重新讀，不另外記下範圍。封存與還沒設定帳號的，本人也打不開。 */
  const asPerson = async (me: Me) => everywhere((await databases.list(me.id)).filter((d) => d.state !== 'archived' && d.username !== null),
    (database) => personal({ id: `person/${me.id}`, name: '平台的 AI', database, me: { id: me.id, email: me.email, admin: false, display: PLAIN }, tables: null, write: false, create: false, confirm: true }, true),
    (database) => registrar.opened(database, me.id, '/api/v1'))
  /** 平台不帶使用者來看有哪些功能；真的要用時才說明為什麼不能用。 */
  const stranger = (reason: UserError): Caller => {
    const no = async (): Promise<never> => { throw reason }
    // 知道是誰、只是還沒開放，不算出錯：問有哪些表格時告訴他怎麼開放。
    return { can: { write: false, create: false, history: true, tell: true }, readOnly: true, personal: false, ...(platform?.sameAccess && { spans: true as const }), ...(reason.status === 403 && { closed: `現在沒有可以查的表格。${reason.message}` }), read: no, save: no, create: no, doubts: no, advise: no, changes: no, tell: no }
  }
  /** AI 與其他系統查過的表，也算有人用。 */
  const counted = (cat: Catalog, db: string, user: string | null) => { cat.used = (table) => idle.opened(db, table, user); return cat }
  const caller = async (req: FastifyRequest, reply: FastifyReply): Promise<Caller> => {
    if (platform) return fromPlatform(req, reply)
    const [, token = ''] = /^Bearer +(\S+)$/i.exec(req.headers.authorization ?? '') ?? []
    const program = isProgramToken(token) ? await programs.use(token) : null
    if (program) {
      countCalls(`app/${program.id}`, reply)
      registrar.opened(program.database, program.me.id, '/api/v1')
      return forProgram(program)
    }
    const mine = isMemberToken(token) ? await memberKeys.use(token) : null
    const shared = token && !mine ? await databases.useKey(token) : null
    if (!mine && !shared) {
      reply.header('www-authenticate', 'Bearer')
      throw new UserError('金鑰不正確或已經失效。請把金鑰放在 Authorization: Bearer 標頭。', 401)
    }
    countCalls(mine ? `me/${mine.id}` : shared!.key, reply)
    registrar.opened(mine?.database ?? shared!.database, mine?.me.id ?? null, '/api/v1')
    if (mine) return personal(mine)
    // 這種金鑰不屬於任何人，所以沒有個人的設定，也只能查。
    const { pool: target, schema, database, key } = shared!
    return { can: { write: false, create: false, history: false, tell: false }, personal: false, tell: async () => { throw new UserError(NOBODY, 403) }, save: refused, create: refused, doubts: refused, advise: refused, changes: async () => { throw new UserError(NO_HISTORY, 403) },
      read: async (run) => {
        const cat = counted(forMe(await Catalog.load(target, schema, metaOf(pool, database, '0', key)), '0'), database, null)
        // 金鑰不是某個人，所以不給同事的 email。
        return run({ db: target, cat, link: rowLink(database), care: async (t) => ({ ...await careOf(pool, target, cat, t, { database, user: '0' }), who: null }) })
      } }
  }

  // ---- 程式用的金鑰：開的人自己負責，不必等人確認 ----

  const oidsOf = async (target: Db, schema: string, names: string[]) => new Set((await target.query<{ oid: string }>('select c.oid::text as oid from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1 and c.relname = any($2)', [schema, names])).rows.map((r) => r.oid))
  const forProgram = (p: UsedProgram): Caller => {
    const { database, me } = p, who = { database, user: me.id }, meta = metaOf(pool, database, me.id)
    const read: Caller['read'] = async (run) => {
      const { pool: target, schema } = await databases.connect(database, me.id)
      return transaction(target, async (tx) => {
        await tx.query('set transaction read only')
        // 只有查詢算有人在用；每天自動寫、沒有人看的表，才問得出來。
        const cat = counted(await Catalog.load(tx, schema, meta, await oidsOf(tx, schema, p.tables.map((t) => t.table))), database, me.id)
        return run({ db: tx, cat, link: rowLink(database), care: (t) => careOf(pool, tx, cat, t, who) })
      })
    }
    const no = (text: string) => async (): Promise<never> => { throw new UserError(text, 403) }
    /** 寫入時用本人看得到的全部結構，出錯時不能說出金鑰沒有開放的。 */
    const quiet = async <T>(name: string, body: unknown, run: () => Promise<T>): Promise<T> => {
      try { return await run() } catch (e) {
        if (e instanceof ProblemsError) throw e
        const { target, cat: all } = await load({ params: { db: database }, me }), mine = await Catalog.load(target, all.schema, meta, await oidsOf(target, all.schema, p.tables.map((t) => t.table)))
        const table = all.tables.find((t) => t.name === name)
        const known = table && isPgError(e) && CONFLICTS.includes(e.code) ? await explainViolation(target, all, table, e, 'UTC').catch(() => null) ?? explainError(e) : explainError(e)
        if (!known) throw e
        throw mentionsUnseen(known.message, mine, all, { params: { table: name }, me, body }) ? new UserError('和這把金鑰沒有開放的內容有關，所以不能這樣做。請開金鑰的人在 tabloom 處理。', 409) : known
      }
    }
    const names = (name: string) => grantOf(p, name).table
    /** 金鑰有勾，但開的人自己看不到了。 */
    const at = (cat: Catalog, name: string) => { const t = cat.tables.find((x) => x.name === name); if (!t) throw new UserError(`開金鑰的人現在看不到「${name}」，所以程式也不能用。`, 403); rows.checkOpen(t); return t }
    return { can: { write: false, create: p.create, history: true, tell: false }, personal: false, program: true, read, names,
      changes: (name, q) => read(async (reader) => listChanges(reader, names(name), q, history, trash, { ...who, every: await databases.owner(database) === me.id }, me.email)),
      save: no('程式用的金鑰請改用 PUT /api/v1/tables/{表名}/rows：有就更新，沒有就新增，重送也不會變兩筆。'),
      tell: no('程式用的金鑰不能回報問題，請本人在 tabloom 處理。'), doubts: no(NOT_ALLOWED), advise: no(NOT_ALLOWED),
      put: async (name, sent) => {
        const grant = grantOf(p, name), params = { db: database, table: grant.table }
        const batch = await read(async ({ db, cat }) => readBatch(db as pg.PoolClient, cat, at(cat, grant.table), grant, sent))
        const { followed: _, proposed, added, updated, same } = await quiet(grant.table, sent, () => writeLogged({ params, me }, (tx, cat, t, log) => putRows(tx, cat, t, grant.match, batch, log), p.name)) as { followed?: true; proposed?: number; added: number; updated: number; same: number }
        if (added || updated) fresh.touch(database, false)
        return { added, updated, same, ...(proposed && { waiting: proposed, message: `有 ${proposed} 筆要負責人同意才會生效，已經送出。` }) }
      },
      drop: p.remove ? async (name, keys) => {
        const grant = grantOf(p, name), req = { params: { db: database, table: grant.table }, me }
        const { ids, missing: gone } = await read(async ({ db, cat }) => findKeys(db as pg.PoolClient, cat, at(cat, grant.table), grant, keys))
        const none = gone.length ? { notFound: gone } : {}
        if (!ids.length) return { deleted: 0, ...none }
        return quiet(grant.table, keys, async () => {
          const { target, cat, access } = await load(req), table = cat.table(grant.table), log: Entry[] = [], others: Touched = []
          if (!table.can.delete) throw new UserError(`開金鑰的人不能刪除「${table.name}」的資料，所以程式也不能。`, 403)
          if (!table.restorable) throw new UserError(`「${table.name}」的資料刪了救不回來，所以程式不能刪。`, 409)
          await checkRemoval(req, target, access, table, ids)
          cat.held = []
          await applyChange(target, trash, history, cat, table, { remove: ids }, { database, user: me.id }, log, async (tx, at, entries) => { await guard(req, tx, cat, at, entries, true); await tryHeld(database, cat.held) }, others, p.name)
          await followAll(req, cat, [{ table, log }, ...others])
          await automate(req, cat, changed([{ table, log }, ...others]))
          const { proposed } = await propose(req, target, cat)
          fresh.touch(database, false)
          return { deleted: ids.length - (proposed ?? 0), ...none, ...(proposed && { waiting: proposed, message: `有 ${proposed} 筆要負責人同意才會刪除，已經送出。` }) }
        })
      } : no('這把金鑰不能刪除資料。要開放，請開金鑰的人到 tabloom 的「讓程式寫入」勾選。'),
      create: p.create ? (input) => makeFor(p, input) : no('這把金鑰不能建表。要開放，請開金鑰的人到 tabloom 的「讓程式寫入」勾選。'),
      publish: async (name) => {
        const { table } = grantOf(p, name)
        if (!await programs.isOwn(p, table)) throw new UserError(`「${table}」不是這把金鑰建的，請本人在 tabloom 變成正式。`, 403)
        await quiet(table, {}, () => setStage({ params: { db: database, table }, me, body: { draft: false } }))
        return { table, draft: false, link: linkTo(database, table), message: `「${table}」是正式的表了，${me.email.split('@')[0]} 負責。` }
      } }
  }

  /** 程式建表：先是草稿，和畫面上建的走同一套，另外記下是誰、用哪一把金鑰建的。 */
  const makeFor = async (p: UsedProgram, { name, fields, key = [], description = '', evenIfSimilar }: TableInput) => {
    const { database, me } = p, { target, cat, access } = await load({ params: { db: database }, me })
    const mine = await Catalog.load(target, cat.schema, cat.meta, await oidsOf(target, cat.schema, p.tables.map((t) => t.table)))
    const had = p.tables.find((t) => t.table === name.trim() || t.was.includes(name.trim())), old = had && mine.tables.find((t) => t.name === had.table)
    // 程式每次執行都先建表也沒關係：已經有了就直接用。
    if (had && old) {
      const lacks = fields.filter((f) => !(f.name in had.fields) && !old.fields.some((x) => x.name === f.name)).map((f) => `「${f.name}」`)
      if (lacks.length) throw new UserError(`「${old.name}」已經建好了，但沒有 ${lacks.join('、')}。程式不能加欄位，請在 tabloom 的表格上加，再到「讓程式寫入」勾選。`, 409)
      return { table: old.name, created: false, draft: !!old.draft, link: linkTo(database, old.name), message: `「${old.name}」已經建好了，直接寫入就可以。` }
    }
    const match = [...new Set(key)], odd = match.filter((k) => !fields.some((f) => f.name === k))
    if (!match.length) throw new UserError('請寫 key：用哪一欄認出同一筆，例如 "key": ["結果編號"]。重送時才不會變兩筆。')
    if (odd.length) throw new UserError(`key 寫的 ${odd.map((k) => `「${k}」`).join('、')} 不在 fields 裡。`)
    for (const f of fields) if (f.kind === 'link' || f.kind === 'links') {
      if (!f.linkTable) throw new UserError(`「${f.name}」要寫 linkTable，說明連到哪一張表。`)
      f.linkTable = grantOf(p, f.linkTable).table
    }
    if (!await canCreate(target, cat, access)) throw new UserError('開金鑰的人不能在這個資料庫建表，所以程式也不能。', 403)
    const like = evenIfSimilar || cat.tables.some((t) => t.name === name.trim()) ? [] : similarTables({ name, fields: fields.map((f) => f.name) }, cat.tables)
    if (like.length) throw new UserError(`還沒有建立。已經有${like.map((s) => `「${s.table}」`).join('、')}，記的很可能是同一件事。要用現有的，請到「讓程式寫入」勾選它；確定要另外建，再加上 "evenIfSimilar": true。`, 409)
    const id = await programs.reserve(p)
    try {
      const made = await newTable({ params: { db: database }, me, body: { name, draft: true, fields: fields.map(({ name, kind, options, linkTable }) => ({ name, kind: kind as EditableKind,
        ...((kind === 'select' || kind === 'multi') && { options: options ?? [] }), ...((kind === 'link' || kind === 'links') && { linkTable }) })) } }, async (tx, now, table) => {
        if (description.trim()) await schemaOps.setNote(tx, now, table.name, null, description)
        await addMatch(tx, now, table, match)
      })
      await programs.made(p, id, { table: made.name, match, fields: fields.map((f) => f.name.trim()) })
      fresh.touch(database, true)
      return { table: made.name, created: true, draft: true, link: linkTo(database, made.name), message: `已經建立「${made.name}」，先是草稿，只有你看得到。試寫沒問題，再用 PUT /api/v1/tables/{表名}/stage 變成正式。` }
    } catch (e) {
      await programs.forget(id)
      const known = explainError(e)
      if (!known) throw e
      throw mentionsUnseen(known.message, cat, cat, { params: {}, me, body: fields }) ? new UserError('不能這樣建立，請本人在 tabloom 處理。', 409) : known
    }
  }

  /** 負責這張表、也能改內容的人。 */
  const makes = (t: Table) => t.can.alter && t.can.update && !!t.primaryKey

  /** 用本人的資料庫帳號，所以權限變小時馬上跟著變；再減去沒有選的表格與沒有勾選的事。 */
  const personal = (given: UsedKey, /** 平台的 AI 只能查詢與告訴維護的人，不管以前勾選過什麼。 */ readOnly = false): Caller => {
    const key = readOnly ? { ...given, write: false, create: false } : given
    const { database, me } = key
    const meta = metaOf(pool, database, me.id)
    const read: Caller['read'] = async (run) => {
      const { pool: target, schema } = await databases.connect(database, me.id)
      return transaction(target, async (tx) => {
        await tx.query('set transaction read only')
        const cat = counted(forMe(await Catalog.load(tx, schema, meta, key.tables), me.id), database, me.id)
        cat.asPerson = !key.tables
        return run({ db: tx, cat, link: rowLink(database), write: key.write, toFill: async (t) => (makes(t) ? projections.tasks(tx, cat, t) : []), nextToFill: (t, set, limit) => projections.next(tx, cat, makes(t) ? t : { ...t, fields: [] }, set, limit), used: (tables) => prefs.asked(tx, cat, { database, user: me.id }, tables).catch((e: unknown) => console.error(e)), care: (t) => careOf(pool, tx, cat, t, { database, user: me.id }) })
      })
    }
    const checked = async <T>(input: unknown, run: () => Promise<T>) => {
      if (hasRefs(input)) await read(({ db, cat }) => checkRefs({ settings: pool, db, cat, history, database, user: me.id }, input))
      return run()
    }
    const refused = async (): Promise<never> => { throw new UserError(readOnly ? READ_ONLY : NOT_ALLOWED, 403) }
    return { can: { write: key.write, create: key.create, history: true, tell: true }, ...(readOnly && { readOnly: true as const }), personal: true, read, tell: (input) => tellFor(key, input),
      changes: (name, q) => read(async (reader) => {
        const found = await listChanges(reader, name, q, history, trash, { database, user: me.id, every: await databases.owner(database) === me.id }, me.email)
        await reader.used?.([reader.cat.table(name)])
        return found
      }),
      save: key.write ? (name, action, input, original) => checked(input, () => saveFor(key, name, action, input, original)) : refused,
      create: key.create ? (input) => checked(input, () => createFor(key, input)) : refused,
      doubts: key.write ? (name) => doubtsFor(key, read, name) : refused,
      advise: key.write ? (name, list) => checked(list, () => adviseFor(key, name, list)) : refused }
  }

  // AI 幫忙看可能有錯的：只看本人能改、金鑰也有開放的表格，提的建議由本人在「要處理的」決定。
  const todoLink = (db: string) => `${home}#${encodeURIComponent(db)}?todo=1`
  const doubtsFor = async ({ database, me }: UsedKey, read: Caller['read'], name?: string) => read(async ({ db, cat, link }) => {
    const able = (t: Table) => t.can.update && !!t.primaryKey
    if (name !== undefined && !able(cat.table(name))) throw new UserError(`本人不能修改「${name}」的資料，所以沒有要處理的。`, 403)
    const found: { table: Table; suspects: Suspect[] }[] = []
    for (const table of name === undefined ? cat.tables.filter(able) : [cat.table(name)]) found.push({ table, suspects: await suspects.find(db, cat, table, database) })
    return { ...todoList(link, found, await advice.keys({ database, user: me.id })), link: todoLink(database) }
  })
  const adviseFor = async (key: UsedKey, name: string, input: AdviceInput[]) => {
    const { database, me } = key
    const { pool: target, schema } = await databases.connect(database, me.id)
    const { oid, list } = await transaction(target, async (tx) => {
      await tx.query('set transaction read only')
      const cat = await Catalog.load(tx, schema, metaOf(pool, database, me.id), key.tables)
      const table = cat.table(name)
      rows.checkOpen(table)
      if (!table.can.update) throw new UserError(`本人不能修改「${name}」的資料，所以金鑰也不能。`, 403)
      return { oid: String(await tableOid(tx, cat, table.name)), list: await readAdvice(tx, cat, table, await suspects.find(tx, cat, table, database), input) }
    })
    await advice.save({ database, user: me.id }, key.name, oid, list)
    const unseen = list.flatMap((x, i) => (x.saved.unseen || x.saved.stray ? [`第 ${i + 1} 項`] : []))
    return { message: `已經把 ${list.length} 項建議放到本人的「要處理的」，資料還沒有改，請本人打開 link 逐項決定。${unseen.length ? `${unseen.join('、')}的依據裡找不到你建議的內容，或寫的是別的編號，畫面上會提醒本人；抄錯了請重新提，沒有依據請改用 ask。` : ''}`, link: todoLink(database) }
  }

  /** AI 照題目填好的，先放著等維護的人確認；只收負責那張表的人的 AI 送來的。 */
  const receiveFor = async ({ database, me, tables }: UsedKey, { table: name, set, filled = [] }: TellInput) => {
    if (name === undefined || set === undefined || !filled.length) throw new UserError('about 是 filled 時要寫 table、set 與 filled；先用 list_tables 看 toFill，再用 query_table 的 toFill 拿到要填的那幾筆。')
    const { pool: target, schema } = await databases.connect(database, me.id)
    return transaction(target, async (tx) => {
      await tx.query('set transaction read only')
      const cat = forMe(await Catalog.load(tx, schema, metaOf(pool, database, me.id), tables), me.id)
      cat.asPerson = !tables
      const table = find(cat, name)
      rows.checkOpen(table)
      if (!makes(table)) throw new UserError(`本人不負責「${name}」，所以不能替它填。`, 403)
      const { received, skipped, left } = await projections.receive(tx, cat, table, set, filled)
      return { message: `收到 ${received} 筆${skipped ? `，另外 ${skipped} 筆已經有人填過或沒有原文，不必填` : ''}。表格還沒有改，請本人打開 link 看過，按「填上」才寫入。${left ? `還有 ${left} 筆要填，再用 query_table 的 toFill 拿下一批。` : '都填完了。'}`, left, link: rowLink(database)(name) }
    })
  }

  /** 替本人告訴維護的人，走的是「這筆有錯」那一套：用本人的帳號確認看得到，不必能修改。 */
  const tellFor = async (key: UsedKey, input: TellInput) => {
    if (input.about === 'filled') return receiveFor(key, input)
    const { database, me, tables } = key, { about, table: name, id, changes = [], note = '' } = input
    const { pool: target, schema } = await databases.connect(database, me.id)
    const cat = forMe(await Catalog.load(target, schema, metaOf(pool, database, me.id), tables), me.id)
    cat.asPerson = !tables
    const table = name === undefined ? null : find(cat, name), by = { database, user: me.id }
    if (about === 'missing') {
      if (id !== undefined || changes.length) throw new UserError('缺資料時只寫 table 與 note，不要寫 id 與 changes。')
      await missing.add(target, cat, by, table, note)
      // 不管那類資料其實有沒有、以前有沒有人問過，都說一樣的話。
      return { message: `已經告訴${table ? `維護「${table.name}」的人` : '資料庫的管理者'}缺「${note.trim()}」，沒有寫是誰問的。要不要補由他決定，tabloom 不會另外通知。` }
    }
    if (!table || id === undefined) throw new UserError('要說哪一筆有錯，請寫 table 與 id；id 先用 query_table 查出來。')
    rows.checkOpen(table)
    const read = await transaction(target, async (tx) => {
      await tx.query('set transaction read only')
      const done: Proposal[] = []
      for (const { field, value } of changes) {
        const f = table.fields.find((x) => x.name === field && canCorrect(x))
        if (!f) throw new UserError(`「${field}」不能寫在 changes，請改寫在 note。可以寫的欄位：${table.fields.filter(canCorrect).map((x) => x.name).join('、') || '沒有'}。`)
        const [to] = value === null || value === '' ? [null] : await convert(tx, cat, f, [String(value)])
        if (to === undefined) throw new UserError(`「${field}」不能填「${value}」。${f.kind !== 'person' && f.options ? `可以選的有：${f.options.join('、')}。` : f.kind.startsWith('date') ? '日期請寫成 YYYY-MM-DD。' : ''}`)
        done.push({ field, value: f.kind === 'checkbox' ? to === 'true' : to })
      }
      return done
    })
    const state = await reports.add(target, cat, by, table.name, id, note.trim(), read, true)
    return { message: `${state === 'again' ? '這一件之前已經送過，還在等維護的人處理，沒有再送一次。' : '已經替本人告訴維護的人。'}表格裡現在還是原本的內容，維護的人看過才會改；處理好之後，本人在 tabloom 的「要處理的」與那一筆上面看得到結果。`, link: rowLink(database)(table.name, id) }
  }

  const saveFor = async (key: UsedKey, name: string, action: 'insert' | 'update', input: RowInput[], original?: string) => {
    const { database, me } = key
    const { pool: target, schema } = await databases.connect(database, me.id)
    const meta = metaOf(pool, database, me.id)
    const { cat, table, oid, items, twins, odd } = await transaction(target, async (tx) => {
      await tx.query('set transaction read only')
      const cat = await Catalog.load(tx, schema, meta, key.tables)
      const table = cat.table(name)
      rows.checkOpen(table)
      const items = await readItems(tx, cat, table, action, input)
      return { cat, table, oid: String(await tableOid(tx, cat, table.name)), items, twins: (await repeated(tx, cat, table, items)).size, odd: await suspicious(tx, cat, table, items) }
    })
    const link = rowLink(database)
    if (!items.length) return { state: 'done', message: '內容已經是這樣，沒有要改的。', rows: [] }
    const sources = input.flatMap((i) => i.source ?? [])
    const missed = original ? unusedLines(original, [...(await memberKeys.around({ database, user: me.id }, { id: key.id })).sources, ...sources]) : []
    const rest = missed.length ? `原文裡這幾句還沒有對應到任何一筆：${missed.slice(0, 20).map((m) => `「${m}」`).join('、')}。漏掉的請補送，本來就不用改或沒辦法改的，請告訴本人。` : ''
    const { id, state } = await memberKeys.reserve(key, oid, action, items, odd.size > 0 || items.some((i) => i.doubt), { letter: original, sources })
    const what = action === 'insert' ? '新增' : '修改'
    // 先前送的已經寫入時，讓 AI 知道這次是重複的。
    const again = twins ? `其中 ${twins} 筆和表裡原本就有的一樣，可能是重複送出，請告訴本人。` : ''
    if (state === 'waiting') {
      const open = items.filter((i) => i.doubt || odd.has(i)).length
      const why = open ? `其中 ${open} 筆有疑問${odd.size ? `（${[...new Set(odd.values())].slice(0, 3).join('、')}）` : ''}` : key.confirm ? '本人要求每次寫入前都先確認' : `加上最近一小時的已經超過 ${FREE_ROWS} 筆`
      return { state, message: `還沒有寫入。這次要${what} ${items.length} 筆「${name}」，${why}，要請本人在 tabloom 打開 link 看過並確認。不需要再送一次。${again}${rest}`, link: linkTo(database, name, { ai: id }) }
    }
    try {
      const { rows, skipped, proposed } = await perform(database, me, id, name, items, key.name, sources)
      const fields = table.fields.filter((f) => items.some((i) => f.name in i.values) || f.name === table.labelField)
      return { state, message: `${rows.length || !proposed ? `已經${what} ${rows.length} 筆。` : ''}${proposed ? `有 ${proposed} 筆要負責人同意才會生效，已經替本人送出，現在表格裡還是原本的內容，不需要再送一次。` : ''}${skipped ? `另外 ${skipped} 筆剛好被別人改過，所以沒有動。` : ''}${again}本人可以在 tabloom 復原。${rest}`, link: link(name), rows: rows.map((r) => record(table, fields, r, link)) }
    } catch (e) {
      await memberKeys.forget(id)
      throw await plain(e, target, cat, table, key, input)
    }
  }

  /** 寫入時用本人看得到的全部結構，所以說明裡可能有金鑰沒選的表格，要換掉。 */
  const plain = async (e: unknown, target: pg.Pool, cat: Catalog, table: Table, { database, me }: UsedKey, body: unknown) => {
    const known = isPgError(e) && CONFLICTS.includes(e.code) ? await explainViolation(target, cat, table, e, 'UTC').catch(() => null) ?? explainError(e) : explainError(e)
    if (!known) return e
    const all = (await load({ params: { db: database }, me })).cat
    return mentionsUnseen(known.message, cat, all, { params: { table: table.name }, me, body }) ? new UserError('和這把金鑰沒有開放的內容有關，所以不能這樣改。請本人在 tabloom 修改。', 409) : known
  }

  /** 寫入一次 AI 送來的內容，並留下怎麼復原。 */
  const perform = async (db: string, me: Me, id: string, table: string, items: Item[], via: string, sources?: string[], agreed = false) => {
    const done = await writeLogged({ params: { db, table }, me }, (tx, cat, t, log) => { cat.held = []; return writeItems(tx, cat, t, items, log) }, via)
    // 已經寫入了，只差不能一次復原，所以不當作失敗。
    await memberKeys.saveUndo(id, { database: db, user: me.id }, done.undo, sources, agreed ? done.rows.length : null).catch((e: unknown) => console.error(e))
    return done
  }

  const createFor = async (key: UsedKey, { name, fields, evenIfSimilar }: TableInput) => {
    const { database, me } = key
    const { pool: target, schema, access } = await databases.connect(database, me.id)
    const cat = await Catalog.load(target, schema, metaOf(pool, database, me.id), key.tables)
    for (const f of fields) {
      const links = f.kind === 'link' || f.kind === 'links'
      if (links && !f.linkTable) throw new UserError(`「${f.name}」要寫 linkTable，說明連到哪一張表。`)
      if (links) cat.table(f.linkTable!)
    }
    // 只比這把金鑰看得到的表；看不到的連提都不提。
    const like = evenIfSimilar ? [] : similarTables({ name, fields: fields.map((f) => f.name) }, cat.tables)
    // 正好同名的照舊由資料庫擋下，看得到與看不到的才會是同一句話。
    // 不能建表的人往下走，直接告訴他不行。
    if (like.length && !cat.tables.some((t) => t.name === name.trim()) && await canCreate(target, cat, access)) return { similar: like.map((s) => ({ table: s.table, fields: s.fields, link: linkTo(database, s.table) })), message: `還沒有建立。已經有${like.map((s) => `「${s.table}」`).join('、')}，記的很可能是同一件事。請先把連結給對方看，問他要用現有的，還是真的要另外建；要另外建時，再呼叫一次並加上 evenIfSimilar: true。` }
    const id = await memberKeys.reserveTable(key)
    try {
      const made = await newTable({ params: { db: database }, me, body: { name, draft: true, fields: fields.map(({ name, kind, options, linkTable }) => ({ name, kind: kind as EditableKind,
        ...((kind === 'select' || kind === 'multi') && { options: options ?? [] }), ...((kind === 'link' || kind === 'links') && { linkTable }) })) } })
      await memberKeys.created(key, id, String(await tableOid(target, cat, made.name)))
      return { table: made.name, link: linkTo(database, made.name), message: `已經建立「${made.name}」，先是草稿，其他同事還看不到。要給大家用，請本人在 tabloom 按「變成正式」；要刪除也請本人處理。` }
    } catch (e) {
      await memberKeys.forget(id)
      const known = explainError(e)
      if (!known) throw e
      const all = (await load({ params: { db: database }, me })).cat
      throw mentionsUnseen(known.message, cat, all, { params: {}, me, body: fields }) ? new UserError('不能這樣建立，請本人在 tabloom 處理。', 409) : known
    }
  }

  /** 本人看得到好幾個資料庫時，先找出這次說的是哪一個。 */
  const callerAt = async (req: FastifyRequest, reply: FastifyReply, input: unknown = req.params) => {
    const c = await caller(req, reply), { database } = req.query as { database?: unknown }
    return c.at ? c.at(input, typeof database === 'string' ? database : undefined) : c
  }
  app.get<{ Querystring: { can?: string } }>('/api/v1/openapi.json', { config: open, schema: { querystring: object({ can: { type: 'string', pattern: '^(program|(write|create|history)(,(write|create|history)){0,2})$' } }) } },
    async (req) => { const can = req.query.can?.split(',') ?? []; if (can.includes('program')) return programApi(url); const person = !!platform || can.includes('history'); return openApi(url, { write: !platform && can.includes('write'), create: !platform && can.includes('create'), history: person, tell: person }, platform?.userTokenHeader, platform?.sameAccess) })
  app.get('/api/v1/tables', { config: open }, async (req, reply) => { const c = await caller(req, reply); return c.list ? c.list() : c.read((r) => listTables(r)) })
  /** 程式用的金鑰才有的。 */
  const program = async (req: FastifyRequest, reply: FastifyReply) => {
    const c = await caller(req, reply)
    if (!c.put || !c.drop || !c.publish) throw new UserError('這個動作要用程式用的金鑰。請在 tabloom 的「讓程式寫入」開一把。', 403)
    return { put: c.put, drop: c.drop, publish: c.publish }
  }
  const sent = { type: ['string', 'number', 'boolean', 'null', 'array'], maxLength: 100_000, items: { type: 'string', maxLength: 1000 }, maxItems: 1000 }
  const sentRow = { type: 'object', minProperties: 1, maxProperties: 500, additionalProperties: sent }
  app.put<{ Params: { table: string }; Body: { rows: Record<string, Sent>[] } }>('/api/v1/tables/:table/rows', { config: open, bodyLimit: 10 * 1024 * 1024, schema: { body: object({ rows: { type: 'array', minItems: 1, maxItems: MAX_ROWS, items: sentRow } }, ['rows']) } },
    async (req, reply) => (await program(req, reply)).put(req.params.table, req.body.rows))
  app.delete<{ Params: { table: string }; Body: { keys: (string | number | Record<string, Sent>)[] } }>('/api/v1/tables/:table/rows', { config: open, schema: { body: object({ keys: { type: 'array', minItems: 1, maxItems: MAX_ROWS, items: { type: ['string', 'number', 'object'], maxLength: 1000, minProperties: 1, maxProperties: 20, additionalProperties: sent } } }, ['keys']) } },
    async (req, reply) => (await program(req, reply)).drop(req.params.table, req.body.keys))
  app.put<{ Params: { table: string }; Body: { draft: false } }>('/api/v1/tables/:table/stage', { config: open, schema: { body: object({ draft: { const: false } }, ['draft']) } },
    async (req, reply) => (await program(req, reply)).publish(req.params.table))
  app.post<{ Body: TableInput }>('/api/v1/tables', { config: open, schema: { body: programTable } }, async (req, reply) => {
    const c = await caller(req, reply)
    if (!c.program && (req.body.key || req.body.description !== undefined)) throw new UserError('key 與 description 要用程式用的金鑰才能寫。', 400)
    return c.create(req.body)
  })
  app.post<{ Params: { table: string }; Body: DataQuery }>('/api/v1/tables/:table/query', { config: open, schema: { body: queryInput(500, true) } },
    async (req, reply) => { const c = await callerAt(req, reply), table = c.names?.(req.params.table) ?? req.params.table; return c.read((r) => queryTable(r, table, req.body)) })
  app.post<{ Params: { table: string }; Body: ChangesInput }>('/api/v1/tables/:table/changes', { config: open, schema: { body: changesInput(500) } },
    async (req, reply) => (await callerAt(req, reply)).changes(req.params.table, req.body))
  type RowsRequest = { Params: { table: string }; Body: { rows: RowInput[]; original?: string } }
  app.post<RowsRequest>('/api/v1/tables/:table/rows', { config: open, schema: { body: rowsInput('insert', true) } },
    async (req, reply) => (await callerAt(req, reply)).save(req.params.table, 'insert', req.body.rows, req.body.original))
  app.patch<RowsRequest>('/api/v1/tables/:table/rows', { config: open, schema: { body: rowsInput('update', true) } },
    async (req, reply) => (await callerAt(req, reply)).save(req.params.table, 'update', req.body.rows, req.body.original))
  app.get<{ Params: { table: string; id: string } }>('/api/v1/tables/:table/rows/:id', { config: open },
    async (req, reply) => { const c = await callerAt(req, reply), table = c.names?.(req.params.table) ?? req.params.table; return c.read((r) => getRecord(r, table, req.params.id)) })

  app.post<{ Body: CheckRequest }>('/api/v1/answers/check', { config: open, schema: { body: checkInput(true) } },
    async (req, reply) => checkAnswer(await callerAt(req, reply, req.body), req.body))
  app.post<{ Body: TellInput }>('/api/v1/tell', { config: open, schema: { body: tellInput(true) } },
    async (req, reply) => (await callerAt(req, reply, req.body)).tell(req.body))
  app.get<{ Querystring: { table?: string } }>('/api/v1/doubts', { config: open, schema: { querystring: object({ table: { type: 'string', maxLength: 200 } }) } },
    async (req, reply) => (await callerAt(req, reply, req.query)).doubts(req.query.table))
  app.post<{ Params: { table: string }; Body: { suggestions: AdviceInput[] } }>('/api/v1/tables/:table/suggestions', { config: open, schema: { body: adviceInput(true) } },
    async (req, reply) => (await callerAt(req, reply)).advise(req.params.table, req.body.suggestions))

  app.post<{ Body: RpcBody }>('/mcp', async (req, reply) => {
    // AI 助理要先讓本人確認；程式用的不必確認，所以不能拿來給 AI。
    if (isProgramToken(/^Bearer +(\S+)$/i.exec(req.headers.authorization ?? '')?.[1] ?? '')) throw new UserError('這把金鑰給程式用，不能給 AI 助理。請在 tabloom 的「讓我的 AI 幫忙」另外開一把。', 403)
    const { status, body } = await mcp(req.body, req.headers, platform ? await caller(req, reply).catch((e: unknown) => { if (e instanceof UserError) return stranger(e); throw e }) : await caller(req, reply), (schema, input) => {
      const validate = req.compileValidationSchema(schema)
      return validate(input) ? null : (validate.errors ?? []).map((e) => (e.keyword === 'additionalProperties' ? `${e.instancePath || '內容'} 不能寫「${String(e.params.additionalProperty).slice(0, 100)}」，請拿掉再試一次` : `${e.instancePath || '內容'} ${e.message}`)).join('；')
    }, (e) => explainError(e) ?? (console.error(e), null),
    platform ? (status, message, code) => platform.failure(req.headers, status, message, code) : undefined)
    return reply.code(status).send(body)
  })
  // 沒有工作階段，也不會主動通知，所以只接受 POST。
  app.route({ method: ['GET', 'DELETE'], url: '/mcp', handler: async (req, reply) => fail(req, reply.header('allow', 'POST'), 405, '這個網址給 AI 助理用 MCP 連線，請用 POST。') })

  // ---- 個人金鑰：本人建立、確認與復原；都要登入，金鑰自己不能用 ----

  /** AI 和本人看到的一樣時，只有要不要用，沒有範圍可以選。 */
  const byChoice = () => { if (platform?.sameAccess) throw new UserError('AI 看得到的和你一樣，不用再選表格。', 409) }
  const togetherOnly = () => { if (!platform?.sameAccess) throw new UserError('這裡沒有這項設定。', 404) }
  app.get('/api/me/ai', async (req): Promise<MyAi> => {
    togetherOnly()
    const { id } = req.me!, state = await aiState(pool, id), key = state === 'before' ? await memberKeys.useOf(id) : null
    const asked = await prefs.lately(id), names = new Map<string, ReadonlyMap<string, string>>(), called = new Map((await databases.list(id)).map((d) => [d.id, d.name]))
    // 現在看不到的表格不列出名稱。
    for (const db of new Set([...asked.map((a) => a.database), ...(key ? [key.database] : [])])) if (called.has(db)) await load({ params: { db }, me: req.me }).then(async ({ target, cat }) => { names.set(db, await tableNames(target, cat)) }).catch((e: unknown) => { if (!(e instanceof UserError)) console.error(e) })
    return { state, chosen: key ? { database: called.get(key.database) ?? '', tables: [...key.tables!].flatMap((o) => names.get(key.database)?.get(o) ?? []) } : null,
      recent: asked.flatMap(({ database, oid, at }) => { const table = names.get(database)?.get(oid); return table === undefined ? [] : [{ database: called.get(database)!, table, at }] }) }
  })
  app.put<{ Body: { on: boolean } }>('/api/me/ai', { schema: { body: object({ on: { type: 'boolean' } }, ['on']) } }, async (req) => { togetherOnly(); await saveAi(pool, req.me!.id, req.body.on ? 'same' : 'off'); return {} })

  /** 平台的 AI 只能查詢，所以不存它用不到的勾選。 */
  const asked = <T extends KeySettings>(body: T): T => (platform ? { ...body, write: false, create: false } : body)
  type KeyRequest = { Params: DatabaseParams & { id: string } }
  const settings = { name, tables: list(name, 1000), write: { type: 'boolean' }, create: { type: 'boolean' }, confirm: { type: 'boolean' } }
  const days = { type: 'integer', enum: KEY_DAYS }
  /** 選的表格要是本人看得到的，要建表也要本人能建。 */
  const chosen = async (req: DbRequest, body: KeySettings) => {
    const { target, cat, access } = await load(req)
    if (body.create && !await canCreate(target, cat, access)) throw new UserError('你不能建立新表，所以金鑰也不能。', 403)
    if (body.write && !body.create && !body.tables.some((name) => { const { can } = cat.table(name); return can.insert || can.update })) throw new UserError('選的表格你自己只能檢視，所以金鑰也不能新增與修改。', 403)
    const oids = new Map([...await tableNames(target, cat)].map(([oid, name]) => [name, oid]))
    return [...new Set(body.tables)].map((name) => oids.get(cat.table(name).name)!)
  }

  app.get<Params>('/api/databases/:db/my-keys', async (req) => {
    const { target, cat, access } = await load(req)
    const names = await tableNames(target, cat)
    return { keys: await memberKeys.list(req.params.db, req.me!.id, names), changes: (await memberKeys.changes(owner(req), names)).map(({ payload: _, ...c }) => c), canCreate: await canCreate(target, cat, access) }
  })
  app.post<Params & { Body: KeySettings & { days: number } }>('/api/databases/:db/my-keys', { schema: { body: object({ ...settings, days }, ['name', 'tables', 'write', 'create', 'days']) } },
    async (req) => {
      byChoice()
      const oids = await chosen(req, asked(req.body))
      if (!platform) return memberKeys.add(owner(req), req.body, oids, req.body.days)
      await memberKeys.replace(owner(req), asked(req.body), oids, req.body.days)
      return {}
    })
  app.put<KeyRequest & { Body: KeySettings }>('/api/databases/:db/my-keys/:id', { schema: { ...accountParams.schema, body: object(settings, ['name', 'tables', 'write', 'create']) } },
    async (req) => { byChoice(); await memberKeys.change(owner(req), req.params.id, asked(req.body), await chosen(req, asked(req.body))); return {} })
  app.post<KeyRequest & { Body: { days: number } }>('/api/databases/:db/my-keys/:id/token', { schema: { ...accountParams.schema, body: object({ days }, ['days']) } },
    async (req) => { byChoice(); await load(req); return memberKeys.renew(owner(req), req.params.id, req.body.days) })
  app.delete<KeyRequest>('/api/databases/:db/my-keys/:id', accountParams,
    async (req) => { await load(req); await memberKeys.remove(req.params.db, req.me!.id, req.params.id); return {} })

  app.get<Params>('/api/databases/:db/member-keys', async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    const { target, cat } = await load(req)
    return memberKeys.list(req.params.db, null, await tableNames(target, cat))
  })
  app.delete<KeyRequest>('/api/databases/:db/member-keys/:id', accountParams, async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    await memberKeys.remove(req.params.db, null, req.params.id)
    return {}
  })

  // ---- 程式用的金鑰：會改資料的人都能自己開 ----

  const programBody = { name: { type: 'string', minLength: 1, maxLength: 100, pattern: '\\S' }, create: { type: 'boolean' }, remove: { type: 'boolean' }, tables: list(object({ table: name, match: list(name, 5), fields: list(name, 500) }, ['table', 'match', 'fields']), 200) }
  const programFields = ['name', 'create', 'remove', 'tables']
  type ProgramRequest = { Params: DatabaseParams & { id: string } }
  /** 選的要是本人改得到的；認出同一筆的欄位還沒有「不能重複」就順便加上，不必先去設定。 */
  const granted = async (req: DbRequest, body: ProgramSettings) => {
    if (platform) throw new UserError('從平台打開的 tabloom 收不到程式的請求，所以不能開這種金鑰。', 409)
    const { target, cat, access } = await load(req)
    if (body.create && !await canCreate(target, cat, access)) throw new UserError('你不能建立新表，所以程式也不能。', 403)
    for (const t of body.tables) {
      const table = checkGrant(cat, t)
      if (!table) continue
      const at = { params: { ...(req.params as DatabaseParams), table: t.table }, me: req.me, body: {} }
      if (!ownsTable(table)) throw new UserError(`「${t.table}」還沒有設定${t.match.map((m) => `「${m}」`).join('加')}不能重複，程式會分不出是哪一筆。請負責的 ${(await careOf(pool, target, cat, table, owner(req))).who} 在「避免重複或撞期」加上，再開金鑰。`, 409)
      await alter(at, (mine) => { own(at, mine) }, async (tx, now) => { const x = now.table(t.table); if (!ruleOf(x, t.match)) await addMatch(tx, now, x, t.match) }).catch((e: unknown) => {
        throw e instanceof UserError && e.status === 409 && e.message.startsWith('現有的資料') ? new UserError(`「${t.table}」裡已經有重複的${t.match.map((m) => `「${m}」`).join('加')}，程式會分不出是哪一筆。請先整理，或換一欄。`, 409) : e
      })
      fresh.touch((req.params as DatabaseParams).db, true)
    }
    return new Set(cat.tables.map((t) => t.name))
  }
  app.get<Params>('/api/databases/:db/programs', async (req) => {
    const { target, cat, access } = await load(req), manager = await isManager(req)
    const [mine, all] = [await programs.list(req.params.db, req.me!.id, cat), manager ? await programs.list(req.params.db, null, cat) : []]
    return { programs: mine, others: all.filter((p) => !mine.some((m) => m.id === p.id)), made: await programs.tables(target, cat, owner(req)), canCreate: await canCreate(target, cat, access) }
  })
  /** 要提醒的：金鑰快到期或停了，以及自己負責、程式建的表有什麼要補。 */
  app.get<Params>('/api/databases/:db/programs/news', async (req): Promise<ProgramNews> => {
    const { target, cat } = await load(req)
    return { due: await programs.due(owner(req), await isManager(req)), tables: (await programs.tables(target, cat, owner(req))).filter((t) => t.mine && (t.noNote || t.like)) }
  })
  app.post<Params & { Body: ProgramSettings & { days: number } }>('/api/databases/:db/programs', { schema: { body: object({ ...programBody, days }, [...programFields, 'days']) } },
    async (req) => { await granted(req, req.body); return programs.open(owner(req), req.body, req.body.days) })
  app.put<ProgramRequest & { Body: ProgramSettings }>('/api/databases/:db/programs/:id', { schema: { ...accountParams.schema, body: object(programBody, programFields) } },
    async (req) => { await programs.change(owner(req), req.params.id, req.body, await granted(req, req.body)); return {} })
  app.post<ProgramRequest & { Body: { days: number } }>('/api/databases/:db/programs/:id/token', { schema: { ...accountParams.schema, body: object({ days }, ['days']) } },
    async (req) => { await load(req); return programs.renew(owner(req), req.params.id, req.body.days) })
  app.post<ProgramRequest & { Body: { days?: number } }>('/api/databases/:db/programs/:id/resume', { schema: { ...accountParams.schema, body: object({ days }) } },
    async (req) => { await load(req); await programs.resume(owner(req), req.params.id, req.body.days); return {} })
  /** 管理者能停用與刪除每一把，但不能替別人恢復。 */
  const reach = async (req: DbRequest) => { await load(req); return await isManager(req) ? null : req.me!.id }
  app.post<ProgramRequest>('/api/databases/:db/programs/:id/pause', accountParams, async (req) => { await programs.pause(req.params.db, await reach(req), req.params.id); return {} })
  app.delete<ProgramRequest>('/api/databases/:db/programs/:id', accountParams, async (req) => { await programs.remove(req.params.db, await reach(req), req.params.id); return {} })
  app.post<ProgramRequest>('/api/databases/:db/programs/:id/take', accountParams, async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    await programs.take(owner(req), req.params.id)
    return {}
  })
  /** 和很像的那張不是同一件事，不再提醒。 */
  app.post<{ Params: TableParams }>('/api/databases/:db/tables/:table/apart', async (req) => {
    const { cat } = await load(req)
    await programs.apart(req.params.db, own(req, cat).name)
    return {}
  })

  /** 只看得到、也只能處理自己的金鑰送來的。 */
  const proposal = async (req: { params: unknown; me: Me | null }) => {
    const { target, cat, access } = await load(req)
    const { payload, ...change } = await memberKeys.one(owner(req), (req.params as { id: string }).id, await tableNames(target, cat))
    if (change.table === null) throw new UserError('這張表已經刪除，或你看不到它了。', 404)
    return { target, cat, access, change, table: cat.table(change.table), payload }
  }
  app.get<Params & { Querystring: { after?: string } }>('/api/databases/:db/ai-changes', { schema: { querystring: object({ after: { type: 'string', pattern: '^\\d{1,18}$' } }) } }, async (req): Promise<AiNews> => {
    await databases.connect(req.params.db, req.me!.id)
    const { active, waiting, latest, advised } = await memberKeys.pulse(owner(req))
    const after = BigInt(req.query.after ?? latest)
    // 每個畫面都會定時來問，大多是沒有，就不必讀整個結構。
    if (!waiting && BigInt(latest) <= after) return { active, latest, advised, waiting: [], fresh: [] }
    const { target, cat } = await load(req)
    const all = (await memberKeys.changes(owner(req), await tableNames(target, cat))).map(({ payload: _, ...c }) => c).filter((c) => c.table)
    return { active, latest, advised, waiting: all.filter((c) => c.state === 'waiting'), fresh: all.filter((c) => c.state === 'done' && !c.confirmed && BigInt(c.id) > after && BigInt(c.id) <= BigInt(latest)) }
  })
  app.get<KeyRequest>('/api/databases/:db/ai-changes/:id', accountParams, async (req) => {
    const { target, cat, change, table, payload } = await proposal(req)
    if (change.state !== 'waiting' || !payload || !('items' in payload)) throw new UserError('這次的修改已經處理過了。', 409)
    const shown = await preview(target, cat, table, payload.items, change)
    if (!payload.letter) return shown
    const { sources } = await memberKeys.around(owner(req), { change: change.id })
    return { ...shown, missed: unusedLines(payload.letter, sources) }
  })
  // 都用送來時的順序：skip 是本人還沒同意的，留著下次決定；edit 是他當場改的內容。
  app.post<KeyRequest & { Body: { skip?: number[]; edit?: { row: number; values: Record<string, CellValue> }[] } | null }>('/api/databases/:db/ai-changes/:id/accept', { schema: { ...accountParams.schema, body: { ...object({ skip: list({ type: 'integer', minimum: 0 }, 1000), edit: list(object({ row: { type: 'integer', minimum: 0 }, values }, ['row', 'values']), 1000) }), type: ['object', 'null'] } } }, async (req) => {
    const { cat, target, change, table, payload } = await proposal(req)
    rows.checkOpen(table)
    if (!payload || !('items' in payload)) throw new UserError('這次的修改已經處理過了。', 409)
    const skip = new Set(req.body?.skip), edited = new Map(req.body?.edit?.map((e) => [e.row, e.values]))
    const items = payload.items.flatMap((item, i) => (skip.has(i) ? [] : [{ ...item, values: { ...item.values, ...edited.get(i) } }]))
    const left = payload.items.filter((_, i) => skip.has(i))
    if (!items.length) throw new UserError('請至少勾一筆，或選「全部不要」。')
    await memberKeys.move(owner(req), change.id, 'waiting', 'done')
    // 先留下沒同意的再寫入；寫入之後才失敗的話，整批會放回去，再按一次就重複了。
    let rest: string | null = null
    try {
      if (left.length) rest = await memberKeys.leave(owner(req), change.id, left, payload)
      const { rows, skipped, undo, followed, proposed, automated } = await perform(req.params.db, req.me!, change.id, table.name, items, change.key, payload.sources, true)
      return { done: rows.length, skipped, undo, ...(followed && { followed }), ...(proposed && { proposed }), ...(automated && { automated }) }
    } catch (e) {
      if (rest) await memberKeys.forget(rest)
      await memberKeys.putBack(owner(req), change.id, 'waiting', payload)
      throw isPgError(e) && CONFLICTS.includes(e.code) ? await explainViolation(target, cat, table, e, String(req.headers['x-time-zone'] ?? 'UTC')).catch(() => null) ?? e : e
    }
  })
  /** AI 認錯筆時，本人換成對的那一筆；要改的內容不變，改之前的內容換成那一筆現在的。 */
  app.post<KeyRequest & { Body: { row: number; to: string } }>('/api/databases/:db/ai-changes/:id/retarget', { schema: { ...accountParams.schema, body: object({ row: { type: 'integer', minimum: 0 }, to: name }, ['row', 'to']) } }, async (req) => {
    const { cat, target, change, table, payload } = await proposal(req)
    rows.checkOpen(table)
    const { row, to } = req.body, items = payload && 'items' in payload ? payload.items : [], item = items[row]
    if (change.state !== 'waiting' || !item || item.id === undefined) throw new UserError('這次的修改已經處理過了。', 409)
    if (items.some((x, i) => i !== row && x.id === to)) throw new UserError('這次的修改裡已經有那一筆了，請直接改那一筆的內容。', 409)
    const [now] = await rows.getRows(target, cat, table, [to])
    if (!now) throw new UserError(`「${table.name}」裡沒有這一筆，可能已經刪除。`, 404)
    const { doubt: _, ...rest } = item
    await memberKeys.revise(owner(req), change.id, items.with(row, { ...rest, id: to, expect: Object.fromEntries(Object.keys(item.values).map((n) => [n, now.values[n] ?? null])) }), payload!)
    return {}
  })
  app.post<KeyRequest>('/api/databases/:db/ai-changes/:id/refuse', accountParams, async (req) => {
    await load(req)
    await memberKeys.move(owner(req), req.params.id, 'waiting', 'refused')
    return {}
  })
  app.post<KeyRequest>('/api/databases/:db/ai-changes/:id/undo', accountParams, async (req) => {
    const { target, cat, access, change, table, payload } = await proposal(req)
    rows.checkOpen(table)
    if (!payload || !('undo' in payload)) throw new UserError('這次的修改不能一次復原。', 409)
    await memberKeys.move(owner(req), change.id, 'done', 'undone')
    try {
      await checkRemoval(req, target, access, table, payload.undo.remove ?? [])
      // 同一個名稱後來可能換成了圖片欄位。
      await checkRefs({ settings: pool, db: target, cat, history, database: req.params.db, user: req.me!.id }, payload.undo, table.name)
      const log: Entry[] = []
      const { skipped } = await applyChange(target, trash, history, cat, table, payload.undo, owner(req), log, (tx, at, entries) => guard(req, tx, cat, at, entries))
      return { skipped, ...await follow(req, cat, table, log, payload.undo.same) }
    } catch (e) {
      await memberKeys.putBack(owner(req), change.id, 'done', payload)
      throw e
    }
  })

  // ---- 圖片與附件 ----

  /** 只存圖檔並回傳代號；要再存進某一格，別人才看得到，所以能修改任何一張表的人都能傳。 */
  const canUpload = async (req: Parameters<typeof load>[0], what: string) => {
    const { target, cat, access } = await load(req)
    if (!cat.tables.some((t) => t.can.insert || t.can.update || t.can.alter) && !await canCreate(target, cat, access)) throw new UserError(`你只能看，不能上傳${what}。`, 403)
  }
  app.post<Params & { Body: { data: string; thumb?: string } }>('/api/databases/:db/images',
    { bodyLimit: 4 * 1024 * 1024, schema: { body: object({ data: { type: 'string', maxLength: 4 * 1024 * 1024 }, thumb: { type: 'string', maxLength: 400 * 1024 } }, ['data']) } },
    async (req) => {
      await canUpload(req, '圖片')
      return { value: await pictures.save(req.params.db, req.me!.id, req.body.data, req.body.thumb) }
    })

  // 圖片與檔案的代號，畫面上在哪一筆看到的。
  const hash = { type: 'string', pattern: '^[0-9a-f]{64}$' }
  /** 本人現在打得開哪幾個：表上看得到的，加上等他同意的。 */
  const opens = async (req: DbRequest, target: Db, cat: Catalog, wanted: Wanted[]) => {
    const asked = await proposals.showing(target, cat, owner(req), wanted)
    return new Set([...asked, ...await seen(target, cat, history, (req.params as DatabaseParams).db, wanted.filter((w) => !asked.has(w.hash)))])
  }
  /** 一頁有很多張小圖，所以一次問好幾張；用 POST，瀏覽器不會存下來，權限收回後就打不開。 */
  app.post<Params & { Body: { small: boolean; images: Wanted[] } }>('/api/databases/:db/images/read',
    { schema: { body: object({ small: { type: 'boolean' }, images: list(object({ hash, table: name, row: str, past: { type: 'boolean' }, asked: id }, ['hash']), MAX_READ) }, ['small', 'images']) } },
    async (req) => {
      const { target, cat } = await load(req), { small, images } = req.body
      const can = await opens(req, target, cat, images)
      const read = await pictures.read(req.params.db, [...can], small)
      // 看不到的和不存在的，回答一樣。
      return { images: images.map((i) => read.get(i.hash) ?? null) }
    })

  const LONGEST = Math.ceil(MAX_FILE / 3) * 4
  app.post<Params & { Body: { data: string } }>('/api/databases/:db/files',
    { bodyLimit: LONGEST + 1024, schema: { body: object({ data: { type: 'string', maxLength: LONGEST } }, ['data']) } },
    async (req) => {
      await canUpload(req, '檔案')
      return { hash: await files.save(req.params.db, req.me!.id, req.body.data) }
    })

  app.get<{ Params: DatabaseParams & { hash: string }; Querystring: { table?: string; row?: string; past?: string; asked?: string } }>('/api/databases/:db/files/:hash',
    { schema: { params: object({ db: id, hash }, ['db', 'hash']), querystring: object({ table: name, row: str, past: { type: 'string', enum: ['1'] }, asked: id }) } },
    async (req, reply) => {
      const { target, cat } = await load(req), { db, hash } = req.params, { past, ...at } = req.query
      if (!(await opens(req, target, cat, [{ hash, ...at, past: past === '1' }])).size) throw new UserError('找不到這個檔案，可能已經拿掉，或你現在看不到它。', 404)
      const size = await files.size(db, hash)
      // 檔案可能是網頁或帶著程式的 PDF：一律當成不知道是什麼的資料，只能存到電腦，瀏覽器不會在 tabloom 的網址上打開它。
      return reply.type('application/octet-stream').header('content-disposition', 'attachment').header('content-length', size)
        .header('cache-control', 'private, no-store').header('x-content-type-options', 'nosniff').header('content-security-policy', "default-src 'none'; sandbox")
        .send(Readable.from((async function* () {
          for await (const piece of files.read(db, hash, size)) {
            // 對方停住不收時中斷，不要一直占著。
            const stalled = setTimeout(() => reply.raw.destroy(), STALLED)
            try { yield piece } finally { clearTimeout(stalled) }
          }
        })()))
    })

  // ---- 刪除與復原 ----

  const ids = list(name, MAX_CHANGES)
  /** 刪除會動到他看不到的資料時擋下來。 */
  const checkRemoval = async (req: DbRequest, target: pg.Pool, access: Access | null, table: Table, remove: string[]) => {
    // 能完整復原的表格，連過來的資料他都看得到。
    if (!access || !remove.length || !table.primaryKey || !table.can.delete || table.restorable) return
    const { db } = req.params as DatabaseParams
    const { pool: manager, schema, user } = await databases.manager(db)
    const all = await Catalog.load(manager, schema, metaOf(pool, db, user))
    if (await touchesUnseen(manager, target, all, all.table(table.name), remove)) {
      throw new UserError(`還有你看不到的資料連到${remove.length > 1 ? '其中幾筆' : '這一筆'}，刪除會動到它們，所以不能刪除。請管理者處理。`, 409)
    }
  }
  app.post<{ Params: TableParams; Body: Change }>('/api/databases/:db/tables/:table/changes',
    { bodyLimit: 40 * 1024 * 1024, schema: { body: object({ update: list(object({ id: name, values, expect: values }, ['id', 'values']), MAX_CHANGES), remove: ids, restore: list(id, MAX_CHANGES), whole: { type: 'boolean' }, revive: { type: 'boolean' }, back: { type: 'boolean' }, spoken: { type: 'boolean' }, same: name, number: list(numbering, 200),
      others: list(object({ table: name, update: list(object({ id: name, values, expect: values }, ['id', 'values']), MAX_CHANGES) }, ['table', 'update']), 200),
      also: list(object({ table: name, remove: ids, restore: list(id, MAX_CHANGES) }, ['table']), 200) }) } },
    async (req) => {
      const { target, cat, access } = await load(req)
      const table = cat.table(req.params.table)
      await checkRemoval(req, target, access, table, req.body.remove ?? [])
      if (req.body.revive) await schemaOps.reviveOptions(cat, table, req.body.update?.map((u) => u.values) ?? [])
      const log: Entry[] = [], others: Touched = []
      cat.held = []
      const whole = req.body.whole && req.body.restore?.length && !req.body.also?.length ? await trash.along(target, cat, table, req.body.restore, await rescuer(req), req.me!.email) : null
      const done = await applyChange(target, trash, history, cat, table, { ...req.body, along: whole?.found }, req.body.restore?.length || req.body.also?.some((a) => a.restore?.length) ? await rescuer(req) : owner(req), log, async (tx, at, entries) => { await guard(req, tx, cat, at, entries); await tryHeld((req.params as DatabaseParams).db, cat.held) }, others, req.body.spoken ? SPOKEN_VIA : null)
      if (req.body.back && table.fields.some((f) => f.ai)) await projections.back(cat, table, done.rows)
      if (whole?.unseen) (done.left ??= []).push({ why: `還有 ${whole.unseen} 筆在你現在看不到的表格，或那張表已經刪除。` })
      return { ...done, ...await followAll(req, cat, [{ table, log, same: req.body.same }, ...others]), ...await automate(req, cat, changed([{ table, log }, ...others])), ...await propose(req, target, cat) }
    })

  app.post<{ Params: TableParams; Body: PasteRequest & { timeZone: string } }>('/api/databases/:db/tables/:table/paste',
    { bodyLimit: 10 * 1024 * 1024, schema: { body: object({
      fields: list(name, 200), ids, rows: cells(1000), expect: list(values, 1000), addNames: { type: 'boolean' }, timeZone: name,
    }, ['fields', 'ids', 'rows', 'timeZone']) } },
    (req) => writeLogged(req, async (tx, cat, table, log) => {
      await useTimeZone(tx, req.body.timeZone)
      cat.held = []
      return paste(tx, cat, table, req.body, log)
    }))

  const offset = { type: 'integer', minimum: 0 }

  // ---- 寬表：同一張長表橫著排，直接改 ----

  const wideKey = { type: ['string', 'null'] }
  app.post<{ Params: TableParams; Body: WideQuery & { clock?: Clock } }>('/api/databases/:db/tables/:table/wide',
    { schema: { body: object({ match, filters, within: filters, search: str, wide, sheet: wideKey, at: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, limit: { type: 'integer', minimum: 1, maximum: 500 }, offset, clock }, ['match', 'filters', 'search', 'wide', 'limit', 'offset']) } },
    async (req) => {
      const { target, cat } = await load(req)
      return readWide(target, cat, cat.table(req.params.table), req.body, viewer(req, req.body.clock))
    })

  app.post<{ Params: TableParams; Body: WideAsk & { clock: Clock } }>('/api/databases/:db/tables/:table/wide/changes',
    { bodyLimit: 10 * 1024 * 1024, schema: { body: object({ wide, clock, sheet: wideKey, fixed: list(object({ field: name, value: str }, ['field', 'value']), 20), edits: list(object({ row: { type: 'array', items: wideKey, minItems: 1, maxItems: 5 }, column: wideKey, field: name, value: { type: ['string', 'number', 'boolean', 'null'] }, text: str, more: { type: 'boolean' },
      seen: { type: ['object', 'null'], additionalProperties: false, required: ['id', 'value'], properties: { id: name, value: { type: ['string', 'number', 'boolean', 'null'] } } } }, ['row', 'column', 'field', 'seen']), MAX_CHANGES) }, ['wide', 'edits', 'clock']) } },
    async (req) => {
      const { target, cat, access } = await load(req)
      const table = cat.table(req.params.table), change: Change = {}, log: Entry[] = []
      const who = viewer(req, req.body.clock)
      let note!: WideNote
      cat.held = []
      const done = await applyChange(target, trash, history, cat, table, change, owner(req), log, async (tx, at, entries) => { await guard(req, tx, cat, at, entries); await tryHeld((req.params as DatabaseParams).db, cat.held) }, [], null, async (tx) => {
        await useTimeZone(tx, req.body.clock.timeZone)
        note = await planWide(tx, cat, table, req.body, change, who, (ids) => checkRemoval(req, target, access, table, ids).then(() => true, () => false))
      })
      return { ...done, ...note, ...await followAll(req, cat, [{ table, log }]), ...await automate(req, cat, [{ table: table.name, log }]), ...await propose(req, target, cat) }
    })

  app.post<{ Params: TableParams; Body: MergeRequest }>('/api/databases/:db/tables/:table/merge',
    { schema: { body: object({ keep: name, remove: list(name, 20), values, seen: { type: 'object', additionalProperties: values, maxProperties: 21 } }, ['keep', 'remove', 'values']) } },
    async (req) => {
      const { target, cat } = await load(req)
      const table = cat.table(req.params.table)
      const log: Entry[] = [], others: Touched = []
      const done = await applyChange(target, trash, history, cat, table, await mergeChange(target, cat, table, req.body), owner(req), log, (tx, at, entries) => guard(req, tx, cat, at, entries), others)
      return { ...done, ...await followAll(req, cat, [{ table, log }, ...others]), ...await automate(req, cat, changed([{ table, log }, ...others])) }
    })

  /** 合併之前先看有幾筆連到其中任何一筆；同一筆用兩個欄位連過來只算一次。 */
  app.post<{ Params: TableParams; Body: { ids: string[] } }>('/api/databases/:db/tables/:table/links', { schema: { body: object({ ids: list(name, 21) }, ['ids']) } }, async (req) => {
    const { target, cat } = await load(req)
    return rows.linkCounts(target, cat, cat.table(req.params.table), req.body.ids)
  })

  /** 刪除之前先看有哪些資料連著，才決定要不要一起刪。 */
  app.post<{ Params: TableParams; Body: { ids: string[] } }>('/api/databases/:db/tables/:table/attached/read', { schema: { body: object({ ids }, ['ids']) } }, async (req): Promise<Attached[]> => {
    const { target, cat } = await load(req)
    return rows.attachedTo(target, cat, cat.table(req.params.table), req.body.ids, MAX_CHANGES)
  })

  // ---- 建表前看有沒有類似的 ----

  /** 看得到的表由畫面自己比；這裡只補上沒有權限的。find 是搜尋時打的一個詞。 */
  app.post<Params & { Body: { name: string; fields: string[]; find?: boolean } }>('/api/databases/:db/similar',
    { schema: { body: object({ name: { type: 'string', maxLength: 200 }, fields: list({ type: 'string', maxLength: 200 }, 200), find: { type: 'boolean' } }, ['name', 'fields']) } },
    async (req) => {
      const { cat } = await load(req), { db } = req.params, manager = await databases.manager(db)
      if (manager.user === req.me!.id) return { unseen: [] }
      return { unseen: await unseenTables(pool, db, await Catalog.load(manager.pool, manager.schema, metaOf(pool, db, manager.user)), cat, req.body) }
    })

  // ---- 貼上前的比對，不修改資料 ----

  app.post<Params & { Body: { rows: string[][]; headed?: boolean } }>('/api/databases/:db/match',
    { bodyLimit: 10 * 1024 * 1024, schema: { body: object({ rows: cells(1000), headed: { type: 'boolean' } }, ['rows']) } },
    async (req) => {
      const { target, cat } = await load(req)
      return matchTables(target, cat, req.body.rows, req.body.headed)
    })

  app.post<{ Params: TableParams; Body: CompareRequest & { timeZone: string } }>('/api/databases/:db/tables/:table/compare',
    { bodyLimit: 10 * 1024 * 1024, schema: { body: object({ fields: list(name, 200), rows: cells(1000), key: list(name, 10), timeZone: name }, ['fields', 'rows', 'timeZone']) } },
    (req) => write(req, async (tx, cat) => {
      await useTimeZone(tx, req.body.timeZone)
      return compareRows(tx, cat, cat.table(req.params.table), req.body)
    }))

  app.get<{ Params: TableParams }>('/api/databases/:db/tables/:table/history', async (req): Promise<TableHistory> => {
    const { target, cat } = await load(req)
    const table = cat.table(req.params.table)
    const { imports, edits: apart } = await history.imports(target, cat, table, req.params.db)
    const [edits, added] = await Promise.all([history.recent(target, cat, table, req.params.db, undefined, apart), history.added(target, cat, table, req.params.db)])
    return { edits, added, imports }
  })

  /** 整張表在某一刻的樣子，只能看。 */
  app.post<{ Params: TableParams; Body: PastQuery }>('/api/databases/:db/tables/:table/past',
    { schema: { body: object({ at: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}T[\\d:.]+Z$' }, show: { type: 'string', enum: ['changed', 'added', 'removed', 'all'] }, search: str, offset: { type: 'integer', minimum: 0 } }, ['at', 'show']) } },
    async (req): Promise<PastTable> => {
      const { target, cat } = await load(req)
      return tableAt({ db: target, cat, history, owner: await rescuer(req) }, req.params.table, req.body)
    })

  /** 把一次匯入整批改回。之後又有人改過、有別的資料連到的留著，不弄丟別人做的事。 */
  app.post<{ Params: TableParams; Body: { id: string } }>('/api/databases/:db/tables/:table/history/revert', { schema: { body: object({ id }, ['id']) } }, async (req): Promise<ImportReverted> => {
    const { target, cat, access } = await load(req)
    const table = cat.table(req.params.table)
    const { added, changed, edits } = await history.undoImport(target, cat, table, req.params.db, req.body.id)
    const linked = await rows.linkedFrom(target, cat, table, added)
    const remove = table.can.delete && table.restorable ? added.filter((x) => !linked.has(x)) : []
    const update = new Map<string, NonNullable<Change['update']>[number] & { expect: Record<string, CellValue> }>()
    const left: typeof edits = []
    for (const e of edits) {
      if (!e.latest || !table.can.update || cat.field(table, e.field).readonly) { left.push(e); continue }
      const u = update.get(e.row) ?? { id: e.row, values: {}, expect: {} }
      u.values[e.field] = e.before
      u.expect[e.field] = e.after
      update.set(e.row, u)
    }
    if (!remove.length && !update.size) {
      throw new UserError(added.length && !(table.can.delete && table.restorable) ? '你不能刪除這張表的資料，所以不能整批改回。請管理者處理。' : '這次匯入的資料後來都有人改過，或有別的資料連到，所以沒有動。', 409)
    }
    await checkRemoval(req, target, access, table, remove)
    // 當時是文字、後來換成圖片欄位的，不能放回來。
    await checkRefs({ settings: pool, db: target, cat, history, database: req.params.db, user: req.me!.id }, { update: [...update.values()] }, table.name)
    await schemaOps.reviveOptions(cat, table, [...update.values()].map((u) => u.values))
    const log: Entry[] = []
    const done = await applyChange(target, trash, history, cat, table, { update: [...update.values()], remove }, owner(req), log, (tx, at, entries) => guard(req, tx, cat, at, entries))
    return { removed: remove.length, reverted: update.size, changed: changed.size, linked: linked.size, cells: left.length, first: left[0] ? { name: left[0].name, field: left[0].field } : null, undo: remove.length > MAX_CHANGES ? null : done.undo, ...await follow(req, cat, table, log) }
  })

  app.get<{ Params: TableParams }>('/api/databases/:db/tables/:table/trash', async (req) => {
    const { target, cat } = await load(req)
    return trash.list(target, cat, cat.table(req.params.table), await rescuer(req), req.me!.email)
  })

  // ---- CSV ----

  // 沒有標明時區的時間，用使用者瀏覽器的時區解讀與輸出。
  const useTimeZone = async (tx: pg.PoolClient, timeZone: string) => {
    checkZone(timeZone)
    await tx.query(`select set_config('timezone', $1, true)`, [timeZone])
  }

  /** 逐批送出 CSV；make 是用這個交易讀出內容的方法。 */
  const sendCsv = async (reply: FastifyReply, target: pg.Pool, timeZone: string, make: (tx: pg.PoolClient) => AsyncGenerator<string, number>, /** 全部送完之後，一共幾筆。 */ done: (count: number) => Promise<unknown>) => {
    async function* csv() {
      const tx = await target.connect()
      let finished = false
      try {
        await begin(tx, 'read only')
        await useTimeZone(tx, timeZone)
        // 裡面會提早提交，網路慢的人下載時才不會擋住別人調整表格。
        const count = yield* make(tx)
        finished = true
        await done(count)
      } finally {
        // 中途失敗或使用者取消時，直接關閉這條連線。
        tx.release(!finished)
      }
    }
    // 先取得第一段，查詢有錯時才能回傳正常的錯誤訊息。
    const stream = csv()
    const first = await stream.next()
    return reply.type('text/csv; charset=utf-8').send(Readable.from((async function* () {
      try {
        for (let part = first; !part.done; part = await stream.next()) {
          // 對方停住不收時中斷，不要一直占著連線。
          const stalled = setTimeout(() => reply.raw.destroy(), STALLED)
          try { yield part.value } finally { clearTimeout(stalled) }
        }
      } finally {
        await stream.return(undefined)
      }
    })()))
  }

  app.post<{ Params: TableParams; Body: Omit<rows.RowQuery, 'limit' | 'offset'> & { fields: string[]; timeZone: string; today?: string } }>(
    '/api/databases/:db/tables/:table/export',
    { schema: { body: object({ match, filters, within: filters, sorts, group: name, subgroup: name, search: str, fields: list(name, 2000), ...clock.properties },
      ['match', 'filters', 'sorts', 'search', 'fields', 'timeZone']) } },
    async (req, reply) => {
      const { target, cat } = await load(req)
      const table = cat.table(req.params.table)
      return sendCsv(reply, target, req.body.timeZone, (tx) => rows.exportCsv(tx, cat, table, req.body, viewer(req, req.body.today ? { today: req.body.today, timeZone: req.body.timeZone } : undefined)),
        (count) => registrar.exported(req.params.db, req.me!.id, table.name, count))
    })

  /** 檢查時真的執行一次再還原，連資料庫的限制條件都會驗到。 */
  class DryRun extends Error {}
  type ImportBody = { check: boolean; acceptLoss?: number; timeZone: string }
  const dryRun = async <R extends ImportResult | BooksDone = ImportResult>(req: { body: ImportBody }, run: (done: (r: R) => R) => Promise<R>): Promise<R> => {
    let result: R | undefined
    try {
      return await run((r) => {
        result = r
        if (req.body.check || 'moved' in r && r.moved) throw new DryRun()
        if (r.blanked > (req.body.acceptLoss ?? 0)) throw new UserError(`有 ${r.blanked} 格的內容不符合欄位類型，請重新檢查。`, 409)
        return r
      })
    } catch (e) {
      if (!(e instanceof DryRun)) throw e
      return { ...result!, undo: null }
    }
  }
  const importBody = {
    fields: list(name, 200), rows: cells(50_000),
    file: { type: 'string', maxLength: 200 }, check: { type: 'boolean' }, acceptLoss: { type: 'integer', minimum: 0 }, timeZone: name,
  }
  const bodyLimit = 40 * 1024 * 1024

  app.post<{ Params: TableParams; Body: ImportRequest & ImportBody }>('/api/databases/:db/tables/:table/import',
    { bodyLimit, schema: { body: object({ ...importBody, match: name, addNames: { type: 'boolean' }, seen: { type: 'object', additionalProperties: { type: 'string', maxLength: 20 }, maxProperties: MAX_CHANGES }, skip: { type: 'array', maxItems: 1000, items: { type: 'integer', minimum: 0 } } }, ['fields', 'rows', 'check', 'timeZone']) } },
    (req) => {
      const added: string[] = []
      let linked: AddedNames[] = []
      return dryRun(req, (done) => writeLogged(req, async (tx, cat, table, log, check) => {
        await useTimeZone(tx, req.body.timeZone)
        cat.held = []
        const result = await importRows(tx, cat, table, req.body, log, added)
        linked = result.linked ?? []
        await check()
        if (req.body.check) await tryHeld((req.params as DatabaseParams).db, cat.held)
        return done(result)
      }, null, async function* (tx, cat, table, edits) {
        const file = req.body.file ?? ''
        yield await history.saveImport(tx, cat, table, { file, added, edits }, owner(req))
        for (const l of linked) yield await history.saveImport(tx, cat, cat.table(l.table), { file, added: l.ids, edits: [] }, owner(req))
      }, () => [{ table: req.params.table, ids: added }, ...linked.map((l) => ({ table: l.table, ids: l.ids }))]))
    })

  app.post<Params & { Body: NewTableImport & ImportBody & { /** 數字欄位的單位，寫在數字後面。 */ units?: Record<string, string> } }>('/api/databases/:db/import',
    { bodyLimit, schema: { body: object({ ...importBody, name, kinds: list(kind, 200), hiddenFrom: list(name), draft: { type: 'boolean' }, units: { type: 'object', additionalProperties: { type: 'string', maxLength: 20 }, maxProperties: 200 } }, ['name', 'kinds', 'fields', 'rows', 'check', 'timeZone']) } },
    (req) => dryRun(req, (done) => create(req, () => {}, async (tx, cat) => {
      await useTimeZone(tx, req.body.timeZone)
      const added: string[] = []
      const result = done(await importTable(tx, cat, req.body, () => Catalog.load(tx, cat.schema, cat.meta), added))
      const table = (await Catalog.load(tx, cat.schema, cat.meta)).table(result.table)
      for (const f of table.fields) if (f.kind === 'number' && req.body.units?.[f.name]) await cat.meta.saveLook(table.name, f.name, { unit: req.body.units[f.name]! })
      await keepPercent(cat, table, req.body.fields, req.body.rows)
      await history.saveImport(tx, cat, table, { file: req.body.file ?? '', added, edits: [] }, owner(req), cat.meta.db)
      return { result, name: result.table }
    })))

  // ---- 一次搬好幾份 Excel ----

  const booksSpec = {
    tables: list(object({ name, file: { type: 'string', maxLength: 200 }, fields: list(name, 200), kinds: list(kind, 200), rows: cells(50_000), order: list(name, 400), long: object({ fields: list(name, 200), year: { type: 'integer', minimum: 1900, maximum: 2200 } }, ['fields']) }, ['name', 'file', 'fields', 'kinds', 'rows', 'order']), 60),
    links: list(object({ table: name, name, to: name, by: name, keys: list({ type: 'string' }, 50_000) }, ['table', 'name', 'to', 'by', 'keys']), 200),
    computed: list({ ...object({ table: name, name, lookup: object({ link: name, field: name }, ['link', 'field']), formula, rollup }, ['table', 'name']), oneOf: ['lookup', 'formula', 'rollup'].map((r) => ({ required: [r] })) }, 1000),
    views: list(object({ table: name, name, kind: { type: 'string', enum: ['grid', 'chart'] }, config: viewConfig }, ['table', 'name', 'kind', 'config']), 60),
  }
  app.post<Params & { Body: BooksRequest & ImportBody & { hiddenFrom?: string[]; draft?: boolean } }>('/api/databases/:db/books',
    { bodyLimit, schema: { body: object({ ...booksSpec, check: { type: 'boolean' }, acceptLoss: { type: 'integer', minimum: 0 }, timeZone: name, hiddenFrom: list(name), draft: { type: 'boolean' } }, ['tables', 'links', 'computed', 'views', 'check', 'timeZone']) } },
    (req) => {
      for (const c of req.body.computed) if ('formula' in c) zoned(c.formula)
      return dryRun<BooksDone>(req, (done) => create(req, () => {}, async (tx, cat) => {
        await useTimeZone(tx, req.body.timeZone)
        const { result, details } = await buildBooks(tx, cat, req.body, history, owner(req))
        return { result: done(result), name: [...result.tables.map((t) => t.name), ...details] }
      }))
    })

  app.post<Params & { Body: { tables: { name: string; rows: number }[] } }>('/api/databases/:db/books/undo',
    { schema: { body: object({ tables: { ...list(object({ name, rows: { type: 'integer', minimum: 0 } }, ['name', 'rows']), 60), minItems: 1 } }, ['tables']) } }, (req) => {
      let mine: Catalog | undefined
      return alter(req, (c) => { mine = c; for (const t of req.body.tables) if (!c.table(t.name).can.alter) throw new UserError('只有建立這張表的人與管理者可以調整它。', 403) }, async (tx, cat) => {
        const unseen = req.body.tables.some((t) => cat.incomingLinks(t.name).some((l) => !mine!.tables.some((m) => m.name === l.table.name)))
        if (unseen) throw new UserError(UNSEEN_LINK, 409)
        const manager = await isManager(req)
        await undoBooks(tx, cat, cat.meta.db, req.body.tables, (by) => manager || by === req.me!.id)
        return {}
      })
    })

  // ---- 把表搬到另一個資料庫，例如填在示範的搬到正式 ----

  /** 網址裡的是要搬去的那一個，所以在那裡能不能建立、由誰負責，都和自己建立表格一樣。 */
  app.post<Params & { Body: RelocateRequest }>('/api/databases/:db/moves',
    { bodyLimit: 5 * 1024 * 1024, schema: { body: object({
      from: name, tables: { ...list(object({ name, only: { ...list(name, MAX_CHANGES), minItems: 1 }, fresh: { type: 'boolean', enum: [true] } }, ['name']), 60), minItems: 1 },
      samples: { type: 'boolean' }, sign: { type: 'string', minLength: 1, maxLength: SIGN_LENGTH }, timeZone: name, check: { type: 'boolean' }, seal: name,
    }, ['from', 'tables', 'timeZone', 'check']) } },
    async (req): Promise<RelocateDone> => {
      const { from, check, seal, sign, timeZone } = req.body, to = req.params.db, me = req.me!
      checkZone(timeZone)
      if (from === to) throw new UserError('請選另一個資料庫。')
      if ((await databases.connect(to, me.id)).frozen) throw new UserError(FROZEN, 409)
      const source = await load({ params: { db: from }, me }), manager = await databases.manager(from)
      const { rows: [boss] } = await pool.query<{ email: string }>('select email from tabloom.users where id = $1', [manager.user])
      const all = await Catalog.load(manager.pool, manager.schema, metaOf(pool, from, manager.user))
      const givens = await readGivens(source.target, source.cat, all, boss!.email, req.body, async (tx, table, ids) => history.edited(from, await tableOid(tx, source.cat, table), ids))
      const there = await load(req), narrowed = await narrowedIn(there.target, there.cat)
      let sees!: Catalog, done: RelocateDone | undefined
      // 建好的新表先是草稿，看過再給大家用。
      const ask = { params: req.params, me, body: { ...req.body, draft: true } }
      try {
        await create(ask, (mine) => { sees = mine }, async (tx, cat) => {
          const { result, made } = await relocate(tx, cat, sees, givens, req.body, { cat: source.cat, database: from, narrowed }, history, owner(req))
          done = result
          if (check) throw new DryRun()
          if (seal !== undefined && seal !== result.seal) throw new UserError('核對之後，內容又有人改了，所以還沒有搬。請再核對一次。', 409)
          return { result, name: made }
        })
      } catch (e) {
        if (!(e instanceof DryRun)) throw e
        return { ...done!, tables: done!.tables.map(({ batch: _, ...t }) => t) }
      }
      // 已經搬好了，後面這些沒做成也不算失敗。
      const after = async () => {
        for (const g of givens) await registrar.exported(from, me.id, g.table.name, g.rows.length)
        if (sign?.trim()) done!.signed = await leaveSign(source.target, source.cat, req.body.tables.filter((t) => !t.only).map((t) => t.name), sign.trim(), timeZone)
        for (const t of done!.signed) fresh.signed(from, t)
      }
      await after().catch((e: unknown) => req.log.error(e, '搬好了，但原本的表沒有貼上告示'))
      return done!
    })

  app.get<{ Params: RowParams }>('/api/databases/:db/tables/:table/rows/:id/history', async (req) => {
    const { target, cat } = await load(req)
    return history.list(target, cat, cat.table(req.params.table), req.params.id, req.params.db)
  })

  app.get<{ Params: RowParams }>('/api/databases/:db/tables/:table/rows/:id/backlinks', async (req) => {
    const { target, cat } = await load(req)
    return rows.backlinks(target, cat, cat.table(req.params.table), req.params.id)
  })

  // ---- 互相關聯的表當成一組來改 ----

  app.get<{ Params: TableParams; Querystring: { search?: string; limit?: number } }>('/api/databases/:db/tables/:table/family',
    { schema: { querystring: object({ search: str, limit: { type: 'integer', minimum: 1, maximum: 200 } }) } }, async (req) => {
      const { target, cat } = await load(req)
      return familyList(target, cat, cat.table(req.params.table), req.query.search ?? '', req.query.limit ?? 50)
    })
  app.get<{ Params: RowParams }>('/api/databases/:db/tables/:table/rows/:id/family', async (req) => {
    const { target, cat } = await load(req), result = await familyRows(target, cat, cat.table(req.params.table), req.params.id, viewer(req))
    for (const p of result.parts) if (p.rows.length) idle.opened(req.params.db, p.table, req.me!.id)
    return result
  })

  app.get<{ Params: TableParams; Querystring: { search?: string } }>('/api/databases/:db/tables/:table/choices',
    { schema: { querystring: object({ search: str }) } },
    async (req) => {
      const { target, cat } = await load(req)
      return rows.linkChoices(target, cat, cat.table(req.params.table), req.query.search ?? '')
    })

  // ---- 用一句話問資料，只會讀取 ----

  app.post<Params & { Body: { text: string; near?: boolean } }>('/api/databases/:db/find', { schema: { body: object({ text: { type: 'string', maxLength: 200 }, near: { type: 'boolean' } }, ['text']) } },
    async (req, reply) => {
      const { target, cat } = await load(req)
      // 還在打字時，前一次的搜尋已經沒有人要看了。
      const result = await findEverywhere(target, cat, req.body.text, !!req.body.near, () => reply.raw.destroyed)
      // 答案常常直接寫在找到的那幾筆，不必再打開。
      for (const t of result.tables) idle.opened(req.params.db, t.table, req.me!.id)
      return result
    })

  app.post<{ Params: TableParams; Body: Pick<rows.RowQuery, 'match' | 'filters' | 'search'> & { clock?: Clock } }>('/api/databases/:db/tables/:table/narrow',
    { schema: { body: object({ match, filters, search: str, clock }, ['match', 'filters', 'search']) } },
    async (req) => {
      const { target, cat } = await load(req)
      return narrow(target, cat, cat.table(req.params.table), req.body, viewer(req, req.body.clock))
    })

  app.post<Params & { Body: AskRequest }>('/api/databases/:db/ask',
    { schema: { body: object({ question: { type: 'string', maxLength: 500 }, table: name, plan: askPlan, limit: { type: 'integer', minimum: 1, maximum: 500 }, clock }, ['question']) } },
    async (req) => {
      const { target, cat } = await load(req)
      const answer = await ask(target, cat, req.body, viewer(req, req.body.clock), ai)
      if (answer.table !== null) idle.opened(req.params.db, answer.table, req.me!.id)
      return answer
    })

  // 說的話轉成文字；要改什麼由畫面照字面判斷，再用本人的權限存。
  const listen = voice && voiceReader(voice)
  app.post<Params & { Body: { data: string; hint?: string } }>('/api/databases/:db/voice',
    { bodyLimit: Math.ceil(VOICE_BYTES * 4 / 3) + 4096, schema: { body: object({ data: { type: 'string' }, hint: { type: 'string', maxLength: 500 } }, ['data']) } },
    async (req) => {
      if (!listen) throw new UserError('這裡沒有設定語音辨識，請用打字的。', 404)
      await load(req)
      return { text: await listen(req.me!.id, req.body.data, req.body.hint ?? '') }
    })

  // 常問的問題，只有本人看得到。
  app.get<Params>('/api/databases/:db/questions', async (req) => {
    const { target, cat } = await load(req)
    return prefs.questions(target, cat, owner(req))
  })
  app.put<Params & { Body: SavedQuestion & { on: boolean } }>('/api/databases/:db/questions', { schema: { body: object({ table: name, text: { type: 'string', minLength: 1, maxLength: 500 }, on: { type: 'boolean' } }, ['table', 'text', 'on']) } }, async (req) => {
    const { target, cat } = await load(req)
    await prefs.keepQuestion(await tableOid(target, cat, cat.table(req.body.table)), owner(req), req.body.text, req.body.on)
    return {}
  })

  app.post<Params & { Body: Clock }>('/api/databases/:db/reminders', { schema: { body: clock } }, async (req) => {
    const { target, cat } = await load(req)
    return rows.countReminders(target, cat, viewer(req, req.body))
  })

  // ---- 釘選與最近看過的，只有本人看得到 ----

  const pin = object({ table: name, row: { type: 'string', maxLength: 300 } }, ['table', 'row'])

  app.get<Params>('/api/databases/:db/pins', async (req) => {
    const { target, cat } = await load(req)
    return pins.list(target, cat, owner(req))
  })

  app.put<Params & { Body: Pin & { on: boolean } }>('/api/databases/:db/pins', { schema: { body: object({ ...pin.properties, on: { type: 'boolean' } }, ['table', 'row', 'on']) } },
    async (req) => {
      const { target, cat } = await load(req)
      await pins.set(target, cat, owner(req), req.body, req.body.on)
      return {}
    })

  /** 打開一筆時記下來。 */
  app.post<Params & { Body: Pin }>('/api/databases/:db/recent', { schema: { body: pin } }, async (req) => {
    const { target, cat } = await load(req)
    const oid = await tableOid(target, cat, cat.table(req.body.table))
    await prefs.sawRow(oid, owner(req), req.body.row)
    sprouts.looked(req.me!.id, req.params.db, oid)
    return {}
  })

  /** 釘選的與最近看過的，用本人的權限讀出內容；左側只要釘選的。 */
  app.get<Params & { Querystring: { only?: 'pins' } }>('/api/databases/:db/shelf', { schema: { querystring: object({ only: { const: 'pins' } }) } },
    async (req) => {
      const { target, cat } = await load(req)
      const [pinned, recent] = await Promise.all([pins.list(target, cat, owner(req)), req.query.only ? [] : prefs.recent(target, cat, owner(req))])
      return { pins: await readPins(target, cat, pinned), recent: await readPins(target, cat, recent) }
    })

  app.put<{ Params: TableParams; Body: { view: string | null } }>('/api/databases/:db/tables/:table/last', { schema: { body: object({ view: { anyOf: [id, { type: 'null' }] } }, ['view']) } }, async (req) => {
    const { target, cat } = await load(req)
    const oid = await tableOid(target, cat, cat.table(req.params.table))
    await prefs.sawView(oid, owner(req), req.body.view)
    sprouts.looked(req.me!.id, req.params.db, oid)
    return {}
  })

  /** 自己維護的表大概有多少人在看；只有級距與部門，不說是誰。 */
  app.get<Params>('/api/databases/:db/readers', async (req) => { const { target, cat } = await load(req); return prefs.readers(target, cat, owner(req)) })

  // ---- 訂閱：別人改了就通知，只有本人看得到 ----

  app.get<Params>('/api/databases/:db/watches', async (req) => {
    const { target, cat } = await load(req)
    return watches.list(target, cat, owner(req))
  })

  app.put<Params & { Body: { table: string; row: string | null; mail?: WatchMail; timeZone: string } }>('/api/databases/:db/watches',
    { schema: { body: object({ table: name, row: { type: ['string', 'null'], maxLength: 300 }, mail: { type: 'string', enum: ['no', 'soon', 'day'] }, timeZone: name }, ['table', 'row', 'timeZone']) } },
    async (req) => {
      const { table, row, mail, timeZone } = req.body
      const { target, cat } = await load(req)
      await watches.set(target, cat, owner(req), { table, row, mail, zone: knownZone(timeZone) })
      return {}
    })

  app.delete<{ Params: DatabaseParams & { id: string } }>('/api/databases/:db/watches/:id', { schema: { params: viewParams } }, async (req) => {
    await databases.connect(req.params.db, req.me!.id)
    await watches.remove(owner(req), req.params.id)
    return {}
  })

  app.get<Params>('/api/databases/:db/watched', async (req) => {
    await databases.connect(req.params.db, req.me!.id)
    const pending = await watches.pending(owner(req))
    return pending.length ? watches.news(await openAs(req.params.db, req.me!.id), owner(req), pending) : []
  })

  app.post<Params & { Body: { items: { id: string; at: string }[] } }>('/api/databases/:db/watched/seen', { schema: { body: object({ items: list(object({ id, at: { type: 'string', maxLength: 40 } }, ['id', 'at']), 200) }, ['items']) } },
    async (req) => { await databases.connect(req.params.db, req.me!.id); await watches.seen(owner(req), req.body.items); return {} })

  // ---- 維護的人要處理的 ----

  app.post<{ Params: TableParams }>('/api/databases/:db/tables/:table/suspects', async (req) => {
    const { target, cat } = await load(req)
    return suspects.find(target, cat, cat.table(req.params.table), req.params.db)
  })

  app.post<{ Params: TableParams; Body: { keys: string[]; undo?: boolean } }>('/api/databases/:db/tables/:table/settle',
    { schema: { body: object({ keys: list({ type: 'string', pattern: '^[\\w-]{43}$' }, 500), undo: { type: 'boolean' } }, ['keys']) } },
    async (req) => {
      const { target, cat } = await load(req)
      const table = cat.table(req.params.table)
      if (!table.can.update) throw new UserError('只有可以修改資料的人能決定哪些是對的。', 403)
      await suspects.settle(target, cat, table, owner(req), req.body.keys, !!req.body.undo)
      return {}
    })

  /** 我的 AI 對可能有錯的資料提的建議，只有自己看得到。 */
  app.get<Params>('/api/databases/:db/suggestions', async (req): Promise<Record<string, Suggestion[]>> => {
    const { target, cat } = await load(req)
    return advice.all(owner(req), target, cat)
  })

  /** 上次看過之後，別人改了什麼。 */
  app.get<Params>('/api/databases/:db/news', async (req): Promise<News> => {
    const { target, cat } = await load(req)
    return history.news(target, cat, owner(req))
  })

  app.post<Params & { Body: { at: string } }>('/api/databases/:db/news/seen', { schema: { body: object({ at: { type: 'string', maxLength: 40 } }, ['at']) } },
    async (req) => { await load(req); await history.seen(owner(req), req.body.at); return {} })

  /** 每週整理：一整個星期（星期一到星期日）裡每張表的變化。ago 是往前幾週；unseen 是只有還沒看過才整理。 */
  app.post<Params & { Body: { clock: Clock; ago: number; unseen?: boolean } }>('/api/databases/:db/weekly', { schema: { body: object({ clock, ago: { type: 'integer', minimum: 0, maximum: 51 }, unseen: { type: 'boolean' } }, ['clock', 'ago']) } },
    async (req): Promise<Week> => {
      checkClock(req.body.clock)
      const { target, cat } = await load(req)
      const { from, to, at } = await weekRange(pool, req.body.clock, req.body.ago)
      const seen = (await prefs.sawWeek(owner(req)) ?? '') >= from
      if (seen && req.body.unseen) return { from, to, seen, tables: [] }
      return { from, to, seen, tables: await history.week(target, cat, owner(req), at) }
    })

  app.post<Params & { Body: Clock }>('/api/databases/:db/weekly/seen', { schema: { body: clock } },
    async (req) => { checkClock(req.body); await load(req); await prefs.sawWeek(owner(req), lastWeek(req.body.today).from); return {} })

  // ---- 跨表畫面 ----

  const acrossQuery = { across, search: str, inside: object({ key: { ...str, type: ['string', 'null'] } }, ['key']), clock }

  app.post<{ Params: TableParams; Body: AcrossQuery & { limit: number; offset: number; clock?: Clock } }>('/api/databases/:db/tables/:table/across',
    { schema: { body: object({ ...acrossQuery, limit: { type: 'integer', minimum: 1, maximum: 500 }, offset }, ['across', 'search', 'limit', 'offset']) } },
    async (req) => {
      const { target, cat } = await load(req)
      for (const c of req.body.across.columns) for (const step of c.path) idle.opened(req.params.db, step.table, req.me!.id)
      return listAcross(target, cat, cat.table(req.params.table), req.body, viewer(req, req.body.clock))
    })
  app.post<{ Params: TableParams; Body: AcrossQuery & { offset: number; clock?: Clock } }>('/api/databases/:db/tables/:table/across/groups',
    { schema: { body: object({ ...acrossQuery, offset }, ['across', 'search', 'offset']) } },
    async (req) => {
      const { target, cat } = await load(req)
      return groupAcross(target, cat, cat.table(req.params.table), req.body, viewer(req, req.body.clock))
    })
  app.post<{ Params: TableParams; Body: AcrossQuery & { clock: Clock } }>('/api/databases/:db/tables/:table/across/export',
    { schema: { body: object(acrossQuery, ['across', 'search', 'clock']) } },
    async (req, reply) => {
      const { target, cat } = await load(req)
      const table = cat.table(req.params.table)
      return sendCsv(reply, target, req.body.clock.timeZone, (tx) => exportAcross(tx, cat, table, req.body, viewer(req, req.body.clock)), (count) => registrar.exported(req.params.db, req.me!.id, table.name, count))
    })

  // ---- 檢視 ----

  const checkArrange = (table: Table) => {
    rows.checkOpen(table)
    if (!canArrange(table)) throw new UserError('只有可以修改資料的人能調整大家看到的畫面。', 403)
  }

  const viewName = (raw: string) => {
    if (!raw.trim()) throw new UserError('請輸入名稱。')
    return raw.trim()
  }

  app.post<{ Params: TableParams; Body: { kind?: ViewKind; name: string; config: ViewConfig; mine?: boolean; was?: string } }>('/api/databases/:db/tables/:table/views',
    { schema: { body: object({ kind: { type: 'string', enum: ['grid', 'kanban', 'calendar', 'timeline', 'gallery', 'chart', 'overview', 'form', 'across', 'wide'] }, name, config: viewConfig, mine: { type: 'boolean' }, was: { type: 'string', pattern: '^\\d{1,18}$' } }, ['name', 'config']) } },
    async (req) => {
      const { cat } = await load(req)
      const table = cat.table(req.params.table)
      // 只給自己看的不影響別人，看得到這張表就能存；表單是要給別人填的。
      const mine = !!req.body.mine && req.body.kind !== 'form'
      if (!mine) checkArrange(table)
      // 用回原本的編號，就會出現在原本放它的報告裡；報告會送到頻道時，和修改一樣只有管理者能決定。
      if (req.body.was && !await databases.isOwner(req.params.db, req.me!.id) && await deliveries.toChannel(req.params.db, req.body.was)) throw new UserError('這會自動送到 Teams 的頻道，所以只有管理者能放回來。', 403)
      // 看不到的題目不能寫進來，之後開放時才不會帶出去。
      const { form } = req.body.config, known = (name: string) => table.fields.some((f) => f.name === name)
      const view = await cat.meta.createView(table.name, req.body.kind ?? 'grid', viewName(req.body.name), { ...req.body.config, form: form && { ...withRules(form, renameRules(form, (name) => (known(name) ? name : null))), fields: form.fields.filter(known), required: form.required.filter(known) }, across: req.body.config.across && seenAcross(cat.tables, table.name, req.body.config.across), anyone: undefined }, mine, req.body.was)
      return { ...view, config: seenOnly(table, view.config, cat.tables) }
    })

  app.put<{ Params: TableParams; Body: Arrangement }>('/api/databases/:db/tables/:table/layout', { schema: { body: object(arrangement) } },
    async (req) => {
      const { cat } = await load(req)
      const table = cat.table(req.params.table)
      checkArrange(table)
      await cat.meta.saveLayout(table.name, keepUnseenLayout(table, await cat.meta.layout(table.name), req.body))
      return {}
    })

  app.put<{ Params: FieldParams; Body: Look }>('/api/databases/:db/tables/:table/fields/:field/look', { schema: { body: look } },
    async (req) => {
      const { cat } = await load(req)
      const table = cat.table(req.params.table)
      checkArrange(table)
      await cat.meta.saveLook(table.name, cat.field(table, req.params.field).name, req.body)
      return {}
    })

  app.put<{ Params: TableParams; Body: { marks: Mark[] } }>('/api/databases/:db/tables/:table/marks',
    { schema: { body: object({ marks: list(object({ field: name, op: name, value: str, than, and: list(object({ field: name, op: name, value: str, than }, ['field', 'op']), 5), color, row: { type: 'boolean' }, says: { type: 'string', maxLength: MAX_SAYS } }, ['field', 'op', 'color', 'row']), 50) }, ['marks']) } },
    async (req) => {
      const { cat } = await load(req)
      const table = cat.table(req.params.table)
      checkArrange(table)
      for (const m of req.body.marks.flatMap(markFilters)) {
        const f = cat.field(table, m.field)
        if (!OPS[f.kind].includes(m.op)) throw new UserError(`「${f.name}」不支援這種條件。`)
        if (m.than !== undefined && !comparable(table.fields, m).some((x) => x.name === m.than!.field)) throw new UserError(`「${f.name}」不能和「${m.than.field}」比。`)
        if (!isComplete(m)) throw new UserError(`請填好「${f.name}」的條件。`)
      }
      await cat.meta.saveMarks(table, req.body.marks, cat.tables)
      return {}
    })

  const around = { type: 'string', maxLength: 10 }
  app.put<{ Params: TableParams; Body: { sets: FieldSet[] } }>('/api/databases/:db/tables/:table/sets',
    { schema: { body: object({ sets: list(object({ id: { type: 'string', pattern: '^[a-z0-9]{1,20}$' }, name: { type: 'string', maxLength: 40 }, parts: list(object({ field: name, before: around, after: around }, ['field']), MAX_PARTS) }, ['id', 'name', 'parts']), 20) }, ['sets']) } },
    async (req) => {
      const { cat } = await load(req)
      const table = cat.table(req.params.table), { sets } = req.body, used = new Set<string>()
      checkArrange(table)
      if (new Set(sets.map((s) => s.id)).size !== sets.length) throw new UserError('有兩組的編號一樣，請重新整理後再試。')
      for (const s of sets) {
        // 有些欄位他看不到，原本就只剩一欄的照舊。
        if (!s.parts.length || s.parts.length < 2 && !table.sets.some((x) => x.id === s.id && x.parts.length === 1)) throw new UserError('寫在同一格至少要有兩欄。')
        for (const { field } of s.parts) {
          const f = cat.field(table, field)
          if (!canBeInSet(f)) throw new UserError(`「${f.name}」不能和別的欄位寫在同一格。`)
          if (used.has(f.name)) throw new UserError(`「${f.name}」已經和別的欄位寫在同一格了，一欄只能在一組裡。`)
          used.add(f.name)
        }
      }
      await cat.meta.saveSets(table, sets)
      return {}
    })

  // ---- 定期確認內容 ----

  /** 只有能修改的人知道內容對不對，也只有他們能約定與確認。 */
  const checkable = async (req: { params: unknown; me: Me | null }) => {
    const { target, cat } = await load(req)
    const table = cat.table((req.params as TableParams).table)
    if (!canKeep(table)) throw new UserError('只有可以修改、也看得到全部資料的人能確認內容。', 403)
    return { target, cat, meta: cat.meta, table: table.name }
  }
  app.get<{ Params: TableParams }>('/api/databases/:db/tables/:table/check/people', async (req) => {
    const { meta, table } = await checkable(req)
    return { people: (await meta.checkers(table)).map((p) => p.email) }
  })
  app.put<{ Params: TableParams; Body: TableCheck }>('/api/databases/:db/tables/:table/check',
    { schema: { body: object({ every: { type: 'integer', enum: [...Object.keys(CHECK_EVERY).map(Number), NEVER] }, who: name }, ['every', 'who']) } },
    async (req) => {
      const { meta, table, target, cat } = await checkable(req)
      const who = (await meta.checkers(table)).find((p) => p.email === req.body.who)
      if (!who) throw new UserError('負責的人要能修改這張表，也要看得到全部的資料。')
      const oid = await tableOid(target, cat, table), was = (await keepers(pool, req.params.db)).of(table, oid)
      await meta.saveCheck(table, req.body.every, who.id)
      if (who.id !== was.id && who.id !== req.me!.id) await handoff.tell(req.params.db, oid, who.id, was.email)
      return {}
    })
  app.post<{ Params: TableParams }>('/api/databases/:db/tables/:table/check', async (req) => {
    const { meta, table } = await checkable(req)
    if (!await meta.confirm(table)) throw new UserError('這張表已經不用定期確認了。', 404)
    return {}
  })
  app.get<{ Params: TableParams }>('/api/databases/:db/tables/:table/care', async (req) => {
    const { target, cat } = await load(req)
    return careOf(pool, target, cat, cat.table(req.params.table), owner(req))
  })
  /** 太久沒有人改、該問問負責的人的表格。 */
  app.get<Params>('/api/databases/:db/quiet', async (req) => { const { target, cat } = await load(req); return quietOf(pool, target, cat, owner(req)) })

  // ---- 貼在表上的告示 ----

  const signable = async (req: { params: unknown; me: Me | null }) => {
    const { target, cat } = await load(req)
    const table = cat.table((req.params as TableParams).table)
    if (!canKeep(table)) throw new UserError('只有可以修改、也看得到全部資料的人能貼告示。', 403)
    return { target, cat, table: table.name }
  }
  app.put<{ Params: TableParams; Body: SignInput & { clock: Clock } }>('/api/databases/:db/tables/:table/sign',
    { schema: { body: object({ text: { type: 'string', minLength: 1, maxLength: SIGN_LENGTH }, until: { type: 'string', maxLength: 10 }, instead: name, clock }, ['text', 'until', 'clock']) } },
    async (req) => {
      const { target, cat, table } = await signable(req)
      const { until, instead, clock: now } = req.body, text = req.body.text.trim()
      checkClock(now)
      if (!text) throw new UserError('請寫出要讓大家知道什麼。')
      if (!isDate(until)) throw new UserError('請選貼到哪一天。')
      // 今天是哪一天由伺服器依時區算，不相信畫面送來的。
      const today = new Intl.DateTimeFormat('sv-SE', { timeZone: now.timeZone, dateStyle: 'short' }).format(new Date())
      if (until < today) throw new UserError('這一天已經過了，請選今天或以後。')
      if (Date.parse(until) - Date.parse(today) > SIGN_DAYS * 86_400_000) throw new UserError('告示最久貼一年。一直都要讓大家知道的，請寫在「寫說明」。')
      if (instead === table) throw new UserError('請選另一張表。')
      if (instead !== undefined) cat.table(instead)
      await cat.meta.saveSign(table, await tableOid(target, cat, table), { text, until, instead }, now.timeZone)
      fresh.signed(req.params.db, table)
      return {}
    })
  app.delete<{ Params: TableParams }>('/api/databases/:db/tables/:table/sign', async (req) => {
    const { cat, table } = await signable(req)
    await cat.meta.removeSign(table)
    fresh.signed(req.params.db, table)
    return {}
  })

  // ---- 換人負責 ----

  /** 接手的人要知道的，由現有的紀錄整理。 */
  app.post<{ Params: TableParams; Body: Clock }>('/api/databases/:db/tables/:table/guide', { schema: { body: clock } }, async (req) => {
    const { target, cat, table } = await checkable(req)
    return handoff.guide(target, cat, cat.table(table), owner(req), viewer(req, req.body), await isManager(req))
  })
  app.get<Params>('/api/databases/:db/handed', async (req) => {
    // 每次打開都會問，多半沒有，所以先看有沒有再讀整個結構。
    await databases.connect(req.params.db, req.me!.id)
    if (!await handoff.told(owner(req))) return []
    const { target, cat } = await load(req)
    return handoff.handed(target, cat, owner(req))
  })
  app.post<{ Params: TableParams }>('/api/databases/:db/tables/:table/handed', async (req) => {
    const { target, cat } = await load(req)
    await handoff.saw(target, cat, owner(req), cat.table(req.params.table))
    return {}
  })
  /** 負責的人離開或很久沒進來的表，由管理者決定換給誰。 */
  app.get<Params>('/api/databases/:db/leaving', async (req) => {
    await databases.connect(req.params.db, req.me!.id)
    if (!await isManager(req) || !await handoff.anyLeft(req.params.db)) return []
    const { target, cat } = await load(req)
    return handoff.leaving(target, cat, owner(req))
  })
  /** 這張表可以交給誰。 */
  app.get<{ Params: TableParams }>('/api/databases/:db/tables/:table/heirs', async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    const { target, cat } = await load(req)
    return handoff.heirs(target, cat, owner(req), cat.table(req.params.table))
  })
  app.put<Params & { Body: { items: { table: string; to: string }[] } }>('/api/databases/:db/leaving', { schema: { body: object({ items: { ...list(object({ table: name, to: name }, ['table', 'to']), 1000), minItems: 1 } }, ['items']) } }, async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    const { target, cat } = await load(req)
    if (cat.meta.frozen) throw new UserError(FROZEN, 409)
    const changed = await handoff.assign(target, cat, owner(req), req.body.items)
    if (changed) {
      await databases.managersChanged(req.params.db)
      await registrar.handed(req.params.db, req.me!.email, `${[...new Set(req.body.items.map((i) => i.to))].join('、')}：${changed} 張表`)
    }
    return {}
  })

  // ---- 請每個人確認自己的資料 ----

  const asksFor = async (req: { params: unknown; me: Me | null }) => {
    const { target, cat } = await load(req)
    const { db, table } = req.params as TableParams
    return { cat, asks: new Asks(pool, db, target), table: cat.table(table) }
  }
  /** 發起與看進度的人要能修改資料，才知道別人說的對不對、也才改得了。 */
  const keeperOf = async (req: { params: unknown; me: Me | null }) => {
    const found = await asksFor(req)
    if (!canKeep(found.table)) throw new UserError('只有可以修改、也看得到全部資料的人能請大家確認。', 403)
    return found
  }
  const answered = { row: { type: 'string', minLength: 1, maxLength: 1000 } }
  const proposed = { type: 'array', maxItems: 50, items: object({ field: name, value: { type: ['string', 'boolean', 'null'], maxLength: 20_000 } }, ['field', 'value']) }
  app.get<{ Params: DatabaseParams }>('/api/databases/:db/asks', async (req) => {
    const { target, cat } = await load(req)
    return new Asks(pool, req.params.db, target).mine(cat, req.me!.email)
  })
  app.put<{ Params: TableParams; Body: { field: string; message: string } }>('/api/databases/:db/tables/:table/ask', { schema: { body: object({ field: name, message: { type: 'string', maxLength: 500 } }, ['field', 'message']) } },
    async (req) => { const { cat, asks, table } = await keeperOf(req); if (table.draft) throw new UserError(`「${table.name}」還是草稿，大家還看不到。變成正式之後再請大家確認。`, 409); await asks.start(cat, table, req.body.field, req.body.message.trim(), req.me!.id); return {} })
  app.get<{ Params: TableParams; Querystring: { field?: string } }>('/api/databases/:db/tables/:table/ask', { schema: { querystring: object({ field: name }) } }, async (req) => {
    const { cat, asks, table } = await keeperOf(req)
    // 管理者替誰藏了這張表，他就打不開連結。
    const blind = async () => (await cat.meta.limits(table.name)).flatMap((l) => (l.limit.hidden ? [l.email.toLowerCase()] : []))
    if (req.query.field !== undefined) return asks.progress(cat, table, { id: null, field: req.query.field }, await cat.meta.people(), await blind())
    if (!table.ask) throw new UserError('這次確認已經結束了。', 404)
    return asks.progress(cat, table, table.ask, await cat.meta.people(), await blind(), await cat.meta.pending())
  })
  app.delete<{ Params: TableParams }>('/api/databases/:db/tables/:table/ask', async (req) => { const { asks, table } = await keeperOf(req); await asks.stop(table.name); return {} })
  app.post<{ Params: TableParams; Body: { row: string; ok: boolean; note: string; changes?: Proposal[] } }>('/api/databases/:db/tables/:table/ask/answers',
    { schema: { body: object({ ...answered, ok: { type: 'boolean' }, note: { type: 'string', maxLength: 1000 }, changes: proposed }, ['row', 'ok', 'note']) } },
    async (req) => {
      const { cat, asks, table } = await asksFor(req)
      const { row, ok, note, changes = [] } = req.body
      if (!ok && !note.trim() && !changes.length) throw new UserError('請寫下哪裡不對。')
      await asks.answer(cat, table, req.me!.email, req.me!.id, row, ok, note.trim(), ok ? [] : changes)
      return {}
    })
  app.post<{ Params: TableParams; Body: { row: string } }>('/api/databases/:db/tables/:table/ask/settle', { schema: { body: object(answered, ['row']) } },
    async (req) => { const { asks, table } = await keeperOf(req); await asks.settle(table, req.body.row); return {} })

  // ---- 看的人說哪一筆有錯 ----

  // ---- 要負責人同意的修改 ----

  /** 哪些修改要同意，只有管理者能決定。 */
  app.get<{ Params: TableParams }>('/api/databases/:db/tables/:table/gate', async (req): Promise<GateSetup> => {
    await databases.requireOwner(req.params.db, req.me!.id)
    const { cat } = await load(req)
    const { name } = cat.table(req.params.table)
    const config = (await readGates(pool, req.params.db)).find((g) => g.table === name)?.config ?? null
    // 透過群組進來的人共用一個帳號，所以列的是整個群組。
    const { rows: members } = await pool.query<GateMember>(
      `select * from (select u.id::text, u.email, u.id = d.owner_id or exists (select from tabloom.managers x where x.database_id = d.id and x.user_id = u.id and x.table_name = $2) as always,
              case when m.access = 'view' then '他只能看，不能改這張表' when exists (select from tabloom.limits l where l.database_id = d.id and l.user_id = u.id and l.table_name = $2) then '他看不到這張表的全部內容' end as why
         from tabloom.members m join tabloom.users u on u.id = m.user_id join tabloom.databases d on d.id = m.database_id where d.id = $1 and u.active and m.share_id is null
       union all select '${TEAM}' || g.id, '群組「' || g.name || '」的每個人', false, '要讓群組裡的人同意，請先個別邀請他'
         from tabloom.groups g where exists (select from tabloom.shares s where s.database_id = $1 and s.group_id = g.id) or '${TEAM}' || g.id = any($3)) x order by always desc, starts_with(id, '${TEAM}') desc, email`, [req.params.db, name, config?.only ?? []])
    if (config?.only) {
      // 之前選的人後來改成透過群組使用，現在整個群組都要先問。
      const { rows: moved } = await pool.query<{ user: string; team: string }>(`select m.user_id::text as user, '${TEAM}' || s.group_id as team from tabloom.members m join tabloom.shares s on s.id = m.share_id where m.database_id = $1`, [req.params.db])
      config.only = [...new Set(config.only.map((w) => moved.find((m) => m.user === w)?.team ?? w))]
    }
    const { rows: [n] } = await pool.query<{ n: number }>(`select count(*)::int as n from tabloom.accounts where database_id = $1 and access = 'edit'`, [req.params.db])
    return { config, members, accounts: n!.n }
  })
  const gateBody = object({ fields: { anyOf: [{ type: 'string', const: 'all' }, list(name, 2000)] }, add: { type: 'boolean' }, del: { type: 'boolean' }, only: { anyOf: [{ type: 'null' }, list({ type: 'string', pattern: '^(team:)?[0-9]{1,18}$' }, 1000)] }, people: list(id, 1000) }, ['fields', 'add', 'del', 'only', 'people'])
  app.put<{ Params: TableParams; Body: GateConfig }>('/api/databases/:db/tables/:table/gate', { schema: { body: gateBody } }, async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    return change(req, async (tx, cat) => {
      const table = cat.table(req.params.table), { fields, add, del, only, people } = req.body
      const [cell] = cat.cellsIn(table.name)
      if (cell) throw new UserError(`「${table.name}」存的是「${cell.table.name}」的每一格，請到「${cell.table.name}」設定，這裡會跟著一樣。`, 409)
      if (!table.primaryKey) throw new UserError(`「${table.name}」沒有單一欄位的主鍵，只能檢視，所以不用設定。`, 409)
      if (fields !== 'all') for (const f of fields) if (!canGate(cat.field(table, f))) throw new UserError(`「${f}」是算出來或帶出來的，請選它用到的那一欄。`)
      const off = fields !== 'all' && !fields.length && !add && !del
      if (!off && only?.length === 0) throw new UserError('請至少選一位，或改成每個人改都要同意。')
      // 關掉之後沒有人能再處理，送出的人會一直等下去。
      const { rows: [n] } = off ? await cat.meta.db.query<{ n: number }>(`select count(*)::int as n from tabloom.proposals where database_id = $1 and table_name = $2 and state = 'waiting'`, [req.params.db, table.name]) : { rows: [] }
      if (n?.n) throw new UserError(`還有 ${n.n.toLocaleString()} 件修改在等同意，請先到「要處理的」同意或退回，再關掉。`, 409)
      if (off) await cat.meta.db.query('delete from tabloom.gates where database_id = $1 and table_name = $2', [req.params.db, table.name])
      else {
        const config: GateConfig = { fields: fields === 'all' ? fields : [...new Set(fields)], add, del, only: only && [...new Set(only)], people: [...new Set(people)] }
        await cat.meta.db.query(`insert into tabloom.gates values ($1, $2, $3) on conflict (database_id, table_name) do update set config = excluded.config`, [req.params.db, table.name, config])
      }
      await syncGates(tx, cat.meta.db, req.params.db, cat.schema)
      return {}
    })
  })

  app.get<Params>('/api/databases/:db/proposals', async (req) => {
    const { target, cat } = await load(req)
    return proposals.list(target, cat, owner(req))
  })
  app.delete<{ Params: DatabaseParams & { id: string } }>('/api/databases/:db/proposals/:id', accountParams, async (req) => { await load(req); await proposals.withdraw(owner(req), req.params.id); return {} })

  /** 一件一件做：其中一件做不成，不影響別件。seen 是同意的人看到的現況；沒有給的，送出之後又被別人改過就不動。 */
  app.post<Params & { Body: { items: { id: string; version: string; seen?: Record<string, CellValue> }[]; ok: boolean; reason?: string } }>('/api/databases/:db/proposals/decide',
    { schema: { body: object({ items: { ...list(object({ id, version: name, seen: values }, ['id', 'version']), 200), minItems: 1 }, ok: { type: 'boolean' }, reason: { type: 'string', maxLength: 1000 } }, ['items', 'ok']) } }, async (req): Promise<Decided> => {
      const { db } = req.params, reason = req.body.reason?.trim() || null
      if (!req.body.ok && !reason) throw new UserError('請寫下為什麼退回，對方才知道要怎麼改。')
      if ((await databases.connect(db, req.me!.id)).frozen) throw new UserError('這個資料庫已經停用，要先恢復使用才能處理等著的修改。', 409)
      const left: Decided['left'] = []
      const automated: Automated[] = []
      let done = 0, followed = false
      for (const { id, version, seen } of req.body.items) {
        const { target, cat, access } = await load(req)
        let taken = false
        try {
          const asked = await proposals.take(target, cat, owner(req), id, version, req.body.ok ? 'done' : 'refused', reason)
          taken = true
          if (req.body.ok) {
            const out: { followed?: unknown; automated?: Automated[] } = await carryOut(req, target, cat, access, asked, seen)
            followed ||= !!out.followed
            automated.push(...out.automated ?? [])
            if (asked.user && asked.user !== req.me!.id) sprouts.approved(asked.user, `${db}:${asked.table}:${asked.row ?? id}`)
          }
          done++
        } catch (e) {
          if (taken) await proposals.putBack(db, id)
          const table = (e as { table?: string }).table
          const known = isPgError(e) && CONFLICTS.includes(e.code) && table && cat.tables.some((t) => t.name === table) ? await explainViolation(target, cat, cat.table(table), e, String(req.headers['x-time-zone'] ?? 'UTC')).catch(() => null) : null
          const why = known ?? explainError(e)
          if (!why) throw e
          if (req.body.items.length === 1) throw why
          left.push({ id, why: why.message })
        }
      }
      return { done, left, ...(followed && { followed }), ...(automated.length && { automated }) }
    })

  /** 照送出的內容寫入，用同意的人的帳號；紀錄上寫的是送出的人，並寫著經過誰同意。 */
  const carryOut = async (req: DbRequest, target: pg.Pool, cat: Catalog, access: Access | null, asked: Asked, seen?: Record<string, CellValue>) => {
    const { db } = req.params as DatabaseParams
    const at = { params: { db, table: asked.table }, me: req.me }, table = cat.table(asked.table), via = `${req.me!.email}${AGREED}`
    const by = { database: db, user: asked.user ?? req.me!.id }
    if (asked.action === 'add') return writeLogged(at, async (tx, cat, table, log) => {
      if (asked.number) await assignNumbers(tx, cat, table, asked.number, [asked.values])
      checkAsked(asked)
      const row = await rows.insertRow(tx, cat, table, asked.values)
      log.push({ id: row.id!, action: 'insert' })
      return row
    }, via, undefined, undefined, by).then(async (row) => { await automations.made(asked.id, row.id!); return row })
    checkAsked(asked)
    const log: Entry[] = []
    if (asked.action === 'del') {
      if (!(await rows.getRows(target, cat, table, [asked.row!])).length) throw new UserError('這筆資料已經不存在。', 404)
      await checkRemoval(at, target, access, table, [asked.row!])
    }
    const change: Change = asked.action === 'del' ? { remove: [asked.row!] } : { update: [{ id: asked.row!, values: asked.values, expect: seen ? Object.fromEntries(Object.keys(asked.values).map((n) => [n, seen[n] ?? null])) : asked.expect }] }
    const { skipped } = await applyChange(target, trash, history, cat, table, change, by, log, (tx, t, entries) => guard(at, tx, cat, t, entries), [], via)
    if (skipped) throw new UserError('送出之後，這幾格又被別人改過。請再看一次現在的內容。', 409)
    return { ...await follow(at, cat, table, log), ...await automate(at, cat, [{ table: table.name, log }]) }
  }

  app.get<{ Params: DatabaseParams }>('/api/databases/:db/reports', async (req) => { const { target, cat } = await load(req); return reports.list(target, cat, owner(req)) })
  app.post<{ Params: TableParams; Body: { row: string; note: string; changes?: Proposal[] } }>('/api/databases/:db/tables/:table/reports',
    { schema: { body: object({ ...answered, note: { type: 'string', maxLength: 1000 }, changes: proposed }, ['row', 'note']) } },
    async (req) => { const { target, cat } = await load(req); await reports.add(target, cat, owner(req), req.params.table, req.body.row, req.body.note.trim(), req.body.changes ?? []); return {} })
  /** undo 是復原照他寫的改的那一步，這一件也跟著回到還沒處理。 */
  app.post<{ Params: DatabaseParams & { id: string }; Body?: { how?: Settled; reply?: string; undo?: boolean } }>('/api/databases/:db/reports/:id/done',
    { schema: { body: { anyOf: [{ type: 'null' }, object({ how: { type: 'string', enum: ['applied', 'done', 'kept'] }, reply: { type: 'string', maxLength: 1000 }, undo: { type: 'boolean' } })] } } }, async (req) => {
      const { cat } = await load(req), { how = 'done', reply = '', undo } = req.body ?? {}
      if (undo) await reports.reopen(cat, owner(req), req.params.id)
      else {
        const by = await reports.settle(cat, owner(req), req.params.id, how, reply.trim())
        if (how !== 'kept' && by && by !== req.me!.id) sprouts.helped(by, req.params.id)
      }
      return {}
    })
  app.post<{ Params: DatabaseParams; Body: { ids: string[] } }>('/api/databases/:db/reports/seen', { schema: { body: object({ ids: list(id) }, ['ids']) } }, async (req) => { await load(req); await reports.saw(owner(req), req.body.ids); return {} })

  // ---- 透過 AI 查不到的，缺哪一類資料 ----

  app.get<{ Params: DatabaseParams }>('/api/databases/:db/missing', async (req) => { const { target, cat } = await load(req); return missing.list(target, cat, req.params.db, await databases.isOwner(req.params.db, req.me!.id)) })
  /** 他自己在畫面上說少了什麼。那筆資料存不存在，回答都一樣。 */
  app.post<Params & { Body: { table: string | null; note: string } }>('/api/databases/:db/missing', { schema: { body: object({ table: { type: ['string', 'null'], minLength: 1, maxLength: 1000 }, note: { type: 'string', minLength: 1, maxLength: MISSING_LENGTH } }, ['table', 'note']) } }, async (req) => {
    const { target, cat } = await load(req), { table, note } = req.body
    await missing.add(target, cat, owner(req), table === null ? null : cat.table(table), note, true)
    return { receipt: await missing.receipt(target, cat, owner(req), table === null ? null : cat.table(table), note) }
  })
  /** 他自己留著的收據，現在找得到了的是哪幾件。 */
  app.post<{ Params: DatabaseParams; Body: { receipts: string[] } }>('/api/databases/:db/missing/arrived', { schema: { body: object({ receipts: list({ type: 'string', maxLength: 5000 }, 20) }) } }, async (req) => {
    const { target, cat } = await load(req)
    return missing.arrived(target, cat, owner(req), req.body.receipts)
  })
  app.post<{ Params: DatabaseParams & { id: string }; Body?: { undo?: boolean } }>('/api/databases/:db/missing/:id/done', { schema: { body: { anyOf: [{ type: 'null' }, object({ undo: { type: 'boolean' } })] } } }, async (req) => {
    const { target, cat } = await load(req)
    await missing.settle(target, cat, req.params.db, await databases.isOwner(req.params.db, req.me!.id), req.params.id, !!req.body?.undo)
    return {}
  })

  // ---- 在一筆資料上留言、提到同事 ----

  /** 用某個人自己的帳號看。 */
  const seatOf = (db: string) => async (user: string) => {
    const { pool: target, schema, access } = await databases.connect(db, user)
    const cat = await Catalog.load(target, schema, metaOf(pool, db, user))
    return { db: target, cat, ...(access === null && { narrowed: await narrowedIn(target, cat) }) }
  }
  /** 停用之後只能看，留言也不能再加、再刪。 */
  const canTalk = async (req: DbRequest) => {
    if ((await databases.connect((req.params as DatabaseParams).db, req.me!.id)).frozen) throw new UserError('這個資料庫已經停用，現在只能看，不能留言。', 409)
  }
  /** all 是管理者看到的，用來比對他少看到哪些；他就是管理者時是同一個。 */
  const seats = async (req: DbRequest) => {
    const { db } = req.params as DatabaseParams
    const mine = await seatOf(db)(req.me!.id)
    const all = async () => {
      const m = await databases.manager(db)
      return m.user === req.me!.id ? mine : { db: m.pool, cat: await Catalog.load(m.pool, m.schema, metaOf(pool, db, m.user)) }
    }
    return { mine, all, open: seatOf(db) }
  }
  app.get<{ Params: RowParams }>('/api/databases/:db/tables/:table/rows/:id/comments', async (req) => {
    const { mine, all } = await seats(req)
    return comments.list(mine, await all(), owner(req), req.params.table, req.params.id)
  })
  app.get<{ Params: RowParams }>('/api/databases/:db/tables/:table/rows/:id/readers', async (req) => {
    const { mine, all, open } = await seats(req)
    return comments.people(mine, await all(), open, owner(req), req.params.table, req.params.id)
  })
  const commentBody = object({ text: { type: 'string', maxLength: 2000 }, to: list(object({ user: id, mention: { type: 'boolean' }, fields: list(name, 2000) }, ['user', 'mention', 'fields']), 50) }, ['text'])
  app.post<{ Params: RowParams; Body: { text: string; to?: CommentTo[] } }>('/api/databases/:db/tables/:table/rows/:id/comments',
    { schema: { body: commentBody } },
    async (req) => {
      await canTalk(req)
      const { mine, all, open } = await seats(req)
      return comments.add(mine, await all(), open, owner(req), req.params.table, req.params.id, req.body.text.trim(), req.body.to ?? [])
    })
  app.patch<{ Params: DatabaseParams & { id: string }; Body: { text: string; to?: CommentTo[] } }>('/api/databases/:db/comments/:id', { schema: { body: commentBody } }, async (req) => {
    await canTalk(req)
    const { mine, all, open } = await seats(req)
    return comments.edit(mine, await all(), open, owner(req), req.params.id, req.body.text.trim(), req.body.to ?? [])
  })
  app.delete<{ Params: DatabaseParams & { id: string } }>('/api/databases/:db/comments/:id', async (req) => {
    await canTalk(req)
    const { mine, all } = await seats(req)
    const whole = await all()
    await comments.remove({ ...owner(req), every: whole === mine }, req.params.id)
    return {}
  })
  app.get<{ Params: DatabaseParams }>('/api/databases/:db/mentions', async (req) => {
    await databases.connect(req.params.db, req.me!.id)
    if (!await comments.anyMention(owner(req))) return []
    const { mine, all } = await seats(req)
    return comments.mentions(mine, all, owner(req))
  })
  app.post<{ Params: DatabaseParams; Body: { ids: string[] } }>('/api/databases/:db/mentions/seen', { schema: { body: object({ ids: list(id, 500) }, ['ids']) } },
    async (req) => { await load(req); await comments.seen(owner(req), req.body.ids); return {} })

  /** 看不到那張表的人也不能動它的檢視。 */
  const viewMeta = async (req: { params: unknown; me: Me | null }) => {
    const { cat } = await load(req)
    const view = await cat.meta.view((req.params as { id: string }).id)
    const table = cat.tables.find((t) => t.name === view?.table_name)
    if (!table) throw new UserError('這個畫面已經被刪除。', 404)
    if (!view!.mine) checkArrange(table)
    return { meta: cat.meta, cat, table, saved: view!.config, mine: view!.mine, called: view!.name, /** 他看到的名稱。 */ known: seenName(cat, table, view!) }
  }

  type ViewParams = DatabaseParams & { id: string }

  app.patch<{ Params: ViewParams; Body: { name?: string; config?: ViewConfig; mine?: false } }>('/api/databases/:db/views/:id',
    { schema: { params: viewParams, body: object({ name, config: viewConfig, mine: { type: 'boolean', const: false } }) } },
    async (req) => {
      const { meta, cat, table, saved, mine, called, known } = await viewMeta(req)
      // 他看到的是中性的名稱時，原樣送回來不算改名。
      const { config } = req.body, name = known !== called && req.body.name === known ? undefined : req.body.name
      if (mine && req.body.mine === false) { checkArrange(table); await meta.shareView(req.params.id) }
      // 頻道裡會出現什麼由管理者決定：不能靠改條件把別的資料送出去，也不能用名稱與說明以 tabloom 的名義送出別的話。
      const shown = (c: ViewConfig) => JSON.stringify([c.match, c.filters, c.sorts])
      const reported = (c: ViewConfig) => JSON.stringify([c.match, c.filters, c.sorts, c.by, c.chart?.total, c.chart?.every, c.tiles, c.note])
      const next = config && keepUnseen(table, saved, config, cat.tables), renamed = name !== undefined && viewName(name) !== called
      if ((renamed || (next && reported(next) !== reported(saved))) && !await databases.isOwner(req.params.db, req.me!.id) && await deliveries.toChannel(req.params.db, req.params.id)) {
        throw new UserError('這會自動送到 Teams 的頻道，頻道裡的人不一定有權限，所以只有管理者能改內容。想自己試的話，可以另外存一份。', 403)
      }
      if ((renamed || (next && shown(next) !== shown(saved))) && await teams.read(req.params.id)) await databases.requireOwner(req.params.db, req.me!.id)
      const view = await meta.updateView(req.params.id, { name: name === undefined ? undefined : viewName(name), config: next }, true)
      // 管理者這次自己加的題目，就是他同意給大家看的；別人加的、改過類型的仍然等他按「也給同事看」。
      if (config && view?.config.anyone && await databases.isOwner(req.params.db, req.me!.id)) {
        const { asked, leaks } = await openQuestions((await load(req)).target, cat, table, view.config)
        const added = asked.filter((f) => !saved.form?.fields.includes(f.name) && view.config.form?.fields.includes(f.name))
        view.config.anyone = [...view.config.anyone.filter((a) => asked.some((f) => f.name === a.name) && !added.some((f) => f.name === a.name)), ...agree(added, leaks)]
        await meta.setAnyone(req.params.id, view.config.anyone, true)
      }
      return view && { ...view, ...(mine && req.body.mine !== false && { mine }), name: seenName(cat, table, { ...view, mine }), config: seenOnly(table, view.config, cat.tables) }
    })

  app.delete<{ Params: ViewParams }>('/api/databases/:db/views/:id', { schema: { params: viewParams } }, async (req) => {
    await (await viewMeta(req)).meta.deleteView(req.params.id)
    return {}
  })

  // ---- 開放給每個人填的表單 ----

  /** 沒受邀的人也能填，所以只有管理者能開放。 */
  app.put<{ Params: ViewParams; Body: { anyone: boolean } }>('/api/databases/:db/views/:id/anyone',
    { schema: { params: viewParams, body: object({ anyone: { type: 'boolean' } }, ['anyone']) } }, async (req) => {
      await databases.requireOwner(req.params.db, req.me!.id)
      const { target } = await load(req)
      const { meta, cat, table, saved } = await viewMeta(req)
      if (!req.body.anyone) { await meta.setAnyone(req.params.id, null); return {} }
      const kind = table.views.find((v) => v.id === req.params.id)?.kind
      if (table.draft) throw new UserError(`「${table.name}」還是草稿，變成正式之後才能開放給大家填。`, 409)
      if (kind !== 'form' || !saved.form) throw new UserError('只有表單可以開放給大家填。')
      const { asked, problem, drop, leaks } = await openQuestions(target, cat, table, saved)
      if (problem) return { problem: `還不能開放。${problem}`, drop }
      await meta.setAnyone(req.params.id, agree(asked, leaks))
      return {}
    })

  /** 用管理者的帳號打開；填的人不必是成員，也不會因此變成成員。 */
  const guestForm = async ({ db, id }: { db: string; id: string }) => {
    const view = await openForm(pool, db, id)
    const manager = await databases.manager(db).catch(() => { throw new UserError(NO_FORM, 404) })
    if (manager.frozen) throw new UserError('這份表單已經停用，不能再填。有問題請找給你連結的人。', 409)
    const cat = await Catalog.load(manager.pool, manager.schema, metaOf(pool, db, manager.user)).catch(() => { throw new UserError('現在連不上存放資料的地方，請稍後再試。', 503) })
    const table = cat.tables.find((t) => t.name === view.table_name)
    if (!table) throw new UserError(NO_FORM, 404)
    if (table.draft) throw new UserError('這份表單正在整理，暫時不能填。有問題請找給你連結的人。', 409)
    if (table.archived) throw new UserError('這份表單已經停用，不能再填。有問題請找給你連結的人。', 409)
    const all = await openQuestions(manager.pool, cat, table, view.config)
    const asked = onlyAgreed(all.asked, view.config.anyone!)
    // 同意過的題目後來有了會洩漏的規定，或少了一定要填的，就先停下來，不說是哪一題。
    if (!asked || asked.some(all.leaks)) throw new UserError('這份表單暫時不能填，請告訴給你連結的人。', 409)
    return { view, manager, cat, table, asked }
  }
  const sendLimit = new SendLimit()
  /** 連結少貼或多貼了幾個字，也說打不開，不說格式不對。 */
  const anyLink = object({ db: name, id: name }, ['db', 'id'])
  app.get<{ Params: ViewParams }>('/api/databases/:db/forms/:id', { schema: { params: anyLink } }, async (req) => {
    const { view, asked, table } = await guestForm(req.params)
    idle.opened(req.params.db, table.name, req.me!.id)
    return sheetOf(view.name, view.config, asked)
  })
  app.post<{ Params: ViewParams; Body: { values: Record<string, CellValue> } }>('/api/databases/:db/forms/:id',
    { bodyLimit: 200 * 1024, schema: { params: anyLink, body: object({ values }, ['values']) } }, async (req) => {
      const { view, manager, cat, table, asked } = await guestForm(req.params)
      const answers = checkAnswers(asked, view.config, req.body.values)
      checkOptions(asked, answers)
      sendLimit.check(req.me!.id)
      // 填的人不是同意的人時，先送給負責人；試寫一次，格式不對的馬上說。
      const mine = (await Catalog.load(manager.pool, manager.schema, metaOf(pool, req.params.db, req.me!.id))).tables.find((t) => t.name === table.name)
      if (mine && rows.holdsAdd(mine)) {
        cat.held = [{ table, action: 'add', values: answers, expect: {} }]
        try {
          await tryHeld((req.params as DatabaseParams).db, cat.held)
          await propose(req, manager.pool, cat)
        } catch (e) { req.log.warn(e); throw hideReason(e) }
        return { proposed: 1 }
      }
      let logged: string[] = [], made = ''
      try {
        await transaction(manager.pool, async (tx) => {
          const row = await rows.insertRow(tx, cat, table, answers)
          // 紀錄上寫的是填的人，不是管理者。
          logged = await history.save(tx, cat, table, [{ id: row.id!, action: 'insert' }], owner(req))
          made = row.id!
        })
      } catch (e) {
        await history.forget(logged)
        req.log.warn(e)
        throw hideReason(e)
      }
      fresh.touch(req.params.db)
      registrar.opened(req.params.db, null, '', true)
      // 填的人看不到表格，所以不說做了什麼。
      await automate(req, null, [{ table: table.name, log: [{ id: made, action: 'insert' }] }])
      return {}
    })

  /** 頻道裡的人不一定有權限看這張表，所以只有管理者能決定要不要送。 */
  const teamsView = async (req: DbRequest) => {
    const { db, id } = req.params as { db: string; id: string }
    await databases.requireOwner(db, req.me!.id)
    await viewMeta(req)
    return { db, id }
  }
  const knownZone = (timeZone: string) => { try { new Intl.DateTimeFormat('sv', { timeZone }); return timeZone } catch { throw new UserError('不認得這個時區。') } }
  app.get<{ Params: ViewParams }>('/api/databases/:db/views/:id/teams', { schema: { params: viewParams } }, async (req) => {
    const { db, id } = await teamsView(req)
    const timeZone = String(req.headers['x-time-zone'] ?? 'UTC')
    return { notice: await teams.read(id), preview: await teams.preview(db, req.me!.id, id, knownZone(timeZone)) }
  })
  app.put<{ Params: ViewParams; Body: { url?: string; hour: number; timeZone: string } }>('/api/databases/:db/views/:id/teams',
    { schema: { params: viewParams, body: object({ url: { type: 'string', minLength: 1, maxLength: 4000 }, hour: { type: 'integer', minimum: 0, maximum: 23 }, timeZone: name }, ['hour', 'timeZone']) } },
    async (req) => {
      const { db, id } = await teamsView(req)
      const { url: given, hour, timeZone } = req.body
      await teams.save(db, req.me!.id, id, given, hour, knownZone(timeZone))
      return {}
    })
  app.delete<{ Params: ViewParams }>('/api/databases/:db/views/:id/teams', { schema: { params: viewParams } }, async (req) => { await teams.remove((await teamsView(req)).id); return {} })

  /** 每週或每月自動送出；what 是報告的編號，或 weekly（每週整理）。 */
  type DeliveryParams = DatabaseParams & { what: string }
  const deliveryParams = object({ db: name, what: { type: 'string', pattern: '^(weekly|\\d{1,18})$' } }, ['db', 'what'])
  const planFields = {
    span: { type: ['string', 'null'], enum: ['上個星期', '上個月', null] }, detail: { type: 'boolean' }, channel: { type: ['string', 'null'], pattern: '^\\d{1,18}$' }, timeZone: name,
  }
  const planBody = object({ ...planFields, every: { type: 'string', enum: ['week', 'month'] }, day: { type: 'integer', minimum: 1, maximum: 28 }, hour: { type: 'integer', minimum: 0, maximum: 23 }, people: { ...list({ type: 'string', pattern: '^\\d{1,18}$' }), maxItems: 200 } },
    ['every', 'day', 'hour', 'span', 'detail', 'channel', 'people', 'timeZone'])
  const deliveryOf = async (req: DbRequest) => {
    const { db, what } = req.params as DeliveryParams
    await databases.requireOwner(db, req.me!.id)
    if (what === 'weekly') return { db, view: null }
    const { cat } = await load(req)
    if (!cat.tables.some((t) => t.views.some((v) => v.id === what && v.kind === 'overview'))) throw new UserError('這份報告已經被刪除。', 404)
    return { db, view: what }
  }
  app.get<{ Params: DeliveryParams }>('/api/databases/:db/deliveries/:what', { schema: { params: deliveryParams } }, async (req) => { const { db, view } = await deliveryOf(req); return deliveries.read(db, view) })
  app.post<{ Params: DeliveryParams; Body: Pick<DeliveryPlan, 'span' | 'detail' | 'channel'> & { timeZone: string } }>('/api/databases/:db/deliveries/:what/preview',
    { schema: { params: deliveryParams, body: object(planFields, ['span', 'detail', 'channel', 'timeZone']) } }, async (req) => {
      const { db, view } = await deliveryOf(req)
      return { preview: await deliveries.preview(db, req.me!.id, view, req.body, knownZone(req.body.timeZone)) }
    })
  app.put<{ Params: DeliveryParams; Body: DeliveryPlan & { timeZone: string } }>('/api/databases/:db/deliveries/:what', { schema: { params: deliveryParams, body: planBody } }, async (req) => {
    const { db, view } = await deliveryOf(req)
    await deliveries.save(db, req.me!.id, view, req.body, knownZone(req.body.timeZone))
    return {}
  })
  app.delete<{ Params: DeliveryParams }>('/api/databases/:db/deliveries/:what', { schema: { params: deliveryParams } }, async (req) => { const { db, view } = await deliveryOf(req); await deliveries.remove(db, view); return {} })
  app.post<Params & { Body: { name: string; url: string } }>('/api/databases/:db/channels', { schema: { body: object({ name, url: { type: 'string', minLength: 1, maxLength: 4000 } }, ['name', 'url']) } }, async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    return deliveries.addChannel(req.params.db, viewName(req.body.name), req.body.url)
  })
  app.patch<{ Params: DatabaseParams & { id: string }; Body: { name: string } }>('/api/databases/:db/channels/:id', { schema: { params: viewParams, body: object({ name }, ['name']) } }, async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    await deliveries.renameChannel(req.params.db, req.params.id, viewName(req.body.name))
    return {}
  })
  app.delete<{ Params: DatabaseParams & { id: string } }>('/api/databases/:db/channels/:id', { schema: { params: viewParams } }, async (req) => {
    await databases.requireOwner(req.params.db, req.me!.id)
    await deliveries.removeChannel(req.params.db, req.params.id)
    return {}
  })

  // assets 裡的檔名會跟著內容變，可以一直留著；網頁本身每次都要問，更新後才拿得到新的。
  const setHeaders = (reply: FastifyReply, path: string) => { if (path.startsWith(join(dist, 'assets'))) void reply.header('cache-control', 'public, max-age=31536000, immutable') }
  // 開著的畫面每分鐘問一次；只有畫面真的不一樣時，才請人更新（web/src/version.ts）。
  app.get('/api/version', { config: open }, async (_req, reply) => { void reply.header('cache-control', 'no-store'); return { version } })
  if (existsSync(dist)) {
    await app.register(fastifyStatic, { root: dist, setHeaders, ...(platform && { index: false }) })
    if (platform) {
      // 畫面要知道票放在哪個參數，以及給同事的網址；它自己的網址是平台內部用的。
      const about = JSON.stringify({ launch: platform.launch, home, backup: backup !== null, ...(platform.expert && { expert: platform.expert }), ...(platform.sameAccess && { sameAccess: true }) }).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
      const page = readFileSync(join(dist, 'index.html'), 'utf8').replace('</head>', `  <meta name="tabloom-platform" content="${about}" />\n  </head>`)
      app.get('/', async (_req, reply) => reply.type('text/html; charset=utf-8').header('cache-control', 'no-cache').send(page))
    }
  }
  return { app, auth, playground, oidc, teams, registrar, idle, deliveries, watches, hooks, purgeTables, purgePractice, remindStale, tidyGone: () => databases.tidyGone() }
}
