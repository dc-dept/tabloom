import { canProject } from '../../../shared/table/project.ts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { emptyConfig, ownName, canBeUnique, canGate, canSeal, canConnect, canLookUp, CONVERTIBLE, ruleFields, formulaKind, rollupOps, ROLLUP_PERIODS, isBorrowed, ruleText, type Formula, type Rollup, type Row, type RollupOp, type ConnectPreview, type ConvertPreview, type EditableKind, type Field, type FieldKind, tableLike, tableNamed, type Table, type LinkBack, mostlyIn, type NameMatch } from '../../../shared/types.ts'
import { FillChoice, HowMany } from '../care/Advice.tsx'
import { clock, useApi } from '../api.ts'
import { saveSheet } from '../ui/files.ts'
import { useOrigin } from '../view/origin.ts'
import { parseCsv } from '../../../shared/import/csv.ts'
import { nextColumns, periodOf, placeIn, restOfYear, restText, spreadsOf } from '../../../shared/table/spread.ts'
import { kindFromName, OptionsEditor, type Option } from './FieldEditor.tsx'
import { addAmount, AMOUNT_NAME, amountOf, LEFT_NAME, leftOver, ROOM_NAME, seatsIn } from '../row/amount.ts'
import { FormulaEditor, guessFormula, usable } from './FormulaEditor.tsx'
import { EDITABLE, KINDS } from '../../../shared/table/kinds.ts'
import { totalLabel } from '../ui/format.ts'
import { KIND_GIVES } from '../view/gains.ts'
import { companions, dating, deeperIn, MESSAGE_NAME, owing, textOf, FLOOR, gapOf, happened, rollupName, scoring, usualRollup } from '../ui/names.ts'
import { Affects, TellThem, Told, UsedBy, useImpact } from './Impact.tsx'
import { isUsed } from '../../../shared/table/impact.ts'
import { useHints } from './hints.ts'
import { Dialog, Hint } from '../ui/ui.tsx'
import { LinkedTables, ValueInput } from '../row/ValueInput.tsx'

/** 類型很多，依「怎麼填」分開比較好找。 */
const KIND_GROUPS: [string, FieldKind[]][] = [
  ['自己填', ['text', 'longtext', 'number', 'date', 'datetime', 'checkbox', 'image', 'file', 'other']], ['用挑的，不會打錯', ['select', 'multi', 'person', 'link', 'links']],
]

interface Props {
  /** 起訖寫在同一格的欄位，拆成兩欄。 */
  split?: { field: string; text: string; run: () => void }
  /** 從這一欄長文字整理出新的欄位。 */
  onMake: ((field: Field) => void) | null
  table: Table
  tables: Table[]
  /** null 表示新增欄位。 */
  field: Field | null
  onClose: () => void
  /** 還沒刪，先通知了同事；關掉視窗並說一聲，免得以為要刪。 */
  onTold: (text: string) => void
  /** 打開時就先選好從另一張表挑選；空字串表示還不知道是哪張表。 */
  /** 直接寫通知，告訴同事這一欄要拿掉。 */
  tell?: boolean | undefined
  /** 直接問要不要刪除。 */
  remove?: boolean
  /** 畫面上正在看的，拿來當例子。 */
  seen?: Row[] | undefined
  /** 新增時先填好的名稱。 */
  naming?: string
  /** 打開時就先選好自動計算。 */
  computing?: boolean | undefined
  /** 打開時就先選好從這個連結欄位帶出內容。 */
  bringing?: string | undefined
  connect?: { to: string; many?: boolean; /** 改回自己打字。 */ typed?: boolean }
  /** connected 是改成從另一張表挑選之後的說明。 */
  onDone: (connected?: string, released?: boolean, /** 改成從哪張表挑選。 */ to?: { table: string; field: string }, /** 改回自己打字之後，可以整次復原。 */ back?: LinkBack) => Promise<void>
  /** 設定這個欄位不能重複；不能設定時是 null。 */
  onRules: ((field: Field) => void) | null
  /** 寫這一欄的說明；不能改表格的人沒有。 */
  onNote?: ((field: Field) => void) | null
  /** 改這一欄要先經過同意。 */
  onGate?: ((field: Field) => void) | null
  onSeal?: ((field: Field) => void) | null
  /** 改每個選項的顏色。 */
  onLook?: ((field: Field) => void) | null
  /** 拿掉了幾個選項；可能還有資料在用。 */
  onDropped: (field: Field, dropped: string[]) => void
  /** 把幾種寫法改成同一個名稱：併成一種，資料也跟著改。 */
  onMerged: (field: Field, merged: { from: string; to: string }[]) => void
  /** 接著攤開的月份，一次加到那一年的十二月。 */
  onYear: (detail: string, months: { name: string; at: string; value: string }[]) => void
  /** 還沒改成用挑的，先把這些寫法改好；many 是一格寫了好幾個。 */
  onTidied: (field: Field, tidied: { from: string; to: string }[], many: boolean) => void
}

export function FieldDialog({ split, onMake, table, tables, seen, field, naming, computing, bringing, connect, tell, remove, onClose, onDone, onRules, onNote, onGate, onSeal, onLook, onDropped, onMerged, onTidied, onYear, onTold }: Props) {
  const api = useApi(), origin = useOrigin()
  const [name, setName] = useState(field?.name ?? naming ?? '')
  // null 表示還沒選過，依名稱自動判斷。
  const [chosen, setChosen] = useState<Field['kind'] | 'formula' | 'lookup' | 'rollup' | null>(field?.formula ? 'formula' : field?.rollup ? 'rollup' : connect ? (connect.typed ? 'text' : connect.many ? 'links' : 'link') : field?.kind ?? (computing ? 'formula' : bringing ? 'lookup' : null))
  // 新增欄位時，也可以從已經連結的表格帶出內容。
  const links = field ? [] : table.fields.flatMap((f) => {
    const from = tables.find((t) => t.name === f.linkTable)
    const fields = from ? showableIn(from).filter((x) => !table.fields.some((l) => l.lookup?.link === f.name && l.lookup.field === x.name)) : []
    return f.kind === 'link' && fields.length ? [{ link: f, fields }] : []
  })
  const written = !field && onMake ? table.fields.find((f) => f.kind === 'longtext' && canProject(f)) : undefined
  const named = links.find((l) => l.fields.some((f) => f.name === name.trim()))
  const [via, setVia] = useState<string | null>(bringing ?? null)
  const source = links.find((l) => l.link.name === via) ?? named
  // 也可以統計別張表有哪些資料連過來。
  const incoming = tables.flatMap((t) => t.fields.flatMap((f) => (f.linkTable === table.name && !f.lookup ? [{ table: t.name, link: f.name }] : [])))
  // 還沒連起來、但寫著這張表的名稱的，例如「進出紀錄」的「品項」：先改成從這裡挑，才能加總。
  const joinable = field || !table.primaryKey || !table.labelField ? [] : tables.flatMap((t) => (t === table || !t.can.alter ? [] : t.fields
    .filter((f) => canConnect(f) && (f.name === table.name || (f.name === table.labelField && !(f.name === t.labelField && /^(名稱|姓名|標題|name)$/i.test(f.name)))))
    .map((f) => ({ table: t.name, link: f.name }))))
  const sources = [...incoming, ...joinable]
  // 名稱寫了「今年時數」，就是要加總時數、只算今年的。
  const usual = (s: { table: string; link: string }) => {
    const from = tables.find((t) => t.name === s.table)!, found = usualRollup(table, from, s.link, /金額|費|總額|合計|多少錢|時數|工時|小時/.test(name))
    const value = ROLLUP_PERIODS.find((p) => name.includes(p)), day = value && happened(from.fields.filter((f) => !isBorrowed(f)))
    // 「急救人員證照到期日」：名稱裡寫了某一種，就只算那一種；寫了日期的看最晚的那一天。
    const one = from.fields.flatMap((f) => (f.kind === 'select' && !isBorrowed(f) ? f.options!.filter((o) => o.length > 1 && name.includes(o)).map((o) => ({ field: f.name, value: o })) : [])).sort((a, b) => b.value.length - a.value.length)[0]
    const date = one && !found.rollup.total && /日|期|到哪|多久/.test(name) ? from.fields.find((f) => f.kind === 'date' && !isBorrowed(f)) : undefined
    return { ...found, rollup: { ...found.rollup, ...(day && { during: { field: day.name, value: value!, timeZone: clock().timeZone } }), ...(one && { only: one }), ...(date && { total: { op: 'max' as const, field: date.name } }) } }
  }
  // 問的是金額，連過來的那張表自己沒有，但再下一層有：經過它加上來。
  const usualOf = (s: { table: string; link: string }) => {
    const found = usual(s), from = tables.find((t) => t.name === s.table)!, deeper = found.rollup.total || !/金額|費|總額|合計|多少錢/.test(name) ? undefined : deeperIn(from, tables).find((d) => /金額|費|總額|小計/.test(d.of))
    return deeper ? { ...found, rollup: { ...found.rollup, total: { op: 'sum' as const, field: deeper.name } } } : found
  }
  const [pickedRollup, setRollup] = useState<Rollup | null>(field?.rollup ?? null)
  const rollup = pickedRollup ?? (sources[0] ? usualOf(sources[0]).rollup : null)
  /** 中間那張表還沒有的合計，存的時候先替它加上。 */
  const midway = rollup?.total ? deeperIn(tables.find((t) => t.name === rollup.table)!, tables).find((d) => d.name === rollup.total!.field) : undefined
  /** 問的是還剩幾個名額：先數已經有幾筆，再用名額去減，兩欄一起加。 */
  const [counting, setCounting] = useState(false)
  const seats = !field && !counting && rollup && !rollup.total && !rollup.during && !rollup.only && ROOM_NAME.test(name) ? seatsIn(table) : undefined
  const taken = seats && (table.fields.find((f) => f.rollup && f.rollup.table === rollup!.table && f.rollup.link === rollup!.link && !f.rollup.total && !f.rollup.during && !f.rollup.only)?.name ?? rollupName(table, tables.find((t) => t.name === rollup!.table)!, rollup!))
  const joining = !!rollup && joinable.some((j) => j.table === rollup.table && j.link === rollup.link) ? rollup : null
  const operands = usable(table, field?.name)
  // 名稱正好是某張表裡的東西時，先當成從那裡挑，並問他要不要。
  const own = !field && ownName(name, table.name), listed = field || own ? undefined : tableNamed(name, tables)
  const counts = !field && sources.length > 0 && /^(剩|現有|目前)|庫存|[幾多]少?(次|筆|個|件|張|份|台|位)|次數$|筆數$|時數$|工時$/.test(name) || !field && sources.length > 0 && ROOM_NAME.test(name) && !!seatsIn(table) && !leftOver(table)
  // 名稱只是像的時候也問；別張表同樣的欄位對得上，才先選好。
  const hint = useHints(field ? [] : [name], tables)(name)
  const hinted = tables.find((t) => t.name === hint?.to)
  const asked = own ? undefined : listed ?? hinted ?? (field || kindFromName(name.trim()) !== 'text' ? undefined : tableLike(name, tables))
  // 「4月」接在 1月、2月、3月後面；看不出來的（例如多一間門市）讓他自己勾。
  const spreads = field ? [] : spreadsOf(table)
  const placed = field ? null : placeIn(table, name)
  const others = placed ? [] : spreads.filter((s) => s.values.length === 1 && s.columns.every((c) => !periodOf(c.name)))
  const [apart, setApart] = useState<boolean | null>(null)
  const beside = placed ?? (others[0] && name.trim() && !periodOf(name) ? { detail: others[0].table, value: others[0].values[0]!, at: name.trim(), like: others[0].columns.map((c) => c.name) } : null)
  const together = beside && (apart === null ? !!placed : !apart) ? beside : null
  // 單價記在別張表時，帶出來和計算一次做完。
  const priced = field ? null : amountOf(table, tables)
  const spare = field ? null : leftOver(table)
  const [mine, setMine] = useState(false)
  const scored = field ? undefined : scoring(name.trim(), table.fields)
  const short = !field && !scored ? owing(name, table.fields) : undefined
  const soFar = !field && !scored && !short ? dating(name, table.fields) : undefined
  const lasting = !!soFar || !field && /[幾多][少]?天|天數/.test(name) && table.fields.filter((f) => f.kind === 'date' && !f.formula && !isBorrowed(f)).length > 1
  const [made, setFormula] = useState<Formula | null>(field?.formula ?? null)
  const wording = !field && MESSAGE_NAME.test(name.trim()) ? textOf(table, name) : undefined
  const guessed = wording ? 'formula' : named ? 'lookup' : scored || short || lasting ? 'formula' : /人數/.test(name) && companions(table.fields) && !field ? 'formula' : /差|短少|盤[盈虧]/.test(name) && gapOf(table.fields) && !field ? 'formula' : spare && LEFT_NAME.test(name.trim()) ? 'formula' : counts ? 'rollup' : AMOUNT_NAME.test(name.trim()) && (priced || operands.filter((f) => f.kind === 'number').length > 1) ? 'formula' : listed || hinted ? 'link' : kindFromName(name.trim())
  const kind = chosen ?? guessed
  const whole = kind !== 'formula' || mine || wording || short || made?.text ? null : spare && !AMOUNT_NAME.test(name.trim()) ? spare : priced?.from ? priced : null
  const formula = made ?? wording ?? scored ?? short ?? soFar ?? (operands.length ? guessFormula(operands) : null)
  const [options, setOptions] = useState<Option[]>(() => field?.options?.map((o) => ({ name: o, was: o })) ?? [{ name: '' }])
  // 打字的欄位改成連結時，用名稱對應到已經有的表。
  const connectable = field !== null && canConnect(field)
  const linkable = tables.filter((t) => t.primaryKey && (!connectable || (t.labelField && t !== table)))
  const [pickedTable, setLinkTable] = useState(field?.linkTable ?? (connect?.to || undefined) ?? (connectable || linkable.length > 1 ? undefined : linkable[0]?.name) ?? '')
  /** 這一欄打的名稱，在每張表各找得到幾個。 */
  const [matches, setMatches] = useState<NameMatch[] | null>(null)
  const linkTable = (chosen === null ? (listed ?? hinted)?.name : undefined) ?? pickedTable
  const [untouched] = useState<string[]>(() => table.fields.flatMap((f) => (field && f.lookup?.link === field.name ? [f.lookup.field] : [])))
  /** 自己也有的欄位（例如部門），多半就是想從對方帶出來的。 */
  const alike = (to: string) => { const from = connectable ? tables.find((t) => t.name === to) : undefined; return from ? showableIn(from).filter((f) => table.fields.some((x) => x !== field && x.name === f.name && !x.primaryKey && !isBorrowed(x))).map((f) => f.name) : [] }
  const [shown, setShown] = useState(() => { const both = alike(linkTable); return both.length ? both : untouched })
  const target = kind === 'link' ? tables.find((t) => t.name === linkTable) : undefined
  // 連結本身已經顯示對方的名稱。
  const showable = target ? showableIn(target) : []
  // 名稱剛好是對方的欄位時，直接替他勾好。
  const picked = source && shown === untouched && named === source ? [name.trim()] : shown
  // 這張表自己也有同樣名稱的欄位，例如以前手打的部門；帶出來以後就有兩欄。
  const twins = connectable && kind === 'link' ? table.fields.filter((f) => f !== field && !f.primaryKey && !f.readonly && !isBorrowed(f) && shown.includes(f.name)) : []
  const [chose, setReplace] = useState<boolean | null>(null)
  const [preview, setPreview] = useState<ConvertPreview | null>(null)
  const [deleting, setDeleting] = useState(!!remove)
  /** 看不懂的原文另外留一欄，按錯了還找得回來。 */
  const [keeping, setKeeping] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const toMany = field?.kind === 'link' && !field.readonly && !field.primaryKey
  // 從另一張表挑的，隨時可以改回自己打字。
  const fromList = toMany || (field?.kind === 'links' && !field.readonly && !field.lookup)
  const canConvert = !field || fromList || (!field.primaryKey && !field.readonly && !field.fixedOptions && CONVERTIBLE.includes(field.kind))
  const kinds = !field ? EDITABLE : fromList ? EDITABLE.filter((k) => k === 'text' || k === 'link' || k === 'links') : canConvert ? EDITABLE.filter((k) => CONVERTIBLE.includes(k) || ((k === 'link' || k === 'links') && connectable && linkable.length > 0)) : [field.kind]
  const converting = field !== null && kind !== 'formula' && kind !== 'rollup' && kind !== field.kind
  const many = kind === 'links'
  // 改回只挑一個：每一筆都只剩一個時才能改。
  const toOne = field?.kind === 'links' && kind === 'link'
  const connecting = connectable && (kind === 'link' || many)
  /** 不是人選的，是看名稱猜的那一張。 */
  const [likely, setLikely] = useState('')
  // 還不知道是哪張表時，先選好內容最吻合的；都不太像，再看名稱。
  useEffect(() => {
    if (!connecting || matches) return
    let current = true
    const pick = (found: NameMatch[]) => {
      if (!current) return
      setMatches(found)
      if (linkTable) return
      const to = found.find(mostlyIn)?.to ?? linkable.find((t) => field.name.includes(t.name) || t.name.includes(field.name))?.name ?? ''
      const both = alike(to)
      setLinkTable((was) => was || to)
      if (found.length || to) setLikely(to)
      if (both.length) setShown(both)
    }
    api.matches(table.name, field.name).then(pick, () => pick([]))
    return () => { current = false }
  }, [connecting, matches])
  const [match, setMatch] = useState<{ to: string; many: boolean; found: ConnectPreview } | null>(null)
  // null 表示還沒選過：能加就加，才不會有內容消失。
  const [adding, setAdding] = useState<boolean | null>(null)
  useEffect(() => {
    if (!connecting || !linkTable) return
    const abort = new AbortController()
    api.previewConnect(table.name, field.name, linkTable, many, abort.signal).then((found) => setMatch({ to: linkTable, many, found }), (e: Error) => { if (!abort.signal.aborted) setError(e.message) })
    return () => abort.abort()
  }, [api, table.name, field?.name, connecting, many, linkTable])
  // 只是名稱像、內容一筆都對不到，就不要替他決定，不然會把不相干的東西加過去。
  useEffect(() => {
    const f = match?.found
    if (!f || !likely || match.to !== likely || linkTable !== likely || f.empty || f.found || f.ambiguous.rows || !f.missing.rows) return
    setLikely(''); setLinkTable(''); setShown([])
  }, [match, likely, linkTable])
  /** 找不到的名稱其實是對方的哪一筆。 */
  const [same, setSame] = useState<Same>({})
  const matched = match?.to === linkTable && match.many === many ? match.found : null
  const left = matched?.missing.samples.filter((s) => !same[s.value]) ?? []
  const joined = matched?.missing.samples.filter((s) => same[s.value]) ?? []
  const joinedRows = joined.reduce((n, s) => n + s.rows, 0)
  const found = matched && { ...matched, found: matched.found + joinedRows, missing: { rows: matched.missing.rows - joinedRows, values: matched.missing.values - joined.length, samples: left } }
  const add = !!found?.canAdd && found.missing.rows > 0 && adding !== false
  const lost = found ? found.ambiguous.rows + (add ? 0 : found.missing.rows) : 0
  const differ = matched?.twins.filter((t) => t.differ && twins.some((f) => f.name === t.field)) ?? []
  // 名稱一樣、內容幾乎都不同（價目表的「單位」是支、包，這裡的「單位」是部門），多半是兩回事，先不要勾。
  const foreign = matched ? differ.filter((t) => t.differ >= 5 && t.differ >= matched.found * 0.9).map((t) => t.field) : [], parted = useRef('')
  useEffect(() => {
    if (!foreign.length || parted.current === linkTable) return
    parted.current = linkTable
    setShown((now) => now.filter((n) => !foreign.includes(n)))
  }, [foreign.join('\n'), linkTable])
  const changed = differ.reduce((n, t) => n + t.differ, 0), shownDiffer = differ.reduce((n, t) => n + t.samples.length, 0)
  // 不一樣的另外留著，都一樣的才直接換掉，所以不會少東西。
  const replace = chose ?? !!matched?.twins.length
  const keptAs = (n: string) => { let as = `${[...n].slice(0, 12).join('')}（原本填的）`; while (table.fields.some((f) => f.name === as)) as += '2'; return as }
  // 文字轉單選時選項由現有資料產生，不需要先輸入。
  const releasing = converting && fromList && kind === 'text'
  const showOptions = (kind === 'select' || kind === 'multi') && !field?.fixedOptions && !converting

  const [compared, setCompared] = useState<{ of: string; found: ConnectPreview } | null>(null)
  // 名稱加到別張表之後，有些同事會看到原本看不到的內容，要先確認。
  const [told, setTold] = useState('')
  const pairing = joining && kind === 'rollup' ? JSON.stringify([joining.table, joining.link]) : ''
  useEffect(() => {
    if (!pairing) return
    const abort = new AbortController(), [from, link] = JSON.parse(pairing) as [string, string]
    api.previewConnect(from, link, table.name, false, abort.signal).then((found) => setCompared({ of: pairing, found }), (e: Error) => { if (!abort.signal.aborted) setError(e.message) })
    return () => abort.abort()
  }, [api, table.name, pairing])
  const join = compared?.of === pairing ? compared.found : null
  const seers = connecting ? (add ? found!.seenBy : []) : kind === 'rollup' && join?.missing.rows ? join.seenBy : []
  const asking = seers.join('\n')
  const untold = !!asking && told !== asking
  const blocked = !!join && (join.ambiguous.rows > 0 || (join.missing.rows > 0 && !join.canAdd))

  // 改成已經有的名稱，就是要把兩種寫法併成一種。
  const merged = showOptions && kind === 'select' && field ? options.flatMap((o, i) => {
    const to = o.name.trim(), same = options.filter((x) => x.name.trim() === to)
    const kept = same.find((x) => x.was === to) ?? same[0]
    return to && o.was && o !== kept && options.indexOf(o) === i ? [{ from: o.was, to }] : []
  }) : []

  /** 只是換個名字的選項；用到的資料會跟著改。 */
  const reworded = showOptions && field && !converting ? options.filter((o) => o.was && o.name.trim() && o.name.trim() !== o.was && !merged.some((m) => m.from === o.was)) : []

  // 從提問或「還有別的？」打開時只問那一件事，名稱與類型不必看到。
  const guided = !!connect && (kind === 'link' || kind === 'links' || releasing)

  const renaming = !!field && !guided && !converting && !!name.trim() && name.trim() !== field.name
  // 改之前先看誰在用；查不到時照樣可以改，但要說出來。
  const { impact, error: unknown, reload: lookAgain } = useImpact(table.name, field?.name, table.can.alter && (deleting || renaming || converting))
  const [telling, setTelling] = useState(!!tell)

  const run = (action: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    action().then((made) => onDone(connecting ? `以後這一欄從「${linkTable}」挑選${add ? `。新加了 ${found!.missing.values.toLocaleString()} 筆到「${linkTable}」，其他內容還沒填` : ''}` : releasing ? `「${name.trim()}」改回自己打字了，現在的內容都留著` : toOne ? `「${name.trim()}」改成只挑一個了，原本挑好的都還在` : guided ? `「${name.trim()}」現在可以挑好幾個，原本挑好的都還在` : undefined, releasing, connecting ? { table: linkTable, field: name.trim() } : undefined, releasing ? made as LinkBack | undefined : undefined)).then(() => {
      onClose()
      const dropped = showOptions && kind === 'select' ? field?.options?.filter((o) => !options.some((x) => x.was === o || x.name.trim() === o)) ?? [] : []
      const left = dropped.filter((o) => !merged.some((m) => m.from === o))
      if (merged.length) onMerged({ ...field!, name: name.trim() }, merged)
      if (left.length) onDropped({ ...field!, name: name.trim() }, left)
    }, (e: Error) => { setError(e.message); setBusy(false) })
  }

  const chooseKind = (picked: string) => {
    const value = picked === 'text of' ? 'formula' : picked
    if (picked === 'text of') { setFormula(made?.text ? made : textOf(table, name)!); if (!name.trim()) setName('通知內容') }
    else if (picked === 'formula' && formula?.text) setFormula(operands.length ? guessFormula(operands) : null)
    const next = value.startsWith('lookup:') ? 'lookup' : value as EditableKind | 'formula'
    if (value.startsWith('rollup:')) {
      const from = usualOf(sources[Number(value.slice(7))]!)
      setChosen('rollup')
      setRollup(from.rollup)
      if (!name.trim()) setName(from.name)
      return
    }
    setChosen(next)
    if (chosen === null && asked && (next === 'link' || next === 'links')) setLinkTable(asked.name)
    if (next === 'lookup') { setVia(value.slice(7)); setShown([]); return }
    setPreview(null)
    setError('')
    if (field && next !== 'formula' && next !== 'links' && next !== 'link' && !fromList && next !== field.kind || (field?.kind === 'links' && next === 'link')) api.previewConversion(table.name, field!.name, next as EditableKind).then(setPreview, (e: Error) => setError(e.message))
  }

  /** 轉換後會少掉內容的有幾筆。 */
  const lossy = (preview?.failing ?? 0) + (preview?.trimmed ?? 0)

  const submit = () => run(async () => {
    if (together) return api.addCell(table.name, { detail: together.detail, name: name.trim(), at: together.at, value: together.value })
    if (connecting) {
      // 最可能被擋下的先做，失敗時什麼都還沒改。
      await api.connect(table.name, field.name, { to: linkTable, add, many, acceptLoss: lost, same: joined.map((s) => ({ value: s.value, id: same[s.value]!.id })), seenBy: seers })
      const saved = await api.changeField(table.name, field.name, { name })
      if (replace) for (const f of twins) {
        if (differ.some((t) => t.field === f.name)) await api.changeField(table.name, f.name, { name: keptAs(f.name) })
        else await api.deleteField(table.name, f.name)
      }
      if (shown.length && !many) await api.setLookups(table.name, saved.name, shown)
      return
    }
    if (releasing) {
      const { back } = await api.disconnect(table.name, field.name)
      const now = name.trim() !== field.name ? (await api.changeField(table.name, field.name, { name })).name : field.name
      return back && { ...back, field: now }
    }
    if (kind === 'lookup') {
      const now = table.fields.flatMap((f) => (f.lookup?.link === source!.link.name ? [f.lookup.field] : []))
      return api.setLookups(table.name, source!.link.name, [...now, ...picked])
    }
    if (kind === 'rollup' && joining) await api.connect(joining.table, joining.link, { to: table.name, add: join!.missing.rows > 0, many: false, acceptLoss: 0, same: [], seenBy: seers })
    if (kind === 'rollup' && seats) {
      if (!table.fields.some((f) => f.name === taken)) await api.saveRollup(table.name, taken!, rollup!)
      return api.saveFormula(table.name, name, { first: seats.name, steps: [{ op: '-', field: taken! }] })
    }
    if (kind === 'rollup' && midway) await api.saveRollup(rollup!.table, midway.name, midway.rollup)
    if (kind === 'rollup') return api.saveRollup(table.name, name, rollup!, field?.name)
    if (whole) return addAmount(api, table, whole, name)
    if (kind === 'formula') return api.saveFormula(table.name, name, formula!, field?.name)
    if (!field) {
      await api.addField(table.name, {
        name, kind: kind as EditableKind,
        ...((kind === 'select' || kind === 'multi') && { options: options.map((o) => o.name) }),
        ...((kind === 'link' || kind === 'links') && { linkTable }),
      })
      return kind === 'link' && shown.length ? api.setLookups(table.name, name.trim(), shown) : undefined
    }
    const saved = await api.changeField(table.name, field.name, {
      name,
      ...(converting && { kind: kind as EditableKind, acceptLoss: preview?.failing, keepOriginal: keeping, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
      ...(showOptions && { options: options.filter((o) => !merged.some((m) => m.from === o.was)) }),
    })
    return kind === 'link' ? api.setLookups(table.name, saved.name, shown) : undefined
  })

  if (telling && impact) {
    const action = deleting ? 'delete' : renaming ? 'rename' : 'kind'
    return (
      <Dialog title={`先告訴用到「${field!.name}」的同事`} onClose={onClose}>
        <TellThem table={table.name} field={field!.name} impact={impact} action={action} {...(renaming && { to: name.trim() })} onBack={() => (tell ? onClose() : setTelling(false))} onDone={() => { if (deleting) return onTold(`已通知用到「${field!.name}」的同事，這一欄還在`); setTelling(false); lookAgain() }} />
      </Dialog>
    )
  }

  if (deleting) {
    const waiting = !impact && !unknown
    return (
      <Dialog title={`刪除欄位「${field!.name}」？`} onClose={onClose}>
        <p>{field!.cell ? `只是不再顯示這一欄，填好的內容仍然在「${field!.cell.table}」。` : field!.formula || field!.rollup ? '這個欄位是算出來的，刪除後可以再建立一個。' : field!.lookup ? '只是不再顯示這一欄，對方的內容還在。' : '這個欄位裡的所有資料會一起刪除，無法復原。'}{table.rules.filter((r) => ruleFields(r).includes(field!.name)).map((r) => `這條規則也會跟著移除：${ruleText(r)}。`)}</p>
        {waiting && <p className="hint" role="status">正在找誰在用這一欄…</p>}
        {unknown && <p className="notice warn" role="status">查不到誰在用這一欄：{unknown}</p>}
        {impact?.blocked && <p className="notice warn" role="status"><strong>現在還不能刪除。</strong>{impact.blocked}</p>}
        {impact && <Told table={table.name} field={field!.name} impact={impact} onWithdrawn={lookAgain} />}
        {impact && (isUsed(impact) ? <p>這些地方正在用{impact.shown > 0 && `，另外有 ${impact.shown} 個畫面會少這一欄`}：</p> : <p className="hint">沒有別的地方用它來篩選、計算或畫圖。{impact.shown > 0 && `有 ${impact.shown} 個畫面會少這一欄。`}</p>)}
        {impact && <UsedBy impact={impact} table={table.name} way="delete" />}
        {!isBorrowed(field!) && !field!.formula && <p><button type="button" className="link" onClick={() => {
          const kept = [...new Set([table.primaryKey, table.labelField, field!.name].filter((n) => n !== null))].map((n) => table.fields.find((f) => f.name === n)!)
          api.exportCsv(table.name, emptyConfig(), '', kept.map((f) => f.name)).then(async (csv) => { saveSheet(`${table.name} - ${field!.name}（刪除前）`, kept.map((f) => f.kind), parseCsv(await csv.text()), await origin(table, { what: `「${field!.name}」刪除前的內容` })) }, (e: Error) => setError(e.message))
        }}>先下載這一欄的內容留著</button></p>}
        {impact && impact.people === 0 && <p><strong>最近沒有同事用到，不必先通知。</strong></p>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button onClick={() => (remove ? onClose() : setDeleting(false))}>取消</button>
          {impact && impact.people > 0 && <button className={isUsed(impact) && !impact.plan ? 'primary' : undefined} onClick={() => setTelling(true)}>{impact.plan ? '再通知一次' : '先通知他們'}</button>}
          <button className="danger" disabled={busy || waiting || !!impact?.blocked} onClick={() => run(() => api.deleteField(table.name, field!.name))}>刪除欄位</button>
        </div>
      </Dialog>
    )
  }

  return (
    <Dialog use={field ? undefined : 'field'} title={guided ? `「${field!.name}」${connecting ? '改成用挑的' : releasing ? '改回自己打字' : '改成可以挑好幾個'}` : field ? '編輯欄位' : '新增欄位'} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); submit() }}>
        {!guided && (kind !== 'lookup' || !via) && <label className="field-name">名稱<input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>}
        {!field && !name && spreads.flatMap((s) => nextColumns(table, s.table).map((n) => ({ n, detail: s.table, rest: restOfYear(table, n) }))).map(({ n, detail, rest }) => (
          <p className="next-cells" key={n.name}>
            <button type="button" className="link" onClick={() => setName(n.name)}>接著加「{n.name}」</button>
            {rest.length > 0 && <button type="button" className="link" onClick={() => onYear(detail, rest)}>{restText(rest)}</button>}
          </p>))}
        {beside && <label className="toggle"><input type="checkbox" checked={!!together} onChange={(e) => setApart(!e.target.checked)} />
          <span>和「{beside.like.length > 2 ? `${beside.like[0]}、${beside.like[1]}…` : beside.like.join('、')}」放在一起<span className="hint">（一樣的填法，也會一起合計、篩選）</span></span></label>}
        {!guided && !together && !field?.cell && <label>類型
          <select value={kind === 'rollup' ? `rollup:${sources.findIndex((i) => i.table === rollup!.table && i.link === rollup!.link)}` : kind === 'lookup' ? `lookup:${source!.link.name}` : kind === 'formula' && formula?.text ? 'text of' : kind} disabled={!canConvert} onChange={(e) => chooseKind(e.target.value)}>
            {!field?.rollup && KIND_GROUPS.map(([label, list]) => [label, kinds.filter((k) => list.includes(k))] as const).filter(([, list]) => list.length).map(([label, list]) => (
              <optgroup key={label} label={label}>{list.map((k) => <option key={k} value={k} disabled={(k === 'link' || k === 'links') && !linkable.length}>{KINDS[k].label}</option>)}</optgroup>
            ))}
            {(!field || field.rollup) && sources.map((from, i) => <option key={i} value={`rollup:${i}`}>{seats && kind === 'rollup' && from.table === rollup!.table && from.link === rollup!.link ? `還剩幾個（${seats.name}減掉「${from.table}」已經有幾筆）` : <>統計「{from.table}」（{sources.some((x) => x !== from && x.table === from.table) ? `用「${from.link}」，` : ''}有幾筆、合計多少、最晚哪一天）</>}</option>)}
            {links.map(({ link, fields }) => <option key={link.name} value={`lookup:${link.name}`}>帶出「{link.name}」的內容（{fields.slice(0, 3).map((f) => f.name).join('、')}{fields.length > 3 ? '…' : ''}）</option>)}
            {(field?.formula || (!field && ((operands.length && formula) || priced))) && <option value="formula">自動計算（加減乘除、天數、總分、等級、分攤、餘額）</option>}
            {(field ? field.formula : textOf(table)) && <option value="text of">自動組成一段文字（例如給每個人的通知）</option>}
          </select>
        </label>}
        {unknown && (renaming || converting) && <p className="hint" role="status">查不到誰在用這一欄：{unknown}</p>}
        {impact && (renaming || converting) && <Told table={table.name} field={field!.name} impact={impact} onWithdrawn={lookAgain} />}
        {impact && (renaming || converting) && <Affects table={table.name} impact={impact} way={renaming ? 'rename' : 'kind'} onTell={() => setTelling(true)} />}
        {!field && !guided && !together && !asked && chosen === null && kind === 'text' && <p className="few-answers"><button type="button" onClick={() => chooseKind('select')}><span className="few-sketch" aria-hidden><i /><i /><i /></span>只有幾種答案，用選的</button></p>}
        {!field && !guided && !together && !asked && chosen === null && kind === 'text' && (operands.length > 0 && !!formula || !!textOf(table) || links.length > 0 || sources.length > 0 || !!written) && (
          <div className="ideas" role="group" aria-label="不用自己填"><span className="hint">不用自己填的：</span>
            {links.slice(0, 3).map(({ link }) => <button type="button" key={link.name} onClick={() => chooseKind(`lookup:${link.name}`)}>帶出「{link.name}」的內容</button>)}
            {sources.slice(0, 2).map((s, i) => <button type="button" key={`${s.table} ${s.link}`} onClick={() => chooseKind(`rollup:${i}`)}>數「{s.table}」有幾筆、合計多少</button>)}
            {operands.length > 0 && formula && <button type="button" onClick={() => chooseKind('formula')}>自動計算</button>}
            {textOf(table) && <button type="button" onClick={() => chooseKind('text of')}>自動組成一段文字</button>}
            {written && <button type="button" onClick={() => onMake!(written)}>從「{written.name}」整理出來</button>}
          </div>
        )}
        {asked && !together && (kind === 'text' || ((kind === 'link' || kind === 'links') && linkTable === asked.name)) && (
          <FillChoice table={table.name} field={name.trim()} to={asked.name} hint={hint} kind={kind} onPick={(next) => { setLinkTable(asked.name); setChosen(next); setShown([]) }} />
        )}
        {!field && !chosen && !together && kind === 'number' && sources[0] && /金額|費|總額|合計|多少錢/.test(name) && usualOf(sources[0]).rollup.total && <Hint className="notice" role="status">不用自己填：「{midway?.rollup.table ?? sources[0].table}」裡有金額，可以自動加總過來。<button type="button" className="link" onClick={() => chooseKind('rollup:0')}>自動加總</button></Hint>}
        {!field && !asked && !together && KIND_GIVES[kind as keyof typeof KIND_GIVES] && <p className="gives">{KIND_GIVES[kind as keyof typeof KIND_GIVES]}</p>}
        {kind === 'rollup' && !together && !seats && <RollupEditor stock={table.fields.some((f) => FLOOR.test(f.name))} from={tables.find((t) => t.name === rollup!.table)!} deeper={deeperIn(tables.find((t) => t.name === rollup!.table)!, tables)} value={rollup!} onChange={(next) => {
          // 名稱是自動取的才跟著改，自己打的不動。
          const from = tables.find((t) => t.name === next.table)!
          if (!name.trim() || name === rollupName(table, from, rollup!)) setName(rollupName(table, from, next))
          setRollup(next)
        }} />}
        {seats && kind === 'rollup' && !together && (
          <div className="notice" role="status"><strong>＝ {seats.name} − {taken}</strong>
            <div className="hint">{table.fields.some((f) => f.name === taken) ? '' : `會一起加上「${taken}」，看得到已經有幾個。`}超過的會變成負的，例如 -2 就是多了 2 個。<button type="button" className="link" onClick={() => setCounting(true)}>只要數有幾筆</button></div>
          </div>
        )}
        {joining && !together && kind === 'rollup' && <p className={`notice ${blocked ? 'warn' : ''}`} role="status">{!join ? '正在比對…' : blocked ? `「${joining.table}」的「${joining.link}」有 ${(join.missing.rows + join.ambiguous.rows).toLocaleString()} 筆對不到這裡的資料。請先打開「${joining.table}」，把「${joining.link}」改成從「${table.name}」挑選。`
          : `「${joining.table}」的「${joining.link}」會改成從這張表挑選，才知道要算到哪一筆。${join.missing.rows ? `這裡還沒有的 ${join.missing.values.toLocaleString()} 種會一起加進來。` : `${join.found.toLocaleString()} 筆都對得到。`}`}</p>}
        {whole && !together && (
          <div className="notice" role="status"><strong>＝ {whole.by} {whole.op === '-' ? '−' : '×'} {whole.price}</strong>
            <div className="hint">{whole.from ? `「${whole.price}」從「${whole.from.table}」帶過來，那裡改了價格，這裡跟著變。` : '每一筆自動算好，內容改了就跟著變。'}</div>
            {formula && <button type="button" className="link" onClick={() => setMine(true)}>不是，我要自己選怎麼算</button>}</div>
        )}
        {kind === 'formula' && !together && !whole && sources[0] && <Hint>這裡用同一筆的欄位來算。<button type="button" className="link" onClick={() => chooseKind('rollup:0')}>要加總「{sources[0].table}」的內容，按這裡</button></Hint>}
        {kind === 'formula' && formula && !together && !whole && <FormulaEditor table={table} seen={seen} self={field?.name} value={formula} onChange={setFormula} />}
        {(kind === 'link' || kind === 'links') && !together && asked?.name !== linkTable && (
          <label>從哪張表挑選
            <select value={linkTable} disabled={!!field && !connecting} onChange={(e) => { setLikely(''); setLinkTable(e.target.value); setShown(alike(e.target.value)); setAdding(null); setSame({}); setError('') }}>
              {!linkTable && <option value="" disabled>{connecting && !matches ? '正在找最像的…' : '請選擇'}</option>}
              {linkable.map((t) => { const m = matches?.find((x) => x.to === t.name); return <option key={t.name} value={t.name}>{t.name}{m && connecting && `（${m.values.toLocaleString()} 個名稱裡有 ${m.found.toLocaleString()} 個在這裡）`}</option> })}
            </select>
          </label>
        )}
        {connecting && linkTable && <HowMany table={table.name} to={linkTable} many={many} onPick={(more) => { setChosen(more ? 'links' : 'link'); setSame({}); setError('') }} />}
        {connecting && found && <Matched many={many} to={linkTable} found={found} all={matched!.missing.samples} same={same} onSame={(next) => setSame({ ...same, ...next })} onLater={field!.kind === 'text' && joined.length > 0 && table.can.update ? () => { onClose(); onTidied(field!, joined.map((s) => ({ from: s.value, to: same[s.value]!.name })), many) } : undefined} add={add} onAdd={setAdding} />}
        {showable.length > 0 && <ShowFields from={linkTable} fields={showable} value={shown} onChange={setShown} />}
        {twins.length > 0 && (
          <fieldset className="fill-choice"><legend>這張表原本自己填的{twins.map((f) => `「${f.name}」`).join('、')}怎麼辦？</legend>
            <label className="toggle"><input type="radio" checked={replace} onChange={() => setReplace(true)} /><span>換成「{linkTable}」的，以後自動跟著變<span className="hint">{differ.length ? `${changed.toLocaleString()} 筆會不一樣，原本填的留在「${keptAs(differ[0]!.field)}」${differ.length > 1 ? '等欄位' : ''}` : '兩邊寫的都一樣，不會少掉內容'}</span></span></label>
            <label className="toggle"><input type="radio" checked={!replace} onChange={() => setReplace(false)} /><span>不換，照原本填的<span className="hint">兩欄並排，「{linkTable}」改了只有新的那一欄會變</span></span></label>
            {differ.length > 0 && <ul className="differ">{differ.flatMap((t) => t.samples.map((s, i) => <li key={`${t.field}${i}`}>{s.name}：<del>{s.mine}</del> → <strong>{s.theirs ?? '（空白）'}</strong></li>))}{changed > shownDiffer && <li className="hint">還有 {(changed - shownDiffer).toLocaleString()} 筆</li>}</ul>}
          </fieldset>
        )}
        {connecting && linkTable && <After to={linkTable} />}
        {kind === 'lookup' && <ShowFields from={source!.link.linkTable!} fields={source!.fields} value={picked} onChange={setShown} />}
        {kind === 'person' && <Hint>可以挑選已經加入這個資料庫的同事。要挑選沒有 tabloom 帳號的人，請改用單選。</Hint>}
        {showOptions && !together && <OptionsEditor options={options} onChange={setOptions} />}
        {/* 選項還有沒存的修改時先不離開。 */}
        {showOptions && field && onLook && !converting && options.length === field.options?.length && options.every((o) => o.name === o.was) && <button type="button" className="link" onClick={() => onLook(field)}>改選項的顏色…</button>}
        {reworded.length > 0 && !together && <Hint className="notice" role="status">已經填{reworded.map((o) => `「${o.was}」`).join('、')}的，會一起改成{reworded.map((o) => `「${o.name.trim()}」`).join('、')}。</Hint>}
        {merged.length > 0 && !together && <Hint className="notice" role="status">{merged.map((m) => `「${m.from}」會併進「${m.to}」`).join('、')}，用到的資料一起改。</Hint>}
        {field && !converting && table.rules.filter((r) => ruleFields(r).includes(field.name)).map((r) => <p className="hint" key={r.name}>規則：{ruleText(r)}</p>)}
        {field && onNote && !converting && <button type="button" className="link" onClick={() => onNote(field)}>{field.note ? '改這一欄的說明…' : '寫這一欄的說明…'}</button>}
        {field && onGate && !field.readonly && canGate(field) && !converting && <button type="button" className="link" onClick={() => onGate(field)}>{table.gate?.fields.includes(field.name) ? '改這一欄要先經過同意（更改）' : '改這一欄要先經過同意…'}</button>}
        {field && onSeal && canSeal(field) && field.sealed !== 'made' && !converting && <button type="button" className="link" onClick={() => onSeal(field)}>{field.sealed ? '取消機密…' : '標成機密，不給其他系統與 AI…'}</button>}
        {field && onRules && canBeUnique(field) && !converting && <button type="button" className="link" onClick={() => onRules(field)}>避免重複或撞期…</button>}
        {converting && !connecting && kind === 'links' && (
          <div className="notice" role="status">
            <strong>原本挑好的都會保留，</strong>之後每一筆可以再多挑幾個。
            <ul className="hint split-notes"><li>不能用這一欄分組。要改回來，每一筆要先剩一個。</li><li>這個欄位以前的修改紀錄不再顯示。</li></ul>
            {untouched.length > 0 && <strong>　從「{linkTable}」帶出來的{untouched.map((n) => `「${n}」`).join('、')}會移除，內容仍然在「{linkTable}」。</strong>}
          </div>
        )}
        {releasing && (
          <div className="notice" role="status">
            <strong>每一格換成對方的名稱，</strong>改成一般的文字，之後自己打字。
            <ul className="hint split-notes">
              {untouched.length > 0 && <li>從「{linkTable}」帶出來的{table.fields.filter((f) => f.lookup?.link === field.name).map((f) => `「${f.name}」`).join('、')}也會留著，但不再自動跟著變。</li>}
              <li>「{linkTable}」那張表還在，之後能再改回來。</li>
            </ul>
          </div>
        )}
        {toOne && preview && (preview.failing > 0 ? (
          <div className="notice warn" role="status">
            <strong>有 {preview.failing.toLocaleString()} 筆挑了好幾個，</strong>不知道要留哪一個：{preview.samples.map((s) => `「${s}」`).join('、')}{preview.failing > preview.samples.length && '…'}。請先把這幾筆改成只剩一個，再回來改。
          </div>
        ) : <div className="notice" role="status"><strong>原本挑好的都會保留，</strong>之後每一筆只能挑一個。<ul className="hint split-notes"><li>以前的修改紀錄不再顯示；救回刪除的資料時，這一欄是空白。</li></ul></div>)}
        {converting && !toOne && preview && (preview.failing > 0 ? (
          <div className="notice warn" role="status">
            {preview.total} 筆資料中有 <strong>{preview.failing} 筆無法轉換</strong>，轉換後會變成空白，例如：
            {preview.samples.map((s) => `「${s}」`).join('、')}
            {kind === 'date' && split?.field === field?.name && <button type="button" className="primary" onClick={split!.run}>{split!.text}</button>}
            <Rewritten preview={preview} />
          </div>
        ) : <div className="notice" role="status">{preview.total ? `${preview.total} 筆資料都可以轉換。` : '這個欄位還沒有資料，可以直接轉換。'}<Rewritten preview={preview} /></div>)}
        {converting && !toOne && preview && lossy > 0 && (
          <label className="toggle"><input type="checkbox" checked={keeping} onChange={(e) => setKeeping(e.target.checked)} />把這 {lossy.toLocaleString()} 筆的原文留在新的一欄「{field!.name}（原文）」</label>
        )}
        {seers.length > 0 && (
          <div className="notice warn" role="status">
            <strong>{seers.length > 3 ? `${seers.slice(0, 3).join('、')} 等 ${seers.length} 位` : seers.join('、')} 會看到原本看不到的內容。</strong>
            <p>新加到「{connecting ? linkTable : table.name}」的 {(connecting ? found! : join!).missing.values.toLocaleString()} 個名稱，他們都看得到。{connecting && '不想的話，取消勾選「把找不到的加到…」。'}</p>
            <label className="toggle"><input type="checkbox" checked={!untold} onChange={(e) => setTold(e.target.checked ? asking : '')} />我知道，可以讓他們看到</label>
          </div>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          {field && !field.primaryKey && !guided && <button type="button" className="danger quiet" onClick={() => setDeleting(true)}>刪除欄位</button>}
          <button type="button" onClick={onClose}>取消</button>
          <button className={(connecting ? lost : converting && !toOne && preview?.failing && !keeping) ? 'danger' : 'primary'} disabled={busy || untold || ((kind === 'link' || kind === 'links') && !together && !linkTable) || (!together && !!pairing && (!join || blocked)) || (kind === 'lookup' ? !picked.length : !name.trim()) || (!together && kind === 'formula' && !whole && !formulaKind(table.fields, formula!)) || (toOne ? !preview || preview.failing > 0 : connecting ? !found : converting && !preview && kind !== 'links' && !releasing)}>
            {!field ? '新增' : connecting ? (lost ? `改成用挑的，並清空 ${lost.toLocaleString()} 筆` : '改成用挑的') : converting && !toOne && preview?.failing && !keeping ? `轉換並清空 ${preview.failing} 筆` : releasing && guided ? '改回自己打字' : '儲存'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

/** 對不到的名稱（key）其實是對方的哪一筆。 */
type Same = Record<string, { id: string; name: string } | null>
/** 先列出幾個對不到的。 */
const FEW = 8

/** 原本打的字對應到哪些，對不到的怎麼辦。 */
function Matched({ many, to, found: { label, codes, found, missing, ambiguous, canAdd, several, cells, names }, all, same, onSame, onLater, add, onAdd }: {
  many: boolean; to: string; found: ConnectPreview; add: boolean; onAdd: (add: boolean) => void
  /** 一開始找不到的，包含已經指出是哪一筆的。 */
  all: ConnectPreview['missing']['samples']; same: Same; onSame: (next: Same) => void
  /** 這次先改好挑過的寫法，剩下的下次再弄。 */
  onLater?: () => void
}) {
  const [every, setEvery] = useState(false)
  // 還沒對到的排前面；對好的收在下面，還是可以改。
  const todo = all.filter((m) => !same[m.value]), matched = all.filter((m) => same[m.value])
  const likely = all.filter((m) => m.like && same[m.value] === undefined)
  const alone = useMemo(() => ({ db: '', tables: [] }), [])
  const pick = ({ value, rows, like }: (typeof all)[number]) => (
    <li key={value}><label htmlFor={`same-${value}`}>「{value}」<span className="hint">{rows.toLocaleString()} 筆{!same[value] && (add ? '，沒挑會新加' : '，沒挑會空白')}</span>
      {like && !same[value] && <button type="button" className="link" onClick={() => onSame({ [value]: like })}>是「{like.name}」嗎？</button>}</label>
      <ValueInput id={`same-${value}`} field={{ name: value, kind: 'link', linkTable: to } as Field} value={same[value]?.id ?? null} label={same[value]?.name} onChange={(id, name) => onSame({ [value]: id ? { id: String(id), name: name ?? `#${id}` } : null })} /></li>
  )
  return (
    <>
      <div className="notice" role="status">
        {found + missing.rows + ambiguous.rows === 0 ? '這個欄位還沒有資料，之後直接從那張表挑選。' : `${missing.rows + ambiguous.rows ? `${found.toLocaleString()} ${many ? '處' : '筆'}已經對到${names.length ? `：${names.join('、')}${names.length >= 8 ? "等" : ""}` : ''}` : `${found.toLocaleString()} ${many ? '處' : '筆'}全部對到，沒有遺漏`}（用「${to}」的${[label, ...codes].map((n) => `「${n}」`).join('或')}，不看大小寫與前後的空格）。`}
        {cells.length > 0 && <div className="cells-after" aria-hidden>{cells.map((c) => <p key={c}><span>{c}</span>→{(many ? c.split(/\s*[、,，;；\n]\s*/).filter(Boolean) : [c]).map((n) => <span className="linked" key={n}>{all.some((m) => m.value.toLowerCase() === n.toLowerCase() && same[m.value]) ? same[all.find((m) => m.value.toLowerCase() === n.toLowerCase())!.value]!.name : n}{all.some((m) => m.value.toLowerCase() === n.toLowerCase() && !same[m.value]) && '（不在名單，看下面）'}</span>)}</p>)}</div>}
      </div>
      {several > 0 && <Hint className="notice" role="status">有 {several.toLocaleString()} 筆像是一格寫了好幾個。上面選「可能好幾個」，就會分開來對應。</Hint>}
      {all.length > 0 && (
        <div className={missing.rows && !add ? 'notice warn' : 'notice'} role="status">
          <strong>{missing.rows ? `「${to}」裡找不到這 ${missing.values.toLocaleString()} 個` : '寫法不同的都對好了'}</strong>
          <p>有的可能只是寫法不同。在右邊找出是哪一筆，就會對上；沒有挑的{add ? `會加到「${to}」` : '會變成空白'}。</p>
          {likely.length > 1 && <p><button type="button" className="link" onClick={() => onSame(Object.fromEntries(likely.map((m) => [m.value, m.like!])))}>有 {likely.length.toLocaleString()} 個猜得到是哪一筆，先全部對上</button>，再看對不對</p>}
          <LinkedTables value={alone}><ul className="same-as">{(every ? todo : todo.slice(0, FEW)).map(pick)}</ul>
            {!every && todo.length > FEW && <button type="button" onClick={() => setEvery(true)}>還有 {(todo.length - FEW).toLocaleString()} 個，全部列出來</button>}
            {matched.length > 0 && <details open><summary>已經對好 {matched.length.toLocaleString()} 個，看看對不對</summary><ul className="same-as">{matched.map(pick)}</ul></details>}</LinkedTables>
          {every && missing.values > missing.samples.length && <p>還有 {(missing.values - missing.samples.length).toLocaleString()} 個沒有列出來，先弄好這些再打開一次。</p>}
          {onLater && missing.rows > 0 && <p className="same-later"><button type="button" onClick={onLater}>先存好挑過的 {Object.values(same).filter(Boolean).length.toLocaleString()} 個，剩下的下次再弄</button><span className="hint">只把這些改成「{to}」的寫法，這一欄還是用打字的</span></p>}
          {missing.rows > 0 && (canAdd
            ? <label className="toggle"><input type="checkbox" checked={add} onChange={(e) => onAdd(e.target.checked)} />把找不到的加到「{to}」（只有名稱，其他內容之後再補）</label>
            : <p>沒有指出是哪一筆的，會變成空白。想保留的話，先到「{to}」新增。</p>)}
        </div>
      )}
      {ambiguous.rows > 0 && (
        <div className="notice warn" role="status">
          <strong>有 {ambiguous.rows.toLocaleString()} 筆不知道是哪一筆，會變成空白：</strong>「{to}」裡有好幾筆都叫{ambiguous.samples.map((s) => `「${s}」`).join('、')}。
        </div>
      )}
    </>
  )
}

/** 改成用挑的以後會怎樣，想知道的人再打開。 */
const After = ({ to }: { to: string }) => (
  <details className="hint"><summary>想改回來時、誰看得到</summary>
    <ul className="split-notes">
      <li>按這一欄的名稱，選「改回自己打字」就好，每一格會是對方的名稱。</li>
      <li>沒有權限看「{to}」的同事，這一欄也會看不到內容。</li>
      <li>這個欄位以前的修改紀錄不再顯示。</li>
    </ul>
  </details>
)

/** 連結本身已經顯示對方的名稱，不必再帶一次。 */
const showableIn = (from: Table) => from.fields.filter((f) => canLookUp(f) && f.name !== from.labelField)

function ShowFields({ from, fields, value, onChange }: { from: string; fields: Field[]; value: string[]; onChange: (value: string[]) => void }) {
  return (
    <fieldset className="show-fields">
      <legend>顯示「{from}」的哪些內容</legend>
      {fields.map((f) => (
        <label className="toggle" key={f.name}>
          <input type="checkbox" checked={value.includes(f.name)} onChange={(e) => onChange(e.target.checked ? [...value, f.name] : value.filter((n) => n !== f.name))} />{f.name}
        </label>
      ))}
      <Hint>選好是哪一筆「{from}」後，這些內容會自動帶出來。內容仍然在「{from}」，要修改請到那張表。</Hint>
    </fieldset>
  )
}

/** 換了寫法的例子，讓人確認沒有讀錯。 */
export function Rewritten({ preview: { read = [], units = [] } }: { preview: ConvertPreview }) {
  if (!read.length && !units.length) return null
  return (
    <ul className="hint split-notes">
      {read.length > 0 && <li>{read.map((r) => `「${r.from}」讀成 ${r.to === 'true' ? '勾選' : r.to === 'false' ? '不勾選' : r.to}`).join('，')}。</li>}
      {units.length > 0 && <li>不留下單位：{units.map((u) => `「${u}」`).join('、')}。</li>}
    </ul>
  )
}

/** 統計連過來的資料：有幾筆，或某個欄位的合計。 */
function RollupEditor({ stock, from, deeper, value, onChange }: { /** 有寫安全存量的表。 */ stock: boolean; from: Table; /** 再下一層的合計，要經過 from。 */ deeper: ReturnType<typeof deeperIn>; value: Rollup; onChange: (value: Rollup) => void }) {
  const { total: _, ...via } = value
  const through = deeper.find((d) => value.total?.op === 'sum' && d.name === value.total.field)
  const days = from.fields.filter((f) => (f.kind === 'date' || f.kind === 'datetime') && !isBorrowed(f))
  const kinds = from.fields.filter((f) => !isBorrowed(f) && (f.kind === 'checkbox' || f.kind === 'select' && !!f.options?.length))
  const [day] = useState(() => value.during?.field ?? (happened(days) ?? days[0])?.name)
  return (
    <>
      <label>統計什麼
        <select value={value.total ? `${value.total.op}:${value.total.field}` : ''} onChange={(e) => {
          const [op, ...field] = e.target.value.split(':')
          onChange(op ? { ...via, total: { op: op as RollupOp, field: field.join(':') } } : via)
        }}>
          <option value="">有幾筆</option>
          {from.fields.flatMap((f) => rollupOps(f).map((op) => <option key={`${op}:${f.name}`} value={`${op}:${f.name}`}>{f.name}：{totalLabel(op, f.kind)}</option>))}
          {[...new Set(deeper.map((d) => d.rollup.table))].map((t) => <optgroup key={t} label={`再下一層的「${t}」`}>{deeper.filter((d) => d.rollup.table === t).map((d) => <option key={d.name} value={`sum:${d.name}`}>{t}的{d.of}：{totalLabel('sum', 'number')}</option>)}</optgroup>)}
        </select>
      </label>
      {kinds.length > 0 && (
        <label>算哪一種的
          <select value={value.only ? JSON.stringify([value.only.field, value.only.value]) : ''} onChange={(e) => {
            const { only: _, ...rest } = value
            if (!e.target.value) return onChange(rest)
            const [field, content] = JSON.parse(e.target.value) as [string, string]
            onChange({ ...rest, only: { field, value: content } })
          }}>
            <option value="">全部</option>
            {kinds.map((f) => <optgroup key={f.name} label={`看「${f.name}」`}>{f.kind === 'checkbox'
              ? [['true', '勾選的'], ['false', '沒有勾選的']].map(([v, text]) => <option key={v} value={JSON.stringify([f.name, v])}>只算{text}</option>)
              : f.options!.map((o) => <option key={o} value={JSON.stringify([f.name, o])}>只算「{o}」的</option>)}</optgroup>)}
          </select>
        </label>
      )}
      {day && (
        <label>算哪一段時間的
          <select value={value.during ? `${value.during.value}:${value.during.field}` : ''} onChange={(e) => {
            const [when, ...of] = e.target.value.split(':'), { during: _, ...rest } = value
            onChange(when ? { ...rest, during: { field: of.join(':'), value: when, timeZone: clock().timeZone } } : rest)
          }}>
            <option value="">全部</option>
            {days.toSorted((a, b) => Number(b.name === day) - Number(a.name === day)).map((d) => <optgroup key={d.name} label={`看「${d.name}」`}>{ROLLUP_PERIODS.map((p) => <option key={p} value={`${p}:${d.name}`}>只算{p}的</option>)}</optgroup>)}
          </select>
        </label>
      )}
      {through && <Hint className="notice" role="status">「{from.name}」會一起多一欄「{through.name}」。先把每一筆「{from.name}」的{through.rollup.table}加起來，再加總到這裡。</Hint>}
      <Hint>「{through ? through.rollup.table : from.name}」新增或修改時會自動更新。{stock && value.total?.op === 'sum' && '領用要登記成負的，加起來才是剩下的數量。'}</Hint>
    </>
  )
}
