import { Hint } from '../ui/ui.tsx'
import { useContext, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { Commenter, RowComment, Table } from '../../../shared/types.ts'
import { CHANGED, useApi } from '../api.ts'
import { useAction } from '../ui/dialogs.tsx'
import { MyEmail } from '../view/marks.ts'

const when = new Intl.DateTimeFormat('zh-TW', { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' })
export const shortName = (email: string | null) => email?.split('@')[0] ?? '已經離開的同事'
const list = (names: string[]) => names.map((n) => `「${n}」`).join('、')
/** 寫到一半就關掉的，再打開還在。 */
const unsent = new Map<string, string>()
export const unsentComments = () => unsent.size

/** 留言裡怎麼稱呼一位同事；有人同名時寫完整的 email。 */
const callName = (email: string, all: Commenter[]) => (all.some((p) => p.email !== email && shortName(p.email) === shortName(email)) ? email : shortName(email))
/** 後面接著英文或數字的是另一個比較長的名字。 */
const calls = (text: string, name: string) => new RegExp(`@${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-]|[.@+]\\w)`).test(text)

/** 把提到的同事標出來。 */
function Said({ text, mentions }: { text: string; mentions: string[] }) {
  const names = mentions.flatMap((m) => [`@${m}`, `@${shortName(m)}`]).toSorted((a, b) => b.length - a.length)
  if (!names.length) return <p>{text}</p>
  const parts = text.split(new RegExp(`(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`))
  return <p>{parts.map((p, i) => (i % 2 ? <span className="at" key={i}>{p}</span> : p))}</p>
}

/** 一筆資料上的留言，用 @ 提到同事。 */
export function Comments({ db, table, row, owner }: { db: string; table: Table; row: string; /** 管理者可以刪掉別人的留言。 */ owner: boolean }) {
  const api = useApi()
  const me = useContext(MyEmail)
  const key = JSON.stringify([db, table.name, row])
  const [said, setSaid] = useState<RowComment[]>([])
  const [people, setPeople] = useState<Commenter[] | null>(null)
  const [failed, setFailed] = useState('')
  const [text, setText] = useState(unsent.get(key) ?? '')
  /** 確認過沒有寫到的：同事的編號，以及當時說他看不到的欄位。 */
  const [cleared, setCleared] = useState<Record<string, string[]>>({})
  const [typing, setTyping] = useState<{ from: number; word: string } | null>(null)
  const [pick, setPick] = useState(0)
  /** 正在改哪一則；before 是改之前正在寫的，取消就放回來。 */
  const [editing, setEditing] = useState<{ id: string; before: string } | null>(null)
  /** 剛送出的這一則，誰會知道。 */
  const [told, setTold] = useState('')
  const box = useRef<HTMLTextAreaElement>(null), section = useRef<HTMLElement>(null)

  useEffect(() => {
    let live = true
    const load = () => {
      api.comments(table.name, row).then((all) => {
        if (!live) return
        setSaid(all)
        setFailed('')
        const unseen = all.filter((c) => c.unseen).map((c) => c.id)
        if (!unseen.length) return
        // 從提醒點進來的，留言在面板下方，要捲過去才看得到。
        requestAnimationFrame(() => section.current?.scrollIntoView({ block: 'start' }))
        api.seenMentions(unseen).catch(() => {})
      }, (e: Error) => { if (live) setFailed(e.message) })
    }
    load()
    addEventListener(CHANGED, load)
    addEventListener('focus', load)
    return () => { live = false; removeEventListener(CHANGED, load); removeEventListener('focus', load) }
  }, [api, table.name, row])

  /** 要一位一位確認看不看得到，所以開始寫才問。 */
  const asked = useRef(false)
  const ask = () => {
    if (asked.current) return
    asked.current = true
    api.commenters(table.name, row).then(setPeople, (e: Error) => { asked.current = false; setFailed(e.message) })
  }
  useEffect(() => { if (text) ask() }, [])

  const write = (value: string) => { setText(value); setTold(''); if (editing) return; if (value.trim()) unsent.set(key, value); else unsent.delete(key) }
  const startEdit = (c: RowComment) => {
    ask()
    setEditing({ id: c.id, before: editing?.before ?? text }); setText(c.text); setTold(''); setCleared({}); setTyping(null)
    requestAnimationFrame(() => { box.current?.focus(); box.current?.scrollIntoView({ block: 'nearest' }) })
  }
  const stopEdit = () => { setText(editing?.before ?? ''); setEditing(null); setCleared({}); setTyping(null) }
  /** 游標前面正在打的 @ 名字。 */
  const watch = (el: HTMLTextAreaElement) => {
    const m = /(?:^|[^\w.])@([\w.+@-]*)$/.exec(el.value.slice(0, el.selectionStart))
    setTyping(m && { from: el.selectionStart - m[1]!.length, word: m[1]!.toLowerCase() })
    setPick(0)
  }
  const found = typing && people ? people.filter((p) => p.email.toLowerCase().startsWith(typing.word) && typing.word !== callName(p.email, people).toLowerCase()).slice(0, 6) : []
  const choose = (p: Commenter) => {
    const el = box.current!, name = callName(p.email, people!)
    const end = typing!.from + typing!.word.length
    const at = typing!.from + name.length + 1
    // 馬上換好內容再放游標，接著打的字才不會跑到別處。
    flushSync(() => { write(`${text.slice(0, typing!.from)}${name} ${text.slice(end).replace(/^ /, '')}`); setTyping(null) })
    el.focus()
    el.setSelectionRange(at, at)
  }
  const reply = (email: string) => {
    const name = `@${callName(email, people ?? [])} `
    ask()
    if (!text.startsWith(name)) flushSync(() => write(name + text))
    box.current!.focus()
    box.current!.setSelectionRange(box.current!.value.length, box.current!.value.length)
  }

  const mentioned = people?.filter((p) => calls(text, callName(p.email, people))) ?? []
  // 少看到幾欄的人，在這一筆留過言的也問一聲，免得他只看到一半的對話。
  const others = text.trim() ? people?.filter((p) => p.missing.length && !mentioned.includes(p) && said.some((c) => c.by === p.email)) ?? [] : []
  const agreed = (p: Commenter) => p.missing.every((f) => cleared[p.id]?.includes(f))
  const stuck = mentioned.filter((p) => !agreed(p))
  const send = useAction(async () => {
    try {
      const to = [
        ...mentioned.map((p) => ({ user: p.id, mention: true, fields: p.missing })),
        ...others.filter(agreed).map((p) => ({ user: p.id, mention: false, fields: p.missing })),
      ]
      if (editing) {
        const now = await api.editComment(editing.id, text.trim(), to)
        setSaid((all) => all.map((c) => (c.id === now.id ? now : c)))
        stopEdit()
        return setTold('改好了。')
      }
      const added = await api.comment(table.name, row, text.trim(), to)
      setSaid((now) => [...now, added])
      write('')
      setTold(mentioned.length ? `留言好了，${mentioned.map((p) => shortName(p.email)).join('、')} 會收到提醒。` : '留言好了，打開這一筆的同事看得到。要提醒誰，就用 @ 提到他。')
      setCleared({})
    } catch (e) {
      // 可能是他看得到的範圍剛改過，重新問一次。
      asked.current = false
      ask()
      throw e
    }
  }, () => {})
  const remove = useAction(async (id: string) => { await api.removeComment(id); if (editing?.id === id) stopEdit(); setSaid((now) => now.filter((c) => c.id !== id)) }, () => {})
  // 挑名字、要確認的與送出的按鈕出現時，都要在看得到的地方。
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { if (told) box.current?.scrollIntoView({ block: 'nearest' }) }, [told])
  useEffect(() => { if (document.activeElement === box.current) end.current?.scrollIntoView({ block: 'nearest' }) }, [!!text.trim(), found.length, mentioned.length, others.length])
  const ready = !!text.trim() && people !== null && !stuck.length && !send.busy

  return (
    <section className="comments" aria-label="留言" ref={section}>
      <h3>留言</h3>
      {said.length > 0 && (
        <ul>
          {said.map((c) => (
            <li key={c.id} data-editing={editing?.id === c.id || undefined}>
              <span className="hint">{c.mine ? '你' : shortName(c.by)}　{when.format(new Date(c.at))}{c.edited && '　改過'}</span>
              <Said text={c.text} mentions={c.mentions} />
              {!table.archived && !c.mine && c.by && c.by !== me && <button type="button" className="link" onClick={() => reply(c.by!)}>回覆</button>}
              {!table.archived && c.mine && <button type="button" className="link" aria-label={`修改留言：${c.text.slice(0, 20)}`} onClick={() => startEdit(c)}>修改</button>}
              {(c.mine || owner) && <button type="button" className="link" disabled={remove.busy} aria-label={`刪除留言：${c.text.slice(0, 20)}`} onClick={() => remove.run(c.id)}>刪除</button>}
            </li>
          ))}
        </ul>
      )}
      {told && <p className="told" role="status">{told}</p>}
      {!table.archived && <textarea ref={box} rows={2} maxLength={2000} aria-label={editing ? '修改留言' : '寫留言'} placeholder="寫下留言，輸入 @ 可以提到同事" value={text} onFocus={ask}
        onChange={(e) => { write(e.target.value); watch(e.target) }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (found.length && ['ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); setPick((pick + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length) }
          else if (found.length && ['Enter', 'Tab'].includes(e.key)) { e.preventDefault(); choose(found[pick]!) }
          else if (e.key === 'Escape' && (typing || text.trim())) { e.stopPropagation(); setTyping(null) }
          else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (ready) send.run() }
        }} />}
      {found.length > 0 && (
        <ul className="at-list" role="listbox" aria-label="要提到的同事">
          {found.map((p, i) => <li key={p.id} role="presentation"><button type="button" role="option" aria-selected={i === pick} onClick={() => choose(p)}>{shortName(p.email)} <span className="hint">{p.email}</span></button></li>)}
        </ul>
      )}
      {typing && people && !found.length && !mentioned.length && <Hint>{people.length ? '沒有這個名字。只能提到看得到這一筆的同事。' : '目前沒有其他同事看得到這一筆。'}</Hint>}
      {[...mentioned.filter((p) => p.missing.length), ...others].map((p) => (
        <label className="unsaid" key={p.id}>
          <input type="checkbox" checked={agreed(p)} onChange={(e) => setCleared({ ...cleared, [p.id]: e.target.checked ? p.missing : [] })} />
          <span>{shortName(p.email)} 看不到{list(p.missing)}的全部內容。我沒有寫到這{p.missing.length > 1 ? '幾' : '一'}欄的內容，{mentioned.includes(p) ? '可以給他看' : '也讓他看到這則留言'}。</span>
        </label>
      ))}
      {mentioned.length > 0 && <Hint>{mentioned.map((p) => shortName(p.email)).join('、')} 會收到提醒。</Hint>}
      {(text.trim() || editing || send.busy) && <div className="actions" ref={end}>{editing && <button type="button" onClick={stopEdit}>取消</button>}<button type="button" className="primary" disabled={!ready} onClick={send.run}>{editing ? '儲存' : '送出留言'}</button></div>}
      {(failed || send.error || remove.error) && <p className="error" role="alert">{send.error || remove.error || failed}</p>}
    </section>
  )
}
