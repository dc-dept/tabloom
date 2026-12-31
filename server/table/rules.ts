import { randomBytes } from 'node:crypto'
import type pg from 'pg'
import { canBePeriod, canBeResource, canBeUnique, ruleFields, ruleText, type Field, type NewRule, type Rule, type RuleCheck, type Table } from '../../shared/types.ts'
import { RULE_PREFIX, type Catalog } from './catalog.ts'
import { quote, type Db } from '../db.ts'
import { isPgError, UserError, type PgError } from '../errors.ts'
import { getRows, labelOf, textExpr } from '../row/rows.ts'

// 重複用唯一索引、撞期用排除限制，由 PostgreSQL 執行，所以其他程式寫入時也擋得住。

const SAMPLES = 5

/** 比較用的內容。打字輸入的文字不分大小寫，也不看前後的空白，因為看起來是一樣的。 */
export const keyOf = (f: Field, column = quote(f.name)) => (f.kind === 'text' ? `lower(btrim(${column}))` : column)

/** 空白不算重複，也不占用時段。 */
export const filled = (f: Field, column = quote(f.name)) => (f.kind === 'text' ? `btrim(${column}) <> ''`
  : (f.kind === 'select' && !f.fixedOptions) || f.kind === 'person' ? `${column} <> ''` : `${column} is not null`)

/**
 * 內建的 GiST 索引比不了文字和編號是否相同，一般要另外安裝 btree_gist。
 * 把它們轉成只含一個數字的範圍，就不必在使用者的資料庫裡裝東西。
 */
function resourceRange(f: Field) {
  const number = /^(smallint|integer|bigint|numeric|real|double)/.test(f.pgType) ? `${quote(f.name)}::numeric`
    : f.fixedOptions ? `hashenumextended(${quote(f.name)}, 0)::numeric`
    : `hashtextextended(${keyOf(f)}::text, 0)::numeric`
  return `numrange(${number}, ${number}, '[]')`
}

/** 日期包含結束那一天；時間不包含結束的那一刻，所以前後可以緊接著。 */
const periodRange = ({ start, end, open }: { start: Field; end: Field; open: boolean }) => (start.kind === 'date'
  // 還沒還的也要擋時，結束是歸還那一天，當天就能再借出。
  ? `daterange(${quote(start.name)}, ${quote(end.name)}, '${open ? '[)' : '[]'}')` : `tstzrange(${quote(start.name)}, ${quote(end.name)})`)

/** 檢查規則是否合理，並換成實際的欄位。 */
function resolve(cat: Catalog, table: Table, rule: NewRule) {
  if (!table.primaryKey) throw new UserError(`「${table.name}」沒有單一欄位的主鍵，只能檢視。`, 409)
  const names = ruleFields(rule)
  if (new Set(names).size !== names.length) throw new UserError('同一個欄位只能選一次。')
  const fields = names.map((n) => cat.field(table, n))
  if (rule.kind === 'unique') {
    const wrong = fields.find((f) => !canBeUnique(f))
    if (wrong) throw new UserError(`「${wrong.name}」這種欄位不能用來檢查重複。`)
    return { fields }
  }
  const resource = rule.resource === null ? null : cat.field(table, rule.resource)
  const start = cat.field(table, rule.start)
  const end = cat.field(table, rule.end)
  if (resource && !canBeResource(resource)) throw new UserError(`「${resource.name}」這種欄位不能用來檢查時段。`)
  if (!canBePeriod(start) || start.kind !== end.kind) throw new UserError('開始和結束要都是日期，或都是日期時間。')
  const open = !!rule.open
  return { fields: open ? fields.filter((f) => f !== end) : fields, period: { resource, start, end, open } }
}

/** 找出現有資料裡違反規則的部分，不修改任何資料。 */
export async function checkRule(db: Db, cat: Catalog, table: Table, rule: NewRule): Promise<RuleCheck> {
  const { fields, period } = resolve(cat, table, rule)
  const pk = quote(table.primaryKey!)
  const from = `from ${cat.ref(table)} where ${fields.map((f) => filled(f)).join(' and ')}`
  const none = { total: 0, rows: [] }

  if (!period) {
    const { rows } = await db.query<{ ids: string[]; count: string; total: string }>(
      `select (array_agg(${pk}::text order by ${pk}))[1:${SAMPLES}] as ids, count(*) as count, count(*) over () as total
         ${from} group by ${fields.map((f) => keyOf(f)).join(', ')} having count(*) > 1 order by (array_agg(${pk} order by ${pk}))[1] limit ${SAMPLES}`)
    const groups = []
    for (const r of rows) groups.push({ count: Number(r.count), rows: await getRows(db, cat, table, r.ids) })
    return { total: Number(rows[0]?.total ?? 0), groups, reversed: none }
  }

  const start = quote(period.start.name)
  const end = quote(period.end.name)
  const until = period.open ? `coalesce(${end}, 'infinity')` : end
  const { rows: wrong } = await db.query<{ id: string; total: string }>(
    `select ${pk}::text as id, count(*) over () as total ${from} and ${start} > ${end} order by ${pk} limit ${SAMPLES}`)
  // 依開始時間排好，比前面最晚的結束還早開始就是重疊；資料很多時也不必兩兩比較。
  const before = period.start.kind === 'date' && !period.open ? '<=' : '<'
  const { rows: clashes } = await db.query<{ ids: string[]; total: string }>(
    `with b as materialized (
       select ${pk} as id, ${period.resource ? keyOf(period.resource) : 'true'} as k, ${start} as s, ${until} as e ${from} and ${start} ${before} ${until}
     ), late as (
       select *, max(e) over (partition by k order by s, id rows between unbounded preceding and 1 preceding) as busy from b
     ), found as (
       select *, count(*) over () as total from late where s ${before} busy order by s, id limit ${SAMPLES}
     )
     select f.total, array[(select o.id::text from b o where o.k = f.k and o.id <> f.id and o.s ${before} f.e and f.s ${before} o.e order by o.s, o.id limit 1), f.id::text] as ids
       from found f order by f.s, f.id`)
  const groups = []
  for (const r of clashes) groups.push({ count: 2, rows: await getRows(db, cat, table, r.ids) })
  return {
    total: Number(clashes[0]?.total ?? 0), groups,
    reversed: wrong.length ? { total: Number(wrong[0]!.total), rows: await getRows(db, cat, table, wrong.map((r) => r.id)) } : none,
  }
}

/** was 是要換掉的那一條。 */
export async function createRule(tx: pg.PoolClient, cat: Catalog, table: Table, rule: NewRule, was?: string) {
  const { fields, period } = resolve(cat, table, rule)
  const same = (a: NewRule) => a.kind === rule.kind && JSON.stringify(a.kind === 'unique' ? ruleFields(a).toSorted() : ruleFields(a))
    === JSON.stringify(rule.kind === 'unique' ? ruleFields(rule).toSorted() : ruleFields(rule))
  // 只差在還沒填結束的算不算，就直接換掉，不會同時有兩條差不多的。
  const old = table.rules.filter(same)
  if (old.some((r) => !r.own || r.kind === 'unique' || !!r.open === !!period?.open)) throw new UserError('已經有一樣的規則。', 409)
  // 先鎖表再檢查，檢查過的資料才會就是要套用規則的資料。
  await tx.query(`lock table ${cat.ref(table)} in share row exclusive mode`)
  const { total, reversed } = await checkRule(tx, cat, table, rule)
  if (total + reversed.total) throw new UserError('現有的資料還不符合這條規則，請先處理列出的資料。', 409)

  for (const name of new Set([...old.map((r) => r.name), ...(was === undefined ? [] : [was])])) await dropRule(tx, cat, table, name)
  const name = quote(RULE_PREFIX + randomBytes(6).toString('hex'))
  const where = `where (${fields.map((f) => filled(f)).join(' and ')})`
  if (!period) {
    await tx.query(`create unique index ${name} on ${cat.ref(table)} (${fields.map((f) => keyOf(f)).join(', ')}) ${where}`)
  } else {
    // 時段放前面：同一個對象常有很多筆，先依時段分開，索引才會快。
    const parts = [periodRange(period), ...(period.resource ? [resourceRange(period.resource)] : [])]
    try {
      await tx.query(`alter table ${cat.ref(table)} add constraint ${name} exclude using gist (${parts.map((p) => `${p} with &&`).join(', ')}) ${where}`)
    } catch (error) {
      // 現有的資料剛才檢查過都沒有寫反。還會出錯，是剛改掉或刪掉的舊內容仍被別的工作（例如備份）讀取，建立索引時也會算到它。
      if (!isPgError(error) || error.code !== '22000') throw error
      throw new UserError('剛才改掉的資料還有別人在讀取，請過幾分鐘再試一次。', 409)
    }
  }
}

export async function dropRule(tx: pg.PoolClient, cat: Catalog, table: Table, name: string) {
  const rule = table.rules.find((r) => r.name === name)
  if (!rule) throw new UserError('這條規則已經移除。', 404)
  if (!rule.own) throw new UserError('這條規則是在資料庫裡設定的，請資料庫管理者移除。', 409)
  await tx.query(rule.kind === 'unique' ? `drop index ${quote(cat.schema)}.${quote(name)}` : `alter table ${cat.ref(table)} drop constraint ${quote(name)}`)
}

/** 違反規則時，用讀取者自己的權限找出是和哪一筆衝突。 */
export async function explainViolation(db: Db, cat: Catalog, table: Table, error: PgError, timeZone: string): Promise<UserError | null> {
  const overlaps = table.rules.filter((r) => r.kind === 'overlap')
  if (error.code === '22000') {
    const r = overlaps[0]
    return r ? new UserError(`「${r.end}」不能早於「${r.start}」。要改到別的時段，請打開這一筆，把兩格一起改好再儲存。`) : null
  }
  const rule = table.rules.find((r) => r.name === error.constraint)
  if (!rule) return null
  // 內容像 Key (欄位)=(新的值) conflicts with existing key (欄位)=(原有的值).
  const detail = error.detail ?? ''
  const at = detail.lastIndexOf(')=(')
  const existing = at < 0 ? null : detail.slice(at + 3, detail.lastIndexOf(')'))
  return rule.kind === 'unique' ? explainUnique(db, cat, table, rule, existing) : explainOverlap(db, cat, table, rule, existing, timeZone)
}

async function explainUnique(db: Db, cat: Catalog, table: Table, rule: Rule & { kind: 'unique' }, existing: string | null) {
  const text = ruleText(rule)
  if (existing === null) return new UserError(`${text}，已經有一筆相同的資料。`, 409)
  const fields = rule.fields.map((n) => cat.field(table, n))
  const keys = fields.map((f) => (rule.own ? keyOf(f) : quote(f.name)))
  const { rows } = await db.query<{ label: string | null }>(
    `select ${labelOf(table, 'r')} as label from ${cat.ref(table)} r where concat_ws(', ', ${keys.map((k) => `${k}::text`).join(', ')}) = $1 limit 1`, [existing])
  // 找不到就是同一批裡面自己重複，例如匯入的檔案。
  if (!rows[0]) return new UserError(`${text}，這次的內容裡有相同的資料${fields.every((f) => f.kind !== 'link') ? `：${existing}` : ''}。`, 409)
  return new UserError(`${text}，已經有一筆「${rows[0].label || '未命名'}」。`, 409)
}

async function explainOverlap(db: Db, cat: Catalog, table: Table, rule: Rule & { kind: 'overlap' }, existing: string | null, timeZone: string) {
  const { resource, start, end, open } = resolve(cat, table, rule).period!
  // 依索引的順序：先是時段，再來是對象。範圍裡面的逗號後面沒有空格。
  const ranges = existing?.split(/, (?=[[(])/) ?? []
  if (ranges.length !== (resource ? 2 : 1)) return new UserError(`${ruleText(rule)}，這個時段已經有人登記。`, 409)
  const where = [filled(start), ...(open ? [] : [filled(end)]), `${periodRange({ start, end, open })} = $1::${start.kind === 'date' ? 'daterange' : 'tstzrange'}`]
  const values = [ranges[0]]
  if (resource) { where.unshift(filled(resource)); where.push(`${resourceRange(resource)} = $2::numrange`); values.push(ranges[1]) }
  const iso = (f: Field) => (f.kind === 'date' ? `r.${quote(f.name)}::text` : `to_json(r.${quote(f.name)}) #>> '{}'`)
  const { rows: [r] } = await db.query<{ label: string | null; what: string; s: string; e: string | null }>(
    `select ${labelOf(table, 'r')} as label, ${resource ? textExpr(cat, table, resource) : 'null'} as what, ${iso(start)} as s, ${iso(end)} as e
       from ${cat.ref(table)} r where ${where.join(' and ')} limit 1`, values)
  if (!r) return new UserError(`${ruleText(rule)}，這次的內容裡有兩筆互相重疊。`, 409)
  const show = (v: string) => (start.kind === 'date' ? v.replaceAll('-', '/')
    : new Intl.DateTimeFormat('zh-TW', { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23', timeZone }).format(new Date(v)).replace(/\s/g, ' '))
  const from = show(r.s), name = r.label && r.label !== r.what ? `（${r.label}）` : ''
  if (r.e === null) return new UserError(`${resource ? `「${r.what}」` : ''}${from} 登記的那一筆${name}還沒填「${end.name}」。先把它填好，才能再登記。`, 409)
  // 同一天就不重複寫日期。
  const [day, time] = show(r.e).split(' ')
  const to = time && from.startsWith(day!) ? time : show(r.e)
  return new UserError(`時段重疊：${resource ? `「${r.what}」` : ''}從 ${from} 到 ${to} 已經有人登記${name}。`, 409)
}
