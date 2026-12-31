import { expect, test } from 'vitest'
import { partsOf } from '../shared/access/seen.ts'
import type { Field, Table } from '../shared/types.ts'

const field = (name: string, more: object = {}) => ({ name, kind: 'number', readonly: false, ...more }) as unknown as Field
const table = (name: string, fields: Field[], limit?: object) => ({ name, fields, limit }) as unknown as Table
const names = (t: Table, all: Table[]) => partsOf(t, all).map((f) => f.name)

test('從只看得到一部分的表統計過來、再拿去算或帶出去的，都只是一部分', () => {
  const orders = table('訂單', [field('金額'), field('客戶', { kind: 'link', linkTable: '客戶' }), field('客戶的合計', { lookup: { link: '客戶', field: '合計' } })], { match: 'all', filters: [] })
  const open = { ...orders, limit: undefined } as Table
  const clients = table('客戶', [field('預算'), field('合計', { rollup: { table: '訂單', link: '客戶', total: { op: 'sum', field: '金額' } } }), field('筆數', { rollup: { table: '訂單', link: '客戶' } })])
  expect(names(clients, [clients, orders])).toEqual(['合計', '筆數'])
  expect(names(orders, [clients, orders])).toEqual(['客戶的合計'])
  expect([names(clients, [clients, open]), names(open, [clients, open])]).toEqual([[], []])
})
