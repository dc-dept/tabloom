import { useEffect, useState } from 'react'
import { CLICKS, SCREENS, TASKS, WHO, type UsageReport, type UsageRow, type Who } from '../../shared/usage.ts'
import { account } from './api.ts'
import { useAction } from './dialogs.tsx'
import { Dialog } from './ui.tsx'
import { currentScreen, send } from './usage.ts'

/** 任何人都能寫；管理員在「使用狀況」看到。 */
export function FeedbackDialog({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState('')
  const [named, setNamed] = useState(false)
  const [sent, setSent] = useState(false)
  // 對話框打開時還停在原本的畫面。
  const [screen] = useState(() => currentScreen() || 'grid')
  const { error, busy, run } = useAction(async () => { await account.sendFeedback(text, screen, named); setSent(true) }, () => {})
  if (sent) {
    return (
      <Dialog title="收到了，謝謝" onClose={onClose}>
        <p>負責 tabloom 的管理員會看到你的意見。</p>
        <div className="actions"><button className="primary" autoFocus onClick={onClose}>關閉</button></div>
      </Dialog>
    )
  }
  return (
    <Dialog title="給意見" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <label>哪裡不好用，或希望多什麼？
          <textarea autoFocus rows={4} maxLength={2000} value={text} placeholder="例如：我想把到期的設備印成一張清單" onChange={(e) => setText(e.target.value)} /></label>
        <label className="toggle"><input type="checkbox" checked={named} onChange={(e) => setNamed(e.target.checked)} />附上我的 email，方便回覆我</label>
        <p className="hint">沒有勾選就不會記下是誰寫的。</p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={busy || !text.trim()}>送出</button></div>
      </form>
    </Dialog>
  )
}

const minutes = (seconds: number) => (seconds < 60 ? `${seconds} 秒` : `${Math.round(seconds / 60).toLocaleString()} 分鐘`)

/** 資料有沒有人維護、有沒有人來查，比點了幾下更重要，所以放在最前面。 */
export function UsageDialog({ onClose }: { onClose: () => void }) {
  const [report, setReport] = useState<UsageReport | null>(null)
  const [error, setError] = useState('')
  const [who, setWho] = useState<Who | ''>('')
  // 先送出自己剛才的操作，數字才對得起來。
  const load = () => send().then(account.usage).then(setReport, (e: Error) => setError(e.message))
  useEffect(() => { void load() }, [])
  const rows = (report?.rows ?? []).filter((r) => !who || r.who === who)
  const sum = (event: string, key: 'n' | 'seconds' | 'week' | 'before' = 'n') => rows.filter((r: UsageRow) => r.event === event).reduce((n, r) => n + r[key], 0)
  const tasks = Object.entries(TASKS).map(([key, label]) => ({ label, open: sum(`open.${key}`), done: sum(`done.${key}`), fail: sum(`fail.${key}`) })).filter((t) => t.open || t.done || t.fail)
  const screens = Object.entries(SCREENS).map(([key, label]) => ({ label, n: sum(`screen.${key}`), seconds: sum(`screen.${key}`, 'seconds') })).filter((s) => s.n).toSorted((a, b) => b.seconds - a.seconds)
  const clicks = Object.entries(CLICKS).map(([key, label]) => ({ label, n: sum(`click.${key}`) })).filter((c) => c.n).toSorted((a, b) => b.n - a.n)

  return (
    <Dialog wide title="使用狀況" onClose={onClose}>
      <p className="hint">最近 30 天。只統計功能用了幾次、停留多久，不記是誰、也不記資料內容。人很少時，仍然可能猜得出是誰。</p>
      {error && <p className="error" role="alert">{error}</p>}
      {report && (
        <div className="usage">
          <section>
            <h3>同事的意見{report.feedback.length > 0 && `（${report.feedback.length}）`}</h3>
            {report.feedback.length ? (
              <ul>{report.feedback.map((f) => (
                <li key={f.id}><p>{f.text}</p>
                  <small className="hint">{new Date(f.at).toLocaleDateString('zh-TW')}，在「{SCREENS[f.screen] ?? f.screen}」{f.email && `，${f.email}`}
                    <button className="link" onClick={() => account.settleFeedback(f.id).then(load, (e: Error) => setError(e.message))}>處理好了</button></small></li>
              ))}</ul>
            ) : <p className="hint">還沒有。每個人都能按左下角自己的 email，選「給意見」寫下來。</p>}
          </section>
          <label>哪一類使用者
            <select value={who} onChange={(e) => setWho(e.target.value as Who | '')}>
              <option value="">所有人</option>{Object.entries(WHO).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select></label>
          <section>
            <h3>資料有沒有人維護、有沒有人來查</h3>
            <table><thead><tr><th /><th>最近 7 天</th><th>再前 7 天</th></tr></thead><tbody>
              {[['更新資料', 'done.change'], ['搜尋', 'done.search'], ['打開表格', 'screen.grid']].map(([label, event]) => <tr key={event}><th>{label}</th><td>{sum(event!, 'week')}</td><td>{sum(event!, 'before')}</td></tr>)}
            </tbody></table>
          </section>
          {tasks.length > 0 && <section>
            <h3>打開後有沒有做完</h3>
            <table><thead><tr><th /><th>打開</th><th>做完</th><th>出現錯誤</th></tr></thead><tbody>
              {tasks.map((t) => <tr key={t.label}><th>{t.label}</th><td>{t.open}</td><td>{t.done}</td><td>{t.fail}</td></tr>)}
            </tbody></table>
          </section>}
          {screens.length > 0 && <section>
            <h3>每個畫面停留多久</h3>
            <table><thead><tr><th /><th>打開幾次</th><th>總共</th><th>平均一次</th></tr></thead><tbody>
              {screens.map((s) => <tr key={s.label}><th>{s.label}</th><td>{s.n}</td><td>{minutes(s.seconds)}</td><td>{minutes(Math.round(s.seconds / s.n))}</td></tr>)}
            </tbody></table>
          </section>}
          {clicks.length > 0 && <section>
            <h3>按了幾次</h3>
            <table><tbody>{clicks.map((c) => <tr key={c.label}><th>{c.label}</th><td>{c.n}</td></tr>)}</tbody></table>
          </section>}
        </div>
      )}
      <div className="actions"><button onClick={onClose}>關閉</button></div>
    </Dialog>
  )
}
