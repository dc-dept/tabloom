import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { type Condition, sortIds, splitMulti, type CellValue, type Field, type Row, type Table } from '../../shared/types.ts'
import { readDate, readNumber, wholePercent } from '../../shared/values.ts'
import { useApi } from './api.ts'
import { holdsNew, whoText } from './Gate.tsx'
import { fromLocalInput, toLocalInput } from './format.ts'
import { recordFor } from './history.ts'
import { MoreOf, NewLinked } from './NewLinked.tsx'
import { FilesInput } from './attachments.tsx'
import { PictureInput } from './pictures.tsx'
import { returning } from './focus.ts'
import { usePhone } from './phone.ts'
import { isComposing } from './ui.tsx'

/** 直接在格子裡新增選項；沒有權限時是 null。 */
export const AddOption = createContext<((field: Field, option: string) => Promise<void>) | null>(null)

/** 挑選時名單裡沒有，就當場加到那張表。db 用來記下可以復原的修改。 */
export const LinkedTables = createContext<{ db: string; tables: Table[]; onAdded?: (table: string, name: string, id: string, /** 沒有還空著的內容；在原地就能補的是 here。 */ full: boolean | 'here') => void; /** 想在只能挑一筆的欄位放好幾筆；不能調整欄位時沒有。 */ onWantMore?: (field: string) => void; /** 到那張表只看符合條件的。 */ onShow?: (table: string, condition: Condition) => void }>({ db: '', tables: [] })

interface Fresh { name: string; first: { id: string; label: string | null }[]; not?: string }
interface Props {
  id?: string
  field: Field
  value: CellValue
  label?: string | null
  autoFocus?: boolean
  /** 挑連結時，把「加到某張表」說成新增這個，例如大項；沒有開頭相同的時，按 Enter 就是新增。已經有的（first）排在前面，not 是自己，不列出來。 */
  fresh?: Fresh
  /** 自己是哪一筆：連到同一張表時不列出來，例如不能要等自己做完。 */
  self?: string
  /** 挑好幾個時，選單最下面的按鈕直接存起來，不必按「完成」又按「儲存」。 */
  onFinish?: () => void
  /** 挑好幾個、按了「完成」以後。 */
  onDone?: () => void
  /** 圖片或檔案傳到一半就去做別的，後來才失敗。 */
  onLate?: (message: string) => void
  onChange: (value: CellValue, label?: string | null) => void
}

/** 依欄位類型顯示對應的輸入方式；格子編輯與單筆資料面板共用。 */
export function ValueInput({ id, field, value, label, autoFocus, fresh, self, onFinish, onDone, onLate, onChange }: Props) {
  const text = value === null || value === undefined ? '' : String(value)
  switch (field.kind) {
    case 'longtext':
      return <textarea id={id} autoFocus={autoFocus} rows={4} value={text} onChange={(e) => onChange(e.target.value)} />
    case 'number':
      return <NumberInput id={id} field={field} value={text} autoFocus={autoFocus} onChange={onChange} />
    case 'checkbox':
      return <input id={id} autoFocus={autoFocus} type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
    case 'date':
      return <DateInput id={id} past={LAST.test(field.name)} happened={HAPPENED.test(field.name)} autoFocus={autoFocus} value={text} onChange={(v) => onChange(v || null)} />
    case 'datetime':
      return <DateInput time id={id} autoFocus={autoFocus} value={toLocalInput(value)} onChange={(v) => onChange(fromLocalInput(v) || v || null)} />
    case 'select':
    case 'person':
      return <SelectInput id={id} field={field} value={text} autoFocus={autoFocus} onChange={(v) => onChange(v || null)} />
    case 'multi':
      return <SelectInput id={id} field={field} value={text} autoFocus={autoFocus} multi onDone={onDone} onChange={(v) => onChange(v || null)} />
    case 'link':
      return <LinkInput fresh={fresh} self={self} id={id} table={field.linkTable!} field={field.name} value={text} label={label ?? null} autoFocus={autoFocus} onChange={onChange} />
    case 'links':
      return <LinkInput self={self} onFinish={onFinish} id={id} table={field.linkTable!} value={text} label={label ?? null} autoFocus={autoFocus} multi onChange={onChange} />
    case 'file':
      return <FilesInput id={id} field={field} value={text} autoFocus={autoFocus} onLate={onLate} onChange={onChange} />
    case 'image':
      return <PictureInput id={id} field={field} value={text} autoFocus={autoFocus} onLate={onLate} onChange={onChange} />
    default:
      return <input id={id} autoFocus={autoFocus} value={text} onChange={(e) => onChange(e.target.value)} />
  }
}

/** 沒寫年份就是今年；只有跨年前後的兩個月例外：12 月底打 1/2 是明年，1 月初打 12/30 是去年。 */
function yearOf(month: number, date: number, past: boolean): number {
  const now = new Date(), year = now.getFullYear(), days = (y: number) => (new Date(y, month - 1, date).getTime() - now.getTime()) / 86_400_000
  return !past && days(year + 1) <= 62 ? year + 1 : days(year - 1) >= -62 ? year - 1 : year
}

/** 接受 2026/12/1、114/3/1、12/1、今天等寫法；看不懂的原樣送出，由伺服器說明。五位數是還沒打完，不是 Excel 的天數。 */
function parseDate(text: string, past = false): string {
  const t = text.trim()
  const pad = (n: number | string) => String(n).padStart(2, '0')
  const day = (offset: number) => {
    const d = new Date()
    d.setDate(d.getDate() + offset)
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  }
  if (t === '昨天') return day(-1)
  if (t === '今天') return day(0)
  if (t === '明天') return day(1)
  const m = /^(?:(\d{4})\s*[-/.年]\s*)?(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?$/.exec(t) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(t)
  return m ? `${m[1] ?? yearOf(Number(m[2]), Number(m[3]), past)}-${pad(m[2]!)}-${pad(m[3]!)}` : /^\d{1,5}$/.test(t) ? t : readDate(t, { sure: true })?.slice(0, 10) ?? t
}

/** 日期後面接時間，例如 2026/12/1 15:00、12/1 下午3點；一律用 24 小時制顯示。沒寫時間是 0 點。 */
function parseDateTime(text: string, day0 = ''): string {
  // 只打時間就沿用原本的日期，改時段時不必整串重打。
  if (day0 && /^((上午|下午|晚上|早上)\s*)?\d{1,2}([:：]\d{1,2}|點(\d{1,2}分?)?)$/.test(text.trim())) text = `${day0} ${text.trim()}`
  const m = /^(.*?)(?:[\sT]+(上午|下午|晚上|早上|am|pm)?\s*(\d{1,2})(?:[:：點](\d{1,2})?分?)?\s*(am|pm)?)?$/i.exec(text.trim())!
  const day = parseDate(m[1]!)
  if (!/^\d{4}-\d\d-\d\d$/.test(day)) return text.trim()
  const half = (m[2] ?? m[5] ?? '').toLowerCase()
  const hour = Number(m[3] ?? 0), late = ['下午', '晚上', 'pm'].includes(half)
  return `${day}T${String(late && hour < 12 ? hour + 12 : !late && half && hour === 12 ? 0 : hour).padStart(2, '0')}:${(m[4] ?? '0').padStart(2, '0')}`
}

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

/** 看得懂 12,000、NT$1,200、3 萬；外幣與看不懂的照原樣送出，由資料庫擋下來。 */
export function typedNumber(text: string, field?: Field): string {
  const t = text.trim()
  if (!t || /^-?\d+(\.\d+)?$/.test(t)) return t
  const read = readNumber(t, true)
  if (!read || read.money) return t
  return (field && wholePercent(field, t)) ?? read.value
}

function NumberInput({ id, field, value, autoFocus, onChange }: { id?: string; field: Field; value: string; autoFocus?: boolean; onChange: (value: string) => void }) {
  const [text, setText] = useState(value)
  return <input id={id} autoFocus={autoFocus} inputMode="decimal" className="num" value={typedNumber(text, field) === value ? text : value}
    // 改數字多半是整個換掉；接在後面打會變成另一個數字。
    onFocus={(e) => e.target.select()} onChange={(e) => { setText(e.target.value); onChange(typedNumber(e.target.value, field)) }} />
}

/** 記錄上一次什麼時候做的；改的時候多半是今天剛做完。 */
export const LAST = /^(上次|上一次|最近|最後|前次)/

/** 已經發生的事：生日、購買、到職這類。 */
const HAPPENED = /生日|出生|購|買|到職|離職|入庫|進貨|發生|報修|開立|發票|付款|完成|完工|實際/

function DateInput({ id, value, past, happened, time = false, autoFocus, onChange }: { time?: boolean; past?: boolean; /** 記的是已經發生的事，年底打 1/5 是今年初，不是明年。 */ happened?: boolean; id?: string; value: string; autoFocus?: boolean; onChange: (value: string) => void }) {
  const shown = (v: string) => v.replaceAll('-', '/').replace('T', ' ')
  const [day0] = useState(value.slice(0, 10))
  const parse = (t: string) => (time ? parseDateTime(t, day0) : parseDate(t, past || happened))
  const [typing, setText] = useState(shown(value))
  // 不是在這一格打的（例如按了「照剛才那筆填」），也要跟著換。
  const text = time || (typing.trim() && parse(typing)) === value ? typing : shown(value)
  const picker = useRef<HTMLInputElement>(null)
  // 手機上點一下就跳出系統的日期選單，不必在小鍵盤上打；太舊的手機沒有，照樣可以打字。
  const tap = usePhone() && 'showPicker' in HTMLInputElement.prototype
  return (
    <div className="date-input">
      <input id={id} autoFocus={autoFocus} inputMode={tap ? 'none' : undefined} onClick={tap ? () => picker.current!.showPicker() : undefined} placeholder={time ? '年/月/日 時:分' : '年/月/日'} value={text}
        // 整格先選起來，直接打字就是換掉，不會接在舊的後面；從表格直接打字進來的除外。
        onFocus={(e) => { if (/^\d{4}\/\d\d\/\d\d/.test(e.target.value)) e.target.select() }} onChange={(e) => { setText(e.target.value); onChange(e.target.value.trim() && parse(e.target.value)) }}
        // 只打 1/2 時，離開這一格就補上年份，送出前才看得出是哪一年。
        onBlur={() => { if (id && value && typing.trim() && parse(typing) === value) setText(shown(value)) }} />
      {/* 表格裡的格子太窄，只在表單上顯示。 */}
      {id && !time && (!text || (past && /^\d{4}-/.test(value) && value < today())) && <button type="button" className="link today" tabIndex={-1} onClick={() => { const day = today(); setText(shown(day)); onChange(day) }}>今天</button>}
      <button type="button" className="icon" aria-label="從日曆挑選" tabIndex={-1} onClick={() => picker.current!.showPicker()}>▾</button>
      <input ref={picker} type={time ? 'datetime-local' : 'date'} tabIndex={-1} aria-hidden max={time ? '9999-12-31T23:59' : '9999-12-31'} value={/^\d{4}-\d{2}-\d{2}/.test(parse(text)) ? parse(text) : ''}
        onChange={(e) => { setText(shown(e.target.value)); onChange(e.target.value) }} />
    </div>
  )
}

export interface Choice { id: string; label: string | null; /** 打編號找到的，後面寫出那個編號。 */ code?: string }
/** 打的字剛好就是這一筆的名稱或編號。 */
const says = (c: Choice, typed: string) => [c.label, c.code].some((x) => x?.trim().toLowerCase() === typed.trim().toLowerCase())

function SelectInput({ id, field, value, autoFocus, multi, onDone, onChange }: {
  onDone?: () => void
  id?: string; field: Field; value: string; autoFocus?: boolean; multi?: boolean; onChange: (value: string) => void
}) {
  const addOption = useContext(AddOption)
  const [search, setSearch] = useState('')
  const q = search.trim().toLowerCase()
  const choices: Choice[] = field.options!.filter((o) => o.toLowerCase().includes(q)).map((o) => ({ id: o, label: o }))
  const picked = multi ? splitMulti(value) : []
  // 依選項的順序排列，同樣的組合看起來才會一樣。
  const toggle = (o: string) => {
    const next = picked.includes(o) ? picked.filter((p) => p !== o) : [...picked, o]
    const rank = (p: string) => { const i = field.options!.indexOf(p); return i < 0 ? Infinity : i }
    onChange(next.toSorted((a, b) => (rank(a) === rank(b) ? 0 : rank(a) - rank(b))).join('\n'))
  }
  const choose = (o: string) => (multi ? toggle(o) : onChange(o))
  const isNew = q !== '' && addOption !== null && field.kind !== 'person' && !field.fixedOptions && !field.options!.some((o) => o.toLowerCase() === q)
  return (
    <Picker addTyped={!multi && !field.options?.length} onDone={onDone} id={id} autoFocus={autoFocus} placeholder={!field.options?.length && addOption && field.kind !== 'person' ? '直接打字' : multi ? '可以挑好幾個' : '挑選'} text={multi ? picked.join('、') : value} picked={multi ? picked : undefined} search={search} onSearch={setSearch}
      choices={choices} empty={isNew ? null : field.kind === 'person' ? '沒有符合的同事' : !addOption ? field.options!.length ? '沒有符合的選項' : '這一欄還沒有選項，要請管理這張表的人先加' : field.options!.length ? '沒有符合的選項' : '還沒有選項，直接打字就能新增'} clear={value ? '清除' : null}
      create={isNew ? { label: `＋ 新增選項「${search.trim()}」`, run: async () => { await addOption(field, search.trim()); choose(search.trim()) } } : null}
      hint={addOption && field.kind !== 'person' && !field.fixedOptions ? '＋ 新增別的選項…' : undefined}
      onPick={(c) => (c ? choose(c.id) : onChange(''))} />
  )
}

function LinkInput({ id, table, field, value, label, autoFocus, multi, fresh, self, onFinish, onChange }: {
  fresh?: Fresh; self?: string; onFinish?: () => void
  id?: string; table: string; /** 只能挑一筆時才有。 */ field?: string; value: string; label: string | null; autoFocus?: boolean
  /** 可以挑好幾筆；編號與名稱都用換行隔開，順序相同。 */
  multi?: boolean
  onChange: (value: CellValue, label?: string | null) => void
}) {
  const api = useApi()
  const [search, setSearch] = useState('')
  const [found, setFound] = useState<{ search: string; choices: Choice[] } | null>(null)
  const ahead = fresh && found && !found.search ? fresh.first : []
  const choices = found ? [...ahead, ...found.choices.filter((c) => !ahead.some((a) => a.id === c.id))].filter((c) => c.id !== fresh?.not && c.id !== self) : null
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  // 打開時已經挑好的排在最前面；挑選途中不重新排列，免得按錯。
  const [opened] = useState<Choice[]>(() => (multi ? splitMulti(value).map((v, i) => ({ id: v, label: splitMulti(label)[i] || null })) : []))

  useEffect(() => {
    if (!open && !search) return
    const abort = new AbortController()
    const timer = setTimeout(() => {
      api.choices(table, search, abort.signal).then(
        (c) => { setFound({ search, choices: c }); setError('') },
        (e: Error) => { if (!abort.signal.aborted) setError(e.message) })
    }, search ? 150 : 0)
    return () => { clearTimeout(timer); abort.abort() }
  }, [api, open, search, table])

  const { db, tables, onAdded, onWantMore } = useContext(LinkedTables)
  const target = tables.find((t) => t.name === table)
  const typed = search.trim()
  // 等這次打的字找完才問，免得把已經有的再加一次；只看得到部分資料的人不知道是不是已經有了。
  const missing = typed !== '' && found?.search === search && !found.choices.some((c) => says(c, typed))
  const addable = missing && !holdsNew(target) && !!target?.can.insert && !target.limit && !!target.labelField && !target.fields.find((f) => f.name === target.labelField)!.readonly
  const needs = target?.fields.filter((f) => f.required && f.name !== target.labelField) ?? []
  const closed = needs.filter((f) => f.readonly)
  // 還要填別的時，打的字先記著，等填好才加。
  const [making, setMaking] = useState<string | null>(null)
  const added = (row: Row, name: string, use: (c: Choice) => void) => {
    recordFor(db, table, { remove: [row.id!] })
    use({ id: row.id!, label: name })
    // 正在填一整筆時，就在這一格下面補它的其他內容；格子裡放不下，改用提示。
    const here = !!id && !!document.getElementById(id)?.closest('.record-field')
    if (here) setMade({ row, name })
    onAdded?.(table, name, row.id!, here ? 'here' : target!.fields.every((f) => f.readonly || f.kind === 'checkbox' || row.values[f.name] != null))
  }
  const [made, setMade] = useState<{ row: Row; name: string } | null>(null)
  const more = made && target && splitMulti(value).includes(made.row.id!) && <MoreOf key={made.row.id} table={target} row={made.row} name={made.name} />
  const twinOf = async (name: string) => (await api.choices(table, name)).find((c) => says(c, name))
  const createWith = (use: (c: Choice) => void) => (addable && !closed.length ? { label: `${fresh ? `＋ 新增${fresh.name}「${typed}」` : `＋ 把「${typed}」加到「${table}」`}${needs.length ? `，再填${needs.slice(0, 3).map((f) => `「${f.name}」`).join('、')}${needs.length > 3 ? `等 ${needs.length} 格` : ''}` : ''}`, run: async () => {
    // 打開清單之後，同事可能剛好也加了；已經有的就用那一筆。
    const twin = await twinOf(typed)
    if (twin) return use(twin)
    if (needs.length) return setMaking(typed)
    added(await api.insert(table, { [target!.labelField!]: typed }), typed, use)
  } } : null)
  const form = (use: (c: Choice) => void) => making !== null && <NewLinked table={target!} name={making} needs={needs} twinOf={twinOf} onUse={(c) => { setMaking(null); use(c) }} onClose={() => setMaking(null)} onAdded={(row, name) => { setMaking(null); added(row, name, use) }} />
  const none = error || (missing && holdsNew(target) ? `「${table}」裡沒有。新增要先經過${whoText(target!.gate!)}同意，請先到那張表送出` : addable && closed.length ? `「${table}」裡沒有。新增時還要填${closed.map((f) => `「${f.name}」`).join('、')}，你不能改這一格，請負責的人先加` : `「${table}」裡沒有符合的`)

  if (multi) {
    const names = splitMulti(label)
    const picked: Choice[] = splitMulti(value).map((v, i) => ({ id: v, label: names[i] || null }))
    const save = (next: Choice[]) => {
      const ids = sortIds(next.map((c) => c.id))
      onChange(ids.join('\n') || null, ids.map((v) => next.find((c) => c.id === v)!.label ?? '').join('\n'))
    }
    const isPicked = (c: Choice) => picked.some((p) => p.id === c.id)
    const pickNew = (c: Choice) => save([...picked, c])
    return (
      <><Picker must={table} id={id} autoFocus={autoFocus} placeholder="可以挑好幾筆" onFinish={onFinish} text={picked.map((c) => c.label || `#${c.id}`).join('、')} picked={picked.map((c) => c.id)} search={search} onSearch={setSearch}
        stale={found?.search !== search} onOpen={setOpen} choices={choices && (search ? choices : [...opened, ...choices.filter((c) => !opened.some((o) => o.id === c.id))])} empty={none} clear={value ? '清除' : null} create={createWith(pickNew)}
        onPick={(c) => save(!c ? [] : isPicked(c) ? picked.filter((p) => p.id !== c.id) : [...picked, c])} />{form(pickNew)}{more}</>
    )
  }
  return (
    <><Picker id={id} autoFocus={autoFocus} placeholder={fresh ? `選一個，或打字新增${fresh.name}` : `搜尋「${table}」`} createFirst={!!fresh && !choices?.some((c) => c.label?.startsWith(typed))} text={value ? label || `#${value}` : ''} search={search} onSearch={setSearch}
      stale={found?.search !== search} onOpen={setOpen} choices={choices} empty={none} clear={value ? '清除' : null} create={createWith((c) => onChange(c.id, c.label))} note={value && onWantMore ? { text: '還有別的？改成可以挑好幾個', run: () => onWantMore(field!) } : undefined}
      onPick={(c) => onChange(c?.id ?? null, c?.label ?? null)} must={table} />{form((c) => onChange(c.id, c.label))}{more}</>
  )
}

/** 可以打字搜尋的下拉選單。 */
function Picker({ stale = false, id, autoFocus, placeholder, text, picked, search, choices, empty, clear, create, note, hint, createFirst, addTyped, must, onFinish, onDone, onSearch, onOpen, onPick }: {
  onDone?: () => void
  onFinish?: () => void
  /** 先反白「新增」，免得順手按 Enter 挑到只是名字有點像的。 */
  createFirst?: boolean
  /** 打完沒有按「新增」就離開，也照打的新增。 */
  addTyped?: boolean
  /** 打了字沒挑就離開：剛好有一筆就選它，不然把字留著，說還沒挑；值是要從哪張表挑。 */
  must?: string
  /** 清單還是上一次打的字找到的。 */
  stale?: boolean
  id?: string; autoFocus?: boolean; placeholder: string; text: string; search: string; hint?: string
  /** 複選時已經挑了哪些；挑選後選單保持打開。 */
  picked?: string[]
  choices: Choice[] | null; empty: string | null; clear: string | null; create: { label: string; run: () => Promise<void> } | null; note?: { text: string; run: () => void }
  onSearch: (search: string) => void; onOpen?: (open: boolean) => void; onPick: (choice: Choice | null) => void
}) {
  const [open, setOpenState] = useState(false)
  const [active, setActive] = useState(-1)
  const [error, setError] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  // 篩選框會捲動，清單放在裡面會被切掉，所以固定在輸入框下面；下面放不下就往上開。
  const [fixedAt, setFixedAt] = useState<React.CSSProperties>()
  useLayoutEffect(() => {
    if (!open || !box.current!.closest('.popover, .dialog, .bar-card, .edit-rows')) return setFixedAt(undefined)
    const place = () => {
      const { left, top, bottom, width } = box.current!.getBoundingClientRect()
      const below = innerHeight - bottom - 8, down = below > 300 || below > top
      setFixedAt({ position: 'fixed', left, right: 'auto', minWidth: width, maxHeight: Math.min(320, down ? below : top - 8), ...(down ? { top: bottom } : { top: 'auto', bottom: innerHeight - top }) })
    }
    place()
    addEventListener('scroll', place, true); addEventListener('resize', place)
    // 視窗置中，裡面的內容晚一點才出現時會長高，輸入框跟著往上移。
    const grown = new ResizeObserver(place), around = box.current!.closest('.dialog')
    if (around) for (const e of [around, ...around.querySelectorAll('.dialog-body')]) grown.observe(e)
    return () => { grown.disconnect(); removeEventListener('scroll', place, true); removeEventListener('resize', place) }
    // 挑了以後，上面的內容可能變多或變少。
  }, [open, text])
  // 靠近畫面底部時，清單會被切掉。
  useEffect(() => { if (open && !box.current!.closest('.popover, .dialog, .bar-card, .edit-rows')) { list.current?.scrollIntoView({ block: 'nearest' }); /* 選單比剩下的地方高時，寧可選單往下捲，也不要把輸入格推到固定的標題下面。 */ box.current!.scrollIntoView({ block: 'nearest', inline: 'nearest' }) } }, [open, choices === null])
  /** 按了「新增別的選項」，等著打名稱。 */
  const [naming, setNaming] = useState(false)
  const setOpen = (o: boolean) => { setOpenState(o); if (!o) setNaming(false); onOpen?.(o) }
  const items = choices ?? []
  const at = active < 0 ? (create && createFirst ? items.length : 0) : Math.min(active, items.length - 1 + (create ? 1 : 0))
  const pick = (choice: Choice | null) => { setOpen(picked !== undefined); onSearch(''); onPick(choice) }
  const add = () => { create!.run().then(() => { setOpen(picked !== undefined); onSearch('') }, (e: Error) => setError(e.message)) }

  const take = () => { if (items[at]) pick(items[at]); else if (create) add() }
  // 打完馬上按 Enter 或 Tab 時，等找到了再選，才不會選到別的。
  const [waiting, setWaiting] = useState(false)
  useEffect(() => { if (waiting && !stale) { setWaiting(false); take() } }, [waiting, stale])

  // 格子與篩選裡沒有地方留字，只選剛好一樣的那一筆。
  const only = () => { const same = stale || !search.trim() ? [] : items.filter((c) => says(c, search)); return same.length === 1 ? same[0]! : null }
  const [left, setLeft] = useState(false), [tried, setTried] = useState(false)
  useEffect(() => setTried(false), [search])
  useEffect(() => { const same = left && !open && !stale ? only() : null; if (same) { setLeft(false); if (picked?.includes(same.id)) onSearch(''); else pick(same); setOpen(false) } }, [left, open, stale])
  const undone = must !== undefined && search.trim() !== '' && (open || left)
  useEffect(() => { box.current?.querySelector<HTMLInputElement>('input[role=combobox]')?.setCustomValidity(undone ? `「${search.trim()}」還沒挑好：請從清單點一個，或把字刪掉` : '') }, [undone, search])
  const leave = () => {
    const same = must === undefined ? null : only()
    if (same) { if (picked?.includes(same.id)) onSearch(''); else pick(same); return setOpen(false) }
    if (must !== undefined && search.trim() && !box.current!.closest('.editor, .popover, .bar-card')) { setLeft(true); return setOpen(false) }
    setOpen(false); onSearch('')
  }

  return (
    <div className="link-input" ref={box} onBlur={(e) => { if (!box.current!.contains(e.relatedTarget)) { /* 整欄還沒有選項時寫著「直接打字」，打完就離開也算數。 */ if (addTyped && search.trim() && create) add(); else leave() } }}>
      <input id={id} role="combobox" aria-expanded={open} autoFocus={autoFocus} placeholder={open && naming ? '新的名稱' : open && text ? text : placeholder} value={open || left ? search : text} aria-invalid={left || tried || undefined}
        // 瀏覽器自己的泡泡會蓋住清單，改寫在清單最上面。
        onInvalid={(e) => { e.preventDefault(); setTried(true); e.currentTarget.focus(); e.currentTarget.scrollIntoView({ block: 'center' }) }}
        onFocus={() => { setLeft(false); if (!returning()) setOpen(true) }} onClick={() => setOpen(true)}
        onChange={(e) => { setOpen(true); setActive(-1); setWaiting(false); onSearch(e.target.value) }}
        onKeyDown={(e) => {
          if (isComposing(e)) return
          if (!open) { if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true) } return }
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive(Math.min(at + 1, items.length - 1 + (create ? 1 : 0))) }
          if (e.key === 'ArrowUp') { e.preventDefault(); setActive(Math.max(at - 1, 0)) }
          if (e.key === 'Enter' && (items[at] || create || (stale && search.trim()))) { e.preventDefault(); e.stopPropagation(); if (stale && search.trim()) setWaiting(true); else take() }
          // 打了字就按 Tab，也要選起來；表格裡找不到時留在這一格，打的字才不會不見。
          if (e.key === 'Tab' && !e.shiftKey && search.trim()) {
            const cell = !!box.current!.closest('.editor')
            if (stale ? cell : items[at] || create || cell) { e.stopPropagation(); if (stale) setWaiting(true); else take() }
          }
        }} />
      <span className="arrow" aria-hidden>▾</span>
      {open && (
        <ul ref={list} style={fixedAt} className={`choices ${picked ? 'multi' : ''}`} onPointerDown={(e) => e.preventDefault()}>
          {error && <li className="hint error">{error}</li>}
          {tried && <li className="hint error" role="alert">{items.length ? `「${search.trim()}」還沒挑好，請點下面一個` : `「${must}」裡沒有「${search.trim()}」，要空著就把字刪掉`}</li>}
          {items.map((c, i) => <li key={c.id} aria-selected={i === at} onPointerMove={() => { if (i !== at) setActive(i) }} onClick={() => pick(c)}>{picked && <span className="check" data-on={picked.includes(c.id)}>{picked.includes(c.id) ? '✓' : ''}</span>}{c.label || `#${c.id}`}{c.code && c.code !== c.label && <span className="hint code">{c.code}</span>}</li>)}
          {create && <li aria-selected={at === items.length} className="create" onClick={add}>{create.label}</li>}
          {hint && !search && items.length > 0 && (naming ? <li className="hint">在上面打新的名稱，按 Enter</li> : <li className="note create" onClick={() => { setNaming(true); box.current!.querySelector('input')!.focus() }}>{hint}</li>)}
          {/* 放在最後面：打開選單就按，不會不小心清成空白。 */}
          {clear && !picked && !search && <li onClick={() => pick(null)} className="clear">{clear}</li>}
          {picked && <li className="finish">{clear && <button type="button" tabIndex={-1} className="link" onClick={() => pick(null)}>{clear}</button>}<button type="button" tabIndex={-1} className="primary" onClick={() => { (document.activeElement as HTMLElement).blur(); onFinish?.(); onDone?.() }}>{onFinish ? '儲存' : '選好了'}</button></li>}
          {note && !search && <li className="note create" onClick={note.run}>{note.text}</li>}
          {choices && !items.length && empty && !create && <li className="hint">{empty}</li>}
        </ul>
      )}
      {left && !open && !stale && <p className="error" role="alert">{items.length ? `「${search.trim()}」還沒挑好，請點一下這一格再選` : `「${must}」裡沒有「${search.trim()}」，這一格還是空的`}</p>}
    </div>
  )
}
