import { useState, type ReactNode } from 'react'
import type { SeeAsk, Sees, StillAsk } from '../../../shared/access/sharing.ts'
import type { Member, RowLimit, Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { useShared } from '../ui/shared.ts'
import { isComposing } from '../ui/ui.tsx'
import { LimitDialog } from './LimitDialog.tsx'

const NONE: Sees = { asked: [], still: [], mine: [] }
/** 要我決定給不給看的，以及我自己申請到哪裡了。 */
export const useSees = (): Sees => useShared(useApi(), 'sees', async (api) => [await api.sees()])[0] ?? NONE

const short = (email: string) => email.split('@')[0]
const day = (at: string) => new Date(at).toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' })
const teams = (list: string[]) => list.map((n) => `「${n}」`).join('、')

/** 一件一件問，每一件按一下就好。 */
export function SeesList({ db, tables, onOpen }: { db: string; tables: Table[]; onOpen?: (to: { table: string }) => void }) {
  const { asked, still, covered = [] } = useSees()
  const [said, setSaid] = useState('')
  if (!asked.length && !still.length && !covered.length && !said) return null
  return (
    <section aria-label="等你決定給不給看"><h2>等你決定給不給看{!asked.length && !still.length && !covered.length && <span className="hint"> 都處理完了</span>}</h2>
      {covered.map((c) => (
        <Card key={c.table} error="" text={`「${c.table}」有 ${c.fields.length} 欄先收起來了，等你決定`} hint={`${teams(c.fields)}看起來是敏感資料，部門與全公司先看不到或只看到一部分；其他欄位照常公開。`}>
          {onOpen && <div className="todo-acts"><button className="primary" onClick={() => onOpen({ table: c.table })}>打開這張表</button><span className="hint">在表名旁邊的選單按「誰看得到」</span></div>}
        </Card>
      ))}
      {asked.map((a) => <Asked key={`${a.user} ${a.table}`} db={db} item={a} table={tables.find((t) => t.name === a.table)} onDone={setSaid} />)}
      {still.map((s) => <Still key={`${s.user} ${s.table}`} item={s} onDone={setSaid} />)}
      {said && <p className="hint notice" role="status">{said}</p>}
    </section>
  )
}

const Card = ({ text, hint, error, children }: { text: ReactNode; hint: ReactNode; error: string; children: ReactNode }) => (
  <div className="todo-card see-card"><div><strong>{text}</strong><span className="hint">{hint}</span>{error && <span className="error" role="alert">{error}</span>}</div>{children}</div>
)

function Asked({ db, item, table, onDone }: { db: string; item: SeeAsk; table: Table | undefined; onDone: (text: string) => void }) {
  const api = useApi(), { group, email } = item, who = short(email)
  const [some, setSome] = useState(false)
  const [refusing, setRefusing] = useState(false), [why, setWhy] = useState('')
  const answer = (ok: boolean, more: { limit?: RowLimit; reply?: string } = {}) => api.answerSee({ table: item.table, user: item.user, to: item.to, ok, ...more })
  const act = useAction(async (ok: boolean) => {
    await answer(ok, ok ? {} : { reply: why.trim() })
    onDone(ok ? `${group ? `群組「${group.name}」` : who}看得到「${item.table}」了，也告訴${who}了。` : `沒有給看「${item.table}」，也告訴${who}了。`)
  }, () => {})
  const member: Member = { userId: item.to, email: group ? `群組「${group.name}」` : email, access: item.access, owner: false, connected: true, pending: false, until: null, group: null, limits: [] }
  return (
    <Card error={act.error} text={`${who} 想看「${item.table}」`}
      hint={<>{item.note && `「${item.note}」　`}{group && `${who}是跟著群組「${group.name}」進來的，同意的話整組 ${group.size} 人都看得到。`}{item.access === 'edit' && '同意後也可以改裡面的資料。'}</>}>
      {refusing ? (
        <form className="todo-acts" onSubmit={(e) => { e.preventDefault(); act.run(false) }}>
          <input autoFocus aria-label="為什麼不給看" placeholder="為什麼（可以不寫）" maxLength={200} value={why} onChange={(e) => setWhy(e.target.value)} />
          <button className="primary" disabled={act.busy}>送出，不給看</button><button type="button" className="link" onClick={() => setRefusing(false)}>取消</button>
        </form>
      ) : (
        <div className="todo-acts">
          <button className="primary" disabled={act.busy} onClick={() => act.run(true)}>{group ? '同意整組看' : '同意'}</button>
          {table && <button disabled={act.busy} onClick={() => setSome(true)}>只給看一部分…</button>}
          <button disabled={act.busy} onClick={() => setRefusing(true)}>不給看</button>
        </div>
      )}
      {some && table && <LimitDialog database={db} member={member} tables={[table]} send={(limit) => answer(true, { limit })} onClose={() => setSome(false)} onDone={async () => onDone(`${member.email}看得到「${item.table}」的一部分了，也告訴${who}了。`)} />}
    </Card>
  )
}

function Still({ item: s, onDone }: { item: StillAsk; onDone: (text: string) => void }) {
  const api = useApi(), who = short(s.email)
  const act = useAction(async (keep: boolean) => { await api.stillSee({ table: s.table, user: s.user, keep }); onDone(keep ? `${who}還是看得到「${s.table}」。` : `${who}看不到「${s.table}」了。`) }, () => {})
  return (
    <Card error={act.error} text={`還要給 ${who} 看「${s.table}」嗎？`}
      hint={`${s.why === 'back' ? '帳號停用過，剛恢復使用。' : `${s.left.length ? `離開了${teams(s.left)}` : '換了部門'}${s.now.length ? `，現在在${teams(s.now)}` : ''}。`}${s.part ? '他現在只看得到一部分。' : ''}${day(s.until)} 前沒有回答就先不給看。`}>
      <div className="todo-acts"><button className="primary" disabled={act.busy} onClick={() => act.run(true)}>還要給看</button><button disabled={act.busy} onClick={() => act.run(false)}>不用了</button></div>
    </Card>
  )
}

/** 看不到的表：常常在別的表單裡，所以這裡不是表單。按一下就去問負責的人，不用自己傳訊息。 */
export function AskToSee({ table, ask }: { table: string; /** 由誰決定。 */ ask: string }) {
  const api = useApi(), mine = useSees().mine.find((m) => m.table === table)
  const [note, setNote] = useState(''), [sent, setSent] = useState(false)
  const send = useAction(async () => { await api.askSee(table, note.trim()); setSent(true) }, () => {})
  if (mine?.state === 'waiting' || (sent && !mine)) return <p role="status">✓ 已經告訴負責的人，同意後這張表就會出現在你的清單裡。</p>
  return (
    <div className="inline ask-see">
      {mine?.state === 'refused' && <p className="hint">{mine.by ? short(mine.by) : '負責的人'}沒有開放{mine.reply && `：${mine.reply}`}。有需要可以再申請一次。</p>}
      <input aria-label="想用來做什麼" placeholder="想用來做什麼（可以不寫）" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !isComposing(e)) { e.preventDefault(); send.run() } }} />
      <button type="button" disabled={send.busy} onClick={() => send.run()}>{send.busy ? '正在送出…' : '申請看這張表'}</button>
      <span className="hint ellipsis">由 {ask} 決定</span>
      {send.error && <p className="error" role="alert">{send.error}</p>}
    </div>
  )
}
