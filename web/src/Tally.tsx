import { useMemo, useState } from 'react'
import type { CompareResult, Condition, Field, Row, Table } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { useAction } from './dialogs.tsx'
import { display } from './format.ts'
import { arrive } from './history.ts'
import { copyToClipboard } from './ui.tsx'

const SHOWN = 100
/** 選單裡沒有要的寫法時，改成自己打。 */
const OTHER = '\u0000'
const RESULT = /回條|回函|盤點|清點|點名|核對|對帳|出席|報到|簽到|繳交|回收/
const PAST = /去年|前年|上次|上一次|上個月/
const PEOPLE = /姓名|名字|員工|工號|學號|同仁|人員|email|信箱|郵件/i
/** 可以拿來縮小範圍的欄位最多有幾種內容。 */
const KINDS_MOST = 20

const usable = (f: Field, key: string) => !f.readonly && !f.primaryKey && f.name !== key && (f.kind === 'select' || f.kind === 'text' || f.kind === 'checkbox')
const pair = (text: string, row: Row) => `${row.id} ${text}`
/** 名單上寫的多半就是這一筆：多寫了幾個字，或只差一個字。編號差一個字就是別的東西。 */
export function resembles(text: string, name: string) {
  if (/\d/.test(name) || [...name].length < 2) return false
  const [a, b] = [text, name].map((s) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '')) as [string, string]
  if (a.includes(b)) return true
  const [x, y] = [[...a], [...b]]
  return x.length >= 3 && x.length === y.length && x.filter((c, i) => c !== y[i]).length === 1
}
/** 內容只有「未領、已領」這種的欄位，就是在記誰做了沒；剛好一欄才猜。 */
const asked = (fields: Field[]) => { const all = fields.filter((f) => f.kind === 'select' && f.options!.length > 0 && f.options!.every((o) => /^(尚?未|沒|已|有)/.test(o)) && f.options!.some((o) => /^(尚?未|沒)/.test(o)) && !PAST.test(f.name)); return all.length === 1 ? all[0]!.name : undefined }
/** 沒辦法新增欄位時，至少要有一欄可以寫。 */
export const canTally = (table: Table, key: string) => table.can.update && (table.can.alter || table.fields.some((f) => usable(f, key) && f.name !== table.labelField))

/** 盤點、點名、收回條：表裡的每一筆，寫下有沒有在貼上的名單裡。 */
export function useTally({ db, table, rows, found, texts, keyName, onDone, reload }: {
  db: string; table: Table; rows: Row[]; found: CompareResult; /** 名單上寫的內容，和 found.rows 一一對應。 */ texts: string[]; keyName: string
  onDone: (condition?: Condition) => Promise<void>; reload: () => Promise<void>
}) {
  const api = useApi()
  const keyField = table.fields.find((f) => f.name === keyName)!
  const people = PEOPLE.test(keyName) || keyField.kind === 'person'
  // 去年那一欄用什麼字，今年就跟著用。
  const before = table.fields.filter((f) => f.kind === 'select' && RESULT.test(f.name)).flatMap((f) => { const [no, yes] = ['未', '已'].map((w) => f.options!.find((o) => o.startsWith(w))); return no && yes ? [{ name: f.name.replace(/^(去年|前年|上次|上一次|上個月)的?/, '這次'), yes, no }] : [] })[0]
  const usual = before ?? (people ? { name: '點名結果', yes: '有到', no: '沒到' } : { name: '盤點結果', yes: '已盤到', no: '未盤到' })
  const choices = table.fields.filter((f) => usable(f, keyName) && f.name !== table.labelField)
  // 空的是新增一欄。
  const [into, setInto] = useState(() => choices.find((f) => RESULT.test(f.name) && !/日|時間|人$|備註|去年|前年|上次|上一次|上個月/.test(f.name))?.name ?? asked(choices) ?? '')
  /** 不能新增欄位、又看不出該寫在哪一欄時，要自己選；猜錯會蓋掉工號這種內容。 */
  const unplaced = !into && !table.can.alter
  const target = choices.find((f) => f.name === into)
  const free = () => { let name = usual.name; for (let n = 2; table.fields.some((f) => f.name === name); n++) name = `${usual.name} ${n}`; return name }
  const [name, setName] = useState(free)
  const words = (f: Field | undefined) => {
    if (!f || f.kind !== 'select' || !f.options?.length) return usual
    const no = f.options.find((o) => /^(未|沒|無|缺|不)/.test(o)), yes = f.options.find((o) => o !== no && /^(已|有|到|在|是)/.test(o))
    // 只有「未領」的，另一邊多半就是「已領」。
    const pairOf = no && (/^未./.test(no) ? `已${no.slice(1)}` : /^沒有?./.test(no) ? no.replace(/^沒有?/, '有') : null)
    return { yes: yes ?? (table.can.alter ? pairOf || usual.yes : f.options.find((o) => o !== no) ?? f.options[0]!), no: no ?? (table.can.alter ? usual.no : '') }
  }
  const [yes, setYes] = useState(() => words(target).yes)
  /** 盤點、點名每次都從頭來過；「安全鞋」這種累積的，不在名單上的先不動。 */
  const others = (f: Field | undefined) => (f && !RESULT.test(f.name) ? '' : words(f).no)
  const [no, setNo] = useState(() => others(target))
  const [only, setOnly] = useState('')
  const [near, setNear] = useState<Set<string>>(new Set())

  const scopes = useMemo(() => table.fields.filter((f) => (f.kind === 'select' || f.kind === 'text' || f.kind === 'link') && f.name !== keyName && f.name !== table.labelField).flatMap((f) => {
    const values = [...new Set(rows.map((r) => display(f, r)).filter(Boolean))]
    return values.length > 1 && values.length <= KINDS_MOST ? [{ f, values }] : []
  }), [table, rows, keyName])
  const [scopeField, scopeValue] = only ? JSON.parse(only) as [string, string] : ['', '']
  const inScope = (r: Row) => !only || display(table.fields.find((f) => f.name === scopeField)!, r) === scopeValue

  const labels = table.fields.filter((f) => f.name !== keyName && f.name !== table.labelField && f.name !== into && !f.primaryKey && f.kind !== 'longtext').slice(0, 3)
  const about = (r: Row) => [table.fields.find((f) => f.name === table.labelField && f.name !== keyName), ...labels].flatMap((f) => (f && f.kind !== 'checkbox' && display(f, r)) || []).slice(0, 2).join('、')
  const lines = found.rows.map((r, i) => ({ text: texts[i]!, exact: r.exact && r.matches.length > 0, matches: r.matches, repeated: r.repeats !== null }))
  const times = (text: string) => lines.filter((l) => l.text === text).length
  // 同名的人有兩位、名單只寫了一次時，不能兩位都算有。
  const sure = (l: (typeof lines)[number]) => l.exact && (l.matches.length === 1 || times(l.text) >= l.matches.length)
  const byList = new Set(lines.flatMap((l) => (sure(l) ? l.matches.map((m) => m.id) : [])))
  const alike = [...new Map(lines.filter((l) => l.text && !sure(l)).map((l) => {
    const close = l.matches.length ? l.matches : rows.filter((r) => !byList.has(r.id) && resembles(l.text, display(keyField, r))).slice(0, 5)
    return [l.text, { text: l.text, same: l.exact, matches: close }] as const
  })).values()].filter((l) => l.matches.length)
  const chosen = (text: string) => alike.find((l) => l.text === text)?.matches.some((m) => near.has(pair(text, m))) ?? false
  const listed = new Set([...byList, ...alike.flatMap((l) => l.matches.filter((m) => near.has(pair(l.text, m))).map((m) => m.id))])
  const there = rows.filter((r) => listed.has(r.id)), missing = rows.filter((r) => !listed.has(r.id) && inScope(r))
  const strays = [...new Map(lines.filter((l) => l.text && !l.exact && !chosen(l.text)).map((l) => [l.text.toLowerCase(), l.text])).values()]
  // 可能是誰的已經列在上面問了。
  const unknown = strays.filter((s) => !alike.some((l) => l.text === s))
  const repeats = lines.filter((l) => l.repeated).length

  const box = target?.kind === 'checkbox'
  const written = (r: Row) => { const v = target && r.values[target.name]; return v !== null && v !== undefined && v !== '' && v !== false }
  // 原本就是這樣寫的、或還沒做到的，換掉也不會少掉什麼。
  const lost = (now: string | boolean) => (r: Row) => written(r) && r.values[target!.name] !== now && r.values[target!.name] !== (no.trim() || words(target).no)
  const over = !target ? 0 : there.filter(lost(box || yes.trim())).length + (box || no.trim() ? missing.filter(lost(box ? false : no.trim())).length : 0)
  const { error, busy, run } = useAction(async () => {
    const [hit, miss] = box ? [true, false] : [yes.trim(), no.trim() || null]
    let column = target?.name
    if (!column) {
      column = (await api.addField(table.name, { name: name.trim(), kind: 'select', options: [...new Set([hit, miss].filter((o) => typeof o === 'string'))] })).name
    } else if (target!.kind === 'select') {
      const more = [hit, miss].filter((o): o is string => typeof o === 'string' && !target!.options!.includes(o))
      if (more.length) await api.changeField(table.name, column, { options: [...target!.options!.map((o) => ({ name: o, was: o })), ...more.map((o) => ({ name: o }))] })
    }
    const write = (r: Row, value: string | boolean) => ({ id: r.id!, values: { [column]: value }, ...(target && { expect: { [column]: r.values[column] ?? null } }) })
    let done
    try {
      done = await api.change(table.name, { update: [...there.map((r) => write(r, hit)), ...(miss === null ? [] : missing.map((r) => write(r, miss)))] })
    } finally {
      await reload()
      // 欄位加好了、內容沒寫成時，再按一次不能又多一欄。
      if (!target) setInto(column)
    }
    const shown = (v: string | boolean) => (typeof v === 'string' ? `「${v}」` : v ? '勾選' : '沒有勾選')
    const first = miss !== null && missing.length > 0
    // 不在名單上的沒有動時，也說還剩幾筆，不必自己相減。
    const still = words(target).no, left = miss === null && !box && still ? missing.filter((r) => r.values[column] === still).length : 0
    arrive(db, table.name, done.undo, [`已標記 ${there.length.toLocaleString()} 筆${shown(hit)}${miss === null ? '' : `、${missing.length.toLocaleString()} 筆${shown(miss)}${first ? '，先列出這幾筆' : ''}`}。`,
      left > 0 && `不在名單上的沒有動，${only ? '這個範圍' : ''}還有 ${left.toLocaleString()} 筆是「${still}」。`,
      done.skipped && `${done.skipped.toLocaleString()} 筆剛被別人改過，沒有動。`,
      strays.length > 0 && `${strays.slice(0, 3).join('、')}${strays.length > 3 ? `等 ${strays.length.toLocaleString()} 個` : ''}不在這張表。`].filter(Boolean).join(''), target ? undefined : [column])
    await onDone(first ? { match: 'all', filters: [box ? { field: column, op: 'isFalse' } : { field: column, op: 'is', value: String(miss) }, ...(only && target ? [{ field: scopeField, op: 'is' as const, value: scopeValue }] : [])] } : undefined)
  }, () => {})

  const [copied, setCopied] = useState(false)
  const [typing, setTyping] = useState<string[]>([])
  const word = (label: string, value: string, set: (v: string) => void, blank?: string) => (target?.kind === 'select' && !typing.includes(label) ? (
    <select aria-label={label} value={value} onChange={(e) => { if (e.target.value !== OTHER) set(e.target.value); else { set(''); setTyping([...typing, label]) } }}>
      {blank && <option value="">{blank}</option>}
      {[...new Set([...target.options!, ...(table.can.alter ? [usual.yes, usual.no] : []), ...(value ? [value] : [])])].map((o) => <option key={o}>{o}</option>)}
      {table.can.alter && <option value={OTHER}>自己打…</option>}
    </select>
  ) : <input aria-label={label} value={value} autoFocus={typing.includes(label)} placeholder={blank} onChange={(e) => set(e.target.value)} />)

  const body = (
    <section className="tally" aria-label="對照名單">
      <div className="tally-into">
        <label>寫在
          <select aria-label="寫在哪一欄" value={into} onChange={(e) => { const f = choices.find((x) => x.name === e.target.value); setInto(e.target.value); setTyping([]); setYes(words(f).yes); setNo(others(f)) }}>
            {table.can.alter ? <option value="">新增一欄</option> : unplaced && <option value="">選一欄…</option>}
            {choices.map((f) => <option key={f.name}>{f.name}</option>)}
          </select>
        </label>
        {!target && table.can.alter && <label>新欄位的名稱<input value={name} onChange={(e) => setName(e.target.value)} /></label>}
        {scopes.length > 0 && (
          <label>這次核對
            <select aria-label="這次核對的範圍" value={only} onChange={(e) => setOnly(e.target.value)}>
              <option value="">整張表</option>
              {scopes.map(({ f, values }) => <optgroup key={f.name} label={f.name}>{values.map((v) => <option key={v} value={JSON.stringify([f.name, v])}>只有「{v}」</option>)}</optgroup>)}
            </select>
          </label>
        )}
      </div>
      {alike.length > 0 && (
        <fieldset className="notice warn"><legend>這幾個不確定是哪一筆，是的話請勾選{alike.some((l) => l.same) && '（同名的只勾名單上的那一位）'}</legend>
          {alike.flatMap((l) => l.matches.map((m) => (
            <label key={pair(l.text, m)} className="toggle"><input type="checkbox" checked={near.has(pair(l.text, m))} onChange={(e) => { const next = new Set(near); if (e.target.checked) next.add(pair(l.text, m)); else next.delete(pair(l.text, m)); setNear(next) }} />
              名單上的「{l.text}」{l.same ? '是' : '就是'}「{display(keyField, m)}」{about(m) && `（${about(m)}）`}{!l.same && <span className="hint">{l.text.length > display(keyField, m).length ? '多寫了幾個字' : '很像'}</span>}</label>
          )))}
        </fieldset>
      )}
      <ul className="tally-sides">
        <li><span>在名單上</span><strong>{there.length.toLocaleString()} 筆</strong><span className="hint">填</span>{box ? <span>勾選</span> : word('在名單上的填什麼', yes, setYes)}</li>
        <li><span>不在名單上</span><strong>{missing.length.toLocaleString()} 筆</strong><span className="hint">填</span>{box ? <span>不勾選</span> : word('不在名單上的填什麼', no, setNo, '不寫，保持原樣')}</li>
      </ul>
      {unplaced && <p className="notice warn" role="status">這張表看不出哪一欄在記有沒有{people ? '到' : '盤到'}，請自己選。原本的內容會換掉，所以不要選工號、類別這種欄位；沒有合適的，請管理者先新增一欄「{usual.name}」。</p>}
      {over > 0 && <p className="notice warn" role="status">「{into}」已經有 {over.toLocaleString()} 筆填過，會換成這次的結果。{table.can.alter && '想留著上次的，請在「寫在」選「新增一欄」。'}</p>}
      {unknown.length > 0 && (
        <div className="notice warn" role="status">
          <span>名單上有 <strong>{unknown.length.toLocaleString()} 個不在這張表</strong>：{unknown.slice(0, 30).join('、')}{unknown.length > 30 && ' 等'}。只提醒，不會新增。</span>{' '}
          <button className="link" onClick={() => { if (copyToClipboard(unknown.join('\n'))) setCopied(true) }}>{copied ? '已複製' : '複製這幾個'}</button>
        </div>
      )}
      {repeats > 0 && <p className="hint">名單上重複的 {repeats.toLocaleString()} 個只算一次。</p>}
      {missing.length > 0 && (
        <>
          <h3>不在名單上的 {missing.length.toLocaleString()} 筆</h3>
          <div className="paste-table">
            <table>
              <thead><tr>{[keyField, ...table.fields.filter((f) => f.name === table.labelField && f !== keyField), ...labels].map((f) => <th key={f.name}>{f.name}</th>)}</tr></thead>
              <tbody>{missing.slice(0, SHOWN).map((r) => <tr key={r.id}>{[keyField, ...table.fields.filter((f) => f.name === table.labelField && f !== keyField), ...labels].map((f) => <td key={f.name}>{f.kind === 'checkbox' ? (r.values[f.name] ? '✓' : '') : display(f, r)}</td>)}</tr>)}</tbody>
            </table>
          </div>
          {missing.length > SHOWN && <p className="hint">還有 {(missing.length - SHOWN).toLocaleString()} 筆沒有列在這裡，一樣會標記。</p>}
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  )
  const unsure = alike.filter((l) => !chosen(l.text)).length
  const total = there.length + (box || no.trim() ? missing.length : 0)
  const lacking = unplaced ? '請先選「寫在」哪一欄。' : !target && !name.trim() ? '請填新欄位的名稱。' : !box && !yes.trim() ? '請填在名單上的要寫什麼。' : ''
  return { body, message: lacking || (unsure ? <strong>還有 {unsure} 個不確定是哪一筆，沒勾選就當作不在名單上。</strong> : '') || '還沒有寫入。標記後可以整批復原。', button: <button className="primary" disabled={busy || !total || !!lacking} onClick={run}>{busy ? '寫入中…' : `標記 ${total.toLocaleString()} 筆`}</button> }
}
