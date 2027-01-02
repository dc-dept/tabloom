import pg from 'pg'
import type { Field, Table, Total } from '../../shared/types.ts'
import type { Db } from '../db.ts'
import { UserError } from '../errors.ts'

// 從 Excel 匯進來的金額、數量、重量常是文字：「1,200 元」「NT$900」「(8,050)」「1.5kg」。
// 這裡把它們讀成數字再算，單位與讀不懂的一定說出來；不改資料，欄位仍然是文字。

/** 去掉空白、全形換半形、小寫，才比對。 */
const clean = (sql: string) => `translate(lower(normalize((${sql})::text, NFKC)), E'\\u2212 \\t\\r\\n', '-')`
/** 括號、負號、幣別、負號、數字、小數、單位、括號。千分位要剛好三位；0 開頭的（電話、代號）不是數量。 */
const SHAPE = `'^(\\(?)(-?)(nt\\$|us\\$|ntd|twd|usd|rmb|\\$|¥|€)?(-?)([1-9][0-9]{0,2}(?:,[0-9]{3})+|0|[1-9][0-9]*)(\\.[0-9]+)?([^-0-9().,$]{0,8})(\\)?)$'`
const READ = `(m is not null and (m[1] = '(') = (m[8] = ')'))`

/** 換算得過去的單位：都換成這次出現的裡面最小的那一種。 */
const FAMILIES: Record<string, number>[] = [
  { mg: 0.001, 毫克: 0.001, g: 1, 克: 1, 公克: 1, kg: 1000, 公斤: 1000, 噸: 1_000_000, 公噸: 1_000_000 },
  { mm: 1, 毫米: 1, 公厘: 1, cm: 10, 公分: 10, m: 1000, 公尺: 1000, 米: 1000, km: 1_000_000, 公里: 1_000_000 },
  { ml: 1, cc: 1, 毫升: 1, l: 1000, 公升: 1000 },
  { 元: 1, 千: 1000, 千元: 1000, 萬: 10_000, 萬元: 10_000, 百萬: 1_000_000, 百萬元: 1_000_000, 億: 100_000_000, 億元: 100_000_000 },
]
const LOCAL = ['nt$', 'ntd', 'twd', '$'], FOREIGN = ['us$', 'usd', 'rmb', '¥', '€', '美元', '美金', '人民幣', '日圓', '日幣', '歐元']
/** 幣別與單位合成一個說法；「NT$」「圓」「塊」都是元。 */
const unitOf = (before: string | null, after: string) => {
  if (before && FOREIGN.includes(before)) return before + after
  const unit = ['圓', '塊', '元整', '元正', 'ntd', 'twd', '新台幣', '台幣'].includes(after) ? '元' : after
  return before && LOCAL.includes(before) && !unit.endsWith('元') ? `${unit}元` : unit
}
const isForeign = (unit: string) => FOREIGN.some((f) => unit.startsWith(f))

export type Amount = NonNullable<Field['amount']>

/** 把這段文字讀成數字的 SQL；讀不懂的是空白。 */
export const amountSql = (sql: string, { times }: Amount) => `(select case when ${READ} then
  (case when '-' in (m[2], m[4]) or m[1] = '(' then -1 else 1 end) * (replace(m[5], ',', '') || coalesce(m[6], ''))::numeric${times.length ? ` * case ${times.map(([before, after, n]) => `when coalesce(m[3], '') = ${pg.escapeLiteral(before)} and m[7] = ${pg.escapeLiteral(after)} then ${n}`).join(' ')} else 1 end` : ''} end
  from regexp_match(${clean(sql)}, ${SHAPE}) m)`

/** 符合條件的那些列，與一個欄位的文字；由 rows.ts 的 selection 組出來，這裡才不必反過來用它。 */
export type Chosen = () => { from: string; values: unknown[]; text: (f: Field) => string }
interface Wanted { field: string; op: Total }
const COUNTED: Total[] = ['filled', 'empty']

/**
 * 合計裡的文字欄位換成讀成數字的欄位。單位混在一起、換算不過去的直接擋下；其他的都說出來。
 */
export async function readAmounts(db: Db, table: Table, totals: Wanted[], make: Chosen) {
  const added: Field[] = [], cautions: string[] = [], wanted: (Wanted & { as?: string })[] = []
  for (const t of totals) {
    const f = table.fields.find((x) => x.name === t.field)
    if (f?.kind !== 'text' || COUNTED.includes(t.op) || t.op === 'checked') { wanted.push(t); continue }
    const name = `${f.name}（讀成數字）`
    if (!added.some((x) => x.name === name)) {
      const { from, values, text } = make()
      const { rows } = await db.query<{ ok: boolean; before: string | null; after: string | null; n: number; like: string }>(
        `select ${READ} as ok, case when ${READ} then m[3] end as before, case when ${READ} then m[7] end as after, count(*)::int as n, min(v) as like
           from (select ${text(f)}::text as v ${from}) x left join lateral regexp_match(${clean('v')}, ${SHAPE}) m on true where btrim(v) <> '' group by 1, 2, 3 order by n desc`, values)
      const good = rows.filter((r) => r.ok), bad = rows.filter((r) => !r.ok), count = (list: typeof rows) => list.reduce((s, r) => s + r.n, 0)
      if (rows.length && count(good) <= count(bad)) throw new UserError(`「${f.name}」是文字，多半不是數字（例如「${bad[0]!.like}」），不能算 ${t.op}，可以用：filled、empty。`)
      const units = new Map<string, number>()
      for (const r of good) { const u = unitOf(r.before, r.after!); units.set(u, (units.get(u) ?? 0) + r.n) }
      const list = [...units.keys()], said = [...units].map(([u, n]) => `${u ? `「${u}」` : '沒寫單位的'} ${n} 筆`).join('、')
      const family = FAMILIES.find((x) => list.some((u) => u in x)), all = !!family && list.every((u) => u in family)
      const sized = (u: string) => FAMILIES.some((x) => u in x) && u !== '元'
      if (list.length > 1 && !all && list.some((u) => sized(u) || isForeign(u))) throw new UserError(`「${f.name}」的單位混在一起：${said}，不能直接加或比。用 filters 一種一種分開算，或說出算不出來的原因。`)
      const least = all ? list.toSorted((a, b) => family[a]! - family[b]!)[0]! : list.length === 1 ? list[0]! : ''
      const times = all ? good.flatMap((r): Amount['times'] => { const n = family[unitOf(r.before, r.after!)]! / family[least]!; return n === 1 ? [] : [[r.before ?? '', r.after!, n]] }) : []
      // 「元」和沒寫的混著很常見，說一聲就好；其他的可能根本是不同的東西。
      const money = !all && list.every((u) => u === '元' || u === ''), unit = money && list.includes('元') ? '元' : least
      cautions.push(...[
        times.length && `「${f.name}」的單位有${said}，已經都換算成「${least}」再算`,
        !all && list.length > 1 && !money && `「${f.name}」的單位不一樣：${said}，這次把數字直接加在一起；不是同一種東西就要分開算`,
        bad.length && `「${f.name}」有 ${count(bad)} 筆讀不出數字（例如「${bad[0]!.like}」），沒有算進去`,
      ].filter((x) => typeof x === 'string'))
      added.push({ name, kind: 'number', pgType: 'numeric', temporary: true, primaryKey: false, readonly: true, required: false, amount: { of: f.name, times }, ...(unit && { look: { unit } }) })
    }
    wanted.push({ field: name, op: t.op, as: f.name })
  }
  return { table: added.length ? { ...table, fields: [...table.fields, ...added] } : table, totals: wanted, cautions }
}

const SUMMED = `'^(.{0,10}(小計|合計|總計|總和|加總)|(sub|grand)?[ ]?total)$'`
/** 從 Excel 帶進來的小計、合計列會被再加一次；有的話說出來。 */
export async function summedRows(db: Db, table: Table, make: Chosen) {
  const texts = table.fields.filter((f) => (f.kind === 'text' || f.kind === 'select') && !f.lookup && !f.temporary && !f.formula)
  if (!texts.length) return []
  const { from, values, text } = make(), cells = texts.map((f) => `${text(f)}::text`).join(', ')
  // 先用很快的比對擋掉絕大多數的列；每一列都仔細看的話，百萬筆要十幾秒。
  const { rows: [r] } = await db.query<{ n: number; whole: number; like: string | null }>(
    `select count(v)::int as n, count(*)::int as whole, min(v) as like from (select case when concat_ws(' ', ${cells}) collate "C" like any(array['%計%', '%總和%', '%加總%', '%otal%', '%OTAL%'])
       then (select btrim(c) from unnest(array[${cells}]) c where length(c) < 16 and lower(btrim(c)) ~ ${SUMMED} limit 1) end as v ${from}) x`, values)
  // 全部都是合計列時，問的就是合計。
  return r!.n && r!.n < r!.whole ? [`有 ${r!.n} 筆看起來是小計或合計（例如「${r!.like}」），和明細一起算就重複了；要的是明細就用 filters 排除這幾筆再算一次`] : []
}
