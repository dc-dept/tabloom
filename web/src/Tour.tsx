import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { canArrange, type Table } from '../../shared/types.ts'

interface Step { /** 圈出畫面上的哪裡，指第一個看得到的。 */ at: string[]; title: string; text: string }

/** 有欄位從別張表挑的那一張；導覽優先走這種，才看得到關聯。 */
export const mostLinked = (tables: Table[]) => tables.find((t) => linksIn(t).length > 0) ?? tables[0]!
const linksIn = (table: Table) => table.fields.filter((f) => f.linkTable && !f.lookup)

/** 只說這個人在這張表真的看得到、做得到的。 */
function stepsOf({ table, tables, canCreate, phone }: { table: Table; tables: Table[]; canCreate: boolean; phone: boolean }): Step[] {
  const names = [table, ...tables.filter((t) => t !== table)].slice(0, 2).map((t) => `「${t.name}」`).join('')
  const to = linksIn(table)[0], from = tables.find((t) => t !== table && linksIn(t).some((f) => f.linkTable === table.name))
  const held = !!table.gate?.holds
  const type = held ? '點格子直接打字。寫著「等同意」的，負責人同意後才會生效。' : '點格子直接打字，按 Enter 就存好，改錯了可以復原。'
  return [
    phone
      ? { at: ['.bottombar button:last-child'], title: '所有的表格都在這裡', text: `一張表記一種東西，例如${names}。${canCreate ? '要新增表格，或一次找遍每張表，也按這裡。' : '一次找遍每張表，也按這裡。'}` }
      : { at: ['.side-list'], title: '這裡是所有的表格', text: `一張表記一種東西，例如${names}。按名稱就打開。` },
    { at: phone ? [] : ['[data-guide=find]'], title: '不知道在哪張表，就按這裡', text: '打人名、編號或電話的一部分，一次找遍每張表。' },
    { at: phone ? ['.cards .card'] : ['.grid tbody tr:has([aria-label^="打開「"])', '.grid tbody tr'], title: phone ? '一張卡片就是一筆' : '一列就是一筆',
      text: phone ? `點一下就打開，看完整的內容${table.can.update ? '，也在裡面修改' : ''}。` : table.can.update ? `${type}滑鼠移過去，最左邊會出現「打開」。` : '點一下就打開，看完整的內容。' },
    { at: ['.linked-row'], title: '這張表和哪些表有關', text: `${to ? `這裡的「${to.name}」是從「${to.linkTable}」挑的，那邊改了，這裡也跟著變。` : `「${from?.name}」的每一筆，會從這張表挑一筆。`}按名稱就跳過去看。` },
    { at: phone ? ['.toolbar'] : ['.search'], title: '只看需要的那幾筆', text: `${phone ? '在這裡搜尋和篩選。' : '打幾個字就能搜尋，也可以按「篩選」挑條件。'}只有你的畫面會變，不會動到資料。` },
    canArrange(table)
      ? { at: ['.table-head .tabs', '.tabs'], title: '同一份資料，換個樣子看', text: '按「＋」能加上日曆、看板或圖表，資料還是同一份。' }
      : { at: table.views.length ? ['.table-head .tabs', '.tabs'] : [], title: '同一份資料，換個樣子看', text: '同事存好的畫面排在這裡，按一下就換。' },
    { at: phone || !canCreate ? [] : ['.side-menu[data-use=new-table]'], title: '放進自己的清單', text: '貼上 Excel 的內容、匯入檔案，或挑一個範本，都從這裡開始。' },
    { at: ['.help-button'], title: '忘了就按「怎麼用」', text: '每件事都有步驟，也能把按鈕圈給你看。這個導覽在最上面，隨時可以重看。' },
  ]
}

const find = (step: Step) => step.at.flatMap((s) => [...document.querySelectorAll<HTMLElement>(s)]).find((e) => e.checkVisibility())

interface Box { left: number; top: number; right: number; bottom: number }
/** 目前真的看得到的範圍；比畫面長或寬的，只圈看得到的那一段。 */
function boxOf(e: HTMLElement): Box {
  let { left, top, right, bottom } = e.getBoundingClientRect()
  const cut = (b: Box) => { left = Math.max(left, b.left); top = Math.max(top, b.top); right = Math.min(right, b.right); bottom = Math.min(bottom, b.bottom) }
  for (let up = e.parentElement; up && up !== document.body; up = up.parentElement) if (getComputedStyle(up).overflow !== 'visible') cut(up.getBoundingClientRect())
  cut({ left: 0, top: 0, right: innerWidth, bottom: innerHeight })
  return { left, top, right, bottom }
}

const GAP = 14, EDGE = 12
/** 說明放在圈起來的旁邊，不能蓋住它；四邊都放不下才貼在畫面下面。 */
function beside(b: Box, width: number, height: number): CSSProperties {
  const x = Math.min(Math.max(b.left, EDGE), innerWidth - width - EDGE), y = Math.min(Math.max(b.top, EDGE), innerHeight - height - EDGE)
  if (b.bottom + GAP + height + EDGE <= innerHeight) return { left: x, top: b.bottom + GAP }
  if (b.right + GAP + width + EDGE <= innerWidth) return { left: b.right + GAP, top: y }
  if (b.top - GAP - height >= EDGE) return { left: x, top: b.top - GAP - height }
  if (b.left - GAP - width >= EDGE) return { left: b.left - GAP - width, top: y }
  return { left: x, top: innerHeight - height - EDGE }
}

/** 一步一步圈出畫面上的東西。開著時底下按不到，才不會走到一半換了畫面。 */
export function Tour({ onEnd, ...who }: Parameters<typeof stepsOf>[0] & { onEnd: () => void }) {
  const [steps, setSteps] = useState<Step[] | null>(null)
  const [n, setN] = useState(0)
  const all = useMemo(() => stepsOf(who), [who.table, who.tables, who.canCreate, who.phone])
  // 資料還在讀、或有別的視窗開著時先等著；這張表沒有的步驟就不說。
  useEffect(() => {
    if (steps) return
    const timer = setInterval(() => {
      if (!document.querySelector('.grid, .cards')?.checkVisibility() || document.querySelector('dialog[open]')) return
      setSteps(all.filter(find))
    }, 100)
    return () => clearInterval(timer)
  }, [steps, all])
  return steps && steps.length > 0 && <TourCard key="card" step={steps[Math.min(n, steps.length - 1)]!} n={n} of={steps.length} onGo={setN} onEnd={onEnd} />
}

function TourCard({ step, n, of, onGo, onEnd }: { step: Step; n: number; of: number; onGo: (n: number) => void; onEnd: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), card = useRef<HTMLDivElement>(null), ring = useRef<HTMLDivElement>(null), next = useRef<HTMLButtonElement>(null)
  const last = n === of - 1
  useLayoutEffect(() => { if (!dialog.current!.open) dialog.current!.showModal() }, [])
  // 畫面會因為資料讀完、轉方向而移動，所以一直跟著。
  useLayoutEffect(() => {
    find(step)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    next.current!.focus()
    let frame = 0, before = ''
    const follow = () => {
      frame = requestAnimationFrame(follow)
      const target = find(step), b = target && boxOf(target), { offsetWidth: w, offsetHeight: h } = card.current!
      const now = JSON.stringify([b, w, h, innerWidth, innerHeight])
      if (now === before) return
      before = now
      // 要指的東西不見了，說明仍留在畫面中間。
      const at = b ?? { left: innerWidth / 2, right: innerWidth / 2, top: innerHeight / 2, bottom: innerHeight / 2 }
      const px = (o: object) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, `${v}px`]))
      Object.assign(card.current!.style, px(beside(at, w, h)))
      const out = b ? 4 : 0, left = Math.max(at.left - out, 2), top = Math.max(at.top - out, 2)
      Object.assign(ring.current!.style, px({ left, top, width: Math.min(at.right + out, innerWidth - 2) - left, height: Math.min(at.bottom + out, innerHeight - 2) - top }))
    }
    follow()
    return () => cancelAnimationFrame(frame)
  }, [step])
  const forward = () => (last ? onEnd() : onGo(n + 1))
  return (
    <dialog ref={dialog} className="tour" aria-label="認識畫面" onCancel={(e) => { e.preventDefault(); onEnd() }}
      onKeyDown={(e) => { if (e.key === 'ArrowRight' && !last) onGo(n + 1); else if (e.key === 'ArrowLeft' && n > 0) onGo(n - 1) }}>
      {/* 看到圈起來的會想按，按了就往下一步。 */}
      <div ref={ring} className="tour-ring" onClick={forward} />
      <div ref={card} className="tour-card">
        <div aria-live="polite">
          <h2>{step.title}</h2>
          <p>{step.text}</p>
        </div>
        <div className="tour-foot">
          <span className="hint">{n + 1} / {of}</span>
          {!last && <button className="link" onClick={onEnd}>跳過</button>}
          {n > 0 && <button onClick={() => onGo(n - 1)}>上一步</button>}
          <button ref={next} className="primary" onClick={forward}>{last ? '知道了' : '下一步'}</button>
        </div>
        {n === 0 && <p className="hint">跳過也沒關係，按「怎麼用」就能再看。</p>}
      </div>
    </dialog>
  )
}
