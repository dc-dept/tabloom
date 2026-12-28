import type pg from 'pg'
import { formulaFields, formulaKind, ruleFields, type Field, type Formula, type FormulaSample, type Table } from '../shared/types.ts'
import type { Catalog } from './catalog.ts'
import { quote, type Db } from './db.ts'
import { UserError } from './errors.ts'
import { checkUnlimited } from './limits.ts'
import { getRow } from './rows.ts'
import { checkName } from './schema.ts'

// 自動計算是 PostgreSQL 的產生欄位（generated column），其他程式讀到的也是算好的結果。

const TYPE = { number: 'numeric', date: 'date' } as const

function check(table: Table, formula: Formula) {
  for (const name of formulaFields(formula)) {
    if (table.fields.find((f) => f.name === name)?.formula) throw new UserError(`「${name}」本身就是算出來的，不能再拿來計算。請直接用它裡面的欄位。`)
  }
  const kind = formulaKind(table.fields, formula)
  if (kind !== 'number' && kind !== 'date') throw new UserError('這個算式還沒完成，或欄位的類型不能這樣計算。')
  return kind
}

/** 由前往後一步一步算。加減時空白當成 0，乘除時空白就沒有結果；全部空白就是空白。 */
function toSql(cat: Catalog, table: Table, formula: Formula) {
  const column = (name: string) => {
    const f = cat.field(table, name)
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
  if (kind === 'date') return sql
  return `case when num_nonnulls(${formulaFields(formula).map(quote).join(', ')}) > 0 then trim_scale(${sql}) end`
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
  const generated = `generated always as (${toSql(cat, table, formula)}) stored`
  if (!field) {
    await tx.query(`alter table ${ref} add column ${quote(name)} ${TYPE[kind]} ${generated}`)
  } else {
    if (!field.formula) throw new UserError(`「${field.name}」不是自動計算的欄位。`)
    if (JSON.stringify(field.formula) !== JSON.stringify(formula)) {
      await checkUnlimited(cat, table, field.name)
      if (table.rules.some((r) => ruleFields(r).includes(field.name))) throw new UserError('這個欄位有「不能重複」的規則，請先移除再改算式。', 409)
      await tx.query(`alter table ${ref} drop column ${quote(field.name)}, add column ${quote(field.name)} ${TYPE[kind]} ${generated}`)
      if (field.kind !== kind) await cat.meta.dropFilters(table.name, field.name)
    }
    if (name !== field.name) {
      await tx.query(`alter table ${ref} rename column ${quote(field.name)} to ${quote(name)}`)
      await cat.meta.saveField(table.name, field.name, 'text')
      await cat.meta.rewriteViews(table.name, field.name, name)
    }
  }
  await cat.meta.saveFormula(table.name, name, formula)
  return name
}

/** 算式用到的欄位不能刪除或換類型。 */
export function checkUnused(table: Table, field: string) {
  const used = table.fields.filter((f) => f.formula && formulaFields(f.formula).includes(field)).map((f) => `「${f.name}」`)
  if (used.length) throw new UserError(`${used.join('、')}用「${field}」來計算。請先改掉算式，或刪除那個欄位。`, 409)
}
