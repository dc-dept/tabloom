import { SAMPLE_PREFIX } from '../../../shared/learn/templates.ts'
import type { Table } from '../../../shared/types.ts'

// 關係圖怎麼排：表放在格子上，左邊的一筆有很多筆右邊的；線只走直角，而且只走表與表中間的空位，不會穿過表。
// 位置只看有哪些表、怎麼連，同樣的資料每次都排在同一個地方。

/** 一欄挑別張表：from 的 field 挑 to。many 是可以挑好幾筆。 */
export interface Edge { from: string; to: string; field: string; many: boolean }

export function linksOf(tables: Table[]): Edge[] {
  return tables.flatMap((t) => t.fields.flatMap((f) => (f.linkTable && !f.lookup && tables.some((x) => x.name === f.linkTable)
    ? [{ from: t.name, to: f.linkTable, field: f.name, many: f.kind === 'links' }] : [])))
}

/** 一種關係：一筆 one 有很多筆 kids。both 是兩邊都有很多。整個畫面的關聯都從這一份寫出來。 */
export interface Bond { one: string; both: boolean; kids: { name: string; fields: Column[] }[] }
/** 靠哪張表的哪一欄連起來。 */
export interface Column { table: string; field: string }

export const HAS = '有很多', MUTUAL = '兩邊都有很多'

/** 所有關係只整理一次：圖、清單、表名下面那一行與左側清單都用它。連到自己的，kids 就是它自己。 */
export function bondsOf(edges: Edge[]): Bond[] {
  const bonds: Bond[] = [], drawn = edges.filter((e) => e.from !== e.to), links = (n: string) => drawn.filter((e) => e.to === n).length
  /** 兩張表各有一欄挑對方，兩邊的一筆就都有很多筆對方的。 */
  const mutual = (e: Edge) => e.many || (e.from !== e.to && drawn.some((x) => !x.many && x.from === e.to && x.to === e.from))
  for (const e of edges) {
    const both = mutual(e)
    // 兩邊都有很多的只算一種，比較多表連到的那張放前面。
    const back = both && (bonds.some((b) => b.both && b.one === e.from && b.kids.some((k) => k.name === e.to)) || (links(e.from) > links(e.to) && drawn.some((x) => mutual(x) && x.from === e.to && x.to === e.from)))
    const [one, kid] = back ? [e.from, e.to] : [e.to, e.from]
    let bond = bonds.find((b) => b.one === one && b.both === both && isSelf(b) === (one === kid))
    if (!bond) bonds.push(bond = { one, both, kids: [] })
    const column = { table: e.from, field: e.field }
    const same = bond.kids.find((k) => k.name === kid)
    if (same) same.fields.push(column)
    else bond.kids.push({ name: kid, fields: [column] })
  }
  return bonds
}

/** 同一張表的一筆連到另一筆。 */
export const isSelf = (b: Bond) => b.kids[0]?.name === b.one

/** 靠哪些欄連起來：「專案的「客戶」欄」。欄名一樣的表寫在一起。 */
export const columnsOf = (b: Bond) => { const all = b.kids.flatMap((k) => k.fields), names = [...new Set(all.map((c) => c.field))]; return names.map((f) => `${[...new Set(all.filter((c) => c.field === f).map((c) => c.table))].join('、')}的「${f}」欄`) }

/** 一行說完一種關係。 */
export const say = (b: Bond) => { const kids = isSelf(b) ? '同一張表的其他筆' : b.kids.map((k) => k.name).join('、'); return b.both ? `${b.one}和${kids}${MUTUAL}` : `${b.one}${HAS}${kids}` }

/** 這張表直接連著的表：to 是它挑的，from 是挑它的。連到自己的不算。 */
export function neighborsOf(name: string, edges: Edge[]) {
  const others = edges.filter((e) => e.from !== e.to)
  return { to: [...new Set(others.filter((e) => e.from === name).map((e) => e.to))], from: [...new Set(others.filter((e) => e.to === name).map((e) => e.from))] }
}

/** 清單上連在一起的排在一起：每一塊從被挑的開始，接著是挑它的。沒有連的自己一塊，先後照原本的。 */
export function togetherOf(names: string[], edges: Edge[]): string[][] {
  const inside = edges.filter((e) => e.from !== e.to && names.includes(e.from) && names.includes(e.to)), seen = new Set<string>()
  const groupOf = (name: string) => {
    const group = [name]
    for (const n of group) for (const e of inside) for (const [a, b] of [[e.from, e.to], [e.to, e.from]]) if (a === n && !group.includes(b!)) group.push(b!)
    return group
  }
  return names.flatMap((name) => {
    if (seen.has(name)) return []
    const all = groupOf(name), group: string[] = []
    const visit = (n: string) => {
      if (seen.has(n)) return
      seen.add(n); group.push(n)
      const { to, from } = neighborsOf(n, inside)
      for (const x of names) if (from.includes(x)) visit(x)
      for (const x of names) if (to.includes(x)) visit(x)
    }
    visit(names.find((n) => all.includes(n) && !neighborsOf(n, inside).to.length) ?? name)
    return [group]
  })
}

/** 範本和正在用的分開看；和正在用的表連在一起的，算正在用的。 */
export function sortOut(names: string[], edges: Edge[]) {
  const groups = togetherOf(names, edges), linked = groups.filter((g) => g.length > 1 || edges.some((e) => e.from === g[0] && e.to === g[0])), sample = (g: string[]) => g.every((n) => n.startsWith(SAMPLE_PREFIX))
  const pick = (list: string[][]) => { const all = new Set(list.flat()); return names.filter((n) => all.has(n)) }
  return { used: pick(linked.filter((g) => !sample(g))), samples: pick(linked.filter(sample)), alone: pick(groups.filter((g) => !linked.includes(g))) }
}

export const GRID = { box: 52, row: 68, channel: 100, /** 「兩邊都有很多」字比較長。 */ longer: 132, least: 108, wide: 320, pad: 14, indent: 28, band: 26 }

export interface Spot { name: string; x: number; y: number; width: number; /** 寫在表名下面：連到自己的是哪一欄，或畫不出線的上一層。 */ note?: string }
export interface Wire { one: string; both: boolean; kid: string; path: string; /** 箭頭指向「很多」的那一邊；兩邊都有很多時兩頭都有。 */ tips: string[] }
export interface Word { one: string; both: boolean; text: string; x: number; y: number; /** 上面已經有一行字，寫在線的下面。 */ below?: boolean }
export interface Frame { names: string[]; x: number; y: number; width: number; height: number }
export interface RelationMap { spots: Spot[]; wires: Wire[]; words: Word[]; frames: Frame[]; width: number; height: number }

const tip = (x: number, y: number, way: 1 | -1) => `M${x} ${y}l${-8 * way} -4v8z`

interface Block { names: string[]; /** 繞回前面的，拉線會看不懂，改寫在表名下面。 */ behind: Map<string, string[]>; column: Map<string, number>; row: Map<string, number>; parent: Map<string, Bond>; roots: string[]; columns: number; rows: number }

/** 一群連在一起的表各在第幾欄、第幾排。 */
function blockOf(names: string[], bonds: Bond[]): Block {
  const kidsOf = (n: string) => bonds.filter((b) => b.one === n).flatMap((b) => b.kids.map((k) => k.name))
  // 互相連成一圈的，走到已經在路上的就不再往下。
  const forward: [string, string][] = [], state = new Map<string, 'open' | 'done'>(), order: string[] = []
  const walk = (n: string) => {
    state.set(n, 'open')
    for (const k of kidsOf(n)) {
      if (state.get(k) === 'open') continue
      forward.push([n, k])
      if (!state.has(k)) walk(k)
    }
    state.set(n, 'done'); order.unshift(n)
  }
  const owned = new Set(bonds.flatMap((b) => b.kids.map((k) => k.name)))
  for (const n of [...names.filter((x) => !owned.has(x)), ...names]) if (!state.has(n)) walk(n)
  /** 每張表至少在它的上一層右邊一欄；least 是另外指定至少在第幾欄的。 */
  const spread = (least: Map<string, number>) => {
    const at = new Map(names.map((n) => [n, least.get(n) ?? 0]))
    for (const n of order) for (const [a, k] of forward) if (a === n) at.set(k, Math.max(at.get(k)!, at.get(n)! + 1))
    return at
  }
  let column = spread(new Map())
  // 最上層的往它的下一層靠近，線才不會拉很長；圖不能因此變寬。
  const least = new Map<string, number>()
  for (const n of names) {
    const next = forward.filter(([a]) => a === n).map(([, k]) => column.get(k)!)
    if (!next.length || forward.some(([, k]) => k === n)) continue
    for (const to of [Math.max(...next) - 1, Math.min(...next) - 1]) {
      const moved = spread(new Map([...least, [n, to]]))
      if (Math.max(...moved.values()) <= Math.max(...column.values())) { least.set(n, to); column = moved; break }
    }
  }
  const behind = new Map<string, string[]>()
  for (const b of bonds) for (const k of b.kids) if (column.get(k.name)! <= column.get(b.one)!) behind.set(k.name, [...behind.get(k.name) ?? [], b.one])
  const parent = new Map<string, Bond>()
  for (const n of names) for (const b of bonds.filter((x) => x.one === n)) for (const k of b.kids) if (!parent.has(k.name) && column.get(k.name) === column.get(n)! + 1 && forward.some(([a, x]) => a === n && x === k.name)) parent.set(k.name, b)
  const inner = (n: string) => bonds.filter((b) => b.one === n).flatMap((b) => b.kids.map((k) => k.name).filter((k) => parent.get(k) === b))
  const depth = (n: string): number => 1 + Math.max(0, ...inner(n).map(depth))
  const twice = (n: string) => bonds.filter((b) => b.kids.some((k) => k.name === n)).length > 1
  const mutual = (n: string) => Number(!!parent.get(n)?.both)
  const shared = (n: string): number => Number(twice(n) || kidsOf(n).some(twice) || inner(n).some(shared))

  const row = new Map<string, number>(), free: number[] = []
  const place = (n: string, least: number): number => {
    const c = column.get(n)!
    let r = Math.max(least, free[c] ?? 0), last = r - 1
    // 兩邊都有很多的、還有別人連過來的放最下面，線才不會交叉；接下去最多層的放最上面，主線是直的。
    for (const [i, k] of inner(n).sort((a, b) => mutual(a) - mutual(b) || shared(a) - shared(b) || depth(b) - depth(a)).entries()) {
      last = place(k, last + 1)
      if (!i) r = last
    }
    row.set(n, r); free[c] = r + 1
    return r
  }
  const roots = names.filter((n) => !parent.has(n)).sort((a, b) => depth(b) - depth(a))
  // 先排最長的一串，再排和已經排好的最近的。
  const waiting = [...roots]
  while (waiting.length) {
    const near = waiting.findIndex((n) => kidsOf(n).some((k) => row.has(k)) || names.some((x) => row.has(x) && kidsOf(x).includes(n)))
    const [n] = waiting.splice(Math.max(0, near), 1), beside = kidsOf(n!).filter((k) => row.has(k)).map((k) => row.get(k)!)
    place(n!, beside.length ? Math.min(...beside) : 0)
  }
  const first = Math.min(...column.values())
  for (const n of names) column.set(n, column.get(n)! - first)
  return { names, behind, column, row, parent, roots, columns: Math.max(...column.values()) + 1, rows: Math.max(...row.values()) + 1 }
}

/** 連在一起的算一群，大的在前，其他照原本的順序。 */
function groupsOf(names: string[], bonds: Bond[]) {
  const seen = new Set<string>(), groups: string[][] = []
  for (const n of names) {
    if (seen.has(n)) continue
    const group = [n]; seen.add(n)
    for (const m of group) for (const b of bonds) if (b.one === m || b.kids.some((k) => k.name === m)) for (const x of [b.one, ...b.kids.map((k) => k.name)]) if (!seen.has(x) && names.includes(x)) { seen.add(x); group.push(x) }
    groups.push(names.filter((x) => group.includes(x)))
  }
  return groups.sort((a, b) => b.length - a.length)
}

/** names 是要畫的表，room 是圖有多寬。字的大小不變，放不下就往下排，不必縮放。 */
export function mapOf(names: string[], all: Bond[], room: number): RelationMap {
  const bonds = all.filter((b) => !isSelf(b)), selfOf = (n: string) => all.filter((b) => isSelf(b) && b.one === n).flatMap((b) => b.kids[0]!.fields.map((c) => c.field))
  const { box, row: tall, pad } = GRID, channel = bonds.some((b) => b.both && names.includes(b.one)) ? GRID.longer : GRID.channel
  const blocks = groupsOf(names, bonds).map((g) => { const own = bonds.filter((b) => g.includes(b.one)); return { bonds: own, ...blockOf(g, own) } })
  // 手機一律往下排，同一頁不要有兩種畫法。
  const most = room < 600 ? 1 : Math.max(1, Math.floor((room - 2 * pad + channel) / (channel + GRID.least))), fits = blocks.filter((b) => b.columns <= most)
  /** 一排一排放，同一排的上緣對齊；後面放得下的先補進來，右邊才不會空著。 */
  const shelve = (total: number) => {
    const waiting = [...fits], set: { block: (typeof fits)[number]; c: number; r: number }[] = []
    let r = 0
    while (waiting.length) {
      let c = 0, high = 0
      for (let i = 0; i < waiting.length;) {
        const block = waiting[i]!
        if (c + block.columns > total) { i++; continue }
        waiting.splice(i, 1); set.push({ block, c, r })
        c += block.columns; high = Math.max(high, block.rows)
      }
      r += high * tall + 2 * pad - (tall - box) + 20
    }
    return { total, set, high: r }
  }
  // 一樣高的話用比較少欄，每張表寬一點。
  const { total, set, high } = Array.from({ length: most }, (_, i) => i + 1).filter((n) => fits.every((b) => b.columns <= n)).map(shelve).reduce((a, b) => (b.high < a.high ? b : a))
  const pitch = Math.min(GRID.wide, Math.floor((room - 2 * pad + channel) / total)), width = pitch - channel
  const map: RelationMap = { spots: [], wires: [], words: [], frames: [], width: 0, height: 0 }

  for (const { block, c, r } of set) draw(map, block, pad + c * pitch, pad + r, pitch, width, channel)
  let bottom = high
  // 太多層、左右放不下的，改成往下一層一層縮排。
  for (const block of blocks.filter((b) => b.columns > most)) bottom = outline(map, block, pad, bottom + pad, Math.min(room - 2 * pad, 360)) + pad + 10
  for (const s of map.spots) { const own = selfOf(s.name); if (own.length) s.note = [s.note, `自己裡面：${own.join('、')}`].filter(Boolean).join('；') }
  map.width = Math.max(0, ...map.frames.map((f) => f.x + f.width))
  map.height = Math.max(0, ...map.frames.map((f) => f.y + f.height))
  return map
}

const alsoTo = (names: string[]) => `連到${[...new Set(names)].join('、')}`

type Drawn = Block & { bonds: Bond[] }

function draw(map: RelationMap, { names, behind, column, row, parent, bonds, columns, rows }: Drawn, left: number, top: number, pitch: number, width: number, channel: number) {
  const { box, row: tall, pad } = GRID
  const xOf = (n: string) => left + column.get(n)! * pitch, yOf = (n: string) => top + row.get(n)! * tall
  // 直線都走兩欄中間；同一段高度有好幾條時各走一道。
  const tracks: { from: number; to: number; track: number }[][] = Array.from({ length: columns + 1 }, () => [])
  const take = (c: number, a: number, b: number) => {
    const [from, to] = [Math.min(a, b) - 12, Math.max(a, b) + 12], list = tracks[c]!
    let track = 0
    while (list.some((t) => t.track === track && t.from < to && from < t.to)) track++
    list.push({ from, to, track })
    return track
  }
  // 一張表有好幾條線進來時錯開，主線在正中間。
  const doors = new Map<string, number>()
  const door = (kid: string, bond: Bond) => {
    if (parent.get(kid) === bond) return yOf(kid) + box / 2
    const above = row.get(bond.one)! < row.get(kid)!, n = (doors.get(kid + above) ?? 0) + 1
    doors.set(kid + above, n)
    return yOf(kid) + box / 2 + (above ? -1 : 1) * Math.min(18, n * 10)
  }
  const lanes = new Map<string, number>()
  const plans = bonds.toSorted((a, b) => row.get(a.one)! - row.get(b.one)! || Number(b.both) - Number(a.both)).map((bond) => {
    // 同一張表兩種關係都有時，「兩邊都有很多」往上走就從上面出來，往下走就從下面，兩種線不交叉。
    const c = column.get(bond.one)!, other = bonds.find((b) => b !== bond && b.one === bond.one), both = bond.both ? bond : other?.both ? other : undefined
    const up = !!both && both.kids.every((k) => row.get(k.name)! < row.get(bond.one)!), start = yOf(bond.one) + box / 2 + (other && bond.both ? (up ? -8 : 14) : 0), below = !!other && bond.both !== up
    const kids = bond.kids.filter(({ name }) => !behind.get(name)?.includes(bond.one)).map(({ name }) => {
      const end = door(name, bond), next = column.get(name) === c + 1
      if (next) return { name, end, next, lane: end }
      const n = lanes.get(`${row.get(name)}`) ?? 0
      lanes.set(`${row.get(name)}`, n + 1)
      return { name, end, next, lane: yOf(name) - 8 + (n % 3 - 1) * 4 }
    })
    const ys = [start, ...kids.map((k) => k.lane)]
    return { bond, c, start, other, below, kids, track: take(c + 1, Math.min(...ys), Math.max(...ys)) }
  })
  const far = plans.map((p) => p.kids.map((k) => (k.next ? 0 : take(column.get(k.name)!, k.lane, k.end))))
  const xs = (c: number, track: number) => { const n = Math.max(...tracks[c]!.map((t) => t.track), 0) + 1; return left + c * pitch - channel + (channel - 36) + track * Math.min(8, 24 / n) }
  for (const [i, { bond, c, start, other, below, kids, track }] of plans.entries()) {
    if (!kids.length) continue
    const x = left + c * pitch + width, turn = xs(c + 1, track)
    map.words.push({ one: bond.one, both: bond.both, text: bond.both ? MUTUAL : HAS, x: x + (bond.both && !other ? 11 : 6), y: start, below })
    for (const [j, k] of kids.entries()) {
      const path = k.next ? `M${x} ${start}H${turn}V${k.end}H${xOf(k.name)}` : `M${x} ${start}H${turn}V${k.lane}H${xs(column.get(k.name)!, far[i]![j]!)}V${k.end}H${xOf(k.name)}`
      map.wires.push({ one: bond.one, both: bond.both, kid: k.name, path, tips: [tip(xOf(k.name), k.end, 1), ...(bond.both ? [tip(x, start, -1)] : [])] })
    }
  }
  for (const n of names) map.spots.push({ name: n, x: xOf(n), y: yOf(n), width, ...(behind.has(n) ? { note: alsoTo(behind.get(n)!) } : {}) })
  map.frames.push({ names, x: left - pad, y: top - pad, width: columns * pitch - channel + 2 * pad, height: rows * tall - (tall - box) + 2 * pad })
}

/** 一張表一行，下一層往右縮；有兩個上層的寫字說明，不拉線。 */
function outline(map: RelationMap, { names, parent, bonds, roots }: Drawn, left: number, top: number, width: number) {
  const { box, indent, band, pad } = GRID
  let y = top
  const visit = (n: string, level: number) => {
    const x = left + level * indent, own = y
    const also = bonds.filter((b) => b !== parent.get(n) && b.kids.some((k) => k.name === n)).map((b) => b.one)
    map.spots.push({ name: n, x, y, width: width - level * indent, ...(also.length ? { note: alsoTo(also) } : {}) })
    y += box
    for (const b of bonds.filter((x) => x.one === n)) {
      const kids = b.kids.filter((k) => parent.get(k.name) === b)
      if (!kids.length) continue
      map.words.push({ one: n, both: b.both, text: b.both ? MUTUAL : HAS, x: x + indent + 2, y: y + band / 2 + 8 })
      y += band
      for (const k of kids) {
        map.wires.push({ one: n, both: b.both, kid: k.name, path: `M${x + indent / 2} ${own + box}V${y + box / 2}H${x + indent}`, tips: [tip(x + indent, y + box / 2, 1)] })
        visit(k.name, level + 1)
        y += 8
      }
      y -= 8
    }
  }
  for (const n of roots) { visit(n, 0); y += 14 }
  y -= 14
  map.frames.push({ names, x: left - pad, y: top - pad, width: width + 2 * pad, height: y - top + 2 * pad })
  return y + pad
}
