import { useEffect, useState } from 'react'
import type { Pin, ShelfItem, Table } from '../../shared/types.ts'
import { CHANGED, useApi } from './api.ts'
import { useSide } from './phone.ts'
import { display, rowTitle } from './format.ts'
import { privateStorage, hosted } from './hosted.ts'
import { linkTo } from './place.ts'

const PREFIX = 'tabloom:recent:'
const KEEP = 12
const recentStore = hosted ? privateStorage : localStorage
const same = (a: Pin, b: Pin) => a.table === b.table && a.row === b.row

/** 最近打開過的，只記在這個瀏覽器，而且只記是哪一筆。 */
const recentOf = (db: string): Pin[] => { try { return JSON.parse(recentStore.getItem(PREFIX + db) ?? '[]') as Pin[] } catch { return [] } }
export const rememberRow = (db: string, pin: Pin) => recentStore.setItem(PREFIX + db, JSON.stringify([pin, ...recentOf(db).filter((p) => !same(p, pin))].slice(0, KEEP)))
/** 登出後，下一個用這台電腦的人不該看到。 */
export const forgetRows = () => { for (const key of Object.keys(localStorage)) if (key.startsWith(PREFIX)) localStorage.removeItem(key) }

/** 還沒開始找之前，先列出常用的與剛才看過的，多半就不用找了。 */
export function Shelf({ db, tables }: { db: string; tables: Table[] }) {
  const side = useSide()
  const api = useApi()
  const [items, setItems] = useState<{ pins: ShelfItem[]; recent: ShelfItem[] } | null>(null)
  // 讀不到時不必打擾，照樣可以搜尋。
  useEffect(() => {
    const load = () => { api.shelf(recentOf(db)).then(setItems, () => {}) }
    // 剛按釘選就打開時，等它存好再列一次，不然會少了那一筆。
    load(); addEventListener(PINNED, load)
    return () => removeEventListener(PINNED, load)
  }, [api, db])
  if (!items) return null
  const recent = items.recent.filter((r) => !items.pins.some((p) => p.table === r.table && p.row.id === r.row.id))
  if (!items.pins.length && !recent.length) return null
  const list = (rows: ShelfItem[], pinned: boolean) => (
    <ul className="shelf">{rows.map(({ table: name, row }) => {
      const table = tables.find((t) => t.name === name)
      if (!table) return null
      const title = rowTitle(table, row)
      const about = table.fields.filter((f) => f.name !== table.labelField && !(f.primaryKey && f.readonly) && !['checkbox', 'longtext'].includes(f.kind) && display(f, row)).slice(0, 3)
      return <li key={`${name}/${row.id}`}>
        <a href={linkTo(db, name, row.id!)}><strong>{title}</strong><span className="hint">{name}</span><span className="ellipsis">{about.map((f) => display(f, row)).join('　')}</span></a>
        {pinned && <button className="link" aria-label={`取消釘選「${title}」`} onClick={() => api.pin({ table: name, row: row.id! }, false).then(() => { setItems({ ...items, pins: items.pins.filter((p) => !(p.table === name && p.row.id === row.id)) }); dispatchEvent(new Event(PINNED)) }, () => {})}>取消釘選</button>}
      </li>
    })}</ul>
  )
  return (
    <>
      {items.pins.length > 0 && <section className="find-table" aria-label="釘選的"><h2>釘選的</h2>{list(items.pins, true)}</section>}
      {recent.length > 0 && <section className="find-table" aria-label="最近看過的"><h2>最近看過的 {!items.pins.length && <span className="hint">常用的可以在那一筆按「釘選」，會一直留在{side}。</span>}</h2>{list(recent, false)}</section>}
    </>
  )
}

const PINNED = 'tabloom:pinned'
const SIDE = 8

/** 左側的釘選：一進來就看得到，不必記得要去哪裡找。 */
export function SidePins({ db, tables, onGo }: { db: string; tables: Table[]; onGo: () => void }) {
  const api = useApi()
  const [pins, setPins] = useState<ShelfItem[]>([])
  useEffect(() => {
    const load = () => { api.shelf([]).then((s) => setPins(s.pins), () => {}) }
    load(); addEventListener(PINNED, load); addEventListener(CHANGED, load)
    return () => { removeEventListener(PINNED, load); removeEventListener(CHANGED, load) }
  }, [api])
  const shown = pins.flatMap((p) => { const table = tables.find((t) => t.name === p.table); return table ? [{ ...p, table }] : [] })
  if (!shown.length) return null
  return (
    <section className="pinned" aria-label="你釘選的"><h2>★ 你釘選的</h2>
      {shown.slice(0, SIDE).map(({ table, row }) => {
        // 同樣的品名很多，用編號才分得出來。
        const code = table.fields.find((f) => f.name !== table.labelField && f.kind === 'text' && /編號|代號|工號|料號|單號/.test(f.name))
        return <a key={`${table.name}/${row.id}`} className="ellipsis" href={linkTo(db, table.name, row.id!)} onClick={onGo}>{rowTitle(table, row)} <span className="hint">{(code && display(code, row)) || table.name}</span></a>
      })}
      {shown.length > SIDE && <p className="hint">其他 {shown.length - SIDE} 筆在「找所有表格」</p>}
    </section>
  )
}

/** 打開一筆時記下來，並讓人釘選。 */
export function PinButton({ db, table, row }: { db: string } & Pin) {
  const side = useSide()
  const api = useApi()
  const [on, setOn] = useState<boolean | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    rememberRow(db, { table, row })
    api.pins().then((pins) => setOn(pins.some((p) => same(p, { table, row }))), () => {})
  }, [api, db, table, row])
  if (on === null) return null
  const toggle = () => { setError(''); setOn(!on); api.pin({ table, row }, !on).then(() => dispatchEvent(new Event(PINNED)), (e: Error) => { setOn(on); setError(e.message) }) }
  return <><button className="link" aria-pressed={on} title={`釘選的會留在${side}，只有你看得到`} onClick={toggle}>{on ? '★ 已釘選' : '☆ 釘選'}</button>{error && <span className="error" role="alert">{error}</span>}</>
}
