import pg from 'pg'
import { normalizeCell } from '../../shared/import/csv.ts'
import { PICTURE_VALUE } from '../../shared/row/pictures.ts'
import type { ConvertPreview, EditableKind } from '../../shared/types.ts'
import { dayComesFirst, readDate, readNumber, yearLast } from '../../shared/row/values.ts'
import { addYears, isShort, isPast } from '../../shared/row/years.ts'
import type { Db } from '../db.ts'

/** 資料庫自己就看得懂、不會看錯的寫法；其他的用匯入的規則讀。 */
const PLAIN: Partial<Record<EditableKind, string>> = {
  number: String.raw`^-?(0|[1-9]\d*)(\.\d+)?$`,
  image: PICTURE_VALUE,
  checkbox: '^(true|false)$',
  date: String.raw`^\d{4}-\d\d-\d\d( \d\d:\d\d(:\d\d(\.\d+)?)?([+-]\d\d(:?\d\d)*)?)?$`,
  datetime: String.raw`^\d{4}-\d\d-\d\d( \d\d:\d\d(:\d\d(\.\d+)?)?([+-]\d\d(:?\d\d)*)?)?$`,
}
/** 拿掉也不影響意思的單位。 */
const MONEY = /^(元整?|圓|塊|%|[萬億千]元?)?$/

export interface Reading extends ConvertPreview {
  /** 換一種寫法才放得進去的內容；null 是「無」「-」這種空白。 */
  written: Record<string, string | null>
  /** 看不懂，或會少掉單位與時間的內容。 */
  original: string[]
}

/** 用匯入的規則讀一欄裡的內容。text 是讀出文字的 SQL，type 是 PostgreSQL 的型別。 */
export async function readTexts(db: Db, ref: string, text: string, to: EditableKind, type: string, name: string): Promise<Reading> {
  const plain = PLAIN[to]
  const { rows } = await db.query<{ v: string | null; n: string }>(plain
    ? `select case when not (${text} ~ $1 and pg_input_is_valid(${text}, $2)) then ${text} end as v, count(*) as n from ${ref} where coalesce(${text}, '') <> '' group by 1 order by 2 desc, 1`
    : `select case when $2 <> 'text[]' and not pg_input_is_valid(${text}, $2) then ${text} end as v, count(*) as n from ${ref} where coalesce(${text}, '') <> '' and $1::text is null group by 1 order by 2 desc, 1`, [plain ?? null, type])
  const others = rows.flatMap((r) => (r.v === null ? [] : [{ v: r.v, n: Number(r.n) }]))
  const dayFirst = dayComesFirst(others.map((o) => o.v)) === true
  // 只寫「3/5」的補上年份，轉換前的說明會列出讀成哪一天。
  const short = to === 'date' || to === 'datetime' ? others.filter((o) => isShort(o.v)) : []
  const dated = addYears(short.map((o) => o.v), { past: isPast(name) }), years = new Map(short.map((o, i) => [o.v, dated?.cells[i] ?? o.v]))
  const read = others.map(({ v, n }) => {
    const date = to === 'date' || to === 'datetime'
    const value = plain ? date && dayFirst && yearLast(v) ? readDate(v, { sure: true, dayFirst }) : normalizeCell(years.get(v) ?? v, to) : v
    return { v, n, value, fits: plain !== undefined && (value === null || new RegExp(plain).test(value)) }
  })
  // 2 月 30 日這種看起來對、其實沒有的，由資料庫決定。
  const { rows: wrong } = await db.query<{ i: string }>('select i from unnest($1::text[]) with ordinality as u(v, i) where v is not null and not pg_input_is_valid(v, $2)', [read.map((r) => (r.fits ? r.value : null)), type])
  for (const { i } of wrong) read[Number(i) - 1]!.fits = false

  const bad = read.filter((r) => !r.fits), good = read.filter((r) => r.fits)
  const unitOf = (v: string) => { const n = to === 'number' ? readNumber(v, true) : null; return n?.money || (MONEY.test(n?.unit ?? '') ? '' : n!.unit) }
  const trimmed = good.filter((r) => unitOf(r.v) || to === 'date' && / \d/.test(r.value ?? ''))
  const count = (list: { n: number }[]) => list.reduce((sum, r) => sum + r.n, 0)
  const changed = good.filter((r) => r.value !== null && r.value !== r.v.trim())
  return {
    total: rows.reduce((sum, r) => sum + Number(r.n), 0), failing: count(bad), samples: bad.slice(0, 5).map((r) => r.v.slice(0, 40)),
    read: changed.slice(0, 3).map((r) => ({ from: r.v.slice(0, 40), to: to === 'date' ? r.value!.slice(0, 10) : r.value! })),
    units: [...new Set(trimmed.map((r) => unitOf(r.v)).filter(Boolean))].slice(0, 5), trimmed: count(trimmed),
    written: Object.fromEntries(good.map((r) => [r.v, r.value])), original: [...bad, ...trimmed].map((r) => r.v),
  }
}

/** 內容放進 SQL 裡；ALTER TABLE 不能帶參數。 */
export const inJson = (value: unknown) => `${pg.escapeLiteral(JSON.stringify(value))}::jsonb`
