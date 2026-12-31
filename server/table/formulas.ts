import type pg from 'pg'
import { formulaDepends, formulaFields, formulaKind, isBorrowed, isDaily, isShared, ruleFields, type Field, type Formula, type FormulaSample, type Table } from '../../shared/types.ts'
import type { Catalog } from './catalog.ts'
import { quote, type Db } from '../db.ts'
import { checkNoLoop } from './chain.ts'
import { UserError } from '../errors.ts'
import { checkUnlimited } from '../access/limits.ts'
import { formulaSql } from './formulaSql.ts'
import { getRow, liveFormula, valueExpr } from '../row/rows.ts'
import { checkCanAlter, checkFree, checkName, checkNotShown, renameField, setNote } from './schema.ts'

// 自動計算是 PostgreSQL 的產生欄位（generated column），其他程式讀到的也是算好的結果。
// 用到帶出來或統計的欄位時例外：只記下算式，讀取時才算，所以另一張表的單價改了，金額就跟著變。

const TYPE = { number: 'numeric', date: 'date', select: 'text', text: 'text', longtext: 'text' } as const

/** 算式會展開成資料庫的運算式，一層一層用下去會很長。 */
const LONGEST = 20_000

function check(table: Table, formula: Formula) {
  const kind = formulaKind(table.fields, formula)
  if (isShared(formula) && !table.primaryKey) throw new UserError('這張表沒有編號欄位，不能一筆一筆累加，也不能照比例分攤。')
  if (kind !== 'number' && kind !== 'date' && kind !== 'select' && kind !== 'text' && kind !== 'longtext') throw new UserError('這個算式還沒完成，或欄位的類型不能這樣計算。')
  return kind
}

/** 產生欄位的算式。產生欄位不能用另一個產生欄位，所以把它的算式展開。 */
function toSql(cat: Catalog, table: Table, formula: Formula): string {
  const plain = [...formulaDepends(table.fields, formula)].filter((n) => !cat.field(table, n).formula)
  return short(formulaSql(formula, (name) => cat.field(table, name).kind, (name) => {
    const f = cat.field(table, name)
    return f.formula ? `(${toSql(cat, table, f.formula)})` : quote(name)
  }, plain.map(quote)))
}
const short = (sql: string) => {
  if (sql.length > LONGEST) throw new UserError('這個算式一層一層用到太多欄位了，請分成幾個比較短的。')
  return sql
}
/** 讀取時才算的算式。 */
const liveSql = (cat: Catalog, table: Table, formula: Formula) => short(liveFormula(cat, table, formula))
/** 用到別張表的內容（例如帶出來的單價）時，要累加前面的每一筆，或要算到今天時，PostgreSQL 的產生欄位做不到，改成每次讀取時算；用到這種算式的算式也一樣。 */
const uses = (table: Table, formula: Formula, test: (f: Field) => unknown) => [...formulaDepends(table.fields, formula)].some((name) => test(table.fields.find((f) => f.name === name)!))
const isLive = (table: Table, formula: Formula) => isShared(formula) || isDaily(formula) || !!formula.text || uses(table, formula, (f) => f.formula?.text || (f.formula && isShared(f.formula)) || (f.formula && isDaily(f.formula)) || (!f.formula && isBorrowed(f)))

/** 拿現有的資料算幾筆，讓人確認算式對不對。 */
export async function previewFormula(db: Db, cat: Catalog, table: Table, formula: Formula): Promise<FormulaSample[]> {
  const kind = check(table, formula)
  const used = formulaFields(formula), value = (name: string) => valueExpr(cat, table, cat.field(table, name))
  const { rows } = await db.query<string[]>({
    text: `select ${table.primaryKey ? `r.${quote(table.primaryKey)}` : 'null'}::text, v.v::text from ${cat.ref(table)} r cross join lateral (select ${liveSql(cat, table, formula)} as v) v
      where v.v is not null and ${formula.running ? `${value(formula.running.by)} is not null` : `num_nulls(${(isDaily(formula) ? [formula.first] : used).map(value).join(', ')}) = 0`} ${table.primaryKey ? `order by ${formula.running ? `${value(formula.running.by)}, ` : isDaily(formula) && used[1] ? `${value(used[1])} is not null, ` : ''}r.${quote(table.primaryKey)}` : ''} limit ${formula.running ? 3 : 2}`,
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
    if (isLive(table, formula)) { checkCanAlter(table); liveSql(cat, table, formula) }
    else await tx.query(`alter table ${ref} ${add(name, kind, formula)}`)
  } else {
    if (!field.formula) throw new UserError(`「${field.name}」不是自動計算的欄位。`)
    if (JSON.stringify(field.formula) !== JSON.stringify(formula)) {
      if (formulaDepends(table.fields, formula).has(field.name)) throw new UserError(`這樣算會用到「${field.name}」自己，請換一個欄位。`)
      // 用到它的其他算式也要跟著重新建立。
      const users = table.fields.filter((f) => f !== field && f.formula && formulaDepends(table.fields, f.formula).has(field.name))
      checkNoLoop(cat, table, field, { formula })
      field.formula = formula
      const was = field.kind
      field.kind = kind
      const again = table.fields.filter((f) => f === field || users.includes(f))
      for (const f of users) if (formulaKind(table.fields, f.formula!) !== f.kind) throw new UserError(`「${f.name}」用「${field.name}」來計算，改成這樣就算不出來了。請先改掉「${f.name}」的算式。`, 409)
      for (const f of again) {
        await checkUnlimited(cat, table, f.name)
        if (table.rules.some((r) => ruleFields(r).includes(f.name))) throw new UserError(`「${f.name}」有「不能重複」的規則，請先移除再改算式。`, 409)
      }
      checkCanAlter(table)
      const drops = again.filter((f) => !f.live).map((f) => `drop column ${quote(f.name)}`)
      for (const f of again) {
        f.live = isLive(table, f.formula!) ? 'near' : undefined
      }
      const stored = again.filter((f) => !f.live)
      for (const f of again) if (f.live) liveSql(cat, table, f.formula!)
      const parts = [...drops, ...stored.map((f) => add(f.name, f.kind as typeof kind, f.formula!))]
      if (parts.length) await tx.query(`alter table ${ref} ${parts.join(', ')}`)
      for (const f of stored) if (f.note) await setNote(tx, cat, table.name, f, f.note)
      if (was !== kind) { checkNotShown(cat, table, field); await cat.meta.dropFilters(table.name, field.name) }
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
  const made = table.fields.filter((f) => f.ai?.from === field).map((f) => `「${f.name}」`)
  if (made.length) throw new UserError(`${made.join('、')}是 AI 看「${field}」填的。請先在那幾欄的選單選「這幾欄怎麼填」，按「不再由 AI 更新」。`, 409)
}
