import { canChartTotal, canGroup, periodRange, type Field, type FieldKind, type Goal, type Look, type Table, type Tile, type Total, type View, type ViewConfig, type WideConfig } from '../types.ts'

// 報告的說法與算法；畫面和定時送出的摘要共用，兩邊的數字與標題才會一樣。

/** 拿掉已不存在的欄位，例如在 tabloom 之外被刪除的。 */
/** 存起來再讀出來，內容的順序可能不同；照固定的順序排好才比得出有沒有改過。 */
const tidyWide = ({ rows, column, cells, sets, every, only, sheet, sums, blocks, span }: WideConfig): WideConfig =>
  ({ rows, column, cells, ...(sets?.length && { sets }), ...(every && { every }), ...(only && { only }), ...(sheet && { sheet }), ...(sums && { sums }), ...(blocks && { blocks }), ...(span && { span }) })

export function clean(config: ViewConfig, table: Table): ViewConfig {
  const known = (name: string) => table.fields.some((f) => f.name === name)
  const [group, subgroup] = [config.group, config.subgroup].filter((name, i, all) => all.indexOf(name) === i && table.fields.some((f) => f.name === name && canGroup(f.kind)))
  const { chart, timeline, tiles } = config
  const total = chart?.total && table.fields.some((f) => f.name === chart.total!.field && canChartTotal(f)) ? chart.total : undefined
  const also = total ? chart!.also?.filter((n) => n !== total.field && table.fields.some((f) => f.name === n && canChartTotal(f))) : undefined
  return {
    match: config.match,
    filters: config.filters.filter((f) => known(f.field) && (f.than === undefined || known(f.than.field))).map(({ field, op, value, than }) => ({ field, op, value, ...(than !== undefined && { than }) })),
    sorts: config.sorts.filter((s) => known(s.field)).map(({ field, desc }) => ({ field, desc })),
    hidden: config.hidden.filter(known),
    ...(config.by && known(config.by) && { by: config.by }),
    ...(group && { group, ...(subgroup && { subgroup }), ...(config.folded && { folded: true }) }),
    ...(config.remind && { remind: true }),
    ...(timeline && { timeline: Object.fromEntries((['end', 'lane', 'color', 'wait', 'waitStart', 'waitEnd', 'part', 'mark', 'planStart', 'planEnd'] as const).flatMap((k) => (timeline[k] === '' || timeline[k] && known(timeline[k]!) ? [[k, timeline[k]]] : []))) }),
    ...(config.wide && { wide: tidyWide(config.wide) }),
    ...(config.across && { across: config.across }), ...(tiles && { tiles }), ...(config.note && { note: config.note }),
    ...(chart && { chart: { shape: chart.shape, ...(total && { total: { op: total.op, field: total.field } }), ...(also?.length && { also, ...(chart.whole && { whole: true }) }), ...(chart.split && known(chart.split) && { split: chart.split }), ...(chart.every && { every: chart.every }), ...(chart.flip && { flip: true }), ...(chart.years && { years: true }) } }),
  }
}

/** 加總與平均不適合畫成星星。 */
export const noStars = (look: Look | undefined) => (look?.style === 'stars' ? { ...look, style: undefined } : look)

export const TOTAL_LABEL: Record<Total, string> = { sum: '加總', avg: '平均', min: '最小', max: '最大', checked: '已勾選', filled: '有填的', empty: '空白的' }
/** 一筆一筆累加的，加總沒有意思，看的是最後一筆。 */
export const totalLabel = (total: Total, kind: FieldKind, field?: Field) =>
  field?.formula?.running && total === 'sum' ? '最後是' : kind === 'number' ? TOTAL_LABEL[total] : total === 'min' ? '最早' : total === 'max' ? '最晚' : TOTAL_LABEL[total]

/** 報告裡的一塊沒有自己取標題時叫什麼。 */
export const usualTitle = (table: Table, view?: View, total?: Tile['total']) => `${view?.name ?? table.name}${!total ? '' : total.op === 'max' || total.op === 'min' ? `的${totalLabel(total.op, 'number')}一筆${total.field}` : `的${total.field}${totalLabel(total.op, 'number')}`}`

/** 拿來比的前一段，叫法照一般人的說法。 */
export const BEFORE: Record<string, string> = { 今天: '昨天', 這個星期: '上個星期', 這個月: '上個月', 上個月: '再前一個月', 這一季: '上一季', 今年: '去年' }

/** 「這個月」是幾月，印在紙上才看得懂。 */
export const spelled = (period: string, today: string) => {
  const { from } = periodRange(period, today)!
  return /月$/.test(period) ? `${period}（${Number(from.slice(5, 7))} 月）` : /年$/.test(period) ? `${period}（${from.slice(0, 4)}）` : period
}

export const datesOf = (table: Table) => table.fields.filter((f) => f.kind === 'date' || f.kind === 'datetime')

/** 離目標或上限還有多少；money 是錢，上限就叫預算。 */
export function goalText({ kind, value }: Goal, now: number, money: boolean, text: (v: number) => string) {
  const left = Number((value - now).toFixed(2)), most = money ? '預算' : '上限'
  return kind === 'least' ? (left > 0 ? `目標 ${text(value)}，還差 ${text(left)}` : `已經達到目標 ${text(value)}`)
    : left < 0 ? `⚠ 超過${most} ${text(value)}，多了 ${text(-left)}` : left === 0 ? `剛好到${most} ${text(value)}` : `${most} ${text(value)}，還剩 ${text(left)}`
}
/** 加起來有意思的數字；評分、年份加起來沒有意思。 */
export const isMoney = (f: Field) => f.kind === 'number' && (!!f.look?.prefix || /費|金額|價|預算|成本|支出|收入|營收|花(?!了)|數量|時數|薪|(?<!容納|可坐|最[多高少低])人數/.test(f.name) && !/人數上限|費率/.test(f.name))
/** 沒有設定單位時，從欄位名稱看是不是錢。 */
export const isMoneyTile = (tile: Tile, field: Field | undefined) => !!tile.unit?.includes('元') || !!field && isMoney(field) && !/數/.test(field.name)
