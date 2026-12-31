import { useEffect, useState } from 'react'
import type { About, Asked } from '../../../shared/database/registry.ts'
import type { Database } from '../../../shared/types.ts'
import { account } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { day, questionText } from './life.ts'

/** 停用中的資料庫，在每一頁上面都說清楚為什麼不能改、還要用的話怎麼辦。 */
export function FrozenNotice({ database, onOpen }: { database: Database; onOpen: () => void }) {
  const [about, setAbout] = useState<About | null>(null)
  useEffect(() => { account.about(database.id).then(setAbout, () => {}) }, [database])
  return (
    <p className="banner" role="status">
      <span><b className="tag">停用中</b> 只能看，不能改。{about?.why && `原因：${about.why}。`}{about?.next && Date.parse(about.next) > Date.now() && `最快 ${day(about.next)}可能封存。`}{about?.owner && about.owner.objections.length > 0 && `${about.owner.objections[0]!.email} ${about.owner.objections.length > 1 ? `等 ${about.owner.objections.length} 人` : ''}說還要用：「${about.owner.objections[0]!.note}」。`}{about?.owner?.question === 'archive' && '時間到了，沒有人說還要用，可以封存了。'}{about?.mine && '你已經說還要用，等負責人決定。'}</span>
      <button onClick={onOpen}>{database.owner ? (about?.next && Date.parse(about.next) > Date.now() ? '看狀態或恢復使用' : '恢復使用或封存') : about?.mine ? '看狀態' : '我還要用'}</button>
    </p>
  )
}

/** 封存之後打不開，但看得到是誰負責、怎麼取回。 */
export function Archived({ database, onOpen }: { database: Database; onOpen: () => void }) {
  return (
    <div className="empty">
      <h1>「{database.name}」已經封存</h1>
      <p>{database.owner ? '現在誰都打不開，資料都還在。需要的話，隨時可以取回。' : `現在打不開，資料都還在。需要的話，請負責人（${database.manager}）取回。`}</p>
      <button className={database.owner ? 'primary' : undefined} onClick={onOpen}>{database.owner ? '取回，或決定要不要刪除' : '看由誰負責'}</button>
    </div>
  )
}

/** 自己負責的資料庫有事要決定時，一打開就問；一次只問一件。 */
export function OwnerQuestion({ version, here, onOpen, onStuck }: { /** 沒有代理人，請系統管理員處理。 */ onStuck: () => void; /** 正在看的這一個已經停用，畫面上另外有說明。 */ here?: string; /** 決定過就重新問。 */ version: number; onOpen: (db: string) => void }) {
  const [asked, setAsked] = useState<Asked[]>([])
  const [hidden, setHidden] = useState(false)
  const load = () => account.questions().then(setAsked, () => {})
  useEffect(() => { void load() }, [version])
  const [q, ...more] = asked.filter((a) => a.id !== here || a.question === 'take' || a.question === 'stuck')
  const keep = useAction(async () => { await account.keepDatabase(q!.id); await load() }, () => {})
  if (hidden || !q) return null
  return (
    <p className="banner" role="status">
      <span>{q.question === 'take' ? `「${q.name}」的負責人（${q.manager}）帳號已經停用。你是代理人，可以接手。` : q.question === 'stuck' ? `「${q.name}」的負責人（${q.manager}）帳號已經停用，沒有人能接手。` : questionText({ ...q, question: q.question })}{more.length > 0 && `還有 ${more.length} 個資料庫也要你決定。`}{keep.error && <span className="error"> {keep.error}</span>}</span>
      {(q.question === 'idle' || q.question === 'expired') && <button disabled={keep.busy} onClick={() => keep.run()}>還要留著</button>}
      <button className="link" onClick={() => (q.question === 'stuck' ? onStuck() : onOpen(q.id))}>{q.question === 'idle' || q.question === 'expired' ? '不用了…' : q.question === 'take' ? '看要怎麼接手' : q.question === 'stuck' ? '看怎麼處理' : '打開來看'}</button>
      <button className="link" onClick={() => setHidden(true)}>之後再說</button>
    </p>
  )
}
