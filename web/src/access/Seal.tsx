import { useEffect, useState } from 'react'
import type { Sealing } from '../../../shared/access/api.ts'
import type { Field, Table } from '../../../shared/types.ts'
import { useApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'

/** 標成機密之前，先說會影響誰；正在用的程式不會自己知道為什麼少了一欄。 */
export function SealDialog({ table, field, onClose, onDone }: { table: Table; field: Field; onClose: () => void; onDone: (text: string) => Promise<void> }) {
  const api = useApi(), sealed = field.sealed === 'own'
  const [now, setNow] = useState<Sealing | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { api.sealing(table.name, field.name).then(setNow, (e: Error) => setError(e.message)) }, [api, table.name, field.name])
  const save = useAction(async () => {
    await api.saveSealed(table.name, field.name, !sealed)
    await onDone(sealed ? `「${field.name}」不是機密了` : `「${field.name}」標成機密了，其他系統與 AI 拿不到`)
  }, onClose)
  const who = ({ count, names }: { count: number; names: string[] }, unit: string) => (names.length ? names.map((n) => `「${n}」`).join('、') : `${count} ${unit}`)
  const touched = now && [
    now.keys.count > 0 && <li key="keys">金鑰{who(now.keys, '把')}：查得到其他欄位，這一欄不再給。</li>,
    now.accounts.count > 0 && <li key="accounts">直接連資料庫的帳號{who(now.accounts, '個')}：讀這一欄會失敗；能改資料的，也寫不進這一欄、不能刪除整筆。</li>,
    now.sends.count > 0 && <li key="sends">自動化{who(now.sends, '個')}：正在送出這一欄，會停下來。</li>,
    now.follows.length > 0 && <li key="follows">{now.follows.map((f) => `「${f}」`).join('、')}用到這一欄，也一起不給。</li>,
  ].filter(Boolean)
  return (
    <Dialog title={sealed ? `取消「${field.name}」的機密` : `把「${field.name}」標成機密`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); save.run() }}>
        <p>{sealed ? '取消之後，其他系統與 AI 又拿得到這一欄。' : '其他系統與 AI 都拿不到這一欄，同事在 tabloom 照常看得到。'}</p>
        {!sealed && !!touched?.length && <div className="notice warn"><strong>現在正在用的會受影響</strong><ul>{touched}</ul></div>}
        {!sealed && now && !touched?.length && <Hint>現在沒有其他系統在用這一欄。</Hint>}
        {!sealed && <Hint>已經給出去的收不回來。對方先前存下的，請另外請他刪除。</Hint>}
        {(error || save.error) && <p className="error" role="alert">{error || save.error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={save.busy || !now}>{save.busy ? '儲存中…' : sealed ? '不再是機密' : '標成機密'}</button>
        </div>
      </form>
    </Dialog>
  )
}
