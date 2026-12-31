import { useEffect, useRef, useState } from 'react'
import { ACTIONS, FEW, POLICY_RANGE, SECRECY, SPEED, STATES, URGENT, type Policy, type Registry, type RegistryRow, type Risk, type RiskCode } from '../../../shared/database/registry.ts'
import { account } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { HOME } from './hosted.ts'
import { OrderRequests } from '../database/Orders.tsx'
import { Success } from './Success.tsx'
import { ago, day, howLong, questionText, sizeText } from '../database/life.ts'
import { copyToClipboard, Dialog, Hint } from '../ui/ui.tsx'

/** 每一種狀況：怎麼說、該怎麼辦。message 是可以直接傳給負責人的話，ask 用幾個字說這段話要他做什麼。 */
const RISKS: Record<RiskCode, { label: (r: Risk, d: RegistryRow) => string; todo: string | ((d: RegistryRow) => string); ask?: string; message?: (d: RegistryRow, r: Risk) => string }> = {
  down: { label: (r) => `${ago(r.at!)}開始連不上：${r.text}`, todo: '請資料庫管理者確認資料庫有沒有在執行、帳號密碼有沒有換。' },
  ownerGone: { label: (_, d) => `負責人 ${d.manager} 的帳號已經停用，可能離職了`, todo: (d) => d.deputyReady ? `代理人 ${d.deputy} 可以接手，他打開 tabloom 時就會被問。接手之前，沒有人能管理權限，也沒有人能決定停用或刪除。` : '沒有代理人可以接手，所以沒有人能管理權限，也沒有人能決定停用或刪除。先到「使用者」恢復他的帳號，請他把資料庫交給別人，再停用他的帳號。',
    ask: '請代理人接手', message: (d) => `「${d.name}」的負責人（${d.manager}）帳號已經停用。你是代理人，請打開 tabloom，最上面就會問你要不要接手。` },
  connections: { label: (r) => `資料庫伺服器的連線快用完了（${r.text}）`, todo: '請資料庫管理者看是誰佔用連線，或提高上限。用完時大家都會打不開。' },
  superuser: { label: () => '用資料庫的超級使用者帳號連線', todo: '權限比需要的大得多，外洩時整台伺服器都有危險。請負責人換成一般帳號，做法在 README。', ask: '請他換帳號', message: (d) => `「${d.name}」現在用資料庫的超級使用者帳號連線，權限太大。請找資料庫管理者準備一個一般帳號，再到資料庫名稱旁「⋯」裡的「更換我的資料庫帳號」換掉。` },
  question: { label: (_, d) => questionText({ name: d.name, question: d.question!, since: d.usedAt ?? d.stateAt }), todo: '由負責人決定；他打開 tabloom 時就會被問。', ask: '請他決定', message: (d) => `${questionText({ name: d.name, question: d.question!, since: d.usedAt ?? d.stateAt })}打開 tabloom，最上面就會問你。` },
  noDeputy: { label: (_, d) => `代理人 ${d.deputy} 已經不能使用`, todo: '負責人請假或離職時，沒有人能接手。', ask: '請他換代理人', message: (d) => `「${d.name}」的代理人已經不能使用，你不在時沒有人能處理。請到資料庫名稱旁「⋯」裡的「關於、停用這個資料庫」換一位。` },
  noAbout: { label: (r) => `還沒有填：${r.text}`, todo: '少了這些，出事或負責人不在時，不知道該怎麼處理。', ask: '請他補填', message: (d, r) => `「${d.name}」還沒有填${r.text}。請到資料庫名稱旁「⋯」裡的「關於、停用這個資料庫」填寫，一分鐘就好。` },
  drafts: { label: (r) => `${r.n} 張草稿放了三個星期以上，還沒變成正式`, todo: '負責人打開 tabloom 會看到是哪幾張，由他決定變成正式、交給別人或刪除。', ask: '請他決定草稿', message: (d, r) => `「${d.name}」有 ${r.n} 張草稿放了三個星期以上，大家都還看不到。請打開 tabloom，在「要處理的」決定要變成正式、交給別人，還是刪除。` },
  leavers: { label: (r) => `${r.n} 個已經停用的使用者還是成員`, todo: '他們已經登入不了；確認資料有人接手之後，請負責人移除。', ask: '請他移除成員', message: (d, r) => `「${d.name}」還有 ${r.n} 個已經停用的成員。確認他們負責的資料有人接手後，請到「邀請同事、設定權限」移除。` },
  staleKeys: { label: (r) => `${r.n} 把金鑰超過 90 天沒有使用`, todo: '沒在用的金鑰留著，外洩了也不會有人發現。', ask: '請他檢查金鑰', message: (d, r) => `「${d.name}」有 ${r.n} 把金鑰超過 90 天沒有使用。不需要的話，請到「給其他程式或 AI 使用」刪除。` },
  secretOut: { label: (r) => `機密資料開放給 ${r.n} 個程式或金鑰`, todo: '確認每一個都還需要，而且只看得到需要的表格。', ask: '請他確認開放對象', message: (d, r) => `「${d.name}」是機密資料，現在開放給 ${r.n} 個程式或金鑰。請到「給其他程式或 AI 使用」確認每一個都還需要。` },
  outside: { label: (r) => `${ago(r.at!)}有別的程式直接寫入，沒有經過 tabloom`, todo: '這些修改不會留下紀錄，停用也擋不住。確認是預期中的程式。', ask: '問他是哪個程式', message: (d) => `「${d.name}」最近有別的程式直接寫入資料庫，沒有經過 tabloom。你知道是哪一個程式嗎？` },
  exports: { label: (r) => `最近 30 天有 ${r.n} 次大量下載，共 ${r.text} 筆`, todo: '負責人在「關於、停用這個資料庫」看得到是誰下載的。', ask: '請他確認下載', message: (d, r) => `「${d.name}」最近 30 天有 ${r.n} 次大量下載。請到資料庫名稱旁「⋯」裡的「關於、停用這個資料庫」看是誰下載的，確認沒有問題。` },
}

const percent = (n: number) => `${(Math.floor(n * 1000) / 10).toLocaleString('zh-TW')}%`
const msText = (ms: number | null) => (ms === null ? '超過 10 秒' : `${ms / 1000} 秒內`)
const DAY = 86_400_000
const linkOf = (d: RegistryRow) => `${HOME}#${encodeURIComponent(d.id)}`

/** 備份與還原演練有沒有問題；沒有真的還原過，就不知道備份能不能用。 */
function backupProblems({ backup, policy }: Registry) {
  return [
    backup.by === 'host' && (backup.failed || !backup.last || Date.parse(backup.last) < Date.now() - 2 * DAY) && { text: backup.last ? `最近一次成功的備份是${ago(backup.last)}` : '還沒有成功備份過', todo: '請維護主機的人執行 sudo tabloom status 看原因。' },
    (!backup.drill || Date.parse(backup.drill) < Date.now() - policy.drill * DAY) && { text: backup.drill ? `上一次還原備份的紀錄是${ago(backup.drill)}` : '這裡沒有實際還原過備份的紀錄', todo: `沒有還原過，就不知道備份能不能用。${backup.by === 'host' ? '主機每週會自動做一次；要馬上確認，請維護主機的人執行 sudo tabloom drill。' : '先問資料庫管理者有沒有做過；做過就到下面的「備份與還原」記下來，沒有就請他還原到另一個地方確認。'}` },
  ].filter((x) => !!x)
}

/** 系統管理員看整個平台：每個資料庫由誰負責、有什麼要處理、平台好不好用。看不到表格與內容。 */
export function Platform({ onClose, onUsers }: { onClose: () => void; onUsers: () => void }) {
  const [data, setData] = useState<Registry | null>(null)
  const [error, setError] = useState('')
  const [only, setOnly] = useState('')
  const [dept, setDept] = useState('')
  const [text, setText] = useState('')
  const [sort, setSort] = useState('')
  const [modal, setModal] = useState<'policy' | 'drill' | null>(null)
  const load = () => account.registry().then((r) => { setData(r); setError('') }, (e: Error) => setError(e.message))
  const check = useAction(async () => { await account.checkRegistry(); await load() }, () => {})
  useEffect(() => { void load() }, [])
  const checked = data?.databases.map((d) => d.checkedAt).filter((t) => t !== null).toSorted().at(-1)
  // 剛剛才改好的事，打開就要看得到，不能還是一小時前的數字。
  const again = useRef(false)
  useEffect(() => { if (checked && !again.current) { again.current = true; if (Date.now() - Date.parse(checked) > 60_000) check.run() } }, [checked])

  const weight = (d: RegistryRow) => Math.min(...d.risks.map((r) => { const n = URGENT.indexOf(r.code); return n < 0 ? URGENT.length : n }), URGENT.length + 1)
  const shown = data?.databases
    .filter((d) => (!only || (only === 'risk' ? d.risks.length > 0 : d.state === only)) && (!dept || d.dept === dept) && [d.name, d.manager, d.deputy ?? '', d.dept, d.purpose, d.region ?? ''].some((t) => t.toLowerCase().includes(text.trim().toLowerCase())))
    .toSorted((a, b) => (sort === 'size' ? (b.size ?? 0) + b.stored - (a.size ?? 0) - a.stored : sort === 'idle' ? (a.usedAt ?? a.stateAt).localeCompare(b.usedAt ?? b.stateAt) : 0) || weight(a) - weight(b) || b.risks.length - a.risks.length || a.name.localeCompare(b.name, 'zh-TW')) ?? []
  const depts = [...new Set(data?.databases.map((d) => d.dept).filter(Boolean))].toSorted((a, b) => a.localeCompare(b, 'zh-TW'))
  const problems = data ? backupProblems(data) : []
  const urgent = data?.databases.filter((d) => d.risks.some((r) => URGENT.includes(r.code))).length ?? 0

  return (
    <section className="platform" aria-label="平台總覽">
      <header>
        <h1>平台總覽</h1>
        <button disabled={check.busy} onClick={() => check.run()}>{check.busy ? '檢查中…' : '重新檢查'}</button>
        {checked && <span className="hint">{new Date(checked).toLocaleTimeString('zh-TW', { hour: 'numeric', minute: '2-digit' })} 查的</span>}
        <button className="icon" aria-label="關閉" onClick={onClose}>✕</button>
      </header>
      <Hint>只有系統管理員看得到。這裡看得到由誰負責與用了多少，看不到表格的內容。每小時檢查一次，打開時也會。</Hint>
      {(error || check.error) && <p className="error" role="alert">{error || check.error}</p>}
      <OrderRequests onDone={load} />
      {data && (
        <>
          <ul className="vitals">
            <li><b>{data.databases.length}</b>個資料庫<small className="hint">{data.databases.some((d) => d.state !== 'active') ? `${data.databases.filter((d) => d.state !== 'active').length} 個已停用或封存` : '都在使用中'}</small></li>
            <li data-bad={urgent > 0}><b>{urgent}</b>個要先處理<small className="hint">連不上、沒有人負責，或權限太大</small></li>
            <li><b>{sizeText(data.databases.reduce((n, d) => n + (d.size ?? 0), 0))}</b>總共的大小<small className="hint">另外 tabloom 的紀錄、設定、圖片與附件 {sizeText(data.settingsSize)}</small></li>
            <li><b>{data.people.active}</b>個帳號<small className="hint">其中 {data.people.admins} 位是系統管理員</small></li>
            <li data-bad={data.health.up !== null && data.health.up < 0.99}><b>{data.health.up === null ? '—' : percent(data.health.up)}</b>最近 7 天正常執行的時間<small className="hint">{data.health.up === null ? '執行滿兩小時才開始算' : '每分鐘記一次 tabloom 有沒有在執行'}</small></li>
          </ul>
          {problems.length > 0 && <ul className="notice warn">{problems.map((p) => <li key={p.text}><b>{p.text}。</b>{p.todo}</li>)}</ul>}

          <Success data={data.success} />

          <section aria-label="每個資料庫">
            <div className="platform-tools">
              <h2>每個資料庫</h2>
              <select aria-label="只看哪些" value={only} onChange={(e) => setOnly(e.target.value)}>
                <option value="">全部</option><option value="risk">有事要處理的</option><option value="active">使用中</option><option value="readonly">已停用</option><option value="archived">已封存</option>
              </select>
              {depts.length > 1 && <select aria-label="哪個部門" value={dept} onChange={(e) => setDept(e.target.value)}><option value="">每個部門</option>{depts.map((x) => <option key={x}>{x}</option>)}</select>}
              <select aria-label="排列順序" value={sort} onChange={(e) => setSort(e.target.value)}><option value="">要先處理的在前</option><option value="idle">最久沒人用的在前</option><option value="size">最大的在前</option></select>
              <input type="search" aria-label="找資料庫" placeholder="找名稱、部門、用途或負責人" value={text} onChange={(e) => setText(e.target.value)} />
            </div>
            {!shown.length && <Hint>{data.databases.length ? '沒有符合的資料庫。' : '還沒有加入任何資料庫。'}</Hint>}
            <ul className="registry">{shown.map((d) => <Entry key={d.id} d={d} onUsers={onUsers} />)}</ul>
          </section>

          <section aria-label="快不快、有沒有出錯">
            <h2>快不快、有沒有出錯</h2>
            {data.health.speeds.length ? (
              <div className="scroll"><table><thead><tr><th>最近 7 天</th><th>次數</th><th>1 秒內完成</th><th>大多數（95%）</th><th>沒做成</th><th>狀況</th></tr></thead><tbody>
                {Object.entries(SPEED).map(([kind, label]) => { const s = data.health.speeds.find((x) => x.kind === kind); return s && (
                  <tr key={kind}><th>{label}</th><td>{s.n.toLocaleString()}</td><td>{percent(s.quick / s.n)}</td><td data-bad={kind !== 'load' && (s.p95 === null || s.p95 > 1000)}>{msText(s.p95)}</td><td data-bad={s.failed / s.n > 0.01}>{s.failed ? `${s.failed.toLocaleString()}（${percent(s.failed / s.n)}）` : '0'}</td><td>{s.failed / s.n > 0.01 ? '常出錯，請找維護 tabloom 的人' : kind !== 'load' && (s.p95 === null || s.p95 > 1000) ? '偏慢，請找維護 tabloom 的人' : '正常'}</td></tr>
                ) })}
              </tbody></table></div>
            ) : <Hint>還沒有紀錄。</Hint>}
            <Hint>「沒做成」只算系統的錯誤，不算填錯或沒有權限。原因在伺服器的紀錄裡，找使用者說的「編號」。</Hint>
          </section>

          <section aria-label="資料庫伺服器">
            <h2>資料庫伺服器</h2>
            <div className="scroll"><table><thead><tr><th>主機</th><th>版本</th><th>正在使用的連線</th><th>狀況</th><th>資料庫</th></tr></thead><tbody>
              {data.servers.map((s) => <tr key={s.host}><th>{s.host}</th><td>PostgreSQL {s.version}</td><td data-bad={s.used / s.max >= 0.8}>{s.used}，最多 {s.max}</td><td>{s.used / s.max >= 0.8 ? '快用完了，請找資料庫管理者' : '正常'}</td><td>{data.databases.filter((d) => d.where.startsWith(`${s.host}/`)).length} 個</td></tr>)}
            </tbody></table></div>
            <Hint>{data.databases.some((d) => !d.checkedAt) && `還有 ${data.databases.filter((d) => !d.checkedAt).length} 個資料庫沒有檢查到，按上面的「重新檢查」。`}磁碟空間、慢查詢與資料庫本身的備份，由資料庫管理者（管 PostgreSQL 的人）看。</Hint>
          </section>

          <section aria-label="備份與還原">
            <h2>備份與還原</h2>
            <p>{data.backup.by === 'host' ? (data.backup.last ? `最近一次備份：${day(data.backup.last)}。` : '還沒有成功備份過。') : data.backup.by === 'screen' ? '備份從左下角的「備份」下載。' : '備份由資料庫服務負責，tabloom 看不到有沒有成功，請向資料庫管理者確認。'}
              最近一次實際還原：{data.backup.drill ? `${day(data.backup.drill)}（${ago(data.backup.drill)}）` : '還沒有紀錄'}。</p>
            <p><button onClick={() => setModal('drill')}>記下一次還原演練</button></p>
          </section>

          <section aria-label="多久問一次">
            <h2>多久問一次</h2>
            <p>{howLongText(data.policy)}</p>
            <p><button onClick={() => setModal('policy')}>調整天數</button></p>
          </section>

          <section aria-label="最近的決定">
            <h2>最近的決定</h2>
            {data.events.length ? <ul className="log">{data.events.map((e) => <li key={e.id}><span>{e.name && `「${e.name}」`}{ACTIONS[e.action]}{e.note && `：${e.note}`}</span><small className="hint">{e.who}，{day(e.at)}</small></li>)}</ul> : <Hint>還沒有。停用、封存、刪除與移除連線都會記在這裡。</Hint>}
          </section>
          {modal === 'policy' && <PolicyDialog policy={data.policy} onClose={() => setModal(null)} onDone={load} />}
          {modal === 'drill' && <DrillDialog onClose={() => setModal(null)} onDone={load} />}
        </>
      )}
    </section>
  )
}

const howLongText = (p: Policy) => `超過 ${p.idle} 天沒有人用，就問負責人還要不要。停用滿 ${p.readonly} 天才能封存，封存滿 ${p.archived} 天才能刪除。每 ${p.drill} 天要實際還原一次備份。一張表超過 ${p.table} 天沒有人用，會先問負責它的人，${p.notice} 天沒有回答就收進封存區，隨時可以拿回來。系統不會自動停用資料庫，也不會自動刪除任何東西。`

function Entry({ d, onUsers }: { d: RegistryRow; onUsers: () => void }) {
  const [copied, setCopied] = useState<RiskCode | null>(null)
  const urgent = d.risks.some((r) => URGENT.includes(r.code))
  return (
    <li data-urgent={urgent || undefined}>
      <div className="who">
        <h3>{d.name}{d.state !== 'active' && <span className="chip" data-state={d.state}>{STATES[d.state]}</span>}</h3>
        <p className={d.purpose ? undefined : 'hint'}>{d.purpose || '沒有填用途'}</p>
        <p className="hint" title={d.where}>{d.dept && `${d.dept}，`}負責人 {d.manager}{d.deputy && `，代理人 ${d.deputy}`}{d.region && `，編號 ${d.region}`}</p>
      </div>
      <dl>
        <div><dt>最近使用</dt><dd>{d.usedAt ? ago(d.usedAt) : '沒有紀錄'}<small className="hint">{d.members} 個成員{d.members >= FEW && `，7 天內${d.weekly === null ? `不到 ${FEW} ` : ` ${d.weekly} `}人用過`}</small></dd></div>
        <div><dt>大小</dt><dd>{d.size === null ? '還沒檢查到' : sizeText(d.size)}{d.growth !== null && Math.abs(d.growth) >= 1024 * 1024 && <small className="hint">一個月{d.growth > 0 ? '多' : '少'}了 {sizeText(Math.abs(d.growth))}</small>}{d.tables !== null && <small className="hint">{d.tables} 張表</small>}{d.stored > 0 && <small className="hint">另有圖片與附件 {sizeText(d.stored)}</small>}</dd></div>
        <div><dt>機密等級</dt><dd>{d.secrecy ? SECRECY[d.secrecy] : '沒有填'}</dd></div>
        <div><dt>保留</dt><dd>{d.keep === 'forever' ? '長期' : d.keep === 'until' ? `到 ${d.keepUntil}` : d.keep === 'none' ? '沒有規定' : '沒有填'}</dd></div>
        {d.state !== 'active' && <div><dt>{STATES[d.state]}</dt><dd>{howLong(d.stateAt)}<small className="hint">{d.next && Date.parse(d.next) > Date.now() ? `${day(d.next)}起可以${d.state === 'readonly' ? '封存' : '刪除'}` : ''}</small></dd></div>}
      </dl>
      {d.risks.length > 0 && (
        <ul className="risks">{d.risks.map((r) => {
          const { label, todo, ask, message } = RISKS[r.code]
          // 負責人不在時，只有接手這件事有人能做。
          const to = d.managerActive ? d.manager : r.code === 'ownerGone' && d.deputyReady ? d.deputy : null
          return (
            <li key={r.code} data-urgent={URGENT.includes(r.code) || undefined}>
              <span>{label(r, d)}<small className="hint">{typeof todo === 'string' ? todo : todo(d)}</small>{copied === r.code && <small className="copied" role="status">已經複製，直接貼給 {to}：<br />{message!(d, r)}</small>}</span>
              {r.code === 'ownerGone' && !to && <button className="link" onClick={onUsers}>打開「使用者」</button>}
              {message && to && <button className="link" title={`傳給 ${to}`} onClick={() => { copyToClipboard(`${message(d, r)}\n${linkOf(d)}`); setCopied(r.code) }}>複製訊息：{ask}</button>}
            </li>
          )
        })}</ul>
      )}
    </li>
  )
}

function PolicyDialog({ policy, onClose, onDone }: { policy: Policy; onClose: () => void; onDone: () => Promise<void> }) {
  const [days, setDays] = useState(policy)
  const { error, busy, run } = useAction(async () => { await account.setPolicy(days); await onDone() }, onClose)
  const field = (key: keyof Policy, label: string) => (
    <label>{label}<input type="number" required min={POLICY_RANGE[key][0]} max={POLICY_RANGE[key][1]} value={days[key] || ''} onChange={(e) => setDays({ ...days, [key]: Number(e.target.value) })} /></label>
  )
  return (
    <Dialog title="調整天數" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <Hint>這些是參考值。公司有規定時，照公司的規定。</Hint>
        {field('idle', '幾天沒有人用，就問負責人還要不要')}
        {field('readonly', '停用幾天以後才能封存')}
        {field('archived', '封存幾天以後才能刪除')}
        {field('table', '一張表幾天沒有人用，就問負責它的人')}
        {field('notice', '問了幾天沒有回答，就把那張表收進封存區')}
        {field('drill', '幾天要實際還原一次備份')}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={busy}>儲存</button></div>
      </form>
    </Dialog>
  )
}

function DrillDialog({ onClose, onDone }: { onClose: () => void; onDone: () => Promise<void> }) {
  const [note, setNote] = useState('')
  const { error, busy, run } = useAction(async () => { await account.recordDrill(note); await onDone() }, onClose)
  return (
    <Dialog title="記下一次還原演練" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <p>把備份還原到<b>另一個</b>資料庫，打開來看資料對不對、最新的是哪一天，才算完成。這裡只是記下來，不會動到任何資料。</p>
        <label>結果<input autoFocus required maxLength={500} value={note} placeholder="例如：還原昨天的備份花了 20 分鐘，筆數都對" onChange={(e) => setNote(e.target.value)} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={busy || !note.trim()}>已經確認過，記下來</button></div>
      </form>
    </Dialog>
  )
}
