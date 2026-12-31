import { useState } from 'react'
import { emptyConfig, type Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { drawNext } from './Chart.tsx'
import { dayKey } from './Calendar.tsx'
import { useAction } from '../ui/dialogs.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'

/** 先畫圖，再有資料：建立一張每月一筆的表，打開圖就能拖出每個月的數字。 */
export function PlanDialog({ tables, onClose, onCreated }: { tables: Table[]; onClose: () => void; onCreated: (table: string, view: string) => Promise<void> }) {
  const api = useApi()
  const free = (base: string) => { let name = base; for (let n = 2; tables.some((t) => t.name === name); n++) name = `${base} ${n}`; return name }
  const year = new Date().getFullYear()
  const [name, setName] = useState(free('每月計畫')), [what, setWhat] = useState('計畫數量')
  const [start, setStart] = useState(`${year + (new Date().getMonth() > 8 ? 1 : 0)}-01`), [count, setCount] = useState(12), [about, setAbout] = useState('100')
  const guess = Number(about.replaceAll(/[,，\s]/g, '')), bad = !about.trim() || !Number.isFinite(guess) || guess <= 0
  const { error, busy, run } = useAction(async () => {
    const [y, m] = start.split('-').map(Number) as [number, number]
    const rows = Array.from({ length: count }, (_, i) => [dayKey(new Date(y, m - 1 + i, 1)), String(guess)])
    const made = await api.importTable({ name: name.trim(), fields: ['月份', what.trim()], kinds: ['date', 'number'], rows, draft: true, check: false, acceptLoss: 0, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone })
    const view = await api.createView(made.table, 'chart', `每月${what.trim()}`, { ...emptyConfig(), by: '月份', chart: { shape: 'column', every: 'month', total: { op: 'sum', field: what.trim() } } })
    drawNext(view.name)
    await onCreated(made.table, view.id)
  }, onClose)
  return (
    <Dialog use="table" title="在圖上畫計畫" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <Hint>先給每個月一樣的高度，建好後在圖上把每一根拖到想要的數字。拖好就存進表格，不用另外打一次。</Hint>
        <label>名稱<input autoFocus required value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>要計畫什麼數字<input required maxLength={50} value={what} placeholder="例如：預算、產量" onChange={(e) => setWhat(e.target.value)} /></label>
        <label>從哪個月開始<input type="month" required value={start} onChange={(e) => setStart(e.target.value)} /></label>
        <label>幾個月<select value={count} onChange={(e) => setCount(Number(e.target.value))}>{[3, 6, 12, 18, 24].map((n) => <option key={n} value={n}>{n} 個月</option>)}</select></label>
        <label>每個月大概多少<input inputMode="decimal" value={about} onChange={(e) => setAbout(e.target.value)} /></label>
        <Hint>只是起點，之後每個月都能拖高或拖低。建好先是草稿，只有你看得到；要給大家看時，按表名旁的「草稿」。</Hint>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={busy || bad || !what.trim() || what.trim() === '月份'}>{busy ? '建立中…' : '建立，開始畫'}</button></div>
      </form>
    </Dialog>
  )
}
