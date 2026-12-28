import type pg from 'pg'
import { formulaFields, formulaKind, isBorrowed, ruleFields, type Field, type Formula, type FormulaSample, type Table } from '../shared/types.ts'
import type { Catalog } from './catalog.ts'
import { quote, type Db } from './db.ts'
import { UserError } from './errors.ts'
import { checkUnlimited } from './limits.ts'
import { formulaSql } from './formulaSql.ts'
import { getRow, valueExpr } from './rows.ts'
import { checkCanAlter, checkFree, checkName, renameField, setNote } from './schema.ts'

// 自動計算是 PostgreSQL 的產生欄位（generated column），其他程式讀到的也是算好的結果。
// 用到帶出來或統計的欄位時例外：只記下算式，讀取時才算，所以另一張表的單價改了，金額就跟著變。

const TYPE = { number: 'numeric', date: 'date' } as const

function check(table: Table, formula: Formula) {
  for (const name of formulaFields(formula)) {
    if (table.fields.find((f) => f.name === name)?.formula) throw new UserError(`「${name}」本身就是算出來的，不能再拿來計算。請直接用它裡面的欄位。`)
  }
  const kind = formulaKind(table.fields, formula)
  if (kind !== 'number' && kind !== 'date') throw new UserError('這個算式還沒完成，或欄位的類型不能這樣計算。')
  return kind
}

/** 產生欄位的算式；只用得到這張表自己的欄位。 */
const toSql = (cat: Catalog, table: Table, formula: Formula) => formulaSql(formula, (name) => cat.field(table, name).kind, quote)
/** 用到別張表的內容（例如帶出來的單價）時，PostgreSQL 的產生欄位做不到，改成每次讀取時算。 */
const isLive = (table: Table, formula: Formula) => formulaFields(formula).some((name) => isBorrowed(table.fields.find((f) => f.name === name)!))

/** 拿現有的資料算幾筆，讓人確認算式對不對。 */
export async function previewFormula(db: Db, cat: Catalog, table: Table, formula: Formula): Promise<FormulaSample[]> {
  const kind = check(table, formula)
  const used = formulaFields(formula), value = (name: string) => valueExpr(cat, table, cat.field(table, name))
  const { rows } = await db.query<string[]>({
    text: `select ${table.primaryKey ? `r.${quote(table.primaryKey)}` : 'null'}::text, v.v::text from ${cat.ref(table)} r cross join lateral (select ${formulaSql(formula, (name) => cat.field(table, name).kind, value)} as v) v
      where v.v is not null and num_nulls(${used.map(value).join(', ')}) = 0 ${table.primaryKey ? `order by r.${quote(table.primaryKey)}` : ''} limit 2`,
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
  const live = isLive(table, formula)
  const generated = live ? '' : `generated always as (${toSql(cat, table, formula)}) stored`
  if (live) checkCanAlter(table)
  if (!field) {
    checkFree(table, name)
    if (!live) await tx.query(`alter table ${ref} add column ${quote(name)} ${TYPE[kind]} ${generated}`)
  } else {
    if (!field.formula) throw new UserError(`「${field.name}」不是自動計算的欄位。`)
    if (JSON.stringify(field.formula) !== JSON.stringify(formula)) {
      await checkUnlimited(cat, table, field.name)
      if (table.rules.some((r) => ruleFields(r).includes(field.name))) throw new UserError('這個欄位有「不能重複」的規則，請先移除再改算式。', 409)
      const parts = [!field.live && `drop column ${quote(field.name)}`, !live && `add column ${quote(field.name)} ${TYPE[kind]} ${generated}`].filter(Boolean)
      if (parts.length) await tx.query(`alter table ${ref} ${parts.join(', ')}`)
      if (field.note && !live) await setNote(tx, cat, table.name, field, field.note)
      if (field.kind !== kind) await cat.meta.dropFilters(table.name, field.name)
    }
    if (name !== field.name) await renameField(tx, cat, table, { ...field, live: live ? 'near' : undefined }, name)
  }
  await cat.meta.saveComputed(table.name, name, { kind: 'formula', options: formula })
  return name
}

/** 算式用到的欄位不能刪除或換類型。 */
export function checkUnused(table: Table, field: string) {
  const used = table.fields.filter((f) => f.formula && formulaFields(f.formula).includes(field)).map((f) => `「${f.name}」`)
  if (used.length) throw new UserError(`${used.join('、')}用「${field}」來計算。請先改掉算式，或刪除那個欄位。`, 409)
}
