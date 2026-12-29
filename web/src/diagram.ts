import { isBorrowed, type DiagramPlaces, type Field, type Table } from '../../shared/types.ts'

// 表格關係圖的排列：挑別人的放左邊，被挑的放右邊，線就大多往同一個方向走。

export const BOX = { width: 210, head: 36, row: 26, gapX: 110, gapY: 28, pad: 16 }
/** 一張表最多列出幾欄，免得圖太長；連到別張表的一定會列。 */
const MAX_FIELDS = 7

export interface Edge { from: string; to: string; field: string; many: boolean }
export interface Box { table: Table; fields: Field[]; more: number; x: number; y: number; height: number }
export interface Diagram { boxes: Box[]; edges: Edge[]; alone: Table[]; width: number; height: number }

const EDGE = 60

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
  return { ...diagram, boxes, width: Math.max(...boxes.map((b) => b.x + BOX.width)) + EDGE + BOX.pad, height: Math.max(...boxes.map((b) => b.y + b.height)) + BOX.pad }
}

export function linksOf(tables: Table[]): Edge[] {
  return tables.flatMap((t) => t.fields.flatMap((f) => (f.linkTable && !f.lookup && tables.some((x) => x.name === f.linkTable)
    ? [{ from: t.name, to: f.linkTable, field: f.name, many: f.kind === 'links' }] : [])))
}

/** 帶出來與統計的內容不存在這張表，所以不列。 */
export function fieldsOf(table: Table) {
  const own = table.fields.filter((f) => !(f.primaryKey && f.readonly) && !isBorrowed(f))
  const links = own.filter((f) => f.linkTable)
  const rest = own.filter((f) => !f.linkTable)
  const kept = new Set([...links, ...rest.slice(0, Math.max(1, MAX_FIELDS - links.length))])
  return { fields: own.filter((f) => kept.has(f)), more: own.length - kept.size }
}

export function arrange(tables: Table[]): Diagram {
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
    const { fields, more } = fieldsOf(t)
    return [t.name, { table: t, fields, more, height: BOX.head + (fields.length + (more ? 1 : 0)) * BOX.row + 6 }]
  }))
  const heightOf = (c: string[]) => c.reduce((h, n) => h + sized.get(n)!.height + BOX.gapY, -BOX.gapY)
  const height = Math.max(0, ...columns.map(heightOf))
  const boxes = columns.flatMap((c, i) => {
    let y = BOX.pad + (height - heightOf(c)) / 2
    return c.map((n): Box => {
      const box = { ...sized.get(n)!, x: BOX.pad + i * (BOX.width + BOX.gapX), y }
      y += box.height + BOX.gapY
      return box
    })
  })
  return {
    boxes, edges, alone: tables.filter((t) => !joined.includes(t)), height: height + BOX.pad * 2,
    // 同一欄裡的線會從右邊繞出去，多留一點位置。
    width: BOX.pad * 2 + columns.length * BOX.width + Math.max(0, columns.length - 1) * BOX.gapX + EDGE,
  }
}

interface Route { x1: number; y1: number; d1: number; x2: number; y2: number; d2: number; path: string }

/** 線從欄位那一列出發，接到對方的邊上；好幾條接到同一邊時錯開，才看得出各自是一筆還是很多筆。 */
export function routeAll(boxes: Box[], edges: Edge[]): Route[] {
  const ends = edges.map((e) => {
    const a = boxes.find((b) => b.table.name === e.from)!
    const b = boxes.find((x) => x.table.name === e.to)!
    const y1 = a.y + BOX.head + (a.fields.findIndex((f) => f.name === e.field) + 0.5) * BOX.row
    // 上下疊在一起的兩張表，線從右邊繞過去。
    const stacked = Math.abs(a.x - b.x) < BOX.width
    return { a, b, y1, stacked, d1: !stacked && b.x < a.x ? -1 : 1, d2: !stacked && b.x > a.x ? -1 : 1 }
  })
  return ends.map(({ a, b, y1, stacked, d1, d2 }, i) => {
    const beside = ends.flatMap((o, k) => (o.b === b && o.d2 === d2 ? [{ k, y: o.y1 }] : [])).sort((p, q) => p.y - q.y || p.k - q.k)
    const gap = Math.min(16, (b.height - BOX.head) / beside.length)
    const y2 = b.y + BOX.head / 2 + beside.findIndex((o) => o.k === i) * gap
    const x1 = a.x + (d1 > 0 ? BOX.width : 0)
    const x2 = b.x + (d2 > 0 ? BOX.width : 0)
    const bend = stacked ? 56 + Math.abs(a.x - b.x) / 2 : Math.max(40, Math.abs(x2 - x1) / 2)
    return { x1, y1, d1, x2, y2, d2, path: `M${x1} ${y1} C${x1 + d1 * bend} ${y1} ${x2 + d2 * bend} ${y2} ${x2} ${y2}` }
  })
}
