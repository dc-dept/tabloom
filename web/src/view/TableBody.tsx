import { AddOption } from '../row/ValueInput.tsx'
import { Again, type Edit } from './layout.ts'
import { aimAt, recordFor } from '../row/history.ts'
import { go } from '../ui/place.ts'
import { rowTitle, whyFixed, copyText, display } from '../ui/format.ts'
import { emptyConfig, searchTerms, MAX_CHANGES, OPS, ANNUALS, PERIODS, type ViewConfig, type GroupPath, type Row, type Field, type NewNames, type PasteResult } from '../../../shared/types.ts'
import { type TableParts, leftOut, samePath, PAGE } from './tableParts.ts'
import { FormView } from './FormView.tsx'
import { Cards } from './Cards.tsx'
import { Grid } from './Grid.tsx'
import { byTotal, paidOff } from '../ui/names.ts'
import { newFilter } from './Filters.tsx'
import { TellMissing } from '../care/Missing.tsx'
import { titlesIn, fillIn } from '../../../shared/import/match.ts'
import { toTsv } from '../../../shared/import/csv.ts'
import { minutesOf } from '../../../shared/import/minutes.ts'
import { columnOf } from '../table/samples.ts'
import { codeFor, codeAt } from '../row/serial.ts'
import { untilSaved } from '../row/unsaved.ts'
import { holdsNew } from '../access/Gate.tsx'
import { nextText, planText } from '../notify/DeliveryDialog.tsx'
import { TablePanel } from './TablePanel.tsx'

/** 資料本身：表格、卡片、表單，或看板、日曆這些其他畫面。 */
export function TableBody({ parts }: { parts: TableParts }) {
  const {
    onFind, canCreate, db, manager, table, view, openId, openField, tables, reload, onPasteData, api, phone, cards, added, saved, search, setSearch,
    offset, setOffset, page, picking, setError, setModal, formed, panel, setPanel, notice, setNotice, arrived, checked, setRanged, history, openRow,
    version, fresh, setTool, layout, shared, own, isForm, checkable, splittable, config, dirty, totals, arrangement, arrange, saveTiles, refresh, match,
    filters, sorts, group, folded, grouping, setToggles, toggled, only, within, readSerial, queue, fail, makeable, say, enqueue, settle, saveCell, series,
    check, chooseAll, askRemove, step, undo, addOption, overtaken, change, ordered, fields, total, items, groupBy, narrowed, paper, gains, addYear,
    settled, paying, gain, fillAll, gateable, careLine, pickable, careAt, pager, offers,
  } = parts
  /** 調整報告時說清楚大家都會看到，並能退回。 */
  const editPage = (patch: Partial<ViewConfig>) => {
    const before = config.tiles
    void saveTiles(patch).then((ok) => { if (ok && patch.tiles) say('已經改好，大家看到的都是這樣', () => saveTiles({ tiles: before })) })
  }
  /** 只看「可借」時新增的，先填好「可借」；不然加完會從眼前消失。 */
  const chosenNow = Object.fromEntries(match === 'all' ? filters.filter((f) => f.op === 'is' && f.value && !f.than && table.fields.some((x) => x.name === f.field && x.kind === 'select' && !x.readonly && x.options?.includes(f.value!))).map((f) => [f.field, f.value!]) : [])
  const toggleGroup = (path: GroupPath) => {
    const rest = toggled.filter((p) => !samePath(p, path))
    setToggles({ grouping, paths: rest.length < toggled.length ? rest : [...toggled, path] })
  }
  /** 前面打的字都存好才送出，後面的修改與復原也等它存好；不然網路慢時先後會顛倒，復原到更早的那一步。 */
  const inTurn = <T,>(send: () => Promise<T>) => {
    // 輪到了才算正在存：先算進去的話，排在前面的復原會等它，它又在等復原。
    const work = queue.last.then(() => history.track(send()))
    queue.last = work.then(() => {}, () => {})
    return work
  }
  const clear = (rows: Row[], fields: Field[]) => {
    const filled = rows.flatMap((r) => {
      const names = fields.filter((f) => ![null, undefined, '', false].includes(r.values[f.name] as null))
      return names.length && r.id ? [{ id: r.id, values: Object.fromEntries(names.map((f) => [f.name, f.kind === 'checkbox' ? false : null])) }] : []
    })
    const cells = filled.reduce((n, u) => n + Object.keys(u.values).length, 0)
    if (cells) inTurn(() => history.apply({ update: filled })).then(({ rows: changed }) => { say(cells === 1 ? `已清除「${Object.keys(filled[0]!.values)[0]}」的內容` : `已清除 ${cells} 格`); settle(changed, [...new Set(filled.flatMap((u) => Object.keys(u.values)))]) }, fail)
  }
  /** 剛才沒貼上的名稱加進名單，再填回原本的格子；還沒新增的那幾列這時才新增。 */
  const addPasted = async (names: NewNames[], columns: { f: Field; i: number }[], cells: string[][], { ids, rows: now }: PasteResult) => {
    const linked = columns.filter(({ f }) => names.some((n) => n.field === f.name))
    const order = cells.map((x, k) => ({ id: ids[k] ?? null, x: linked.map(({ i }) => x[i] ?? '') }))
    const sorted = [...order.filter((o) => o.id), ...order.filter((o) => !o.id && o.x.some((v) => v.trim()))]
    const known = new Map(now.map((r) => [r.id, r.values]))
    // 這段時間自己填好的不要蓋掉。
    const result = await api.merge(table.name, {
      fields: linked.map(({ f }) => f.name), ids: sorted.flatMap((o) => o.id ?? []), rows: sorted.map((o) => o.x), addNames: true,
      expect: sorted.flatMap((o) => (o.id ? [Object.fromEntries(linked.map(({ f }) => [f.name, known.get(o.id)?.[f.name] ?? null]))] : [])),
    })
    history.record(result.undo)
    for (const l of result.linked) recordFor(db, l.table, { remove: l.ids })
    say(`${result.linked.map((l) => `「${l.table}」加了 ${l.ids.length.toLocaleString()} 筆`).join('，')}，剛才的格子也填好了${result.skipped ? `；有 ${result.skipped.toLocaleString()} 筆後來又改過，保留現在的內容` : ''}`)
    if (result.rejected) setError(`還有 ${result.rejected} 格沒有貼上，例如「${result.samples[0]!.value}」。`)
    await reload()
    refresh()
  }
  const unplacedIn = (names: NewNames[], columns: { f: Field; i: number }[], cells: string[][], { ids, missing }: PasteResult) =>
    new Map(missing.flatMap(({ row, field }) => (ids[row] && names.some((n) => n.field === field) ? [[`${ids[row]}\n${field}`, (cells[row]![columns.find(({ f }) => f.name === field)!.i] ?? '').trim()] as const] : [])))
  /** 遮住的和自動產生的欄位收不下貼上的內容。貼的和存好後看到的一樣時，沒有少什麼，就不用說。 */
  const notPasted = (fixed: { f: Field; i: number }[], cells: string[][], existing: number, { ids, rows: now }: PasteResult) => {
    const plain = (text: string) => text.replace(/[,\s]/g, '')
    const saved = new Map([...page!.rows, ...now].map((x) => [x.id, x]))
    const lost = fixed.map(({ f, i }) => ({ f, count: cells.filter((x, k) => {
      const text = plain(x[i] ?? ''), row = ids[k] ? saved.get(ids[k]) : undefined
      // 新增的那幾筆會有自己的編號，本來就不是貼上的。
      return text && !(f.primaryKey && k >= existing) && !(row && text === plain(copyText(f, row)))
    }).length })).filter((x) => x.count)
    if (!lost.length) return ''
    const named = (which: typeof lost) => which.map(({ f }) => `「${f.name}」`).join('、')
    const masked = lost.filter(({ f }) => f.kind === 'masked'), made = lost.filter(({ f }) => f.kind !== 'masked')
    return `有 ${lost.reduce((n, x) => n + x.count, 0).toLocaleString()} 格沒有貼上，因為${[
      masked.length && `${named(masked)}的內容遮住了，你不能修改`, made.length && `${named(made)}是自動產生的`].filter(Boolean).join('；')}。`
  }
  const paste = (r: number, c: number, all: string[][]) => {
    // 從 Excel 連標題一起複製的，標題不是一筆資料。名稱或順序不一樣的，帶到會照名稱對的畫面。
    const titled = titlesIn(all, fields.slice(c).map((f) => f.name), table)
    if (titled === 'look' && table.can.insert && table.can.update) return onPasteData(toTsv(all))
    const cells = titled ? all.slice(1) : all
    // 「王小明：更換燈管（1/5 前）」整行塞進一格沒有用，帶到看得到怎麼分欄的畫面。
    if (table.can.insert && table.can.update && cells.length > 1 && cells.every((x) => x.length === 1) && r >= page!.rows.length && minutesOf(cells.map((x) => x[0]!))) return onPasteData(cells.map((x) => x[0]!).join('\n'))
    const under = fields.slice(c, c + Math.max(...cells.map((x) => x.length))).map((f, i) => ({ f, i }))
    const columns = under.filter(({ f }) => !f.readonly), fixed = under.filter(({ f }) => f.readonly)
    const rows = table.can.insert ? cells : cells.slice(0, page!.rows.length - r)
    if (!columns.length && fixed.length) return setError(`${whyFixed((fixed.find(({ f }) => f.kind === 'masked') ?? fixed[0]!).f)}，所以沒有貼上。`)
    if (!columns.length || !rows.length) return setError('這裡不能貼上，請選擇可以修改的欄位。')
    if (rows.length > 1000) return setError(`一次最多貼上 1,000 列，這裡有 ${rows.length.toLocaleString()} 列。請改用「匯入 Excel 或 CSV」。`)
    const ids = page!.rows.slice(r, r + rows.length).map((x) => x.id!)
    const { rows: written, notes: dated } = fillIn(rows.map((x) => columns.map(({ i }) => x[i] ?? '')), columns.map(({ f }) => ({ name: f.name, kind: f.kind, old: columnOf(page!.rows, f.name) })))
    inTurn(() => api.paste(table.name, columns.map(({ f }) => f.name), ids, written).then((result) => { history.record(result.undo); return result })).then((result) => {
      const added = result.undo?.remove?.length ?? 0
      // 從空白的那一列貼上時，游標停在第一筆新增的。
      const firstNew = !ids.length && result.ids.find((id) => id)
      if (firstNew) queue.keys.set(firstNew, `new-${firstNew}`)
      say([added && `新增了 ${added} 筆`, ids.length && `修改了 ${ids.length} 筆`, ...dated.map((n) => n.text.replace(/。$/, ''))].filter(Boolean).join('，') || '沒有可以貼上的內容')
      const can = result.newNames.filter((n) => n.canAdd)
      if (can.length) {
        const to = [...new Set(can.map((n) => `「${n.table}」`))].join('、')
        const some = can.flatMap((n) => n.names), count = can.reduce((n, x) => n + x.count, 0)
        const edited = result.undo?.update?.filter((u) => Object.keys(u.values).some((n) => u.values[n] !== u.expect?.[n])).length ?? 0
        const done = [added && `新增了 ${added} 筆`, edited && `修改了 ${edited} 筆`].filter(Boolean).join('，')
        say(`${done && `${done}。`}${to}還沒有${some.slice(0, 3).map((n) => `「${n}」`).join('、')}${count > 3 ? `等 ${count.toLocaleString()} 個` : ''}，這幾格沒有貼上`, true,
          { text: `加進${to}並填上`, stay: true, cells: unplacedIn(can, columns, rows, result), run: () => addPasted(can, columns, rows, result) })
      }
      const listed = result.samples.find((x) => table.fields.some((f) => f.name === x.field && f.linkTable))
      const others = result.rejected - result.missing.length
      const cannot = result.newNames.find((n) => !n.canAdd)
      const problem = cannot ? `「${cannot.table}」還沒有「${cannot.names[0]}」，所以沒有貼上。你不能只用名稱加進「${cannot.table}」，請先到那張表新增。`
        : listed ? `有 ${others} 格沒有貼上，例如「${table.fields.find((f) => f.name === listed.field)!.linkTable}」裡對不到「${listed.value}」，或同名的有好幾筆。`
        : others ? `有 ${others} 格和欄位類型不符，沒有貼上，例如${result.samples.map((x) => `「${x.field}」的「${x.value}」`).join('、')}。` : ''
      const left = notPasted(fixed, rows, ids.length, result)
      if (problem || left) setError(problem + left)
      settle(result.rows, columns.map(({ f }) => f.name), added > 0)
    }, fail)
  }
  const duplicate = async (row: Row) => {
    // 再製的這一筆要有自己的號碼，不能和原來的一樣。
    const latest = await readSerial().catch(() => null)
    // 不能重複的內容先留白，不然一定存不進去。
    const blank = new Set(table.rules.flatMap((r) => (r.kind === 'unique' ? r.fields.slice(-1) : [r.start, r.end])))
    const copy = Object.fromEntries(table.fields.filter((f) => !f.readonly && !f.primaryKey && !blank.has(f.name)).map((f) => [f.name, row.values[f.name] ?? null]))
    const next = codeFor(latest, copy)
    if (latest && next) { copy[latest.field] = codeAt(next); blank.delete(latest.field) }
    api.insert(table.name, copy).then((created) => { if (created.id) history.record({ remove: [created.id] }); say(`已再製「${rowTitle(table, row)}」，放在最後面${blank.size ? `；${[...blank].map((n) => `「${n}」`).join('、')}不能重複，先留白` : ''}`); refresh() }, fail)
  }
  /** 在圖或報告上改資料；別張表的修改只能從訊息復原。 */
  const edit: Edit = (to, change, done, also) => { const work = save(to, change, done, also); return to.name === table.name ? history.track(work) : work }
  const save: Edit = async (to, change, done, also) => {
    try {
      const changed = 'insert' in change ? null : await api.change(to.name, change), made = 'insert' in change ? (await api.insert(to.name, change.insert)).id : null, undo = 'insert' in change ? made ? { remove: [made] } : null : changed!.undo
      if ('update' in change && changed?.skipped && changed.skipped === change.update.length) { overtaken(); return false }
      done += leftOut(changed?.skipped)
      if (to.name === table.name) { history.record(undo); say(done); if (also) setNotice({ text: done, undo: true, also }) } else say(done, undo ? () => api.change(to.name, undo).then(refresh) : false)
      refresh()
      return true
    } catch (e) { fail(new Error(`沒有儲存：${(e as Error).message}`)); return false }
  }
  const moveField = (from: Field, before: Field | undefined) => {
    const names = ordered.filter((f) => f !== from).map((f) => f.name)
    arrange({ order: names.toSpliced(before ? names.indexOf(before.name) : names.length, 0, from.name) })
  }
  const due = new Set(config.filters.filter((f) => f.op === 'within').map((f) => f.field))
  /** 攤開的欄位接著加下一個月；不動表格的結構，所以隨時可以拿掉。 */
  const addCell = (field: Field, { name, at }: { name: string; at: string }) => {
    api.addCell(table.name, { detail: field.cell!.table, name, at, value: field.cell!.value }).then(async (saved) => {
      await reload()
      say(`已經加上「${saved.name}」，直接填就好`, () => api.deleteField(table.name, saved.name))
    }, fail)
  }
  /** 登記繳清。畫面上的「還差多少」可能是舊的，照著加會多記錢，所以輪到存的時候先看最新的；和按下時看到的不一樣就不記，讓他再確認。 */
  const payOff = (row: Row) => {
    if (!settled || !row.id || paying.current.has(row.id)) return
    const { owe, paid } = settled, key = row.id
    paying.current.add(key)
    setError('')
    enqueue(row.key ?? key, false, async (id) => {
      const read = async () => {
        const { rows: [now] } = await api.query(table.name, { match: 'all', filters: [{ field: table.primaryKey!, op: 'is', value: id }], sorts: [], search: '', offset: 0, limit: 1 })
        if (!now) throw new Error('這筆資料剛被刪除。')
        return now
      }
      const changed = (now: Row) => { setError(`「${rowTitle(table, now)}」剛被改過，現在還差 ${display(owe, now)}，所以還沒有登記。確認沒錯的話，再按一次「登記繳清」。`); return now }
      try {
        const now = await read(), left = Number(now.values[owe.name] ?? 0)
        if (left !== Number(row.values[owe.name] ?? 0)) return left > 0 ? changed(now) : now
        const to = paidOff(now, settled)
        const { rows, skipped } = await untilSaved(() => history.apply({ update: [{ id, values: { [paid.name]: to }, expect: { [paid.name]: now.values[paid.name] ?? null } }] }))
        // 斷線重送時，其實已經存好了。
        const after = skipped ? await read() : rows[0]!
        if (skipped && Number(after.values[paid.name] ?? 0) !== Number(to)) return changed(after)
        say(`已登記「${rowTitle(table, after)}」繳清，補了 ${display(owe, now)}`)
        return after
      } finally { paying.current.delete(key) }
    })
  }
  const needsForm = table.fields.some((f) => f.required) || !!folded || holdsNew(table)
  const by = table.fields.find((f) => f.name === config.by)
  const lastPage = offset + PAGE >= items
  /** 手機上放在報告下面，圖才不會被往下擠。 */
  /** 裡面每張表都由他決定，才能送出去。 */
  const sends = !manager || (!!table.keeps && !!view?.config.tiles?.every((t) => tables.find((x) => x.name === t.table)?.keeps))
  const sending = view?.kind === 'overview' && (view.delivery || (sends && shared && !!view.config.tiles?.length)) && (
      <>{view.delivery && <span className="hint screen-only" title={`下次是 ${nextText(view.delivery)}`}>{planText(view.delivery)}自動送出</span>}
        {sends && <button className="tool" data-guide="deliver" onClick={() => setModal({ type: 'delivery' })}>{view.delivery ? '修改或停止' : '定時送到 Teams 或 email'}</button>}</>
    )

  return (
    <div className="content" data-paper={paper ? layout?.paper : undefined} data-printing={paper || undefined}>
      {paper && <><style>{`@page { size: A4 ${layout!.paper}; margin: 12mm; }`}</style><div className="report-head"><h1>{table.name}：{view!.name}</h1><p>{[new Date().toLocaleDateString('zh-TW'), narrowed].filter(Boolean).join('　')}</p></div></>}
      {layout && (layout.free !== undefined || by && layout.kinds.includes(by.kind) ? (
        <AddOption value={table.can.alter ? addOption : null}>
          <Again value={version}>
          <layout.component less={view?.less} onConfig={(patch) => (layout.page && !layout.drafts ? editPage(patch) : change({ ...config, ...patch }))} paper={paper} table={table} tables={tables} name={view!.name} dirty={dirty} onVisit={(name, v, aim) => { if (aim) aimAt(db, name, v, aim); go(db, name, v) }}
            onShare={(patch, said) => { if (!view || !own || dirty) return change({ ...config, ...patch }); return api.updateView(view.id, { config: { ...saved, ...arrangement, ...patch } }).then(reload).then(() => say(`${said ? `${said}，` : ''}已存到「${view.name}」${view.mine ? '' : '，大家看到的都是這樣'}`, false), fail) }}
            onNewField={table.can.alter ? async (field) => { try { const { name } = await api.addField(table.name, field); await reload(); return name } catch (e) { fail(e as Error); return null } } : null}
            delivery={sending} onNewPlan={shared && canCreate ? () => setModal({ type: 'plan', into: true }) : null} onEdit={edit} settled={history.settled} onUndo={undo ? () => step(undo) : null} onNewChart={shared ? () => setModal({ type: 'layout', kind: 'chart', into: true }) : null} by={by!} fields={fields.filter((f) => f !== by)} query={{ config, search, version, within }}
            onOpen={(row) => { /* 手機上，上一件的提示會蓋住這一筆的按鈕。 */ if (phone) setNotice(null); setPanel({ row }) }} onAdd={(preset) => { if (phone) setNotice(null); setPanel({ row: null, preset: { ...chosenNow, ...preset } }) }}
            onChange={(row, values, done, next) => history.apply({ update: [{ id: row.id!, values, expect: Object.fromEntries(Object.keys(values).map((n) => [n, row.values[n] ?? null])) }] }).then(({ skipped }) => { if (skipped) return overtaken(rowTitle(table, row)); say(done); if (next) setNotice({ text: `${done}。${next.why}`, undo: true, also: next }); refresh() }, fail)}
            onNewList={async (into, name, filter) => {
              const list = await api.createView(into, 'grid', name, { ...emptyConfig(), filters: [filter] })
              await saveTiles((now) => ({ tiles: [...now.tiles ?? [], { table: into, view: list.id, list: true }] }))
              say('放進來了，也存在表格名稱下面，之後點得到', false)
            }}
            widths={arrangement.widths} onWidths={(w) => arrange({ widths: w })} onTrouble={setError} onReload={reload} onWriting={(done) => { void history.track(done); queue.last = queue.last.then(() => done) }}
            onWritten={(undo, text) => { history.record(undo); if (text) say(text, !!undo); else setError(''); if (undo?.remove?.length || undo?.restore?.length) refresh() }}
            onShift={(update, done, also) => history.apply({ update }).then(({ skipped }) => { say(done + leftOut(skipped)); if (also && !skipped) setNotice({ text: done, undo: true, also }); refresh() }, fail)} />
          </Again>
        </AddOption>
      ) : <div className="empty"><h2>這個{layout.label}原本使用的欄位{table.partial ? '沒有開放給你' : '已經不能用了'}</h2><p>請在上方選擇「{layout.by}」。</p></div>)}
      {isForm && (
        <FormView key={formed} keeper={own} table={table} view={view!}
          onSubmit={async (values) => { const row = await api.insert(table.name, values, undefined, view!.id); if (row.id) history.record({ remove: [row.id] }); return row }}
          onWithdraw={table.can.delete && table.restorable ? (row) => history.apply({ remove: [row.id!] }) : null} />
      )}
      {!layout && !isForm && page && (
        <AddOption value={table.can.alter ? addOption : null}>
          {cards ? (
            <Cards foot={<>{pager}{offers}{careAt === 'foot' && careLine}</>} filtered={config.filters.length > 0 || !!search.trim()} sortedByGroup={config.sorts.some((s) => s.field === groupBy[0]?.name)} table={table} fields={fields} page={page} terms={searchTerms(search)} arrangement={arrangement}
              groupBy={groupBy} onToggleGroup={toggleGroup} due={due}
              checked={checked} onCheckAll={!group && total > page.rows.length && total <= MAX_CHANGES ? () => { chooseAll().catch(fail) } : null} total={total}
              onCheck={(picking || checked.size > 0) && table.primaryKey && (table.can.update || table.can.delete) ? check : null} onHold={pickable ? check : null}
              onOpen={(row) => { /* 上一筆的提示會蓋住這一筆下面的按鈕。 */ if (phone) setNotice(null); openRow(row) }} onAddField={() => setModal({ type: 'field', field: null })} wanted={new Set([...added, ...config.filters.map((f) => f.field), ...sorts.map((s) => s.field)])} />
          ) : <Grid filtered={config.filters.length > 0 || !!search.trim()} narrow={panel !== null} brief={!!folded && groupBy.length > 0} table={table} fields={folded && groupBy.length ? byTotal(fields, totals, page.groups.some((g) => g.open)) : fields} page={page} terms={searchTerms(search)} offset={offset}
            groupBy={groupBy} onToggleGroup={toggleGroup}
            due={due}
            arrangement={arrangement} onArrange={arrange} onMoveField={moveField} onAdd={(preset, labels) => setPanel({ row: null, preset, labels })} canAppend={table.can.insert && !needsForm && lastPage}
            checked={checked} onCheckAll={!group && total > page.rows.length && total <= MAX_CHANGES ? () => { chooseAll().catch(fail) } : null} onCheck={check} onRange={(ids) => setRanged((now) => (ids.length || now.length ? ids : now))} onSave={saveCell} onSettle={payOff} onClear={clear} onFixed={(f) => setError(`${whyFixed(f)}。`)} onPaste={paste} unplaced={notice?.next && 'cells' in notice.next ? notice.next.cells : undefined}
            onError={(m) => setError(m)} onOpen={openRow} onDuplicate={duplicate} added={arrived} onContinue={series ? () => setModal({ type: 'series' }) : null} onDelete={askRemove}
            onAddField={() => setModal({ type: 'field', field: null })} aim={openId} aimField={openField}
            onSort={(f, desc) => change({ ...config, sorts: [{ field: f.name, desc }] })} fresh={fresh} onLook={shared ? (field) => setModal({ type: 'look', field }) : null} onMark={shared ? (field) => setModal({ type: 'marks', field }) : null} onHide={(f) => { change({ ...config, hidden: [...config.hidden, f.name] }); setTool('hide') }}
            gains={gains} onGain={(g) => gain(g.action)}
            onChangeAll={table.can.update && table.primaryKey && total > 0 && total <= MAX_CHANGES ? (field) => { fillAll(field).catch(fail) } : null}
            onPart={!only && table.can.update && table.can.alter && table.primaryKey ? (field) => setModal({ type: 'part', field }) : null}
            onMade={makeable ? (field) => setModal({ type: 'make', field }) : null}
            onHowMade={table.can.alter && table.can.update ? (field) => setModal({ type: 'howMade', id: field.ai!.id }) : null}
            onReplace={!only && table.can.update && table.primaryKey ? (field) => setModal({ type: 'replace', field }) : null}
            onFilter={(f) => { change({ ...config, filters: [...config.filters.filter((x) => x.field !== f.name), newFilter(f)] }); setTool('filter') }}
            onGroup={(f) => { change({ ...config, group: f.name, subgroup: undefined }); setTool('group') }}
            onBring={table.can.alter && table.primaryKey ? (field) => setModal({ type: 'field', field: null, bringing: field.name }) : null}
            onConnect={table.can.alter && tables.some((t) => t !== table && t.primaryKey && t.labelField) ? (field) => setModal({ type: 'field', field, connect: { to: '' } }) : null}
            onRelease={table.can.alter ? (field) => setModal({ type: 'field', field, connect: { to: '', typed: true } }) : null}
            onSplit={splittable ? (field) => setModal({ type: 'split', field }) : null}
            onSpread={splittable && !tables.some((t) => t.fields.some((f) => f.cell?.table === table.name)) ? (field) => setModal({ type: 'spread', field }) : null}
            onNextCell={table.can.alter ? (field, next, rest) => { if (rest?.length) addYear(field, rest); else if (next) addCell(field, next); else setModal({ type: 'field', field: null }) } : null}
            onUnspread={table.can.alter ? (field) => setModal({ type: 'unspread', field }) : null}
            onGate={gateable ? (field) => setModal({ type: 'gate', field }) : null}
            onSeal={gateable && !tables.some((t) => t.fields.some((f) => f.cell?.table === table.name)) ? (field) => setModal({ type: 'seal', field }) : null}
            onNote={table.can.alter ? (field) => setModal({ type: 'notes', field }) : null}
            onRules={table.can.alter && table.primaryKey ? (field) => setModal({ type: 'rules', field }) : null} onDeleteField={(field) => setModal({ type: 'field', field, remove: true })} onTellField={(field) => setModal({ type: 'field', field, remove: true, tell: true })} onEditField={(field) => setModal({ type: 'field', field: table.fields.find((f) => f.name === field.lookup?.link) ?? field })} />}
        </AddOption>
      )}
      {!layout && !isForm && page?.total === 0 && (search.trim() || config.filters.length > 0) && (
        <div className="none-found" role="status">
          <p>{search.trim() ? `${table.limit ? '在你看得到的部分，' : ''}沒有找到「${search.trim()}」。${config.filters.length ? '目前還有篩選條件，可能把它藏起來了。' : table.masked?.length ? `${table.masked.slice(0, 3).map((f) => `「${f.name}」`).join('')}對你遮住了，用那裡的內容找不到。` : '可以少打幾個字，或換個說法。'}` : '沒有符合篩選條件的資料。'}</p>
          {/^(壽星|生日|(這個|本|下個)月(的)?(壽星|生日))$/.test(search.trim()) && table.fields.filter((f) => OPS[f.kind].includes('during') && /生日|出生/.test(f.name)).map((f) => (
            <button key={f.name} onClick={() => gain({ type: 'look', filters: [{ field: f.name, op: 'during', value: ANNUALS[/^下/.test(search.trim()) ? 1 : 0]! }], by: f.name })}>只看{/^下/.test(search.trim()) ? '下個月' : '這個月'}生日的</button>
          ))}
          {PERIODS.includes(search.trim()) && table.fields.filter((f) => OPS[f.kind].includes('during')).map((f) => (
            <button key={f.name} onClick={() => { setSearch(''); change({ ...config, filters: [...config.filters, { field: f.name, op: 'during', value: search.trim() }] }) }}>只看「{f.name}」是{search.trim()}的</button>
          ))}
          {checkable && search.trim().split(/[\s,，、;；]+/).length > 2 && <button className="primary" onClick={() => { setSearch(''); onPasteData(search.trim().split(/[\s,，、;；]+/).join('\n'), 'check') }}>核對這 {search.trim().split(/[\s,，、;；]+/).length} 個，看誰在、誰不在</button>}
          {search.trim() && onFind && <button onClick={() => onFind(search.trim())}>到所有表格找「{search.trim()}」，寫法很像的也會列出來</button>}
          {search && <button onClick={() => { setSearch(''); setOffset(0) }}>清除搜尋</button>}
          {config.filters.length > 0 && <button onClick={() => { change({ ...config, filters: [] }); setTool(null) }}>不篩選，看全部</button>}
          {search.trim() && <TellMissing key={search} tables={tables} table={table} text={search.trim()} />}
        </div>
      )}
      <TablePanel parts={parts} />
    </div>
  )
}
