import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import Fastify, { type FastifyInstance } from 'fastify'
import fastifyStatic from '@fastify/static'
import type pg from 'pg'
import type { CellValue, EditableKind, ViewConfig } from '../shared/types.ts'
import { Catalog, ensureMeta } from './catalog.ts'
import { transaction, type Db } from './db.ts'
import { explainPgError, UserError } from './errors.ts'
import * as rows from './rows.ts'
import * as schemaOps from './schema.ts'

const str = { type: 'string', maxLength: 10_000 } as const
const name = { type: 'string', maxLength: 200 } as const
const object = (properties: Record<string, unknown>, required: string[] = []) =>
  ({ type: 'object', properties, required, additionalProperties: false }) as const
const list = (items: unknown, maxItems = 100) => ({ type: 'array', items, maxItems }) as const

const kind = { type: 'string', enum: ['text', 'longtext', 'number', 'checkbox', 'date', 'datetime', 'select', 'link'] }
const filters = list(object({ field: name, op: name, value: str }, ['field', 'op']))
const sorts = list(object({ field: name, desc: { type: 'boolean' } }, ['field', 'desc']))
const match = { type: 'string', enum: ['all', 'any'] }
const viewConfig = object({ match, filters, sorts, hidden: list(name, 2000) }, ['match', 'filters', 'sorts', 'hidden'])
const rowValues = {
  type: 'object',
  properties: { values: { type: 'object', additionalProperties: { type: ['string', 'number', 'boolean', 'null'] } } },
  required: ['values'],
} as const

interface TableParams { table: string }
interface FieldParams extends TableParams { field: string }
interface RowParams extends TableParams { id: string }

export interface AppOptions {
  pool: pg.Pool
  schema: string
  /** 允許的 Host 標頭；沒有登入機制時，用來擋下惡意網頁透過 DNS 指到本機的請求。 */
  allowedHosts?: string[]
  logger?: boolean
}

export async function createApp({ pool, schema, allowedHosts, logger = false }: AppOptions): Promise<FastifyInstance> {
  const { rows: [server] } = await pool.query<{ version: number; found: boolean }>(
    `select current_setting('server_version_num')::int as version, to_regnamespace(quote_ident($1)) is not null as found`, [schema])
  if (server!.version < 160000) throw new Error('tabloom 需要 PostgreSQL 16 以上。')
  if (!server!.found) throw new Error(`資料庫裡沒有「${schema}」這個 schema。`)
  await ensureMeta(pool)

  // 不自動轉型，否則空字串或數字會在驗證時被悄悄改成別的值。
  const app = Fastify({ logger, ajv: { customOptions: { coerceTypes: false, removeAdditional: false, allowUnionTypes: true } } })

  if (allowedHosts) {
    app.addHook('onRequest', async (req) => {
      if (!allowedHosts.includes(req.hostname)) throw new UserError('不允許的主機名稱。', 403)
    })
  }

  app.setErrorHandler((error: Error & { statusCode?: number; validation?: unknown }, req, reply) => {
    const known = error instanceof UserError ? error : explainPgError(error)
    if (known) return reply.code(known.status).send({ error: known.message })
    if (error.statusCode && error.statusCode < 500) return reply.code(error.statusCode).send({ error: `請求格式不正確：${error.message}` })
    req.log.error(error)
    if (!logger) console.error(error)
    return reply.code(500).send({ error: '伺服器發生錯誤，請稍後再試。' })
  })

  const load = (db: Db = pool) => Catalog.load(db, schema)
  /** 結構變更都在一個交易裡，失敗時表格與設定一起還原。 */
  const change = <T>(run: (tx: pg.PoolClient, cat: Catalog) => Promise<T>) =>
    transaction(pool, async (tx) => run(tx, await load(tx)))

  app.get('/api/tables', async () => (await load()).tables)

  app.post<{ Body: { name: string } }>('/api/tables', { schema: { body: object({ name }, ['name']) } },
    (req) => change(async (tx, cat) => ({ name: await schemaOps.createTable(tx, cat, req.body.name) })))

  app.patch<{ Params: TableParams; Body: { name: string } }>('/api/tables/:table', { schema: { body: object({ name }, ['name']) } },
    (req) => change(async (tx, cat) => ({ name: await schemaOps.renameTable(tx, cat, cat.table(req.params.table), req.body.name) })))

  app.delete<{ Params: TableParams }>('/api/tables/:table',
    (req) => change(async (tx, cat) => { await schemaOps.dropTable(tx, cat, cat.table(req.params.table)); return {} }))

  // ---- 欄位 ----

  app.post<{ Params: TableParams; Body: schemaOps.NewField }>('/api/tables/:table/fields',
    { schema: { body: object({ name, kind, options: list(name, 200), linkTable: name }, ['name', 'kind']) } },
    (req) => change(async (tx, cat) => ({ name: await schemaOps.addField(tx, cat, cat.table(req.params.table), req.body) })))

  app.get<{ Params: FieldParams; Querystring: { to: EditableKind } }>('/api/tables/:table/fields/:field/conversion',
    { schema: { querystring: object({ to: kind }, ['to']) } },
    async (req) => {
      const cat = await load()
      const table = cat.table(req.params.table)
      return schemaOps.previewConversion(pool, cat, table, cat.field(table, req.params.field), req.query.to)
    })

  app.patch<{ Params: FieldParams; Body: schemaOps.FieldChange }>('/api/tables/:table/fields/:field',
    { schema: { body: object({ name, kind, options: list(object({ name, was: name }, ['name']), 200), acceptLoss: { type: 'integer', minimum: 0 } }) } },
    (req) => change(async (tx, cat) => {
      const table = cat.table(req.params.table)
      return { name: await schemaOps.changeField(tx, cat, table, cat.field(table, req.params.field), req.body) }
    }))

  app.delete<{ Params: FieldParams }>('/api/tables/:table/fields/:field',
    (req) => change(async (tx, cat) => {
      const table = cat.table(req.params.table)
      await schemaOps.dropField(tx, cat, table, cat.field(table, req.params.field))
      return {}
    }))

  // ---- 資料列 ----

  app.post<{ Params: TableParams; Body: rows.RowQuery }>('/api/tables/:table/query',
    { schema: { body: object({
      match, filters, sorts, search: str,
      limit: { type: 'integer', minimum: 1, maximum: 500 }, offset: { type: 'integer', minimum: 0 },
    }, ['match', 'filters', 'sorts', 'search', 'limit', 'offset']) } },
    async (req) => {
      const cat = await load()
      return rows.listRows(pool, cat, cat.table(req.params.table), req.body)
    })

  app.post<{ Params: TableParams; Body: { values: Record<string, CellValue> } }>('/api/tables/:table/rows', { schema: { body: rowValues } },
    (req) => change((tx, cat) => rows.insertRow(tx, cat, cat.table(req.params.table), req.body.values)))

  app.patch<{ Params: RowParams; Body: { values: Record<string, CellValue> } }>('/api/tables/:table/rows/:id', { schema: { body: rowValues } },
    (req) => change((tx, cat) => rows.updateRow(tx, cat, cat.table(req.params.table), req.params.id, req.body.values)))

  app.delete<{ Params: RowParams }>('/api/tables/:table/rows/:id', async (req) => {
    const cat = await load()
    await rows.deleteRow(pool, cat, cat.table(req.params.table), req.params.id)
    return {}
  })

  app.get<{ Params: RowParams }>('/api/tables/:table/rows/:id/backlinks', async (req) => {
    const cat = await load()
    return rows.backlinks(pool, cat, cat.table(req.params.table), req.params.id)
  })

  app.get<{ Params: TableParams; Querystring: { search?: string } }>('/api/tables/:table/choices',
    { schema: { querystring: object({ search: str }) } },
    async (req) => {
      const cat = await load()
      return rows.linkChoices(pool, cat, cat.table(req.params.table), req.query.search ?? '')
    })

  // ---- 檢視 ----

  const viewName = (raw: string) => {
    if (!raw.trim()) throw new UserError('請輸入檢視名稱。')
    return raw.trim()
  }

  app.post<{ Params: TableParams; Body: { name: string; config: ViewConfig } }>('/api/tables/:table/views',
    { schema: { body: object({ name, config: viewConfig }, ['name', 'config']) } },
    (req) => change(async (tx, cat) => {
      const { rows: [view] } = await tx.query(
        `insert into tabloom_meta.views (schema_name, table_name, name, config) values ($1, $2, $3, $4) returning id::text, name, config`,
        [schema, cat.table(req.params.table).name, viewName(req.body.name), req.body.config])
      return view
    }))

  app.patch<{ Params: { id: string }; Body: { name?: string; config?: ViewConfig } }>('/api/views/:id',
    { schema: { body: object({ name, config: viewConfig }) } },
    async (req) => {
      const { rows: [view] } = await pool.query(
        `update tabloom_meta.views set name = coalesce($3, name), config = coalesce($4, config)
          where id = $1 and schema_name = $2 returning id::text, name, config`,
        [req.params.id, schema, req.body.name === undefined ? null : viewName(req.body.name), req.body.config ?? null])
      if (!view) throw new UserError('這個檢視已經被刪除。', 404)
      return view
    })

  app.delete<{ Params: { id: string } }>('/api/views/:id', async (req) => {
    await pool.query('delete from tabloom_meta.views where id = $1 and schema_name = $2', [req.params.id, schema])
    return {}
  })

  const dist = fileURLToPath(new URL('../web/dist', import.meta.url))
  if (existsSync(dist)) await app.register(fastifyStatic, { root: dist })
  return app
}
