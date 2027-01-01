import type { FastifyInstance, FastifyReply, FastifyRequest, RouteHandlerMethod, RouteShorthandOptions } from 'fastify'
import type { Asks, Call, Gives, In, Sends } from '../shared/api.ts'
// 要求的格式與網址裡的參數；好幾個功能都用到的放在這裡，只有一個功能用的放在它自己的檔案。
import { EDITABLE } from '../shared/table/kinds.ts'
import { COLORS, MAX_CHANGES, PERIODS, KEY_DAYS, type Clock, type Formula, type Me, type Table } from '../shared/types.ts'
import { UserError } from './errors.ts'
import type { Entry } from './row/history.ts'
import { MAX_COLUMNS, MAX_STEPS } from '../shared/view/across.ts'

export const str = { type: 'string', maxLength: 10_000 } as const
export const name = { type: 'string', maxLength: 200 } as const
export const secretText = { type: 'string', minLength: 1, maxLength: 1000 } as const
export const id = { type: 'string', pattern: '^[0-9]{1,18}$' } as const
export const object = (properties: Record<string, unknown>, required: string[] = []) =>
  ({ type: 'object', properties, required, additionalProperties: false }) as const
export const list = (items: unknown, maxItems = 100) => ({ type: 'array', items, maxItems }) as const

/** 一列一列的文字，來自貼上或匯入的內容。 */
export const cells = (max: number) => list({ type: 'array', maxItems: 200, items: { type: 'string' } }, max)

export const kind = { type: 'string', enum: EDITABLE }
/** 每個人看得到哪些資料的條件，要能寫成資料庫的規則，所以只比固定的內容。 */
export const fixedFilters = list(object({ field: name, op: name, value: str }, ['field', 'op']))
export const than = object({ field: name }, ['field'])
export const filters = list(object({ field: name, op: name, value: str, than }, ['field', 'op']))
export const sorts = list(object({ field: name, desc: { type: 'boolean' } }, ['field', 'desc']))
export const access = { type: 'string', enum: ['view', 'edit'] }
export const match = { type: 'string', enum: ['all', 'any'] }
export const formRules = { type: 'object', maxProperties: 2000, additionalProperties: object({ field: name, op: { type: 'string', enum: ['is', 'isTrue', 'isFalse', 'gte', 'lt', 'filled'] }, values: list(name, 200) }, ['field', 'op']) }
export const formConfig = object({ intro: str, fields: list(name, 2000), required: list(name, 2000), when: formRules, must: formRules }, ['intro', 'fields', 'required'])
export const totals = { type: 'object', additionalProperties: { type: 'string', enum: ['sum', 'avg', 'min', 'max', 'checked', 'filled', 'empty'] } }
export const arrangement = {
  widths: { type: 'object', additionalProperties: { type: 'integer', minimum: 40, maximum: 2000 } }, order: list(name, 2000), totals,
}
export const every = { type: 'string', enum: ['day', 'week', 'month', 'quarter', 'year'] }
export const chartParts = { total: object({ op: { type: 'string', enum: ['sum', 'avg', 'min', 'max'] }, field: name }, ['op', 'field']), split: name, every }
// 「問問看」的查詢；欄位與條件在 askRun.ts 檢查。null 會被轉成預設值，所以要明白允許。
export const askFilters = list(object({ field: name, op: name, value: str, link: name, to: name, from: name, than: object({ field: name, link: name, times: name, rate: { type: 'number', minimum: 0.01, maximum: 1000 } }, ['field']), where: list(object({ field: name, op: name, value: str, link: name }, ['field', 'op'])), sum: name }, ['field', 'op']))
export const maybe = <T extends { type: string }>(schema: T) => ({ ...schema, nullable: true })
export const askPlan = object({
  match, filters: askFilters, sorts: list(object({ field: name, desc: { type: 'boolean' }, to: name, times: name }, ['field', 'desc'])), take: maybe({ type: 'integer', minimum: 1, maximum: 500 }),
  calc: maybe(object({
    op: { type: 'string', enum: ['count', 'distinct', 'spread', 'sum', 'avg', 'min', 'max'] }, field: name, to: name, per: name, copies: { type: 'number', minimum: 0.01, maximum: 1000000 }, days: { type: 'string', enum: ['since', 'until'] }, times: object({ field: name, link: name }, ['field']), share: askFilters, minus: name, also: name, unit: name, each: object({ field: name, every: { type: 'string', enum: ['week', 'month', 'quarter', 'year'] } }, ['field', 'every']), against: object({ field: name, from: name, sum: name, where: list(object({ field: name, op: name, value: str, link: name }, ['field', 'op'])), as: { type: 'string', enum: ['left', 'over', 'times', 'cover'] } }, ['field', 'from', 'sum', 'as']),
    by: object({ field: name, link: name, every }, ['field']), top: object({ desc: { type: 'boolean' }, n: { type: 'integer', minimum: 1, maximum: 500 } }, ['desc', 'n']),
    having: object({ op: { type: 'string', enum: ['is', 'gt', 'gte', 'lt', 'lte'] }, value: { type: 'string', pattern: '^-?\\d{1,15}(\\.\\d{1,6})?$' } }, ['op', 'value']),
  }, ['op'])),
  versus: maybe(object({ sides: list(object({ label: str, filters: askFilters }, ['label', 'filters']), 20), desc: { type: 'boolean' } }, ['sides', 'desc'])),
}, ['match', 'filters', 'sorts', 'take', 'calc', 'versus'])
export const color = { type: 'integer', minimum: 0, maximum: COLORS.length - 1 }
export const look = object({
  style: { type: 'string', enum: ['plain', 'percent', 'ratio', 'bar', 'stars', 'weekday', 'roc'] }, decimals: { type: 'integer', minimum: 0, maximum: 6 },
  prefix: { type: 'string', maxLength: 10 }, unit: { type: 'string', maxLength: 10 }, colors: { type: 'object', additionalProperties: color },
})
export const tiles = list(object({ table: name, view: id, total: chartParts.total, during: object({ field: name, value: { type: 'string', enum: PERIODS } }, ['field', 'value']), wide: { type: 'boolean' }, list: { type: 'boolean' }, numbers: { type: 'boolean' }, fields: list(name, 50), title: name, unit: { type: 'string', minLength: 1, maxLength: 20 }, goal: object({ kind: { type: 'string', enum: ['least', 'most'] }, value: { type: 'number' } }, ['kind', 'value']) }, ['table']), 60)
export const path = list(object({ table: name, link: name, back: { type: 'boolean', const: true } }, ['table', 'link']), MAX_STEPS)
export const rollupOp = { type: 'string', enum: ['sum', 'avg', 'min', 'max'] }
export const across = object({
  rows: path, match, filters, sorts, group: name, totals: { type: 'object', maxProperties: MAX_COLUMNS, propertyNames: name, additionalProperties: rollupOp },
  columns: list(object({ id: { type: 'string', minLength: 1, maxLength: 40 }, path, field: name, op: { type: 'string', enum: ['count', ...rollupOp.enum] }, only: object({ match, filters }, ['match', 'filters']), title: name }, ['id', 'path']), MAX_COLUMNS),
}, ['rows', 'columns', 'match', 'filters', 'sorts'])
export const wide = object({ rows: { ...list(name, 5), minItems: 1 }, column: name, cells: { ...list(name, 6), minItems: 0 }, sets: list(name, 6), every, only: { type: 'boolean' }, sheet: name, sums: { type: 'boolean' }, blocks: { type: 'boolean' }, span: { type: 'string', enum: ['week', 'month', 'year'] } }, ['rows', 'column', 'cells'])
export const viewConfig = object({ search: { type: 'string', maxLength: 200 }, across, wide, match, filters, sorts, hidden: list(name, 2000), by: name, group: name, subgroup: name, folded: { type: 'boolean' }, remind: { type: 'boolean' }, first: { type: 'boolean' }, ...arrangement, form: formConfig, anyone: list({ type: 'object' }, 2000), timeline: object({ end: name, lane: name, color: name, wait: name, waitStart: name, waitEnd: name, part: name, mark: name, planStart: name, planEnd: name }), tiles, note: { type: 'string', maxLength: 5000 }, chart: object({ shape: { type: 'string', enum: ['bar', 'column', 'line', 'pie', 'table'] }, flip: { type: 'boolean' }, years: { type: 'boolean' }, also: list(name, 3), whole: { type: 'boolean' }, ...chartParts }, ['shape']) }, ['match', 'filters', 'sorts', 'hidden'])
export const values = { type: 'object', additionalProperties: { type: ['string', 'number', 'boolean', 'null'] } } as const
export const clock = object({ today: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, timeZone: name }, ['today', 'timeZone'])
export const numbering = object({ field: name, prefix: { type: 'string', maxLength: 100 }, width: { type: 'integer', minimum: 1, maximum: 15 } }, ['field', 'prefix', 'width'])
export const newField = object({ name, kind, options: list(name, 200), linkTable: name }, ['name', 'kind'])

export const newRule = { oneOf: [
  object({ kind: { const: 'unique' }, fields: { ...list(name, 10), minItems: 1 } }, ['kind', 'fields']),
  object({ kind: { const: 'overlap' }, resource: { ...name, type: ['string', 'null'] }, start: name, end: name, open: { type: 'boolean' } }, ['kind', 'resource', 'start', 'end']),
] }

export function checkZone(timeZone: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone })
  } catch {
    throw new UserError('不認得這個時區。')
  }
}
export function checkClock({ today, timeZone }: Clock) {
  checkZone(timeZone)
  if (Number.isNaN(Date.parse(today))) throw new UserError('日期不正確。')
}

export interface DatabaseParams { db: string }
export interface TableParams extends DatabaseParams { table: string }
export interface FieldParams extends TableParams { field: string }
export interface RowParams extends TableParams { id: string }
export const eventsQuery = { querystring: object({ person: { type: 'string', maxLength: 320 }, before: id }, []) }
export type EventsQuery = { Querystring: { person?: string; before?: string } }

export const credentials = { username: { type: 'string', minLength: 1, maxLength: 200 }, password: secretText }
export type Params = { Params: DatabaseParams }

export const connection = {
  host: { ...name, minLength: 1 }, port: { type: 'integer', minimum: 1, maximum: 65535 }, database: { ...name, minLength: 1 },
  schema: { ...name, minLength: 1 }, ssl: { type: 'string', enum: ['verify', 'require', 'disable'] }, ...credentials,
}
export const accountParams = { schema: { params: object({ db: id, id }, ['db', 'id']) } }
// 金鑰看不到的表格直接不選，所以沒有 hidden。
export const fixedCondition = { match, filters: fixedFilters }, closedColumns = { type: 'object', maxProperties: 2000, propertyNames: name, additionalProperties: { type: 'string', enum: ['mask', 'hide'] } }

export type DbRequest = { params: unknown; me: Me | null }

/** 一次改到好幾張表時，每一張都要跟著看。 */
export type Touched = { table: Table; log: Entry[]; same?: string }[]

export const viewParams = object({ db: name, id }, ['db', 'id'])
export type StageRequest = { Params: TableParams; Body: { draft: boolean; guests?: string[]; /** 一起變成正式的。 */ also?: string[]; /** 看過會影響誰，仍然要改回草稿。 */ agreed?: boolean } }

export const formula = object({ first: name, steps: { ...list(object({ op: { type: 'string', enum: ['+', '-', '*', '/', 'to'] }, field: name, number: name, percent: name, untilToday: name, unit: { type: 'string', enum: ['month', 'year'] } }, ['op']), 50) }, needAll: { type: 'boolean' }, percent: name, bands: list(object({ from: name, label: name }, ['from', 'label']), 20), below: { type: 'string', maxLength: 100 }, running: object({ by: name, each: name, start: name }, ['by']), share: name, text: object({ parts: list(object({ field: name, text: { type: 'string', maxLength: 2000 } }), 60), timeZone: name, over: name }, ['parts', 'timeZone']) }, ['first', 'steps'])
export const zoned = (f: Formula) => { if (f.text) checkZone(f.text.timeZone); for (const s of f.steps) if (s.untilToday !== undefined) checkZone(s.untilToday) }

export const rollup = object({ table: name, link: name, total: object({ op: { type: 'string', enum: ['sum', 'avg', 'min', 'max'] }, field: name }, ['op', 'field']), during: object({ field: name, value: name, timeZone: { type: 'string', maxLength: 64 } }, ['field', 'value', 'timeZone']), only: object({ field: name, value: { type: 'string', minLength: 1, maxLength: 1000 } }, ['field', 'value']) }, ['table', 'link'])
export type KeyRequest = { Params: DatabaseParams & { id: string } }
export const days = { type: 'integer', enum: KEY_DAYS }

export const ids = list(name, MAX_CHANGES)

export const offset = { type: 'integer', minimum: 0 }

/** 檢查時真的執行一次再還原，連資料庫的限制條件都會驗到。 */
export class DryRun extends Error {}
export const answered = { row: { type: 'string', minLength: 1, maxLength: 1000 } }
export const proposed = { type: 'array', maxItems: 50, items: object({ field: name, value: { type: ['string', 'boolean', 'null'], maxLength: 20_000 } }, ['field', 'value']) }

export type ViewParams = DatabaseParams & { id: string }

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete'
type Route<K extends Call> = { Params: In<K>; Body: Sends<K>; Querystring: Asks<K> }
type Handler<K extends Call> = (req: FastifyRequest<Route<K>>, reply: FastifyReply) => Gives<K> | FastifyReply | Promise<Gives<K> | FastifyReply>
interface Register<M extends string> {
  <P extends string>(path: `/api${P}`, handler: Handler<`${M} ${P}` & Call>): unknown
  <P extends string>(path: `/api${P}`, options: RouteShorthandOptions, handler: Handler<`${M} ${P}` & Call>): unknown
}
/** 登記 API 用的：網址要寫在 shared/api.ts，收到與回傳的內容也照那裡的型別。 */
type Plain = (path: '/' | '/health' | '/assistant.json', ...rest: [handler: RouteHandlerMethod] | [options: RouteShorthandOptions, handler: RouteHandlerMethod]) => unknown
export type Server = Omit<FastifyInstance, Method> & { [M in Method]: Register<Uppercase<M>> } & { get: Plain }
