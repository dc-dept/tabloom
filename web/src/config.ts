import { canChartTotal, canGroup, type Table, type ViewConfig } from '../../shared/types.ts'

/** 拿掉已不存在的欄位，例如在 tabloom 之外被刪除的。 */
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
    ...(timeline && { timeline: Object.fromEntries((['end', 'lane', 'color', 'wait', 'part', 'mark', 'planStart', 'planEnd'] as const).flatMap((k) => (timeline[k] && known(timeline[k]!) ? [[k, timeline[k]]] : []))) }),
    ...(config.across && { across: config.across }), ...(tiles && { tiles }), ...(config.note && { note: config.note }),
    ...(chart && { chart: { shape: chart.shape, ...(total && { total: { op: total.op, field: total.field } }), ...(also?.length && { also, ...(chart.whole && { whole: true }) }), ...(chart.split && known(chart.split) && { split: chart.split }), ...(chart.every && { every: chart.every }), ...(chart.flip && { flip: true }), ...(chart.years && { years: true }) } }),
  }
}
