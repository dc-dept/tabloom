import { AddOption } from '../row/ValueInput.tsx'
import { RecordPanel, stockLeft } from '../row/RecordPanel.tsx'
import { codeFor, codeAt, numberingOf } from '../row/serial.ts'
import { linkTo, todoHref, go } from '../ui/place.ts'
import { display, rowTitle, savedText } from '../ui/format.ts'
import { type TableParts, PAGE } from './tableParts.ts'
import { backFrom, draftsNow, type Draft, resume } from '../row/drafts.ts'
import { useState, useRef } from 'react'

/** 右邊打開的單筆資料。 */
export function TablePanel({ parts }: { parts: TableParts }) {
  const {
    db, manager, table, view, openId, openField, tables, api, cards, search, setOffset, setModal, panel, setPanel, reopen, setNotice, next, history,
    setFresh, layout, refresh, match, filters, sorts, group, serial, fail, say, renamed, findTwin, warnTwin, askRemove, addOption, ordered, items, mine,
  } = parts
  /** 剛才在單筆資料改成什麼。一筆一筆點檢時下一筆多半一樣，提最常見的那一種，不是剛好壞掉的那一筆。 */
  const [likes, setLikes] = useState<{ values: string; at: number }[]>([])
  const recent = likes.filter((l) => Date.now() - l.at < 10 * 60_000).map((l) => l.values)
  const times = (v: string) => recent.filter((x) => x === v).length
  const like = recent.length ? recent.reduceRight((best, v) => (times(v) > times(best) ? v : best)) : null
  const following = panel?.row && panel.settle === undefined ? panel.walk?.[panel.walk.indexOf(panel.row.id!) + 1] : undefined
  const openNext = async () => {
    const { walk, paged } = panel!
    // 剛被別人刪掉的就跳過。
    for (const id of walk!.slice(walk!.indexOf(following!))) {
      const { rows: [row] } = await api.query(table.name, { match: 'all', filters: [{ field: table.primaryKey!, op: 'is', value: id }], sorts: [], search: '', offset: 0, limit: 1 })
      if (row) return setPanel({ row, walk, paged })
    }
    throw new Error('後面的資料剛被刪除，這是最後一筆了。')
  }
  /** 填到一半先來補這一筆的內容，存好關掉時就回到原本那一筆。 */
  const returning = useRef<Draft | null>(null)
  const closePanel = () => {
    const back = returning.current
    returning.current = null
    setPanel(null)
    if (back) { resume(back); return go(db, back.table) }
    if (openId !== undefined) go(db, table.name, view?.id)
  }

  return (
    <>
      {panel && (
        <AddOption value={table.can.alter ? addOption : null}>
        <RecordPanel aim={panel.row && panel.row.id === openId ? openField : undefined} onAddField={table.can.alter && panel.row ? () => { reopen.current = panel.row; setPanel(null); setModal({ type: 'field', field: null }) } : undefined} onEditField={table.can.alter && panel.row ? (field) => { reopen.current = panel.row; setPanel(null); setModal({ type: 'field', field }) } : undefined} order={ordered} key={panel.row ? `${panel.row.id} ${panel.showHistory}` : `new ${JSON.stringify(panel.preset)}`} manager={manager} table={table} row={panel.row} preset={panel.preset} more serial={!panel.row && serial ? { field: serial.field, at: (values) => { const code = codeFor(serial, values); return code && codeAt(code) } } : undefined} presetLabels={panel.labels} showHistory={panel.showHistory} done={panel.row?.id && next ? { text: next, run: () => setModal({ type: 'next', rows: [panel.row!] }) } : null} reply={panel.settle} link={(row) => linkTo(db, table.name, row.id!)} onClose={closePanel} onNext={following ? openNext : undefined} behind={following ? `${panel.paged ? '這一頁' : ''}還有 ${(panel.walk!.length - 1 - panel.walk!.indexOf(panel.row!.id!)).toLocaleString()} 筆` : undefined} like={like ? JSON.parse(like) : undefined} onDelete={() => askRemove([panel.row!])}
          onRecent={() => setModal({ type: 'recent' })} onRelated={(text) => {
            say(text, false); refresh()
            // 統計的欄位也跟著變，不必重新打開。
            if (panel.row?.id) api.query(table.name, { match: 'all', filters: [{ field: table.primaryKey!, op: 'is', value: panel.row.id }], sorts: [], search: '', offset: 0, limit: 1 }).then(({ rows: [row] }) => setPanel((p) => (p && row && p.row?.id === row.id ? { ...p, row } : p)), fail)
          }} onRevert={(values, done) => { history.apply({ update: [{ id: panel.row!.id!, values }], revive: true }).then(({ rows: [row] }) => { setPanel((p) => p && row ? { ...p, row } : p); say(done); refresh() }, fail) }}
          onSave={async (values, told) => {
            let twin: Awaited<ReturnType<typeof findTwin>> = null
            // 上一個動作的提示會蓋住這裡的錯誤訊息。
            setNotice(null)
            let kept = panel.row!
            if (panel.row) {
              const { id } = panel.row, was = panel.row.values
              const { rows, skipped } = await history.apply({ update: [{ id: id!, values, expect: Object.fromEntries(Object.keys(values).map((n) => [n, was[n] ?? null])) }] })
              if (skipped) {
                const { rows: [latest] } = await api.query(table.name, { match: 'all', filters: [{ field: table.primaryKey!, op: 'is', value: id! }], sorts: [], search: '', offset: 0, limit: 1 })
                if (!latest) throw new Error('這筆資料剛被刪除，沒有存進去。')
                setPanel((p) => p && { ...p, row: latest })
                const changed = table.fields.filter((f) => f.name in values && (latest.values[f.name] ?? null) !== (was[f.name] ?? null))
                throw new Error(`還沒存。你填寫的時候，同事改了${changed.map((f) => `「${f.name}」，現在是「${display(f, latest) || '空白'}」`).join('；')}。要用你填的，再按一次「儲存」。`)
              }
              kept = rows[0] ?? kept
              // 文字與數字每一筆多半不同，只記得選的、勾的和日期。
              const again = Object.entries(values).filter(([n, v]) => v !== null && v !== '' && table.fields.some((f) => f.name === n && ['select', 'multi', 'person', 'checkbox', 'date'].includes(f.kind)))
              if (again.length) setLikes((now) => [...now, { values: JSON.stringify(Object.fromEntries(again.sort(([a], [b]) => (a < b ? -1 : 1)))), at: Date.now() }])
              // 本人自己改好，就等於確認過了。
              if (mine.some((r) => r.id === panel.row!.id)) await api.answerAsk(table.name, { row: panel.row.id!, ok: true, note: '' })
              if (table.labelField && table.labelField in values) renamed(table.labelField, rows[0]!, '已儲存，')
              if (!panel.settle) warnTwin(rows[0]!, Object.keys(values)).catch(() => {})
              else twin = await findTwin(rows[0]!, Object.keys(values)).catch(() => null)
            }
            else {
              // 填寫的這段時間同事可能也新增了一筆，存的時候由伺服器再看一次編到幾號。
              const next = codeFor(serial, values), given = serial && next && values[serial.field] === codeAt(next) ? codeAt(next) : null
              const created = await api.insert(table.name, values, given ? numberingOf(serial!.field, next!) : undefined)
              if (!created.id) return say('')
              const code = given && String(created.values[serial!.field] ?? '')
              const moved = code !== given ? `。${given} 剛被同事用掉了，這一筆是 ${code}` : ''
              history.record({ remove: [created.id!] })
              setFresh(created.id)
              // 沒有排序時新的在最後面，帶過去看。
              if (!layout && !cards && !sorts.length && !group && !search.trim() && !filters.length) setOffset(Math.floor(items / PAGE) * PAGE)
              refresh()
              const hidden = !layout && (filters.length > 0 || search.trim()) && !(await api.query(table.name, { match, filters, within: [{ field: table.primaryKey!, op: 'is', value: created.id! }], sorts: [], search, offset: 0, limit: 1 }).then((p) => p.total > 0, () => true))
              const left = await stockLeft(api, table, tables, created).catch(() => '')
              return say(`已新增「${rowTitle(table, created)}」${left}${moved}${hidden ? '。和目前的篩選或搜尋不符，所以沒有列出來' : ''}`)
            }
            refresh()
            // 從大家的回覆打開的：改好就結案，回到名單繼續下一位。
            if (panel.settle) {
              await api.settleAsk(table.name, panel.row.id!)
              say('已儲存，這則回覆也處理好了')
              return setModal({ type: 'askPeople', note: twin ? { text: `改好了，不過${twin.text}，請再看一下對不對。`, row: twin.other } : undefined })
            }
            const back = backFrom(table.name, panel.row!.id!), left = back && draftsNow().filter((d) => d.db === db && d.table !== table.name).at(-1)
            if (left) { returning.current = left; return }
            say(savedText(rowTitle(table, kept), table.fields.filter((f) => f.name in values), kept) + (told ? `，也告訴 ${told} 已經處理好了` : ''), true, told ? { text: '回「要處理的」', href: todoHref(db) } : undefined)
          }} />
        </AddOption>
      )}
    </>
  )
}
