import { useEffect, useMemo, useState } from 'react'
import { readBooks, type GivenBook } from '../../../shared/import/givens.ts'
import { trace, type Edge, type Node, type Twin } from '../../../shared/import/lineage.ts'
import { noChoices, planMoving, twinKey, type BooksDone, type Choices, type Plan, type PlannedLink, type PlannedTable } from '../../../shared/import/moving.ts'
import { refHash } from '../../../shared/row/pictures.ts'
import { formulaText, type Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { Audience, FIRST, stageBody } from '../access/Audience.tsx'
import { useAction } from '../ui/dialogs.tsx'
import { flow, sizeOf, type FlowEdge } from './flow.ts'
import { checkSize, MAX_ROWS, SHEET_TYPES } from './ImportDialog.tsx'
import { forgetBooks, rememberBooks } from './LastBooks.tsx'
import { usePhone } from '../ui/phone.ts'
import { offer, readyPictures, sendPictures, withdraw } from '../row/pictures.tsx'
import { Dialog, FilePick, Hint, Tallies } from '../ui/ui.tsx'

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone
const some = (list: string[], most = 3) => list.slice(0, most).map((v) => `「${v}」`).join('、') + (list.length > most ? `等 ${list.length} 個` : '')
/** 圖上的一格：要建立的一張表（可能由好幾張接成），或一張不搬的。 */
interface Shown { id: string; nodes: number[]; name: string; file: string; tone: 'source' | 'computed' | 'off' | 'ask' | 'missing'; state: string; table?: PlannedTable }

/** 一次搬好幾份 Excel：先看哪一張餵給哪一張，再決定；來源搬進來，算出來的改成畫面。 */
export function BooksDialog({ first, db, manager, tables, onClose, onChanged, onOpen }: { /** 已經選好的檔案。 */ first: File[]; db: string; manager: string | null; tables: Table[]; onClose: () => void; onChanged: () => Promise<void>; onOpen: (table: string) => void }) {
  const api = useApi(), phone = usePhone()
  const [files, setFiles] = useState<File[]>([])
  const [givens, setGivens] = useState<GivenBook[] | null>(null)
  const [choices, setChoices] = useState<Choices>(noChoices)
  const [picked, setPicked] = useState<string | null>(null)
  const [stage, setStage] = useState(FIRST)
  const [working, setWorking] = useState('')
  const [checked, setChecked] = useState<BooksDone | null>(null)
  const [done, setDone] = useState<(BooksDone & { views: Plan['views'] }) | null>(null)
  useEffect(() => withdraw, [])

  const read = useAction(async (next: File[], keep: boolean) => {
    for (const f of next) checkSize(f)
    // 讓「讀取中」先畫出來，大的檔案要算一下。
    const all: { name: string; bytes: Uint8Array<ArrayBuffer> }[] = []
    for (const f of next) all.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })
    setWorking('讀取公式…')
    await new Promise((go) => setTimeout(go, 30))
    const found = await readBooks(all).finally(() => setWorking(''))
    if (!found.some((g) => g.lists.length)) throw new Error('這些檔案裡沒有找到可以搬的表格。')
    for (const g of found) offer(g.pictures)
    setFiles(next); setGivens(found); setChecked(null); setPicked(null)
    if (!keep) setChoices(noChoices())
  }, () => {})
  /** 同名的是新的一份，換掉原本的。 */
  const add = (more: File[]) => read.run([...files.filter((f) => !more.some((m) => m.name === f.name)), ...more], !files.some((f) => more.some((m) => m.name === f.name)))
  useEffect(() => { if (first.length) read.run(first, false) }, [])

  const lineage = useMemo(() => givens && trace(givens), [givens])
  const existing = useMemo(() => tables.map((t) => t.name), [tables])
  const plan = useMemo(() => lineage && planMoving(lineage, choices, { files: givens!.map((g) => g.file), existing, timeZone: zone() }), [lineage, choices, existing])
  const choose = (change: (c: Choices) => Partial<Choices>) => { setChecked(null); setChoices((c) => ({ ...c, ...change(c) })) }

  const fileOf = (n: Node) => givens![n.given]!.file
  const titleOf = (n: Node) => (lineage!.nodes.some((o) => o !== n && o.title === n.title) ? `${n.title}（${fileOf(n).replace(/\.[^.]+$/, '')}）` : n.title)
  const shown = useMemo(() => (lineage && plan ? boxesOf(lineage.nodes, plan, (n) => givens![n.given]!.file, lineage.missing) : []), [lineage, plan])
  const edges = useMemo(() => (lineage && plan ? edgesOf(lineage.nodes, lineage.edges, lineage.twins, lineage.missing, shown) : []), [lineage, plan, shown])
  const drawn = useMemo(() => flow(shown.map((s) => s.id), edges, phone), [shown, edges, phone])
  const now = shown.find((s) => s.id === picked)

  const send = async (check: boolean, blanked: number) => {
    const { request } = plan!
    const refs = request.tables.flatMap((t) => t.rows.flatMap((r) => r.flatMap((v, i) => (t.kinds[i] === 'image' && refHash(v) ? [v] : []))))
    const to = await readyPictures(refs, (n, all) => setWorking(`處理圖片 ${n + 1}／${all}`))
    if (!check) await sendPictures(api, [...to.values()], (n, all) => setWorking(all ? `上傳圖片 ${n}／${all}` : ''))
    setWorking(check ? '檢查中…' : '搬進來…')
    const tables = request.tables.map((t) => (t.rows.some((r) => r.some((v) => refHash(v))) ? { ...t, rows: t.rows.map((r) => r.map((v, i) => (!refHash(v) ? v : t.kinds[i] === 'image' ? to.get(v) ?? '' : ''))) } : t))
    return api.moveBooks({ ...request, tables, check, acceptLoss: blanked, timeZone: zone(), ...stageBody(stage) })
  }
  const move = useAction(async () => {
    try {
      const seen = checked ?? await send(true, 0)
      if (!checked && seen.blanked) { setChecked(seen); return }
      const result = await send(false, seen.blanked)
      rememberBooks(db, result)
      await onChanged()
      setDone({ ...result, views: plan!.views })
    } finally { setWorking('') }
  }, () => {})
  const undo = useAction(async () => { await api.undoBooks(done!.tables); forgetBooks(db); await onChanged() }, onClose)

  // 先打開帶著彙總畫面的那一張，最看得出搬得對不對。
  if (done) { const main = done.views[0]?.table ?? done.tables[0]!.name; return (
    <Dialog title="搬好了" onClose={onClose}>
      <Tallies list={[[done.tables.length, '張表', 'main'], [done.views.length, '個畫面', 'main'], [done.rows, '筆']]} />
      <ul className="moved-tables">{done.tables.map((t) => <li key={t.name}><button type="button" onClick={() => onOpen(t.name)}><b className="ellipsis">{t.name}</b><small>{t.rows.toLocaleString()} 筆{done.views.some((v) => v.table === t.name) && `，畫面：${done.views.filter((v) => v.table === t.name).map((v) => v.name).join('、')}`}</small></button></li>)}</ul>
      {undo.error && <p className="error" role="alert">{undo.error}</p>}
      <div className="actions">
        <button type="button" className="danger quiet" disabled={undo.busy} onClick={() => undo.run()}>{undo.busy ? '改回中…' : '整批改回'}</button>
        <button type="button" className="primary" onClick={() => onOpen(main)}>打開「{main}」</button>
      </div>
    </Dialog>
  ) }

  const busy = read.busy || move.busy
  const asks = lineage && plan ? lineage.twins.filter((t) => !t.exact && [t.a, t.b].every((id) => wanted(plan, id))) : []
  const lost = plan?.tables.flatMap((t) => t.links.filter((l) => l.missing.length && !l.why && !l.same).map((l) => ({ t, l }))) ?? []
  const wrong = plan?.views.filter((v) => v.wrong.length) ?? []
  const empty = givens?.reduce((n, g) => n + (g.lists.length ? g.data.uncalculated : 0), 0) ?? 0
  const big = plan?.request.tables.find((t) => t.rows.length > MAX_ROWS)
  const error = read.error || move.error
  const map = plan && lineage && (
    <div className="books-map" data-open={!!now || undefined}>
      <FlowMap boxes={shown} drawn={drawn} phone={phone} picked={picked} onPick={(id) => setPicked(picked === id ? null : id)} />
      {now ? <Detail key={now.id} box={now} plan={plan} nodes={lineage.nodes} givens={givens!} choices={choices} choose={choose} disabled={busy} />
        : <Hint>點一張，看它會怎麼搬。</Hint>}
    </div>
  )
  return (
    <Dialog use="books" title="一次搬好幾份 Excel" onClose={onClose} wide>
      <form className="books" onSubmit={(e) => { e.preventDefault(); if (plan) move.run() }}>
        {!plan || !lineage ? (
          read.busy || !read.error ? <p className="hint" role="status">{working || '讀取中…'}</p> : <FilePick accept={SHEET_TYPES} onPick={(f) => add([f])} onMany={add} />
        ) : <>
          <div className="books-files">
            {files.map((f) => <span key={f.name} className="chip">{f.name}{files.length > 1 && <button type="button" className="icon" aria-label={`不要「${f.name}」`} disabled={busy} onClick={() => read.run(files.filter((x) => x !== f), false)}>✕</button>}</span>)}
            <label className="add-file"><input type="file" multiple accept={SHEET_TYPES} disabled={busy} onChange={(e) => { const more = [...e.target.files ?? []]; e.target.value = ''; if (more.length) add(more) }} /><span>＋ 加檔案</span></label>
          </div>

          {asks.map((t) => <WhichOne key={twinKey(t)} twin={t} a={lineage.nodes[t.a]!} b={lineage.nodes[t.b]!} name={titleOf} value={choices.keep[twinKey(t)]} disabled={busy} onChoose={(v) => choose((c) => ({ keep: { ...c.keep, [twinKey(t)]: v } }))} />)}
          {lineage.missing.map((m) => (
            <div key={m.file} className="notice warn" role="status"><strong>還少一個檔案：{m.file}。</strong>{some(m.to.map((id) => lineage.nodes[id]!.title))}的公式用到它。沒有的話，照現在的結果搬。</div>
          ))}
          {lost.map(({ t, l }) => <NotFound key={l.key} table={t} link={l} disabled={busy} onChoose={(v) => choose((c) => ({ link: { ...c.link, [l.key]: v } }))} />)}
          {wrong.map((v) => (
            <div key={v.id} className="notice warn" role="status">
              <strong>「{v.name}」有 {v.wrong.length.toLocaleString()} 個數字和重新算的不一樣。</strong>{v.short ? `Excel 的公式只算到第 ${v.short.toLocaleString()} 筆，搬進來之後會全部算。` : '可能是公式沒有更新，或被手動改過。'}
              <details><summary>哪幾個</summary><ul>{v.wrong.slice(0, 10).map((w, i) => <li key={i}>{w.row}的「{w.column}」：Excel 寫 {w.said || '空白'}</li>)}{v.wrong.length > 10 && <li>…</li>}</ul></details>
            </div>
          ))}
          {empty > 0 && <div className="notice warn" role="status"><strong>有 {empty.toLocaleString()} 格公式沒有存下結果</strong>，會是空白。用 Excel 打開並儲存一次就好。</div>}

          {/* 還沒決定以哪一份為準時先只問這一題，圖收起來，一次看一件事。 */}
          {plan.waits.length > 0 ? <details className="setup"><summary>看全部怎麼搬：{plan.tables.length} 張表</summary>{map}</details> : map}

          {plan.tables.length > 0 && !plan.waits.length && <details className="setup"><summary>誰看得到：{stage.draft ? '先當草稿，只有你' : '大家'}</summary><Audience db={db} manager={manager} stage={stage} onChange={setStage} /></details>}
          {big && <p className="error" role="alert">「{big.name}」有 {big.rows.length.toLocaleString()} 筆，一次最多 {MAX_ROWS.toLocaleString()} 筆。</p>}
          {checked && checked.blanked > 0 && (
            <div className="notice warn" role="status" ref={(e) => { e?.scrollIntoView({ block: 'nearest' }) }}>
              <strong>有 {checked.blanked.toLocaleString()} 格不符合欄位類型</strong>，搬進來會變成空白，例如：
              <ul>{checked.samples.slice(0, 5).map((s, i) => <li key={i}>「{s.table}」第 {s.row} 筆的「{s.field}」：{s.value}</li>)}</ul>
            </div>
          )}
        </>}
        {error && <p key={error} className="error" role="alert" ref={(e) => { e?.scrollIntoView({ block: 'end' }) }}>{error}</p>}
        <div className="actions stay">
          <button type="button" onClick={onClose}>取消</button>
          {plan && <button className={checked?.blanked ? 'danger' : 'primary'} disabled={busy || !plan.tables.length || plan.waits.length > 0 || !!big}>
            {move.busy ? working || '檢查中…' : plan.waits.length ? '先選以哪一份為準' : checked?.blanked ? `清空 ${checked.blanked.toLocaleString()} 格，照樣搬` : `搬 ${plan.tables.length} 張表${plan.views.length ? `、${plan.views.length} 個畫面` : ''}`}
          </button>}
        </div>
      </form>
    </Dialog>
  )
}

const wanted = (plan: Plan, id: number) => plan.tables.some((t) => t.nodes.includes(id)) || plan.copies.some((c) => c.id === id) || plan.waits.some((t) => t.a === id || t.b === id)

function boxesOf(nodes: Node[], plan: Plan, fileOf: (n: Node) => string, missing: { file: string }[]): Shown[] {
  const boxes: Shown[] = plan.tables.map((t) => {
    const ask = plan.waits.some((w) => t.nodes.includes(w.a) || t.nodes.includes(w.b)) || nodes[t.id]!.unsure || t.links.some((l) => l.missing.length && !l.why && !l.same && l.state !== 'add')
    return { id: `t${t.id}`, nodes: t.nodes, name: t.name, file: [...new Set(t.nodes.map((n) => fileOf(nodes[n]!)))].join('、'), tone: ask ? 'ask' : 'source', state: t.nodes.length > 1 ? `${t.nodes.length} 張接成 ${t.rows.toLocaleString()} 筆` : `${t.rows.toLocaleString()} 筆`, table: t }
  })
  for (const n of nodes) {
    if (n.role === 'note' || plan.tables.some((t) => t.nodes.includes(n.id))) continue
    const view = plan.views.find((v) => v.id === n.id), copy = plan.copies.find((c) => c.id === n.id)
    boxes.push({ id: `n${n.id}`, nodes: [n.id], name: view?.name ?? n.title, file: fileOf(n), tone: view ? 'computed' : 'off', state: view ? '改成畫面' : copy ? `併進「${nodes[copy.of]!.title}」` : '不搬' })
  }
  // 照檔案裡的順序，圖才不會因為一個決定就整個換位置。
  boxes.sort((a, b) => Math.min(...a.nodes) - Math.min(...b.nodes))
  for (const [i, m] of missing.entries()) boxes.push({ id: `m${i}`, nodes: [], name: m.file, file: '', tone: 'missing', state: '還沒放進來' })
  return boxes
}

/** 線上寫資料怎麼過去的；同兩格之間有好幾種時接在一起。 */
function edgesOf(nodes: Node[], edges: Edge[], twins: Twin[], missing: { to: number[] }[], shown: Shown[]): FlowEdge[] {
  const box = (id: number) => shown.find((s) => s.nodes.includes(id))?.id, all = new Map<string, FlowEdge & { said: Set<string> }>()
  const add = (from: string | undefined, to: string | undefined, label: string, twin?: boolean) => {
    if (!from || !to || from === to) return
    const key = `${from}>${to}`, has = all.get(key)
    if (has) has.said.add(label); else all.set(key, { from, to, label, said: new Set([label]), ...(twin && { twin }) })
  }
  for (const e of edges) for (const how of e.how) {
    const to = nodes[e.to]!, names = to.lookups.filter((l) => l.to === e.from && !l.same).flatMap((l) => l.columns.map((c) => to.header[c.column]!))
    add(box(e.from), box(e.to), how === 'lookup' ? (names.length ? `查${names.slice(0, 2).join('、')}${names.length > 2 ? '…' : ''}` : '查') : how === 'stat' ? (to.stats.some((s) => s.to === e.from && s.op !== 'count') || !to.stats.length ? '加總' : '計數') : how === 'copy' ? '帶過來' : how === 'same' ? '內容相同' : '計算')
  }
  for (const t of twins) if (!all.has(`${box(t.a)}>${box(t.b)}`) && !all.has(`${box(t.b)}>${box(t.a)}`)) add(box(t.a), box(t.b), t.exact ? '一樣' : '像同一份', true)
  for (const [i, m] of missing.entries()) for (const id of m.to) add(`m${i}`, box(id), '用到')
  return [...all.values()].map(({ said, ...e }) => ({ ...e, label: [...said].slice(0, 2).join('、') }))
}

function FlowMap({ boxes, drawn, phone, picked, onPick }: { boxes: Shown[]; drawn: ReturnType<typeof flow>; phone: boolean; picked: string | null; onPick: (id: string) => void }) {
  const size = sizeOf(phone)
  const box = (s: Shown, at?: { x: number; y: number }) => (
    <button key={s.id} type="button" className="book-box" data-tone={s.tone} aria-pressed={picked === s.id} title={s.file || undefined} style={{ width: size.width, height: size.height, ...(at && { position: 'absolute', left: at.x, top: at.y }) }} onClick={(e) => { const at = e.currentTarget; onPick(s.id); requestAnimationFrame(() => at.scrollIntoView({ block: 'nearest', inline: 'nearest' })) }}>
      <b className="ellipsis">{s.name}</b><small className="ellipsis">{s.file}</small><span className="ellipsis">{s.state}</span>
    </button>
  )
  const by = (id: string) => boxes.find((b) => b.id === id)!
  return (
    <section className="book-flow" aria-label="哪一張餵給哪一張">
      {drawn.boxes.length > 0 && <div className="book-canvas" tabIndex={0}><div style={{ position: 'relative', width: drawn.width, height: drawn.height }}>
        <svg width={drawn.width} height={drawn.height} aria-hidden>
          <defs><marker id="book-tip" viewBox="0 0 8 8" refX="7" refY="4" markerUnits="userSpaceOnUse" markerWidth="9" markerHeight="9" orient="auto"><path d="M0 0 L8 4 L0 8 z" /></marker></defs>
          {drawn.paths.map(({ edge, path }) => <path key={edge.from + edge.to} d={path} className="book-line" data-twin={edge.twin || undefined} data-on={picked === edge.from || picked === edge.to || undefined} markerEnd={edge.twin ? undefined : 'url(#book-tip)'} />)}
        </svg>
        {drawn.paths.map(({ edge, x, y }) => <span key={edge.from + edge.to} className="book-word" data-twin={edge.twin || undefined} style={{ left: x, top: y }} aria-label={`${by(edge.from).name}到${by(edge.to).name}：${edge.label}`}>{edge.label}</span>)}
        {drawn.boxes.map((b) => box(by(b.id), b))}
      </div></div>}
      {drawn.alone.length > 0 && <div className="book-alone">{drawn.boxes.length > 0 && <small className="hint">沒有和別張有關</small>}{drawn.alone.map((id) => box(by(id)))}</div>}
    </section>
  )
}

/** 兩份像是同一份、內容卻不同：列出不一樣的地方，由人決定。 */
function WhichOne({ twin, a, b, name, value, disabled, onChoose }: { twin: Twin; a: Node; b: Node; name: (n: Node) => string; value: number | 'both' | undefined; disabled: boolean; onChoose: (v: number | 'both') => void }) {
  const { compared: c } = twin, diff = c.both.flatMap((r) => r.differs.map((i) => ({ who: c.key === null ? '' : a.rows[r.a]![c.key]!, field: a.header[i]!, a: a.rows[r.a]![i]!, b: b.rows[r.b]![c.map[i]!]! })))
  const extra = (n: Node, list: number[], at: number | null) => list.length > 0 && <li>只有「{name(n)}」有：{list.slice(0, 5).map((i) => n.rows[i]![at ?? 0]).join('、')}{list.length > 5 && `…共 ${list.length.toLocaleString()} 筆`}</li>
  return (
    <fieldset className={`notice which-one ${value === undefined ? 'warn' : ''}`} disabled={disabled}>
      <legend>{value === undefined ? '這兩份不一樣，以哪一份為準？' : value === 'both' ? '這兩份不一樣，兩份都留' : `以「${name(value === a.id ? a : b)}」為準`}</legend>
      {value === undefined && diff.length > 0 && <div className="paste-table" tabIndex={0}><table>
        <thead><tr><th aria-label="哪一筆" /><th>{name(a)}</th><th>{name(b)}</th></tr></thead>
        <tbody>{diff.slice(0, 5).map((d, i) => <tr key={i}><th scope="row">{d.who} {d.field}</th><td>{d.a || '空白'}</td><td>{d.b || '空白'}</td></tr>)}</tbody>
      </table></div>}
      {value === undefined && <ul>{diff.length > 5 && <li>一共 {diff.length.toLocaleString()} 格不同</li>}{extra(a, c.onlyA, c.key)}{extra(b, c.onlyB, c.key === null ? null : c.map[c.key]!)}</ul>}
      <div className="segments">
        {[a, b].map((n) => <button key={n.id} type="button" aria-pressed={value === n.id} onClick={() => onChoose(n.id)}>用「{name(n)}」</button>)}
        <button type="button" aria-pressed={value === 'both'} onClick={() => onChoose('both')}>兩份都留</button>
      </div>
      {typeof value === 'number' && c.onlyA.length + c.onlyB.length > 0 && <Hint>只有一邊有的也會留下來。</Hint>}
    </fieldset>
  )
}

function NotFound({ table, link, disabled, onChoose }: { table: PlannedTable; link: PlannedLink; disabled: boolean; onChoose: (v: 'add' | 'off') => void }) {
  return (
    <fieldset className="notice warn" disabled={disabled}>
      <legend>「{table.name}」有 {link.missing.length.toLocaleString()} 個{link.field}在「{link.to}」找不到</legend>
      <p>{link.missing.slice(0, 6).join('、')}{link.missing.length > 6 && '…'}</p>
      <div className="segments">
        <button type="button" aria-pressed={link.state === 'add'} onClick={() => onChoose('add')}>加進「{link.to}」</button>
        <button type="button" aria-pressed={link.state === 'off'} onClick={() => onChoose('off')}>先不連，照原樣存</button>
      </div>
    </fieldset>
  )
}

/** 點了一張：叫什麼、要不要搬、每一欄會變成什麼。 */
function Detail({ box, plan, nodes, givens, choices, choose, disabled }: { box: Shown; plan: Plan; nodes: Node[]; givens: GivenBook[]; choices: Choices; choose: (change: (c: Choices) => Partial<Choices>) => void; disabled: boolean }) {
  if (!box.nodes.length) return <section className="book-detail"><h3>{box.name}</h3><p>公式用到這個檔案。加進來才看得出完整的關聯。</p></section>
  const id = box.table?.id ?? box.nodes[0]!, n = nodes[id]!, t = box.table, view = plan.views.find((v) => v.id === id), stuck = plan.stuck.find((s) => s.id === id), copy = plan.copies.find((c) => c.id === id)
  const given = givens[n.given]!, move = (on: boolean) => choose((c) => ({ move: { ...c.move, ...Object.fromEntries(box.nodes.map((x) => [x, on])) } }))
  const lines: { name: string; to: string; off?: boolean }[] = t ? [
    ...t.links.filter((l) => l.state !== 'off').flatMap((l) => [{ name: l.field, to: `從「${l.to}」挑` }, ...l.columns.map((c) => ({ name: c, to: `跟著「${l.to}」變` }))]),
    ...t.formulas.map((f) => ({ name: f.name, to: formulaText(f.formula) })),
    ...t.rollups.map((name) => ({ name, to: '自動統計' })),
    ...t.frozen.map((f) => ({ name: f.name, to: `照原本的內容，${f.why}`, off: true })),
  ] : []
  const plain = t ? t.header.length - new Set(lines.map((l) => l.name)).size : 0
  return (
    <section className="book-detail" aria-label={`「${box.name}」會怎麼搬`}>
      {t || view ? <label>{view ? '畫面名稱' : '表格名稱'}<input key={id} defaultValue={box.name} disabled={disabled} onBlur={(e) => { const name = e.target.value.trim(); if (name && name !== box.name) choose((c) => ({ names: { ...c.names, [id]: name } })) }} /></label> : <h3>{box.name}</h3>}
      <small className="hint">{box.file}{!given.alone && box.nodes.length === 1 && `（${given.sheet}）`}{given.hidden && '，隱藏的工作表'}</small>
      {n.unsure && <p>{n.unsure}，請看一下要不要搬。</p>}
      {t && lines.length > 0 && <table className="book-columns"><tbody>{lines.map((l) => <tr key={l.name} data-off={l.off || undefined}><th scope="row">{l.name}</th><td>{l.to}</td></tr>)}{plain > 0 && <tr><th scope="row">其他 {plain} 欄</th><td>照原樣搬</td></tr>}</tbody></table>}
      {t && !lines.length && <p>{t.header.length} 欄都照原樣搬。</p>}
      {view && <p>放在「{view.table}」裡，數字隨時重新算。{view.left.length > 0 && `${some(view.left)}不會出現在畫面上。`}</p>}
      {stuck && <p>{stuck.why}，所以沒有自動做成畫面。</p>}
      {copy && <p>以「{nodes[copy.of]!.title}」為準，這一份不必再搬。</p>}
      {t?.links.map((l) => l.why ? null : l.missing.length && !l.same ? null : <label key={l.key} className="toggle"><input type="checkbox" disabled={disabled} checked={l.state !== 'off'} onChange={(e) => choose((c) => ({ link: { ...c.link, [l.key]: e.target.checked ? (l.missing.length ? 'add' : 'on') : 'off' } }))} />「{l.field}」從「{l.to}」挑{l.same && l.missing.length > 0 && `，把找不到的 ${l.missing.length.toLocaleString()} 個加進去`}</label>)}
      {t?.long && <label className="toggle"><input type="checkbox" disabled={disabled} checked={t.long.on} onChange={(e) => choose((c) => ({ long: { ...c.long, [id]: e.target.checked } }))} />「{t.long.fields[0]}」到「{t.long.fields.at(-1)}」改成一格一筆</label>}
      {t?.by && <label className="toggle"><input type="checkbox" disabled={disabled} checked onChange={() => choose((c) => ({ apart: [...c.apart, id] }))} />{t.nodes.length} 張接成一張，多一欄「{t.by}」</label>}
      {choices.apart.includes(id) && <button type="button" className="link" disabled={disabled} onClick={() => choose((c) => ({ apart: c.apart.filter((x) => x !== id) }))}>改回接成一張</button>}
      {!copy && n.rows.length > 0 && <label className="toggle"><input type="checkbox" disabled={disabled} checked={!!t} onChange={(e) => move(e.target.checked)} />{n.role === 'computed' ? '另外存一份現在的數字' : '搬這一張'}</label>}
    </section>
  )
}
