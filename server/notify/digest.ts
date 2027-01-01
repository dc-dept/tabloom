import { withoutRefs } from '../../shared/row/pictures.ts'
import { BEFORE, clean, datesOf, goalText, isMoneyTile, noStars, spelled, usualTitle } from '../../shared/view/report.ts'
import { groupDigits, numberText } from '../../shared/row/look.ts'
import { emptyConfig, periodRange, type Clock, type Field, type Filter, type RowPage, type Table, type Tile, type View } from '../../shared/types.ts'
import { isPart } from '../../shared/access/seen.ts'
import { signsFor } from '../../shared/row/sign.ts'
import type { Catalog } from '../table/catalog.ts'
import type { Db } from '../db.ts'
import type { Line, Message } from './deliver.ts'
import { UserError } from '../errors.ts'
import { weekRange, type RowHistory } from '../row/history.ts'
import { chart, listRows, type Viewer } from '../row/rows.ts'

// 把報告與每週整理寫成幾行摘要。送出去以後 tabloom 就管不到誰看得到，所以平常只有數字，要不要列出名稱由設定的人決定。

export interface Target { db: Db; cat: Catalog; email: string }
export interface DigestOptions {
  clock: Clock
  /** 每一塊改算這段時間；沒有就照報告原本的。 */
  span?: string
  /** 也列出是哪幾筆的名稱。 */
  detail: boolean
  /** 好幾個人一起看的頻道，所以不分是誰負責。 */
  shared: boolean
  /** tabloom 裡這個資料庫的網址。 */
  home: string
}

const NAMES = 5, TOP = 3
const nameOf = (table: Table, r: RowPage['rows'][number]) => withoutRefs(String((table.labelField && (r.labels[table.labelField] ?? r.values[table.labelField])) || (table.partial && !table.labelField ? '名稱沒有公開' : '未命名')))
const day = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`

/** 看不到這份報告，或裡面的每一塊都看不到時是 null。 */
export async function reportDigest({ db, cat, email }: Target, id: string, options: DigestOptions): Promise<Message | null> {
  const { clock, home } = options
  const table = cat.tables.find((t) => t.views.some((v) => v.id === id)), view = table?.views.find((v) => v.id === id)
  if (!table || !view || view.kind !== 'overview') return null
  const viewer: Viewer = { email, clock }, tiles = view.config.tiles ?? []
  const lines: Line[] = []
  let lost = !!view.less
  for (const tile of tiles) {
    const t = cat.tables.find((x) => x.name === tile.table), v = tile.view === undefined ? undefined : t?.views.find((x) => x.id === tile.view)
    if (!t || (tile.view !== undefined && !v)) continue
    // 少了條件的數字會誤導，和畫面上一樣不列。
    if (v?.loose) { lost = true; continue }
    lines.push(...await tileLines(db, cat, t, v, tile, tiles, viewer, options).catch((e): Line[] => {
      if (!(e instanceof UserError)) throw e
      return [{ text: tile.title ?? usualTitle(t, v, tile.total), note: '這次讀不到' }]
    }))
  }
  if (!lines.length) return null
  const note = view.config.note?.trim()
  // 正在盤點、還沒定案的數字送出去之後收不回來，所以告示放在最前面。
  const seen = new Set<string>()
  const signs = tiles.flatMap((tile) => { const t = cat.tables.find((x) => x.name === tile.table); return t ? signsFor(t, cat.tables) : [] })
    .filter((s) => !seen.has(s.table) && seen.add(s.table)).map((s): Line => ({ text: `注意：「${s.table}」${s.sign.text}` }))
  // 每個人收到的照他自己看得到的算，轉寄出去就看不出來，所以寫在信裡。
  const narrow = tiles.some((tile) => { const t = cat.tables.find((x) => x.name === tile.table); return t && (t.limit || (tile.total && t.fields.some((f) => f.name === tile.total!.field && isPart(t, f, cat.tables)))) })
  const partial: Line[] = [...(narrow ? [{ text: '注意：有些數字只算收件的人看得到的資料，不是全部' }] : []), ...(lost ? [{ text: '注意：有些數字用到收件的人看不到的欄位，沒有列出來' }] : [])]
  return {
    title: view.name, lines: [...signs, ...partial, ...(note ? [{ note: note.length > 300 ? `${note.slice(0, 300)}⋯⋯` : note }] : []), ...lines],
    link: { text: '打開整份報告', url: `${home}/${encodeURIComponent(table.name)}/${id}` },
  }
}

async function tileLines(db: Db, cat: Catalog, table: Table, view: View | undefined, tile: Tile, tiles: Tile[], viewer: Viewer, { span, detail, shared, home }: DigestOptions): Promise<Line[]> {
  const { today, timeZone } = viewer.clock!
  const config = view ? clean(view.config, table) : emptyConfig()
  const filters = shared ? config.filters.filter((f) => f.op !== 'isMe') : config.filters
  const own = tile.during && table.fields.find((f) => f.name === tile.during!.field)
  // 和畫面上「只看某段時間」一樣：自己沒有選日期的，用這張表別塊用過的，再不然用第一個日期欄位。
  const used = tiles.find((x) => x.table === table.name && x.during)?.during!.field
  const at = own ?? (span ? datesOf(table).find((f) => f.name === used) ?? datesOf(table)[0] : undefined)
  const period = at && (span ?? tile.during!.value)
  const within: Filter[] = period ? [{ field: at.name, op: 'during', value: period }] : []
  const url = `${home}/${encodeURIComponent(table.name)}${view ? `/${view.id}` : ''}`
  const said = tile.title ?? usualTitle(table, view, tile.total)
  const partial = !period && (!!span || tiles.some((x) => x.table === table.name && x.during))
  const text = `${period ? `${spelled(period, today)}　` : partial ? '全部　' : ''}${said}`
  const ask = { match: config.match, filters, sorts: config.sorts, search: '', offset: 0 }

  if (view?.kind === 'chart') {
    const by = table.fields.find((f) => f.name === config.by)
    if (!by || !config.chart) return []
    const { total, every } = config.chart, dated = by.kind === 'date' || by.kind === 'datetime', of = total && table.fields.find((f) => f.name === total.field)
    // 橫軸是日期的看變化，所以照樣算全部，列最近幾格。
    const data = await chart(db, cat, table, { match: config.match, filters, within: dated ? [] : within, search: '', by: by.name, chart: { ...(total && { total }), ...(every && { every }) } }, viewer)
    const slots = data.cells.map((c) => ({ ...data.keys[c.key]!, size: total ? c.value === null ? null : Number(c.value) : c.count })).filter((s) => s.size !== null)
    const shown = dated ? slots.filter((s) => s.key !== null && s.key <= today).slice(-TOP) : slots.sort((a, b) => b.size! - a.size!).slice(0, TOP)
    const name = (key: string | null, label: string | null) => (key === null ? '沒有填' : by.kind === 'checkbox' ? (key === 'true' ? '有勾選' : '沒有勾選') : by.kind === 'person' ? key.split('@')[0]! : !dated ? label ?? key
      : every === 'year' ? `${key.slice(0, 4)} 年` : every === 'quarter' ? `${key.slice(0, 4)} 年第 ${Math.ceil(Number(key.slice(5, 7)) / 3)} 季` : every === 'month' || !every ? `${key.slice(0, 4)} 年 ${Number(key.slice(5, 7))} 月` : every === 'week' ? `${day(key)} 那週` : day(key))
    const list = shown.map((s) => `${name(s.key, s.label)} ${amount(s.size!, of)}${of ? '' : ' 筆'}`).join('、')
    return [{ text: dated ? said : text, url, note: !list ? '沒有資料' : dated ? list : slots.length > TOP ? `最多的是 ${list}` : list }]
  }

  if (tile.list) {
    const page = await listRows(db, cat, table, { ...ask, within, limit: detail ? NAMES : 1 }, viewer)
    return [{ text, url, note: `${groupDigits(String(page.total))} 筆` }, ...(detail && page.total ? [names(page.rows.map((r) => nameOf(table, r)), page.total)] : [])]
  }

  const field = tile.total && table.fields.find((f) => f.name === tile.total!.field)
  if (tile.total && !field) return []
  const totals = field && { [field.name]: tile.total!.op }
  const read = async (range: Filter[]) => {
    const page = await listRows(db, cat, table, { ...ask, sorts: [], within: range, limit: 1, totals }, viewer)
    const v = field ? page.totals[field.name] : page.total
    return v === null || v === undefined ? null : Number(v)
  }
  const unit = tile.unit ? ` ${tile.unit}` : field ? '' : ' 筆'
  const written = (v: number) => `${amount(v, field)}${unit}`
  const now = await read(within)
  const note = [now === null ? '還沒有資料' : written(now)]
  if (now !== null && period && BEFORE[period]) {
    const range = periodRange(period, today, -1)!, start = (d: string) => (at.kind === 'date' ? d : `${d} 00:00 ${timeZone}`)
    const old = await read([{ field: at.name, op: 'gte', value: start(range.from) }, { field: at.name, op: 'lt', value: start(range.to) }])
    if (old) note.push(`${BEFORE[period]} ${written(old)}`)
  }
  // 一個月的預算不能拿來和一個星期的花費比。
  if (now !== null && tile.goal && (!span || (tile.during ? sameLength(tile.during.value, span) : !at))) note.push(goalText(tile.goal, now, isMoneyTile(tile, field), written))
  return [{ text, url, note: note.length > 1 ? `${note[0]}（${note.slice(1).join('；')}）` : note[0] }]
}

const unitOf = (period: string) => ['星期', '月', '季', '年'].find((u) => period.endsWith(u)) ?? period
const sameLength = (a: string, b: string) => unitOf(a) === unitOf(b)
const amount = (v: number, field?: Field) => (field ? numberText(String(Number(v.toFixed(2))), noStars(field.look)) : groupDigits(String(v)))
const names = (list: string[], total: number): Line => ({ note: `・${list.slice(0, NAMES).join('、')}${total > NAMES ? ` 等 ${groupDigits(String(total))} 筆` : ''}` })

/** 上週每張表的變化。沒有變化時是 null。 */
export async function weekDigest(target: Target, history: RowHistory, settings: Db, owner: { database: string; user: string }, { clock, detail, home }: DigestOptions): Promise<Message | null> {
  const { from, to, at } = await weekRange(settings, clock)
  const tables = await history.week(target.db, target.cat, owner, at)
  if (!tables.length) return null
  return {
    title: `上週的變化（${day(from)} 到 ${day(to)}）`,
    lines: tables.flatMap((t): Line[] => {
      const url = `${home}/${encodeURIComponent(t.table)}`
      if (t.tooMany) return [{ text: t.table, url, note: '改得太多，沒有整理' }]
      const changed = [...new Map(t.edits.map((e) => [e.row, e.name || '未命名'])).values()]
      return [
        { text: t.table, url, note: [t.added && `新增 ${groupDigits(String(t.added))} 筆`, t.changed && `修改 ${groupDigits(String(t.changed))} 筆`, t.removed && `刪除 ${groupDigits(String(t.removed))} 筆`].filter(Boolean).join('、') },
        ...(detail && t.added ? [{ note: `・新增：${names(t.names.map((n) => n.name || '未命名'), t.added).note!.slice(1)}` }] : []),
        ...(detail && t.changed ? [{ note: `・修改：${names(changed, t.changed).note!.slice(1)}` }] : []),
      ]
    }),
    link: { text: '看改了什麼', url: `${home}?todo=1` },
  }
}
