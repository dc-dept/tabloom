import { useEffect, useState } from 'react'
import type { Member } from '../../shared/types.ts'
import { account } from './api.ts'
import { asMember } from './Sharing.tsx'

const CAN = { view: '只能看', edit: '可以改', create: '可以改' }

/** 建立新表時先看到有哪些人看得到，不想給誰看就取消勾選；第一筆資料寫入前就已經藏好。 */
export function Audience({ db, manager, hidden, onChange }: {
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

  if (manager !== null) return <p className="notice">這個資料庫的同事都看得到新表。內容不能讓所有人看到的話，請先找管理者（{manager}）。</p>
  if (error) return <p className="error" role="alert">讀不到同事名單，所以不能選誰看得到：{error}</p>
  if (!members) return <p className="hint">正在讀取誰看得到…</p>
  if (!members.length && !accounts.length) return null
  const off = (m: Member) => hidden.some((x) => x.userId === m.userId)
  const listed = members.filter((m) => m.access)
  const others = members.filter((m) => !m.access).map((m) => m.email)
  return (
    <fieldset className="audience">
      <legend>誰看得到這張新表</legend>
      {listed.length > 0 && <p className="hint">同事都看得到。不想給誰看，就取消勾選。</p>}
      <div className="people">
        {listed.map((m) => (
          <label className="toggle" key={m.userId}>
            <input type="checkbox" checked={!off(m)} onChange={(e) => onChange(e.target.checked ? hidden.filter((x) => x.userId !== m.userId) : [...hidden, m])} />
            <span className="ellipsis">{m.email}</span><span className="hint">{off(m) ? '看不到' : CAN[m.access!]}</span>
          </label>
        ))}
      </div>
      {listed.length > 3 && <button type="button" className="link" onClick={() => onChange(hidden.length ? [] : listed)}>{hidden.length ? '全部都給看' : '全部都不給看'}</button>}
      {others.length > 0 && <p className="hint">{others.join('、')} 用自己的資料庫帳號，看不看得到由資料庫管理者決定。</p>}
      {accounts.length > 0 && <p className="hint">給其他程式的帳號（{accounts.join('、')}）也讀得到。</p>}
      {hidden.length > 0 && <p className="hint">之後才邀請的同事仍然看得到，到「邀請同事、設定權限」可以再改。</p>}
    </fieldset>
  )
}
