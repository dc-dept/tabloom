import { useState } from 'react'
import { canChartTotal, type ChartConfig, type Field, type Table, type ViewConfig, type ViewKind } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { useAction } from './dialogs.tsx'
import { defaultChart, MeasureSelect } from './Chart.tsx'
import { totalLabel } from './format.ts'
import { LAYOUTS } from './layouts.ts'
import { Dialog } from './ui.tsx'

const NEW = '\0new'
/** 加起來有意思的數字；評分、年份加起來沒有意思。 */
const isMoney = (f: Field) => !!f.look?.prefix || /費|金額|價|預算|成本|支出|收入|營收|花|數量|時數|薪/.test(f.name)

export function NewViewDialog({ table, kind, by: wanted, config, onClose, onCreated }: {
  table: Table; /** 先選好的欄位。 */ by?: string; kind: ViewKind; config: ViewConfig; onClose: () => void; onCreated: (id: string, name: string) => Promise<void>
}) {
  const api = useApi()
  const layout = LAYOUTS[kind]!
  const usable = table.fields.filter((f) => layout.kinds.includes(f.kind) && !(f.primaryKey && f.readonly)).toSorted((a, b) => layout.kinds.indexOf(a.kind) - layout.kinds.indexOf(b.kind))
  const [typed, setName] = useState<string | null>(null)
  const [by, setBy] = useState(wanted ?? usable[0]?.name ?? (table.can.alter && layout.starter ? NEW : ''))
  // 名稱已經被別種欄位用掉時換一個，例如匯入後「日期」還是文字。
  let starterName = layout.starter?.name ?? ''
  for (let n = 2; table.fields.some((f) => f.name === starterName); n++) starterName = `${layout.starter!.name} ${n}`
  // 新的畫面多半要看全部；默默沿用篩選會以為資料不見了。
  const [kept, setKept] = useState(false)
  const now = [config.filters.length && `篩選（${[...new Set(config.filters.map((f) => f.field))].join('、')}）`, config.sorts.length && '排序', config.hidden.length && '隱藏的欄位'].filter(Boolean)
  const { starter } = layout
  const [total, setTotal] = useState<ChartConfig['total']>()
  const byField = table.fields.find((f) => f.name === by)
  const chart = kind === 'chart' && byField && { ...defaultChart(byField), ...(total && { total }) }
  // 圖表常常不只一張，名稱直接寫出畫的是什麼。
  const chartName = (f: Field, t: ChartConfig['total']) => `${defaultChart(f).every ? '每月' : `各${f.name}`}${t ? `${t.field}${t.op === 'sum' ? '' : totalLabel(t.op, 'number')}` : '筆數'}`
  const name = typed ?? (chart ? chartName(byField!, total) : layout.label)
  // 最常畫的幾種直接列出來，不必自己想出「每月」就是選日期。
  const dated = usable.find((f) => ['date', 'datetime'].includes(f.kind)), sorted = usable.find((f) => f.kind === 'select')
  const money = table.fields.filter((f) => canChartTotal(f) && f.kind === 'number' && !f.primaryKey).toSorted((a, b) => Number(isMoney(b)) - Number(isMoney(a)))[0]
  const sum: ChartConfig['total'] = money && isMoney(money) ? { op: 'sum', field: money.name } : undefined
  const ideas = kind !== 'chart' ? [] : [...(sum ? [[dated, sum], [sorted, sum]] as const : []), [dated, undefined] as const, [sorted, undefined] as const]
    .flatMap(([f, t]) => (f ? [{ by: f.name, total: t, text: chartName(f, t) }] : []))
  const { error, busy, run } = useAction(async () => {
    const field = by === NEW ? (await api.addField(table.name, { ...layout.starter!, name: starterName })).name : by
    await onCreated((await api.createView(table.name, kind, name, { ...config, ...(!kept && { filters: [], sorts: [], hidden: [] }), by: field, ...(chart && { chart }) })).id, name.trim())
  }, onClose)

  return (
    <Dialog use="view" title={`新增${layout.label}`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <p className="hint">{layout.hint}。資料和原本的表格是同一份，{layout.summary ? '資料改了，圖也跟著變' : '兩邊都能修改'}。</p>
        {ideas.length > 1 && (
          <div className="ideas" role="group" aria-label="常用的圖">
            {ideas.map((i) => <button type="button" key={i.text} aria-pressed={by === i.by && JSON.stringify(total) === JSON.stringify(i.total)} onClick={() => { setBy(i.by); setTotal(i.total) }}>{i.text}</button>)}
          </div>
        )}
        <label>名稱<input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
        {by ? (
          <label>{layout.by}
            <select value={by} onChange={(e) => setBy(e.target.value)}>
              {usable.map((f) => <option key={f.name}>{f.name}</option>)}
              {table.can.alter && starter && (
                <option value={NEW}>＋ 建立新的「{starterName}」欄位{starter.options ? `（${starter.options.join('、')}）` : ''}</option>
              )}
            </select>
          </label>
        ) : <p className="error">這張表沒有可以使用的欄位，請有權限的人先新增。</p>}
        {chart && chart.every && <p className="hint">每個月一格。建好後可以改成每天、每週或每年。</p>}
        {chart && <label>算什麼<MeasureSelect table={table} value={total} onChange={setTotal} /></label>}
        {now.length > 0 && (
          <label className="toggle"><input type="checkbox" checked={kept} onChange={(e) => setKept(e.target.checked)} />沿用現在的{now.join('、')}</label>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy || !name.trim() || !by}>建立{layout.label}</button>
        </div>
      </form>
    </Dialog>
  )
}
