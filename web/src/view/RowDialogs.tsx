import { NextDialog } from '../row/NextDialog.tsx'
import { MergeDialog } from '../row/MergeDialog.tsx'
import { display, rowTitle, sortLabel } from '../ui/format.ts'
import { LowestDialog } from '../row/LowestDialog.tsx'
import { AddOption } from '../row/ValueInput.tsx'
import { CopyDialog } from '../row/CopyDialog.tsx'
import { SeriesDialog } from '../row/SeriesDialog.tsx'
import { FillDialog } from '../row/FillDialog.tsx'
import { type TableParts, leftOut, PAGE } from './tableParts.ts'
import { BulkDialog } from '../row/BulkDialog.tsx'
import { type Row, searchTerms, splitMulti } from '../../../shared/types.ts'
import { PrintSheet, unitOf, PrintDialog, type PrintChoice } from './PrintSheet.tsx'
import { CrossDialog } from '../row/CrossDialog.tsx'
import { PartDialog } from '../table/PartDialog.tsx'
import { HandOver } from '../care/HandOver.tsx'
import { ReplaceDialog } from '../row/ReplaceDialog.tsx'
import { ImportDialog } from '../import/ImportDialog.tsx'
import { recordFor } from '../row/history.ts'
import { mergeText } from '../import/MergeList.tsx'
import { tableHref } from '../ui/place.ts'
import { RecentDialog } from '../row/RecentDialog.tsx'
import { PastDialog } from '../row/PastDialog.tsx'
import { TrashDialog } from '../row/TrashDialog.tsx'
import { RemoveDialog } from '../row/RemoveDialog.tsx'
import { ConfirmDialog } from '../ui/dialogs.tsx'
import { isStale } from '../care/CheckDialog.tsx'

/** 改一筆或好幾筆資料的視窗。 */
export function RowDialogs({ parts }: { parts: TableParts }) {
  const {
    onMyAi, db, manager, table, view, tables, reload, api, saved, setDraft, search, setSearch, setOffset, setPage, setPicking, setError, modal, setModal,
    setPanel, setNotice, setChecked, setFar, confirming, setConfirming, dueBy, history, printing, setPrinting, setFresh, setTool, layout, shared, isForm,
    config, arrangement, arrange, refresh, filters, sorts, group, setOnly, queryKey, holding, fail, say, remove, pickLowest, addOption, change, ordered,
    fields, total, items, groupBy, narrowed, partly, gainNow, signs,
  } = parts
  /** 印出畫面上看到的內容：同樣的篩選、排序與欄位，但包含所有頁。 */
  const printAll = async ({ by, each, sign, named, whole }: PrintChoice) => {
    const asked = { ...JSON.parse(queryKey), ...(by !== (group ?? '') && { group: by || undefined, subgroup: undefined, folded: undefined, toggled: undefined }), ...(whole && { subgroup: undefined, folded: undefined, toggled: undefined }), ...(named && { sorts: [{ field: table.labelField, desc: false }] }) }
    try {
      const size = whole || by !== (group ?? '') ? total : items
      if (size > 2000) return setError(`一次最多列印 2,000 筆，這裡有 ${size.toLocaleString()} 筆。先用搜尋或篩選縮小範圍，或改成下載 Excel 檔。`)
      const first = await api.query(table.name, { ...asked, offset: 0, limit: 500 })
      const pages = [first]
      for (let at = 500; at < first.items; at += 500) pages.push(await api.query(table.name, { ...asked, offset: at, limit: 500 }))
      // 一組跨頁時，每一頁都會列出它，只留一次。
      const groups = new Map(pages.flatMap((p) => p.groups).map((g) => [JSON.stringify(g.path), g]))
      setModal(null)
      setPrinting({ each, sign, groupBy: by === (group ?? '') && !whole ? groupBy : table.fields.filter((f) => f.name === by), page: { ...first, rows: pages.flatMap((p) => p.rows), groups: [...groups.values()] }, title: view ? `${table.name}：${view.name}` : table.name,
        note: [new Date().toLocaleDateString('zh-TW'), `共 ${first.total.toLocaleString()} 筆`, narrowed, table.check?.at && !isStale(table) && `${new Date(table.check.at).toLocaleDateString('zh-TW')} 已確認內容是對的`].filter(Boolean).join('　') })
    } catch (e) {
      setError((e as Error).message)
    }
  }
  /** 一次新增好幾筆：可以復原，也可以只看新增的。copied 是照哪幾筆複製的，每一筆對一筆。 */
  const addMany = async (names: string[], rows: string[][], copied: Row[] = [], linked: string[] = []) => {
    const { undo, rejected, samples } = await api.paste(table.name, names, [], rows)
    history.record(undo)
    const made = undo?.remove ?? []
    if (copied.length && made.length === copied.length) await rejoin(linked, copied, made)
    setChecked(new Set())
    setFresh(undo?.remove?.[0] ?? null)
    // 沒有排序時新的在最後面，帶過去看。
    if (!layout && !sorts.length && !group && !search.trim() && !filters.length) setOffset(Math.floor(items / PAGE) * PAGE)
    const ids = undo?.remove?.map(Number) ?? []
    const from = Math.min(...ids), to = Math.max(...ids)
    // 號碼連在一起才圈得出來。
    const apart = ids.length > 1 && to - from + 1 === ids.length && !layout && !isForm
    setNotice({ text: `已新增 ${rows.length} 筆，原本的沒有變`, undo: true, next: apart ? { text: `只看這 ${ids.length} 筆`, run: async () => {
      setOffset(0)
      setOnly({ count: ids.length, within: [{ field: table.primaryKey!, op: 'gte', value: String(from) }, { field: table.primaryKey!, op: 'lte', value: String(to) }] })
    } } : undefined })
    if (rejected) setError(`有 ${rejected} 格沒有帶過去，先留白，例如${samples.map((x) => `「${x.field}」的「${x.value}」`).join('、')}。`)
    refresh()
  }

  /** 小項和大項、先後的兩件一起複製時，新的連到新的，不是都掛在原本那一件下面。 */
  const rejoin = async (names: string[], copied: Row[], made: string[]) => {
    const next = new Map(copied.map((r, i) => [r.id!, made[i]!]))
    const own = table.fields.filter((f) => names.includes(f.name) && f.linkTable === table.name && (f.kind === 'link' || f.kind === 'links'))
    const update = copied.flatMap((r, i) => {
      const values = Object.fromEntries(own.flatMap((f) => {
        const was = splitMulti(r.values[f.name] == null ? null : String(r.values[f.name]))
        return was.some((id) => next.has(id)) ? [[f.name, was.map((id) => next.get(id) ?? id).join('\n')]] : []
      }))
      return Object.keys(values).length ? [{ id: made[i]!, values }] : []
    })
    if (update.length) await api.change(table.name, { update })
  }

  return (
    <>
      {modal?.type === 'next' && <NextDialog table={table} by={dueBy} rows={modal.rows} place={`${db}/${table.name}`} onClose={() => setModal(null)} onSave={async (update, text) => {
        await history.apply({ update })
        setChecked(new Set())
        setPanel(null)
        setNotice({ text, undo: true, review: update.length > 1 })
        refresh()
      }} />}
      {modal?.type === 'merge' && <MergeDialog table={table} rows={modal.rows} onClose={() => setModal(null)} onSave={async (keep, remove, values, name) => {
        const all = [keep, ...remove]
        const { undo } = await api.mergeRows(table.name, { keep: keep.id!, remove: remove.map((r) => r.id!), values, seen: Object.fromEntries(all.map((r) => [r.id!, r.values])) }).catch(async (e: Error) => {
          // 挑的時候同事改了內容：換成新的內容再讓人挑一次，不直接蓋掉。
          const { rows: now } = await api.query(table.name, { match: 'any', filters: all.map((r) => ({ field: table.primaryKey!, op: 'is' as const, value: r.id! })), sorts: [], search: '', offset: 0, limit: all.length })
          const latest = modal.rows.flatMap((r) => now.find((n) => n.id === r.id) ?? [])
          const changed = latest.flatMap((r) => { const was = modal.rows.find((x) => x.id === r.id)!; return table.fields.filter((f) => f.name in values && String(r.values[f.name] ?? '') !== String(was.values[f.name] ?? '')).map((f) => `「${f.name}」改成「${display(f, r) || '空白'}」`) })
          if (latest.length < all.length || !changed.length) throw e
          setModal({ type: 'merge', rows: latest })
          throw new Error(`還沒合併。你在挑的時候，同事把${changed.join('、')}。請再看一次要留哪個。`)
        })
        history.record(undo)
        setChecked(new Set())
        setFresh(keep.id)
        say(`已合併成「${name}」，少了 ${remove.length} 筆重複的`)
        refresh()
      }} />}
      {modal?.type === 'lowest' && <LowestDialog by={modal.by} price={modal.price} limits={modal.limits} onClose={() => setModal(null)} onPick={(fits, said) => { setModal(null); pickLowest(modal.by, modal.price, fits, said).catch(fail) }} />}
      {modal?.type === 'copy' && <AddOption value={table.can.alter ? addOption : null}><CopyDialog table={table} rows={modal.rows} onClose={() => setModal(null)} onSave={addMany} /></AddOption>}
      {modal?.type === 'series' && <SeriesDialog table={table} onClose={() => setModal(null)} onSave={addMany} />}
      {modal?.type === 'fill' && <FillDialog table={table} field={modal.field} rows={modal.rows} onOther={() => setModal({ type: 'bulk', rows: modal.rows, field: modal.field })} onClose={() => setModal(null)}
        onSave={async (update) => { const { skipped } = await history.apply({ update }); say(`已填好 ${(update.length - (skipped ?? 0)).toLocaleString()} 筆的「${modal.field.name}」${leftOut(skipped)}`); refresh() }} />}
      {modal?.type === 'bulk' && <AddOption value={table.can.alter ? addOption : null}><BulkDialog table={table} rows={modal.rows} first={modal.field} adding={modal.name} settling={modal.settle} fields={ordered.filter((f) => !f.readonly && !f.primaryKey)} onClose={() => setModal(null)}
        onSave={async (changed, update, kept, added) => {
          if (added) await api.addField(table.name, { name: added, kind: 'text' })
          const { rows: done } = await history.apply({ update })
          // 說改好的時候，畫面上就要是新的內容。
          const fresh = new Map(done.map((r) => [r.id, r]))
          setPage((p) => p && { ...p, rows: p.rows.map((r) => ({ ...r, ...fresh.get(r.id!) })) })
          if (added) await reload()
          const missed = update.filter((u) => !done.some((r) => r.id === u.id)).map((u) => rowTitle(table, modal.rows.find((r) => r.id === u.id)!))
          if (kept) {
            // 用存好的那一份，算出來的欄位才是新的。
            setFar(modal.rows.map((r) => fresh.get(r.id!) ?? r))
          } else {
            setChecked(new Set()); setPicking(false)
            // 改掉的內容就是剛才搜尋的，留著會變成一張空表；搜尋別欄的就留著，才看得到改好的樣子。
            const words = searchTerms(search).map((w) => w.toLowerCase())
            if (modal.rows.some((r) => changed.some((f) => { const was = display(f, r).toLowerCase(); return words.some((w) => was.includes(w)) }))) setSearch('')
          }
          // 篩著舊的內容，改完會變成一張空表，看起來像資料不見了；自己臨時加的條件換成「剛改的這幾筆」，存好的畫面不動。
          const by = changed.length === 1 && !update[0]?.expect && new Set(update.map((u) => u.values[changed[0]!.name])).size > 1 ? changed[0]!.name : undefined
          const mark = added && !by ? String(update[0]?.values[added] ?? '') : ''
          const old = config.filters.filter((f) => changed.some((c) => c.name === f.field) && !saved.filters.some((s) => JSON.stringify(s) === JSON.stringify(f)))
          if (old.length) { holding.current = kept; change({ ...config, match: 'all', filters: [{ field: table.primaryKey!, op: 'oneOf', value: modal.rows.map((r) => r.id!).join('、') }] }); setTool(null) }
          say(`已改好 ${done.length} 筆的${changed.map((f) => `「${f.name}」`).join('、')}${old.length ? `，現在只列出這 ${modal.rows.length.toLocaleString()} 筆` : config.filters.some((f) => changed.some((c) => c.name === f.field)) ? '。不再符合篩選的，已經不在這個畫面上' : ''}${missed.length ? `。${missed.slice(0, 3).map((t) => `「${t}」`).join('')}${missed.length > 3 ? `等 ${missed.length} 筆` : ''}剛被別人改過，沒有動` : ''}`, true,
            // 新增一欄做記號，多半接著就要一份只有這幾筆的清單。
            by ? { text: `照「${by}」分開看`, stay: true, run: async () => gainNow.current({ type: 'cross', field: by }) } : mark && !old.length ? { text: `只看標了「${mark}」的`, run: async () => { change({ ...config, match: 'all', filters: [...config.filters, { field: added!, op: 'is', value: mark }] }); setTool('filter') } } : undefined)
          refresh()
        }} /></AddOption>}
      {printing && <PrintSheet {...printing} table={table} fields={fields} arrangement={arrangement} notices={[...signs.map((s) => `${s.table === table.name ? '' : `「${s.table}」：`}${s.sign.text}`), ...(table.limit ? ['只印出印的人看得到的部分，不是全部'] : []), ...(partly.length ? [`${partly.map((f) => `「${f.name}」`).join('、')}只算印的人看得到的資料`] : [])]} onDone={() => setPrinting(null)} />}
      {modal?.type === 'cross' && <CrossDialog title={`${table.name}：${modal.title}`} by={table.fields.find((f) => f.name === modal.by)!} sub={table.fields.find((f) => f.name === modal.sub)!} unit={unitOf(table)} groups={modal.groups} onClose={() => setModal(null)} onSave={shared ? () => setModal({ type: 'layout', kind: 'chart', by: modal.by, cross: { split: modal.sub }, own: true }) : undefined} />}
      {modal?.type === 'print' && <PrintDialog name={table.labelField && !sorts.some((s) => s.field === table.labelField) ? table.labelField : null} order={sorts.map((s) => `「${s.field}」${sortLabel(table.fields.find((f) => f.name === s.field)!.kind, s.desc)}`).join('，再依')} fields={fields} items={items} total={total} folded={!!group && !!config.folded} people={unitOf(table) === '人'} by={group ?? ''} onClose={() => setModal(null)} onPrint={printAll} />}
      {modal?.type === 'part' && <PartDialog table={table} field={modal.field} onClose={() => setModal(null)} onSave={async (rows, parts) => {
        const from = modal.field.name, added = parts.filter((p) => p.name !== from)
        for (const p of added) await api.addField(table.name, { name: p.name, kind: p.kind })
        const { rows: cut, skipped } = await history.apply({ update: rows.map((r, i) => ({ id: r.id!, values: Object.fromEntries(parts.map((p) => [p.name, p.values[i] ?? null])), expect: { [from]: r.values[from] ?? null } })) })
        const names = ordered.map((f) => f.name)
        await reload()
        // 先把拆好的內容放上去，不然要等重新查完，看起來像沒拆成功。
        const by = new Map(cut.map((r) => [r.id, r]))
        setPage((p) => p && { ...p, rows: p.rows.map((r) => ({ ...r, ...by.get(r.id!) })) })
        // 新的欄位放在原本那一欄旁邊，才看得出是從哪裡拆出來的。
        arrange({ order: names.toSpliced(names.indexOf(from) + 1, 0, ...added.map((p) => p.name)) })
        say(`「${from}」拆好了${added.length ? `，新的內容放在${added.map((p) => `「${p.name}」`).join('、')}` : ''}${leftOut(skipped)}`)
        refresh()
      }} />}
      {modal?.type === 'hand' && !modal.field.readonly && <HandOver name={modal.name} since={modal.since} tables={tables} places={[{ table, field: modal.field }]} onClose={() => setModal(null)} onDone={(text, undo) => {
        // 篩的是原本那個人，留著會只剩沒換的幾筆。
        setDraft(null); setTool(null); setOffset(0)
        say(text, undo ? () => undo().then(() => { void reload(); refresh() }) : false)
        void reload(); refresh()
      }} />}
      {modal?.type === 'replace' && <ReplaceDialog table={table} field={modal.field} dropped={modal.dropped} onClose={() => setModal(null)} onSave={async (field, rows, value, text, unused) => {
        await history.apply({ update: rows.map((r) => ({ id: r.id!, values: { [field.name]: value }, expect: { [field.name]: r.values[field.name] ?? null } })), ...(unused.length && { same: field.name }) })
        if (unused.length) {
          await api.changeField(table.name, field.name, { options: field.options!.filter((o) => !unused.includes(o)).map((o) => ({ name: o, was: o })) })
          await reload()
        }
        say(text)
        refresh()
      }} />}
      {modal?.type === 'import' && <ImportDialog reload={reload} into={table} db={db} manager={manager} onClose={() => setModal(null)} onDone={async (r) => {
        history.record(r.undo ?? null)
        const { merge, linked = [] } = r
        for (const l of linked) recordFor(db, l.table, { remove: l.ids })
        const also = linked.map((l) => `，也在「${l.table}」加了 ${l.ids.length.toLocaleString()} 筆`).join('')
        say(merge ? `${mergeText(merge)}${also}` : `已匯入 ${r.rows.toLocaleString()} 筆${also}`, !!r.undo, linked[0] && { text: `打開「${linked[0].table}」`, href: tableHref(db, linked[0].table) })
        refresh()
      }} />}
      {modal?.type === 'recent' && <RecentDialog db={db} table={table} onClose={() => setModal(null)} onMyAi={onMyAi} onRevertImport={(r) => {
        history.record(r.undo)
        say([r.removed && `已刪除匯入的 ${r.removed.toLocaleString()} 筆`, r.reverted && `${r.removed ? '' : '已'}把 ${r.reverted.toLocaleString()} 筆改回原本的內容`].filter(Boolean).join('，')
          + (r.first ? `。${r.first.name ? `「${r.first.name}」的` : ''}「${r.first.field}」${r.cells > 1 ? `等 ${r.cells.toLocaleString()} 格` : ''}後來又改過，留著沒動` : '') + (r.changed ? `。匯入的有 ${r.changed.toLocaleString()} 筆後來又改過，留著沒刪` : '') + (r.linked ? `。有 ${r.linked.toLocaleString()} 筆還有別的資料連到，留著沒刪` : ''), !!r.undo)
        refresh()
      }} onRevert={async (update, remove) => { const { skipped } = await history.apply({ update, remove, revive: true }); say([update.length && `已把 ${update.length} 筆改回原本的內容`, remove.length && `${update.length ? '' : '已'}刪除新增的 ${remove.length} 筆`].filter(Boolean).join('，') + leftOut(skipped)); refresh() }} />}
      {modal?.type === 'past' && <PastDialog db={db} table={table} onClose={() => setModal(null)} />}
      {modal?.type === 'trash' && <TrashDialog table={table} keeper={manager === null} onClose={() => setModal(null)} restore={async (restore) => { const done = await history.apply({ restore, whole: true }); setNotice(null); refresh(); return done }} />}
      {confirming && (
        confirming.found.length
          ? <RemoveDialog table={table} tables={tables} {...confirming} onClose={() => setConfirming(null)} onConfirm={(change, along) => remove(confirming.rows, change, along)} />
          : <ConfirmDialog title={confirming.rows.length === 1 ? `刪除「${rowTitle(table, confirming.rows[0]!)}」？` : `刪除 ${confirming.rows.length} 筆資料？`}
            text="這張表的資料刪除後無法復原，連到它的其他資料可能也會一起刪除。" action="刪除" onClose={() => setConfirming(null)} onConfirm={() => remove(confirming.rows)} />
      )}
    </>
  )
}
