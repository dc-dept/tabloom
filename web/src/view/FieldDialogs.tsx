import { FieldDialog } from '../table/FieldDialog.tsx'
import { releasedKeys } from '../care/Advice.tsx'
import { forgetFor, recordFor } from '../row/history.ts'
import { moneyIn, usualRollup } from '../ui/names.ts'
import { type Change, MAX_CHANGES, emptyConfig } from '../../../shared/types.ts'
import { MakeFieldsDialog, HowMadeDialog, ReviewDialog, acceptedText } from '../table/Made.tsx'
import { NotesDialog } from '../table/NotesDialog.tsx'
import { RulesDialog } from '../table/RulesDialog.tsx'
import { WatchDialog } from '../notify/Watches.tsx'
import { AutomationDialog } from '../notify/AutomationDialog.tsx'
import { LookDialog } from './LookDialog.tsx'
import { MarksDialog } from './MarksDialog.tsx'
import { RelocateDialog } from '../table/RelocateDialog.tsx'
import { go, tableHref } from '../ui/place.ts'
import { SplitDialog } from '../table/SplitDialog.tsx'
import { SpreadDialog, UnspreadDialog } from '../table/SpreadDialog.tsx'
import { Dialog } from '../ui/ui.tsx'
import { closable } from '../access/LimitDialog.tsx'
import { RenameTableDialog, DeleteTableDialog } from '../table/TableDialogs.tsx'
import type { TableParts, Next } from './tableParts.ts'

/** 改欄位、改表格與看紀錄的視窗。 */
export function FieldDialogs({ parts }: { parts: TableParts }) {
  const {
    db, manager, elsewhere, table, view, tables, reload, api, setSearch, whoSees, page, setPage, modal, setModal, setPanel, reopen, history, setTool,
    setFixing, shared, config, refresh, fail, makeable, say, askAi, change, replaceable, split, addYear, before, gateable,
  } = parts
  /** 改成用挑的之後，對方那張表就能算出各被提到幾次。 */
  const countIn = (to: string, link: string, money = false): Extract<Next, { run: unknown }> | undefined => {
    const target = tables.find((t) => t.name === to)
    if (!target?.can.alter || target.fields.some((f) => f.rollup?.table === table.name && f.rollup.link === link)) return
    const usual = usualRollup(target, table, link, money)
    let { name } = usual
    while (target.fields.some((f) => f.name === name)) name += ' 2'
    return { text: money ? `顯示合計${usual.rollup.total!.field}` : usual.rollup.total ? `在「${to}」顯示各剩多少` : `在「${to}」顯示各有幾筆`, run: async () => {
      await api.saveRollup(to, name, usual.rollup)
      await reload()
      say(`「${to}」多了「${name}」，之後會自動更新`, false, { text: `打開「${to}」`, href: tableHref(db, to) })
    } }
  }

  return (
    <>
      {modal?.type === 'field' && <FieldDialog split={split} onMake={makeable ? (field) => setModal({ type: 'make', field }) : null} table={table} tables={tables} seen={page?.rows} field={modal.field} naming={modal.name} computing={modal.computing} bringing={modal.bringing} connect={modal.connect} remove={modal.remove} tell={modal.tell} onClose={() => { setModal(null); if (reopen.current && !modal.field) setTimeout(() => { reopen.current = null }) }}
        // 卡片不列出空白的欄位，要另外說已經加好了。
        onDone={async (connected, released, to, back) => { if (connected) setPage(null); if (released) await api.decline(table.name, releasedKeys({ ...modal.field!, name: back?.field ?? modal.field!.name }, table.fields.filter((f) => f.lookup?.link === modal.field!.name).map((f) => f.name))).catch(() => {}); if (connected) forgetFor(db, table.name); else if (!modal.field) before.current = table.fields.map((f) => f.name); if (back) recordFor(db, table.name, { link: back }); await reload(); if (reopen.current) setPanel({ row: reopen.current }); if (connected) say(connected, !!back, to && countIn(to.table, to.field), to && moneyIn(table) && countIn(to.table, to.field)?.text.endsWith('各有幾筆') ? countIn(to.table, to.field, true) : undefined) }}
        onTold={(text) => { setModal(null); say(text, false) }}
        onRules={table.primaryKey ? (field) => setModal({ type: 'rules', field }) : null}
        onNote={table.can.alter && modal.field && !modal.field.primaryKey ? (field) => setModal({ type: 'notes', field }) : null}
        onLook={shared ? (field) => setModal({ type: 'look', field }) : null}
        onGate={gateable ? (field) => setModal({ type: 'gate', field }) : null}
        onSeal={gateable && !tables.some((t) => t.fields.some((f) => f.cell?.table === table.name)) ? (field) => setModal({ type: 'seal', field }) : null}
        onYear={(detail, rest) => { setModal(null); addYear(table.fields.find((f) => f.cell?.table === detail && f.cell.value === rest[0]!.value)!, rest) }}
        onTidied={(field, tidied, many) => { (async () => {
          const to = new Map(tidied.map((t) => [t.from.trim().toLowerCase(), t.to]))
          const fix = (text: string) => (many ? text.split(/(\s*[、,，;；\n]\s*)/) : [text]).map((part) => to.get(part.trim().toLowerCase()) ?? part).join('')
          const update: NonNullable<Change['update']> = []
          for (let at = 0, total = 1; at < total; at += 500) {
            const p = await api.query(table.name, { match: 'all', filters: [{ field: field.name, op: 'notEmpty' }], sorts: [{ field: table.primaryKey!, desc: false }], search: '', offset: at, limit: 500 })
            total = p.total
            for (const r of p.rows) { const old = String(r.values[field.name] ?? ''), next = fix(old); if (next !== old) update.push({ id: r.id!, values: { [field.name]: next }, expect: { [field.name]: old } }) }
          }
          for (let at = 0; at < update.length; at += MAX_CHANGES) await history.apply({ update: update.slice(at, at + MAX_CHANGES) })
          say(`先改好 ${tidied.length.toLocaleString()} 種寫法，共 ${update.length.toLocaleString()} 筆。剩下的，下次再按「${field.name}」選「改成從另一張表挑選」`, update.length > 0)
          refresh()
        })().catch(fail) }}
        onMerged={(field, merged) => { (async () => {
          const update: NonNullable<Change['update']> = []
          for (const { from, to } of merged) {
            for (let at = 0, total = 1; at < total; at += 500) {
              const p = await api.query(table.name, { match: 'all', filters: [{ field: field.name, op: 'is', value: from }], sorts: [{ field: table.primaryKey!, desc: false }], search: '', offset: at, limit: 500 })
              total = p.total
              update.push(...p.rows.map((r) => ({ id: r.id!, values: { [field.name]: to }, expect: { [field.name]: from } })))
            }
          }
          for (let at = 0; at < update.length; at += MAX_CHANGES) await history.apply({ update: update.slice(at, at + MAX_CHANGES) })
          say(`${merged.map((m) => `「${m.from}」已併進「${m.to}」`).join('、')}，共改了 ${update.length.toLocaleString()} 筆`, update.length > 0)
          refresh()
        })().catch(fail) }}
        onDropped={(field, dropped) => { if (replaceable) api.chart(table.name, emptyConfig(), '', field.name, {}).then((d) => {
          const used = dropped.filter((o) => d.keys.some((k) => k.key === o))
          if (used.length) setModal((now) => now ?? { type: 'replace', field, dropped: used })
        }, () => {}) }} />}
      {modal?.type === 'make' && <MakeFieldsDialog table={table} field={modal.field?.name} onClose={() => setModal(null)} onMade={async ({ id, fields }) => {
        await reload(); refresh()
        say(`加好${fields.map((f) => `「${f}」`).join('')}了，接著請你的 AI 來填`, () => api.dropMade(table.name, id, true), { text: '複製給 AI 的話', run: async () => askAi({ fields }) })
      }} />}
      {modal?.type === 'howMade' && <HowMadeDialog onAsk={askAi} table={table} id={modal.id} onClose={() => setModal(null)} onReview={() => setModal({ type: 'review', id: modal.id })}
        onDone={() => { say('存好了。AI 填過的要重填一次', false); refresh() }}
        onLoose={async (p) => { await reload(); say(`${p.fields.map((f) => `「${f}」`).join('')}現在是一般的欄位，內容都留著`, false) }} />}
      {modal?.type === 'review' && <ReviewDialog table={table} id={modal.id} onClose={() => setModal(null)} onAccepted={async (done, more) => {
        history.record(done.undo); refresh()
        say(acceptedText(done), !!done.undo, more ? { text: '看下一批', run: async () => setModal({ type: 'review', id: modal.id }) } : undefined)
      }} />}
      {modal?.type === 'notes' && <NotesDialog table={table} field={modal.field?.name} onClose={() => setModal(null)} onDone={async () => { await reload(); say('說明已經儲存', false) }} />}
      {modal?.type === 'rules' && (
        <RulesDialog table={table} field={modal.field} start={modal.kind} onClose={() => setModal(null)} onDone={async (text, undo) => { await reload(); say(text, undo ?? false) }}
          onShow={(rows, sortBy, kind) => {
            setModal(null); setTool(null); setFixing({ field: modal.field, kind }); setSearch('')
            change({ ...config, match: 'any', group: undefined, hidden: config.hidden.filter((n) => !sortBy.includes(n)),
              filters: rows.map((r) => ({ field: table.primaryKey!, op: 'is', value: r.id! })), sorts: sortBy.map((field) => ({ field, desc: false })) })
          }} />
      )}
      {modal?.type === 'watch' && <WatchDialog db={db} table={table} onClose={() => setModal(null)} />}
      {modal?.type === 'automate' && <AutomationDialog table={table} tables={tables} owner={manager === null} onClose={() => setModal(null)} onDone={(text) => say(text, false)} />}
      {modal?.type === 'look' && <LookDialog table={table} field={modal.field} samples={page?.rows ?? []} onClose={() => setModal(null)} onDone={async () => { await reload(); say(`已改變「${modal.field.name}」的顯示方式，資料本身沒有變`, () => api.saveLook(table.name, modal.field.name, modal.field.look ?? {})) }} />}
      {modal?.type === 'marks' && <MarksDialog table={table} field={modal.field} onClose={() => setModal(null)} onDone={async (n) => { const was = table.marks; await reload(); say(n ? '已經上色，大家看到的都一樣' : '已經取消上色', () => api.saveMarks(table.name, was)) }} />}
      {modal?.type === 'relocate' && <RelocateDialog db={db} table={table} tables={tables} only={modal.rows?.flatMap((r) => r.id ?? [])} elsewhere={elsewhere} onClose={() => setModal(null)} onDone={reload} onOpen={go} />}
      {modal?.type === 'split' && <SplitDialog table={table} tables={tables} start={modal.start} field={modal.field?.name} onClose={() => setModal(null)} onDone={async (created, moved, back) => {
        forgetFor(db, table.name)
        if (back) recordFor(db, table.name, { split: back })
        await reload()
        const rest = moved.slice(1).map((n) => `「${n}」`)
        say(`整理好了，多了「${created}」這張表。要改${rest.length ? `${rest.slice(0, 2).join('、')}這些內容` : '名稱'}，到「${created}」改一次就好`, !!back, { text: `打開「${created}」`, href: `#${[db, created].map(encodeURIComponent).join('/')}` })
      }} />}
      {modal?.type === 'spread' && <SpreadDialog table={table} start={modal.start} field={modal.field?.name} onClose={() => setModal(null)} onDone={async (detail) => {
        await reload()
        say(`改好了，照原本的方式填就好。每一格也會自動存進「${detail}」`, () => api.unspread(table.name, detail), { text: '畫一張圖', run: async () => setModal({ type: 'layout', kind: 'chart' }) })
        // 對話框關掉後才開下一個，不然會被一起關掉。
        if (modal.draw) setTimeout(() => setModal({ type: 'layout', kind: 'chart' }))
      }} />}
      {modal?.type === 'unspread' && <UnspreadDialog table={table} detail={modal.field.cell!.table} onClose={() => setModal(null)} onDone={async () => { await reload(); say('改回原本的樣子了，內容都還在', false) }} />}
      {modal?.type === 'fields' && (
        <Dialog title={`「${table.name}」的欄位`} onClose={() => setModal(null)}>
          <ul className="field-list">{table.fields.filter((f) => !f.primaryKey && f.kind !== 'masked').map((f) => (
            <li key={f.name}><span className="ellipsis">{f.name}{f.sealed && <span className="sealed">機密</span>}</span>
              <button aria-label={`修改「${f.name}」`} onClick={() => setModal({ type: 'field', field: table.fields.find((x) => x.name === (f.lookup?.link ?? f.name))! })}>修改</button>
              {whoSees && closable(table).includes(f) && <button aria-label={`誰看得到「${f.name}」`} onClick={() => { setModal(null); whoSees(f.name) }}>誰看得到</button>}
              {!f.lookup && (!f.readonly || !!f.formula || !!f.rollup) && <><button aria-label={`通知同事「${f.name}」要拿掉`} onClick={() => setModal({ type: 'field', field: f, remove: true, tell: true })}>先通知</button><button aria-label={`刪除「${f.name}」`} onClick={() => setModal({ type: 'field', field: f, remove: true })}>刪除…</button></>}</li>
          ))}</ul>
        </Dialog>
      )}
      {modal?.type === 'renameTable' && (
        <RenameTableDialog table={table} onClose={() => setModal(null)} onDone={async (name) => { await reload(); go(db, name, view?.id) }} />
      )}
      {modal?.type === 'deleteTable' && (
        <DeleteTableDialog table={table} onClose={() => setModal(null)} onDone={async () => { go(db); await reload() }} />
      )}
    </>
  )
}
