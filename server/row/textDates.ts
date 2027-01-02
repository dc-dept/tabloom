import type { Field, Filter, Table } from '../../shared/types.ts'
import type { Db } from '../db.ts'
import { UserError } from '../errors.ts'

// 從 Excel 匯進來的日期常是文字，西元和民國混著寫：「2026/3/5」「2026-03-05」「115/3/5」「115.03.05」「民國115年3月5日」。
// 照文字的先後比會錯，所以比早晚、依月份分組時先讀成日期；不改資料，欄位仍然是文字。

const clean = (sql: string) => `translate(normalize((${sql})::text, NFKC), E' \\t\\r\\n', '')`
/** 年、月、日；後面可以跟著時間。三位數的年是民國；兩位數的猜不出來，前面寫著民國才算。 */
const SHAPE = `'^(?:西元)?(民國)?([12][0-9]{3}|1[0-9]{2}|[1-9][0-9])(?:年|[-/.])(0?[1-9]|1[0-2])(?:月|[-/.])(0?[1-9]|[12][0-9]|3[01])日?(?:T?[0-9]{1,2}:.*)?$'`
const START = `make_date(m[2]::int + case when length(m[2]) < 4 then 1911 else 0 end, m[3]::int, 1)`
/** 沒有 2 月 30 日這一天的，當成讀不懂，不能讓整個查詢失敗。 */
const READ = `case when m is null or (length(m[2]) = 2 and m[1] is null) or (length(m[2]) = 4 and m[1] is not null) then null when m[4]::int <= extract(day from ${START} + interval '1 month -1 day') then ${START} + (m[4]::int - 1) end`

/** 把這段文字讀成日期的 SQL；讀不懂的是空白。 */
export const textDateSql = (sql: string) => `(select ${READ} from regexp_match(${clean(sql)}, ${SHAPE}) m)`

const ORDER: Filter['op'][] = ['gt', 'gte', 'lt', 'lte']
type Asked = { field: string; op: Filter['op']; value?: string | number | boolean; than?: string }

/** 拿文字欄位比早晚、依月份分組時，換成讀成日期的欄位。text 是一個欄位的文字，rows 是這張表看得到的每一列。 */
export async function readDates<F extends Asked, G extends { field: string; every?: string }>(db: Db, table: Table, filters: F[], groupBy: G | undefined, { rows, text }: { rows: string; text: (f: Field) => string }) {
  const added = new Map<string, Field>(), cautions: string[] = []
  const swap = async (name: string, /** 沒有時，讀不懂就照原本的文字。 */ op?: string) => {
    const f = table.fields.find((x) => x.name === name)
    if (f?.kind !== 'text') return name
    if (!added.has(name)) {
      const { rows: [r] } = await db.query<{ good: number; roc: number; bad: number; like: string | null }>(
        `select count(d)::int as good, count(*) filter (where d is not null and length(y) < 4)::int as roc, count(*) filter (where d is null)::int as bad, min(v) filter (where d is null) as like
           from (select ${text(f)}::text as v ${rows}) x left join lateral (select ${READ} as d, m[2] as y from regexp_match(${clean('v')}, ${SHAPE}) m) p on true where btrim(v) <> ''`)
      if (r!.good <= r!.bad && op === undefined) return name
      if (r!.good <= r!.bad) throw new UserError(`「${name}」是文字${r!.like === null ? '' : `，多半不是完整的日期（例如「${r!.like}」）`}，不能用 ${op}。`)
      added.set(name, { name: `${name}（讀成日期）`, kind: 'date', pgType: 'date', temporary: true, primaryKey: false, readonly: true, required: false, dated: name })
      if (r!.roc) cautions.push(`「${name}」有 ${r!.roc} 筆寫的是民國年，已經換成西元年再比`)
      if (r!.bad) cautions.push(`「${name}」有 ${r!.bad} 筆讀不出日期（例如「${r!.like}」），沒有算進去`)
    }
    return added.get(name)!.name
  }
  const changed: F[] = []
  for (const f of filters) changed.push(ORDER.includes(f.op) && f.than === undefined ? { ...f, field: await swap(f.field, f.op) } : f)
  const by = groupBy?.every ? { ...groupBy, field: await swap(groupBy.field) } : groupBy
  return { table: added.size ? { ...table, fields: [...table.fields, ...added.values()] } : table, filters: changed, groupBy: by, cautions }
}
