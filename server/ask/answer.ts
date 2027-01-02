import { canGroup, type AnswerShown, type Field, type Table } from '../../shared/types.ts'
import { datesIn, filterOf, find, queryTable, relatedOf, relatedSql, withDays, withLinked, type DataQuery, type Reader } from '../ai/data.ts'
import { UserError } from '../errors.ts'
import { listRows, type Params } from '../row/rows.ts'

// 打開 AI 附的連結：先說那個答案，再列出算進去的那幾筆。AI 能問的比畫面上的篩選多，
// 畫面做得到的就變成平常的篩選，做不到的（看別張表有沒有、相差幾天）改成指定那幾筆。

export const BROKEN_ANSWER = '這個連結不完整，或用到的欄位沒有開放給你、已經改名，所以沒辦法照原來的條件打開。'
/** 指定哪幾筆時最多這麼多。 */
const LISTED = 500

export async function answerOf(reader: Reader, table: Table, q: DataQuery): Promise<AnswerShown> {
  const { filters = [], related = [], days = [], sorts = [], groupBy, match = 'all', search = '' } = q
  let said: { total: number; summary: string; quotes?: string[] }
  try {
    said = await queryTable(reader, table.name, { ...q, limit: groupBy ? 100 : 0 }) as typeof said
  } catch (e) {
    // 原本的說明會列出有哪些欄位；這裡只有人看，而且看不到的和不存在的要說得一樣。
    if (e instanceof UserError) throw new UserError(BROKEN_ANSWER, 404)
    throw e
  }
  const { total, summary, quotes = [] } = said, own = (name: string) => table.fields.find((f) => f.name === name)
  const by = groupBy && own(groupBy.field), grouped = !!by && canGroup(by.kind) && (!groupBy.every || groupBy.every === 'day')
  const base = {
    // 第一句是查什麼、共幾筆；後面說的是這次列出幾筆，畫面上自己看得到。
    said: !groupBy && quotes[0] ? quotes[0] : `${summary.replace(/。(?:這裡|全部(?:的組)?都列在這裡)[\s\S]*$|。$/, '')}。`,
    // 每一組的句子前面都一樣，只留「進行中」的有 4 筆，合計是多少。
    groups: groupBy ? quotes.map((s) => { const own = `，「${groupBy.field}`, at = s.indexOf(own) + own.length; return s.slice(s.indexOf('」', at) + 1, -1) }) : [],
    total, sorts: sorts.filter((s) => own(s.field)).map((s) => ({ field: s.field, desc: !!s.desc })), ...(grouped && { group: by.name }),
  }
  // 文字讀成日期的條件，畫面上的篩選寫不出來，直接列出是哪幾筆。
  const dates = await datesIn(reader, table, q)
  if (!related.length && !dates.added.length && filters.every((f) => own(f.field))) return { ...base, match, search, filters: filters.map((f) => filterOf(table, f)) }
  const all = { ...base, match: 'all' as const, search: '', filters: [] }
  if (!table.primaryKey || total > LISTED) return { ...all, whole: true }
  const linked = withLinked(reader, find(reader.cat, table.name), [...filters.map((f) => f.field), ...days.flatMap((d) => [d.from, d.to])].filter((f) => !days.some((d) => d.name === f))), wide = withDays({ ...linked, fields: [...linked.fields, ...dates.added] }, days)
  const others = related.map((r) => relatedOf(reader, table, r))
  const { rows } = await listRows(reader.db, reader.cat, wide, { match, search, sorts: [], filters: dates.filters.map((f) => filterOf(wide, f)), limit: LISTED, offset: 0, also: (params: Params) => others.map((r) => relatedSql(reader.cat, table, r, params)) }, { email: '' })
  return { ...all, ids: rows.map((r) => r.id!) }
}

/** 分組裡的某一組，換成同樣意思的條件；換不了時是 null，連結就停在分組。 */
export function groupFilter(field: Field, key: string, every?: string): NonNullable<DataQuery['filters']> | null {
  if (field.kind === 'checkbox') return [{ field: field.name, op: key === 'true' ? 'isTrue' : 'isFalse' }]
  if (!['text', 'select', 'person', 'number', 'link', 'date'].includes(field.kind)) return null
  if (key === '') return [{ field: field.name, op: 'empty' }]
  // 文字欄位讀成日期分的組，每一天也要用早晚比。
  const read = field.kind === 'text' && !!every && /^\d{4}-\d\d-\d\d$/.test(key)
  if (!read && (field.kind !== 'date' || !every || every === 'day')) return [{ field: field.name, op: 'is', value: field.kind === 'date' ? key.slice(0, 10) : key }]
  const from = new Date(`${key.slice(0, 10)}T00:00:00Z`), to = new Date(from)
  if (every === 'week') to.setUTCDate(to.getUTCDate() + 7)
  else if (every === 'month') to.setUTCMonth(to.getUTCMonth() + 1)
  else if (every === 'year') to.setUTCFullYear(to.getUTCFullYear() + 1)
  else to.setUTCDate(to.getUTCDate() + 1)
  const day = (d: Date) => d.toISOString().slice(0, 10)
  return [{ field: field.name, op: 'gte', value: day(from) }, { field: field.name, op: 'lt', value: day(to) }]
}
