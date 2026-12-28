import { expect, test } from 'vitest'
import { looksHeaded, matchFields, readPasted, sameName, similarFinder } from '../shared/match.ts'
import type { Field, FieldKind, Table } from '../shared/types.ts'

const field = (name: string, kind: FieldKind = 'text', options?: string[]): Field => ({ name, kind, pgType: 'text', primaryKey: false, readonly: false, required: false, options })
const table = (name: string, fields: Field[]) => ({ name, labelField: fields[0]!.name, fields }) as Table
const contacts = table('窗口名冊', [field('負責事項'), field('部門', 'select', ['總務', '人資']), field('窗口'), field('分機'), field('Email'), field('到職日', 'date')])
const none = () => 0

test('讀出試算表、逐行欄位、CSV 與單欄清單', () => {
  expect(readPasted('a\tb\t\n\n c \td\t\n')).toMatchObject({ rows: [['a', 'b'], ['c', 'd']] })
  expect(readPasted('姓名：王小明\n分機: 123\n\n姓名：李小華')).toEqual({ rows: [['姓名', '分機'], ['王小明', '123'], ['李小華', '']], headed: true })
  expect(readPasted('a,b\n"c,1",d')).toMatchObject({ rows: [['a', 'b'], ['c,1', 'd']] })
  expect(readPasted('筆電\n投影機')).toEqual({ rows: [['筆電'], ['投影機']] })
  expect(readPasted('各位好：\n一月起由小安負責，分機 123。')).toEqual({ text: true })
  expect(readPasted('請看 https://example.com')).toEqual({ text: true })
  expect(readPasted(' \n')).toBeNull()
})

test('欄位名稱不同也對得上，意思無關的不硬湊', () => {
  expect(matchFields(['業務項目', '承辦人', '分機號碼', '信箱', '衣服尺寸'], [['x'], ['y'], ['123'], ['a@example.com'], ['L']], { table: contacts, seen: none }))
    .toEqual(['負責事項', '窗口', '分機', 'Email', null])
  expect(sameName('客戶', '名稱', { name: '客戶', labelField: '名稱' })).toBeGreaterThan(2)
})

test('沒有欄位名稱時看內容', () => {
  const seen = (i: number, f: string) => (i === 0 && f === '負責事項' ? 0.7 : 0)
  expect(matchFields(null, [['影印機'], ['總務'], ['a@example.com'], ['2026/1/5']], { table: contacts, seen })).toEqual(['負責事項', '部門', 'Email', '到職日'])
})

test('分辨第一列是不是欄位名稱', () => {
  expect(looksHeaded([['承辦人', '信箱'], ['小安', 'a@example.com']], [contacts], false)).toBe(true)
  expect(looksHeaded([['報名者', '梯次'], ['小安', '上午'], ['小柏', '上午']], [contacts], false)).toBe(true)
  expect(looksHeaded([['小安', '2301'], ['小柏', '2302']], [contacts], false)).toBe(false)
  expect(looksHeaded([['影印機', '總務'], ['門禁', '總務'], ['印章', '總務']], [contacts], true)).toBe(false)
})

test('找出很像的名稱，編號與短名稱差一個字不算', () => {
  const find = similarFinder(['晨光文具', '影印機維修', '陳怡君', 'A-0101', '設備 12 號保養', 'Harbor Print Inc'].map((text) => ({ text, item: text })))
  expect(find('晨光文具股份有限公司')).toEqual(['晨光文具'])
  expect(find('影印機報修')).toEqual(['影印機維修'])
  expect(find('影印機的維修')).toEqual(['影印機維修'])
  expect(find('影印機修')).toEqual(['影印機維修'])
  expect(find('harbor print')).toEqual(['Harbor Print Inc'])
  for (const other of ['陳怡如', 'A-0102', '設備 13 號保養', '門禁卡補發']) expect(find(other)).toEqual([])
})

test('沒有欄位名稱時，從一欄認得出來的內容推出兩旁的欄位，類型不合的不硬湊', () => {
  const seen = (i: number, f: string) => (i === 1 && f === '部門' ? 1 : 0)
  expect(matchFields(null, [['新的事項'], ['總務'], ['周小姐'], ['2305']], { table: contacts, seen })).toEqual(['負責事項', '部門', '窗口', '分機'])
  expect(matchFields(null, [['新的事項'], ['周小姐']], { table: contacts, seen: none })).toEqual([null, null])
})
