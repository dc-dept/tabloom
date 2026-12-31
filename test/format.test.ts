import { expect, test } from 'vitest'
import { labelFieldOf } from '../shared/import/csv.ts'
import { copyText, daysLeft, daysText, display, linkOf, namedLink } from '../web/src/ui/format.ts'
import type { Field } from '../shared/types.ts'

const field = (kind: 'date' | 'datetime'): Field => ({ name: '到期', kind, pgType: '', primaryKey: false, readonly: false, required: false })

test('代號不加千分位，數量才加', () => {
  const shown = (name: string) => display({ ...field('date'), name, kind: 'number' }, { id: null, values: { [name]: '6012' }, labels: {} })
  expect([shown('分機'), shown('數量')]).toEqual(['6012', '6,012'])
})

test('代表一筆資料的欄位：姓名優先於排在前面的工號', () => {
  const label = (...names: string[]) => labelFieldOf(names.map((name) => ({ name, kind: 'text' })))
  expect(label('工號', '姓名', '分機')).toBe('姓名')
  expect(label('部門', '姓名')).toBe('姓名')
  expect(label('編號', '部門', '員工姓名')).toBe('員工姓名')
  // 第一欄不是代號時，後面的姓名多半是另一個人。
  expect(label('客戶', '聯絡人姓名')).toBe('客戶')
  expect(label('單號', '部門', '備註')).toBe('單號')
  expect(label()).toBeNull()
})

test('還剩幾天以日曆上的日期計算，和現在幾點無關', () => {
  const now = new Date(2026, 11, 28, 23, 50)
  const text = (v: string, kind: 'date' | 'datetime' = 'date') => daysText(daysLeft(field(kind), v, now)!)
  expect(text('2026-12-28')).toBe('今天')
  expect(text('2026-12-29')).toBe('剩 1 天')
  expect(text('2027-01-15')).toBe('剩 18 天')
  expect(text('2026-11-30')).toBe('過了 28 天')
  expect(text(new Date(2026, 11, 29, 0, 5).toISOString(), 'datetime')).toBe('剩 1 天')
  expect(daysLeft(field('date'), null, now)).toBeNull()
})

test('網址前面寫了名稱，就只顯示名稱；存的、複製的還是整段文字', () => {
  const f: Field = { ...field('date'), name: '說明書', kind: 'text' }, both = '操作 說明書 https://example.com/a?b=1'
  expect(namedLink(f, both)).toEqual({ name: '操作 說明書', url: 'https://example.com/a?b=1' })
  expect(linkOf(f, both)).toBe('https://example.com/a?b=1')
  expect(copyText(f, { id: null, values: { 說明書: both }, labels: {} })).toBe(both)
  // 只有網址、不是網頁的、兩個網址、中間夾著網址的，都照原樣。
  for (const v of ['https://example.com/a', '說明書 javascript:alert(1)', '說明書 file:///etc/passwd', 'https://a.example.com https://b.example.com', '看 https://example.com/a 第三頁', '說明書', '', null]) expect(namedLink(f, v), String(v)).toBeNull()
  expect(namedLink({ ...f, kind: 'longtext' }, both)).toBeNull()
})
