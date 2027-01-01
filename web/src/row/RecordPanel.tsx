import { SayBar } from '../ask/Say.tsx'
import { canSayField, fillExample, sayFields, storedOf } from '../ask/sayFields.ts'
import { canListen } from '../ask/listen.ts'
import { enter } from '../ui/focus.ts'
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { usePhone } from '../ui/phone.ts'
import { isBorrowed, splitMulti, OPS, type Backlink, type CellValue, type Field, type Row, type Table } from '../../../shared/types.ts'
import { clock, useApi } from '../api.ts'
import { display, fieldText, linkedNames, linkOf, namedLink, optionHue, rowTitle } from '../ui/format.ts'
import { draftOf, dropDraft, keepDraft } from './drafts.ts'
import { recordFor } from './history.ts'
import { between, dayKey, parseDay, plusDays } from '../view/Calendar.tsx'
import { ENDS, isInOut, PICTURES, RETURN, STARTS, stockOf } from '../ui/names.ts'
import { Attachments } from './attachments.tsx'
import { At, pictureOf, Thumb } from './pictures.tsx'
import { bomHref, linkTo, togetherHref } from '../ui/place.ts'
import { bomsOf } from '../../../shared/view/bom.ts'
import { familyOf } from '../../../shared/view/family.ts'
import { bareName } from '../../../shared/learn/templates.ts'
import { PeerNote } from '../account/Peers.tsx'
import { usePlace } from '../account/together.ts'
import { PinButton } from './Shelf.tsx'
import { WatchButton } from '../notify/Watches.tsx'
import { Comments } from '../notify/Comments.tsx'
import { isPart } from '../../../shared/access/seen.ts'
import { halfWritten, RowReports, SayWrong, toFix, useReports } from '../care/Reports.tsx'
import { MadeMark } from '../table/Made.tsx'
import { holdsNew, RowWaiting, useWaitingCells, WaitingMark, whoText } from '../access/Gate.tsx'
import { RowHistory } from './RowHistory.tsx'
import { FromFiles } from './Originals.tsx'
import { copyToClipboard, isComposing, OpenLink, Hint } from '../ui/ui.tsx'
import { AddOption, LinkedTables, ValueInput } from './ValueInput.tsx'

interface Props {
  /** 欄位的順序，和表格上看到的一樣。 */
  order?: Field[]
  /** 不能修改的人要找誰；自己就是管理者時是 null。 */
  manager: string | null
  table: Table
  /** null 表示填寫新的一筆。 */
  row: Row | null
  /** 新增時先填好的內容。 */
  preset?: Record<string, CellValue>
  presetLabels?: Record<string, string | null>
  /** 接著編的號碼，新增時先填好。 */
  serial?: { field: string; at: (values: Record<string, CellValue>) => string | undefined }
  /** 可以連續新增好幾筆。 */
  more?: boolean
  /** 傳給同事的連結。 */
  link: (row: Row) => string
  onClose: () => void
  /** 能改欄位的人，看著一筆就能多記一項。 */
  onAddField?: () => void
  /** 自動計算的寫法按了就能改。 */
  onEditField?: (field: Field) => void
  onSave: (values: Record<string, CellValue>, /** 存好後會告訴誰。 */ told?: string) => Promise<unknown>
  /** 照清單的順序看下一筆；已經是最後一筆就沒有。 */
  onNext?: () => Promise<unknown>
  /** 後面還有幾筆，一筆一筆點檢時知道快做完了沒。 */
  behind?: string
  /** 剛才在另一筆改了什麼，這一筆多半也要改成一樣。 */
  like?: Record<string, CellValue>
  onDelete: () => void
  /** 這次做好了，把日期排到下一次；沒有會重複的日期就是 null。 */
  done?: { text: string; run: () => void } | null
  /** 一開始就打開修改紀錄。 */
  showHistory?: boolean
  onRevert: (values: Record<string, CellValue>, done: string) => void
  /** 好幾筆都改錯時，改看整張表最近改了什麼。 */
  onRecent?: () => void
  /** 從這一筆新增了別張表的資料，統計的數字要重算。 */
  onRelated?: (text: string) => void
  /** 從連結打開時要看的那一欄，捲過去並標出來。 */
  aim?: string
  /** 正在處理誰的回覆；改的時候要看得到他說了什麼。 */
  reply?: string
}

/** 挑好的每一筆的編號與名稱。 */
const linkedOf = (f: Field, row: Row): [string, string][] =>
  f.kind === 'links' ? splitMulti(row.values[f.name]).map((id, i) => [id, linkedNames(f, row)[i]!]) : [[String(row.values[f.name]), display(f, row)]]

/** 單筆資料的完整內容；修改後按儲存才寫入。 */
export function RecordPanel({ order, manager, table, row, preset, serial, more, presetLabels, onClose, onSave, onNext, behind, like, onDelete, done, showHistory, link, onRevert, onRecent, onRelated, reply, onAddField, onEditField, aim }: Props) {
  const api = useApi()
  const [backlinks, setBacklinks] = useState<Backlink[]>([])
  /** 正在說這一筆哪裡不對。 */
  const [wrong, setWrong] = useState(() => !!row?.id && halfWritten(table.name, row.id))
  /** 正在替這一筆新增哪張表的資料。 */
  const [adding, setAdding] = useState<Backlink | null>(null)
  const { db, tables, onShow } = useContext(LinkedTables)
  /** 上次填到一半的；指定了內容的新增（例如在日曆上點某一天）是另一筆，不接著填。 */
  const [kept, setKept] = useState(() => (row || !preset ? draftOf(db, table.name, row?.id ?? null) : undefined))
  const fresh = () => { const code = serial?.at(preset ?? {}); return { ...(serial && code && { [serial.field]: code }), ...preset } }
  const [draft, setDraft] = useState<Record<string, CellValue>>(() => ({ ...fresh(), ...(kept && Object.fromEntries(Object.entries(kept.values).filter(([n]) => table.fields.some((f) => f.name === n && !f.readonly)))) }))
  const [labels, setLabels] = useState<Record<string, string | null>>({ ...presetLabels, ...kept?.labels })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  // 新增選項要等伺服器；還沒填進來就存，會少掉這一格。
  const addOption = useContext(AddOption)
  const [making, setMaking] = useState(0)
  const makeOption = addOption && (async (field: Field, option: string) => {
    setMaking((n) => n + 1)
    try { await addOption(field, option) } finally { setMaking((n) => n - 1) }
  })
  const [copied, setCopied] = useState(false)
  const [history, setHistory] = useState(showHistory)
  const canEdit = row ? table.can.update : table.can.insert
  // 用說的填新的一筆：只填進格子，仍然要自己按儲存。
  const [saying, setSaying] = useState(false), before = useRef<Record<string, CellValue>[]>([])
  const sayable = canListen() && !row && canEdit && table.fields.some(canSayField)
  const marks = useWaitingCells(table), held = (name: string) => canEdit && !!table.gate?.holds && (row ? table.gate.fields.includes(name) : false)
  /** 這樣存會不會送去等同意。 */
  const asks = row ? Object.keys(draft).some((n) => held(n) && (draft[n] ?? '') !== (row.values[n] ?? '')) : holdsNew(table)
  // 編到幾號更新了，還沒動過的號碼就跟著換。
  const code = serial?.at(draft), shown = useRef(code), filled = useRef<string | undefined>(undefined)
  useEffect(() => {
    const was = shown.current
    shown.current = code
    filled.current = code
    if (serial && !row) setDraft((now) => ((now[serial.field] ?? undefined) === was ? { ...now, [serial.field]: code ?? null } : now))
  }, [serial?.field, code])
  // 人已經停在這一格，號碼才填進來：整個選起來，接著打的才會換掉它，不會接在後面。
  useLayoutEffect(() => {
    const el = document.activeElement
    if (!serial || row || !filled.current || draft[serial.field] !== filled.current) return
    filled.current = undefined
    if (el instanceof HTMLInputElement && el.value === code && form.current?.querySelector(`[data-field="${CSS.escape(serial.field)}"]`)?.contains(el)) el.select()
  }, [draft])
  const numbered = (name: string) => !!serial && !row && name === serial.field && (draft[name] ?? undefined) === code
  const dirty = Object.keys(draft).some((n) => !numbered(n))
  /** 連續新增時自動帶過來的日期，不算是填到一半。 */
  const [carried, setCarried] = useState<Record<string, CellValue>>({})
  const typed = Object.entries(draft).filter(([n, v]) => !numbered(n) && (v ?? '') !== ((row ? row.values[n] : carried[n] ?? preset?.[n]) ?? ''))
  /** 游標在哪一欄；讓同事知道這一筆正在改。 */
  const [focused, setFocused] = useState<string | null>(null)
  /** 打開說明的那一欄。 */
  const [noted, setNoted] = useState<string | null>(null)
  const writing = canEdit ? focused ?? typed[0]?.[0] : undefined
  usePlace('panel', row?.id && writing !== undefined ? { row: row.id, field: writing, editing: true } : null)
  /** 存好或說不要了，就不用再留。 */
  const finished = useRef(false)
  const keeping = JSON.stringify([typed, labels])
  useEffect(() => {
    if (finished.current || !canEdit) return
    if (!typed.length) return dropDraft(db, table.name, row?.id ?? null)
    const title = row ? rowTitle(table, row) : ''
    keepDraft({ db, table: table.name, row: row?.id ?? null, title, values: { ...preset, ...carried, ...Object.fromEntries(typed) }, labels, was: kept?.was ?? Object.fromEntries(typed.map(([n]) => [n, row?.values[n] ?? null])) })
  }, [keeping, row?.id])
  /** 上次填到一半之後，別人又改過的欄位。 */
  const moved = kept && row ? table.fields.filter((f) => f.name in kept.values && f.name in kept.was && (kept.was[f.name] ?? null) !== (row.values[f.name] ?? null)) : []
  const startOver = () => { dropDraft(db, table.name, row?.id ?? null); setKept(undefined); setDraft(fresh()); setLabels(presetLabels ?? {}); setSided({}) }
  const panel = useRef<HTMLElement>(null)
  // 用鍵盤打開的，直接停在第一個能改的地方；按 Esc 關掉就回到原本那一格。
  useEffect(() => { enter(panel.current, 'form :is(input:not([type=checkbox], [role=combobox]), textarea)') }, [])
  // 新增時游標先停在第一格；手機不要，免得鍵盤一開就蓋住畫面。
  const phone = usePhone()
  const first = row || phone ? undefined : (order ?? table.fields).find((f) => !f.readonly && f.name !== serial?.field)

  // 自動編號對新手沒有意義，表格上也不顯示。
  const all = order ?? table.fields, hidden = (f: Field) => f.readonly && (!row || f.primaryKey)
  /** 選項少的單選直接列出來，按一下就好；要加新的就在旁邊打字，其他的格子不會移動。 */
  const pills = new Set(all.filter((f) => canEdit && f.kind === 'select' && !f.readonly && f.options && f.options.length > 0 && f.options.length <= 6 && f.options.join('').length <= 30
    && [f.name in draft ? draft[f.name] : row?.values[f.name]].every((v) => !v || f.options!.includes(String(v)))).map((f) => f.name))
  /** 日期、數字這種短的，兩個一排；落單的那個自己一排。 */
  const halves = new Set<string>()
  let left: string | undefined
  for (const f of all) {
    if (hidden(f)) continue
    if (!['number', 'date', 'person', 'checkbox'].includes(f.kind) && (f.kind !== 'select' || pills.has(f.name)) || isInOut(table, f, tables)) { left = undefined; continue }
    if (left === undefined) left = f.name
    else { halves.add(left).add(f.name); left = undefined }
  }

  const [version, setVersion] = useState(0)
  useEffect(() => {
    if (row?.id && table.primaryKey) api.backlinks(table.name, row.id).then((all) => setBacklinks(all.filter((b) => b.total > 0 || b.table !== table.name)), (e: Error) => setError(e.message))
  }, [api, table.name, row?.id, version])

  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    const at = aim !== undefined && form.current?.querySelector(`[data-field="${CSS.escape(aim)}"]`)
    if (!at) return
    at.scrollIntoView({ block: 'center' })
    at.setAttribute('data-pointed', '')
    const timer = setTimeout(() => at.removeAttribute('data-pointed'), 4000)
    return () => { clearTimeout(timer); at.removeAttribute('data-pointed') }
  }, [aim])
  /** 連續新增時，第幾筆。 */
  const [round, setRound] = useState(0)
  // 接著填下一筆時從最上面開始，第一欄的名稱才不會被捲掉。
  useEffect(() => { if (round) form.current?.scrollTo(0, 0) }, [round])
  /** 進貨還是領用要自己按過；先幫他選好的話，領用會記成進貨。 */
  const [sided, setSided] = useState<Record<string, 'in' | 'out'>>({})
  const undecided = table.fields.find((f) => f.name in draft && !sided[f.name] && /^\s*\d/.test(String(draft[f.name] ?? '')) && !/^\d/.test(String(row?.values[f.name] ?? '')) && isInOut(table, f, tables))
  /** 和剛才那筆一樣改的話，這一筆有哪幾格會變。 */
  const same = row && canEdit && like ? table.fields.filter((f) => f.name in like && !f.readonly && !(f.name in draft) && (row.values[f.name] ?? null) !== like[f.name]) : []
  const [alike, setAlike] = useState(false)
  /** 同事說這一筆哪裡有錯；改好存起來時一起告訴他們，不用再回來按一次。 */
  const said = toFix(useReports(), table.name).filter((r) => canEdit && r.row === row?.id)
  const [telling, setTelling] = useState(true)
  // 一改就多出底下的勾選和按鈕，正在打字的那一格不能被擠到看不見。
  useEffect(() => { if (dirty) document.activeElement?.closest('.panel form') && document.activeElement.scrollIntoView({ block: 'nearest' }) }, [dirty])
  const next = () => { setBusy(true); onNext!().catch((e: Error) => { setError(e.message); setBusy(false) }) }
  const save = (then?: 'again' | 'next') => {
    const again = then === 'again'
    if (undecided) return setError(`「${undecided.name}」是進貨還是領用？請按一下。`)
    setBusy(true)
    setError('')
    const told = telling && said.length ? [...new Set(said.map((r) => r.by?.split('@')[0] ?? '同事'))].join('、') : undefined
    onSave(draft, told).then(async () => {
      // 存好了才算；沒告訴成的話，「要處理的」那裡還看得到。
      if (telling) await Promise.all(said.map((r) => api.settleReport(r.id))).catch(() => {})
      finished.current = !again
      dropDraft(db, table.name, row?.id ?? null)
      setKept(undefined)
      if (then === 'next') return next()
      if (!again) return onClose()
      // 一次登記好幾筆時，日期多半都是今天，其他的重新填。
      const { today } = clock()
      const dates = Object.fromEntries(table.fields.filter((f) => f.kind === 'date' && draft[f.name] === today).map((f) => [f.name, today]))
      setCarried(dates)
      setDraft({ ...fresh(), ...dates })
      setLabels(presetLabels ?? {})
      setSided({})
      setBusy(false)
      before.current = []; setRound(round + 1)
    }, (e: Error) => { setError(e.message); setBusy(false) })
  }

  // 還沒儲存時另外開一頁，免得填到一半的內容不見。
  const jump = dirty ? { target: '_blank', rel: 'noopener noreferrer' } : {}

  /** 連到這一筆的都放在同一頁改。 */
  const family = tables.some((t) => t.name === table.name) ? familyOf(tables, table.name) : []
  const related = backlinks.filter((b) => b.total > 0).length
  const boms = bomsOf(tables, table.name).filter((b) => backlinks.some((l) => l.table === b.table.name && l.total > 0))
  /** 帶到留言。相關資料還在讀的時候內容會往下推，所以五秒內一直對準；一開始操作就放手。 */
  const toTalk = () => {
    const stop = new AbortController(), go = () => form.current?.querySelector('.comments')?.scrollIntoView({ block: 'start' })
    for (const e of ['pointerdown', 'wheel', 'touchstart', 'keydown', 'focusin', 'input']) addEventListener(e, () => stop.abort(), { capture: true, signal: stop.signal })
    go()
    for (let i = 1; i <= 40; i++) setTimeout(() => { if (i === 40) stop.abort(); else if (!stop.signal.aborted) go() }, i * 120)
  }
  const scrollTo = (i: number) => document.getElementById(`related-${i}`)?.scrollIntoView({ behavior: 'smooth' })

  const source = adding && tables.find((t) => t.name === adding.table)
  if (row?.id && source) {
    return (
      <RecordPanel key={`${adding.table}/${adding.field}`} manager={manager} table={source} row={null} preset={{ [adding.field]: row.id }} presetLabels={{ [adding.field]: rowTitle(table, row) }}
        link={link} onDelete={() => {}} onRevert={() => {}} onClose={() => setAdding(null)}
        onSave={async (values) => {
          const created = await api.insert(source.name, values)
          setVersion(version + 1)
          if (!created.id) return onRelated?.(`已送出要新增到「${source.name}」的一筆，${source.gate ? whoText(source.gate) : '負責人'}同意後才會出現`)
          recordFor(db, source.name, { remove: [created.id] })
          onRelated?.(`已新增「${rowTitle(source, created)}」到「${source.name}」`)
        }} />
    )
  }

  /** 改了開始日，結束日還沒動：問要不要一起移，不必自己算。 */
  const shiftOf = (f: Field) => {
    const was = row!.values[f.name], now = draft[f.name]
    if (f.kind !== 'date' || !STARTS.test(f.name) || typeof was !== 'string' || typeof now !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(now) || now === was) return null
    const to = table.fields.find((x) => x.kind === 'date' && x !== f && !x.readonly && !hidden(x) && ENDS.test(x.name) && !RETURN.test(x.name)), end = to && row!.values[to.name], n = between(was, now)
    if (!to || to.name in draft || typeof end !== 'string' || end < was) return null
    const next = dayKey(plusDays(parseDay(end), n))
    return <button type="button" className="link shift-too" onClick={() => setDraft((d) => ({ ...d, [to.name]: next }))}>「{to.name}」也{n > 0 ? '延後' : '提前'} {Math.abs(n)} 天，到 {next.replaceAll('-', '/')}</button>
  }
  return (
    <AddOption value={makeOption}><aside className="panel" ref={panel} aria-label="單筆資料" onKeyDown={(e) => { if (e.key === 'Escape' && !typed.length) onClose() }}>
      <header>
        <h2 className="ellipsis">{row ? rowTitle(table, row) : `新增到「${table.name}」`}</h2>
        {behind && <span className="hint left">{behind}</span>}
        <button className="icon" onClick={onClose} aria-label="關閉">✕</button>
      </header>
      {row?.id && <RowWaiting db={db} table={table} row={row} onDone={(text) => onRelated?.(text)} />}
      {row?.id && table.primaryKey && <RowReports key={`said ${row.id}`} db={db} table={table} row={row.id} onDone={(text) => onRelated?.(text)} />}
      {reply !== undefined && <p className="notice" role="note">{reply}</p>}
      {row?.id && family.length > 0 && related > 0 && <a className="button family-go" href={togetherHref(db, table.name, row.id)} {...jump}>和{family.slice(0, 2).map((p) => `「${bareName(p.table.name)}」`).join('')}{family.length > 2 && `等 ${family.length} 張表`}一起改</a>}
      {row?.id && boms.map((b) => <a key={b.table.name} className="button family-go" href={bomHref(db, table.name, b.table.name, { row: row.id!, up: !backlinks.some((l) => l.table === b.table.name && l.field === b.parent.name && l.total > 0) })} {...jump}>一層一層展開{boms.length > 1 && `（${b.table.name}）`}</a>)}
      {row?.id && table.primaryKey && (
        <p className="panel-tools">
          {OPS[table.fields.find((f) => f.name === table.primaryKey)!.kind].includes('is') && (
            <button className="link" title="對方也要能使用這個資料庫，才打得開" onClick={() => { if (copyToClipboard(link(row))) setCopied(true) }}>{copied ? '已複製，貼給同事就能打開這一筆' : '複製這一筆的連結'}</button>
          )}
          <PinButton table={table.name} row={row.id} />
          <WatchButton key={`watch ${row.id}`} table={table.name} row={row.id} />
          <button className="link" onClick={toTalk}>留言</button>
          <button className="link" onClick={() => setHistory(true)}>{table.can.update ? '誰改過、改回' : '誰改過'}</button>
          {related > 3 // 連到它的表很多時只留一個入口，免得把這一筆的內容擠到下面。
            ? <button className="link" onClick={() => scrollTo(backlinks.findIndex((b) => b.total > 0))}>↓ 相關的紀錄（{backlinks.reduce((n, b) => n + b.total, 0).toLocaleString()}）</button>
            : backlinks.map((b, i) => (b.total > 0 || backlinks.length <= 3) && <button className="link" key={`${b.table}/${b.field}`} onClick={() => scrollTo(i)}>↓ {b.table === table.name ? '同一張表裡連到它的' : b.table}（{b.total}）</button>)}
        </p>
      )}
      {kept && typed.length > 0 && (
        <Hint className="notice" role="status">這是上次填到一半、還沒儲存的內容。{moved.length > 0 && `這段時間有人改了${moved.map((f) => `「${f.name}」，現在是「${display(f, row!) || '空白'}」`).join('；')}。`}
          <button className="link" onClick={startOver}>不要了，{row ? '看原本的' : '重新填'}</button></Hint>
      )}
      {round > 0 && <Hint className="notice" role="status">已新增 {round} 筆，接著填下一筆。</Hint>}
      {sayable && (saying ? <SayBar form on={{ today: clock().today, items: [], fields: sayFields(table.fields) }} example={fillExample(table.fields)}
        onChange={async ([c]) => { before.current.push(draft); const v = storedOf(table.fields, c!.values); setDraft((d) => ({ ...d, ...v })); return '' }}
        onUndo={before.current.length ? () => setDraft(before.current.pop()!) : null} onClose={() => setSaying(false)} />
        : <button type="button" className="say-open" data-use="say" onClick={() => setSaying(true)}>用說的填</button>)}
      <At table={table.name} row={row?.id}><form id="record" key={round} ref={form} onSubmit={(e) => { e.preventDefault(); save() }}>
        {all.map((f, i) => {
          if (hidden(f)) return null
          const id = `record-${i}`
          const href = linkOf(f, row?.values[f.name]), part = apart(f, f.name in draft ? draft[f.name] : row?.values[f.name])
          return (
            <div className="record-field" data-field={f.name} data-half={halves.has(f.name) || undefined} key={f.name} onFocus={() => { if (!f.readonly) setFocused(f.name) }} onBlur={() => setFocused(null)}>
              <label htmlFor={pills.has(f.name) ? undefined : id}>{f.name}
                {f.note && <button type="button" className="why" aria-expanded={noted === f.name} aria-label="說明" title={f.note} onClick={(e) => { e.preventDefault(); setNoted(noted === f.name ? null : f.name) }}>ⓘ</button>}
                {f.formula?.text ? <span className="hint">照每一筆的內容自動寫好</span> : (f.formula || (isBorrowed(f) && !f.cell)) && (f.formula && onEditField ? <button type="button" className="link how" disabled={dirty} title={dirty ? '先儲存這一筆，再改算法' : '改算法'} onClick={(e) => { e.preventDefault(); onEditField(f) }}>{fieldText(f)}</button> : <span className="hint">{fieldText(f)}</span>)}
                {isPart(table, f, tables) && <span className="hint partial">只算你看得到的資料</span>}
                {canEdit && !f.readonly && <OpenLink field={f} value={f.name in draft ? draft[f.name] : row?.values[f.name]} />}
                {f.required && <span className="required">必填</span>}
                {row?.id && <WaitingMark at={marks.get(`${row.id}\n${f.name}`)} />}
                {row?.id && !(f.name in draft) && <MadeMark row={row.id} field={f.name} />}
                {held(f.name) && <span className="hint">改了要等同意</span>}
                {row?.id && <PeerNote row={row.id} field={f.name} />}
              </label>
              {f.note && noted === f.name && <p className="hint field-note">{f.note}</p>}
              {f.readonly || !canEdit
                ? <output id={id}>{row && (f.kind === 'file' ? <Attachments value={row.values[f.name]} tab /> : pictureOf(f, row.values[f.name]) ? <Thumb value={pictureOf(f, row.values[f.name])!} title={`${rowTitle(table, row)}：${f.name}`} /> : href ? <a href={href} target="_blank" rel="noopener noreferrer">{namedLink(f, row.values[f.name])?.name ?? display(f, row)}</a> : f.kind === 'checkbox' ? (row.values[f.name] ? '是' : '否') : display(f, row))}</output>
                : pills.has(f.name)
                ? <OptionPills field={f} value={String((f.name in draft ? draft[f.name] : row?.values[f.name]) ?? '')} onNew={makeOption && !f.fixedOptions ? (option) => { setError(''); return makeOption(f, option).catch((e: Error) => { setError(e.message); throw e }) } : undefined} onChange={(v) => setDraft((now) => ({ ...now, [f.name]: v }))} />
                : <ValueInput self={f.linkTable === table.name ? row?.id ?? undefined : undefined} id={id} field={f} autoFocus={f === first} value={part ? part.url : f.name in draft ? draft[f.name]! : row?.values[f.name] ?? null}
                    label={f.name in labels ? labels[f.name] : row?.labels[f.name]}
                    onChange={(v, label) => {
                      // 新增選項要等伺服器，這段時間填的別格不能被舊的內容蓋掉。
                      // 選過領用之後只改數量，還是領用。
                      // 貼上的內容自己帶著名稱時，整個換掉，不接在舊的名稱後面。
                      const out = isInOut(table, f, tables) && /^\d/.test(String(v ?? '')) && (sided[f.name] ?? (String(row?.values[f.name] ?? '').startsWith('-') ? 'out' : 'in')) === 'out'
                      setDraft((now) => ({ ...now, [f.name]: out ? `-${v}` : part && v && !apart(f, v) ? `${part.name} ${v}` : v }))
                      if (f.linkTable) setLabels((now) => ({ ...now, [f.name]: label ?? null }))
                    }} />}
              {(f.kind === 'text' || f.kind === 'longtext') && PICTURES.test(f.name) && !f.readonly && canEdit && <Peek key={String(f.name in draft ? draft[f.name] : row?.values[f.name])} url={linkOf(f, f.name in draft ? draft[f.name] : row?.values[f.name])} />}
              {canEdit && !f.readonly && f.kind === 'text' && !PICTURES.test(f.name) && <LinkName field={f} value={f.name in draft ? draft[f.name] : row?.values[f.name]} onChange={(v) => setDraft((now) => ({ ...now, [f.name]: v }))} />}
              {canEdit && row && shiftOf(f)}
              {code && numbered(f.name) && <span className="hint">接著上一筆編的，可以改</span>}
              {canEdit && isInOut(table, f, tables) && (() => {
                const now = String(f.name in draft ? draft[f.name] ?? '' : row?.values[f.name] ?? '').trim(), out = now.startsWith('-')
                return (
                  <span className="in-out" role="group" aria-label="進貨還是領用">
                    {([['進貨（加上去）', false], ['領用（扣掉）', true]] as const).map(([text, minus]) => (
                      <button type="button" key={text} aria-pressed={/\d/.test(now) && out === minus && undecided !== f} disabled={!/\d/.test(now)} onClick={() => { setSided((s) => ({ ...s, [f.name]: minus ? 'out' : 'in' })); if (out !== minus) setDraft((d) => ({ ...d, [f.name]: minus ? `-${now}` : now.slice(1) })) }}>{text}</button>
                    ))}
                    {(!/\d/.test(now) || undecided === f) && <span className="hint">{undecided === f ? '是進貨還是領用？' : '先填數量，再選是進貨還是領用'}</span>}
                    <Stock table={table} field={f} tables={tables} id={(n) => (n in draft ? draft[n] : row?.values[n]) ?? null} change={undecided === f || !/\d/.test(now) ? null : Number(now) - (row ? Number(row.values[f.name] ?? 0) : 0)} round={round} />
                  </span>
                )
              })()}
              {canEdit && f.kind === 'number' && !f.readonly && (() => {
                // 進貨、領用各一欄的：寫在正在填的那一欄下面，都還沒填就只寫在領用下面，不要說兩次。
                const way = stockOf(table, f, tables)?.way
                if (!way) return null
                const at = (name: string) => String(name in draft ? draft[name] ?? '' : row?.values[name] ?? '').trim(), filled = (name: string) => /\d/.test(at(name))
                const other = table.fields.some((x) => x !== f && x.kind === 'number' && filled(x.name) && stockOf(table, x, tables)?.way)
                return (filled(f.name) || way < 0 && !other) && <Stock table={table} field={f} tables={tables} id={(n) => (n in draft ? draft[n] : row?.values[n]) ?? null} change={way * (Number(at(f.name) || 0) - (row ? Number(row.values[f.name] ?? 0) : 0)) || null} round={round} />
              })()}
              {f.linkTable && !isBorrowed(f) && row && !(f.name in draft) && row.values[f.name] && tables.some((t) => t.name === f.linkTable && t.primaryKey) && (
                <span className="jump">打開{linkedOf(f, row).map(([to, name]) => <a key={to} href={linkTo(db, f.linkTable!, to)} {...jump}>「{name}」</a>)}</span>
              )}
            </div>
          )
        })}
        {/* 改了以後先不能按，但位置留著：少掉一行會讓正在挑的名單往上跳，按到別人。 */}
        {onAddField && <button type="button" className="link add-field" disabled={dirty} data-kept={dirty || undefined} title="例如放照片、附檔案、多記一個日期" onClick={onAddField}>＋ 新增欄位</button>}
        {backlinks.map((b, i) => (
          <div className="record-field" id={`related-${i}`} key={`${b.table}/${b.field}`}>
            <h3>{b.table === table.name ? `「${b.field}」選了它的` : `相關的「${b.table}」`}{b.table !== table.name && backlinks.some((x) => x !== b && x.table === b.table) && `，依「${b.field}」`}（{b.total}）
              {tables.some((t) => t.name === b.table && t.can.insert && t.fields.some((f) => f.name === b.field && !f.readonly)) && (
                <button type="button" className="link" title={`替「${rowTitle(table, row!)}」新增一筆「${b.table}」`} onClick={() => setAdding(b)}>＋ 新增一筆</button>
              )}</h3>
            {b.total === 0 ? <Hint>還沒有資料。</Hint> : (
              <ul className={b.sums ? 'backlinks sums' : 'backlinks'}>
                {b.rows.map((r) => {
                  const cell = (name: string | undefined) => { const f = tables.find((t) => t.name === b.table)?.fields.find((x) => x.name === name); return f ? display(f, { id: r.id, values: r.values ?? {}, labels: {} }) : '' }
                  return <li key={r.id}>{b.sums?.day && <span className="hint">{cell(b.sums.day)}</span>}<a href={linkTo(db, b.table, r.id)} {...jump}>{b.about?.map(cell).filter(Boolean).join('、') || r.label || `#${r.id}`}</a>{b.sums && <span className="num">{cell(b.sums.amount) || '—'}</span>}</li>
                })}
                {b.total > b.rows.length && <li className="hint">還有 {(b.total - b.rows.length).toLocaleString()} 筆{!dirty && onShow && table.labelField && row!.values[table.labelField] && (
                  <button type="button" className="link" onClick={() => onShow(b.table, { match: 'all', filters: [{ field: b.field, op: 'is', value: String(row!.values[table.labelField!]) }] })}>看全部</button>)}</li>}
              </ul>
            )}
          </div>
        ))}
        {row?.id && table.primaryKey && !canEdit && <SayWrong key={row.id} table={table} row={row} writing={wrong} onWriting={setWrong} />}
        {row?.id && table.primaryKey && <Comments key={`comments ${row.id}`} db={db} table={table} row={row.id} owner={manager === null} />}
        {row?.id && table.primaryKey && <FromFiles table={table.name} row={row.id} />}
        {row?.id && table.primaryKey && <RowHistory table={table} row={row} open={history} onRevert={onRevert} onRecent={onRecent} />}
      </form></At>
      {!canEdit && (table.archived ? <footer className="hint">這張表收進封存區了，只能看。</footer> : row?.id && table.primaryKey ? !wrong && (
        <footer className="say-wrong"><span className="hint">你只能看{manager && `，有問題可以找管理者（${manager}）`}。</span>
          <button type="button" onClick={() => setWrong(true)}>這筆有錯</button></footer>
      ) : manager && <footer className="hint">內容要更正時，請找管理者（{manager}）。</footer>)}
      {(canEdit || (row && table.can.delete)) && (
        <footer>
          {error && <p className="error" role="alert">{error}</p>}
          {dirty && said.length > 0 && <label className="toggle"><input type="checkbox" checked={telling} onChange={(e) => setTelling(e.target.checked)} />存好後，告訴 {[...new Set(said.map((r) => r.by?.split('@')[0] ?? '同事'))].join('、')} 已經處理好了</label>}
          {/* 放在下面的按鈕旁邊：放在最上面會把每一格往下推，照上一筆的位置按就按錯。 */}
          {alike && <Hint className="notice same" role="status">已照剛才那筆填好，還沒存。</Hint>}
          {same.length > 0 && !alike && (
            <button className="same alike" onClick={() => { setAlike(true); setDraft((now) => ({ ...now, ...Object.fromEntries(same.map((f) => [f.name, like![f.name]!])) })) }}>
              ↻ 照剛才那筆填：{same.map((f) => `${f.name}「${f.kind === 'checkbox' ? '是' : display(f, { ...row!, values: { ...row!.values, ...like } })}」`).join('、')}
            </button>
          )}
          <div className="actions">
            {row && table.can.delete && <button className="danger quiet" data-dirty={dirty || undefined} onClick={onDelete}>刪除這筆{table.restorable && <small aria-hidden>可復原</small>}</button>}
            {done && !dirty && <button data-use="next" onClick={done.run}>{done.text}</button>}
            {canEdit && !row && more && <button disabled={busy || making > 0} onClick={() => { if (form.current!.reportValidity()) save('again') }}>新增後再填一筆</button>}
            {onNext && <button disabled={busy || making > 0} onClick={() => { if (!dirty) next(); else if (form.current!.reportValidity()) save('next') }}>{dirty ? '存好，看下一筆' : '下一筆'}</button>}
            {canEdit && <button className="primary" form="record" disabled={busy || making > 0 || (row !== null && !dirty)}>{asks ? '送出，請負責人同意' : row ? '儲存' : '新增'}</button>}
          </div>
        </footer>
      )}
    </aside></AddOption>
  )
}

function OptionPills({ field, value, onNew, onChange }: { field: Field; value: string; onNew?: ((option: string) => Promise<void>) | undefined; onChange: (value: string | null) => void }) {
  const [typing, setTyping] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const add = () => {
    const name = typing?.trim()
    if (!name) return setTyping(null)
    if (field.options!.includes(name)) { onChange(name); return setTyping(null) }
    setBusy(true)
    onNew!(name).then(() => { onChange(name); setTyping(null) }, () => {}).finally(() => setBusy(false))
  }
  return (
    <div className="option-pills" role="group" aria-label={field.name}>
      {field.options!.map((o) => <button type="button" key={o} data-hue={optionHue(field, o)} aria-pressed={value === o} title={value === o && !field.required ? '再按一次就清成空白' : undefined} onClick={() => { if (value !== o) onChange(o); else if (!field.required) onChange(null) }}>{o}</button>)}
      {onNew && (typing === null
        ? <button type="button" className="link" onClick={() => setTyping('')}>＋ 別的…</button>
        : <span className="new-pill">
            <input autoFocus aria-label={`「${field.name}」的新選項`} placeholder="打上新的" disabled={busy} value={typing} onChange={(e) => setTyping(e.target.value)} /* 沒按「加上」就去按別的，也算數。 */ onBlur={add}
              onKeyDown={(e) => { if (isComposing(e)) return; if (e.key === 'Enter') { e.preventDefault(); add() } else if (e.key === 'Escape') { e.stopPropagation(); setTyping(null) } }} />
            <button type="button" className="primary" disabled={busy || !typing.trim()} onClick={add}>加上</button>
          </span>)}
    </div>
  )
}

/** 登記進出之後，那一項還剩多少；不是進出的就是空的。 */
export async function stockLeft(api: ReturnType<typeof useApi>, table: Table, tables: Table[], row: Row) {
  const stock = table.fields.flatMap((f) => (f.kind === 'number' && row.values[f.name] ? stockOf(table, f, tables) ?? [] : []))[0], id = stock && row.values[stock.link]
  if (!stock || !id) return ''
  const { rows: [item] } = await api.query(stock.table.name, { match: 'all', filters: [{ field: stock.table.primaryKey!, op: 'is', value: String(id) }], sorts: [], search: '', offset: 0, limit: 1 })
  return item ? `，${rowTitle(stock.table, item)}還剩 ${Number(Number(item.values[stock.left.name] ?? 0).toFixed(6)).toLocaleString()}${stock.unit ? ` ${display(stock.unit, item)}` : ''}` : ''
}

/** 登記進出時，直接看得到這一項現在剩多少、登記之後會剩多少。 */
function Stock({ table, field, tables, id, change, round }: { table: Table; field: Field; tables: Table[]; id: (link: string) => CellValue; change: number | null; round: number }) {
  const api = useApi()
  const stock = stockOf(table, field, tables), item = stock && id(stock.link)
  const [found, setFound] = useState<{ item: CellValue; row: Row } | null>(null)
  useEffect(() => {
    if (!stock || !item) return
    let live = true
    api.query(stock.table.name, { match: 'all', filters: [{ field: stock.table.primaryKey!, op: 'is', value: String(item) }], sorts: [], search: '', offset: 0, limit: 1 })
      .then(({ rows: [row] }) => { if (live && row) setFound({ item, row }) }, () => {})
    return () => { live = false }
  }, [api, stock?.table.name, item, round])
  if (!stock || !item || found?.item !== item) return null
  const now = Number(found.row.values[stock.left.name] ?? 0), unit = stock.unit ? ` ${display(stock.unit, found.row)}` : ''
  const text = (n: number) => `${Number(n.toFixed(6)).toLocaleString()}${unit}`
  return <span className="stock-now" role="status">{rowTitle(stock.table, found.row)}現在剩 {text(now)}{change ? `，存好後剩 ${text(now + change)}` : ''}</span>
}

/** 有名稱的連結拆成名稱與網址，兩格各放各的；網址改到一半也算。 */
const apart = (field: Field, v: CellValue | undefined) => {
  const m = field.kind === 'text' && typeof v === 'string' ? /^([^\n]{1,60}?)[ \t\u3000]+((?:https?:\/\/|www\.)\S*)$/i.exec(v) : null
  return m && !/https?:\/\//i.test(m[1]!) ? { name: m[1]!, url: m[2]! } : null
}

/** 貼上網址後，取一個看得懂的名稱；表格裡就只顯示名稱。 */
function LinkName({ field, value, onChange }: { field: Field; value: CellValue | undefined; onChange: (v: string) => void }) {
  const url = linkOf(field, value), named = namedLink(field, value)?.name ?? ''
  // 打到一半的空白還不在內容裡，先留在這裡。
  const [typed, setTyped] = useState(named)
  if (!url || !/^https?:/.test(url)) return null
  return (
    <label className="link-name">顯示的名稱
      <input value={typed.trim() === named ? typed : named} maxLength={60} placeholder="例如：操作說明書" onChange={(e) => { setTyped(e.target.value); onChange([e.target.value.trim(), url].filter(Boolean).join(' ')) }} />
    </label>
  )
}

/** 照片欄貼上網址就先看到圖，不必存了才知道對不對。 */
function Peek({ url }: { url: string | null }) {
  const [failed, setFailed] = useState(false)
  if (!url || !/^https?:/.test(url)) return <p className="hint">貼上圖片的網址，例如 https://…/a.jpg</p>
  return failed ? <Hint>這個網址打不開圖片，請再看一下。</Hint> : <img className="peek" src={url} alt="照片" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
}
