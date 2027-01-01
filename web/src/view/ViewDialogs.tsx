import { HandOver, placesOf } from '../care/HandOver.tsx'
import { HandWho } from '../care/HandWho.tsx'
import { GoneViewsDialog } from './GoneViews.tsx'
import { GuideDialog, HandDraft } from '../care/Handoff.tsx'
import { ReadersDialog } from '../care/Readers.tsx'
import { PlanDialog } from './PlanDialog.tsx'
import { withChart } from './Overview.tsx'
import { go, viewLink } from '../ui/place.ts'
import { NewAcrossDialog } from './AcrossFields.tsx'
import { arrive } from '../row/history.ts'
import { NewWideDialog } from './WideSetup.tsx'
import { NewViewDialog } from './NewViewDialog.tsx'
import { spreadsOf, periodOf } from '../../../shared/table/spread.ts'
import { UNIT_WORD } from '../care/Advice.tsx'
import { emptyConfig, type View } from '../../../shared/types.ts'
import { AskDialog, MyRowsDialog } from '../notify/AskDialog.tsx'
import { rowTitle } from '../ui/format.ts'
import { GateDialog } from '../access/Gate.tsx'
import { SealDialog } from '../access/Seal.tsx'
import { SignDialog } from '../row/Sign.tsx'
import { StageDialog } from '../access/StageDialog.tsx'
import { CheckDialog } from '../care/CheckDialog.tsx'
import { DeliveryDialog } from '../notify/DeliveryDialog.tsx'
import { TeamsDialog } from '../notify/TeamsDialog.tsx'
import { ReminderDialog } from '../notify/ReminderDialog.tsx'
import { FormDialog, ShareFormDialog } from './FormView.tsx'
import { SaveViewDialog, NameDialog, ConfirmDialog } from '../ui/dialogs.tsx'
import type { TableParts } from './tableParts.ts'

/** 畫面、表單、提醒與管理這張表的視窗。 */
export function ViewDialogs({ parts }: { parts: TableParts }) {
  const {
    stale, staging, me, onInvite, db, manager, table, view, tables, reload, api, search, modal, setModal, setFormed, setPanel, history, layout, shared,
    keeper, advice, details, config, arrangement, saveTiles, refresh, fail, say, findTwin, showFirst, mine, split,
  } = parts
  /** 網址不再停在「要不要變成正式」，下次按同一個提醒才會再打開。 */
  const leaveStage = () => { if (staging) go(db, table.name, view?.id) }
  // 攤開的欄位要比較每個月，圖得畫在明細表上；使用者不必知道這件事。
  const drawn = modal?.type === 'layout' && modal.kind === 'chart' && !modal.own && !modal.by && details[0] || table
  const drawnValue = table.fields.find((f) => f.cell?.table === drawn.name && f.kind === 'number')?.cell!.value
  const suggested = advice.flatMap((a) => ('spread' in a ? [a.spread] : []))[0]
  /** 按錯了可以馬上放回來。 */
  const dropView = async (gone: View) => {
    await api.deleteView(gone.id)
    const back = () => api.restoreView(table.name, gone.id).then(() => go(db, table.name, gone.id))
    const text = gone.config.remind ? `不再提醒「${gone.name}」了` : `已刪除畫面「${gone.name}」，資料都還在`
    if (view && view.id !== gone.id) say(text, back)
    else { arrive(db, table.name, back, text); go(db, table.name) }
    await reload()
  }

  return (
    <>
      {modal?.type === 'guide' && <GuideDialog db={db} table={table} tables={tables} onClose={() => setModal(null)} onGo={(type) => setModal({ type })} />}
      {modal?.type === 'readers' && <ReadersDialog db={db} onClose={() => setModal(null)} />}
      {modal?.type === 'plan' && <PlanDialog tables={tables} onClose={() => setModal(null)} onCreated={async (to, id) => {
        if (modal.into) await saveTiles((now) => ({ tiles: withChart(now.tiles ?? [], { table: to, view: id }) }))
        await reload()
        if (modal.into) return say('計畫放進這一頁了。按「改資料」，就能點每個月來調整', false)
        go(db, to, id)
      }} />}
      {modal?.type === 'layout' && modal.kind === 'across' && <NewAcrossDialog table={table} tables={tables} onClose={() => setModal(null)} onCreated={async (id, name, mine) => {
        arrive(db, table.name, null, `「${name}」已經存好，${mine ? '只有你看得到' : '大家都看得到'}`); await reload(); go(db, table.name, id)
      }} />}
      {modal?.type === 'layout' && modal.kind === 'wide' && <NewWideDialog table={table} onReload={reload} onClose={() => setModal(null)} onCreated={async (id, name, mine) => {
        arrive(db, table.name, null, `「${name}」已經存好，${mine ? '只有你看得到' : '大家都看得到'}`); await reload(); go(db, table.name, id)
      }} />}
      {modal?.type === 'layout' && modal.kind !== 'across' && modal.kind !== 'wide' && (
        <NewViewDialog key={drawn.name} table={drawn} kind={modal.kind} by={drawn === table ? modal.by : undefined} lane={modal.lane} cross={drawn === table ? modal.cross : undefined} measure={drawn === table ? modal.cross?.sum : drawnValue}
          about={modal.kind !== 'chart' ? undefined : details[0] ? (
            <fieldset className="fill-choice"><legend>要畫哪一種？</legend>
              <label className="toggle"><input type="radio" checked={drawn !== table} onChange={() => setModal({ ...modal, own: false })} />比較{spreadsOf(table)[0]!.columns.slice(0, 2).map((c) => `「${c.name}」`).join('、')}…每一{UNIT_WORD[periodOf(spreadsOf(table)[0]!.columns[0]!.name)?.unit ?? ''] ?? '個'}</label>
              <label className="toggle"><input type="radio" checked={drawn === table} onChange={() => setModal({ ...modal, own: true })} />用這張表的其他欄位</label></fieldset>
          ) : suggested ? <p className="notice">想比較{suggested.columns.slice(0, 2).map((c) => `「${c.field}」`).join('、')}…？<button type="button" className="link" onClick={() => setModal({ type: 'spread', start: suggested, draw: true })}>畫每一{UNIT_WORD[suggested.unit] ?? '個'}的比較</button></p> : undefined}
          config={drawn === table ? { ...config, remind: undefined, first: undefined, chart: undefined, timeline: undefined, tiles: undefined, note: undefined } : emptyConfig()} onClose={() => setModal(null)}
          into={modal.into ? view?.mine ? 'mine' : 'shared' : undefined}
          onCreated={async (id, name, mine) => {
            if (modal.into) {
              await saveTiles((now) => ({ tiles: withChart(now.tiles ?? [], { table: drawn.name, view: id }) }))
              return say(`「${name}」已經存好，也放進這一頁了`, false)
            }
            arrive(db, drawn.name, null, `「${name}」已經存好，${mine ? '只有你看得到' : '大家都看得到'}`); await reload(); go(db, drawn.name, id) }} />
      )}
      {modal?.type === 'askPeople' && <AskDialog note={modal.note && { text: modal.note.text, open: () => { const { row } = modal.note!; setModal(null); setPanel({ row }) } }} onInvite={onInvite && ((emails) => { setModal(null); onInvite({ emails, only: table.name, back: () => setModal({ type: 'askPeople' }) }) })} table={table} link={`${location.origin}${location.pathname}#${[db, table.name].map(encodeURIComponent).join('/')}`} onClose={() => setModal(null)}
        onChanged={async (text) => { await reload(); if (text) say(text, false) }} onApply={async (fixes) => {
          const { rows, skipped } = await history.apply({ update: fixes.map((f) => ({ id: f.row, values: Object.fromEntries(f.changes.map((c) => [c.field, c.after])), expect: Object.fromEntries(f.changes.map((c) => [c.field, c.before])) })) })
          if (skipped) { refresh(); throw new Error('有幾筆剛被別人改過，沒有動。請重新看一次再改。') }
          for (const f of fixes) await api.settleAsk(table.name, f.row)
          say(`已照${fixes.length === 1 ? `「${fixes[0]!.label}」說的` : ` ${fixes.length} 筆回覆`}改好`); refresh()
          const twins = await Promise.all(rows.slice(0, 20).map((row) => findTwin(row, fixes.find((f) => f.row === row.id)?.changes.map((c) => c.field) ?? []).then((t) => t && { text: `${rowTitle(table, row)}改好了，不過${t.text}，請再看一下對不對。`, row: t.other }, () => null)))
          setModal({ type: 'askPeople', note: twins.find((t) => t) ?? undefined })
        }} onOpenRow={(id, note) => { api.query(table.name, { match: 'all', filters: [{ field: table.primaryKey!, op: 'is', value: id }], sorts: [], search: '', offset: 0, limit: 1 }).then(({ rows: [row] }) => { setModal(null); if (row) setPanel({ row, settle: note }) }, fail) }} />}
      {modal?.type === 'myRows' && mine.length > 0 && <MyRowsDialog table={table} rows={mine} onClose={() => setModal(null)} onAnswered={(text) => say(text, false)}
        onEdit={table.can.update ? (row) => { setModal(null); setPanel({ row }) } : null} />}
      {modal?.type === 'seal' && <SealDialog table={table} field={modal.field} onClose={() => setModal(null)} onDone={async (text) => { await reload(); say(text, false) }} />}
      {modal?.type === 'gate' && <GateDialog table={table} field={modal.field?.name} onClose={() => setModal(null)} onDone={async (text) => { await reload(); say(text, false) }} />}
      {modal?.type === 'sign' && <SignDialog table={table} tables={tables} onClose={() => setModal(null)} onDone={async (text) => { await reload(); say(text, false) }} />}
      {modal?.type === 'hand-draft' && <HandDraft table={table.name} days={stale?.days ?? 0} me={me} onClose={() => setModal(null)} onDone={async () => { setModal(null); await reload(); say('已經換人負責', false) }} />}
      {modal?.type === 'stage' && <StageDialog table={table} stale={stale} onHand={manager === null ? () => { leaveStage(); setModal({ type: 'hand-draft' }) } : null} onDelete={() => { leaveStage(); setModal({ type: 'deleteTable' }) }} onClose={() => { leaveStage(); setModal(null) }} onDone={async (text) => { await reload(); say(text, false) }} />}
      {modal?.type === 'check' && <CheckDialog table={table} me={me} onRecent={table.primaryKey ? () => setModal({ type: 'recent' }) : undefined} onSign={() => setModal({ type: 'sign' })} onClose={() => setModal(null)} onDone={async (text) => { await reload(); say(text, false) }} />}
      {modal?.type === 'delivery' && view && <DeliveryDialog owner={manager === null} what={view.id} name={view.name} tiles={view.config.tiles} onClose={() => setModal(null)} onDone={async (text) => { await reload(); say(text, false) }} />}
      {modal?.type === 'teams' && view && <TeamsDialog view={view} onClose={() => setModal(null)} onDone={async (text) => { await reload(); say(text, false) }} />}
      {modal?.type === 'remind' && <ReminderDialog split={split} onStop={dropView} table={table} view={view} onCheck={keeper ? () => setModal({ type: 'check' }) : null} date={modal.date} onClose={() => setModal(null)} onCreated={async (id) => { await reload(); go(db, table.name, id) }} />}
      {modal?.type === 'newForm' && <FormDialog table={table} onClose={() => setModal(null)} onSaved={async (id) => { await reload(); go(db, table.name, id) }} />}
      {modal?.type === 'editForm' && <FormDialog owner={!!onInvite || !!table.keeps} table={table} view={view} onClose={() => setModal(null)} onSaved={async (_, asked) => { await reload(); /* 停在「已送出」會看不到剛改的問題。 */ setFormed((n) => n + 1); say(asked.length ? `表單改好了，已加上${asked.map((f) => `「${f}」`).join('')}` : '表單改好了，現在就是同事看到的樣子', false)
        // 新加的題目多半在最下面，直接捲過去讓人看到。
        if (asked.length) setTimeout(() => document.querySelector(`[data-question="${CSS.escape(asked[0]!)}"]`)?.scrollIntoView({ block: 'center' }), 100) }} />}
      {modal?.type === 'shareForm' && <ShareFormDialog keeps={!!table.keeps} tableFields={table.fields} url={viewLink(db, view!.id)} view={view!} onChanged={reload} table={table.name} database={db} onClose={() => setModal(null)} onInvite={onInvite && (() => { setModal(null); onInvite({ emails: [], only: table.name, access: 'edit' }) })} />}
      {modal?.type === 'newView' && (
        <SaveViewDialog shared={shared} initial={modal.name} onClose={() => setModal(null)}
          onSubmit={async (name, mine, first) => { const v = await api.createView(table.name, layout && !modal.config ? view!.kind : 'grid', name, modal.config ?? { ...config, ...arrangement, remind: undefined, first: undefined, search: (!layout && search.trim()) || undefined }, mine); if (first) await showFirst(v)
            arrive(db, table.name, null, mine ? `已存好「${name}」，只有你看得到` : first ? `已存好。大家打開「${table.name}」就先看到「${name}」` : `已存好。大家打開「${table.name}」，按「${name}」就看得到`, undefined, mine ? undefined : { text: '複製連結', copy: viewLink(db, v.id) }); await reload(); go(db, table.name, v.id) }} />
      )}
      {modal?.type === 'renameView' && (
        <NameDialog title="這個畫面改名" action="儲存" initial={view!.name} onClose={() => setModal(null)}
          onSubmit={async (name) => { await api.updateView(view!.id, { name }); await reload() }} />
      )}
      {modal?.type === 'deleteView' && (
        <ConfirmDialog title={`刪除畫面「${view!.name}」？`} text={`${view!.config.remind ? '不會再提醒，資料不受影響。' : '只會刪除這個畫面設定，資料不受影響。'}${typeof view!.teams === 'number' || view!.delivery ? '自動送出也會停掉。' : ''}${view!.config.anyone ? '同事拿到的連結會打不開。' : ''}`} action="刪除這個畫面" onClose={() => setModal(null)}
          onConfirm={() => dropView(view!)} />
      )}
      {modal?.type === 'goneViews' && <GoneViewsDialog table={table} onClose={() => setModal(null)} onBack={async (back) => { setModal(null); await reload(); arrive(db, table.name, null, `「${back.name}」放回來了`); go(db, table.name, back.id) }} />}
      {modal?.type === 'handWho' && <HandWho table={table} onClose={() => setModal(null)} onPick={(name, others) => setModal({ type: 'handAll', name, others })} />}
      {modal?.type === 'handAll' && <HandOver all name={modal.name} others={modal.others} tables={tables} places={placesOf(tables, modal.name)} onClose={() => setModal(null)} onDone={(text, undo) => {
        say(text, undo ? () => undo().then(() => { void reload(); refresh() }) : false)
        void reload(); refresh()
      }} />}
    </>
  )
}
