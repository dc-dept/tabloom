import { MAX_CHANGES, type Field, type Row, type Table } from '../../../shared/types.ts'
import { repeating, renews } from '../row/next.ts'
import { type TableParts, leftOut, PAGE } from './tableParts.ts'
import { LinkedRow } from '../table/Relations.tsx'
import { showCards } from '../ui/phone.ts'
import { Said, copyToClipboard } from '../ui/ui.tsx'
import { moneyIn } from '../ui/names.ts'
import { digitsOf } from '../row/adjust.ts'
import { totalText, conditionText } from '../ui/format.ts'
import { saveRows } from '../ui/files.ts'
import { useState, useEffect } from 'react'
import { SAVED } from '../api.ts'

/** 改完一格就說存好了，過一下自己消失；不然只看得到格子變了，不知道有沒有存進去。 */
function SavedMark() {
  const [at, setAt] = useState(0)
  useEffect(() => { const saved = () => setAt(Date.now()); addEventListener(SAVED, saved); return () => removeEventListener(SAVED, saved) }, [])
  useEffect(() => { if (!at) return; const timer = setTimeout(() => setAt(0), 3000); return () => clearTimeout(timer) }, [at])
  // 位置一直留著，出現和消失時旁邊的按鈕才不會移動。
  return <span className="saved-mark" role="status">{at ? '✓ 已存好' : ''}</span>
}

/** 自己看得到的範圍，用一句話說明。 */
const limitText = ({ limit, fields }: Table) => limit!.filters.length ? conditionText(limit!, fields) : '看得到哪幾筆，和這些內容所屬的那張表一樣'

/** 最下面那一列：選了幾筆能做的事、筆數、新增，與完成後的訊息。 */
export function TableFoot({ parts }: { parts: TableParts }) {
  const {
    onMap, db, table, view, tables, reload, api, origin, phone, cards, page, picking, setPicking, setError, modal, setModal, panel, notice, setNotice,
    checked, setChecked, ranged, setRanged, dueBy, next, history, adding, layout, isForm, refresh, queue, news, setNews, fail, say, relocatable, known,
    check, chooseAll, askRemove, step, undo, redo, fields, total, groupBy, partly, settled, gain, careLine, low, pickable, add, beside, choosing, pager,
    offers,
  } = parts
  const copyable = table.can.insert && !!table.fields.find((f) => f.primaryKey)?.readonly
  /** 勾選的那幾筆；在別頁勾的也算。 */
  const chosen = () => known().filter((r) => checked.has(r.id!))
  // 挑幾筆多半就是想知道加起來多少。
  const pickedSum = (() => {
    const f = checked.size > 1 ? moneyIn(table) : undefined, rows = f ? chosen() : []
    if (!f || rows.length !== checked.size) return null
    const sum = rows.reduce((n, r) => n + Number(r.values[f.name] ?? 0), 0).toFixed(digitsOf(rows.map((r) => r.values[f.name])))
    return Number.isFinite(Number(sum)) ? { name: f.name, text: totalText(f, 'sum', sum) } : null
  })()
  /** 只下載勾選的那幾筆；已經不符合篩選、不在畫面上的也算。 */
  const downloadChosen = async () => {
    const rows = chosen(), file = saveRows(`${table.name}（選取的 ${rows.length} 筆）`, fields, rows, await origin(table, { what: `選取的 ${rows.length.toLocaleString()} 筆` }))
    say(`已下載「${file}」，共 ${rows.length.toLocaleString()} 筆`, false)
  }
  /** 一次改好幾筆之前，先等剛才改的存好，再拿最新的內容；別頁勾的也是。 */
  const changeChosen = (settle?: Field) => {
    const picked = chosen()
    queue.last.then(async () => {
      const fresh = new Map<string, Row>()
      for (let at = 0; at < picked.length; at += 200) {
        const { rows } = await api.query(table.name, { match: 'all', filters: [{ field: table.primaryKey!, op: 'oneOf', value: picked.slice(at, at + 200).map((r) => r.id!).join('、') }], sorts: [], search: '', offset: 0, limit: 200 })
        for (const r of rows) fresh.set(r.id!, r)
      }
      setModal({ type: 'bulk', rows: picked.flatMap((r) => fresh.get(r.id!) ?? []), ...(settle && { field: settle, settle: true }) })
    }).catch(fail)
  }
  /** 只選兩筆、只有一欄的人或名稱不同時，可以直接對調。 */
  const pairOf = () => {
    const two = checked.size === 2 && table.can.update ? chosen() : []
    const [a, b] = two, same = (f: Field) => (a!.values[f.name] ?? null) === (b!.values[f.name] ?? null)
    const differ = a && b ? table.fields.filter((f) => !f.readonly && ['select', 'person', 'link'].includes(f.kind) && !same(f)) : []
    // 打字的欄位只有在其他內容都一樣時才算，例如值日表只有日期和人；兩筆費用的項目不同，不是要對調。
    const typed = a && b && !differ.length ? table.fields.filter((f) => !f.readonly && !f.primaryKey && f.kind !== 'date' && !same(f)) : []
    if (typed.length === 1 && typed[0]!.kind === 'text') differ.push(typed[0]!)
    return differ.length === 1 && table.fields.some((f) => f.kind === 'date' && !f.readonly && !same(f)) ? { a: a!, b: b!, field: differ[0]! } : null
  }
  const pair = pairOf()
  const swapPair = async ({ a, b, field }: NonNullable<typeof pair>) => {
    const [x, y] = [a.values[field.name] ?? null, b.values[field.name] ?? null]
    await history.apply({ update: [{ id: a.id!, values: { [field.name]: y }, expect: { [field.name]: x } }, { id: b.id!, values: { [field.name]: x }, expect: { [field.name]: y } }] })
    setChecked(new Set())
    say(`已把這兩筆的「${field.name}」對調`)
    refresh()
  }
  /** 選了幾筆時，看不到的也要說清楚：還有幾筆沒選、別頁的有沒有算進來。 */
  const pickedNote = (() => {
    if (!page || !checked.size) return ''
    const left = total - checked.size, away = checked.size - page.rows.filter((r) => r.id && checked.has(r.id)).length
    const elsewhere = away > 0 ? `${groupBy.length ? '含別頁和收起來的' : '含別頁'} ${away.toLocaleString()} 筆` : ''
    if (left === 0) return `全部都選了${elsewhere && `，${elsewhere}`}`
    return [left > 0 && left < checked.size && `${left.toLocaleString()} 筆沒選`, elsewhere, total > MAX_CHANGES && checked.size >= PAGE && `一次最多改 ${MAX_CHANGES.toLocaleString()} 筆`].filter(Boolean).join('，')
  })()
  const rangeOffer = !cards && !layout && ranged.length > 1 && <button className="link" data-use="tick-range" onClick={() => { check(new Set([...checked, ...ranged])); setRanged([]) }}>勾選這 {ranged.length} 筆</button>

  return (
    <>
      {/* 選了幾筆時，最下面那一列留給那幾筆的動作，建議另外放一列。 */}
      {checked.size > 0 && !(phone && cards) && offers}
      {/* 報告與跨表沒有下面那一排的工具，只放由誰負責。 */}
      {low && layout?.page && <footer className="status"><div className="about">{careLine}</div></footer>}
      {!isForm && !layout?.page && <footer className="status">
        {checked.size > 0 ? (
          <span className="selected-rows" role="status"><span className="picked-count">已選取 {checked.size.toLocaleString()} 筆{pickedSum && <small>「{pickedSum.name}」合計 <strong>{pickedSum.text}</strong></small>}{pickedNote && <small>{pickedNote}</small>}</span>
            {rangeOffer}
            {total > checked.size && total <= MAX_CHANGES && page!.rows.every((r) => r.id && checked.has(r.id)) && <button onClick={() => { chooseAll().catch(fail) }}>選取全部 {total.toLocaleString()} 筆</button>}
            {table.can.update && <button className="primary" onClick={() => (settled ? changeChosen() : setModal({ type: 'bulk', rows: chosen() }))}>一起修改</button>}
            {table.can.update && settled && !settled.paid.readonly && <button onClick={() => changeChosen(settled.paid)}>登記繳清</button>}
            {table.can.update && table.can.delete && table.restorable && checked.size > 1 && checked.size <= 10 && <button onClick={() => setModal({ type: 'merge', rows: chosen() })}>合併成一筆</button>}
            {pair && <button onClick={() => { swapPair(pair).catch(fail) }}>對調「{pair.field.name}」</button>}
            <button onClick={() => void downloadChosen()}>下載這 {checked.size.toLocaleString()} 筆</button>
            {copyable && checked.size <= 1000 && <button onClick={() => setModal({ type: 'copy', rows: chosen() })}>複製成新的</button>}
            {relocatable && <button onClick={() => setModal({ type: 'relocate', rows: chosen() })}>搬到另一個資料庫</button>}
            {next && (view?.config.remind || repeating(table, dueBy)!.last || repeating(table, dueBy)!.period || renews(table, repeating(table, dueBy)!)) && <button data-use="next" title={`${next}：把「${repeating(table, dueBy)!.next.name}」往後排`} onClick={() => setModal({ type: 'next', rows: chosen() })}>「{repeating(table, dueBy)!.next.name}」排下一次</button>}
            {table.can.delete && <button className="danger" title={table.restorable ? '刪除後可以復原' : undefined} onClick={() => askRemove(chosen())}>刪除 {checked.size} 筆{table.restorable && <small aria-hidden>可復原</small>}</button>}
            <button className="link" onClick={() => { setChecked(new Set()); setPicking(false) }}>取消選取</button></span>
        ) : page && !beside && <span>共 {total.toLocaleString()} 筆{table.limit ? <span className="hint" title={limitText(table)}>。管理者設定你只看得到部分資料</span> : partly.length > 0 && <span className="hint partial">。{partly.map((f) => `「${f.name}」`).join('、')}只算你看得到的資料</span>}</span>}
        {low && !checked.size && <div className="about"><LinkedRow db={db} table={table} tables={tables} onMap={onMap} />{careLine}</div>}
        {!checked.size && rangeOffer}
        {!(phone && cards) && !checked.size && offers}
        {!checked.size && !notice && <SavedMark />}
        {/* 視窗或側邊開著時不說，關掉就會自己換上。 */}
        {news && !panel && !modal && !adding && <button className="link news" onClick={() => { setNews(false); void reload(); refresh() }}>有新的內容，按這裡更新</button>}
        {/* 手機上勾了以後，下面留給那幾筆的動作。 */}
        {!beside && !(phone && checked.size > 0) && add(false)}
        {pickable && (!phone || choosing) && <button className="link" onClick={() => setPicking(!picking)}>{picking ? '不選了' : '選取'}</button>}
        {!layout && phone && !cards && <button className="link" onClick={() => showCards(true)}>改看卡片</button>}
        {!(phone && cards) && pager}
      </footer>}
      {notice && (
        <p className="toast" data-tap={phone || undefined} role="status" onClick={(e) => { /* 手機上按一下訊息就收起來，不必對準小小的 ✕。 */ if (phone && !(e.target as Element).closest('button, a')) setNotice(null) }}><Said text={notice.text} />{typeof notice.undo === 'function'
          ? <button className="link" onClick={() => { const back = notice.undo as () => Promise<unknown>; setNotice(null); back().then(reload).then(refresh).catch((e: Error) => setError(e.message)) }}>復原</button>
          : notice.undo && undo && <button className="link" onClick={() => step(undo)}>復原</button>}
          {notice.review && <button className="link" onClick={() => { setNotice(null); setModal({ type: 'recent' }) }}>只改回其中幾筆</button>}
          {notice.redo && redo && <button className="link" onClick={() => step(redo)}>不要復原</button>}
          {notice.also && <button className="link" onClick={() => { const { update, done } = notice.also!; setNotice(null); history.apply({ update }).then(({ skipped }) => { say(done + leftOut(skipped)); refresh() }, fail) }}>{notice.also.text}</button>}
          {notice.next && !('copy' in notice.next) && ('href' in notice.next ? <a className="link" href={notice.next.href}>{notice.next.text}</a>
            : <button className="link" data-fill={(notice.next as { fill?: boolean }).fill || undefined} onClick={() => { const { run } = notice.next as { run: () => Promise<void> }; setNotice(null); run().catch(fail) }}>{notice.next.text}</button>)}
          {notice.next && 'copy' in notice.next && <button className="link" onClick={() => { if (copyToClipboard((notice.next as { copy: string }).copy)) say('連結已複製，貼給同事就可以了', false) }}>{notice.next.text}</button>}
          {notice.other && <>或<button className="link" onClick={() => { const { run } = notice.other!; setNotice(null); run().catch(fail) }}>{notice.other.text}</button></>}
          {notice.gain && <button className="link" data-use="gain" title={notice.gain.why} onClick={() => gain(notice.gain!.action)}>{notice.gain.text}</button>}
          <button className="icon" aria-label="關閉訊息" onClick={() => setNotice(null)}>✕</button></p>
      )}
    </>
  )
}
