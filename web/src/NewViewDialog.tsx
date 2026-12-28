import { useState } from 'react'
import type { ChartConfig, Table, ViewConfig, ViewKind } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { useAction } from './dialogs.tsx'
import { defaultChart, MeasureSelect } from './Chart.tsx'
import { totalLabel } from './format.ts'
import { LAYOUTS } from './layouts.ts'
import { Dialog } from './ui.tsx'

const NEW = '\0new'

export function NewViewDialog({ table, kind, config, onClose, onCreated }: {
  table: Table; kind: ViewKind; config: ViewConfig; onClose: () => void; onCreated: (id: string, name: string) => Promise<void>
}) {
  const api = useApi()
  const layout = LAYOUTS[kind]!
  const usable = table.fields.filter((f) => layout.kinds.includes(f.kind) && !(f.primaryKey && f.readonly)).toSorted((a, b) => layout.kinds.indexOf(a.kind) - layout.kinds.indexOf(b.kind))
  const [typed, setName] = useState<string | null>(null)
  const [by, setBy] = useState(usable[0]?.name ?? (table.can.alter && layout.starter ? NEW : ''))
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
  const name = typed ?? (chart ? `${chart.every ? '每月' : `各${by}`}${total ? `${total.field}${total.op === 'sum' ? '' : totalLabel(total.op, 'number')}` : '筆數'}` : layout.label)
  const { error, busy, run } = useAction(async () => {
    const field = by === NEW ? (await api.addField(table.name, { ...layout.starter!, name: starterName })).name : by
    await onCreated((await api.createView(table.name, kind, name, { ...config, ...(!kept && { filters: [], sorts: [], hidden: [] }), by: field, ...(chart && { chart }) })).id, name.trim())
  }, onClose)

  return (
    <Dialog title={`新增${layout.label}`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <p className="hint">{layout.hint}。資料和原本的表格是同一份，{layout.summary ? '資料改了，圖也跟著變' : '兩邊都能修改'}。</p>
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
