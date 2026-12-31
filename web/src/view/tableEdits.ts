import { isShared, type Row, type Field, type CellValue } from '../../../shared/types.ts'
import { type CoreParts, PAGE, samePath, leftOut } from './tableParts.ts'
import { useState } from 'react'
import { canListen } from '../ask/listen.ts'
import { rowTitle, display } from '../ui/format.ts'
import { CODE_NAME } from '../../../shared/import/csv.ts'
import { codeFor, codeAt, used as usedUp, numberingOf } from '../row/serial.ts'
import { untilSaved } from '../row/unsaved.ts'
import { DONE } from '../ui/names.ts'
import { dayKey } from './Calendar.tsx'

/** 改一格要做的事：排隊存、照順序、提醒重複與被別人改過。 */
export function useEdits(parts: CoreParts) {
  const {
    table, tables, api, page, setPage, setError, setModal, setPanel, setNotice, history, openRow, layout, isForm, totals, refresh, group, subgroup,
    queryKey, serial, setSerial, readSerial, setClash, queue, now, say,
  } = parts
  // 改了一格只重算合計，不重新排列，資料才不會在編輯時跳走。
  // 一筆一筆累加的，改一筆後面都會變，所以算出來的欄位也換成新的。
  const live = table.fields.some((f) => f.formula && isShared(f.formula)) ? table.fields.filter((f) => f.live).map((f) => f.name) : []
  const recount = () => {
    if (group === undefined && !Object.keys(totals ?? {}).length && !live.length) return
    api.query(table.name, { ...JSON.parse(queryKey), limit: PAGE }).then((p) => setPage((now) => now && {
      ...now, totals: p.totals, groups: now.groups.map((g) => p.groups.find((x) => samePath(x.path, g.path)) ?? { ...g, count: 0, totals: {} }),
      ...(live.length > 0 && { rows: now.rows.map((r) => { const f = r.id && p.rows.find((x) => x.id === r.id); return f ? { ...r, values: { ...r.values, ...Object.fromEntries(live.map((n) => [n, f.values[n] ?? null])) } } : r }) }),
    }), () => {})
  }
  // 畫面先更新，再依序存檔。剛新增的資料要等拿到編號，才能存後面填的欄位。
  const enqueue = (key: string, regroup: boolean, save: (id: string) => Promise<Row>) => {
    queue.waiting++; queue.turn++
    queue.last = queue.last.then(async () => {
      try {
        const row = await save(queue.ids.get(key) ?? key)
        queue.waiting--
        if (queue.waiting) queue.saved.set(key, row); else queue.saved.clear()
        // 後面還有沒存完的修改時，畫面上的比伺服器回傳的新。
        setPage((p) => p && { ...p, rows: p.rows.map((r) => ((r.key ?? r.id) !== key ? r : queue.waiting ? { ...r, id: row.id } : { ...row, key: r.key, group: r.group })) })
        if (!queue.waiting) (regroup ? refresh : recount)()
      } catch (e) {
        queue.waiting--
        if (!queue.waiting) queue.saved.clear()
        setError(`沒有儲存：${(e as Error).message}`)
        if (!queue.waiting) refresh()
      }
    })
  }
  // ---- 用說的改：這一頁列出來的都能說，開著的那一筆就是「這一筆」 ----
  const [saying, setSaying] = useState(false)
  const canSay = canListen() && !layout && !isForm && table.can.update && !!table.primaryKey && !!page && page.rows.some((r) => r.id)
  /** 貼上、清除與復原後和打字一樣，留在原位只換內容；多了、少了或換了分組時才重新排列。names 是改了哪些欄位。 */
  const settle = (rows: Row[], names: string[], moved = false) => {
    const changed = new Map(rows.map((r) => [r.id, r])), here = now.current.page?.rows ?? []
    if (moved || names.some((n) => n === group || n === subgroup) || !rows.every((r) => here.some((x) => x.id === r.id))) return refresh()
    // 接著打的還沒存好時，只換這次改的欄位，不蓋掉剛打的。
    const pick = <T,>(old: Record<string, T>, next: Record<string, T>) => (queue.waiting ? { ...old, ...Object.fromEntries(names.filter((n) => n in next).map((n) => [n, next[n]!])) } : next)
    setPage((p) => p && { ...p, rows: p.rows.map((r) => { const x = r.id && changed.get(r.id); return x ? { ...r, values: pick(r.values, x.values), labels: pick(r.labels, x.labels) } : r }) })
    queue.turn++
    recount()
  }
  /** 改了代表這一筆的名稱時，說出別張表有幾筆跟著變，免得還要自己去看。 */
  const renamed = (field: string, row: Row, done: string) => {
    if (field !== table.labelField || !tables.some((t) => t.fields.some((f) => f.linkTable === table.name && !f.lookup))) return
    api.backlinks(table.name, row.id!).then((all) => {
      const used = all.filter((b) => b.total > 0).map((b) => `${b.total.toLocaleString()} 筆「${b.table}」`)
      if (used.length) say(`${done}${used.join('、')}也跟著顯示新的名稱「${rowTitle(table, row)}」`)
    }, () => {})
  }
  /** 分機、座位這類每個人都不同的代號，改完剛好和別筆一樣時說一聲；本來就會重複的不說。 */
  const findTwin = async (row: Row, names: string[]) => {
    for (const f of table.fields) {
      const value = row.values[f.name]
      if (!names.includes(f.name) || f.primaryKey || !['text', 'number'].includes(f.kind) || !CODE_NAME.test(f.name) || value === null || value === undefined || value === '') continue
      const { total, groups } = await api.chart(table.name, { match: 'all', filters: [{ field: f.name, op: 'notEmpty' }] }, '', f.name, {})
      if (total < 5 || total - groups !== 1) continue
      const { rows } = await api.query(table.name, { match: 'all', filters: [{ field: f.name, op: 'is', value: String(value) }], sorts: [], search: '', offset: 0, limit: 2 })
      const other = rows.find((r) => r.id !== row.id)
      if (other && rows.length === 2) return { other, text: `「${rowTitle(table, other)}」的「${f.name}」也是「${display(f, other)}」` }
    }
    return null
  }
  const warnTwin = async (row: Row, names: string[]) => {
    const twin = await findTwin(row, names)
    if (twin) setNotice({ text: `存好了，不過${twin.text}`, undo: true, next: { text: '看那一筆', run: async () => setPanel({ row: twin.other }) } })
  }
  const saveCell = (row: Row | undefined, field: Field, value: CellValue, label?: string | null) => {
    setError('')
    setClash(null)
    // 照試算表的習慣在格子裡打算式：帶去能算的地方，不要只說看不懂。
    if (typeof value === 'string' && table.can.alter && (['number', 'date', 'datetime'].includes(field.kind) ? /^\s*[=＝]/ : /^\s*[=＝]\s*[A-Za-z]{1,9}[\d(]/).test(value))
      return say('算式不用打在格子裡。新增一個自動計算的欄位，每一筆都會自己算好', false, { text: '新增自動計算', run: async () => setModal({ type: 'field', field: null, computing: true }) })
    if (!row) {
      const values: Record<string, CellValue> = { [field.name]: value }
      const next = codeFor(serial, values), numbered = serial && next && serial.field !== field.name ? { field: serial.field, code: next, given: codeAt(next) } : null
      if (serial && numbered) {
        values[serial.field] = numbered.given
        setSerial({ ...serial, ...usedUp(serial, values) })
      }
      const key = `new-${Math.random()}`
      setPage((p) => p && { ...p, rows: [...p.rows, { id: null, key, values, labels: { [field.name]: label ?? null } }], total: p.total + 1, items: p.items + 1 })
      return enqueue(key, false, async () => {
        const created = await untilSaved(() => api.insert(table.name, values, numbered ? numberingOf(numbered.field, numbered.code) : undefined), async () => {
          // 送出後才斷線的話可能已經存好了，再送一次會變成兩筆。
          const { rows: [last] } = await api.query(table.name, { match: 'all', filters: [], sorts: [{ field: table.primaryKey!, desc: true }], search: '', offset: 0, limit: 1 })
          return last && Object.entries(values).every(([n, v]) => n === numbered?.field || String(last.values[n] ?? '') === String(v ?? '')) ? last : null
        })
        queue.ids.set(key, created.id!)
        queue.keys.set(created.id!, key)
        history.record({ remove: [created.id!] })
        const code = numbered && String(created.values[numbered.field] ?? '')
        if (numbered && code !== numbered.given) {
          say(`${numbered.given} 剛被同事用掉了，這一筆是 ${code}`)
          readSerial().then(setSerial, () => {})
        }
        return created
      })
    }
    const values = { [field.name]: value }
    const key = row.key ?? row.id!
    setPage((p) => p && { ...p, rows: p.rows.map((r) => ((r.key ?? r.id) !== key ? r
      : { ...r, values: { ...r.values, ...values }, labels: { ...r.labels, [field.name]: label ?? null } })) })
    enqueue(key, field.name === group || field.name === subgroup, async (id) => {
      const was = (queue.saved.get(key) ?? row).values[field.name] ?? null
      const { rows, skipped } = await untilSaved(() => history.apply({ update: [{ id, values, expect: { [field.name]: was } }] }))
      if (skipped) {
        const [now, past] = await Promise.all([
          api.query(table.name, { match: 'all', filters: [{ field: table.primaryKey!, op: 'is', value: id }], sorts: [], search: '', offset: 0, limit: 1 }), api.rowHistory(table.name, id).catch(() => [])])
        const latest = now.rows[0]
        if (!latest) throw new Error('這筆資料剛被刪除。')
        // 斷線重送，或兩個人剛好改成一樣的內容。
        if (String(latest.values[field.name] ?? '') !== String(value ?? '')) setClash({ row: latest, field, mine: value, label, by: past.find((h) => h.changes.some((c) => c.field === field.name))?.by ?? '' })
        return latest
      }
      // 主鍵本身被修改時，舊的 id 已經不能用了。
      if (rows[0]!.id !== id) queue.ids.set(key, rows[0]!.id!)
      if (field.kind === 'select' && DONE.test(String(value ?? '')) && queue.waiting < 2) endedOn(rows[0]!, String(value))
      if (field.kind === 'text' && value !== was && /^https?:\/\/\S+$/i.test(String(value ?? '').trim()) && queue.waiting < 2) say('網址放好了', true, { text: '只顯示名稱', run: async () => openRow(rows[0]!) })
      if (row.values[field.name] && value) renamed(field.name, rows[0]!, '')
      // 只是提醒，查不到也不影響存檔。
      warnTwin(rows[0]!, [field.name]).catch(() => {})
      return rows[0]!
    })
  }
  /** 改成已結案時，結案日期多半就是今天，問一句，不用再找那一格。 */
  const endedOn = (row: Row, state: string) => {
    const day = table.fields.find((f) => f.kind === 'date' && !f.readonly && /^(實際)?(結案|完成|完工|結束|歸還|處理|修好|付款|關閉)(完成)?(日期?|時間)$/.test(f.name))
    if (!day || row.values[day.name] || !row.id) return
    say(`已改成「${state}」`, true, { text: `「${day.name}」填今天`, run: async () => {
      const { skipped } = await history.apply({ update: [{ id: row.id!, values: { [day.name]: dayKey(new Date()) }, expect: { [day.name]: null } }] })
      say(`「${day.name}」填了今天${leftOut(skipped)}`); refresh()
    } })
  }

  return { enqueue, saying, setSaying, canSay, settle, renamed, findTwin, warnTwin, saveCell }
}
