import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { canMask } from '../../../shared/access/mask.ts'
import { formulaDepends, type ColumnLimit, type Member, type Row, type Table } from '../../../shared/types.ts'
import { account, databaseApi } from '../api.ts'
import type { SeeAsk } from '../../../shared/ai/ask.ts'
import type { Graded } from '../../../shared/access/grades.ts'
import { useAction } from '../ui/dialogs.tsx'
import { closable, LimitDialog, savedLimit } from './LimitDialog.tsx'
import { Eye, SeenAs } from '../account/SeenAs.tsx'
import { asMember } from './Sharing.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'
import { GradedNote, GradePicks, useGrades, WhyNot } from './Grades.tsx'

/** 打開「誰看得到這一欄」；不是管理者、也不負責這張表時是 null。沒有指定哪一欄時先挑。 */
const Ask = createContext<((field?: string) => void) | null>(null)
export const useWhoSees = () => useContext(Ask)

/** 藏欄位有兩種：只是自己的畫面不列出來，或是真的不給某些人看。第一種的旁邊一定要有第二種的入口。 */
export function WhoSees({ db, owner, table, given, onGiven, onInvite, children }: { /** AI 幫他選好、要給誰看這張表。 */ given: SeeAsk | undefined; onGiven: () => void; db: string; owner: boolean; table: Table | null | undefined; onInvite: () => void; children: ReactNode }) {
  const [asked, setAsked] = useState<{ field: string | undefined } | null>(null)
  const can = !!table?.shares && closable(table).length > 0
  return (
    <Ask value={can ? (field) => setAsked({ field }) : null}>
      {children}
      {given && can && given.table === table.name && <WhoSeesDialog key={given.until} db={db} table={table} start={WHOLE} given={given} owner={owner} onInvite={() => { onGiven(); onInvite() }} onClose={onGiven} />}
      {asked && can && !given && <WhoSeesDialog db={db} table={table} start={asked.field} owner={owner} onInvite={() => { setAsked(null); onInvite() }} onClose={() => setAsked(null)} />}
    </Ask>
  )
}

/** 不是某一欄，是整張表。 */
const WHOLE = ' whole'
const SAYS = { show: '看得到', mask: '遮一部分', hide: '看不到' } as const
type As = keyof typeof SAYS

function WhoSeesDialog({ db, table, start, given, owner, onInvite, onClose }: { db: string; /** 管理者才能邀請；負責人只決定已經進來的人。 */ owner: boolean; table: Table; start: string | undefined; given?: SeeAsk; onInvite: () => void; onClose: () => void }) {
  const fields = closable(table)
  const [name, setName] = useState(start === WHOLE || fields.some((f) => f.name === start) ? start! : '')
  const field = fields.find((f) => f.name === name), whole = name === WHOLE
  const [members, setMembers] = useState<Member[] | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [error, setError] = useState('')
  const [picked, setPicked] = useState<Record<string, As>>({})
  const [last, setLast] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  /** 只給某一位看其中幾筆。 */
  const [some, setSome] = useState<Member | null>(null)
  const load = () => (owner ? account.members(db).then((m) => [...m.groups.map(asMember), ...m.members.filter((x) => !x.owner)]) : account.tablePeople(db, table.name).then((r) => r.members)).then(setMembers, (e: Error) => setError(e.message))
  useEffect(() => {
    void load()
    databaseApi(db).query(table.name, { match: 'all', filters: [], sorts: [], search: '', limit: 3, offset: 0 }).then((p) => setRows(p.rows), () => {})
  }, [db, table.name])

  useEffect(() => { if (given && members && !saved) setPicked((p) => (Object.keys(p).length ? p : Object.fromEntries(members.filter((m) => given.people.includes(m.email)).map((m) => [m.userId, 'show' as const])))) }, [given, members])

  const limitOf = (m: Member) => savedLimit(table, m.limits.find((l) => l.table === table.name))
  const was = (m: Member): As => (whole ? limitOf(m).hidden ? 'hide' : 'show' : limitOf(m).columns?.[name] ?? 'show')
  const now = (m: Member) => picked[m.userId] ?? was(m)
  const beyond = (m: Member) => m.limits.some((l) => l.table === table.name && l.beyond)
  /** 整張表都看不到、用自己的帳號，或正好用這一欄決定看得到哪幾筆的，不能在這裡改。 */
  const fixed = (m: Member) => (!m.access ? '用自己的資料庫帳號，由資料庫管理者決定' : beyond(m) ? '用你看不到的欄位決定看得到哪幾筆，要請管理者改' : whole ? '' : limitOf(m).hidden ? '整張表都看不到' : limitOf(m).filters.some((f) => f.field === name) ? '用這一欄決定看得到哪幾筆，所以要看得到' : null)
  const free = members?.filter((m) => !fixed(m)) ?? [], changed = free.filter((m) => now(m) !== was(m))
  /** 在這個群組擋不住的人：他們照另一列（別的群組或個別邀請），而那一列看得比較多。 */
  const RANK = { show: 0, mask: 1, hide: 2 } as const
  // 只說已經存好的：存了之後，同時在兩組的人可能改照這一組，那時就擋住了。
  const leaks = (m: Member) => (now(m) === 'show' || now(m) !== was(m) ? [] : (m.away ?? []).flatMap((a) => { const row = members?.find((x) => x.userId === a.follows); return !row || RANK[now(row)] < RANK[now(m)] ? [{ ...a, row }] : [] }))
  const pick = (list: Member[], as: As) => { setSaved(false); setPicked((p) => ({ ...p, ...Object.fromEntries(list.map((m) => [m.userId, as])) })); setLast(list[0]?.userId ?? null) }
  const save = useAction(async () => {
    // 一位一位存；中間有人沒存成，重新讀過就知道剩下誰。
    try {
      if (whole) for (const m of changed) await account.setLimit(db, m.userId, table.name, { match: 'all', filters: [], ...(now(m) === 'hide' && { hidden: true }) })
      else for (const m of changed) {
        const { columns = {}, ...rest } = limitOf(m), { [name]: _, ...others } = columns, as = now(m)
        const next: Record<string, ColumnLimit> = as === 'show' ? others : { ...others, [name]: as }
        await account.setLimit(db, m.userId, table.name, { ...rest, ...(Object.keys(next).length && { columns: next }) })
      }
      setSaved(true)
    } finally { await load(); setPicked({}) }
  }, () => {})

  const ways: As[] = field && canMask(field.kind) && table.primaryKey ? ['show', 'mask', 'hide'] : ['show', 'hide']
  // 畫出剛按的那一位；還沒按時畫看不到最多的那一位。
  const seen = free.find((m) => m.userId === last) ?? free.find((m) => now(m) !== 'show') ?? free[0]
  const follows = fields.filter((f) => f.formula && formulaDepends(table.fields, f.formula).has(name)).map((f) => `「${f.name}」`)
  const shut = free.filter((m) => now(m) === 'hide')
  if (some) return <LimitDialog only database={db} member={{ ...some, limits: some.limits.filter((l) => l.table === table.name) }} tables={[table]} onDone={async () => { await load(); setSaved(true) }} onClose={() => setSome(null)} />
  return (
    <Dialog wide title={whole ? `誰看得到「${table.name}」` : field ? `誰看得到「${name}」` : `「${table.name}」有什麼不給某些人看？`} onClose={onClose}>
      {!field && !whole ? (
<>
                  <div className="field-choices"><button type="button" onClick={() => setName(WHOLE)}><Eye as="show" /> <strong>整張表</strong></button>{fields.map((f) => <button type="button" key={f.name} onClick={() => setName(f.name)}><Eye as="show" /> {f.name}</button>)}</div>
          <GradeAsk table={table.name} />
          <WhyNot table={table.name} />
        </>
      ) : error ? <p className="error" role="alert">{error}</p> : !members ? <p className="hint">正在讀取誰看得到…</p> : !members.length ? (
        <>
          <p>{owner ? '還沒有別人看得到，現在只有你自己。' : '這個資料庫現在只有你和管理者。要加人進來，請找管理者。'}</p>
          <div className="actions"><button type="button" onClick={onClose}>關閉</button>{owner && <button type="button" className="primary" onClick={onInvite}>邀請同事</button>}</div>
        </>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); save.run() }}>
          {given && !saved && (changed.length ? <p className="ai-stand">「{given.key}」幫你選好了，<strong>還沒生效</strong>。看過再按「儲存」。</p> : <p className="hint">{given.people.join('、')}已經看得到這張表，不用再改。</p>)}
          <ul className="who-sees">
            {members.map((m) => (
              <li key={m.userId}>
                <span className="ellipsis" title={m.email}>{m.email}</span>
                {fixed(m) ? <span className="hint">{fixed(m)}</span> : (
                  <span className="see-ways" role="group" aria-label={`${m.email} 看不看得到「${whole ? table.name : name}」`}>
                    {ways.map((w) => <button type="button" key={w} data-as={w} aria-pressed={now(m) === w} onClick={() => pick([m], w)}><Eye as={w} />{SAYS[w]}</button>)}
                    {whole && now(m) === 'show' && <button type="button" className="link" aria-label={`${m.email} 只看其中幾筆`} onClick={() => setSome(m)}>{limitOf(m).filters.length ? '只看其中幾筆（更改）' : '只看其中幾筆…'}</button>}
                  </span>
                )}
                {leaks(m).length > 0 && (() => {
                  const list = leaks(m), rows = [...new Set(list.flatMap((l) => (l.row && !fixed(l.row) ? [l.row] : [])))], stuck = list.some((l) => !l.row || fixed(l.row))
                  return (
                    <p className="leak" role="status">
                      <strong>{list.length} 位還{now(m) === 'hide' ? '看得到' : '看得到原文'}</strong>：{list.map((l) => l.email).join('、')}。他們照{rows.length ? rows.map((r) => (r.userId.startsWith('group:') ? r.email : '個別邀請')).filter((x, i, all) => all.indexOf(x) === i).join('、') : '別的設定'}，不照這一組。
                      {rows.length > 0 && <button type="button" className="link" onClick={() => pick(rows, now(m))}>把那邊也選成{SAYS[now(m)]}</button>}
                      {stuck && <span className="hint">有人要請資料庫的管理者處理。</span>}
                    </p>
                  )
                })()}
              </li>
            ))}
          </ul>
          {free.length > 2 && <button type="button" className="link" onClick={() => pick(free, shut.length === free.length ? 'show' : 'hide')}>{shut.length === free.length ? '全部都給看' : '全部都不給看'}</button>}
          {whole && shut.length > 0 && <Hint>他們的清單裡不會有這張表；要建類似的表時，只會知道有這張、該找誰。</Hint>}
          {seen && !whole && <SeenAs table={table} rows={rows} who={seen.email} columns={{ ...limitOf(seen).columns, ...(now(seen) === 'show' ? {} : { [name]: now(seen) as ColumnLimit }) , ...(now(seen) !== 'show' && Object.fromEntries(fields.filter((f) => follows.includes(`「${f.name}」`)).map((f) => [f.name, 'hide' as const]))) }} />}
          {follows.length > 0 && shut.length > 0 && <Hint>{follows.join('')}是用它算出來的，也會一起看不到。</Hint>}
          {save.error && <p className="error" role="alert">{save.error}</p>}
          <div className="actions">
            {saved && !changed.length && <strong className="saved" role="status">✓ 已經生效</strong>}
            <button type="button" className={saved && !changed.length ? 'primary' : undefined} onClick={onClose}>{saved && !changed.length ? '完成' : '取消'}</button>
            {!(saved && !changed.length) && <button className="primary" disabled={save.busy || !changed.length}>{save.busy ? '儲存中…' : '儲存'}</button>}
          </div>
        </form>
      )}
    </Dialog>
  )
}

/** 系統覺得敏感、還沒決定的欄位：在挑欄位的地方先問一次。 */
function GradeAsk({ table }: { table: string }) {
  const grades = useGrades(table), [done, setDone] = useState<Graded | null>(null)
  const save = useAction(async () => { const d = await grades.save(); await grades.load(); setDone(d) }, () => {})
  if (!grades.asks?.fields.length) return null
  return (
    <form className="grade-ask" onSubmit={(e) => { e.preventDefault(); save.run() }}>
      <GradePicks grades={grades} />
      {save.error && <p className="error" role="alert">{save.error}</p>}
      <div className="actions">
        {done && !Object.keys(grades.levels).length && <GradedNote done={done} />}
        {Object.keys(grades.levels).length > 0 && <button className="primary" disabled={save.busy}>{save.busy ? '儲存中…' : grades.asks.pending ? '照這樣決定' : '儲存'}</button>}
      </div>
    </form>
  )
}
