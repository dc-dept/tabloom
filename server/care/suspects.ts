import { createHmac, hkdfSync } from 'node:crypto'
import type { CellValue, Field, Row, Suspect, SuspectItem, Table } from '../../shared/types.ts'
import type { Catalog } from '../table/catalog.ts'
import { quote, type Db } from '../db.ts'
import type { RowHistory } from '../row/history.ts'
import { getRows, Params, valueExpr } from '../row/rows.ts'
import { slips, WINDOW_DAYS } from './slips.ts'
import { soundsLike } from '../row/sounds.ts'
import { tableOid } from '../row/trash.ts'

// 找出和其他筆不一樣、可能打錯的資料。只從資料本身看出規律，不需要先設定。
// 寧可漏掉也不要亂報：只有極少數不符合時才算可疑，多了就表示本來就是這樣。
// 全部用讀的人自己的帳號查，所以規律與筆數只依他看得到的資料。

const SAMPLE = 5_000
/** 不符合的超過這麼多筆，就不是打錯。 */
const MOST = 200
/** 同一種寫法一次最多改這麼多筆，和修改的上限相同。 */
const MOST_CHANGES = 2_000
/** 一欄的寫法超過這麼多種，就不是分類。 */
const MOST_KINDS = 3_000

const CODE = /[A-Za-z0-9]/
/** 只差這些字的本來就是不同的東西，例如一樓和二樓。 */
const APART = new Set('一二三四五六七八九十百千零〇甲乙丙丁戊東西南北中上下左右前後內外大小新舊男女日夜早晚正副')

/** 不看大小寫、全形、空格與符號時的寫法。 */
const loose = (s: string) => s.normalize('NFKC').toLowerCase().replaceAll('臺', '台').replace(/[\s\-._/()#、,]/g, '')
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', DIGITS = '0123456789'
const shapeSql = (sql: string) => `translate(${sql}, '${DIGITS}${LETTERS}${LETTERS.toLowerCase()}', '${'9'.repeat(10)}${'A'.repeat(26)}${'a'.repeat(26)}')`
const shapeOf = (s: string) => s.replace(/[0-9]/g, '9').replace(/[A-Z]/g, 'A').replace(/[a-z]/g, 'a')
/** 排好的數字裡第幾成的那一個；頭尾各兩個不看，資料少時打錯的那一筆才不會自己變成範圍。 */
const at = (sorted: number[], p: number) => sorted[Math.max(2, Math.min(sorted.length - 3, Math.floor(sorted.length * p)))]!

/** 照這個樣子重寫：補上連字號、改大小寫、把 O 當成 0。湊不起來就是 null。 */
export function fit(value: string, shape: string): string | null {
  const left = [...value.normalize('NFKC').replace(/[^A-Za-z0-9]/g, '')]
  let out = ''
  for (const want of shape) {
    if (want === '9') {
      const c = left.shift()
      const digit = c && (/\d/.test(c) ? c : ({ o: '0', i: '1', l: '1' } as Record<string, string>)[c.toLowerCase()])
      if (!digit) return null
      out += digit
    } else if (want === 'A' || want === 'a') {
      const c = left.shift()
      if (!c || !/[A-Za-z]/.test(c)) return null
      out += want === 'A' ? c.toUpperCase() : c.toLowerCase()
    } else out += want
  }
  return left.length ? null : out
}

/** 兩個寫法只差一個字，而且像是打錯。 */
export function typo(rare: string, usual: string): boolean {
  const a = [...rare], b = [...usual]
  if (Math.abs(a.length - b.length) > 1 || Math.max(a.length, b.length) < 3) return false
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  let j = 0
  while (j < Math.min(a.length, b.length) - i && a.at(-1 - j) === b.at(-1 - j)) j++
  const x = a.slice(i, a.length - j), y = b.slice(i, b.length - j)
  if ([...x, ...y].some((c) => CODE.test(c) || APART.has(c))) return false
  if (x.length === 2 && y.length === 2) return x[0] === y[1] && x[1] === y[0]
  if (x.length > 1 || y.length > 1) return false
  // 三個字的多半是人名，同音的才像打錯；其他多半是另一個人。
  return Math.min(a.length, b.length) > 3 || (x.length === 1 && y.length === 1 && soundsLike(x[0]!).includes(y[0]!))
}

type Rule = { kind: Suspect['kind']; field: Field; other?: Field; when: (p: Params) => string } & Pick<Suspect, 'usual' | 'fixed'> & {
  item?: (values: Record<string, CellValue>) => Pick<SuspectItem, 'usual' | 'fix'>
}

export class Suspects {
  readonly #db: Db
  readonly #key: Buffer
  readonly #history: RowHistory
  constructor(db: Db, secret: string, history: RowHistory) {
    this.#db = db
    this.#history = history
    this.#key = Buffer.from(hkdfSync('sha256', secret, '', 'tabloom suspects', 32))
  }

  /** 這一項的代號；內容改了就會不同，所以改過之後會重新檢查。只存代號，不存內容。 */
  #sign(database: string, ...parts: unknown[]) {
    return createHmac('sha256', this.#key).update(JSON.stringify([database, ...parts])).digest('base64url')
  }

  /** 「這是對的」：之後不再提。大家共用，免得每個人都要再看一次。 */
  async settle(target: Db, cat: Catalog, table: Table, owner: { database: string; user: string }, keys: string[], undo: boolean) {
    const oid = await tableOid(target, cat, table)
    if (undo) await this.#db.query('delete from tabloom.settled where database_id = $1 and table_oid = $2 and key = any($3)', [owner.database, oid, keys])
    else await this.#db.query('insert into tabloom.settled (database_id, table_oid, key, user_id) select $1, $2, k, $4 from unnest($3::text[]) k on conflict do nothing', [owner.database, oid, keys, owner.user])
  }

  async find(target: Db, cat: Catalog, table: Table, database: string): Promise<Suspect[]> {
    const pk = table.primaryKey
    if (!pk || !table.can.update) return []
    const fields = table.fields.filter((f) => !f.readonly && !f.lookup && !f.rollup && !f.formula && !f.via && f.name !== pk)
    const { rows: [size] } = await target.query<{ n: number }>(`select count(*)::int as n from ${cat.ref(table)}`)
    const n = size!.n
    if (n < 10) return []
    const oid = await tableOid(target, cat, table)
    const { rows: settled } = await this.#db.query<{ key: string }>('select key from tabloom.settled where database_id = $1 and table_oid = $2', [database, oid])
    const done = new Set(settled.map((s) => s.key))

    const col = (f: Field) => valueExpr(cat, table, f)
    const asText = (f: Field) => (f.kind === 'number' ? `${col(f)}::float8` : f.kind === 'date' || f.kind === 'datetime' ? `extract(epoch from ${col(f)})::float8` : f.kind === 'checkbox' || f.kind === 'multi' ? 'null' : `${col(f)}::text`)
    const { rows: sample } = await target.query<(string | number | null)[]>({
      text: `select ${fields.map(asText).join(', ') || 'null'} from ${cat.ref(table)} r ${n > SAMPLE ? `where random() < ${(SAMPLE / n).toFixed(6)}` : ''} limit ${SAMPLE * 2}`, rowMode: 'array' })
    const seen = new Map(fields.map((f, i) => [f, sample.map((r) => (r[i] === '' ? null : r[i] ?? null))]))
    const present = (f: Field) => seen.get(f)!.filter((v) => v !== null)

    const rules: Rule[] = []
    if (sample.length >= 30) {
      for (const f of fields) rules.push(...this.#rules(f, fields, seen, col))
    }
    const most = Math.min(MOST, Math.max(3, Math.floor(n / 100)))
    const found: Suspect[] = []
    const add = (s: Omit<Suspect, 'total' | 'items'>, items: SuspectItem[]) => {
      const left = items.filter((i) => !done.has(i.key))
      if (left.length) found.push({ ...s, total: left.length, items: left })
    }

    if (rules.length) {
      const params = new Params()
      const { rows: [counts] } = await target.query<number[]>({ text: `select ${rules.map((r) => `count(*) filter (where ${r.when(params)})::int`).join(', ')} from ${cat.ref(table)} r`, values: params.values, rowMode: 'array' })
      const ordered = new Set<string>()
      for (const [i, rule] of rules.entries()) {
        if (!counts![i] || counts![i]! > most) continue
        const p = new Params()
        const { rows: hits } = await target.query<{ id: string }>(`select r.${quote(pk)}::text as id from ${cat.ref(table)} r where ${rule.when(p)} order by r.${quote(pk)} limit ${MOST}`, p.values)
        const rows = await getRows(target, cat, table, hits.map((h) => h.id))
        add({ kind: rule.kind, field: rule.field.name, other: rule.other?.name, usual: rule.usual, fixed: rule.fixed }, rows.flatMap((row) => {
          // 三個日期只錯一個時，不要說兩次。
          if (rule.kind === 'order') { if (ordered.has(row.id!)) return []; ordered.add(row.id!) }
          // 數字依哪一欄分開比，會隨著別筆改好而變；決定過的不能因此又跑出來。
          const other = rule.kind === 'order' ? rule.other : undefined
          return [{ key: this.#sign(database, rule.kind, rule.field.name, other?.name, row.id, row.values[rule.field.name], other && row.values[other.name]), rows: [row], ids: [row.id!], ...rule.item?.(row.values) }]
        }))
      }
    }

    for (const f of fields.filter((x) => x.kind === 'text' || x.kind === 'select')) {
      const values = present(f) as string[]
      if (values.length < 10) continue
      const kinds = new Set(values).size / values.length
      if (f.kind === 'text' && kinds > 0.995) {
        // 幾乎每一筆都不同，少數一樣的可能是同一筆登記了兩次。
        // 先只用整理過的寫法算出代號來找，絕大多數的表格到這裡就知道沒有重複，不必整理每一組有哪幾筆。
        const same = `lower(translate(case when ${col(f)} is nfkc normalized then ${col(f)} else normalize(${col(f)}, NFKC) end, E' \\t\\n\\x0b\\f\\r\\u1680\\u2028\\u2029_./()#-', ''))`, code = `hashtextextended(${same}, 0)`
        const { rows: twice } = await target.query<{ h: string }>(
          `select ${code}::text as h from ${cat.ref(table)} r where ${col(f)} <> '' group by ${code} having count(*) > 1 and ${code} <> hashtextextended('', 0) limit ${most + 1}`)
        if (!twice.length || twice.length > most) continue
        const { rows: groups } = await target.query<{ ids: string[] }>(
          `select array_agg(r.${quote(pk)}::text order by r.${quote(pk)}) as ids from ${cat.ref(table)} r where ${col(f)} <> '' and ${code} = any($1::bigint[]) group by ${same} having count(*) > 1 order by 1`, [twice.map((t) => t.h)])
        if (groups.some((g) => g.ids.length > 5)) continue
        const rows = new Map((await getRows(target, cat, table, groups.flatMap((g) => g.ids))).map((r) => [r.id, r]))
        add({ kind: 'repeat', field: f.name }, groups.map(({ ids }) => ({ key: this.#sign(database, 'repeat', f.name, ids, ids.map((id) => rows.get(id)?.values[f.name])), rows: ids.flatMap((id) => rows.get(id) ?? []), ids })))
      } else if (kinds < 0.5) {
        const { rows: list } = await target.query<{ v: string; n: number }>(`select ${col(f)}::text as v, count(*)::int as n from ${cat.ref(table)} r where ${col(f)}::text <> '' group by 1 order by 2 desc, 1 limit ${MOST_KINDS + 1}`)
        if (list.length > MOST_KINDS) continue
        const items: SuspectItem[] = []
        for (const { from, to } of spellings(list)) {
          const key = this.#sign(database, 'spelling', f.name, from.v, to.v)
          if (done.has(key)) continue
          const { rows: hits } = await target.query<{ id: string }>(`select r.${quote(pk)}::text as id from ${cat.ref(table)} r where ${col(f)}::text = $1 order by r.${quote(pk)} limit ${MOST_CHANGES}`, [from.v])
          items.push({ key, rows: await getRows(target, cat, table, hits.slice(0, 3).map((h) => h.id)), ids: hits.map((h) => h.id), fix: { field: f.name, value: to.v, sure: true }, from: from.v, count: to.n })
          if (items.length >= MOST) break
        }
        add({ kind: 'spelling', field: f.name }, items)
      }
    }
    await this.#slips(target, cat, table, database, { n, fields, seen, rules, found, add })
    return found
  }

  /** 只看內容看不出來、要看怎麼改的才知道的。已經因為別的原因列出來的不再說一次。 */
  async #slips(target: Db, cat: Catalog, table: Table, database: string, { n, fields, seen, rules, found, add }: {
    n: number; fields: Field[]; seen: Map<Field, (string | number | null)[]>; rules: Rule[]; found: Suspect[]; add: (s: Omit<Suspect, 'total' | 'items'>, items: SuspectItem[]) => void
  }) {
    const spans = await this.#history.lately(target, cat, table, database, WINDOW_DAYS)
    if (!spans.length) return
    const rows = new Map((await getRows(target, cat, table, spans.map((s) => s.row))).map((r): [string, Row] => [r.id!, r]))
    const blank = (f: Field) => { const all = seen.get(f)!; return all.length ? all.filter((v) => v === null).length / all.length : 1 }
    const usual = (f: Field, row: Row, value: CellValue) => rules.find((r) => r.kind === 'number' && r.field === f)?.item?.({ ...row.values, [f.name]: value }).usual
    // 清空的說得出原本是什麼，比「沒有填」清楚，所以留著它，拿掉另一個。
    const listed = new Set(found.flatMap((s) => s.kind === 'blank' ? [] : s.items.flatMap((i) => i.ids.map((id) => JSON.stringify([s.field, id])))))
    for (const { kind, field, items } of slips({ n, fields, spans, rows, blank, usual, now: Date.now() })) {
      add({ kind, field: field.name }, items.filter((i) => kind === 'tug' || !listed.has(JSON.stringify([field.name, i.row.id]))).slice(0, MOST).map(({ row, past }) => {
        const id = row.id!, now = row.values[field.name] ?? null, first = past[0]
        // 清空、漏填的代號和「沒有填」相同，標過「這是對的」就都不再提。
        const key = kind === 'missing' || kind === 'cleared' ? this.#sign(database, 'blank', field.name, undefined, id, now, undefined) : this.#sign(database, kind, field.name, id, first!.before, past.map((p) => [p.after, p.at]))
        const back = kind === 'cleared' || kind === 'zeros' ? String(first!.before) : null, label = back === null ? undefined : first!.labels[back]
        return { key, rows: [row], ids: [id], ...(past.length && { past }), ...(back !== null && { fix: { field: field.name, value: back, sure: kind === 'cleared', ...(label && { label }) } }) }
      }))
    }
    const told = new Set(found.flatMap((s) => (s.kind === 'cleared' || s.kind === 'missing' ? s.items.map((i) => i.key) : [])))
    for (const s of found) if (s.kind === 'blank') { s.items = s.items.filter((i) => !told.has(i.key)); s.total = s.items.length }
    found.splice(0, found.length, ...found.filter((s) => s.items.length))
  }

  /** 從抽樣看出這一欄平常是什麼樣子。 */
  #rules(f: Field, fields: Field[], seen: Map<Field, (string | number | null)[]>, col: (f: Field) => string): Rule[] {
    const all = seen.get(f)!, values = all.filter((v) => v !== null)
    const rules: Rule[] = []
    const c = col(f)
    const text = !['number', 'date', 'datetime', 'link'].includes(f.kind)
    if (f.kind !== 'checkbox' && f.kind !== 'multi' && f.kind !== 'longtext' && f.kind !== 'image' && f.kind !== 'file' && all.length >= 50 && values.length / all.length > 0.985) {
      rules.push({ kind: 'blank', field: f, when: () => (text ? `coalesce(${c}::text, '') = ''` : `${c} is null`) })
    }
    if (values.length < 30) return rules
    if (f.kind === 'number') rules.push(...numberRules(f, fields, seen, col))
    if (f.kind === 'date' || f.kind === 'datetime') {
      const sorted = (values as number[]).toSorted((a, b) => a - b), year = 365.25 * 86_400
      const [low, high] = [at(sorted, 0.01), at(sorted, 0.99)], room = Math.max(10 * year, 2 * (high - low))
      const day = (s: number) => new Date(s * 1000).toISOString().slice(0, 10)
      const usual: [string, string] = [day(low), day(high)]
      rules.push({ kind: 'date', field: f, usual, when: (p) => `(${c} < to_timestamp(${p.add(low - room)}::float8)::date or ${c} > to_timestamp(${p.add(high + room)}::float8)::date)`, item: (v) => {
        // 民國年直接當成西元年。
        const [y, rest] = [Number(String(v[f.name]).slice(0, 4)), String(v[f.name]).slice(4)]
        const roc = f.kind === 'date' && y < 200 ? `${y + 1911}${rest}` : null
        return roc && Date.parse(roc) / 1000 > low - room && Date.parse(roc) / 1000 < high + room ? { fix: { field: f.name, value: roc, sure: false } } : {}
      } })
      for (const g of fields.slice(fields.indexOf(f) + 1).filter((x) => x.kind === f.kind)) {
        const both = all.flatMap((v, i) => { const w = seen.get(g)![i]; return v !== null && w !== null && w !== undefined ? [Number(w) - Number(v)] : [] })
        if (both.length < 30) continue
        const after = both.filter((d) => d >= 0).length / both.length
        const [first, last] = after >= 0.99 ? [f, g] : after <= 0.01 || both.filter((d) => d > 0).length / both.length <= 0.01 ? [g, f] : []
        if (first && last) rules.push({ kind: 'order', field: last, other: first, when: () => `${col(last)} < ${col(first)}` })
      }
    }
    if (f.kind === 'text') {
      const tally = (of: (s: string) => string) => { const m = new Map<string, number>(); for (const v of values as string[]) m.set(of(v), (m.get(of(v)) ?? 0) + 1); return [...m].filter(([, k]) => k / values.length >= 0.02).sort((a, b) => b[1] - a[1]) }
      const covers = (list: [string, number][]) => list.length > 0 && list.length <= 3 && values.length - list.reduce((s, [, k]) => s + k, 0) <= Math.max(Math.min(2, values.length / 50), values.length * 0.005) && list.every(([s]) => s.includes('9') && /^[\x20-\x7e]+$/.test(s))
      const exact = tally(shapeOf), run = tally((v) => shapeOf(v).replace(/9+/g, '9'))
      const [shapes, sql] = covers(exact) ? [exact, shapeSql(c)] : covers(run) ? [run, `regexp_replace(${shapeSql(c)}, '9+', '9', 'g')`] : []
      if (shapes && sql) {
        const names = shapes.map(([s]) => s)
        const example = (values as string[]).find((v) => shapeOf(v) === names[0] || shapeOf(v).replace(/9+/g, '9') === names[0])!
        rules.push({ kind: 'shape', field: f, usual: [example, example], fixed: shapes === exact, when: (p) => `${c} <> '' and ${sql} <> all(${p.add(names)})`, item: (v) => {
          const typed = String(v[f.name])
          const fits = shapes === exact ? [...new Set(names.flatMap((s) => fit(typed, s) ?? []))] : [typed.normalize('NFKC').replace(/\s/g, '').toUpperCase()].filter((x) => x !== typed && names.includes(shapeOf(x).replace(/9+/g, '9')))
          return fits.length === 1 ? { fix: { field: f.name, value: fits[0]!, sure: true } } : {}
        } })
      }
    }
    return rules
  }
}

/** 數字和同一類的差很多，多半是多打或少打一個零。 */
function numberRules(f: Field, fields: Field[], seen: Map<Field, (string | number | null)[]>, col: (f: Field) => string): Rule[] {
  const all = seen.get(f)! as (number | null)[]
  const range = (list: number[]) => {
    const s = list.toSorted((a, b) => a - b)
    const mid = at(s, 0.5), low = at(s, 0.02), high = at(s, 0.98)
    if (mid <= 0 || low < 0) return null
    return { low, high, over: high * Math.max(4, high / mid), under: low / mid > 0.3 ? low / 4 : null }
  }
  const values = all.filter((v): v is number => v !== null)
  const whole = range(values)
  if (!whole) return []
  // 依分類看時，每一類的範圍要明顯比全部小，才值得分開看。
  const spread = (r: { low: number; high: number }) => Math.log((r.high + 1) / (r.low + 1))
  const groups = fields.filter((g) => (g.kind === 'select' || g.kind === 'text') && g !== f).flatMap((g) => {
    const by = new Map<string, number[]>()
    seen.get(g)!.forEach((k, i) => { const v = all[i]; if (k !== null && v !== null && v !== undefined) by.set(String(k), [...(by.get(String(k)) ?? []), v]) })
    if (by.size < 2 || by.size > 60) return []
    const ranges = [...by].flatMap(([k, list]) => { const r = list.length >= 30 ? range(list) : null; return r ? [{ k, ...r, n: list.length }] : [] })
    if (ranges.reduce((s, r) => s + r.n, 0) < values.length * 0.8) return []
    return [{ g, ranges, size: ranges.reduce((s, r) => s + spread(r) * r.n, 0) / ranges.reduce((s, r) => s + r.n, 0) }]
  }).sort((a, b) => a.size - b.size)
  const best = groups[0] && groups[0].size < spread(whole) * 0.6 ? groups[0] : null
  const c = col(f), text = (n: number) => String(Number(n.toPrecision(6)))
  const bad = (r: typeof whole, p: Params) => `(${c} < 0 or ${c} > ${p.add(r.over)}::numeric${r.under === null ? '' : ` or (${c} < ${p.add(r.under)}::numeric and ${c} > 0)`})`
  const rangeFor = (v: Record<string, CellValue>) => best?.ranges.find((r) => r.k === v[best.g.name]) ?? whole
  return [{
    kind: 'number', field: f, other: best?.g, usual: [text(whole.low), text(whole.high)],
    when: (p) => (best ? `case ${col(best.g)}::text ${best.ranges.map((r) => `when ${p.add(r.k)} then ${bad(r, p)}`).join(' ')} else ${bad(whole, p)} end` : bad(whole, p)),
    item: (v) => {
      const r = rangeFor(v), x = Number(v[f.name])
      const guess = x < 0 ? [-x] : x > r.over ? [x / 10, x / 100, x / 1000] : [x * 10, x * 100, x * 1000]
      const near = guess.find((g) => g >= r.low * 0.8 && g <= r.high * 1.25)
      return { usual: [text(r.low), text(r.high)], ...(near !== undefined && { fix: { field: f.name, value: text(near), sure: false } }) }
    },
  }]
}

/** 同一個東西的不同寫法；to 是比較多人用的那一種。 */
export function spellings(list: { v: string; n: number }[]) {
  const pairs: { from: { v: string; n: number }; to: { v: string; n: number } }[] = []
  const groups = new Map<string, typeof list>()
  for (const x of list) groups.set(loose(x.v), [...(groups.get(loose(x.v)) ?? []), x])
  for (const [key, same] of groups) if (key) for (const from of same.slice(1)) pairs.push({ from, to: same[0]! })
  const taken = new Set(pairs.map((p) => p.from.v))
  const usual = list.filter((x) => x.n >= 20).slice(0, 500)
  for (const from of list) {
    if (from.n > 3 || taken.has(from.v)) continue
    const to = usual.find((x) => x.n >= from.n * 20 && typo(loose(from.v), loose(x.v)))
    if (to) pairs.push({ from, to })
  }
  return pairs
}
