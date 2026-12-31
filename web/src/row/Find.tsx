import { useEffect, useRef, useState } from 'react'
import { searchTerms, splitMulti, type Field, type FindResult, type Row, type Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { aboutPeople, finished, HandOver, holds, isTitle, placesOf } from '../care/HandOver.tsx'
import { display, linkedNames, personName, rowTitle } from '../ui/format.ts'
import { linkTo } from '../ui/place.ts'
import { PICTURES } from '../ui/names.ts'
import { usePhone } from '../ui/phone.ts'
import { TellMissing } from '../care/Missing.tsx'
import { Together } from '../table/Relations.tsx'
import { Shelf } from './Shelf.tsx'
import type { Unseen } from '../../../shared/table/similar.ts'
import { Locked } from '../table/Similar.tsx'
import { Chip, Found, Hint } from '../ui/ui.tsx'

/** 一個搜尋框找遍看得到的每一張表。不必先知道資料放在哪裡。 */
export function Find({ db, tables, start, manager, onText, onShow, onMap, onAsk }: {
  db: string; tables: Table[]; /** 打開關係圖。 */ onMap: () => void; start: string; /** 自己就是管理者時是 null。 */ manager: string | null
  onText: (text: string) => void; onShow: (table: string, search: string) => void; /** 問題交給平台的助手時是 null。 */ onAsk: ((question: string) => void) | null
}) {
  const api = useApi()
  const [text, setText] = useState(start)
  /** 看完相符的，還想看寫法很像的。 */
  const [near, setNear] = useState(false)
  const [found, setFound] = useState<{ text: string; near: boolean; version: number; result: FindResult } | null>(null)
  const [error, setError] = useState('')
  /** 改完之後重新找一次。 */
  const [version, setVersion] = useState(0)
  const [done, setDone] = useState<{ text: string; undo: (() => Promise<void>) | null } | null>(null)
  const input = useRef<HTMLInputElement>(null)
  // 再打開時選取上次的字，直接打就換掉。
  useEffect(() => { input.current!.select() }, [])
  const typed = text.trim()
  useEffect(() => {
    onText(typed)
    if (!typed) { setFound(null); setError(''); return }
    const abort = new AbortController()
    const timer = setTimeout(() => {
      api.find(typed, near, abort.signal).then((result) => { setFound({ text: typed, near, version, result }); setError('') }, (e: Error) => { if (!abort.signal.aborted) setError(e.message) })
    }, found ? 250 : 0)
    return () => { clearTimeout(timer); abort.abort() }
  }, [api, typed, near, version])
  /** 有這種表，但還沒有開放給他。 */
  const [locked, setLocked] = useState<Unseen[]>([])
  useEffect(() => {
    setLocked([])
    if (typed.length < 2) return
    const abort = new AbortController(), timer = setTimeout(() => { api.unseen(typed, [], true, abort.signal).then(setLocked, () => {}) }, 400)
    return () => { clearTimeout(timer); abort.abort() }
  }, [api, typed])
  const busy = !!typed && !error && (found?.text !== typed || found.near !== near)

  return (
    <section className="find" aria-label="找所有表格">
      <header className="table-head">
        <h1>找所有表格</h1>
        <input ref={input} type="search" autoFocus maxLength={200} aria-label="在所有表格裡找" value={text} placeholder="人名、編號、電話或表格名稱" onChange={(e) => { setText(e.target.value); setNear(false) }} />
        {!typed && <Hint>一次找遍你看得到的 {tables.length} 張表。用空格隔開幾個詞，會找同時有這些詞的那一筆。</Hint>}
      </header>
      <div className="find-body" aria-live="polite" aria-busy={busy}>
        {error && <p className="error" role="alert">{error}</p>}
        {done && <Hint className="notice" role="status">{done.text}。{done.undo && <button className="link" onClick={() => { const { undo } = done; setDone(null); undo!().then(() => { setDone({ text: '已復原', undo: null }); setVersion((n) => n + 1) }, (e: Error) => setError(e.message)) }}>復原</button>}</Hint>}
        {busy && <p className="find-busy" role="status">正在找「{typed}」…</p>}
        {locked.length > 0 && <div className="similar" role="status"><Locked list={locked} /></div>}
        {typed && found && <Results key={found.text} onChanged={(text, undo) => { setDone({ text, undo }); setVersion((n) => n + 1) }} db={db} tables={tables} manager={manager} {...found} locked={locked.length > 0} stale={found.version !== version} onShow={onShow} onAsk={onAsk} onNear={() => setNear(true)} onOnly={(t) => { setText(t); input.current!.focus() }} />}
        {(!typed || typed === start.trim() && found) && <Shelf db={db} tables={tables} />}
        {!typed && <Together db={db} tables={tables} onMap={onMap} />}
      </div>
    </section>
  )
}

function Results({ db, tables, manager, text, near, stale, result, locked, onShow, onAsk, onNear, onOnly, onChanged }: {
  db: string; tables: Table[]; manager: string | null; text: string; near: boolean; /** 剛改過，還在重新找；這時接著換會漏掉幾張表。 */ stale: boolean; result: FindResult; /** 上面已經列出沒有開放給他的表。 */ locked: boolean
  onShow: (table: string, search: string) => void; onAsk: ((question: string) => void) | null; onNear: () => void; onOnly: (text: string) => void
  onChanged: (text: string, undo: (() => Promise<void>) | null) => void
}) {
  const { how, named, fewer, maybe, unfinished } = result
  const all = result.tables.flatMap((t) => { const table = tables.find((x) => x.name === t.table); return table ? [{ ...t, table }] : [] })
  // 連到它的紀錄可能很多，先列出它本身；沒有本身時才列紀錄。
  const own = all.filter((t) => !t.mentions)
  const main = own.length ? own : all.slice(0, 3)
  const others = all.filter((t) => !main.includes(t))
  const typed = [...new Set(searchTerms(text))]
  const short = fewer.map((f) => ({ word: typed[f.without]!, rest: typed.toSpliced(f.without, 1).join(' '), total: f.total }))
  const terms = how === 'exact' ? searchTerms(text) : how === 'fewer' ? searchTerms(short[0]!.rest) : []
  // 打的正好是某幾欄的內容時，可以一次換掉；只是備註裡提到的不算。
  const held = how === 'exact' && all.length ? placesOf(all.map((t) => t.table), text).filter(({ table, field }) => all.some((t) => t.table === table && (t.rows.some((r) => holds(field, r, text)) || (t.total > t.rows.length && field.options?.length)))) : []
  // 標題只有一筆是這個名字的，多半是名冊裡他自己，光有這一筆不必問要不要換。
  const inside = held.filter((p) => !isTitle(p))
  const places = inside.length || held.some(({ table, field }) => all.some((t) => t.table === table && t.rows.filter((r) => holds(field, r, text)).length > 1)) ? held : []
  /** 只剩已經結束的，就不用再催他換。 */
  const over = inside.length > 0 && inside.every(({ table, field }) => all.every((t) => t.table !== table || t.rows.every((r) => !holds(field, r, text) || finished(r, table)) && t.total <= t.rows.length))
  const [handing, setHanding] = useState(false)
  const total = main.reduce((n, t) => n + t.total, 0)
  const late = unfinished.length > 0 && <p className="notice warn" role="status">「{unfinished.join('」「')}」的資料很多，這次沒有找完。可以直接打開那張表再搜尋。</p>
  const ask = onAsk && <button onClick={() => onAsk(text)}>用一句話問「{text}」</button>
  return (
    <>
      {late}
      {named.length > 0 && <p className="find-tables">{named.map((name) => <button key={name} onClick={() => onShow(name, '')}>打開表格「{name}」</button>)}</p>}
      {how === 'near' && all.length > 0 && (
        <p className="notice warn" role="status"><strong>{near ? `讀音或寫法和「${text}」很像的：` : `你看得到的 ${tables.length} 張表裡都沒有「${text}」。`}</strong>{!near && '下面是很像的。'}</p>
      )}
      {how === 'fewer' && (
        <div className="notice warn" role="status"><strong>沒有一筆符合「{short[0]!.word}」。</strong>下面是不看這個詞找到的。
          {maybe.length > 0 && <p className="find-tables">也許是指：{maybe.map((m) => <button key={m} onClick={() => onOnly(`${short[0]!.rest} ${m}`)}>{m}</button>)}</p>}</div>
      )}
      {!all.length && !named.length && locked && <Hint role="status">你看得到的表裡沒有「{text}」。</Hint>}
      {!all.length && !named.length && !locked && (
        <div className="find-none" role="status">
          {short.length > 0 ? (
            <><h2>沒有一筆同時有{searchTerms(text).map((t) => `「${t}」`).join('和')}</h2><p>少看一個詞的話：</p>
              {short.map((a) => <button key={a.word} onClick={() => onOnly(a.rest)}>「{a.rest}」有 {a.total.toLocaleString()} 筆</button>)}</>
          ) : (
            <><h2>{unfinished.length ? '找過的表格裡' : `你看得到的 ${tables.length} 張表裡都`}沒有「{text}」</h2><p>也沒有讀音或寫法很像的。{manager && `沒有開放給你的資料找不到，要確認的話請問管理者（${manager}）。`}</p>
              {near ? null : ask} <TellMissing key={text} tables={tables} text={text} /></>
          )}
        </div>
      )}
      {how !== 'near' && total > 0 && <Hint role="status">{own.length ? `找到 ${total.toLocaleString()} 筆` : `有 ${all.length} 張表提到`}，最像的在前面。</Hint>}
      {places.length > 0 && <p className="find-hand">「{text}」填在{[...new Set(places.map((p) => `「${p.table.name}」的「${p.field.name}」`))].slice(0, 4).join('、')}。{over && '看起來都已經結束，多半不用換。'}<button className={over ? 'link' : undefined} disabled={stale} onClick={() => setHanding(true)}>{aboutPeople(places) ? '全部交給別人' : '全部換成別的'}</button></p>}
      {handing && <HandOver all name={text} tables={tables} places={places} onClose={() => setHanding(false)} onDone={onChanged} />}
      {main.map((t) => <Section key={t.table.name} db={db} tables={tables} {...t} terms={terms} onShow={onShow} />)}
      {others.length > 0 && (
        <div className="find-others"><h2>也提到「{terms.join(' ') || text}」的紀錄</h2>
          {others.map((t) => <button key={t.table.name} onClick={() => onShow(t.table.name, t.search ?? '')}>{t.table.name} <span className="hint">{t.total.toLocaleString()} 筆</span></button>)}</div>
      )}
      {how === 'exact' && all.length > 0 && <p className="find-more">不是這些？<button className="link" onClick={onNear}>找讀音或寫法很像的</button></p>}
    </>
  )
}

function Section({ db, tables, table, total, rows, search, terms, onShow }: {
  db: string; tables: Table[]; table: Table; total: number; rows: Row[]; search: string | null; terms: string[]; onShow: (table: string, search: string) => void
}) {
  const titles = rows.map((r) => titleOf(table, r))
  // 只在找的就是這個名字時提醒；設備這類本來就很多同名的不必說。
  const twin = titles.find((t, i) => titles.indexOf(t) !== i && (search === null || searchTerms(search).some((x) => x.toLowerCase() === t.toLowerCase()) || t.toLowerCase() === search.toLowerCase()))
  return (
    <section className="find-table">
      <h2>{search !== null ? <button className="link" title={`打開「${table.name}」，只看這 ${total.toLocaleString()} 筆`} onClick={() => onShow(table.name, search)}>{table.name}</button> : table.name} <span className="hint">{total.toLocaleString()} 筆</span>
        {twin && <span className="find-twin">有好幾筆都叫「{twin}」，看清楚是哪一筆</span>}</h2>
      <ul>{rows.map((row, i) => <Item key={row.id ?? i} db={db} tables={tables} table={table} row={row} rows={rows} terms={terms} />)}</ul>
      {total > rows.length && (search !== null
        ? <button className="link" onClick={() => onShow(table.name, search)}>看全部 {total.toLocaleString()} 筆，再挑條件縮小</button>
        : <Hint>這裡先列出 {rows.length} 筆，多打幾個字會更準。</Hint>)}
    </section>
  )
}

const titleOf = (table: Table, row: Row) => {
  const f = table.fields.find((x) => x.name === table.labelField)
  return (f && display(f, row)) || rowTitle(table, row)
}

function Item({ db, tables, table, row, rows, terms }: { db: string; tables: Table[]; table: Table; row: Row; rows: Row[]; terms: string[] }) {
  const phone = usePhone()
  const text = (f: Field, r = row) => (f.kind === 'person' && r.values[f.name] ? personName(f, display(f, r)) : display(f, r))
  const has = (s: string) => terms.some((t) => s.toLowerCase().includes(t.toLowerCase()))
  // 找到的地方排最前面，再來是問到的欄位；同名時先列出不一樣的地方。
  const weight = (f: Field) => (has(display(f, row)) ? 0 : has(f.name) ? 1 : f.kind === 'longtext' ? 4 : rows.length > 1 && rows.some((r) => text(f, r) !== text(f)) ? 2 : 3)
  const fields = table.fields.filter((f) => f.name !== table.labelField && !(f.primaryKey && f.readonly) && f.kind !== 'checkbox' && text(f) )
  const shown = fields.filter((f) => f.kind !== 'image').toSorted((a, b) => weight(a) - weight(b)).slice(0, phone ? 5 : 8)
    // 挑出來以後照表格的順序排，每一筆同一格都是同一欄，往下看才快。
    .toSorted((a, b) => fields.indexOf(a) - fields.indexOf(b))
  const title = titleOf(table, row)
  const visible = (f: Field) => !f.lookup && !!f.linkTable && tables.some((t) => t.name === f.linkTable && t.primaryKey)
  const value = (f: Field) => {
    // 整串網址看不出是什麼，說有圖片就好。
    if (f.kind === 'select') return <Chip field={f} value={text(f)} terms={terms} />
    if (PICTURES.test(f.name) && /^https?:/.test(text(f)) && !terms.some((t) => text(f).toLowerCase().includes(t.toLowerCase()))) return '有'
    if (!visible(f)) return <Found text={text(f)} terms={terms} />
    // 人名、設備可以直接點過去，不必先打開這一筆。
    const ids = f.kind === 'links' ? splitMulti(row.values[f.name]) : [String(row.values[f.name])]
    const names = f.kind === 'links' ? linkedNames(f, row) : [text(f)]
    return ids.map((id, i) => <a key={id} href={linkTo(db, f.linkTable!, id)} title={`打開「${f.linkTable}」裡的這一筆`}><Found text={names[i]!} terms={terms} /></a>)
  }
  return (
    <li className="find-row" onClick={(e) => { if (row.id && !(e.target as Element).closest('a') && !getSelection()?.toString()) location.hash = new URL(linkTo(db, table.name, row.id)).hash }}>
      <h3>{row.id ? <a href={linkTo(db, table.name, row.id)}><Found text={title} terms={terms} /></a> : title}</h3>
      <dl>{shown.map((f) => <div key={f.name}><dt>{f.name}</dt><dd className={f.kind === 'longtext' ? 'find-long' : undefined}>{value(f)}</dd></div>)}</dl>
    </li>
  )
}
