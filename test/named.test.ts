import { expect, test } from 'vitest'
import { ownName, tableLike, tableNamed, type Table } from '../shared/types.ts'
import { findSplit } from '../server/table/split.ts'

test('欄位名稱正好是哪張表裡的東西', () => {
  const tables = ['客戶名單', '設備', '專案'].map((name) => ({ name, primaryKey: 'id', labelField: '名稱' }) as Table)
  const named = (field: string) => tableNamed(field, tables)?.name
  expect(['客戶', '客戶名稱', '設備 ', '設備名稱', '專案'].map(named)).toEqual(['客戶名單', '客戶名單', '設備', '設備', '專案'])
  // 只是提到那張表，或是那張表的其他內容，都不算。
  expect(['客戶電話', '客戶編號', '主要客戶', '名稱', '資料', ''].map(named)).toEqual(Array(6).fill(undefined))
})

test('表自己在記的東西，不是從別張表挑的', () => {
  expect([['設備名稱', '設備清單'], ['設備', '實驗室設備'], ['客戶名稱', '客戶名單']].map(([f, t]) => ownName(f!, t!))).toEqual([true, true, true])
  expect([['設備名稱', '設備借用'], ['客戶', '訂單'], ['名稱', '設備'], ['設備名稱', '']].map(([f, t]) => ownName(f!, t!))).toEqual([false, false, false, false])
})

test('只有後半段相同時，只有一張像的才問', () => {
  const tables = ['往來客戶', '廠商名單', '會議室', '設備', '備用設備'].map((name) => ({ name, primaryKey: 'id', labelField: '名稱' }) as Table)
  const like = (field: string) => tableLike(field, tables)?.name
  expect(['客戶', '客戶名稱', '主要廠商', '借用會議室'].map(like)).toEqual(['往來客戶', '往來客戶', '廠商名單', '會議室'])
  // 說的是另一件事，或不知道是哪一張。
  expect(['客戶電話', '廠商編號', '設備', '商', '名稱', ''].map(like)).toEqual(Array(6).fill(undefined))
})

test('只有分類跟著重複時不問要不要拆開', () => {
  const field = (name: string) => ({ name, kind: name === '類別' ? 'select' as const : 'text' as const, pgType: 'text', primaryKey: false, readonly: false, required: false })
  const rows = (...pairs: [string, string][]) => pairs.flatMap((p) => [p, p, p])
  expect(findSplit(['設備', '類別'].map(field), rows(['冷氣 A', '冷氣'], ['冷氣 B', '冷氣'], ['印表機', '影印'], ['影印機', '影印']))).toBeNull()
  expect(findSplit(['廠商', '廠商電話'].map(field), rows(['快修', '02-1'], ['涼風', '02-2']))).toEqual({ by: '廠商', fields: ['廠商電話'] })
})
