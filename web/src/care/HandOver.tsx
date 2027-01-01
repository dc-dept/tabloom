import { useEffect, useState } from 'react'
import { splitMulti, type CellValue, type Change, type Field, type Row, type Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { display, linkedNames, personName, rowTitle } from '../ui/format.ts'
import { Dialog, Hint } from '../ui/ui.tsx'
import { AddOption, ValueInput } from '../row/ValueInput.tsx'

interface Place { table: Table; field: Field }
interface Part extends Place { rows: Row[] }

const KINDS: Field['kind'][] = ['text', 'select', 'multi', 'person', 'link', 'links']
const MOST = 2000
/** 已經做完的是歷史紀錄，多半要保留原本的人。 */
const DONE = /^(沒有|未)成交|^已?(成交|結案|結束|完工|完成|歸還|關閉|作廢|停用|取消|報廢|終止|解約|處理完|退還)/
export const PEOPLE = /人$|人員|負責|承辦|保管|窗口|主管|專員|經辦|業務$|同事|姓名/

/** 欄位裡代表這個名稱的內容；沒有就是 undefined。 */
const optionOf = (f: Field, name: string) => (f.kind === 'person' ? f.options!.find((o) => o === name || personName(f, o) === name) : f.options!.includes(name) ? name : undefined)

/** 可能正好填著這個名稱的欄位。代表一筆的那一欄（標題），只有記人的才算：值班表換得掉，產品的名稱換掉會變成另一個對象。 */
export const placesOf = (tables: Table[], name: string): Place[] => tables.flatMap((table) => (!table.primaryKey || !table.can.update ? [] : table.fields
  .filter((f) => KINDS.includes(f.kind) && !f.readonly && !f.primaryKey && !f.cell && (f.name !== table.labelField || f.kind === 'person' || PEOPLE.test(f.name)) && (!f.options || !['select', 'multi', 'person'].includes(f.kind) || optionOf(f, name) !== undefined))
  .map((field) => ({ table, field }))))

export const isTitle = ({ table, field }: Place) => field.name === table.labelField

export const aboutPeople = (places: Place[]) => places.some(({ field }) => field.kind === 'person' || PEOPLE.test(field.name))

const APART = /([、,，;；/／&＆()（）\n])/
/** 一格寫了好幾個人：「王小明、李四」「王小明（代）」。句子裡提到的不算。 */
const among = (text: string, name: string) => { const parts = text.split(APART).map((s) => s.trim()); return parts.length > 1 && parts.includes(name) && parts.every((s) => [...s].length <= 10) }
const swapped = (text: string, name: string, heir: string) => text.split(APART).map((s) => (s.trim() === name ? s.replace(name, heir) : s)).join('')
/** 同一格還有別人，要不要換讓人決定。 */
const shared = (f: Field, row: Row, name: string) => f.kind === 'text' && display(f, row).trim() !== name

/** 這個名稱正好是這一格的內容（或其中一個），而不是備註裡提到。 */
export const holds = (f: Field, row: Row, name: string) => (f.kind === 'multi' ? splitMulti(row.values[f.name]).includes(name)
  : f.kind === 'links' ? linkedNames(f, row).includes(name) : f.kind === 'person' ? personName(f, display(f, row)) === name || display(f, row) === name : f.kind === 'text' ? display(f, row).trim() === name || among(display(f, row), name) : display(f, row) === name)

export const finished = (row: Row, table: Table) => table.fields.some((f) => f.kind === 'select' && DONE.test(String(row.values[f.name] ?? '')))
const keyOf = ({ table, field }: Place) => JSON.stringify([table.name, field.name])

/** 一個人（或一個名稱）出現在好幾張表的欄位裡，一次全部換成另一個。 */
export function HandOver({ name, tables, places, all = false, others = [], since = '', onClose, onDone }: { name: string; tables: Table[]; places: Place[]; /** 從找到的結果一次換；不是在某張表指定要換哪一欄。 */ all?: boolean; /** 也在名單上的其他人，先列出來給他挑。 */ others?: string[]; /** 只有一張表時，可以只換某一天以後的，例如換班。 */ since?: string; onClose: () => void; onDone: (text: string, undo: (() => Promise<void>) | null) => void }) {
  const api = useApi()
  const [parts, setParts] = useState<Part[] | null>(null)
  const [failed, setFailed] = useState('')
  const [to, setTo] = useState('')
  /** 名單裡沒有、自己加的。 */
  const [extra, setExtra] = useState<string[]>([])
  const [skip, setSkip] = useState<ReadonlySet<string>>(new Set())
  const people = aboutPeople(parts ?? places)
  /** 名冊裡這個人自己的那一筆也會在這裡，所以標題先不勾。在單一張表指定要換的不在此限。 */
  const title = (p: Place) => all && isTitle(p)
  const id = (p: Place, r: Row) => `${keyOf(p)} ${r.id}`
  const [from, setFrom] = useState(since)
  const day = places.length === 1 ? places[0]!.table.fields.find((f) => f.kind === 'date') : undefined
  const before = (p: Place, r: Row, from: string) => !!from && !!day && p.field === places[0]!.field && !(String(r.values[day.name] ?? '') >= from)
  /** 一開始先不換的：已經結束的、同一格還有別人的、還沒到那一天的。 */
  const spared = (all: Part[], from: string) => new Set(all.flatMap((p) => p.rows.filter((r) => title(p) || finished(r, p.table) || shared(p.field, r, name) || before(p, r, from)).map((r) => id(p, r))))

  useEffect(() => {
    let live = true
    const read = async (p: Place): Promise<Part> => {
      const value = ['select', 'multi', 'person'].includes(p.field.kind) ? optionOf(p.field, name)! : name
      const rows: Row[] = []
      for (let total = 1; rows.length < total;) {
        const page = await api.query(p.table.name, { match: 'all', filters: [{ field: p.field.name, op: ['multi', 'links', 'text'].includes(p.field.kind) ? 'contains' : 'is', value }], sorts: [], search: '', offset: rows.length, limit: 500 })
        rows.push(...page.rows)
        total = page.total
        if (!page.rows.length) break
        if (total > MOST) throw new Error(`「${p.table.name}」有 ${total.toLocaleString()} 筆，太多了，請到那張表用「尋找與取代」。`)
      }
      return { ...p, rows: rows.filter((r) => holds(p.field, r, name)) }
    }
    Promise.all(places.map(read)).then((all) => {
      if (!live) return
      const found = all.filter((p) => p.rows.length).toSorted((a, b) => Number(title(a)) - Number(title(b))).map((p) => (day ? { ...p, rows: p.rows.toSorted((a, b) => String(a.values[day.name] ?? '').localeCompare(String(b.values[day.name] ?? ''))) } : p))
      setParts(found)
      setSkip(spared(found, from))
    }, (e: Error) => { if (live) setFailed(e.message) })
    return () => { live = false }
  }, [api, name])

  const heir = to.trim()
  const picked = (p: Part) => p.rows.filter((r) => !skip.has(id(p, r)))
  /** 標題那一欄都還沒勾的表。 */
  const titled = parts?.filter((p) => title(p) && !picked(p).length) ?? []
  const total = parts?.reduce((n, p) => n + picked(p).length, 0) ?? 0
  const known = [...new Set([...(parts ?? []).flatMap(({ field: f }) => (f.kind === 'person' ? f.options!.map((o) => personName(f, o)) : ['select', 'multi'].includes(f.kind) ? f.options! : [])), ...others])].filter((o) => o !== name)

  const { error, busy, run } = useAction(async () => {
    const using = parts!.map((p) => ({ ...p, rows: picked(p) })).filter((p) => p.rows.length)
    // 每一欄先弄清楚新的內容怎麼寫，都沒問題才開始改。
    const next = new Map<string, string>(), adding: Place[] = []
    for (const p of using) {
      const { field: f } = p
      if (f.linkTable) {
        const target = tables.find((t) => t.name === f.linkTable)
        const found = target?.labelField ? (await api.query(target.name, { match: 'all', filters: [{ field: target.labelField, op: 'is', value: heir }], sorts: [], search: '', offset: 0, limit: 2 })).rows : []
        if (found.length !== 1) throw new Error(found.length ? `「${f.linkTable}」裡有好幾筆都叫「${heir}」，請到「${p.table.name}」自己挑。` : `「${f.linkTable}」裡還沒有「${heir}」，請先加進去再換。`)
        next.set(keyOf(p), found[0]!.id!)
      } else if (f.kind === 'text') next.set(keyOf(p), heir)
      else {
        const option = optionOf(f, heir)
        if (option === undefined) {
          if (f.kind === 'person') throw new Error(`「${heir}」還沒有加入這個資料庫，「${p.table.name}」的「${f.name}」不能換成這位。`)
          if (f.fixedOptions || !p.table.can.alter) throw new Error(`「${p.table.name}」的「${f.name}」沒有「${heir}」這個選項，而且你不能新增選項。`)
          adding.push(p)
        }
        next.set(keyOf(p), option ?? heir)
      }
    }
    for (const { table, field } of adding) await api.changeField(table.name, field.name, { options: [...field.options!.map((o) => ({ name: o, was: o })), { name: heir }] })
    // 同一張表有兩欄都要換時，合成一次改。
    const byTable = new Map<string, Map<string, { id: string; values: Record<string, CellValue>; expect: Record<string, CellValue> }>>()
    for (const p of using) {
      const at = byTable.get(p.table.name) ?? new Map()
      byTable.set(p.table.name, at)
      for (const r of p.rows) {
        const was = r.values[p.field.name] ?? null, value = next.get(keyOf(p))!
        const list = splitMulti(was), names = p.field.kind === 'links' ? linkedNames(p.field, r) : list
        const now = ['multi', 'links'].includes(p.field.kind) ? [...new Set(list.map((v, i) => (names[i] === name ? value : v)))].join('\n') : shared(p.field, r, name) ? swapped(String(was), name, value) : value
        const item = at.get(r.id!) ?? { id: r.id!, values: {}, expect: {} }
        item.values[p.field.name] = now
        item.expect[p.field.name] = was
        at.set(r.id!, item)
      }
    }
    const [[first, own], ...others] = [...byTable].map(([table, items]) => [table, [...items.values()]] as const) as [readonly [string, NonNullable<Change['update']>], ...(readonly [string, NonNullable<Change['update']>])[]]
    const { undo, skipped } = await api.change(first, { update: own, others: others.map(([table, update]) => ({ table, update })) })
    const done = [[first, own.length - skipped] as const, ...others.map(([t, u]) => [t, u.length] as const)]
    onDone(`已經把 ${done.reduce((n, [, c]) => n + c, 0).toLocaleString()} 筆的「${name}」換成「${heir}」：${done.map(([t, c]) => `${t} ${c.toLocaleString()} 筆`).join('、')}${skipped ? `。有 ${skipped} 筆剛被別人改過，沒有動` : ''}${parts!.some((p) => picked(p).length < p.rows.length) ? `。沒勾的 ${parts!.reduce((n, p) => n + p.rows.length - picked(p).length, 0).toLocaleString()} 筆保留「${name}」` : ''}`,
      undo && (async () => { await api.change(first, { ...undo, revive: true }) }))
  }, onClose)

  const toggle = (keys: string[], on: boolean) => setSkip((now) => { const all = new Set(now); for (const k of keys) if (on) all.delete(k); else all.add(k); return all })
  const about = (p: Part, r: Row) => p.table.fields.filter((f) => f !== p.field && f.name !== p.table.labelField && !(f.primaryKey && f.readonly) && ['text', 'select', 'date', 'person', 'link'].includes(f.kind) && display(f, r) && !rowTitle(p.table, r).includes(display(f, r))).slice(0, 3).map((f) => display(f, r)).join('・')
  return (
    <Dialog wide title={people ? `把「${name}」負責的交給別人` : `把「${name}」全部換成別的`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <label htmlFor="heir">{people ? '交給誰' : '換成什麼'}</label>
        <AddOption value={async (_, option) => setExtra([...extra, option])}>
          <ValueInput id="heir" autoFocus field={{ name: people ? '交給誰' : '換成什麼', kind: 'select', options: [...known, ...extra] } as Field} value={to || null} onChange={(v) => setTo(String(v ?? ''))} />
        </AddOption>
        {day && parts && parts.length > 0 && <label>從哪一天起<input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setSkip(spared(parts, e.target.value)) }} /><span className="hint">看「{day.name}」。空白就是全部都換。</span></label>}
        {failed && <p className="error" role="alert">{failed}</p>}
        {!parts && !failed && <p className="hint" role="status">正在找每一張表…</p>}
        {parts?.length === 0 && <p>沒有哪一欄正好填「{name}」，只是在別的內容裡提到。</p>}
        {parts && parts.length > 0 && <Hint>只換填在欄位裡的「{name}」。備註之類只是提到的不動。</Hint>}
        {total > 0 && <p role="status">{parts!.filter((p) => picked(p).length).map((p) => `${p.table.name} ${picked(p).length.toLocaleString()}`).join('、')}，一共換 <strong>{total.toLocaleString()} 筆</strong></p>}
        {titled.length > 0 && <div className="notice warn" role="status">有 {titled.length} 張表的標題就是「{name}」，先不換：{titled.map((p) => `${p.table.name} ${p.rows.length.toLocaleString()} 筆`).join('、')}。要換就勾起來。</div>}
        {parts?.map((p) => {
          const keys = p.rows.map((r) => id(p, r)), on = picked(p).length, over = title(p) ? 0 : p.rows.filter((r) => finished(r, p.table)).length, several = p.rows.filter((r) => !finished(r, p.table) && shared(p.field, r, name)).length
          return (
            <section className="hand" key={keyOf(p)} aria-label={`${p.table.name}的${p.field.name}`}>
              <label className="toggle"><input type="checkbox" checked={on > 0} ref={(el) => { if (el) el.indeterminate = on > 0 && on < p.rows.length }} onChange={() => toggle(keys, on < p.rows.length)} />
                <strong>{p.table.name}</strong>的「{p.field.name}」：換 {on.toLocaleString()} 筆{on < p.rows.length && `，另外 ${(p.rows.length - on).toLocaleString()} 筆不換`}</label>
              {title(p) && <Hint>「{p.field.name}」是這張表的標題。每個人只有一筆的名冊不要換，不然會變成另一個人。</Hint>}
              {over > 0 && <Hint>有 {over} 筆看起來已經結束，先不換，保留原本的紀錄。要換就勾起來。</Hint>}
              {day && from && p.rows.some((r) => before(p, r, from)) && <Hint>{from.replaceAll('-', '/')} 以前的 {p.rows.filter((r) => before(p, r, from)).length} 筆不換。</Hint>}
              {several > 0 && <Hint>另外 {several} 筆同一格還寫了別人，先不換。勾起來就只換掉「{name}」，其他人留著。</Hint>}
              <ul>{(from ? p.rows.toSorted((a, b) => Number(before(p, a, from)) - Number(before(p, b, from))) : p.rows).map((r) => (
                <li key={r.id}><label className="toggle"><input type="checkbox" checked={!skip.has(id(p, r))} onChange={(e) => toggle([id(p, r)], e.target.checked)} />
                  <span>{rowTitle(p.table, r)} {shared(p.field, r, name) && <strong>{display(p.field, r)} </strong>}<span className="hint">{about(p, r)}</span></span></label></li>
              ))}</ul>
            </section>
          )
        })}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={busy || !heir || heir === name || !total}>{total ? `換 ${total.toLocaleString()} 筆` : '換'}</button>
        </div>
      </form>
    </Dialog>
  )
}
