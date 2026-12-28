import { expect, test } from 'vitest'
import { tableNamed, type Table } from '../shared/types.ts'

test('欄位名稱正好是哪張表裡的東西', () => {
  const tables = ['客戶名單', '設備', '專案'].map((name) => ({ name, primaryKey: 'id', labelField: '名稱' }) as Table)
  const named = (field: string) => tableNamed(field, tables)?.name
  expect(['客戶', '客戶名稱', '設備 ', '設備名稱', '專案'].map(named)).toEqual(['客戶名單', '客戶名單', '設備', '設備', '專案'])
  // 只是提到那張表，或是那張表的其他內容，都不算。
  expect(['客戶電話', '客戶編號', '主要客戶', '名稱', '資料', ''].map(named)).toEqual(Array(6).fill(undefined))
})
