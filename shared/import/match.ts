// 貼上資料時的解讀：分成一格一格、欄位要對到哪裡、哪幾筆是同一筆。都不需要 AI。
import { CODE_NAME, guessKind, normalizeCell, parseCsv } from './csv.ts'
import { toGrid } from './book.ts'
import { readText } from './plain.ts'
import { FIELD, labelLike, losses, settleDates, settleYears, tidy, tidyValues, UNNAMED, type Note, type TidyOptions } from './tidy.ts'
import { readMark } from '../row/values.ts'
import { addYears, yearNote, isPast } from '../row/years.ts'
import { addZeros, unlike } from '../row/identity.ts'
import { meaning, sameMeaning, shortFor } from '../table/meaning.ts'
import type { CompareRow, Field, Table } from '../types.ts'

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
    const about = found.head ? grid.rows.slice(0, found.head).flat().filter(Boolean) : []
    const { rows: body, notes } = tidyValues(found, { keep: options.keep, about })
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
    return { rows: looksHeaded(whole, [], false) ? whole : tidyValues({ header: found.header.map(() => ''), rows: [found.header, ...found.rows] }, { keep: options.keep }).rows, notes: told, title }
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
  ['金額', '價格', '費用', 'amount', 'price'],
  ['狀態', '進度', 'status'],
  ['編號', '代號', '序號', 'id', 'no', 'code'],
  ['說明', '備註', '描述', '註記', 'note', 'notes', 'remark', 'description'],
].map((g) => new Set(g.map(plain)))

/** 實際數到、量到的。和帳面、預算是兩種數字，放進去會蓋掉原本的，也就看不出差多少。 */
const ACTUAL = /^(實[際盤到收領]|盤點|清點|複盤|初盤|actual)|(實際|實盤)/i
/** 欄位名稱有多像：3 是一樣，0 是無關。 */
export function sameName(head: string, field: string, table: Pick<Table, 'name' | 'labelField'>) {
  const h = plain(head)
  const f = plain(field)
  if (!h || !f) return 0
  if (h === f || h === plain(table.name) + f) return 3
  if (ACTUAL.test(head.trim()) && !ACTUAL.test(field.trim())) return 0
  // 「客戶」這一欄，就是「客戶」表裡每一筆的名稱。
  if (field === table.labelField && h === plain(table.name)) return 2.5
  // 異動清單上的「新座位」，就是要換掉現在的「座位」。
  if (/^(新的?|最新|更新後|異動後|變更後|調整後)./.test(h) && h.replace(/^(新的?|最新|更新後|異動後|變更後|調整後)/, '') === f) return 2.4
  if (ALIKE.some((g) => g.has(h) && g.has(f))) return 2
  return sameMeaning(head, field, table.name, field === table.labelField)
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** 一欄的內容看起來是什麼。同一欄要和每張表各比一次，所以只看一遍。 */
interface Look { filled: string[]; guess: ReturnType<typeof guessKind>; emails: boolean; /** 開頭一兩百格就看得出樣子。 */ first: string[]; fits: Map<string, boolean>; shapes?: string[]; years?: number[] }
const looks = new WeakMap<string[], Look>()
const FIRST = 150
function lookAt(cells: string[]) {
  let look = looks.get(cells)
  if (!look) {
    const filled = cells.filter(Boolean)
    looks.set(cells, look = { filled, guess: guessKind(filled), emails: filled.every((v) => EMAIL.test(v)), first: filled.slice(0, FIRST), fits: new Map() })
  }
  return look
}

/** seen 是貼上的每一欄，有多少比例的內容已經出現在表格的這個欄位；samples 是這個欄位現在的內容。 */
interface TableHints { table: Table; seen: (column: number, field: string) => number; samples?: (field: string) => string[] }

/** 寫得完整的日期，或沒寫年份的「3/5」。 */
const NEAR_DATE = /^\d{4}-\d\d-\d\d|^\d{1,2}[/月]\d{1,2}日?([ T]\d{1,2}:\d\d)?$/
const TYPED = ['number', 'date', 'datetime', 'checkbox']
const PERSON = /^[王李張劉陳楊黃趙吳周徐孫馬朱胡郭何高林羅鄭梁謝宋唐許韓馮鄧曹彭曾蕭田董袁潘于蔣蔡余杜葉程蘇魏呂丁任沈姚盧姜崔鍾譚陸汪范金石廖賈夏韋方白鄒孟熊秦邱江尹薛閻雷侯龍史陶黎賀顧毛郝龔邵萬錢覃武戴莫孔湯溫康施洪柯翁游涂簡巫連古柳倪駱紀童歐花凌阮鄔卓藍詹賴章饒葛祝甘][\u4e00-\u9fff]{1,2}$/
/** 「A-0012」和「B-7」的樣子不同，「0900-000-123」和名字更不同。 */
const shape = (v: string) => (EMAIL.test(v) ? '@' : /^\(?09[\d-]{8,10}$/.test(v) ? '手機' : /^(?=.*[-()#]|\d{9})\(?0\d[\d() -]{6,}(#\d+)?$/.test(v) ? '市話' : PERSON.test(v) ? '人' : v.trim().replace(/\d+/g, '9').replace(/[A-Za-z]+/g, 'A').replace(/[^\x00-\x7f]+/g, (s) => (s.length < 2 ? '' : s.length < 4 ? '名' : '字')).replace(/\s+/g, ''))
/** 每一格的樣子，有多少比例在這個欄位出現過；不知道時是 null。 */
function alike(cells: string[], samples: string[]) {
  const look = lookAt(cells), now = shapesOf(samples)
  const mine = look.shapes ??= look.first.map(shape)
  return now.size && mine.length ? mine.filter((s) => now.has(s)).length / mine.length : null
}
const shapesOf = (samples: string[]) => {
  let known = seenShapes.get(samples)
  if (!known) seenShapes.set(samples, known = new Set(samples.filter(Boolean).map(shape)))
  return known
}
const seenShapes = new WeakMap<string[], Set<string>>()
/** 兩個名稱有多少字一樣，分數相同時用來分高下。 */
const overlap = (a: string, b: string) => { const x = new Set(plain(a)), y = new Set(plain(b)); return [...x].filter((c) => y.has(c)).length / Math.max(x.size, y.size, 1) }

export function matchFields(head: string[] | null, columns: string[][], { table, seen, samples = () => [] }: TableHints): (string | null)[] {
  const fields = table.fields.filter((x) => !x.readonly)
  const fitting = (i: number, f: Field) => {
    const { first, guess, fits } = lookAt(columns[i]!)
    if (!TYPED.includes(f.kind) || guess === f.kind) return true
    const known = fits.get(f.kind)
    if (known !== undefined) return known
    // 「3/5」單獨看不一定是日期，放進日期欄位就是。
    const fit = f.kind !== 'number' && guess !== 'number' && first.filter((v) => (f.kind === 'checkbox' ? readMark(v) !== null : NEAR_DATE.test(normalizeCell(v, f.kind) ?? ''))).length >= first.length * 0.8
    fits.set(f.kind, fit)
    return fit
  }
  const pairs: { score: number; i: number; name: string }[] = []
  for (const [i, cells] of columns.entries()) {
    const { filled, first, guess, emails } = lookAt(cells)
    const found: typeof pairs = []
    for (const f of fields) {
      const name = head ? sameName(head[i]!, f.name, table) : 0
      let score = name && name + overlap(head![i]!, f.name) / 10
      if (filled.length) {
        const typed = TYPED.includes(f.kind), fits = fitting(i, f)
        // 內容明顯不合時，只有名稱一模一樣才對上，讓人看到哪幾格要改。
        if (!fits && name < 3) continue
        const same = seen(i, f.name)
        // 數量、日期碰巧相同很常見，不能只憑內容；有名稱卻不像時，要幾乎都出現過。
        if (typed) {
          if (!name && (head || same < (f.kind === 'number' ? 1 : 0.5) || new Set(filled).size < 3 && f.kind === 'number')) continue
          score += 1 + 3 * same
        } else if (!head || name || same >= 0.6 && !meaning(head[i]!).has('人') && !meaning(f.name).has('人')) score += 3 * same
        if (f.options?.length && f.kind !== 'person') score += 3 * first.filter((v) => normalizeCell(v, f.kind)?.split('\n').every((o) => f.options!.includes(o))).length / first.length
        if (emails && (f.kind === 'person' || sameName('email', f.name, table) >= 1.5)) score += 2
        // 沒有名稱時，看起來像編號、電話的要真的像。
        if (!head && !typed && score < 3 && guess !== 'text') score = 0
      }
      if (score >= 1.5) found.push({ score, i, name: f.name })
    }
    found.sort((a, b) => b.score - a.score)
    // 只憑內容時，兩個欄位都說得通就不猜。
    if (!head && found[1] && found[0]!.score - found[1].score < 0.3) continue
    pairs.push(...head ? found : found.slice(0, 1))
  }
  pairs.sort((a, b) => b.score - a.score)
  const map: (string | null)[] = columns.map(() => null)
  for (const p of pairs) if (map[p.i] === null && !map.includes(p.name)) map[p.i] = p.name
  if (head) {
    // 「品項」「名稱」就是代表每一筆的那個欄位，像「食材」。
    const label = fields.find((f) => f.name === table.labelField)
    const i = head.findIndex((h, i) => map[i] === null && ['貨', '名', '貨 名'].includes([...meaning(h)].join(' ')))
    if (label && i >= 0 && !map.includes(label.name) && !TYPED.includes(label.kind) && !['人', '編號'].some((a) => meaning(label.name).has(a)) && lookAt(columns[i]!).guess === 'text') map[i] = label.name
    for (const [i, h] of head.entries()) {
      if (map[i] !== null || !lookAt(columns[i]!).filled.length) continue
      // 「實到」就是「實到人數」，前提是兩邊都只有一欄在說這件事。
      const f = fields.find((f) => !map.includes(f.name) && fitting(i, f) && shortFor(h, f.name) && (TYPED.includes(f.kind) || (alike(columns[i]!, samples(f.name)) ?? 0) >= 0.6))
      const core = f && shortFor(h, f.name)!
      const about = (name: string) => core!.every((a) => meaning(name).has(a))
      if (f && fields.filter((x) => about(x.name)).length === 1 && head.filter(about).length === 1) { map[i] = f.name; continue }
      // 表格只有一個欄位是人，貼上的也只有「姓名」。
      const people = fields.filter((f) => !TYPED.includes(f.kind) && meaning(f.name).has('人') && !meaning(f.name).has('電話') && !meaning(f.name).has('公司'))
      if ([...meaning(h)].join() === '人' && people.length === 1 && !map.includes(people[0]!.name) && head.filter((x) => meaning(x).has('人')).length === 1) map[i] = people[0]!.name
    }
    return map
  }

  /** 放在一起說不說得通：0 不合，1 可能，2 樣子和現在的內容一樣。 */
  const natural = (i: number, f: Field) => {
    const look = lookAt(columns[i]!), { filled, guess } = look
    if (!filled.length || !fitting(i, f)) return 0
    const now = samples(f.name).filter(Boolean)
    if (f.kind === 'date' || f.kind === 'datetime') {
      // 生日和到職日差了幾十年。
      const years = (list: string[]) => list.flatMap((v) => { const d = normalizeCell(v, 'date'); return d && /^\d{4}-/.test(d) ? [Number(d.slice(0, 4))] : [] })
      const known = years(now), given = look.years ??= years(look.first)
      if (!known.length || !given.length) return 1
      const low = Math.min(...known), high = Math.max(...known), room = high < new Date().getFullYear() - 12 ? 30 : (high - low) / 2 + 1
      return given.every((y) => y >= low - room && y <= high + room) ? 2 : 0
    }
    if (TYPED.includes(f.kind)) return 2
    if (f.options?.length || guess === 'checkbox') return 0
    const near = alike(columns[i]!, samples(f.name))
    if (near !== null) return near >= 0.6 ? 2 : 0
    return guess === 'text' || guess === 'number' && CODE_NAME.test(f.name) ? 1 : 0
  }
  const plainWord = (i: number) => lookAt(columns[i]!).first.every((v) => ['人', '名', '字', ''].includes(shape(v)))
  /** 表格裡只有這一個數字欄位，貼上的也只有這一欄數字。 */
  const only = (f: Field) => fields.filter((x) => x.kind === f.kind).length < 2 && columns.filter((c) => lookAt(c).guess === f.kind).length < 2
  // 只有一個欄位說得通，而且那個欄位也只適合這一欄。
  const alone = () => {
    for (let again = true; again;) {
      again = false
      const open = [...map.keys()].filter((i) => map[i] === null && lookAt(columns[i]!).filled.length)
      const left = fields.filter((f) => !map.includes(f.name))
      for (const i of open) {
        // 看得到內容又像的，比空著的欄位可靠。
        const could = left.filter((f) => natural(i, f)), best = Math.max(...could.map((f) => natural(i, f)))
        const fit = could.filter((f) => TYPED.includes(f.kind) || natural(i, f) === best), f = fit[0]
        // 新的數字可能是任何一種數量；只有名字、沒有別的線索時也不猜。
        if (!f || fit.length > 1 || f.kind === 'number' && !only(f) || plainWord(i) && !map.some(Boolean) || open.some((j) => j !== i && natural(j, f) === best)) continue
        map[i] = f.name
        again = true
        break
      }
    }
  }
  alone()
  /** 學員和家長都是人名，順序可能相反。 */
  const swaps = (i: number, f: Field) => natural(i, f) === 2 && [...map.keys()].some((j) => j !== i && map[j] === null && natural(j, f) === 2 && fields.some((g) => g !== f && !map.includes(g.name) && natural(i, g) === 2))
  // 有幾欄從內容認得出來，兩旁的多半也照表格的順序；樣子不同的不硬湊。
  const placed = map.flatMap((name, i) => (name ? [fields.findIndex((f) => f.name === name) - i] : []))
  if (placed.length && new Set(placed).size === 1) {
    const line = columns.map((_, i) => fields[placed[0]! + i])
    /** 兩旁都對上了，這一欄和現在的內容又都是一般的文字：寫法不同也算。 */
    const words = (list: string[]) => list.length > 0 && list.every((v) => /[\u4e00-\u9fff]/.test(v) && !/\d/.test(v))
    const between = (i: number, f: Field) => !TYPED.includes(f.kind) && !f.options?.length && lookAt(columns[i]!).guess === 'text' && words(lookAt(columns[i]!).first) && words(samples(f.name).filter(Boolean))
      && line.every((g, j) => j === i || g && map[j] === g.name) && placed.length > 1
    // 每一欄都照順序，才用順序來猜數字和日期。
    const whole = (placed.length === fields.length - 1 || placed.length * 2 >= line.length) && line.every((f, i) => f && (map[i] === f.name || natural(i, f)))
    for (const [i, f] of line.entries()) if (map[i] === null && f && !map.includes(f.name) && (natural(i, f) || between(i, f)) && (TYPED.includes(f.kind) ? whole && (only(f) || line.length === fields.length) : line.length === fields.length || !swaps(i, f))) map[i] = f.name
    alone()
  }
  return map
}

/** 放進既有的表以前，補上沒寫的年份與編號前面不見的 0，並說出補了什麼。old 是那一欄現在的內容。 */
export function fillIn(rows: string[][], columns: { name: string; kind?: string; old?: string[] }[]): { rows: string[][]; notes: Note[] } {
  const notes: Note[] = []
  const others = columns.flatMap(({ kind }, i) => (kind === 'date' || kind === 'datetime' ? rows.map((r) => r[i] ?? '') : []))
  const filled = columns.map(({ name, kind, old }, i) => {
    const zeros = kind === 'text' && old ? addZeros(rows.map((r) => r[i] ?? ''), old) : null
    if (zeros) notes.push({ text: `「${name}」有 ${zeros.count.toLocaleString()} 格少了前面的 0，已經照表裡的長度補上，例如「${zeros.example[0]}」補成「${zeros.example[1]}」。` })
    if (zeros) return zeros.cells
    if (kind) notes.push(...losses(name, rows.map((r) => r[i] ?? ''), kind))
    if (kind === 'date' || kind === 'datetime') {
      // 直接貼在表格上的還沒整欄看過：13/04 看得出日在前面，04/03 也要跟著。已經讀過的不會再變。
      const given = rows.map((r) => r[i] ?? ''), settled = settleDates(name, settleYears(name, given), true)
      if (settled.note) notes.push(settled.note)
      if (settled.cells.some((c, n) => c !== given[n])) return settled.cells
    }
    const dated = kind === 'date' || kind === 'datetime' ? addYears(rows.map((r) => r[i] ?? ''), { others, past: isPast(name) }) : null
    if (dated) notes.push({ text: yearNote(name, dated) })
    return dated?.cells
  })
  return notes.length ? { rows: rows.map((r, n) => r.map((c, i) => filled[i]?.[n] ?? c)), notes } : { rows, notes }
}

/** 第一列像不像欄位名稱。seen 表示第一列的內容已經是某張表裡的資料。 */
export function looksHeaded(rows: string[][], tables: Table[], seen: boolean) {
  const [first, ...rest] = rows
  if (!first || !rest.length) return false
  const filled = first.filter(Boolean)
  const known = filled.filter((h) => tables.some((t) => t.fields.some((f) => sameName(h, f.name, t) >= 1.5))).length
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

/** 直接貼在表格裡的，第一列是不是連著複製的標題。under 是從選到的那一格往右的欄位。
 *  here 是名稱和順序都對，拿掉標題就能貼；look 是名稱不完全一樣，要先給人看怎麼對。 */
export function titlesIn(rows: string[][], under: (string | undefined)[], table: Table): 'here' | 'look' | null {
  const names = rows[0]!.map((x) => x.trim()), filled = names.filter(Boolean)
  if (rows.length < 2 || !filled.length) return null
  if (names.every((n, i) => !n || n === under[i])) return 'here'
  const known = filled.filter((n) => table.fields.some((f) => sameName(n, f.name, table) >= 1.5)).length
  // 內容剛好和某一欄同名的也有，例如類別叫「備註」，所以只對到一個時，其他的也要像欄位名稱。
  if (known >= 2 ? known * 2 >= filled.length : known === 1 && filled.length === 2 && filled.every((n) => labelLike(n) && FIELD.test(n))) return 'look'
  return null
}

/** 有多適合放進這張表，0 到 1。 */
export const fitness = (map: (string | null)[], known: number, rows: number, table: Table) =>
  0.55 * map.filter(Boolean).length / map.length + 0.35 * known / rows + (table.labelField && map.includes(table.labelField) ? 0.1 : 0)
/** 低於這個分數，建立新表比較合適。 */
export const GOOD_FIT = 0.45

// ---- 找出很像的 ----

/** 編號前面的 0 常常不見：00123 和 123、A-001 和 A-1。 */
const core = (s: string) => plain(s).replace(/(股份)?有限公司$|公司$|(co)?,?ltd$|inc$/, '').replace(/^([a-z]*)0+(?=\d+$)/, '$1')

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
  /** 判斷的欄位一樣，這幾欄卻不像同一筆，所以先問。 */
  unlike?: string[]
}

/** accepts 表示這格雖然不符，但會先加進選項，所以照樣寫入。 */
export function planRow(row: CompareRow, fields: Field[], key: string[], choice: Choice | undefined, accepts: (column: number) => boolean, label?: string | null): Plan {
  const given = fields.flatMap((_, i) => ((row.bad.includes(i) ? accepts(i) : row.values[i] !== null) ? [i] : []))
  const picked = typeof choice === 'object' ? row.matches.find((m) => m.id === choice.update) : undefined
  const target = picked ?? (choice === undefined && row.exact && row.matches.length === 1 && row.repeats === null ? row.matches[0]! : null)
  // 很像的那一筆保留原本的名稱，只更新其他欄位。
  const changes = target
    ? given.filter((i) => (row.bad.includes(i) || row.values[i] !== target.values[fields[i]!.name]) && (row.named || !key.includes(fields[i]!.name)))
    : given
  if (choice === 'skip') return { state: 'skip', target: null, changes: [] }
  if (target && !picked) {
    const apart = unlike(fields, key, label, (f) => target.values[f], (i) => row.values[i])
    if (apart.length) return { state: 'ask', target: null, changes: [], unlike: apart }
  }
  if (target) return { state: changes.length ? 'update' : 'same', target, changes }
  if (choice === 'add') return { state: 'add', target, changes }
  if (row.repeats !== null) return { state: 'repeat', target, changes: [] }
  if (row.matches.length) return { state: 'ask', target, changes: [] }
  // 沒有任何可以寫入的內容。
  return given.length ? { state: 'add', target, changes } : { state: 'skip', target, changes: [] }
}
