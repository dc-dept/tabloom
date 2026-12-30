import { Hint } from './ui.tsx'
import { useEffect, useState } from 'react'
import type { Member } from '../../shared/types.ts'
import { account } from './api.ts'
import { asMember } from './Sharing.tsx'
import { STAGES } from './StageDialog.tsx'

const CAN = { view: '只能看', edit: '可以改', create: '可以改' }

/** 新表先當草稿還是直接正式，以及直接正式時不給誰看。 */
export interface NewStage { draft: boolean; hidden: Member[] }
/** 先當草稿：資料放好、確認沒問題，再給大家看。 */
export const FIRST: NewStage = { draft: true, hidden: [] }
/** 送給伺服器的樣子；草稿還沒有人看得到，不用再藏。 */
export const stageBody = ({ draft, hidden }: NewStage) => (draft ? { draft, hiddenFrom: [] } : { hiddenFrom: hidden.map((m) => m.userId) })

/** 建立新表時先選草稿或正式。 */
export function Audience({ db, manager, stage, onChange }: { db: string; /** 自己就是管理者時是 null。 */ manager: string | null; stage: NewStage; onChange: (stage: NewStage) => void }) {
  return (
    <>
      <fieldset className="stage-pick">
        <legend>這張新表先當</legend>
        {([['draft', true], ['live', false]] as const).map(([s, draft]) => (
          <label key={s} data-on={stage.draft === draft || undefined}><input type="radio" name="stage" checked={stage.draft === draft} onChange={() => onChange({ ...stage, draft })} /><b>{STAGES[s].name}</b><span>{STAGES[s].what}</span></label>
        ))}
      </fieldset>
      {!stage.draft && <Seers db={db} manager={manager} hidden={stage.hidden} onChange={(hidden) => onChange({ ...stage, hidden })} />}
    </>
  )
}

/** 直接正式時先看到有哪些人看得到，不想給誰看就取消勾選；第一筆資料寫入前就已經藏好。 */
function Seers({ db, manager, hidden, onChange }: {
  db: string; /** 自己就是管理者時是 null。 */ manager: string | null
  /** 看不到新表的人。 */
  hidden: Member[]; onChange: (hidden: Member[]) => void
}) {
  const [members, setMembers] = useState<Member[] | null>(null)
  const [accounts, setAccounts] = useState<string[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    if (manager !== null) return
    let current = true
    Promise.all([account.members(db), account.accounts(db)]).then(([m, a]) => {
      if (!current) return
      setMembers([...m.groups.map(asMember), ...m.members.filter((x) => !x.owner)])
      setAccounts(a.accounts.map((x) => x.name))
    }, (e: Error) => { if (current) setError(e.message) })
    return () => { current = false }
  }, [db, manager])

  if (manager !== null) return <Hint className="notice">這個資料庫的同事都看得到新表。內容不能讓所有人看到的話，先選草稿，再找管理者（{manager}）。</Hint>
  if (error) return <p className="error" role="alert">讀不到同事名單，所以不能選誰看得到：{error}</p>
  if (!members) return <p className="hint">正在讀取誰看得到…</p>
  if (!members.length && !accounts.length) return null
  const off = (m: Member) => hidden.some((x) => x.userId === m.userId)
  const listed = members.filter((m) => m.access)
  const others = members.filter((m) => !m.access).map((m) => m.email)
  return (
    <fieldset className="audience">
      <legend>誰看得到這張新表</legend>
      {listed.length > 0 && <Hint>不想給誰看，就取消勾選。</Hint>}
      <div className="people">
        {listed.map((m) => (
          <label className="toggle" key={m.userId}>
            <input type="checkbox" checked={!off(m)} onChange={(e) => onChange(e.target.checked ? hidden.filter((x) => x.userId !== m.userId) : [...hidden, m])} />
            <span className="ellipsis">{m.email}</span><span className="hint">{off(m) ? '看不到' : CAN[m.access!]}</span>
          </label>
        ))}
      </div>
      {listed.length > 3 && <button type="button" className="link" onClick={() => onChange(hidden.length ? [] : listed)}>{hidden.length ? '全部都給看' : '全部都不給看'}</button>}
      {others.length > 0 && <Hint>{others.join('、')} 用自己的資料庫帳號，看不看得到由資料庫管理者決定。</Hint>}
      {accounts.length > 0 && <Hint>給其他程式的帳號（{accounts.join('、')}）也讀得到。</Hint>}
      {hidden.length > 0 && <Hint>之後才邀請的同事仍然看得到，到「邀請同事、設定權限」可以再改。</Hint>}
    </fieldset>
  )
}
