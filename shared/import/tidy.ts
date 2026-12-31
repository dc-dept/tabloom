// 從雜亂的工作表裡找出那一份清單：欄位名稱在哪裡、哪些列不是資料、合併的格子怎麼補。
// 原則：放不進清單的內容，一定寫進 notes 讓人看到；猜的事情都可以改回來（keep）。
import { addYears, DATED, yearIn, yearNote, isPast } from '../row/years.ts'
import { CODE_NAME, guessKind, normalizeCell } from './csv.ts'
import type { EditableKind } from '../types.ts'
import { dayComesFirst, isNothing, readDate, readNumber, TIMES, yearLast } from '../row/values.ts'

export interface Merge { top: number; left: number; bottom: number; right: number; /** 在工作表裡跨了幾欄。 */ wide: number }
export interface Grid {
  /** 已經去掉完全空白的列與欄。 */
  rows: string[][]
  /** 每一列、每一欄原本的位置，用來看出哪裡空了一段。 */
  lines?: number[]
  columns?: number[]
  merges?: Merge[]
  /** 寫在格子旁邊的東西；row 是 -1 時，那一格沒有內容。 */
  aside?: { row: number; column: number; kind: 'link' | 'note' | 'color' | 'strike'; text: string; /** 塗了什麼顏色。 */ shade?: string }[]
  hiddenRows?: number[]
  hiddenColumns?: number[]
  images?: number
  /** 並排的幾份接起來時，寫在每一份上面的名稱在哪幾列。 */
  titled?: number[]
  /** 打開檔案時就發現的事。 */
  told?: Note[]
}

/** 可以改回來的判斷。 */
export type Guess = 'repeats' | 'totals' | 'foot' | 'sections' | 'fill' | 'stack' | 'turn' | 'split' | 'year' | 'hidden'
export interface Note { text: string; /** 沒有放進資料的內容。 */ cells?: string[]; /** 可以改回來的判斷，與按鈕上的字。 */ guess?: Guess; undo?: string }
export interface TidyOptions {
  /** 使用者指定欄位名稱在哪一列；null 是沒有欄位名稱。 */
  head?: number | null
  /** 不要做的判斷。 */
  keep?: Guess[]
  /** 工作表裡有好幾份表格時，要哪一份。 */
  part?: number
}
export interface Tidy {
  header: string[]; rows: string[][]; notes: Note[]
  /** 欄位名稱在哪一列；null 是沒有。 */
  head: number | null
  /** 確定有欄位名稱；只有文字時看不太出來。 */
  sure: boolean
  /** 工作表裡的每一份表格，用第一列的內容稱呼。 */
  parts: string[]; part: number
}

const clean = (s: string) => s.replace(/[\u200b-\u200d\u2060\ufeff]/g, '').trim()
const compact = (s: string) => s.normalize('NFKC').replace(/\s+/g, '')
const CJK = '\\u2e80-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef'

/** 欄位名稱裡為了排版加的換行與空格。 */
export function cleanName(name: string) {
  // 網頁上按了可以排序的箭頭。
  let s = clean(clean(name).replace(/(?<=\S)\s*[▲▼△▽⇅⇵↕↑↓]+$/, ''))
  // 「姓　名」是為了對齊，每個字中間都有空格。
  if (new RegExp(`^[${CJK}](\\s+[${CJK}])+$`).test(s)) s = s.replace(/\s+/g, '')
  return s.replace(new RegExp(`(?<=[${CJK}])\\s*[\\r\\n]+\\s*(?=[(\\[${CJK}])`, 'g'), '').replace(/(?<=\d)\s*[\r\n]+\s*(?=[(（])/g, '').replace(/\s*[\r\n]+\s*(?=[/／、])|(?<=[/／、])\s*[\r\n]+\s*/g, '').replace(/\s+/g, ' ')
}

type Shape = 'number' | 'date' | 'email' | 'code' | 'mark' | 'text'
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
function shapeOf(v: string): Shape {
  if (readDate(v, {})) return 'date'
  if (readNumber(v)) return 'number'
  if (EMAIL.test(v) || /^(https?|tabloom:image\/)/i.test(v)) return 'email'
  // 0912-345-678、EQ-0012、02-1234 #12
  if (/^[A-Z]{0,5}[-_ ]?\(?[\d][\d\-() #]{2,}$/i.test(v)) return 'code'
  return /^(是|否|[vyxno○×✓✗■□]|true|false|yes|no)$/i.test(v) ? 'mark' : 'text'
}
const YEAR = /^((民國|西元)?\s*\d{2,4}\s*年度?|19\d\d|20\d\d)$/
/** 像不像欄位名稱：短的詞，不是資料，也不是一句話。 */
export function labelLike(v: string) {
  if (v.length > 40 || /[。；;！!？?]/.test(v) || /[：:]\s*\S/.test(v)) return false
  if (YEAR.test(v)) return true
  const shape = shapeOf(v)
  return shape === 'text' || shape === 'mark' && !/^(是|否|true|false|[○×✓✗■□])$/i.test(v)
}

const filledOf = (row: string[]) => row.flatMap((c, i) => (c ? [i] : []))
const TOTAL = /^.{0,20}?(小計|合計|總計|總和|共計|總額|總(?:經費|費用|支出|收入|人數|件數|工時|時數|金額|分|產量|價)|累計|加總|總數|平均|平均值|subtotal|grandtotal|total|sum|average)(\(.*\))?(新[臺台]幣|nt\$)?[:：]?$/i
/** 網頁的表格裡按得下去的字。 */
const BUTTONS = /^((編輯|修改|刪除|檢視|查看|檢閱|詳情|詳細|明細|更多|下載|列印|複製|選擇|選取|加入購物車|購買|訂購|報名|取消|審核|edit|delete|view|more|download|details?)[\s|｜/／、]*)+$/i
/** 印出來的頁碼。 */
const PAGE = /^[-–—~～\s]*(P\.?\s*\d+|頁\s*\d+|第\s*\d+\s*頁.*|page\s*:?\s*\d+.*|\d+\s*\/\s*\d+\s*頁?|頁次.*|[（(]?(續[上下前]|接[上下前])頁[)）]?|[-–—]\s*\d+\s*[-–—])[-–—~～\s]*$/i
/** 合計列裡的「共 4 攤」「21 CTNS」。 */
const COUNTED = /^共?\s*[\d,]+\s*[^\d\s]{1,6}$/
/** 最後面的「早班人數」「最高分」：只有這個詞，其他都是數字。 */
const SUMMARY = /(^共幾\S?|^共|^全部|^本[箱組班頁車批店區]|^合計\S*|^[占佔]比|^百分比|^滿分|^配分|^最[高低]\S*分|^要付|^應付|^應收|人數|人次|次數|時數|最高分?|最低分?|總\S{1,3}|及格率|出席率|平均\S{0,2})[:：]?$/
/** 「產線：A線」；08:40 是時間。 */
const LABELLED = /^\s*([^：:]{1,12}?)\s*(?:(?<!\d)[：:]|[：:](?!\d\d))\s*(.+)$/
/** 用符號畫的分隔線。 */
export const RULE = /^(?=.*[-=_─━═－＝*~]{3}|\s*(\S\s+){3,})[-=_─━═－＝*~+|✂\s]{3,}$/
/** 旁邊的說明：「D＝白班」「D：08-16」「1. 自備餐具」「一、請於七日前申請」。 */
const LEGEND = /[＝=]|^\d+[.、：:]|^[A-Z\u4e00-\u9fff]{1,2}[：:]\s*\S|^[一二三四五六七八九十]+、/i
const DITTO = /^(〃|″|"|''|同上)$/
/** 帳冊每一頁頭尾轉過去的金額。 */
const CARRIED = /^(過次頁|承前頁|轉次頁|接次頁|承上頁|接下頁|轉下頁|本頁小計|頁計|本頁計|本頁合計|[日週月季年班組]計)$/
const COUNT = /^(\S{0,4}(共|計)|[當本今][日天]|本[箱組班頁車批店區隊]|應到|實到)\s*[\d,]+\s*\S{1,3}$/
/** 「承辦人　組長　學務長」：只有職稱的簽核欄。 */
const SIGNER = /^\S{0,6}(人|人員|長|委員|主管|主任|會計|出納|總務|經理|幹事|秘書|簽章|簽名|核章|董事|監事|製圖|製表|審核|核准|日期|覆核|複核|承辦|經辦|校對|會辦|批示)[:：]?$/
const REMARK = /^(更新[：:]|上一頁|下一頁|(合計|總計|共計).*(大寫|新[臺台]幣)|註|備註|附註|說明|注意|※|＊|\*|製表|覆核|複核|核准|審核|主管|承辦|簽核|簽名|資料來源|單位[:：]|[紅黃綠藍橘灰粉紫]\S?底[：:＝=]|以上|以下空白|note|remark|source|prepared|approved)/i

/** 每次匯出都印一次的「匯出時間 2026-05-01 09:14」。 */
const STAMP = /^(匯出|列印|印表|製表|產生|更新|下載|查詢|輸出)(時間|日期|日)?[\s：:]*\d{2,4}[-/.年]\d/

/** 可以連在一起看的幾列。 */
interface Part { from: number; to: number; left: number; right: number }

class Reader {
  rows: string[][]
  lines: number[]
  columns: number[]
  merges: Merge[]
  grid: Grid
  constructor(grid: Grid) {
    this.grid = grid
    this.rows = grid.rows.map((r) => r.map(clean))
    this.lines = grid.lines ?? grid.rows.map((_, i) => i)
    this.columns = grid.columns ?? (grid.rows[0] ?? []).map((_, i) => i)
    this.merges = grid.merges ?? []
  }

  /** 這一列在範圍裡填了幾格；合併的算它蓋住的每一格，蓋住整張表的只算一格。 */
  count(r: number, { left, right }: Part) {
    const row = this.rows[r]!
    let n = 0
    for (let c = left; c <= right; c++) if (row[c]) n += Math.max(1, this.span(r, c, left, right))
    return n
  }
  /** 這一格往右合併了幾欄；標題蓋住整張表時是 1。 */
  span(r: number, c: number, left: number, right: number) {
    const m = this.merges.find((x) => x.top <= r && x.bottom >= r && x.left === c)
    if (!m) return 1
    const wide = Math.min(m.right, right) - c + 1
    return wide >= (right - left + 1) * (c === left && wide > 3 ? 0.5 : 0.8) ? 1 : wide
  }
  cells(r: number, { left, right }: Part) { return this.rows[r]!.slice(left, right + 1) }

  /** 每一欄大多是哪一種內容；from 之後的列。 */
  shapes(part: Part, from: number): Shape[] {
    const rows = this.rows.slice(from, Math.min(part.to + 1, from + 200))
    return Array.from({ length: part.right - part.left + 1 }, (_, i) => {
      const values = rows.map((r) => r[part.left + i]!).filter((v) => v && !isNothing(v))
      const counts = new Map<Shape, number>()
      for (const v of values) { const s = shapeOf(v); counts.set(s, (counts.get(s) ?? 0) + 1) }
      const [shape, n] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? ['text', 0]
      return n * 2 > values.length ? shape : 'text'
    })
  }

  /** 「保管人：｜江佩雯」這種寫在上面的資訊，不是欄位名稱。 */
  isMeta(r: number, part: Part) {
    const cells = this.cells(r, part).filter(Boolean)
    // 「巡檢店數｜12｜平均得分｜87.5」：一個名稱接一個數字，而且只有這一列。
    const pairs = (q: number) => { const list = this.cells(q, part).filter(Boolean); return list.length >= 4 && list.length % 2 === 0 && list.every((v, i) => (i % 2 ? !!readNumber(v) : labelLike(v) && !YEAR.test(v))) }
    if (r < part.to && pairs(r) && !pairs(r + 1)) return true
    return cells.length > 0 && cells.filter((v) => /[：:](\s*$|\s*\S)/.test(v) && !/^\d{1,2}[:：]\d\d$/.test(v)).length * 2 >= cells.length
  }
  /** 和下面每一欄的內容比，這一列有幾格像名稱、幾格像資料。 */
  evidence(at: number, part: Part) {
    const below = this.shapes(part, at + 1)
    let [head, data] = [0, 0]
    const cells = this.cells(at, part)
    // 1、2、3… 是每一天或每個月的欄位名稱。
    const order = cells.map((v) => (/^\d{1,4}\s*(日|月|週|周|季|年|節|號|次|期)?$/.test(v) ? Number.parseInt(v, 10) : NaN))
    const counts = (i: number) => [-2, -1, 0].some((d) => [0, 1, 2].every((n) => order[i + d + n] === order[i]! + d + n))
    const hours = cells.filter((v) => /^\d{1,2}[:：]\d\d$/.test(v)).length > 2
    cells.forEach((v, i) => {
      if (!v || below[i] === 'text') return
      // 「500張」「1000張」是數量級距；下面的內容都沒有寫「張」。
      const unit = /^\d[\d,]*\s*([^\d\s,.:/-]+)$/.exec(v)?.[1]
      const tier = unit && !this.rows.slice(at + 1, part.to + 1).some((r) => r[part.left + i]!.endsWith(unit))
      // 「06:00」「08:00」「10:00」是一天裡的時刻。
      if (!YEAR.test(v) && !counts(i) && !tier && !(hours && /^\d{1,2}[:：]\d\d$/.test(v)) && shapeOf(v) === below[i]) data++
      else head++
    })
    return { head, data }
  }

  /** 寫在欄位名稱上面的合計。 */
  isSum(r: number, part: Part) {
    const cells = this.cells(r, part).filter(Boolean)
    return cells.length > 1 && TOTAL.test(compact(cells[0]!)) && cells.slice(1).every((v) => readNumber(v))
  }

  /** 欄位名稱可能在哪一列：略過上面的標題與說明，它們通常只填了一兩格。 */
  findHead(part: Part): { at: number; found: boolean; sure: boolean } {
    const end = Math.min(part.to, part.from + 40)
    let most = 0
    for (let r = part.from; r <= end; r++) most = Math.max(most, this.count(r, part))
    if (most <= 1) return { at: part.from, found: true, sure: false }
    let at = part.from
    while (at < end && (this.count(at, part) < Math.max(2, most / 2) || this.isMeta(at, part) || this.isSum(at, part))) at++
    // 前面幾列可能是另外的資訊；下面有一列填得更滿，也更像名稱時，用那一列。
    for (let r = at + 1; r < Math.min(end, at + 10); r++) {
      const { head, data } = this.count(r, part) > this.count(at, part) && this.cells(r, part).filter(Boolean).every(labelLike) ? this.evidence(r, part) : { head: 0, data: 0 }
      if (head > 0 && data === 0) { at = r; break }
    }
    if (at >= part.to) return { at, found: true, sure: false }
    const { head, data } = this.evidence(at, part)
    return { at, found: head >= data, sure: head > data }
  }

  /** 看起來是另一份表格的開頭：一列名稱，下面有內容。 */
  opens(part: Part): number | null {
    for (let r = part.from; r < part.to && r < part.from + 4; r++) {
      const cells = this.cells(r, part).filter(Boolean)
      if (cells.length < 2) continue
      return cells.every(labelLike) && this.cells(r + 1, part).filter(Boolean).length >= 2 ? r : null
    }
    return null
  }

  /** 分成幾份互不相關的表格。 */
  parts(): Part[] {
    const last = this.rows.length - 1
    const across: Part[] = []
    let left = 0
    const width = this.columns.length
    for (let c = 1; c <= width; c++) {
      if (c < width && this.columns[c]! - this.columns[c - 1]! < 2) continue
      across.push({ from: 0, to: last, left, right: c - 1 })
      left = c
    }
    // 隔了好幾欄、只有幾列的一欄，是寫在旁邊的注意事項。
    const beside: Part[] = []
    /** 隔了一欄、沒有欄位名稱、只寫了幾格的，也是寫在旁邊的字。 */
    const unnamed = (used: number[]) => {
      const main = { ...across[0]!, right: across.at(-2)!.right }
      const { at, sure } = this.findHead(main)
      return sure && !used.some((r) => r <= at) && used.length * 3 <= last - at
    }
    while (across.length > 1) {
      const p = across.at(-1)!, q = across.at(-2)!
      const used = this.rows.flatMap((r, i) => (r[p.left] ? [i] : []))
      // 和左邊那一塊的欄位一樣，是並排的下一份。
      const [mine, left] = [this.opens(p), this.opens(q)]
      if (mine !== null && left !== null && this.sameNames(mine, p, left, q)) break
      // 隔開的一整塊只有一句話。
      const remark = used.length === 1 && this.cells(used[0]!, p).filter(Boolean).every((v) => v.length > 6)
      // 「D＝白班」「E＝小夜」：旁邊的符號說明。
      // 「114年7月起」「改用新POS」：隔了一欄的一兩格，有數字，不是欄位名稱。
      const aside = p.left === p.right && used.length < 3 && last > 7 && /\d/.test(this.rows[used[0]!]![p.left]!)
      // 「緊急聯絡｜環安室 2205」從標題旁邊寫起，到欄位名稱那一列就沒了。
      const beforeHead = () => { if (used.length < 2 || used.at(-1)! > last / 2) return false; const h = this.findHead({ ...across[0]!, right: q.right }); return h.sure && used.at(-1)! <= h.at && used[0]! < h.at }
      // 「代碼｜時段」「D｜08-16」：和欄位名稱同一列開始、只有兩欄的對照表，左邊的表格還有好幾列。
      const lookup = () => {
        if (p.right - p.left !== 1 || across.length !== 2) return false
        const rows = this.rows.flatMap((_, i) => (this.cells(i, p).some(Boolean) ? [i] : []))
        const main = this.findHead(q), after = this.rows.filter((_, r) => r > rows.at(-1)! && this.cells(r, q).filter(Boolean).length > 2).length
        return main.found && rows[0]! >= main.at && rows[0]! < main.at + 3 && rows.length > 2 && rows.at(-1)! - rows[0]! === rows.length - 1 && after > 2 && rows.slice(1).every((r) => this.cells(r, p).every(Boolean)) && q.right - q.left > 3
      }
      const legend = (used.length < this.rows.length / 2 || p.left === p.right && this.columns[p.left]! - this.columns[q.right]! > 2 && used.slice(1).every((r) => LEGEND.test(this.cells(r, p)[0]!))) && used.every((r) => this.cells(r, p).filter(Boolean).every((v, i) => LEGEND.test(v) || v.length > 6 || !i && r === used[0] && used.length > 1)) && used.some((r) => this.cells(r, p).some((v) => LEGEND.test(v)))
      if (!unnamed(used) && !remark && !legend && !aside && !beforeHead() && !lookup()) if (p.right - p.left > 2 || this.columns[p.left]! - this.columns[q.right]! < 3 || used.length * 2 >= this.rows.length || used.at(-1)! - used[0]! >= used.length) break
      beside.unshift({ ...p, from: used[0]!, to: used.at(-1)! })
      across.pop()
    }
    let sides: Part[] = [{ from: 0, to: last, left: 0, right: across.at(-1)!.right }]
    if (across.length > 1) {
      const trimmed = across.map((p) => {
        const used = this.rows.flatMap((r, i) => (r.slice(p.left, p.right + 1).some(Boolean) ? [i] : []))
        // 下面的說明只寫一兩格，不算表格的長度。
        let dense = used.filter((r) => this.cells(r, p).filter(Boolean).length * 2 >= p.right - p.left + 1)
        // 空了一列之後是下面的另一份，不算這一份的長度。
        // 右邊的小表隔幾列又是另一張小表。
        const end = dense.findIndex((r, i) => i > 1 && (this.lines[r]! - this.lines[r - 1]! > 1 || p !== across[0] && r - dense[i - 1]! > 1 && r + 1 <= last && this.opens({ ...p, from: r }) === r))
        if (end > 0) dense = dense.slice(0, end)
        return { ...p, from: used[0]!, to: used.at(-1)!, last: dense.at(-1) ?? used.at(-1)! }
      })
      // 每一邊都有自己的欄位名稱，而且長度不同，才是兩份表格；只是中間空一欄的還是同一份。
      const heads = trimmed.map((p) => (p.right > p.left ? this.opens(p) : null))
      // 每一筆都寫到右邊去的，是同一份；兩份長度不同的表格，下面會有一邊是空的。
      const level = heads[0]
      const whole = level !== null && level !== undefined && heads.every((h) => h === level) && trimmed.slice(1).every((p) => {
        let rows = this.rows.map((_, r) => r).slice(level + 1)
        const stop = rows.findIndex((r, i) => i > 0 && this.lines[r]! - this.lines[r - 1]! > 1)
        if (stop > 0) rows = rows.slice(0, stop)
        while (rows.length && this.rows[rows.at(-1)!]!.filter(Boolean).length < 2) rows.pop()
        return rows.length > 4 && rows.filter((r) => this.cells(r, trimmed[0]!).some(Boolean) !== this.cells(r, p).some(Boolean)).length <= rows.length * 0.1
      })
      const full = (p: Part & { last: number }, h: number) => { for (let r = h; r <= p.last; r++) if (this.cells(r, p).filter(Boolean).length * 2 < p.right - p.left + 1) return false; return true }
      const [main] = trimmed
      /** 只佔了上面一小段：旁邊放的對照表。 */
      const short = (p: Part) => main!.to - main!.from > 8 && (p.to - p.from) * 2 < main!.to - main!.from
      // 「收入」「支出」各寫在自己那一塊的上面，欄位不同，長度也不同。
      const labelled = !whole && level !== null && !!level && heads.every((h) => h === level) && trimmed.every((p) => { const c = this.cells(level - 1, p); return c.filter(Boolean).length === 1 && !!c[0] && c[0].length < 8 })
        && trimmed.slice(1).every((p) => !this.sameNames(level, main!, level, p) && this.rows.filter((_, r) => r > level && this.cells(r, main!).some(Boolean) !== this.cells(r, p).some(Boolean)).length > 2)
      if (labelled) sides = trimmed
      else if (!whole && heads.every((h) => h !== null) && trimmed.slice(1).every((p, i) => p.last !== main!.last && !(p.to === main!.to && heads[i + 1] === heads[0] && !short(p)) && (short(p) || full(p, heads[i + 1]!)))
        && !trimmed.slice(1).every((p, i) => this.sameNames(heads[0]!, main!, heads[i + 1]!, p))) sides = trimmed
    }
    // 上面的條件寫在最左邊、表格從第四欄開始時，左邊空的幾欄不算。
    const empty = (p: Part, c: number) => { for (let r = p.from; r <= p.to; r++) if (this.rows[r]![c]) return false; return !this.merges.some((m) => m.left <= c && m.right >= c && m.top >= p.from && m.top <= p.to) }
    const narrow = (p: Part) => { while (p.left < p.right && empty(p, p.left)) p.left++; return p }
    return [...sides.flatMap((p) => this.stacked(p)).map(narrow), ...beside]
  }
  sameNames(r: number, a: Part, q: number, b: Part) {
    const [x, y] = [this.cells(r, a), this.cells(q, b)]
    return x.length === y.length && x.every((v, i) => compact(v) === compact(y[i]!))
  }

  /** 上下好幾份：空一列之後，出現另一組欄位名稱。 */
  stacked(side: Part): Part[] {
    const used = (r: number) => this.cells(r, side).some(Boolean)
    const chunks: Part[] = []
    let previous: number | null = null
    for (let r = side.from; r <= side.to; r++) {
      if (!used(r)) continue
      if (previous === null || this.lines[r]! - this.lines[previous]! > 1) chunks.push({ ...side, from: r, to: r })
      else chunks.at(-1)!.to = r
      previous = r
    }
    const parts: Part[] = []
    /** 目前這一份的欄位名稱在哪一列。 */
    let head: number | null = null
    for (const chunk of chunks) {
      const opens = this.opens(chunk)
      const current = parts.at(-1)
      // 目前為止每一列都只寫了一格：那是標題與說明，不是另一份表格。
      if (current && opens !== null && !this.tabular(current)) { current.to = chunk.to; head = opens; continue }
      if (!current) { parts.push({ ...chunk }); head = opens; continue }
      if (opens !== null && head === null) { const found = this.findHead(current); if (found.found) head = found.at }
      const separate = opens !== null && head !== null && !this.sameNames(head, side, opens, side) && this.differs(current, head, chunk, opens)
      if (separate) { parts.push({ ...chunk }); head = opens } else { current.to = chunk.to; head ??= opens }
    }
    return parts
  }
  /** 有一列寫了兩格以上。 */
  tabular(part: Part) {
    // 「印表日期：…」「頁次：1/3」也是說明。
    for (let r = part.from; r <= part.to; r++) { const cells = this.cells(r, part).filter(Boolean); if (cells.length > 1 && !cells.every((v) => LABELLED.test(v) || PAGE.test(v))) return true }
    return false
  }
  /** 新的一段和上面的內容對不起來。 */
  differs(current: Part, head: number, chunk: Part, opens: number) {
    // 每一頁都先印一次報表名稱與頁次，再印欄位名稱。
    for (let h = head; h <= Math.min(current.to, head + 3); h++) if (this.cells(h, current).filter(Boolean).length > 1) for (let r = chunk.from; r <= Math.min(chunk.to, chunk.from + 5); r++) if (this.sameNames(h, current, r, chunk)) return false
    const above = this.shapes(current, head + 1)
    const names = this.cells(opens, chunk)
    // 左右並排的幾份排不下，最後一份放在下面，只有左邊有名稱。
    const upper = this.cells(head, current), count = names.filter(Boolean).length
    if (count > 1 && count < upper.length && names.slice(0, count).every((v, i) => v && compact(v) === compact(upper[i]!)) && upper.slice(count).map(compact).join().includes(names.slice(0, count).map(compact).join())) return false
    const typed = names.flatMap((v, i) => (v && above[i] !== 'text' ? [shapeOf(v) === above[i]] : []))
    if (typed.some((fits) => !fits) && !typed.some(Boolean)) return true
    const usual = this.cells(head, current).filter(Boolean).length
    if (names.filter(Boolean).length >= usual * 1.5) return true
    return names.filter(Boolean).length <= usual / 2 && this.cells(opens + 1, chunk).filter(Boolean).length <= usual / 2
  }

  /** 欄位名稱往上、往下總共有幾列。 */
  headRows(part: Part, at: number): [number, number] {
    let [top, bottom] = [at, at]
    const partial = (r: number) => this.merges.some((m) => m.top === r && m.right > m.left && m.left >= part.left && m.right <= part.right && this.span(r, m.left, part.left, part.right) > 1)
    while (top > part.from && this.lines[top]! - this.lines[top - 1]! === 1) {
      const upper = this.cells(top - 1, part), lower = this.cells(top, part)
      const cells = upper.filter(Boolean)
      if (!cells.every((v) => labelLike(v) && !/[：:]$/.test(v) && !PAGE.test(v))) break
      // 沒有合併時，大類的右邊要空著，才蓋得住下面好幾欄。
      // 下面一列有兩組一樣的名稱，上面一列說的是哪一組：「上月｜｜本月｜」「借方｜貸方｜借方｜貸方」。
      const groups = !partial(top - 1) && cells.length > 1 && cells.every((v) => v.length < 7) && cells.length < upper.length && !!upper[0] && lower.every(Boolean) && new Set(lower).size < lower.length && upper.every((v, i) => v || lower[i])
        && lower.every((v, i) => lower.indexOf(v) === i || upper.slice(lower.indexOf(v) + 1, i + 1).some(Boolean))
      if (!groups && !partial(top - 1) && (cells.length < 2 || upper[0] && lower[0] || upper.some((v, i) => v && upper[i + 1] && lower[i]))) break
      // 從第一欄開始的大標題，旁邊又寫了日期或圖例，看起來也像大類。
      if (cells.length === 1 && cells[0]!.length > 5 && /(名單|名冊|一覽表|紀錄表|明細表|清冊)$/.test(cells[0]!)) break
      if (upper[0] && this.span(top - 1, part.left, part.left, part.right) > 1 && cells.some((v) => /(表|簿|冊|單|清點|盤點|紀錄|記錄|一覽|明細|統計)$|[＝=]/.test(v) || YEAR.test(v) || v.length > 10)) break
      top--
    }
    while (bottom < part.to - 1) {
      const next = this.cells(bottom + 1, part)
      const filled = filledOf(next)
      if (!filled.length) break
      // 有一格合併到下一列，那一列一定也是欄位名稱。
      if (this.merges.some((m) => m.top >= top && m.top <= bottom && m.bottom > bottom && m.left >= part.left && m.right <= part.right && this.rows[m.top]![m.left])) { bottom++; continue }
      // 「(40分)」是配分，不是負數。
      const numbered = filled.length > 1 && filled.every((i, k) => next[i] === String(k + 1)) && !next[0]
      // 公文報表的欄號：(1) (2) (3)=(1)-(2)。
      const coded = filled.length > 1 && filled.every((i, k) => new RegExp(`^[（(]${k + 1}[)）]`).test(next[i]!))
      // 薪資表的算式：A、B、E=A+B。
      const lettered = filled.length > 2 && filled.every((i) => /^[A-Z]([=＝][A-Z+\-−*/×÷()（）\d至~～]+)?$/.test(next[i]!)) && filled.some((i) => /[=＝]/.test(next[i]!))
      // 第一次出現的 (1) (2)，後面寫著怎麼算：(3)=(1)-(2)、(3)/(2)。
      if (filled.length > 2 && !next[0] && filled.every((i) => /^[（(]\d{1,2}[)）]([=＝+\-−*/×÷]?[（(]\d{1,2}[)）])*$/.test(next[i]!))) { bottom++; break }
      // 問卷匯出：「Q1」底下是題目。
      const before = this.cells(bottom, part)
      if (filled.length > 1 && !next[0] && filled.every((i) => /^Q\d{1,2}$/i.test(before[i]!) && !readNumber(next[i]!)) && before.every((v, i) => !/^Q\d{1,2}$/i.test(v) || next[i])) { bottom++; break }
      if (lettered) { bottom++; break }
      // 團購單的品名底下是單價。
      const after = this.cells(Math.min(bottom + 2, part.to), part)
      if (filled.length > 1 && !next[0] && !next[1] && after[0] && filled.every((i) => /^(NT)?[$＄]\s*\d[\d,]*$/.test(next[i]!) && this.cells(bottom, part)[i]) && filled.some((i) => after[i] && !/[$＄]/.test(after[i]!))) { bottom++; break }
      // 日期 1、2、3 底下的一列是星期。
      const names = this.cells(bottom, part)
      if (filled.length > 2 && !next[0] && filled.every((i) => /^\d{1,2}[/.月]\d{1,2}日?$/.test(next[i]!) && /^(星期|週|周|禮拜)?[（(]?[一二三四五六日][)）]?$/.test(names[i]!))) { bottom++; break }
      if (filled.length > 4 && filled.every((i) => /^[（(]?[一二三四五六日][)）]?$/.test(next[i]!) && /^\d{1,2}$|\d日?$/.test(names[i]!))) { bottom++; break }
      if (!numbered && !coded && !filled.every((i) => labelLike(next[i]!) || /^[（(]\s*\d+\s*[^\d\s,.)）]+[)）]$/.test(next[i]!))) break
      const above = this.names(part, top, bottom, false)
      if (!this.isUnits(next, filled, bottom + 1, part) && !this.isTranslation(above, next, filled, bottom + 1, part) && !this.isLower(part, bottom, next, filled)) break
      bottom++
    }
    return [top, bottom]
  }
  /** 「(台)」「公克」「次/分」：寫在數字欄位上面，第一欄空著。 */
  isUnits(next: string[], filled: number[], at: number, part: Part) {
    if (filled.every((i) => /^[（(［\[].{1,12}[)）\]］]$/.test(next[i]!))) return true
    if (next[0] || filled.some((i) => next[i]!.length > 6)) return false
    // 「四月份」「五月份」單獨寫在同一欄，是組名。
    if (filled.length === 1 && this.rows.slice(at + 1, part.to + 1).some((r) => filledOf(r.slice(part.left, part.right + 1)).join() === filled.join())) return false
    const below = this.shapes(part, at + 1)
    return filled.filter((i) => below[i] === 'number').length * 2 > filled.length
  }
  isTranslation(above: string[], next: string[], filled: number[], at: number, part: Part) {
    const chinese = new RegExp(`[${CJK}]`)
    const named = filledOf(above)
    // 「ITEM_NO」底下寫「品號*」。
    if (filled.length === named.length && named.length > 2 && named.every((i) => /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/i.test(above[i]!)) && named.filter((i) => /_/.test(above[i]!)).length > 1 && filled.every((i) => chinese.test(next[i]!))) return true
    if (filled.length < named.length * 0.7 || !named.every((i) => chinese.test(above[i]!)) || !filled.every((i) => /^[a-z][a-z\d .()/&'_㎡%#-]*$/i.test(next[i]!))) return false
    // 下面的資料不是同樣的英文。
    const below = this.shapes(part, at + 1)
    return filled.filter((i) => below[i] !== 'text' || this.rows.slice(at + 1, at + 6).some((r) => chinese.test(r[part.left + i]!))).length * 2 >= filled.length
  }
  /** 下面一列是細項：填在大類底下，其他地方空著。 */
  isLower(part: Part, upper: number, next: string[], filled: number[]) {
    // 「學員」直的合併了兩列，下面就是資料，不是空著等細項。
    const above = this.cells(upper, part).map((v, i) => v || (this.merges.some((m) => m.top < upper && m.bottom === upper && m.left <= part.left + i && m.right >= part.left + i && this.rows[m.top]![m.left]) ? '｜' : ''))
    const under = new Set<number>()
    for (const m of this.merges) if (m.top <= upper && m.bottom === upper && m.right > m.left) for (let c = m.left; c <= m.right; c++) under.add(c - part.left)
    const merged = under.size > 0
    above.forEach((v, i) => { if (!v) { under.add(i); if (!merged && i && above[i - 1]) under.add(i - 1) } })
    // 大類只有一欄時沒有合併，底下照樣有細項。
    if (merged && filled.length === next.length && filled.filter((i) => under.has(i)).length * 2 >= next.length && above.every((v, i) => v || under.has(i))) {
      const { head, data } = this.evidence(upper + 1, part)
      return head > 0 && data === 0
    }
    return filled.length >= 2 && filled.every((i) => under.has(i)) && (merged || above.some((v, i) => v && !next[i]) && above.some((v, i) => !v && next[i]))
  }
  /** 「上學期」「下學期」底下都是國語、數學、英語，再右邊的「評語」不屬於下學期。 */
  beyond(r: number, k: number, c: number, part: Part) {
    const under = this.rows[r + 1]!.slice(part.left, part.right + 1).map(compact), start = k - part.left
    let before = start - 1
    while (before >= 0 && !this.rows[r]![part.left + before]) before--
    const size = start - before
    return before >= 0 && size > 1 && c - k >= size && !this.rows[r]!.slice(k + 1, part.right + 1).some(Boolean) && under.slice(before, start).every((v, i) => v && v === under[start + i])
  }
  /** 每一欄的名稱；好幾列時從上往下接起來。 */
  names(part: Part, top: number, bottom: number, join = true) {
    return Array.from({ length: part.right - part.left + 1 }, (_, i) => {
      const words: string[] = []
      for (let r = top; r <= bottom; r++) {
        const c = part.left + i
        let v = this.rows[r]![c]!
        if (!v && r < bottom) {
          const m = this.merges.find((x) => x.top <= r && x.bottom >= r && x.left <= c && x.right >= c)
          if (m) v = m.top === r || m.top < top ? this.rows[m.top]![m.left]! : ''
          // 沒有合併時，大類寫在第一格，右邊空著的都屬於它。
          else if (!this.merges.some((x) => x.top === r && x.right > x.left) && this.rows.slice(r + 1, bottom + 1).some((x) => x[c])) for (let k = c - 1; k >= part.left && !v; k--) { if (this.rows.slice(top, r).some((x) => x[k + 1])) break; v = this.rows[r]![k]!; if (v && this.beyond(r, k, c, part)) { v = ''; break } }
        }
        // 「血壓」合併兩欄，底下沒有細項，但兩欄都有內容。
        if (!v && r === bottom && !words.length && this.rows.slice(bottom + 1, part.to + 1).some((x) => x[c])) {
          const m = this.merges.find((x) => x.top >= top && x.top <= r && x.bottom >= r && x.left < c && x.right >= c)
          if (m && this.span(m.top, m.left, part.left, part.right) > 1) v = this.rows[m.top]![m.left]!
        }
        v = cleanName(v)
        if (v && words.at(-1) !== v) words.push(v)
      }
      return join ? words.join(' ') : words.at(-1) ?? ''
    })
  }
}

const CHINESE = new RegExp(`[${CJK}]`)

/** 每一列從第二格起都是同一種內容，而且每一列不一樣：欄位名稱在最左邊。 */
/** 常常拿來當欄位名稱的字。 */
export const FIELD = /(姓名|名稱|組長|隊長|組員|隊員|成員|題目|主題|科別|日期|時間|時段|地點|地址|教室|電話|手機|分機|科目|作業|單價|售價|金額|費用|租金|數量|人數|備註|負責人|聯絡人|老師|講師|店長|^誰.{0,4}|^什麼.{0,3}|^東西)\s*\d*[:：]?$/

function sideways(lines: string[][], folded = false) {
  if (lines.length < 4 || lines[0]!.length < 3 || lines.length > 60) return false
  // 寫在欄位名稱上面的合計。
  if (TOTAL.test(compact(lines[0]![0]!))) return false
  // 「品名｜價格｜品名｜價格」是左右並排的兩份。
  const top = lines[0]!.map(compact)
  if (top[0] && top.slice(1).includes(top[0])) return false
  const names = lines.map((l) => l[0]!)
  if (!names.every((n) => n && labelLike(n)) || new Set(names).size !== names.length) return false
  const kindOf = (list: string[]) => {
    const values = list.filter((v) => v && !isNothing(v))
    // 批號 FL25A07、HA2291，血型 A、O：代號、記號和文字混在一起，還是文字。
    // 手機有的掉了開頭的 0；生日有的寫 84/5/16。
    const seen = new Set(values.map((v) => (/^0?9\d{8}$/.test(v) ? 'code' : /^\d{2}([/.])\d{1,2}\1\d{1,2}$/.test(v) ? 'date' : shapeOf(v))))
    const all = seen.size > 1 && [...seen].every((k) => k === 'text' || k === 'code' || k === 'mark') ? new Set<Shape>(['text']) : seen
    return values.length < 2 ? null : all.size === 1 ? [...all][0]! : 'mixed'
  }
  // 內容全部是文字時，看左邊是不是「題目、組長、組員1、組員2」，上面是不是「第一組、第二組」。
  const tops = lines[0]!.slice(1).filter(Boolean), bare = tops.map((v) => v.replace(/[\d一二三四五六七八九十]+/g, '#'))
  if (tops.length > 2 && bare[0]!.includes('#') && new Set(bare).size === 1 && new Set(tops).size === tops.length && names.slice(1).filter((n) => FIELD.test(n)).length >= Math.max(3, (names.length - 1) * 0.6) && !tops.some((v) => FIELD.test(v))) return true
  // 直的看每一欄都是同一種內容，就是一般的表格。
  const down = lines[0]!.slice(1).map((_, c) => kindOf(lines.slice(1).map((l) => l[c + 1]!)))
  if (down.filter((k) => k === 'mixed').length * 2 <= down.length) return false
  const kinds = lines.slice(1).map((l) => (l.length > 3 && l.slice(1).every((v) => /^[（(]?[一二三四五六日天][)）]?$/.test(v)) ? 'date' as const : kindOf(l.slice(1))))
  const known = kinds.filter((k) => k !== null)
  const mixed = known.filter((k) => k === 'mixed').length, typed = known.filter((k) => k !== 'text' && k !== 'mixed').length
  // 「上網量：3GB、12GB、不限」：偶爾有一項寫法不一樣。
  return known.length >= 3 && (!mixed || mixed * (folded ? 2 : 4) <= known.length && typed >= (folded ? 2 : 3)) && typed >= (folded ? 1 : 2) && new Set(known.filter((k) => k !== 'mixed')).size >= 2
}

/** 顏色與刪除線不會帶進來；換了排法的表格也要說。 */
function looksOf(grid: Grid): Note[] {
  const notes: Note[] = []
  for (const [kind, text] of [['color', '塗了顏色，顏色不會帶進來'], ['strike', '畫了刪除線（劃掉），仍然當成一般的內容放進來']] as const) {
    const found = grid.aside?.filter((a) => a.kind === kind) ?? []
    if (found.length) notes.push({ text: `有 ${found.length.toLocaleString()} 格${text}`, cells: [...new Set(found.map((a) => a.text))] })
  }
  const aside = grid.aside?.filter((a) => a.kind === 'note' || a.kind === 'link') ?? []
  if (aside.length) notes.push({ text: '儲存格的附註或連結沒有放進來', cells: aside.map((a) => a.text) })
  if (grid.images) notes.push({ text: `工作表裡有 ${grid.images.toLocaleString()} 個圖片或圖表，不會帶進來。` })
  return notes
}

/** 一張一張往下排的小卡片：左邊是欄位名稱，右邊是內容，每一張都從同一個名稱開始。一列可以放好幾項，也可以左右並排好幾張。 */
function readCards(reader: Reader): Tidy | null {
  const wide = reader.columns.length
  if (reader.merges.some((m) => m.bottom > m.top)) return null
  const label = (v: string) => cleanName(v.replace(/\s*[:：]$/, ''))
  // 「品名｜價格｜品名｜價格」是左右並排的兩份表。
  const heading = reader.rows.find((r) => r.filter(Boolean).length > 3)?.filter(Boolean).map(compact)
  if (heading && heading.length % 2 === 0 && heading[0] !== heading[1] && heading.every((v, i) => labelLike(v) && v === heading[i % 2])) return null
  const written = (v: string) => /^([^：:]{1,12})[：:]\s*([\s\S]*)$/.exec(v)
  // 每一格都是「名稱：內容」。
  const inside = wide === 1 || wide < 7 && reader.rows.filter((r) => r.some(Boolean) && r.every((v) => !v || written(v)?.[2])).length >= reader.rows.filter((r) => r.some(Boolean)).length * 0.7
  if (!inside && (wide > 16 || wide % 2)) return null
  /** 每一列有幾組「名稱、內容」。 */
  const pairs = reader.rows.map((r) => {
    if (!inside) return Array.from({ length: wide / 2 }, (_, i) => [r[i * 2]!, r[i * 2 + 1]!] as const)
    return r.map((v) => { const m = written(v); return m ? [m[1]!, m[2]!] as const : [v, ''] as const })
  })
  // 「更新日期：…」只寫了一次，不是卡片的第一項。
  const opening = pairs.map(([p]) => (p![0] && p![1] && labelLike(label(p![0])) ? label(p![0]) : ''))
  // 「通訊錄匯出｜共 9 筆」只在最上面寫了一次。
  const times = (k: string) => opening.filter((x) => x === k).length, top = opening.find(Boolean)
  const again = !inside && !(top && times(top) === 1 && opening.some((k) => k && times(k) > 2)) ? -1 : opening.findIndex((k, i) => k && opening.includes(k, i + 1))
  const start = again < 0 ? opening.findIndex(Boolean) : again
  if (start < 0) return null
  const first = label(pairs[start]![0]![0])
  // 上面有一列寫滿不同的欄位名稱、底下也幾乎格格都有內容，就是普通的清單，只是第一欄（部門）一直重複。
  const top0 = reader.rows.find((r) => r.some(Boolean))!, below = reader.rows.slice(start).filter((r) => r.some(Boolean))
  if (!inside && wide > 2 && reader.rows.indexOf(top0) < start && top0.every((v) => v && labelLike(v)) && new Set(top0.map(compact)).size === wide && below.filter((r) => r.every(Boolean)).length >= below.length * 0.8) return null
  // 第一個名稱在同一列又出現，就是左右並排好幾張。
  const places = pairs[start]!.flatMap(([l], i) => (l && label(l) === first ? [i] : []))
  const size = places[1] ?? pairs[start]!.length
  if (!places.every((p, i) => p === i * size)) return null
  const known = new Set(pairs.slice(start).flatMap((row) => row.flatMap(([l, v]) => (l && v ? [label(l)] : []))))
  const rest: string[] = pairs.slice(0, start).flatMap((_, i) => reader.rows[i]!.filter(Boolean))
  const cards: Map<string, string>[] = []
  let block: Map<string, string>[] = []
  for (const row of pairs.slice(start)) {
    if (label(row[0]![0]) === first) cards.push(...block = Array.from({ length: Math.ceil(row.length / size) }, () => new Map()))
    for (const [i, [l, v]] of row.entries()) {
      if (!l && !v) continue
      // 右邊有內容，左邊卻沒有名稱。
      if (!l) return null
      if (!known.has(label(l))) { rest.push(l); continue }
      const card = block[Math.floor(i / size)]!
      if (card.has(label(l))) return null
      card.set(label(l), v)
    }
  }
  const filled = cards.filter((c) => c.size)
  // 有些卡片少了幾項：缺的項目放在它原本的前一項後面。
  const header: string[] = []
  for (const k of new Set(filled.flatMap((c) => [...c.keys()]))) {
    const before = new Set(filled.flatMap((c) => { const all = [...c.keys()], i = all.indexOf(k); return i < 0 ? [] : all.slice(0, i) }))
    header.splice(header.findLastIndex((h) => before.has(h)) + 1, 0, k)
  }
  if (filled.length < 2 || header.length < 3 || header.length > 40 || !header.every(labelLike) || filled.filter((c) => c.size * 2 > header.length).length < filled.length * 0.6 || filled.length * header.length < 8) return null
  return {
    header, rows: filled.map((c) => header.map((h) => c.get(h) ?? '')), head: start, sure: true, parts: [first], part: 0,
    notes: [
      { text: `左邊是欄位名稱、右邊是內容的 ${filled.length.toLocaleString()} 張卡片，已經整理成一張一列。`, guess: 'turn', undo: '不要轉' },
      ...rest.length ? [{ text: '表格上面、下面或卡片之間的文字沒有放進資料', cells: [...new Set(rest)] }] : [], ...looksOf(reader.grid),
    ],
  }
}

/** 名稱一列、內容一列，兩三排才是一筆，每一筆都重複一次名稱。 */
function readSlips(reader: Reader): Tidy | null {
  if (reader.merges.some((m) => m.bottom > m.top)) return null
  // 每一張上面都印著同樣的抬頭。
  const single = reader.rows.map((cells) => { const f = cells.filter(Boolean); return f.length === 1 ? f[0]! : '' }), banner = single.find((v, i) => v && single.indexOf(v) !== i)
  const rows = reader.rows.map((cells, at) => ({ cells, at })).filter(({ cells, at }) => cells.some(Boolean) && !(banner && single[at] === banner))
  const key = (r: { cells: string[] }) => r.cells.map(compact).join('\t')
  const start = rows.findIndex((r) => filledOf(r.cells).length > 1 && r.cells.filter(Boolean).every(labelLike))
  if (start < 0) return null
  const body = rows.slice(start)
  const period = body.findIndex((r, i) => i > 0 && key(r) === key(body[0]!))
  if (period < 4 || period % 2 || period > 12 || body.length < period * 2) return null
  const names = Array.from({ length: period / 2 }, (_, i) => body[i * 2]!)
  if (!names.every((n) => n.cells.filter(Boolean).every(labelLike))) return null
  let end = body.length
  while (end > 0 && (end % period || key(body[end - period]!) !== key(body[0]!))) end--
  for (let i = 0; i < end; i += 2) if (key(body[i]!) !== key(names[i / 2 % names.length]!)) return null
  if (end < period * 2) return null
  // 沒有名稱卻有內容時，不能用這種讀法。
  if (body.slice(0, end).some((r, i) => i % 2 && r.cells.some((c, k) => c && !body[i - 1]!.cells[k]))) return null
  const all = names.flatMap((n, i) => filledOf(n.cells).map((column, k, list) => ({ line: i * 2 + 1, column, name: cleanName(n.cells[column]!), order: k, wide: list.length })))
  // 一頁左右各印一張，每一列的名稱都重複同樣幾次。
  const copies = [4, 3, 2].find((k) => all.every((p) => p.wide % k === 0 && all.some((q) => q.line === p.line && q.order === p.order % (p.wide / k) && q.name === p.name))) ?? 1
  const sheets = Array.from({ length: copies }, (_, k) => all.filter((p) => Math.floor(p.order / (p.wide / copies)) === k))
  const places = sheets[0]!
  const rest = [...banner ? [banner] : [], ...[...rows.slice(0, start), ...body.slice(end)].flatMap((r) => r.cells.filter(Boolean))]
  return {
    header: places.map((p) => p.name), rows: Array.from({ length: end / period }, (_, i) => sheets.map((s) => s.map((p) => body[i * period + p.line]!.cells[p.column]!))).flat().filter((r) => r.some(Boolean)),
    head: rows[start]!.at, sure: true, parts: [places[0]!.name], part: 0,
    notes: [
      { text: `每 ${period} 列是一筆，已經整理成一列一筆。`, guess: 'turn', undo: '不要轉' },
      ...rest.length ? [{ text: '表格上面或下面的文字沒有放進資料', cells: rest }] : [], ...looksOf(reader.grid),
    ],
  }
}

/** 左右並排、欄位一樣的好幾份：改成上下接起來；每一份上面各有名稱時，變成組名。 */
function unfold(reader: Reader, part: Part, top: number, bottom: number) {
  const width = part.right - part.left + 1
  for (let t = top; t <= bottom; t++) {
    const names = reader.names(part, t, bottom)
    const copies = [6, 5, 4, 3, 2].find((k) => Number.isInteger(width / k) && width / k >= 2 && names.filter(Boolean).length >= Math.max(2 * k, width - k) && names.every((h, i) => compact(h) === compact(names[i % (width / k)]!)))
    if (!copies) continue
    const w = width / copies
    const starts = Array.from({ length: copies }, (_, k) => k * w)
    const label = t > part.from ? reader.cells(t - 1, part) : []
    const titles = label.filter(Boolean), keys = titles.map((v) => LABELLED.exec(v)?.[1])
    // 「A 棟」「B 棟」這種同一套的名稱；標題和修訂日期不算。
    const alike = keys[0] ? keys.every((k) => k === keys[0]) : titles.every((v) => v.length < 13) && [(v: string) => String(v.length), (v: string) => v[0]!, (v: string) => v.at(-1)!].some((f) => new Set(titles.map(f)).size === 1)
    const named = label.length > 0 && filledOf(label).join() === starts.join() && new Set(titles).size === copies && alike
    if (t > top && !named) continue
    // 「小隊：海豚隊」底下還有「隊輔：阿凱」。
    const more: string[][] = []
    while (named && keys[0] && t - 2 - more.length >= part.from) {
      const upper = reader.cells(t - 2 - more.length, part), kinds = upper.filter(Boolean).map((v) => LABELLED.exec(v)?.[1])
      if (filledOf(upper).join() !== starts.join() || !kinds[0] || kinds[0] === keys[0] || !kinds.every((k) => k === kinds[0])) break
      more.unshift(upper)
    }
    const rest: string[] = []
    for (let r = part.from; r < (named ? t - 1 - more.length : t); r++) rest.push(...reader.cells(r, part).filter(Boolean))
    // 空一列之後，每一份都只寫了一兩格的，是整張表的說明。
    let to = part.to
    for (let r = part.to; r > bottom; r--) {
      const cells = reader.cells(r, part).filter(Boolean)
      const total = !reader.cells(r, part).slice(w).some(Boolean) && r > bottom + 2 && cells.length * 2 <= w && cells.length > 0 && (TOTAL.test(compact(cells[0]!)) || SUMMARY.test(compact(cells[0]!))) && cells.slice(1).every((v) => readNumber(v))
      const totals = r > bottom + 2 && cells.length > 0 && starts.every((s) => { const own = reader.cells(r, part).slice(s, s + w); return !own.some(Boolean) || TOTAL.test(compact(own[0]!)) && own.slice(1).every((v) => !v || isNothing(v) || !!readNumber(v)) })
      if (r === to && (total || totals || cells.length === 1 && shapeOf(cells[0]!) !== 'date' && (cells[0]!.length > 5 || /[：:]$/.test(cells[0]!) || reader.cells(r, part)[0] && !CHINESE.test(reader.cells(bottom + 1, part)[0]!) && CHINESE.test(cells[0]!)) || cells.length > 0 && cells.every((v) => SIGNER.test(v)))) { to = r - 1; continue }
      const busy = starts.filter((s) => reader.cells(r, part).slice(s, s + w).some(Boolean))
      // 只有其中一份的下面，空一列之後另外寫了一塊：「緊急聯絡」。
      let head = r
      while (head > bottom + 1 && reader.lines[head]! - reader.lines[head - 1]! === 1) head--
      const own = busy.length === 1 && head > bottom + 2 && reader.cells(head, part).filter(Boolean).length === 1 && Array.from({ length: r - head }, (_, i) => head + i).every((q) => starts.every((s) => s === busy[0] || !reader.cells(q, part).slice(s, s + w).some(Boolean))) && !LABELLED.test(reader.cells(head, part).find(Boolean)!)
      if (own) { r = head; to = head - 1; continue }
      if (starts.some((s) => reader.cells(r, part).slice(s, s + w).filter(Boolean).length * 2 >= w && w > 2)) break
      if (reader.lines[r]! - reader.lines[r - 1]! > 1) to = r - 1
    }
    for (let r = to + 1; r <= part.to; r++) rest.push(...reader.cells(r, part).filter(Boolean))

    const rows: string[][] = [], lines: number[] = [], merges: Merge[] = [], titled: number[] = []
    const place = new Map<string, number>()
    // 下面又印了一次名稱，就是另一排；一排讀完再讀下一排。
    const bands = [bottom + 1]
    /** 只寫了「車次：1車」的一列，屬於底下的左右兩半。 */
    const labelled = (r: number) => { const cells = reader.cells(r, part), filled = filledOf(cells); return filled.length === 1 && filled[0] === 0 && LABELLED.test(cells[0]!) }
    for (let r = bottom + 2; r <= to; r++) if (starts.every((s, i) => { const [x, y] = [reader.cells(t, part).slice(s, s + w), reader.cells(r, part).slice(s, s + w)]; return x.every((v, c) => compact(v) === compact(y[c]!)) || i > 0 && !y.some(Boolean) })) {
      let from = named ? r - 1 : r
      while (!named && from > bottom + 1 && labelled(from - 1) && reader.lines[from]! - reader.lines[from - 1]! === 1) from--
      bands.push(from)
    }
    const keysBelow = new Set(bands.length > 1 ? Array.from({ length: to - bottom }, (_, i) => bottom + 1 + i).filter(labelled).map((r) => LABELLED.exec(reader.cells(r, part)[0]!)![1]) : [])
    let lead = t
    while (!named && lead > part.from && labelled(lead - 1) && (lead < t || keysBelow.has(LABELLED.exec(reader.cells(lead - 1, part)[0]!)![1]))) lead--
    if (lead < t) { const kept = Array.from({ length: t - lead }, (_, i) => reader.cells(lead + i, part)[0]!); for (const v of kept) rest.splice(rest.lastIndexOf(v), 1) }
    const add = (cells: string[], r: number, k: number, gap = 0) => { place.set(`${r},${k}`, rows.length); rows.push(cells); lines.push((lines.at(-1) ?? 0) + 1 + gap) }
    for (let r = lead; r <= bottom; r++) add(reader.cells(r, part).slice(0, w), r, 0)
    for (const [n, from] of bands.entries()) for (const [k, s] of starts.entries()) {
      if (named && !n) for (const [i, upper] of more.entries()) { titled.push(rows.length); merges.push({ top: rows.length, left: 0, bottom: rows.length, right: w - 1, wide: w }); add([upper[s]!, ...Array<string>(w - 1).fill('')], t - 1 - more.length + i, k) }
      if (named && !n) { titled.push(rows.length); merges.push({ top: rows.length, left: 0, bottom: rows.length, right: w - 1, wide: w }); add([label[s]!, ...Array<string>(w - 1).fill('')], t - 1, k) }
      let last = -1
      for (let r = from; r < (bands[n + 1] ?? to + 1); r++) {
        // 「監考：馮老師」寫在每一塊的最下面。
        if (r > from + 1 && labelled(r) && !labelled(r - 1) && r + 1 < reader.rows.length && reader.lines[r + 1]! - reader.lines[r]! > 1) { if (!k) rest.push(reader.cells(r, part)[0]!); continue }
        const cells = reader.cells(r, part).slice(s, s + w)
        // 每一份之間、原本就空著的地方，都留一列空白。
        if (cells.some(Boolean)) { add(cells, r, k, !named && last < 0 && (n || k) && cells.filter(Boolean).length > 1 || last >= 0 && reader.lines[r]! - reader.lines[last]! > 1 ? 1 : 0); last = r }
      }
    }
    for (const m of reader.merges) {
      const k = Math.floor((m.left - part.left) / w)
      const [a, b] = [place.get(`${m.top},${k}`), place.get(`${m.bottom},${k}`)]
      if (a === undefined || b === undefined || m.top < t || m.left < part.left || m.right > part.right) continue
      merges.push({ ...m, top: a, bottom: b, left: m.left - part.left - k * w, right: Math.min(w - 1, m.right - part.left - k * w) })
    }
    const aside = (reader.grid.aside ?? []).map((a) => {
      const k = Math.floor((a.column - part.left) / w), row = place.get(`${a.row},${k}`)
      return row === undefined ? { ...a, row: -1 } : { ...a, row, column: a.column - part.left - k * w }
    })
    return { copies, rest, top: lead, grid: { rows, lines, merges, aside, images: reader.grid.images, titled } as Grid }
  }
  return null
}

/** 像方格紙的表單，每個欄位都橫跨好幾格合併：每個欄位只留一欄。 */
function withoutPadding(grid: Grid): Grid {
  const wide = grid.rows[0]!.length
  const inner = Array.from({ length: wide }, () => 0)
  for (const m of grid.merges ?? []) if (m.right > m.left && m.right - m.left + 1 < wide * 0.6) for (let c = m.left + 1; c <= m.right; c++) inner[c] = inner[c]! + m.bottom - m.top + 1
  const dense = grid.rows.filter((r) => filledOf(r).length > 2).length
  // 每一列都合併了兩欄，空著的那一欄沒有讀進來，看起來像隔了一欄。
  const pad = Array.from({ length: wide }, (_, c) => { const list = (grid.merges ?? []).filter((m) => m.left <= c && m.right === c && m.wide > m.right - m.left + 1); return list.length > 2 && list.length >= dense * 0.7 ? Math.min(...list.map((m) => m.wide - (m.right - m.left + 1))) : 0 })
  if (grid.columns && pad.some(Boolean)) grid = { ...grid, columns: grid.columns.map((at, c) => at - pad.slice(0, c).reduce((a, b) => a + b, 0)) }
  const written = grid.rows.filter((r) => r.some(Boolean)).length
  const drop = inner.map((n) => n > 2 && n >= dense * 0.7 && n >= written * 0.55)
  if (!drop.some(Boolean)) return grid
  const to: number[] = []
  let next = -1
  for (const d of drop) to.push(d ? next : ++next)
  const rows = grid.rows.map((r) => {
    const cells = Array<string>(next + 1).fill('')
    r.forEach((v, c) => { if (v) cells[to[c]!] = cells[to[c]!] ? `${cells[to[c]!]} ${v}` : v })
    return cells
  })
  const kept = drop.flatMap((d, c) => (d ? [] : [c]))
  return {
    ...grid, rows, columns: grid.columns && kept.map((c, i) => grid.columns![c]! - (c - i)),
    merges: grid.merges!.map((m) => ({ ...m, left: to[m.left]!, right: to[m.right]! })).filter((m) => m.right > m.left || m.bottom > m.top),
    aside: grid.aside?.map((a) => ({ ...a, column: to[a.column] ?? a.column })), hiddenColumns: grid.hiddenColumns?.flatMap((c) => (drop[c] ? [] : [to[c]!])),
  }
}

/** 自成一欄的頁碼，或隔了一欄、只寫一格的提示：不是欄位。 */
function withoutStrays(grid: Grid, notes: Note[]): Grid {
  const columns = grid.columns ?? grid.rows[0]!.map((_, i) => i)
  if (columns.length < 4 || grid.rows.length < 4) return grid
  // 信件裡夾著一張小表：說明寫在最左邊那一欄，表格從第二欄開始。
  const dense = grid.rows.flatMap((r, i) => (filledOf(r).length > 2 ? [i] : []))
  // 表格從第二欄開始，只有標題寫在第一欄，也是一樣。
  const letter = dense.length > 2 && grid.rows.some((r) => r[0]) && grid.rows.every((r, i) => !r[0] || filledOf(r).length === 1 && (i < dense[0]! || i > dense.at(-1)!))
  const drop = columns.map((at, c) => {
    if (!c && letter) return true
    const cells = grid.rows.flatMap((r) => (r[c] ? [clean(r[c]!)] : []))
    // 好幾格的 5/4、5/6 是日期，不是第幾頁。
    if (!cells.length || cells.every((v) => PAGE.test(v)) && !(cells.length > 2 && cells.every((v) => /^\d{1,2}\/\d{1,2}$/.test(v)) && new Set(cells.map((v) => v.split('/')[1])).size > 1)) return true
    // 左右並排的兩份中間隔著的一欄，只有標題或人數剛好寫在那裡。
    if (cells.length === 1 && c > 1 && columns.length === c * 2 + 1 && grid.rows.some((r) => !r[c] && r.every((v, i) => i === c || v && (i > c || compact(v) === compact(r[i + c + 1]!))))) return true
    // 最左邊隔了一欄：「填寫說明」和底下的幾句話。
    if (!c && columns[1]! - at > 1 && grid.rows[0]!.length > 3 && /(說明|須知|注意|注意事項|提醒|規則|圖例|備註)[:：]?$/.test(cells[0]!) && cells.length > 1) return true
    // 最左邊隔了好幾欄，零星寫了幾件待辦的事。
    if (!c && columns[1]! - at > 2 && cells.length * 3 <= grid.rows.length && dense.length > 3 && !grid.rows[dense[0]!]![0]) return true
    // 最右邊隔了一欄：「主管核章」。
    if (c === columns.length - 1 && at - columns[c - 1]! > 1 && cells.length < 3 && /(核章|簽章|蓋章|核准|簽核)$/.test(cells[0]!)) return true
    // 最右邊隔了一欄：「紅底：急件」「平均脈搏｜74.6」。
    if (c === columns.length - 1 && at - columns[c - 1]! > 1 && grid.rows.length > 5 && cells.length < 3 && cells.some((v) => /[：:＝=]./.test(v) || readNumber(v)) && cells.some((v) => !readNumber(v))) return true
    return cells.length === 1 && c < columns.length - 3 && columns[c + 1]! - at > 1 && (!c || at - columns[c - 1]! > 1)
  })
  if (!drop.some(Boolean) || drop.filter((d) => !d).length < 2) return grid
  const cells = grid.rows.flatMap((r) => r.filter((v, c) => v && drop[c]))
  if (cells.length) notes.push({ text: '寫在表格旁邊的字沒有放進資料', cells })
  const to: number[] = []
  let next = 0
  for (const d of drop) to.push(d ? -1 : next++)
  return {
    ...grid, rows: grid.rows.map((r) => r.filter((_, c) => !drop[c])), columns: columns.filter((_, c) => !drop[c]),
    merges: grid.merges?.flatMap((m) => {
      const inside = to.slice(m.left, m.right + 1).filter((c) => c >= 0)
      return inside.length ? [{ ...m, left: inside[0]!, right: inside.at(-1)! }] : []
    }),
    aside: grid.aside?.map((a) => (drop[a.column] ? { ...a, row: -1 } : { ...a, column: to[a.column]! })), hiddenColumns: grid.hiddenColumns?.flatMap((c) => (drop[c] ? [] : [to[c]!])),
  }
}

/** 並排的好幾份，後面幾份的欄位名稱寫得比較低：往上對齊。 */
function level(grid: Grid): Grid {
  const wide = grid.rows[0]!.length, columns = grid.columns ?? grid.rows[0]!.map((_, i) => i)
  const starts = columns.flatMap((c, i) => (i && c - columns[i - 1]! > 1 ? [i] : [])), w = starts[0] ?? 0
  if (w < 2 || (starts.length + 1) * w !== wide || starts.some((s, i) => s !== (i + 1) * w)) return grid
  const cells = (r: number, s: number) => grid.rows[r]!.slice(s, s + w).map(compact)
  const top = grid.rows.findIndex((r) => r.slice(0, w).every((v) => v && labelLike(clean(v))))
  if (top < 0) return grid
  const down = starts.map((s) => grid.rows.findIndex((_, r) => cells(r, s).join('\t') === cells(top, 0).join('\t')) - top)
  if (down.some((d) => d < 0 || d > 8) || !down.some(Boolean) || starts.some((s, i) => grid.rows.slice(0, top + down[i]!).some((r) => r.slice(s, s + w).some(Boolean)))) return grid
  const by = [0, ...down], shift = (c: number) => by[Math.floor(c / w)]!
  return {
    ...grid, rows: grid.rows.map((_, r) => columns.map((_, c) => grid.rows[r + shift(c)]?.[c] ?? '')),
    merges: grid.merges?.map((m) => ({ ...m, top: Math.max(0, m.top - shift(m.left)), bottom: Math.max(0, m.bottom - shift(m.left)) })), aside: grid.aside?.map((a) => (a.row < 0 ? a : { ...a, row: a.row - shift(a.column) })),
  }
}

/** 舊系統的報表用空格對齊：每一列在同樣的位置都是空格，就是兩欄中間。中文字佔兩格。 */
export function byPosition(lines: string[]): string[][] | null {
  const cells = lines.map((l) => [...l].flatMap((ch) => (/[\u1100-\u115f\u2e80-\u9fff\uf900-\ufaff\uff00-\uff60\uffe0-\uffe6]/.test(ch) ? [ch, ''] : [ch])))
  const table = cells.filter((c) => (c.join('').trim().match(/\s{2,}/g)?.length ?? 0) > 1 && !RULE.test(c.join('')))
  // 「滅火器壓力      V」「合計      5,300」：只有兩格，但正好對在同樣的位置。
  const weak = cells.filter((c) => (c.join('').trim().match(/\s{2,}/g)?.length ?? 0) === 1 || /^\s*([（(][^（()）]+[)）]\s*)+$/.test(c.join('')))
  if (table.length < 4 && !(table.length > 1 && table.length + weak.length > 3) || (table.length < 4 ? table.length + weak.length : table.length) < lines.filter(Boolean).length * 0.5) return null
  // 「合計    1,047,350」的數字會跨到前一欄，不用來找欄位的位置。
  const plain = table.filter((c) => !/^\s*[合總小]\s*計/.test(c.join(''))), ruler = plain.length > 3 ? plain : table
  const long = Math.max(...ruler.map((c) => c.length))
  const empty = (i: number, share: number) => ruler.filter((c) => c[i] === undefined || c[i] === ' ' || c[i] === '\u3000').length >= ruler.length * share
  // 標題列偶爾會跨過去一點。
  const cuts: number[] = []
  let inside = false
  for (let i = 0; i < long; i++) { const blank = empty(i, 1); if (!blank && !inside) cuts.push(i); inside = !blank }
  if (cuts.length < 3) return null
  return cells.map((c) => {
    const text = c.join('')
    const fits = weak.includes(c) && cuts.every((at) => !at || !c[at - 1]?.trim() && c[at - 1] !== '')
    // 「第一季」「第二季」寫在最上面一層，和下面的欄位差一兩格。
    if (!fits && weak.includes(c) && cells.indexOf(c) < cells.indexOf(table[0]!)) {
      const placed = Array<string>(cuts.length).fill('')
      let near = true
      for (const m of text.matchAll(/\S+(\s\S+)*/g)) {
        const from = c.findIndex((_, i) => c.slice(0, i).join('').length === m.index && c[i] !== ''), to = cuts.findIndex((at) => Math.abs(at - from) < 3)
        if (to < 0 || placed[to]) near = false; else placed[to] = m[0]
      }
      if (near) return placed
    }
    const crossing = !ruler.includes(c) && cuts.some((at) => at > 0 && (c[at - 1]?.trim() || c[at - 1] === '') && c[at] !== undefined)
    if (!table.includes(c) && !fits || crossing) return [text.trim(), ...Array<string>(cuts.length - 1).fill('')]
    return cuts.map((from, i) => c.slice(from, cuts[i + 1] ?? c.length).join('').trim())
  })
}

/** 「女高音」直的合併在最左邊，連那一段的欄位名稱也一起蓋住：改成寫在每一段上面的一列。 */
function besideHeads(grid: Grid): Grid {
  const own = (grid.merges ?? []).filter((m) => m.left === 0 && m.right === 0 && m.bottom > m.top + 1 && grid.rows[m.top]![0])
  const names = (r: number) => grid.rows[r]!.slice(1).map(compact).join('\t')
  if (own.length < 2 || grid.rows[0]!.length < 3 || !own.every((m) => names(m.top) === names(own[0]!.top)) || grid.rows[own[0]!.top]!.slice(1).filter((v) => v && labelLike(v)).length < 2) return grid
  if (grid.rows.some((r, i) => r[0] && !own.some((m) => m.top === i) && filledOf(r).length > 1)) return grid
  const rows: string[][] = [], lines: number[] = [], to: number[] = []
  let line = 0
  for (const [i, r] of grid.rows.entries()) {
    if (i) line += (grid.lines?.[i] ?? i) - (grid.lines?.[i - 1] ?? i - 1)
    if (own.some((m) => m.top === i)) { rows.push([r[0]!, ...Array<string>(r.length - 2).fill('')]); lines.push(line++) }
    to.push(rows.length)
    rows.push(own.some((m) => m.top === i) || !r[0] ? r.slice(1) : [r[0], ...r.slice(2)])
    lines.push(line)
  }
  return { ...moved({ ...grid, merges: grid.merges!.filter((m) => !own.includes(m)) }, rows, lines, (r, c) => (c ? [to[r]!, c - 1] : null)), columns: grid.columns?.slice(1) }
}

/** 並排的表格上面的名稱，寫在了中間的空欄：移到右邊那一份的第一欄。 */
function besideTable(grid: Grid): Grid {
  const width = grid.rows[0]?.length ?? 0
  const columns = grid.columns ?? Array.from({ length: width }, (_, c) => c)
  const target = new Map<number, number>()
  for (let c = 1; c + 1 < width; c++) {
    const at = grid.rows.flatMap((r, i) => (r[c] ? [i] : []))
    const names = at.map((i) => LABELLED.exec(grid.rows[i]![c]!)?.[1])
    if (!at.length || at.length > 6 || columns[c + 1]! - columns[c]! > 1 || !names[0] || at.some((i) => grid.rows[i]![c + 1]) || grid.rows.filter((r) => r[c + 1]).length < at.length * 3) continue
    if (at.every((i, k) => !names[k] || grid.rows[i]!.some((v, x) => x < c && LABELLED.exec(v)?.[1] === names[k]))) target.set(c, c + 1)
  }
  if (!target.size) return grid
  const left = Array.from({ length: width }, (_, c) => c).filter((c) => !target.has(c))
  const to = (c: number) => left.indexOf(target.get(c) ?? c)
  const from = grid.lines ?? grid.rows.map((_, i) => i)
  return { ...moved(grid, grid.rows.map((r) => left.map((c) => r[c] || (target.has(c - 1) ? r[c - 1]! : ''))), from, (r, c) => [r, to(c)]), columns: left.map((c) => columns[c]!) }
}

/** 讀之前先處理：畫線的列、合併整張表高度的直書標題、整張表貼在同一欄。 */
function prepare(grid: Grid): { grid: Grid; notes: Note[] } {
  const notes: Note[] = [...grid.told ?? []]
  if (!grid.rows.length) return { grid, notes }
  // 一個字一行的直書。
  const upright = (v: string) => (/^\S(\s*\n\s*\S)+$/.test(v) && CHINESE.test(v) ? v.replace(/\s+/g, '') : v)
  grid = withoutPadding({ ...grid, rows: grid.rows.map((r) => r.map(upright)) })
  grid = level(withoutStrays(besideTable(besideHeads(grid)), notes))
  let { rows } = grid
  const drawn = rows.filter((r) => r.some(Boolean) && r.every((c) => !c || RULE.test(c)) && r.some((c) => /[^\s]{3}|(\S\s){3}/.test(c)))
  if (drawn.length) {
    rows = rows.map((r) => (drawn.includes(r) ? r.map(() => '') : r))
    notes.push({ text: `用符號畫的分隔線有 ${drawn.length.toLocaleString()} 列，已經略過`, cells: [...new Set(drawn.flatMap((r) => r.filter(Boolean)))] })
  }
  let result: Grid = { ...grid, rows }
  // 直書的標題合併了整張表的高度，不是一欄資料。
  const tall = grid.merges?.find((m) => m.left === m.right && m.left === 0 && (m.bottom - m.top + 1) >= rows.length * 0.7 && rows.length > 3 && rows.every((r, i) => !r[0] || i === m.top || i < m.top && filledOf(r).length === 1))
  if (tall && rows[0]!.length > 2) {
    notes.push({ text: '左邊直書的標題沒有放進資料', cells: rows.flatMap((r) => (r[0] ? [r[0]] : [])) })
    result = {
      ...result, rows: rows.map((r) => r.slice(1)), columns: (grid.columns ?? rows[0]!.map((_, i) => i)).slice(1),
      merges: grid.merges!.filter((m) => m.right > 0).map((m) => ({ ...m, left: Math.max(0, m.left - 1), right: m.right - 1 })),
      aside: grid.aside?.map((a) => (a.column === 0 ? { ...a, row: -1 } : { ...a, column: a.column - 1 })), hiddenColumns: grid.hiddenColumns?.flatMap((c) => (c ? [c - 1] : [])),
    }
  }
  const aligned = rows[0]!.length === 1 && rows.length > 2 && rows.filter((r) => /[|｜].*[|｜]/.test(r[0]!)).length < rows.length / 2 ? byPosition(rows.map((r) => r[0]!)) : null
  if (aligned) {
    notes.push({ text: `用空格對齊的報表，已經依位置分成 ${aligned[0]!.length} 欄。` })
    result = { ...result, columns: undefined, rows: aligned }
  } else if (rows[0]!.length === 1 && rows.length > 2) {
    for (const mark of ['\t', ',', '，', ';', '|', '｜', '／', '/', '、']) {
      const parts = rows.map((r) => r[0]!.split(mark))
      const counts = new Map<number, number>()
      for (const p of parts) if (p.length > 2) counts.set(p.length, (counts.get(p.length) ?? 0) + 1)
      const [size, n] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [0, 0]
      if (n < 3 || n < rows.filter((r) => r[0]).length * 0.7) continue
      notes.push({ text: `整張表貼在同一欄，已經用「${mark === '\t' ? 'Tab' : mark}」分成 ${size} 欄。` })
      result = { ...result, columns: undefined, rows: parts.map((p, i) => (p.length === size ? p.map((c) => c.trim()) : [rows[i]![0]!, ...Array<string>(size - 1).fill('')])) }
      break
    }
  }
  return { grid: result, notes }
}

interface Body { cells: string[]; at: number; group?: string; /** 每一種組名的內容。 */ under?: (string | undefined)[] }

/** 換掉列之後，讓合併的格子、附註、顏色跟著搬到新的位置；place 回傳 null 是沒有放進去。 */
function moved(grid: Grid, rows: string[][], lines: number[], place: (row: number, column: number) => [number, number] | null): Grid {
  const merges = (grid.merges ?? []).flatMap((m) => {
    const a = place(m.top, m.left), b = place(m.bottom, m.right)
    return a && b && b[0] >= a[0] && b[1] >= a[1] ? [{ ...m, top: a[0], left: a[1], bottom: b[0], right: b[1] }] : []
  })
  const aside = grid.aside?.map((a) => { const to = a.row < 0 ? null : place(a.row, a.column); return to ? { ...a, row: to[0], column: to[1] } : { ...a, row: -1 } })
  const hiddenRows = grid.hiddenRows && [...new Set(grid.hiddenRows.flatMap((r) => { const to = place(r, 0); return to ? [to[0]] : [] }))]
  return { ...grid, rows, lines, merges, aside, hiddenRows }
}

/** 一筆資料寫成上下好幾列，欄位名稱也是好幾列：合成一列。 */
function flatten(reader: Reader): { head: number; grid: Grid; notes: Note[] } | null {
  const { rows, lines } = reader
  let wide = reader.columns.findIndex((c, i) => i > 0 && c - reader.columns[i - 1]! > 1)
  if (wide < 0) wide = reader.columns.length
  const part = { from: 0, to: rows.length - 1, left: 0, right: wide - 1 }
  const row = (r: number) => reader.cells(r, part)
  let best: { head: number; grid: Grid; notes: Note[]; between: number; clash: number } | null = null
  for (let t = 0; t < Math.min(15, rows.length - 6); t++) {
    // 名稱一定在第一列填得滿的地方；再往下的是資料。
    if (t && filledOf(row(t)).length <= Math.max(...Array.from({ length: t }, (_, i) => filledOf(row(i)).length))) continue
    if (filledOf(row(t)).length < 2 || !row(t).every((v) => !v || labelLike(v))) continue
    for (const k of [2, 3, 4]) {
      const names = Array.from({ length: k }, (_, j) => row(t + j) ?? [])
      if (lines[t + k - 1]! - lines[t]! !== k - 1 || !names.every((n) => n.some(Boolean) && n.every((v) => !v || labelLike(v)))) continue
      // 上下兩列要有寫在同一欄的不同名稱，才不是大類和細項；第一列是主要的一列。
      const titles = names.flatMap((n) => n.filter(Boolean))
      // 第二列是英文翻譯或「(公斤)」這種單位。
      if (names.slice(1).some((n) => n.every((v) => !v || /^[（(].*[)）]$/.test(v)) || names[0]!.some((v) => CHINESE.test(v)) && n.every((v) => !CHINESE.test(v)) || names[0]!.every((v) => !v || /^[A-Z][A-Z0-9_]*$/.test(v)) && n.every((v) => !v || CHINESE.test(v)))) continue
      if (new Set(titles.map(compact)).size < titles.length || filledOf(names[0]!).length < Math.max(...names.map((n) => filledOf(n).length)) || !names.slice(1).every((n) => filledOf(n).some((c) => names[0]![c]))) continue
      const at = new Map(lines.map((l, i) => [l, i]))
      const start = lines[t + k]
      if (start === undefined) continue
      const known = names.map((n) => new Set(filledOf(n)))
      const reads = (line: number, j: number) => { const i = at.get(line + j); return i === undefined ? [] : row(i) }
      {
        const records: number[] = []
        /** 夾在中間的組名、每頁重印的標題，和重複的欄位名稱。 */
        const between: { line: number; before: number }[] = [], printed: number[] = []
        let line = start, end = start
        while (line <= lines.at(-1)!) {
          const parts = Array.from({ length: k }, (_, j) => reads(line, j))
          if (!parts[0]!.some(Boolean)) { line++; continue }
          if (parts.every((p, j) => names[j]!.every((v, c) => compact(v) === compact(p[c] ?? '')))) { printed.push(line); line += k; end = line; continue }
          const fits = parts.every((p, j) => filledOf(p).every((c) => known[j]!.has(c))) && filledOf(parts[0]!).length * 2 >= known[0]!.size && filledOf(parts[0]!).length > 1
          if (fits) { records.push(line); line += k; end = line; continue }
          if (filledOf(parts[0]!).length > 1) break
          between.push({ line, before: records.length })
          line++
        }
        line = end
        // 最後一筆後面的文字不是組名。
        while (between.length && between.at(-1)!.line >= end) between.pop()
        // 每一頁都重印的標題與頁碼，不是組名。
        const texts = between.map((x) => reads(x.line, 0).find(Boolean)!), titled = new Set(rows.slice(0, t).flatMap((x) => x.filter(Boolean)))
        const page = between.filter((_, i) => PAGE.test(texts[i]!) || titled.has(texts[i]!) || texts.filter((v) => v === texts[i]).length > 1)
        for (const x of page) between.splice(between.indexOf(x), 1)
        if (records.length < 3) continue
        const left = lines.filter((l) => l >= line).length
        if (left > Math.max(4, records.length)) continue
        const column = (j: number, c: number, q: number) => records.flatMap((l) => { const v = reads(l, j)[c]; return v ? [q ? shapeOf(v) : v] : [] })
        const usual = (list: string[]) => [...new Set(list)].sort((a, b) => list.filter((x) => x === b).length - list.filter((x) => x === a).length)[0]
        // 每一列填的格子不一樣，或同一欄上下兩列的內容不是同一種，才是真的一筆寫成好幾列。
        const lead = [...known[0]!].some((c) => names.slice(1).every((n) => !n[c]) && records.every((l) => reads(l, 0)[c]))
        const mixed = [...known[1]!].some((c) => known[0]!.has(c) && usual(column(0, c, 1)) !== usual(column(1, c, 1)) && column(1, c, 1).length * 2 > records.length)
        if (!lead && !mixed) continue
        // 名稱上下合併的欄位，內容也只有一格。
        const places = names.flatMap((n, j) => filledOf(n).map((c) => ({ j, c, name: n[c]! })))
        const only = (v: string) => [v, ...Array<string>(places.length - 1).fill('')]
        // 第一組的組名在欄位名稱上面。
        const lead0 = between.length && t && filledOf(row(t - 1)).length === 1 && lines[t]! - lines[t - 1]! === 1 ? 1 : 0
        const made = lead0 ? [only(row(t - 1).find(Boolean)!), places.map((p) => p.name)] : [places.map((p) => p.name)]
        const to = new Map<number, number>()
        for (const [n, l] of records.entries()) {
          for (const x of between) if (x.before === n) made.push(only(reads(x.line, 0).find(Boolean)!))
          for (let j = 0; j < k; j++) to.set(l + j, made.length)
          made.push(places.map((p) => reads(l, p.j)[p.c] ?? ''))
        }
        const inside = (r: number, c: number): [number, number] | null => {
          const l = lines[r]!, first = l < start ? lines[t]! : records.findLast((x) => x <= l) ?? -1
          const i = places.findIndex((p) => p.j === l - first && p.c === c), n = l < start ? lead0 : to.get(l)
          return i < 0 || l < lines[t]! || n === undefined ? null : [n, i]
        }
        const rest = rows.flatMap((r, i) => r.filter((v, c) => v && (i < t - lead0 || lines[i]! >= line || c >= wide || page.some((x) => x.line === lines[i]))))
        // 名稱其實有三列時，只看兩列會剩下許多沒有著落的列。
        const clash = places.reduce((n, p) => { const all = column(p.j, p.c, 1), most = usual(all); return n + all.filter((x) => x !== most).length }, 0) / Math.max(1, places.reduce((n, p) => n + column(p.j, p.c, 1).length, 0))
        if (!best || between.length < best.between || between.length === best.between && clash < best.clash - 0.1) best = {
          between: between.length, clash, head: lead0,
          grid: { ...moved({ ...reader.grid, merges: [] }, made, made.map((_, i) => i), inside), columns: places.map((_, i) => i), hiddenColumns: undefined },
          notes: [{ text: `每 ${k} 列是一筆，已經合成一列一筆。`, guess: 'turn', undo: '不要合' }, ...rest.length ? [{ text: '表格上面、下面或旁邊的文字沒有放進資料', cells: rest }] : []],
        }
      }
    }
  }
  return best
}

/** 「訂單編號：A1｜客戶：王｜日期：5/2」寫在同一列、每張單一列：拆成一列一個，讓每一種各成一欄。 */
function split(grid: Grid): Grid {
  const width = grid.rows[0]?.length ?? 0
  const keys = grid.rows.map((r) => { const f = r.filter(Boolean); const k = f.map((v) => LABELLED.exec(v)?.[1]); return f.length > 1 && width > 2 && k.every(Boolean) && new Set(k).size === k.length ? k.join('\t') : '' })
  const count = (k: string) => keys.filter((x) => x === k).length
  const usual = keys.filter(Boolean).sort((a, b) => count(b) - count(a))[0]
  const ours = grid.rows.filter((_, i) => keys[i] === usual)
  if (!usual || ours.length < 2 || /頁|列印|製表|印表/.test(usual) || new Set(ours.map((r) => r.find(Boolean))).size < ours.length || ours.length * 2 > grid.rows.length) return grid
  const rows: string[][] = [], lines: number[] = [], to: number[] = []
  let line = 0
  for (const [i, r] of grid.rows.entries()) {
    if (i) line += (grid.lines?.[i] ?? i) - (grid.lines?.[i - 1] ?? i - 1)
    to.push(rows.length)
    if (keys[i] !== usual) { rows.push(r); lines.push(line); continue }
    for (const [n, v] of r.filter(Boolean).entries()) { rows.push([v, ...Array<string>(width - 1).fill('')]); lines.push(n ? ++line : line) }
  }
  return moved(grid, rows, lines, (r, c) => (keys[r] === usual ? null : [to[r]!, c]))
}

/** 欄位太多，折成上下兩段：每一段的第一欄都一樣，右邊的欄位不同。接成一張寬的表。 */
function widen(grid: Grid): { grid: Grid; notes: Note[] } | null {
  const reader = new Reader(grid)
  const parts = reader.parts()
  if (parts.length < 2 || parts.length > 6 || parts.some((p) => p.left !== parts[0]!.left)) return null
  const blocks = parts.flatMap((p) => { const at = reader.rows.findIndex((_, i) => i >= p.from && i < p.to && reader.cells(i, p).filter(Boolean).length > 2 && reader.cells(i, p).every((v) => !v || labelLike(v))); return at < 0 ? [] : [{ p, at, names: reader.cells(at, p) }] })
  const [first] = blocks
  if (!first || blocks.length < 2 || parts.some((p) => p.to - p.from > 3 && !blocks.some((b) => b.p === p)) || blocks.some((b) => compact(b.names[0]!) !== compact(first.names[0]!) || !b.names[0])) return null
  const keyed = blocks.map((b) => Array.from({ length: b.p.to - b.at }, (_, i) => b.at + 1 + i).filter((r) => reader.cells(r, b.p).filter(Boolean).length > 1))
  const keys = keyed.map((list, i) => list.map((r) => reader.cells(r, blocks[i]!.p)[0]!))
  if (keys[0]!.length < 2 || keys[0]!.some((k) => !k) || new Set(keys[0]).size < keys[0]!.length || keys.some((k) => k.join('\t') !== keys[0]!.join('\t'))) return null
  // 「姓名」每一段都重印一次，內容也一樣。
  const again = (i: number, c: number) => { const k = first.names.findIndex((n) => compact(n) === compact(blocks[i]!.names[c]!)); return k > 0 && keyed[i]!.every((r, q) => reader.cells(r, blocks[i]!.p)[c] === reader.cells(keyed[0]![q]!, first.p)[k]) }
  const places = blocks.flatMap((b, i) => b.names.flatMap((n, c) => (n && (c || !i) && !(i && again(i, c)) ? [{ i, c }] : [])))
  const others = places.map(({ i, c }) => compact(blocks[i]!.names[c]!))
  if (new Set(others).size < others.length) return null
  const rows = [places.map(({ i, c }) => blocks[i]!.names[c]!), ...keys[0]!.map((_, r) => places.map(({ i, c }) => reader.cells(keyed[i]![r]!, blocks[i]!.p)[c]!))]
  const place = (row: number, column: number): [number, number] | null => {
    const i = blocks.findIndex((b) => row >= b.p.from && row <= b.p.to)
    if (i < 0) return null
    const r = row === blocks[i]!.at ? 0 : keyed[i]!.indexOf(row) + 1, c = places.findIndex((x) => x.i === i && x.c === column - blocks[i]!.p.left)
    return (r || row === blocks[i]!.at) && c >= 0 ? [r, c] : null
  }
  // 一欄是一筆的規格表，放不下才往下接：接好後轉過來。
  const turned = sideways(rows, true) && sideways([first.names, ...keyed[0]!.map((r) => reader.cells(r, first.p))], true)
  const used = new Set([...blocks.map((b) => b.at), ...keyed.flat()])
  // 寫在沒有名稱的那一欄的字也要說。
  const loose = blocks.flatMap((b, i) => keyed[i]!.flatMap((r) => reader.rows[r]!.filter((v, c) => v && !b.names[c - b.p.left])))
  const rest = [...reader.rows.flatMap((r, i) => (used.has(i) ? [] : r.filter(Boolean))), ...loose]
  const across = rows[0]!.map((_, c) => rows.map((r) => r[c]!))
  return {
    grid: turned ? { ...moved({ ...grid, merges: [] }, across, across.map((_, i) => i), (r, c) => { const p = place(r, c); return p && [p[1], p[0]] }), columns: rows.map((_, i) => i), hiddenColumns: undefined, hiddenRows: undefined }
      : { ...moved({ ...grid, merges: [] }, rows, rows.map((_, i) => i), place), columns: places.map((_, i) => i), hiddenColumns: undefined },
    notes: [{ text: `${turned ? '一欄是一筆、' : ''}太寬而折成上下 ${blocks.length} 段的表，已經接成一張。`, guess: 'stack', undo: '不要接起來' }, ...rest.length ? [{ text: '表格上面或下面的文字沒有放進資料', cells: rest }] : []],
  }
}

/** 每一筆底下都跟著一列「處理說明：…」：變成最後一欄。 */
function attach(grid: Grid): { grid: Grid; notes: Note[] } | null {
  const keyOf = (r?: string[]) => { const f = r?.filter(Boolean) ?? []; return f.length === 1 ? LABELLED.exec(clean(f[0]!)) : null }
  const wide = (r?: string[]) => (r?.filter(Boolean).length ?? 0) > 2
  const at = grid.rows.flatMap((r, i) => (keyOf(r) && wide(grid.rows[i - 1]) ? [i] : []))
  const key = keyOf(grid.rows[at[0] ?? -1])?.[1]
  const remarks = !!key && /^(備註|附註|說明|註記)$/.test(key)
  if (at.length < (remarks ? 2 : 3) || !key || at.some((i) => keyOf(grid.rows[i])![1] !== key)) return null
  const head = grid.rows.findIndex(wide), full = grid.rows.filter(wide).length - 1
  // 第一筆資料底下就有，而且大多數的筆都有；連著好幾筆才有一次的是組名。
  if (head < 0 || at.length < full * 0.7 && !remarks || at.some((i) => i < head + 2) || grid.rows[head]!.some((v) => compact(v) === compact(key))) return null
  const width = grid.rows[0]!.length, to: number[] = [], rows: string[][] = [], lines: number[] = []
  for (const [i, r] of grid.rows.entries()) {
    if (at.includes(i)) { rows.at(-1)![width] = keyOf(r)![2]!; to.push(-1); continue }
    to.push(rows.length)
    rows.push([...r, i === head ? key : ''])
    lines.push((grid.lines?.[i] ?? i) - at.filter((x) => x < i).length)
  }
  const columns = grid.columns ?? grid.rows[0]!.map((_, i) => i)
  return { grid: { ...moved(grid, rows, lines, (r, c) => (to[r]! < 0 ? null : [to[r]!, c])), columns: [...columns, columns.at(-1)! + 1] }, notes: [{ text: `每一筆底下的「${key}」，已經放進最後一欄。`, guess: 'turn', undo: '不要合' }] }
}

/** 由右到左的名冊：欄位名稱寫在最右邊那一欄。左右對調後，和一般的一樣。 */
function mirror(grid: Grid): Grid {
  const w = grid.rows[0]?.length ?? 0
  const rows = grid.rows.filter((r) => filledOf(r).length > 2)
  const names = rows.map((r) => r[w - 1]!)
  if (w < 4 || rows.length < 4 || !names.every((n) => n && labelLike(n)) || names.filter((n) => FIELD.test(n)).length < 2 || rows.map((r) => r[0]!).filter((n) => FIELD.test(n)).length || !sideways(rows.map((r) => r.toReversed()))) return grid
  const last = grid.columns?.at(-1) ?? w - 1, flip = (c: number) => w - 1 - c
  return {
    ...grid, rows: grid.rows.map((r) => r.toReversed()), columns: grid.columns?.toReversed().map((c) => last - c), merges: grid.merges?.map((m) => ({ ...m, left: flip(m.right), right: flip(m.left) })),
    aside: grid.aside?.map((a) => ({ ...a, column: flip(a.column) })), hiddenColumns: grid.hiddenColumns?.map(flip),
  }
}

export function tidy(given: Grid, options: TidyOptions = {}): Tidy {
  let { grid, notes } = prepare(given)
  if (options.head === undefined && !options.keep?.includes('turn')) grid = mirror(grid)
  if (options.head === undefined && options.part === undefined && !options.keep?.includes('turn')) {
    const under = attach(grid)
    if (under) { grid = under.grid; notes = [...notes, ...under.notes] }
    const flat = flatten(new Reader(grid))
    if (flat && !arrangeRows(grid, options).notes.some((n) => n.guess === 'turn')) { grid = flat.grid; notes = [...notes, ...flat.notes]; options = { ...options, head: flat.head } }
  }
  if (options.head === undefined && options.part === undefined && !options.keep?.includes('stack')) {
    const whole = readCards(new Reader(grid)) ? null : widen(grid)
    if (whole) { grid = whole.grid; notes = [...notes, ...whole.notes]; options = { ...options, head: 0 } }
  }
  if (options.head === undefined && !options.keep?.includes('sections')) grid = split(grid)
  const result = arrangeRows(grid, options)
  return notes.length ? { ...result, notes: [...notes, ...result.notes] } : result
}

function arrangeRows(grid: Grid, { head: picked, keep = [], part: wanted }: TidyOptions = {}): Tidy {
  const reader = new Reader(grid)
  const notes: Note[] = []
  if (!grid.rows.length) return { header: [], rows: [], notes, head: null, sure: false, parts: [], part: 0 }
  const does = (g: Guess) => !keep.includes(g)

  const cards = picked === undefined && wanted === undefined && does('turn') ? readCards(reader) ?? readSlips(reader) : null
  if (cards) return cards

  const every = reader.parts(), size = (p: Part) => { let n = 0; for (let r = p.from; r <= p.to; r++) n += reader.cells(r, p).filter(Boolean).length; return n }
  // 只有兩三格的「本月應收 37900」不是一份表格。
  const parts = every.some((p) => size(p) > 3) ? every.filter((p) => size(p) > 3) : every
  const largest = parts.reduce((best, p, i) => (size(p) > size(parts[best]!) ? i : best), 0)
  const which = picked != null ? Math.max(0, parts.findIndex((p) => picked >= p.from && picked <= p.to && (wanted === undefined || parts[wanted] === p))) : wanted ?? largest
  const part = parts[which]!
  const titleOf = (p: Part) => reader.cells(p.from, p).filter(Boolean).slice(0, 4).join('、').slice(0, 40)
  if (parts.length > 1) {
    for (const [i, p] of parts.entries()) {
      if (i === which) continue
      const cells: string[] = []
      for (let r = p.from; r <= p.to; r++) cells.push(...reader.cells(r, p).filter(Boolean))
      notes.push({ text: `這張工作表裡還有另一份表格（${titleOf(p)}），沒有放進來。可以從上面的選單改選那一份。`, cells })
    }
  }

  // 上面、旁邊的幾格字，和「旁邊那一份」下面隔了幾列才寫的一句話，不屬於任何一份。
  const apart = grid.rows.flatMap((row, r) => row.filter((v, c) => v && !parts.some((p) => r >= p.from && r <= p.to && c >= p.left && c <= p.right)))
  if (apart.length) notes.push({ text: '寫在表格上面或旁邊的文字沒有放進資料', cells: apart })

  // ---- 欄位名稱 ----
  const guess = reader.findHead(part)
  const headed = picked === undefined ? guess.found : picked !== null
  const at = picked ?? guess.at
  const [top, bottom] = headed ? reader.headRows(part, at) : [at, at - 1]
  // 名稱下面一列是「（必填）」「（下拉選擇）」這種填寫說明。
  const below = headed && bottom > top ? reader.cells(bottom, part).filter(Boolean) : []
  const hints = below.length > 1 && below.every((v) => /^[（(].*[)）]$/.test(v)) && below.filter((v) => /必填|選填|選擇|請|格式|範例|擇一/.test(v)).length * 2 >= below.length ? below : []
  let header = headed ? reader.names(part, top, hints.length ? bottom - 1 : bottom) : reader.cells(part.from, part).map(() => '')

  const above: number[] = []
  for (let r = part.from; r < top; r++) above.push(r)
  // 「組別：甲組｜｜｜共6位」：旁邊的字另外告訴使用者。
  if (top > part.from && does('sections')) {
    const cells = reader.cells(top - 1, part), key = LABELLED.exec(cells[0]!)?.[1], filled = filledOf(cells)
    if (key && filled.length > 1 && !cells.slice(1).some((v) => LABELLED.exec(v)?.[1] === key) && filled.length * 2 <= part.right - part.left + 2 && Array.from({ length: part.to - bottom }, (_, i) => bottom + 1 + i).some((r) => LABELLED.exec(reader.rows[r]![part.left]!)?.[1] === key)) {
      notes.push({ text: '寫在組名旁邊的字沒有放進資料', cells: cells.slice(1).filter(Boolean) })
      reader.rows[top - 1] = reader.rows[top - 1]!.map((v, c) => (c > part.left && c <= part.right ? '' : v))
    }
  }

  header = header.map((h) => h.replace(/(?<=\S)\s*[：:]$/, ''))

  const width = part.right - part.left + 1
  // ---- 欄位名稱在最左邊、一欄是一筆時，轉過來 ----
  if (picked === undefined && does('turn')) {
    // 只有標題寫在第一欄時，表格從第二欄開始。
    let indent = 0
    while (indent < width && Array.from({ length: part.to - part.from + 1 }, (_, k) => reader.cells(part.from + k, part)).every((cells) => !cells[indent] || filledOf(cells).length < 2)) indent++
    // 名稱有兩層：「會員｜人數」「會員｜新增」。
    // 「北區」橫跨好幾家門市：每一家都是北區。
    const across = reader.merges.filter((m) => m.top === m.bottom && m.right > m.left && m.left > part.left + indent && filledOf(reader.cells(m.top, part)).length > 2)
    const side = reader.merges.filter((m) => !across.includes(m) && m.top >= part.from && m.bottom <= part.to && m.left <= part.right && filledOf(reader.cells(m.top, part)).length > 1)
    const double = (side.some((m) => m.right > m.left) || side.length > 1) && side.every((m) => m.left >= part.left + indent && m.right <= part.left + indent + 1)
    const lines0 = (c: number) => Array.from({ length: part.to - part.from + 1 }, (_, k) => reader.rows[part.from + k]![part.left + indent + c] ?? '')
    // 上面一列是日期或年月的，是一般的寬表，左邊合併的是組別。
    const dated = double && lines0(1).filter((v) => FIELD.test(v)).length < 3 && !side.some((m) => m.right > m.left) && reader.cells(at, part).slice(indent + 2).filter((v) => shapeOf(v) === 'date' || YEAR.test(v) || /\d\s*月|^\d+[/.]\d+/.test(v)).length > 1
    const nameAt = (r: number, c: number) => reader.rows[r]![c] || reader.rows[side.find((m) => m.top <= r && m.bottom >= r && m.left === c && m.right === c)?.top ?? r]![c]!
    let start = part.from
    while (!double && start < top && filledOf(reader.cells(start, part)).length < (width - indent) * 0.8 && !across.some((m) => m.top === start && reader.rows[start]![part.left + indent])) start++
    // 隔了一欄、只寫了幾格的，是寫在旁邊的話。
    let right = part.right
    for (let c = part.right; c > part.left + indent + 2; c--) {
      if (reader.columns[c]! - reader.columns[c - 1]! < 2) continue
      const cells = reader.rows.slice(part.from, part.to + 1).flatMap((x) => x.slice(c, part.right + 1).filter(Boolean))
      if (cells.length * 2 <= part.to - start + 1) right = c - 1
      break
    }
    let lines: { cells: string[]; from: { row: number; column: number }[] }[] = []
    const rest: string[] = above.flatMap((r) => (r < start ? reader.cells(r, part).filter(Boolean) : []))
    for (let r = start; r <= part.to; r++) {
      const raw = reader.cells(r, { ...part, right }), filled = filledOf(raw)
      if (right < part.right) rest.push(...reader.cells(r, { ...part, left: right + 1 }).filter(Boolean))
      let cells = raw.map((v, i) => v || (across.find((m) => m.top === r && m.left < part.left + i && m.right >= part.left + i) ? reader.rows[r]![across.find((m) => m.top === r && m.left < part.left + i && m.right >= part.left + i)!.left]! : ''))
      if (double && filled.length > 1) cells = cells.with(indent, [...new Set([nameAt(r, part.left + indent), nameAt(r, part.left + indent + 1)].filter(Boolean))].join(' ')).toSpliced(indent + 1, 1)
      const alone = filled.length === 1 && filled[0] === indent && lines.length > 1 && reader.lines[r]! - reader.lines[r - 1]! === 1 && labelLike(cells[indent]!) && !REMARK.test(cells[indent]!) && (!/[：:]$/.test(cells[indent]!) || /[：:]$/.test(lines[0]!.cells[0]!))
      const remark = filled.length === 2 && filled[0] === indent && width - indent > 4 && /[：:]$/.test(raw[indent]!) && raw[filled[1]!]!.length > 8 && r > start + 3
      if (alone || filled.length > 1 && !remark && !(filled.length * 2 <= width + 1 && (filled.every((i) => SIGNER.test(raw[i]!) || /[：:](?!\d\d)/.test(raw[i]!)) || filled.length === 2 && width - indent > 4 && reader.lines[r]! - reader.lines[r - 1]! > 1 && TOTAL.test(compact(raw[filled[0]!]!))))) lines.push({ cells: cells.slice(indent), from: cells.slice(indent).map((_, i) => ({ row: r, column: part.left + indent + i + (double && i ? 1 : 0) })) })
      else rest.push(...raw.filter(Boolean))
    }
    // 名稱和內容之間另外有一欄單位：「重量｜kg｜3235」。
    const between = lines.map((l) => l.cells[1] ?? '')
    if (lines.length > 3 && lines[0]!.cells.length > 4 && !between[0] && between.filter(Boolean).length > 1 && between.every((v) => !v || v.length < 8 && !/^\d/.test(v) && !readNumber(v)) && lines.every((l) => !l.cells[1] || l.cells.slice(2).every((v) => !v || isNothing(v) || !!readNumber(v)))) lines = lines.map((l) => ({ cells: [[l.cells[0]!, l.cells[1]!].filter(Boolean).join(' '), ...l.cells.slice(2)], from: l.from.toSpliced(1, 1) }))
    // 每一塊上面各有一個名稱：「第一週」「第二週」。
    const titles: { text: string; before: number }[] = []
    if (lines.length < 61) for (let r = start; r <= part.to; r++) { const c = reader.cells(r, part), f = filledOf(c); if (f.length === 1 && f[0] === indent) titles.push({ text: c[indent]!, before: lines.filter((l) => l.from[0]!.row < r).length }) }
    // 太寬的折成上下好幾塊，欄位名稱在左邊重複出現。
    const again = lines.findIndex((l, i) => i > 2 && l.cells[0] === lines[0]!.cells[0])
    const folded = again > 0
    const before = start > part.from ? reader.cells(start - 1, part) : []
    if (filledOf(before).length === 1 && before[indent]) titles.unshift({ text: before[indent]!, before: 0 })
    const chunk = titles.slice(0, again > 0 ? lines.length / again : 0)
    const grouped = again > 0 && lines.length % again === 0 && chunk.length === lines.length / again && chunk.every((x, i) => x.before === i * again) && new Set(chunk.map((x) => x.text)).size === chunk.length
    const sizes = lines.map((l) => l.cells.length - 1)
    if (again > 0 && lines.length % again === 0 && lines.every((l, i) => l.cells[0] === lines[i % again]!.cells[0])) {
      lines = lines.slice(0, again).map((l, i) => {
        const all = lines.filter((_, k) => k % again === i)
        return { cells: [l.cells[0]!, ...all.flatMap((x) => x.cells.slice(1))], from: [l.from[0]!, ...all.flatMap((x) => x.from.slice(1))] }
      })
    }
    if (grouped && lines.length === again && titles.length) {
      const key = LABELLED.exec(chunk[0]!.text)?.[1]
      const same = key && chunk.every((x) => LABELLED.exec(x.text)?.[1] === key)
      const texts = chunk.flatMap((x, i) => Array<string>(sizes[i * again]!).fill(same ? LABELLED.exec(x.text)![2]! : x.text))
      for (const x of chunk) if (rest.includes(x.text)) rest.splice(rest.indexOf(x.text), 1)
      lines.splice(0, 0, { cells: [same ? key! : '分組', ...texts], from: lines[0]!.from.map(() => ({ row: -1, column: -1 })) })
    }
    if (lines.length) {
      const used = lines[0]!.cells.map((_, c) => lines.some((l) => l.cells[c] && l.from[c]!.row >= 0) || !c)
      lines = lines.map((l) => ({ cells: l.cells.filter((_, c) => used[c]), from: l.from.filter((_, c) => used[c]) }))
    }
    if ((!side.length || double && !dated) && sideways(lines.filter((l) => l.from[0]!.row >= 0).map((l) => l.cells), folded)) {
      const aside = (grid.aside ?? []).map((a) => {
        const column = lines.findIndex((l) => l.from.some((f) => f.row === a.row && f.column === a.column))
        return column < 0 ? { ...a, row: -1 } : { ...a, column, row: lines[column]!.from.findIndex((f) => f.row === a.row && f.column === a.column) }
      })
      const turned = tidy({ rows: lines[0]!.cells.map((_, c) => lines.map((l) => l.cells[c]!)), aside, images: grid.images, hiddenColumns: lines.flatMap((l, i) => (grid.hiddenRows?.includes(l.from[0]!.row) ? [i] : [])), hiddenRows: lines[0]!.from.flatMap((f, i) => (i && grid.hiddenColumns?.includes(f.column) ? [i] : [])) }, { head: 0, keep })
      const said: Note[] = [{ text: `欄位名稱在最左邊（${lines.slice(0, 3).map((l) => cleanName(l.cells[0]!)).join('、')}…），已經轉過來，讓一列是一筆。`, guess: 'turn', undo: '不要轉' }]
      if (rest.length) said.push({ text: '表格上面或下面的文字沒有放進資料', cells: rest })
      return { ...turned, notes: [...notes, ...said, ...turned.notes], head: at, sure: true, parts: parts.map(titleOf), part: which }
    }
  }

  // ---- 沒有欄位名稱、隔著空欄並排的同一種內容 ----
  const half = headed ? filledOf(reader.cells(at, part)).length : 0
  const leftOnly = headed && half > 1 && half < width && !reader.cells(at, part).slice(half).some(Boolean) && reader.columns[part.left + half]! - reader.columns[part.left + half - 1]! > 1 && top === bottom
  if ((!headed || leftOnly) && picked === undefined && does('stack')) {
    const cuts = Array.from({ length: width }, (_, i) => i).filter((i) => i && reader.columns[part.left + i]! - reader.columns[part.left + i - 1]! > 1), w = cuts[0] ?? 0
    const shape = reader.shapes(part, at)
    if (w > 1 && (cuts.length + 1) * w === width && cuts.every((c, i) => c === (i + 1) * w) && (shape.every((x, i) => x === shape[i % w]) || leftOnly && shape.filter((x, i) => x === shape[i % w]).length * 4 >= shape.length * 3) && shape.some((x) => x !== 'text')) {
      // 欄位名稱只寫在最左邊那一份上面。
      const named = reader.cells(at, part), only = named.slice(0, w).every((v) => v && labelLike(v)) && !named.slice(w).some(Boolean) ? at : at > part.from && reader.cells(at - 1, part).slice(0, w).every((v) => v && labelLike(v)) && !reader.cells(at - 1, part).slice(w).some(Boolean) ? at - 1 : null
      const body = Array.from({ length: part.to - at + 1 }, (_, i) => at + i).filter((r) => r !== only), stop = body.find((r) => r > at && reader.lines[r]! - reader.lines[r - 1]! > 1) ?? part.to + 1
      const sure = body.filter((r) => r < stop && !TOTAL.test(compact(reader.cells(r, part).find(Boolean) ?? '')))
      const from: [number, number][] = [0, ...cuts].flatMap((c) => sure.filter((r) => reader.cells(r, part).slice(c, c + w).some(Boolean)).map((r): [number, number] => [r, c]))
      const aside = grid.aside?.map((a) => { const i = from.findIndex(([r, c]) => r === a.row && a.column >= part.left + c && a.column < part.left + c + w); return i < 0 ? { ...a, row: -1 } : { ...a, row: i, column: a.column - part.left - from[i]![1] } })
      const joined = arrangeRows({ rows: [...only === null ? [] : [reader.cells(only, part).slice(0, w)], ...from.map(([r, c]) => reader.cells(r, part).slice(c, c + w))], titled: [-1], aside: only === null ? aside : aside?.map((a) => (a.row < 0 ? a : { ...a, row: a.row + 1 })) }, { head: only === null ? null : 0, keep })
      const rest = [...above.filter((r) => r !== only), ...body.filter((r) => !sure.includes(r))].flatMap((r) => reader.cells(r, part).filter(Boolean))
      const said: Note[] = [{ text: `左右並排的 ${cuts.length + 1} 份是同一種內容，已經接成一份。`, guess: 'stack', undo: '不要接起來' }]
      if (rest.length) said.push({ text: '表格上面或下面的文字沒有放進資料', cells: rest })
      return { ...joined, notes: [...notes, ...said, ...joined.notes], head: null, sure: false, parts: parts.map(titleOf), part: which }
    }
  }

  // ---- 左右並排的同一種表格，接成一份 ----
  if (headed && does('stack')) {
    const unfolded = unfold(reader, part, top, bottom)
    if (unfolded) {
      const joined = tidy(unfolded.grid, { head: at < unfolded.top ? 0 : Math.min(at, bottom) - unfolded.top, keep })
      const said: Note[] = [{ text: `左右並排的 ${unfolded.copies} 份是同一種欄位，已經接成一份。`, guess: 'stack', undo: '不要接起來' }]
      if (unfolded.rest.length) said.push({ text: '表格上面或下面的文字沒有放進資料', cells: unfolded.rest })
      return { ...joined, notes: [...notes, ...said, ...joined.notes], head: at, sure: true, parts: parts.map(titleOf), part: which }
    }
  }

  const stray: string[] = []
  // ---- 每一列是什麼 ----
  const nameRows = headed ? Array.from({ length: bottom - top + 1 }, (_, i) => reader.cells(top + i, part)) : []
  const same = (cells: string[]) => nameRows.some((n) => { const f = filledOf(cells); return f.length >= Math.min(2, width) && f.length >= filledOf(n).length * 0.6 && f.every((i) => compact(cells[i]!) === compact(n[i]!)) })
  const shapes = reader.shapes(part, bottom + 1)
  /** 大部分的數字等於上面每一筆的總和。 */
  const addsUp = (cells: string[], r: number) => {
    const sums = cells.map(() => 0)
    const numbers = filledOf(cells).filter((i) => readNumber(cells[i]!))
    const matches = () => numbers.length > 0 && numbers.filter((i) => Math.abs(sums[i]! - Number(readNumber(cells[i]!)!.value)) < 0.05).length * 2 >= numbers.length
    // 從後往前加：小計只加到這一組的開頭。
    for (let q = r - 1; q > bottom; q--) {
      const row = reader.cells(q, part)
      if (r - q > 2 && (filledOf(row).length === 1 || TOTAL.test(compact(row[0]!))) && matches()) return true
      row.forEach((v, i) => { sums[i]! += Number(readNumber(v)?.value ?? 0) })
    }
    return r - bottom > 2 && matches()
  }
  const numberless = (v: string) => compact(v).replace(/\d+/g, '#')
  /** 每一組最下面的「異常 3 次」。 */
  const counted = new Map<string, number>()
  for (let r = bottom + 1; r <= part.to; r++) { const f = reader.cells(r, part).filter(Boolean); if (f.length === 1 && /^[^\d第]{2,6}\s*\d+\s*(人次|次|件|筆|人|天)$/.test(f[0]!)) counted.set(numberless(f[0]!), (counted.get(numberless(f[0]!)) ?? 0) + 1) }
  /** 第一格橫的合併了好幾欄。 */
  const labelWide = new Set(reader.merges.flatMap((m) => (m.left === part.left && m.right > m.left + 1 && m.top === m.bottom && m.top > bottom ? [m.top] : [])))
  const isTotal = (cells: string[], r: number) => {
    const filled = filledOf(cells)
    if (filled.length > 1 && filled.length * 2 <= width && COUNT.test(cells[filled[0]!]!) && filled.slice(1).every((i) => readNumber(cells[i]!))) return true
    if (filled.length === 1 && (COUNT.test(cells[filled[0]!]!) || /\S\s+共?計\s*\d+\s*[人筆項件位]$/.test(cells[filled[0]!]!) || (counted.get(numberless(cells[filled[0]!]!)) ?? 0) > 1)) return true
    if (!cells[0] && filled.length === 2 && /^[本當][日週月]\S{0,4}[數計]$/.test(cells[filled[0]!]!) && readNumber(cells[filled[1]!]!)) return true
    // 「廢票」「當日熱量」橫的合併了好幾欄，右邊只有數字；別的列都沒有這樣合併。
    if (filled.length > 1 && filled[0] === 0 && labelWide.has(r) && labelWide.size * 2 < part.to - bottom && !readNumber(cells[0]!) && filled.slice(1).every((i) => readNumber(cells[i]!))) return true
    // 「全院｜300｜218」：最後一列，數字正好是上面的總和。
    if (r === part.to && filled[0] === 0 && /^全(院|校|公司|廠|部|國|區|市|縣|班|年級|體)$/.test(compact(cells[0]!)) && addsUp(cells, r)) return true
    const label = filled.find((i) => TOTAL.test(compact(cells[i]!)) || CARRIED.test(compact(cells[i]!)) || /\S\s+計$/.test(cells[i]!))
    if (label === undefined) return false
    // 每一格都有內容時，數字真的是上面的總和才算。
    if (filled.length === width && width > 2 && !(label === 0 && addsUp(cells, r))) return false
    return filled.length > 1 && filled.every((i) => i === label || COUNTED.test(cells[i]!) || readNumber(cells[i]!) || isNothing(cells[i]!) || TOTAL.test(compact(cells[i]!)))
  }
  /** 點名表中間的「出席人數｜｜｜7｜8」：打勾的欄位裡寫了數字。 */
  const isMarkCount = (cells: string[]) => { const filled = filledOf(cells); return filled.length > 2 && filled[0] === 0 && filled.length < width && SUMMARY.test(compact(cells[0]!)) && filled.slice(1).every((i) => readNumber(cells[i]!)) && filled.filter((i) => shapes[i] === 'mark').length > 1 }
  const fullMerge = (r: number) => reader.merges.some((m) => m.top === r && m.left >= part.left && m.right <= part.right && (m.right - m.left + 1) * 2 >= width && m.right > m.left)

  /** 「東區｜小計｜2164」寫在每一組最前面：名稱留給底下的每一筆。 */
  if (does('totals')) for (let r = bottom + 1; r < part.to; r++) {
    const [name, label] = reader.cells(r, part), next = reader.cells(r + 1, part)
    if (width < 4 || !name || TOTAL.test(compact(name)) || !/^(小計|合計)$/.test(compact(label!)) || next[0] || !next[1] || !reader.cells(r, part).slice(2).every((v) => !v || isNothing(v) || !!readNumber(v))) continue
    reader.rows[r] = reader.rows[r]!.with(part.left, '')
    reader.rows[r + 1] = reader.rows[r + 1]!.with(part.left, name)
  }

  const body: (Body & { type: 'data' | 'repeat' | 'total' | 'single' })[] = []
  // 只有兩欄的價目表：「熱炒類」單獨一列，底下才是品名和價格。
  const pairs = width === 2 ? Array.from({ length: part.to - bottom }, (_, i) => reader.cells(bottom + 1 + i, part)).filter((c) => c.some(Boolean)) : []
  const lonely = pairs.flatMap((c, i) => (c[0] && !c[1] ? [i] : []))
  const listed = lonely.length > 2 && lonely[0] === 0 && lonely.at(-1)! < pairs.length - 1 && lonely.every((h, i) => !i || h - lonely[i - 1]! > 1) && lonely.filter((h) => /[類區組部系科]$/.test(pairs[h]![0]!)).length * 2 > lonely.length
  for (let r = bottom + 1; r <= part.to; r++) {
    const cells = reader.cells(r, part)
    const filled = filledOf(cells)
    if (!filled.length) continue
    body.push({ cells, at: r, type: headed && same(cells) ? 'repeat' : isTotal(cells, r) || isMarkCount(cells) ? 'total' : filled.length === 1 && (width > 2 || listed) && (filled[0] === 0 || fullMerge(r) || PAGE.test(cells[filled[0]!]!)) ? 'single' : 'data' })
  }

  // 每一段的標題寫在第二欄或置中：下面緊接著又印了一次欄位名稱，而且每一段都寫在同一欄。
  if (does('sections') && width > 2) {
    const place = (cells: string[]) => { const f = filledOf(cells); return f.length === 1 ? f[0]! : -1 }
    const inner = body.filter((b, i) => b.type === 'data' && place(b.cells) > 0 && body[i + 1]?.type === 'repeat')
    const opening = above.length ? place(reader.cells(above.at(-1)!, part)) : -1
    if (new Set(inner.map((b) => place(b.cells))).size === 1 && (inner.length > 1 || opening === place(inner[0]!.cells))) for (const b of inner) b.type = 'single'
  }

  // 每一種只寫一格的「名稱：內容」出現幾次。
  const tagged = new Map<string, number>()
  for (const b of body) { const f = filledOf(b.cells), name = f.length === 1 && LABELLED.exec(b.cells[f[0]!]!)?.[1]; if (name) tagged.set(name, (tagged.get(name) ?? 0) + 1) }

  // 「樓層：二樓」那一列的右邊又寫了別的字。
  const led = (b: Body) => LABELLED.exec(b.cells[0]!)?.[1]
  if (does('sections')) for (const [i, b] of body.entries()) {
    // 「箱號：A1」縮排寫在第二欄。
    const only = filledOf(b.cells)
    if (b.type === 'data' && only.length === 1 && only[0]! > 0 && LABELLED.test(b.cells[only[0]!]!)) {
      const name = LABELLED.exec(b.cells[only[0]!]!)![1]
      if ((tagged.get(name!) ?? 0) > 1) { b.type = 'single'; continue }
    }
    const key = b.type === 'data' && filledOf(b.cells).length < 4 && filledOf(b.cells).length * 2 <= width + 1 ? led(b) : undefined
    if (!key || !body.some((o) => o !== b && led(o) === key && o.cells[0] !== b.cells[0]) && body[i + 1]?.type !== 'repeat') continue
    stray.push(...b.cells.slice(1).filter(Boolean))
    b.cells = b.cells.map((v, c) => (c ? '' : v))
    b.type = 'single'
  }

  // 每一份上面已經有名稱，夾在中間只寫了一格的，是還沒填完的一筆。
  const titled = reader.grid.titled ?? []
  if (titled[0] === -1) for (const b of body) if (b.type === 'single' && /^\d+$/.test(b.cells[0]!) && body.some((o) => o.type === 'data' && /^\d+$/.test(o.cells[0]!))) b.type = 'data'
  if (titled.length > 1) for (const [i, b] of body.entries()) if (b.type === 'single' && b.cells[0] && !titled.includes(b.at) && body[i - 1]?.type === 'data' && body[i + 1]?.type === 'data' && reader.lines[b.at]! - reader.lines[b.at - 1]! === 1) b.type = 'data'

  // 部門那一列順便寫了人數與金額的小計：「研發處｜｜｜12｜35000」。
  const heads = body.flatMap((b, i) => {
    const f = filledOf(b.cells)
    return b.type === 'data' && f[0] === 0 && f.length > 1 && f.length <= width * 0.75 && !readNumber(b.cells[0]!) && f.slice(1).every((c) => readNumber(b.cells[c]!) || COUNT.test(b.cells[c]!)) && f.slice(1).some((c) => readNumber(b.cells[c]!)) ? [i] : []
  })
  const sums = (i: number, next: number) => filledOf(body[i]!.cells).slice(1).filter((c) => !COUNT.test(body[i]!.cells[c]!)).every((c) => Math.abs(body.slice(i + 1, next).reduce((a, b) => a + (b.type === 'data' ? Number(readNumber(b.cells[c]!)?.value ?? 0) : 0), 0) - Number(readNumber(body[i]!.cells[c]!)!.value)) < 0.05)
  if (does('sections') && heads.length > 1 && heads[0] === 0 && heads.every((i, k) => { const end = body.findIndex((b, q) => q > i && b.type !== 'data'); return sums(i, Math.min(heads[k + 1] ?? body.length, end < 0 ? body.length : end)) })) {
    for (const i of heads) { const b = body[i]!; stray.push(...b.cells.slice(1).filter(Boolean)); b.cells = b.cells.map((v, c) => (c ? '' : v)); b.type = 'single' }
  }

  // 各處室那一列本身就是合計，每一欄都填滿：用加起來剛好相等來認。
  const plainRows = body.every((b) => b.type === 'data' && b.cells[0]) && body.length < 2000 ? body : []
  if (does('sections') && plainRows.length > 5) {
    const value = plainRows.map((b) => b.cells.map((v) => Number(readNumber(v)?.value ?? NaN)))
    const summed = Array.from({ length: width }, (_, c) => c).filter((c) => c && value.every((v) => !Number.isNaN(v[c])) && value.some((v) => Math.abs(v[c]!) > 2))
    const starts: number[] = []
    let i = 0
    while (summed.length > 1 && i < value.length) {
      const sum = summed.map(() => 0)
      let k = i + 1
      for (; k < value.length; k++) { summed.forEach((c, q) => { sum[q]! += value[k]![c]! }); if (k > i + 1 && summed.every((c, q) => Math.abs(sum[q]! - value[i]![c]!) < 0.05)) break }
      if (k >= value.length) break
      starts.push(i)
      i = k + 1
    }
    if (i >= value.length && starts.length > 1) for (const at of starts) { const b = plainRows[at]!; stray.push(...b.cells.slice(1).filter(Boolean)); b.cells = b.cells.map((v, c) => (c ? '' : v)); b.type = 'single' }
  }

  // 「舞台組」寫在第二欄：每一筆的第一欄都有內容，只有這幾列空著。
  const rowsNow = body.filter((b) => b.type === 'data'), middle = rowsNow.filter((b) => filledOf(b.cells).length === 1 && !b.cells[0])
  const heading = (b: Body) => { const v = b.cells.find(Boolean)!; return v.length < 13 && !readNumber(v) && !DITTO.test(v) && !REMARK.test(v) }
  if (does('sections') && width > 3 && middle.length > 1 && body[0] === middle[0] && middle.every(heading) && new Set(middle.map((b) => filledOf(b.cells)[0])).size === 1 && rowsNow.filter((b) => b.cells[0]).length >= (rowsNow.length - middle.length) * 0.9) for (const b of middle) b.type = 'single'

  // 週末只有日期、其他都空著，還是一筆資料。
  const written = body.filter((b) => b.type === 'data')
  if (shapes[0] !== 'text' && written.filter((b) => b.cells[0]).length >= written.length * 0.8) for (const b of body) if (b.type === 'single' && b.cells[0] && shapeOf(b.cells[0]) === shapes[0]) b.type = 'data'

  // 合計寫在最上面。
  const lead = body.find((b) => b.type === 'data')
  if (lead && !readNumber(lead.cells.find(Boolean)!)) {
    const numbers = filledOf(lead.cells).slice(1)
    const others = body.filter((b) => b !== lead && b.type === 'data')
    if (others.length > 1 && numbers.length > (/^(小計|合計|總計|總和|共計)/.test(compact(lead.cells.find(Boolean)!)) || TOTAL.test(compact(lead.cells.find(Boolean)!)) ? 0 : 2) && numbers.every((i) => { const n = readNumber(lead.cells[i]!); return n && Math.abs(others.reduce((a, b) => a + Number(readNumber(b.cells[i]!)?.value ?? 0), 0) - Number(n.value)) < 0.05 })) lead.type = 'total'
  }

  // 最後面的說明與簽核：從後面往前看，碰到資料就停。
  const foot: number[] = []
  const gaps = body.slice(1).map((b) => reader.lines[b.at]! - reader.lines[b.at - 1]!).sort((a, b) => a - b)
  // 每一筆之間都空一列時，空一列不代表什麼。
  const usualGap = Math.max(1, gaps[gaps.length >> 1] ?? 1)
  const gapBefore = (i: number) => reader.lines[body[i]!.at]! - reader.lines[body[i]!.at - 1]! > usualGap
  const remark = (b: Body) => { const f = filledOf(b.cells); return f.length === 1 && /^[^=＝]{2,}[=＝]\S/.test(b.cells[f[0]!]!) || f.length > 1 && f.length < width && f.every((i) => SIGNER.test(b.cells[i]!)) || COUNT.test(b.cells[f[0]!]!) && f.length * 2 <= width || REMARK.test(b.cells[f[0]!]!) && f.length * 2 <= Math.max(2, width) || f.length > 1 && /[：:]$/.test(b.cells[f[0]!]!) && f.filter((i) => /[：:]/.test(b.cells[i]!)).length * 2 >= f.length || f.length > 0 && f.every((i) => /[：:](?!\d\d(?!\d))/.test(b.cells[i]!)) && f.length * 2 <= width + 1 }
  const firsts = body.flatMap((b) => (b.type === 'data' && b.cells[0] ? [b.cells[0]] : []))
  const longest = Math.max(0, ...firsts.map((v) => v.length))
  /** 第一欄的內容和其他筆完全不是同一種東西。 */
  const odd = (v: string) => /^[★☆●◎▲＃#（(]/.test(v) && !firsts.some((f) => f[0] === v[0] && f !== v) || firsts.length > 1 && CHINESE.test(v) && firsts.filter((f) => f !== v).every((f) => !CHINESE.test(f)) || v.length >= 6 && v.length > longest
    || shapes[0] !== 'text' && shapeOf(v) !== shapes[0] || PAGE.test(v)
  /** 最後面的「平均」「最高」「人數」「營業稅」：第一欄不是一筆資料，只有一個詞，其他都是數字。 */
  const isSummary = (b: Body) => {
    const filled = filledOf(b.cells)
    const words = filled.filter((i) => !readNumber(b.cells[i]!) && !isNothing(b.cells[i]!))
    return words.length === 1 && filled.length > 1 && filled.length < width && firsts.length >= body.filter((x) => x.type === 'data').length * 0.8 && firsts.length > 2
      && (!b.cells[0] || words[0] === 0 && shapes[0] !== 'text' && shapeOf(b.cells[0]) !== shapes[0])
  }
  const isCounts = (b: Body) => {
    const filled = filledOf(b.cells), words = filled.filter((i) => !readNumber(b.cells[i]!) && !/^[\d,.]+\s*\S{1,2}$/.test(b.cells[i]!) && !isNothing(b.cells[i]!))
    return words.length === 1 && filled.length > 1 && (filled.length < width || /^([占佔]比|百分比)$/.test(compact(b.cells[0]!))) && filled[0] === words[0] && SUMMARY.test(compact(b.cells[words[0]!]!))
  }
  /** 夾在小計和總計中間的「營業稅 5%」。 */
  const isTax = (b: Body, i: number) => {
    const filled = filledOf(b.cells)
    return body[i - 1]?.type === 'total' && (body[i + 1]?.type === 'total' || /稅|運費|折扣|折讓/.test(b.cells[filled[0] ?? 0]!)) && filled.length === 2 && !b.cells[0] && !readNumber(b.cells[filled[0]!]!) && !!readNumber(b.cells[filled[1]!]!)
  }
  /** 最後面的「本期結餘」；有日期的是流水帳裡的一筆。 */
  const isBalance = (b: Body) => {
    const filled = filledOf(b.cells)
    return filled.length > 1 && filled.length < width && /(結餘|結存|餘絀|盈虧|損益|淨利)[:：]?$/.test(compact(b.cells[filled[0]!]!)) && filled.slice(1).every((i) => readNumber(b.cells[i]!))
  }
  /** 「製表｜｜覆核｜｜機關首長」：只寫了幾格，而且沒有一格是那一欄該有的內容。 */
  const misfit = (b: Body) => {
    // 左邊的格子和上面合併，就是同一組的下一筆。
    if (reader.merges.some((m) => m.left <= part.left && m.right >= part.left && m.top < b.at && m.bottom >= b.at)) return false
    const filled = filledOf(b.cells), typed = filled.filter((i) => shapes[i] !== 'text')
    // 第一欄本來就常常空著，空著不奇怪。
    const usual = firsts.length >= body.filter((x) => x.type === 'data').length * 0.7
    if (filled.length === 1 && !b.cells[0] && width > 3 && firsts.length >= body.filter((x) => x.type === 'data').length * 0.8) return true
    return filled.length <= width * 0.6 && typed.length > 0 && (typed.length > 1 || !b.cells[0] && usual) && new Set(typed.map((i) => b.cells[i])).size === typed.length
      && typed.every((i) => !isNothing(b.cells[i]!) && shapeOf(b.cells[i]!) !== shapes[i])
  }
  for (const [i, b] of body.entries()) if (b.type === 'data' && isTax(b, i)) b.type = 'total'
  // 「最高」「最低」「平均」寫在最前面。
  for (const b of body) { if (b.type === 'total') continue; if (b.type === 'data' && !b.cells[0] && isCounts(b)) b.type = 'total'; else break }
  // 一段的最後面，該填的格子大多空著、只有一個詞和數字：「本期應收｜133」「成本率｜0.35」「共幾個｜10｜8」。
  const kept = body.filter((b) => b.type === 'data')
  /** 別筆也只寫了同樣幾格。 */
  const alike = (b: Body) => kept.some((o) => o !== b && filledOf(o.cells).join() === filledOf(b.cells).join())
  const usually = Array.from({ length: width }, (_, i) => i).filter((i) => kept.filter((b) => b.cells[i]).length >= kept.length * 0.6)
  // 後面的說明可能和資料一樣多，第一欄是什麼只看前半。
  const front = kept.slice(0, Math.max(3, Math.ceil(kept.length / 2))).flatMap((b) => (b.cells[0] ? [shapeOf(b.cells[0])] : []))
  const key = front.length > 1 && new Set(front).size === 1 ? front[0]! : shapes[0]!
  const outOfPlace = (b: Body) => {
    // 「5月｜6500」還沒收款：第一格和別筆是同一種寫法。
    if (b.cells[0] && /\d/.test(b.cells[0]) && kept.filter((o) => numberless(o.cells[0]!) === numberless(b.cells[0]!)).length * 2 > kept.length) return false
    if (usually.length < 3 || kept.length < 4 || b.cells[0] && key !== 'text' && shapeOf(b.cells[0]) === key) return false
    if (reader.merges.some((m) => m.left <= part.left && m.right >= part.left && m.top === b.at && m.bottom > b.at)) return false
    const filled = filledOf(b.cells), words = filled.filter((i) => !readNumber(b.cells[i]!) && !isNothing(b.cells[i]!)), numbers = filled.filter((i) => readNumber(b.cells[i]!))
    const strange = !!b.cells[0] && key !== 'text' && !readNumber(b.cells[0])
    if (!numbers.length || !words.length) return false
    if (!b.cells[0] && usually.includes(0) && isCounts(b)) return true
    if (strange && words.length === 1 && SUMMARY.test(compact(b.cells[0]!))) return true
    if (strange && filled.length > 2 && filled.filter((i) => shapes[i] !== 'text' && shapeOf(b.cells[i]!) !== shapes[i] || shapes[i] === 'text' && i && readNumber(b.cells[i]!)).length > 1) return true
    if (words.length === 1 && filled.filter((i) => usually.includes(i)).length <= usually.length * (strange ? 0.67 : !b.cells[0] && usually.includes(0) ? 0.5 : 0.45)) return true
    // 左邊寫說明，右邊寫小計、稅額、總計。
    if (key !== 'text' && words.some((i) => i && (TOTAL.test(compact(b.cells[i]!)) || /稅|折扣|運費/.test(b.cells[i]!))) && filled.length <= width * 0.6) return true
    return words.length === 1 && filled[0] === words[0] && numbers.length > 1 && numbers.every((i) => shapes[i] !== 'number')
  }
  for (let i = body.length - 1; i > 1; i--) {
    const b = body[i]!, next = body[i + 1]
    if (b.type === 'data' && (!next || next.type !== 'data' || gapBefore(i + 1) || body[i - 1]!.type === 'total') && outOfPlace(b)) b.type = 'total'
  }
  // 「成本小計」下面緊接著同樣寫法的「成本率」。
  for (const [i, b] of body.entries()) if (b.type === 'data' && body[i - 1]?.type === 'total' && (!b.cells[0] || /^每\S{1,2}(成本|金額|費用|單價|售價)$/.test(compact(b.cells[0]))) && filledOf(b.cells).length < 4 && filledOf(b.cells).length * 2 <= width && filledOf(b.cells).join() === filledOf(body[i - 1]!.cells).join() && /[率計額數比本用價]$/.test(b.cells.find(Boolean)!)) b.type = 'total'
  // 「合計時數」下面的「時薪｜200元」。
  for (let i = body.findLastIndex((b) => b.type === 'total') + 1; i > 1 && i < body.length; i++) { const b = body[i]!, f = filledOf(b.cells); if (b.type === 'data' && usually.length > 4 && f.length === 2 && f[0] === 0 && !readNumber(b.cells[0]!) && readNumber(b.cells[f[1]!]!)) b.type = 'total'; else break }
  // 只印了序號、等人填的空白列。
  const blank = (b?: Body & { type: string }) => b?.type === 'data' && filledOf(b.cells).length === 1 && /^\d+$/.test(b.cells[0]!)
  let end = body.length
  for (let i = body.length - 1; i >= 0; i--) {
    const b = body[i]!
    if (blank(b) && width > 3 && (blank(body[i - 1]) || blank(body[i + 1])) && does('foot')) { end = i; foot.push(i); continue }
    const two = filledOf(b.cells), up = body[i - 1]
    if (b.type === 'data' && (isSummary(b) || isCounts(b) || isBalance(b) || !!up && usually.length > 4 && two.length === 2 && two[0] === 0 && !readNumber(b.cells[0]!) && !!readNumber(b.cells[two[1]!]!) && up.type !== 'repeat' && up.type !== 'single' && isCounts(up))) b.type = 'total'
    if (b.type === 'total' || b.type === 'repeat') continue
    const text = b.cells[filledOf(b.cells)[0]!]!
    const apart = body.slice(0, i + 1).some((_, k) => k > 0 && k <= i && gapBefore(k) && body.slice(k, i + 1).every((x) => filledOf(x.cells).length <= Math.max(1, width / 3)))
    // 班別代號的說明：「早 08:30-12:30｜晚 17:30-21:00」。
    const signs = b.type === 'data' && gapBefore(i) && filledOf(b.cells).length > 1 && filledOf(b.cells).length * 2 <= width && b.cells.every((v) => { const m = /^(\S{1,3})[\s:：=＝]+\S/.exec(v); return !v || !!m && kept.some((o) => o.cells.includes(m[1]!)) })
    // 「班長｜沈冠宇｜副班長｜顏瑞芬」「黑白單價｜0.35元」：名稱和內容交錯。
    const pairs = b.type === 'data' && two.length > 1 && two.length % 2 === 0 && gapBefore(i) && two.length <= width * 0.6 && two.every((c, n) => n % 2 || SIGNER.test(b.cells[c]!) || labelLike(b.cells[c]!) && !!readNumber(b.cells[two[n + 1]!]!)) && two.length > 3
    const signed = b.type === 'data' && !b.cells[0] && two.length > 0 && two[0] === 1 && usually.includes(0) && SIGNER.test(b.cells[1]!) && !kept.some((o) => o !== b && !o.cells[0])
    if (width > 1 && (remark(b) || signs || pairs || signed || b.type === 'data' && gapBefore(i) && filledOf(b.cells).length < 3 && usually.length > 2 && !alike(b) && (b.cells[0] && shapes[0] !== 'text' && shapeOf(b.cells[0]) !== shapes[0] || filledOf(b.cells).filter((c) => usually.includes(c)).length * 3 <= usually.length) || b.type === 'data' && misfit(b) || b.type === 'single' && (apart || PAGE.test(text) || filledOf(b.cells)[0] === 0 && odd(b.cells[0]!) && !firsts.includes(text) || text.length > 20 || /[。，；]/.test(text)))) { end = i; if (does('foot')) foot.push(i) } else break
  }
  // 每一筆都寫了好幾格，只有最後一列是一句話。
  const tail = body.findLastIndex((_, i) => !foot.includes(i))
  if (does('foot') && width > 3 && tail > 4 && body[tail]!.type === 'single' && !/^\d/.test(body[tail]!.cells.find(Boolean)!) && body.slice(0, tail).every((b) => b.type !== 'single' && (b.type !== 'data' || filledOf(b.cells).length > 2))) foot.push(tail)
  // 沒有寫「合計」，但數字剛好是上面的總和。
  const lastData = body.findLastIndex((b, i) => i < end && b.type === 'data')
  if (lastData > 1) {
    const filled = filledOf(body[lastData]!.cells)
    const adds = (columns: number[]) => columns.every((i) => {
      const values = body.slice(0, lastData).flatMap((b) => (b.type === 'data' ? [Number(readNumber(b.cells[i]!)?.value ?? 0)] : []))
      const now = readNumber(body[lastData]!.cells[i]!)
      return shapes[i] === 'number' && now && Math.abs(values.reduce((a, b) => a + b, 0) - Number(now.value)) < 0.01 * Math.max(1, values.length)
    })
    if (adds(filled) && filled.length * 2 <= width && !filled.includes(0) || filled.length > 2 && (filled[0] === 0 || filled[0] === 1 && filled.length > 4 && reader.merges.some((m) => m.left === part.left && m.right === m.left && m.top > bottom && m.bottom > m.top)) && !readNumber(body[lastData]!.cells[filled[0]!]!) && adds(filled.slice(1))) body[lastData]!.type = 'total'
  }

  // 「點檢人｜育誠｜凱文｜育誠」：每個月都是打勾，只有最後一列是名字。
  const signedBy = body.findLastIndex((b, i) => b.type === 'data' && !foot.includes(i))
  if (does('foot') && signedBy > 3 && /^(點檢|檢查|巡檢|填表|紀錄|記錄|覆核|抽查|負責|值班|值日|簽名|日期|檢核)(人|者|人員|日期|欄)?$/.test(compact(body[signedBy]!.cells.find(Boolean)!))) {
    const marks = usually.filter((i) => shapes[i] === 'mark'), own = body[signedBy]!.cells
    if (marks.length > 2 && marks.every((i) => !own[i] || shapeOf(own[i]!) !== 'mark')) foot.push(signedBy)
  }
  // 「總箱數｜4箱｜總重｜61.45」：一個名稱接一個數字。
  const lastRow = body.findLast((b, i) => b.type === 'data' && !foot.includes(i))
  if (lastRow && body.length > 4) {
    const own = filledOf(lastRow.cells).map((i) => lastRow.cells[i]!)
    if (own.length === 4 && own.length < width && [0, 2].every((k) => SUMMARY.test(compact(own[k]!)) || TOTAL.test(compact(own[k]!))) && [1, 3].every((k) => readNumber(own[k]!))) lastRow.type = 'total'
  }

  // 合計下面隔了一列，另外寫著「店家｜好味便當｜電話｜02-…」：每一筆該有的數字都沒有。
  const lastTotal = body.findLastIndex((b) => b.type === 'total'), typedColumns = usually.filter((i) => shapes[i] !== 'text')
  if (does('foot') && lastTotal > 3 && lastTotal < body.length - 1 && gapBefore(lastTotal + 1) && typedColumns.length > 1) {
    const after = body.flatMap((_, i) => (i > lastTotal && !foot.includes(i) ? [i] : []))
    if (after.every((i) => { const b = body[i]!; return b.type === 'data' && filledOf(b.cells).length * 2 <= width && typedColumns.every((c) => !b.cells[c] || shapeOf(b.cells[c]!) !== shapes[c]) })) foot.push(...after)
  }

  // 「範例」列，與夾在中間、用括號寫的一句話。
  if (does('foot')) for (const [i, b] of body.entries()) {
    if (b.type !== 'data' || foot.includes(i)) continue
    const filled = filledOf(b.cells)
    if (b === body.find((x, k) => x.type === 'data' && !foot.includes(k)) && b.cells.some((v) => /^[（(]?(範例|舉例|填寫範例|例|example|e\.g\.)([:：].*|[)）].*)?$/i.test(v) && !(v === '例' && body.some((x) => x !== b && x.cells.includes(v)))) || filled.length === 1 && width > 3 && !b.cells[0] && /^[（(※＊*].{4,}/.test(b.cells[filled[0]!]!)) foot.push(i)
  }

  // 每一張單子最下面的「主管簽章｜總務簽章」。
  if (does('foot')) for (const [i, b] of body.entries()) if (b.type === 'data' && !foot.includes(i) && filledOf(b.cells).length > 1 && filledOf(b.cells).length * 2 <= width + 1 && b.cells.every((v) => !v || SIGNER.test(v)) && body[i + 1]?.type !== 'data') foot.push(i)

  // 夾在中間的頁碼、一句說明，與每一頁都印一次的「日期：…」。
  const printedAbove = new Set(above.flatMap((r) => reader.cells(r, part).filter(Boolean)).map(numberless))
  if (does('foot')) for (const [i, b] of body.entries()) if (b.type === 'data' && !foot.includes(i) && filledOf(b.cells).length * 2 <= width && b.cells.every((v) => !v || printedAbove.has(numberless(v)) || PAGE.test(v)) && b.cells.some(Boolean)) foot.push(i)
  /** 「單位：生產課」「單位：品保課」：同一個名稱、不同的內容，是組名。 */
  const labels = new Map<string, Set<string>>()
  for (const b of body) if (b.type === 'single') { const m = LABELLED.exec(b.cells.find(Boolean)!); if (m) labels.set(m[1]!, (labels.get(m[1]!) ?? new Set()).add(m[2]!)) }
  // 每一段都有標題與重複的欄位名稱時，前面空一列、下面緊接著資料的小標題只是省略了欄位名稱，也是另一段。
  const titleAt = new Set(body.flatMap((b, i) => (b.type === 'single' && body[i + 1]?.type === 'repeat' ? [filledOf(b.cells)[0]!] : [])))
  const everyTitled = titleAt.size > 0 && body.every((b, i) => b.type !== 'repeat' || body[i - 1]?.type === 'single')
  const subtitles = new Set(everyTitled ? body.filter((b, i) => {
    if (b.type !== 'single' || !titleAt.has(filledOf(b.cells)[0]!) || body[i + 1]?.type !== 'data' || !i) return false
    const v = b.cells.find(Boolean)!, line = (x: Body) => reader.lines[x.at]!
    return line(b) - line(body[i - 1]!) > 1 && line(body[i + 1]!) - line(b) === 1 && !PAGE.test(v) && !STAMP.test(v) && !REMARK.test(v) && !RULE.test(v) && !/[。；]/.test(v)
  }) : [])
  /** 下面緊接著又印了一次欄位名稱：是下一段的標題，寫得再長也是。頁碼、完整的一句話不是。 */
  const opensNext = (b: Body, v: string) => body[body.indexOf(b as (typeof body)[number]) + 1]?.type === 'repeat' && !PAGE.test(v) && !STAMP.test(v) && !/^[-─—═]{2,}\s.*\s[-─—═]{2,}$/.test(v) && !/第\s*\d+\s*頁/.test(v) && (v.length < 21 || !/[。；]$/.test(v) && !(REMARK.test(v) && /[。；，：:]/.test(v)))
  const isAside = (b: Body) => { const v = b.cells.find(Boolean)!; if (v.length < 21 && (labels.get(LABELLED.exec(v)?.[1] ?? '')?.size ?? 0) > 1 && !PAGE.test(v)) return false; if (opensNext(b, v) || subtitles.has(b as (typeof body)[number])) return false; return PAGE.test(v) || STAMP.test(v) || /第\s*\d+\s*頁/.test(v) || /^[-─—═]{2,}\s.*\s[-─—═]{2,}$/.test(v) || v.length > 20 || /[。；]/.test(v) || REMARK.test(v) || /^[（(].*(續|接)(上|前|下|次)頁|^(續|接)(上|前|下|次)頁/.test(v) }
  if (does('foot')) for (const [i, b] of body.entries()) if (b.type === 'single' && !foot.includes(i) && isAside(b)) foot.push(i)

  // 單獨一列的組名：「業務部」底下是業務部的人。
  // 每一張單子都從同樣的標題開始、用同樣的「簽收：」結束，組名是「單號：…」。
  const alone = body.flatMap((b, i) => (b.type === 'single' && !foot.includes(i) ? [{ i, text: b.cells.find(Boolean)! }] : []))
  const printedOnce = new Set(above.flatMap((r) => reader.cells(r, part).filter(Boolean)))
  // 「單號：PR-1」旁邊的「申請人：…」每一張都一樣，還是這張單子的內容。
  const varied = (b?: Body) => { const v = b && filledOf(b.cells).length === 1 ? b.cells.find(Boolean)! : ''; return !!v && !PAGE.test(v) && (labels.get(LABELLED.exec(v)?.[1] ?? '')?.size ?? 0) > 1 }
  if (does('foot') && alone.some(({ text }) => (labels.get(LABELLED.exec(text)?.[1] ?? '')?.size ?? 0) > 1)) for (const { i, text } of alone) if (printedOnce.has(text) && (labels.get(LABELLED.exec(text)?.[1] ?? '')?.size ?? 0) < 2 && !(LABELLED.test(text) && !PAGE.test(text) && (varied(body[i - 1]) || varied(body[i + 1]))) || /[：:]$/.test(text) && alone.filter((x) => x.text === text).length > 1) foot.push(i)
  const singles = body.flatMap((b, i) => (b.type === 'single' && !foot.includes(i) ? [i] : []))
  const leads = (i: number) => { let k = i + 1; while (body[k]?.type === 'single' || body[k]?.type === 'repeat') k++; if (body[k]?.type === 'total' && k === i + 1) k++; return body[k]?.type === 'data' && !foot.includes(k) }
  const isRepeat = (i: number) => body[i + 1]?.type === 'repeat'
  // 每一段都有標題，另外夾了一兩列只寫一格的：不是組名，不能讓它蓋掉那一段的標題。
  const again = body.flatMap((b, i) => (b.type === 'repeat' ? [i] : [])), loose = singles.filter((i) => !isRepeat(i) && !subtitles.has(body[i]!) && body[i + 1]?.type === 'data' && body[i - 1]?.type === 'data')
  if (does('foot') && again.length && loose.length && loose.length < again.length && again.every((i) => singles.includes(i - 1)) && singles.every((i) => isRepeat(i) || loose.includes(i) || subtitles.has(body[i]!))) {
    const under = loose.map((i) => body[i]!.cells).filter((c) => titleAt.has(filledOf(c)[0]!)).map((c) => `「${c.find(Boolean)!}」`)
    if (under.length && does('sections')) notes.push({ text: `${under.slice(0, 5).join('、')}看不出是不是另一段的標題，底下的資料仍然算在上一段。` })
    for (const i of loose) { foot.push(i); singles.splice(singles.indexOf(i), 1) }
  }
  const titleLast = above.at(-1)
  // 每一段的標題和欄位名稱之間都空了一列時，第一段也一樣。
  const usualDrop = singles.some(isRepeat) && singles.every((i) => isRepeat(i) || subtitles.has(body[i]!)) ? Math.max(...singles.filter(isRepeat).map((i) => reader.lines[body[i + 1]!.at]! - reader.lines[body[i]!.at]!)) : 1
  const single = (r: number) => filledOf(reader.cells(r, part)).length === 1 && reader.lines[top]! - reader.lines[r]! <= usualDrop
  // 每一組各有欄位名稱時，第一組的組名在最上面的欄位名稱之上。
  const first = titleLast !== undefined && single(titleLast) && singles.length > 0 && (singles.every((i) => isRepeat(i) || subtitles.has(body[i]!)) || !headed && singles.every(leads) || singles.every((i) => leads(i) && !!LABELLED.exec(body[i]!.cells.find(Boolean)!)?.[1] && LABELLED.exec(body[i]!.cells.find(Boolean)!)![1] === LABELLED.exec(reader.cells(titleLast, part).find(Boolean)!)?.[1])) ? titleLast : undefined
  // 每一頁都印一次的標題，不是組名。
  const titles = [...first !== undefined ? [first] : above].flatMap((r) => reader.cells(r, part).filter(Boolean))
  const plainTitle = (i: number) => body[i]!.cells.find(Boolean)!.replace(/\s*[（(]?(續|接續|續頁|續前頁)[)）]?$/, '')
  // 「時段：午餐」之後連著兩段都是「時段：晚餐」，還是組名。
  const nextGroup = first !== undefined && singles.length > 0 && (() => { const a = LABELLED.exec(titles[0]!), b = LABELLED.exec(body[singles[0]!]!.cells.find(Boolean)!); return !!a?.[1] && a[1] === b?.[1] && a[2] !== b[2] })()
  const printed = !nextGroup && (singles.length > 0 && singles.every((i) => titles.includes(plainTitle(i)) && plainTitle(i) !== body[i]!.cells.find(Boolean)) || singles.length > 1 && singles.every((i) => titles.includes(body[i]!.cells.find(Boolean)!)) || singles.length > 0 && new Set(singles.map((i) => body[i]!.cells.find(Boolean))).size === 1 && (singles.length > 1 || titles.includes(body[singles[0]!]!.cells.find(Boolean)!)))
  if (printed && does('foot')) foot.push(...singles)
  // 「廠區：北廠」底下還有「產線：A線」：每一種組名各放一欄。
  const keys: string[] = []
  const keyOf = (text: string) => LABELLED.exec(text)?.[1]
  const leading: number[] = []
  // 「請於3日內補單」是最後面的說明，不影響前面都是「名稱：內容」的組名。
  while (does('foot') && singles.length > 1 && !leads(singles.at(-1)!) && !keyOf(body[singles.at(-1)!]!.cells.find(Boolean)!) && singles.slice(0, -1).every((i) => keyOf(body[i]!.cells.find(Boolean)!)) && body.slice(singles.at(-1)! + 1).every((_, k) => foot.includes(singles.at(-1)! + 1 + k))) foot.push(singles.pop()!)
  if (singles.length && singles.every((i) => keyOf(body[i]!.cells.find(Boolean)!))) {
    const known = new Set(singles.map((i) => keyOf(body[i]!.cells.find(Boolean)!)!))
    for (let r = top - 1; r >= part.from && filledOf(reader.cells(r, part)).length === 1 && reader.lines[r + 1]! - reader.lines[r]! === 1 && known.has(keyOf(reader.cells(r, part).find(Boolean)!) ?? ''); r--) leading.unshift(r)
    if (known.size > 1) keys.push(...new Set([...leading.map((r) => keyOf(reader.cells(r, part).find(Boolean)!)!), ...known]))
  }
  const many = keys.length > 1
  // 最後面、底下沒有資料的一句話。
  while (does('foot') && singles.length > 1 && !leads(singles.at(-1)!) && singles.slice(0, -1).every((i) => leads(i) && (keyOf(body[i]!.cells.find(Boolean)!) || fullMerge(body[i]!.at))) && body.slice(singles.at(-1)! + 1).every((_, k) => foot.includes(singles.at(-1)! + 1 + k))) foot.push(singles.pop()!)
  const sections = !printed && does('sections') && singles.length > 0 && singles.every(leads)
    && !(singles.length === 1 && singles[0]! > 0 && first === undefined)
    && (many || first !== undefined || body.slice(0, singles[0]).every((b) => b.type === 'total') && (singles.length > 1 || fullMerge(body[0]!.at)) || singles.every((i) => fullMerge(body[i]!.at)))
  if (many && sections) above.splice(above.length - leading.length)
  else if (first !== undefined && sections) above.pop()
  // 「午休」夾在兩組合併的格子中間，不屬於任何一組。
  const grouped = (r: number) => reader.merges.some((m) => m.left === part.left && m.right === m.left && m.bottom > m.top && m.top <= r && m.bottom >= r)
  if (!sections && !printed && does('foot')) for (const i of singles) if (body[i]!.cells[0] && body[i - 1] && body[i + 1] && !grouped(body[i]!.at) && grouped(body[i - 1]!.at) && grouped(body[i + 1]!.at)) foot.push(i)
  // 只有一列、夾在中間、合併了整列的「午休」，也不是組名。
  const lone = singles.length === 1 && singles[0]! > 0 && first === undefined && fullMerge(body[singles[0]!]!.at)
  if (lone && !printed && does('foot') && !foot.includes(singles[0]!)) foot.push(singles[0]!)
  // 不是組名，和這一欄的其他內容也不是同一種。
  if (!sections && !printed && does('foot')) for (const i of singles) if (!foot.includes(i) && body[i]!.cells[0] && odd(body[i]!.cells[0]!)) foot.push(i)
  foot.sort((a, b) => b - a)

  // ---- 補上合併的格子 ----
  let filledCells = 0
  /** 每一欄因為合併而補上的列。 */
  const merged = new Map<number, Set<number>>()
  const filledNames = new Set<string>(), doubled = new Set<string>()
  for (const m of reader.merges) {
    if (m.bottom <= m.top || m.top <= bottom && m.top >= top || m.left < part.left || m.left > part.right) continue
    const text = reader.rows[m.top]![m.left]!
    if (!text) continue
    const i = m.left - part.left
    for (const b of body) {
      if (b.at <= m.top || b.at > m.bottom || b.cells[i] || b.type !== 'data') continue
      b.cells = b.cells.with(i, text)
      filledCells++
      merged.set(i, (merged.get(i) ?? new Set()).add(b.at))
      filledNames.add(header[i] || `欄位 ${i + 1}`)
      if (readNumber(text) && guessKind([text], header[i]) === 'number') doubled.add(header[i] || `欄位 ${i + 1}`)
    }
  }
  if (filledCells) {
    notes.push({ text: `合併的儲存格已經補到每一筆：${[...filledNames].map((n) => `「${n}」`).join('、')}，共 ${filledCells.toLocaleString()} 格。${doubled.size ? `${[...doubled].map((n) => `「${n}」`).join('、')}是數字，加總時會重複計算。` : ''}` })
  }

  // ---- 整理成一筆一筆 ----
  const repeats = body.filter((b) => b.type === 'repeat').length
  const totals = body.filter((b, i) => b.type === 'total' && !foot.includes(i))
  /** 目前每一種組名的內容；換了上層的組，下層就重新開始。 */
  const current = new Map<string, string>()
  const enter = (text: string) => {
    const [, key, value] = LABELLED.exec(text)!
    current.set(key!, value!)
    for (const k of keys.slice(keys.indexOf(key!) + 1)) current.delete(k)
  }
  if (many && sections) for (const r of leading) enter(reader.cells(r, part).find(Boolean)!)
  // 「部門」那一欄只在自己的一列寫了部門：就是這一欄的內容。
  const own = sections && !many && header[0] && !singles.some((i) => !body[i]!.cells[0]) && body.every((b, i) => b.type !== 'data' || foot.includes(i) || !b.cells[0])
  let group = first !== undefined && sections ? reader.cells(first, part).find(Boolean)! : ''
  const groups: string[] = group ? [group] : []
  let out: Body[] = []
  for (const [i, b] of body.entries()) {
    if (foot.includes(i) || b.type === 'repeat' && does('repeats') || b.type === 'total' && does('totals')) continue
    if (sections && b.type === 'single') {
      const text = b.cells.find(Boolean)!
      // 兩層的組名連在一起。
      if (many) enter(text)
      const above = body[i - 1]?.type === 'single' && !foot.includes(i - 1) ? body[i - 1]!.cells.find(Boolean)! : ''
      group = above && !(keyOf(above) && keyOf(above) === keyOf(text)) ? `${group} ${text}` : text
      if (!own) groups.push(text)
      continue
    }
    out.push({ ...b, cells: own ? b.cells.with(0, group) : b.cells, group, under: keys.map((k) => current.get(k)) })
  }

  // 底下沒有任何一筆的組名，不會出現在新的那一欄。
  if (sections) {
    const used = new Set(out.flatMap((b) => [b.group ?? '', ...b.under ?? []].filter((v) => v !== undefined))), all = [...used].join('\n')
    const empty = singles.flatMap((i) => (foot.includes(i) ? [] : [body[i]!.cells.find(Boolean)!])).filter((v) => !used.has(v) && !all.includes(v.replace(/^[^：:]*[：:]\s*/, '')))
    if (empty.length) notes.push({ text: '底下沒有資料的組名沒有放進來', cells: [...new Set(empty)] })
  }

  const span = width
  const origin = (b: Body) => b.at

  // 夾在中間、只寫了一格的列：其他每一筆的第一欄都有內容，就不是「和上面一樣所以省略」，不能替它補成一筆。
  const most = Array.from({ length: span }, (_, i) => i).filter((i) => out.filter((b) => b.cells[i]).length >= out.length * 0.8)
  const bare = out.length > 5 && most.length > 2 ? out.filter((b) => !b.cells[0] && filledOf(b.cells).length === 1) : []
  const partial = new Set(bare.length && bare.length <= Math.max(1, out.length * 0.05) && out.every((b) => b.cells[0] || bare.includes(b)) ? bare : [])
  // 名稱多半在前兩欄，只寫了名稱的可能是還沒填完的一筆；寫在更後面的不是一筆資料。
  const scraps = does('foot') ? [...partial].filter((b) => filledOf(b.cells)[0]! > 1) : []
  out = out.filter((b) => !scraps.includes(b))
  const whole = out.filter((b) => !partial.has(b))

  // ---- 只寫在每一組第一筆的內容 ----
  const shown: { blank: string }[] = []
  // 日期拆成年、月、日三欄，年和月只在換的時候才寫。
  if (does('fill')) for (let i = 0; i < span - 1; i++) {
    if (!/(^|\s|日期)[年月]$/.test(header[i]!) || !/(^|\s|日期)[月日]$/.test(header[i + 1]!) || !out[0]?.cells[i] || out.every((b) => b.cells[i])) continue
    let last = ''
    for (const b of out) { if (b.cells[i]) last = b.cells[i]!; else b.cells = b.cells.with(i, last) }
    notes.push({ text: `「${header[i]}」只寫在每一組的第一筆，下面空白的格子已經補上。`, guess: 'fill', undo: '留著空白' })
    if (!/日$/.test(header[i + 1]!) || !out[0].cells[i + 1] || out.every((b) => b.cells[i + 1])) continue
    last = ''
    for (const b of out) { if (b.cells[i + 1]) last = b.cells[i + 1]!; else b.cells = b.cells.with(i + 1, last) }
    notes.push({ text: `「${header[i + 1]}」只寫在同一天的第一筆，下面空白的格子已經補上。`, guess: 'fill', undo: '留著空白' })
  }
  if (does('fill') && ![0, 1, 2].some((i) => merged.has(i)) && whole.length > 2) {
    // 打勾的欄位本來就空很多，不拿來判斷這一列有沒有填滿。
    const usual = Array.from({ length: span }, (_, i) => whole.filter((b) => b.cells[i]).length * 2 >= whole.length)
    /** 前一欄補了哪幾列；一樣的幾列空著，就是同一組。 */
    let before = ''
    for (let i = 0; i < span - 1; i++) {
      const values = whole.map((b) => b.cells[i]!)
      const blanks = values.filter((v) => !v).length
      // 只補最左邊的幾欄；中間的欄位空著，多半是真的沒有。
      // 第一欄是每一筆都有的序號，第二欄才是只寫一次的小隊。
      if (!blanks && !i && values.every((v) => /^\d+$/.test(v)) && /序|項次|編號|^no\.?$/i.test(header[0]!)) continue
      if (!blanks || i === 1 && !before && values.length && whole.every((b) => /^\d+$/.test(b.cells[0]!)) && blanks < whole.length * 0.4) break
      const others = whole.map((b) => b.cells.slice(0, span).filter((v, k) => k > i && usual[k] && v).length)
      const given = whole.flatMap((b) => (b.cells[i] ? [b.cells[i]!] : [])), places = whole.flatMap((b) => (b.cells[i] ? [`${b.group}\t${b.under?.join('\t')}\t${b.cells[i]}`] : []))
      // 內容都不重複、第一筆有寫、其他欄位都填得差不多，才是省略而不是漏填。
      const blank = values.map((v) => (v ? 1 : 0)).join('')
      const room = usual.filter((u, k) => u && k > i).length
      // 前兩欄空在同樣的幾列，後面都有內容：同一張單的下一項。
      const paired = blank === whole.map((b) => (b.cells[i + 1] ? 1 : 0)).join('') && i + 2 < span
      const omitted = values[0] && (blanks >= whole.length * 0.25 || whole.every((b, k) => values[k] || b.cells.some((v) => DITTO.test(v))) || paired || blank === before) && given.length >= 2 && (new Set(places.filter((v, k) => v !== places[k - 1])).size === new Set(places).size || blank === before) && room > 0
        && !/備註|說明|note|remark/i.test(header[i]!) && others.reduce((a, b) => a + b, 0) >= whole.length * room * (paired || blank === before ? 0.5 : 0.7)
        && (guessKind(given) === 'text' || CODE_NAME.test(header[i]!) || guessKind(given, header[i]) === 'date' || blank === before)
      if (!omitted) break
      before = blank
      shown.push({ blank })
      let last = ''
      for (const b of whole) { if (b.cells[i]) last = b.cells[i]!; else b.cells = b.cells.with(i, last) }
      notes.push({ text: `「${header[i] || `欄位 ${i + 1}`}」只寫在每一組的第一筆，下面空白的 ${blanks.toLocaleString()} 格已經補上。`, guess: 'fill', undo: '留著空白' })
    }
  }

  // 右邊的「督導老師」空著的正好是同樣幾列。
  const omittedAt = does('fill') ? shown.map((c) => c.blank).filter((b) => b.split('1').length > 4)[0] : undefined
  if (omittedAt) for (let i = 1; i < span; i++) {
    if (!/老師|負責|主管|督導|[組班隊]長|聯絡|承辦|窗口|人員?$/.test(header[i]!) || out.map((b) => (b.cells[i] ? 1 : 0)).join('') !== omittedAt || guessKind(out.map((b) => b.cells[i]!), header[i]) !== 'text') continue
    let last = ''
    for (const b of out) { if (b.cells[i]) last = b.cells[i]!; else b.cells = b.cells.with(i, last) }
    notes.push({ text: `「${header[i]}」只寫在每一組的第一筆，下面空白的格子已經補上。`, guess: 'fill', undo: '留著空白' })
  }

  // 「班別」合併了、旁邊的「值勤員」沒有合併，但空著的正好是同樣幾列。
  if (does('fill') && merged.size) for (const [i, at] of merged) {
    const next = i + 1, name = header[next]
    if (!name || merged.has(next) || at.size < 2 || /備註|說明|note|remark/i.test(name) || !out.every((b) => !b.cells[next] === at.has(b.at))) continue
    let last = ''
    for (const b of out) { if (b.cells[next]) last = b.cells[next]!; else b.cells = b.cells.with(next, last) }
    notes.push({ text: `「${name}」只寫在每一組的第一筆，下面空白的 ${at.size.toLocaleString()} 格已經補上。`, guess: 'fill', undo: '留著空白' })
  }

  // 「〃」「同上」是和上面一筆一樣。
  if (does('fill')) {
    const same = new Set<string>()
    let n = 0
    for (let i = 0; i < span; i++) for (const [r, b] of out.entries()) {
      // 上面剛好漏填時，是再上面那一格。
      const above = r && DITTO.test(b.cells[i]!) ? out[r - 1]!.cells[i] || out[r - 2]?.cells[i] : ''
      // 通訊地址寫「同上」，指的是同一筆的戶籍地址，不是上面那個人。
      if (r && DITTO.test(b.cells[i]!) && !(b.cells[i] === '同上' && /地址|住址|電話|手機|聯絡/.test(header[i]!)) && above) { b.cells = b.cells.with(i, above); same.add(header[i] || `欄位 ${i + 1}`); n++ }
    }
    if (n) notes.push({ text: `${[...same].map((h) => `「${h}」`).join('、')}寫「〃」或「同上」的 ${n.toLocaleString()} 格，已經換成上面一筆的內容。`, guess: 'fill', undo: '照原樣' })
  }

  // ---- 說出沒有放進來的 ----
  const aboveCells = [...above.flatMap((r) => reader.cells(r, part).filter(Boolean)), ...hints]
  if (aboveCells.length) notes.push({ text: '表格上面的文字沒有放進資料', cells: aboveCells })
  if (stray.length) notes.push({ text: '寫在組名旁邊的字沒有放進資料', cells: stray })
  if (repeats && does('repeats')) notes.push({ text: `中間重複出現的欄位名稱有 ${repeats.toLocaleString()} 列，已經略過。`, guess: 'repeats', undo: '當成資料' })
  if (totals.length && does('totals')) notes.push({ text: `小計或合計有 ${totals.length.toLocaleString()} 列，沒有放進資料，tabloom 可以隨時加總`, cells: totals.flatMap((b) => b.cells.filter(Boolean)), guess: 'totals', undo: '當成資料' })
  if (foot.length || scraps.length) notes.push({ text: '表格下面或中間的說明文字沒有放進資料', cells: [...foot.toReversed().flatMap((i) => body[i]!.cells.filter(Boolean)), ...scraps.flatMap((b) => b.cells.filter(Boolean))], guess: 'foot', undo: '當成資料' })

  let columns = header.map((h, i) => ({ name: h, i })).filter(({ name, i }) => (name && !(i && name === header[i - 1] && !nameRows.some((n) => n[i]))) || out.some((b) => b.cells[i]))
  // 網頁上每一列都有的「編輯」「刪除」「加入購物車」。
  const buttons = columns.filter(({ name, i }) => /^(操作|功能|動作|管理|action)?s?$/i.test(name) && out.length > 1 && out.some((b) => b.cells[i]) && out.every((b) => !b.cells[i] || BUTTONS.test(b.cells[i]!)))
  if (buttons.length && buttons.length < columns.length) {
    columns = columns.filter((c) => !buttons.includes(c))
    notes.push({ text: '網頁上的按鈕沒有放進資料', cells: [...new Set(buttons.flatMap(({ name, i }) => [name, ...out.map((b) => b.cells[i]!)]).filter(Boolean))] })
  }
  if (!columns.length) columns = header.map((h, i) => ({ name: h, i }))
  let names = columns.map(({ name, i }) => name || `欄位 ${i + 1}`)
  let rows = out.map((b) => columns.map(({ i }) => b.cells[i] ?? ''))

  // ---- 格子旁邊的東西 ----
  const aside = grid.aside ?? []
  const rowOf = new Map(out.map((b, i) => [origin(b), i]))
  const dataAside = aside.filter((a) => rowOf.has(a.row) && a.column >= part.left && a.column < part.left + span)
  const extra = (kind: 'link' | 'note', suffix: string) => {
    const list = dataAside.filter((a) => a.kind === kind && !(kind === 'link' && compact(rows[rowOf.get(a.row)!]!.join(' ')).toLowerCase().includes(compact(a.text).toLowerCase().replace(/^mailto:/, '').replace(/\/$/, ''))))
    const added: string[] = []
    for (const { name, i } of columns.toReversed()) {
      const mine = list.filter((a) => a.column === part.left + i)
      if (!mine.length) continue
      const text = new Map<number, string>()
      for (const a of mine) { const r = rowOf.get(a.row)!; text.set(r, text.has(r) ? `${text.get(r)}\n${a.text}` : a.text) }
      const to = columns.findIndex((c) => c.i === i) + 1
      const label = `${name || `欄位 ${i + 1}`} ${suffix}`
      added.unshift(label)
      extras.push({ to, label, text })
    }
    return added
  }
  const extras: { to: number; label: string; text: Map<number, string> }[] = []
  const linked = extra('link', '連結'), noted = extra('note', '附註')
  for (const { to, label, text } of extras.sort((a, b) => b.to - a.to)) {
    names = names.toSpliced(to, 0, label)
    rows = rows.map((r, i) => r.toSpliced(to, 0, text.get(i) ?? ''))
  }
  const quoted = (list: string[]) => list.map((n) => `「${n}」`).join('、')
  if (linked.length) notes.push({ text: `文字上的超連結，網址另外放在${quoted(linked)}。` })
  if (noted.length) notes.push({ text: `儲存格的附註另外放在${quoted(noted)}。` })
  const orphans = aside.filter((a) => (a.kind === 'note' || a.kind === 'link') && !dataAside.includes(a) && (a.row < 0 || a.row >= part.from && a.row <= part.to))
  if (orphans.length) notes.push({ text: '寫在資料以外的附註或連結沒有放進來', cells: orphans.map((a) => a.text) })
  const colored = dataAside.filter((a) => a.kind === 'color')
  // 整張表隔行上色是為了好讀，沒有意思。
  const paintedRows = [...new Set(colored.map((a) => rowOf.get(a.row)!))]
  const striped = rows.length > 3 && colored.length >= paintedRows.length * span * 0.5 && paintedRows.length >= Math.floor(rows.length / 2) && paintedRows.every((x, i) => !i || x - paintedRows[i - 1]! === 2)
  // 每一列都塗了顏色，但有好幾種：顏色代表進度。
  const shades = new Map<number, string>()
  for (const a of colored) if (a.shade && !shades.has(rowOf.get(a.row)!)) shades.set(rowOf.get(a.row)!, a.shade)
  const kindsOfColor = new Set(shades.values()).size
  const meant = kindsOfColor > 1 && kindsOfColor < 9 && rows.length > 4 && !rows.every((_, i) => i < 2 || shades.get(i) === shades.get(i - 2)) && (kindsOfColor > 2 || !sections)
  if (colored.length && !striped && (meant || colored.length < rows.length * span * 0.7)) notes.push({ text: `有 ${colored.length.toLocaleString()} 格塗了顏色，顏色不會帶進來。顏色有意思的話，建議加一欄寫下來`, cells: [...new Set(colored.map((a) => a.text).filter(Boolean))] })
  // 隔列上色之外，另外有幾格是別的顏色。
  const usualShade = [...new Set(colored.map((a) => a.shade))].sort((a, b) => colored.filter((x) => x.shade === b).length - colored.filter((x) => x.shade === a).length)[0]
  const rare = striped && !meant ? colored.filter((a) => a.shade !== usualShade) : []
  if (rare.length && rare.length * 3 < colored.length) notes.push({ text: `有 ${rare.length.toLocaleString()} 格塗了特別的顏色，顏色不會帶進來。顏色有意思的話，建議加一欄寫下來`, cells: [...new Set(rare.map((a) => a.text).filter(Boolean))] })
  // 合計那一列只有一格塗了顏色：最便宜的那一家。
  const summed = aside.filter((a) => a.kind === 'color' && totals.some((b) => b.at === a.row))
  if (!colored.length && summed.length && summed.length * 2 < Math.max(...totals.map((b) => filledOf(b.cells).length))) notes.push({ text: `合計有 ${summed.length} 格塗了顏色，顏色不會帶進來`, cells: summed.map((a) => a.text) })
  const headColored = aside.filter((a) => a.kind === 'color' && a.row >= top && a.row <= bottom && a.column >= part.left && a.column < part.left + span)
  if (!colored.length && headColored.length && headColored.length * 2 < filledOf(header).length) notes.push({ text: `有 ${headColored.length.toLocaleString()} 個欄位名稱塗了顏色，顏色不會帶進來`, cells: [...new Set(headColored.map((a) => a.text).filter(Boolean))] })
  const struck = dataAside.filter((a) => a.kind === 'strike')
  if (struck.length) notes.push({ text: `有 ${struck.length.toLocaleString()} 格畫了刪除線（劃掉），仍然當成一般的內容放進來`, cells: [...new Set(struck.map((a) => a.text))] })
  if (grid.images) notes.push({ text: `工作表裡有 ${grid.images.toLocaleString()} 個圖片或圖表，不會帶進來。` })
  const hidden = [grid.hiddenRows?.some((r) => rowOf.has(r)) && `${grid.hiddenRows.filter((r) => rowOf.has(r)).length.toLocaleString()} 列`, grid.hiddenColumns?.some((c) => c >= part.left && c <= part.right) && `${grid.hiddenColumns.length.toLocaleString()} 欄`].filter(Boolean)
  // 很多人把舊版的列藏起來：看得到的才是現在的，不記下來就分不出來。
  const folded = new Set(grid.hiddenRows?.flatMap((r) => rowOf.get(r) ?? [])), HIDDEN = '原本隱藏'
  const mark = folded.size > 0 && folded.size < rows.length && !names.includes(HIDDEN)
  if (mark && does('hidden')) {
    names = [...names, HIDDEN]
    rows = rows.map((r, i) => [...r, folded.has(i) ? '是' : ''])
  }
  if (hidden.length) notes.push({ text: `在 Excel 裡隱藏的 ${hidden.join('、')}也一起放進來了。${mark && does('hidden') ? `哪幾筆原本是隱藏的，記在最後一欄「${HIDDEN}」。` : ''}`, ...(mark && does('hidden') && { guess: 'hidden' as const, undo: '不要這一欄' }) })

  // ---- 組名變成一欄 ----
  if (sections && many) {
    names = [...keys, ...names]
    rows = rows.map((r, i) => [...out[i]!.under!.map((v) => v ?? ''), ...r])
    notes.push({ text: `單獨一列的組名放進新的 ${keys.length} 欄${quoted(keys)}。`, guess: 'sections', undo: '當成資料' })
  } else if (sections && groups.length) {
    const labelled = groups.map((g) => LABELLED.exec(g))
    const name = labelled[0]?.[1]
    const shared = name && labelled.every((m) => m?.[1] === name)
    const values = out.map((b) => (shared ? b.group!.replace(/^[^：:]*[：:]\s*/, '') : b.group!))
    names = [shared ? name : '分組', ...names]
    rows = rows.map((r, i) => [values[i]!, ...r])
    notes.push({ text: `單獨一列的組名（${[...new Set(values)].slice(0, 3).join('、')}${new Set(values).size > 3 ? '…' : ''}）放進新的一欄「${names[0]}」。`, guess: 'sections', undo: '當成資料' })
  }
  return { header: names, rows, notes, head: headed ? at : null, sure: picked !== undefined || guess.sure || !guess.found || bottom > top, parts: parts.map(titleOf), part: which }
}

// ---- 每一欄的內容 ----

export const UNNAMED = /^(欄位 \d+)?$/
const REAL_ZERO = /手機|門號|電話|聯絡|mobile|cell|phone|tel/i
/** Excel 把 0912345678 當成數字，開頭的 0 就不見了。 */
export function restoreZeros(name: string, cells: string[]) {
  const filled = cells.filter(Boolean)
  // 沒有欄位名稱時，整欄都是 9 開頭的九位數才算。
  const phone = REAL_ZERO.test(name) || UNNAMED.test(name) && filled.length > 2 && filled.every((v) => /^(0?9\d{8})$/.test(v))
  return phone && filled.length > 0 && filled.some((v) => /^9\d{8}$/.test(v)) ? cells.map((v) => (/^9\d{8}$/.test(v) ? `0${v}` : v)) : cells
}

const MONTH = String.raw`(?:民國)?(?:(?:20\d\d|1[0-2]\d)\s*年\s*)?(?:1[0-2]|0?[1-9])\s*月(?:份|底)?(?:\s*\d{1,2}\s*日)?|20\d\d[-_.]?(?:0[1-9]|1[0-2])(?:[-_.]?(?:0[1-9]|[12]\d|3[01]))?`
/** 每個月一份的檔案，表格名稱不寫是哪個月，下個月才放得進同一張：「2026年10月 庫存表」是「庫存表」。 */
export function tableTitle(file: string) {
  const name = file.trim().replace(/\s*[(（]\d{1,2}[)）]$/, '')
  const bare = name.replace(new RegExp(`^(?:${MONTH})(?!\\d)[\\s_.-]*`), '').replace(new RegExp(`[\\s_.-]*(?<!\\d)[(（]?(?:${MONTH})[)）]?$`), '').trim()
  return bare.length > 1 ? bare : name
}

/** 27/2/11 單看像 2027 年；生日，或同一欄還有 99/5/1、101/3/2 時，是民國 27 年。 */
export function settleYears(name: string, cells: string[]) {
  const early = /^\s*\d{1,2}(?:([-/.])\d{1,2}\1\d{1,2}|年\s*\d{1,2}月\s*\d{1,2}日)\s*$/
  const roc = /生日|出生/.test(name) || cells.some((c) => /^\s*([4-9]\d|1\d\d)[-/.]\d{1,2}[-/.]\d{1,2}\s*$/.test(c))
  return roc && cells.some((c) => early.test(c)) ? cells.map((c) => (early.test(c) && Number.parseInt(c, 10) < 40 ? readDate(`民國${c.trim()}`) ?? c : c)) : cells
}

/** 14/05/2024 要整欄一起看，才知道日和月哪個在前面；先改寫成 2024-05-14，之後一格一格讀才會一致。 */
export function settleDates(name: string, cells: string[], /** 已經確定是日期的欄位。 */ dated = false): { cells: string[]; note?: Note } {
  const filled = cells.filter((c) => c && !isNothing(c)), late = filled.filter((c) => yearLast(c) && (readDate(c) || readDate(c, { dayFirst: true })))
  if (!late.length) return { cells }
  // 混著一兩格日期序號或「待確認」，其他的還是要一起看；不像日期的欄位就不動。
  if (!dated && filled.filter((c) => readDate(c, { sure: true }) || readDate(c, { dayFirst: true })).length < filled.length * (DATED.test(name) ? 0.5 : 0.8)) return { cells }
  const order = dayComesFirst(late)
  const dayFirst = order ?? false
  if (!late.every((c) => readDate(c, { dayFirst }))) {
    // 13/03 和 03/14 混在一起：看得出來的照看得出來的，兩種都說得通的當成月在前面，並列出來。
    const both = [...new Set(late.filter((c) => readDate(c) && readDate(c, { dayFirst: true }) && readDate(c) !== readDate(c, { dayFirst: true })))]
    return {
      cells: cells.map((c) => (yearLast(c) ? readDate(c) ?? readDate(c, { dayFirst: true }) ?? c : c)),
      note: { text: `「${name}」有的日在前面、有的月在前面${both.length ? '。這幾格兩種都說得通，先當成月在前面，請確認一下' : '，已經各自讀成對的日期'}`, ...(both.length && { cells: both.map((c) => `${c} 讀成 ${readDate(c)}`) }) },
    }
  }
  const sample = late[0]!
  return {
    cells: cells.map((c) => (yearLast(c) ? readDate(c, { dayFirst }) ?? c : c)),
    note: { text: `「${name}」的 ${sample} 讀成 ${readDate(sample, { dayFirst })}${order === null ? '。看不出日和月哪個在前面，先當成月在前面，請確認一下' : dayFirst ? '，日在前面' : '，月在前面'}。` },
  }
}

/** 補回手機開頭的 0，並統一要整欄一起看的日期。 */
export function tidyValues({ header, rows }: Pick<Tidy, 'header' | 'rows'>, { keep = [], about = [], today }: { keep?: Guess[]; /** 表格上面的文字，可能寫了年份。 */ about?: string[]; today?: Date } = {}): { rows: string[][]; notes: Note[] } {
  const notes: Note[] = []
  const others = keep.includes('year') ? [] : header.flatMap((h, i) => (DATED.test(h) ? rows.map((r) => r[i]!) : []))
  const columns = header.map((h, i) => {
    const cells = rows.map((r) => r[i]!)
    const settled = settleDates(h, settleYears(h, cells))
    if (settled.note) notes.push(settled.note)
    const fixed = restoreZeros(h, settled.cells)
    if (fixed !== settled.cells) notes.push({ text: `「${h}」開頭的 0 在 Excel 裡不見了，已經補回來。` })
    const dated = keep.includes('year') ? null : addYears(fixed, { today, year: yearIn(about), others, past: isPast(h) })
    if (!dated || !(DATED.test(h) || /^(欄位 \d+)?$/.test(h) && (dated.weekdays || fixed.some((c) => c.includes('月'))))) return fixed
    notes.push({ text: yearNote(h || `第 ${i + 1} 欄`, dated), guess: 'year', undo: '不要加年份' })
    return dated.cells
  })
  return columns.some((c, i) => c.some((v, r) => v !== rows[r]![i])) ? { rows: rows.map((_, r) => columns.map((c) => c[r]!)), notes } : { rows, notes }
}

const YMD = /^\d{4}([-/])\d{1,2}\1\d{1,2}([ T]\d{1,2}:\d{2}(:\d{2})?)?$/

/** 放進這個類型的欄位後會不見的：數字的單位、日期後面的時間；還有和日期對不上的星期。 */
export function losses(name: string, cells: string[], kind: string): Note[] {
  const notes: Note[] = []
  if (kind === 'number') {
    const units = new Map<string, number>(), bare = (s: string) => s.normalize('NFKC').toLowerCase()
    for (const c of cells) {
      const n = c ? readNumber(c, true) : null, unit = n && (n.money || n.unit)
      if (unit && unit !== '%' && !/^(元整?|圓|塊)$/.test(unit) && !(unit in TIMES) && !bare(name).includes(bare(unit))) units.set(unit, (units.get(unit) ?? 0) + 1)
    }
    const wrapped = cells.filter((c) => /^\s*[(（]\s*\d{1,3}\s*[)）]\s*$/.test(c))
    if (wrapped.length) notes.push({ text: `「${name}」有 ${wrapped.length.toLocaleString()} 格的數字寫在括號裡，當成負數，例如「${wrapped[0]!.trim()}」是 ${normalizeCell(wrapped[0]!, 'number')}。` })
    const said = [...units].sort((a, b) => b[1] - a[1])
    if (said.length) notes.push({ text: `「${name}」只放數字，單位${said.slice(0, 5).map(([u, n]) => `「${u}」（${n.toLocaleString()} 格）`).join('、')}不會存進去${said.length > 1 ? '。單位不只一種，請看看能不能直接比較' : ''}。` })
  }
  if (kind === 'date' || kind === 'datetime') {
    const read = cells.flatMap((c) => { const d = c && normalizeCell(c, kind); return d && /^\d{4}-\d\d-\d\d/.test(d) ? [{ c: c.trim(), d }] : [] })
    const timed = kind === 'date' ? read.filter(({ d }) => /\d:\d\d/.test(d)) : []
    if (timed.length) notes.push({ text: `「${name}」只放日期，有 ${timed.length.toLocaleString()} 格的時間不會存進去，例如「${timed[0]!.c}」。` })
    const serial = read.filter(({ c }) => /^[2-7]\d{4}(\.\d+)?$/.test(c))
    if (serial.length) notes.push({ text: `「${name}」有 ${serial.length.toLocaleString()} 格只有數字，當成 Excel 存的日期，例如「${serial[0]!.c}」是 ${serial[0]!.d}。` })
    const wrong = read.filter(({ c, d }) => { const day = /(?:星期|禮拜|週|周|[(（]\s*)([一二三四五六日天])/.exec(c)?.[1]; return day && '日一二三四五六'.indexOf(day.replace('天', '日')) !== new Date(`${d.slice(0, 10)}T00:00:00Z`).getUTCDay() })
    if (wrong.length) notes.push({ text: `「${name}」有 ${wrong.length.toLocaleString()} 格的星期和日期對不上，可能是日期打錯，存進去的是日期`, cells: wrong.slice(0, 5).map(({ c }) => c) })
  }
  return notes
}

/** 選了這個類型後，內容的寫法會怎麼改變；沒有改變就沒有說明。said 表示 losses 已經說過了。 */
export function explainColumn(name: string, cells: string[], kind: EditableKind, said = false): Note[] {
  const filled = [...new Set(cells.map((c) => c.trim()).filter(Boolean))]
  const notes: Note[] = []
  const typed = kind === 'number' || kind === 'date' || kind === 'datetime' || kind === 'checkbox'
  if ((kind === 'date' || kind === 'datetime') && !said) notes.push(...losses(name, cells, kind))
  if (typed) {
    const values = filled.map((v) => normalizeCell(v, kind))
    const blank = filled.filter((_, i) => values[i] === null)
    if (blank.length) notes.push({ text: `「${name}」的${blank.slice(0, 3).map((b) => `「${b}」`).join('、')}當成空白。` })
    const sample = filled.findIndex((v, i) => values[i] !== null && !(kind === 'number' ? /^-?[\d,.]+$/.test(v) : kind === 'checkbox' ? true : YMD.test(v)))
    if (sample >= 0 && values[sample] !== filled[sample]) {
      const units = kind === 'number' && !said ? [...new Set(filled.flatMap((v) => { const u = readNumber(v, true)?.unit; return u ? [u] : [] }).concat(filled.flatMap((v) => /^[^\d]*?(nt\$|us\$|\$|[a-z]{3}(?=\s*\d))/i.exec(v.normalize('NFKC'))?.[1] ?? [])))] : []
      notes.push({ text: `「${name}」的 ${filled[sample]} 讀成 ${values[sample]}${units.length && units[0] !== '%' ? `，不留下「${units.join('」「')}」` : ''}。` })
    }
  } else if (kind === 'text' && filled.length > 1) {
    // 差一點就是日期或數字：說出是哪幾格，人就知道要改哪裡。
    for (const [near, label] of [['date', '日期'], ['number', '數字']] as const) {
      if (near === 'number' && CODE_NAME.test(name)) continue
      const odd = filled.filter((v) => !isNothing(v) && !(near === 'date' ? readDate(v) : readNumber(v)))
      if (odd.length && odd.length <= Math.max(1, filled.length * 0.3)) {
        notes.push({ text: `「${name}」有 ${odd.length} 種內容不是${label}（${odd.slice(0, 3).join('、')}），所以整欄先當成文字。` })
        break
      }
    }
    // 每一格都是金額，只是幣別不同：說出為什麼沒有當成數字。
    const money = filled.map((v) => readNumber(v)), kinds = [...new Set(money.map((n) => n?.money || '沒有寫幣別的'))]
    if (!CODE_NAME.test(name) && money.every(Boolean) && kinds.length > 1) notes.push({ text: `「${name}」裡有不同的幣別（${kinds.slice(0, 4).join('、')}），直接相加會算錯，所以整欄先當成文字。` })
  }
  return notes
}
