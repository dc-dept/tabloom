import { expect, test } from 'vitest'
import { festivalAfter, festivalOn, festivalsOf, LAST } from '../shared/learn/festive.ts'

const DAY = 86_400_000
const text = (t: number) => new Date(t).toISOString().slice(0, 10)

test('到了日子自己換上，過了自己拿掉', () => {
  const seen: string[] = []
  for (let t = Date.UTC(2026, 11, 1), last = ''; t < Date.UTC(2028, 0, 1); t += DAY) {
    const f = festivalOn(text(t)), now = f ? `${f.name}${f.mark}` : ''
    if (now !== last) seen.push(`${text(t)} ${now || '平常'}`)
    last = now
  }
  expect(seen).toEqual([
    '2026-12-18 聖誕節', '2026-12-22 冬至', '2026-12-23 聖誕節', '2026-12-27 新年2027', '2027-01-04 平常', '2027-01-30 春節羊', '2027-02-13 平常', '2027-02-18 元宵節', '2027-02-21 平常',
    '2027-06-05 端午節', '2027-06-10 平常', '2027-09-10 中秋節', '2027-09-16 平常', '2027-10-29 萬聖節', '2027-11-01 平常', '2027-12-18 聖誕節', '2027-12-22 冬至', '2027-12-23 聖誕節', '2027-12-27 新年2028',
  ])
})

test('農曆的日子抄對了：和內建的農曆最多差一天，而且每一年的節日不重疊', () => {
  const lunar = new Intl.DateTimeFormat('en-u-ca-chinese', { month: 'numeric', day: 'numeric', timeZone: 'UTC' })
  const near = (day: string, want: string) => [-1, 0, 1].some((n) => lunar.format(Date.parse(day) + n * DAY) === want)
  for (let year = 2026; year <= LAST; year++) {
    const all = festivalsOf(year), of = (kind: string) => all.find((f) => f.kind === kind)!
    expect([year, all.length, near(of('lantern').to, '1/15'), near(of('dragon').to, '5/5'), near(of('moon').to, '8/15')]).toEqual([year, of('budding') ? 9 : 8, true, true, true])
    // 只有冬至放在聖誕節中間。
    const apart = all.filter((f) => f.kind !== 'solstice')
    for (const [i, f] of apart.entries()) if (i) expect(f.from > apart[i - 1]!.to, `${year} ${f.name}`).toBe(true)
  }
})

test('立春遇到過年時讓給春節；冬至照曆書，有的年早一天', () => {
  const on = (day: string) => festivalOn(day)?.name
  // 2027 年立春在過年期間，2028 年在春節與元宵之間。
  expect(['2027-02-04', '2028-02-03', '2028-02-04', '2028-02-05', '2028-02-06', '2029-02-03', '2030-02-04'].map(on)).toEqual(['春節', undefined, '立春', '立春', undefined, '立春', '春節'])
  expect(['2027-12-21', '2027-12-22', '2028-12-21', '2028-12-22'].map(on)).toEqual(['聖誕節', '冬至', '冬至', '聖誕節'])
})

test('農曆的日子用完以後，國曆的節日照常', () => {
  expect(festivalOn(`${LAST + 5}-12-25`)?.kind).toBe('christmas')
  expect(festivalAfter(`${LAST + 5}-02-01`).kind).toBe('halloween')
})
