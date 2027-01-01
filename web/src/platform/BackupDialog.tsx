import { useState } from 'react'
import { account } from '../api.ts'
import { RemoveButton } from '../database/DatabaseDialogs.tsx'
import { useAction } from '../ui/dialogs.tsx'
import { saveFile } from '../ui/files.ts'
import { reload } from './hosted.ts'
import { Dialog, FilePick, Hint } from '../ui/ui.tsx'

/** 平台不備份，由負責人下載到自己的電腦；出事時用同一個檔案還原。 */
export function BackupDialog({ onClose }: { onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [done, setDone] = useState(false)
  const make = useAction(async () => {
    const pad = (n: number) => String(n).padStart(2, '0'), d = new Date()
    saveFile(await account.backup(), `tabloom-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.tar.gz`)
  }, () => {})
  const restore = useAction(async () => { await account.restore(file!); setDone(true) }, () => {})
  const busy = make.busy || restore.busy
  if (done) return <Dialog title="已還原" onClose={reload}><p>內容已經回到備份的時候。請重新整理，再繼續使用。</p><div className="actions"><button className="primary" onClick={reload}>重新整理</button></div></Dialog>
  return (
    <Dialog title="備份" onClose={busy ? () => {} : onClose}>
      <p>平台不會備份 tabloom 的資料，請定期下載，存在別的地方。檔案裡有所有人的資料，請不要傳給別人。</p>
      <div className="actions"><button className="primary" disabled={busy} onClick={make.run}>{make.busy ? '備份中，請不要關閉…' : '下載備份'}</button></div>
      <h3>還原</h3>
      <Hint>所有人的資料都會回到備份的時候，之後的修改會不見。還原時大家暫時不能使用。要保留現在的內容，請先下載備份。</Hint>
      <Hint>備份之後停用的帳號、收回的權限與金鑰不會恢復，還原後可以勾選要恢復的。</Hint>
      <label>備份檔<FilePick accept=".gz" disabled={busy} name={file?.name} onPick={setFile} /></label>
      {restore.busy ? <p role="status">還原中，請不要關閉…</p>
        : file && !make.busy && <div className="actions"><RemoveButton label="還原備份" text="還原" confirm={`回到「${file.name}」的時候，確定？`} action={async () => { restore.run() }} /></div>}
      {(make.error || restore.error) && <p className="error" role="alert">{make.error || restore.error}</p>}
    </Dialog>
  )
}
