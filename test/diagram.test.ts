import { expect, test } from 'vitest'
import type { Field, Table } from '../shared/types.ts'
import { arrange, routeAll } from '../web/src/diagram.ts'

const field = (name: string, linkTable?: string): Field => ({ name, kind: linkTable ? 'link' : 'text', pgType: 'text', primaryKey: false, readonly: false, required: false, linkTable })
const table = (name: string, ...links: string[]): Table => ({
  name, primaryKey: 'id', labelField: '名稱', fields: [field('名稱'), ...links.map((l, i) => field(`${l}${i}`, l))], views: [], rules: [], layout: {}, marks: [],
  can: { insert: true, update: true, delete: true, alter: true }, restorable: true,
})

test('挑別人的在左邊，被挑的在右邊；沒有連的另外列', () => {
  const { boxes, alone } = arrange([table('客戶'), table('專案', '客戶'), table('工作', '專案', '客戶'), table('公告')])
  expect(boxes.toSorted((a, b) => a.x - b.x).map((b) => b.table.name)).toEqual(['工作', '專案', '客戶'])
  expect(alone.map((t) => t.name)).toEqual(['公告'])
})

test('連到自己、互相連來連去也排得出來，而且表格不會疊在一起', () => {
  const { boxes, edges } = arrange([table('人員', '人員', '部門'), table('部門', '人員', '公司'), table('公司', '人員'), table('設備', '部門', '部門')])
  expect(boxes.map((b) => b.table.name).toSorted()).toEqual(['人員', '公司', '設備', '部門'].toSorted())
  for (const a of boxes) for (const b of boxes) if (a !== b && a.x === b.x) expect(a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true)
  const routes = routeAll(boxes, edges)
  expect(routes).toHaveLength(7)
  // 接到同一邊的線各有自己的位置。
  expect(new Set(routes.map((r) => `${r.x2} ${r.y2}`)).size).toBe(7)
  expect(routes.every((r) => !r.path.includes('NaN') && !r.path.includes('undefined'))).toBe(true)
})
