import { isBorrowed, type DiagramPlaces, type Field, type Table } from '../../shared/types.ts'

// 表格關係圖的排列：被挑的（清單）放左邊，挑別人的放右邊，線上的「一筆客戶，很多筆專案」從左讀到右。
// 一層接一層很深時往右會太長、字太小，改成由上往下排。

export const BOX = { width: 160, head: 44, row: 26, gapX: 150, gapY: 36, pad: 16 }
/** 由上往下排時的間隔；上下要放得下說明。 */
const DOWN = { gapX: 70, gapY: 96 }
/** 線上的說明有兩行。 */
export const LABEL = { width: 130, height: 42 }
/** 一張表最多列出幾欄，免得圖太長；連到別張表的一定會列。 */
const MAX_FIELDS = 7

export interface Edge { from: string; to: string; field: string; many: boolean }
/** 圖上的一條線。同兩張表用好幾欄連在一起時只畫一條。 */
export interface Line { from: string; to: string; many: boolean; fields: string[] }
export interface Box { table: Table; fields: Field[]; more: number; x: number; y: number; height: number }
export interface Diagram { boxes: Box[]; edges: Edge[]; lines: Line[]; alone: Table[]; width: number; height: number; /** 由上往下排。 */ down?: boolean; /** 位置是自己排的。 */ own?: boolean }

const EDGE = 110

/** 換成他自己排的位置。之後才有的表照自動排的放，壓到別人就往下移。 */
export function placed(diagram: Diagram, places: DiagramPlaces): Diagram {
  if (!diagram.boxes.some((b) => places[b.table.name])) return diagram
  const kept = diagram.boxes.flatMap((b) => { const at = places[b.table.name]; return at ? [{ ...b, x: at[0], y: at[1] }] : [] })
  for (const b of diagram.boxes) {
    if (places[b.table.name]) continue
    let y = b.y
    for (let hit: Box | undefined; (hit = kept.find((o) => Math.abs(o.x - b.x) < BOX.width && o.y < y + b.height && y < o.y + o.height));) y = hit.y + hit.height + BOX.gapY
    kept.push({ ...b, y })
  }
  // 順序照原本的，用鍵盤一張一張走才不會跳來跳去。
  const boxes = diagram.boxes.map((b) => kept.find((k) => k.table === b.table)!)
  return { ...diagram, own: true, boxes, width: Math.max(...boxes.map((b) => b.x + BOX.width)) + EDGE + BOX.pad, height: Math.max(...boxes.map((b) => b.y + b.height)) + BOX.pad }
}

export function linksOf(tables: Table[]): Edge[] {
  return tables.flatMap((t) => t.fields.flatMap((f) => (f.linkTable && !f.lookup && tables.some((x) => x.name === f.linkTable)
    ? [{ from: t.name, to: f.linkTable, field: f.name, many: f.kind === 'links' }] : [])))
}

function linesOf(edges: Edge[]): Line[] {
  const lines: Line[] = []
  for (const { field, ...e } of edges) {
    const same = lines.find((l) => l.from === e.from && l.to === e.to && l.many === e.many)
    if (same) same.fields.push(field)
    else lines.push({ ...e, fields: [field] })
  }
  return lines
}

/** 線上的兩行字：左右兩邊各有幾筆。 */
export const labelsOf = (l: Line): [string, string] => (l.from === l.to
  ? ['同一張表', l.many ? '互相挑好幾筆' : '一筆挑另一筆']
  : [`${l.many ? '很多筆' : '一筆'}${l.to}`, `很多筆${l.from}`])

/** 這張表直接連著的表：to 是它挑的，from 是挑它的。連到自己的不算。 */
export function neighborsOf(name: string, edges: Edge[]) {
  const others = edges.filter((e) => e.from !== e.to)
  return { to: [...new Set(others.filter((e) => e.from === name).map((e) => e.to))], from: [...new Set(others.filter((e) => e.to === name).map((e) => e.from))] }
}

/** 帶出來與統計的內容不存在這張表，所以不列。 */
export function fieldsOf(table: Table) {
  const own = table.fields.filter((f) => !(f.primaryKey && f.readonly) && !isBorrowed(f))
  const links = own.filter((f) => f.linkTable)
  const rest = own.filter((f) => !f.linkTable)
  const kept = new Set([...links, ...rest.slice(0, Math.max(1, MAX_FIELDS - links.length))])
  return { fields: own.filter((f) => kept.has(f)), more: own.length - kept.size }
}

export function arrange(tables: Table[], /** 哪幾張要列出欄位。 */ open: ReadonlySet<string> = new Set(), /** 畫面大約有多大。 */ room = { width: 900, height: 480 }): Diagram {
  const edges = linksOf(tables)
  const joined = tables.filter((t) => edges.some((e) => e.from === t.name || e.to === t.name))
  const names = joined.map((t) => t.name)
  const out = new Map(names.map((n) => [n, [...new Set(edges.filter((e) => e.from === n && e.to !== n).map((e) => e.to))]]))

  // 互相連來連去時會繞成一圈，走到已經在路上的就不再往下，免得沒完沒了。
  const order: string[] = []
  const state = new Map<string, 'open' | 'done'>()
  const forward: [string, string][] = []
  const visit = (n: string) => {
    state.set(n, 'open')
    for (const to of out.get(n)!) {
      if (state.get(to) === 'open') continue
      forward.push([n, to])
      if (!state.has(to)) visit(to)
    }
    state.set(n, 'done')
    order.unshift(n)
  }
  for (const n of names) if (!state.has(n)) visit(n)

  const column = new Map(names.map((n) => [n, 0]))
  for (const n of order) for (const [from, to] of forward) if (from === n) column.set(to, Math.max(column.get(to)!, column.get(n)! + 1))
  // 沒有人挑它的表，往它挑的對象靠近，線才不會拉太長。
  for (const n of order.toReversed()) {
    const next = forward.filter(([from]) => from === n).map(([, to]) => column.get(to)!)
    if (next.length) column.set(n, Math.min(...next) - 1)
  }

  const columns: string[][] = []
  for (const n of order) (columns[column.get(n)!] ??= []).push(n)
  const near = new Map(names.map((n) => [n, edges.flatMap((e) => (e.from === n ? [e.to] : e.to === n ? [e.from] : []))]))
  // 來回幾次，把有關係的排在差不多的高度，線比較不會交叉。
  for (let i = 0; i < 6; i++) {
    const at = new Map(columns.flatMap((c) => c.map((n, k) => [n, (k + 0.5) / c.length] as const)))
    const middle = (n: string) => { const l = near.get(n)!; return l.reduce((s, x) => s + at.get(x)!, 0) / l.length }
    const c = columns[i % columns.length]
    c?.sort((a, b) => middle(a) - middle(b))
  }

  const sized = new Map(joined.map((t) => {
    const { fields, more } = open.has(t.name) ? fieldsOf(t) : { fields: [], more: 0 }
    return [t.name, { table: t, fields, more, height: BOX.head + (fields.length ? (fields.length + (more ? 1 : 0)) * BOX.row + 6 : 0) }]
  }))
  const layout = (down: boolean, /** 都不列出欄位時多大。 */ closed = false) => {
    const tall = (n: string) => (closed ? BOX.head : sized.get(n)!.height)
    const gap = down ? DOWN : BOX
    const heightOf = (c: string[]) => (down ? Math.max(...c.map(tall)) : c.reduce((h, n) => h + tall(n) + gap.gapY, -gap.gapY))
    const widthOf = (c: string[]) => (down ? c.length * (BOX.width + gap.gapX) - gap.gapX : BOX.width)
    const layers = columns.toReversed()
    const full = { width: Math.max(0, ...layers.map(widthOf)), height: Math.max(0, ...layers.map(heightOf)) }
    let [x, y] = [BOX.pad, BOX.pad]
    const boxes = layers.flatMap((c) => {
      if (down) x = BOX.pad + (full.width - widthOf(c)) / 2
      else y = BOX.pad + (full.height - heightOf(c)) / 2
      const placed = c.map((n): Box => {
        const box = { ...sized.get(n)!, height: tall(n), x, y }
        if (down) x += BOX.width + gap.gapX
        else y += box.height + gap.gapY
        return box
      })
      if (down) y += heightOf(c) + gap.gapY
      else x += BOX.width + gap.gapX
      return placed
    })
    // 連到自己的線會從右邊繞出去，多留一點位置。
    const right = edges.some((e) => e.from === e.to) ? EDGE : 0
    return { boxes, down, width: Math.max(0, ...boxes.map((b) => b.x + BOX.width)) + right + BOX.pad, height: Math.max(0, ...boxes.map((b) => b.y + b.height)) + BOX.pad }
  }
  const fits = (l: { width: number; height: number }) => Math.min(1, room.width / l.width, room.height / l.height)
  // 列出欄位時不換方向，免得整張圖跳到別的地方。
  return { ...layout(fits(layout(true, true)) > fits(layout(false, true)) * 1.1), edges, lines: linesOf(edges), alone: tables.filter((t) => !joined.includes(t)) }
}

export interface Route { x1: number; y1: number; /** 從哪一側出發：1 是右邊或下面，-1 是左邊或上面。 */ d1: number; x2: number; y2: number; d2: number; path: string; /** 說明放在哪裡（中心點）。 */ x: number; y: number }

/** 線接在靠近對方的那一側；同一側有好幾條時錯開。說明放在線的中間，擠在一起時沿著線挪開。 */
export function routeAll({ boxes, lines, down, own }: Pick<Diagram, 'boxes' | 'lines' | 'down' | 'own'>): Route[] {
  const ends = lines.map((l) => {
    const a = boxes.find((b) => b.table.name === l.from)!, b = boxes.find((x) => x.table.name === l.to)!
    const [across, below] = [Math.abs(a.x - b.x) - BOX.width, Math.max(b.y - a.y - a.height, a.y - b.y - b.height)]
    // 沒有空隙的（連到自己，或疊在一起）從右邊繞一圈。
    const loop = across <= 0 && below <= 0
    const vertical = !loop && below > 0 && (own ? below > across : down || across <= 0)
    const [d1, d2] = loop ? [1, 1] : vertical ? (b.y < a.y ? [-1, 1] : [1, -1]) : b.x < a.x ? [-1, 1] : [1, -1]
    return { a, b, loop, vertical, d1: d1!, d2: d2! }
  })
  const sides = ends.flatMap((e, line) => [{ line, end: 1, box: e.a, side: e.d1, vertical: e.vertical, other: e.b }, { line, end: 2, box: e.b, side: e.d2, vertical: e.vertical, other: e.a }])
  const spot = (line: number, end: number) => {
    const me = sides.find((s) => s.line === line && s.end === end)!
    const beside = sides.filter((s) => s.box === me.box && s.side === me.side && s.vertical === me.vertical)
      .sort((p, q) => (me.vertical ? p.other.x - q.other.x : p.other.y - q.other.y) || p.line - q.line || p.end - q.end)
    const part = (beside.indexOf(me) + 1) / (beside.length + 1)
    return me.vertical ? { x: me.box.x + part * BOX.width, y: me.box.y + (me.side > 0 ? me.box.height : 0) } : { x: me.box.x + (me.side > 0 ? BOX.width : 0), y: me.box.y + part * BOX.head }
  }
  const placedAt: { x: number; y: number }[] = []
  return ends.map(({ loop, vertical, d1, d2 }, i) => {
    const { x: x1, y: y1 } = spot(i, 1), { x: x2, y: y2 } = spot(i, 2)
    const bend = loop ? 90 : Math.max(30, Math.abs(vertical ? y2 - y1 : x2 - x1) / 2)
    const [c1, c2] = vertical ? [{ x: x1, y: y1 + d1 * bend }, { x: x2, y: y2 + d2 * bend }] : [{ x: x1 + d1 * bend, y: y1 }, { x: x2 + d2 * bend, y: y2 }]
    const at = (t: number) => { const u = 1 - t, mix = (p: number, q: number, r: number, s: number) => u ** 3 * p + 3 * u * u * t * q + 3 * u * t * t * r + t ** 3 * s; return { x: mix(x1, c1.x, c2.x, x2), y: mix(y1, c1.y, c2.y, y2) } }
    const covers = (p: { x: number; y: number }) =>
      placedAt.reduce((n, q) => n + Math.max(0, LABEL.width - Math.abs(p.x - q.x)) * Math.max(0, LABEL.height + 4 - Math.abs(p.y - q.y)), 0)
      + boxes.reduce((n, o) => n + Math.max(0, Math.min(p.x + LABEL.width / 2, o.x + BOX.width) - Math.max(p.x - LABEL.width / 2, o.x)) * Math.max(0, Math.min(p.y + LABEL.height / 2, o.y + o.height) - Math.max(p.y - LABEL.height / 2, o.y)), 0)
    // 盡量放在線上靠中間；真的沒地方才稍微離開線。
    let best = at(0.5), least = Infinity
    for (const off of [0, -24, 24, -48, 48]) for (const t of [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74, 0.18, 0.82]) {
      if (!least) break
      const p = at(t), q = { x: p.x, y: Math.max(LABEL.height / 2, p.y + off) }, n = covers(q)
      if (n < least) [best, least] = [q, n]
    }
    placedAt.push(best)
    return { x1, y1, d1, x2, y2, d2, path: `M${x1} ${y1} C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${x2} ${y2}`, ...best }
  })
}
