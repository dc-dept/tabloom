import { useState } from 'react'
import { canChartTotal, type ChartConfig, type Field, type Table, type ViewConfig, type ViewKind } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { useAction } from './dialogs.tsx'
import { defaultChart, MeasureSelect } from './Chart.tsx'
import { totalLabel } from './format.ts'
import { starterTiles, withChart } from './Overview.tsx'
import { ENDS, isMoney, PICTURES, STARTS, WHO } from './names.ts'
import { LAYOUTS } from './layouts.ts'
import { Dialog } from './ui.tsx'

const NEW = '\0new'

export function NewViewDialog({ table, kind, by: wanted, config, onClose, onCreated }: {
  table: Table; /** 先選好的欄位。 */ by?: string; kind: ViewKind; config: ViewConfig; onClose: () => void; onCreated: (id: string, name: string) => Promise<void>
}) {
  const api = useApi()
  const layout = LAYOUTS[kind]!
  const usable = table.fields.filter((f) => layout.kinds.includes(f.kind) && !(f.primaryKey && f.readonly)).toSorted((a, b) => layout.kinds.indexOf(a.kind) - layout.kinds.indexOf(b.kind))
  const [typed, setName] = useState<string | null>(null)
  // 名稱看得出來的先選好：從哪天開始、到哪天結束、哪一欄是圖片。
  const named = (fields: Field[], words: RegExp) => fields.find((f) => words.test(f.name))
  const dated = usable.find((f) => ['date', 'datetime'].includes(f.kind)), sorted = usable.find((f) => f.kind === 'select')
  const money = table.fields.filter((f) => canChartTotal(f) && f.kind === 'number' && !f.primaryKey).toSorted((a, b) => Number(isMoney(b)) - Number(isMoney(a)))[0]
  const sum: ChartConfig['total'] = money && isMoney(money) ? { op: 'sum', field: money.name } : undefined
  const guess = kind === 'timeline' ? named(usable, STARTS) ?? usable.find((f) => !ENDS.test(f.name)) ?? usable[0] : kind === 'calendar' ? named(usable, STARTS) ?? usable[0] : kind === 'gallery' ? named(usable, PICTURES) : (sum && dated) || usable[0]
  const [by, setBy] = useState(wanted ?? guess?.name ?? (layout.free !== undefined ? '' : table.can.alter && layout.starter ? NEW : ''))
  const ends = kind === 'timeline' ? usable.filter((f) => f.name !== by) : []
  const [endPicked, setEnd] = useState<string | null>(null)
  const end = endPicked ?? (by === NEW ? NEW : (named(ends, ENDS) ?? ends[0])?.name ?? '')
  // 通常想看的是誰的時間撞在一起，有負責人就先依他排。
  const lanes = kind === 'timeline' ? table.fields.filter((f) => ['select', 'person', 'link'].includes(f.kind) && f.name !== table.labelField) : []
  const [lane, setLane] = useState((lanes.find((f) => f.kind === 'person') ?? named(lanes, WHO))?.name ?? '')
  // 日曆從開始日排，又找得到結束日，就畫成跨好幾天的長條。
  const until = kind === 'calendar' && STARTS.test(by) ? named(usable.filter((f) => f.name !== by), ENDS) : undefined
  const people = table.fields.filter((f) => f.kind === 'select' || f.kind === 'person'), owner = people.find((f) => f.kind === 'person') ?? named(people, WHO) ?? people[0]
  let endName = '結束日'
  for (let n = 2; table.fields.some((f) => f.name === endName); n++) endName = `結束日 ${n}`
  // 名稱已經被別種欄位用掉時換一個，例如匯入後「日期」還是文字。
  let starterName = layout.starter?.name ?? ''
  for (let n = 2; table.fields.some((f) => f.name === starterName); n++) starterName = `${layout.starter!.name} ${n}`
  // 新的畫面多半要看全部；默默沿用篩選會以為資料不見了。
  const [kept, setKept] = useState(false)
  const now = [config.filters.length && `篩選（${[...new Set(config.filters.map((f) => f.field))].join('、')}）`, config.sorts.length && '排序', config.hidden.length && '隱藏的欄位'].filter(Boolean)
  const { starter } = layout
  const [total, setTotal] = useState<ChartConfig['total']>(dated ? sum : undefined)
  const [split, setSplit] = useState('')
  const byField = table.fields.find((f) => f.name === by)
  const chart = kind === 'chart' && byField && { ...defaultChart(byField), ...(total && { total }), ...(split && split !== by && { split, shape: 'table' as const }) }
  // 圖表常常不只一張，名稱直接寫出畫的是什麼。
  const chartName = (f: Field, t: ChartConfig['total']) => `${defaultChart(f).every ? '每月' : `各${f.name}`}${t ? `${t.field}${t.op === 'sum' ? '' : totalLabel(t.op, 'number')}` : '筆數'}`
  const crossName = (f: Field, s: string, t: ChartConfig['total']) => `${defaultChart(f).every ? '每月' : `各${f.name}`}各${s}${t ? t.field : '筆數'}`
  const name = typed ?? (chart ? chart.split ? crossName(byField!, chart.split, total) : chartName(byField!, total) : kind === 'overview' ? `${table.name}報告` : layout.label)
  // 最常畫的幾種直接列出來，不必自己想出「每月」就是選日期。
  const ideas = kind !== 'chart' ? [] : [...(sum ? [[dated, sum], [sorted, sum]] as const : []), [dated, undefined] as const, [sorted, undefined] as const]
    .flatMap(([f, t]) => (f ? [{ by: f.name, total: t, split: '', text: chartName(f, t) }] : []))
    .concat(dated && sorted ? [{ by: dated.name, total: sum, split: sorted.name, text: `${crossName(dated, sorted.name, sum)}（交叉表）` }] : [])
  // 還沒有圖的報告，順便畫一張最常要的。
  const monthly = kind === 'overview' && sum && table.fields.find((f) => ['date', 'datetime'].includes(f.kind))
  const first = monthly && !table.views.some((v) => v.kind === 'chart') ? { by: monthly, name: chartName(monthly, sum) } : null
  const [draw, setDraw] = useState(true)
  const { error, busy, run } = useAction(async () => {
    const drawn = first && draw ? await api.createView(table.name, 'chart', first.name, { match: 'all', filters: [], sorts: [], hidden: [], by: first.by.name, chart: { ...defaultChart(first.by), total: sum } }) : null
    const tiles = starterTiles(table, sum, monthly || undefined)
    const field = by === NEW ? (await api.addField(table.name, { ...layout.starter!, name: starterName })).name : by || undefined
    const last = kind !== 'timeline' ? '' : end === NEW ? (await api.addField(table.name, { name: endName, kind: 'date' })).name : end
    const color = usable.length && kind === 'timeline' ? table.fields.find((f) => f.kind === 'select' && /狀態|進度|階段/.test(f.name)) ?? table.fields.find((f) => f.kind === 'select') : undefined
    await onCreated((await api.createView(table.name, kind, name, { ...config, ...(!kept && { filters: [], sorts: [], hidden: [] }), by: field, ...(chart && { chart }),
      ...(kind === 'timeline' && { timeline: { ...(last && { end: last }), ...(lane && { lane }), ...(color && { color: color.name }) } }), ...(kind === 'calendar' && until && { timeline: { end: until.name, ...(owner && { color: owner.name }) } }), ...(kind === 'overview' && { tiles: drawn ? withChart(tiles, { table: table.name, view: drawn.id }) : tiles }) })).id, name.trim())
  }, onClose)

  return (
    <Dialog use="view" title={`新增${layout.label}`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <p className="hint">{layout.hint}。{layout.page ? '會先放進這張表已經有的內容，之後也能放別張表的' : `資料和原本的表格是同一份，${layout.summary ? '資料改了，圖也跟著變' : '兩邊都能修改'}`}。</p>
        {ideas.length > 1 && (
          <div className="ideas" role="group" aria-label="常用的圖">
            {ideas.map((i) => <button type="button" key={i.text} aria-pressed={by === i.by && split === i.split && JSON.stringify(total) === JSON.stringify(i.total)} onClick={() => { setBy(i.by); setTotal(i.total); setSplit(i.split) }}>{i.text}</button>)}
          </div>
        )}
        <label>名稱<input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
        {layout.page ? null : by || layout.free !== undefined ? (
          <label>{layout.by}
            <select value={by} onChange={(e) => { setBy(e.target.value); setSplit('') }}>
              {layout.free !== undefined && <option value="">{layout.free}</option>}
              {usable.map((f) => <option key={f.name}>{f.name}</option>)}
              {table.can.alter && starter && (
                <option value={NEW}>＋ 建立新的「{starterName}」欄位{starter.options ? `（${starter.options.join('、')}）` : ''}</option>
              )}
            </select>
          </label>
        ) : <p className="error">這張表沒有可以使用的欄位，請有權限的人先新增。</p>}
        {kind === 'timeline' && by && (
          <label>到哪天結束
            <select value={end} onChange={(e) => setEnd(e.target.value)}>
              {ends.map((f) => <option key={f.name}>{f.name}</option>)}
              {table.can.alter && <option value={NEW}>＋ 建立新的「{endName}」欄位</option>}
              <option value="">沒有，只標一天</option>
            </select>
          </label>
        )}
        {until && <p className="hint">從「{by}」畫到「{until.name}」，好幾天的事會是一條長條{owner && `，依「${owner.name}」分顏色`}。</p>}
        {by && lanes.length > 0 && (
          <label>怎麼排
            <select value={lane} onChange={(e) => setLane(e.target.value)}>
              {lanes.map((f) => <option key={f.name} value={f.name}>依「{f.name}」排，看得出時間有沒有重疊</option>)}
              <option value="">一件事一列</option>
            </select>
          </label>
        )}
        {kind === 'gallery' && by && by !== NEW && !PICTURES.test(by) && <p className="hint">這一欄要放圖片的網址，例如 https://…/a.jpg。不是網址的會顯示名稱的第一個字。</p>}
        {chart && chart.split && <p className="hint">排成一張表，直的是{chart.every ? '每個月' : `每個「${by}」`}，橫的是每個「{chart.split}」，和 Excel 的樞紐分析一樣。</p>}
        {chart && chart.every && !chart.split && <p className="hint">每個月一格。建好後可以改成每天、每週或每年。</p>}
        {chart && <label>算什麼<MeasureSelect table={table} value={total} onChange={setTotal} /></label>}
        {first && <label className="toggle"><input type="checkbox" checked={draw} onChange={(e) => setDraw(e.target.checked)} />順便畫一張「{first.name}」的圖</label>}
        {now.length > 0 && !layout.page && (
          <label className="toggle"><input type="checkbox" checked={kept} onChange={(e) => setKept(e.target.checked)} />沿用現在的{now.join('、')}</label>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy || !name.trim() || (!by && layout.free === undefined)}>建立{layout.label}</button>
        </div>
      </form>
    </Dialog>
  )
}
