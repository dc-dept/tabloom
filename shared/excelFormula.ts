// 看懂 Excel 公式用到哪些格子。只讀公式怎麼寫，不重新計算；看不懂的公式仍然列得出它提到哪些地方。

/** 一列：同一列往上或往下幾列（off），或固定的第幾列（at）。整欄時沒有。 */
export type RowAt = { off: number } | { at: number }
/** 哪一張工作表的哪一塊。book 是別的檔案：[1] 這種編號或檔名；欄從 0 開始。 */
export interface Area { t: 'ref'; book?: string; sheet?: string; /** 「一月:十二月」這種跨好幾張的。 */ last?: string; c1: number; c2: number; r1?: RowAt; r2?: RowAt }
export type Ast =
  | { t: 'num'; v: number } | { t: 'text'; v: string } | { t: 'bool'; v: boolean } | { t: 'none' } | { t: 'error' }
  | Area
  /** Excel 的「表格」：訂單[數量]；row 是同一列的那一格。 */
  | { t: 'table'; name: string; columns: string[]; row: boolean }
  | { t: 'name'; name: string; book?: string; sheet?: string }
  | { t: 'call'; fn: string; args: Ast[] }
  | { t: 'op'; op: string; a: Ast; b: Ast }
  | { t: 'minus' | 'percent'; a: Ast }
  /** 看不懂怎麼算，只知道提到了哪些地方。 */
  | { t: 'unknown'; inside: Ast[] }

export const columnAt = (letters: string) => { let n = 0; for (const ch of letters.toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1 }
export const lettersOf = (column: number) => { let s = ''; for (let n = column + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s }

// 文字、加了引號的工作表名稱與中括號裡面的字不是格子。
const CELL = /("(?:[^"]|"")*"|'(?:[^']|'')*'|\[[^\][]*\])|(?<![\p{L}\p{N}_.$\\])(\$?)([A-Z]{1,3})(\$?)(\d{1,7})(?![\p{L}\p{N}_(.!\\])/gu
/**
 * 把同一欄往下拉的公式變成同一種寫法：第 5 列的 B5*C5 與第 6 列的 B6*C6 都是 B[0]*C[0]。
 * across 是往右幾欄，共用公式才需要。
 */
export function shapeOf(formula: string, row: number, across = 0): string {
  return formula.replace(CELL, (all, skip: string | undefined, fixed: string, letters: string, still: string, at: string) => {
    if (skip !== undefined) return all
    const column = columnAt(letters)
    if (column > 16383) return all
    return `${fixed}${fixed || !across ? letters : lettersOf(Math.max(0, column + across))}${still ? `$${at}` : `[${Number(at) - row}]`}`
  })
}

type Token = { k: 'num' | 'text' | 'id' | 'op' | 'sheet' | 'cell' | 'cols' | 'rows' | 'struct' | 'error'; s: string }
const TOKENS: [Token['k'], RegExp][] = [
  ['text', /"(?:[^"]|"")*"/y],
  ['error', /#(?:N\/A|DIV\/0!|REF!|VALUE!|NAME\?|NUM!|NULL!|SPILL!|CALC!)/y],
  ['sheet', /(?:'(?:[^']|'')+'|(?:\[[^\]]+\])?[\p{L}\p{N}_.]+(?::[\p{L}\p{N}_.]+)?|\[[^\]]+\])!/yu],
  ['cell', /\$?[A-Z]{1,3}(?:\$\d+|\[-?\d+\])(?![\p{L}\p{N}_(.])/yu],
  ['cols', /\$?[A-Z]{1,3}:\$?[A-Z]{1,3}(?![\p{L}\p{N}_(.[$])/yu],
  ['rows', /\$?\d+:\$?\d+/y],
  ['num', /(?:\d+\.?\d*|\.\d+)(?:E[+-]?\d+)?/iy],
  ['id', /[\p{L}_\\][\p{L}\p{N}_.\\?]*/yu],
  ['op', /<>|<=|>=|[-+*/^&=<>%(),;{}:@#]/y],
]
/** 訂單[[#This Row],[數量]] 的中括號可以有好幾層。 */
function bracket(s: string, at: number) {
  let depth = 0
  for (let i = at; i < s.length; i++) {
    if (s[i] === "'") i++
    else if (s[i] === '[') depth++
    else if (s[i] === ']' && !--depth) return i + 1
  }
  return -1
}
function tokens(s: string): Token[] | null {
  const list: Token[] = []
  for (let at = 0; at < s.length;) {
    if (/\s/.test(s[at]!)) { at++; continue }
    if (s[at] === '[') {
      const end = bracket(s, at)
      if (end < 0) return null
      // [1]Sheet1!A1 的工作表名稱在後面。
      const outer = TOKENS[2]![1]
      outer.lastIndex = at
      const sheet = outer.exec(s)
      if (sheet) { list.push({ k: 'sheet', s: sheet[0] }); at = outer.lastIndex } else { list.push({ k: 'struct', s: s.slice(at + 1, end - 1) }); at = end }
      continue
    }
    const found = TOKENS.some(([k, pattern]) => {
      pattern.lastIndex = at
      const m = pattern.exec(s)
      if (!m) return false
      list.push({ k, s: m[0] }); at = pattern.lastIndex
      return true
    })
    if (!found) return null
  }
  return list
}

/** 「[1]訂單」「C:\資料\[庫存.xlsx]工作表1」「一月:十二月」。 */
function place(token: string): Pick<Area, 'book' | 'sheet' | 'last'> {
  const plain = token.slice(0, -1).replace(/^'|'$/g, '').replaceAll("''", "'")
  const [, book, rest] = /^.*?\[([^\]]+)\](.*)$/.exec(plain) ?? [undefined, undefined, plain]
  const [sheet, last] = rest!.split(':')
  return { ...(book && { book }), ...(sheet && { sheet }), ...(last && { last }) }
}
const spot = (s: string): { c: number; r: RowAt } => {
  const [, letters, at, off] = /^\$?([A-Z]+)(?:\$(\d+)|\[(-?\d+)\])$/.exec(s)!
  return { c: columnAt(letters!), r: at ? { at: Number(at) } : { off: Number(off) } }
}
const PRIORITY: Record<string, number> = { '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1, '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '^': 5, ':': 8 }

class Parser {
  list: Token[]; at = 0
  constructor(list: Token[]) { this.list = list }
  peek(s?: string) { const t = this.list[this.at]; return t && (s === undefined || t.k === 'op' && t.s === s) ? t : undefined }
  eat(s: string) { if (!this.peek(s)) throw new Error(s); this.at++ }
  expression(least = 0): Ast {
    let a = this.unary()
    for (;;) {
      const t = this.peek(), rank = t?.k === 'op' ? PRIORITY[t.s] : undefined
      if (t?.k === 'op' && t.s === '%') { this.at++; a = { t: 'percent', a }; continue }
      if (rank === undefined || rank <= least) return a
      this.at++
      const b = this.expression(rank)
      // A1:B2 是一塊；其他用冒號的（例如 A1:INDEX(…)）只知道提到了兩邊。
      a = t!.s !== ':' ? { t: 'op', op: t!.s, a, b }
        : a.t === 'ref' && b.t === 'ref' && a.r1 && b.r1 && !b.sheet ? { ...a, c1: Math.min(a.c1, b.c1), c2: Math.max(a.c2, b.c2), r2: b.r2 } : { t: 'unknown', inside: [a, b] }
    }
  }
  unary(): Ast {
    if (this.peek('-')) { this.at++; return { t: 'minus', a: this.expression(4.5) } }
    if (this.peek('+') || this.peek('@')) { this.at++; return this.unary() }
    return this.single()
  }
  single(): Ast {
    const t = this.list[this.at++]
    if (!t) throw new Error('end')
    if (t.k === 'num') return { t: 'num', v: Number(t.s) }
    if (t.k === 'text') return { t: 'text', v: t.s.slice(1, -1).replaceAll('""', '"') }
    if (t.k === 'error') return { t: 'error' }
    if (t.k === 'sheet') {
      const where = place(t.s), next = this.single()
      if (next.t === 'ref' || next.t === 'name') return { ...next, ...where }
      if (next.t === 'error' || next.t === 'table') return next
      throw new Error('sheet')
    }
    if (t.k === 'cell') { const { c, r } = spot(t.s); return { t: 'ref', c1: c, c2: c, r1: r, r2: r } }
    if (t.k === 'cols') { const [a, b] = t.s.replaceAll('$', '').split(':').map(columnAt) as [number, number]; return { t: 'ref', c1: Math.min(a, b), c2: Math.max(a, b) } }
    if (t.k === 'rows') { const [a, b] = t.s.replaceAll('$', '').split(':').map(Number) as [number, number]; return { t: 'ref', c1: 0, c2: 16383, r1: { at: a }, r2: { at: b } } }
    if (t.k === 'id') {
      if (this.peek('(')) {
        this.at++
        const args: Ast[] = []
        while (!this.peek(')')) {
          if (this.peek(',') || this.peek(';')) { args.push({ t: 'none' }); this.at++; if (this.peek(')')) args.push({ t: 'none' }); continue }
          args.push(this.expression())
          if (this.peek(',') || this.peek(';')) { this.at++; if (this.peek(')')) args.push({ t: 'none' }) } else if (!this.peek(')')) throw new Error(')')
        }
        this.at++
        const fn = t.s.toUpperCase().replace(/^(_XLFN\.|_XLWS\.|_XLUDF\.)+/, '')
        // 新版 Excel 替「@」與「#」加上的包裝。
        return (fn === 'SINGLE' || fn === 'ANCHORARRAY') && args.length === 1 ? args[0]! : { t: 'call', fn, args }
      }
      const next = this.list[this.at]
      if (next?.k === 'struct') {
        this.at++
        const parts = next.s.startsWith('[') ? [...next.s.matchAll(/\[((?:'.|[^\]'])*)\]/g)].map((m) => m[1]!) : [next.s]
        const row = parts.includes('#This Row') || next.s.startsWith('@')
        return { t: 'table', name: t.s, row, columns: parts.map((p) => p.replace(/^@/, '').replace(/'(.)/g, '$1')).filter((p) => p && !p.startsWith('#')) }
      }
      if (/^(true|false)$/i.test(t.s)) return { t: 'bool', v: /^true$/i.test(t.s) }
      return { t: 'name', name: t.s }
    }
    if (t.k === 'op' && t.s === '(') {
      const a = this.expression()
      if (this.peek(',')) { const inside = [a]; while (this.peek(',')) { this.at++; inside.push(this.expression()) } this.eat(')'); return { t: 'unknown', inside } }
      this.eat(')')
      return a
    }
    if (t.k === 'op' && t.s === '{') { while (!this.peek('}')) { if (this.at >= this.list.length) throw new Error('}'); this.at++ } this.at++; return { t: 'unknown', inside: [] } }
    throw new Error(t.s)
  }
}

/** 讀 shapeOf 整理過的公式。 */
export function parseShape(shape: string): Ast {
  const list = tokens(shape.replace(/^=/, ''))
  if (!list) return { t: 'unknown', inside: loose(shape) }
  try {
    const parser = new Parser(list), ast = parser.expression()
    if (parser.at < list.length) throw new Error('rest')
    return ast
  } catch {
    return { t: 'unknown', inside: loose(shape) }
  }
}
/** 看不懂整個公式時，至少找出它提到的格子。 */
function loose(shape: string): Ast[] {
  const found = shape.replace(/"(?:[^"]|"")*"/g, '').matchAll(/((?:'(?:[^']|'')+'|(?:\[[^\]]+\])?[\p{L}\p{N}_.]+)!)?(\$?[A-Z]{1,3}(?:\$\d+|\[-?\d+\]))(?::(\$?[A-Z]{1,3}(?:\$\d+|\[-?\d+\])))?/gu)
  return [...found].map(([, sheet, from, to]) => { const a = spot(from!), b = to ? spot(to) : a; return { t: 'ref', c1: Math.min(a.c, b.c), c2: Math.max(a.c, b.c), r1: a.r, r2: b.r, ...(sheet && place(sheet)) } })
}

/** 由外往裡走過每一段；within 是包住它的函式，由外到內。 */
export function visit(ast: Ast, see: (a: Ast, within: string[]) => void, within: string[] = []) {
  see(ast, within)
  if (ast.t === 'call') for (const a of ast.args) visit(a, see, [...within, ast.fn])
  else if (ast.t === 'op') { visit(ast.a, see, within); visit(ast.b, see, within) }
  else if (ast.t === 'minus' || ast.t === 'percent') visit(ast.a, see, within)
  else if (ast.t === 'unknown') for (const a of ast.inside) visit(a, see, within)
}
