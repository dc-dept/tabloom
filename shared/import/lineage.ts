// 一次放進好幾份 Excel 時，看出每一份清單的資料從哪裡來：自己打的、從別張查來的，還是公式算出來的。
// 公式只是線索：每一個判斷都拿檔案裡的結果重算比對，對不上的不當真，照原本的內容搬。
import { parseShape, visit, type Area, type Ast } from './excelFormula.ts'
import { fieldNames, guessKinds, normalizeCell, KEY_NAME } from './csv.ts'
import { compareLists, fold, isKey, sameCell, type Compared, type List } from './samelist.ts'
import { groupBy, periodOf, UNIT_NAME } from '../table/spread.ts'
import { cleanName, tableTitle } from './tidy.ts'
import type { EditableKind, Formula, FormulaOp, FormulaStep } from '../types.ts'
import { inside, type BookLinks, type Pivot, type SheetLinks } from './xlsxLinks.ts'

/** 一張工作表：原本的樣子，與從裡面整理出來的清單。 */
export interface Given {
  /** 完整的檔名。 */
  file: string
  sheet: string
  /** 檔案裡只有這一張。 */
  alone: boolean
  data: { rows: string[][]; lines?: number[]; columns?: number[]; uncalculated: number }
  lists: (List & { head: number | null })[]
  /** 看不到公式的格式（.xls、CSV）是 null。 */
  book: BookLinks | null
}

/** 資料怎麼過來的：查一筆、加總或計數、整份帶過來、拿來計算、內容一樣（沒有公式）。 */
export type How = 'lookup' | 'stat' | 'copy' | 'calc' | 'same'
export interface Column {
  name: string
  kind: EditableKind
  /** 自己打的，或公式算的；row 是只用同一筆的其他欄位。 */
  how: 'typed' | 'row' | Exclude<How, 'same'>
  /** 往下拉的公式，整理成同一種寫法。 */
  shape?: string
  /** 用到這份清單的哪幾欄。 */
  own: number[]
}
/** 依 key 這一欄到 to 找 by 相同的那一筆，帶出幾欄。 */
export interface LookupUse {
  key: number; to: number; by: number
  /** wrong 是和來源不一樣的第幾筆，多半是後來手動改過。 */
  columns: { column: number; field: number; wrong: number[] }[]
  /** 來源裡找不到的。 */
  missing: string[]
  /** 沒有公式，是比對內容發現的。 */
  same: boolean
}
export interface FormulaUse { column: number; formula: Formula; /** 每天會變，例如到今天幾天。 */ daily: boolean }
export type StatOp = 'count' | 'sum' | 'avg' | 'min' | 'max'
/** 一欄彙總：把 to 裡面 by 每一項都符合的那幾筆合起來。 */
export interface StatUse {
  column: number; to: number; op: StatOp; field: number | null
  by: { field: number; from: { column: number } | { text: string } }[]
  /** 和檔案上的數字不同的第幾筆。 */
  wrong: number[]
  /** 公式只算到來源的第幾筆，後面的沒有算到。 */
  short?: number
}
export interface Node {
  id: number
  given: number
  title: string
  header: string[]
  rows: string[][]
  columns: Column[]
  /** source 是自己打的；computed 是算出來的，不必搬；note 沒有清單，例如說明或封面。 */
  role: 'source' | 'computed' | 'note'
  /** 不太確定，要請人看一下。 */
  unsure?: string
  query?: true
  pivot?: Pivot
  lookups: LookupUse[]
  formulas: FormulaUse[]
  stats: StatUse[]
  /** 公式看懂了關聯，但沒有辦法照做的欄位。 */
  stuck: number[]
}
export interface Edge { from: number; to: number; how: How[]; /** 用在 to 的哪幾欄。 */ columns: string[] }
/** 兩份像是同一份；differs 是內容不同的地方，要由人決定哪一份才對。 */
export interface Twin { a: number; b: number; compared: Compared; exact: boolean; /** 沒有不同時，留哪一份。 */ keep: number }
/** 欄位都一樣、每月或每個部門各一份的，可以接成一張。 */
export interface Stack { nodes: number[]; /** 多一欄記是哪一份。 */ by: string; values: string[]; dated: boolean }
export interface Lineage {
  nodes: Node[]; edges: Edge[]; twins: Twin[]; stacks: Stack[]
  /** 公式提到、但沒有放進來的檔案。 */
  missing: { file: string; to: number[] }[]
}

const LOOKUPS = new Set(['VLOOKUP', 'HLOOKUP', 'XLOOKUP', 'LOOKUP', 'INDEX', 'MATCH', 'XMATCH'])
const STATS = new Set(['SUMIF', 'SUMIFS', 'COUNTIF', 'COUNTIFS', 'AVERAGEIF', 'AVERAGEIFS', 'MAXIFS', 'MINIFS', 'SUMPRODUCT', 'SUM', 'COUNT', 'COUNTA', 'COUNTBLANK', 'AVERAGE', 'MAX', 'MIN', 'SUBTOTAL', 'AGGREGATE', 'DSUM', 'DCOUNT', 'GETPIVOTDATA', 'GROUPBY', 'PIVOTBY'])
const COPIES = new Set(['FILTER', 'SORT', 'SORTBY', 'UNIQUE', 'TRANSPOSE', 'VSTACK', 'HSTACK', 'TAKE', 'DROP', 'CHOOSECOLS', 'IMPORTRANGE', 'QUERY'])
const DAILY = new Set(['TODAY', 'NOW'])
/** 一欄裡有這麼多格是公式，就當成算出來的；偶爾有幾格被手動蓋掉。 */
const MOSTLY = 0.8

/** 「C:\資料\庫存%20(1).xlsx」和「庫存.xlsx」是同一個檔案。 */
export const bareFile = (path: string) => {
  let name = path
  try { name = decodeURIComponent(path) } catch { /* 檔名裡本來就有 % */ }
  return name.split(/[\\/]/).at(-1)!.replace(/(\s*[(（]\d+[)）]|\s*-\s*(複製|copy))+(?=\.[^.]+$)/i, '').trim()
}
const fileKey = (path: string) => fold(bareFile(path)).replace(/\.xls[xmb]?$/, '')
const number = (v: string) => { const n = normalizeCell(v, 'number'); return n !== null && Number.isFinite(Number(n)) ? Number(n) : null }
const blank = (v: string) => v.trim() === '' || /^#(N\/A|REF!|VALUE!|DIV\/0!)$/.test(v.trim())

/** 清單的每一欄原本在工作表的哪一欄、欄位名稱在哪一列。 */
interface Spot { node: number; top: number; bottom: number; columns: Map<number, number> }
function locate({ data, lists }: Given): { top: number; columns: Map<number, number> }[] {
  const lines = data.lines ?? data.rows.map((_, i) => i + 1), columns = data.columns ?? (data.rows[0] ?? []).map((_, i) => i)
  const cells = data.rows.map((r) => r.map((c) => fold(cleanName(c))))
  const taken = new Map<number, number>()
  return lists.map(({ header, head }) => {
    if (head === null) return { top: (lines[0] ?? 1) - 1, columns: new Map(header.length === columns.length ? columns.map((c, i) => [c, i]) : []) }
    const names = header.map((h) => fold(cleanName(h)))
    const read = (r: number) => {
      const found = new Map<number, number>(), used = new Set<number>()
      for (const [c, text] of (cells[r] ?? []).entries()) {
        // 兩份並排時欄位名稱可能一樣，前一份用過的不再用。
        if (!text || c <= (taken.get(r) ?? -1)) continue
        // 兩層的欄位名稱會接在一起，例如「上半年 1月」。
        const i = names.findIndex((n, k) => !used.has(k) && n === text)
        const at = i >= 0 ? i : names.findIndex((n, k) => !used.has(k) && n.length > text.length && n.endsWith(text))
        if (at >= 0) { found.set(columns[c]!, at); used.add(at) }
      }
      return found
    }
    let best = { r: head, found: read(head) }
    for (let r = Math.max(0, head - 1); best.found.size * 2 < header.length && r < Math.min(cells.length, head + 4); r++) { const found = read(r); if (found.size > best.found.size) best = { r, found } }
    const last = Math.max(-1, ...[...best.found.keys()].map((c) => columns.indexOf(c)))
    if (lists.length > 1) taken.set(best.r, last)
    return { top: lines[best.r] ?? 1, columns: best.found.size * 2 >= header.length ? best.found : new Map() }
  })
}

type Hit = { node: number; columns: number[]; rows: 'one' | 'many'; area?: Area }

export function trace(givens: Given[]): Lineage {
  const nodes: Node[] = [], spots: Spot[][] = []
  const titles = new Map<string, number>()
  for (const [g, given] of givens.entries()) {
    const base = !given.alone && !/^(sheet|工作表)\s*\d*$/i.test(given.sheet.trim()) ? given.sheet.trim() : tableTitle(given.file.replace(/\.[^.]+$/, ''))
    const where = locate(given), mine: Spot[] = []
    const add = (title: string, list: List, role: Node['role']) => {
      const header = fieldNames(list.header), kinds = guessKinds(header, list.rows)
      titles.set(title, (titles.get(title) ?? 0) + 1)
      nodes.push({ id: nodes.length, given: g, title, header, rows: list.rows, role, lookups: [], formulas: [], stats: [], stuck: [], columns: header.map((name, i) => ({ name, kind: kinds[i]!, how: 'typed', own: [] })) })
    }
    if (!given.lists.length) add(base, { header: [], rows: [] }, 'note')
    for (const [i, list] of given.lists.entries()) {
      mine.push({ node: nodes.length, top: where[i]!.top, bottom: Infinity, columns: where[i]!.columns })
      add(given.lists.length > 1 ? `${base} ${i + 1}` : base, list, 'source')
    }
    for (const s of mine) for (const o of mine) if (o.top > s.top && o.top <= s.bottom && [...o.columns.keys()].some((c) => s.columns.has(c))) s.bottom = o.top - 1
    spots.push(mine)
  }
  // 兩個檔案都叫「明細」時，加上檔名才分得出來。
  for (const n of nodes) if (titles.get(n.title)! > 1) { const file = tableTitle(givens[n.given]!.file.replace(/\.[^.]+$/, '')); if (file !== n.title) n.title = `${file} ${n.title}` }

  const links = (g: number): SheetLinks | undefined => givens[g]!.book?.sheets.find((s) => s.name === givens[g]!.sheet)
  const missing = new Map<string, { file: string; to: Set<number> }>()
  const edges = new Map<string, { from: number; to: number; how: Set<How>; columns: Set<string> }>()

  const spotAt = (g: number, column: number, row?: number) => {
    const found = spots[g]!.filter((s) => s.columns.has(column))
    return row === undefined ? found[0] : found.find((s) => row >= s.top && row <= s.bottom)
  }
  /** 這一塊是哪一份清單的哪幾欄；row 是公式在第幾列。 */
  const resolve = (g: number, ast: Ast, row: number, lost: (file: string) => void, depth = 0): Hit[] => {
    const given = givens[g]!
    if (ast.t === 'table') {
      const t = given.book?.sheets.flatMap((s) => s.tables.map((table) => ({ s, table }))).find((x) => fold(x.table.name) === fold(ast.name))
      const at = t ? givens.findIndex((x) => x.file === given.file && x.sheet === t.s.name) : -1
      if (at < 0) return []
      const wanted = ast.columns.length ? ast.columns.map((c) => t!.table.columns.findIndex((x) => fold(x) === fold(c))) : t!.table.columns.map((_, i) => i)
      const spot = spotAt(at, t!.table.at.left + Math.max(0, wanted[0] ?? 0), t!.table.at.top)
      return spot ? [{ node: spot.node, columns: wanted.flatMap((i) => spot.columns.get(t!.table.at.left + i) ?? []), rows: ast.row ? 'one' : 'many' }] : []
    }
    if (ast.t !== 'ref' && ast.t !== 'name') return []
    let file = given.file
    if (ast.book !== undefined) {
      const path = /^\d+$/.test(ast.book) ? given.book?.books[Number(ast.book) - 1] ?? '' : ast.book
      const other = givens.find((x) => fileKey(x.file) === fileKey(path))
      if (!other) { if (path) lost(bareFile(path)); return [] }
      file = other.file
    }
    const first = givens.findIndex((x) => x.file === file)
    if (ast.t === 'name') {
      const text = givens[first]!.book?.names.get(ast.name.toLowerCase())
      const hits: Hit[] = []
      // 名稱裡可能又用到別的名稱。
      if (text && depth < 5) visit(parseShape(text), (a) => { hits.push(...resolve(first, a, 1, lost, depth + 1)) })
      return hits
    }
    const from = ast.sheet === undefined && ast.book === undefined ? g : givens.findIndex((x) => x.file === file && fold(x.sheet) === fold(ast.sheet ?? ''))
    if (from < 0) return []
    let sheets = [from]
    if (ast.last) { const to = givens.findIndex((x) => x.file === file && fold(x.sheet) === fold(ast.last!)); if (to > from) sheets = givens.flatMap((x, i) => (i >= from && i <= to && x.file === file ? [i] : [])) }
    const at = (r: Area['r1']) => (r === undefined ? undefined : 'at' in r ? r.at : row + r.off)
    const [r1, r2] = [at(ast.r1), at(ast.r2)]
    return sheets.flatMap((s) => {
      const spot = spots[s]!.map((x) => ({ x, columns: [...x.columns].filter(([c]) => c >= ast.c1 && c <= ast.c2).map(([, i]) => i) }))
        .find(({ x, columns }) => columns.length && (r1 === undefined || r1 <= x.bottom && Math.max(r1, r2!) >= x.top))
      if (spot) return [{ node: spot.x.node, columns: spot.columns, rows: r1 === undefined || r1 !== r2 ? 'many' as const : 'one' as const, area: ast }]
      const only = nodes.find((n) => n.given === s)
      return s !== g && only ? [{ node: only.id, columns: [], rows: 'many' as const, area: ast }] : []
    })
  }

  const parsed = new Map<string, Ast>()
  const read = (shape: string) => { let a = parsed.get(shape); if (!a) parsed.set(shape, a = parseShape(shape)); return a }
  const connect = (from: number, to: number, how: How, column?: string) => {
    if (from === to) return
    const key = `${from}>${to}`, edge = edges.get(key) ?? { from, to, how: new Set<How>(), columns: new Set<string>() }
    edge.how.add(how)
    if (column !== undefined) edge.columns.add(column)
    edges.set(key, edge)
  }
  /** 這個公式用到哪些清單，各是怎麼用的。 */
  const uses = (g: number, node: number, ast: Ast, row: number) => {
    const out: { hit: Hit; how: How }[] = []
    let lost = false
    visit(ast, (a, within) => {
      if (a.t !== 'ref' && a.t !== 'table' && a.t !== 'name') return
      const hits = resolve(g, a, row, (file) => {
        lost = true
        const m = missing.get(fold(file)) ?? { file, to: new Set<number>() }
        m.to.add(node); missing.set(fold(file), m)
      })
      const how: How = within.some((f) => LOOKUPS.has(f)) ? 'lookup' : within.some((f) => STATS.has(f)) ? 'stat' : within.some((f) => COPIES.has(f)) || ast.t === a.t ? 'copy' : 'calc'
      for (const hit of hits) out.push({ hit, how })
    })
    return { out, lost }
  }

  // ---- 每一欄是打的還是算的 ----
  for (const [g] of givens.entries()) {
    const sheet = links(g)
    if (!sheet) continue
    const counts = new Map<number, Map<number, Map<string, { n: number; row: number }>>>(), loose = new Map<string, number>()
    for (const { row, column, shape } of sheet.cells) {
      const spot = spotAt(g, column, row), at = spot && row > spot.top ? spot.columns.get(column) : undefined
      if (at === undefined) { if (!loose.has(shape)) loose.set(shape, row); continue }
      const mine = counts.get(spot!.node) ?? new Map<number, Map<string, { n: number; row: number }>>(), shapes = mine.get(at) ?? new Map<string, { n: number; row: number }>()
      shapes.set(shape, { n: (shapes.get(shape)?.n ?? 0) + 1, row: shapes.get(shape)?.row ?? row })
      mine.set(at, shapes); counts.set(spot!.node, mine)
    }
    const only = nodes.find((n) => n.given === g)!
    for (const [node, columns] of counts) for (const [at, shapes] of columns) {
      const n = nodes[node]!, column = n.columns[at]!
      const [shape, main] = [...shapes].toSorted((a, b) => b[1].n - a[1].n)[0]!, total = [...shapes.values()].reduce((s, x) => s + x.n, 0)
      // 只有合計那一列是公式的，不算；一兩筆的小表也要每一筆都是。
      const mostly = total >= n.rows.length * MOSTLY
      for (const [text, { row }] of mostly ? [[shape, main] as const] : shapes) {
        const { out, lost } = uses(g, node, read(text), row), outside = out.filter((u) => u.hit.node !== node)
        for (const u of outside) connect(u.hit.node, node, u.how, column.name)
        if (!mostly) continue
        column.shape = shape
        column.own = [...new Set(out.filter((u) => u.hit.node === node).flatMap((u) => u.hit.columns))]
        const hows = outside.map((u) => u.how)
        column.how = hows.includes('lookup') ? 'lookup' : hows.includes('stat') ? 'stat' : hows.includes('calc') || lost && !hows.length ? 'calc' : hows.length ? 'copy' : 'row'
      }
    }
    // 格子不在清單裡的公式，例如儀表板與標題旁邊的合計。
    for (const [shape, row] of loose) for (const u of uses(g, only.id, read(shape), row).out) if (nodes[u.hit.node]!.given !== g) connect(u.hit.node, only.id, u.how)
    for (const p of sheet.pivots) {
      const spot = spots[g]!.find((s) => [...s.columns.keys()].some((c) => inside(p.at, s.top, c) || inside(p.at, s.top + 1, c))), node = spot ? nodes[spot.node]! : only
      node.pivot = p
      const area: Ast | null = p.from?.block ? { t: 'ref', ...(p.from.sheet && { sheet: p.from.sheet }), ...(p.from.book && { book: p.from.book }), c1: p.from.block.left, c2: p.from.block.right, r1: { at: p.from.block.top }, r2: { at: p.from.block.bottom } }
        : p.from?.name ? { t: 'table', name: p.from.name, columns: [], row: false } : null
      const from = area ? uses(g, node.id, area, 1).out[0] ?? (area.t === 'table' ? uses(g, node.id, { t: 'name', name: area.name }, 1).out[0] : undefined) : undefined
      if (from) connect(from.hit.node, node.id, 'stat')
      for (const c of node.columns) c.how = 'stat'
      if (from && !p.special) node.stats = pivotStats(node, nodes[from.hit.node]!, p)
    }
    for (const t of sheet.tables) if (t.query) { const s = spotAt(g, t.at.left, t.at.top); if (s) nodes[s.node]!.query = true }
  }

  // ---- 公式照做得到的，重算一次確認 ----
  for (const n of nodes) {
    if (n.pivot) continue
    const g = n.given, where = spots[g]!.find((s) => s.node === n.id)
    if (!where) continue
    const row = where.top + 1, hit = (a: Ast) => { const found = resolve(g, a, row, () => {}); return found.length === 1 ? found[0]! : null }
    /** 同一筆的哪一欄。 */
    const own = (a: Ast): number | null => {
      if (a.t === 'ref' && !(a.r1 && 'off' in a.r1 && a.r1.off === 0 && a.r2 && 'off' in a.r2 && a.r2.off === 0) || a.t === 'table' && !a.row || a.t !== 'ref' && a.t !== 'table') return null
      const h = hit(a)
      return h?.node === n.id && h.columns.length === 1 ? h.columns[0]! : null
    }
    const context: Context = { nodes, node: n, own, hit, top: where.top, headOf: (a) => (a.t === 'ref' && a.c1 === a.c2 && a.r1 && 'at' in a.r1 && a.r1.at === where.top ? a.c1 : null), columnOf: (c) => where.columns.get(c) ?? null, topOf: (id) => spots.flat().find((s) => s.node === id)?.top ?? 0 }
    for (const [i, c] of n.columns.entries()) {
      if (!c.shape) continue
      const ast = read(c.shape)
      if (c.how === 'lookup') {
        const use = lookupOf(ast, context)
        if (use) { addLookup(n, nodes[use.to]!, use.key, use.by, i, use.field, false); continue }
      } else if (c.how === 'stat') {
        const stat = statOf(ast, i, context)
        if (stat) { n.stats.push(stat); continue }
      }
    }
    const kinds = n.columns.map((c) => c.kind)
    for (const [i, c] of n.columns.entries()) if (c.shape && c.how === 'row') { const f = formulaOf(read(c.shape), i, n, own, kinds); if (f) n.formulas.push(f) }
    n.stuck = n.columns.flatMap((c, i) => (c.how === 'typed' || n.formulas.some((f) => f.column === i) || n.stats.some((s) => s.column === i) || n.lookups.some((l) => l.columns.some((x) => x.column === i)) ? [] : [i]))
  }

  // ---- 來源還是算出來的 ----
  for (const n of nodes) {
    const feeds = [...edges.values()].filter((e) => e.to === n.id)
    if (n.role === 'note') { if (feeds.length || n.pivot) n.role = 'computed'; continue }
    if (n.pivot) { n.role = 'computed'; continue }
    const used = n.rows.length ? n.columns.map((c, i) => ({ c, i })).filter(({ i }) => n.rows.some((r) => r[i]?.trim())) : []
    const outside = used.filter(({ c }) => c.how === 'stat' || c.how === 'copy' || c.how === 'calc' || c.how === 'lookup')
    if (outside.length) {
      // 彙總表的部門、月份多半是打的，用來說明要算哪一個。
      const asked = new Set(outside.flatMap(({ c }) => c.own)), typed = used.filter(({ c, i }) => c.how === 'typed' && !asked.has(i))
      if (!typed.length) {
        // 只打料號、其他都用查的，可能是一份清單，也可能只是查詢用的一頁；當成清單才不會漏掉。
        if (outside.every(({ c }) => c.how === 'lookup') && asked.size) n.unsure = `只有「${[...asked].map((i) => n.header[i]).join('、')}」是打的，其他都是查來的`
        else n.role = 'computed'
      }
    }
    if (n.query) n.unsure = '內容是查詢從別的地方帶進來的，不是在這裡打的'
  }

  const { twins, stacks } = likeness(nodes, edges, givens)
  // 沒有公式、但內容是從別張複製過來的。
  const paired = new Set([...twins.flatMap((t) => [`${t.a}>${t.b}`, `${t.b}>${t.a}`]), ...stacks.flatMap((s) => s.nodes.flatMap((x) => s.nodes.map((y) => `${x}>${y}`)))])
  const sources = nodes.filter((n) => n.role === 'source' && n.rows.length > 1)
  /** 公式已經查到一模一樣的另一份。 */
  const covered = (n: Node, to: Node) => n.lookups.some((l) => !l.same && (l.to === to.id || twins.some((t) => t.exact && [t.a, t.b].includes(l.to) && [t.a, t.b].includes(to.id))))
  for (const n of sources) for (const to of sources) {
    if (n === to || paired.has(`${n.id}>${to.id}`) || covered(n, to) || to.lookups.some((l) => !l.same && l.to === n.id)) continue
    const at = new Map(to.header.map((h, i) => [fold(h), i]))
    for (const [key, h] of n.header.entries()) {
      const by = at.get(fold(h))
      if (by === undefined || !isKey(to.rows, by) || to.columns[by]!.kind === 'number' && !KEY_NAME.test(h) || to.columns[by]!.kind.startsWith('date')) continue
      const filled = n.rows.map((r) => fold(r[key]!)).filter(Boolean), known = new Set(to.rows.map((r) => fold(r[by]!)))
      if (new Set(filled).size < 2 || filled.filter((v) => known.has(v)).length < filled.length * 0.9) continue
      const same = n.header.flatMap((x, i) => { const f = at.get(fold(x)); return i !== key && f !== undefined && f !== by && n.columns[i]!.how === 'typed' && n.rows.some((r) => r[i]?.trim()) ? [[i, f] as const] : [] })
      for (const [i, f] of same) addLookup(n, to, key, by, i, f, true, n.rows.length * 0.3)
      if (n.lookups.some((l) => l.same && l.to === to.id)) { connect(to.id, n.id, 'same', n.header[key]); break }
    }
  }
  return {
    nodes, twins, stacks,
    edges: [...edges.values()].map((e) => ({ ...e, how: [...e.how], columns: [...e.columns] })),
    missing: [...missing.values()].map((m) => ({ file: m.file, to: [...m.to] })),
  }
}

/** 記下這一欄是查來的；most 是最多可以有幾筆不一樣，超過就當成碰巧同名。 */
function addLookup(n: Node, to: Node, key: number, by: number, column: number, field: number, same: boolean, most = Infinity) {
  const places = new Map<string, string[]>()
  for (const r of to.rows) { const k = fold(r[by]!); if (k && !places.has(k)) places.set(k, r) }
  const wrong: number[] = [], lost = new Set<string>()
  for (const [i, r] of n.rows.entries()) {
    const k = r[key]!.trim()
    const from = places.get(fold(k)), now = r[column]!
    if (!k) { if (!blank(now) && number(now) !== 0) wrong.push(i); continue }
    if (!from) { lost.add(k); continue }
    if (!sameCell(now, from[field]!) && !(blank(now) && blank(from[field]!)) && !(from[field]!.trim() === '' && number(now) === 0)) wrong.push(i)
  }
  if (wrong.length > most) return
  let use = n.lookups.find((l) => l.key === key && l.to === to.id && l.by === by && l.same === same)
  if (!use) n.lookups.push(use = { key, to: to.id, by, columns: [], missing: [], same })
  use.missing = [...new Set([...use.missing, ...lost])]
  use.columns.push({ column, field, wrong })
}

interface Context { nodes: Node[]; node: Node; own: (a: Ast) => number | null; hit: (a: Ast) => Hit | null; top: number; /** 欄位名稱那一列的哪一欄。 */ headOf: (a: Ast) => number | null; columnOf: (column: number) => number | null; topOf: (node: number) => number }
const call = (a: Ast, ...names: string[]) => (a.t === 'call' && names.includes(a.fn) ? a.args : null)
/** IFERROR(…, "")、IF(A2="","",…) 只是避免出現錯誤，裡面才是真正的算法。 */
function core(a: Ast): Ast {
  const safe = call(a, 'IFERROR', 'IFNA')
  if (safe?.[0]) return core(safe[0])
  const when = call(a, 'IF')
  if (when?.length === 3) {
    const empty = (x: Ast) => x.t === 'text' && !x.v.trim() || x.t === 'none'
    if (empty(when[1]!)) return core(when[2]!)
    if (empty(when[2]!)) return core(when[1]!)
  }
  return a.t === 'call' && a.fn === 'VALUE' && a.args.length === 1 ? core(a.args[0]!) : a
}
const zero = (a: Ast | undefined) => a?.t === 'num' && a.v === 0 || a?.t === 'bool' && !a.v || a?.t === 'none'

function lookupOf(ast: Ast, { nodes, node, own, hit }: Context): { key: number; to: number; by: number; field: number } | null {
  const a = core(ast)
  const one = (x: Ast | undefined) => { const h = x && hit(x); return h && h.node !== node.id && h.rows === 'many' && h.columns.length === 1 ? h : null }
  const from = (key: number | null, by: Hit | null, to: number, field: number | undefined) => (key === null || !by || field === undefined || by.node !== to || !nodes[to]!.rows.length ? null : { key, to, by: by.columns[0]!, field })
  const v = call(a, 'VLOOKUP')
  if (v) {
    // 沒有寫 FALSE 是找最接近的，和找同一筆不同。
    const [key, area, n, exact] = v
    const h = area && hit(area)
    if (!key || !h || h.node === node.id || h.rows !== 'many' || n?.t !== 'num' || !zero(exact)) return null
    const by = h.columns[0], field = h.columns[n.v - 1]
    // 中間有空白的欄時會數錯，照工作表的欄再確認一次。
    if (h.area && h.area.c2 - h.area.c1 + 1 !== h.columns.length && h.area.c2 < 1000) return null
    return by === undefined ? null : from(own(key), { ...h, columns: [by] }, h.node, field)
  }
  const x = call(a, 'XLOOKUP')
  if (x) {
    const [key, by, field, , mode] = x, b = one(by), f = one(field)
    return key && b && f && (mode === undefined || zero(mode)) ? from(own(key), b, f.node, f.columns[0]) : null
  }
  const i = call(a, 'INDEX')
  if (i) {
    const [area, place, n] = i, match = place && call(place, 'MATCH', 'XMATCH'), h = area && hit(area)
    if (!match || !h || h.node === node.id || !match[0] || place!.t === 'call' && place.fn === 'MATCH' && !zero(match[2])) return null
    const field = n === undefined ? h.columns.length === 1 ? h.columns[0] : undefined : n.t === 'num' ? h.columns[n.v - 1] : undefined
    return from(own(match[0]), one(match[1]), h.node, field)
  }
  return null
}

const OPS: Record<string, StatOp> = { SUMIF: 'sum', SUMIFS: 'sum', COUNTIF: 'count', COUNTIFS: 'count', AVERAGEIF: 'avg', AVERAGEIFS: 'avg', MAXIFS: 'max', MINIFS: 'min' }
function statOf(ast: Ast, column: number, { nodes, node, own, hit, headOf, columnOf, topOf }: Context): StatUse | null {
  const a = core(ast)
  if (a.t !== 'call') return null
  const pairs: [Ast, Ast][] = []
  let value: Ast | null = null, op = OPS[a.fn]
  if (a.fn === 'SUMPRODUCT') {
    op = 'sum'
    const factors: Ast[] = []
    const open = (x: Ast) => { if (x.t === 'op' && x.op === '*') { open(x.a); open(x.b) } else if (x.t === 'minus' && x.a.t === 'minus') open(x.a.a); else factors.push(x) }
    a.args.forEach(open)
    for (const f of factors) {
      if (f.t === 'op' && f.op === '=') { const left = hit(f.a); pairs.push(left?.rows === 'many' ? [f.a, f.b] : [f.b, f.a]) } else if (value) return null; else value = f
    }
    if (!value) op = 'count'
  } else if (a.fn === 'SUMIF' || a.fn === 'AVERAGEIF') { pairs.push([a.args[0]!, a.args[1]!]); value = a.args[2] ?? a.args[0]! }
  else if (op) {
    const rest = op === 'count' ? a.args : a.args.slice(1)
    if (op !== 'count') value = a.args[0]!
    for (let i = 0; i + 1 < rest.length; i += 2) pairs.push([rest[i]!, rest[i + 1]!])
  }
  if (!op || !pairs.length || pairs.some(([x, y]) => !x || !y)) return null
  let to = -1, reach = Infinity
  const field = (x: Ast) => {
    const h = hit(x)
    if (!h || h.node === node.id || h.rows !== 'many' || h.columns.length !== 1 || to >= 0 && h.node !== to) return null
    to = h.node
    if (h.area?.r2 && 'at' in h.area.r2) reach = Math.min(reach, h.area.r2.at)
    return h.columns[0]!
  }
  const by: StatUse['by'] = []
  for (const [area, what] of pairs) {
    const f = field(area), mine = own(what), head = headOf(what)
    if (f === null) return null
    if (mine !== null) by.push({ field: f, from: { column: mine } })
    else if (head !== null && columnOf(head) !== null) by.push({ field: f, from: { text: node.header[columnOf(head)!]! } })
    // 「>=100」這種條件不是哪一種內容。
    else if (what.t === 'text' && !/^[<>=]|[*?]/.test(what.v)) by.push({ field: f, from: { text: what.v } })
    else return null
  }
  const total = value ? field(value) : null
  if (value && total === null || to < 0 || !nodes[to]!.rows.length) return null
  const use: StatUse = { column, to, op, field: total, by, wrong: [] }
  use.wrong = checkStat(node, nodes[to]!, use)
  if (use.wrong.length && reach - topOf(to) < nodes[to]!.rows.length) use.short = reach - topOf(to)
  return use
}

/** 照同樣的條件算一次，回傳和檔案上不同的第幾筆。 */
export function checkStat(node: Node, to: Node, { column, op, field, by }: StatUse): number[] {
  const groups = new Map<string, { n: number; sum: number; min: number; max: number }>()
  const key = (values: string[]) => JSON.stringify(values.map((v) => { const x = fold(v), n = Number(x); return x !== '' && Number.isFinite(n) ? n : x }))
  for (const r of to.rows) {
    const k = key(by.map((b) => r[b.field]!)), v = field === null ? 1 : number(r[field]!)
    if (v === null) continue
    const g = groups.get(k)
    if (g) { g.n++; g.sum += v; g.min = Math.min(g.min, v); g.max = Math.max(g.max, v) } else groups.set(k, { n: 1, sum: v, min: v, max: v })
  }
  return node.rows.flatMap((r, i) => {
    const g = groups.get(key(by.map((b) => ('text' in b.from ? b.from.text : r[b.from.column]!)))), now = blank(r[column]!) ? 0 : number(r[column]!)
    const want = !g ? 0 : op === 'count' ? g.n : op === 'sum' ? g.sum : op === 'avg' ? g.sum / g.n : g[op]
    return now !== null && Math.abs(now - want) <= 1e-6 * Math.max(1, Math.abs(want)) ? [] : [i]
  })
}

const PIVOT_OPS: Record<string, StatOp> = { sum: 'sum', count: 'count', countNums: 'count', average: 'avg', max: 'max', min: 'min' }
function pivotStats(node: Node, to: Node, p: Pivot): StatUse[] {
  const at = (name: string) => to.header.findIndex((h) => fold(h) === fold(name))
  const rows = p.rows.map(at), across = p.columns.map(at), values = p.values.map((v) => ({ field: at(v.field), op: PIVOT_OPS[v.op] }))
  if (rows.length !== 1 || across.length > 1 || !values.length || across.length && values.length > 1 || [...rows, ...across, ...values.map((v) => v.field)].some((i) => i < 0) || values.some((v) => !v.op)) return []
  return node.header.flatMap((h, column) => {
    if (!column) return []
    const v = values[across.length ? 0 : column - 1]
    // 最後一欄的總計不是其中一種。
    if (!v || across.length && !to.rows.some((r) => fold(r[across[0]!]!) === fold(h))) return []
    const use: StatUse = { column, to: to.id, op: v.op!, field: v.op === 'count' ? null : v.field, by: [{ field: rows[0]!, from: { column: 0 } }, ...across.map((field) => ({ field, from: { text: h } }))], wrong: [] }
    use.wrong = checkStat(node, to, use)
    return [use]
  })
}

/** 換成 tabloom 由前往後算的算式；算出來和檔案上的結果每一筆都一樣才用。 */
function formulaOf(ast: Ast, column: number, n: Node, own: (a: Ast) => number | null, kinds: EditableKind[]): FormulaUse | null {
  const constant = (a: Ast): number | null => {
    if (a.t === 'num') return a.v
    if (a.t === 'percent' || a.t === 'minus') { const v = constant(a.a); return v === null ? null : a.t === 'percent' ? v / 100 : -v }
    if (a.t !== 'op') return null
    const [x, y] = [constant(a.a), constant(a.b)]
    return x === null || y === null ? null : a.op === '+' ? x + y : a.op === '-' ? x - y : a.op === '*' ? x * y : a.op === '/' && y ? x / y : null
  }
  const text = (v: number) => { const s = String(Number(v.toPrecision(12))); return /^-?\d{1,15}(\.\d{1,10})?$/.test(s) ? s : null }
  type Line = { first: number; steps: (Omit<FormulaStep, 'field'> & { at?: number })[] }
  const today = (a: Ast) => a.t === 'call' && DAILY.has(a.fn)
  const line = (given: Ast): Line | null => {
    const a = core(given), field = own(a)
    if (field !== null) return field === column ? null : { first: field, steps: [] }
    const many = call(a, 'SUM', 'PRODUCT')
    if (many) {
      const fields = many.flatMap((x) => { const f = own(x); return f !== null ? [f] : x.t === 'ref' || x.t === 'table' ? span(x) ?? [NaN] : [NaN] })
      if (!fields.length || fields.some(Number.isNaN) || fields.includes(column)) return null
      return { first: fields[0]!, steps: fields.slice(1).map((at) => ({ op: a.t === 'call' && a.fn === 'SUM' ? '+' : '*', at })) }
    }
    const gap = call(a, 'DATEDIF')
    if (gap) {
      const [x, y, u] = gap, from = x && own(core(x)), to = y && own(core(y)), unit = u?.t === 'text' ? { Y: 'year' as const, M: 'month' as const, D: null }[u.v.toUpperCase()] : undefined
      if (from === null || from === undefined || kinds[from] !== 'date' || unit === undefined || !y) return null
      const more = unit ? { unit } : {}
      return today(core(y)) ? { first: from, steps: [{ op: 'to', untilToday: '', ...more }] } : to !== null && to !== undefined && kinds[to] === 'date' ? { first: from, steps: [{ op: 'to', at: to, ...more }] } : null
    }
    if (a.t !== 'op' || !['+', '-', '*', '/'].includes(a.op)) return null
    const [left, right] = [core(a.a), core(a.b)]
    if (a.op === '-' && today(left)) { const f = own(right); return f !== null && kinds[f] === 'date' ? { first: f, steps: [{ op: 'to', untilToday: '' }] } : null }
    if (a.op === '-') {
      const [x, y] = [own(left), own(right)]
      if (x !== null && y !== null && kinds[x] === 'date' && kinds[y] === 'date') return { first: y, steps: [{ op: 'to', at: x }] }
    }
    const step = (x: Ast): Line['steps'][number] | null => { const c = constant(x), s = c === null ? null : text(c), f = own(x); return s !== null ? { op: a.op as FormulaOp, number: s } : f !== null && f !== column ? { op: a.op as FormulaOp, at: f } : null }
    const [one, other] = [step(right), step(left)]
    const from = one ? line(left) : null
    if (from) return { ...from, steps: [...from.steps, one!] }
    // 加與乘可以換位置：2×(甲＋乙) 是 甲＋乙×2。
    if ((a.op === '+' || a.op === '*') && other) { const rest = line(right); return rest && { ...rest, steps: [...rest.steps, other] } }
    return null
  }
  const span = (a: Ast): number[] | null => {
    if (a.t !== 'ref' || !a.r1 || !a.r2 || !('off' in a.r1) || !('off' in a.r2) || a.r1.off || a.r2.off) return null
    const list: number[] = []
    for (let c = a.c1; c <= a.c2; c++) { const f = own({ ...a, c1: c, c2: c }); if (f === null) return null; list.push(f) }
    return list
  }
  const found = line(ast)
  if (!found || !found.steps.length || found.steps.length > 40) return null
  const daily = found.steps.some((s) => s.untilToday !== undefined)
  const formula: Formula = { first: n.header[found.first]!, steps: found.steps.map(({ at, ...s }) => ({ ...s, ...(at !== undefined && { field: n.header[at]! }) })) }
  for (const needAll of [false, true]) if (daily ? checkDaily(n, column, found.first, found.steps[0]!.unit) : checkRows(n, column, found, needAll)) return { column, formula: needAll ? { ...formula, needAll } : formula, daily }
  return null
}
const dayOf = (v: string) => { const d = normalizeCell(v, 'date'); return d && /^\d{4}-\d\d-\d\d/.test(d) ? Date.parse(`${d.slice(0, 10)}T00:00Z`) / 86_400_000 : null }
/** 過了幾個月或幾年的那一天。 */
const later = (day: number, n: number, unit: 'month' | 'year') => { const d = new Date(day * 86_400_000); return Date.UTC(d.getUTCFullYear() + (unit === 'year' ? n : 0), d.getUTCMonth() + (unit === 'month' ? n : 0), d.getUTCDate()) / 86_400_000 }
/** 從 a 到 b 滿幾個月或幾年。 */
function whole(a: number, b: number, unit: 'month' | 'year') {
  const [x, y] = [new Date(a * 86_400_000), new Date(b * 86_400_000)]
  const months = (y.getUTCFullYear() - x.getUTCFullYear()) * 12 + y.getUTCMonth() - x.getUTCMonth() - (y.getUTCDate() < x.getUTCDate() ? 1 : 0)
  return unit === 'month' ? months : Math.floor(months / 12)
}
/** 「到今天幾天、滿幾年」：檔案存下來的那一天，每一筆都要說得通。 */
function checkDaily(n: Node, column: number, first: number, unit?: 'month' | 'year') {
  let from = -Infinity, to = Infinity, any = false
  for (const r of n.rows) {
    const d = dayOf(r[first]!), v = number(r[column]!)
    if (d === null || v === null) continue
    any = true
    from = Math.max(from, unit ? later(d, v, unit) : d + v)
    to = Math.min(to, unit ? later(d, v + 1, unit) - 1 : d + v)
  }
  return any && from <= to
}
/** 和伺服器的 formulaSql 用同樣的規則：加減時空白當成 0，乘除時空白就沒有結果。 */
function checkRows(n: Node, column: number, { first, steps }: { first: number; steps: { op: FormulaOp; at?: number; number?: string; unit?: 'month' | 'year' }[] }, needAll: boolean) {
  const used = [first, ...steps.flatMap((s) => s.at ?? [])], dated = n.columns[first]!.kind === 'date'
  const read = (r: string[], i: number) => (n.columns[i]!.kind === 'date' ? dayOf(r[i]!) : number(r[i]!))
  let checked = 0
  for (const r of n.rows) {
    const values = used.map((i) => read(r, i))
    if (r.some((v, i) => used.includes(i) && v.trim() && read(r, i) === null && !blank(v))) return false
    let v = read(r, first)
    for (const { op, at, number: fixed, unit } of steps) {
      const x = at === undefined ? Number(fixed) : read(r, at)
      if (op === 'to') v = v === null || x === null ? null : unit ? whole(v, x, unit) : x - v
      else if (op === '+' || op === '-') v = dated && v === null ? null : (v ?? 0) + (op === '+' ? 1 : -1) * (x ?? 0)
      else v = v === null || x === null || op === '/' && !x ? null : op === '*' ? v * x : v / x
    }
    if (values.every((x) => x === null) || needAll && values.includes(null)) v = null
    const cell = r[column]!, now = blank(cell) ? null : dated && steps[0]!.op !== 'to' ? dayOf(cell) : number(cell)
    if (now === null && !blank(cell)) return false
    // 空白的那幾筆 Excel 會寫 0，這裡留空白。
    if (now === null || v === null) { if ((now ?? 0) !== 0 || (v ?? 0) !== 0) return false; continue }
    if (Math.abs(now - v) > 1e-5 * Math.max(1, Math.abs(v))) return false
    checked++
  }
  return checked > 0
}

/** 同一份存了兩次的，與每月、每個部門各一份的。 */
function likeness(nodes: Node[], edges: Map<string, { from: number }>, givens: Given[]): Pick<Lineage, 'twins' | 'stacks'> {
  const twins: Twin[] = [], stacks: Stack[] = []
  const lists = nodes.filter((n) => n.role === 'source' && n.rows.length > 0 && n.header.length > 1)
  const nameOf = (n: Node) => { const g = givens[n.given]!; return !g.alone && !/^(sheet|工作表)\s*\d*$/i.test(g.sheet.trim()) ? g.sheet.trim() : g.file.replace(/\.[^.]+$/, '') }
  const together = new Set<Node>()
  for (const group of groupBy(lists, (n) => JSON.stringify(n.header.map(fold).toSorted())).values()) {
    if (group.length < 2) continue
    const names = group.map(nameOf), periods = names.map((n) => periodOf(n))
    const units = new Set(periods.map((p) => p?.unit)), dated = periods.every((p) => p?.dated && (p.unit === 'month' || p.unit === 'day'))
    const each = units.size === 1 && periods[0] && new Set(periods.map((p) => p!.at)).size === group.length
    const apart = () => group.every((a, i) => group.slice(i + 1).every((b) => { const c = compareLists(a, b); return c.both.length <= Math.min(a.rows.length, b.rows.length) * 0.1 }))
    if (!each && (new Set(names).size < names.length || !apart())) continue
    const by = each ? UNIT_NAME[periods[0]!.unit] : '來自'
    stacks.push({ nodes: group.map((n) => n.id), by: fieldNames([...group[0]!.header, by]).at(-1)!, values: each ? periods.map((p) => p!.at) : names, dated })
    for (const n of group) together.add(n)
  }
  const used = (n: Node) => [...edges.values()].filter((e) => e.from === n.id).length
  for (const [i, a] of lists.entries()) for (const b of lists.slice(i + 1)) {
    // 一張用公式查另一張的，是兩種東西，例如領料單和零件清單。
    if (together.has(a) && together.has(b) || edges.has(`${a.id}>${b.id}`) || edges.has(`${b.id}>${a.id}`)) continue
    const names = new Set(b.header.map(fold))
    if (a.header.filter((h) => names.has(fold(h))).length < 2) continue
    const compared = compareLists(a, b), matched = compared.map.filter((m) => m !== null).length
    // 小的那一份每一欄、每一筆都在大的裡面，例如為了查名稱另外放的一張。大的還有很多別的內容時，是兩種東西。
    const [small, large] = a.header.length <= b.header.length && a.rows.length <= b.rows.length ? [a, b] : [b, a]
    if (compared.key !== null && matched === small.header.length && matched >= large.header.length * 0.4 && small.rows.length > 1 && small.rows.length <= large.rows.length && compared.both.length === small.rows.length && compared.both.every((x) => !x.differs.length)) {
      twins.push({ a: a.id, b: b.id, compared, exact: true, keep: large.header.length > small.header.length || large.rows.length > small.rows.length ? large.id : used(a) >= used(b) ? a.id : b.id })
      continue
    }
    if (matched <= Math.max(a.header.length, b.header.length) * 0.6 || compared.key === null && (matched < a.header.length || matched < b.header.length)) continue
    if (compared.both.length < Math.max(2, Math.min(a.rows.length, b.rows.length) * 0.5) || compared.agree < 0.6) continue
    const exact = compared.both.every((x) => !x.differs.length)
    const keep = used(a) !== used(b) ? (used(a) > used(b) ? a : b) : b.rows.length > a.rows.length ? b : a
    twins.push({ a: a.id, b: b.id, compared, exact, keep: keep.id })
  }
  return { twins, stacks }
}
