import { useState } from 'react'
import { withoutRefs } from '../../../shared/row/pictures.ts'
import type { Guess, Note } from '../../../shared/import/tidy.ts'

const FIRST = 4

/** 這份內容是怎麼讀的：整理了什麼、哪些沒有放進來。猜的都可以改回來。 */
export function ReadNotes({ notes, keep = [], disabled, onKeep }: { notes: Note[]; keep?: Guess[]; disabled?: boolean; onKeep: (keep: Guess[]) => void }) {
  if (!notes.length && !keep.length) return null
  // 沒有放進來的先說；可以改回來的留在下面那一份。
  const left = notes.filter((n) => n.cells && !n.guess), rest = notes.filter((n) => !left.includes(n))
  return (
    <section className="read-notes" aria-label="讀取時的整理">
      {/* 沒放進來的一格一格列出來，不用讀句子也看得到。 */}
      {left.length > 0 && <><h3>沒有放進來的</h3>{left.map((n) => <LeftOut key={n.text} note={n} />)}</>}
      {(rest.length > 0 || keep.length > 0) && <h3>已經幫你整理過</h3>}
      <ul>
        {rest.map((n) => <Item key={n.text} note={n} disabled={disabled} onUndo={() => onKeep([...keep, n.guess!])} />)}
        {keep.length > 0 && <li>有些整理已經取消。 <button type="button" className="link" disabled={disabled} onClick={() => onKeep([])}>全部改回自動整理</button></li>}
      </ul>
    </section>
  )
}

function LeftOut({ note: { text, cells = [] } }: { note: Note }) {
  const [all, setAll] = useState(false)
  return (
    <div className="left-out">
      <span className="hint">{text.replace(/。$/, '')}</span>
      {(all ? cells : cells.slice(0, FIRST)).map((c, i) => <b key={i}>{withoutRefs(c)}</b>)}
      {cells.length > FIRST && !all && <button type="button" className="link" onClick={() => setAll(true)}>看全部 {cells.length.toLocaleString()} 項</button>}
    </div>
  )
}

function Item({ note: { text, cells, guess, undo }, disabled, onUndo }: { note: Note; disabled?: boolean; onUndo: () => void }) {
  const [all, setAll] = useState(false)
  return (
    <li>
      {cells ? text.replace(/。$/, '') : text}{cells && <>：{withoutRefs((all ? cells : cells.slice(0, FIRST)).join('、'))}{cells.length > FIRST && !all && <>… <button type="button" className="link" onClick={() => setAll(true)}>看全部 {cells.length.toLocaleString()} 項</button></>}</>}
      {guess && <> <button type="button" className="link" disabled={disabled} onClick={onUndo}>{undo}</button></>}
    </li>
  )
}
