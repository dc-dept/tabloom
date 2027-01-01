import type { Heard, MeasureItem, Word } from '../../shared/measure/api.ts'
import { piecesIn, type Condition, type Scope } from '../../shared/measure/recipe.ts'
import { canChart, type Clock, type Field } from '../../shared/types.ts'
import { dates, escape, pattern, shift, Text, USED } from '../ask/askWords.ts'
import { leftovers } from '../ask/askRules.ts'
import { quote, type Db } from '../db.ts'
import type { Catalog } from '../table/catalog.ts'

// 從一句話聽出問的是哪一個算法、哪一段時間、要怎麼分。全部照規則，不問 AI，所以同一句話誰問都一樣；
// 沒有用到的字都列出來，不猜。

const EVERY = { 天: 'day', 日: 'day', 週: 'week', 周: 'week', 星期: 'week', 月: 'month', 個月: 'month', 季: 'quarter', 年: 'year' } as const
const LONG = 200

/** 每一張用到的表都有的欄位，才能拿來篩選或分組。 */
function shared(cat: Catalog, m: MeasureItem): Field[] {
  const [first, ...rest] = piecesIn(m.recipe).map((p) => cat.table(p.table).fields)
  return first!.filter((f) => !f.primaryKey && f.kind !== 'masked' && rest.every((fields) => fields.some((x) => x.name === f.name && x.kind === f.kind && x.linkTable === f.linkTable)))
}

export async function heard(db: Db, cat: Catalog, { measures, words }: { measures: MeasureItem[]; words: Word[] }, question: string, clock: Clock): Promise<Omit<Heard, 'result'> | null> {
  const t = new Text(question.normalize('NFKC'))
  const known = measures.filter((m) => m.n && !m.broken)
  // 最長的先比；一樣長時用大家的。
  const names = [...known.flatMap((m) => [m.name, ...m.also].map((said) => ({ said, m, own: false, filters: [] as Condition[] }))),
    ...words.filter((w) => w.sure).flatMap((w) => { const m = known.find((x) => x.id === w.measure); return m ? [{ said: w.word, m, own: true, filters: w.filters }] : [] })].toSorted((a, b) => b.said.length - a.said.length || Number(a.own) - Number(b.own))
  const hit = names.find((n) => pattern(n.said)?.test(t.rest))
  if (!hit) return null
  t.take(hit.said)
  const { m } = hit, fields = shared(cat, m), dated = piecesIn(m.recipe).every((p) => p.date !== undefined)
  const scope: Scope = {}, unsure: string[] = [], filters = [...hit.filters]
  if (dated) for (const h of t.eat(/(?:每一?個?|各個?|逐|按|依)(天|日|週|周|星期|月|季|年)(?:份|度)?(?:各|分)?/)) scope.by ??= { every: EVERY[h.m[1] as keyof typeof EVERY] }
  for (const f of fields.toSorted((a, b) => b.name.length - a.name.length)) {
    if (!canChart(f.kind) && f.kind !== 'multi' && f.kind !== 'links') continue
    for (const _ of t.eat(new RegExp(`(?:每一?[個位名家項種張台件]?|各個?|按照?|依照?)${escape(f.name)}(?:分|各)?`, 'i'))) if (scope.by) unsure.push(f.name); else scope.by = { field: f.name }
  }
  const [when, ...others] = dates(t, clock.today)
  if (when && dated) { if (when.lo !== undefined) scope.from = when.lo; if (when.hi !== undefined) scope.until = shift(when.hi, 1) } else if (when) unsure.push(when.label)
  unsure.push(...others.map((w) => w.label))
  for (const f of fields) {
    const values = f.kind === 'select' ? f.options! : f.kind === 'text' || f.kind === 'link' ? await said(db, cat, m.recipe.first.table, f, t.rest) : []
    const value = values.filter((v) => v.length > 1).toSorted((a, b) => b.length - a.length).find((v) => pattern(v)?.test(t.rest))
    if (value === undefined) continue
    t.take(value); t.eat(new RegExp(`${escape(f.name)}(?:是|為|:)?(?=\u0000)|(?<=\u0000)的?${escape(f.name)}`, 'i'))
    filters.push({ field: f.name, op: 'is', value })
  }
  if (filters.length) scope.filters = filters
  unsure.push(...leftovers(t.rest))
  return { id: m.id, name: m.name, said: hit.said, own: hit.own, scope, unsure: [...new Set(unsure)], text: m.text, unit: m.unit, ...(m.recipe.percent && { percent: true as const }) }
}

/** 問題裡提到的內容，例如客戶的名稱；用他自己的權限找。 */
async function said(db: Db, cat: Catalog, name: string, f: Field, question: string): Promise<string[]> {
  const source = f.kind === 'link' ? cat.tables.find((t) => t.name === f.linkTable) : cat.table(name), column = f.kind === 'link' ? source?.labelField : f.name
  const field = source?.fields.find((x) => x.name === column)
  if (!source || !field || field.kind !== 'text' || field.lookup || field.formula || field.rollup || field.cell || source.unnamed) return []
  const { rows } = await db.query<{ v: string }>(`select distinct v from (select ${quote(field.name)}::text as v from ${cat.ref(source)}) x where length(v) between 2 and ${LONG} and strpos(lower($1), lower(v)) > 0 order by v limit 20`, [question.replaceAll(USED, ' ').slice(0, 1000)])
  return rows.map((r) => r.v)
}
