// 貼上資料時的解讀：分成一格一格、欄位要對到哪裡、哪幾筆是同一筆。都不需要 AI。
import { CODE_NAME, guessKind, normalizeCell, parseCsv } from './csv.ts'
import { toGrid } from './book.ts'
import { readText } from './plain.ts'
import { FIELD, labelLike, tidy, tidyValues, UNNAMED, type Note, type TidyOptions } from './tidy.ts'
import type { CompareRow, Field, Table } from './types.ts'

/** 讀出一列一列的內容；headed 是確定第一列就是欄位名稱，text 是看不出格子的一段文字。 */
type Pasted = { rows: string[][]; headed?: true; /** 怎麼整理的、略過了什麼。 */ notes?: Note[]; /** 寫在最上面的標題。 */ title?: string } | { text: true } | null

/** 可以當成表格名稱：不太長，也不是「製表日期：…」這種說明。 */
const isTitle = (s: string) => s.length > 1 && new TextEncoder().encode(s).length <= 63 && !/[：:。\n]|^[（(※*]/.test(s)

export function readPasted(text: string, options: TidyOptions = {}): Pasted {
  /** 整理成一份清單；只有文字、看不出有沒有欄位名稱時，把第一列一起交出去再判斷。 */
  const rows = (all: string[][], head = options.head): Pasted => {
    const grid = toGrid(all)
    const found = tidy(grid, { ...options, head })
    if (found.header[0] === '分組') found.rows = found.rows.map((r) => r.with(0, r[0]!.replace(/^【(.+)】$/, '$1')))
    const { rows: body, notes } = tidyValues(found)
    // 貼上時沒有選單可以改選。
    const told = [...found.notes, ...notes].map((n) => ({ ...n, text: n.text.replace('可以從上面的選單改選那一份。', '要用那一份的話，請只複製那一塊再貼一次。') }))
    const first = grid.rows[0]?.filter((c) => c.trim()) ?? []
    const title = grid.rows.length > 2 && grid.rows[0]!.length > 1 && first.length === 1 && isTitle(first[0]!.trim()) && !found.header.includes(first[0]!.trim()) && found.head !== 0 ? first[0]!.trim() : undefined
    if (found.sure && found.head !== null) return { rows: [found.header, ...body], headed: true, notes: told, title }
    // 組名自成一欄時，其他欄位也要有名稱。
    if (found.head === null && found.header.some((h) => h && !UNNAMED.test(h))) return { rows: [found.header.map((h, i) => (UNNAMED.test(h) ? `欄位 ${i + 1}` : h)), ...body], headed: true, notes: told, title }
    if (found.head === null) return { rows: body, notes: told, title }
    const whole = [found.header, ...body]
    // 第一列也是資料時，手機掉了的 0 等，要當成沒有欄位名稱再看一次。
    return { rows: looksHeaded(whole, [], false) ? whole : tidyValues({ header: found.header.map(() => ''), rows: [found.header, ...found.rows] }).rows, notes: told, title }
  }
  if (!text.trim()) return null
  if (text.includes('\t')) return rows(parseCsv(text, '\t'))

  // 不要分欄時，一行就是一格。
  const csv = parseCsv(text), even = csv.length > 1 && csv[0]!.length > 1 && csv.every((r) => r.length === csv[0]!.length)
  if (even && text.includes('"')) return rows(csv)
  const plain = options.keep?.includes('split') ? null : readText(text)
  if (plain) {
    const read = plain.headed === undefined ? rows(plain.rows) : rows(plain.rows, plain.headed ? 0 : null)
    if (!read || !('rows' in read) || !read.rows.length || !read.rows[0]!.length) return { text: true }
    const notes = [...plain.notes, ...read.notes ?? []]
    return { ...read, notes: notes.length ? notes : undefined, ...plain.title && { title: plain.title } }
  }
  if (even && !options.keep?.includes('split')) return rows(csv)
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  // 一段一段的短句是文章，不是清單。
  const verses = /\S[^\n]*\n\S[^\n]*\n\s*\n\s*\S/.test(text.replaceAll('\r', ''))
  // 「還沒交回條的同學：」底下才是名單。
  const headed = lines.length > 3 && /[：:]$/.test(lines[0]!) && !lines.slice(1).some((l) => /[：:]/.test(l)) ? lines[0]! : undefined
  if (headed && !options.keep?.includes('split') && !verses && lines.slice(1).every((l) => l.length <= 30 && !/[，。；！？,;!?]/.test(l))) return { rows: lines.slice(1).map((l) => [l]), title: headed.replace(/[：:]$/, ''), notes: [{ text: '清單前後的文字沒有放進資料', cells: [headed], guess: 'split', undo: '照原樣' }] }
  if (lines.length > 1 && !verses && lines.every((l) => l.length <= 30 && !/[，。；！？,;!?]/.test(l))) return { rows: lines.map((l) => [l]), ...options.keep?.includes('split') && { notes: [] } }
  return { text: true }
}

const plainName = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s*＊_\-./／()（）「」:：]+/g, '').replaceAll('臺', '台')
/** 表格很多時，同樣的欄位名稱要比對幾萬次，所以記住算過的。 */
const plains = new Map<string, string>()
const plain = (s: string) => {
  let known = plains.get(s)
  if (known === undefined) {
    if (plains.size >= 20_000) plains.clear()
    plains.set(s, known = plainName(s))
  }
  return known
}

/** 意思相近的欄位名稱。同一個詞可以在好幾組裡。 */
const ALIKE = [
  ['名稱', '品名', '項目', '事項', '標題', '主旨', 'name', 'title', 'item'],
  ['姓名', '名字', '人員', '員工', '同仁', 'name'],
  ['負責人', '承辦人', '承辦', '窗口', '聯絡人', '聯絡窗口', '經辦', '保管人', 'owner', 'contact', 'pic'],
  ['負責事項', '業務', '業務項目', '工作內容', '職責'],
  ['電話', '聯絡電話', '電話號碼', '手機', '行動電話', 'tel', 'phone', 'mobile'],
  ['分機', '分機號碼', '內線', 'ext', 'extension'],
  ['email', '信箱', '電子郵件', '電子信箱', '郵件', 'mail'],
  ['公司', '廠商', '供應商', '客戶', '公司名稱', 'company', 'vendor', 'customer'],
  ['部門', '單位', '處室', '組別', 'department', 'dept'],
  ['類別', '分類', '種類', '類型', 'category', 'type'],
  ['地點', '位置', '放置地點', '場地', 'location'],
  ['地址', '住址', 'address'],
  ['日期', 'date'],
  ['截止日', '到期日', '期限', '截止日期', 'deadline', 'duedate'],
  ['開始', '開始日', '開始日期', '開始時間', 'start'],
  ['結束', '結束日', '結束日期', '結束時間', 'end'],
  ['數量', '件數', 'qty', 'quantity'],
  ['金額', '價格', '費用', '單價', 'amount', 'price'],
  ['狀態', '進度', 'status'],
  ['編號', '代號', '序號', 'id', 'no', 'code'],
  ['說明', '備註', '描述', '註記', 'note', 'notes', 'remark', 'description'],
].map((g) => new Set(g.map(plain)))

/** 欄位名稱有多像：3 是一樣，0 是無關。 */
export function sameName(head: string, field: string, table: Pick<Table, 'name' | 'labelField'>) {
  const h = plain(head)
  const f = plain(field)
  if (!h || !f) return 0
  if (h === f || h === plain(table.name) + f) return 3
  // 「客戶」這一欄，就是「客戶」表裡每一筆的名稱。
  if (field === table.labelField && h === plain(table.name)) return 2.5
  if (ALIKE.some((g) => g.has(h) && g.has(f))) return 2
  return Math.min(h.length, f.length) >= 2 && (h.includes(f) || f.includes(h)) ? 1.5 : 0
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** 一欄的內容看起來是什麼。同一欄要和每張表各比一次，所以只看一遍。 */
const looks = new WeakMap<string[], { filled: string[]; guess: ReturnType<typeof guessKind>; emails: boolean }>()
function lookAt(cells: string[]) {
  let look = looks.get(cells)
  if (!look) {
    const filled = cells.filter(Boolean)
    looks.set(cells, look = { filled, guess: guessKind(filled), emails: filled.every((v) => EMAIL.test(v)) })
  }
  return look
}

/** seen 是貼上的每一欄，有多少比例的內容已經出現在表格的這個欄位。 */
interface TableHints { table: Table; seen: (column: number, field: string) => number }

export function matchFields(head: string[] | null, columns: string[][], { table, seen }: TableHints): (string | null)[] {
  const pairs: { score: number; i: number; name: string }[] = []
  for (const [i, cells] of columns.entries()) {
    const { filled, guess, emails } = lookAt(cells)
    for (const f of table.fields.filter((x) => !x.readonly)) {
      const name = head ? sameName(head[i]!, f.name, table) : 0
      let score = name
      if (filled.length) {
        const typed = ['number', 'date', 'datetime', 'checkbox'].includes(f.kind)
        const fits = !typed || guess === f.kind || (f.kind === 'datetime' && guess === 'date')
        // 內容明顯不合時，只有名稱一模一樣才對上，讓人看到哪幾格要改。
        if (!fits && name < 3) continue
        if (typed && fits) score += 1
        score += 3 * seen(i, f.name)
        if (f.options?.length && f.kind !== 'person') score += 3 * filled.filter((v) => normalizeCell(v, f.kind)?.split('\n').every((o) => f.options!.includes(o))).length / filled.length
        if (emails && (f.kind === 'person' || sameName('email', f.name, table) >= 1.5)) score += 2
      }
      // 有欄位名稱卻都不像時，只憑類型相同不夠。
      if (score >= (head ? 1.5 : 1)) pairs.push({ score, i, name: f.name })
    }
  }
  pairs.sort((a, b) => b.score - a.score)
  const map: (string | null)[] = columns.map(() => null)
  for (const p of pairs) if (map[p.i] === null && !map.includes(p.name)) map[p.i] = p.name
  // 沒有欄位名稱時，有一欄從內容認得出來，兩旁的多半也照表格的順序。
  if (!head) {
    const order = table.fields.filter((f) => !f.readonly)
    const sure = pairs.filter((p) => p.score >= 1.5 && map[p.i] === p.name)
    for (const p of sure) {
      const at = order.findIndex((f) => f.name === p.name)
      for (const i of map.keys()) {
        const f = order[at + i - p.i]
        if (map[i] !== null || !f || map.includes(f.name)) continue
        const { guess } = lookAt(columns[i]!)
        if (['text', 'longtext'].includes(f.kind) ? guess === 'text' || CODE_NAME.test(f.name) : guess === f.kind) map[i] = f.name
      }
    }
  }
  return map
}

/** 第一列像不像欄位名稱。seen 表示第一列的內容已經是某張表裡的資料。 */
export function looksHeaded(rows: string[][], tables: Table[], seen: boolean) {
  const [first, ...rest] = rows
  if (!first || !rest.length) return false
  const filled = first.filter(Boolean)
  const known = filled.filter((h) => tables.some((t) => t.fields.some((f) => sameName(h, f.name, t) >= 2))).length
  if (known >= filled.length / 2) return true
  if (seen || filled.length < first.length || guessKind(filled) !== 'text' || filled.some((c) => /\d{3}|@/.test(c))) return false
  if (filled.length > 1 && filled.every(labelLike) && filled.filter((h) => FIELD.test(h)).length * 2 > filled.length) return true
  // 下面每一筆都有數字，只有第一列沒有：「時間」底下是 08:10-09:00。
  if (filled.length > 1 && rest.length > 2 && filled.every((h) => labelLike(h) && !/\d/.test(h)) && first.some((h, i) => h && rest.every((r) => /\d/.test(r[i]!)))) return true
  // 第一列和下面一樣是數字、日期，或同樣的內容下面又出現，就是一筆資料。
  if (first.some((h, i) => { const below = rest.map((r) => r[i]!).filter(Boolean); return h && below.length > 0 && (below.includes(h) || guessKind([h]) !== 'text' && guessKind([h]) === guessKind(below) || /\d/.test(h) && below.every((v) => /\d/.test(v))) })) return false
  // 下面整欄是數字或日期，或同樣的內容一再出現，第一列卻不同。
  return first.some((h, i) => {
    const below = rest.map((r) => r[i]!).filter(Boolean)
    return below.length > 0 && !below.includes(h) && (guessKind(below) !== 'text' || below.every((v) => EMAIL.test(v)) || new Set(below).size < below.length)
  })
}

/** 有多適合放進這張表，0 到 1。 */
export const fitness = (map: (string | null)[], known: number, rows: number, table: Table) =>
  0.55 * map.filter(Boolean).length / map.length + 0.35 * known / rows + (table.labelField && map.includes(table.labelField) ? 0.1 : 0)
/** 低於這個分數，建立新表比較合適。 */
export const GOOD_FIT = 0.45

// ---- 找出很像的 ----

const core = (s: string) => plain(s).replace(/(股份)?有限公司$|公司$|(co)?,?ltd$|inc$/, '')

/** 去掉任一個字以後相同，表示只差一個字。 */
const shorter = (s: string) => Array.from(s, (_, i) => s.slice(0, i) + '\0' + s.slice(i + 1))
/** 編號、Email 差一個字就是不同的東西；短的名稱也是。 */
const typable = (s: string) => !/[\d@]/.test(s) && s.length >= (/^[\x20-\x7e]*$/.test(s) ? 6 : 4)

/** 從已有的名稱裡找出很像、但不完全相同的。 */
export function similarFinder<T>(existing: { text: string; item: T }[]) {
  const index = new Map<string, Set<T>>()
  const put = (key: string, item: T) => { if (!index.has(key)) index.set(key, new Set()); index.get(key)!.add(item) }
  const keys = (text: string) => {
    const c = core(text)
    // 差一個字：換掉（同一個位置）或多一個（去掉後相同）。
    return c ? [`=${c}`, ...(typable(c) ? [...shorter(c).map((k) => `~${k}`), ...shorter(c).map((k) => `-${k.replace('\0', '')}`)] : [])] : []
  }
  for (const { text, item } of existing) for (const k of keys(text)) put(k, item)
  return (text: string): T[] => {
    const c = core(text)
    if (!c) return []
    const found = new Set<T>(index.get(`=${c}`))
    if (typable(c)) for (const k of [...shorter(c).map((s) => `~${s}`), `-${c}`, ...shorter(c).map((s) => `=${s.replace('\0', '')}`)]) index.get(k)?.forEach((x) => found.add(x))
    return [...found]
  }
}

// ---- 每一筆要怎麼處理 ----

/** 使用者的決定：更新哪一筆、另外新增，或不寫入。 */
export type Choice = { update: string } | 'add' | 'skip'
export type RowState = 'add' | 'update' | 'same' | 'ask' | 'repeat' | 'skip'

export interface Plan {
  state: RowState
  /** 對到的那一筆。 */
  target: CompareRow['matches'][number] | null
  /** 會改變的格子，是欄位的位置。 */
  changes: number[]
}

/** accepts 表示這格雖然不符，但會先加進選項，所以照樣寫入。 */
export function planRow(row: CompareRow, fields: Field[], key: string[], choice: Choice | undefined, accepts: (column: number) => boolean): Plan {
  const given = fields.flatMap((_, i) => ((row.bad.includes(i) ? accepts(i) : row.values[i] !== null) ? [i] : []))
  const picked = typeof choice === 'object' ? row.matches.find((m) => m.id === choice.update) : undefined
  const target = picked ?? (choice === undefined && row.exact && row.matches.length === 1 && row.repeats === null ? row.matches[0]! : null)
  // 很像的那一筆保留原本的名稱，只更新其他欄位。
  const changes = target
    ? given.filter((i) => (row.bad.includes(i) || row.values[i] !== target.values[fields[i]!.name]) && !(key.includes(fields[i]!.name)))
    : given
  if (choice === 'skip') return { state: 'skip', target: null, changes: [] }
  if (target) return { state: changes.length ? 'update' : 'same', target, changes }
  if (choice === 'add') return { state: 'add', target, changes }
  if (row.repeats !== null) return { state: 'repeat', target, changes: [] }
  if (row.matches.length) return { state: 'ask', target, changes: [] }
  // 沒有任何可以寫入的內容。
  return given.length ? { state: 'add', target, changes } : { state: 'skip', target, changes: [] }
}
