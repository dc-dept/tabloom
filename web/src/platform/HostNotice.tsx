import { useEffect, useState } from 'react'
import type { HostProblems } from '../../../shared/types.ts'
import { account } from '../api.ts'

const day = (iso: string) => new Date(iso).toLocaleDateString('zh-TW', { month: 'long', day: 'numeric' })

/** 備份失敗、磁碟快滿、憑證快到期時告訴管理員；一般同事看不到，也不必處理。 */
export function HostNotice() {
  const [found, setFound] = useState<HostProblems>({})
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    const look = () => { if (!document.hidden) account.host().then(setFound, () => {}) }
    look()
    const timer = setInterval(look, 3_600_000)
    return () => clearInterval(timer)
  }, [])
  const { backup, drill, free, cert } = found
  const list = [
    backup && (backup.last ? `最近一次成功的備份是 ${day(backup.last)}，之後的修改還沒有備份。` : '還沒有成功備份過。'),
    drill && '最近一次還原演練沒有成功，備份可能不能用。',
    free !== undefined && `主機的磁碟只剩 ${free} GB，滿了就不能再改資料。`,
    cert && (Date.parse(cert) > Date.now() ? `網站的憑證 ${day(cert)} 到期，之後同事會打不開。` : `網站的憑證 ${day(cert)} 已經到期。`),
  ].filter((x) => typeof x === 'string')
  if (hidden || !list.length) return null
  return (
    <p className="banner" role="status">
      <span>{list.join('')}請維護主機的人執行 <code>sudo tabloom status</code> 看原因。只有管理員看得到這則提醒。</span>
      <button className="link" onClick={() => setHidden(true)}>先收起來</button>
    </p>
  )
}
