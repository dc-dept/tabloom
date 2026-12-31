import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CODE_NAME } from '../../../shared/import/csv.ts'
import { canChartTotal, canGroup, emptyConfig, type ChartConfig, type Field, type Filter, type Table, type ViewConfig, type ViewKind, isBorrowed } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { OnlyMe, useAction } from '../ui/dialogs.tsx'
import { defaultChart, MeasureSelect } from './Chart.tsx'
import { starterTiles, withChart } from './Overview.tsx'
import { DONE, ENDS, happened, isMoney, isTotal, PLANNED, PICTURES, spentFirst, STARTS, WHO } from '../ui/names.ts'
import { laneFields } from './LaneBoard.tsx'
import { LAYOUTS } from './layouts.ts'
import { endOf, extrasOf, startOf, usableFor, type Extra } from './fits.ts'
import { Between, Chart } from './Chart.tsx'
import { freeName } from './Editable.tsx'
import { fieldIcon, totalLabel } from '../ui/format.ts'
import { Dialog, Hint } from '../ui/ui.tsx'

const NEW = '\0new'

export function NewViewDialog({ into, table, kind, by: wanted, config, onClose, onCreated, about, measure, cross: crossed, lane: wantedLane }: {
  /** 看板一打開就依這一欄分排。 */ lane?: string | undefined;
  /** 直接排成對照表：一列一個 by，一欄一個 split。 */ cross?: { split: string };
  /** 放進報告裡的，和那一頁給同樣的人看。 */ into?: 'shared' | 'mine'; /** 放在最前面的說明或選擇。 */ about?: ReactNode; /** 名稱看不出來，但確定要加總的欄位。 */ measure?: string; table: Table; /** 先選好的欄位。 */ by?: string; kind: ViewKind; config: ViewConfig; onClose: () => void; onCreated: (id: string, name: string, mine: boolean) => Promise<void>
}) {
  const api = useApi()
  const layout = LAYOUTS[kind]!
  const usable = usableFor(layout.kinds, table)
  const [typed, setName] = useState<string | null>(wantedLane ? '每個人手上的事' : null)
  // 名稱看得出來的先選好：從哪天開始、到哪天結束、哪一欄是圖片。
  const named = (fields: Field[], words: RegExp) => fields.find((f) => words.test(f.name))
  const dated = usable.find((f) => ['date', 'datetime'].includes(f.kind)), sorted = usable.find((f) => f.kind === 'select' && !(kind === 'kanban' && f.readonly)) ?? usable.find((f) => f.kind === 'select')
  const money = spentFirst(table.fields).filter((f) => canChartTotal(f) && f.kind === 'number' && !f.primaryKey && !/單價/.test(f.name)).toSorted((a, b) => Number(/^總/.test(b.name)) - Number(/^總/.test(a.name)) || Number(isTotal(b)) - Number(isTotal(a)) || Number(isMoney(b)) - Number(isMoney(a)))[0]
  const sum: ChartConfig['total'] = measure !== undefined ? { op: 'sum', field: measure } : money && isMoney(money) ? { op: 'sum', field: money.name } : undefined
  // 名稱那一欄每筆都不同，畫出來每條都是 1 筆。
  const sorts = [...new Set([usable.find((f) => f.name === config.group), sorted, usable.find((f) => WHO.test(f.name) && f.kind !== 'select'), usable.find((f) => f.kind === 'person'), ...usable.filter((f) => f.kind === 'select' && f.options!.length > 1 && f.options!.length <= 12)])].flatMap((f) => (f && f !== dated && f.name !== table.labelField ? [f] : []))
  const amounts = table.fields.filter((f) => canChartTotal(f) && isMoney(f) && !/單價/.test(f.name)), plan = amounts.find((f) => PLANNED.test(f.name)), actual = amounts.find((f) => !PLANNED.test(f.name))
  /** 沒有指定要畫什麼、又有日期時，先選好預算和實際的比較。 */
  const pair = kind === 'chart' && !wanted && measure === undefined && !config.group && dated && plan && actual
  const guess = kind === 'chart' ? usable.find((f) => f.name === config.group) ?? (sum && dated) ?? sorts[0] ?? dated ?? usable.find((f) => f.kind === 'link') ?? usable.find((f) => f.name !== table.labelField && !CODE_NAME.test(f.name)) ?? usable[0] : kind === 'timeline' ? startOf(usable) : kind === 'calendar' ? named(usable, STARTS) ?? usable[0] : kind === 'gallery' ? named(usable, PICTURES) : kind === 'kanban' ? usable.find((f) => f.name === config.group) ?? named(usable, /狀態|進度|階段/) ?? usable[0] : usable[0]
  const [by, setBy] = useState(wanted ?? guess?.name ?? (layout.free !== undefined ? '' : table.can.alter && layout.starter ? NEW : ''))
  // 好幾欄都能放照片時，先選放得最多的，不然建好整頁都沒有照片。
  const pictures = kind === 'gallery' && !wanted ? usable.filter((f) => f.kind === 'image' || PICTURES.test(f.name)) : [], several = pictures.length > 1 ? pictures.map((f) => f.name).join('\n') : ''
  const touched = useRef(false)
  useEffect(() => {
    if (!several) return
    let live = true
    const names = several.split('\n')
    void Promise.all(names.map((name) => api.query(table.name, { match: 'all', filters: [{ field: name, op: 'notEmpty' }], sorts: [], search: '', limit: 1, offset: 0 }).then((p) => p.total))).then((counts) => {
      const most = Math.max(...counts)
      if (live && !touched.current && most > 0) setBy(names[counts.indexOf(most)]!)
    }, () => {})
    return () => { live = false }
  }, [api, table.name, several])
  const ends = kind === 'timeline' ? usable.filter((f) => f.name !== by) : []
  const [endPicked, setEnd] = useState<string | null>(null)
  const end = endPicked ?? (by === NEW ? NEW : endOf(ends)?.name ?? '')
  // 通常想看的是誰的時間撞在一起，有負責人就先依他排。
  const lanes = kind === 'timeline' ? table.fields.filter((f) => ['select', 'person', 'link'].includes(f.kind) && f.name !== table.labelField) : kind === 'kanban' ? laneFields(table, by) : []
  const [lane, setLane] = useState(kind === 'kanban' ? wantedLane ?? '' : (lanes.find((f) => f.kind === 'person') ?? named(lanes, WHO))?.name ?? '')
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
  const [total, setTotal] = useState<ChartConfig['total']>(pair ? { op: 'sum', field: plan.name } : sum)
  const [split, setSplit] = useState(crossed?.split ?? '')
  /** 並排比較的其他數字。 */
  const [also, setAlso] = useState<string[]>(pair ? [actual.name] : [])
  /** 細分的方式：一段一段疊起來，或排成交叉表。 */
  const [cross, setCross] = useState(!!crossed)
  const byField = table.fields.find((f) => f.name === by)
  const chart = kind === 'chart' && byField && { ...defaultChart(byField), ...(total && { total }), ...(total && also.length > 0 && !split && { also }), ...(split && split !== by && { split, ...(cross && { shape: 'table' as const }) }) }
  // 圖表常常不只一張，名稱直接寫出畫的是什麼。
  const chartName = (f: Field, t: ChartConfig['total']) => `${defaultChart(f).every ? '每月' : `各${f.name}`}${t ? `${t.field}${t.op === 'sum' ? '' : totalLabel(t.op, 'number')}` : '筆數'}`
  const crossName = (f: Field, s: string, t: ChartConfig['total']) => `${defaultChart(f).every ? '每月' : `各${f.name}`}各${s}${t ? t.field : '筆數'}`
  // 設備清冊的購入日期、名冊的到職日這類，看「這個月」多半是空的，改看全部的加總。
  const days = table.fields.filter((f) => ['date', 'datetime'].includes(f.kind) && !isBorrowed(f) && !/購入|購買|到職|生日|建立|上次/.test(f.name))
  const monthly = kind === 'overview' && sum && (happened(days) ?? days[0])
  const name = typed ?? (chart ? chart.split && cross ? crossName(byField!, chart.split, total) : `${chartName(byField!, total)}${chart.also ? `和${chart.also.join('、')}` : ''}${chart.split ? `（依${chart.split}）` : ''}` : kind === 'overview' ? monthly ? `${table.name.replace(/(紀錄|記錄)$/, '')}月報` : `${table.name}報告` : layout.label)
  const splits = table.fields.filter((f) => f.name !== by && canGroup(f.kind) && !f.primaryKey && f.name !== table.labelField && !['number', 'date', 'datetime'].includes(f.kind))
  // 最常畫的幾種直接列出來，不必自己想出「每月」就是選日期。
  const ideas: { by: string; total: ChartConfig['total']; split: string; also?: string[]; text: string }[] = kind !== 'chart' ? [] : ([...(sum ? [dated, ...sorts].map((f) => [f, sum] as const) : []), ...[dated, ...sorts].map((f) => [f, undefined] as const)] satisfies (readonly [Field | undefined, ChartConfig['total']])[])
    .flatMap(([f, t]) => (f ? [{ by: f.name, total: t, split: '', text: chartName(f, t) }] : [])).slice(0, 6)
    .concat(dated && sorts[0] && canGroup(sorts[0].kind) ? [{ by: dated.name, total: sum, split: sorts[0].name, text: `${crossName(dated, sorts[0].name, sum)}（像 Excel 的對照表）` }] : [])
  // 有預算又有實際的，最常要的就是兩個並排比。
  const versusBy = [dated, sorts.find((f) => !/狀態|進度|階段/.test(f.name))].flatMap((f) => f ?? [])
  if (kind === 'chart' && plan && actual) {
    const both = { op: 'sum' as const, field: plan.name }
    ideas.unshift(...versusBy.map((f) => ({ by: f.name, total: both, split: '', also: [actual.name], text: `${chartName(f, both)}和${actual.name}` })))
  }
  // 還沒有圖的報告，順便畫一張最常要的。
  const first = monthly && !table.views.some((v) => v.kind === 'chart') ? { by: monthly, name: chartName(monthly, sum) } : null
  const [draw, setDraw] = useState(true)
  // 主管接著會問「花在哪裡」。
  const where = first ? table.fields.find((f) => ['link', 'select'].includes(f.kind) && f.name !== table.labelField && !/狀態|進度|階段/.test(f.name)) : undefined
  const [drawBy, setDrawBy] = useState(true)
  /** 兩張圖哪一張在前。 */
  const [whereFirst, setWhereFirst] = useState(false)
  const [drawCross, setDrawCross] = useState(false)
  // 交報告時最常被問「還有哪些沒做完」，先備好這份清單。
  const status = kind === 'overview' && !table.views.some((v) => v.kind === 'grid') ? table.fields.find((f) => f.kind === 'select' && f.options!.length > 1 && f.options!.some((o) => DONE.test(o))) : undefined
  const done = status?.options!.find((o) => DONE.test(o)), rest = done && `還沒${done.replace(/^已/, '')}的`
  const [list, setList] = useState(true)
  // 圖庫是給人看的型錄：先挑好卡片上放什麼、只放哪些，不必建好再找。
  const faces = kind === 'gallery' ? table.fields.filter((f) => !f.primaryKey && f.name !== table.labelField && f.name !== by) : []
  const [facesPicked, setFaces] = useState<string[] | null>(null)
  const onCard = facesPicked ?? faces.slice(0, 4).map((f) => f.name)
  const kinds = kind === 'gallery' ? table.fields.find((f) => f.kind === 'select' && /狀態|進度|階段/.test(f.name) && f.options!.length > 1) : undefined
  const [which, setWhich] = useState('')
  // 這種畫面常用、表裡還沒有的欄位，勾了就一起加；時間軸的結束日和上面的「到哪天結束」是同一個設定。
  const extras = table.can.alter && ['timeline', 'calendar', 'kanban'].includes(kind) ? extrasOf(kind, table, { by, end: end === NEW ? undefined : end || until?.name }).filter((x) => !x.field) : []
  const [wanting, setWanting] = useState<string[]>([])
  const wanted_ = (x: Extra) => (kind === 'timeline' && x.slot === 'end' ? end === NEW : wanting.includes(x.name))
  const want = (x: Extra, on: boolean) => (kind === 'timeline' && x.slot === 'end' ? setEnd(on ? NEW : '') : setWanting(on ? [...wanting, x.name] : wanting.filter((n) => n !== x.name)))
  const [mine, setMine] = useState(into === 'mine')
  /** 圖只畫哪段時間。 */
  const [span, setSpan] = useState<Filter[]>([])
  const day = kind !== 'chart' || kept ? undefined : byField && ['date', 'datetime'].includes(byField.kind) ? byField : dated, inSpan = span.filter((f) => f.field === day?.name)
  const { error, busy, run } = useAction(async () => {
    const drawn = first && draw ? await api.createView(table.name, 'chart', first.name, { match: 'all', filters: [], sorts: [], hidden: [], by: first.by.name, chart: { ...defaultChart(first.by), total: sum, years: true } }, mine) : null
    const second = where && drawBy ? await api.createView(table.name, 'chart', chartName(where, sum), { ...emptyConfig(), by: where.name, chart: { ...defaultChart(where), total: sum } }, mine) : null
    const third = where && drawCross ? await api.createView(table.name, 'chart', crossName(first!.by, where.name, sum), { ...emptyConfig(), by: first!.by.name, chart: { ...defaultChart(first!.by), shape: 'table', split: where.name, total: sum } }, mine) : null
    const open = status && list ? await api.createView(table.name, 'grid', rest!, { ...emptyConfig(), filters: [{ field: status.name, op: 'isNot', value: done! }] }, mine) : null
    const tiles = [...starterTiles(table, sum, monthly || undefined), ...(open ? [{ table: table.name, view: open.id, list: true }] : [])]
    const field = by === NEW ? (await api.addField(table.name, { ...layout.starter!, name: starterName })).name : by || undefined
    const last = kind !== 'timeline' ? '' : end === NEW ? (await api.addField(table.name, { name: endName, kind: 'date' })).name : end
    const color = usable.length && kind === 'timeline' ? table.fields.find((f) => f.kind === 'select' && /狀態|進度|階段/.test(f.name)) ?? table.fields.find((f) => f.kind === 'select') : undefined
    const made: Partial<Record<NonNullable<Extra['slot']>, string>> = {}
    for (const x of extras) if (wanting.includes(x.name)) { const { name } = await api.addField(table.name, { name: freeName(x.name, table.fields), kind: x.kind, ...(x.options && { options: x.options }) }); if (x.slot) made[x.slot] = name }
    await onCreated((await api.createView(table.name, kind, name, { ...config, ...(!kept && { filters: [], sorts: [], hidden: [] }), by: field,
      ...(faces.length > 0 && !kept && { hidden: faces.filter((f) => !onCard.includes(f.name)).map((f) => f.name), filters: which ? [{ field: kinds!.name, op: 'is' as const, value: which }] : [] }), ...(chart && { chart, ...(!kept && { filters: inSpan }) }),
      ...(kind === 'timeline' && { timeline: { ...(last && { end: last }), ...(lane && { lane }), ...((made.color ?? color?.name) && { color: made.color ?? color!.name }) } }), ...(kind === 'kanban' && { timeline: lane && lane !== by ? { lane } : undefined }), ...(kind === 'calendar' && made.end && { timeline: { end: made.end } }), ...(kind === 'calendar' && until && { timeline: { end: until.name, ...(owner && { color: owner.name }) } }), ...(kind === 'overview' && { tiles: (whereFirst ? [second, drawn, third] : [drawn, second, third]).reduce((all, v) => (v ? withChart(all, { table: table.name, view: v.id, /* 每個月都寫得下數字。 */ ...(v === drawn ? { wide: true } : { during: { field: (monthly as Field).name, value: '今年' } }) }) : all), tiles) }) }, mine)).id, name.trim(), mine)
  }, onClose)

  return (
    <Dialog use="view" wide={kind === 'chart'} title={`新增${layout.label}`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <Hint>{layout.hint}。{layout.page ? '會先放進這張表已經有的內容，之後也能放別張表的' : `資料和原本的表格是同一份，${layout.summary ? '資料改了，圖也跟著變' : '兩邊都能修改'}`}。</Hint>
        {about}
        {ideas.length > 1 && (
          <div className="ideas" role="group" aria-label="常用的圖">
            {ideas.map((i) => <button type="button" key={i.text} aria-pressed={by === i.by && split === i.split && cross === !!i.split && also.join() === (i.also ?? []).join() && JSON.stringify(total) === JSON.stringify(i.total)} onClick={() => { setBy(i.by); setTotal(i.total); setSplit(i.split); setCross(!!i.split); setAlso(i.also ?? []) }}>{i.text}</button>)}
          </div>
        )}
        {day && <Between day={day} condition={{ match: 'all', filters: inSpan }} onChange={setSpan} />}
        <label>名稱<input autoFocus={kind !== 'chart'} onFocus={(e) => { if (typed === null) e.currentTarget.select() }} value={name} /* 還是預設的名稱時，點一下就全選，直接打就換掉。 */ onClick={(e) => { if (typed === null || typed === undefined) e.currentTarget.select() }} onChange={(e) => setName(e.target.value)} /></label>
        {/* 先畫出來給人看，不必存了才知道對不對；只想看一眼的，看完就能關掉。 */}
        {chart && (
          <div className="preview" role="group" aria-label="畫出來的樣子">
            <Hint>先看看，還沒有存。只想看一眼的話，看完按「取消」就好。</Hint>
            <Chart name={name} table={table} by={byField!} fields={[]} query={{ config: { ...(kept ? config : { ...emptyConfig(), filters: inSpan }), by, chart }, search: '', version: 0 }} tables={[]} onVisit={() => {}} onNewChart={null}
              onOpen={() => {}} onAdd={() => {}} onChange={async () => {}} onShift={async () => {}} onConfig={() => {}} onSmall={() => {}} smallNumbers={false} />
          </div>
        )}
        {layout.page ? null : by || layout.free !== undefined ? (
          <label>{layout.by}
            <select value={by} onChange={(e) => { touched.current = true; setBy(e.target.value); setSplit('') }}>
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
        {until && <p className="draws"><b>從「{by}」畫到「{until.name}」</b>，好幾天的事會是一條長條{owner && `，依「${owner.name}」分顏色`}。</p>}
        {kind === 'kanban' && by && lanes.length > 0 && (
          <label>分成幾排
            <select value={lane} onChange={(e) => setLane(e.target.value)}>
              <option value="">不分</option>
              {lanes.map((f) => <option key={f.name} value={f.name}>依「{f.name}」，拖一次就能一起改</option>)}
            </select>
          </label>
        )}
        {kind === 'timeline' && by && lanes.length > 0 && (
          <label>怎麼排
            <select value={lane} onChange={(e) => setLane(e.target.value)}>
              {lanes.map((f) => <option key={f.name} value={f.name}>依「{f.name}」排，看得出時間有沒有重疊</option>)}
              <option value="">一件事一列</option>
            </select>
          </label>
        )}
        {by && extras.length > 0 && (
          <fieldset className="faces extras">
            <legend>建議一起加上的欄位</legend>
            {extras.map((x) => <label className="toggle" key={x.name}><input type="checkbox" checked={wanted_(x)} onChange={(e) => want(x, e.target.checked)} /><span className="need"><span className="kind" data-kind={x.kind} aria-hidden>{fieldIcon(x as unknown as Field)}</span>{x.name}</span><span className="hint">{x.why}</span></label>)}
          </fieldset>
        )}
        {kind === 'gallery' && by && by !== NEW && !PICTURES.test(by) && table.fields.find((f) => f.name === by)?.kind !== 'image' && <Hint>這一欄要放圖片的網址，例如 https://…/a.jpg。不是網址的會顯示名稱的第一個字。</Hint>}
        {faces.length > 0 && !kept && (
          <fieldset className="faces">
            <legend>卡片上放什麼</legend>
            {faces.map((f) => <label className="toggle" key={f.name}><input type="checkbox" checked={onCard.includes(f.name)} onChange={(e) => setFaces(e.target.checked ? [...onCard, f.name] : onCard.filter((n) => n !== f.name))} />{f.name}</label>)}
          </fieldset>
        )}
        {kinds && !kept && (
          <label>放哪些
            <select value={which} onChange={(e) => setWhich(e.target.value)}>
              <option value="">全部</option>
              {kinds.options!.map((o) => <option key={o} value={o}>只放「{kinds.name}」是「{o}」的</option>)}
            </select>
          </label>
        )}
        {chart && chart.split && cross && <Hint>排成一張表，直的是{chart.every ? '每個月' : `每個「${by}」`}，橫的是每個「{chart.split}」。</Hint>}
        {chart && chart.every && !(chart.split && cross) && <Hint>每個月一格。建好後可以改成每天、每週、每季或每年。</Hint>}
        {chart && <label>算什麼<MeasureSelect table={table} value={total} onChange={(t) => { setTotal(t); setAlso([]) }} /></label>}
        {chart && chart.also && <Hint>和「{chart.also.join('、')}」並排比，會寫出差多少。</Hint>}
        {chart && splits.length > 0 && (total ? total.op === 'sum' : true) && (
          <label>分開看（可以不選）
            <select value={chart.split ?? ''} onChange={(e) => { setSplit(e.target.value); if (!e.target.value) setCross(false) }}>
              <option value="">不分開</option>
              {splits.map((f) => <option key={f.name}>{f.name}</option>)}
            </select>
          </label>
        )}
        {(whereFirst ? [1, 0] : [0, 1]).map((which, n) => {
          const [name, on, set] = which ? [where && chartName(where, sum), drawBy, setDrawBy] as const : [first?.name, draw, setDraw] as const
          return name && <div className="toggle-line" key={which}>
            <label className="toggle"><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />{n ? '也畫一張' : '順便畫一張'}「{name}」的圖</label>
            {n === 1 && draw && drawBy && <button type="button" className="link" aria-label={`把「${name}」放前面`} onClick={() => setWhereFirst(!whereFirst)}>↑ 放前面</button>}
          </div>
        })}
        {where && <label className="toggle"><input type="checkbox" checked={drawCross} onChange={(e) => setDrawCross(e.target.checked)} />再加一張「{crossName(first!.by, where.name, sum)}」的數字表</label>}
        {rest && <label className="toggle"><input type="checkbox" checked={list} onChange={(e) => setList(e.target.checked)} />列出「{rest}」有哪些</label>}
        {now.length > 0 && !layout.page && (
          <label className="toggle"><input type="checkbox" checked={kept} onChange={(e) => setKept(e.target.checked)} />沿用現在的{now.join('、')}</label>
        )}
        {!into && <OnlyMe checked={mine} onChange={setMine} />}
        {error && <p className="error" role="alert">{error}</p>}
        <div className={kind === 'chart' ? 'actions stay' : 'actions'}>
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy || !name.trim() || (!by && layout.free === undefined)}>建立{layout.label}</button>
        </div>
      </form>
    </Dialog>
  )
}
