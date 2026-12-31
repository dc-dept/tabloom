import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { canMask } from '../../../shared/access/mask.ts'
import { formulaDepends, type ColumnLimit, type Member, type Row, type Table } from '../../../shared/types.ts'
import { account, databaseApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { closable, LimitDialog, savedLimit } from './LimitDialog.tsx'
import { Eye, SeenAs } from '../account/SeenAs.tsx'
import { asMember } from './Sharing.tsx'
import { Dialog, Hint } from '../ui/ui.tsx'

/** 打開「誰看得到這一欄」；不是管理者時是 null。沒有指定哪一欄時先挑。 */
const Ask = createContext<((field?: string) => void) | null>(null)
export const useWhoSees = () => useContext(Ask)

/** 藏欄位有兩種：只是自己的畫面不列出來，或是真的不給某些人看。第一種的旁邊一定要有第二種的入口。 */
export function WhoSees({ db, owner, table, onInvite, children }: { db: string; owner: boolean; table: Table | null | undefined; onInvite: () => void; children: ReactNode }) {
  const [asked, setAsked] = useState<{ field: string | undefined } | null>(null)
  const can = owner && !!table?.can.alter && closable(table).length > 0
  return (
    <Ask value={can ? (field) => setAsked({ field }) : null}>
      {children}
      {asked && can && <WhoSeesDialog db={db} table={table} start={asked.field} onInvite={() => { setAsked(null); onInvite() }} onClose={() => setAsked(null)} />}
    </Ask>
  )
}

/** 不是某一欄，是整張表。 */
const WHOLE = ' whole'
const SAYS = { show: '看得到', mask: '遮一部分', hide: '看不到' } as const
type As = keyof typeof SAYS

function WhoSeesDialog({ db, table, start, onInvite, onClose }: { db: string; table: Table; start: string | undefined; onInvite: () => void; onClose: () => void }) {
  const fields = closable(table)
  const [name, setName] = useState(fields.some((f) => f.name === start) ? start! : '')
  const field = fields.find((f) => f.name === name), whole = name === WHOLE
  const [members, setMembers] = useState<Member[] | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [error, setError] = useState('')
  const [picked, setPicked] = useState<Record<string, As>>({})
  const [last, setLast] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  /** 只給某一位看其中幾筆。 */
  const [some, setSome] = useState<Member | null>(null)
  const load = () => account.members(db).then((m) => setMembers([...m.groups.map(asMember), ...m.members.filter((x) => !x.owner)]), (e: Error) => setError(e.message))
  useEffect(() => {
    void load()
    databaseApi(db).query(table.name, { match: 'all', filters: [], sorts: [], search: '', limit: 3, offset: 0 }).then((p) => setRows(p.rows), () => {})
  }, [db, table.name])

  const limitOf = (m: Member) => savedLimit(table, m.limits.find((l) => l.table === table.name))
  const was = (m: Member): As => (whole ? limitOf(m).hidden ? 'hide' : 'show' : limitOf(m).columns?.[name] ?? 'show')
  const now = (m: Member) => picked[m.userId] ?? was(m)
  /** 整張表都看不到、用自己的帳號，或正好用這一欄決定看得到哪幾筆的，不能在這裡改。 */
  const fixed = (m: Member) => (!m.access ? '用自己的資料庫帳號，由資料庫管理者決定' : whole ? '' : limitOf(m).hidden ? '整張表都看不到' : limitOf(m).filters.some((f) => f.field === name) ? '用這一欄決定看得到哪幾筆，所以要看得到' : null)
  const free = members?.filter((m) => !fixed(m)) ?? [], changed = free.filter((m) => now(m) !== was(m))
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
        <div className="field-choices"><button type="button" onClick={() => setName(WHOLE)}><Eye as="show" /> <strong>整張表</strong></button>{fields.map((f) => <button type="button" key={f.name} onClick={() => setName(f.name)}><Eye as="show" /> {f.name}</button>)}</div>
      ) : error ? <p className="error" role="alert">{error}</p> : !members ? <p className="hint">正在讀取誰看得到…</p> : !members.length ? (
        <>
          <p>還沒有別人看得到，現在只有你自己。</p>
          <div className="actions"><button type="button" onClick={onClose}>關閉</button><button type="button" className="primary" onClick={onInvite}>邀請同事</button></div>
        </>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); save.run() }}>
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
