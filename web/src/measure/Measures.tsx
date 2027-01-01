import { useCallback, useEffect, useState } from 'react'
import type { Change, Check, Compared, MeasureDetail, MeasureItem, Version, Word } from '../../../shared/measure/api.ts'
import type { Condition, Result, Scope } from '../../../shared/measure/recipe.ts'
import { leftText, numberOf, spanOf, valueOf } from '../../../shared/measure/say.ts'
import { isComplete, type Filter, type Table } from '../../../shared/types.ts'
import { CHANGED, useApi } from '../api.ts'
import { ConfirmDialog, NameDialog, useAction } from '../ui/dialogs.tsx'
import { Dialog, Hint, MenuItem, Popover } from '../ui/ui.tsx'
import { changeText, PERIODS, periodScope, RECENT, scopeText, sharedFields, shortName, timed, toCondition, useMeasures, type Period } from './measures.ts'
import { MeasureDialog, Only, RecipeBoxes, Tests } from './Recipe.tsx'

const dayText = (at: string) => new Intl.DateTimeFormat('sv').format(new Date(at))

/** 大家共用的數字怎麼算：左邊挑一個，右邊是現在多少、怎麼算、誰在改。 */
export function Measures({ tables, chosen, onPick }: { tables: Table[]; /** 網址裡的那一個。 */ chosen: string; onPick: (id: string) => void }) {
  const all = useMeasures(), [adding, setAdding] = useState(false), [said, setSaid] = useState<{ text: string; undo?: () => Promise<void> } | null>(null)
  const list = all?.measures ?? [], item = list.find((m) => m.id === chosen) ?? (chosen ? undefined : list[0])
  const add = all?.canAdd && tables.length > 0 && <button onClick={() => setAdding(true)}>新增算法</button>
  return (
    <section className="measures" aria-label="數字的算法" data-chosen={!!chosen || undefined}>
      <header className="table-head"><div className="title"><h1>數字的算法</h1>{list.length > 0 && add}</div>{all && !list.length && <Hint>一個數字只有一份算法，網頁和 AI 都用它。</Hint>}</header>
      {said && <p className="measure-said" role="status">{said.text}{said.undo && <button className="link" onClick={() => void said.undo!().then(() => setSaid(null), (e: Error) => setSaid({ text: e.message }))}>復原</button>}<button className="icon" aria-label="關閉" onClick={() => setSaid(null)}>✕</button></p>}
      {all && !list.length && !chosen && <div className="measure-none"><h2>還沒有共用的算法</h2><Hint>先寫下大家最常問的那個數字，例如準時完成率。</Hint>{add}</div>}
      {(list.length > 0 || chosen) && <div className="measure-body">
        <nav aria-label="所有算法">
          {list.map((m) => <button key={m.id} aria-current={m.id === item?.id ? 'true' : undefined} onClick={() => onPick(m.id)}><strong>{m.name}</strong><span className="hint">{m.broken ? '現在算不出來' : !m.n ? '等你確認' : m.todo ? `${m.todo} 件等你決定` : m.waiting ? '有人提出修改' : m.owner ? `${shortName(m.owner)} 負責` : '還沒有人負責'}</span></button>)}
        </nav>
        {chosen && <button className="link measure-back" onClick={() => onPick('')}>‹ 所有算法</button>}
        {item ? <One key={item.id} item={item} tables={tables} words={all!.words.filter((w) => w.measure === item.id)} onSaid={(text, undo) => setSaid({ text, ...(undo && { undo }) })} onGone={() => onPick('')} />
          : all && chosen && <p className="error" role="alert">沒有這個算法，或它用到沒有開放給你看的資料。</p>}
      </div>}
      {adding && <MeasureDialog tables={tables} scope={{}} onClose={() => setAdding(false)} onDone={(id) => { setSaid({ text: '開始用了，你是負責人' }); onPick(id) }} />}
    </section>
  )
}

function One({ item, tables, words, onSaid, onGone }: { item: MeasureItem; tables: Table[]; words: Word[]; onSaid: (text: string, undo?: () => Promise<void>) => void; onGone: () => void }) {
  const api = useApi(), { id, name, unit } = item
  const [detail, setDetail] = useState<MeasureDetail | null>(null), [period, setPeriod] = useState<Period>('全部'), [by, setBy] = useState('')
  const [now, setNow] = useState<Result | null>(null), [split, setSplit] = useState<{ by: string; result: Result } | null>(null), [error, setError] = useState('')
  const [open, setOpen] = useState<'edit' | 'wrong' | 'word' | 'name' | 'owner' | 'delete' | null>(null), [menu, setMenu] = useState(false)
  const { recipe } = item, dated = timed(recipe), scope = dated ? periodScope(period) : {}, at = JSON.stringify(scope), recent = dated && !by
  const look = useCallback(() => { api.measure(id).then(setDetail, (e: Error) => setError(e.message)) }, [api, id])
  useEffect(() => { look(); addEventListener(CHANGED, look); return () => removeEventListener(CHANGED, look) }, [look])
  useEffect(() => {
    if (item.broken) return
    let live = true
    const s = JSON.parse(at) as Scope, bad = (e: Error) => { if (live) setError(e.message) }
    api.workMeasure(id, s).then((r) => { if (live) { setNow(r); setError('') } }, bad)
    if (recent || by) api.workMeasure(id, by ? { ...s, by: { field: by } } : RECENT()).then((result) => { if (live) setSplit({ by, result }) }, bad)
    return () => { live = false }
  }, [api, id, at, by, recent, item.broken, item.n])
  const fields = sharedFields(tables, recipe).filter((f) => ['select', 'link', 'person', 'text', 'checkbox'].includes(f.kind)), can = item.can
  const change = detail?.change, own = words.filter((w) => w.sure), unsure = words.filter((w) => !w.sure)
  const say = (r: Result) => valueOf(r, unit, recipe.percent)
  return (
    <>
      <div className="measure-main">
        {error && <p className="error" role="alert">{error}</p>}
        {item.broken && <p className="notice warn" role="status"><strong>「{name}」現在算不出來。</strong>用到的表或欄位已經不在了，請重新選。</p>}
        {detail?.last && <p className="notice warn" role="status"><strong>你提的修改沒有換。</strong>{detail.last.state === 'stale' ? '算法已經先改成別的了。' : detail.last.said}</p>}
        {change && <Proposed item={item} change={change} tables={tables} scope={scope} onSaid={onSaid} onGone={onGone} />}
        {detail?.unseen && <p className="hint">有人提出修改，用到沒有開放給你看的資料。</p>}
        {item.n > 0 && !item.broken && <>
          <div className="measure-now">
            <p><strong>{name}</strong>{dated && <PeriodPick value={period} onChange={setPeriod} />}</p>
            <p className="measure-number" data-none={now?.value === null || undefined} role="status">{now ? say(now) : ' '}</p>
            {now?.partial && <Hint>你只看得到部分資料，這裡只算你看得到的。</Hint>}
          </div>
          <RecipeBoxes tables={tables} recipe={recipe} pieces={now?.pieces ?? []} />
          {item.note && <p>{item.note}</p>}
          {(dated || fields.length > 0) && <div className="measure-split">
            <label>分開看<select value={by} onChange={(e) => setBy(e.target.value)}><option value="">{dated ? '每個月' : '不分'}</option>{fields.map((f) => <option key={f.name}>{f.name}</option>)}</select></label>
            {split && split.by === by && (by || recent) && <Groups item={item} result={split.result} by={by} onMonth={(from) => setPeriod(monthOf(from))} />}
          </div>}
          {now && now.left.length > 0 && <p className="hint">{leftText(now).join('；')}。</p>}
        </>}
      </div>
      {item.n > 0 && <aside aria-label={`「${name}」的說法與修改`}>
        {unsure.map((w) => <Unsure key={w.word} word={w} name={name} tables={tables} item={item} />)}
        <div><h2>大家也叫它</h2><p className="measure-words">{item.also.length ? item.also.map((w) => <span key={w}>{w}</span>) : <span className="hint">沒有別的叫法</span>}</p></div>
        <div><h2>我自己也叫它<small>別人看不到</small></h2><p className="measure-words">{own.map((w) => <Own key={w.word} word={w} item={item} tables={tables} />)}<button onClick={() => setOpen('word')}>新增說法</button></p></div>
        {detail && <History detail={detail} onBack={async (v) => { const { state } = await api.changeMeasure(id, { recipe: v.recipe, unit: v.unit, note: v.note, also: v.also, base: detail.n, why: `改回第 ${v.n} 版` }); onSaid(state === 'saved' ? `改回第 ${v.n} 版的算法了` : '已經提出來，等負責人決定') }} />}
        {detail && <Checks detail={detail} tables={tables} />}
        <div className="measure-acts">
          <button onClick={() => setOpen('wrong')}>這個數字不對</button>
          {can !== 'none' && !change && <button onClick={() => setOpen('edit')}>改算法</button>}
          {can === 'change' && <span className="toolbar"><button aria-expanded={menu} onClick={() => setMenu(!menu)}>更多 ⋯</button>{menu && <Popover className="menu" onClose={() => setMenu(false)} onPick={() => setMenu(false)}>
            <MenuItem text="改名稱" onClick={() => setOpen('name')} /><MenuItem text="換負責人" onClick={() => setOpen('owner')} /><MenuItem text="刪除" onClick={() => setOpen('delete')} /></Popover>}</span>}
        </div>
      </aside>}
      {open === 'edit' && <MeasureDialog item={item} tables={tables} scope={scope} onClose={() => setOpen(null)} onDone={(_, state) => onSaid(state === 'saved' ? '換成新的算法了' : '已經提出來，等負責人決定；現在的數字不變')} />}
      {open === 'wrong' && <WrongDialog item={item} tables={tables} scope={scope} value={now ? say(now) : ''} onClose={() => setOpen(null)} onSaid={onSaid} />}
      {open === 'word' && <WordDialog item={item} tables={tables} onClose={() => setOpen(null)} />}
      {open === 'name' && <NameDialog title="改名稱" action="儲存" initial={name} onClose={() => setOpen(null)} onSubmit={async (next) => { await api.manageMeasure(id, { name: next }) }} />}
      {open === 'owner' && <NameDialog title="換負責人" action="交給他" hint="寫他的 email；他要能修改這個資料庫。" initial={item.owner ?? ''} onClose={() => setOpen(null)} onSubmit={async (owner) => { await api.manageMeasure(id, { owner }) }} />}
      {open === 'delete' && <ConfirmDialog title={`刪除「${name}」？`} text="大家與 AI 都不能再用這個算法，資料不會動。" action="刪除" onClose={() => setOpen(null)} onConfirm={async () => { await api.removeMeasure(id); onSaid(`刪除「${name}」了`, async () => { await api.restoreMeasure(id) }); onGone() }} />}
    </>
  )
}

const monthOf = (from: string): Period => { const [y, m] = from.split('-').map(Number) as [number, number]; const day = (n: number) => new Date(Date.UTC(y, n, 1)).toISOString().slice(0, 10); return { from: day(m - 1), until: day(m) } }
const shift = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10)
function PeriodPick({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  const [own, setOwn] = useState(false), scope = periodScope(value), custom = typeof value === 'object'
  return (
    <span className="measure-period">
      <select aria-label="哪一段時間" value={own ? 'own' : custom ? 'that' : value} onChange={(e) => { const v = e.target.value; setOwn(v === 'own'); if (v === 'own') onChange({ from: scope.from ?? RECENT().from!, until: scope.until ?? RECENT().until! }); else if (v !== 'that') onChange(v as Period) }}>
        {custom && !own && <option value="that">{spanOf(scope)}</option>}{PERIODS.map((p) => <option key={p}>{p}</option>)}<option value="own">自己選</option>
      </select>
      {own && custom ? <><input type="date" aria-label="從哪一天" value={value.from} onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })} />到<input type="date" aria-label="到哪一天" value={shift(value.until, -1)} onChange={(e) => e.target.value && onChange({ ...value, until: shift(e.target.value, 1) })} /></>
        : !custom && value !== '全部' && <span className="hint">{spanOf(scope)}</span>}
    </span>
  )
}

function Groups({ item: { name, unit, recipe }, result, by, onMonth }: { item: MeasureItem; result: Result; by: string; onMonth: (from: string) => void }) {
  const groups = result.groups ?? [], then = recipe.then, same = then && recipe.first.table === then.piece.table
  if (!groups.length) return <p className="hint">這段時間沒有資料。</p>
  const head = (i: number) => { const p = i ? then!.piece : recipe.first; return same ? `${p.field ?? '筆數'}${i ? '（第二個）' : ''}` : p.table }
  return (
    <>
      <div className="measure-scroll"><table><thead><tr><th scope="col">{by || '月份'}</th>{then && <><th scope="col">{head(0)}</th><th scope="col">{head(1)}</th></>}<th scope="col">{name}</th></tr></thead>
        <tbody>{groups.map((g) => (
          <tr key={g.label ?? ''}><th scope="row">{g.label === null ? '（沒有填）' : by ? g.label : <button className="link" onClick={() => onMonth(g.label!)}>{spanOf(periodScope(monthOf(g.label)))}</button>}</th>
            {then && [0, 1].map((i) => <td key={i}>{g.pieces[i] == null ? '－' : numberOf(g.pieces[i]!)}</td>)}<td>{valueOf(g, unit, recipe.percent)}</td></tr>
        ))}</tbody></table></div>
      {(result.groupCount ?? 0) > groups.length && <p className="hint">共 {result.groupCount!.toLocaleString()} 組，這裡列出前 {groups.length} 組。</p>}
    </>
  )
}

/** 有人提出的修改：現在與改了以後並排，用同一組題目重測，再決定。 */
function Proposed({ item, change, tables, scope, onSaid, onGone }: { item: MeasureItem; change: Change; tables: Table[]; scope: Scope; onSaid: (text: string) => void; onGone: () => void }) {
  const api = useApi(), at = JSON.stringify(timed(change.recipe) ? scope : {}), [compared, setCompared] = useState<Compared | null>(null), [refusing, setRefusing] = useState(false), [said, setSaid] = useState('')
  useEffect(() => { let live = true; api.compareMeasure(item.id, JSON.parse(at) as Scope).then((c) => { if (live) setCompared(c) }, () => {}); return () => { live = false } }, [api, item.id, at, change.id])
  const fresh = !item.n
  const decide = useAction(async (ok: boolean) => { await api.decideMeasure(item.id, change.id, ok, said.trim()); onSaid(ok ? (fresh ? `開始用「${item.name}」了` : '換成新的算法了') : change.mine ? '收回了' : `留著舊的算法${change.by ? `，${shortName(change.by)} 看得到原因` : ''}`); if (!ok && fresh) onGone() }, () => {})
  const say = (r: Result | null) => (r ? valueOf(r, item.unit, change.recipe.percent) : '算不出來')
  const words = [change.unit !== item.unit && `單位改成「${change.unit || '沒有'}」`, change.note !== item.note && `說明改成「${change.note || '沒有'}」`, change.also.join() !== item.also.join() && `大家也叫它「${change.also.join('、') || '沒有'}」`].filter(Boolean)
  return (
    <section className="measure-change" aria-label={fresh ? '等你確認' : '有人提出修改'}>
      <h2>{fresh ? `AI 幫你準備好「${item.name}」了` : `${change.mine ? '你' : shortName(change.by) || '有人'}${change.ai ? '請 AI ' : ''}提出修改`}</h2>
      {change.why && <p>{change.why}</p>}
      <div className="measure-sides">
        {!fresh && <div><h3>現在<span>{say(compared?.now ?? null)}</span></h3><RecipeBoxes tables={tables} recipe={item.recipe} pieces={compared?.now?.pieces ?? []} /></div>}
        <div><h3>{fresh ? '算出來是' : '改成這樣'}<span>{compared ? say(compared.next) : ''}</span></h3><RecipeBoxes tables={tables} recipe={change.recipe} {...(!fresh && { was: item.recipe })} pieces={compared?.next.pieces ?? []} /></div>
      </div>
      <p className="hint">{scopeText(tables, change.recipe, JSON.parse(at) as Scope)}{!fresh && words.length > 0 && `。${words.join('；')}`}</p>
      {compared && <Tests tables={tables} recipe={change.recipe} compared={compared} unit={item.unit} />}
      {!fresh && <p>{changeText(change, item)}</p>}
      {refusing && <label>為什麼不換<input autoFocus maxLength={300} value={said} onChange={(e) => setSaid(e.target.value)} /></label>}
      {decide.error && <p className="error" role="alert">{decide.error}</p>}
      <div className="measure-acts">
        {(change.decide || fresh) && !refusing && <button className="primary" disabled={decide.busy} onClick={() => decide.run(true)}>{fresh ? '開始用' : '同意，現在就換'}</button>}
        {change.decide && !change.mine && !fresh && (refusing ? <><button className="primary" disabled={decide.busy} onClick={() => decide.run(false)}>反對，留舊的</button><button onClick={() => setRefusing(false)}>取消</button></> : <button onClick={() => setRefusing(true)}>反對，留舊的</button>)}
        {(change.mine || fresh) && <button disabled={decide.busy} onClick={() => decide.run(false)}>{fresh ? '不要' : '收回'}</button>}
      </div>
    </section>
  )
}

/** AI 替他記的說法，他確認才算數。 */
function Unsure({ word, name, item, tables }: { word: Word; name: string; item: MeasureItem; tables: Table[] }) {
  const api = useApi(), act = useAction(async (yes: boolean) => { await (yes ? api.sayMeasure({ word: word.word, measure: word.measure, filters: word.filters }) : api.forgetMeasureWord(word.word)) }, () => {})
  return <div className="notice"><strong>你說的「{word.word}」，就是「{name}」嗎？</strong>{word.filters.length > 0 && <p>只算{scopeText(tables, item.recipe, { filters: word.filters })}</p>}{act.error && <p className="error" role="alert">{act.error}</p>}<div className="measure-acts"><button disabled={act.busy} onClick={() => act.run(true)}>對，就是這個意思</button><button disabled={act.busy} onClick={() => act.run(false)}>不是</button></div></div>
}
function Own({ word, item, tables }: { word: Word; item: MeasureItem; tables: Table[] }) {
  const api = useApi(), act = useAction(() => api.forgetMeasureWord(word.word).then(() => {}), () => {})
  return <span>{word.word}{word.filters.length > 0 && <small>只算{scopeText(tables, item.recipe, { filters: word.filters })}</small>}<button className="icon" aria-label={`不再用「${word.word}」`} disabled={act.busy} onClick={() => act.run()}>✕</button></span>
}

function History({ detail, onBack }: { detail: MeasureDetail; onBack: (v: Version) => Promise<void> }) {
  const [latest, ...old] = detail.versions, back = useAction(onBack, () => {})
  if (!latest) return null
  return (
    <div><h2>改過幾次</h2><p>第 {latest.n} 版 <span className="hint">{dayText(latest.at)}{latest.by && ` ${shortName(latest.by)}`}</span></p>
      {old.length > 0 && <details><summary>看以前的 {old.length} 版</summary><ol>{old.map((v) => <li key={v.n}><strong>第 {v.n} 版</strong> {v.text}<span className="hint">{dayText(v.at)}{v.by && `，${shortName(v.by)}`}{v.why && `：${v.why}`}</span>{detail.can !== 'none' && !detail.change && <button className="link" disabled={back.busy} onClick={() => back.run(v)}>改回這一版</button>}</li>)}</ol></details>}
      {back.error && <p className="error" role="alert">{back.error}</p>}</div>
  )
}

function Checks({ detail, tables }: { detail: MeasureDetail; tables: Table[] }) {
  const open = detail.checks.filter((c) => c.state === 'open'), kept = detail.checks.filter((c) => c.state === 'kept')
  if (!detail.checks.length) return null
  return (
    <div>{open.length > 0 && <><h2>有人說不對</h2><ul className="measure-checks">{open.map((c) => <Line key={c.id} check={c} detail={detail} tables={tables} />)}</ul></>}
      {kept.length > 0 && <details><summary>{kept.length} 題正確答案，改算法時會重測</summary><ul className="measure-checks">{kept.map((c) => <Line key={c.id} check={c} detail={detail} tables={tables} />)}</ul></details>}</div>
  )
}
function Line({ check: c, detail, tables }: { check: Check; detail: MeasureDetail; tables: Table[] }) {
  const api = useApi(), [now, setNow] = useState<string | null>(null), [answer, setAnswer] = useState(c.expected ?? ''), decides = detail.can === 'change'
  const say = (v: string | null) => valueOf({ value: v, pieces: [] }, detail.unit, detail.recipe.percent)
  useEffect(() => { let live = true; if (c.state === 'open' && !detail.broken) { const { by: _, ...s } = c.scope; api.workMeasure(detail.id, s).then((r) => { if (live) setNow(valueOf(r, detail.unit, detail.recipe.percent)) }, () => {}) } return () => { live = false } }, [api, c, detail.id, detail.n])
  const act = useAction(async (keep: boolean) => { await (keep ? api.keepMeasureCheck(detail.id, c.id, plain(answer)!) : api.dropMeasureCheck(detail.id, c.id)) }, () => {})
  return (
    <li><strong>{scopeText(tables, detail.recipe, c.scope)}</strong>{c.expected !== null && <span>應該是 {say(c.expected)}</span>}{now !== null && <span className="hint">現在算出 {now}</span>}{c.note && <span>{c.note}</span>}
      {c.state === 'open' && decides && !detail.partial && c.expected === null && <input aria-label="正確答案" inputMode="decimal" value={answer} placeholder="正確答案" onChange={(e) => setAnswer(e.target.value)} />}
      {act.error && <span className="error" role="alert">{act.error}</span>}
      <span className="measure-acts">{c.state === 'open' && decides && !detail.partial && <button disabled={act.busy || plain(answer) === null} onClick={() => act.run(true)}>答案對，以後都測這題</button>}
        {(decides || c.state === 'open') && <button className="link" disabled={act.busy} onClick={() => act.run(false)}>{c.state === 'open' ? '不用處理' : '拿掉'}</button>}</span></li>
  )
}
/** 「1,180,000 元」這樣寫也收。 */
const plain = (text: string) => /^(-?\d{1,20}(?:\.\d{1,10})?)\s*(?:%|％|[^\d\s.]{1,10})?$/.exec(text.replace(/[,，]/g, '').trim())?.[1] ?? null

function WrongDialog({ item, tables, scope, value, onClose, onSaid }: { item: MeasureItem; tables: Table[]; scope: Scope; value: string; onClose: () => void; onSaid: (text: string) => void }) {
  const api = useApi(), [answer, setAnswer] = useState(''), [note, setNote] = useState(''), expected = plain(answer), mine = item.can === 'change'
  const { error, busy, run } = useAction(async () => { await api.doubtMeasure(item.id, scope, expected, note.trim()); onSaid(mine && expected !== null ? '記下了，改算法時會重測這一題' : '已經告訴負責人') }, onClose)
  return (
    <Dialog title="這個數字不對" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <p>「{item.name}」{scopeText(tables, item.recipe, scope)}，現在是 {value}</p>
        <label>應該是多少<input autoFocus inputMode="decimal" value={answer} placeholder="不知道可以不填" onChange={(e) => setAnswer(e.target.value)} /></label>
        <label>哪裡不對<input maxLength={300} value={note} placeholder="例如：少算了上個月補登的" onChange={(e) => setNote(e.target.value)} /></label>
        {answer.trim() && expected === null && <p className="error" role="alert">請只寫數字，例如 1180。</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={busy || !answer.trim() && !note.trim() || !!answer.trim() && expected === null}>{mine ? '記下來' : '告訴負責人'}</button></div>
      </form>
    </Dialog>
  )
}

function WordDialog({ item, tables, onClose }: { item: MeasureItem; tables: Table[]; onClose: () => void }) {
  const api = useApi(), [word, setWord] = useState(''), [filters, setFilters] = useState<Condition[]>([])
  const table = tables.find((t) => t.name === item.recipe.first.table), fields = sharedFields(tables, item.recipe)
  const { error, busy, run } = useAction(async () => { await api.sayMeasure({ word: word.trim(), measure: item.id, filters: filters.map((f) => toCondition(f as Filter)) }) }, onClose)
  return (
    <Dialog title={`我自己怎麼叫「${item.name}」`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <label>我的說法<input autoFocus maxLength={60} value={word} placeholder="例如：我們的成績" onChange={(e) => setWord(e.target.value)} /></label>
        {table && fields.length > 0 && <Only tables={tables} table={table} fields={fields} match="all" filters={filters} text="＋ 只算其中一部分，例如我的部門" onChange={(_, f) => setFilters(f)} />}
        <Hint>只有你看得到。你問問看或問 AI 時，就照這個意思算。</Hint>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={busy || !word.trim() || !filters.every((f) => isComplete(f as Filter))}>儲存</button></div>
      </form>
    </Dialog>
  )
}
