import { useEffect, useRef, useState } from 'react'
import { CHECK_EVERY, NEVER, canKeep, type Care, type Quiet, type Table } from '../../../shared/types.ts'
import { CHANGED, useApi, type DatabaseApi } from '../api.ts'
import { ago } from '../database/life.ts'
import { useSide } from '../ui/phone.ts'
import { useAction } from '../ui/dialogs.tsx'
import { Dialog, Hint, Popover } from '../ui/ui.tsx'

const day = new Intl.DateTimeFormat('zh-TW', { dateStyle: 'medium' })
/** 同一年的不寫年，標題那一排才放得下。 */
const when = (at: string) => { const d = new Date(at); return d.getFullYear() === new Date().getFullYear() ? `${d.getMonth() + 1}月${d.getDate()}日` : day.format(d) }
/** 昨天半夜改的是「昨天」，不是「今天」。 */
export const since = (at: string) => { const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000); return days <= 0 ? '今天' : days === 1 ? '昨天' : days < 60 ? `${days} 天前` : ago(at) }
const short = (email: string) => email.split('@')[0]!

/** 上次確認到現在有沒有超過約定的時間；還沒確認過也算。 */
export const isStale = ({ check }: Table) => !!check && check.every !== NEVER && (check.at === null || Date.parse(check.at) + check.every * 86_400_000 <= Date.now())

/** 以前常常在改、現在停下來，而且由我負責的表格。 */
export function useQuiet(api: DatabaseApi | null, tables: Table[] | undefined) {
  const [quiet, setQuiet] = useState<Quiet[]>([])
  useEffect(() => {
    if (!api || !tables?.some(canKeep)) return setQuiet([])
    let live = true, timer: ReturnType<typeof setTimeout>
    const load = () => { api.quiet().then((q) => { if (live) setQuiet(q) }, () => {}) }
    load()
    // 有人改了就不必再問；原本就沒有要問的，改了也不會多出來。
    const soon = () => { clearTimeout(timer); if (quiet.length) timer = setTimeout(load, 1000) }
    addEventListener(CHANGED, soon)
    return () => { live = false; clearTimeout(timer); removeEventListener(CHANGED, soon) }
  }, [api, tables, quiet.length])
  return quiet
}

/** 誰負責、最後一次修改的時間；同事改了、自己改了都會跟著變。今天已經有人改過就不必再問。 */
function useCare(table: Table, version: number) {
  const api = useApi()
  const [care, setCare] = useState<Care | null>(null)
  const today = !!care?.at && since(care.at) === '今天'
  useEffect(() => {
    let live = true, timer: ReturnType<typeof setTimeout>
    const load = () => { api.care(table.name).then((c) => { if (live) setCare(c) }, () => {}) }
    const soon = () => { clearTimeout(timer); if (!today) timer = setTimeout(load, 1000) }
    if (!today) load()
    addEventListener(CHANGED, soon)
    return () => { live = false; clearTimeout(timer); removeEventListener(CHANGED, soon) }
  }, [api, table, version, today])
  // 換人負責之後，今天改過的也要重讀。
  const who = table.check?.who, before = useRef(who)
  useEffect(() => { if (before.current !== who) { before.current = who; api.care(table.name).then(setCare, () => {}) } }, [api, table.name, who])
  return care
}

/** 表名旁邊的一句：誰負責、多久前更新、哪一天確認過。來查的人看了就知道能不能信、要問誰；維護的人按了可以改。 */
export function CheckedOn({ table, version, onEdit }: { table: Table; version: number; onEdit: (() => void) | null }) {
  const care = useCare(table, version), { check } = table, [asking, setAsking] = useState(false)
  if (!care) return null
  const stale = isStale(table)
  const text = (
    <>
      {care.left === 'nobody' ? <span>負責人的帳號停用了</span> : <span>{care.left && '先由'}{care.mine ? '你' : `${short(care.who)} `}負責</span>}
      {care.at && <span className={Date.now() - Date.parse(care.at) < 30 * 86_400_000 ? 'since' : undefined}>{since(care.at)}{care.outside && '在這裡'}更新</span>}
      {check && check.every !== NEVER && (!check.by ? stale && <span>還沒確認過內容</span>
        : stale ? <span>上次確認是 {when(check.at!)}，可能不是最新的</span> : <span>✓ <span className="day">{when(check.at!)}</span>{check.by === care.who ? '' : ` ${short(check.by)}`} 確認過</span>)}
    </>
  )
  const more = [care.left === 'keeper' ? `原本負責的人離開了，先由 ${care.who} 負責` : `由 ${care.who} 負責`, care.at && `最後一次修改：${day.format(new Date(care.at))}`, care.made && `由 ${short(care.made.by)} 的程式「${care.made.program}」建立`, care.outside && '其他程式直接寫入的不算在內', check && check.every !== NEVER && `${CHECK_EVERY[check.every]}確認一次`].filter(Boolean).join('\n')
  return onEdit
    ? <button type="button" className="checked-on" data-stale={stale} title={`${more}\n按一下可以換人負責、改多久確認一次`} onClick={onEdit}>{text}</button>
    // 來查的人按了，就看得到要找誰、怎麼聯絡。
    : <span className="anchor"><button type="button" className="checked-on" data-stale={stale} aria-expanded={asking} title={more} onClick={() => setAsking(!asking)}>{text}</button>
      {asking && <Popover className="menu" onClose={() => setAsking(false)}><p className="note"><strong>有問題找誰</strong><br />{care.left === 'nobody' ? '負責人的帳號停用了，請問資料庫的管理者' : <a href={`mailto:${care.who}`}>{care.who}</a>}</p></Popover>}</span>
}

/** 以前常常在改、現在停下來的表格，問負責的人一次；兩個按鈕都會記住，不會一直問。 */
export function QuietNote({ table, quiet, me, onDone }: { table: Table; quiet: Quiet; me: string; onDone: (text: string) => Promise<void> }) {
  const api = useApi()
  const answer = useAction(async (every: number) => {
    await api.saveCheck(table.name, { every, who: me })
    await onDone(every === NEVER ? '好，這張表以後不再問' : `謝謝，大家會看到你今天確認過。之後${CHECK_EVERY[every]}再請你看一次`)
  }, () => {})
  return (
    <p className="banner" role="status">「{table.name}」以前常常更新，現在 {quiet.days} 天沒有人改了。內容還對嗎？有舊的直接改。
      <button className="primary" disabled={answer.busy} onClick={() => answer.run(quiet.every)}>內容都對</button>
      <button className="link" disabled={answer.busy} onClick={() => answer.run(NEVER)}>很少改，不用再問</button>{answer.error && <span className="error" role="alert">{answer.error}</span>}</p>
  )
}

/** 由誰負責、多久確認一次。 */
export function CheckDialog({ table, me, onRecent, onSign, onClose, onDone }: { table: Table; me: string; /** 看到「今天更新」就按進來的人，要看的是改了什麼。 */ onRecent?: (() => void) | undefined; /** 想說「先別用」的人會先按這裡。 */ onSign: () => void; onClose: () => void; onDone: (text: string) => Promise<void> }) {
  const api = useApi()
  const { check } = table, side = useSide()
  const [every, setEvery] = useState(check?.every ?? 90)
  const [picked, setWho] = useState(check?.who)
  const [people, setPeople] = useState<string[]>([]), [now, setNow] = useState<string>()
  // 還沒約定過的，先選表名旁邊寫的那一位；他現在不能改這張表的話就選自己。
  useEffect(() => { void Promise.all([api.checkers(table.name), api.care(table.name)]).then(([all, care]) => { setPeople(all); if (all.includes(care.who)) setNow(care.who) }, () => {}) }, [api, table.name])
  const who = picked ?? now ?? me
  const save = useAction(async () => {
    await api.saveCheck(table.name, { every, who })
    await onDone(every === NEVER ? `改由${who === me ? '你' : ` ${short(who)} `}負責` : who === me ? `設定好了。${day.format(new Date((check?.at ? Date.parse(check.at) : Date.now()) + every * 86_400_000))}${side}會出現「提醒」，請你再看一次` : `改由 ${short(who)} 負責、${CHECK_EVERY[every]}提醒 ${short(who)} 確認內容`)
  }, onClose)
  return (
    <Dialog use="check" title={`「${table.name}」由誰負責`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); save.run() }}>
        <button type="button" className="sign-way" onClick={onSign}>⚑ 先別引用？在表上貼告示</button>
        {onRecent && <button type="button" className="sign-way" onClick={onRecent}>↺ 看最近改了什麼</button>}
        <Hint>來查的人在表名旁邊看得到要問誰、哪一天確認過。到期時請負責的人看一遍，沒問題就按一下。</Hint>
        <label>{who === me ? '多久提醒我確認一次' : `多久提醒 ${short(who)} 確認一次`}<select value={every} onChange={(e) => setEvery(Number(e.target.value))}>{Object.entries(CHECK_EVERY).map(([days, text]) => <option key={days} value={days}>{text}</option>)}<option value={NEVER}>不用，這張表很少改</option></select></label>
        <label>誰負責<select value={who} onChange={(e) => setWho(e.target.value)}>{[...new Set([me, who, ...people])].map((p) => <option key={p} value={p}>{p === me ? `我（${short(p)}）` : p}</option>)}</select></label>
        {!check?.at && who === me && every !== NEVER && <Hint>按下後，今天就算確認過一次。</Hint>}
        {save.error && <p className="error" role="alert">{save.error}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>取消</button>
          <button className="primary" disabled={save.busy}>儲存</button>
        </div>
      </form>
    </Dialog>
  )
}
