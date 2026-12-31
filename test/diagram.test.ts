import { expect, test } from 'vitest'
import type { Field, Table } from '../shared/types.ts'
import { arrange, BOX, inkOf, LABEL, labelsOf, neighborsOf, placed, routeAll, sentenceOf, WORDS, togetherOf } from '../web/src/diagram.ts'

const field = (name: string, linkTable?: string): Field => ({ name, kind: linkTable ? 'link' : 'text', pgType: 'text', primaryKey: false, readonly: false, required: false, linkTable })
const table = (name: string, ...links: string[]): Table => ({
  name, primaryKey: 'id', labelField: '名稱', fields: [field('名稱'), ...links.map((l, i) => field(`${l}${i}`, l))], views: [], rules: [], layout: {}, marks: [],
  can: { insert: true, update: true, delete: true, alter: true }, restorable: true,
})

test('被挑的在左邊，挑別人的在右邊；沒有連的另外列', () => {
  const { boxes, alone } = arrange([table('客戶'), table('專案', '客戶'), table('工作', '專案', '客戶'), table('公告')])
  expect(boxes.toSorted((a, b) => a.x - b.x).map((b) => b.table.name)).toEqual(['客戶', '專案', '工作'])
  expect(alone.map((t) => t.name)).toEqual(['公告'])
})

test('連到自己、互相連來連去也排得出來，而且表格不會疊在一起', () => {
  const all = arrange([table('人員', '人員', '部門'), table('部門', '人員', '公司'), table('公司', '人員'), table('設備', '部門', '部門')]), { boxes, edges } = all
  expect(boxes.map((b) => b.table.name).toSorted()).toEqual(['人員', '公司', '設備', '部門'].toSorted())
  for (const a of boxes) for (const b of boxes) if (a !== b && a.x === b.x) expect(a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true)
  const routes = routeAll(all)
  // 設備用兩欄連到部門，只畫一條。
  expect([edges.length, routes.length]).toEqual([7, 6])
  // 接到同一邊的線各有自己的位置，說明也不會疊在一起。
  expect(new Set(routes.flatMap((r) => [`${r.x1} ${r.y1}`, `${r.x2} ${r.y2}`])).size).toBe(12)
  for (const [i, a] of routes.entries()) for (const b of routes.slice(i + 1)) expect(Math.abs(a.x - b.x) >= LABEL.width || Math.abs(a.y - b.y) >= LABEL.height).toBe(true)
  expect(routes.every((r) => !r.path.includes('NaN') && !r.path.includes('undefined'))).toBe(true)
})

test('自己排的位置照用，之後才有的表不會壓在上面；沒排過就照原本的', () => {
  const auto = arrange([table('客戶'), table('專案', '客戶'), table('工作', '專案')])
  expect(placed(auto, {})).toBe(auto)
  const late = auto.boxes.find((b) => b.table.name === '工作')!
  const mine = placed(auto, { 客戶: [900, 700], 專案: [Math.round(late.x), Math.round(late.y)] })
  const at = (name: string) => mine.boxes.find((b) => b.table.name === name)!
  expect([at('客戶').x, at('客戶').y]).toEqual([900, 700])
  expect(at('工作').y).toBeGreaterThanOrEqual(at('專案').y + at('專案').height)
  expect(mine.width).toBeGreaterThan(900 + BOX.width)
  expect(mine.boxes.map((b) => b.table.name)).toEqual(auto.boxes.map((b) => b.table.name))
  // 上下疊著的兩張表，線從上下兩側接。
  const stacked = placed(auto, { 客戶: [40, 0], 專案: [20, 400], 工作: [600, 0] })
  const r = routeAll(stacked)[stacked.lines.findIndex((e) => e.from === '專案')]!
  expect([r.d1, r.d2, r.y1, r.y2]).toEqual([-1, 1, 400, BOX.head])
})

test('線上的字從左讀到右；兩張表之間用好幾欄連只算一次', () => {
  expect(labelsOf({ from: '專案', to: '客戶', many: false, fields: ['客戶'] })).toEqual(['一筆客戶', '很多筆專案'])
  expect(labelsOf({ from: '活動', to: '器材', many: true, fields: ['器材'] })).toEqual(['很多筆器材', '很多筆活動'])
  const { edges } = arrange([table('人員', '人員'), table('專案', '人員', '人員'), table('工作', '專案')])
  expect([neighborsOf('專案', edges), neighborsOf('人員', edges)]).toEqual([{ to: ['人員'], from: ['工作'] }, { to: [], from: ['專案'] }])
})

test('平常只有表名，打開的那張才列出欄位', () => {
  const tables = [table('客戶'), table('專案', '客戶')]
  expect(arrange(tables).boxes.every((b) => b.height === BOX.head && !b.fields.length)).toBe(true)
  const [closed, open] = arrange(tables, new Set(['專案'])).boxes
  expect([closed!.fields.length, open!.fields.map((f) => f.name)]).toEqual([0, ['名稱', '客戶0']])
})

test('一層接一層很深時改成由上往下排，字才不會縮得太小', () => {
  const names = ['一', '二', '三', '四', '五', '六', '七', '八']
  const deep = arrange(names.map((n, i) => table(n, ...names.slice(Math.max(0, i - 1), i))))
  expect([deep.down, arrange([table('客戶'), table('專案', '客戶')]).down]).toEqual([true, false])
  expect(deep.boxes.toSorted((a, b) => a.y - b.y).map((b) => b.table.name)).toEqual(names)
})

test('表名太長時線上照位置寫幾筆對幾筆，整句另外說清楚', () => {
  const long = { from: '範本-每月預算分配', to: '範本-每月預算', many: false, fields: ['範本-每月預算'] }
  expect([labelsOf(long), labelsOf({ ...long, many: true })]).toEqual([['一筆對很多筆'], ['很多筆對很多筆']])
  // 被挑的那張排在右邊或下面時，順序跟著反過來。
  expect([labelsOf(long, { first: false }), labelsOf(long, { vertical: true, first: true }), labelsOf(long, { vertical: true })]).toEqual([['很多筆對一筆'], ['一筆', '很多筆'], ['很多筆', '一筆']])
  expect(sentenceOf(long)).toBe('一對多：一筆「範本-每月預算」可以有很多筆「範本-每月預算分配」，每一筆「範本-每月預算分配」只挑一筆「範本-每月預算」。')
})

test('沒有連在一起的各自一塊，不會疊到；寬度放不下左右兩張表時改成上下排', () => {
  const tables = ['甲', '乙', '丙', '丁'].flatMap((n) => [table(n), table(`${n}紀錄`, n)])
  for (const room of [{ width: 900, height: 480 }, { width: 358, height: 400 }]) {
    const { boxes, down } = arrange(tables, new Set(['乙紀錄']), room), at = (n: string) => boxes.find((b) => b.table.name === n)!
    expect(down).toBe(room.width === 358)
    for (const n of ['甲', '乙', '丙', '丁']) expect(down ? at(n).x === at(`${n}紀錄`).x : at(`${n}紀錄`).x - at(n).x === BOX.width + BOX.gapX).toBe(true)
    for (const a of boxes) for (const b of boxes) if (a !== b) expect(a.x + BOX.width <= b.x || b.x + BOX.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true)
  }
})

test('表很多時排緊一點，電腦上一眼看得到全部，字也看得清楚；線上的字不互相壓住', () => {
  const tables = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛'].flatMap((n) => [table(`範本-${n}清單`), table(`範本-${n}的紀錄`, `範本-${n}清單`)])
  const room = { width: 708, height: 470 }, all = arrange(tables, new Set(), room), scale = Math.min(room.width / all.width, room.height / all.height)
  expect([all.tight, scale >= WORDS, inkOf(scale) * scale >= 11.8]).toEqual([true, true, true])
  const routes = routeAll(all)
  expect(routes.every((r) => !r.crowded)).toBe(true)
  // 自己排得很擠、真的放不下時，壓到別人的先不寫，留著的不會疊在一起。
  const mine = placed(all, Object.fromEntries(all.boxes.map((b, i) => [b.table.name, [(i % 2) * 200, Math.floor(i / 2) * 14]])))
  const shown = routeAll(mine).filter((r) => !r.crowded)
  expect(shown.length).toBeLessThan(8)
  for (const [i, a] of shown.entries()) for (const b of shown.slice(i + 1)) expect(Math.abs(a.x - b.x) >= 112 || Math.abs(a.y - b.y) >= 24).toBe(true)
})

test('清單上連在一起的排在一起，從被挑的開始；沒有連的留在原本的先後', () => {
  const { edges } = arrange([table('工作', '專案'), table('公告'), table('客戶'), table('專案', '客戶', '專案'), table('甲', '乙'), table('乙', '甲')])
  expect(togetherOf(['工作', '公告', '客戶', '專案', '甲', '乙'], edges)).toEqual([['客戶', '專案', '工作'], ['公告'], ['甲', '乙']])
  // 中間那張不在這一組時，兩邊就不算連在一起。
  expect(togetherOf(['工作', '客戶'], edges)).toEqual([['工作'], ['客戶']])
})
