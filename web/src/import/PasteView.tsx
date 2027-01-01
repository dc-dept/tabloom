import { useEffect, useMemo, useRef, useState } from 'react'
import { columnOf, useSamples } from '../table/samples.ts'
import { fieldNames, kindsForNew, normalizeCell } from '../../../shared/import/csv.ts'
import { fillIn, GOOD_FIT, planRow, readPasted, type Choice, type Plan, type RowState } from '../../../shared/import/match.ts'
import { explainColumn, type Guess, type Note } from '../../../shared/import/tidy.ts'
import { groupBy } from '../../../shared/table/spread.ts'
import { canMatch, isBorrowed, splitMulti, type CompareResult, type Condition, type DatabaseContents, type EditableKind, type Field, type Row, type Table, type TableMatch } from '../../../shared/types.ts'
import { widen } from './widen.ts'
import { clock, useApi } from '../api.ts'
import { sentText } from '../access/Gate.tsx'
import { NewNamesNote } from '../care/Advice.tsx'
import { Audience, FIRST, stageBody, type NewStage } from '../access/Audience.tsx'
import { useAction } from '../ui/dialogs.tsx'
import { EDITABLE, KINDS } from '../../../shared/table/kinds.ts'
import { display, personName, rowTitle } from '../ui/format.ts'
import { arrive, recordFor } from '../row/history.ts'
import { useDoubts } from './Doubts.tsx'
import { ReadNotes } from './ReadNotes.tsx'
import { canTally, useTally } from '../row/Tally.tsx'
import { DONE, MEASURED } from '../ui/names.ts'
import { assign, byKind, codeAt, codeFor, isSerialName, numberedOf, used as usedUp } from '../row/serial.ts'
import { SimilarNote, useSimilar } from '../table/Similar.tsx'
import { copyToClipboard, FilePick, Hint } from '../ui/ui.tsx'
import { asPasted, SHEET_TYPES } from './ImportDialog.tsx'
import { Differences, Names, Unlike } from './Differences.tsx'
import { useDoing } from '../platform/usage.ts'

/** 複製給管理者的話，不顯示在畫面上。 */
const ASK_TABLE = '想請你幫忙：請在 tabloom 按「＋ 新增表格」，選「貼上資料」，貼上下面的內容，建立一張新表。'

const MAX_ROWS = 1000
/** 先畫出這麼多筆；要決定的一定會列出來。 */
const SHOWN = 200
/** 表格更大時不逐筆核對名單上少了誰。 */
const MOST = 5000
const STATE: Record<RowState, string> = { add: '新增', update: '修改', same: '一樣，略過', ask: '要你決定', repeat: '重複，略過', skip: '不寫入' }

const writable = (t: Table) => t.can.insert && t.can.update

/** 貼上的內容是怎麼整理的。 */
interface About { notes: Note[]; keep: Guess[]; onKeep: (keep: Guess[]) => void }
interface Data { head: string[] | null; rows: string[][]; tables: TableMatch[] }

/** 編出來的清單，還沒有資料的人先用它走一遍。日期接著今天算，試「快到時提醒我」才看得到結果。 */
const soon = (days: number) => { const d = new Date(); d.setDate(d.getDate() + days); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('/') }
const EXAMPLE = `設備\t類別\t存放地點\t保管人\t下次保養日
投影機 A\t影音\t3 樓櫃子\t林小姐\t${soon(3)}
投影機 B\t影音\t1 樓會議室\t林小姐\t${soon(40)}
筆電 07\t電腦\t資訊室\t陳先生\t${soon(75)}
相機\t影音\t1 樓總務\t黃小姐\t${soon(6)}
標籤機\t文具\t2 樓櫃子\t吳先生\t${soon(120)}`

/** 貼上任何內容：建議放進哪張表、比對已有的資料，確認後才寫入。 */
export function PasteView({ db, manager, contents, from, example = false, check = false, here = false, initial = '', onFiles, onClose, onDone, reload }: {
  db: string; /** 自己就是管理者時是 null。 */ manager: string | null; contents: DatabaseContents; from: string | null; example?: boolean; /** 一開始就選「只核對」。 */ check?: boolean; /** 從這張表的選單進來，就和這張表比。 */ here?: boolean; /** 在表格上直接按 Ctrl+V 帶過來的內容。 */ initial?: string; /** 選了整個檔案，改走匯入。 */ onFiles: (files: File[]) => void; onClose: () => void
  onDone: (table: string, created: boolean, /** 打開後只列出這些。 */ condition?: Condition) => Promise<void>; reload: () => Promise<void>
}) {
  const api = useApi()
  const [text, setText] = useState(example ? EXAMPLE : initial)
  const [headed, setHeaded] = useState<boolean | undefined>()
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  // null 是建立新表。
  const [target, setTarget] = useState<string | null>(null)
  // 改了貼上的內容，選好的人也要留著。
  const [stage, setStage] = useState<NewStage>(FIRST)
  // 使用者不要的整理。
  const [keep, setKeep] = useState<Guess[]>([])
  const pasted = useMemo(() => readPasted(text, { keep }), [text, keep])
  useDoing('import')
  const rows = pasted && 'rows' in pasted ? pasted.rows : null
  const head = pasted && 'rows' in pasted && pasted.headed || headed

  // 範例一律建立新表，不混進真的資料。
  const trying = text === EXAMPLE && contents.canCreateTables
  useEffect(() => {
    setData(null)
    setError('')
    if (!rows) return
    if (rows.length > MAX_ROWS) return setError(`一次最多貼上 ${MAX_ROWS.toLocaleString()} 列，這裡有 ${rows.length.toLocaleString()} 列。請改用「匯入 Excel 或 CSV」。`)
    if (rows[0]!.length > 200) return setError('一次最多貼上 200 欄。')
    const abort = new AbortController()
    const timer = setTimeout(() => {
      api.match(rows, head, abort.signal).then((found) => {
        // 分數差不多時，優先放進剛才在看的表。
        const near = (t: TableMatch) => t.score + (t.table === from ? 0.05 : 0)
        // 貼報名表時，梯次那張表只對得上一欄，報名那張三欄都放得進去：放得下比較多欄的先。
        const holds = (a: TableMatch, b: TableMatch) => a.map.every((f, i) => !f || b.map[i]) && b.map.some((f, i) => f && !a.map[i])
        const score = (t: TableMatch) => Math.min(near(t), ...found.tables.filter((u) => u.score >= GOOD_FIT && holds(t, u)).map((u) => near(u) - 0.01))
        const tables = found.tables.toSorted((a, b) => score(b) - score(a))
        const best = tables.find((t) => t.score >= GOOD_FIT && writable(contents.tables.find((x) => x.name === t.table)!))
        setData({ head: found.headed ? rows[0]! : null, rows: found.headed ? rows.slice(1) : rows, tables })
        setTarget(trying ? null : here ? from : best?.table ?? null)
      }, (e: Error) => { if (!abort.signal.aborted) setError(e.message) })
    }, 200)
    return () => { clearTimeout(timer); abort.abort() }
  }, [api, rows, head])

  // 貼上後游標在最後面，寬的內容會捲到右邊，看起來像少了字。
  const source = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { if (source.current && text.includes('\n')) requestAnimationFrame(() => source.current?.scrollTo({ left: 0, top: 0 })) }, [data])

  const table = contents.tables.find((t) => t.name === target)
  const takesFiles = here ? contents.tables.some((t) => t.name === from && writable(t)) : contents.canCreateTables || contents.tables.some(writable)
  const [over, setOver] = useState(false)
  const [name, setName] = useState('')
  /** 乾淨的小檔案和貼上的一樣，直接在這裡比；其他的要先選工作表、看怎麼整理，走匯入。 */
  const pick = async (files: File[]) => {
    const mine = here && files.length === 1 && contents.tables.find((t) => t.name === from)
    const read = mine ? await asPasted(files[0]!, mine, MAX_ROWS) : null
    if (read === null) return onFiles(files)
    setName(files[0]!.name); setText(read); setHeaded(undefined); setKeep([])
  }
  const take = (list: FileList) => {
    const files = [...list].filter((f) => SHEET_TYPES.split(',').some((t) => f.name.toLowerCase().endsWith(t)))
    if (files.length) void pick(files)
    else setError('這裡只收 Excel 或 CSV 檔。')
  }
  const files = (e: { types: readonly string[] }) => takesFiles && e.types.includes('Files')
  const about = { notes: pasted && 'rows' in pasted && pasted.notes || [], keep, onKeep: setKeep }
  return (
    <section className="paste" aria-label="貼上資料" data-over={over || undefined}
      onDragOver={(e) => { if (files(e.dataTransfer)) { e.preventDefault(); setOver(true) } }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false) }}
      onDrop={(e) => { if (files(e.dataTransfer)) { e.preventDefault(); setOver(false); take(e.dataTransfer.files) } }}
      // 從 Excel 複製的格子有時也附一張圖，有文字就當成貼上內容。
      onPaste={(e) => { if (files(e.clipboardData) && !e.clipboardData.types.includes('text/plain')) { e.preventDefault(); take(e.clipboardData.files) } }}>
      <header className="table-head">
        <h1>{here ? `匯入、核對「${from}」` : '貼上資料'}</h1>
        <Hint>{here ? '先看差在哪裡，再決定只核對還是更新。' : '按下寫入之前，表格裡的資料都不會改。'}</Hint>
      </header>
      <div className="paste-body">
        <div className="paste-source">
          {takesFiles && !text && <div className="paste-file"><strong>有 Excel 或 CSV 檔</strong><FilePick accept={SHEET_TYPES} onPick={(f) => void pick([f])} onMany={contents.canCreateTables && !here ? onFiles : undefined} /></div>}
          <label htmlFor="pasted">{takesFiles && !text ? '或貼上內容' : name ? `「${name}」的內容` : '你貼的內容'}</label>
          <textarea id="pasted" autoFocus spellCheck={false} wrap={text.includes('\t') ? 'off' : 'soft'} value={text} ref={source}
            placeholder="從 Excel、網頁或其他地方複製，再貼到這裡" onChange={(e) => { setText(e.target.value); if (!e.target.value) setName(''); setHeaded(undefined); setKeep([]) }} />
          {data && rows && !(pasted && 'headed' in pasted) && rows.length > 1 && (
            <label className="toggle"><input type="checkbox" checked={data.head !== null} onChange={(e) => setHeaded(e.target.checked)} />第一列是欄位名稱</label>
          )}
        </div>
        {data && data.rows.length > 0 ? (
          <div className="paste-result">
            {here ? null : trying ? <p className="paste-example notice">這是編出來的範例，可以放心試。按「建立」就會多一張表；試完按表格名稱旁的「⋯」，選「刪除表格」。</p>
              : <Destination data={data} contents={contents} target={target} onPick={setTarget} />}
            {table ? <Compare check={check} here={here} key={`${table.name} ${text} ${keep} ${data.head !== null}`} db={db} table={table} data={data} about={about} onClose={onClose} onDone={onDone} reload={reload} />
              : contents.canCreateTables ? <Create onUse={trying ? undefined : setTarget} tables={contents.tables} key={`${text} ${keep} ${data.head !== null}`} db={db} manager={manager} stage={stage} onStage={setStage} initial={trying ? freeName('範例：設備清單', contents) : pasted && 'rows' in pasted && pasted.title ? freeName(pasted.title, contents) : ''} data={data} about={about} onClose={onClose} onDone={(name, count) => { arrive(db, name, null, `已建立「${name}」，放入 ${count.toLocaleString()} 筆${stage.draft ? '，先是草稿，只有你看得到' : stage.hidden.length ? `，${stage.hidden.length > 3 ? `${stage.hidden.length} 位同事` : stage.hidden.map((m) => m.email).join('、')} 看不到` : ''}`); return onDone(name, true) }} />
                : (
                  <>
                    <div className="paste-scroll">
                      <div className="notice warn" role="status">
                        <strong>要先有一張新表，你不能自己建立。</strong>
                        {manager ? `請管理者（${manager}）幫你建。` : '請資料庫管理者開放建立表格的權限。'}
                        <p><button onClick={() => { if (copyToClipboard(`${ASK_TABLE}\n\n${text}`)) setCopied(true) }}>{copied ? '已複製，貼給管理者就好' : '複製要傳給管理者的內容'}</button></p>
                      </div>
                    </div>
                    <Foot onClose={onClose} message={data.tables.some((t) => writable(contents.tables.find((x) => x.name === t.table)!)) ? '其實有合適的表時，也可以按上面的「放進別的表」。' : ''} />
                  </>
                )}
          </div>
        ) : (
          <div className="paste-result">
            <div className="paste-scroll">
              {error ? <p className="error" role="alert">{error}</p>
                : pasted && 'text' in pasted ? (
                  <div className="notice warn" role="status"><strong>分不出每一格是什麼。</strong>請一行一筆，每一格用逗號或空格隔開。</div>
                ) : data ? <Hint>只有欄位名稱，沒有資料。</Hint>
                  : <Hint>{text.trim() ? '讀取中…' : here ? `${takesFiles ? '貼上或選檔案' : '貼上名單'}後，這裡會列出哪些一樣、哪些不同。` : '貼上或選檔案後，這裡會列出適合放進哪張表，以及哪些是新的、哪些已經有了。'}</Hint>}
              {!text && contents.canCreateTables && <p>手邊沒有清單？<button className="link" onClick={() => setText(EXAMPLE)}>用範例試一次</button></p>}
            </div>
            <Foot onClose={onClose} />
          </div>
        )}
      </div>
    </section>
  )
}

/** 還沒有人用的表格名稱。 */
function freeName(name: string, { tables }: DatabaseContents) {
  let free = name
  for (let n = 2; tables.some((t) => t.name === free); n++) free = `${name} ${n}`
  return free
}

function Foot({ message, close = '取消', onClose, children }: { message?: React.ReactNode; close?: string; onClose: () => void; children?: React.ReactNode }) {
  return <footer className="paste-foot"><span className="hint">{message}</span><button type="button" onClick={onClose}>{close}</button>{children}</footer>
}

function Destination({ data, contents, target, onPick }: { data: Data; contents: DatabaseContents; target: string | null; onPick: (table: string | null) => void }) {
  const [all, setAll] = useState(false)
  const good = data.tables.filter((t) => t.score >= GOOD_FIT)
  const close = good.filter((t) => t.score > good[0]!.score - 0.1).slice(0, 3)
  const listed = all ? data.tables : data.tables.filter((t) => close.includes(t) || t.table === target)
  const locked = (name: string) => !writable(contents.tables.find((t) => t.name === name)!)
  return (
    <section className="destination">
      <h2>{target !== null && !good.some((t) => t.table === target) ? `放進「${target}」`
        : !good.length ? (contents.canCreateTables ? '建立一張新表' : '現有的表都不太適合')
        : target === null ? '建立一張新表' : close.length > 1 ? '有幾張表都適合，要放進哪一張？' : `建議放進「${good[0]!.table}」`}</h2>
      <div className="destinations">
        {listed.map((t) => {
          const n = t.map.filter(Boolean).length
          return (
            <button key={t.table} aria-pressed={t.table === target} disabled={locked(t.table)} onClick={() => onPick(t.table)}>
              <strong>{t.table}</strong>
              <span className="hint ellipsis">{contents.tables.find((x) => x.name === t.table)!.fields.filter((f) => !(f.primaryKey && f.readonly)).map((f) => f.name).join('、')}</span>
              <span>{locked(t.table) ? '你不能修改這張表' : n ? `${n} 欄對得上${t.known ? `，約 ${t.known} 筆已經在表裡` : ''}` : '沒有對得上的欄位'}</span>
            </button>
          )
        })}
        {contents.canCreateTables && (
          <button aria-pressed={target === null} onClick={() => onPick(null)}><strong>建立新表</strong><span className="hint">{good.length ? '和現有的表不是同一種資料時' : '現有的表都不適合時'}</span></button>
        )}
      </div>
      {!all && <button className="link" onClick={() => setAll(true)}>放進別的表</button>}
    </section>
  )
}

function Create({ onUse, tables, db, manager, stage, onStage, initial, data, about, onClose, onDone }: { /** 改放進現有的那張；範例不提醒，所以沒有。 */ onUse?: (table: string) => void; tables: Table[]; about: About; db: string; manager: string | null; stage: NewStage; onStage: (stage: NewStage) => void; initial: string; data: Data; onClose: () => void; onDone: (name: string, count: number) => Promise<void> }) {
  const api = useApi()
  const [name, setName] = useState(initial)
  const [names, setNames] = useState(() => fieldNames(data.head ?? data.rows[0]!.map((_, i) => `欄位 ${i + 1}`)))
  const [kinds, setKinds] = useState<EditableKind[]>(() => kindsForNew(names, data.rows))
  const { rows, note } = useDoubts(names, kinds, data.rows)
  // 有一欄打的都是另一張表裡的名稱或編號：先說建好後會接起來，不然會以為只能各記各的。
  const joined = (m: (typeof data.tables)[number], at: number, by: string, count: number) => {
    const t = tables.find((x) => x.name === m.table)
    // 打的是編號時，接起來以後那一格就會寫出名稱。
    const coded = by !== t?.labelField
    // 同一個名稱出現好幾次（好幾個人都訂影印紙），就不是同一種清單，只是剛好有同名的欄位。編號不會剛好一樣，不必看有沒有重複。
    const other = at >= 0 && m.map.filter(Boolean).length * 2 <= names.length && (coded || new Set(data.rows.map((r) => r[at])).size < data.rows.length)
    // 名稱一樣的不帶過來：價目表的「單位」是支、包，這裡的可能是部門。
    const shows = t?.fields.filter((f) => f.name !== t.labelField && f.name !== by && !f.primaryKey && !f.lookup && !names.includes(f.name)).map((f) => f.name).slice(0, 2) ?? []
    // 打的編號也留著看得到，不然接起來以後只剩名稱。
    const brought = coded ? [by, ...shows.slice(0, 1)] : shows, more = [...(coded && t?.labelField ? [t.labelField] : []), ...(coded ? shows.slice(0, 1) : shows)].map((n) => `「${n}」`).join('、')
    return t?.labelField && at >= 0 && more && count * 2 >= data.rows.length && (m.map.filter(Boolean).length <= 1 || other) ? [{ at, field: names[at]!, table: t.name, shows: brought, more, coded, all: count >= data.rows.length }] : []
  }
  const named = data.tables.flatMap((m) => { const label = tables.find((x) => x.name === m.table)?.labelField; return label ? joined(m, m.map.indexOf(label), label, m.known) : [] }).slice(0, 1)
  // 編號可以有好幾欄（料件結構的上層與下層）；同一欄只接一張表。
  const known = [...named, ...data.tables.flatMap((m) => m.codes.flatMap((c) => joined(m, c.at, c.field, c.known)))]
    .filter((k, i, all) => all.findIndex((x) => x.at === k.at) === i)
    // 兩欄都連到同一張表時只帶出編號，免得分不出庫存是誰的。
    .map((k, _, all) => (k.coded && all.some((x) => x !== k && x.table === k.table) ? { ...k, shows: k.shows.slice(0, 1), more: k.more.split('、')[0]! } : k))
  // 名稱都對得上就直接接起來；有對不上的，等建好後再一個一個看。
  const alike = useSimilar({ name, fields: data.head ? names : [], rows: data.rows.length, matches: data.tables }, tables, !!onUse)
  const [joins, setJoins] = useState<Record<number, boolean>>({}), willJoin = (k: (typeof known)[number]) => joins[k.at] ?? k.all
  const joining = known.filter(willJoin)
  /** 說法一樣的寫成一句：「上層」「下層」裡的編號都在「料件」。 */
  const notes = [...groupBy(known, (k) => JSON.stringify([k.table, k.coded, k.all, willJoin(k), k.more])).values()]
  const { error, busy, run } = useAction(async () => {
    const made = await api.importTable({ name, fields: names, kinds: joining.reduce((all, k) => all.with(k.at, 'text'), kinds), rows, ...stageBody(stage), check: false, acceptLoss: 0, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone })
    // 接不起來時資料已經放好了，之後表格上方會再問一次。
    for (const k of joining) await api.connect(made.table, k.field, { to: k.table, add: true, acceptLoss: 0, same: [], many: false }).then(() => api.setLookups(made.table, k.field, k.shows)).catch(() => {})
    await onDone(made.table, rows.length)
  }, () => {})
  return (
    <>
      <div className="paste-scroll">
        <label className="new-name">新表的名稱<input value={name} placeholder="例如：活動報名" onChange={(e) => setName(e.target.value)} /></label>
        <SimilarNote db={db} alike={alike} rows={data.rows.length} onUse={(t) => onUse!(t.name)} onLeave={onClose} />
        <Audience db={db} manager={manager} stage={stage} onChange={onStage} />
        {notes.map(([k, ...more]) => k && <Hint key={k.at} className="notice" role="note">{[k, ...more].map((x) => `「${x.field}」`).join('')}裡的{k.coded ? '編號' : '名稱'}{k.all ? '都' : '大多'}在「{k.table}」這張表，{willJoin(k) ? '建好就會接起來' : '建好後可以接起來'}。直接看到{k.more}，不用重抄。</Hint>)}
        <ReadNotes {...about} notes={[...about.notes, ...names.flatMap((n, i) => explainColumn(n, data.rows.map((r) => r[i]!), kinds[i]!))]} />
        {note}
        <div className="paste-table">
          <table>
            <thead><tr>{names.map((n, i) => { const k = known.find((x) => x.at === i); return (
              <th key={i}>
                <input aria-label={`第 ${i + 1} 欄的名稱`} value={n} onChange={(e) => setNames(names.with(i, e.target.value))} />
                <select aria-label={`「${n}」的類型`} value={k && willJoin(k) ? 'join' : kinds[i]} onChange={(e) => { const to = e.target.value; if (k) setJoins({ ...joins, [i]: to === 'join' }); setKinds(kinds.with(i, to === 'join' ? 'text' : to as EditableKind)) }}>
                  {k && <option value="join">從「{k.table}」挑選</option>}
                  {EDITABLE.filter((k) => k !== 'link' && k !== 'links').map((k) => <option key={k} value={k}>{KINDS[k].label}</option>)}
                </select>
              </th>
            ) })}</tr></thead>
            <tbody>{rows.slice(0, SHOWN).map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
          </table>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
      </div>
      <Foot onClose={onClose} message={name.trim() ? '' : '請先輸入新表的名稱。'}>
        {name.trim() || busy ? <button className="primary" disabled={busy || names.some((n) => !n.trim())} onClick={run}>建立並放入 {rows.length.toLocaleString()} 筆</button>
          : <button className="primary" onClick={() => { const box = document.querySelector<HTMLInputElement>('.new-name input'); box?.scrollIntoView({ block: 'center' }); box?.focus() }}>先取個名稱，再放入 {rows.length.toLocaleString()} 筆</button>}
      </Foot>
    </>
  )
}

function Compare({ check, here, db, table, data, about, onClose, onDone, reload }: {
  check: boolean; here: boolean; about: About; db: string; table: Table; data: Data; onClose: () => void; onDone: (table: string, created: boolean, /** 打開後只列出這些。 */ condition?: Condition) => Promise<void>; reload: () => Promise<void>
}) {
  const api = useApi()
  const [map, setMap] = useState(() => data.tables.find((t) => t.table === table.name)!.map)
  const [cells, setCells] = useState(data.rows)
  // undefined 是由 tabloom 判斷。
  const [key, setKey] = useState<string[] | undefined>()
  const [found, setFound] = useState<CompareResult | null>(null)
  const [choices, setChoices] = useState<Record<number, Choice | undefined>>({})
  const [addOptions, setAddOptions] = useState(true)
  const [addNames, setAddNames] = useState(true)
  // 整份名單裡大多沒變時，先只列出有變動的。
  const [only, setMoving] = useState<boolean | null>(null)
  const [all, setAll] = useState(false)
  const [failed, setFailed] = useState('')

  const fields = table.fields.filter((f) => map.includes(f.name))
  const columns = fields.map((f) => map.indexOf(f.name))
  const names = fields.map((f) => f.name).join('\n')
  const samples = useSamples(table)
  const { rows: picked, notes: dated } = useMemo(() => fillIn(cells.map((r) => columns.map((c) => r[c]!)), fields.map((f) => ({ name: f.name, kind: f.kind, old: columnOf(samples, f.name) }))), [cells, map, samples])
  useEffect(() => {
    setFailed('')
    if (!names) return setFound(null)
    if (!samples) return
    const abort = new AbortController()
    api.compare(table.name, names.split('\n'), picked, key, abort.signal).then(setFound, (e: Error) => { if (!abort.signal.aborted) setFailed(e.message) })
    return () => abort.abort()
    // table 會在重新載入結構後更新，例如加了選項。
  }, [api, table, picked, names, key])

  const extendable = (f: Field) => (f.kind === 'select' || f.kind === 'multi') && !f.fixedOptions && table.can.alter
  const accepts = (c: number) => addOptions && !!fields[c] && extendable(fields[c])
  // 剛改了欄位對應、還沒比對完時，先不畫舊的結果。
  const ready = found && found.rows.length === picked.length && found.rows.every((r) => r.values.length === fields.length) ? found : null
  const takes = (i: number, c: number) => accepts(c) || (addNames && ready!.rows[i]!.fresh.includes(c))
  const asGiven: Plan[] = ready ? ready.rows.map((r, i) => planRow(r, fields, ready.key, choices[i], (c) => takes(i, c), table.labelField)) : []
  /** 兩邊不一樣時留原本的那幾欄；原本空白的照樣補上。 */
  const [held, setHeld] = useState<ReadonlySet<string>>(new Set())
  const covers = (p: Plan, c: number) => { const was = p.target?.values[fields[c]!.name]; return p.state === 'update' && was !== null && was !== undefined && was !== '' && was !== false }
  const plans = asGiven.map((p): Plan => {
    const changes = p.changes.filter((c) => !(held.has(fields[c]!.name) && covers(p, c)))
    return changes.length === p.changes.length ? p : { ...p, changes, state: changes.length ? p.state : 'same' }
  })
  const count = (s: RowState) => plans.filter((p) => p.state === s).length
  const used = (i: number) => plans[i]!.state === 'add' || plans[i]!.state === 'update'

  const newOptions = fields.map((f, c) => (!ready || !extendable(f) ? [] : [...new Set(ready.rows.flatMap((r, i) => (r.bad.includes(c) && plans[i]!.state !== 'skip'
    ? splitMulti(normalizeCell(picked[i]![c]!, f.kind)).filter((o) => !f.options!.includes(o)) : [])))]))
  const wrong = ready ? ready.rows.flatMap((r, i) => (used(i) ? r.bad.filter((c) => !takes(i, c) && !(r.fresh.includes(c))) : [])).length : 0

  const { error, busy, run } = useAction(async () => {
    const extra = addOptions ? newOptions.map((_, c) => [...new Set(ready!.rows.flatMap((r, i) => (used(i) && plans[i]!.changes.includes(c) && r.bad.includes(c)
      ? newOptions[c]!.filter((o) => splitMulti(normalizeCell(picked[i]![c]!, fields[c]!.kind)).includes(o)) : [])))]) : []
    for (const [c, list] of extra.entries()) {
      const f = fields[c]!
      if (list.length) await api.changeField(table.name, f.name, { options: [...f.options!.map((o) => ({ name: o, was: o })), ...list.map((name) => ({ name }))] })
    }
    const order = [...plans.keys()].filter((i) => plans[i]!.state === 'update').concat([...plans.keys()].filter((i) => plans[i]!.state === 'add'))
    const updates = order.filter((i) => plans[i]!.state === 'update')
    const result = await api.merge(table.name, {
      fields: fields.map((f) => f.name),
      ids: updates.map((i) => plans[i]!.target!.id!),
      expect: updates.map((i) => Object.fromEntries(plans[i]!.changes.map((c) => [fields[c]!.name, plans[i]!.target!.values[fields[c]!.name] ?? null]))),
      addNames,
      // 沒有要改的，和看不懂的格子都送空白，伺服器不會動到。
      rows: order.map((i) => picked[i]!.map((v, c) => (plans[i]!.changes.includes(c) ? v : ''))),
    })
    const added = result.undo?.remove?.length ?? 0
    const changed = result.proposed ? result.undo?.update?.length ?? 0 : updates.length - result.skipped
    if (extra.some((l) => l.length)) await reload()
    for (const l of result.linked) recordFor(db, l.table, { remove: l.ids })
    const removed = drop && gone.length ? await api.change(table.name, { remove: gone.map((r) => r.id!) }) : null
    if (marking && !state!.options!.includes(marking)) await api.changeField(table.name, state!.name, { options: [...state!.options!.map((o) => ({ name: o, was: o })), { name: marking }] }).then(reload)
    const noted = marking ? await api.change(table.name, { update: gone.map((r) => ({ id: r.id!, values: { [state!.name]: marking }, expect: { [state!.name]: r.values[state!.name] ?? null } })) }) : null
    // 新增的已經寫進去了，才知道是哪幾筆；復原時會整筆拿掉，不用另外記。
    const news: Row[] = []
    while (added > news.length && (codes && numbering || usual && asUsual)) {
      const { rows } = await api.query(table.name, { match: 'all', filters: [{ field: table.primaryKey!, op: 'oneOf', value: result.undo!.remove!.join('、') }], sorts: [{ field: table.primaryKey!, desc: false }], search: '', offset: news.length, limit: 500 })
      if (!rows.length) break
      news.push(...rows)
    }
    const coding = codes && numbering && news.length ? assign(codes, news) : null
    const codedRows = coding?.codes.length ? (await api.change(table.name, coding.change)).rows : []
    if (usual && asUsual && news.length) await api.change(table.name, { update: news.map((r) => ({ id: r.id!, values: { [usual.field]: usual.value } })) })
    const undo = removed?.undo ? { ...result.undo, restore: removed.undo.restore } : noted?.undo ? { ...result.undo, update: [...result.undo?.update ?? [], ...noted.undo.update ?? []] } : result.undo
    arrive(db, table.name, undo, [result.proposed && sentText(result.proposed, !!(changed || added), table.gate), added && `新增了 ${added.toLocaleString()} 筆${codedRows.length ? `（${codedRows.slice(0, 5).map((r) => `${r.id && coding!.codes.find((c) => c.row.id === r.id) ? nameOf(r) : ''} ${String(r.values[codes!.field])}`).join('、')}${codedRows.length > 5 ? '…' : ''}）` : ''}`, changed && `修改了 ${changed.toLocaleString()} 筆${edited.length ? `（${edited.join('；')}）` : ''}`,
      removed && `刪除了 ${gone.length.toLocaleString()} 筆`, noted && `不在名單上的 ${gone.length.toLocaleString()} 筆改成「${marking}」`, result.skipped && `${result.skipped.toLocaleString()} 筆剛被別人改過，沒有動`,
      left.length && `沒有放進來的：${left.slice(0, 5).join('、')}${left.length > 5 ? ` 等 ${left.length} 筆` : ''}`,
      (counting || made.length > 0) && gone.length > 0 && !drop && !noted && `表裡還有 ${gone.length.toLocaleString()} 筆不在這份名單上：${nameGone(5)}`,
      ...result.linked.map((l) => `也在「${l.table}」加了 ${l.ids.length.toLocaleString()} 筆`)].filter(Boolean).join('，'), made)
    await onDone(table.name, false)
  }, () => {})

  /** 說新的這幾筆是誰；號碼自己就是名稱時，用名單上拿來比對的那一欄。 */
  const nameOf = (r: Row) => { const by = ready?.key[0]; return by && table.labelField && isSerialName(table.labelField) ? display(table.fields.find((f) => f.name === by)!, r) : rowTitle(table, r) }

  // 名單上少了誰：整份名單才看得出來，只貼幾筆時不問。
  const [current, setCurrent] = useState<Row[] | null>(null), changing = asGiven.some((p) => p.state === 'update')
  /** 不在名單上的怎麼辦：不動、把狀態改成別的（例如不續）、刪除。 */
  const [absence, setAbsence] = useState<'keep' | 'mark' | 'drop'>('keep'), [mark, setMark] = useState('')
  const [numbering, setNumbering] = useState(true), [asUsual, setAsUsual] = useState(true)
  const drop = absence === 'drop', state = table.can.update ? table.fields.find((f) => f.kind === 'select' && !f.readonly && /狀態|狀況/.test(f.name)) : undefined
  // 沒數到、沒抄到的不等於不要了，不問要不要刪除。
  const counting = !!data.head?.some((h) => MEASURED.test(h))
  const [big, setBig] = useState(false)
  const removable = table.can.delete && table.restorable
  // 盤點、點名：名單只寫了是哪幾筆，沒有別的內容可以更新。
  const tallies = ready?.key.length === 1 && canTally(table, ready.key[0]!) && ready.rows.some((r) => r.exact && r.matches.length)
  const matched = ready ? ready.rows.filter((r) => r.exact && r.matches.length).length : 0
  // 還有別的內容（新的座位、數到幾個）就是要更新，不只是點名。
  const bare = tallies && fields.length === 1 && !map.some((m, i) => m === null && cells.some((r) => r[i])) && (here ? matched > 0 : matched * 2 >= picked.length && picked.length >= 3)
  const whole = !!ready?.key.length && (bare || (here && tallies) || cells.length >= 5 && (removable || state || tallies))
  const [noting, setNoting] = useState(check)
  const [mode, setMode] = useState<'tally' | 'write' | null>(check ? 'tally' : null)
  useEffect(() => {
    if (!(whole || changing) || current) return
    const abort = new AbortController()
    void (async () => {
      const rows: Row[] = []
      for (;;) {
        const page = await api.query(table.name, { match: 'all', filters: [], sorts: [], search: '', offset: rows.length, limit: 500 }, abort.signal)
        rows.push(...page.rows)
        if (page.total > MOST) return setBig(true)
        if (rows.length >= page.total || !page.rows.length) return setCurrent(rows)
      }
    })().catch(() => { if (!abort.signal.aborted) setBig(true) })
    return () => abort.abort()
  }, [api, table.name, whole || changing, current])
  const listed = new Set(ready?.rows.flatMap((r, i) => [plans[i]!.target?.id, ...r.matches.map((m) => m.id)]))
  const absent = whole && (removable || state) && current ? current.filter((r) => !listed.has(r.id)) : []
  const gone = current && absent.length * 2 < current.length ? absent : []

  const marking = absence === 'mark' && gone.length > 0 ? mark.trim() : ''

  // 每一筆本來都不同的欄位（座位、財產編號），寫進去會不會和別人一樣。
  const alone = fields.map((f) => {
    if (!current || !['text'].includes(f.kind) || f.name === table.labelField || ready?.key.includes(f.name)) return false
    if (table.rules.some((r) => r.kind === 'unique' && r.fields.length === 1 && r.fields[0] === f.name)) return true
    const own = current.map((r) => r.values[f.name]).filter(Boolean)
    return own.length >= 5 && own.length >= current.length * 0.8 && new Set(own).size === own.length
  })
  const clashes = !current ? [] : plans.flatMap((p, i) => (p.state !== 'update' && p.state !== 'add' ? [] : fields.flatMap((f, c) => {
    const value = picked[i]![c]!
    if (!alone[c] || !value || !p.changes.includes(c)) return []
    // 原本那個人也在這份清單上、會搬走，就不算撞到。
    const holder = current.find((r) => r.id !== p.target?.id && r.values[f.name] === value && !plans.some((q) => q.state === 'update' && q.target?.id === r.id && q.changes.includes(c)))
    const twin = plans.findIndex((q, j) => j < i && (q.state === 'update' || q.state === 'add') && picked[j]![c] === value)
    const name = (q: Plan, j: number) => (q.target ? rowTitle(table, q.target) : picked[j]![Math.max(0, fields.findIndex((x) => x.name === table.labelField))]!)
    return holder || twin >= 0 ? [{ at: i, field: f.name, value, who: name(p, i), by: holder ? rowTitle(table, holder) : name(plans[twin]!, twin), now: !!holder }] : []
  })))
  /** 大多是更新，只有一兩筆表裡沒有：多半是寫錯或別人的，先問。 */
  const strangers = plans.flatMap((p, i) => (p.state === 'add' && choices[i] === undefined ? [i] : []))
  const odd = ready?.key.length && strangers.length && strangers.length <= 5 && strangers.length * 5 <= plans.length ? strangers : []
  const skipAll = (list: number[]) => setChoices({ ...choices, ...Object.fromEntries(list.map((i) => [i, 'skip' as const])) })

  const left = plans.flatMap((p, i) => (p.state === 'skip' && choices[i] === 'skip' && ready ? [ready.rows[i]!.matches[0] ? rowTitle(table, ready.rows[i]!.matches[0]!) : picked[i]![Math.max(0, fields.findIndex((f) => f.name === ready.key[0]))]!] : []))
  const nameGone = (most: number) => gone.slice(0, most).map((r) => rowTitle(table, r) + (ready!.key[0] && ready!.key[0] !== table.labelField ? `（${display(table.fields.find((f) => f.name === ready!.key[0])!, r)}）` : '')).join('、') + (gone.length > most ? ' 等' : '')

  const setCell = (row: number, column: number, value: string) => {
    setChoices(({ [row]: _, ...rest }) => rest)
    setCells(cells.with(row, cells[row]!.with(column, value)))
  }
  const choose = (i: number, choice: Choice | undefined) => setChoices({ ...choices, [i]: choice })

  const titleOf = (i: number) => data.head?.[i] ?? `第 ${i + 1} 欄`
  const spare = map.flatMap((m, i) => (m === null && cells.some((r) => r[i]) ? [i] : []))
  /** 認得出是哪一欄，只是內容對這個人遮住了；不必請他選要放哪裡。 */
  const covered = data.head ? spare.filter((i) => table.fields.some((f) => f.kind === 'masked' && f.name === titleOf(i).trim())) : []
  const unused = spare.filter((i) => !covered.includes(i))
  const addable = data.head && table.can.alter ? unused.filter((i) => titleOf(i) && !table.fields.some((f) => f.name === titleOf(i).trim())) : []
  /** 還沒有對到的欄位。 */
  const free = table.fields.filter((f) => !f.readonly && !map.includes(f.name))
  const place = (i: number, next: string | null) => {
    setMap(map.map((x, j) => (j === i ? next : x === next ? null : x)))
    setKey(undefined)
    setChoices({})
  }
  /** 貼的內容沒有寫、每一筆都一樣的，例如狀態都是「進行中」；記下補在第幾欄。 */
  const [constant, setConstant] = useState<{ name: string; at: number }[]>([])
  const fixable = ready && plans.length > 0 && plans.every((p) => p.state === 'add' || p.state === 'skip') ? table.fields.filter((f) => f.kind === 'select' && !f.readonly && f.options!.length > 1 && (constant.some((s) => s.name === f.name) || !map.includes(f.name))).slice(0, 3) : []
  /** 名單上每一筆都要一樣的，例如有效期限都改成明年底。 */
  const common = ready && plans.length > 1 ? table.fields.filter((f) => !f.readonly && !isBorrowed(f) && ['select', 'date', 'text'].includes(f.kind) && !fixable.includes(f) && f.name !== table.labelField && !isSerialName(f.name) && (constant.some((s) => s.name === f.name) || !map.includes(f.name))) : []
  const fill = (f: Field, value: string) => {
    const at = constant.find((s) => s.name === f.name)?.at
    if (at !== undefined) return setCells(cells.map((r) => r.with(at, value)))
    setConstant([...constant, { name: f.name, at: map.length }])
    setCells(cells.map((r) => [...r, value]))
    setMap([...map, f.name])
  }
  const [made, setMade] = useState<string[]>([])
  /** 加好欄位後接著寫入；有要先看過的就停下來。 */
  const [going, setGoing] = useState<'soon' | 'look' | null>(null)
  const adding = useAction(async () => {
    const next = [...map]
    const { names } = await widen(api, table, addable.map((i) => ({ name: titleOf(i), cells: cells.map((r) => r[i]!) })))
    addable.forEach((i, n) => { next[i] = names[n]! })
    await reload()
    setMap(next)
    setMade(addable.map(titleOf))
    setGoing('soon')
  }, () => {})
  const rules = table.rules.flatMap((r) => (r.kind === 'unique' && r.fields.length > 1 && r.fields.every((n) => map.includes(n)) ? [r.fields] : []))
  const keys = [...rules, ...fields.filter((f) => canMatch(f) && f.kind !== 'longtext').map((f) => [f.name])]
  /** 盤點貼回來卻不在帳上的，直接按最亮的按鈕會多出一筆，所以一定要先選。 */
  const asking = count('ask') + (counting ? odd.length : 0)
  /** 只有一個可能的，可以一次回答。 */
  const alike = plans.flatMap((p, i) => (p.state === 'ask' && ready!.rows[i]!.matches.length === 1 ? [i] : []))
  const answer = (to: (i: number) => Choice) => setChoices({ ...choices, ...Object.fromEntries(alike.map((i) => [i, to(i)])) })
  const go = [count('add') && `新增 ${count('add').toLocaleString()} 筆`, count('update') && `修改 ${count('update').toLocaleString()} 筆`, drop && gone.length > 0 && `刪除 ${gone.length.toLocaleString()} 筆`, marking && `${gone.length.toLocaleString()} 筆改成「${marking}」`].filter(Boolean).join('、')
  const touching = (c: number) => plans.filter((p) => p.state === 'update' && p.changes.includes(c))
  const edited = fields.flatMap((f, c) => { const rows = touching(c); return rows.length ? [`「${f.name}」${rows.length.toLocaleString()} 筆${rows.length <= 5 ? `：${rows.map((p) => rowTitle(table, p.target!)).join('、')}` : ''}`] : [] })
  /** 最怕的是原本的內容被蓋掉，所以和補上空白的分開說。 */
  const over = fields.flatMap((f, c) => { const rows = asGiven.filter((p) => p.changes.includes(c) && covers(p, c)); return rows.length ? [{ name: f.name, rows }] : [] })
  // 會蓋掉原本的那幾欄，按之前就列在上面了，不用再停一次。
  /** 新增的還沒有證號、單號：先說會編到幾號，才不會以為漏了。 */
  const coded = count('add') > 0 && current ? table.fields.find((f) => f.kind === 'text' && !f.readonly && !f.primaryKey && !map.includes(f.name) && isSerialName(f.name)) : undefined
  const codes = coded && !table.limit ? numberedOf(current!.toReversed().filter((r) => r.values[coded.name]), coded.name, table.fields, clock().today) : null
  /** 原本幾乎都是同一種狀態時，新增的多半也是；已經結束的那種不算。 */
  const usual = state && !map.includes(state.name) && current && current.length >= 5 && count('add') ? [...byKind(current, (r) => String(r.values[state.name] ?? ''))].filter(([v, l]) => v && !DONE.test(v) && l.length >= current.length * 0.9).map(([value]) => ({ field: state.name, value }))[0] : undefined
  /** 還沒寫入就說得出每一位新的會是幾號；照連結分開編的，寫進去才知道。 */
  const coming = !codes || codes.by && table.fields.find((f) => f.name === codes.by)!.kind === 'link' ? [] : (() => {
    let now = codes
    return plans.flatMap((p, i) => {
      if (p.state !== 'add') return []
      const values = Object.fromEntries(fields.map((f, c) => [f.name, picked[i]![c]!])), code = codeFor(now, values)
      now = usedUp(now, values)
      return code ? [`${values[ready!.key[0] ?? ''] ?? ''} ${codeAt(code)}`.trim()] : []
    })
  })()
  const calm = !asking && !wrong && !odd.length && !clashes.length && !newOptions.some((l) => l.length) && !ready?.newNames.length
  useEffect(() => {
    if (going !== 'soon' || !ready || addable.length || busy || adding.busy || ((whole || changing) && !current && !big)) return
    if (calm && go) { setGoing(null); void run() } else setGoing('look')
  })
  const filling = fields.flatMap((f, c) => { const n = touching(c).filter((p) => !covers(p, c)).length; return n ? [`「${f.name}」${n.toLocaleString()} 筆`] : [] })
  const same = plans.filter((p) => p.state === 'same').length
  const moving = only ?? (plans.length > 10 && same * 2 > plans.length && same < plans.length)
  const visible = plans.flatMap((p, i) => (moving && p.state === 'same' ? [] : [i]))
  const shown = visible.filter((i, n) => all || n < SHOWN || plans[i]!.state === 'ask')

  const locked = !writable(table)
  const tallying = tallies && !big && (locked || (mode ?? (bare ? 'tally' : 'write')) === 'tally')
  // 「核對」只記有沒有，記不了數量；貼的是數量時，不從這張表的選單進來就不問。
  const modes = tallies && !big && whole && (here || !counting) && (
    <Differences same={count('same')} changed={count('update')} listOnly={count('add')} tableOnly={current && current.filter((r) => !listed.has(r.id)).length} ask={count('ask')}
      use={tallying ? 'look' : 'write'} onUse={(use) => setMode(use === 'look' ? 'tally' : 'write')} locked={locked} note="不改內容；可以記下誰在名單上、誰不在" />
  )
  const unlike = plans.flatMap((p, i) => (p.state === 'update' ? [{ row: p.target!, changes: p.changes.map((c) => ({ field: fields[c]!, now: picked[i]![c]! })) }] : []))
  // 名單上有別的內容時，多半只想看差在哪裡；要不要記下誰在、誰不在，另外按才寫。
  if (tallying && current && !bare && !noting) {
    const absent = current.filter((r) => !listed.has(r.id)), strange = plans.flatMap((p, i) => (p.state === 'add' || p.state === 'ask' ? [picked[i]![fields.findIndex((f) => f.name === ready.key[0])]!] : []))
    return (
      <>
        <div className="paste-scroll">
          {modes}
          <Unlike table={table} list={unlike} />
          <Names title="只在名單上的" names={strange} total={strange.length} />
          <Names title="只在表格裡的" names={absent.map((r) => rowTitle(table, r))} total={absent.length} />
        </div>
        <Foot onClose={onClose} close="核對完了，關閉" message="沒有改到任何內容。"><button onClick={() => setNoting(true)}>記下誰在名單上、誰不在…</button></Foot>
      </>
    )
  }
  if (tallying) return current
    ? <Tallying modes={modes} db={db} table={table} rows={current} found={ready} texts={picked.map((r) => r[fields.findIndex((f) => f.name === ready.key[0])]!)} keyName={ready.key[0]!} onClose={onClose} onDone={(condition) => onDone(table.name, false, condition)} reload={reload} />
    : <><div className="paste-scroll">{modes}<p className="hint">比對中…</p></div><Foot onClose={onClose} /></>

  return (
    <>
      <div className="paste-scroll">
        {modes}
        {here && ready && !tallies && (check || fields.length === 1) && <p className="notice warn" role="status"><strong>這份名單和「{table.name}」一筆都對不上。</strong>請看看是不是貼錯了，或按「調整」換一欄來對。</p>}
        {here && big && <p className="notice warn" role="status">這張表超過 {MOST.toLocaleString()} 筆，沒辦法核對誰不在名單上。</p>}
        <details className="paste-map" open={!fields.length || undefined}>
          <summary><span>{fields.length} 欄已對好</span> <span className="link">調整</span></summary>
          <div className="pairs">
            {map.map((m, i) => (
              <label key={i} data-off={m === null}>{titleOf(i)} →
                <select value={m ?? ''} onChange={(e) => place(i, e.target.value || null)}>
                  <option value="">不放進來</option>
                  {table.fields.filter((f) => !f.readonly).map((f) => <option key={f.name}>{f.name}</option>)}
                </select>
              </label>
            ))}
            {ready && (
              <label>用哪一欄判斷是同一筆
                <select value={JSON.stringify(ready.key)} onChange={(e) => { setKey(JSON.parse(e.target.value)); setChoices({}) }}>
                  {keys.map((k) => <option key={k.join('\n')} value={JSON.stringify(k)}>{k.join('＋')}</option>)}
                  <option value="[]">不比對，全部新增</option>
                </select>
              </label>
            )}
          </div>
        </details>
        <ReadNotes {...about} notes={[...about.notes, ...dated]} />
        {covered.length > 0 && <div className="notice warn" role="status"><strong>{covered.map((i) => `「${titleOf(i).trim()}」`).join('、')}不會寫入</strong>，因為內容遮住了，你不能修改。</div>}
        {unused.length > 0 && (
          <div className="notice warn unmatched" role="status">
            <span><strong>{unused.map((i) => `「${titleOf(i)}」`).join('、')}不會寫入</strong>，{free.length ? '要放進來的話，選一欄' + (addable.length ? '，或新增欄位。' : '。') : '這張表沒有對應的欄位。'}</span>
            {free.length > 0 && unused.map((i) => (
              <label key={i}>{titleOf(i)} → <select value="" onChange={(e) => place(i, e.target.value || null)}><option value="">不放進來</option>{free.map((f) => <option key={f.name}>{f.name}</option>)}</select></label>
            ))}
          </div>
        )}
        {fixable.length > 0 && (
          <div className="notice unmatched"><span>貼的內容沒有寫，要一次填好的話：</span>
            {fixable.map((f) => <label key={f.name}>「{f.name}」都填 <select value={cells[0]?.[constant.find((s) => s.name === f.name)?.at ?? -1] ?? ''} onChange={(e) => fill(f, e.target.value)}><option value="">先空著</option>{f.options!.map((o) => <option key={o}>{o}</option>)}</select></label>)}
          </div>
        )}
        {common.length > 0 && (
          <div className="unmatched">
            {common.filter((f) => constant.some((s) => s.name === f.name)).map((f) => {
              const value = cells[0]?.[constant.find((s) => s.name === f.name)!.at] ?? ''
              return <label key={f.name}>這 {plans.length.toLocaleString()} 筆的「{f.name}」都填 {f.kind === 'select'
                ? <select value={value} onChange={(e) => fill(f, e.target.value)}><option value="">先空著</option>{f.options!.map((o) => <option key={o}>{o}</option>)}</select>
                : <input type={f.kind === 'date' ? 'date' : 'text'} value={value} onChange={(e) => fill(f, e.target.value)} />}</label>
            })}
            {common.some((f) => !constant.some((s) => s.name === f.name)) && <label>名單上每一筆都要改成一樣的{common.some((f) => f.kind === 'date') && `，例如「${common.find((f) => f.kind === 'date')!.name}」`} <select value="" onChange={(e) => { const f = common.find((x) => x.name === e.target.value); if (f) fill(f, '') }}><option value="">{constant.length ? '再選一欄…' : '選一欄…'}</option>{common.filter((f) => !constant.some((s) => s.name === f.name)).map((f) => <option key={f.name}>{f.name}</option>)}</select></label>}
          </div>
        )}
        {made.length > 0 && <Hint role="status">已經在「{table.name}」新增{made.map((n) => `「${n}」`).join('、')}欄位，現在取消也會留著。</Hint>}
        {adding.error && <p className="error" role="alert">{adding.error}</p>}
        {ready && !key && !ready.key.length && <p className="notice warn" role="status">會全部新增。要更新原有的，按「調整」選一欄來比對。</p>}
        {ready?.exactOnly && <Hint>這張表很大，只比對完全相同的，沒有找很像的。</Hint>}
        {newOptions.some((l) => l.length > 0) && (
          <label className="notice warn toggle"><input type="checkbox" checked={addOptions} onChange={(e) => setAddOptions(e.target.checked)} />
            <span>{newOptions.flatMap((l, c) => (l.length ? [`把${l.map((o) => `「${o}」`).join('、')}加進「${fields[c]!.name}」的選項`] : [])).join('，')}。不勾選就留空白。</span></label>
        )}
        {ready && ready.newNames.length > 0 && <NewNamesNote list={ready.newNames} add={addNames} onAdd={setAddNames} />}
        {wrong > 0 && <p className="notice warn" role="status"><strong>有 {wrong.toLocaleString()} 格和欄位類型不符</strong>，不會寫入。可以直接在下面改。</p>}
        {(failed || error) && <p className="error" role="alert">{failed || error}</p>}
        {gone.length > 0 && (
          <div className="notice sides" role="radiogroup" aria-label="不在名單上的">
            <span>表裡有 <strong>{gone.length.toLocaleString()} 筆不在這份名單上</strong>：{nameGone(8)}。{counting && '會先空著，不會動到。'}</span>
            {!counting && (
              <div>
                <label className="toggle"><input type="radio" checked={absence === 'keep'} onChange={() => setAbsence('keep')} />先不動</label>
                {state && <label className="toggle"><input type="radio" checked={absence === 'mark'} onChange={() => setAbsence('mark')} />「{state.name}」改成</label>}
                {state && absence === 'mark' && <><input autoFocus aria-label={`不在名單上的「${state.name}」改成`} list="absent-state" placeholder="例如 停用" value={mark} onChange={(e) => setMark(e.target.value)} /><datalist id="absent-state">{state.options!.map((o) => <option key={o} value={o} />)}</datalist></>}
                {removable && <label className="toggle"><input type="radio" checked={drop} onChange={() => setAbsence('drop')} />一起刪除（可以復原）</label>}
              </div>
            )}
          </div>
        )}
        {count('add') > 0 && (codes || usual) && (
          <div className="notice sides" role="group" aria-label="新增的順便填好">
            <span>新增的 {count('add').toLocaleString()} 筆，順便填好：</span>
            <div>
              {codes && <label className="toggle"><input type="checkbox" checked={numbering} onChange={(e) => setNumbering(e.target.checked)} />{codes.by ? `照「${codes.by}」` : ''}接著編「{codes.field}」（{(coming.length ? coming : Object.values(codes.codes).map((c) => codeAt(c))).slice(0, 5).join('、')}{coming.length > 5 || !coming.length ? '…' : ''}）</label>}
              {usual && <label className="toggle"><input type="checkbox" checked={asUsual} onChange={(e) => setAsUsual(e.target.checked)} />「{usual.field}」填「{usual.value}」，和原本的一樣</label>}
            </div>
          </div>
        )}
        {over.length > 0 && (
          <div className="sides" role="group" aria-label="兩邊不一樣的">
            {over.map(({ name, rows }) => (
              <div key={name} role="radiogroup" aria-label={`「${name}」不一樣時`}><span>「{name}」有 <strong>{rows.length.toLocaleString()} 筆</strong>和原本的不一樣</span>
                {([['換成貼上的', false], ['保留原本的', true]] as const).map(([text, mine]) => (
                  <label className="toggle" key={text}><input type="radio" checked={held.has(name) === mine} onChange={() => { const next = new Set(held); if (mine) next.add(name); else next.delete(name); setHeld(next) }} />{text}</label>
                ))}</div>
            ))}
          </div>
        )}
        {(edited.length > 0 || over.length > 0) && <Hint>{filling.length > 0 && `補上原本空白的：${filling.join('、')}。`}{over.length ? '其他原本填好的內容都不會動。' : '原本填好的內容都不會被換掉。'}</Hint>}
        {ready && plans.length > 10 && same > 0 && same < plans.length && <label className="toggle"><input type="checkbox" checked={moving} onChange={(e) => setMoving(e.target.checked)} />只看有變動的（{(plans.length - same).toLocaleString()} 筆）</label>}
        {clashes.length > 0 && (
          <div className="notice warn inline" role="group" aria-label="和別人一樣">
            <span>{clashes.slice(0, 5).map((x) => <span key={`${x.at} ${x.field}`}><strong>「{x.field}」的 {x.value} {x.now ? `現在是「${x.by}」` : `也要給「${x.by}」`}</strong>，「{x.who}」也要換成這個。<br /></span>)}{clashes.length > 5 && `還有 ${clashes.length - 5} 筆。`}</span>
            <button onClick={() => skipAll(clashes.map((x) => x.at))}>{clashes.length === 1 ? `先不改「${clashes[0]!.who}」` : `這 ${clashes.length} 筆先不改`}</button>
          </div>
        )}
        {odd.length > 0 && (
          <div className="notice warn inline" role="group" aria-label="表裡沒有的">
            <span>表裡沒有<strong>{odd.map((i) => `「${picked[i]![Math.max(0, fields.findIndex((f) => f.name === ready!.key[0]))]}」`).join('、')}</strong>，{counting ? '要新增嗎？' : `會新增 ${odd.length} 筆。`}</span>
            <button onClick={() => skipAll(odd)}>不要新增</button>
            {counting && <button onClick={() => setChoices({ ...choices, ...Object.fromEntries(odd.map((i) => [i, 'add' as const])) })}>要新增</button>}
          </div>
        )}
        {alike.length > 1 && (
          <div className="notice warn inline" role="group" aria-label="一次決定">
            <span>有 <strong>{alike.length.toLocaleString()} 筆</strong>不確定是不是表裡原本的那一筆。可以在下面一筆一筆看，或一次決定：</span>
            <button onClick={() => answer((i) => ({ update: ready!.rows[i]!.matches[0]!.id! }))}>都是同一筆，更新</button>
            <button onClick={() => answer(() => 'add')}>都不同，另外新增</button>
            <button onClick={() => answer(() => 'skip')}>都先不寫入</button>
          </div>
        )}
        {ready && (
          <div className="paste-table plans">
            <table>
              <thead><tr><th>會怎麼處理</th>{fields.map((f) => <th key={f.name}>{f.name}</th>)}</tr></thead>
              <tbody>
                {shown.map((i) => (
                  <PasteRow key={i} table={table} fields={fields} keyed={ready.key} cells={picked[i]!} found={ready.rows[i]!} plan={plans[i]!} chosen={choices[i] !== undefined} accepts={(c) => takes(i, c)}
                    onChoose={(c) => choose(i, c)} onCell={(c, v) => setCell(i, columns[c]!, v)} />
                ))}
              </tbody>
            </table>
          </div>
        )}
        {shown.length < visible.length && <button className="link" onClick={() => setAll(true)}>再顯示其他 {(visible.length - shown.length).toLocaleString()} 筆</button>}
        {!ready && !failed && fields.length > 0 && <p className="hint">比對中…</p>}
      </div>
      <Foot onClose={onClose} message={!ready ? '' : here && locked ? '' : addable.length ? <><strong>{addable.map((i) => `「${titleOf(i)}」`).join('、')}在這張表還沒有地方放。</strong>{asking > 0 && <> 還有 {asking.toLocaleString()} 筆要你決定。</>}</> : asking ? `還有 ${asking.toLocaleString()} 筆要你決定。` : going === 'look' && go ? <strong>欄位加好了，內容還沒寫入。看過上面這幾項，再按「{go}」。</strong> : go ? '空白的格子不會蓋掉原本的內容。寫入後可以整批復原。' : ''}>
        {/* 沒看到上面的說明就按下去，這一欄會整個漏掉，所以在按鈕旁邊讓人選。 */}
        {addable.length > 0 && <button className="primary" disabled={adding.busy || busy} onClick={adding.run}>新增{addable.map((i) => `「${titleOf(i)}」`).join('、')}欄位{calm ? '並寫入' : '，再看一次'}</button>}
        {/* 按鈕不能按的原因在上面好幾屏外，直接帶過去。 */}
        {ready && !locked && asking > 0 && !addable.length && <button className="primary" onClick={() => document.querySelector('.paste-scroll .asking')?.scrollIntoView({ block: 'center', behavior: 'smooth' })}>看要決定的 {asking.toLocaleString()} 筆</button>}
        {ready && !locked && !(asking > 0 && !addable.length) && !(addable.length && !count('update') && odd.length === count('add')) && <button className={addable.length || (check && count('add') > 0) ? undefined : 'primary'} disabled={busy || adding.busy || asking > 0 || !go} onClick={run}>{busy ? '寫入中…' : go && addable.length ? `不要${addable.map((i) => `「${titleOf(i)}」`).join('、')}，${go}` : go || (asking ? '寫入' : '沒有要寫入的內容')}</button>}
      </Foot>
    </>
  )
}

function Tallying({ modes, onClose, ...tally }: Parameters<typeof useTally>[0] & { modes: React.ReactNode; onClose: () => void }) {
  const { body, message, button } = useTally(tally)
  return <><div className="paste-scroll">{modes}{body}</div><Foot close="不用記，關閉" onClose={onClose} message={message}>{button}</Foot></>
}

function PasteRow({ table, fields, keyed, cells, found, plan, chosen, accepts, onChoose, onCell }: {
  table: Table; fields: Field[]; /** 用來判斷同一筆的欄位。 */ keyed: string[]; cells: string[]; found: CompareResult['rows'][number]; plan: Plan; chosen: boolean
  accepts: (column: number) => boolean; onChoose: (c: Choice | undefined) => void; onCell: (column: number, value: string) => void
}) {
  const { state, target } = plan
  const idle = state === 'same' || state === 'skip' || state === 'repeat'
  const show = (f: Field, row: Row) => (f.kind === 'checkbox' ? (row.values[f.name] ? '✓' : '') : f.kind === 'person' && row.values[f.name] ? personName(f, String(row.values[f.name])) : display(f, row))
  const about = (m: Row) => fields.map((f) => (f.name === table.labelField ? '' : show(f, m))).filter(Boolean).slice(0, 3).join('、')
  return (
    <>
      <tr data-idle={idle}>
        <td className="act">
          <span className="state" data-state={state}>{STATE[state]}</span>
          {(state === 'add' || state === 'update') && !(chosen && found.matches.length) && <button className="link" onClick={() => onChoose('skip')}>不要這筆</button>}
          {chosen && (state === 'skip' || found.matches.length > 0) && <button className="link" onClick={() => onChoose(undefined)}>重新決定</button>}
          {state === 'repeat' && <button className="link" onClick={() => onChoose('add')}>仍要新增</button>}
        </td>
        {fields.map((f, c) => {
          const old = target && show(f, target)
          const changes = plan.changes.includes(c)
          const wrong = found.bad.includes(c) && !accepts(c)
          // 不寫入的那一筆，畫出來的要是它現在的內容。
          if (state === 'skip' && found.matches.length === 1) return <td key={f.name} data-name={f.name} className="kept">{show(f, found.matches[0]!)}</td>
          if (target && !changes && !wrong) return <td key={f.name} data-name={f.name} className="kept">{old}</td>
          return (
            <td key={f.name} data-name={f.name} data-new={(changes && !wrong) || undefined} data-wrong={(wrong && !idle) || undefined}>
              {target && changes && !wrong && <del>{old || '（空白）'}</del>}
              {state === 'skip' || f.kind === 'longtext' ? <span className="long">{cells[c]}</span> : (
                <input key={cells[c]} aria-label={`${f.name}：${cells[c] || '空白'}`} defaultValue={cells[c]} size={Math.max(4, Math.min(40, Math.ceil([...cells[c]!].reduce((n, x) => n + (x > '\u2e80' ? 2 : 1.05), 1))))}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur() }}
                  onBlur={(e) => { if (e.target.value.trim() !== cells[c]) onCell(c, e.target.value.trim()) }} />
              )}
            </td>
          )
        })}
      </tr>
      {state === 'ask' && (
        <tr className="asking"><td colSpan={fields.length + 1}>
          <div>
            <span>{plan.unlike ? <>表裡有{keyed.map((k) => `「${k}」`).join('、')}一樣的「{rowTitle(table, found.matches[0]!)}」，可是{plan.unlike.map((n) => { const f = fields.find((x) => x.name === n)!; return `「${n}」${table.labelField === n ? '完全不同' : `原本是 ${show(f, found.matches[0]!)}`}` }).join('、')}，是同一筆嗎？</> : found.exact ? `表裡有 ${found.matches.length} 筆都符合，要更新哪一筆？` : found.matches.length > 1 ? '表裡有很像的，是其中一筆嗎？' : <>表裡有很像的「{rowTitle(table, found.matches[0]!)}」{about(found.matches[0]!) && `（${about(found.matches[0]!)}）`}，是同一筆嗎？</>}</span>
            {found.matches.map((m) => (
              <button key={m.id} onClick={() => onChoose({ update: m.id! })}>{found.matches.length > 1 ? `更新「${rowTitle(table, m)}」${about(m) && `（${about(m)}）`}` : '同一筆，更新它'}</button>
            ))}
            <button onClick={() => onChoose('add')}>不同，另外新增</button>
            <button onClick={() => onChoose('skip')}>先不寫入</button>
          </div>
        </td></tr>
      )}
    </>
  )
}
