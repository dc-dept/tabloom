import type pg from 'pg'
import { formulaDepends, formulaFields, formulaKind, ruleFields, type Field, type Formula, type FormulaSample, type Table } from '../shared/types.ts'
import type { Catalog } from './catalog.ts'
import { quote, type Db } from './db.ts'
import { UserError } from './errors.ts'
import { checkUnlimited } from './limits.ts'
import { getRow } from './rows.ts'
import { checkFree, checkName, renameField, setNote } from './schema.ts'

// 自動計算是 PostgreSQL 的產生欄位（generated column），其他程式讀到的也是算好的結果。

const TYPE = { number: 'numeric', date: 'date' } as const

/** 算式會展開成資料庫的運算式，一層一層用下去會很長。 */
const LONGEST = 20_000

function check(table: Table, formula: Formula) {
  const kind = formulaKind(table.fields, formula)
  if (kind !== 'number' && kind !== 'date') throw new UserError('這個算式還沒完成，或欄位的類型不能這樣計算。')
  return kind
}

/** 由前往後一步一步算。加減時空白當成 0，乘除時空白就沒有結果；全部空白就是空白。 */
function toSql(cat: Catalog, table: Table, formula: Formula): string {
  // 產生欄位不能用另一個產生欄位，所以把它的算式展開。
  const column = (name: string) => {
    const f = cat.field(table, name)
    if (f.formula) return toSql(cat, table, f.formula)
    return f.kind === 'number' ? `${quote(name)}::numeric` : quote(name)
  }
  let kind = cat.field(table, formula.first).kind
  let sql = column(formula.first)
  for (const { op, field, number } of formula.steps) {
    const value = field === undefined ? `${Number(number) < 0 ? `(${number})` : number}::numeric` : column(field)
    if (op === 'to') {
      sql = kind === 'date' ? `(${value} - ${sql})::numeric` : `round(extract(epoch from (${value} - ${sql})) / 3600, 2)`
      kind = 'number'
    } else if (kind === 'date') sql = `(${sql} ${op} coalesce(${value}, 0)::int)`
    else if (op === '*') sql = `(${sql} * ${value})`
    else if (op === '/') sql = `round(${sql} / nullif(${value}, 0), 6)`
    else sql = `(coalesce(${sql}, 0) ${op} coalesce(${value}, 0))`
  }
  if (sql.length > LONGEST) throw new UserError('這個算式一層一層用到太多欄位了，請分成幾個比較短的。')
  if (kind === 'date') return sql
  const plain = [...formulaDepends(table.fields, formula)].filter((n) => !cat.field(table, n).formula)
  return `case when num_nonnulls(${plain.map(quote).join(', ')}) > 0 then trim_scale(${sql}) end`
}

/** 拿現有的資料算幾筆，讓人確認算式對不對。 */
export async function previewFormula(db: Db, cat: Catalog, table: Table, formula: Formula): Promise<FormulaSample[]> {
  const kind = check(table, formula)
  const used = formulaFields(formula)
  const { rows } = await db.query<string[]>({
    text: `select ${table.primaryKey ? quote(table.primaryKey) : 'null'}::text, (${toSql(cat, table, formula)})::text from ${cat.ref(table)}
      where (${toSql(cat, table, formula)}) is not null and num_nulls(${used.map(quote).join(', ')}) = 0 ${table.primaryKey ? `order by ${quote(table.primaryKey)}` : ''} limit 2`,
    rowMode: 'array',
  })
  if (!table.primaryKey) return []
  return Promise.all(rows.map(async ([id, result]) => ({ row: await getRow(db, cat, table, id!), kind, result: result! })))
}

/** field 是 null 時新增。PostgreSQL 16 不能直接改算式，所以重新建立欄位；內容都是算出來的，不會遺失。 */
export async function saveFormula(tx: pg.PoolClient, cat: Catalog, table: Table, field: Field | null, rawName: string, formula: Formula) {
  const kind = check(table, formula)
  const name = checkName(rawName, '欄位')
  const ref = cat.ref(table)
  const add = (f: string, k: typeof kind, by: Formula) => `add column ${quote(f)} ${TYPE[k]} generated always as (${toSql(cat, table, by)}) stored`
  if (!field) {
    checkFree(table, name)
    await tx.query(`alter table ${ref} ${add(name, kind, formula)}`)
  } else {
    if (!field.formula) throw new UserError(`「${field.name}」不是自動計算的欄位。`)
    if (JSON.stringify(field.formula) !== JSON.stringify(formula)) {
      if (formulaDepends(table.fields, formula).has(field.name)) throw new UserError(`這樣算會用到「${field.name}」自己，請換一個欄位。`)
      // 用到它的其他算式也要跟著重新建立。
      const users = table.fields.filter((f) => f !== field && f.formula && formulaDepends(table.fields, f.formula).has(field.name))
      field.formula = formula
      const was = field.kind
      field.kind = kind
      const again = table.fields.filter((f) => f === field || users.includes(f))
      for (const f of users) if (formulaKind(table.fields, f.formula!) !== f.kind) throw new UserError(`「${f.name}」用「${field.name}」來計算，改成這樣就算不出來了。請先改掉「${f.name}」的算式。`, 409)
      for (const f of again) {
        await checkUnlimited(cat, table, f.name)
        if (table.rules.some((r) => ruleFields(r).includes(f.name))) throw new UserError(`「${f.name}」有「不能重複」的規則，請先移除再改算式。`, 409)
      }
      await tx.query(`alter table ${ref} ${again.map((f) => `drop column ${quote(f.name)}`).join(', ')}, ${again.map((f) => add(f.name, f.kind as typeof kind, f.formula!)).join(', ')}`)
      for (const f of again) if (f.note) await setNote(tx, cat, table.name, f, f.note)
      if (was !== kind) await cat.meta.dropFilters(table.name, field.name)
      // 重新建立的欄位會排到最後，所以記下原本的順序。
      if (!table.layout.order) await cat.meta.saveLayout(table.name, { ...table.layout, order: table.fields.map((f) => f.name) })
    }
    if (name !== field.name) {
      await renameField(tx, cat, table, field, name)
    }
  }
  await cat.meta.saveComputed(table.name, name, { kind: 'formula', options: formula })
  return name
}

/** 算式用到的欄位不能刪除或換類型。 */
export function checkUnused(table: Table, field: string) {
  const used = table.fields.filter((f) => f.formula && formulaFields(f.formula).includes(field)).map((f) => `「${f.name}」`)
  if (used.length) throw new UserError(`${used.join('、')}用「${field}」來計算。請先改掉算式，或刪除那個欄位。`, 409)
}
