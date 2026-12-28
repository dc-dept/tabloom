import { useMemo, useState } from 'react'
import type { CompareResult, Condition, Field, Row, Table } from '../../shared/types.ts'
import { useApi } from './api.ts'
import { useAction } from './dialogs.tsx'
import { display, rowTitle } from './format.ts'
import { arrive } from './history.ts'
import { copyToClipboard } from './ui.tsx'

const SHOWN = 100
const RESULT = /盤點|清點|點名|核對|對帳|出席|報到|簽到|繳交|回收/
const PEOPLE = /姓名|名字|員工|工號|學號|同仁|人員|email|信箱|郵件/i
/** 可以拿來縮小範圍的欄位最多有幾種內容。 */
const KINDS_MOST = 20

const usable = (f: Field, key: string) => !f.readonly && !f.primaryKey && f.name !== key && (f.kind === 'select' || f.kind === 'text' || f.kind === 'checkbox')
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
  const usual = people ? { name: '點名結果', yes: '有到', no: '沒到' } : { name: '盤點結果', yes: '已盤到', no: '未盤到' }
  const choices = table.fields.filter((f) => usable(f, keyName) && f.name !== table.labelField)
  // 空的是新增一欄。
  const [into, setInto] = useState(() => choices.find((f) => RESULT.test(f.name) && !/日|時間|人$|備註/.test(f.name))?.name ?? (table.can.alter ? '' : choices[0]!.name))
  const target = choices.find((f) => f.name === into)
  const free = () => { let name = usual.name; for (let n = 2; table.fields.some((f) => f.name === name); n++) name = `${usual.name} ${n}`; return name }
  const [name, setName] = useState(free)
  const words = (f: Field | undefined) => {
    if (!f || f.kind !== 'select' || !f.options?.length) return usual
    const no = f.options.find((o) => /^(未|沒|無|缺|不)/.test(o)), yes = f.options.find((o) => o !== no && /^(已|有|到|在|是)/.test(o))
    return { yes: yes ?? (table.can.alter ? usual.yes : f.options[0]!), no: no ?? (table.can.alter ? usual.no : '') }
  }
  const [yes, setYes] = useState(() => words(target).yes)
  const [no, setNo] = useState(() => words(target).no)
  const [only, setOnly] = useState('')
  const [near, setNear] = useState<Set<string>>(new Set())

  const scopes = useMemo(() => table.fields.filter((f) => (f.kind === 'select' || f.kind === 'text' || f.kind === 'link') && f.name !== keyName && f.name !== table.labelField).flatMap((f) => {
    const values = [...new Set(rows.map((r) => display(f, r)).filter(Boolean))]
    return values.length > 1 && values.length <= KINDS_MOST ? [{ f, values }] : []
  }), [table, rows, keyName])
  const [scopeField, scopeValue] = only ? JSON.parse(only) as [string, string] : ['', '']
  const inScope = (r: Row) => !only || display(table.fields.find((f) => f.name === scopeField)!, r) === scopeValue

  const lines = found.rows.map((r, i) => ({ text: texts[i]!, exact: r.exact && r.matches.length > 0, matches: r.matches, repeated: r.repeats !== null }))
  const alike = [...new Map(lines.filter((l) => l.text && !l.exact && l.matches.length).map((l) => [l.text, l])).values()]
  const listed = new Set(lines.flatMap((l) => (l.exact || near.has(l.text) ? l.matches.map((m) => m.id) : [])))
  const there = rows.filter((r) => listed.has(r.id)), missing = rows.filter((r) => !listed.has(r.id) && inScope(r))
  const strays = [...new Map(lines.filter((l) => l.text && !l.exact && !near.has(l.text)).map((l) => [l.text.toLowerCase(), l.text])).values()]
  const repeats = lines.filter((l) => l.repeated).length

  const box = target?.kind === 'checkbox'
  const written = (r: Row) => { const v = target && r.values[target.name]; return v !== null && v !== undefined && v !== '' && v !== false }
  const over = target ? [...there, ...(box || no.trim() ? missing : [])].filter(written).length : 0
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
    arrive(db, table.name, done.undo, [`已在「${column}」標記 ${there.length.toLocaleString()} 筆${shown(hit)}${miss === null ? '' : `、${missing.length.toLocaleString()} 筆${shown(miss)}`}`,
      done.skipped && `${done.skipped.toLocaleString()} 筆剛被別人改過，沒有動`,
      strays.length > 0 && `名單上的${strays.slice(0, 5).map((s) => `「${s}」`).join('')}${strays.length > 5 ? `等 ${strays.length.toLocaleString()} 個` : ''}不在這張表`,
      miss !== null && missing.length > 0 && `下面先只列出${shown(miss)}的`].filter(Boolean).join('。'))
    await onDone(miss !== null && missing.length ? { match: 'all', filters: [box ? { field: column, op: 'isFalse' } : { field: column, op: 'is', value: String(miss) }, ...(only && target ? [{ field: scopeField, op: 'is' as const, value: scopeValue }] : [])] } : undefined)
  }, () => {})

  const [copied, setCopied] = useState(false)
  const labels = table.fields.filter((f) => f.name !== keyName && f.name !== table.labelField && f.name !== into && !f.primaryKey && f.kind !== 'longtext').slice(0, 3)
  const word = (label: string, value: string, set: (v: string) => void, blank?: string) => (target?.kind === 'select' ? (
    <select aria-label={label} value={value} onChange={(e) => set(e.target.value)}>
      {blank && <option value="">{blank}</option>}
      {[...new Set([...target.options!, ...(table.can.alter ? [usual.yes, usual.no] : []), ...(value ? [value] : [])])].map((o) => <option key={o}>{o}</option>)}
    </select>
  ) : <input aria-label={label} value={value} placeholder={blank} onChange={(e) => set(e.target.value)} />)

  const body = (
    <section className="tally" aria-label="對照名單">
      <div className="tally-into">
        <label>寫在
          <select aria-label="寫在哪一欄" value={into} onChange={(e) => { const f = choices.find((x) => x.name === e.target.value); setInto(e.target.value); setYes(words(f).yes); setNo(words(f).no) }}>
            {table.can.alter && <option value="">新增一欄</option>}
            {choices.map((f) => <option key={f.name}>{f.name}</option>)}
          </select>
        </label>
        {!target && <label>新欄位的名稱<input value={name} onChange={(e) => setName(e.target.value)} /></label>}
        {scopes.length > 0 && (
          <label>這次核對
            <select aria-label="這次核對的範圍" value={only} onChange={(e) => setOnly(e.target.value)}>
              <option value="">整張表</option>
              {scopes.map(({ f, values }) => <optgroup key={f.name} label={f.name}>{values.map((v) => <option key={v} value={JSON.stringify([f.name, v])}>只有「{v}」</option>)}</optgroup>)}
            </select>
          </label>
        )}
      </div>
      <ul className="tally-sides">
        <li><span>在名單上</span><strong>{there.length.toLocaleString()} 筆</strong><span className="hint">填</span>{box ? <span>勾選</span> : word('在名單上的填什麼', yes, setYes)}</li>
        <li><span>不在名單上</span><strong>{missing.length.toLocaleString()} 筆</strong><span className="hint">填</span>{box ? <span>不勾選</span> : word('不在名單上的填什麼', no, setNo, '不寫，保持原樣')}</li>
      </ul>
      {over > 0 && <p className="notice warn" role="status">「{into}」已經有 {over.toLocaleString()} 筆填過，會換成這次的結果。{table.can.alter && '想留著上次的，請在「寫在」選「新增一欄」。'}</p>}
      {alike.length > 0 && (
        <fieldset className="notice warn"><legend>這幾個和表裡的很像，是同一筆的話請勾選</legend>
          {alike.map((l) => (
            <label key={l.text} className="toggle"><input type="checkbox" checked={near.has(l.text)} onChange={(e) => { const next = new Set(near); if (e.target.checked) next.add(l.text); else next.delete(l.text); setNear(next) }} />
              「{l.text}」就是{l.matches.map((m) => `「${rowTitle(keyName, m)}」`).join('、')}</label>
          ))}
        </fieldset>
      )}
      {strays.length > 0 && (
        <div className="notice warn" role="status">
          <span>名單上有 <strong>{strays.length.toLocaleString()} 個不在這張表</strong>：{strays.slice(0, 30).join('、')}{strays.length > 30 && ' 等'}。只提醒，不會新增。</span>{' '}
          <button className="link" onClick={() => { if (copyToClipboard(strays.join('\n'))) setCopied(true) }}>{copied ? '已複製' : '複製這幾個'}</button>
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
  const total = there.length + (box || no.trim() ? missing.length : 0)
  const lacking = !target && !name.trim() ? '請填新欄位的名稱。' : !box && !yes.trim() ? '請填在名單上的要寫什麼。' : ''
  return { body, message: lacking || '還沒有寫入。標記後可以整批復原。', button: <button className="primary" disabled={busy || !total || !!lacking} onClick={run}>{busy ? '寫入中…' : `標記 ${total.toLocaleString()} 筆`}</button> }
}
