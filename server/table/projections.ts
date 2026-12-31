import { createHash, hkdfSync } from 'node:crypto'
import type pg from 'pg'
import { canProject, FILL_ROWS, MAX_MADE, MAX_MADE_OPTIONS, MAX_SHORT, REVIEW_ROWS, type Filled, type MadeAnswers, type MadeCell, type MadeField, type MadeMarks, type Projection, type ProjectionState, type ToFill } from '../../shared/table/project.ts'
import type { CellValue, Field, Row, Table } from '../../shared/types.ts'
import type { Catalog } from './catalog.ts'
import { updateRows } from '../row/changes.ts'
import { quote, type Db } from '../db.ts'
import { UserError } from '../errors.ts'
import type { Entry } from '../row/history.ts'
import { getRows } from '../row/rows.ts'
import { addField, checkName, dropField } from './schema.ts'
import { Secrets } from '../secrets.ts'

// 從一欄文字整理出來的欄位是一般的欄位，誰都能照常修改。題目定在這裡，內容由維護的人的 AI 送回來（tell_keeper），他確認後才寫入。
// 這裡只記得每一筆是看著哪一份原文、填了什麼：
// 現在的內容和當時填的不一樣，就是有人改過，不再動它；原文或指示和當時的不一樣，就提醒要重算。

/** source 是當時原文的雜湊值，cells 是每一欄填了什麼的雜湊值。seen、then 是那一次填之前與之後的內容。 */
interface Mark { source: string | null; cells: Record<string, string>; before: { source: string | null; cells: Record<string, string>; seen: Record<string, string>; then: Record<string, string> } | null }
type Output = Projection['outputs'][number]
interface Judged { id: string; text: string | null; open: Output[]; known: boolean; row: Row; answer: (string | null)[] }
/** AI 送回來、等著確認的；cells 用 key 對應欄位。加密保存，因為 quote 抄了原文。 */
type Answer = Record<string, MadeCell>
/** 放著沒有確認，過這麼多天就刪除。 */
const KEEP_DAYS = 30
/** 找還沒填的時候一次看幾筆。 */
const PAGE = 2000

const blank = (v: unknown) => v === null || v === undefined || String(v).trim() === ''
const hash = (salt: string, id: string, text: string) => createHash('sha256').update(`${salt}\n${id}\n${text}`).digest('hex')

export function cleanFields(fields: MadeField[]): MadeField[] {
  const clean = fields.map((f) => ({ name: checkName(f.name, '欄位'), options: [...new Set(f.options.map((o) => o.trim()).filter(Boolean))] }))
  if (!clean.length) throw new UserError('請寫下要多出哪些欄位，例如「問題類型」。')
  if (clean.length > MAX_MADE) throw new UserError(`一次最多加 ${MAX_MADE} 欄。`)
  if (new Set(clean.map((f) => f.name)).size !== clean.length) throw new UserError('有兩欄的名稱一樣，請改成不同的。')
  const many = clean.find((f) => f.options.length > MAX_MADE_OPTIONS)
  if (many) throw new UserError(`「${many.name}」的選項太多，最多 ${MAX_MADE_OPTIONS} 個，之後才好分組。`)
  return clean
}

export function sourceOf(cat: Catalog, table: Table, name: string): Field {
  const f = cat.field(table, name)
  if (!canProject(f)) throw new UserError(`「${name}」不能拿來整理。請選自己打字的文字欄位。`)
  if (!table.primaryKey) throw new UserError(`「${table.name}」沒有單一欄位的主鍵，只能檢視。`, 409)
  return f
}

export class Projections {
  readonly #db: pg.Pool
  readonly #key: Buffer
  readonly #secrets: Secrets
  constructor(db: pg.Pool, secret: string) {
    this.#db = db
    this.#key = Buffer.from(hkdfSync('sha256', secret, '', 'tabloom projections', 32))
    this.#secrets = new Secrets(secret, 'tabloom project answers')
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

  async purge() { await this.#db.query('delete from tabloom.project_answers where at < now() - make_interval(days => $1)', [KEEP_DAYS]) }

  async #marks(id: string, rows: string[]) {
    const { rows: found } = await this.#db.query<Mark & { row: string }>('select row_id as row, source, cells, before from tabloom.projected where projection_id = $1 and row_id = any($2)', [id, rows])
    return new Map(found.map(({ row, ...m }) => [row, m]))
  }

  /** 原文或說明在這之後改過的，就不算數。 */
  async #answers(id: string, rows: string[]) {
    const { rows: found } = await this.#db.query<{ row: string; source: string; payload: Buffer }>('select row_id as row, source, payload from tabloom.project_answers where projection_id = $1 and row_id = any($2)', [id, rows])
    return new Map(found.map(({ row, source, payload }) => [row, { source, cells: JSON.parse(this.#secrets.decrypt(payload, id)) as Answer }]))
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
    const list = rows.map((r) => r.id), marks = await this.#marks(p.id, list), answers = await this.#answers(p.id, list)
    const outputs = p.outputs.map((o) => ({ o, f: cat.field(table, o.name) }))
    return rows.map((r) => {
      const mark = marks.get(r.id), values = Object.fromEntries(p.outputs.map((o, i) => [o.name, r.cells[i] ?? null])) as Row['values']
      const known = this.#known(mark), at = mark && { ...mark, id: r.id }
      // 沒有原文時，source 是空的；填過之後才清掉原文的，也要跟著清掉。
      const fresh = known && mark!.source === (r.source ?? '')
      /** 可以填的：AI 填過而且沒有人動過，或是從來沒有填過、現在空白的。 */
      const open = fresh ? [] : p.outputs.filter((o) => (known ? this.#same(p, at, o, values) : blank(values[o.name])))
      // 送回來以後選項被改掉的，要重新填。
      const sent = answers.get(r.id), answer = sent && r.source !== null && sent.source === r.source ? sent.cells : undefined
      const ready = !!answer && open.length > 0 && open.every((o) => { const { f } = outputs.find((x) => x.o === o)!, a = answer[o.key]; return !!a && (a.value === null || f.kind !== 'select' || !!f.options?.includes(a.value)) })
      // 原文清掉了，AI 填的也該清掉，不必再問 AI。
      const blanked = known && r.source === null && open.some((o) => !blank(values[o.name]))
      return { id: r.id, source: r.source, values, mark: at, known, fresh, open, wants: r.source !== null && open.length > 0 && !ready, answer: ready ? answer : undefined, blanked, ready: ready || blanked }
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

  /** 畫面上這幾筆哪些是 AI 填的；counts 是連還沒填、要重填、等確認的筆數一起算。 */
  async marks(db: Db, cat: Catalog, table: Table, ids: string[], counts: boolean): Promise<MadeMarks> {
    const result: MadeMarks = { list: [], rows: {} }
    for (const id of new Set(table.fields.flatMap((f) => f.ai?.id ?? []))) {
      const p = await this.find(cat, table, id)
      const state: ProjectionState = { id, from: p.field, fields: p.outputs.map((o) => o.name) }
      if (counts) {
        Object.assign(state, { instruction: p.instruction, waiting: 0, stale: 0, ready: 0 })
        for await (const page of this.#pages(db, cat, table, p)) for (const r of page) if (r.wants || r.ready) state[r.ready ? 'ready' : r.known ? 'stale' : 'waiting']!++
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

  /** 給 AI 看的題目：每一組要從哪一欄看出什麼、還有幾筆。 */
  async tasks(db: Db, cat: Catalog, table: Table): Promise<ToFill[]> {
    const list: ToFill[] = []
    for (const id of new Set(table.fields.flatMap((f) => f.ai?.id ?? []))) {
      const p = await this.find(cat, table, id)
      let left = 0
      for await (const page of this.#pages(db, cat, table, p)) left += page.filter((r) => r.wants).length
      list.push({ set: id, readFrom: p.field, ...(p.instruction && { how: p.instruction }), fields: p.outputs.map((o) => { const f = cat.field(table, o.name); return { field: o.name, ...(f.kind === 'select' && { options: f.options ?? [] }) } }), left })
    }
    return list
  }

  /** 接下來要填的幾筆，只給原文，不給別的欄位。 */
  async next(db: Db, cat: Catalog, table: Table, id: string, limit = FILL_ROWS) {
    const task = (await this.tasks(db, cat, table)).find((t) => t.set === id), p = await this.find(cat, table, id)
    const picked: string[] = []
    for await (const page of this.#pages(db, cat, table, p)) {
      for (const r of page) if (r.wants && picked.length < limit) picked.push(r.id)
      if (picked.length === limit) break
    }
    const rows = picked.length ? await getRows(db, cat, table, picked) : []
    return { ...task!, rows: rows.map((r) => ({ id: r.id!, text: String(r.values[p.field] ?? '') })) }
  }

  /** 收下 AI 送回來的，先不寫進表格。原文可能藏著給 AI 的指令，所以只收選項裡有、說得出依據哪幾個字的。 */
  async receive(db: Db, cat: Catalog, table: Table, id: string, list: Filled[]) {
    const p = await this.find(cat, table, id), ids = list.map((x) => x.id)
    if (new Set(ids).size !== ids.length) throw new UserError('同一筆只能寫一次。')
    const rows = new Map((await getRows(db, cat, table, ids)).map((r) => [r.id, r])), open = new Map((await this.page(db, cat, table, p, null, ids)).map((r) => [r.id, r.open.length > 0]))
    const bare = (s: string) => s.normalize('NFKC').replace(/\s+/g, '').toLowerCase()
    const { source } = this.#salts(p), saved: { row: string; source: string; payload: Buffer }[] = []
    let skipped = 0
    for (const { id: row, values } of list) {
      const text = rows.get(row)?.values[p.field]
      if (!rows.has(row)) throw new UserError(`「${table.name}」裡沒有 id 是「${row}」的資料。id 照 query_table 的 toFill 回傳的寫。`, 404)
      if (blank(text) || !open.get(row)) { skipped++; continue }
      const other = values.find((v) => !p.outputs.some((o) => o.name === v.field))
      if (other) throw new UserError(`id「${row}」的「${other.field}」不在這一組裡。只能填：${p.outputs.map((o) => o.name).join('、')}。`)
      const cells: Answer = {}
      for (const o of p.outputs) {
        const at = `id「${row}」的「${o.name}」`, f = cat.field(table, o.name), v = values.find((x) => x.field === o.name)
        if (!v) throw new UserError(`${at}沒有寫。原文看不出來的，把 value 寫成空字串，不要猜。`)
        const value = v.value.normalize('NFC').replace(/\s+/g, ' ').trim(), quoted = v.quote?.trim() ?? ''
        if (!value) { cells[o.key] = { value: null }; continue }
        if (f.kind === 'select' && !f.options?.includes(value)) throw new UserError(`${at}不能填「${value}」。只能填：${f.options?.join('、')}；都不符合就寫空字串。`)
        if (value.length > MAX_SHORT) throw new UserError(`${at}太長，最多 ${MAX_SHORT} 字。`)
        if (!bare(quoted) || !bare(String(text)).includes(bare(quoted))) throw new UserError(`${at}的 quote 要照抄原文裡的幾個字，說明為什麼填「${value}」；原文沒有依據就把 value 寫成空字串。`)
        cells[o.key] = { value, quote: quoted }
      }
      saved.push({ row, source: hash(source, row, String(text)), payload: this.#secrets.encrypt(JSON.stringify(cells), p.id) })
    }
    if (saved.length) await this.#db.query(`insert into tabloom.project_answers (projection_id, row_id, source, payload) select $1, * from unnest($2::text[], $3::text[], $4::bytea[])
      on conflict (projection_id, row_id) do update set source = excluded.source, payload = excluded.payload, at = now()`, [p.id, saved.map((s) => s.row), saved.map((s) => s.source), saved.map((s) => s.payload)])
    return { received: saved.length, skipped, left: (await this.tasks(db, cat, table)).find((t) => t.set === id)!.left }
  }

  /** 等著確認的，和原文放在一起看。 */
  async answers(db: Db, cat: Catalog, table: Table, id: string): Promise<MadeAnswers> {
    const p = await this.find(cat, table, id), picked: Awaited<ReturnType<Projections['page']>> = []
    let total = 0
    for await (const page of this.#pages(db, cat, table, p)) for (const r of page) if (r.ready && total++ < REVIEW_ROWS) picked.push(r)
    const rows = new Map((picked.length ? await getRows(db, cat, table, picked.map((r) => r.id)) : []).map((r) => [r.id, r]))
    return { fields: p.outputs.map((o) => o.name), total, rows: picked.flatMap((r) => {
      const row = rows.get(r.id)
      return row ? [{ id: r.id, seen: this.#seen(p, r), text: String(row.values[p.field] ?? ''), cells: p.outputs.map((o): MadeCell => (r.open.includes(o) ? r.answer?.[o.key] ?? { value: null } : { value: blank(r.values[o.name]) ? null : String(r.values[o.name]), kept: true })) }] : []
    }) }
  }

  /** 不要的，回到還沒填，AI 下次會再看一次。 */
  async reject(id: string, ids: string[]) { await this.#db.query('delete from tabloom.project_answers where projection_id = $1 and row_id = any($2)', [id, ids]) }

  /** 他看到的那一份：原文、會填進去的內容，和會動到哪幾格。 */
  #seen = (p: Projection, r: Awaited<ReturnType<Projections['page']>>[number]) =>
    hash(this.#salts(p).source, r.id, JSON.stringify([r.source, r.values, r.open.map((o) => [o.key, r.answer?.[o.key]?.value ?? null])])).slice(0, 24)

  /** 他勾選的那幾筆。看過以後原文、內容或 AI 送來的又改了的，不算數。 */
  async chosen(db: Db, cat: Catalog, table: Table, p: Projection, asked: { id: string; seen: string }[]): Promise<Judged[]> {
    const was = new Map(asked.map((a) => [a.id, a.seen])), picked = (await this.page(db, cat, table, p, null, [...was.keys()])).filter((r) => r.ready && this.#seen(p, r) === was.get(r.id)), rows = new Map((picked.length ? await getRows(db, cat, table, picked.map((r) => r.id)) : []).map((r) => [r.id, r]))
    return picked.flatMap((r): Judged[] => {
      const row = rows.get(r.id), text = row?.values[p.field]
      return row ? [{ id: r.id, known: r.known, open: r.open, text: blank(text) ? null : String(text), row, answer: p.outputs.map((o) => r.answer?.[o.key]?.value ?? null) }] : []
    })
  }

  /** 寫進去並記下填了什麼。這段時間裡原文或內容被改過的跳過，下次再算。 */
  async write(tx: pg.PoolClient, cat: Catalog, table: Table, p: Projection, items: Judged[], log: Entry[]) {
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
