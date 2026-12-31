// 「哪張餵給哪張」的圖：來源在前面，用到它的在後面。電腦上從左到右，手機上從上到下。

export interface FlowEdge { from: string; to: string; label: string; /** 兩份像是同一份，沒有誰餵給誰。 */ twin?: boolean }
export interface FlowBox { id: string; x: number; y: number }
export interface Flow { boxes: FlowBox[]; paths: { edge: FlowEdge; path: string; x: number; y: number }[]; alone: string[]; width: number; height: number }

const WIDE = { width: 180, height: 66, along: 96, across: 18, pad: 4 }
const PHONE = { width: 158, height: 66, along: 44, across: 10, pad: 2 }
export const sizeOf = (phone: boolean) => (phone ? PHONE : WIDE)

export function flow(ids: string[], edges: FlowEdge[], phone: boolean): Flow {
  const size = sizeOf(phone)
  const joined = ids.filter((id) => edges.some((e) => e.from === id || e.to === id))
  const next = new Map(joined.map((id) => [id, edges.filter((e) => e.from === id && e.to !== id).map((e) => e.to)]))
  // 繞成一圈的，走到已經在路上的就不再往下。
  const order: string[] = [], state = new Map<string, 'open' | 'done'>(), forward: [string, string][] = []
  const visit = (id: string) => {
    state.set(id, 'open')
    for (const to of next.get(id)!) {
      if (state.get(to) === 'open') continue
      forward.push([id, to])
      if (!state.has(to)) visit(to)
    }
    state.set(id, 'done'); order.unshift(id)
  }
  for (const id of joined) if (!state.has(id)) visit(id)
  const level = new Map(joined.map((id) => [id, 0]))
  for (const id of order) for (const [from, to] of forward) if (from === id) level.set(to, Math.max(level.get(to)!, level.get(id)! + 1))
  let levels: string[][] = []
  for (const id of order) (levels[level.get(id)!] ??= []).push(id)
  const near = new Map(joined.map((id) => [id, edges.flatMap((e) => (e.from === id ? [e.to] : e.to === id ? [e.from] : []))]))
  for (let i = 0; i < 6; i++) {
    const at = new Map(levels.flatMap((l) => l.map((id, k) => [id, (k + .5) / l.length] as const)))
    const middle = new Map(joined.map((id) => { const n = near.get(id)!; return [id, n.reduce((s, x) => s + at.get(x)!, 0) / n.length] }))
    levels[i % levels.length]?.sort((a, b) => middle.get(a)! - middle.get(b)!)
  }
  // 手機一排最多兩張。
  if (phone) levels = levels.flatMap((l) => Array.from({ length: Math.ceil(l.length / 2) }, (_, i) => l.slice(i * 2, i * 2 + 2)))
  const [main, cross] = phone ? [size.height, size.width] : [size.width, size.height]
  const extent = (n: number) => n * cross + (n - 1) * size.across, most = Math.max(0, ...levels.map((l) => extent(l.length)))
  const boxes = levels.flatMap((l, i) => l.map((id, k): FlowBox => {
    const along = size.pad + i * (main + size.along), side = size.pad + (most - extent(l.length)) / 2 + k * (cross + size.across)
    return phone ? { id, x: side, y: along } : { id, x: along, y: side }
  }))
  const at = new Map(boxes.map((b) => [b.id, b]))
  const paths = edges.map((edge) => {
    const a = at.get(edge.from)!, b = at.get(edge.to)!
    // 同一邊有好幾條時錯開。
    const spot = (id: string, mine: 'from' | 'to') => { const list = edges.filter((e) => e[mine] === id), k = list.indexOf(edge); return (k + 1) / (list.length + 1) }
    if (phone) {
      const x1 = a.x + size.width * spot(edge.from, 'from'), x2 = b.x + size.width * spot(edge.to, 'to'), y1 = a.y + size.height, y2 = b.y, bend = Math.max(20, Math.abs(y2 - y1) / 2)
      return { edge, path: `M${x1} ${y1} C${x1} ${y1 + bend} ${x2} ${y2 - bend} ${x2} ${y2}`, x: (x1 + x2) / 2, y: (y1 + y2) / 2 }
    }
    const y1 = a.y + size.height * spot(edge.from, 'from'), y2 = b.y + size.height * spot(edge.to, 'to'), x1 = a.x + size.width, x2 = b.x, bend = Math.max(40, Math.abs(x2 - x1) / 2)
    return { edge, path: `M${x1} ${y1} C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`, x: (x1 + x2) / 2, y: (y1 + y2) / 2 }
  })
  const deep = levels.length * main + Math.max(0, levels.length - 1) * size.along + size.pad * 2
  return { boxes, paths, alone: ids.filter((id) => !joined.includes(id)), ...(phone ? { width: most + size.pad * 2, height: deep } : { width: deep, height: most + size.pad * 2 }) }
}
