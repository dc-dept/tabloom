import { useMemo, useState } from 'react'
import { findDoubts, settle, spelledKey, type Doubts } from '../../../shared/import/doubts.ts'
import type { EditableKind } from '../../../shared/types.ts'

/** 建立新表之前，找出同一個東西的兩種寫法與貼了兩次的資料；rows 是照目前的勾選整理好的。 */
export function useDoubts(names: string[], kinds: EditableKind[], rows: string[][]) {
  const [off, setOff] = useState<string[]>([])
  const asked = `${names.join('\n')}\n\n${kinds.join()}`
  const doubts = useMemo(() => findDoubts(names, kinds, rows), [asked, rows])
  const settled = useMemo(() => settle(rows, doubts, off), [rows, doubts, off])
  return { rows: settled, note: <DoubtsNote doubts={doubts} off={off} onOff={setOff} /> }
}

const listed = (codes: string[]) => `${codes.slice(0, 4).join('、')}${codes.length > 4 ? ` 等 ${codes.length.toLocaleString()} 個` : ''}`

function DoubtsNote({ doubts: { spelled, twice, clash }, off, onOff }: { doubts: Doubts; off: string[]; onOff: (off: string[]) => void }) {
  if (!spelled.length && !twice && !clash) return null
  const box = (key: string) => <input type="checkbox" checked={!off.includes(key)} onChange={(e) => onOff(e.target.checked ? off.filter((k) => k !== key) : [...off, key])} />
  return (
    <section className="notice warn doubts" aria-label="看起來重複的內容">
      <strong>這些不處理，統計會算錯。已經先勾好，不要的話取消勾選</strong>
      {spelled.map((s) => <label key={spelledKey(s)} className="toggle">{box(spelledKey(s))}<span>{s.from.map((f) => `「${f}」`).join('、')}和「{s.to}」當成同一個{s.field}，都寫成「{s.to}」（改 {s.count.toLocaleString()} 筆）</span></label>)}
      {twice && <label className="toggle">{box('twice')}<span>有 {twice.rows.size.toLocaleString()} 筆貼了兩次，整筆都一樣，只留一筆（{twice.field} {listed(twice.codes)}）</span></label>}
      {clash && <p>「{clash.field}」{listed(clash.codes)} 出現不只一次，但內容不同，所以都會保留。建好後請看一下要留哪一筆。</p>}
    </section>
  )
}
