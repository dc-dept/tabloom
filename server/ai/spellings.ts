import type { Filter, Table } from '../../shared/types.ts'
import { groupTotals, hasText, Params, textExpr } from '../row/rows.ts'
import type { DataQuery, Reader } from './data.ts'

// 「A4紙」「A4 紙」「Ａ４紙」看起來一樣，查「A4紙」卻只找得到一種；數字少算了，回答還是很有把握。所以由程式說出來。
// 「包含」本來就不分全形半形（rows.ts 的 hasText），剩下的是空格與橫線（DL-77、DL77）；「是」要一字不差，都會漏。

/** 只差全形、大小寫、空格或橫線的寫法，都變成同一種。 */
const loose = (sql: string) => `translate(lower(case when ${sql} is nfkc normalized then ${sql} else normalize(${sql}, NFKC) end), E'-_ \\t\\n\\r', '')`
const CHECKED = { contains: 'part', notContains: 'part', is: 'whole', isNot: 'whole', oneOf: 'whole' } as const
/** 一次最多列出幾種寫法。 */
const LISTED = 5

/** 條件裡的文字，還有哪幾種幾乎一樣的寫法沒有照著算。已經一起查的不說。 */
export async function spellingsMissed({ db, cat }: Reader, table: Table, filters: Filter[], { match }: DataQuery): Promise<string[]> {
  if (match === 'any') return []
  const said: string[] = []
  for (const f of filters.slice(0, 8)) {
    const how = CHECKED[f.op as keyof typeof CHECKED], own = table.fields.find((x) => x.name === f.field)
    if (!how || !own || !['text', 'select'].includes(own.kind) || own.lookup || own.temporary || own.formula || typeof f.value !== 'string' || !f.value.trim()) continue
    const asked = f.op === 'oneOf' ? f.value.split('、').map((v) => v.trim()).filter(Boolean) : [f.value]
    // 「AB-100」不是「AB1000」的另一種寫法：數字後面還接著數字的不算。
    const hit = (v: string, w: string) => (how === 'part' ? `strpos(${v}, ${w}) > 0 and not (${w} ~ '^[a-z0-9]*[0-9]$' and ${v} ~ (${w} || '[0-9]'))` : `${v} = ${w}`), params = new Params(), all = params.add(asked)
    const counted = how === 'part' ? hasText('v', f.value, params) : `v = any(${all}::text[])`
    const { rows } = await db.query<{ v: string }>(
      `select distinct v from (select ${textExpr(cat, table, own)} as v from ${cat.ref(table)} r) x
        where exists (select from unnest(${all}::text[]) w where ${loose('w')} <> '' and ${hit(loose('v'), loose('w'))})
          and not ${counted} and strpos(v, '、') = 0 order by v limit ${LISTED}`, params.values)
    if (!rows.length) continue
    // 別的條件也要符合，才是真的少算或多算。
    const out = f.op.startsWith('not') || f.op === 'isNot', rest = out ? filters : filters.filter((x) => x !== f)
    const { groups } = await groupTotals(db, cat, table, { match: 'all', filters: [...rest, { field: f.field, op: 'oneOf', value: rows.map((r) => r.v).join('、') }], search: '', sorts: [], by: f.field, totals: [], limit: LISTED, offset: 0 })
    if (!groups.length) continue
    const kinds = groups.map((g) => `「${g.key}」${g.count} 筆`).join('、')
    said.push(out ? `「${f.field}」還有寫成${kinds}，和「${f.value}」只差全形、大小寫、空格或橫線，沒有排除到；是同一種就一起排除，再查一次`
      : `「${f.field}」還有寫成${kinds}，和「${f.value}」只差全形、大小寫、空格或橫線，這次沒有算進去；是同一種就用 oneOf 把每一種寫法都列出來，再查一次`)
  }
  return said
}
