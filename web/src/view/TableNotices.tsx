import { Signs } from '../row/Sign.tsx'
import { go, tableHref } from '../ui/place.ts'
import { rowTitle, display, totalLabel, totalText } from '../ui/format.ts'
import { ArchivedNotice } from '../care/IdleTables.tsx'
import { Notices } from '../ui/ui.tsx'
import { resume, dropDraft } from '../row/drafts.ts'
import { AdviceBar } from '../care/Advice.tsx'
import { type TableParts, leftOut } from './tableParts.ts'
import { moneyIn, routineOf } from '../ui/names.ts'
import { adviceKey, type Group, searchTerms, type Table, type Row, type Change } from '../../../shared/types.ts'
import { dateText } from '../../../shared/row/look.ts'
import { leftOf, leftText, askText } from '../table/Made.tsx'
import { GateNote } from '../access/Gate.tsx'
import { waitingAct, waitingText } from '../ai/ai.ts'
import { HandedNote } from '../care/Handoff.tsx'
import { QuietNote, isStale } from '../care/CheckDialog.tsx'
import { goneText } from './gone.ts'
import { clockText } from '../notify/TeamsDialog.tsx'
import { SamplesBar } from '../learn/Templates.tsx'
import { arrive, recordAgain } from '../row/history.ts'
import { someFields, whyText } from '../../../shared/table/tidied.ts'
import { NarrowBar } from './NarrowBar.tsx'
import { FarMatch } from './FarMatch.tsx'
import { sayFields, storedOf, saidText, flash } from '../ask/sayFields.ts'
import { SayBar } from '../ask/Say.tsx'
import { clock } from '../api.ts'
import type { SayChange } from '../../../shared/ask/say.ts'
import { seatsIn } from '../row/amount.ts'
import { type Numbered, assign, byKind } from '../row/serial.ts'

/** 還沒有號碼的，照登記的先後接著編；每個部門各編各的時，各自接著自己的最後一號。 */
function Numbers({ serial, onRun }: { serial: Numbered & { blanks: Row[] }; onRun: (change: Change) => void }) {
  const { field, by, blanks } = serial
  const { codes: list, change } = assign(serial, blanks)
  const kinds = [...byKind(list, (x) => x.code.prefix).values()].map((l) => `${l[0]!.text}${l.length > 1 ? ` 到 ${l.at(-1)!.text}` : ''}`)
  return (
    <p className="tip">有 {blanks.length} 筆還沒有「{field}」。{by === undefined ? '照登記的先後' : `每個「${by}」照自己的最後一號`}<button className="link" onClick={() => onRun(change)}>接著編：{kinds.slice(0, 4).join('、')}{kinds.length > 4 && '…'}</button></p>
  )
}

const seatsOf = (table?: Table) => table && seatsIn(table)?.name

/** 資料上方的告示、提醒與一次一個的建議。 */
export function TableNotices({ parts }: { parts: TableParts }) {
  const {
    handed, onSaw, quiet, waiting, onReview, me, db, manager, table, view, tables, reload, onPasteData, api, side, cards, aim, joins, draft, setDraft,
    search, setOffset, page, error, setError, setModal, panel, setPanel, checked, next, history, drafts, version, tool, setTool, fixing, setFixing, layout,
    shared, keeper, isForm, advice, setAdvice, refused, refusal, question, config, dirty, aiming, refresh, sampling, setSampling, filters, only, setOnly,
    answered, unanswered, queryKey, routine, serial, unsaved, clash, setClash, fail, made, say, askAi, saying, setSaying, canSay, settle, saveCell, series,
    reopenAt, step, undo, overtaken, change, gone, total, mine, reported, gains, counts, setCounts, groupAll, countBy, byPill, gainsHidden, gain, signs,
  } = parts
  /** 還沒儲存、現在也沒有打開著的內容。 */
  // 從這一筆替別張表新增時，那一筆正在眼前填，不算填到一半。
  const unfinished = drafts.filter((d) => d.db === db && !(panel && d.table === table.name && d.row === (panel.row?.id ?? null)) && !(panel?.row && d.table !== table.name && d.row === null)).at(-1)
  /** 這張表存的是哪張表攤開的欄位。 */
  const source = tables.find((t) => t.fields.some((f) => f.cell?.table === table.name))
  const applySaid = async (list: SayChange[], spoken: boolean): Promise<string> => {
    const shown = [...page?.rows ?? [], ...(panel?.row ? [panel.row] : [])], rowOf = (id: string) => shown.find((r) => r.id === id)!
    const update = list.flatMap((c) => {
      const row = rowOf(c.id), values = Object.fromEntries(Object.entries(storedOf(table.fields, c.values)).filter(([n, v]) => String(row.values[n] ?? '') !== String(v ?? '')))
      return Object.keys(values).length ? [{ id: c.id, values, expect: Object.fromEntries(Object.keys(values).map((n) => [n, row.values[n] ?? null])) }] : []
    })
    if (!update.length) return '本來就是這樣，沒有改。'
    const done = list.map((c) => { const row = rowOf(c.id); return `「${rowTitle(table, row)}」${Object.entries(c.values ?? {}).map(([n, v]) => { const was = display(table.fields.find((f) => f.name === n)!, row); return `${n}${was ? `從「${was}」` : ''}改成「${saidText(v)}」` }).join('，')}` }).join('；')
    try {
      const { skipped, rows } = await history.apply({ update, spoken })
      if (skipped === update.length) { overtaken(); return '還沒改，剛被同事改過。' }
      setPanel((p) => { const row = p?.row && rows.find((r) => r.id === p.row!.id); return row ? { ...p, row } : p })
      settle(rows, [...new Set(update.flatMap((u) => Object.keys(u.values)))])
      say(done + leftOut(skipped)); flash(update)
      return ''
    } catch (e) { return `沒有儲存：${(e as Error).message}` }
  }
  const aimField = aiming?.total && table.fields.find((f) => f.name === aiming.total!.field)
  // 篩選之後才最需要的：先篩交期再挑最便宜的；篩出還沒結案的，再看誰手上最多。
  const once = (by: string) => !!page && total <= page.rows.length && new Set(page.rows.map((r) => JSON.stringify(r.values[by]))).size === page.rows.length
  const further = filters.length === 0 || config.filters.some((f) => table.fields.find((x) => x.name === f.field)?.kind === 'checkbox') ? []
    : gains.filter(({ action: a }) => a.type === 'amount' || (a.type === 'lowest' && !once(a.by)) || (a.type === 'group' && !config.group && (/負責|承辦|擔當|經辦|處理人|業務員/.test(a.field) || table.fields.find((f) => f.name === a.field)?.formula?.bands) && !config.filters.some((f) => f.field === a.field)))
  // 手機上放在資料後面，才不會一打開先看到好幾排按鈕。
  /** 輪到我確認內容：約定的時間到了，或停下來很久。 */
  const toConfirm = keeper && (table.check?.mine ? isStale(table) : !!quiet && !table.check)

  return (
    <>
      <Signs list={signs} home={table.name} onVisit={(name) => go(db, name)} onEdit={keeper ? () => setModal({ type: 'sign' }) : undefined} />
      {!table.primaryKey && <p className="banner">這張表沒有單一欄位的主鍵，無法辨識每一筆資料，所以只能檢視。</p>}
      {error && <p className="banner error" role="alert">{error} <button className="icon" aria-label="關閉訊息" onClick={() => setError('')}>✕</button></p>}
      {unsaved && <p className="banner error" role="alert">連不上伺服器，剛才改的還沒存好。先不要關掉這一頁，連上後會自動存。</p>}
      {clash && (
        <p className="banner error" role="alert">沒有存：「{rowTitle(table, clash.row)}」的「{clash.field.name}」剛被{clash.by ? ` ${clash.by.split('@')[0]} ` : '同事'}改成「{display(clash.field, clash.row) || '空白'}」。
          <button onClick={() => { const { row, field, mine, label } = clash; saveCell(row, field, mine, label) }}>還是用我填的「{clash.label ?? (String(clash.mine ?? '') || '空白')}」</button>
          <button className="icon" aria-label="關閉訊息" onClick={() => setClash(null)}>✕</button></p>
      )}
      {table.archived && <ArchivedNotice table={table} manager={manager} reload={reload} onDelete={() => setModal({ type: 'deleteTable' })} />}
      <Notices>
        {view?.loose && !layout?.page && !dirty && <p className="tip" role="status"><span>「{view.name}」的篩選用到你看不到的欄位，所以下面列出的和原本的不一樣。</span></p>}
        {fixing && (
          <p className="banner" role="status">這裡只列出有衝突的那幾筆。改好後，接著開始擋下。
            <button className="primary" onClick={() => { setFixing(null); setDraft(null); setModal({ type: 'rules', ...fixing }) }}>改好了，繼續設定</button>
            <button className="link" onClick={() => { setFixing(null); setDraft(null) }}>先不設定，看全部資料</button></p>
        )}
        {aiming && !layout && !isForm && page && (only || joins || !aiming.within.length) && (
          <p className="tip" role="status"><span>報告的「{aiming.name}」就是這 {total.toLocaleString()} 筆{aimField && <>，{totalLabel(aiming.total!.op, aimField.kind)} <strong>{totalText(aimField, aiming.total!.op, page.totals[aimField.name])}</strong></>}。</span>{only && <button className="link" onClick={() => { setOffset(0); setOnly(null) }}>看全部資料</button>}</p>
        )}
        {aiming && layout && (only || joins) && (
          <p className="tip" role="status"><span>和報告上的「{aiming.name}」一樣，只算{aiming.when}。</span>{only && <button className="link" onClick={() => setOnly(null)}>看全部資料</button>}</p>
        )}
        {only && !aiming && only !== answered?.only && <p className="banner" role="status">{only.count ? `只列出剛新增的 ${only.count} 筆，在這裡修改不會動到原本的。` : `只列出「${aim!.name}」的那幾筆。`}<button className="primary" onClick={() => { setOffset(0); setOnly(null) }}>看全部資料</button></p>}
        {unanswered && <p className="banner" role="status">{unanswered}</p>}
        {/* 自己改了條件，下面就不是那個答案了。 */}
        {answered && draft === answered.config && search === answered.shown.search && only === answered.only && (
          <div className="banner answered" role="status">
            <div><b>這個答案現在的結果</b>　{answered.shown.said}{table.limit && <span className="hint partial"> 只算你看得到的。</span>}
              {answered.shown.groups.length > 0 && <ul>{answered.shown.groups.map((g) => <li key={g}>{g}</li>)}</ul>}
              {answered.shown.whole && <p className="hint">筆數太多，沒辦法只列出這幾筆，下面是整張表。</p>}</div>
            <button className="link" onClick={() => go(db, table.name)}>看全部資料</button>
          </div>
        )}
        {unfinished && (
          <p className="banner" role="status">{unfinished.table === table.name ? '' : `「${unfinished.table}」的`}{unfinished.row === null ? '新增到一半的那一筆' : `「${unfinished.title}」`}有還沒儲存的內容。
            <button className="primary" onClick={() => { resume(unfinished); if (unfinished.table !== table.name) go(db, unfinished.table) }}>繼續填</button>
            <button className="link" onClick={() => dropDraft(unfinished.db, unfinished.table, unfinished.row)}>不要了</button></p>
        )}
        {question && !sampling && !gainsHidden && !view && !fixing && !dirty && !tool && (
          <AdviceBar advice={question} why={table.tidied?.why && whyText(table.tidied.why)} seats={'connect' in question ? seatsOf(tables.find((t) => t.name === question.connect.to)) : undefined} sums={moneyIn(table)?.name} onDecline={() => { refused.current.add(refusal(question)); setAdvice(advice.map((a) => (a === question ? { ...a, declined: true } : a))); api.decline(table.name, [adviceKey(question)]).catch(fail) }}
            onLook={() => setModal('connect' in question ? { type: 'field', field: table.fields.find((f) => f.name === question.connect.field)!, connect: question.connect } : 'spread' in question ? { type: 'spread', start: question.spread } : { type: 'split', start: question.split })} />
        )}
        {routine && !config.filters.length && !search.trim() && !tool && !checked.size && (
          <p className="tip">{routine.left ? `這個月還有 ${routine.left.toLocaleString()} 筆沒${routineOf(routine.field)}。` : `這個月都${routineOf(routine.field)}完了。`}
            {routine.left > 0 && <button className="link" onClick={() => change({ ...config, match: 'all', filters: [{ field: routine.field, op: 'notDuring', value: '這個月' }] })}>只看這些</button>}</p>
        )}
        {series && !config.filters.length && !search.trim() && !tool && !checked.size && !only && (
          <p className="tip">這張表照順序輪流，目前排到 {dateText(series.last, series.date.look)}。<button className="link" onClick={() => setModal({ type: 'series' })}>接著往下排</button></p>
        )}
        {!tool && made?.list.map((p) => (p.ready
          ? <p key={p.id} className="banner" role="status">AI 送回 {p.ready.toLocaleString()} 筆，你看過才會填上。<button className="primary" onClick={() => setModal({ type: 'review', id: p.id })}>看結果</button></p>
          : leftOf(p) > 0 && <p key={p.id} className="tip">{leftText(p)}。<button className="link" title={askText(table.name, p)} onClick={() => askAi(p)}>複製給 AI 的話</button></p>))}
        {serial && serial.blanks.length > 0 && table.can.update && !dirty && !tool && (
          <Numbers serial={serial} onRun={(change) => history.apply(change).then(() => { say(`已編好 ${serial.blanks.length} 筆的「${serial.field}」`); refresh() }, fail)} />
        )}
        {!layout?.page && <GateNote db={db} table={table} />}
        {mine.length > 0 && (
          <p className="banner" role="status">請確認你在這裡的資料還對不對，有 {mine.length} 筆。<button className="primary" onClick={() => setModal({ type: 'myRows' })}>看我的資料</button></p>
        )}
        {waiting.map((c) => <p key={c.id} className="tip">{waitingText(c)}。<button className="link" onClick={() => onReview(c)}>{waitingAct(c)}</button></p>)}
        {reported.length > 0 && <p className="tip">你回報了「{reported.join('」「')}」，等 {table.ask?.by?.split('@')[0] ?? '維護的人'} 修改。</p>}
        {table.ask && keeper && (
          <p className="tip">正在請每個人確認自己的資料。<button className="link" onClick={() => setModal({ type: 'askPeople' })}>看誰回覆了</button></p>
        )}
        {handed && keeper && !question && <HandedNote from={handed.from} onOpen={() => { setModal({ type: 'guide' }); if (!toConfirm) onSaw() }} onSaw={onSaw}
          onRight={toConfirm ? async () => { await (quiet && !table.check ? api.saveCheck(table.name, { every: quiet.every, who: me }) : api.confirmCheck(table.name)); await reload(); say('謝謝，大家會看到你今天確認過了', false) } : null} />}
        {quiet && !handed && !table.check && keeper && !question && <QuietNote table={table} quiet={quiet} me={me} onDone={async (text) => { await reload(); say(text, false) }} />}
        {table.check?.mine && isStale(table) && keeper && !handed && (
          <p className="banner" role="status">輪到你確認「{table.name}」了。看過一遍，內容都對就按一下；有錯的直接改。
            <button className="primary" onClick={() => { api.confirmCheck(table.name).then(reload).then(() => say('謝謝，大家會看到你今天確認過了', false), fail) }}>內容都對</button></p>
        )}
        {table.tidied?.state === 'done' && (
          <p className="banner" role="status"><span><strong>「{someFields(table.fields.filter((f) => f.cell).map((f) => f.name))}」改成一格存一筆了。</strong>照原本的方式填就好，也能看每一段時間的合計和圖。</span>
            <button className="primary" onClick={() => { api.sawTidied(table.name).then(reload, fail) }}>知道了</button>
            <button className="link" onClick={() => setModal({ type: 'unspread', field: table.fields.find((f) => f.cell)! })}>改回原本的樣子</button></p>
        )}
        {source && !view && <p className="tip">這裡是「{source.name}」的每一格，在那裡一列一列填比較快，這裡會自動更新。<a href={tableHref(db, source.name)}>打開「{source.name}」</a></p>}
        {gone.length > 0 && !tool && (
          <p className="banner" role="status">{goneText(gone)}，所以這裡少了資料。可能是改了名稱，也可能是刪掉了。{!isForm && <button className="link" onClick={() => setTool('filter')}>改條件</button>}</p>
        )}
        {view?.config.remind && !dirty && page && total === 0 && !search && !gone.length && (
          <p className="banner" role="status">現在沒有要處理的。之後有的話會列在這裡，{side}的「要處理的」也會寫著有幾筆。<button className="link" onClick={() => go(db, table.name)}>看全部資料</button></p>
        )}
        {view?.config.remind && !dirty && !tool && ((total > 0 && next) || typeof view.teams === 'number' || (!manager && shared)) && (
          <p className="tip">{total > 0 && next && `處理完的${cards ? '點開來' : '勾起來'}，按「排下一次」。`}{typeof view.teams === 'number' && `每個工作天${clockText(view.teams)}也會送到 Teams。`}
            {(!manager || table.keeps) && shared && <button className="link" onClick={() => setModal({ type: 'teams' })}>{typeof view.teams === 'number' ? '修改或停止' : '自動送到 Teams'}</button>}</p>
        )}
      </Notices>
      {table.sampled && table.can.delete && <SamplesBar table={table} tables={tables} db={db} view={view ?? null} version={version} onChanged={async (text, undo, to) => { if (to) { arrive(db, to, async () => { await undo(); await reload(); go(db, to, view?.id) }, text); await reload(); return go(db, to, view?.id) } await reload(); refresh(); say(text, async () => { await undo(); refresh() }, { text: '貼上我的清單', run: async () => onPasteData() }) }} onAgain={async (to, olds, now) => { recordAgain(db, now, { table: table.name, view: view?.id }, olds); await reopenAt(to, '已經回到範本原樣', true) }} reload={reload} onError={fail} onFound={setSampling} />}
      {counts && counts.key === `${queryKey} ${version}` && !question && !layout && !isForm && (() => {
        const field = table.fields.find((f) => f.name === counts.field), month = counts.month, total = month && table.fields.find((f) => f.name === month.total)
        if (!field || (month && !total)) return null
        const amount = (g: Group) => Number(g.totals[month!.total] ?? 0)
        const list = month ? counts.groups.filter(amount).sort((a, b) => amount(b) - amount(a)).slice(0, 12) : counts.groups
        const title = month ? `每個「${field.name}」的「${month.total}」` : `每個「${field.name}」有幾筆`
        return (
          <section className="gains counts" role="status" aria-label={title}>
            {month && <select aria-label="看哪段時間" value={month.during} onChange={(e) => void countBy(field.name, { ...month, during: e.target.value })}>{['這個月', '上個月', '今年', '去年'].map((p, i) => <option key={p} value={p}>{p}（{i < 2 ? `${new Date(new Date().getFullYear(), new Date().getMonth() - i, 1).getMonth() + 1} 月` : `${new Date().getFullYear() - i + 2} 年`}）</option>)}<option value="">全部</option></select>}
            <strong>{title}</strong>
            {list.length === 0 && <span className="hint">沒有資料</span>}
            {list.map((g) => { const v = g.path[0] ?? null, during = month?.during ? [{ field: month.by, op: 'during' as const, value: month.during }] : []; return (
              <button key={String(v)} title="只看這些" onClick={() => change({ ...config, match: 'all', filters: [...(config.match === 'all' ? config.filters : []), ...during, v === null ? { field: field.name, op: 'empty' } : { field: field.name, op: 'is', value: v }] })}>
                {v === null ? '空白' : g.label ?? v} <b>{total ? totalText(total, 'sum', g.totals[total.name]) : g.count.toLocaleString()}</b></button>) })}
            {!month && <button className="link" onClick={() => groupAll(field.name)}>分組來看</button>}
            <button className="icon" aria-label="收起" onClick={() => setCounts(null)}>✕</button>
          </section>)
      })()}
      {!question && !layout && !isForm && !fixing && further.length > 0 && !byPill && (dirty || !!tool) && !checked.size && total > 1 && (
        <section className="gains" aria-label="篩出來的還可以這樣看">{further.map((g) => <button key={g.text} data-use="gain" title={g.why} onClick={() => gain(g.action)}>從這 {total.toLocaleString()} 筆{g.text}</button>)}</section>
      )}
      {!layout && !isForm && !fixing && !tool && !byPill && page && <NarrowBar onEdit={() => setTool('filter')} table={table} config={config} search={search} total={total} named={!!view && !dirty} idle={!gains.length || gainsHidden || !!view} version={version}
        onChange={(filters) => change({ ...config, match: 'all', filters })} />}
      {!layout && !isForm && page && search.trim() && <FarMatch page={page} terms={searchTerms(search)} />}
      {saying && canSay && (() => {
        const named = page!.rows.filter((r) => r.id && rowTitle(table, r)), at = panel?.row?.id ? panel.row : null, all = at && !named.some((r) => r.id === at.id) ? [...named, at] : named, fields = sayFields(table.fields), one = fields.find((f) => f.options?.length) ?? fields[0]
        return <SayBar on={{ today: clock().today, items: all.map((r) => ({ id: r.id!, name: rowTitle(table, r) })), fields, partial: total > page!.rows.length, ...(at?.id && { focus: at.id }) }}
          example={`${all[0] ? rowTitle(table, at ?? all[0]) : ''}${one ? `${one.name}改成${one.options?.at(-1) ?? (one.kind === 'number' ? '十二' : one.kind === 'date' ? '下週五' : one.kind === 'checkbox' ? '是' : '…')}` : ''}`}
          onChange={applySaid} onUndo={undo ? () => step(undo) : null} onClose={() => setSaying(false)} />
      })()}
    </>
  )
}
