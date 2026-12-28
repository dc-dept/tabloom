import { expect, test } from 'vitest'
import { daysLeft, daysText } from '../web/src/format.ts'
import type { Field } from '../shared/types.ts'

const field = (kind: 'date' | 'datetime'): Field => ({ name: '到期', kind, pgType: '', primaryKey: false, readonly: false, required: false })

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
