import { searchTerms, type Field, type Filter, type FindResult, type Narrowing, type Table } from '../../shared/types.ts'
import type { Catalog } from '../table/catalog.ts'
import { quote, type Db } from '../db.ts'
import { getRows, groupKey, labelOf, Params, likePattern, searchSql, selection, textExpr, valueExpr, type RowQuery, type Viewer } from './rows.ts'
import { soundsLike } from './sounds.ts'

// 在大量資料裡找東西：一次找遍每張表，以及結果太多時該用哪個條件縮小範圍。
// 都用讀的人自己的帳號查詢，所以看不到的表格與資料不會出現，也不會算進筆數。

/** 每張表列出最像的幾筆。 */
const SHOWN = 5
/** 同時查幾張表；每個人的連線有限，不能全部一起查。 */
const TOGETHER = 3
/** 超過這麼久就先回覆找到的，並說出哪幾張表還沒找。 */
const PATIENCE = 8_000

type Found = Omit<FindResult['tables'][number], 'mentions'> & { rank: number }

/** 一個詞符合一筆資料的 SQL；null 表示這張表不可能有。 */
type Match = (term: string, params: Params) => string | null

const orAll = (parts: (string | null)[]) => parts.filter((p) => p !== null).join(' or ') || null

export async function findEverywhere(db: Db, cat: Catalog, typed: string, near: boolean, isGone: () => boolean = () => false): Promise<FindResult> {
  // 輸入法常打出全形的數字與空白。
  const text = typed.normalize('NFKC').trim()
  const terms = [...new Set(searchTerms(text))]
  const has = (name: string, term: string) => name.toLowerCase().includes(term.toLowerCase())
  const result: FindResult = { how: 'exact', tables: [], named: [], fewer: [], maybe: [], unfinished: [] }
  if (!terms.length) return result
  result.named = cat.tables.filter((t) => terms.every((term) => has(t.name, term))).map((t) => t.name)

  let found: Found[] = []
  const end = Date.now() + PATIENCE
  const late = new Set<string>()
  /** 依序看每張表，幾張同時進行。 */
  const each = async <T>(run: (table: Table) => Promise<T | null>) => {
    const left = [...cat.tables], out: T[] = []
    await Promise.all(Array.from({ length: TOGETHER }, async () => {
      for (let t = left.shift(); t && !isGone(); t = left.shift()) {
        if (Date.now() > end) { late.add(t.name); continue }
        // 一張表出錯不影響其他張，但要說出來，不能當成沒有。
        const r = await run(t).catch(() => { late.add(t.name); return null })
        if (r !== null) out.push(r)
      }
    }))
    return out
  }
  const exact = (table: Table): Match => (term, params) => orAll(searchable(table).map((f) => searchSql(cat, table, f, term, params)))
  /** 名稱在別張表的不比對，因為那張表自己就會找到；否則每一筆提到它的都會列出來。 */
  const similar = (like: typeof soundsAlike) => (table: Table): Match => (term, params) => {
    const short = searchable(table).filter(isShort)
    // 只有一個詞、而且剛才每張表都確定沒有完全符合的，就不必再比一次。
    const known = !near && terms.length === 1 && !late.size
    return orAll([known ? null : exact(table)(term, params), short.length ? like(joined(short.map((f) => textExpr(cat, table, f))), term, params) : null])
  }

  if (!near) {
    found = await each(async (table) => {
      const all = await search(db, cat, table, terms, exact(table))
      if (all) return { ...all, search: terms.join(' ') }
      // 「王小明 分機」的分機是在說欄位，「廠商 永昌」的廠商是在說表格：其他的詞符合就好。
      const rest = terms.filter((term) => !has(table.name, term) && !table.fields.some((f) => has(f.name, term)))
      if (!rest.length || rest.length === terms.length) return null
      const some = await search(db, cat, table, rest, exact(table))
      return some && { ...some, rank: some.rank + 0.5, search: rest.join(' ') }
    })
  }
  if (!found.length && !isGone()) {
    result.how = 'near'
    // 先找聽起來一樣、只差符號的；沒有才放寬到差一個字，否則真正要找的會被淹沒。
    for (const like of [soundsAlike, oneOff]) {
      if (found.length) break
      found = await each(async (table) => {
        const some = await search(db, cat, table, terms, similar(like)(table))
        return some && { ...some, search: null }
      })
    }
    if (!found.length && terms.length > 1) {
      // 少看一個詞就有的話，直接列出來，並說出沒用到哪個詞；不只一種可能時讓人自己選。
      for (const without of terms.slice(0, 5).keys()) {
        const rest = terms.toSpliced(without, 1)
        if (!rest.length) break
        const total = (await each((table) => search(db, cat, table, rest, exact(table), true))).reduce((n, f) => n + f.total, 0)
        if (total) result.fewer.push({ without, total })
      }
      if (result.fewer.length === 1) {
        const { without } = result.fewer[0]!
        const rest = terms.toSpliced(without, 1)
        result.how = 'fewer'
        found = await each(async (table) => { const some = await search(db, cat, table, rest, exact(table)); return some && { ...some, search: rest.join(' ') } })
        result.maybe = meant(cat, terms[without]!, found.map((f) => f.table))
      }
    }
  }
  result.tables = found.sort((a, b) => a.rank - b.rank || a.total - b.total || (a.table < b.table ? -1 : 1)).map(({ rank, ...t }) => ({ ...t, mentions: rank >= MENTION && result.how !== 'near' }))
  result.unfinished = [...late]
  return result
}

/** 「送修」可能是在說「維修中」：找出這幾張表裡，選項和它有同一個字的。 */
function meant(cat: Catalog, term: string, tables: string[]) {
  const chars = [...term].filter((c) => /\p{Script=Han}/u.test(c) && !'中的已未不是有在無上下'.includes(c))
  const options = new Set(tables.flatMap((t) => cat.table(t).fields.filter((f) => f.kind === 'select').flatMap((f) => f.options ?? [])))
  return [...options].filter((o) => chars.some((c) => o.includes(c))).slice(0, 4)
}

const searchable = (table: Table) => table.fields.filter((f) => f.kind !== 'checkbox' && !(f.primaryKey && f.readonly))
/** 名稱、代號這類短的內容才比對寫法像不像；長的文字與數字很容易碰巧像。 */
const isShort = (f: Field) => ['text', 'select', 'person'].includes(f.kind) && !f.lookup

async function search(db: Db, cat: Catalog, table: Table, terms: string[], match: Match, countOnly = false): Promise<Found | null> {
  const params = new Params()
  const where = terms.map((term) => match(term, params))
  if (where.some((w) => w === null)) return null
  const from = `from ${cat.ref(table)} r where ${where.map((w) => `(${w})`).join(' and ')}`
  if (countOnly || !table.primaryKey) {
    const { rows: [r] } = await db.query<{ n: number }>(`select count(*)::int as n ${from}`, params.values)
    return r!.n ? { table: table.name, total: r!.n, rows: [], search: null, rank: 9 } : null
  }
  const { rows } = await db.query<{ id: string; rank: number; n: number }>(
    `select r.${quote(table.primaryKey)}::text as id, ${closeness(cat, table, terms, params)} as rank, count(*) over ()::int as n ${from} order by rank, r.${quote(table.primaryKey)} desc limit ${SHOWN}`, params.values)
  if (!rows.length) return null
  return { table: table.name, total: rows[0]!.n, rank: rows[0]!.rank, rows: await getRows(db, cat, table, rows.map((r) => r.id)), search: null }
}

/** 這張表現在有沒有一筆同時有這些字；和畫面上的搜尋一樣，只算看得到的。 */
export async function holds(db: Db, cat: Catalog, table: Table, typed: string) {
  const terms = [...new Set(searchTerms(typed.normalize('NFKC').trim()))], params = new Params()
  const where = terms.map((term) => orAll(searchable(table).map((f) => searchSql(cat, table, f, term, params))))
  if (!where.length || where.some((w) => w === null)) return false
  const { rows: [r] } = await db.query<{ has: boolean }>(`select exists (select from ${cat.ref(table)} r where ${where.map((w) => `(${w})`).join(' and ')}) as has`, params.values)
  return r!.has
}

const MENTION = 5
/** 數字越小越像：整格都一樣、名稱以它開頭、名稱裡有、其他文字裡有，最後才是連到它的。 */
function closeness(cat: Catalog, table: Table, terms: string[], params: Params) {
  const lower = (sql: string) => `lower(${sql})`
  const label = table.labelField === null ? null : cat.field(table, table.labelField)
  const name = label && lower(textExpr(cat, table, label))
  // 內容在別張表的欄位要另外查，整格一樣也只是連過來，不算這一筆本身。
  const own = table.fields.filter((f) => f.kind === 'text' && !f.lookup && f !== label)
  const texts = table.fields.filter((f) => ['text', 'longtext', 'select'].includes(f.kind) && !f.lookup && f !== label)
  // 只有連結、日期、數字的表格，下面幾種都沒有；沒用到的參數也不能帶著，資料庫會看不懂。
  if (!name && !texts.length) return String(MENTION)
  const whole = params.add([terms.join(' '), ...terms].map((t) => t.toLowerCase()))
  const any = params.add(terms.map((t) => likePattern(t.toLowerCase())))
  return `case when false then ${MENTION} ${name ? `when ${name} = any(${whole}) then 0` : ''} ${own.length ? `when ${own.map((f) => `${lower(valueExpr(cat, table, f))} = any(${whole})`).join(' or ')} then 1` : ''}
    ${name ? `when ${name} like ${params.add(likePattern(terms[0]!.toLowerCase()).slice(1))} then 2 when ${name} like any(${any}) then 3` : ''} ${texts.length ? `when ${texts.map((f) => `${lower(valueExpr(cat, table, f))} like any(${any})`).join(' or ')} then 4` : ''} else ${MENTION} end`
}

/** 比對時不看的符號；英文的 O、I、L 和數字 0、1 常打錯。 */
const IGNORED = ' -._/()#、'
const letters = (term: string) => [...term.toLowerCase()].filter((c) => !IGNORED.includes(c))
const isAscii = (term: string) => /^[\x20-\x7e]+$/.test(term)
const low = (sql: string) => `lower((${sql}) collate "C")`
/** 中文字沒有大小寫，不必轉換。 */
const isHan = (term: string) => letters(term).every((c) => /\p{Script=Han}/u.test(c))
const fold = (sql: string, term: string) => (isHan(term) ? `(${sql}) collate "C"` : low(sql))
const bare = (sql: string, params: Params) => `translate(${low(sql)}, ${params.add(`oil${IGNORED}`)}, '011')`
const plain = (term: string) => letters(term).map((c) => ({ o: '0', i: '1', l: '1' })[c] ?? c)
const safe = (list: string[]) => list.map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('')

/** 一筆的幾格接起來一次比對，比每一格各比一次快四倍。中間隔著打不出來的字，才不會跨兩格。 */
const BETWEEN = '\u0001'
const joined = (cells: string[]) => (cells.length > 1 ? `concat_ws(e'\\x01', ${cells.join(', ')})` : cells[0]!)

/** 只差空格、連字號，或讀音一樣的字。 */
export function soundsAlike(sql: string, term: string, params: Params) {
  const word = letters(term)
  if (word.length < 2) return 'false'
  if (isAscii(term)) return `${bare(sql, params)} like ${params.add(likePattern(plain(term).join('')))}`
  const sound = word.map((c) => {
    const all = 'o0'.includes(c) ? 'o0' : 'il1'.includes(c) ? 'il1' : soundsLike(c)
    return all === c ? safe([c]) : `[${all}]`
  }).join(`[-${IGNORED.replace('-', '')}]*`)
  return `${fold(sql, term)} ~ ${params.add(sound)}`
}

/** 差一個字，或相鄰兩個字打反。編號與電話差一個數字就是另一個，所以只看打反的。 */
export function oneOff(sql: string, term: string, params: Params) {
  const word = letters(term), n = word.length, chars = plain(term)
  if (n < 3 || (n < 4 && isAscii(term))) return 'false'
  const swapped = `${isHan(term) ? fold(sql, term) : bare(sql, params)} like any(${params.add(chars.slice(1).map((_, i) => likePattern(chars.with(i, chars[i + 1]!).with(i + 1, chars[i]!).join(''))))})`
  if (isAscii(term) && /\d/.test(term)) return swapped
  const other = `[^${BETWEEN}]`
  const off = word.flatMap((_, i) => [
    `${safe(word.slice(0, i))}${other}${safe(word.slice(i + 1))}`,
    ...(i ? [`${safe(word.slice(0, i))}${other}${safe(word.slice(i))}`] : []),
    ...(n > 3 ? [safe(word.toSpliced(i, 1))] : []),
  ])
  // 差一個字時，前半或後半一定完全一樣；先這樣篩過，資料多時才快。
  const half = Math.floor(n / 2)
  const halves = params.add([word.slice(0, half), word.slice(half)].map((w) => likePattern(w.join(''))))
  return `(${swapped} or (${fold(sql, term)} like any(${halves}) and ${fold(sql, term)} ~ ${params.add([...new Set(off)].join('|'))}))`
}

// ---- 縮小範圍 ----

/** 先看這麼多筆，決定哪幾個欄位值得列出來。 */
const SAMPLE = 5_000
/** 種類再多就不好挑，直接打字搜尋比較快。 */
const MOST_KINDS = 30
const FIELDS = 3
const CHOICES = 6

type Part = { field: Field; key: string; /** 日期每一格多長。 */ every?: 'year' | 'month' }

/** 目前的結果裡，最能分開資料的幾個欄位，以及每種內容各有幾筆。 */
export async function narrow(db: Db, cat: Catalog, table: Table, q: Pick<RowQuery, 'match' | 'filters' | 'search'>, viewer: Viewer): Promise<Narrowing[]> {
  // 再加的條件要全部符合才會變少。
  if (q.match === 'any' && q.filters.length > 1) return []
  const used = new Set(q.filters.map((f) => f.field))
  const parts = table.fields.flatMap((field): Part[] => {
    if (used.has(field.name) || field.rollup || field.formula || field.name === table.labelField || field.primaryKey) return []
    if (field.kind === 'date') return (['year', 'month'] as const).map((every) => ({ field, every, key: `to_char(${valueExpr(cat, table, field)}, '${every === 'year' ? 'YYYY' : 'YYYY-MM'}')` }))
    return ['select', 'checkbox', 'person', 'link', 'text'].includes(field.kind) ? [{ field, key: groupKey(cat, table, field) }] : []
  })
  if (!parts.length) return []

  const sizes = async (list: Part[], sample: string) => {
    const { params, from } = selection(cat, table, { ...q, sorts: [] }, viewer)
    // 一次讀完就算好每個欄位，不必每個欄位各讀一次。
    const { rows } = await db.query<[at: number, key: string | null, n: number]>({
      text: `with found as (select ${list.map((p, i) => `${p.key} as k${i}`).join(', ')} ${from} ${sample})
        select ${list.map((_, i) => `when grouping(k${i}) = 0 then ${i}`).reduce((s, w) => `${s} ${w}`, 'case')} end, coalesce(${list.map((_, i) => `k${i}`).join(', ')}), count(*)::int
          from found group by grouping sets (${list.map((_, i) => `(k${i})`).join(', ')})`,
      values: params.values, rowMode: 'array',
    })
    return list.map((_, i) => rows.filter((r) => r[0] === i).map(([, key, n]) => ({ key, n })).sort((a, b) => b.n - a.n))
  }
  /** 挑了之後平均還剩幾成；越小越好。沒填的與沒列出來的，等於沒有縮小。 */
  const left = (groups: { key: string | null; n: number }[]) => {
    const all = groups.reduce((n, g) => n + g.n, 0)
    const listed = groups.filter((g) => g.key !== null).slice(0, CHOICES)
    return listed.reduce((s, g) => s + (g.n / all) ** 2, 0) + (all - listed.reduce((n, g) => n + g.n, 0)) / all / 2
  }
  const guess = await sizes(parts, `limit ${SAMPLE}`)
  const seen = new Set<Field>()
  const chosen = parts.map((part, i) => ({ part, groups: guess[i]!, left: left(guess[i]!) }))
    .filter(({ groups }) => groups.length > 1 && groups.length <= MOST_KINDS && groups[0]!.key !== null)
    .sort((a, b) => a.left - b.left)
    .filter(({ part }) => !seen.has(part.field) && seen.add(part.field)).slice(0, FIELDS)
  if (!chosen.length) return []
  const exact = await sizes(chosen.map((c) => c.part), '')
  const names = await Promise.all(chosen.map(({ part: { field } }, i) => (field.kind === 'link' && !field.lookup ? nameLinks(db, cat, field, exact[i]!.flatMap((g) => g.key ?? [])) : null)))
  return chosen.flatMap(({ part: { field, every } }, i): Narrowing[] => {
    const groups = exact[i]!.filter((g) => g.key !== null)
    const choices = groups.flatMap(({ key, n }) => {
      const text = names[i] ? names[i].get(key!) : field.kind === 'checkbox' ? (key === 'true' ? '是' : '否') : key!
      return text ? [{ text, count: n, filters: filtersFor(field, text, key!, every) }] : []
    })
    // 日期依先後排，才找得到要的那一段。
    const top = choices.slice(0, MOST_KINDS)
    return choices.length > 1 ? [{ field: field.name, kinds: choices.length, choices: every ? top.sort((a, b) => (a.text < b.text ? 1 : -1)) : top }] : []
  })
}

async function nameLinks(db: Db, cat: Catalog, field: Field, ids: string[]) {
  const target = cat.table(field.linkTable!)
  const { rows } = await db.query<{ id: string; name: string | null }>(`select m.${quote(target.primaryKey!)}::text as id, ${labelOf(target, 'm')} as name from ${cat.ref(target)} m where m.${quote(target.primaryKey!)}::text = any($1)`, [ids])
  return new Map(rows.map((r) => [r.id, r.name]))
}

function filtersFor(field: Field, text: string, key: string, every?: Part['every']): Filter[] {
  if (field.kind === 'checkbox') return [{ field: field.name, op: key === 'true' ? 'isTrue' : 'isFalse' }]
  if (!every) return [{ field: field.name, op: 'is', value: text }]
  const [year, month] = key.split('-').map(Number) as [number, number | undefined]
  const last = new Date(Date.UTC(year, month ?? 12, 0)).getUTCDate()
  return [{ field: field.name, op: 'gte', value: `${year}-${String(month ?? 1).padStart(2, '0')}-01` }, { field: field.name, op: 'lte', value: `${year}-${String(month ?? 12).padStart(2, '0')}-${last}` }]
}
