import { useEffect, useMemo, useRef, useState } from 'react'
import { firstSheet, openBook, otherSheets } from '../../../shared/import/book.ts'
import { fieldNames, kindsForNew, toTsv } from '../../../shared/import/csv.ts'
import { fillIn, matchFields } from '../../../shared/import/match.ts'
import { arrange, findTogether, groupsOf, ORIGINAL, whyNot, type Choice, type Together } from '../../../shared/import/pieces.ts'
import { explainColumn, tableTitle, tidy, tidyValues, UNNAMED, type TidyOptions } from '../../../shared/import/tidy.ts'
import { canArrange, canMatch, emptyConfig, type EditableKind, type ImportResult, type Table, type TableMatch } from '../../../shared/types.ts'
import type { Sheet, SheetData } from '../../../shared/import/xlsx.ts'
import { refHash, withoutRefs } from '../../../shared/row/pictures.ts'
import { offer, readyPictures, sendPictures, TextOrPicture, withdraw } from '../row/pictures.tsx'
import { keepOriginal } from '../row/Originals.tsx'
import { widen } from './widen.ts'
import { useApi } from '../api.ts'
import { columnOf, useSamples } from '../table/samples.ts'
import { NewNamesNote } from '../care/Advice.tsx'
import { Audience, FIRST, stageBody, type NewStage } from '../access/Audience.tsx'
import { useAction } from '../ui/dialogs.tsx'
import { EDITABLE, KINDS } from '../../../shared/table/kinds.ts'
import { LastBooks } from './LastBooks.tsx'
import { Differences, Names, type Use } from './Differences.tsx'
import { MergeList } from './MergeList.tsx'
import { useDoubts } from './Doubts.tsx'
import { ReadNotes } from './ReadNotes.tsx'
import { SplitCells } from './SplitCells.tsx'
import { SimilarNote, useSimilar } from '../table/Similar.tsx'
import { Dialog, FilePick } from '../ui/ui.tsx'

/** 一般的檔案 10 MB 就有好幾萬筆；有圖片的 Excel 檔大得多。 */
const MAX_MB = 10, MAX_PICTURES_MB = 100
export const MAX_ROWS = 50_000
export const SHEET_TYPES = '.xlsx,.xlsm,.xls,.ods,.csv,.tsv,.txt,text/csv'

interface Source { name: string; /** 完整的檔名。 */ file: string; sheets: Sheet[]; from: File }

export function checkSize(file: File) {
  const most = /\.xls[xm]$/i.test(file.name) ? MAX_PICTURES_MB : MAX_MB
  if (file.size > most * 1024 * 1024) throw new Error(`「${file.name}」超過 ${most} MB，請分成幾個檔案匯入。`)
}
async function openFile(file: File): Promise<Source> {
  checkSize(file)
  const name = file.name.replace(/\.[^.]+$/, '')
  return { name, file: file.name, from: file, sheets: await openBook(new Uint8Array(await file.arrayBuffer()), name) }
}

/** 整理成一份清單，連同畫面上要說明的事。 */
function readSheet(data: SheetData, options: TidyOptions, file: string) {
  const found = tidy(data, options)
  const { rows, notes } = tidyValues(found, { keep: options.keep, about: [file, ...(found.head ? data.rows.slice(0, found.head).flat() : [])].filter(Boolean) })
  const kept = new Set(rows.flat().filter((v) => refHash(v))), where = found.header.filter((_, i) => rows.some((r) => refHash(r[i])))
  const missed = (data.pictures?.size ?? 0) - kept.size
  const pictures = [
    ...(kept.size ? [{ text: `有 ${kept.size.toLocaleString()} 張圖片，會一起放進${where.map((h) => `「${h || '沒有名稱的那一欄'}」`).join('、')}。請看一下每一張有沒有對到同一筆。` }] : []),
    ...(missed > 0 ? [{ text: `有 ${missed.toLocaleString()} 張圖片不在資料裡，不會帶進來。` }] : []),
  ]
  return { ...found, parts: found.parts.map(withoutRefs), rows, notes: [...pictures, ...found.notes, ...notes] }
}

type Read = ReturnType<typeof readSheet>
/** 表格上面的標題，常常寫著一格裡的每個值是什麼。 */
const titles = (data: SheetData, head: number | null) => (head ? data.rows.slice(0, head).flat().filter(Boolean) : [])
/** 一格寫了好幾個值的欄位，以及要不要分開。 */
interface Splits { list: Together[]; choices: Choice[] }
const splitsIn = (read: Read, about: string[], to: Table | null): Splits => {
  // 要放進去的表格已經有同名的欄位，就照原樣放。
  const list = findTogether(read.header, read.rows, about).filter((t) => !to || !t.columns.some((i) => to.fields.some((f) => f.name === read.header[i]!.trim())))
  return { list, choices: list.map((t) => ({ way: t.unsure ? null : 'split', alone: true })) }
}
const arranged = (read: Read, { list, choices }: Splits, about: string[]) => arrange(read.header, read.rows, list, choices, { about })

/** 讀得乾淨的一份小清單，當成貼上的內容；要選工作表、有圖片、要整理或要拆開的，交給匯入問清楚。 */
export async function asPasted(file: File, to: Table, most: number): Promise<string | null> {
  try {
    const { sheets, name } = await openFile(file), { index, data } = await firstSheet(sheets)
    const read = tidy(data, {})
    if (otherSheets(sheets, index).length || data.pictures?.size || data.uncalculated || read.notes.length || read.parts.length > 1 || read.head === null || !read.rows.length || read.rows.length > most || read.header.length > 200) return null
    if (splitsIn(readSheet(data, {}, name), [name], to).list.length) return null
    return toTsv([read.header, ...read.rows])
  } catch {
    return null // 讀不出來的原因由匯入說明。
  }
}

const SKIP = '', NONE: string[][] = []

/** into 是 null 時建立新表格，否則加到既有的表格。tables 用來發現其實已經有同名的表格。 */
/** 先給看幾筆。 */
const FIRST_ROWS = 4

export function ImportDialog({ start, near = null, canCreate = true, onBooks, into, db, manager, tables = [], reload, onClose, onDone }: { /** 已經選好的檔案，例如從「貼上資料」拖進來的。 */ start?: File; /** 剛才在看的表：欄位大多一樣就直接放進去。 */ near?: Table | null; /** 不能建新表時，要選放進哪張。 */ canCreate?: boolean; /** 加了欄位以後，後面的畫面也要更新。 */ reload: () => Promise<void>; /** 一次搬好幾份；加到既有的表格時沒有。 */ onBooks?: (files: File[]) => void; into: Table | null; db: string; manager: string | null; tables?: Table[]; onClose: () => void; onDone: (result: ImportResult, /** 順便畫好、可以先打開的畫面。 */ view?: string, /** 原檔沒有留下來的原因。 */ notKept?: string) => Promise<void> }) {
  const api = useApi()
  const [table, setTable] = useState(into)
  const [source, setSource] = useState<Source | null>(null)
  const [sheet, setSheet] = useState<{ index: number; data: SheetData } | null>(null)
  // 使用者改過的判斷：哪一列是欄位名稱、哪些整理不要做。
  const [options, setOptions] = useState<TidyOptions>({})
  const raw = useMemo(() => sheet && readSheet(sheet.data, options, source?.name ?? ''), [sheet, options, source])
  const [splits, setSplits] = useState<Splits>({ list: [], choices: [] })
  const about = (read: Read, data: SheetData) => [source?.name ?? '', ...titles(data, read.head)].filter(Boolean)
  const laid = useMemo(() => raw && arranged(raw, splits, about(raw, sheet!.data)), [raw, splits])
  const file = useMemo(() => raw && laid && { ...raw, header: laid.header, rows: laid.rows }, [raw, laid])
  const unready = laid && (whyNot(laid, splits.list, splits.choices) ?? (laid.rows.length > MAX_ROWS ? `分開後有 ${laid.rows.length.toLocaleString()} 筆，一次最多 ${MAX_ROWS.toLocaleString()} 筆。` : laid.header.length > 200 ? '分開後超過 200 個欄位。' : null))
  const [name, setName] = useState('')
  const [stage, setStage] = useState<NewStage>(FIRST)
  // 每一欄的去處：新表格是欄位類型，既有表格是欄位名稱；空字串表示不匯入。
  const [targets, setTargets] = useState<string[]>([])
  const [checked, setChecked] = useState<ImportResult | null>(null)
  // 用哪個欄位找出已經在表格裡的同一筆；空字串表示全部當成新的。
  const [match, setMatch] = useState('')
  // 檢查完最要緊的那一段常在下面，捲到看得見才不會照著按鈕就按。
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => { if (checked) form.current?.querySelector('[data-first]')?.scrollIntoView({ block: 'center' }) }, [checked])
  // 看過之後決定不要放進去的列。
  const [skip, setSkip] = useState<number[]>([])
  /** 看過差異之後要不要寫入。 */
  const [use, setUse] = useState<Use>('write'), looking = use === 'look' && !!checked?.merge

  const writableIn = (t: Table | null) => t?.fields.filter((f) => !f.readonly) ?? []
  const writable = writableIn(table)
  const canPut = (t: Table) => t.can.insert && t.can.update, homes = into ? [] : tables.filter(canPut)
  const twin = table ? undefined : tables.find((t) => t.name === name.trim() && t.can.insert)
  // 每月一份的檔案名稱會變，欄位也可能改了名稱或順序，所以內容、欄位與名稱都看。
  const [found, setFound] = useState<{ rows: number; matches: TableMatch[] }>()
  useEffect(() => {
    setFound(undefined)
    if (table || !file || file.header.length < 2 || !file.rows.length || !tables.length) return
    const abort = new AbortController(), rows = file.rows.slice(0, 200)
    // 欄位名稱還在打字時不必每個字都查。
    const wait = setTimeout(() => api.match([file.header, ...rows], true, abort.signal).then((m) => setFound({ rows: rows.length, matches: m.tables }), () => {}), splits.list.length ? 400 : 0) // 只是提醒，查不到也不影響匯入。
    return () => { clearTimeout(wait); abort.abort() }
  }, [api, file, table])
  const alike = useSimilar({ name, fields: file?.header ?? [], ...found }, tables, !table && !twin && !!file)

  const samples = useSamples(table)
  /** 自己改過去處以後，不再重新對應。 */
  const [moved, setMoved] = useState(false)
  const placed = (header: string[], rows: string[][], to: Table) =>
    matchFields(header, header.map((_, i) => rows.map((r) => r[i]!)), { table: { ...to, fields: writableIn(to) }, seen: () => 0, samples: (field) => columnOf(samples, field) }).map((f) => f ?? SKIP)
  // 表裡現在的內容要讀一下才有，讀到後再對一次會更準。
  useEffect(() => {
    if (table && file && samples && !moved && !checked) setTargets(placed(file.header, file.rows, table))
  }, [samples])
  const reread = (data: SheetData, next: TidyOptions, to = table) => {
    setMoved(false)
    const read = readSheet(data, next, source?.name ?? ''), found = splitsIn(read, titles(data, read.head), to), { header, rows, kinds } = arranged(read, found, about(read, data))
    setOptions(next)
    setSplits(found)
    setChecked(null)
    setMatch('')
    setTargets(aimed(header, rows, kinds, to))
  }
  const aimed = (header: string[], rows: string[][], kinds: (string | undefined)[], to: Table | null) =>
    (to ? placed(header, rows, to) : kindsForNew(header, rows).map((k, i) => kinds[i] ?? k))
  /** 改了要怎麼分開：自己選過的去處，欄位還在就照舊。 */
  const split = (next: Splits) => {
    const now = arranged(raw!, next, about(raw!, sheet!.data)), fresh = aimed(now.header, now.rows, now.kinds, table)
    const kept = moved ? now.header.map((h, i) => { const was = laid!.header.indexOf(h); return was >= 0 && laid!.kinds[was] === now.kinds[i] ? targets[was]! : fresh[i]! }) : fresh
    setSplits(next)
    setTargets(kept)
    setChecked(null)
    setMatch('')
  }
  const show = ({ name: fileName, sheets }: Source, index: number, data: SheetData) => {
    if (data.rows.length < 2) throw new Error(`「${sheets[index]!.name}」裡沒有資料。`)
    if (data.rows.length - 1 > MAX_ROWS) throw new Error(`一次最多匯入 ${MAX_ROWS.toLocaleString()} 筆，這裡有 ${(data.rows.length - 1).toLocaleString()} 筆。`)
    if (data.rows.some((r) => r.length > 200)) throw new Error('一次最多匯入 200 個欄位。')
    offer(data.pictures)
    setSheet({ index, data })
    // 工作表用預設的名稱時，檔名比較能說明內容。
    setName(sheets.length > 1 && !/^(sheet|工作表)\s*\d*$/i.test(sheets[index]!.name) ? sheets[index]!.name : tableTitle(fileName))
    // 只改名或多一欄的每月清單也算；對得上的不到一半就先當成新表。
    const read = near && canPut(near) ? readSheet(data, {}, fileName) : null
    const fit = read && placed(read.header, read.rows, near!).filter((t) => t !== SKIP).length
    const to = table ?? (read && fit! * 2 > read.header.length ? near : null)
    setTable(to)
    reread(data, {}, to)
  }
  const open = useAction(async (picked: File) => {
    const opened = await openFile(picked)
    const { index, data } = await firstSheet(opened.sheets)
    show(opened, index, data)
    setSource(opened)
  }, () => {})
  useEffect(() => { if (start) open.run(start) }, [])
  const turn = useAction(async (index: number) => show(source!, index, await source!.sheets[index]!.read()), () => {})

  // 只在建立新表時問；放進既有的表會逐筆比對。
  const doubts = useDoubts(file?.header ?? [], targets as EditableKind[], table ? NONE : file?.rows ?? NONE)
  const [addNames, setAddNames] = useState(true)
  // 放進日期欄位的「3/5」要補上年份，編號少掉的 0 也補回來。
  const dated = useMemo(() => file && table && fillIn(file.rows, file.header.map((h, i) => ({ name: h, kind: table.fields.find((f) => f.name === targets[i])?.kind, old: columnOf(samples, targets[i]!) }))), [file, table, targets, samples])
  const [working, setWorking] = useState('')
  /** 處理好的圖片：檔案裡的代號各換成什麼。 */
  const [swap, setSwap] = useState<ReadonlyMap<string, string>>(new Map())
  useEffect(() => withdraw, [])
  /** 去處放得下圖片的欄位；放進文字欄會變成看不懂的代號，所以留空白。 */
  const takes = (i: number) => (table ? table.fields.find((f) => f.name === targets[i])?.kind : targets[i]) === 'image'
  const flat = file ? file.header.filter((_, i) => targets[i] !== SKIP && targets[i] !== undefined && !takes(i) && file.rows.some((r) => refHash(r[i]))) : []
  const placedCell = (v: string, i: number, to = swap) => (!refHash(v) ? v : takes(i) ? to.get(v) ?? v : '')
  const send = async (check: boolean, by = match, names = addNames, original?: string) => {
    const base = table ? dated!.rows : doubts.rows, chosen = targets.flatMap((t, i) => (t === SKIP || !takes(i) ? [] : [i]))
    const used = base.flatMap((r) => chosen.flatMap((i) => (refHash(r[i]) ? [r[i]!] : [])))
    // 先縮小、算好代號再比對，和表格裡一樣的圖才不會算成改過。
    const to = await readyPictures(used, (n, all) => setWorking(`處理圖片 ${n + 1}／${all}`))
    setSwap(to)
    if (!check) await sendPictures(api, [...to.values()], (n, all) => setWorking(all ? `上傳圖片 ${n}／${all}` : ''))
    setWorking('')
    const kept = targets.flatMap((t, i) => (t === SKIP ? [] : [i]))
    const rows = base.map((r) => kept.map((i) => placedCell(r[i]!, i, to)))
    const from = source!.sheets.length > 1 ? `${source!.file}（${source!.sheets[sheet!.index]!.name}）` : source!.file
    const shared = { file: from.slice(-200), check, acceptLoss: checked?.blanked ?? 0, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...(original && { original }) }
    const named = fieldNames(kept.map((i) => file!.header[i]!)), units = kept.flatMap((i, n) => (targets[i] === 'number' && laid!.units[i] ? [[named[n]!, laid!.units[i]!] as const] : []))
    return table
      ? api.importRows(table.name, { fields: kept.map((i) => targets[i]!), rows, ...(by && { match: by }), addNames: names, ...(!check && skip.length && { skip }), ...(!check && checked?.merge?.seen && { seen: checked.merge.seen }), ...shared })
      : api.importTable({ name, fields: named, kinds: kept.map((i) => targets[i] as EditableKind), rows, ...(units.length && { units: Object.fromEntries(units) }), ...stageBody(stage), ...shared })
  }
  /** 看過之後又被別人改過的是哪幾列。 */
  const [changed, setChanged] = useState<number[]>([])
  const check = useAction(async (by: string, names: boolean = addNames, first = false) => { setMatch(by); setChecked(null); setSkip([]); setChanged([])
    let next = await send(true, by, names)
    // 已經在這張表的選單裡說要和它比，就直接比，不用再問要不要更新。
    if (!by && first && start && into && next.existing?.field) { setMatch(next.existing.field); next = await send(true, next.existing.field, names) }
    setChecked(next); setSkip(next.merge?.doubts?.map((d) => d.at) ?? []) }, () => {})
  /** 記住哪幾欄原本寫在同一格；攤平的寬表再照原來的樣子畫一張，回傳它的編號。 */
  const remember = async (made: string) => {
    if (!splits.list.length || table && !canArrange(table)) return undefined
    const kept = targets.flatMap((t, i) => (t === SKIP ? [] : [i])), named = fieldNames(kept.map((i) => file!.header[i]!)), stamp = Date.now().toString(36)
    const fields = kept.flatMap((i, n) => { const old = table?.fields.find((f) => f.name === targets[i]); return [{ from: file!.header[i]!.trim(), name: old?.name ?? named[n]!, kind: old?.kind ?? targets[i] as EditableKind }] })
    const taken = new Set(table?.sets.flatMap((s) => s.parts.map((p) => p.field)))
    const { sets, wide } = groupsOf(splits.list, splits.choices, (name) => fields.find((f) => f.from === name && !taken.has(f.name)), (n) => `s${stamp}${n}`)
    if (!sets.length) return undefined
    await api.saveSets(made, [...table?.sets ?? [], ...sets])
    const spread = new Set(splits.list.flatMap((t, n) => (splits.choices[n]!.way === 'split' ? t.columns : []))), config = table ? null : wide(raw!.header.filter((_, i) => !spread.has(i)))
    return config ? (await api.createView(made, 'wide', '寬表', { ...emptyConfig(), wide: config })).id : undefined
  }
  const commit = useAction(async () => {
    // 原檔留著，之後每一筆都查得到是從哪一份來的；留不下來（例如放滿了）也照樣匯入，只是說一聲。
    let notKept: string | undefined
    setWorking('留下原檔')
    const original = await keepOriginal(api, source!.from).catch((e: Error) => { notKept = e.message; return undefined })
    const done = await send(false, match, addNames, original)
    if (!done.moved) { await onDone(done, await remember(done.table).catch(() => undefined), notKept); return onClose() } // 記不起來時資料已經放好了，之後仍然能在寬表自己選。
    // 還沒有寫入：重新比對，讓他看過最新的內容再決定；剛才不要的還是不要。
    const next = await send(true)
    setChecked(next)
    setSkip([...new Set([...skip, ...next.merge?.doubts?.map((d) => d.at) ?? []])])
    setChanged(done.moved)
  }, () => {})
  // 檔案裡有內容、表格裡卻沒有地方放的欄位；自動算的欄位本來就不必放。
  const left = table && file ? file.header.flatMap((h, i) => {
    const count = targets[i] === SKIP ? file.rows.filter((r) => r[i]).length : 0
    return count && !(laid!.kinds[i] === 'text' && h.startsWith(ORIGINAL)) && !table.fields.some((f) => f.readonly && f.name === h.trim()) ? [{ i, name: h.trim() || `第 ${i + 1} 欄`, count }] : []
  }) : []
  /** 檔案裡有、但內容對這個人遮住的欄位。 */
  const covered = table && file ? table.fields.filter((f) => f.kind === 'masked' && file.header.some((h, i) => h.trim() === f.name && file.rows.some((r) => r[i]))) : []
  const addable = table?.can.alter ? left.filter((l) => !UNNAMED.test(file!.header[l.i]!) && !table.fields.some((f) => f.name === l.name)) : []
  const adding = useAction(async () => {
    const next = [...targets]
    const { table: now, names } = await widen(api, table!, addable.map(({ i, name }) => ({ name, cells: file!.rows.map((r) => r[i]!) })))
    addable.forEach(({ i }, n) => { next[i] = names[n]! })
    setMoved(true)
    setTable(now)
    setTargets(next)
    setChecked(null)
    setMatch('')
    await reload()
  }, () => {})
  const error = open.error || turn.error || check.error || commit.error || adding.error
  const busy = !!table && !samples || turn.busy || check.busy || commit.busy || adding.busy
  const duplicate = table && targets.some((t, i) => t !== SKIP && targets.indexOf(t) !== i)
  const nothing = targets.every((t) => t === SKIP)

  // 還沒比對時在上面，先對好欄位；比對之後重點是哪裡不一樣，收到最下面。
  const setup = file && (
    <details className="setup" open={!checked?.merge}>
      <summary hidden={!checked?.merge}>檔案的哪一欄放到哪裡</summary>
    <label>哪一列是欄位名稱
      <select value={file.head ?? ''} disabled={busy} onChange={(e) => reread(sheet!.data, { ...options, head: e.target.value === '' ? null : Number(e.target.value) })}>
        {sheet!.data.rows.map((r, i) => (i < 10 || i === file.head) && (
          <option key={i} value={i}>{withoutRefs(r.filter(Boolean).join('、')).slice(0, 60)}</option>
        ))}
        <option value="">沒有欄位名稱，第一列就是資料</option>
      </select>
    </label>
    {splits.list.map((t, n) => (
      <SplitCells key={`${file.part}/${t.columns.join()}`} title={raw!.header} rows={raw!.rows} about={titles(sheet!.data, raw!.head)} together={t} choice={splits.choices[n]!} left={laid!.left[n]!} arranged={laid!} disabled={busy}
        onChange={(to, choice) => split({ list: splits.list.with(n, to), choices: splits.choices.with(n, choice) })} />
    ))}
    <Preview header={file.header} rows={file.rows} />
    <ReadNotes notes={[...otherSheets(source!.sheets, sheet!.index), ...file.notes, ...dated?.notes ?? [], ...file.header.flatMap((h, i) => (targets[i] === SKIP || targets[i] === undefined ? [] : explainColumn(h, file.rows.map((r) => r[i]!), table ? writable.find((f) => f.name === targets[i])?.kind as EditableKind : targets[i] as EditableKind, !!table)))]}
      keep={options.keep} disabled={busy} onKeep={(keep) => reread(sheet!.data, { ...options, keep })} />
    {!table && <fieldset className="plain" disabled={busy || !!checked}>{doubts.note}</fieldset>}
    <div className="mapping">
      <table>
        <thead><tr><th>檔案裡的欄位</th><th>內容</th><th>{table ? '匯入到' : '類型'}</th></tr></thead>
        <tbody>
          {file.header.map((h, i) => (
            <tr key={i}>
              <td>{h}</td>
              <td className="hint">{withoutRefs(file.rows.slice(0, 20).map((r) => r[i]!).filter(Boolean).slice(0, 2).join('、'))}</td>
              <td>
                <select aria-label={`「${h}」${table ? '匯入到' : '的類型'}`} value={targets[i]}
                  onChange={(e) => { setMoved(true); setTargets(targets.with(i, e.target.value)); setChecked(null); setMatch(''); setChanged([]) }}>
                  <option value={SKIP}>不匯入</option>
                  {table
                    ? writable.map((f) => <option key={f.name}>{f.name}</option>)
                    : EDITABLE.filter((k) => k !== 'link' && k !== 'links').map((k) => <option key={k} value={k}>{KINDS[k].label}</option>)}
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    </details>
  )

  return (
    <Dialog use="import" title={table ? `匯入檔案到「${table.name}」` : '匯入 Excel 或 CSV'} onClose={onClose} wide>
      <form ref={form} onSubmit={(e) => { e.preventDefault(); if (looking) onClose(); else if (checked) commit.run(); else if (file) check.run(match, addNames, true) }}>
        {!file ? <>
          <label>{open.busy ? '讀取中…' : `${onBooks ? '可以一次選好幾個，' : ''}10 MB 以內（有圖片 100 MB）`}
            <FilePick accept={SHEET_TYPES} autoFocus disabled={open.busy} onPick={(picked) => open.run(picked)} onMany={onBooks} />
          </label>
          {onBooks && <LastBooks db={db} tables={tables} onDone={reload} />}
        </> : (
          <>
            {source!.sheets.length > 1 && (
              <label>這個檔案有 {source!.sheets.length} 張工作表，選擇要匯入的一張
                <select value={sheet!.index} disabled={busy} onChange={(e) => turn.run(Number(e.target.value))}>
                  {source!.sheets.map((s, i) => <option key={i} value={i}>{s.name}</option>)}
                </select>
              </label>
            )}
            {onBooks && source!.sheets.length > 1 && <div className="inline"><button type="button" disabled={busy} onClick={() => onBooks([source!.from])}>{source!.sheets.length} 張一起搬，先看關聯</button></div>}
            {!into && (table || !canCreate) && (
              <label>放進哪張表
                <select value={table?.name ?? ''} disabled={busy} onChange={(e) => { const to = tables.find((t) => t.name === e.target.value) ?? null; setTable(to); reread(sheet!.data, options, to) }}>
                  <option value="" disabled={!canCreate}>{canCreate ? '建立一張新表' : '請選一張表'}</option>
                  {homes.map((t) => <option key={t.name}>{t.name}</option>)}
                </select>
              </label>
            )}
            {!table && canCreate && <label>表格名稱<input value={name} required onChange={(e) => { setName(e.target.value); setChecked(null) }} /></label>}
            {twin && canCreate && (
              <div className="notice warn" role="status">
                <strong>已經有「{twin.name}」這張表格。</strong>要放進去嗎？不要的話，請換一個名稱。
                <div className="inline"><button type="button" className="primary" onClick={() => { setTable(twin); reread(sheet!.data, options, twin) }}>放進「{twin.name}」</button></div>
              </div>
            )}
            {!table && !twin && canCreate && <SimilarNote db={db} alike={alike} rows={found?.rows} onLeave={onClose} onUse={(to) => { setTable(to); reread(sheet!.data, options, to) }} />}
            {file.parts.length > 1 && (
              <label>這張工作表有 {file.parts.length} 份表格，選擇要匯入的一份
                <select value={file.part} disabled={busy} onChange={(e) => reread(sheet!.data, { part: Number(e.target.value) })}>
                  {file.parts.map((p, i) => <option key={i} value={i}>{p}</option>)}
                </select>
              </label>
            )}
            {!checked?.merge && setup}
            {!table && !twin && canCreate && <Audience db={db} manager={manager} stage={stage} onChange={setStage} />}
            {sheet!.data.uncalculated > 0 && (
              <div className="notice warn" role="status">
                <strong>有 {sheet!.data.uncalculated.toLocaleString()} 格公式沒有存下結果</strong>，會是空白。用 Excel 打開並儲存一次就好。
              </div>
            )}
            {flat.length > 0 && <div className="notice warn" role="status"><strong>{flat.map((h) => `「${h}」`).join('、')}裡的圖片不會放進去</strong>，因為{table ? '選的不是圖片欄位' : '類型不是「圖片」'}。</div>}
            {checked && [...swap.values()].some((v) => !v) && <div className="notice warn" role="status"><strong>有 {[...swap.values()].filter((v) => !v).length.toLocaleString()} 張圖片打不開</strong>，那幾格會是空白。</div>}
            {duplicate && <p className="error" role="alert">有兩欄匯入到同一個欄位，請只保留一欄。</p>}
            {covered.length > 0 && <div className="notice warn" role="status"><strong>檔案裡的{covered.map((f) => `「${f.name}」`).join('、')}不會放進去</strong>，因為內容遮住了，你不能修改。</div>}
            {left.length > 0 && (
              <div className="notice warn" role="status">
                <strong>檔案裡的{left.slice(0, 5).map((l) => `「${l.name}」`).join('、')}{left.length > 5 && `等 ${left.length} 欄`}不會放進去</strong>，因為還沒有選要放到「{table!.name}」的哪一欄。
                {addable.length > 0 && <div className="inline"><button type="button" disabled={busy} onClick={adding.run}>{adding.busy ? '加欄位中…' : `在「${table!.name}」加上${addable.length > 1 ? `這 ${addable.length} 欄` : `「${addable[0]!.name}」`}`}</button></div>}
              </div>
            )}
            {changed.length > 0 && (
              <div className="notice warn" role="alert" ref={(e) => { e?.scrollIntoView({ block: 'nearest' }) }}>
                <strong>你看過之後，有 {changed.length.toLocaleString()} 筆被別人改了，所以還沒有寫入：</strong>{changed.slice(0, 10).map((at) => `「${dated!.rows[at]?.[targets.indexOf(match)] || `第 ${at + 1} 筆`}」`).join('、')}{changed.length > 10 && '…'}。請再看一次。
              </div>
            )}
            {checked?.existing && (
              <div className="notice warn" role="status" data-first>
                <strong>檔案裡有 {checked.existing.count.toLocaleString()} 筆{checked.existing.field ? `的「${checked.existing.field}」` : '，整筆的內容都'}已經在表格裡。</strong>直接匯入會變成兩份。{!checked.existing.field && '沒有一欄能認出是哪一筆，所以不能更新。'}
              </div>
            )}
            {match && table && (
              <label>用哪個欄位找出同一筆
                <select value={match} disabled={busy} onChange={(e) => check.run(e.target.value)}>
                  {writable.filter((f) => targets.includes(f.name) && canMatch(f)).map((f) => <option key={f.name}>{f.name}</option>)}
                  <option value="">不更新，全部新增</option>
                </select>
              </label>
            )}
            {checked?.merge && (
              <div className="outcome" role="status" data-first>
                <Differences same={checked.merge.same} changed={checked.merge.updated} listOnly={checked.merge.added} tableOnly={checked.merge.untouched} use={use} onUse={setUse} note="看完就好，什麼都不會改" />
                {looking && <Names title="只在表格裡的" names={checked.merge.untouchedNames} total={checked.merge.untouched} />}
              </div>
            )}
            {checked?.merge && table && (
              <MergeList looking={looking} table={table} match={match} merge={checked.merge} skip={skip} onSkip={setSkip}
                cell={(at, field) => placedCell(dated!.rows[at]?.[targets.indexOf(field)] ?? '', targets.indexOf(field))} />
            )}
            {checked?.newNames && !looking && <NewNamesNote list={checked.newNames} add={addNames} onAdd={(add) => { setAddNames(add); check.run(match, add) }} />}
            {checked && (checked.blanked > 0 ? (
              <div className="notice warn" role="status" data-first>
                <strong>有 {checked.blanked.toLocaleString()} 格不符合欄位類型</strong>，匯入後會變成空白，例如：
                <ul>{checked.samples.map((s, i) => <li key={i}>第 {s.row} 筆的「{s.field}」：{s.value}</li>)}</ul>
              </div>
            ) : !checked.merge && !checked.existing && <div className="notice" role="status" data-first>✓ 檢查完成，{checked.rows.toLocaleString()} 筆都可以匯入。按下面的「匯入 {checked.rows.toLocaleString()} 筆」才會真的放進去。</div>)}
            {checked?.merge && !looking && (
              <details>
                <summary>哪些不會動</summary>
                <ul>
                  {checked.merge.untouched > 0 && <li>不在檔案裡的 {checked.merge.untouched.toLocaleString()} 筆：{checked.merge.untouchedNames.join('、')}{checked.merge.untouched > checked.merge.untouchedNames.length && '…'}</li>}
                  {checked.merge.repeated && <li>檔案裡有 {checked.merge.repeated.toLocaleString()} 筆和前面的整筆都一樣，只算一次。</li>}
                  <li>檔案裡空白的格子，會保留表格原本的內容。</li>
                  {checked.merge.kept > 0 && <li>有 {checked.merge.kept.toLocaleString()} 格不符合欄位類型，也會保留原本的內容。</li>}
                </ul>
              </details>
            )}
            {checked?.merge && setup}
          </>
        )}
        {file && unready && <p className="hint" role="status">{unready}</p>}
        {error && <p key={error} className="error" role="alert" ref={(e) => { e?.scrollIntoView({ block: 'end' }) }}>{error}</p>}
        <div className="actions stay">
          <button type="button" onClick={onClose}>取消</button>
          {!file ? null
            : !checked ? <button className="primary" disabled={busy || nothing || !!duplicate || !!twin || !table && !canCreate || !!unready}>{check.busy ? working || '檢查中…' : '檢查'}</button>
              : looking ? <button className="primary">核對完了，關閉</button> : <button className={checked.blanked ? 'danger' : checked.existing ? '' : 'primary'} disabled={busy || (checked.merge && checked.merge.updated + checked.merge.added <= skip.length)}>
                {commit.busy ? working || '匯入中…' : checked.merge ? (skip.length ? `更新表格，跳過 ${skip.length.toLocaleString()} 筆` : '更新表格') : `${checked.existing ? '仍然全部新增，' : '匯入 '}${checked.rows.toLocaleString()} 筆${checked.blanked ? `，清空 ${checked.blanked.toLocaleString()} 格` : ''}`}
              </button>}
          {/* 直接新增會重複，所以更新才是主要的按鈕，而且一定看得到。 */}
          {checked?.existing?.field && <button type="button" className="primary" disabled={busy} onClick={() => check.run(checked.existing!.field!)}>更新原有的資料</button>}
        </div>
      </form>
    </Dialog>
  )
}

/** 讀出來的樣子：對照 Excel 看前幾筆與最後一筆，最容易發現讀錯。 */
function Preview({ header, rows }: { header: string[]; rows: string[][] }) {
  const [all, setAll] = useState(false)
  if (!rows.length) return null
  const few = rows.length <= FIRST_ROWS + 2, first = few || all ? rows.slice(0, 200) : rows.slice(0, FIRST_ROWS)
  const line = (r: string[], i: number) => <tr key={i}><th scope="row">{(i + 1).toLocaleString()}</th>{r.map((v, c) => <td key={c}>{refHash(v) ? <TextOrPicture text={v} title={`${r.find((x) => x && !refHash(x)) ?? ''}：${header[c]}`} /> : v.length > 40 ? `${v.slice(0, 40)}…` : v}</td>)}</tr>
  return (
    <section className="read-preview" aria-label="讀出來的樣子">
      <strong>讀到 {rows.length.toLocaleString()} 筆、{header.length.toLocaleString()} 欄</strong>
      <div className="paste-table" tabIndex={0}>
        <table>
          <thead><tr><th aria-label="第幾筆" />{header.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
          <tbody>
            {first.map(line)}
            {!few && !all && <tr><td className="between" colSpan={header.length + 1}>⋯ <button type="button" className="link" onClick={() => setAll(true)}>看{rows.length > 200 ? '前 200' : `全部 ${rows.length.toLocaleString()}`} 筆</button></td></tr>}
            {first.length < rows.length && line(rows.at(-1)!, rows.length - 1)}
          </tbody>
        </table>
      </div>
    </section>
  )
}
