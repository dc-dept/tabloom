import type { Other } from '../../../shared/types.ts'
import { callName, eachPerson, hueOf, useAt, useOthers } from './together.ts'

const FACES = 4

/** 表格名稱旁邊：還有誰也在看這張表。 */
export function Peers() {
  const others = useOthers(), people = eachPerson(others)
  if (!people.length) return null
  const said = (o: Other) => `${callName(o.who, others)}${o.editing ? `正在編輯「${o.field}」` : '也在看'}`
  const all = people.map(said).join('\n')
  return (
    <span className="peers" role="img" aria-label={`${people.length} 位同事也在這張表：${people.map(said).join('、')}`} title={all}>
      {people.slice(0, FACES).map((o) => <span key={o.who} className="peer-face" data-hue={hueOf(o.who)} data-editing={o.editing}>{[...o.who][0]!.toUpperCase()}</span>)}
      {people.length > FACES && <span className="hint">＋{people.length - FACES}</span>}
    </span>
  )
}

/** 有同事在這一格：框起來，正在編輯的寫出名字，只是選到的滑過去才寫。 */
export function PeerCell({ row, field, below, end }: { row: string; field: string; /** 上面被標題列擋住，名字改寫在下面。 */ below: boolean; end: boolean }) {
  const here = useAt(row, field)
  return here ? <Outline here={here} below={below} end={end} /> : null
}
function Outline({ here, below, end }: { here: Other[]; below: boolean; end: boolean }) {
  const others = useOthers(), all = eachPerson(here), first = all[0]!
  return (
    <span className="peer-cell" data-hue={hueOf(first.who)} data-editing={first.editing} data-below={below || undefined} data-end={end || undefined}>
      <span>{all.slice(0, 2).map((o) => callName(o.who, others)).join('、')}{all.length > 2 && `等 ${all.length} 人`}{first.editing ? '正在編輯' : ''}</span>
    </span>
  )
}

/** 打開的一筆與手機的卡片：同事正在編輯哪一欄。沒有指定 field 就是這一筆的任何一欄。 */
export function PeerNote({ row, field }: { row: string; field?: string }) {
  const editing = eachPerson(useAt(row, field)?.filter((o) => o.editing) ?? [])
  return editing.length ? <Note editing={editing} field={field} /> : null
}
function Note({ editing, field }: { editing: Other[]; field?: string }) {
  const others = useOthers()
  return <span className="peer-note" role="status" data-hue={hueOf(editing[0]!.who)}>{editing.map((o) => `${callName(o.who, others)}正在編輯${field ? '' : `「${o.field}」`}`).join('、')}</span>
}
