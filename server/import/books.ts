import type pg from 'pg'
import type { BooksDone, BooksRequest } from '../../shared/import/moving.ts'
import { isNothing } from '../../shared/row/values.ts'
import { fold } from '../../shared/import/samelist.ts'
import { emptyConfig, formulaFields, OPS, type Table } from '../../shared/types.ts'
import { Catalog } from '../table/catalog.ts'
import { quote, type Db } from '../db.ts'
import { UNSEEN_LINK, UserError } from '../errors.ts'
import { saveFormula } from '../table/formulas.ts'
import type { RowHistory } from '../row/history.ts'
import { importTable } from './import.ts'
import { addField, addLookup, checkCanAlter, checkNoCells, saveRollup } from '../table/schema.ts'
import { proposeSpread, spreadTable } from '../table/spread.ts'
import { withYear } from '../../shared/table/spread.ts'
import { tableOid, type Owner } from '../row/trash.ts'

/** 檔案寫 60%，存成 0.6；畫面照檔案的樣子顯示成 60%。 */
export async function keepPercent(cat: Catalog, table: Table, fields: string[], rows: string[][]) {
  for (const [i, name] of fields.entries()) {
    const f = table.fields.find((x) => x.name === name.trim()), cells = rows.map((r) => r[i]?.trim()).filter((v): v is string => !!v && !isNothing(v))
    if (f?.kind === 'number' && cells.length && cells.every((v) => /\d\s*[%％]$/.test(v))) await cat.meta.saveLook(table.name, f.name, { style: 'ratio' })
  }
}

/** 把一整批表格建好：先放資料，再連起來，最後是算出來的欄位與畫面。details 是另外存每一格的表。 */
export async function buildBooks(tx: pg.PoolClient, cat: Catalog, spec: BooksRequest, history: RowHistory, owner: Owner): Promise<{ result: BooksDone; details: string[] }> {
  const load = () => Catalog.load(tx, cat.schema, cat.meta)
  if (!spec.tables.length) throw new UserError('請至少選一張要搬的表。')
  const made = new Map<string, { name: string; ids: string[]; of: BooksRequest['tables'][number] }>()
  const at = (name: string) => { const t = made.get(name); if (!t) throw new UserError(`這一批裡沒有「${name}」。`); return t }
  const result: BooksDone = { table: '', tables: [], rows: 0, blanked: 0, samples: [] }
  for (const of of spec.tables) {
    if (made.has(of.name)) throw new UserError(`有兩張表都叫「${of.name}」，請換一個名稱。`)
    const ids: string[] = [], one = await importTable(tx, await load(), { name: of.name, fields: of.fields, kinds: of.kinds, rows: of.rows }, load, ids)
    made.set(of.name, { name: one.table, ids, of })
    result.tables.push({ name: one.table, rows: ids.length })
    result.rows += one.rows
    result.blanked += one.blanked
    for (const s of one.samples) if (result.samples.length < 20) result.samples.push({ table: one.table, ...s })
    const now = await load(), table = now.table(one.table)
    await keepPercent(now, table, of.fields, of.rows)
    await history.saveImport(tx, now, table, { file: of.file, added: ids, edits: [] }, owner, cat.meta.db)
  }
  result.table = result.tables[0]!.name

  for (const l of spec.links) {
    const from = at(l.table), to = at(l.to), by = to.of.fields.indexOf(l.by)
    if (by < 0) throw new UserError(`「${l.to}」沒有「${l.by}」這個欄位。`)
    if (l.keys.length !== from.ids.length) throw new UserError('每一列的欄數必須相同。')
    const now = await load(), table = now.table(from.name), target = now.table(to.name)
    const field = await addField(tx, now, table, { name: l.name, kind: 'link', linkTable: to.name })
    const known = new Map<string, string>()
    for (const [i, r] of to.of.rows.entries()) {
      const key = fold(r[by]!)
      if (!key) continue
      if (known.has(key)) throw new UserError(`「${l.to}」有兩筆的「${l.by}」都是「${r[by]!.trim()}」，分不出要連到哪一筆。`)
      known.set(key, to.ids[i]!)
    }
    const pairs = l.keys.flatMap((k, i) => {
      if (!k.trim()) return []
      const id = known.get(fold(k))
      if (id === undefined) throw new UserError(`「${l.to}」找不到「${k.trim().slice(0, 40)}」。`)
      return [[from.ids[i]!, id] as const]
    })
    const type = (t: Table) => now.field(t, t.primaryKey!).pgType
    await tx.query(`update ${now.ref(table)} r set ${quote(field)} = u.b from unnest($1::text[]::${type(table)}[], $2::text[]::${type(target)}[]) u(a, b) where r.${quote(table.primaryKey!)} = u.a`,
      [pairs.map((p) => p[0]), pairs.map((p) => p[1])])
  }

  // 帶出來的單價要先有，金額才算得出來；金額有了，才加總得起來。
  for (let left = spec.computed; left.length;) {
    const later: typeof left = []
    for (const c of left) {
      const now = await load(), table = now.table(at(c.table).name), has = (t: Table, ...names: string[]) => names.every((n) => t.fields.some((f) => f.name === n))
      if ('lookup' in c) {
        const link = table.fields.find((f) => f.name === c.lookup.link)
        if (!link?.linkTable) throw new UserError(`「${c.table}」沒有「${c.lookup.link}」這個連結。`)
        if (!has(now.table(link.linkTable), c.lookup.field)) { later.push(c); continue }
        await addLookup(now, table, c.name, c.lookup)
      } else if ('formula' in c) {
        if (!has(table, ...formulaFields(c.formula))) { later.push(c); continue }
        await saveFormula(tx, now, table, null, c.name, c.formula)
      } else {
        const { rollup } = c, from = now.table(at(rollup.table).name)
        if (!has(from, rollup.link, ...[rollup.total, rollup.only, rollup.during].flatMap((x) => (x ? [x.field] : [])))) { later.push(c); continue }
        await saveRollup(tx, now, table, null, c.name, { ...rollup, table: from.name })
      }
    }
    if (later.length === left.length) throw new UserError(`「${later[0]!.table}」的「${later[0]!.name}」用到的欄位沒有一起搬。`)
    left = later
  }

  const details: string[] = []
  for (const { name, of } of made.values()) {
    let now = await load(), table = now.table(name)
    const names = new Set(table.fields.map((f) => f.name)), order = [...new Set(of.order.map((o) => o.trim()))].filter((o) => names.has(o))
    await now.meta.saveLayout(name, { order: [...[...names].filter((n) => !order.includes(n)), ...order] })
    if (!of.long) continue
    now = await load(); table = now.table(name)
    const plan = await proposeSpread(tx, now, table, of.long.fields)
    const group = { ...plan, unit: 'month' as const }
    const spread = of.long.year !== undefined && plan.unit === 'month' && !plan.dated ? { ...plan, ...withYear(group, of.long.year) } : plan
    details.push(await spreadTable(tx, now, table, spread, plan.name))
  }

  const all = await load()
  for (const v of spec.views) {
    const table = all.table(at(v.table).name), { config } = v
    for (const f of [config.group, config.subgroup, config.by, config.chart?.split, config.chart?.total?.field, ...Object.keys(config.totals ?? {})]) if (f !== undefined) all.field(table, f)
    for (const f of config.filters) if (!OPS[all.field(table, f.field).kind].includes(f.op)) throw new UserError(`「${f.field}」不能這樣篩選。`)
    if (!v.name.trim()) throw new UserError('請輸入名稱。')
    await cat.meta.createView(table.name, v.kind, v.name.trim(), { ...emptyConfig(), ...config })
  }
  return { result, details }
}

/** 整批改回：剛搬進來、還沒有人動過的表格一次刪掉。有一張動過就都不刪，免得丟掉後來填的內容。 */
export async function undoBooks(tx: Db, cat: Catalog, settings: Db, made: { name: string; rows: number }[], /** 說不說得出這張刪除的表格的名稱。 */ knows: (by: string) => boolean) {
  const counts = new Map(made.map((m) => [m.name, m.rows])), tables = [...counts.keys()].map((n) => cat.table(n))
  const details = new Set(tables.flatMap((t) => t.fields.flatMap((f) => f.cell?.table ?? [])))
  const gone = [...new Set([...tables, ...[...details].map((n) => cat.table(n))])], inside = new Set(gone.map((t) => t.name))
  await tx.query(`lock table ${gone.map((t) => cat.ref(t)).join(', ')} in access exclusive mode`)
  for (const t of tables) { checkCanAlter(t); checkNoCells(cat, t) }
  for (const t of gone) {
    const { rows: [n] } = await tx.query<{ n: number }>(`select count(*)::int as n from ${cat.ref(t)}`)
    const { rows } = await settings.query<{ action: string }>('select action from tabloom.history where database_id = $1 and table_oid = $2 limit 2', [cat.meta.database, await tableOid(tx, cat, t)])
    if (rows.some((r) => r.action !== 'import') || rows.length > 1 || counts.has(t.name) && counts.get(t.name) !== n!.n) throw new UserError(`「${t.name}」已經有人改過內容，所以沒有刪除任何一張。不要的表格可以一張一張刪除。`, 409)
  }
  // 刪除、還救得回來的表格也算。
  const all = await Catalog.load(tx, cat.schema, cat.meta, null, true)
  const outside = gone.flatMap((t) => all.incomingLinks(t.name)).find((l) => !inside.has(l.table.name))
  const aside = cat.aside.find((g) => g.table === outside?.table.name)
  if (aside && !knows(aside.by)) throw new UserError(UNSEEN_LINK, 409)
  if (outside) throw new UserError(`${aside ? `刪除的「${aside.name}」` : `「${outside.table.name}」`}已經連到這一批的表格，所以沒有刪除任何一張。`, 409)
  const pairs = gone.flatMap((t) => t.fields.flatMap((f) => (f.via ? [f.via.table] : [])))
  // 彼此有連結，所以一次刪掉。
  await tx.query(`drop table ${[...new Set([...pairs, ...inside])].map((n) => cat.ref(n)).join(', ')}`)
  for (const n of inside) await cat.meta.forgetTable(n)
}
