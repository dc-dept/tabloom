import { useContext, useEffect, useRef, useState } from 'react'
import type { CellValue, ChartKey, Field, Row } from '../../../shared/types.ts'
import { follows, nextKey, periodKey } from '../../../shared/view/wide.ts'
import { useApi } from '../api.ts'
import { alsoBusy, between, dayKey, onDay, parseDay, plusDays, rowDay } from './Calendar.tsx'
import { PLACE, SOMEONE } from './fits.ts'
import { display, optionHue } from '../ui/format.ts'
import { holdDrag } from '../ui/hold.ts'
import { useRows } from './layout.ts'
import { tint } from './marks.ts'
import { ENDS } from '../ui/names.ts'
import { useMoreRight } from './more.ts'
import { usePhone } from '../ui/phone.ts'
import { Chip, isComposing } from '../ui/ui.tsx'
import { AddOption, ValueInput } from '../row/ValueInput.tsx'
import { axisText, isDay, joinKeys, type Inner, type Keys } from './Wide.tsx'

// 排班格：一列一個班別（或人、會議室），一欄一天，每一筆是一塊。拖到別格就是換日期或換班，寫回同一筆。

interface Spot { keys: ChartKey[]; column: ChartKey }
interface Held extends Spot { row: Row }

export function Roster({ table, query, parts, wide, page, columns, columnKeys, every, newLines, put, blank, openMany, openOne, presetOf, addColumn, nextName, askRow, onAdd, onChange, onTrouble }: Inner) {
  const { rows: leads, column, cells } = parts, api = useApi(), phone = usePhone(), today = dayKey(new Date()), daily = isDay(column) && every === 'day', addOption = useContext(AddOption)
  const [held, setHeld] = useState<Held | null>(null), [over, setOver] = useState<string | null>(null), [editing, setEditing] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null), ghost = useRef<HTMLDivElement>(null)
  useMoreRight(box)
  const known = new Set(page.lines.map((l) => joinKeys(l.keys.map((k) => k.key))))
  const lines = [...page.lines, ...newLines.filter((l) => !known.has(joinKeys(l.map((k) => k.key)))).map((keys) => ({ keys, cells: [] as typeof page.lines[number]['cells'], sums: {} }))]
  const at = new Map(page.columns.map((c, i) => [c.key, i]))
  const idOf = (s: Spot) => joinKeys([...s.keys.map((k) => k.key), s.column.key])
  const textOf = (s: Spot) => `${axisText(column, s.column, every, columnKeys)} ${s.keys.map((k, i) => axisText(leads[i]!, k, every, [k.key, null])).join('・')}`
  const nameOf = (row: Row) => cells.map((f) => display(f, row)).filter(Boolean).join('・') || '（還沒填）'

  // 借好幾天的，後面幾天也要看得出來有人在用，不然會以為是空的。
  const end = daily ? table.fields.find((f) => f !== column && isDay(f) && !f.readonly && ENDS.test(f.name) && !/實際|歸還日|還回/.test(f.name)) ?? table.fields.find((f) => f !== column && isDay(f) && !f.readonly && ENDS.test(f.name)) : undefined
  const days = columnKeys.filter((k) => k !== null), last = days.at(-1), sheet = table.fields.find((f) => f.name === wide.sheet)
  const border = (f: Field, day: string) => (f.kind === 'date' ? day : parseDay(day).toISOString())
  const running = useRows(table, query, end && last ? [{ field: column.name, op: 'lt', value: border(column, nextKey(last, 'day')) }, { field: end.name, op: 'gte', value: border(end, days[0]!) }] : null, 500,
    sheet && page.sheet !== undefined ? [{ field: sheet.name, key: page.sheet, ...(isDay(sheet) && { every: 'year' as const }) }] : undefined).page
  const later = new Map<string, Row[]>()
  if (end) for (const row of running?.rows ?? []) {
    const from = rowDay(column, row), to = rowDay(end, row), keys = leads.map((f) => { const v = row.values[f.name]; return v === null || v === undefined ? f.kind === 'checkbox' ? 'false' : null : isDay(f) ? periodKey(String(v).slice(0, 10), every) : String(v) })
    if (from && to && to > from) for (const day of days) if (day > from && day <= to) { const k = joinKeys([...keys, day]); later.set(k, [...later.get(k) ?? [], row]) }
  }

  // 同一個人同一天排了兩格：在那一塊上標出來，搬過去時也說一聲。
  const resource = leads.find((f) => f.kind === 'person' || PLACE.test(f.name) || SOMEONE.test(f.name)), who = resource ? undefined : cells.find((f) => f.kind === 'person' || SOMEONE.test(f.name))
  const same = (key: string | null, person: CellValue | undefined, not?: string | null) => (!daily || !who || !person ? [] : lines.flatMap((l) => (l.cells[at.get(key) ?? -1]?.rows ?? []).filter((r) => r.id !== not && r.values[who.name] === person).map(() => l.keys)))
  const clash = (row: Row, to: Spot) => {
    const twice = who && same(to.column.key, row.values[who.name], row.id)
    if (twice?.length) return `。${display(who!, row)}這天也排在${[...new Set(twice.map((k) => `「${k.map((x, i) => axisText(leads[i]!, x, every, [x.key, null])).join('・')}」`))].join('、')}`
    const there = resource && daily && column.kind === 'date' ? [...lines.find((l) => joinKeys(l.keys.map((k) => k.key)) === joinKeys(to.keys.map((k) => k.key)))?.cells[at.get(to.column.key) ?? -1]?.rows ?? [], ...later.get(idOf(to)) ?? []].filter((r) => r.id !== row.id) : []
    return there.length ? `。這一格已經有「${there.slice(0, 2).map(nameOf).join('、')}」` : ''
  }

  const canMove = table.can.update && !column.readonly
  const move = async (from: Held, to: Spot) => {
    if (idOf(from) === idOf(to)) return
    try {
      const { rows: [row] } = await api.query(table.name, { match: 'all', filters: [{ field: table.primaryKey!, op: 'is', value: from.row.id! }], sorts: [], search: '', offset: 0, limit: 1 })
      if (!row) return onTrouble?.('這一筆剛被刪掉了。')
      const values: Record<string, CellValue> = {}
      for (const [i, f] of leads.entries()) {
        const key = to.keys[i]!.key
        if (key === from.keys[i]!.key || follows(leads, f)) continue
        if (f.readonly) return onTrouble?.(`「${f.name}」是自動算出來的，不能用拖的改。`)
        values[f.name] = f.kind === 'checkbox' ? key === 'true' : key
      }
      if (to.column.key !== from.column.key) {
        const day = rowDay(column, row), key = to.column.key
        if (!isDay(column) || key === null) values[column.name] = column.kind === 'checkbox' ? key === 'true' : key
        else {
          // 抓的是後面幾天的那一塊時，整段一起移；一欄一個月時，留在那個月的同一天。
          let next = key
          if (day && from.column.key) { const moved = dayKey(plusDays(parseDay(day), between(from.column.key, key))); if (daily) next = moved; else { const kept = dayKey(plusDays(parseDay(key), between(periodKey(day, every), day))); if (periodKey(kept, every) === key) next = kept } }
          values[column.name] = onDay(column, next, row.values[column.name])
          const until = end && rowDay(end, row)
          if (end && until && day) values[end.name] = onDay(end, dayKey(plusDays(parseDay(until), between(day, next))), row.values[end.name])
        }
      }
      const start = rowDay(column, { ...row, values: { ...row.values, ...values } }), until = end ? rowDay(end, { ...row, values: { ...row.values, ...values } }) : null
      const busy = clash(from.row, to) || (column.kind === 'datetime' && start ? await alsoBusy(api, table, column, end, { ...row, values: { ...row.values, ...values }, labels: { ...row.labels, ...Object.fromEntries(leads.map((f, i) => [f.name, to.keys[i]!.label])) } }, start, until ?? start, values) : '')
      await onChange(row, values, `「${nameOf(from.row)}」從 ${textOf(from)} 改到 ${textOf(to)}${busy}`)
    } catch (e) { onTrouble?.(`沒有儲存：${(e as Error).message}`) }
  }
  const spots = new Map(lines.flatMap((l) => columns.map((c) => { const s = { keys: l.keys, column: c }; return [idOf(s), s] as const })))
  const spotAt = (x: number, y: number) => document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-spot]')?.dataset.spot ?? null
  const hold = (e: React.TouchEvent, h: Held) => holdDrag(e, box.current!, {
    onStart: () => setHeld(h),
    onMove: (x, y) => { if (ghost.current) ghost.current.style.translate = `${Math.min(Math.max(x, 104), innerWidth - 104)}px ${y}px`; setOver(spotAt(x, y)) },
    onEnd: (p) => { const to = p && spots.get(spotAt(p.x, p.y) ?? ''); setHeld(null); setOver(null); if (to) void move(h, to) },
  })

  /** 格子裡只放一種時，點空白的地方直接填；還要別的內容時打開新增。 */
  const field = cells[0]!, direct = !blank && cells.length === 1 && !field.readonly
  const add = (s: Spot) => { if (direct) setEditing(idOf(s)); else onAdd(presetOf(s.keys.map((k) => k.key), s.column.key)) }
  const save = (s: Spot, count: number, value: CellValue, label: string | null) => {
    setEditing(null)
    if (value === null || value === '') return
    const row: Row = { id: null, values: { [field.name]: value }, labels: { [field.name]: label } }, said = `「${nameOf(row)}」排進 ${textOf(s)}${clash(row, s)}`
    void put([{ keys: s.keys.map((k) => k.key), column: s.column.key, field: field.name, value, label, more: count > 0, page }], (n) => (n ? said : ''))
  }
  const canAdd = table.can.insert && (!blank || !!blank.needs)
  /** 這一頁出現過的名字，點一下就填好。 */
  const names = direct && field.kind === 'text' ? [...new Set(page.lines.flatMap((l) => l.cells.flatMap((c) => c?.rows.map((r) => String(r.values[field.name] ?? '')) ?? [])))].filter(Boolean).slice(0, 8) : []
  const hue = (row: Row) => { const f = cells.find((x) => (x.kind === 'select' || x.kind === 'person') && row.values[x.name]); const h = f ? Number(optionHue(f, String(row.values[f.name]))) : NaN; return Number.isNaN(h) ? undefined : h }
  const time = (row: Row) => { const d = column.kind === 'datetime' ? new Date(String(row.values[column.name] ?? '')) : null; return d && !Number.isNaN(d.getTime()) ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : '' }

  const block = (row: Row, s: Spot, rest: boolean) => {
    const h = { ...s, row }, twice = !rest && who && same(s.column.key, row.values[who.name], row.id).length > 0
    return (
      <button key={`${row.id}${rest}`} className="roster-block" {...tint(hue(row))} data-rest={rest || undefined} data-twice={twice || undefined} data-held={held?.row.id === row.id || undefined} draggable={canMove && !phone}
        title={`${nameOf(row)}${twice ? '（這天排了兩次）' : ''}`} aria-label={`${nameOf(row)}，${textOf(s)}${rest ? '，還在用' : ''}${twice ? '，這天排了兩次' : ''}`} onClick={() => openOne(row.id!)}
        onDragStart={(e) => { e.dataTransfer.setData('text/plain', nameOf(row)); e.dataTransfer.effectAllowed = 'move'; setHeld(h) }} onDragEnd={() => { setHeld(null); setOver(null) }}
        onTouchStart={canMove && phone ? (e) => hold(e, h) : undefined} onContextMenu={phone ? (e) => e.preventDefault() : undefined}>
        {time(row) && !rest && <span className="hint">{time(row)}</span>}<span className="ellipsis">{rest ? `→ ${nameOf(row)}` : nameOf(row)}</span>{twice && <span aria-hidden>⚠</span>}
      </button>
    )
  }
  const cell = (keys: ChartKey[], c: ChartKey, i: number) => {
    const s: Spot = { keys, column: c }, id = idOf(s), here = lines[i]!.cells[at.get(c.key) ?? -1] ?? null, rest = later.get(id) ?? [], count = here?.count ?? 0
    const rows = (here?.rows ?? []).toSorted((a, b) => (column.kind === 'datetime' ? String(a.values[column.name]).localeCompare(String(b.values[column.name])) : 0))
    return (
      <td key={String(c.key)} data-spot={id} data-empty={!count && !rest.length || undefined} data-today={daily && c.key === today || undefined} data-over={over === id && held !== null && idOf(held) !== id || undefined}
        onDragOver={(e) => { if (held) { e.preventDefault(); if (over !== id) setOver(id) } }} onDrop={(e) => { e.preventDefault(); const h = held; setHeld(null); setOver(null); if (h) void move(h, s) }}>
        {rows.map((r) => block(r, s, false))}
        {rest.map((r) => block(r, s, true))}
        {count > rows.length && <button className="link" onClick={() => openMany(keys, c)}>還有 {count - rows.length} 筆</button>}
        {editing === id ? <Fill field={field} names={names} onDone={(v, l) => save(s, count, v, l)} onCancel={() => setEditing(null)} />
          : canAdd ? <button className="roster-add" aria-label={`在 ${textOf(s)} 新增`} title={`在 ${textOf(s)} 新增`} onClick={() => add(s)}>＋</button> : !count && !rest.length && <span className="hint" aria-label="沒有人">空</span>}
      </td>
    )
  }
  const canName = !blank && !leads[0]!.readonly && leads.length === 1 && leads[0]!.kind !== 'checkbox' && (!['select', 'link'].includes(leads[0]!.kind) || !!wide.only)
  return (
    <AddOption value={addOption}>
      <div className="roster" ref={box} data-holding={phone && held ? '' : undefined}>
        {phone && held && <div className="held card" ref={ghost} aria-hidden><strong>{nameOf(held.row)}</strong><span className="hint">{over && over !== idOf(held) && spots.get(over) ? `放開就改到 ${textOf(spots.get(over)!)}` : '拖到別格再放開'}</span></div>}
        <table>
          <thead><tr><th>{leads.map((f) => f.name).join('・')}</th>{columns.map((c) => <th key={String(c.key)} data-today={daily && c.key === today || undefined}>{axisText(column, c, every, columnKeys)}{daily && c.key === today && <span className="hint"> 今天</span>}</th>)}{addColumn && <th className="add"><button className="link" onClick={addColumn}>{nextName}</button></th>}</tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={joinKeys(l.keys.map((k) => k.key) as Keys)}>
                <th scope="row">{l.keys.map((k, n) => { const f = leads[n]!; return <span key={n} className={n ? 'hint' : undefined}>{k.key && (f.kind === 'select' || f.kind === 'person') ? <Chip field={f} value={k.key} /> : axisText(f, k, every, [k.key, null])}</span> })}</th>
                {columns.map((c) => cell(l.keys, c, i))}
                {addColumn && <td className="add" />}
              </tr>
            ))}
          </tbody>
        </table>
        {!lines.length && <p className="hint">還沒有「{leads[0]!.name}」。</p>}
        {canName && <button className="link" onClick={askRow}>＋ 再加一列</button>}
      </div>
    </AddOption>
  )
}

/** 在空白的格子裡填：選好或按 Enter 就排進去。 */
function Fill({ field, names, onDone, onCancel }: { field: Field; names: string[]; onDone: (value: CellValue, label: string | null) => void; onCancel: () => void }) {
  const [value, setValue] = useState<CellValue>(null), [label, setLabel] = useState<string | null>(null), done = useRef(false), box = useRef<HTMLDivElement>(null)
  const finish = (v: CellValue, l: string | null) => { if (done.current) return; done.current = true; onDone(v, l) }
  useEffect(() => { box.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [])
  return (
    <div className="roster-fill editor" ref={box} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) finish(value, label) }}
      onKeyDown={(e) => { if (isComposing(e)) return; if (e.key === 'Escape') { e.stopPropagation(); done.current = true; onCancel() } else if (e.key === 'Enter' && field.kind !== 'longtext') { e.preventDefault(); finish(value, label) } }}>
      <ValueInput field={field} value={value} label={label} autoFocus onChange={(v, l = null) => { if (['select', 'person', 'link', 'checkbox'].includes(field.kind)) finish(v, l); else { setValue(v); setLabel(l) } }} />
      {names.length > 0 && <div className="roster-names">{names.filter((n) => !value || n.includes(String(value))).map((n) => <button key={n} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => finish(n, null)}>{n}</button>)}</div>}
    </div>
  )
}
