import { opNeedsValue, type Answer, type AskCalc, type AskFilter, type AskPlan, type Field, type Table } from '../../../shared/types.ts'
import { dateText } from '../../../shared/row/look.ts'
import { display, opLabel, toLocalInput, personName } from '../ui/format.ts'

// 把「問問看」理解成的查詢寫成看得懂的話，讓提問的人確認沒有會錯意。

const find = (table: Table, name: string | undefined) => table.fields.find((f) => f.name === name)
const ownerOf = (table: Table, tables: Table[], link: string | undefined) => (link === undefined ? table : tables.find((t) => t.name === find(table, link)?.linkTable) ?? table)
const COMPARE: Record<string, string> = { gt: '超過', gte: '至少', lt: '不到', lte: '最多', is: '剛好', isNot: '不是' }
const THAN: Record<string, string> = { gt: '大於', gte: '大於或等於', lt: '小於', lte: '小於或等於', is: '等於', isNot: '不等於' }

/** 條件裡的日期，寫法和表格裡一樣；日期時間剛好是一天的開始時只寫日期。 */
function when(field: Field, value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}/.test(value)) return value
  if (field.kind === 'date') return dateText(value.slice(0, 10))
  if (field.kind !== 'datetime' || Number.isNaN(new Date(value).getTime())) return value
  const local = value.length > 10 ? toLocalInput(value) : value
  return `${dateText(local.slice(0, 10))}${local.length > 10 && local.slice(11, 16) !== '00:00' ? ` ${local.slice(11, 16)}` : ''}`
}

export function filterText(table: Table, tables: Table[], f: AskFilter): string {
  if (f.from !== undefined) {
    const source = tables.find((t) => t.name === f.field)
    const which = f.where?.length && source ? `${f.where.map((w) => filterText(source, tables, w)).join('、')} 的` : ''
    if (f.op !== 'isTrue' && f.op !== 'isFalse') return `${which}「${f.field}」${f.sum === undefined ? '筆數' : `的${f.sum}合計`} ${f.than ? `${THAN[f.op] ?? ''} ${f.than.link === undefined ? '' : `${f.than.link}的`}${f.than.field}` : `${COMPARE[f.op] ?? ''} ${Number(f.value).toLocaleString('zh-TW')}`}`
    return `${f.op === 'isFalse' ? '沒有' : '有'}${f.where?.length && source ? `${f.where.map((w) => filterText(source, tables, w)).join('、')} 的` : ''}「${f.field}」${f.where?.length ? '' : '的資料'}`
  }
  if (f.to !== undefined) return `從${f.field}到${f.to} ${COMPARE[f.op] ?? ''} ${f.value} 天`
  if (f.than?.times !== undefined || f.than?.rate !== undefined)
    return `${f.field} ${THAN[f.op] ?? ''} ${f.than.link === undefined ? '' : `${f.than.link}的`}${f.than.field}${f.than.times === undefined ? '' : ` × ${f.than.times}`}${f.than.rate === undefined ? '' : ` × ${f.than.rate}`}`
  if (f.than !== undefined) return `${f.field} ${(f.op === 'is' ? '和' : f.op === 'isNot' ? '不同於' : THAN[f.op]) ?? ''} ${f.than.link === undefined ? '' : `${f.than.link}的`}${f.than.field}${f.op === 'is' ? ' 相同' : ''}`
  const name = f.link === undefined ? f.field : `${f.link}的${f.field}`
  const field = find(ownerOf(table, tables, f.link), f.field)
  if (f.op === 'oneOf') return `${name} 是 ${f.value!.split('、').join(' 或 ')}`
  if (f.op === 'isTrue' || f.op === 'isFalse') return `${name}：${f.op === 'isTrue' ? '是' : '否'}`
  return field ? `${name} ${opLabel(f.op, field.kind)}${opNeedsValue(f.op) ? ` ${field.kind === 'person' ? personName(field, f.value!) : when(field, f.value!)}` : ''}` : name
}

const isDate = (f: Field | undefined) => f?.kind === 'date' || f?.kind === 'datetime'

/** 這個數字算的是什麼，例如「金額的合計」。 */
export function calcText(table: Table, calc: AskCalc, tables: Table[] = []): string {
  const { op, field = '', to, times, per, copies, days } = calc
  if (calc.share) return `「${calc.share.map((f) => filterText(table, tables, f)).join('、')}」占${op === 'count' ? '筆數' : field}的比例`
  if (calc.each) { const unit = { week: '週', month: '月', quarter: '季', year: '年' }[calc.each.every]; return `平均每${unit}${op === 'count' ? '筆數' : field}（沒填的${unit === '月' ? '月份' : unit}不算）` }
  if (op === 'count') return '筆數'
  if (calc.against) {
    const { field: name, sum, where, as } = calc.against, source = tables.find((t) => t.name === name)
    const theirs = `${name}的${sum}合計${where?.length && source ? `（${where.map((w) => filterText(source, tables, w)).join('、')}）` : ''}`
    return as === 'left' ? `${field} − ${theirs}` : as === 'over' ? `${theirs} − ${field}` : as === 'times' ? `${theirs} ÷ ${field}` : `${field} ÷ ${theirs}`
  }
  if (op === 'distinct') return `有幾種不同的${field}`
  if (days) return days === 'since' ? `${field}到今天過了幾天` : `離${field}還有幾天`
  if (per !== undefined && calc.unit === '%') return `${field}占${per}的百分比`
  if (per !== undefined) return `平均每 1 ${per}的${field}`
  const plain = (to !== undefined ? `從${field}到${to}的天數` : times ? `${field} × ${times.link === undefined ? '' : `${times.link}的`}${times.field}` : copies !== undefined ? `${field} × ${copies.toLocaleString()}` : field)
  const what = calc.unit !== undefined ? `${plain}（換算成${calc.unit}）` : calc.minus === undefined ? plain : `「${plain} − ${calc.minus}」`
  const dated = isDate(find(table, field)) && to === undefined
  if (copies !== undefined) return what
  return { sum: `${what}合計`, avg: `平均${what}`, min: `最${dated ? '早' : '小'}的${what}`, max: `最${dated ? '晚' : '大'}的${what}`, spread: `${what}最大與最小的差距` }[op]
}

/** 算出來的數字。直接用欄位本身的值時，照欄位的顯示方式（例如 NT$）。 */
export function valueText(table: Table, calc: AskCalc, value: string | null): string {
  if (value === null) return '－'
  if (calc.share) return `${Number(value).toLocaleString('zh-TW')}%`
  if (calc.unit === '%') return `${Number(value).toLocaleString('zh-TW', { maximumFractionDigits: 2 })}%`
  const field = find(table, calc.field)
  if (field && calc.to === undefined && !calc.days && !calc.times && !calc.against && calc.unit === undefined && !['count', 'distinct'].includes(calc.op)) {
    return display({ ...field, look: field.look?.style === 'stars' || field.look?.style === 'bar' ? undefined : field.look }, { id: null, values: { [field.name]: value }, labels: {} })
  }
  const n = Number(value)
  return `${Number.isFinite(n) ? n.toLocaleString('zh-TW', { maximumFractionDigits: 2 }) : value}${calc.unit !== undefined ? ` ${calc.unit}` : calc.op === 'count' ? ' 筆' : calc.to !== undefined || calc.days ? ' 天' : ''}`
}

/** 依什麼排、取前幾筆。 */
export function takeText(table: Table, { sorts, take }: AskPlan): string {
  const s = sorts[0]
  if (!s || take === null) return ''
  const what = s.to !== undefined ? `從${s.field}到${s.to}的天數` : s.times !== undefined ? `${s.field} × ${s.times}` : s.field
  const dated = isDate(find(table, s.field)) && s.to === undefined
  return `${what}${dated ? (s.desc ? '最晚' : '最早') : s.desc ? '最大' : '最小'}的${take > 1 ? `前 ${take} 名` : '一筆'}`
}

/** 整個查詢用一句話說完，讓人比較兩種讀法。 */
export function readingText(table: Table, tables: Table[], plan: AskPlan): string {
  const { filters, match, calc, versus } = plan
  const all = (fs: AskFilter[], or = false) => fs.map((f) => filterText(table, tables, f)).join(or ? '，或 ' : '、')
  return [`查「${table.name}」`, filters.length ? all(filters, match === 'any') : versus ? '' : '全部', versus && `比較${versus.sides.map((s) => s.label).join('和')}`, takeText(table, plan),
    calc && `算${calc.by ? `每個${groupText(calc.by)}的` : ''}${calcText(table, calc, tables)}${calc.also === undefined ? '' : `和${calcText(table, { ...calc, field: calc.also }, tables)}`}${calc.having ? `，只看${havingText(calc)}的` : ''}`].filter(Boolean).join('，')
}

/** 只要符合的那幾組，例如「超過 1,000,000」。 */
export const havingText = ({ having }: AskCalc) => (having ? `${COMPARE[having.op]} ${Number(having.value).toLocaleString('zh-TW')}` : '')

/** 分組的名稱。 */
export const groupText = (by: NonNullable<AskCalc['by']>) => (by.link === undefined ? by.field : `${by.link}的${by.field}`)

/** 一般的篩選做得到時，才能帶著條件打開表格。 */
export const canShow = ({ filters, take }: Answer) => take === null && filters.every((f) => f.link === undefined && f.from === undefined && f.to === undefined && f.than === undefined)
