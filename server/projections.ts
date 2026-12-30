import { createHash, hkdfSync } from 'node:crypto'
import type pg from 'pg'
import { canProject, FILL_ROWS, MAX_MADE, MAX_MADE_OPTIONS, TRY_ROWS, type MadeField, type MadeMarks, type Projection, type ProjectionState, type ProjectionTry } from '../shared/project.ts'
import type { CellValue, Field, Row, Table } from '../shared/types.ts'
import type { Catalog } from './catalog.ts'
import { updateRows } from './changes.ts'
import { quote, type Db } from './db.ts'
import { UserError } from './errors.ts'
import type { Entry } from './history.ts'
import { askCells, askPlan, type Projector } from './projector.ts'
import { getRows } from './rows.ts'
import { addField, checkName, dropField } from './schema.ts'

// AI 從一欄文字產生的欄位是一般的欄位，誰都能照常修改。這裡只記得每一筆是看著哪一份原文、填了什麼：
// 現在的內容和當時填的不一樣，就是有人改過，不再動它；原文或指示和當時的不一樣，就提醒要重算。

/** source 是當時原文的雜湊值，cells 是每一欄填了什麼的雜湊值。seen、then 是那一次填之前與之後的內容。 */
interface Mark { source: string | null; cells: Record<string, string>; before: { source: string | null; cells: Record<string, string>; seen: Record<string, string>; then: Record<string, string> } | null }
type Output = Projection['outputs'][number]
interface Judged { id: string; text: string | null; open: Output[]; known: boolean; row: Row }
/** 找還沒填的時候一次看幾筆。 */
const PAGE = 2000

const blank = (v: unknown) => v === null || v === undefined || String(v).trim() === ''
const hash = (salt: string, id: string, text: string) => createHash('sha256').update(`${salt}\n${id}\n${text}`).digest('hex')

export function cleanFields(fields: MadeField[]): MadeField[] {
  const clean = fields.map((f) => ({ name: checkName(f.name, '欄位'), options: [...new Set(f.options.map((o) => o.trim()).filter(Boolean))] }))
  if (!clean.length) throw new UserError('看不出要產生哪些欄位。請在指示裡寫出來，例如「產生三個欄位：問題類型、急迫程度、對方心情」。')
  if (clean.length > MAX_MADE) throw new UserError(`一次最多產生 ${MAX_MADE} 欄。`)
  if (new Set(clean.map((f) => f.name)).size !== clean.length) throw new UserError('有兩欄的名稱一樣，請改成不同的。')
  const many = clean.find((f) => f.options.length > MAX_MADE_OPTIONS)
  if (many) throw new UserError(`「${many.name}」的選項太多，最多 ${MAX_MADE_OPTIONS} 個，之後才好分組。`)
  return clean
}

export function sourceOf(cat: Catalog, table: Table, name: string): Field {
  const f = cat.field(table, name)
  if (!canProject(f)) throw new UserError(`「${name}」不能給 AI 看。請選自己打字的文字欄位。`)
  if (!table.primaryKey) throw new UserError(`「${table.name}」沒有單一欄位的主鍵，只能檢視。`, 409)
  return f
}

/** 先看幾筆，什麼都不會存。fields 是使用者改過的欄位，沒有就由 AI 建議。 */
export async function tryOut(ai: Projector, db: Db, cat: Catalog, table: Table, input: { field: string; instruction: string; fields?: MadeField[] }): Promise<ProjectionTry> {
  const col = `r.${quote(sourceOf(cat, table, input.field).name)}`, pk = `r.${quote(table.primaryKey!)}`
  const { rows } = await db.query<{ id: string; text: string; total: string }>(
    `select ${pk}::text as id, ${col} as text, count(*) over () as total from ${cat.ref(table)} r where btrim(${col}) <> '' order by ${pk} desc limit ${TRY_ROWS}`)
  if (!rows.length) throw new UserError(`「${input.field}」還沒有內容，先填幾筆再試。`)
  const texts = rows.map((r) => r.text)
  const fields = cleanFields(input.fields ?? await askPlan(ai, input.instruction, texts))
  const cells = await askCells(ai, input.instruction, fields, texts)
  return { fields, rows: rows.map(({ id, text }, i) => ({ id, text, cells: cells[i]! })), total: Number(rows[0]!.total) }
}

export class Projections {
  readonly #db: pg.Pool
  readonly #key: Buffer
  constructor(db: pg.Pool, secret: string) {
    this.#db = db
    this.#key = Buffer.from(hkdfSync('sha256', secret, '', 'tabloom projections', 32))
  }

  /** 指示算在裡面，改了指示，每一筆就都要重算。 */
  #salts({ id, instruction }: Projection) {
    const salt = (what: string) => createHash('sha256').update(this.#key).update(what).digest('hex')
    return { source: salt(`source\n${id}\n${instruction}`), cell: (key: number | string) => salt(`cell\n${id}\n${key}`) }
  }

  /** 建立欄位並存下設定。用 cat 的設定資料庫連線，才會和結構一起成功或失敗。 */
  async create(tx: pg.PoolClient, cat: Catalog, table: Table, input: { field: string; instruction: string; fields: MadeField[] }) {
    sourceOf(cat, table, input.field)
    const fields = cleanFields(input.fields)
    for (const f of fields) await addField(tx, cat, table, { name: f.name, kind: f.options.length ? 'select' : 'text', options: f.options })
    const { rows: [r] } = await cat.meta.db.query<{ id: string }>(
      'insert into tabloom.projections (database_id, table_name, field_name, instruction, outputs) values ($1, $2, $3, $4, $5) returning id::text',
      [cat.meta.database, table.name, input.field, input.instruction.trim(), JSON.stringify(fields.map((f, i) => ({ key: i + 1, name: f.name })))])
    return { id: r!.id, fields: fields.map((f) => f.name) }
  }

  async find(cat: Catalog, table: Table, id: string): Promise<Projection> {
    const p = (await cat.meta.projections()).find((p) => p.id === id && p.table === table.name)
    // 看不到原文的人當作沒有這回事。
    if (!p || !table.fields.some((f) => f.ai?.id === id)) throw new UserError('這幾欄已經不是由 AI 產生的了，請重新整理。', 404)
    return { ...p, outputs: p.outputs.filter((o) => table.fields.some((f) => f.name === o.name && f.ai?.id === id)) }
  }

  async instruct(cat: Catalog, id: string, instruction: string) {
    await cat.meta.db.query('update tabloom.projections set instruction = $2 where id = $1', [id, instruction.trim()])
  }

  /** 變成一般的欄位；withFields 是連欄位一起拿掉，有人改過就不拿。 */
  async remove(tx: pg.PoolClient, cat: Catalog, table: Table, id: string, withFields: boolean) {
    const p = await this.find(cat, table, id)
    if (withFields) {
      await tx.query(`lock table ${cat.ref(table)} in share row exclusive mode`)
      let edited = 0
      for await (const page of this.#pages(tx, cat, table, p)) edited += page.filter(({ values, mark }) => p.outputs.some((o) => !blank(values[o.name]) && !this.#same(p, mark, o, values))).length
      if (edited) throw new UserError(`這幾欄有 ${edited} 筆已經有人改過，所以沒有拿掉。不要的話，請在欄位的選單逐一刪除。`, 409)
      for (const o of p.outputs) await dropField(tx, cat, table, cat.field(table, o.name))
    }
    await cat.meta.db.query('delete from tabloom.projections where id = $1', [id])
  }

  async #marks(id: string, rows: string[]) {
    const { rows: found } = await this.#db.query<Mark & { row: string }>('select row_id as row, source, cells, before from tabloom.projected where projection_id = $1 and row_id = any($2)', [id, rows])
    return new Map(found.map(({ row, ...m }) => [row, m]))
  }

  #cell = (p: Projection, id: string, key: number | string, value: CellValue | undefined) => hash(this.#salts(p).cell(key), id, blank(value) ? '' : String(value))
  #known = (mark: Mark | undefined) => !!mark && mark.source !== null
  /** 這一格還是 AI 當時填的，沒有人動過。 */
  #same = (p: Projection, mark: (Mark & { id: string }) | undefined, o: Output, values: Row['values']) => mark !== undefined && this.#known(mark) && mark.cells[o.key] === this.#cell(p, mark.id, o.key, values[o.name])

  /** 依編號往下看一頁；原文只在資料庫裡算雜湊值，不必整欄搬過來。 */
  async page(db: Db, cat: Catalog, table: Table, p: Projection, after: string | null, ids?: string[]) {
    const pk = `r.${quote(table.primaryKey!)}`, type = cat.field(table, table.primaryKey!).pgType, src = `r.${quote(p.field)}`
    const { rows } = await db.query<{ id: string; source: string | null; cells: (string | null)[] }>(
      `select ${pk}::text as id, case when btrim(${src}) <> '' then encode(sha256(convert_to($1 || E'\\n' || ${pk}::text || E'\\n' || ${src}, 'UTF8')), 'hex') end as source,
              array[${p.outputs.map((o) => `r.${quote(o.name)}::text`).join(', ')}]::text[] as cells
         from ${cat.ref(table)} r where ${ids ? `${pk} = any($2::text[]::${type}[])` : `($2::text is null or ${pk} > $2::text::${type})`} order by ${pk} ${ids ? '' : `limit ${PAGE}`}`,
      [this.#salts(p).source, ids ?? after])
    const marks = await this.#marks(p.id, rows.map((r) => r.id))
    return rows.map((r) => {
      const mark = marks.get(r.id), values = Object.fromEntries(p.outputs.map((o, i) => [o.name, r.cells[i] ?? null])) as Row['values']
      const known = this.#known(mark), at = mark && { ...mark, id: r.id }
      // 沒有原文時，source 是空的；填過之後才清掉原文的，也要跟著清掉。
      const fresh = known && mark!.source === (r.source ?? '')
      /** 可以填的：AI 填過而且沒有人動過，或是從來沒有填過、現在空白的。 */
      const open = fresh ? [] : p.outputs.filter((o) => (known ? this.#same(p, at, o, values) : blank(values[o.name])))
      return { id: r.id, values, mark: at, known, fresh, open: open.map((o) => o.name), wants: open.length > 0 && (known || r.source !== null) }
    })
  }

  async *#pages(db: Db, cat: Catalog, table: Table, p: Projection) {
    for (let after: string | null = null; ;) {
      const page: Awaited<ReturnType<Projections['page']>> = await this.page(db, cat, table, p, after)
      yield page
      if (page.length < PAGE) return
      after = page.at(-1)!.id
    }
  }

  /** 畫面上這幾筆哪些是 AI 填的；counts 是連還沒填、要重算的筆數一起算。 */
  async marks(db: Db, cat: Catalog, table: Table, ids: string[], counts: boolean): Promise<MadeMarks> {
    const result: MadeMarks = { list: [], rows: {} }
    for (const id of new Set(table.fields.flatMap((f) => f.ai?.id ?? []))) {
      const p = await this.find(cat, table, id)
      const state: ProjectionState = { id, from: p.field, fields: p.outputs.map((o) => o.name) }
      if (counts) {
        Object.assign(state, { instruction: p.instruction, waiting: 0, stale: 0 })
        for await (const page of this.#pages(db, cat, table, p)) for (const r of page) if (r.wants) state[r.known ? 'stale' : 'waiting']!++
      }
      result.list.push(state)
      for (const r of ids.length ? await this.page(db, cat, table, p, null, ids) : []) {
        const made = p.outputs.filter((o) => this.#same(p, r.mark, o, r.values)).map((o) => o.name)
        const at = result.rows[r.id] ??= { made: [], stale: [] }
        at.made.push(...made.filter((n) => !blank(r.values[n])))
        if (!r.fresh) at.stale.push(...made)
      }
    }
    return result
  }

  /** 接著要填的一批，並先問好 AI；這時還沒有鎖住任何資料。 */
  async prepare(ai: Projector, db: Db, cat: Catalog, table: Table, p: Projection, after: string | null) {
    const picked: { id: string; known: boolean; open: string[] }[] = []
    let next: string | null = after
    while (picked.length < FILL_ROWS) {
      const page = await this.page(db, cat, table, p, next)
      for (const r of page) {
        next = r.id
        if (r.wants) picked.push(r)
        if (picked.length === FILL_ROWS) break
      }
      if (page.length < PAGE && (!page.length || next === page.at(-1)!.id)) { next = null; break }
    }
    const rows = new Map((await getRows(db, cat, table, picked.map((r) => r.id))).map((r) => [r.id, r]))
    const items = picked.flatMap((r): Judged[] => {
      const row = rows.get(r.id), text = row?.values[p.field]
      return row ? [{ id: r.id, known: r.known, open: p.outputs.filter((o) => r.open.includes(o.name)), text: blank(text) ? null : String(text), row }] : []
    })
    const fields = p.outputs.map((o) => { const f = cat.field(table, o.name); return { name: o.name, options: f.kind === 'select' ? f.options ?? [] : [], free: f.kind !== 'select' } })
    const asking = items.filter((i) => i.text !== null)
    const answers = asking.length ? await askCells(ai, p.instruction, fields, asking.map((i) => i.text!)) : []
    const cells = new Map(asking.map((item, i) => [item.id, answers[i]!]))
    return { next, items: items.map((item) => ({ ...item, answer: p.outputs.map((_, i) => cells.get(item.id)?.[i]?.value ?? null) })) }
  }

  /** 寫進去並記下填了什麼。這段時間裡原文或內容被改過的跳過，下次再算。 */
  async write(tx: pg.PoolClient, cat: Catalog, table: Table, p: Projection, items: Awaited<ReturnType<Projections['prepare']>>['items'], log: Entry[]) {
    const still = new Set((await getRows(tx, cat, table, items.map((i) => i.id), true)).map((r) => r.id))
    const answered = (i: (typeof items)[number]) => Object.fromEntries(p.outputs.flatMap((o, n) => (i.open.includes(o) ? [[o.name, i.answer[n]!]] : [])))
    const update = items.filter((i) => still.has(i.id)).map((i) => ({ id: i.id, values: answered(i), expect: Object.fromEntries([p.field, ...p.outputs.map((o) => o.name)].map((n) => [n, i.row.values[n] ?? null])) }))
    const { rows, undo } = await updateRows(tx, cat, table, update, log)
    const done = rows.map((r) => ({ after: r, item: items.find((i) => i.id === r.id)! }))
    const was = await this.#marks(p.id, done.map((d) => d.item.id)), { source } = this.#salts(p)
    const marks = done.map(({ after, item }) => {
      const all = (values: Row['values']) => Object.fromEntries(p.outputs.map((o) => [o.key, this.#cell(p, item.id, o.key, values[o.name])]))
      const old = was.get(item.id), [seen, then] = [all(item.row.values), all(after.values)]
      // 人改過的那幾欄留著 AI 當時填的，之後才一直看得出是人改的；從來沒有填過的不算。
      const cells = { ...(item.known ? old!.cells : {}), ...Object.fromEntries(item.open.map((o) => [o.key, then[o.key]!])) }
      return { row: item.id, source: item.text === null ? '' : hash(source, item.id, item.text), cells,
        before: JSON.stringify(seen) === JSON.stringify(then) ? null : { source: old?.source ?? null, cells: old?.cells ?? {}, seen, then } }
    })
    await this.#save(this.#db, p.id, marks)
    const unknown = done.reduce((n, { item }) => n + (item.text === null ? 0 : p.outputs.filter((o, i) => item.open.includes(o) && item.answer[i] === null).length), 0)
    // 本來就空白、填完還是空白的，不必復原。
    const moved = undo.filter((u) => Object.keys(u.values).some((n) => u.values[n] !== u.expect![n]))
    return { rows, undo: moved.length ? { update: moved } : null, filled: done.length, unknown, /** 沒有寫成時放回去。 */ back: async () => {
      await this.#db.query('delete from tabloom.projected where projection_id = $1 and row_id = any($2)', [p.id, marks.map((m) => m.row)])
      await this.#save(this.#db, p.id, [...was].map(([row, m]) => ({ row, ...m })))
    } }
  }

  async #save(db: Db, id: string, marks: ({ row: string } & Mark)[]) {
    if (marks.length) await db.query(`insert into tabloom.projected (projection_id, row_id, source, cells, before) select $1, * from unnest($2::text[], $3::text[], $4::jsonb[], $5::jsonb[])
      on conflict (projection_id, row_id) do update set source = excluded.source, cells = excluded.cells, before = excluded.before`,
      [id, marks.map((m) => m.row), marks.map((m) => m.source), marks.map((m) => JSON.stringify(m.cells)), marks.map((m) => m.before && JSON.stringify(m.before))])
  }

  /** 按了復原或重做：內容回到那一次填之前（或之後）的，狀態也跟著回去，才不會被當成是人改的。 */
  async back(cat: Catalog, table: Table, rows: Row[]) {
    for (const id of new Set(table.fields.flatMap((f) => f.ai?.id ?? []))) {
      const p = await this.find(cat, table, id), marks = await this.#marks(id, rows.map((r) => r.id!))
      await this.#save(this.#db, id, rows.flatMap((r) => {
        const m = marks.get(r.id!), b = m?.before
        if (!m || !b || p.outputs.some((o) => b.seen[o.key] !== this.#cell(p, r.id!, o.key, r.values[o.name]))) return []
        return [{ row: r.id!, source: b.source, cells: b.cells, before: { source: m.source, cells: m.cells, seen: b.then, then: b.seen } }]
      }))
    }
  }

  /** 選項改名後，AI 填的還是 AI 填的。 */
  async renamed(p: Projection, name: string, names: ReadonlyMap<string, string>) {
    const key = p.outputs.find((o) => o.name === name)?.key
    if (key === undefined || !names.size) return
    const { rows } = await this.#db.query<Mark & { row: string }>('select row_id as row, source, cells, before from tabloom.projected where projection_id = $1', [p.id])
    await this.#save(this.#db, p.id, rows.flatMap((m) => {
      const to = new Map([...names].map(([from, to]) => [this.#cell(p, m.row, key, from), this.#cell(p, m.row, key, to)]))
      const swap = (cells: Record<string, string>) => (to.has(cells[key]!) ? { ...cells, [key]: to.get(cells[key]!)! } : cells)
      const next = { ...m, cells: swap(m.cells), before: m.before && { ...m.before, cells: swap(m.before.cells), seen: swap(m.before.seen), then: swap(m.before.then) } }
      return JSON.stringify(next) === JSON.stringify(m) ? [] : [next]
    }))
  }
}
