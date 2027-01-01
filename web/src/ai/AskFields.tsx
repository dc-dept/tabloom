import { useEffect, useState } from 'react'
import { optionsAfter, standing, type FieldAsk, type FieldAsks } from '../../../shared/ai/ask.ts'
import type { ConvertPreview, Table } from '../../../shared/types.ts'
import { useApi, type DatabaseApi } from '../api.ts'
import { KINDS } from '../../../shared/table/kinds.ts'
import { Rewritten } from '../table/FieldDialog.tsx'
import { Affects, TellThem, Told, useImpact } from '../table/Impact.tsx'
import { useAction } from '../ui/dialogs.tsx'
import { Dialog } from '../ui/ui.tsx'

/** 和自己動手時呼叫的是同一個功能，所以權限、規則與改完之後的事都一樣。 */
async function carry(api: DatabaseApi, table: string, c: FieldAsk, options: string[]) {
  if (c.do === 'add') return api.addField(table, { name: c.field, kind: c.kind, ...(c.options && { options: c.options }), ...(c.linkTable && { linkTable: c.linkTable }) })
  if (c.do === 'rename') return api.changeField(table, c.field, { name: c.to })
  // 看不懂的原文一律另外留一欄，按錯了也找得回來。
  if (c.do === 'kind') return api.changeField(table, c.field, { kind: c.kind, keepOriginal: true, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone })
  return api.changeField(table, c.field, { options: optionsAfter(c, options) })
}

const WHAT: Record<FieldAsk['do'], string> = { add: '新增欄位', rename: '改名', kind: '換類型', options: '改選項' }
function Before({ change: c, kind }: { change: FieldAsk; kind?: string }) {
  if (c.do === 'add') return <b>{c.field}<span className="hint">　{KINDS[c.kind].label}{c.linkTable && `：${c.linkTable}`}{c.options?.length ? `：${c.options.join('、')}` : ''}</span></b>
  if (c.do === 'rename') return <><del>{c.field}</del> → <b>{c.to}</b></>
  if (c.do === 'kind') return <>{kind && <><del>{kind}</del> → </>}<b>{KINDS[c.kind].label}</b></>
  return <>{c.rename?.map((r) => <span key={r.from} className="ask-option"><del>{r.from}</del> → <b>{r.to}</b></span>)}{!!c.add?.length && <span className="ask-option">多了 <b>{c.add.join('、')}</b></span>}</>
}

/** 改名與換類型會動到別的地方，先看誰在用；was 是這次改名以前叫什麼。 */
function Effect({ table, change, was }: { table: Table; change: FieldAsk; was: string }) {
  const api = useApi(), way = change.do === 'rename' || change.do === 'kind' ? change.do : null
  const { impact, error, reload } = useImpact(table.name, was, way !== null)
  const [preview, setPreview] = useState<ConvertPreview | null>(null), [telling, setTelling] = useState(false)
  const to = change.do === 'kind' ? change.kind : null
  useEffect(() => { if (to) api.previewConversion(table.name, was, to).then(setPreview, () => {}) }, [api, table.name, was, to])
  if (!way) return null
  const lossy = (preview?.failing ?? 0) + (preview?.trimmed ?? 0)
  if (telling && impact) return <TellThem table={table.name} field={was} impact={impact} action={way} {...(change.do === 'rename' && { to: change.to })} onBack={() => setTelling(false)} onDone={() => { setTelling(false); reload() }} />
  return (
    <>
      {preview && lossy > 0 && <p className="ai-why">有 {lossy.toLocaleString()} 筆看不懂{preview.samples.length > 0 && `，例如「${preview.samples.slice(0, 3).join('」「')}」`}。原文會另外留一欄。</p>}
      {preview && <Rewritten preview={preview} />}
      {error ? <p className="hint">查不到誰在用這一欄：{error}</p> : !impact ? <p className="hint" role="status">正在找誰在用這一欄…</p>
        : <><Told table={table.name} field={was} impact={impact} onWithdrawn={reload} /><Affects table={table.name} impact={impact} way={way} onTell={() => setTelling(true)} /></>}
    </>
  )
}

/** AI 想調整欄位：每一項改成什麼、會影響誰，看過按「對」才改。 */
export function AskFields({ asked, table, onPart, onDone, onClose }: { asked: FieldAsks; table: Table; /** 做到一半停下來時，重新讀取欄位。 */ onPart: () => Promise<void>; onDone: (message: string) => void; onClose: () => void }) {
  const api = useApi()
  const go = useAction(async () => {
    const now = standing(asked.changes, table.fields), todo = asked.changes.filter((_, i) => now[i] === 'open')
    const options = new Map(table.fields.map((f) => [f.name, f.options ?? []]))
    let n = 0
    try {
      for (const c of todo) {
        await carry(api, table.name, c, options.get(c.field) ?? [])
        if (c.do === 'rename') options.set(c.to, options.get(c.field) ?? [])
        if (c.do === 'options') options.set(c.field, optionsAfter(c, options.get(c.field) ?? []).map((o) => o.name))
        n++
      }
    } catch (e) {
      if (!n) throw e
      await onPart()
      throw new Error(`前面 ${n} 項改好了，停在「${todo[n]!.field}」：${(e as Error).message}`)
    }
    onDone(`「${table.name}」的欄位改好了 ${n} 項`)
  }, () => {})

  const now = standing(asked.changes, table.fields), open = now.filter((s) => s === 'open').length
  const was = new Map<string, string>(), first = asked.changes.map((c) => { const name = was.get(c.field) ?? c.field; if (c.do === 'rename') was.set(c.to, name); return name })
  return (
    <Dialog title={`「${asked.key}」想調整「${table.name}」的欄位`} onClose={onClose} wide>
      <p className="ai-stand">{open ? <><strong>還沒改</strong>，按「對」才會改。已經填的資料都會留著。</> : <strong>{now.includes('gone') ? '沒有可以改的了。' : '都已經改好了。'}</strong>}</p>
      <ol className="ai-list">
        {asked.changes.map((c, i) => (
          <li key={i} data-state={now[i]}>
            <div className="ai-what">
              {c.do !== 'add' && c.do !== 'rename' && <div className="ai-where">{c.field}</div>}
              <dl><div><dt>{WHAT[c.do]}</dt><dd><Before change={c} {...(now[i] === 'open' && { kind: KINDS[table.fields.find((f) => f.name === first[i])?.kind ?? 'other'].label })} /></dd></div></dl>
              {now[i] === 'open' && !go.busy && <Effect table={table} change={c} was={first[i]!} />}
            </div>
            {now[i] !== 'open' && <span className="ai-state">{now[i] === 'done' ? '已經改好了' : '欄位後來變了，會跳過'}</span>}
          </li>
        ))}
      </ol>
      {go.error && <p className="error" role="alert">{go.error}</p>}
      <div className="actions">{open ? <><button onClick={onClose}>不要改</button><button className="primary" disabled={go.busy} onClick={go.run}>{go.busy ? '修改中…' : open === 1 ? '對' : `${open} 項都對`}</button></> : <button onClick={onClose}>關閉</button>}</div>
    </Dialog>
  )
}
