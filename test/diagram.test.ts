import { expect, test } from 'vitest'
import type { Field, Table } from '../shared/types.ts'
import { bondsOf, columnsOf, GRID, linksOf, mapOf, neighborsOf, say, sortOut, togetherOf, type Edge, type RelationMap } from '../web/src/table/diagram.ts'

const field = (name: string, linkTable?: string): Field => ({ name, kind: linkTable ? 'link' : 'text', pgType: 'text', primaryKey: false, readonly: false, required: false, linkTable })
const table = (name: string, ...links: string[]): Table => ({
  name, primaryKey: 'id', labelField: '名稱', fields: [field('名稱'), ...links.map((l, i) => field(`${l}${i}`, l))], views: [], rules: [], layout: {}, marks: [], sets: [],
  can: { insert: true, update: true, delete: true, alter: true }, restorable: true,
})
/** 「客戶 專案」是一筆客戶有很多筆專案；最後加 * 的是兩邊都有很多。 */
const edgesOf = (text: string): Edge[] => text.split('、').map((l) => { const [to, from] = l.replace('*', '').split(' '); return { from: from!, to: to!, field: to!, many: l.endsWith('*') } })
const draw = (edges: Edge[], room = 1500) => mapOf([...new Set(edges.flatMap((e) => [e.to, e.from]))], bondsOf(edges), room)
const BEIDOU = '客戶 商機、商機 客戶需求、客戶需求 設計規格、設計規格 工作單、設計規格 變更單、設計規格 測試紀錄、客戶需求 對外說法、客戶 客戶改需求'
const SHOP = `客戶 商機、商機 報價單、客戶 訂單、訂單 訂單明細、產品 訂單明細、訂單 出貨單、出貨單 退貨單、產品分類 產品、產品 庫存、倉庫 庫存、往來公司 名片、名片 往來紀錄、供應商 採購單、採購單 採購明細、採購單 驗收單、專案 工作、專案 會議紀錄、會議紀錄 待辦、設備清單 設備借用、設備清單 保養紀錄、設備清單 維修單、部門 員工、員工 請假單、員工 教育訓練*、會議室 會議室借用、客服問題 處理紀錄`

type Part = [number, number, number, number]
/** 一條線拆成一段一段的直線。 */
const partsOf = (path: string): Part[] => {
  let x = 0, y = 0
  return [...path.matchAll(/([MHV])(-?[\d.]+)(?: (-?[\d.]+))?/g)].flatMap(([, how, a, b]): Part[] => {
    const [px, py] = [x, y]
    if (how === 'M') { x = Number(a); y = Number(b); return [] }
    if (how === 'H') x = Number(a); else y = Number(a)
    return [[Math.min(px, x), Math.min(py, y), Math.max(px, x), Math.max(py, y)]]
  })
}
const hits = ([a, b, c, d]: Part, x: number, y: number, w: number, h: number) => a < x + w && c > x && b < y + h && d > y
/** 線有沒有穿過表、壓到字；表有沒有疊在一起；欄與排有沒有對齊。 */
function check(map: RelationMap) {
  const parts = map.wires.flatMap((w) => partsOf(w.path).map((p) => ({ p, one: w.one })))
  expect(map.wires.every((w) => /^M[-\d.]+ [-\d.]+([HV][-\d.]+)+$/.test(w.path))).toBe(true)
  for (const s of map.spots) {
    for (const { p } of parts) expect(hits(p, s.x + 1, s.y + 1, s.width - 2, GRID.box - 2), `線穿過「${s.name}」`).toBe(false)
    for (const o of map.spots) if (o !== s) expect(hits([o.x, o.y, o.x + o.width, o.y + GRID.box], s.x, s.y, s.width, GRID.box), `「${s.name}」和「${o.name}」疊在一起`).toBe(false)
    expect(map.frames.filter((f) => s.x >= f.x && s.y >= f.y && s.x + s.width <= f.x + f.width && s.y + GRID.box <= f.y + f.height).map((f) => f.names.includes(s.name)), s.name).toEqual([true])
  }
  for (const { p } of parts) expect(map.frames.some((f) => p[0] >= f.x && p[2] <= f.x + f.width && p[1] >= f.y - 1 && p[3] <= f.y + f.height), '線跑到框外面').toBe(true)
  for (const w of map.words) {
    const [x, y, wide] = [w.x, w.y + (w.below ? 2 : -17), w.text.length * 13]
    for (const { p } of parts) expect(hits(p, x, y, wide, 11), `線壓到「${w.one}${w.text}」`).toBe(false)
    for (const s of map.spots) expect(hits([x, y, x + wide, y + 11], s.x, s.y, s.width, GRID.box), `「${w.one}${w.text}」壓到「${s.name}」`).toBe(false)
  }
  return parts
}
/** 不同的表拉出來的線交叉幾次。 */
const crossings = (parts: ReturnType<typeof check>) => parts.reduce((n, a, i) => n + parts.slice(i + 1).filter((b) => {
  if (a.one === b.one) return false
  const [h, v] = a.p[1] === a.p[3] ? [a.p, b.p] : [b.p, a.p]
  return h[1] === h[3] && v[0] === v[2] && v[0] > h[0] && v[0] < h[2] && h[1] > v[1] && h[1] < v[3]
}).length, 0)

test('左邊的一筆有很多筆右邊的；主線是直的，同一欄左邊對齊、同一排上下對齊', () => {
  const map = draw(edgesOf(BEIDOU)), at = (n: string) => map.spots.find((s) => s.name === n)!
  expect(crossings(check(map))).toBe(0)
  const main = ['客戶', '商機', '客戶需求', '設計規格', '工作單'].map(at)
  expect(new Set(main.map((s) => s.y)).size).toBe(1)
  expect(main.every((s, i) => !i || s.x - main[i - 1]!.x === main[1]!.x - main[0]!.x)).toBe(true)
  expect([at('變更單').x, at('測試紀錄').x, at('客戶改需求').x, at('對外說法').x]).toEqual([at('工作單').x, at('工作單').x, at('商機').x, at('設計規格').x])
  // 右邊不會空著一大片。
  expect(map.width).toBeGreaterThan(1400)
})

test('幾十張表：一群一框，欄都對齊同一組格子，線不交叉、不穿過表、不壓到字', () => {
  for (const room of [1500, 1100, 760]) {
    const map = draw(edgesOf(SHOP), room)
    expect(crossings(check(map))).toBe(0)
    expect(map.frames.length).toBe(8)
    expect(map.width).toBeLessThanOrEqual(room)
    const lefts = [...new Set(map.spots.map((s) => s.x))].sort((a, b) => a - b), pitch = lefts[1]! - lefts[0]!
    if (room > 1000) expect(lefts.every((x) => (x - lefts[0]!) % pitch === 0)).toBe(true)
  }
})

test('怎麼連都排得出來，而且同樣的資料每次都排在同一個地方', () => {
  let seed = 7
  const roll = (n: number) => (seed = (seed * 16807) % 2147483647) % n
  for (let i = 0; i < 300; i++) {
    const n = 2 + roll(14), edges = Array.from({ length: 1 + roll(n * 2) }, (_, k): Edge => ({ from: `表${roll(n)}`, to: `表${roll(n)}`, field: `欄${k}`, many: !roll(5) }))
    for (const room of [1500, 900, 343]) {
      const map = draw(edges, room)
      check(map)
      expect(draw(edges, room)).toEqual(map)
      expect(map.spots.length).toBe(new Set(edges.flatMap((e) => [e.from, e.to])).size)
      expect(map.width).toBeLessThanOrEqual(room)
    }
  }
})

test('手機放不下左右兩張表，改成往下一層一層縮排；有兩個上層的寫在表名下面', () => {
  const map = draw(edgesOf('客戶 訂單、訂單 訂單明細、產品 訂單明細、訂單 訂單'), 343), at = (n: string) => map.spots.find((s) => s.name === n)!
  check(map)
  expect([at('訂單').x - at('客戶').x, at('訂單明細').x - at('訂單').x]).toEqual([GRID.indent, GRID.indent])
  expect([at('訂單明細').note, at('訂單').note, at('產品').note]).toEqual(['連到產品', '自己裡面：訂單', undefined])
})

test('一種關係只整理一次、只有一種說法；兩張表之間用好幾欄連只算一次', () => {
  const edges = linksOf([table('人員', '人員'), table('專案', '人員', '人員'), table('工作', '專案')])
  expect(bondsOf(edges).map(say)).toEqual(['人員有很多同一張表的其他筆', '人員有很多專案', '專案有很多工作'])
  expect(bondsOf(edges)[1]!.kids).toEqual([{ name: '專案', fields: [{ table: '專案', field: '人員0' }, { table: '專案', field: '人員1' }] }])
  expect(columnsOf(bondsOf(edges)[1]!)).toEqual(['專案的「人員0」欄', '專案的「人員1」欄'])
  expect(bondsOf(edgesOf('設備 借用*、借用 設備*、會議室 借用')).map(say)).toEqual(['設備和借用兩邊都有很多', '會議室有很多借用'])
  expect([neighborsOf('專案', edges), neighborsOf('人員', edges)]).toEqual([{ to: ['人員'], from: ['工作'] }, { to: [], from: ['專案'] }])
})

test('兩張表各有一欄挑對方，就是兩邊都有很多；繞一圈連回來的寫在表名下面，不拉線', () => {
  const pair = edgesOf('專案 工作、專案 會議、工作 會議、會議 工作')
  expect(bondsOf(pair).map(say)).toEqual(['專案有很多工作、會議', '工作和會議兩邊都有很多'])
  check(draw(pair))
  const ring = draw(edgesOf('甲 乙、乙 丙、丙 甲'))
  expect([ring.wires.length, ring.spots.find((s) => s.name === '甲')!.note]).toEqual([2, '連到丙'])
})

test('範本另外放；和正在用的表連在一起的就算正在用的，沒有連的再另外列', () => {
  const tables = [table('客戶'), table('專案', '客戶'), table('範本-設備'), table('範本-借用', '範本-設備'), table('公告'), table('範本-公告'), table('範本-地點'), table('門市', '範本-地點'), table('員工', '員工')]
  expect(sortOut(tables.map((t) => t.name), linksOf(tables))).toEqual({ used: ['客戶', '專案', '範本-地點', '門市', '員工'], samples: ['範本-設備', '範本-借用'], alone: ['公告', '範本-公告'] })
})

test('清單上連在一起的排在一起，從被挑的開始；沒有連的留在原本的先後', () => {
  const edges = linksOf([table('工作', '專案'), table('公告'), table('客戶'), table('專案', '客戶', '專案'), table('甲', '乙'), table('乙', '甲')])
  expect(togetherOf(['工作', '公告', '客戶', '專案', '甲', '乙'], edges)).toEqual([['客戶', '專案', '工作'], ['公告'], ['甲', '乙']])
  // 中間那張不在這一組時，兩邊就不算連在一起。
  expect(togetherOf(['工作', '客戶'], edges)).toEqual([['工作'], ['客戶']])
})
