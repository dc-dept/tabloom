import type { Field, Table } from '../types.ts'

// 一層連一層的資料：一張表寫「哪個上層，用了哪一個，用多少」，兩欄都連到同一張表。
// 例如成品與零件（BOM）、方案與項目；下面用料件當例子，所以叫 Bom，做法不限料件。
// 從欄位名稱認出來，不另外存設定；名稱不像時，在欄位的說明寫「也叫：上層」也認得。

export interface Bom {
  /** 寫用量的那張表，一筆是一個上層用了一種料。 */
  table: Table
  /** 料件表，成品、半成品和零件都在裡面。 */
  parts: Table
  parent: Field
  child: Field
  qty: Field
  /** 單位寫在用量那一筆，或寫在料件上。 */
  unit?: { on: 'line' | 'part'; field: Field }
  /** 看起來會影響用量，但沒有算進去的欄位。 */
  ignored: string[]
}

const UP = /上一?層|主項|套組|組合|方案|上階|母件|母階|父件|父階|父項|主件|總成|(?<!半)成品|parent|assembly/i
const DOWN = /下一?層|內含|包含|項目|下階|子件|子階|子項|元件|零件|用料|用到的料|材料|原料|物料|料件|料號|半成品|組件|component|child/i
const SPARE = /替代|取代|備用|備選|alternat|substitut/i
const QTY = /用量|數量|幾個|個數|qty|quantity/i
const LOSS = /損耗|耗損|報廢率|良率|scrap/i
const UNIT = /^(計量|用量|庫存|基本)?單位$/

/** 欄位的名稱，加上說明裡寫的別的說法。 */
const calledOf = (f: Field) => `${f.name} ${/也叫\s*[:：]([^。\n]*)/.exec(f.note ?? '')?.[1] ?? ''}`

/** 這張表是不是在寫料件結構。認不出哪一邊是上層就不猜，免得整個反過來。 */
export function bomIn(table: Table, tables: Table[]): Bom | null {
  if (!table.primaryKey || table.archived) return null
  const links = table.fields.filter((f) => f.kind === 'link' && f.linkTable && !f.lookup && !SPARE.test(calledOf(f)))
  for (const name of new Set(links.map((f) => f.linkTable!))) {
    const parts = tables.find((t) => t.name === name && t.primaryKey && t.name !== table.name)
    const own = links.filter((f) => f.linkTable === name), up = own.filter((f) => UP.test(calledOf(f))), down = own.filter((f) => !up.includes(f) && DOWN.test(calledOf(f)))
    if (!parts || own.length < 2 || up.length > 1 || down.length > 1) continue
    // 剛好兩欄時，認得出其中一邊，另一欄就是另外一邊。
    const parent = up[0] ?? (own.length === 2 && down[0] ? own.find((f) => f !== down[0]) : undefined)
    const child = down[0] ?? (own.length === 2 && up[0] ? own.find((f) => f !== up[0]) : undefined)
    const numbers = table.fields.filter((f) => f.kind === 'number' && !f.primaryKey && QTY.test(calledOf(f)))
    const qty = numbers.find((f) => /用量/.test(calledOf(f))) ?? numbers[0]
    if (!parent || !child || !qty) continue
    const unitOf = (t: Table) => t.fields.find((f) => (f.kind === 'text' || f.kind === 'select') && !f.lookup && UNIT.test(f.name))
    const line = unitOf(table), part = unitOf(parts)
    return { table, parts, parent, child, qty, ...(line ? { unit: { on: 'line', field: line } } : part && { unit: { on: 'part', field: part } }), ignored: table.fields.filter((f) => f.kind === 'number' && LOSS.test(f.name)).map((f) => f.name) }
  }
  return null
}

/** 這張料件表的結構寫在哪幾張表；設計和生產各有一份時會有好幾張。 */
export const bomsOf = (tables: Table[], parts: string): Bom[] => tables.flatMap((t) => { const b = bomIn(t, tables); return b?.parts.name === parts ? [b] : [] })

// ---- 算用量：不經過浮點數，0.1 用 3 次就是 0.3 ----

interface Exact { n: bigint; places: number }
const exact = (text: string): Exact | null => {
  const [, sign, int, rest = ''] = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text.trim()) ?? []
  return int === undefined ? null : { n: BigInt(`${sign}${int}${rest}`), places: rest.length }
}
const write = ({ n, places }: Exact) => {
  const digits = (n < 0n ? -n : n).toString().padStart(places + 1, '0'), cut = digits.length - places
  const rest = digits.slice(cut).replace(/0+$/, '')
  return `${n < 0n ? '-' : ''}${digits.slice(0, cut)}${rest && `.${rest}`}`
}
const multiply = (a: Exact, b: Exact): Exact => ({ n: a.n * b.n, places: a.places + b.places })
const plus = (a: Exact, b: Exact): Exact => {
  const places = Math.max(a.places, b.places), to = (x: Exact) => x.n * 10n ** BigInt(places - x.places)
  return { n: to(a) + to(b), places }
}
/** 兩個數字相乘；有一邊不是數字時是 null。 */
export const times = (a: string | null, b: string): string | null => { const x = a === null ? null : exact(a), y = exact(b); return x && y && write(multiply(x, y)) }

/** 寫給人看的數字：每三位一個逗號，小數照原樣。 */
export const grouped = (text: string) => text.replace(/^-?\d+/, (n) => n.replace(/\B(?=(\d{3})+$)/g, ','))

/** 用量的一筆。from 是離起點比較近的那一邊：往下展開時是上層，反查時是被用的料。 */
export interface BomLine { row: string; from: string; to: string; qty: string | null; unit: string | null }
export interface BomSum {
  /** 起點一個，總共要幾個；反查時是這個成品一個，總共用了幾個起點的料。算不出來是 null。 */
  total: string | null
  /** 最遠在第幾層。 */
  level: number
  /** 出現在幾個地方。 */
  places: number
  /** 下面（反查時是上面）沒有了。 */
  end: boolean
  /** 有用量沒填，或單位不同不能相加，所以合計不完整。 */
  short?: true
}

/** 每一個料只算一次，所以同一個半成品用在很多地方時也不會變慢。繞一圈時回傳是哪幾筆，不給數字。 */
export function sumBom(root: string, lines: BomLine[]): { sums: Map<string, BomSum>; loop: BomLine[] | null } {
  const next = new Map<string, BomLine[]>(), waits = new Map<string, number>([[root, 0]])
  for (const l of lines) { const list = next.get(l.from); if (list) list.push(l); else next.set(l.from, [l]); waits.set(l.to, (waits.get(l.to) ?? 0) + 1) }
  const all = new Map<string, { sum: Exact | null; level: number; places: number; short: boolean; units: Set<string> }>()
  const of = (id: string) => { let s = all.get(id); if (!s) all.set(id, s = { sum: null, level: 0, places: 0, short: false, units: new Set() }); return s }
  of(root).sum = { n: 1n, places: 0 }
  const ready = waits.get(root) ? [] : [root]
  let done = 0
  while (ready.length) {
    const id = ready.pop()!, me = of(id)
    done++
    // 有的寫公斤、有的寫公尺，加起來沒有意義。
    if (me.units.size > 1) { me.sum = null; me.short = true }
    for (const l of next.get(id) ?? []) {
      const it = of(l.to), qty = l.qty === null ? null : exact(l.qty)
      it.places++
      it.level = Math.max(it.level, me.level + 1)
      if (l.unit) it.units.add(l.unit)
      if (me.sum && qty) { const add = multiply(me.sum, qty); it.sum = it.sum ? plus(it.sum, add) : add }
      if (!qty || me.short) it.short = true
      waits.set(l.to, waits.get(l.to)! - 1)
      if (!waits.get(l.to)) ready.push(l.to)
    }
  }
  if (done < waits.size) return { sums: new Map(), loop: circleIn(lines, () => true) }
  return { sums: new Map([...all].map(([id, s]) => [id, { total: s.sum && write(s.sum), level: s.level, places: s.places, end: !next.has(id), ...(s.short && { short: true as const }) }])), loop: null }
}

/** 從 a 那一端沒有人接的開始，一層一層拿掉。 */
function peel(lines: BomLine[], a: 'from' | 'to', b: 'from' | 'to'): BomLine[] {
  const next = new Map<string, BomLine[]>(), waits = new Map<string, number>()
  for (const l of lines) { const list = next.get(l[a]); if (list) list.push(l); else next.set(l[a], [l]); waits.set(l[b], (waits.get(l[b]) ?? 0) + 1) }
  const ready = [...next.keys()].filter((id) => !waits.get(id)), gone = new Set(ready)
  while (ready.length) for (const l of next.get(ready.pop()!) ?? []) {
    waits.set(l[b], waits.get(l[b])! - 1)
    if (!waits.get(l[b])) { ready.push(l[b]); gone.add(l[b]) }
  }
  return lines.filter((l) => !gone.has(l[a]))
}

/** 找一圈，而且要經過 mine 說的那幾筆；照順序回傳那一圈的每一筆。 */
export function circleIn(lines: BomLine[], mine: (l: BomLine) => boolean): BomLine[] | null {
  // 先拿掉沒有人用到的，再拿掉不再往下用的，剩下的才可能在圈裡。
  const left = peel(peel(lines, 'from', 'to'), 'to', 'from')
  const next = new Map<string, BomLine[]>()
  for (const l of left) next.set(l.from, [...next.get(l.from) ?? [], l])
  for (const start of left) {
    if (!mine(start)) continue
    // 從這一筆用到的料往下找，最短的那條路走回它的上層，就是一圈。
    const came = new Map<string, BomLine | null>([[start.to, null]]), queue = [start.to]
    for (let i = 0; i < queue.length && !came.has(start.from); i++) for (const l of next.get(queue[i]!) ?? []) if (!came.has(l.to)) { came.set(l.to, l); queue.push(l.to) }
    if (!came.has(start.from)) continue
    const path: BomLine[] = []
    for (let l = came.get(start.from)!; l; l = came.get(l.from)!) path.unshift(l)
    return [start, ...path]
  }
  return null
}

export interface BomPart extends BomSum { id: string; label: string; code?: string; unit?: string }
/** 一筆的結構。lines 照表格的順序，畫面自己一層一層展開。 */
export interface BomTree {
  table: string
  /** 寫用量的那張表。 */
  by: string
  up: boolean
  root: { id: string; label: string; code?: string; unit?: string }
  /** 不含自己；繞一圈時沒有數字。 */
  parts: BomPart[]
  lines: BomLine[]
  /** 從哪一筆開始繞，照順序。 */
  loop: { row: string; label: string }[] | null
  /** 有幾筆沒填用量。 */
  blank: number
  ignored: string[]
  /** 只看得到一部分，可能還有沒列出來的。 */
  partial: boolean
}
export interface BomList { total: number; rows: { id: string; label: string; code?: string }[] }
