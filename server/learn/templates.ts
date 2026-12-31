import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type pg from 'pg'
import { renameTableIn } from '../../shared/view/across.ts'
import { fileRef } from '../../shared/row/files.ts'
import { canKeep, emptyConfig, type CellValue, type Clock, type Formula, type GateConfig, type Tile, type ViewConfig } from '../../shared/types.ts'
import { PRACTICE_PREFIX } from '../../shared/learn/practice.ts'
import { SAMPLE_PREFIX, sampleDay, sampleYearDay, TEMPLATES, type Samples, type SampleValue, type Template } from '../../shared/learn/templates.ts'
import { checkAutomation } from '../notify/automate.ts'
import { Catalog } from '../table/catalog.ts'
import { quote, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import type { Files } from '../row/files.ts'
import { saveFormula } from '../table/formulas.ts'
import type { RowHistory } from '../row/history.ts'
import type { Pictures } from '../row/pictures.ts'
import { getRows, insertRows, updateRow } from '../row/rows.ts'
import { createRule } from '../table/rules.ts'
import { addField, createTable, saveNotes, saveRollup, setLookups } from '../table/schema.ts'
import { spreadTable } from '../table/spread.ts'
import { tableOid, type Owner } from '../row/trash.ts'

export function findTemplate(id: string): Template {
  const found = TEMPLATES.find((t) => t.id === id)
  if (!found) throw new UserError('找不到這個範本。', 404)
  return found
}

/** 已經有同名的表格時，後面加上 2、3…，不動到原本的。 */
export function freeName(name: string, taken: Set<string>) {
  let free = name
  for (let n = 2; taken.has(free); n++) free = `${name} ${n}`
  taken.add(free)
  return free
}

/** 建好之後的名稱；details 是逐月填寫的表另外存每一格的表，ids 是每張表的第一欄對應到編號。 */
export interface Built { names: Map<string, string>; details: string[]; ids: Map<string, Map<string, string>> }

/** 建立範本的每一張表；全部在同一個交易裡。manager 是建立的人能不能管理這個資料庫，不能的就不設要他同意的修改。 */
export async function buildTemplate(tx: pg.PoolClient, cat: Catalog, template: Template, { today, timeZone }: Clock, email: string, history: RowHistory, owner: Owner, manager: boolean, pictures: Pictures, files: Files, /** 給誰練習用的；不是範本。 */ learner?: string): Promise<Built> {
  const load = () => Catalog.load(tx, cat.schema, cat.meta)
  const { rows: used } = await tx.query<{ name: string }>('select relname as name from pg_class where relnamespace = $1::regnamespace', [quote(cat.schema)])
  const taken = new Set(used.map((r) => r.name)), prefix = learner ? PRACTICE_PREFIX : SAMPLE_PREFIX, started = new Date().toISOString()
  const names = new Map(template.tables.map((t) => [t.name, freeName(prefix + t.name, taken)]))
  const at = (name: string) => names.get(name)!
  const group = randomUUID()
  /** 每張表的第一欄對應到編號，讓後面的表連過來。 */
  const ids = new Map<string, Map<string, string>>()
  const photos = new Map<string, string>()
  for (const v of template.tables.flatMap((t) => t.rows.flat())) {
    if (v === null || typeof v !== 'object' || !('photo' in v) || photos.has(v.photo)) continue
    const data = await readFile(new URL(`./samples/${v.photo}.webp`, import.meta.url), 'base64')
    photos.set(v.photo, await pictures.save(cat.meta.database, owner.user, data, undefined))
  }
  const attached = new Map<string, string>()
  for (const v of template.tables.flatMap((t) => t.rows.flat())) {
    if (v === null || typeof v !== 'object' || !('file' in v) || attached.has(v.file)) continue
    attached.set(v.file, await files.save(cat.meta.database, owner.user, await readFile(new URL(`./samples/${v.file}`, import.meta.url), 'base64')))
  }
  const cell = (from: string | undefined, v: SampleValue): CellValue => {
    if (v === 'me') return email
    if (v === null || typeof v !== 'object') return v
    if ('to' in v) return v.to.map((name) => ids.get(from!)!.get(name)!).join('\n')
    if ('photo' in v) return photos.get(v.photo)!
    if ('file' in v) return fileRef({ hash: attached.get(v.file)!, name: v.name })
    if ('year' in v) return sampleYearDay(today, v.year, v.ago)
    return sampleDay(today, v.day) + (v.at ? ` ${v.at}` : '')
  }

  const details: string[] = []
  for (const t of template.tables) {
    const name = await createTable(tx, cat, at(t.name), false)
    for (const { from, note: _, look, ...field } of t.fields) {
      const now = await load()
      await addField(tx, now, now.table(name), { ...field, ...(from && { linkTable: at(from) }) })
      if (look) await cat.meta.saveLook(name, field.name, look)
    }
    const now = await load(), table = now.table(name)
    const added = await insertRows(tx, now, table, t.rows.map((r) => Object.fromEntries(t.fields.flatMap((f, i) => (f.from === t.name ? [] : [[f.name, cell(f.from, r[i]!)]])))))
    ids.set(t.name, new Map(t.rows.map((r, i) => [String(r[0]), added[i]!])))
    // 連到自己這張表的，要等每一筆都有編號。
    const own = t.fields.flatMap((f, i) => (f.from === t.name ? [{ name: f.name, i }] : []))
    if (own.length) for (const [n, r] of t.rows.entries()) await updateRow(tx, now, table, added[n]!, Object.fromEntries(own.map(({ name: field, i }) => [field, cell(t.name, r[i]!)])))
    await history.saveImport(tx, now, table, { file: `${learner ? '練習' : '範本'}：${template.name}`, added, edits: [] }, owner, cat.meta.db)
    await cat.meta.saveSample(name, { template: template.id, group, ids: added, ...(learner && { practice: { user: learner, part: t.name, at: started } }) })
    if (t.months) {
      const columns = t.fields.flatMap(({ name: field }) => { const [, month] = /^(\d{1,2})月$/.exec(field) ?? []; return month ? [{ field, at: `${today.slice(0, 4)}-${month.padStart(2, '0')}-01`, measure: '' }] : [] })
      details.push(await spreadTable(tx, now, table, { columns, dated: true, by: '月份', values: [{ measure: '', value: t.months.value }] }, freeName(prefix + t.months.name, taken)))
    }
  }
  const zoned = (f: Formula): Formula => ({ ...f, steps: f.steps.map((s) => (s.untilToday === undefined ? s : { ...s, untilToday: timeZone })), ...(f.text && { text: { ...f.text, timeZone } }) })

  for (const c of template.computed) {
    const now = await load(), table = now.table(at(c.table))
    if ('lookup' in c) { await setLookups(now, table, now.field(table, c.link), c.lookup); continue }
    if ('formula' in c) await saveFormula(tx, now, table, null, c.name, zoned(c.formula))
    else await saveRollup(tx, now, table, null, c.name, { ...c.rollup, table: at(c.rollup.table), ...(c.rollup.during && { during: { ...c.rollup.during, timeZone } }) })
    if (c.look) await cat.meta.saveLook(table.name, c.name, c.look)
  }

  const all = await load(), views = new Map<string, string>()
  const tile = (t: Tile): Tile => ({ ...t, table: at(t.table), ...(t.view && { view: views.get(`${t.table}/${t.view}`)! }) })
  // 報告會用到其他的圖，所以最後才建立。
  for (const last of [false, true]) {
    for (const t of template.tables) {
      const table = all.table(at(t.name))
      for (const v of t.views) {
        if ((v.kind === 'overview') !== last) continue
        const config: ViewConfig = { ...emptyConfig(), ...v.config, ...(v.config.tiles && { tiles: v.config.tiles.map(tile) }),
          ...(v.config.across && { across: template.tables.reduce((a, x) => renameTableIn(a, x.name, at(x.name))!, v.config.across) }) }
        views.set(`${t.name}/${v.name}`, (await cat.meta.createView(table.name, v.kind, v.name, config)).id)
      }
      if (last) continue
      for (const rule of t.rules ?? []) await createRule(tx, all, table, rule)
      if (t.sets) await cat.meta.saveSets(table, t.sets)
      if (t.marks) await cat.meta.saveMarks(table, t.marks, all.tables)
      if (t.totals || t.order) await cat.meta.saveLayout(table.name, { ...(t.totals && { totals: t.totals }), ...(t.order && { order: t.order }) })
      // 範例資料還沒有人看過，不寫「確認過」。
      if (t.check) await cat.meta.saveCheck(table.name, t.check, owner.user, false)
      if (t.gate && manager) {
        const gate: GateConfig = { fields: t.gate.fields, add: false, del: false, only: null, people: [] }
        await cat.meta.db.query('insert into tabloom.gates values ($1, $2, $3)', [cat.meta.database, table.name, gate])
      }
      for (const { name, config } of t.automations ?? []) {
        const rule = { ...config, ...(config.create && { create: { ...config.create, table: at(config.create.table) } }), zone: timeZone, seenBy: [] }
        checkAutomation(all, table, rule)
        await cat.meta.db.query('insert into tabloom.automations (database_id, table_name, name, config, user_id) values ($1, $2, $3, $4, $5)', [cat.meta.database, table.name, name, rule, owner.user])
      }
      await saveNotes(tx, all, table, { table: t.note, fields: Object.fromEntries(t.fields.flatMap((f) => (f.note ? [[f.name, f.note]] : []))) })
    }
  }
  return { names, details, ids }
}

/**
 * 和這張表同一次建立的範例還剩哪些、哪些可以刪掉。自己填的資料用到的範例留著，刪了那一格會變空白。
 * keepEdited 是改過的範例也留著，連同它用到的。
 */
export async function findSamples(settings: Db, target: Db, cat: Catalog, name: string, keepEdited: boolean, user: string): Promise<Samples | null> {
  const saved = await cat.meta.samples(), mine = saved.get(cat.table(name).name)
  if (!mine || mine.practice) return null
  const tables = cat.tables.filter((t) => saved.get(t.name)?.group === mine.group && t.primaryKey)
  if (!tables.every((t) => canKeep(t) && t.can.delete)) return null
  const key = (table: string, id: string) => JSON.stringify([table, id])
  const found = await Promise.all(tables.map(async (table) => {
    const rows = await getRows(target, cat, table, saved.get(table.name)!.ids)
    const { rows: [count] } = await target.query<{ n: number }>(`select count(*)::int as n from ${cat.ref(table)}`)
    const { rows: edits } = await settings.query<{ row: string }>(
      `select distinct row_id as row from tabloom.history where database_id = $1 and table_oid = $2 and action = 'update' and row_id = any($3)`,
      [cat.meta.database, await tableOid(target, cat, table), rows.map((r) => r.id)])
    const changed = new Set(edits.map((e) => e.row))
    return { table, oid: await tableOid(target, cat, table), rows, own: count!.n - rows.length, edited: rows.filter((r) => changed.has(r.id!)) }
  }))
  if (!found.some((f) => f.rows.length)) return null

  const samples = new Set(found.flatMap((f) => f.rows.map((r) => key(f.table.name, r.id!))))
  const links: { from: string; to: string }[] = []
  for (const { table, rows } of found) {
    for (const { table: source, field } of cat.incomingLinks(table.name)) {
      // 照寬表填的每一格就是這一筆的內容，跟著刪除。
      if (!source.primaryKey || field.lookup || cat.cellsIn(source.name).some((c) => c.table === table && c.cell.link === field.name)) continue
      const { rows: pairs } = await target.query<{ from: string; to: string }>(field.via
        ? `select ${quote(field.via.from)}::text as "from", ${quote(field.via.to)}::text as "to" from ${cat.ref(field.via.table)} where ${quote(field.via.to)}::text = any($1)`
        : `select ${quote(source.primaryKey)}::text as "from", ${quote(field.name)}::text as "to" from ${cat.ref(source)} where ${quote(field.name)}::text = any($1)`, [rows.map((r) => r.id)])
      links.push(...pairs.map((p) => ({ from: key(source.name, p.from), to: key(table.name, p.to) })))
    }
  }
  const kept = new Set(keepEdited ? found.flatMap((f) => f.edited.map((r) => key(f.table.name, r.id!))) : [])
  const busy = new Set<string>()
  for (let more = true; more;) {
    more = false
    for (const { from, to } of links) {
      if (kept.has(to) || (samples.has(from) && !kept.has(from))) continue
      kept.add(to); busy.add(to); more = true
    }
  }
  const named = (table: (typeof found)[number]['table'], rows: (typeof found)[number]['rows']) =>
    rows.map((r) => { const v = table.labelField ? r.values[table.labelField] : null; return { id: r.id!, label: v === null || v === undefined ? null : String(v) } })
  // 連到別人的先刪，被連的最後刪。
  const ordered: typeof found = []
  for (let rest = found; rest.length;) {
    const free = rest.filter((f) => !cat.incomingLinks(f.table.name).some((l) => l.table !== f.table && rest.some((r) => r.table === l.table)))
    const next = free.length ? free : rest
    ordered.push(...next)
    rest = rest.filter((f) => !next.includes(f))
  }
  const { rows: others } = await settings.query<{ email: string }>(
    `select u.email from tabloom.history h join tabloom.users u on u.id = h.user_id
      where h.database_id = $1 and h.table_oid = any($2) and h.user_id <> $3 and u.active group by u.id, u.email order by max(h.at) desc`, [cat.meta.database, found.map((f) => f.oid), user])
  return { template: mine.template, others: others.map((o) => o.email), tables: ordered.map((f) => ({
    name: f.table.name, own: f.own, edited: named(f.table, f.edited),
    busy: named(f.table, f.rows.filter((r) => busy.has(key(f.table.name, r.id!)))),
    ids: f.rows.map((r) => r.id!).filter((id) => !kept.has(key(f.table.name, id))),
  })) }
}
