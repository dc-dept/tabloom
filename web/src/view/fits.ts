import { isBorrowed, type EditableKind, type Field, type FieldKind, type Filter, type Table, type View, type ViewKind, canBeAxis, canBeColumn, canBeInCell, type WideConfig } from '../../../shared/types.ts'
import { DONE, ENDS, PICTURES, STARTS, WHO, happened, isMoney, isTotal, PLANNED } from '../ui/names.ts'

// 這張表現有的欄位，做得出哪些畫面、還差什麼。只看欄位，不讀資料。

/** 還沒有的欄位：叫什麼、哪一種。 */
export interface Missing { name: string; kind: FieldKind }
/** 一種畫面會用到哪些現有的欄位、還差哪些；ready 是現在就做得出來。 */
export interface Fit { uses: Field[]; missing: Missing[]; ready: boolean }

const named = (fields: Field[], words: RegExp) => fields.find((f) => words.test(f.name))
const isDate = (f: Field) => f.kind === 'date' || f.kind === 'datetime'

/** 這種畫面可以依哪些欄位來排，適合的排前面。 */
export const usableFor = (kinds: FieldKind[], { fields }: Pick<Table, 'fields'>) =>
  fields.filter((f) => kinds.includes(f.kind) && !(f.primaryKey && f.readonly)).toSorted((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind))
/** 時間軸先從哪一天畫。 */
export const startOf = (dates: Field[]) => named(dates, STARTS) ?? dates.find((f) => !ENDS.test(f.name)) ?? dates[0]
/** 畫到哪一天；dates 不含開始的那一天。 */
export const endOf = (dates: Field[]) => named(dates, ENDS) ?? dates[0]

export function fitOf(kind: ViewKind, kinds: FieldKind[], table: Table, tables: Table[]): Fit {
  const usable = usableFor(kinds, table), fit = (uses: (Field | undefined)[], ...missing: Missing[]): Fit => ({ uses: uses.flatMap((f) => f ?? []), missing, ready: !missing.length })
  if (kind === 'kanban') return usable.length ? fit([named(usable, /狀態|進度|階段/) ?? usable[0]]) : fit([], { name: '狀態', kind: 'select' })
  if (kind === 'calendar') return usable.length ? fit([named(usable, STARTS) ?? usable[0]]) : fit([], { name: '日期', kind: 'date' })
  if (kind === 'timeline') {
    const start = startOf(usable)
    if (!start) return fit([], { name: '開始日', kind: 'date' }, { name: '結束日', kind: 'date' })
    const end = endOf(usable.filter((f) => f !== start))
    // 只有一天也畫得出來，只是每一件都是一個點。
    return end ? fit([start, end]) : { ...fit([start], { name: '結束日', kind: 'date' }), ready: true }
  }
  if (kind === 'gallery') {
    const picture = usable.find((f) => f.kind === 'image') ?? named(usable, PICTURES)
    return picture ? fit([picture]) : fit([], { name: '照片', kind: 'image' })
  }
  if (kind === 'across') {
    const links = table.fields.filter((f) => (f.kind === 'link' || f.kind === 'links') && tables.some((t) => t.name === f.linkTable))
    return links.length || tables.some((t) => t.fields.some((f) => (f.kind === 'link' || f.kind === 'links') && f.linkTable === table.name)) ? fit(links.slice(0, 2)) : fit([], { name: '連到另一張表', kind: 'link' })
  }
  if (kind === 'wide') {
    const wide = guessWide(table), find = (n: string) => table.fields.find((f) => f.name === n)
    return wide ? fit([...wide.rows, wide.column, wide.cells[0]!].map(find)) : fit([], { name: '日期', kind: 'date' }, { name: '數量', kind: 'number' })
  }
  if (kind === 'chart') return fit(usable.filter((f) => !f.primaryKey && f.name !== table.labelField && f.kind !== 'text').slice(0, 2))
  return fit([])
}

/** 加起來沒有意思的數字。 */
const APART = /單價|率|分數|評分|溫度|平均|％|%/
export const canSum = (f: Field) => f.kind === 'number' && !APART.test(f.name)
const SHIFT = /班別|班次|時段|值日|輪值/
/** 誰來做、誰借走，放在排班格的格子裡。 */
export const SOMEONE = /值班|人$|人員|姓名|同事|師傅|負責|承辦/
export const PLACE = /會議室|場地|設備|車|機台|儀器|教室|房/

/** 先猜一種排法：有班別或場地又有人的排成排班格，其他的把數字橫著排開。排不出來是 null。 */
export function guessWide(table: Pick<Table, 'fields' | 'labelField' | 'primaryKey'>): WideConfig | null {
  if (!table.primaryKey) return null
  const own = table.fields.filter((f) => !f.primaryKey && !isBorrowed(f) && !f.cell), axes = own.filter(canBeAxis)
  const dates = own.filter((f) => isDate(f) && !f.readonly && canBeColumn(f)), day = happened(dates) ?? startOf(dates)
  const lanes = axes.filter((f) => ['select', 'link', 'person', 'text'].includes(f.kind)), lane = lanes.find((f) => SHIFT.test(f.name)) ?? lanes.find((f) => PLACE.test(f.name) && f.kind !== 'text')
  const someone = own.find((f) => f !== lane && canBeInCell(f) && (f.kind === 'person' || SOMEONE.test(f.name) && ['text', 'select', 'link'].includes(f.kind)))
  if (day && lane && someone) return { rows: [lane.name], column: day.name, cells: [someone.name], every: 'day', span: 'week', blocks: true }
  const numbers = own.filter((f) => f.kind === 'number' && !f.readonly), plan = numbers.find((f) => PLANNED.test(f.name))
  const main = plan && numbers.find((f) => f !== plan && isMoney(f)) ? [plan, numbers.find((f) => f !== plan && isMoney(f))!] : [numbers.find(isTotal) ?? numbers.find(isMoney) ?? numbers[0]].flatMap((f) => f ?? [])
  const dated = day && day.kind === 'date' ? day : undefined
  // 沒有數字的（規格比較），最後一欄多半就是內容。
  const cells = main.length ? main : own.filter((f) => f !== dated && !f.readonly && canBeInCell(f) && ['select', 'date', 'checkbox', 'text', 'longtext'].includes(f.kind) && !/備註|說明/.test(f.name)).slice(-1)
  const free = lanes.filter((f) => !cells.includes(f)), short = free.filter((f) => f.kind === 'select' && f.options!.length <= 12)
  // 有日期就把時間橫著排；沒有的話，選項少的橫著排，名單長的直著排。
  const column = dated ?? (short.length === free.length ? short[1] : short[0]) ?? free[1], row = (dated ? free.toSorted((a, b) => rankAxis(a, table) - rankAxis(b, table)) : free).find((f) => f !== column)
  if (!column || !row || !cells.length) return null
  return { rows: [row.name], column: column.name, cells: cells.map((f) => f.name), ...(isDate(column) && { every: 'month' as const }), ...(cells.some(canSum) && { sums: true }) }
}
/** 名單與選項最適合當列；每筆都不同的名稱排最後。 */
const rankAxis = (f: Field, table: Pick<Table, 'labelField'>) => (f.name === table.labelField ? 9 : 0) + (f.kind === 'link' ? 0 : f.kind === 'person' ? 1 : f.kind === 'text' ? 2 : 3) + (/狀態|進度|階段/.test(f.name) ? 4 : 0)

/** 事先就知道的日子，不是做完那天才填的。 */
const AHEAD = /預計|預定|應|截止|到期|期限|下次|計[畫劃]/
const CLOSING = /歸還|還回|結案|修好|處理好|完成|完工/

/** 做完那天才會填的日期，空白就是還沒做完。not 是正拿來算到期的那一欄，不能又當成做完的日子。 */
function closedDay(fields: Field[], not?: string) {
  const own = fields.filter((f) => isDate(f) && !isBorrowed(f) && !f.formula)
  // 「開始日、完成日」多半是排好的計畫；另外有預計的日期，才知道它是真的做完。
  const planned = own.some((f) => /開始|開工/.test(f.name)) && !own.some((f) => AHEAD.test(f.name))
  return own.find((f) => f.name !== not && CLOSING.test(f.name) && !AHEAD.test(f.name) && !/上次/.test(f.name) && !(planned && /完成|完工/.test(f.name) && !/實際/.test(f.name)))
}

/** 猜出怎樣算是還沒做完：沒打勾、不是「已完成」，或做完的日期還空白。name 是只看這些時的名稱。 */
export function openOnly(fields: Field[], not?: string): { name: string; text: string; field: Field; filter: Filter } | null {
  const still = (word: string) => `還沒${/還/.test(word) ? '還' : word}的`
  for (const field of fields) {
    const word = field.kind === 'checkbox' ? /完成|結案|歸還|繳|付清|取消/.exec(field.name)?.[0] : undefined
    if (word) return { name: word === '取消' ? '沒有取消的' : still(word), text: `已勾選「${field.name}」的不用提醒`, field, filter: { field: field.name, op: 'isFalse' } }
    const done = field.kind === 'select' && field.options!.find((o) => DONE.test(o) || /^(已|全部)?(完成|結案|歸還|結束|付清)/.test(o))
    if (done) return { name: still(done.replace(/^(已|全部)/, '')), text: `「${field.name}」是「${done}」的不用提醒`, field, filter: { field: field.name, op: 'isNot', value: done } }
  }
  const day = closedDay(fields, not)
  return day ? { name: still(CLOSING.exec(day.name)![0]), text: `填了「${day.name}」的不用提醒`, field: day, filter: { field: day.name, op: 'empty' } } : null
}

const alike = (a: Filter, b: Filter) => a.field === b.field && a.op === b.op && a.value === b.value
/** 快到期的提醒叫什麼。 */
export const dueName = (date: string) => (/還/.test(date) ? '該還了' : '快到期的')

/** 「還沒還的」「該還了」這種畫面：同一張表，只留下符合的那幾筆。view 是已經有的。 */
export type ViewPick = { name: string; hint: string; fit: Fit; view?: View } & ({ type: 'open'; filter: Filter; sort?: string } | { type: 'due'; date: string } | { type: 'missing' })

export function picksOf(table: Table): ViewPick[] {
  const { fields, views } = table, open = openOnly(fields), have = (...uses: Field[]): Fit => ({ uses, missing: [], ready: true }), lack = (name: string): Fit => ({ uses: [], missing: [{ name, kind: 'date' }], ready: false })
  const due = fields.find((f) => isDate(f) && !isBorrowed(f) && AHEAD.test(f.name) && f !== open?.field)
  // 「借出日、歸還日」只記得還了沒有，不知道哪天該還。
  const lent = fields.some((f) => isDate(f) && /借/.test(f.name)) || /借/.test(table.name), sort = due ?? fields.find((f) => isDate(f) && f !== open?.field)
  const picks: ViewPick[] = []
  if (open) {
    const { filter } = open
    picks.push({ type: 'open', name: open.name, hint: filter.op === 'empty' ? '這一欄還空白的' : filter.op === 'isFalse' ? '這一欄還沒打勾的' : `這一欄不是「${filter.value}」的`, fit: have(open.field), filter, sort: sort?.name,
      view: views.find((v) => v.kind === 'grid' && !v.config.remind && v.config.filters.length === 1 && alike(v.config.filters[0]!, filter)) })
  } else if (table.can.alter && lent) picks.push({ type: 'missing', name: '還沒還的', hint: '還空白的就是還沒還', fit: lack('歸還日') })
  if (due) picks.push({ type: 'due', name: dueName(due.name), hint: '快到或過了的，左邊會提醒有幾筆', fit: have(due), date: due.name, view: views.find((v) => v.config.remind && v.config.filters.some((f) => f.op === 'within' && f.field === due.name)) })
  else if (table.can.alter) picks.push({ type: 'missing', name: lent ? '該還了' : '快到期的', hint: '快到或過了的，會提醒有幾筆', fit: lack(lent ? '預計歸還日' : '到期日') })
  return picks
}

/** 這種畫面常用、現在還沒用到的欄位。field 是表裡已經有的，沒有就是要新增；slot 是加好後記在畫面的哪個設定。 */
export interface Extra { name: string; kind: EditableKind; options?: string[]; why: string; field?: Field; slot?: 'end' | 'color' | 'by' }

/** 只看欄位名稱與類型；現在的設定由 now 告訴它，免得建議已經在用的。 */
export function extrasOf(kind: ViewKind, { fields, labelField }: Pick<Table, 'fields' | 'labelField'>, now: { by?: string; end?: string; color?: string } = {}): Extra[] {
  const others = fields.filter((f) => f.name !== now.by && f.name !== labelField), dates = others.filter(isDate)
  const list: (Extra | false | undefined)[] = []
  // 已經照負責人分欄的，不用再建議加負責人。
  const someone = fields.some((f) => f.kind === 'person' || WHO.test(f.name) || /人$|姓名|同仁|員工/.test(f.name))
  const state = others.find((f) => f.kind === 'select' && /狀態|進度|階段/.test(f.name))
  const who: Extra | false = !someone && { name: '負責人', kind: 'select', why: '看得出是誰的事' }
  const end = !now.end && dates.find((f) => ENDS.test(f.name) && !f.readonly)
  const until: Extra | false = !now.end && { name: '結束日', kind: 'date', why: '看得出要幾天', slot: 'end', ...(end && { field: end }) }
  if (kind === 'timeline') {
    list.push(until, who)
    if (state) list.push(!now.color && { name: state.name, kind: 'select', why: '用顏色分進度', slot: 'color', field: state })
    else if (!openOnly(fields)) list.push({ name: '狀態', kind: 'select', options: ['待處理', '進行中', '已完成'], why: '用顏色分進度', ...(!now.color && { slot: 'color' as const }) })
  }
  if (kind === 'calendar') list.push(!!now.by && STARTS.test(now.by) && until, who)
  if (kind === 'kanban') list.push(who, !dates.some((f) => ENDS.test(f.name) || AHEAD.test(f.name)) && { name: '到期日', kind: 'date', why: '先做快到期的' })
  if (kind === 'gallery' && !now.by) {
    const picture = fields.find((f) => f.kind === 'image') ?? fields.find((f) => PICTURES.test(f.name) && (f.kind === 'text' || f.kind === 'longtext'))
    list.push({ name: '照片', kind: 'image', why: '看照片找東西', slot: 'by', ...(picture && { field: picture }) })
  }
  if (kind === 'chart') {
    const grouped = fields.some((f) => ['select', 'person', 'link', 'checkbox'].includes(f.kind)), counted = fields.some((f) => f.kind === 'number' && !f.primaryKey)
    list.push(!fields.some(isDate) && { name: '日期', kind: 'date', why: '看得出每個月的變化' }, !counted && { name: '金額', kind: 'number', why: '可以算合計' }, !grouped && { name: '類別', kind: 'select', why: '看得出各占多少' })
  }
  return list.filter((x) => !!x)
}
