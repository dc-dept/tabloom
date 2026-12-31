import { useCallback, useEffect, useState } from 'react'
import { SECRECY, type MyOrder, type Order, type Orders as Waiting, type Secrecy } from '../../../shared/database/registry.ts'
import { SECRECY_HINT } from './AboutDialog.tsx'
import { account, type NewConnection } from '../api.ts'
import { ConnectionFields, names, noConnection } from './DatabaseDialogs.tsx'
import { useAction } from '../ui/dialogs.tsx'
import { ago } from './life.ts'
import { Dialog, Hint } from '../ui/ui.tsx'

// 正式站的資料庫由系統管理員配發：一般人依業務或部門申請，核准後自己就是負責人，不必知道主機與密碼。

/** 自己的申請到哪裡了，以及申請的表單。 */
export function OrderDialog({ onClose }: { onClose: () => void }) {
  return <Dialog title="申請資料庫" onClose={onClose}><OrderForm /><div className="actions"><button onClick={onClose}>關閉</button></div></Dialog>
}

export function OrderForm() {
  const [mine, setMine] = useState<MyOrder[] | null>(null)
  const [writing, setWriting] = useState(false)
  const [dept, setDept] = useState('')
  const [name, setName] = useState('')
  const [purpose, setPurpose] = useState('')
  const [secrecy, setSecrecy] = useState<Secrecy | ''>('')
  const load = useAction(async () => setMine(await account.myOrders()), () => {})
  useEffect(() => { load.run() }, [])
  const send = useAction(async () => {
    await account.order({ dept, name, purpose, secrecy: secrecy || null })
    setMine(await account.myOrders()); setWriting(false); setDept(''); setName(''); setPurpose(''); setSecrecy('')
  }, () => {})
  const drop = useAction(async (id: string) => { await account.dropOrder(id); setMine(await account.myOrders()) }, () => {})
  const again = (o: MyOrder) => { setDept(o.dept); setName(o.name); setPurpose(o.purpose); setSecrecy(o.secrecy ?? ''); setWriting(true) }
  if (load.error) return <p className="error" role="alert">{load.error}</p>
  if (!mine) return <p className="hint">正在讀取…</p>
  return (
    <div className="stack orders">
      {mine.map((o) => (
        <div key={o.id} className={o.state === 'refused' ? 'notice warn request' : 'notice request'} role="status">
          <p>{o.state === 'waiting' ? <>「{o.name}」已經送出，等系統管理員核准。核准後會出現在你的資料庫清單。</> : <>「{o.name}」沒有核准{o.reply ? `：${o.reply}` : '。'}</>}</p>
          <div className="actions">
            <button type="button" className="link" disabled={drop.busy} onClick={() => drop.run(o.id)}>{o.state === 'waiting' ? '收回申請' : '知道了'}</button>
            <button type="button" className="link" onClick={() => again(o)}>{o.state === 'waiting' ? '修改內容' : '再申請一次'}</button>
          </div>
        </div>
      ))}
      {drop.error && <p className="error" role="alert">{drop.error}</p>}
      {mine.length > 0 && !writing ? <p><button type="button" className="link" onClick={() => setWriting(true)}>再申請另一個</button></p> : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); send.run() }}>
          <Hint>一個業務申請一個就好。同一個資料庫裡可以放很多張表，表格之間才能互相連結。</Hint>
          <label>哪個部門<input autoFocus required maxLength={60} value={dept} placeholder="例如：總務部" onChange={(e) => setDept(e.target.value)} /></label>
          <label>哪個業務<input required maxLength={60} value={name} placeholder="例如：設備管理" onChange={(e) => setName(e.target.value)} /></label>
          <label>要用來做什麼<textarea required rows={2} maxLength={500} value={purpose} placeholder="例如：記錄設備借用與保養，部門 12 個人會用" onChange={(e) => setPurpose(e.target.value)} /></label>
          <label>機密等級
            <select value={secrecy} onChange={(e) => setSecrecy(e.target.value as Secrecy | '')}>
              <option value="">還不確定</option>
              {Object.entries(SECRECY).map(([k, label]) => <option key={k} value={k}>{label}：{SECRECY_HINT[k as Secrecy]}</option>)}
            </select>
          </label>
          {send.error && <p className="error" role="alert">{send.error}</p>}
          <div className="actions"><button className="primary" disabled={send.busy}>{send.busy ? '送出中…' : '送出申請'}</button></div>
        </form>
      )}
    </div>
  )
}

/** 有人在等時，系統管理員不必打開平台總覽也看得到。 */
export function OrdersNotice({ onOpen }: { onOpen: () => void }) {
  const [n, setN] = useState(0)
  useEffect(() => {
    const look = () => { if (!document.hidden) account.orders().then((r) => setN(r.orders.length), () => {}) }
    look()
    const timer = setInterval(look, 300_000)
    document.addEventListener('visibilitychange', look)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', look) }
  }, [])
  return n ? <p className="banner" role="status"><span>有 {n} 件資料庫的申請等你決定。</span><button className="link" onClick={onOpen}>去看申請</button></p> : null
}

/** 平台總覽最上面：核准或不核准。 */
export function OrderRequests({ onDone }: { onDone: () => Promise<void> }) {
  const [data, setData] = useState<Waiting | null>(null)
  const [message, setMessage] = useState('')
  const load = useCallback(() => account.orders().then(setData), [])
  useEffect(() => { void load().catch(() => {}) }, [load])
  if (!data || (!data.orders.length && !message)) return null
  return (
    <section className="requests" aria-label="申請資料庫的人">
      {data.orders.length > 0 && <h2>{data.orders.length} 件申請等你決定</h2>}
      {message && <p className="notice" role="status">{message}</p>}
      {data.orders.map((o) => <OrderCard key={o.id} order={o} auto={data.auto} onDone={async (text) => { setMessage(text); await load(); await onDone() }} />)}
    </section>
  )
}

function OrderCard({ order: o, auto, onDone }: { order: Order; auto: boolean; onDone: (message: string) => Promise<void> }) {
  const [step, setStep] = useState<'' | 'connect' | 'refuse'>('')
  const [reply, setReply] = useState('')
  const [connection, setConnection] = useState<NewConnection>(noConnection)
  const run = useAction(async () => {
    if (step === 'refuse') { await account.refuseOrder(o.id, reply); return onDone(`已經回覆 ${o.email}。`) }
    await account.approveOrder(o.id, step === 'connect' ? connection : undefined)
    await onDone(`「${o.name}」已經配發給 ${o.email}，他重新整理就看得到。`)
  }, () => {})
  return (
    <form className="notice request" aria-label={`申請「${o.name}」`} autoComplete="off" onSubmit={(e) => { e.preventDefault(); if (step || auto) run.run(); else setStep('connect') }}>
      <p><strong>{o.name}</strong>（{o.dept}）：{o.purpose}</p>
      <p className="hint">{o.email}，{ago(o.at)}申請。機密等級：{o.secrecy ? SECRECY[o.secrecy] : '還不確定'}</p>
      {o.owns.length > 0 && <p>他已經負責{names(o.owns)}，也許可以放在一起。</p>}
      {o.alike.length > 0 && <p>名稱相近的已經有：{o.alike.map((d) => `「${d.name}」（${d.manager}）`).join('、')}。</p>}
      {step === 'connect' && <>
        <Hint>請資料庫管理者先建好一個空的資料庫。帳號要能建立表格，也要有 CREATEROLE，才能替同事設定權限。</Hint>
        <ConnectionFields value={connection} onChange={setConnection} />
      </>}
      {step === 'refuse' && <label>告訴他原因（可以不寫）<input autoFocus maxLength={500} value={reply} placeholder="例如：總務部已經有了，請找小王加你進去" onChange={(e) => setReply(e.target.value)} /></label>}
      {run.error && <p className="error" role="alert">{run.error}</p>}
      <div className="actions">
        {step ? <button type="button" disabled={run.busy} onClick={() => setStep('')}>返回</button> : <button type="button" disabled={run.busy} onClick={() => setStep('refuse')}>不核准</button>}
        <button className="primary" disabled={run.busy}>{step === 'refuse' ? '不核准並回覆' : run.busy ? '建立中，請稍候…' : auto ? '核准並建立' : step ? '配發給他' : '核准，填寫連線'}</button>
      </div>
    </form>
  )
}
