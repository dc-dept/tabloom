import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { half } from '../../../shared/account/emails.ts'
import { isEmail, longEnough, matchPeople, readPeople, type DirectoryState, type Match, type PeopleFound, type Person, type Piece } from '../../../shared/account/people.ts'
import { matchGroups } from '../../../shared/account/groups.ts'
import type { PeopleGroup } from '../../../shared/types.ts'
import { account } from '../api.ts'
import { useBelow } from '../ui/below.ts'
import { isComposing } from '../ui/ui.tsx'

// 要填人的地方都用這一個：打姓名、帳號或 email 的一部分就跳出來選，貼一整串變成一個一個人名，有問題的當場改。

/** 選好的一位。ok 才算數；wait 是還在查，pick 是要選是哪一位，lost 是找不到。 */
export interface Pick { key: string; text: string; state: 'ok' | 'wait' | 'pick' | 'lost'; person: Person | null; /** 可能是哪幾位；same 是同名。 */ near: Person[]; same?: boolean; /** 選的是整組，不是一位。 */ group?: PeopleGroup }
type Set = (change: (now: Pick[]) => Pick[]) => void
/** 從哪裡找：沒有給名單時問伺服器。 */
interface Source { search: (typed: string) => Promise<PeopleFound>; find: (items: string[]) => Promise<{ found: Match[]; directory: DirectoryState }> }

let made = 0
const keyed = () => `p${++made}`
const bare = (email: string, name: string | null = null): Person => ({ email, name, account: null, dept: null })
const chosen = (person: Person): Pick => ({ key: keyed(), text: person.name ?? person.email, state: 'ok', person, near: [] })
/** 已經知道是誰的，例如從別的畫面帶過來。 */
export const picksOf = (emails: string[]) => emails.map((e) => chosen(bare(e)))
export const emailsOf = (picks: Pick[]) => picks.flatMap((p) => (p.state === 'ok' && p.person ? p.person.email : []))
export const groupsOf = (picks: Pick[]) => picks.flatMap((p) => p.group ?? [])
const whole = (group: PeopleGroup): Pick => ({ key: keyed(), text: group.name, state: 'ok', person: null, near: [], group })
/** 還要處理的；送出時留在格子裡。 */
export const unsettled = (picks: Pick[]) => picks.filter((p) => p.state !== 'ok')
/** 名單存在別的設定裡時：emails 是現在存的，改了就告訴 onEmails。 */
export function usePicks(emails: string[], onEmails: (emails: string[]) => void): [Pick[], Set] {
  const [picks, setPicks] = useState(() => picksOf(emails)), now = useRef(picks), key = emails.join('\n')
  const keep = (next: Pick[]) => { now.current = next; setPicks(next) }
  // 設定晚一點才讀到，或在別處改了。
  useEffect(() => { if (emailsOf(now.current).join('\n') !== key) keep([...picksOf(emails), ...unsettled(now.current)]) }, [key])
  return [picks, (change) => { const next = change(now.current); keep(next); if (emailsOf(next).join('\n') !== key) onEmails(emailsOf(next)) }]
}
const once = (picks: Pick[]) => picks.filter((p, i) => (p.group ? picks.findIndex((x) => x.group?.id === p.group!.id) === i : !p.person || picks.findIndex((x) => x.person?.email === p.person!.email) === i))

const names = new Map<string, Person>()
const asked = new Set<string>()
/** 把 email 補上姓名與部門；只查得到同一個資料庫的人。 */
export function useNames(emails: string[]): Person[] {
  const [, again] = useState(0), key = emails.join('\n')
  useEffect(() => {
    let here = true
    const want = emails.filter((e) => e.includes('@') && !asked.has(e))
    if (!want.length) return
    for (const e of want) asked.add(e)
    account.namesOf(want).then((list) => { for (const p of list) names.set(p.email, p); if (here && list.length) again((n) => n + 1) }, () => { for (const e of want) asked.delete(e) })
    return () => { here = false }
  }, [key])
  return emails.map((e) => names.get(e) ?? bare(e))
}

const within = (from: Person[]): Source => {
  const match = (typed: string): Match => matchPeople(from, typed)
  return {
    search: async (typed) => { const m = match(typed), all = typed.trim() ? [...m.exact, ...m.near] : from; return { people: all.slice(0, 200), more: all.length > 200, directory: 'off' } },
    find: async (items) => ({ found: items.map(match), directory: 'off' }),
  }
}
const COMPANY: Source = { search: (typed) => (typed.trim() ? account.searchPeople(typed.trim()) : Promise.resolve({ people: [], more: false, directory: 'off' })), find: (items) => account.findPeople(items) }

/** 讀到的一段變成標籤；沒有 email 的先等查到。 */
const begin = (p: Piece): Pick => (p.email ? { ...chosen(bare(p.email, p.name)), text: p.text } : { key: keyed(), text: p.text, state: 'wait', person: null, near: [] })

function settle(pick: Pick, m: Match): Pick {
  if (m.exact.length === 1) return { ...pick, state: 'ok', person: m.exact[0]!, near: [] }
  if (m.exact.length) return { ...pick, state: 'pick', near: m.exact, same: true }
  return { ...pick, state: m.near.length ? 'pick' : 'lost', near: m.near }
}

interface Props {
  label: string
  value: Pick[]
  onChange: Set
  /** 只能從這些人裡面選；沒有給時找全公司。 */
  from?: Person[]
  /** 也可以選整組。 */
  groups?: PeopleGroup[]
  single?: boolean
  autoFocus?: boolean
  required?: boolean
  placeholder?: string
  /** 說明；沒有給時寫可以怎麼打、怎麼貼。 */
  hint?: ReactNode
}

export function PeopleInput({ label, value, onChange, from, groups, single = false, autoFocus, required, placeholder, hint }: Props) {
  const id = useId(), box = useRef<HTMLDivElement>(null), entry = useRef<HTMLTextAreaElement>(null)
  const source = from ? within(from) : COMPANY
  const [text, setText] = useState(''), [open, setOpen] = useState(false), [at, setActive] = useState(0)
  const [found, setFound] = useState<(PeopleFound & { typed: string }) | null>(null)
  const [trouble, setTrouble] = useState(''), [fixed, setFixed] = useState<string[]>([])
  /** 正在改哪一個標籤；打字的地方就移到那裡。 */
  const [fixing, setFixing] = useState<string | null>(null)
  const typed = text.trim(), listed = typed !== '' || (!!from && open)
  const known = from?.map((p) => `${p.email} ${p.name}`).join()

  useEffect(() => {
    if (!open || !listed) return setFound(null)
    let here = true
    const timer = setTimeout(() => source.search(text).then((r) => { if (here) { setFound({ ...r, typed: text }); setActive(0); setTrouble('') } }, (e: Error) => { if (here) setTrouble(e.message) }), from || !typed ? 0 : 180)
    return () => { here = false; clearTimeout(timer) }
  }, [text, open, listed, known])

  const taken = new Set(value.flatMap((p) => (p.person && p.key !== fixing ? p.person.email : [])))
  const people = found?.people.filter((p) => !taken.has(p.email)) ?? [], fresh = found?.typed === text
  // 整組在瀏覽器裡就有，不必等查同事；排在同事前面。
  const teams = groups && typed ? (({ exact, near }) => [...exact, ...near])(matchGroups(groups, typed)).filter((g) => !value.some((p) => p.group?.id === g.id && p.key !== fixing)).slice(0, 5) : []
  const count = teams.length + people.length, active = Math.min(at, Math.max(0, count - 1))
  const showing = open && listed && (found !== null || trouble !== '' || teams.length > 0)
  const fixedAt = useBelow(box, showing, `${value.length} ${text.length > 40}`)

  const put = (added: Pick[]) => {
    onChange((now) => {
      if (single) return added.slice(0, 1)
      const at = fixing === null ? -1 : now.findIndex((p) => p.key === fixing)
      return once(at < 0 ? [...now, ...added] : [...now.slice(0, at), ...added, ...now.slice(at + 1)])
    })
    setText(''); setFixing(null); setFound(null)
  }
  const pick = (i: number) => (i < teams.length ? choose(teams[i]!) : choose(people[i - teams.length]!))
  const choose = (p: Person | PeopleGroup) => { put(['id' in p ? whole(p) : chosen(p)]); if (single) setOpen(false); entry.current?.focus() }

  /** 把一段文字變成標籤，再去查是誰。 */
  const take = (raw: string) => {
    const pieces = readPeople(raw)
    if (!pieces.length) { if (fixing !== null) put([]); else setText(''); return }
    // 代號或名稱和某一組完全一樣時，就是那一組。
    const picks = pieces.map((p) => { const g = groups && !p.email ? matchGroups(groups, p.text).exact : []; return g.length === 1 ? whole(g[0]!) : begin(p) }), plain = raw.toLowerCase()
    setFixed(pieces.flatMap((p) => (p.email && !plain.includes(p.email) && half(raw) !== raw ? p.email : [])))
    // 只能從名單選時，名單上沒有的 email 也不算數。
    put(from ? picks.map((p) => ({ ...p, state: 'wait' as const, person: null })) : picks)
    // 名字和 email 只隔著空白時，那個名字可能是另一個人，一起查。
    const extra = pieces.flatMap((p, i) => [...(p.loose && !from ? [{ i, q: p.name!, part: false }] : []), ...(p.parts ?? []).map((q) => ({ i, q, part: true }))])
    const items = [...pieces.map((p) => p.email ?? p.text), ...extra.map((x) => x.q)]
    void (async () => {
      const all: Match[] = []
      for (let n = 0; n < items.length; n += 100) all.push(...(await source.find(items.slice(n, n + 100).map((q) => q.slice(0, 200)))).found)
      const next = new Map<string, Pick[]>()
      pieces.forEach((p, i) => {
        const pick = picks[i]!, m = all[i]!
        if (pick.group) return
        const more = extra.flatMap((x, n) => (x.i === i ? { ...x, m: all[pieces.length + n]! } : []))
        if (p.email && !from) {
          const other = more[0]?.m.exact, who = m.exact[0]
          const apart = other?.length === 1 && other[0]!.email !== p.email
          next.set(pick.key, [...(apart ? [chosen(other[0]!)] : []), { ...pick, person: { ...bare(p.email), ...who, name: who?.name ?? (apart ? null : p.name) } }])
        } else if (!m.exact.length && more.length && more.every((x) => x.m.exact.length)) next.set(pick.key, more.map((x) => settle({ ...begin({ text: x.q, email: null, name: null }) }, x.m)))
        else next.set(pick.key, [settle(pick, m)])
      })
      onChange((now) => once(now.flatMap((p) => next.get(p.key) ?? p)))
      setTrouble('')
    })().catch((e: Error) => {
      setTrouble(e.message)
      onChange((now) => now.map((p) => (p.state === 'wait' && picks.some((x) => x.key === p.key) ? { ...p, state: 'lost' } : p)))
    })
  }
  const type = (raw: string, composing: boolean) => {
    setOpen(true); setFixed([])
    if (composing || single) return setText(raw.replace(/\n/g, ' '))
    // 打了分隔的符號，前面的就算打完；後面的還在打。
    const cut = Math.max(...[...raw.matchAll(/[\n\t,;、，；]/g)].map((m) => m.index), /\s$/.test(raw) && isEmail(half(raw.trim())) ? raw.length - 1 : -1)
    if (cut < 0) return setText(raw)
    take(raw.slice(0, cut))
    setText(raw.slice(cut + 1).trimStart())
  }
  const drop = (key: string) => { onChange((now) => now.filter((p) => p.key !== key)); setTimeout(() => entry.current?.focus()) }
  const fix = (p: Pick) => { setFixing(p.key); setText(p.text); setOpen(true); setFixed([]); setTimeout(() => entry.current?.focus()) }

  const waiting = value.filter((p) => p.state === 'wait').length, wrong = value.filter((p) => p.state === 'pick' || p.state === 'lost').length
  const who = (p: Person) => from?.find((x) => x.email === p.email) ?? p
  const alike = (p: Person) => value.filter((x) => x.person && (x.person.name ?? x.person.email) === (p.name ?? p.email)).length > 1 || !!from?.some((x) => x.email !== p.email && x.name === p.name && p.name)
  const input = (
    <textarea key="entry" id={id} ref={(e) => { entry.current = e; /* 視窗打開時會找有這個標記的，不然會停在第一顆按鈕。 */ if (autoFocus) e?.setAttribute('autofocus', '') }} rows={1} className="people-entry" role="combobox" aria-expanded={showing} aria-controls={`${id}l`} aria-autocomplete="list" aria-activedescendant={showing && count ? `${id}l${active}` : undefined} aria-describedby={`${id}h`}
      autoFocus={autoFocus} autoComplete="off" spellCheck={false} required={required && !value.length} placeholder={value.length ? undefined : placeholder ?? (from ? '打名字找，或從清單選' : groups?.length ? '打姓名、email，或整組的代號' : '打姓名、帳號或 email')} value={text}
      style={{ width: `${Math.max(value.length ? 6 : 14, [...text].reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 2 : 1), 0) + 2)}ch` }}
      onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
      onChange={(e) => type(e.target.value, (e.nativeEvent as InputEvent).isComposing)}
      onCompositionEnd={(e) => type(e.currentTarget.value, false)}
      onPaste={(e) => {
        const raw = e.clipboardData.getData('text/plain')
        if (single || (!/[\n\t,;、，；<]/.test(raw.trim()) && readPeople(raw).length < 2)) return
        e.preventDefault()
        take(`${text}${raw}`)
      }}
      onBlur={() => { setOpen(false); if (typed) take(text); else if (fixing !== null) put([]) }}
      onKeyDown={(e) => {
        if (isComposing(e)) return
        if (e.key === 'ArrowDown' && count) { e.preventDefault(); setOpen(true); setActive((active + 1) % count) }
        else if (e.key === 'ArrowUp' && count) { e.preventDefault(); setActive((active + count - 1) % count) }
        else if (e.key === 'Escape' && (showing || fixing !== null)) { e.preventDefault(); e.stopPropagation(); setOpen(false); if (fixing !== null) { setFixing(null); setText('') } }
        else if (e.key === 'Backspace' && !text && fixing === null && value.length) { e.preventDefault(); drop(value.at(-1)!.key) }
        else if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault()
          // 打完整的 email 就是那個人，不會變成清單上第一個很像的。
          if (typed && isEmail(half(typed).toLowerCase())) take(text)
          else if (showing && (active < teams.length || (fresh && people[active - teams.length])) && (typed || from)) pick(active)
          else if (typed) take(text)
          else e.currentTarget.form?.requestSubmit()
        }
      }} />
  )
  return (
    <div className="people-in">
      <label htmlFor={id}>{label}</label>
      <div className="people-box" ref={box} onMouseDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); entry.current?.focus(); setOpen(true) } }}>
        {value.map((p) => (p.key === fixing ? input : (
          <span key={p.key} className="person-tag" data-state={p.state} data-group={!!p.group || undefined}>
            {p.group ? <span className="ellipsis">{p.group.name}<small>{p.group.code && `${p.group.code}・`}{p.group.size} 人</small></span>
              : p.state === 'ok'
              ? <Tag person={who(p.person!)} alike={alike(who(p.person!))} />
              : <button type="button" className="ellipsis" onMouseDown={(e) => e.preventDefault()} onClick={() => fix(p)}>{p.text}<b>{p.state === 'wait' ? '找一下…' : p.state === 'lost' ? '找不到，按一下改' : p.same ? `有 ${p.near.length} 位，選一位` : '要選是哪一位'}</b></button>}
            <button type="button" className="icon" aria-label={`拿掉 ${p.person?.name ?? p.text}`} onMouseDown={(e) => e.preventDefault()} onClick={() => drop(p.key)}>✕</button>
          </span>
        )))}
        {fixing === null && !(single && value.length) && input}
        {showing && (
          <ul id={`${id}l`} role="listbox" aria-label={groups ? '符合的群組與同事' : '符合的同事'} className="choices people-found" style={fixedAt} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
            {teams.length > 0 && <li className="hint" role="presentation">整組</li>}
            {teams.map((g, i) => (
              <li key={`g${g.id}`} id={`${id}l${i}`} role="option" aria-selected={i === active} onPointerMove={() => { if (i !== active) setActive(i) }} onClick={() => choose(g)}>
                <Lit text={g.name} typed={typed} /><small><Lit text={g.code ?? ''} typed={typed} /></small><em>{g.size} 人</em>
              </li>
            ))}
            {teams.length > 0 && people.length > 0 && <li className="hint" role="presentation">同事</li>}
            {people.map((p, n) => { const i = n + teams.length; return (
              <li key={p.email} id={`${id}l${i}`} role="option" aria-selected={i === active} onPointerMove={() => { if (i !== active) setActive(i) }} onClick={() => choose(p)}>
                <Lit text={p.name ?? p.email.split('@')[0]!} typed={typed} />{p.dept && <em>{p.dept}</em>}<small><Lit text={p.email} typed={typed} /></small>
              </li>
            ) })}
            {trouble ? <li className="hint">{trouble}</li>
              : !people.length ? teams.length > 0 ? null : <li className="hint">{!fresh ? '找一下…' : from ? '沒有符合的同事' : isEmail(half(typed)) ? '按 Enter 加入這個 email' : found?.directory === 'on' && !longEnough(typed) ? '再多打幾個字，會一起找全公司的人' : '沒有符合的人。可以打完整的 email'}</li>
                : found!.more && <li className="hint">還有更多，多打幾個字</li>}
            {!from && found?.directory === 'down' && <li className="hint">現在連不上公司目錄，只找得到用過 tabloom 的人</li>}
          </ul>
        )}
      </div>
      <small id={`${id}h`} className="hint" role="status">{wrong > 0 ? `${value.length > 1 ? `讀到 ${value.length} 位，` : ''}${wrong === value.length && value.length > 1 ? '都' : value.length > 1 ? `其中 ${wrong} 位` : ''}要先處理。`
        : waiting > 0 ? '正在找…' : fixed.length ? `全形字已經換成半形：${fixed.slice(0, 5).map((e) => `「${e}」`).join('')}` : hint ?? (single ? '' : '可以一次貼一整串：逗號、分號、空白、換行都行')}</small>
    </div>
  )
}

/** 同名的人後面加上部門，沒有部門就加 email。 */
const Tag = ({ person: { name, email, dept }, alike }: { person: Person; alike: boolean }) => <span className="ellipsis" title={email}>{name ?? email}{name && alike && <small>{dept ?? email}</small>}</span>

/** 符合的那幾個字標出來。 */
function Lit({ text, typed }: { text: string; typed: string }) {
  const word = typed.toLowerCase(), at = word ? text.toLowerCase().indexOf(word) : -1
  return <span className="ellipsis">{at < 0 ? text : <>{text.slice(0, at)}<mark>{text.slice(at, at + word.length)}</mark>{text.slice(at + word.length)}</>}</span>
}
