import type { SavedKind } from '../../shared/table/kinds.ts'
import { emptyConfig, markFilters, type AutomationConfig, type AgreedField, type Arrangement, type Ask, type Cell, type Deleted, type GoneViewSaved, type FieldSet, type FieldKind, type Filter, type FilterOp, type FormConfig, type Formula, type Look, type Lookup, type Mark, type Rollup, type RowLimit, type Sample, type Table, type Tile, type View, type ViewConfig, OPS, type ViewKind, NEVER, type ColumnLimit, type WideConfig } from '../../shared/types.ts'
import { keepUnseenAcross, renameFieldIn, renameTableIn, seenAcross, type AcrossConfig } from '../../shared/view/across.ts'
import { PRACTICE_GROUP } from '../../shared/learn/practice.ts'
import { mergeRules, renameAnswers, renameRules, withRules } from '../../shared/view/formRules.ts'
import type { Sign, SignInput } from '../../shared/row/sign.ts'
import type { Db } from '../db.ts'
import type { Managed } from '../access/limits.ts'
import { readGates, renameGated } from '../access/gates.ts'
import { followPrograms } from '../ai/programs.ts'
import { renameMeasuredField, renameMeasuredTable, renameMeasuredValues } from '../measure/follow.ts'
import { outdate } from '../access/past.ts'
import { USES, type TableUse } from '../care/idle.ts'
import type { MaskReader } from '../access/masks.ts'
import { followPlans, planKept } from './plans.ts'
import type { Tidied } from '../../shared/table/tidied.ts'
import type { Projection } from '../../shared/table/project.ts'

/** 從範本建立的表都這樣開頭，沒有另外分組時自動收在一起。 */
const SAMPLE_PREFIX = '範本-', SAMPLE_GROUP = '範本'

/** 刪掉的畫面留幾天、每張表最多留幾個。 */
const GONE_DAYS = 7, GONE_VIEWS = 20

/** 少了條件的提醒會把不相干的資料也算進來，所以不再提醒。 */
const withFilters = (c: ViewConfig, filters: ViewConfig['filters']): ViewConfig =>
  ({ ...c, filters, ...(filters.length < c.filters.length && { remind: undefined }) })

/** 條件有沒有用到這個欄位，包含拿來比的那一欄。 */
const uses = (f: Pick<Filter, 'field' | 'than'>, test: (name: string) => boolean) => test(f.field) || (f.than !== undefined && test(f.than.field))
/** 這個顏色的任何一個條件用到。 */
const marked = (m: Mark, test: (name: string) => boolean) => markFilters(m).some((f) => uses(f, test))

/**
 * 條件裡的名稱換成新的。merged 是舊的併進原本就有的另一種：兩個名稱都留著，復原以後條件仍然找得到原本那些，
 * 條件之間是「都要符合」時，「不是」才能多加一條。
 */
export function followFilters<T extends { field: string; op: FilterOp; value?: string }>(items: T[], field: string, names: ReadonlyMap<string, string>, merged: false | 'all' | 'any' = false): T[] {
  return items.flatMap((f): T[] => {
    if (f.field !== field || f.value === undefined) return [f]
    if (f.op === 'oneOf') {
      const parts = f.value.trim().split(/\s*、\s*/)
      if (!parts.some((p) => names.has(p))) return [f]
      return [{ ...f, value: [...new Set(parts.flatMap((p) => (!names.has(p) ? [p] : merged ? [names.get(p)!, p] : [names.get(p)!])))].join('、') }]
    }
    const to = names.get(f.value)
    if (to === undefined) return [f]
    if (!merged || !['is', 'isNot'].includes(f.op)) return [{ ...f, value: to }]
    if (f.op === 'isNot') return merged === 'all' ? [f, { ...f, value: to }] : [f]
    return [/、/.test(to + f.value) ? { ...f, value: to } : { ...f, op: 'oneOf', value: `${to}、${f.value}` }]
  })
}

type Shown = Pick<Table, 'name' | 'fields' | 'masked'>
/** 看不到的欄位，或已經不存在的。 */
const unseenIn = (table: Shown) => (name: string | undefined) => name !== undefined && !table.fields.some((f) => f.name === name)
/** 排版的順序與寬度：遮住的欄位也會顯示，所以算看得到。 */
const absentIn = (table: Shown) => (name: string | undefined) => unseenIn(table)(name) && !table.masked?.some((m) => m.name === name)
/** 條件用到看不到的欄位，或寫著看不到的名稱。 */
const blindTo = (table: Shown, tables: Seen) => {
  const unseen = unseenIn(table)
  const unnamed = (name: string) => { const to = table.fields.find((f) => f.name === name)?.linkTable; return to !== undefined && !!tables.find((t) => t.name === to)?.unnamed }
  return (f: Pick<Filter, 'field' | 'than' | 'value'>) => uses(f, unseen) || (f.value !== undefined && unnamed(f.field))
}
const blindMark = (table: Shown, tables: Seen) => { const blind = blindTo(table, tables); return (m: Mark) => markFilters(m).some(blind) }

const pickKeys = <T>(items: Record<string, T>, keep: (name: string) => boolean) => Object.fromEntries(Object.entries(items).filter(([name]) => keep(name)))

type Seen = Pick<Table, 'name' | 'fields' | 'unnamed' | 'primaryKey'>[]

/** 報告的一格用到的表格與欄位都看得到，才給他看；少了條件的數字會誤導。 */
const seesTile = (tables: Seen) => (t: Tile) => {
  const table = tables.find((x) => x.name === t.table)
  return !!table && ![t.total?.field, t.during?.field].some(unseenIn(table))
}

/** 清單裡挑過的欄位。 */
const tileFields = (tables: Seen, t: Tile, keep: 'seen' | 'unseen') => {
  const unseen = unseenIn(tables.find((x) => x.name === t.table)!)
  return (t.fields ?? []).filter((f) => unseen(f) === (keep === 'unseen'))
}

/**
 * 檢視是大家共用的，但條件的內容、欄位的名稱可能來自某個人看不到的表格，所以給他之前先拿掉。
 * 少了條件的提醒會多算，所以不提醒他。
 */
export function seenOnly(table: Shown, config: ViewConfig, tables: Seen): ViewConfig {
  const unseen = unseenIn(table), absent = absentIn(table), blind = blindTo(table, tables)
  const seen = (name: string) => !unseen(name), shown = (name: string) => !absent(name)
  const { by, group, subgroup, form, chart, order, widths, totals, looks, marks, sets, sealed: _, timeline, tiles, anyone, keeper: _keeper, across, wide, search, ...rest } = config
  const [outer, inner] = [group, subgroup].filter((name) => name !== undefined && seen(name))
  return {
    ...withFilters(rest, rest.filters.filter((f) => !blind(f))),
    // 搜尋的字可能就是他看不到的內容。
    ...(search && table.fields.every((f) => seen(f.name)) && !(table as { partial?: true }).partial && { search }),
    sorts: rest.sorts.filter((s) => seen(s.field)), hidden: rest.hidden.filter(shown),
    ...(by !== undefined && seen(by) && { by }), ...(outer !== undefined && { group: outer }), ...(inner !== undefined && { subgroup: inner }),
    ...(order && { order: order.filter(shown) }), ...(widths && { widths: pickKeys(widths, shown) }), ...(totals && { totals: pickKeys(totals, seen) }),
    ...(looks && { looks: pickKeys(looks, seen) }), ...(marks && { marks: marks.filter((m) => !blindMark(table, tables)(m)) }),
    ...(sets && { sets: sets.flatMap((s) => { const parts = s.parts.filter((p) => seen(p.field)); return parts.length ? [{ ...s, parts, ...(parts.length < s.parts.length && { name: '' }) }] : [] }) }),
    ...(form && { form: { ...withRules(form, renameRules(form, (name) => (seen(name) ? name : null))), fields: form.fields.filter(seen), required: form.required.filter(seen) } }),
    ...(anyone && { anyone: anyone.filter((a) => !blind({ field: a.name, ...(a.options && { value: '' }) })) }),
    ...(chart && { chart: { ...chart, total: chart.total && seen(chart.total.field) ? chart.total : undefined, split: chart.split !== undefined && seen(chart.split) ? chart.split : undefined, ...(chart.also && { also: chart.also.filter(seen) }) } }),
    // 少了列或欄就排不出來，整個拿掉；格子裡的少一種還是排得出來。
    ...(wide && [...wide.rows, wide.column].every(seen) && { wide: { ...wide, sheet: wide.sheet !== undefined && seen(wide.sheet) ? wide.sheet : undefined, cells: wide.cells.filter(seen) } }),
    ...(timeline && { timeline: Object.fromEntries(Object.entries(timeline).filter(([, f]) => f === '' || seen(f))) }),
    ...(across && { across: seenAcross(tables, table.name, across) }),
    ...(tiles && { tiles: tiles.filter(seesTile(tables)).map(({ fields, ...t }) => {
      const left = tileFields(tables, { ...t, fields }, 'seen')
      return { ...t, ...(left.length > 0 && { fields: left }) }
    }) }),
  }
}

/** 條件或搜尋的字用到他看不到的內容，拿掉之後列出來的和原本不同，算出來的數字會誤導。 */
export const loosened = (table: Table, config: ViewConfig, tables: Seen) => config.filters.some(blindTo(table, tables)) || !!config.search && !seenOnly(table, config, tables).search

/** 這個檢視有沒有因為他看不到某一欄而少了數字。整張表都看不到的不算，他本來就不會知道有那張表。 */
export function lessThan(table: Table, config: ViewConfig, tables: readonly Table[]) {
  const unseen = unseenIn(table)
  return !!table.partial && [config.chart?.total?.field, ...(config.chart?.also ?? [])].some(unseen)
    || (config.tiles ?? []).some((t) => { const of = tables.find((x) => x.name === t.table); return !!of?.partial && !seesTile([of])(t) })
}

const PLAIN: Record<string, string> = { grid: '清單', form: '表單', kanban: '看板', calendar: '日曆', timeline: '時間軸', gallery: '圖庫', chart: '圖表', wide: '寬表', overview: '報告' }
const words = (x: unknown): string[] => (typeof x === 'string' ? [x] : x && typeof x === 'object' ? Object.entries(x).flatMap(([k, v]) => [k, ...words(v)]) : [])

/** 畫面的名稱可能就寫著他看不到的欄位或表格，例如「各部門薪資」；這時只說是哪一種畫面。自己取的名稱照舊。tables 與 limited 都要用看的那個人的。 */
export function seenName({ tables, limited }: { tables: readonly Table[]; /** 有沒有他看不到的。 */ limited: boolean }, table: Table, view: { name: string; kind: string; config: ViewConfig; owner?: string | null; mine?: boolean }, seen = seenOnly(table, view.config, [...tables])) {
  if (view.owner || view.mine || !limited) return view.name
  const left = new Set(words(seen))
  // 刪除的表格換過名稱，要用原本的名稱來比。
  const gone = words(view.config).filter((w) => !left.has(w)).map((w) => /^已刪除：(.+) \d+$/.exec(w)?.[1] ?? w)
  return gone.some((w) => w.length > 1 && view.name.includes(w)) ? PLAIN[view.kind] ?? '畫面' : view.name
}

/** 看不到的那幾格留在原本的位置；清單裡看不到的欄位也留著。 */
function keepUnseenTiles(tables: Seen, saved: Tile[], next: Tile[]) {
  const sees = seesTile(tables)
  const key = (t: Tile) => JSON.stringify([t.table, t.view, t.list, t.total, t.during])
  const merged = next.filter(sees).map((t) => {
    const was = saved.find((s) => sees(s) && key(s) === key(t))
    const kept = was ? tileFields(tables, was, 'unseen') : []
    return kept.length ? { ...t, fields: [...tileFields(tables, t, 'seen'), ...kept] } : t
  })
  for (const [i, t] of saved.entries()) if (!sees(t)) merged.splice(i, 0, t)
  return merged
}

/** 看不到的欄位放回原本前面那一欄的後面。 */
function mergeOrder(saved: string[] | undefined, next: string[] | undefined, unseen: (name: string) => boolean) {
  if (!saved?.some(unseen)) return next
  const merged = next?.filter((f) => !unseen(f)) ?? saved.filter((f) => !unseen(f))
  // 前一欄不在新的順序裡時，往前找還在的，看不到的欄位之間才不會換位置。
  for (const [i, name] of saved.entries()) if (unseen(name)) merged.splice(merged.indexOf(saved.slice(0, i).findLast((f) => merged.includes(f)) ?? '') + 1, 0, name)
  return merged
}

/** 調整排版的人看不到的欄位，原本的排版照舊。 */
export function keepUnseenLayout(table: Shown, saved: Arrangement, next: Arrangement): Arrangement {
  const absent = absentIn(table)
  const order = mergeOrder(saved.order, next.order, absent)
  const both = <T>(unseen: ReturnType<typeof unseenIn>, was?: Record<string, T>, now?: Record<string, T>) => {
    const kept = pickKeys(was ?? {}, unseen)
    return Object.keys(kept).length ? { ...pickKeys(now ?? {}, (n) => !unseen(n)), ...kept } : now
  }
  const [widths, totals] = [both(absent, saved.widths, next.widths), both(unseenIn(table), saved.totals, next.totals)]
  return { ...(order && { order }), ...(widths && { widths }), ...(totals && { totals }) }
}

/** 寬表的列或欄他看不到時，他拿到的就是空的，所以照原本的；格子裡看不到的那一種留在最後。 */
function keepUnseenWide(saved: WideConfig | undefined, next: WideConfig | undefined, unseen: (name: string | undefined) => boolean) {
  if (saved && [...saved.rows, saved.column].some(unseen)) return saved
  return next && { ...next, ...(unseen(saved?.sheet) && { sheet: saved!.sheet }), cells: [...next.cells.filter((f) => !unseen(f)), ...saved?.cells.filter(unseen) ?? []] }
}

/** 儲存的人看不到的欄位，原本的設定照舊，不能因此影響別人的畫面。 */
export function keepUnseen(table: Shown, saved: ViewConfig, next: ViewConfig, tables: Seen): ViewConfig {
  const unseen = unseenIn(table), absent = absentIn(table), blind = blindTo(table, tables)
  const form = next.form && { ...withRules(next.form, mergeRules(saved.form ?? {}, next.form, unseen)),
    // 看不到的不能自己寫進來，不然從表單就讀得到它的選項。
    fields: [...next.form.fields.filter((f) => !unseen(f)), ...(saved.form?.fields ?? []).filter(unseen)],
    required: [...next.form.required.filter((f) => !unseen(f)), ...(saved.form?.required ?? []).filter(unseen)] }
  const seen = { filters: next.filters.filter((f) => !uses(f, unseen)), sorts: next.sorts.filter((s) => !unseen(s.field)), hidden: next.hidden.filter((f) => !absent(f)) }
  const { order: _, widths: __, totals: ___, anyone: ____, keeper: _____, ...rest } = next
  const filters = saved.filters.filter(blind)
  return {
    ...rest, ...keepUnseenLayout(table, saved, next),
    filters: [...seen.filters, ...filters],
    sorts: [...seen.sorts, ...saved.sorts.filter((s) => unseen(s.field))],
    hidden: [...seen.hidden, ...saved.hidden.filter(absent)],
    // 他看不到這個檢視有提醒，所以不是他取消的。
    ...(filters.length && saved.remind && { remind: true }),
    ...(!next.by && unseen(saved.by) && { by: saved.by }),
    ...(unseen(saved.group) && (!next.group || next.group === saved.subgroup) ? { group: saved.group, subgroup: saved.subgroup, folded: next.folded ?? saved.folded }
      : next.group && next.group === saved.group && !next.subgroup && unseen(saved.subgroup) && { subgroup: saved.subgroup }),
    ...(form && { form }),
    // 要不要開放給每個人填，只有管理者能決定。
    ...(saved.anyone && { anyone: saved.anyone }), ...(saved.keeper && { keeper: saved.keeper }),
    ...(next.chart && { chart: { ...(unseen(saved.chart?.total?.field) && { total: saved.chart!.total }), ...(unseen(saved.chart?.split) && { split: saved.chart!.split }), ...next.chart, ...(saved.chart?.also?.some(unseen) && { also: [...next.chart.also ?? [], ...saved.chart.also.filter(unseen)] }) } }),
    ...((next.wide || saved.wide) && { wide: keepUnseenWide(saved.wide, next.wide, unseen) }),
    ...(next.timeline && { timeline: { ...Object.fromEntries(Object.entries(saved.timeline ?? {}).filter(([, f]) => f && unseen(f))), ...next.timeline } }),
    ...(next.across && { across: saved.across ? keepUnseenAcross(tables, table.name, saved.across, next.across) : seenAcross(tables, table.name, next.across) }),
    ...(next.tiles && { tiles: keepUnseenTiles(tables, saved.tiles ?? [], next.tiles) }),
  }
}

/** 共用金鑰和同事用同一套限制，用這個開頭區分。 */
export const KEY = 'key:'
/** 分享給整個群組的，後面是 tabloom.shares 的編號。 */
export const GROUP = 'group:'
/** 不是某一位同事：限制和角色存在哪一張表。 */
/** 給其他程式的帳號，後面是 tabloom.accounts 的編號。它看不到草稿，也看不到 closed 記著它的表（救回來的表，刪除之後才開的帳號）。 */
export const ACCOUNT = 'account:'
const HIDDEN: RowLimit = { match: 'all', filters: [], hidden: true }

/** 還是草稿的表。open 是看得到的人（使用者的編號）與資料庫帳號（group: 加上編號）：群組共用一個帳號，裡面有一位看得到，
 * 那個帳號就要讀得到，其他人由 loadTables 擋下。 */
export interface Draft { name: string; /** 建立的人的編號。 */ maker: string | null; by: string | null; at: string; guests: string[]; keys: string[]; open: string[]; /** 存「name」每一格的明細表，跟著它。 */ of?: string }

const sharedIn = (user: string) => (user.startsWith(KEY) ? 'keys' : user.startsWith(GROUP) ? 'shares' : null)
const idOf = (user: string) => (sharedIn(user) ? user.slice(user.indexOf(':') + 1) : user)

export type SavedField = { kind: Exclude<SavedKind, 'formula' | 'lookup' | 'rollup' | 'links' | 'cell'>; options: string[] } | { kind: 'formula'; options: Formula } | { kind: 'lookup'; options: Lookup } | { kind: 'rollup'; options: Rollup }
  /** via 是存放配對的表格。 */
  /** was 是原本只能挑一筆時那一欄的編號。 */
  | { kind: 'links'; options: { via: string; was?: number } }
  | { kind: 'cell'; options: Cell }

/** 標成機密的欄位，直接連資料庫的帳號一樣讀不到；寫成和其他限制相同的樣子。 */
const HAS_SEALED = `jsonb_array_length(coalesce(v.config -> 'sealed', '[]')) > 0`
const SEALED = `jsonb_build_object('match', 'all', 'filters', '[]'::jsonb, 'columns', (select jsonb_object_agg(s, 'hide') from jsonb_array_elements_text(v.config -> 'sealed') s))`

/**
 * 某個資料庫在 tabloom 裡的額外設定：欄位的顯示方式與檢視。
 * 存在 tabloom 自己的設定資料庫，不寫進使用者的資料庫。
 */
export class Meta {
  readonly #db: Db
  readonly #database: string
  readonly #user: string
  readonly #key: string | null
  /** 是哪一個資料庫。 */
  readonly database: string
  /** 替遮住的欄位產生顯示的內容。 */
  readonly masks: MaskReader | null
  /** 資料庫已經停用：每張表都只能看。 */
  frozen = false
  /** key 是共用金鑰的編號；它不屬於任何人，但有自己的限制。 */
  constructor(db: Db, database: string, user: string, key: string | null = null, masks: MaskReader | null = null) {
    this.masks = masks
    this.#key = key
    this.database = database
    this.#db = db
    this.#database = database
    this.#user = user
  }

  /** 設定資料庫的連線；建立表格時是同一個交易。 */
  get db() { return this.#db }

  /** 不會只有一個人看到的地方（頻道、開放的表單）用的：每一張草稿都當作沒有。 */
  forEveryone = false

  /** 給其他系統與 AI 看的：標成機密的欄位都當作沒有。 */
  outside = false

  /** 假設這一欄也標成機密，看會影響哪些欄位。 */
  supposed: { table: string; field: string } | null = null

  isMe = (user: string) => user === String(this.#user)

  /** 哪些表格的修改要同意，以及誰可以同意。 */
  async gates() { return readGates(this.#db, this.#database) }

  async fields() {
    const { rows } = await this.#db.query<{ table_name: string; field_name: string } & SavedField>(
      'select table_name, field_name, kind, options from tabloom.fields where database_id = $1 order by id', [this.#database])
    const tables = new Map<string, Map<string, SavedField>>()
    for (const r of rows) {
      if (!tables.has(r.table_name)) tables.set(r.table_name, new Map())
      tables.get(r.table_name)!.set(r.field_name, r)
    }
    return tables
  }

  /** 哪些欄位是 AI 看哪一欄產生的。 */
  async projections() {
    const { rows } = await this.#db.query<Projection>(
      'select id::text, table_name as table, field_name as field, instruction, outputs from tabloom.projections where database_id = $1 order by id', [this.#database])
    return rows
  }

  async #renameProjected(table: string, from: string, to: string | null) {
    for (const p of (await this.projections()).filter((p) => p.table === table)) {
      const outputs = p.outputs.flatMap((o) => (o.name !== from ? [o] : to === null ? [] : [{ ...o, name: to }]))
      const field = p.field !== from ? p.field : to
      if (field === null || !outputs.length) await this.#db.query('delete from tabloom.projections where id = $1', [p.id])
      else await this.#db.query('update tabloom.projections set field_name = $2, outputs = $3 where id = $1', [p.id, field, JSON.stringify(outputs)])
    }
  }

  /** 有沒有給其他程式、可以直接寫進資料庫的帳號。 */
  async hasWriters() {
    return !!(await this.#db.query(`select from tabloom.accounts where database_id = $1 and access = 'edit' limit 1`, [this.#database])).rowCount
  }

  /** 可以挑選的人：這個資料庫的成員。 */
  async people() {
    const { rows } = await this.#db.query<{ email: string }>(
      `select u.email from tabloom.members m join tabloom.users u on u.id = m.user_id
        where m.database_id = $1 and u.active order by u.email`, [this.#database])
    return rows.map((r) => r.email)
  }

  /** 邀請了，但還沒打開連結設密碼的同事。 */
  async pending() {
    const { rows } = await this.#db.query<{ email: string }>(
      `select u.email from tabloom.members m join tabloom.users u on u.id = m.user_id
        where m.database_id = $1 and u.oidc_subject is null and exists (select from tabloom.invites i where i.email = u.email)`, [this.#database])
    return rows.map((r) => r.email.toLowerCase())
  }

  /** 還是草稿的表，連同存它們每一格的明細表。 */
  async drafts(): Promise<Draft[]> {
    const { rows } = await this.#db.query<Draft>(
      `with d as (select x.*, b.owner_id from tabloom.drafts x join tabloom.databases b on b.id = x.database_id where x.database_id = $1),
            direct as (select d.table_name, w.who from d cross join lateral (
              select d.owner_id::text as who union select d.user_id::text where d.user_id is not null union select unnest(d.guests)
              union select m.user_id::text from tabloom.managers m where m.database_id = d.database_id and m.table_name = d.table_name) w),
            opened as (select * from direct
              union select x.table_name, m.user_id::text from direct x join tabloom.members m on m.database_id = $1 and x.who = '${GROUP}' || m.share_id
              union select x.table_name, '${GROUP}' || m.share_id from direct x join tabloom.members m on m.database_id = $1 and m.share_id is not null and x.who = m.user_id::text)
       select d.table_name as name, d.user_id::text as maker, u.email as by, to_json(d.at) #>> '{}' as at, d.guests, d.keys::text[] as keys, array(select o.who from opened o where o.table_name = d.table_name) as open
         from d left join tabloom.users u on u.id = d.user_id order by d.table_name`, [this.#database])
    if (!rows.length) return []
    const { rows: details } = await this.#db.query<{ name: string; of: string }>(
      `select distinct options ->> 'table' as name, table_name as of from tabloom.fields where database_id = $1 and kind = 'cell' and table_name = any($2)`, [this.#database, rows.map((d) => d.name)])
    return [...rows, ...details.map(({ name, of }) => ({ ...rows.find((d) => d.name === of)!, name, of }))]
  }

  /** 目前這個人看不到的草稿。共用的金鑰不屬於任何人，所以都看不到。 */
  async closedDrafts() {
    const all = await this.drafts()
    return { all, closed: new Set(all.filter((d) => this.forEveryone || this.#key !== null || !d.open.includes(String(this.#user))).map((d) => d.name)) }
  }

  async addDraft(table: string, user: string, guests: string[] = [], keys: string[] = []) {
    await this.#db.query('insert into tabloom.drafts (database_id, table_name, user_id, guests, keys) values ($1, $2, $3, $4, $5)', [this.#database, table, user, guests, keys])
  }
  async setGuests(table: string, guests: string[]) { await this.#db.query('update tabloom.drafts set guests = $3 where database_id = $1 and table_name = $2', [this.#database, table, guests]) }
  async publishDraft(table: string) { await this.#db.query('delete from tabloom.drafts where database_id = $1 and table_name = $2', [this.#database, table]) }

  /** tabloom 建立的每一個帳號：同事的、群組的與給其他程式的。 */
  async roles(): Promise<Managed[]> {
    const { rows } = await this.#db.query<Managed>(
      `select u.id::text as user, u.email, m.username, m.access from tabloom.members m join tabloom.users u on u.id = m.user_id where m.database_id = $1 and m.access is not null and m.username is not null
       union all select '${GROUP}' || s.id, '群組「' || g.name || '」', s.username, s.access from tabloom.shares s join tabloom.groups g on g.id = s.group_id where s.database_id = $1
       union all select '${ACCOUNT}' || a.id, '帳號「' || a.name || '」', a.username, case when d.state = 'active' then a.access else 'view' end from tabloom.accounts a join tabloom.databases d on d.id = a.database_id where a.database_id = $1`, [this.#database])
    return rows
  }

  /** 這張表對誰有限制，照現在實際的樣子：還是草稿時，看不到的人就是整張藏起來。要改設定或搬設定時用 savedLimits。 */
  async limits(table: string) {
    const saved = await this.savedLimits(table), draft = (await this.drafts()).find((d) => d.name === table)
    if (!draft) return saved
    const roles = (await this.roles()).filter((r) => !saved.some((l) => l.user === r.user)).map((r) => ({ ...r, limit: HIDDEN }))
    return [...saved, ...roles].flatMap((l) => (!draft.open.includes(l.user) ? [{ ...l, limit: HIDDEN }] : l.limit === HIDDEN ? [] : [l]))
  }

  /** 設定裡存的限制；草稿變成正式之後才會照它。 */
  async savedLimits(table: string) {
    const { rows } = await this.#db.query<Managed & { limit: RowLimit }>(
      `select * from (select l.user_id::text as user, u.email, m.username, m.access, l.config as limit
         from tabloom.limits l join tabloom.members m using (database_id, user_id) join tabloom.users u on u.id = l.user_id
        where l.database_id = $1 and l.table_name = $2 and m.access is not null and m.username is not null
       union all select '${KEY}' || id, '金鑰「' || name || '」', username, 'view', limits -> $2 from tabloom.keys where database_id = $1 and limits ? $2
       union all select '${GROUP}' || s.id, '群組「' || g.name || '」', s.username, s.access, s.limits -> $2 from tabloom.shares s join tabloom.groups g on g.id = s.group_id where s.database_id = $1 and s.limits ? $2
       union all select '${ACCOUNT}' || a.id, '帳號「' || a.name || '」', a.username, case when d.state = 'active' then a.access else 'view' end, case when coalesce(v.config -> 'closed', '[]') ? ('${ACCOUNT}' || a.id) then $3::jsonb else ${SEALED} end from tabloom.accounts a join tabloom.databases d on d.id = a.database_id
         join tabloom.views v on v.database_id = a.database_id and v.kind = 'base' and v.table_name = $2 where a.database_id = $1 and (coalesce(v.config -> 'closed', '[]') ? ('${ACCOUNT}' || a.id) or ${HAS_SEALED})) l order by email`, [this.#database, table, HIDDEN])
    return rows
  }

  /** 哪些表格有人只看得到部分的欄位；多半沒有，結構改變時就不必往下查。 */
  async columnLimited() {
    const { rows } = await this.#db.query<{ name: string }>(
      `select table_name as name from tabloom.limits where database_id = $1 and config ? 'columns'
       union select t.key from tabloom.keys, jsonb_each(limits) t where database_id = $1 and t.value ? 'columns'
       union select t.key from tabloom.shares, jsonb_each(limits) t where database_id = $1 and t.value ? 'columns'
       union select v.table_name from tabloom.views v where v.database_id = $1 and v.kind = 'base' and ${HAS_SEALED} and exists (select from tabloom.accounts a where a.database_id = $1)`, [this.#database])
    return rows.map((r) => r.name)
  }

  /** 這個資料庫所有權限用到的條件。 */
  async limitFilters() {
    const { rows } = await this.#db.query<{ filters: RowLimit['filters'] | null }>(
      `select config -> 'filters' as filters from tabloom.limits where database_id = $1
       union all select t.value -> 'filters' from tabloom.keys, jsonb_each(limits) t where database_id = $1
       union all select t.value -> 'filters' from tabloom.shares, jsonb_each(limits) t where database_id = $1
       union all select config -> 'filters' from tabloom.past_limits where database_id = $1`, [this.#database])
    return rows.map((r) => r.filters ?? [])
  }

  /** 名稱或選項改了，移除的同事與金鑰收起來的條件不會跟著改，記下不能照用。 */
  async outdate(names: string[]) { await outdate(this.#db, this.#database, names) }

  /** 這個人現在的限制，看不到的草稿算整張藏起來。要改設定或搬設定時用 savedLimitsOf。 */
  async limitsOf(user: string) {
    const saved = await this.savedLimitsOf(user), closed = (await this.drafts()).filter((d) => !d.open.includes(user)).map((d) => d.name)
    return [...saved.filter((l) => !closed.includes(l.name)), ...closed.map((name) => ({ name, match: 'all' as const, filters: [], hidden: true, columns: {} as Record<string, ColumnLimit> }))]
  }

  /** 設定裡存的。透過群組進來的同事，照群組的限制。 */
  async savedLimitsOf(user: string) {
    if (user.startsWith(ACCOUNT)) {
      const { rows } = await this.#db.query<{ name: string; hidden: boolean; limit: RowLimit | null }>(
        `select v.table_name as name, coalesce(v.config -> 'closed', '[]') ? $2 as hidden, ${SEALED} as "limit" from tabloom.views v where v.database_id = $1 and v.kind = 'base' and (coalesce(v.config -> 'closed', '[]') ? $2 or ${HAS_SEALED})`, [this.#database, user])
      return rows.map(({ name, hidden, limit }) => ({ name, match: 'all' as const, filters: [], hidden, columns: (hidden ? null : limit?.columns) ?? {} as Record<string, ColumnLimit> }))
    }
    const from = sharedIn(user)
    const { rows } = await this.#db.query<{ name: string; limit: RowLimit }>(from
      ? `select t.key as name, t.value as limit from tabloom.${from}, jsonb_each(limits) t where database_id = $1 and id = $2`
      : `select table_name as name, config as limit from tabloom.limits where database_id = $1 and user_id = $2
         union all select t.key, t.value from tabloom.members m join tabloom.shares s on s.id = m.share_id, jsonb_each(s.limits) t where m.database_id = $1 and m.user_id = $2`, [this.#database, idOf(user)])
    return rows.map(({ name, limit }) => ({ name, match: limit.match, filters: limit.filters, hidden: !!limit.hidden, columns: limit.columns ?? {} }))
  }

  /** 給 AI 與其他系統的金鑰用的角色。 */
  async keyRoles() {
    const { rows } = await this.#db.query<{ username: string }>('select username from tabloom.keys where database_id = $1', [this.#database])
    return rows.map((r) => r.username)
  }

  /** 目前這個人可以調整的表格與它的編號。 */
  /** 這個資料庫的管理者在 PostgreSQL 的帳號。 */
  async keeper() {
    const { rows: [r] } = await this.#db.query<{ name: string | null }>(
      'select coalesce(s.username, m.username) as name from tabloom.databases d join tabloom.members m on m.database_id = d.id and m.user_id = d.owner_id left join tabloom.shares s on s.id = m.share_id where d.id = $1', [this.#database])
    return r?.name ?? null
  }

  async managed() {
    const { rows } = await this.#db.query<{ name: string; oid: string }>(
      'select table_name as name, table_oid::text as oid from tabloom.managers where database_id = $1 and user_id = $2', [this.#database, this.#user])
    return new Map(rows.map((r) => [r.name, r.oid]))
  }

  async manages(user: string, table: string) {
    if (sharedIn(user) || user.startsWith(ACCOUNT)) return false
    return !!(await this.#db.query('select from tabloom.managers where database_id = $1 and user_id = $2 and table_name = $3', [this.#database, user, table])).rowCount
  }

  async addManager(table: string, oid: string | number, user: string) {
    await this.#db.query(`insert into tabloom.managers values ($1, $2, $3, $4)
      on conflict (database_id, table_name) do update set user_id = excluded.user_id, table_oid = excluded.table_oid`, [this.#database, user, table, oid])
  }

  /** 目前這個人或這把金鑰在各張表的限制。 */
  async myLimits() {
    const mine = await this.limitsOf(this.#key === null ? this.#user : KEY + this.#key)
    if (!mine.some((l) => l.filters.some((f) => f.op === 'isMe'))) return new Map(mine.map((l) => [l.name, l]))
    // 「是他本人」先換成是誰，新增時才填得出來。
    const { rows: [me] } = await this.#db.query<{ email: string }>('select email from tabloom.users where id = $1', [this.#user])
    return new Map(mine.map((l) => [l.name, { ...l, filters: l.filters.map((f) => (f.op === 'isMe' && me ? { ...f, value: me.email.toLowerCase() } : f)) }]))
  }

  async saveLimit(table: string, user: string, { columns: chosen, ...rest }: RowLimit) {
    // 看不到原文的人，也看不到 AI 從原文產生的欄位。寫進設定，之後不再由 AI 更新時才不會又看得到。
    const made = chosen && Object.keys(chosen).length ? (await this.projections()).filter((p) => p.table === table && Object.hasOwn(chosen, p.field)).flatMap((p) => p.outputs) : []
    const columns = made.length ? { ...chosen, ...Object.fromEntries(made.map((o) => [o.name, 'hide' as const])) } : chosen
    const limit: RowLimit = { ...rest, ...(!rest.hidden && columns && Object.keys(columns).length && { columns }) }
    const kept = limit.hidden || limit.filters.length || limit.columns
    // 給其他程式的帳號只有看得到與看不到；看不到哪幾欄，照標成機密的。
    if (user.startsWith(ACCOUNT)) {
      const { rows: [v] } = await this.#db.query<{ closed: string[] }>(`select coalesce(config -> 'closed', '[]') as closed from tabloom.views where database_id = $1 and table_name = $2 and kind = 'base'`, [this.#database, table])
      const others = v?.closed.filter((u) => u !== user) ?? []
      return void (await this.#saveBase(table, { closed: limit.hidden ? [...others, user] : others }))
    }
    const at = sharedIn(user)
    if (at) {
      await this.#db.query(`update tabloom.${at} set limits = (limits - $3) ${kept ? '|| jsonb_build_object($3::text, $4::jsonb)' : ''} where database_id = $1 and id = $2`,
        [this.#database, idOf(user), table, ...(kept ? [limit] : [])])
      // 群組裡的人建立的表也能限制整個群組看；限制之後改由管理者負責，他才不會看得比別人多。
      if (kept && at === 'shares') await this.#db.query('delete from tabloom.managers x using tabloom.members m where x.database_id = $1 and x.table_name = $3 and m.database_id = $1 and m.user_id = x.user_id and m.share_id = $2', [this.#database, idOf(user), table])
      return
    }
    await this.#db.query('delete from tabloom.limits where database_id = $1 and user_id = $2 and table_name = $3', [this.#database, user, table])
    if (kept) await this.#db.query('insert into tabloom.limits values ($1, $2, $3, $4)', [this.#database, user, table, limit])
  }

  /** 負責的人已經不是成員時，由管理者負責。 */
  async checks() {
    const { rows } = await this.#db.query<{ table: string } & NonNullable<Table['check']>>(
      `select c.table_name as table, c.every, w.email as who, c.at, b.email as by, w.id = $2 as mine
         from tabloom.checks c join tabloom.databases d on d.id = c.database_id
         join tabloom.users w on w.id = coalesce((select m.user_id from tabloom.members m join tabloom.users u on u.id = m.user_id left join tabloom.shares s on s.id = m.share_id where m.database_id = d.id and m.user_id = c.user_id and u.active and coalesce(s.access, m.access) is distinct from 'view'), d.owner_id)
         left join tabloom.users b on b.id = c.by_id
        where c.database_id = $1`, [this.#database, this.#user])
    return rows
  }

  /** 還沒到期的告示。 */
  async signs() {
    const { rows } = await this.#db.query<{ table: string; instead: string | null } & Omit<Sign, 'instead'>>(
      `select s.table_name as table, s.text, s.until::text, to_json(s.ends) #>> '{}' as ends, s.instead, to_json(s.at) #>> '{}' as at, u.email as by
         from tabloom.signs s left join tabloom.users u on u.id = s.user_id where s.database_id = $1 and s.ends > now()`, [this.#database])
    return rows
  }

  /** 貼到那一天結束，照貼的人的時區算。只改日期的不算新貼的，訂閱的人不會再收到一次。 */
  async saveSign(table: string, oid: number, { text, until, instead }: SignInput, timeZone: string) {
    await this.#db.query(
      `insert into tabloom.signs (database_id, table_name, text, until, ends, instead, user_id, table_oid)
       values ($1, $2, $3, $4::date, ($4::date + 1)::timestamp at time zone $5, $6, $7, $8)
       on conflict (database_id, table_name) do update set text = excluded.text, until = excluded.until, ends = excluded.ends, instead = excluded.instead, user_id = excluded.user_id, table_oid = excluded.table_oid,
         at = case when signs.text = excluded.text and signs.instead is not distinct from excluded.instead and signs.ends > now() then signs.at else now() end`,
      [this.#database, table, text, until, timeZone, instead ?? null, this.#user, oid])
  }

  async removeSign(table: string) {
    await this.#db.query('delete from tabloom.signs where database_id = $1 and table_name = $2', [this.#database, table])
  }

  async asks() {
    const { rows } = await this.#db.query<{ table: string } & Ask>(
      `select a.id::text, a.table_name as table, a.field_name as field, a.message, u.email as by
         from tabloom.asks a left join tabloom.users u on u.id = a.user_id where a.database_id = $1`, [this.#database])
    return rows
  }

  /** 能修改這張表的成員。 */
  async checkers(table: string) {
    const { rows } = await this.#db.query<{ id: string; email: string }>(
      `select u.id::text, u.email from tabloom.members m join tabloom.users u on u.id = m.user_id left join tabloom.shares s on s.id = m.share_id
        where m.database_id = $1 and u.active and coalesce(s.access, m.access) is distinct from 'view' and coalesce(s.limits ? $2, false) = false
          and not exists (select from tabloom.limits l where l.database_id = m.database_id and l.user_id = m.user_id and l.table_name = $2)
        order by u.email`, [this.#database, table])
    return rows
  }

  /** 自己負責的，設定的當下就算確認過；換人負責時保留上次的確認。 */
  async saveCheck(table: string, every: number, who: string, seen = true) {
    await this.#db.query(
      `insert into tabloom.checks (database_id, table_name, every, user_id, at, by_id)
       values ($1, $2, $3, $4, case when $4::bigint = $5::bigint and $3 < ${NEVER} then now() end, case when $4::bigint = $5::bigint and $3 < ${NEVER} and $6 then $5::bigint end)
       on conflict (database_id, table_name) do update set every = excluded.every, user_id = excluded.user_id, at = coalesce(checks.at, excluded.at), by_id = case when checks.at is null then excluded.by_id else checks.by_id end`, [this.#database, table, every, who, this.#user, seen])
  }

  async confirm(table: string) {
    return !!(await this.#db.query('update tabloom.checks set at = now(), by_id = $3 where database_id = $1 and table_name = $2', [this.#database, table, this.#user])).rowCount
  }

  async views(table?: string) {
    const { rows } = await this.#db.query<Omit<View, 'kind' | 'mine'> & { kind: ViewKind | 'base'; table_name: string; owner: string | null }>(
      `select id::text, table_name, kind, name, config, owner::text, (select t.hour from tabloom.teams t where t.view_id = v.id) as teams,
        (select json_build_object('every', s.every, 'day', s.day, 'hour', s.hour) from tabloom.deliveries s where s.view_id = v.id) as delivery from tabloom.views v
        where database_id = $1 and ($2::text is null or table_name = $2) order by v.id`, [this.#database, table ?? null])
    return rows
  }

  async saveField(table: string, field: string, kind: FieldKind, options: string[] = []) {
    await this.#db.query('delete from tabloom.fields where database_id = $1 and table_name = $2 and field_name = $3', [this.#database, table, field])
    if (kind === 'longtext' || kind === 'select' || kind === 'multi' || kind === 'person' || kind === 'image' || kind === 'file') {
      await this.#db.query('insert into tabloom.fields (database_id, table_name, field_name, kind, options) values ($1, $2, $3, $4, $5)',
        [this.#database, table, field, kind, JSON.stringify(options)])
    }
  }

  async renameField(table: string, from: string, to: string) {
    await this.#db.query('insert into tabloom.renames (database_id, table_name, field_name, name) values ($1, $2, $3, $4)', [this.#database, table, from, to])
    await this.saveField(table, to, 'text')
    await this.#db.query('update tabloom.fields set field_name = $4 where database_id = $1 and table_name = $2 and field_name = $3', [this.#database, table, from, to])
    await this.rewriteViews(table, from, to)
  }

  async saveComputed(table: string, field: string, saved: Exclude<SavedField, { options: string[] }>) {
    await this.#db.query(`insert into tabloom.fields (database_id, table_name, field_name, kind, options) values ($1, $2, $3, $4, $5)
                          on conflict (database_id, table_name, field_name) do update set kind = excluded.kind, options = excluded.options`,
      [this.#database, table, field, saved.kind, JSON.stringify(saved.options)])
  }

  /** 明細表或它的欄位改名後，攤開的欄位要找得到新的名稱。 */
  async renameCells(change: (cell: Cell) => Cell) {
    for (const [table, fields] of await this.fields()) {
      for (const [name, f] of fields) {
        const next = f.kind === 'cell' && change(f.options)
        if (next && next !== f.options) await this.saveComputed(table, name, { kind: 'cell', options: next })
      }
    }
  }

  /** 沒人用、已經封存，或說好一直留著的表。 */
  async uses() {
    const { rows } = await this.#db.query<TableUse>(`${USES} where t.database_id = $1 and (t.keep or t.asked_at is not null or t.archived_at is not null)`, [this.#database])
    return new Map(rows.map((r) => [r.name, { ...r, mine: r.keeper === String(this.#user) }]))
  }

  /** 左側清單的分組。只給看得到的表，所以整組都看不到的人不會知道有這一組。 */
  async groups(tables: Pick<Table, 'name' | 'practice'>[]): Promise<Record<string, string>> {
    const { rows } = await this.#db.query<{ table: string; name: string | null }>('select table_name as table, name from tabloom.table_groups where database_id = $1', [this.#database])
    const saved = new Map(rows.map((r) => [r.table, r.name]))
    return Object.fromEntries(tables.flatMap(({ name, practice }) => {
      const group = saved.has(name) ? saved.get(name) : name.startsWith(SAMPLE_PREFIX) ? SAMPLE_GROUP : practice ? PRACTICE_GROUP : null
      return group ? [[name, group]] : []
    }))
  }

  async saveGroup(tables: string[], group: string | null) {
    await this.#db.query(`insert into tabloom.table_groups (database_id, table_name, name) select $1, t, $3 from unnest($2::text[]) t
      on conflict (database_id, table_name) do update set name = excluded.name`, [this.#database, tables, group])
  }

  async forgetTable(table: string) {
    for (const t of ['fields', 'views', 'limits', 'managers', 'checks', 'asks', 'reports', 'gates', 'proposals', 'automations', 'notices', 'plans', 'table_groups', 'signs', 'table_use', 'drafts', 'projections', 'program_tables', 'made_tables']) {
      await this.#db.query(`delete from tabloom.${t} where database_id = $1 and table_name = $2`, [this.#database, table])
    }
    for (const t of ['keys', 'shares']) await this.#db.query(`update tabloom.${t} set limits = limits - $2 where database_id = $1 and limits ? $2`, [this.#database, table])
    await this.#db.query('update tabloom.signs set instead = null where database_id = $1 and instead = $2', [this.#database, table])
    await this.#eachTile((t) => (t.table === table ? null : t))
    await this.#eachAutomation((_, c) => (c.create?.table === table ? `「${table}」已經刪除` : c))
    await this.#eachAcross((c) => renameTableIn(c, table, null))
    await renameMeasuredTable(this.#db, this.#database, table, null)
  }

  async renameTable(from: string, to: string) {
    await this.forgetTable(to)
    await this.#db.query('insert into tabloom.renames (database_id, table_name, name) values ($1, $2, $3)', [this.#database, from, to])
    for (const t of ['fields', 'views', 'limits', 'managers', 'checks', 'asks', 'reports', 'gates', 'proposals', 'automations', 'notices', 'plans', 'table_groups', 'signs', 'table_use', 'drafts', 'projections', 'program_tables', 'made_tables']) {
      await this.#db.query(`update tabloom.${t} set table_name = $3 where database_id = $1 and table_name = $2`, [this.#database, from, to])
    }
    for (const t of ['keys', 'shares']) await this.#db.query(`update tabloom.${t} set limits = (limits - $2) || jsonb_build_object($3::text, limits -> $2) where database_id = $1 and limits ? $2`, [this.#database, from, to])
    await this.#db.query('update tabloom.signs set instead = $3 where database_id = $1 and instead = $2', [this.#database, from, to])
    // 程式還會用原本的名稱來寫。
    await this.#db.query('update tabloom.program_tables set was = array_append(array_remove(array_remove(was, $2), $3), $2) where database_id = $1 and table_name = $3', [this.#database, from, to])
    await this.#eachTile((t) => (t.table === from ? { ...t, table: to } : t))
    await this.#eachAutomation((_, c) => (c.create?.table === from ? { ...c, create: { ...c.create, table: to } } : c))
    await this.#eachAcross((c) => renameTableIn(c, from, to))
    await renameMeasuredTable(this.#db, this.#database, from, to)
  }

  /** 欄位改名（to 有值）或刪除（to 為 null）後，同步更新檢視裡的引用。 */
  async rewriteViews(table: string, from: string, to: string | null) {
    await renameGated(this.#db, this.#database, table, from, to)
    await followPlans(this.#db, this.#database, table, from, to)
    await this.#renameProjected(table, from, to)
    await followPrograms(this.#db, this.#database, table, from, to)
    await renameMeasuredField(this.#db, this.#database, table, from, to)
    await this.#db.query(to === null ? 'delete from tabloom.asks where database_id = $1 and table_name = $2 and field_name = $3 and $4::text is null'
      : 'update tabloom.asks set field_name = $4 where database_id = $1 and table_name = $2 and field_name = $3', [this.#database, table, from, to])
    const swap = <T extends { field: string; than?: { field: string } }>(items: T[]) =>
      items.flatMap((i) => (!uses(i, (f) => f === from) ? [i] : to === null ? [] : [{ ...i, ...(i.field === from && { field: to }), ...(i.than?.field === from && { than: { field: to } }) }]))
    const names = (items: string[]) => items.flatMap((f) => (f !== from ? [f] : to === null ? [] : [to]))
    const keys = <T>(items?: Record<string, T>) => items && Object.fromEntries(
      Object.entries(items).flatMap(([f, v]) => (f !== from ? [[f, v]] : to === null ? [] : [[to, v]])))
    await this.#eachView(table, (c) => ({
      ...withFilters(c, swap(c.filters)), sorts: swap(c.sorts),
      hidden: names(c.hidden),
      by: c.by === from ? to ?? undefined : c.by,
      // 外層的欄位刪掉了，就由內層接手。
      group: c.group !== from ? c.group : to ?? (c.subgroup !== from ? c.subgroup : undefined),
      subgroup: c.subgroup === from ? to ?? undefined : c.group === from && to === null ? undefined : c.subgroup,
      order: c.order && names(c.order),
      widths: keys(c.widths),
      totals: keys(c.totals),
      looks: keys(c.looks),
      sealed: c.sealed && names(c.sealed),
      // 少了一個條件會標到不該標的，整個顏色拿掉。
      marks: c.marks && swap(c.marks).flatMap((m) => { const and = m.and && swap(m.and); return and?.length === m.and?.length ? [and ? { ...m, and } : m] : [] }),
      // 只剩一欄就不必寫在一起了。
      sets: c.sets?.map((s) => ({ ...s, parts: s.parts.flatMap((p) => names([p.field]).map((field) => ({ ...p, field }))) })).filter((s) => s.parts.length > 1),
      timeline: c.timeline && Object.fromEntries(Object.entries(c.timeline).flatMap(([k, f]) => (f !== from ? [[k, f]] : to === null ? [] : [[k, to]]))),
      chart: c.chart && {
        ...c.chart, also: c.chart.also && names(c.chart.also), split: c.chart.split === from ? to ?? undefined : c.chart.split,
        total: c.chart.total?.field !== from ? c.chart.total : to === null ? undefined : { ...c.chart.total, field: to },
      },
      // 列或欄的欄位刪掉了就排不出來，畫面會請人重新選。
      wide: c.wide && (to === null && (c.wide.column === from || c.wide.rows.join() === from) ? undefined : { ...c.wide, rows: names(c.wide.rows), column: c.wide.column === from ? to! : c.wide.column, cells: names(c.wide.cells), sheet: c.wide.sheet === from ? to ?? undefined : c.wide.sheet }),
      form: c.form && { ...withRules(c.form, renameRules(c.form, (name) => (name === from ? to : name))), fields: names(c.form.fields), required: names(c.form.required) },
      anyone: c.anyone?.flatMap((a) => names([a.name]).map((name) => ({ ...a, name }))),
    }))
    await this.#eachTile((t) => {
      if (t.table !== table) return t
      if (t.fields?.includes(from)) { const fields = names(t.fields); return { ...t, fields: fields.length ? fields : undefined } }
      if (t.total?.field !== from && t.during?.field !== from) return t
      return to === null ? null : { ...t, ...(t.total?.field === from && { total: { ...t.total, field: to } }), ...(t.during?.field === from && { during: { ...t.during, field: to } }) }
    })
    // 少了一個條件或一欄會做錯事，所以刪除時整個停下來。
    await this.#eachAutomation((source, c) => {
      const here = source === table, there = c.create?.table === table
      const used = (here && (c.filters.some((f) => uses(f, (x) => x === from)) || c.notify?.fields.includes(from) || c.send?.fields.includes(from) || c.create?.values.some((v) => v.from === from))) || (there && c.create!.values.some((v) => v.field === from))
      if (!used) return c
      if (to === null) return `用到的欄位「${from}」已經刪除`
      return { ...c, ...(here && { filters: swap(c.filters) }), ...(here && c.notify && { notify: { ...c.notify, fields: names(c.notify.fields) } }), ...(here && c.send && { send: { fields: names(c.send.fields) } }),
        ...(c.create && { create: { ...c.create, values: c.create.values.map((v) => ({ ...v, ...(there && v.field === from && { field: to }), ...(here && v.from === from && { from: to }) })) } }) }
    })
    await this.#eachAcross((c, base) => renameFieldIn(c, base, table, from, to))
    // 算式用到的欄位要先改掉算式才能刪除，所以這裡只會是改名。
    for (const [field, saved] of to === null ? [] : (await this.fields()).get(table) ?? []) {
      if (saved.kind === 'lookup' && saved.options.link === from) await this.saveComputed(table, field, { kind: 'lookup', options: { ...saved.options, link: to! } })
      if (saved.kind !== 'formula') continue
      const { first, steps, running, text, ...rest } = saved.options, at = (name: string) => (name === from ? to! : name)
      await this.saveComputed(table, field, { kind: 'formula', options: { ...rest, ...(text && { text: { ...text, ...(text.over && { over: at(text.over) }), parts: text.parts.map((p) => (p.field === from ? { field: to! } : p)) } }), ...(running && { running: { ...running, by: at(running.by), ...(running.each && { each: at(running.each) }) } }), first: first === from ? to! : first, steps: steps.map((s) => (s.field === from ? { ...s, field: to! } : s)) } })
    }
    // 用到這個欄位的限制要先移除才能刪除欄位，所以這裡只會是改名。看不到與遮住的欄位由 keepColumns 處理。
    for (const { user, limit } of to === null ? [] : await this.savedLimits(table)) await this.saveLimit(table, user, { ...limit, filters: swap(limit.filters) })
  }

  /** 拆成另一張表之後，表單改問連結的那一欄，搬走的欄位不再問。 */
  async splitForms(table: string, by: string, link: string, moved: string[]) {
    const names = (fields: string[]) => [...new Set(fields.map((f) => (f === by ? link : f)))].filter((f) => f === link || !moved.includes(f))
    await this.#eachView(table, (c) => (c.form ? { ...c, form: { ...withRules(c.form, renameRules(c.form, (name) => (name === by ? link : moved.includes(name) ? null : name))), fields: names(c.form.fields), required: names(c.form.required) } } : c))
  }

  /** 拆開復原後，表單問的欄位也回到原本的。 */
  async restoreForms(table: Pick<Table, 'name' | 'fields' | 'views'>, forms: { view: string; form: FormConfig }[]) {
    const unseen = unseenIn(table)
    for (const { id, config } of await this.views(table.name)) {
      const form = forms.find((f) => f.view === id)?.form
      const saved = config.form
      if (!form || !saved || !table.views.some((v) => v.id === id && v.kind === 'form')) continue
      // 他看不到的題目不會在 forms 裡，留在原本的位置。
      const merge = (was: string[], next: string[]) => mergeOrder(was, next.filter((f) => !unseen(f)), unseen)!
      await this.updateView(id, { config: { ...config, form: { ...withRules(form, mergeRules(saved, form, unseen)), fields: merge(saved.fields, form.fields), required: merge(saved.required, form.required) } } })
    }
  }

  /** 換了類型之後，舊的篩選條件、顯示方式與上色多半不再適用，直接移除。 */
  async dropFilters(table: string, field: string) {
    await planKept(this.#db, this.#database, table, field)
    await this.#eachAcrossFilter(table, field, (filters, name) => filters.filter((f) => !uses(f, (x) => x === name)))
    await this.#eachView(table, (c) => ({
      ...withFilters(c, c.filters.filter((f) => !uses(f, (x) => x === field))),
      looks: c.looks && Object.fromEntries(Object.entries(c.looks).filter(([f]) => f !== field)),
      marks: c.marks?.filter((m) => !marked(m, (x) => x === field)),
      chart: c.chart && { ...c.chart, ...(c.chart.total?.field === field && { total: undefined }), ...(c.chart.also && { also: c.chart.also.filter((f) => f !== field) }) },
    }))
  }

  /** 文字改成連結之後，名稱的比對仍然適用，只移除連結沒有的條件。 */
  async keepLinkFilters(table: string, field: string, kind: 'link' | 'links' | 'text') {
    await planKept(this.#db, this.#database, table, field)
    await this.#eachAcrossFilter(table, field, (filters, name) => filters.filter((f) => f.field !== name || OPS[kind].includes(f.op)))
    await this.#eachView(table, (c) => withFilters(c, c.filters.filter((f) => f.field !== field || OPS[kind].includes(f.op))))
  }

  /** 「報告」放得下每張表的圖與數字，所以要找過全部的檢視；null 是拿掉。 */
  async #eachTile(change: (tile: Tile) => Tile | null) {
    for (const { id, config } of await this.views()) {
      if (!config.tiles) continue
      const tiles = config.tiles.flatMap((t) => change(t) ?? [])
      if (JSON.stringify(tiles) !== JSON.stringify(config.tiles)) await this.updateView(id, { config: { ...config, tiles } })
    }
  }

  /** 自動化可能新增到別張表，所以要找過全部的。回傳文字表示不能再用，寫下原因並停下來。 */
  async #eachAutomation(change: (table: string, config: AutomationConfig) => AutomationConfig | string) {
    const { rows } = await this.#db.query<{ id: string; table: string; config: AutomationConfig }>('select id::text, table_name as table, config from tabloom.automations where database_id = $1', [this.#database])
    for (const { id, table, config } of rows) {
      const next = change(table, config)
      if (typeof next === 'string') await this.#db.query('update tabloom.automations set active = false, error = $2 where id = $1', [id, next])
      else if (next !== config) await this.#db.query('update tabloom.automations set config = $2 where id = $1', [id, next])
    }
  }

  /** 自動化用到的條件與固定內容，改名時要跟著改。 */
  async automationFilters() {
    const { rows } = await this.#db.query<{ config: AutomationConfig }>('select config from tabloom.automations where database_id = $1', [this.#database])
    return rows.map(({ config: c }): Filter[] => [...c.filters, ...(c.create?.values ?? []).flatMap((v) => (v.value === undefined ? [] : [{ field: v.field, op: 'is' as const, value: v.value }]))])
  }

  /** 跨表畫面用得到每張表的欄位，所以也要找過全部的檢視。 */
  async #eachAcross(change: (config: AcrossConfig, base: string) => AcrossConfig) {
    for (const { id, table_name, config } of await this.views()) {
      const across = config.across && change(config.across, table_name)
      if (across && across !== config.across) await this.updateView(id, { config: { ...config, across } })
    }
  }

  /** 跨表畫面裡，用到這個欄位的條件一起改；any 是符合任一項。 */
  async #eachAcrossFilter(table: string, field: string, change: (filters: Filter[], field: string, any: boolean) => Filter[]) {
    const { rows } = await this.#db.query<{ any: boolean }>(`select exists (select from tabloom.views where database_id = $1 and kind = 'across') as any`, [this.#database])
    if (!rows[0]!.any) return
    await this.#eachAcross((config, base) => {
      const at = (c: AcrossConfig['columns'][number]) => (c.path.at(-1)?.table ?? base) === table
      const next = {
        ...config, filters: config.columns.filter((c) => at(c) && c.field === field && !c.op).reduce((all, c) => change(all, c.id, config.match === 'any'), config.filters),
        columns: config.columns.map((c) => (c.only && at(c) ? { ...c, only: { ...c.only, filters: change(c.only.filters, field, c.only.match === 'any') } } : c)),
      }
      return JSON.stringify(next) === JSON.stringify(config) ? config : next
    })
  }

  async #eachView(table: string, change: (config: ViewConfig) => ViewConfig) {
    for (const view of await this.views(table)) {
      const config = change(view.config)
      if (config !== view.config) await this.updateView(view.id, { config })
    }
  }

  async createView(table: string, kind: ViewKind, name: string, config: ViewConfig, mine = false, /** 剛刪掉的那一個的編號；用回原本的，連結與報告裡的圖才接得回去。 */ was: string | null = null): Promise<View> {
    const { rows } = await this.#db.query<View>(
      `insert into tabloom.views (id, database_id, table_name, kind, name, config, owner) overriding system value
       select case when $7::bigint < n and not exists (select from tabloom.views where id = $7::bigint) then $7::bigint else n end, $1, $2, $3, $4, $5, $6
         from nextval(pg_get_serial_sequence('tabloom.views', 'id')) n returning id::text, kind, name, config`,
      [this.#database, table, kind, name, config, mine ? this.#user : null, was])
    return { ...rows[0]!, ...(mine && { mine }) }
  }

  /** 只有自己看得到的，改成大家都看得到；報告裡放的圖也一起，別人打開才不會缺一塊。 */
  async shareView(id: string) {
    await this.#db.query(`update tabloom.views v set owner = null where database_id = $2 and owner = $3
      and (id = $1 or id::text in (select t ->> 'view' from tabloom.views r, jsonb_array_elements(r.config -> 'tiles') t where r.id = $1))`, [id, this.#database, this.#user])
  }

  /** 內容改了名稱，篩選、提醒與上色的條件跟著改。merged 是併進原本就有的另一種。 */
  async followValues(table: string, field: string, names: ReadonlyMap<string, string>, merged = false) {
    await renameMeasuredValues(this.#db, this.#database, table, field, (items, name, match) => followFilters(items, name, names, merged && match))
    await this.#eachAcrossFilter(table, field, (filters, name, any) => followFilters(filters, name, names, merged && (any ? 'any' : 'all')))
    await this.#eachView(table, (c) => {
      const filters = followFilters(c.filters, field, names, merged && (c.match === 'all' ? 'all' : 'any'))
      const marks = c.marks && followFilters(c.marks, field, names, merged && 'any').map((m) => (m.and ? { ...m, and: followFilters(m.and, field, names, merged && 'all') } : m))
      const form = c.form && withRules(c.form, renameAnswers(c.form, field, names, merged))
      return JSON.stringify([filters, marks, form]) === JSON.stringify([c.filters, c.marks, c.form]) ? c : { ...c, filters, marks, ...(form && { form }) }
    })
    await this.#eachAutomation((source, c) => {
      const filters = source === table ? followFilters(c.filters, field, names, merged && (c.match === 'all' ? 'all' : 'any')) : c.filters
      const values = c.create?.table === table ? c.create.values.map((v) => (v.field === field && names.has(v.value ?? '') ? { ...v, value: names.get(v.value!)! } : v)) : c.create?.values
      return JSON.stringify([filters, values]) === JSON.stringify([c.filters, c.create?.values]) ? c : { ...c, filters, ...(c.create && { create: { ...c.create, values: values! } }) }
    })
  }

  /** 選項改名後，顏色與各種條件跟著改。 */
  async renameOptions(table: string, field: string, names: Map<string, string>) {
    const to = (o: string) => names.get(o) ?? o
    await this.followValues(table, field, names)
    await this.#eachView(table, (c) => (c.anyone ? { ...c, anyone: c.anyone.map((a) => (a.name === field && a.options ? { ...a, options: a.options.map(to) } : a)) } : c))
    await this.#eachView(table, (c) => {
      const colors = c.looks?.[field]?.colors
      return !colors ? c : {
        ...c,
        looks: { ...c.looks, [field]: { ...c.looks![field], colors: Object.fromEntries(Object.entries(colors).map(([o, i]) => [to(o), i])) } },
      }
    })
  }

  /** 欄位的顯示方式；沒有特別設定就不留。 */
  async saveLook(table: string, field: string, look: Look) {
    const looks = (await this.#base(table))?.looks
    const { [field]: _, ...rest } = looks ?? {}
    await this.#saveBase(table, { looks: Object.keys(look).length ? { ...rest, [field]: look } : rest })
  }

  /** 標成機密或取消；給其他程式的帳號也要重新設定權限（access/sealing.ts）。 */
  async saveSealed(table: string, field: string, on: boolean) {
    const others = ((await this.#base(table))?.sealed ?? []).filter((f) => f !== field)
    await this.#saveBase(table, { sealed: on ? [...others, field] : others })
  }

  /** 看不到的欄位的條件照舊，因為設定的人不知道它們存在。 */
  async saveMarks(table: Pick<Table, 'name' | 'fields'>, marks: Mark[], tables: Seen) {
    await this.#saveBase(table.name, { marks: [...marks, ...((await this.#base(table.name))?.marks ?? []).filter(blindMark(table, tables))] })
  }

  /** 看不到的那幾段接在原本的後面，不然別人的格子會少一段。有看不到的那幾組，沒送來也留著：他不知道自己拿掉了什麼。 */
  async saveSets(table: Pick<Table, 'name' | 'fields'>, sets: FieldSet[]) {
    const unseen = unseenIn(table), partly = ((await this.#base(table.name))?.sets ?? []).filter((s) => s.parts.some((p) => unseen(p.field)))
    const next = sets.map((s) => { const had = partly.find((r) => r.id === s.id); return had ? { ...s, name: s.name || had.name, parts: [...s.parts, ...had.parts.filter((p) => unseen(p.field))] } : s })
    // 一欄只能在一組裡，他剛放進別組的就從原本那組拿掉。
    const used = new Set(next.flatMap((s) => s.parts.map((p) => p.field))), rest = partly.filter((r) => !sets.some((s) => s.id === r.id)).map((r) => ({ ...r, parts: r.parts.filter((p) => !used.has(p.field)) }))
    await this.#saveBase(table.name, { sets: [...next, ...rest].filter((s) => s.parts.length > 1) })
  }

  async #base(table: string) {
    return (await this.views(table)).find((v) => v.kind === 'base')?.config
  }

  /** 「全部資料」完整的排版，包含讀的人看不到的欄位。 */
  async layout(table: string): Promise<Arrangement> {
    const { order, widths, totals } = await this.#base(table) ?? {}
    return { order, widths, totals }
  }

  async saveLayout(table: string, layout: Arrangement) {
    await this.#saveBase(table, layout)
  }

  /** 記下哪幾筆是範本的範例。 */
  async saveSample(table: string, sample: Sample) { await this.#saveBase(table, { sample }) }

  /** 系統自己整理寬表做到哪裡（tidyWide.ts）。 */
  async tidied(table: string) { return (await this.#base(table))?.tidied }
  async saveTidied(table: string, tidied: Tidied) { await this.#saveBase(table, { tidied }) }
  /** 欄位重新建立時，從哪個編號換成哪個；新的接在後面。 */
  async saveRelaid(table: string, moved: [number, number][]) { await this.#saveBase(table, { relaid: [...(await this.#base(table))?.relaid ?? [], ...moved] }) }

  /** 標成已經刪除；null 是救回來。會新增資料到這張表的自動化跟著停下、恢復。 */
  async saveDeleted(table: string, deleted: Deleted | null) {
    if (deleted) {
      await this.#db.query(`update tabloom.automations set active = false, error = $3 where database_id = $1 and active and config #>> '{create,table}' = $2`, [this.#database, table, `「${deleted.name}」已經刪除`])
      return this.#saveBase(table, { deleted })
    }
    await this.#db.query(`update tabloom.automations a set active = true, error = null from tabloom.views v where a.database_id = $1 and v.database_id = $1 and v.table_name = $2 and v.kind = 'base'
      and not a.active and a.config #>> '{create,table}' = $2 and a.error = '「' || (v.config #>> '{deleted,name}') || '」已經刪除'`, [this.#database, table])
    await this.#db.query(`update tabloom.views set config = config - 'deleted' where database_id = $1 and table_name = $2 and kind = 'base'`, [this.#database, table])
  }

  /** 刪除、還沒過 7 天的表格，table 是它現在的名稱。 */
  async deleted() {
    const { rows } = await this.#db.query<{ d: Deleted; table: string }>(`select v.config -> 'deleted' as d, v.table_name as "table" from tabloom.views v where v.database_id = $1 and v.kind = 'base' and v.config ? 'deleted'`, [this.#database])
    return rows.map(({ d, table }) => ({ ...d, table }))
  }

  /** 每張表的範例；只有從範本建立的才有。 */
  async samples() {
    return new Map((await this.views()).flatMap((v) => (v.kind === 'base' && v.config.sample ? [[v.table_name, v.config.sample] as const] : [])))
  }

  /** 只換掉給的部分，欄寬、顯示方式與上色才不會互相蓋掉。 */
  async #saveBase(table: string, part: Partial<ViewConfig>) {
    await this.#db.query(
      `insert into tabloom.views (database_id, table_name, kind, name, config) values ($1, $2, 'base', '', $3)
       on conflict (database_id, table_name) where kind = 'base' do update set config = views.config || $4`,
      [this.#database, table, { ...emptyConfig(), ...part }, part])
  }

  async updateView(id: string, { name, config }: { name?: string; config?: ViewConfig }, /** 要不要開放照資料庫裡現在的，不照 config。 */ keepAnyone = false): Promise<View | undefined> {
    const { rows } = await this.#db.query<View>(
      `update tabloom.views set name = coalesce($3, name), config = case when $5 and $4::jsonb is not null then ($4::jsonb - 'anyone' - 'keeper') || jsonb_strip_nulls(jsonb_build_object('keeper', config -> 'keeper')) || case when config ? 'anyone' then jsonb_build_object('anyone', config -> 'anyone') else '{}' end else coalesce($4, config) end
        where id = $1 and database_id = $2 returning id::text, kind, name, config`, [id, this.#database, name ?? null, config ?? null, keepAnyone])
    return rows[0]
  }

  /** 開放或關閉；另外存，免得同時有人在改表單，把剛關掉的又打開。onlyOpen 是只更新還開著的。 */
  async setAnyone(id: string, agreed: AgreedField[] | null, onlyOpen = false) {
    await this.#db.query(`update tabloom.views set config = case when $3::jsonb is null then config - 'anyone' else jsonb_set(config, '{anyone}', $3::jsonb) end
      where id = $1 and database_id = $2 and (not $4 or config ? 'anyone')`, [id, this.#database, agreed && JSON.stringify(agreed), onlyOpen])
  }

  /** 記下這一樣是負責人還是管理者設定的。負責人設定的要在存之前先記，管理者的存好才拿掉，中間出錯時才會是比較嚴的那一種。 */
  async setKeeper(id: string, what: 'anyone' | 'teams' | 'delivery', on: boolean) {
    await this.#db.query(`update tabloom.views set config = case when $4 then jsonb_set(config, '{keeper}', coalesce(config -> 'keeper', '{}') || jsonb_build_object($3::text, true)) else config #- array['keeper', $3::text] end
      where id = $1 and database_id = $2 and ($4 or config ? 'keeper')`, [id, this.#database, what, on])
  }

  /** 每張表自己的設定（base）也存在一起，但不是檢視，不能當成檢視修改或刪除。 */
  async view(id: string) {
    const { rows } = await this.#db.query<{ table_name: string; kind: ViewKind; name: string; config: ViewConfig; mine: boolean }>(
      'select table_name, kind, name, config, owner is not null as mine from tabloom.views where id = $1 and database_id = $2 and kind <> \'base\' and (owner is null or owner = $3)', [id, this.#database, this.#user])
    return rows[0]
  }

  /** 刪掉的先記在這張表的設定裡，7 天內能放回來；太久的、太多的順便清掉。開放給大家填的連結不留，放回來要重新開放。 */
  async deleteView(id: string) {
    await this.#db.query(
      `with gone as (delete from tabloom.views where id = $1::bigint and database_id = $2 and kind <> 'base' returning id, table_name, kind, name, config, owner),
            item as (select table_name, jsonb_build_object('id', id::text, 'kind', kind, 'name', name, 'config', config - 'anyone', 'owner', owner::text, 'at', now()) as j from gone)
       insert into tabloom.views as v (database_id, table_name, kind, name, config) select $2, table_name, 'base', '', $3::jsonb || jsonb_build_object('goneViews', jsonb_build_array(j)) from item
       on conflict (database_id, table_name) where kind = 'base' do update set config = v.config || jsonb_build_object('goneViews', (excluded.config -> 'goneViews') || coalesce((
         select jsonb_agg(g order by n) from jsonb_array_elements(v.config -> 'goneViews') with ordinality x(g, n) where n < $4 and g ->> 'id' <> $1::bigint::text and (g ->> 'at')::timestamptz > now() - make_interval(days => $5)), '[]'))`,
      [id, this.#database, emptyConfig(), GONE_VIEWS, GONE_DAYS])
  }

  /** 7 天內刪除、還沒放回來的；別人只給自己看的不算。 */
  async goneViews(table: string) {
    const { rows } = await this.#db.query<{ g: GoneViewSaved }>(
      `select g from tabloom.views v, jsonb_array_elements(v.config -> 'goneViews') g where v.database_id = $1 and v.table_name = $2 and v.kind = 'base'
          and (g ->> 'at')::timestamptz > now() - make_interval(days => $4) and (g ->> 'owner' is null or g ->> 'owner' = $3)
          and not exists (select from tabloom.views n where n.id = (g ->> 'id')::bigint) order by g ->> 'at' desc`, [this.#database, table, String(this.#user), GONE_DAYS])
    return rows.map((r) => r.g)
  }
}
