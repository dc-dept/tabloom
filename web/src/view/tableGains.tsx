import { useMemo, useState, useEffect, useRef } from 'react'
import { partsOf } from '../../../shared/access/seen.ts'
import { type Row, type Filter, ANNUALS, type Group, type Field, type ViewConfig, type Rollup, MAX_CHANGES } from '../../../shared/types.ts'
import type { CoreParts, EditParts, Month } from './tableParts.ts'
import { CHANGED } from '../api.ts'
import { canPart } from '../table/PartDialog.tsx'
import { type Gain, gainsOf, gainsClosed, type GainAction } from './gains.ts'
import { looksJoined } from '../table/parts.ts'
import { statusField } from './StatusTabs.tsx'
import { arrive } from '../row/history.ts'
import { go, tableHref } from '../ui/place.ts'
import { settledBy, rollupName, usualRollup, isMoney } from '../ui/names.ts'
import { addAmount } from '../row/amount.ts'
import { limitsOf } from '../row/LowestDialog.tsx'
import { canFill } from '../row/FillDialog.tsx'

/** 已經打開給他看過的確認。 */
const greeted = new Set<string>()

/** 「這張表還能幫你」：可以做什麼、按了以後怎麼做。 */
export function useGains(parts: CoreParts & EditParts) {
  const {
    onInvite, db, table, view, openId, tables, reload, api, cards, setAdded, saved, setSearch, page, setLasting, setModal, setNotice, version, tool,
    setTool, layout, keeper, isForm, config, arrangement, arrange, filters, queryKey, taken, fail, say, everyRow, pickLowest, change, ordered, fields,
    total, exportCsv,
  } = parts
  /** 只算了一部分資料的欄位。 */
  const partly = useMemo(() => partsOf(table, tables).filter((f) => fields.includes(f)), [table, tables, fields])
  // 請我確認、還沒回覆的資料。
  const [mine, setMine] = useState<Row[]>([])
  const [reported, setReported] = useState<string[]>([])
  const asked = table.ask?.id
  useEffect(() => {
    if (!asked) { setMine([]); setReported([]); return }
    let live = true
    const load = () => { api.myAsks().then((all) => { const of = all.find((a) => a.table === table.name); if (!live) return; setMine(of?.rows ?? []); setReported(of?.sent ?? [])
      // 被請來確認的人直接看到自己的那幾筆，不用在整份名冊裡找；每次打開 tabloom 只問一次。
      if (of?.rows.length && !keeper && openId === undefined && !greeted.has(asked)) { greeted.add(asked); setModal((now) => now ?? { type: 'myRows' }) } }, () => {}) }
    load()
    addEventListener(CHANGED, load)
    return () => { live = false; removeEventListener(CHANGED, load) }
  }, [api, table.name, asked])
  const joined = useMemo(() => (table.can.alter && table.can.update && table.primaryKey ? table.fields.filter(canPart) : []).flatMap((field): Gain[] => {
    const parts = looksJoined(page?.rows.map((r) => String(r.values[field.name] ?? '')) ?? [], field.name)
    // 起訖都有自己的欄位了，就是拆過了；原本的寫法還留著。
    if (parts?.[0] === '開始日' && table.fields.filter((f) => f.kind === 'date').length > 1) return []
    return parts ? [{ text: `把「${field.name}」拆成「${parts[0]}」和「${parts[1]}」兩欄`, why: parts[0] === '開始日' ? '起訖寫在同一格，拆開以後才能在快到期時提醒，也能排成時間軸。' : '一格寫了兩件事，拆開以後才能各自查、排序和對照別的名單。', field: field.name, action: { type: 'part', field } }] : []
  }), [table, page])
  /** 起訖寫在同一格的，要先拆開才能當日期用。 */
  const range = joined.find((g) => g.action.type === 'part' && g.why.startsWith('起訖'))
  const split = range && { field: range.field!, text: range.text, run: () => gain(range.action) }
  const already = (fs: Filter[]) => fs.every((f) => config.filters.some((x) => x.field === f.field && x.op === f.op && x.value === f.value))
  const nextMonth = (g: Gain): Gain => (g.action.type === 'look' && g.action.filters[0]!.value === ANNUALS[0] && already(g.action.filters) ? { ...g, text: '看下個月的壽星', action: { ...g.action, filters: [{ ...g.action.filters[0]!, value: ANNUALS[1]! }] } } : g)
  /** 同一個料號本來就會出現好幾次（進出庫、檢驗紀錄），不是登記重複。 */
  const recurs = (name: string) => { const all = page?.rows.map((r) => r.values[name]).filter(Boolean) ?? []; return all.length > 2 && new Set(all).size < all.length * 0.8 }
  const gains = [...joined, ...gainsOf(table, onInvite !== null, tables)].map(nextMonth).filter(({ action: a }) => (a.type !== 'look' || !already(a.filters)) && !(a.type === 'rules' && a.field && recurs(a.field.name)))
  /** 只是想知道每一類幾筆，不必離開現在的畫面。 */
  const [counts, setCounts] = useState<{ field: string; key: string; groups: Group[]; month?: Month } | null>(null)
  const groupAll = (by: string) => { setSearch(''); change({ ...config, group: by, subgroup: undefined, folded: true }); setTool('group') }
  const countBy = (by: string, month?: Month) => {
    const asked = JSON.parse(queryKey)
    return api.query(table.name, { ...asked, group: by, subgroup: undefined, folded: true, toggled: undefined, offset: 0, limit: 500, totals: month ? { [month.total]: 'sum' } : {},
      ...(month?.during && { within: [...asked.within ?? [], { field: month.by, op: 'during', value: month.during }] }) }).then((p) => {
      if (p.groups.length > 12 && !month) groupAll(by)
      else setCounts({ field: by, key: `${queryKey} ${version}`, groups: p.groups, month })
    }, fail)
  }
  const gainsKey = `${db}/${table.name}`
  /** 只按了上面的「進行中 5」：這是翻著看，不必問要不要存，也不必再列一次條件。 */
  const [pill, setPill] = useState('')
  const byPill = !!pill && pill === JSON.stringify([db, table.name, view?.id, config.filters]) && !tool
  const status = layout || isForm || (view && saved.filters.length) || config.match === 'any' ? undefined : statusField(table)
  const [ideas, setIdeas] = useState(false)
  const [gainsHidden, setGainsHidden] = useState(() => gainsClosed(gainsKey))
  /** 一次加好整年；換年時可以先藏起前一年的，畫面才不會越來越寬。 */
  const addYear = (field: Field, months: { name: string; at: string }[]) => {
    const saved: string[] = [], year = months[0]!.at.slice(0, 4)
    const old = table.fields.filter((f) => f.cell?.table === field.cell!.table && /^\d{4}-/.test(f.cell.at) && f.cell.at < `${year}-` && !config.hidden.includes(f.name)).map((f) => f.name)
    ;(async () => {
      for (const { name, at } of months) saved.push((await api.addCell(table.name, { detail: field.cell!.table, name, at, value: field.cell!.value })).name)
    })().catch(fail).finally(async () => {
      await reload()
      if (saved.length) say(`已經加上「${saved[0]}」到「${saved.at(-1)}」，直接填就好`, async () => { for (const n of saved) await api.deleteField(table.name, n) },
        old.length ? { text: `先藏起 ${year} 年以前的月份`, run: async () => {
          // 只在畫面上藏的話，離開就會恢復，以為沒有做；直接存成一個畫面。
          const name = `${year} 年`, taken = new Set(table.views.map((v) => v.name))
          if (view || taken.has(name)) return setModal({ type: 'newView', name: taken.has(name) ? undefined : name, config: { ...config, hidden: [...new Set([...config.hidden, ...old])] } })
          const v = await api.createView(table.name, 'grid', name, { ...config, ...arrangement, remind: undefined, first: undefined, hidden: [...new Set([...config.hidden, ...old])] }, false)
          arrive(db, table.name, null, `已存成「${name}」這個畫面。以前的月份都還在「全部資料」`); await reload(); go(db, table.name, v.id)
        } } : undefined)
    })
  }
  const settled = useMemo(() => settledBy(table.fields), [table])
  const paying = useRef(new Set<string>())
  const gain = (action: GainAction) => {
    setNotice(null)
    if (action.type === 'room') setModal({ type: 'field', field: null, name: action.name })
    else if (action.type === 'lots') everyRow().then((rows) => setModal({ type: 'bulk', rows, name: action.name })).catch(fail)
    else if (action.type === 'part') setModal({ type: 'part', field: action.field })
    else if (action.type === 'remind') setModal({ type: 'remind', date: action.date })
    else if (action.type === 'mark') setModal({ type: 'marks', field: table.fields.find((f) => f.name === action.field) })
    else if (action.type === 'layout') setModal({ type: 'layout', kind: action.kind, by: action.by })
    else if (action.type === 'cross' && action.sub) {
      const asked = JSON.parse(queryKey), sub = action.sub
      api.query(table.name, { ...asked, group: action.field, subgroup: sub, folded: true, toggled: undefined, offset: 0, limit: 500, totals: {} }).then((p) => setModal({ type: 'cross', by: action.field, sub, groups: p.groups, title: action.title ?? `每個「${action.field}」的「${sub}」` }), fail)
    } else if (action.type === 'cross') { setSearch(''); change({ ...config, group: action.field, subgroup: undefined, folded: undefined }); setLasting(true) }
    else if (action.type === 'group') void (action.month ? countBy(action.field, { ...action.month, during: '這個月' }) : action.sum ? (groupAll(action.field), action.total && addUp(action.total)) : countBy(action.field))
    else if (action.type === 'look') { setSearch(''); change({ ...config, match: 'all', filters: action.filters, sorts: [{ field: action.by, desc: false }] }); setLasting(true) }
    else if (action.type === 'rules') setModal({ type: 'rules', field: action.field, kind: action.kind })
    else if (action.type === 'askPeople') setModal({ type: 'askPeople' })
    else if (action.type === 'check') setModal({ type: 'check' })
    else if (action.type === 'newForm') setModal({ type: 'newForm' })
    else if (action.type === 'amount') {
      addAmount(api, table, action.amount, action.amount.name).then(async () => {
        await reload()
        addUp(action.amount.name)
        say(`已經加上「${action.amount.name}」，每一筆都算好了${action.amount.from ? `。「${action.amount.from.table}」的「${action.amount.from.field}」改了，這裡會跟著變` : ''}`, false)
      }, fail)
    } else if (action.type === 'lowest') {
      const limits = limitsOf(table, action.price).filter((f) => !filters.some((x) => x.field === f.name))
      if (limits.length) setModal({ type: 'lowest', by: action.by, price: action.price, limits })
      else pickLowest(action.by, action.price).catch(fail)
    } else if (action.type === 'gap') {
      const run = action.formula.running
      const [step] = action.formula.steps, ended = step?.untilToday && !step.unit ? step.field : undefined
      let name = action.name ?? (run ? '還剩多少' : ended ? '已經幾天' : '差異')
      while (table.fields.some((f) => f.name === name)) name += ' 2'
      api.saveFormula(table.name, name, action.formula).then(async () => { await reload(); if (run) addUp(name); if (run) say(`已經加上「${name}」，照「${run.by}」一筆一筆往下算`, false); else if (action.name) say(`已經加上「${name}」，${step!.untilToday ? '每天自己更新' : `改了「${action.formula.first}」就跟著往後排`}`, false, step!.untilToday ? undefined : { text: '只看已經過了的，最久的在前面', run: async () => { change({ ...config, match: 'all', filters: [...config.filters, { field: name, op: 'past' }], sorts: [{ field: name, desc: false }] }) } }); else if (ended) say(`已經加上「${name}」，還沒有「${ended}」的算到今天，每天自己更新`, false, { text: `只看還沒有「${ended}」的，最久的在前面`, run: async () => {
        const open: ViewConfig = { ...config, match: 'all', filters: [...config.filters, { field: ended, op: 'empty' }], sorts: [{ field: name, desc: true }] }
        change(open)
        say(`只列出還沒有「${ended}」的，最久的在前面`, false, { text: '只看超過 30 天的', run: async () => { change({ ...open, filters: [...open.filters, { field: name, op: 'gt', value: '30' }] }) } })
      } }); else say(`已經加上「${name}」，還沒有數量的先空著`, false, { text: '只看不一樣的，少最多的在前面', run: async () => { change({ ...config, match: 'all', filters: [...config.filters, { field: name, op: 'isNot', value: '0' }, { field: name, op: 'notEmpty' }], sorts: [{ field: name, desc: false }] }) } }) }, fail)
    } else if (action.type === 'people') {
      api.saveFormula(table.name, '總人數', { first: action.field, steps: [{ op: '+', number: '1' }] }).then(async () => {
        await reload()
        // 放在旁邊，兩個數字一起看。
        const names = ordered.map((f) => f.name)
        arrange({ order: names.toSpliced(names.indexOf(action.field) + 1, 0, '總人數') })
        say(`已經加上「總人數」，就是「${action.field}」加本人 1 位`, false)
      }, fail)
    } else if (action.type === 'latest') {
      const { to, from, link, date, only } = action, target = tables.find((t) => t.name === to)!, rollup = { table: from, link, only, total: { op: 'max' as const, field: date } }
      let name = rollupName(target, tables.find((t) => t.name === from)!, rollup)
      while (target.fields.some((f) => f.name === name)) name += ' 2'
      void api.saveRollup(to, name, rollup).then(async () => {
        await reload()
        say(`「${to}」多了「${name}」，空白的就是還沒有的`, false, to === table.name ? undefined : { text: `打開「${to}」`, href: tableHref(db, to) })
      }).catch(fail)
    } else if (action.type === 'sum') {
      const to = tables.find((t) => t.name === action.to)!, from = tables.find((t) => t.name === action.from)!, { through } = action
      const deep: Rollup | undefined = through && { table: from.name, link: action.link, total: { op: 'sum', field: through.name } }
      const usual = deep ? { name: rollupName(to, from, deep), rollup: deep } : usualRollup(to, from, action.link, true)
      const name = to.fields.some((f) => f.name === usual.name) ? `${usual.name} 2` : usual.name
      const first: Promise<unknown> = through ? api.saveRollup(from.name, through.name, through.rollup) : Promise.resolve()
      first.then(() => api.saveRollup(to.name, name, usual.rollup)).then(async () => {
        await reload()
        say(`「${to.name}」多了「${name}」，「${through?.rollup.table ?? action.from}」新增或修改時會自動更新`, false, to.name === table.name ? undefined : { text: `打開「${to.name}」`, href: tableHref(db, to.name) })
      }, fail)
    } else onInvite?.()
  }
  /** 提示上的按鈕晚一點才按，要用加好欄位之後的那一份。 */
  const gainNow = useRef(gain)
  gainNow.current = gain
  // 新增欄位後，等讀到新的結構才知道多了什麼。
  const before = useRef<string[] | null>(null)
  /** 算出金額就是要知道一共多少，合計先放好，不用再自己找。 */
  /** 整欄還空著的單選，一組按一下就填好；其他的用一起修改。 */
  const fillAll = async (field: Field) => { const rows = await everyRow(); setModal({ type: canFill(field, rows) ? 'fill' : 'bulk', rows, field }) }
  const addUp = (...names: string[]) => { const more = names.filter((n) => !arrangement.totals?.[n]); if (more.length) arrange({ totals: { ...arrangement.totals, ...Object.fromEntries(more.map((n) => [n, 'sum' as const])) } }) }
  useEffect(() => {
    const was = before.current
    if (!was || table.fields.length <= was.length) return
    before.current = null
    setAdded(table.fields.flatMap((f) => (was.includes(f.name) ? [] : [f.name])))
    const next = gainsOf({ ...table, fields: table.fields.filter((f) => !was.includes(f.name)) }, false).find((g) => g.field)
    const beside = table.fields.find((f) => f.cell && !was.includes(f.name))
    const byItself = table.fields.find((f) => !was.includes(f.name) && (f.lookup || f.rollup || f.formula))
    // 剛加的單選整欄都是空的，接著一定要填。
    const empty = table.can.update && table.primaryKey && total > 1 && total <= MAX_CHANGES ? table.fields.find((f) => f.kind === 'select' && !f.readonly && !f.cell && !was.includes(f.name)) : undefined
    const amount = table.fields.find((f) => f.formula && f.kind === 'number' && (isMoney(f) || f.formula.share !== undefined) && !was.includes(f.name))
    // 照比例分攤的，分母也一起加總，才好核對。
    if (amount) addUp(amount.name, ...(amount.formula!.share !== undefined ? [amount.formula!.first] : []))
    setNotice({ text: beside ? `已經加上「${beside.name}」，直接填就好` : byItself ? `${table.fields.filter((f) => !was.includes(f.name) && (f.lookup || f.rollup || f.formula)).map((f) => `「${f.name}」`).join('')}已經加好，每一筆都會自己${byItself.lookup ? '帶出來' : '算好'}，不用填${taken.current ? '。剛才下載的檔案裡還沒有這一欄' : ''}` : cards ? '欄位已經加好，打開任何一筆就能填寫' : `欄位已經加好，放在最右邊${taken.current ? '。剛才下載的檔案裡還沒有這一欄' : ''}`, undo: false, ...(taken.current ? { next: { text: '重新下載', run: async () => { exportCsv() } } } : empty ? { next: { text: `一次填好「${empty.name}」`, stay: true, fill: true, run: () => fillAll(empty) } } : { gain: next }) })
  }, [table])

  return {
    partly, mine, reported, split, gains, counts, setCounts, groupAll, countBy, gainsKey, setPill, byPill, status, ideas, setIdeas, gainsHidden,
    setGainsHidden, addYear, settled, paying, gain, gainNow, before, fillAll,
  }
}
