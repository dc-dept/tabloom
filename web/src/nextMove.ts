import { useEffect } from 'react'
import type { Cell, Move } from '../../shared/practice.ts'

/** 只比字，不管空白、「＋」「▾」「⋯」和千分位。 */
const plain = (text: string | null | undefined) => (text ?? '').replace(/[\s＋+▾⋯…,]/g, '')
const seen = (e: Element) => e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().width > 0
const all = (root: ParentNode, selector: string) => [...root.querySelectorAll<HTMLElement>(selector)].filter((e) => seen(e) && !e.closest('.practice'))

/** 表格裡的一格。欄位多時畫面外的不畫出來，所以照左右的位置找，不數第幾格。 */
function cellOf({ cell: row, field, has }: Cell) {
  const head = document.querySelector(`.grid thead [data-field="${CSS.escape(field)}"]`)
  if (!head) return undefined
  const left = head.getBoundingClientRect().left, says = (tr: Element, text: string) => [...tr.querySelectorAll('td')].some((td) => plain(td.textContent) === plain(text))
  const line = all(document, '.grid tbody tr').find((tr) => says(tr, row) && (!has || says(tr, has)))
  return [...line?.querySelectorAll<HTMLElement>('td') ?? []].find((td) => Math.abs(td.getBoundingClientRect().left - left) < 3)
}
/** 那一欄在右邊、還沒畫出來時，替他往右捲；到底了就從左邊重來。 */
function reach() {
  const grid = all(document, '.grid')[0]
  if (grid) grid.scrollLeft = grid.scrollLeft + grid.clientWidth >= grid.scrollWidth - 2 ? 0 : grid.scrollLeft + 140
}

/** 手機上存好的畫面收成一顆，寫著正在看哪一個。 */
const tabOnPhone = () => all(document, '.more-tabs > button[aria-label^=換個畫面]')[0]
const HOME = '全部資料'

function find(move: Move, root: ParentNode): HTMLElement | undefined {
  if ('cell' in move) return root === document ? cellOf(move) : undefined
  if (move.at) {
    const some = all(root, move.at), has = plain(move.has), e = some.find((e) => plain(e.textContent).startsWith(has)) ?? some.find((e) => plain(e.textContent).includes(has))
    if (e && 'on' in move && move.on) return e.querySelector<HTMLElement>(move.on) ?? e
    // 手機的選單裡也有同樣的按鈕，用名稱找。
    if (e || !(root as Element).matches?.('.popover')) return e
  }
  if ('act' in move) return undefined
  const want = plain(move.press), tab = tabOnPhone()
  // 已經在看了，或只有這一個畫面，就不用再換。
  if (move.tab && root === document && tab) return plain(tab.querySelector('.name')?.textContent).includes(want) ? undefined : tab
  if (move.tab) return all(root, '.views > button, .more-tabs .popover button, .popover button').find((e) => plain(e.textContent).includes(want))
  const within = all(root, 'button, label, summary, a').filter((e) => e !== tab)
  return within.find((e) => plain(e.textContent) === want) ?? within.find((e) => plain(e.textContent).startsWith(want))
}

/** 名稱旁邊真正要填的那一格。 */
const controlOf = (e: HTMLElement) => (e.matches('input, select, textarea') ? e : (e as HTMLLabelElement).control ?? e.querySelector('input, select, textarea')) as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null

/** 每一格一開始寫的；只說要改、沒說改成什麼的，和它不一樣就算改好了。 */
const before = new WeakMap<HTMLElement, string>()

/** 這一樣已經選好、填好或打勾了，就換下一樣。next 是接著要打的字。 */
function settled(e: HTMLElement, move: Move, next: Move | undefined) {
  // 要的畫面已經打開了，不必再按一次，不然會多做一張。
  if (!('cell' in move) && move.until && all(document, move.until).length) return true
  // 工具已經打開了，再按一次會收起來。
  if (e.closest('.toolbar') && e.getAttribute('aria-expanded') === 'true') return true
  if (e.getAttribute('aria-pressed') === 'true' || e.hasAttribute('aria-current')) return true
  const want = next && 'act' in next ? plain(next.act) : ''
  if (e.tagName === 'TD' && e.dataset.kind === 'checkbox') return !!e.querySelector('[data-on=true]')
  if (e.tagName === 'TD') return !!want && (plain(e.textContent) === want || (want.startsWith('今天') && /\d/.test(e.textContent!)))
  const control = controlOf(e)
  if (!control || control.type === 'file') return false
  if (control instanceof HTMLInputElement && ['checkbox', 'radio'].includes(control.type)) return control.checked
  if ('press' in move && move.clear) return !control.value
  // 自己寫的，有寫就好。
  if ('act' in move) return !!control.value.trim()
  if ('press' in move && move.change) { if (!before.has(control)) before.set(control, control.value); return control.value !== before.get(control) }
  // 取什麼名稱都可以。
  if ('press' in move && move.press === '名稱') return !!control.value.trim()
  return !!want && plain(control instanceof HTMLSelectElement ? control.selectedOptions[0]?.textContent : control.value).includes(want)
}

/** 現在該按畫面上的哪裡，和它是第幾樣：先看打開的選單，再看視窗、旁邊的內容，最後才是整個畫面。 */
export interface Next { e: HTMLElement; i?: number }
export function nextMove(way: Move[], /** 填好的格子；捲到旁邊、看不到時才記得。 */ filled = new Set<number>(), still = false): Next | undefined {
  const open = (root: ParentNode) => way.flatMap((move, i) => { const e = find(move, root); if (e && 'cell' in move && settled(e, move, way[i + 1])) filled.add(i); return e && !settled(e, move, way[i + 1]) ? [{ first: i > 0 || ('press' in move && !!move.first), e, i }] : [] })
  const save = (root: ParentNode) => { const e = all(root, '.primary:not(:disabled)')[0]; return e && { e } }
  const dialog = [...document.querySelectorAll<HTMLElement>('dialog[open]')].at(-1)
  // 正在挑關卡，不是在做這一步。
  if (dialog?.querySelector('.practice-stage, .practice-scenes')) return undefined
  for (const layer of all(dialog ?? document, '.popover').toReversed()) { const [first] = open(layer); if (first) return first }
  if (dialog) return open(dialog)[0] ?? save(dialog)
  for (const panel of all(document, '.panel, .bar-card')) {
    const [first] = open(panel)
    if (first) return first
    if (way.some((m, i) => i > 0 && find(m, panel))) return save(panel)
    // 手機上一筆的內容蓋住整個畫面，和這一步無關就先關掉。
    if (panel.getBoundingClientRect().width >= innerWidth - 2) { const e = all(panel, 'header button.icon, [aria-label^=關]')[0]; return e && { e } }
  }
  // 一定要先做的還沒做，就不指後面的。
  const gate = way.findIndex((m, i) => { if (!('press' in m) || !m.first || (m.until && all(document, m.until).length)) return false; const e = find(m, document); return e ? !settled(e, m, way[i + 1]) : !m.tab })
  // 前面的格子都填好了，下一格還沒畫出來。
  const cell = gate < 0 && all(document, '.grid').length ? way.findIndex((m, i) => 'cell' in m && !filled.has(i)) : -1
  if (cell >= 0) {
    const e = find(way[cell]!, document)
    if (e && !settled(e, way[cell]!, way[cell + 1])) return { e, i: cell }
    if (!e && !still && !way.slice(0, cell).some((m) => 'press' in m && !m.first)) reach()
  }
  // 第一樣通常是打開選單，一直都在；後面的看得到，就表示已經打開過了。
  const cards = way.some((m) => 'cell' in m || m.at?.startsWith('.grid')) && all(document, '.cards').length > 0
  const here = cards ? open(document).filter((o) => o.first && !!(way[o.i] as { first?: true }).first) : open(document).filter((o) => gate < 0 || o.i <= gate), next = here.find((o) => o.first) ?? here[0]
  if (next || !way[0] || ('act' in way[0] && !cards) || way.some((m) => 'press' in m && !m.tab && m.until && all(document, m.until).length)) return next
  const back = find({ press: HOME, tab: true }, document), away = back === tabOnPhone() ? back : undefined
  const e = away ?? all(document, '.views > button:not([aria-current]), main button').find((e) => e !== tabOnPhone() && [HOME, '改看表格'].includes(plain(e.textContent)) && !e.hasAttribute('aria-current'))
    // 手機上「改看表格」收在這裡面。
    ?? all(document, 'main .toolbar button[aria-expanded=false]').find((e) => plain(e.textContent) === '其他工具')
  return e && { e }
}

/** 把下一個要按的地方圈起來，跟著他做的事換；沒有要指的時候給 null。 */
export function useNextMove(way: Move[] | null) {
  const key = JSON.stringify(way)
  useEffect(() => {
    let marked: HTMLElement | undefined, touched = 0
    const filled = new Set<number>()
    const mark = (e: HTMLElement | undefined) => {
      if (e === marked && (!e || e.hasAttribute('data-next'))) return
      marked?.removeAttribute('data-next'); marked = e
      if (!e) return
      e.setAttribute('data-next', ''); touched = 0
    }
    /** 上面的內容變多時，圈的會被推到看不到的地方，再捲回來；人自己在捲的時候不搶。 */
    let under = 0
    const show = (e: HTMLElement) => {
      if (Date.now() - touched < 4000) return
      const r = e.getBoundingClientRect(), x = r.left + Math.min(r.width / 2, 40), y = r.top + r.height / 2
      const top = document.elementFromPoint(x, y)
      // 手機上訊息會蓋住上面的工具；看過了就先收起來。
      const told = top?.closest<HTMLElement>('.toast')
      under = told ? under + 1 : 0
      if (told && under > 6 && matchMedia('(max-width: 760px)').matches) { under = 0; told.click() }
      if (!top || !(e.contains(top) || top.contains(e) || top.closest('.toast, .popover'))) e.scrollIntoView({ block: 'center', inline: 'nearest' })
    }
    /** 手機上視窗會蓋住下面那一串，要打什麼、選什麼就寫在圈的旁邊。 */
    const cue = document.createElement('p')
    cue.className = 'practice-cue'; cue.setAttribute('popover', 'manual'); cue.setAttribute('role', 'status')
    document.body.append(cue)
    const say = (i: number | undefined) => {
      const move = i === undefined ? undefined : way![i], after = i === undefined ? undefined : way![i + 1]
      const text = !move ? '' : 'act' in move ? move.act : ('cell' in move || move.fill) && after && 'act' in after ? after.act : ''
      const line = document.querySelector('.practice-way')?.getBoundingClientRect(), over = line && document.elementFromPoint(line.left + line.width / 2, line.top + line.height / 2)
      if (!text || !marked || !line || over?.closest('.practice')) { if (cue.matches(':popover-open')) cue.hidePopover(); return }
      if (cue.textContent !== text) cue.textContent = text
      // 重新打開才會在後來的視窗上面。
      if (!cue.matches(':popover-open')) cue.showPopover()
      const r = marked.getBoundingClientRect()
      cue.style.top = `${r.top > 44 ? r.top - 36 : r.bottom + 6}px`; cue.style.right = `${Math.max(8, innerWidth - r.right)}px`
    }
    /** 旁邊那一串也標出做到哪一樣；手機上只有一行，捲到那裡。 */
    const point = (i: number | undefined) => {
      for (const li of document.querySelectorAll<HTMLElement>('.practice-way > li')) {
        const now = Number(li.dataset.at) === i || Number(li.dataset.with) === i
        if (now === li.hasAttribute('data-now')) continue
        li.toggleAttribute('data-now', now)
        const line = li.parentElement!
        if (now && line.scrollWidth > line.clientWidth) line.scrollTo({ left: li.offsetLeft - line.offsetLeft - 20, behavior: 'smooth' })
      }
    }
    const look = () => {
      // 正在格子裡打字，打完再看。
      if (marked?.matches('.grid td') && marked.contains(document.activeElement)) return
      const next = document.hidden || !way ? undefined : nextMove(way, filled, Date.now() - touched < 4000), e = next?.e
      // 欄位的名稱在上面，圈真正要按的那一格。
      const control = e?.tagName === 'LABEL' ? controlOf(e) : null
      mark(control && !['checkbox', 'radio', 'file'].includes(control.type) ? control : e)
      if (marked) show(marked)
      if (way && next) point(next.i)
      say(next?.i)
    }
    const moved = () => { touched = Date.now() }
    look()
    const timer = setInterval(look, 300)
    addEventListener('wheel', moved, { passive: true }); addEventListener('touchmove', moved, { passive: true })
    return () => { clearInterval(timer); mark(undefined); cue.remove(); removeEventListener('wheel', moved); removeEventListener('touchmove', moved) }
  // way 每次都是新的陣列，內容一樣就不重來。
  }, [key])
}
