import { useEffect, useState } from 'react'
import type { PlaygroundPlan } from '../../../shared/types.ts'
import { account } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'

/** 測試區一直看得到的說明；一進來就知道可以隨意玩，也知道內容留不住。 */
export function PlaygroundNotice({ daily, admin, onDone }: { daily: boolean; admin: boolean; onDone: () => Promise<void> }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <p className="banner" role="note">
        <span><b className="tag">測試區</b> {daily ? '隨意玩，玩壞也沒關係，每天清晨都會重建' : '測試中，資料可能會重設；隨意玩，玩壞也沒關係'}。請不要放真實資料。</span>
        {admin && <button className="link" onClick={() => setOpen(true)}>現在重建</button>}
      </p>
      {open && <ResetDialog onClose={() => setOpen(false)} onDone={onDone} />}
    </>
  )
}

function ResetDialog({ onClose, onDone }: { onClose: () => void; onDone: () => Promise<void> }) {
  const [plan, setPlan] = useState<PlaygroundPlan | null>(null)
  const [problem, setProblem] = useState('')
  useEffect(() => { account.playground().then(setPlan, (e: Error) => setProblem(e.message)) }, [])
  const { error, busy, run } = useAction(async () => { await account.resetPlayground(plan!.tables); await onDone() }, onClose)
  return (
    <Dialog title="重建示範資料" onClose={busy ? () => {} : onClose}>
      <p>每個人加的、改的都會清掉，連同修改紀錄、留言、自動化、金鑰和個別的限制。</p>
      {plan && <p><b>會清掉 {plan.tables.length} 張表：</b>{plan.tables.join('、')}</p>}
      {!!plan?.others.length && <p className="notice">還有 {plan.others.length} 位同事在這裡改過資料，也會一起清掉：{plan.others.slice(0, 5).join('、')}{plan.others.length > 5 && '…'}。按之前先跟他們說一聲。</p>}
      <Hint>帳號、群組和誰能看、誰能改都不變。另外加入的資料庫也不受影響。</Hint>
      {plan && <Hint>清掉的表格先留一份給負責人（{plan.manager}）{plan.before && '，換掉上次留的'}。在左上角切換到「重建前」就看得到。</Hint>}
      {(error || problem) && <p className="error" role="alert">{error || problem}</p>}
      <div className="actions"><button onClick={onClose} disabled={busy}>取消</button><button className="danger" disabled={!plan || busy} onClick={() => run()}>{busy ? '重建中…' : '清掉並重建'}</button></div>
    </Dialog>
  )
}
