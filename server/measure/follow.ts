import { piecesIn, type Condition, type Piece, type Recipe, type Scope } from '../../shared/measure/recipe.ts'
import type { Db } from '../db.ts'

// 表、欄位或選項改名時，每一版算法、等著決定的修改、題目與個人的說法都跟著改。
// 刪除的不拿掉條件：少一個條件算出來的是另一個數字，所以改成找不到的名稱，讓它算不出來，由負責人重寫。

/** filters 依用到哪些表改寫。 */
interface Rewrite { piece: (p: Piece) => Piece; filters: (items: Condition[], tables: string[]) => Condition[]; field?: (name: string, tables: string[]) => string }

const mapRecipe = (r: Recipe, run: (p: Piece) => Piece): Recipe => ({ ...r, first: run(r.first), ...(r.then && { then: { ...r.then, piece: run(r.then.piece) } }) })

export async function rewriteMeasures(db: Db, database: string, { piece, filters, field }: Rewrite) {
  const mine = 'measure_id in (select id from tabloom.measures where database_id = $1)'
  const tables = new Map<string, string[]>()
  const { rows: versions } = await db.query<{ id: string; n: number; recipe: Recipe }>(`select measure_id::text as id, n, recipe from tabloom.measure_versions where ${mine} order by n`, [database])
  if (!versions.length && !(await db.query(`select from tabloom.measure_changes where ${mine} limit 1`, [database])).rowCount) return
  for (const v of versions) {
    tables.set(v.id, piecesIn(v.recipe).map((p) => p.table))
    const next = mapRecipe(v.recipe, piece)
    if (JSON.stringify(next) !== JSON.stringify(v.recipe)) await db.query('update tabloom.measure_versions set recipe = $3 where measure_id = $1 and n = $2', [v.id, v.n, JSON.stringify(next)])
  }
  for (const c of (await db.query<{ id: string; recipe: Recipe }>(`select id::text, recipe from tabloom.measure_changes where state = 'waiting' and ${mine}`, [database])).rows) {
    const next = mapRecipe(c.recipe, piece)
    if (JSON.stringify(next) !== JSON.stringify(c.recipe)) await db.query('update tabloom.measure_changes set recipe = $2 where id = $1', [c.id, JSON.stringify(next)])
  }
  for (const c of (await db.query<{ id: string; measure: string; scope: Scope }>(`select id::text, measure_id::text as measure, scope from tabloom.measure_checks where ${mine}`, [database])).rows) {
    const on = tables.get(c.measure) ?? [], by = c.scope.by
    const next: Scope = { ...c.scope, ...(c.scope.filters && { filters: filters(c.scope.filters, on) }), ...(by && 'field' in by && field && { by: { field: field(by.field, on) } }) }
    if (JSON.stringify(next) !== JSON.stringify(c.scope)) await db.query('update tabloom.measure_checks set scope = $2 where id = $1', [c.id, JSON.stringify(next)])
  }
  for (const w of (await db.query<{ user: string; word: string; measure: string; filters: Condition[] }>(`select user_id::text as "user", word, measure_id::text as measure, filters from tabloom.measure_words where database_id = $1 and filters <> '[]'`, [database])).rows) {
    const next = filters(w.filters, tables.get(w.measure) ?? [])
    if (JSON.stringify(next) !== JSON.stringify(w.filters)) await db.query('update tabloom.measure_words set filters = $4 where database_id = $1 and user_id = $2 and word = $3', [database, w.user, w.word, JSON.stringify(next)])
  }
}

const gone = (name: string) => `（已刪除）${name}`

export function renameMeasuredTable(db: Db, database: string, from: string, to: string | null) {
  const next = to ?? gone(from)
  const filters = (items: Condition[]) => items.map((f) => (f.of === from ? { ...f, of: next } : f))
  const far = (of: Record<string, string>) => Object.fromEntries(Object.entries(of).map(([f, table]) => [f, table === from ? next : table]))
  return rewriteMeasures(db, database, { piece: (p) => ({ ...p, table: p.table === from ? next : p.table, ...(p.of && { of: far(p.of) }), filters: filters(p.filters) }), filters })
}

export function renameMeasuredField(db: Db, database: string, table: string, from: string, to: string | null) {
  const next = to ?? gone(from)
  const one = (name: string, here: boolean, of?: string) => (here && name === from ? next : here && name.startsWith(`${from}.`) ? next + name.slice(from.length)
    : of === table && name.endsWith(`.${from}`) ? name.slice(0, -from.length) + next : name)
  const on = (items: Condition[], here: boolean) => items.map((f) => ({ ...f, field: one(f.field, here, f.of) }))
  return rewriteMeasures(db, database, {
    piece: (p) => {
      const here = p.table === table, to = (name: string) => one(name, here, p.of?.[name])
      return { ...p, ...(p.field !== undefined && { field: to(p.field) }), ...(p.with && { with: { ...p.with, field: to(p.with.field) } }), ...(p.date !== undefined && { date: to(p.date) }), ...(p.of && { of: Object.fromEntries(Object.entries(p.of).map(([f, t]) => [to(f), t])) }), filters: on(p.filters, here) }
    },
    filters: (items, tables) => on(items, tables.includes(table)),
    field: (name, tables) => one(name, tables.includes(table)),
  })
}

/** 選項改名。change 是 meta.ts 的 followFilters，條件的寫法和檢視相同。 */
export function renameMeasuredValues(db: Db, database: string, table: string, field: string, change: (items: Condition[], field: string, match: 'all' | 'any') => Condition[]) {
  const on = (items: Condition[], here: boolean, match: 'all' | 'any') => {
    const names = new Set(items.filter((f) => (here && f.field === field) || (f.of === table && f.field.endsWith(`.${field}`))).map((f) => f.field))
    return [...names].reduce((all, name) => change(all, name, match), items)
  }
  return rewriteMeasures(db, database, { piece: (p) => ({ ...p, filters: on(p.filters, p.table === table, p.match) }), filters: (items, tables) => on(items, tables.includes(table), 'all') })
}
