import { useEffect, useState } from 'react'
import type { Cell, Move } from '../../../shared/learn/practice.ts'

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
  // 左邊的表格清單裡可能剛好有同名的表，要按那裡的都寫了位置。
  const within = all(root, 'button, label, summary, a').filter((e) => e !== tab && !(root === document && e.closest('.sidebar, .bottombar')))
  return within.find((e) => plain(e.textContent) === want) ?? within.find((e) => plain(e.textContent).startsWith(want)) ?? (move.or ? within.find((e) => plain(e.textContent).startsWith(plain(move.or))) : undefined)
}

/** 名稱旁邊真正要填的那一格。 */
const controlOf = (e: HTMLElement) => (e.matches('input, select, textarea') ? e : (e as HTMLLabelElement).control ?? e.querySelector('input, select, textarea')) as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null

/** 每一格一開始寫的；只說要改、沒說改成什麼的，和它不一樣就算改好了。 */
const before = new WeakMap<HTMLElement, string>()
/** 表格的格子會重畫，用第幾列、哪一欄記。 */
const cells = new Map<string, string>()
let doing = ''
/** 上一次按的是不是圈起來的；每個視窗打開時記一次。 */
let followed = false
const opened = new WeakMap<Element, boolean>()

/** 這一樣已經選好、填好或打勾了，就換下一樣。next 是接著要打的字。 */
function settled(e: HTMLElement, move: Move, next: Move | undefined) {
  // 要的畫面已經打開了，不必再按一次，不然會多做一張。
  if (!('cell' in move) && move.until && all(document, move.until).length) return true
  // 工具已經打開了，再按一次會收起來。
  if (e.closest('.toolbar') && e.getAttribute('aria-expanded') === 'true') return true
  if (e.getAttribute('aria-pressed') === 'true' || e.querySelector(':scope > .check[data-on=true]') || e.hasAttribute('aria-current')) return true
  const want = next && 'act' in next ? plain(next.act) : ''
  if (e.tagName === 'TD' && e.dataset.kind === 'checkbox') return !!e.querySelector('[data-on=true]')
  if ('cell' in move && move.change) { const key = `${move.cell} ${move.field}`, text = plain(e.textContent); if (!cells.has(key)) cells.set(key, text); return text !== cells.get(key) }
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
export function nextMove(way: Move[], /** 填好的格子；捲到旁邊、看不到時才記得。 */ filled = new Set<number>(), still = false, /** 視窗是照著圈的打開的。 */ led = true): Next | undefined {
  const open = (root: ParentNode) => way.flatMap((move, i) => { const e = find(move, root); if (e && 'cell' in move && settled(e, move, way[i + 1])) filled.add(i); return e && !settled(e, move, way[i + 1]) ? [{ first: i > 0 || ('press' in move && !!move.first), e, i }] : [] })
  const save = (root: ParentNode) => { const e = all(root, '.primary:not(:disabled)')[0]; return e && { e } }
  const dialog = [...document.querySelectorAll<HTMLElement>('dialog[open]')].at(-1)
  // 正在挑關卡，不是在做這一步。
  if (dialog?.querySelector('.practice-stage')) return undefined
  // 還沒到那張表：只指剛搬好的視窗，別的視窗不替他按。
  if (way[0] && 'press' in way[0] && way[0].only) return open(dialog ?? document)[0]
  // 這一步要在哪個畫面上做；沒有寫就是整張表。
  const on = way.flatMap((m) => ('press' in m && m.tab ? [m.press] : []))[0] ?? HOME
  for (const layer of all(dialog ?? document, '.popover').toReversed()) {
    const [first] = open(layer)
    if (first) return first
    // 手機上打開了畫面的清單，是要換到那一個。
    const back = layer.matches('.more-tabs *') && all(layer, 'button:not([aria-current])').find((e) => plain(e.textContent) === plain(on))
    if (back) return { e: back }
    // 手機上寬表的排法蓋住整張表，這裡面沒有要按的就先收起來。
    const fold = layer.matches('.wide-setup') && matchMedia('(max-width: 760px)').matches && all(layer, '.close')[0]
    if (fold) return { e: fold }
  }
  // 和這一步無關、自己打開的視窗，不替他按裡面的按鈕。
  if (dialog) return open(dialog)[0] ?? (led || way.some((m) => find(m, dialog)) ? save(dialog) : undefined)
  for (const panel of all(document, '.panel, .bar-card, .cell-panel')) {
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
  const back = find({ press: on, tab: true }, document), away = back === tabOnPhone() ? back : undefined
  const e = away ?? all(document, '.views > button:not([aria-current]), main button').find((e) => e !== tabOnPhone() && [plain(on), '改看表格'].includes(plain(e.textContent)) && !e.hasAttribute('aria-current'))
    // 手機上「改看表格」收在這裡面。
    ?? all(document, 'main .toolbar button[aria-expanded=false]').find((e) => plain(e.textContent) === '其他工具')
  return e && { e }
}

/** 把下一個要按的地方圈起來，跟著他做的事換；沒有要指的時候給 null。回傳現在有沒有圈，旁邊的按鈕就不必再圈一次。 */
export function useNextMove(way: Move[] | null) {
  const [on, setOn] = useState(false)
  const key = JSON.stringify(way)
  useEffect(() => {
    let marked: HTMLElement | undefined, touched = 0
    const click = (e: Event) => { followed = !!marked?.contains(e.target as Node) }
    const isLed = () => { const d = [...document.querySelectorAll('dialog[open]')].at(-1); if (!d) return true; if (!opened.has(d)) opened.set(d, followed); return opened.get(d)! }
    // 檢查做對了沒時會先不圈，回來還是同一步。
    if (way && doing !== key) { doing = key; cells.clear() }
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
      if (!top || !(e.contains(top) || top.contains(e) || top.closest('.toast, .popover'))) {
        e.scrollIntoView({ block: 'center', inline: 'nearest' })
        // 手機上表格會對齊欄位的邊緣，只捲一點會被推回去；讓那一欄緊接在固定的欄位後面。
        const grid = x >= innerWidth - 8 && e.closest<HTMLElement>('.grid'), edge = grid && grid.querySelector('thead .frozen-last')?.getBoundingClientRect().right
        if (grid && edge) grid.scrollLeft += e.getBoundingClientRect().left - edge
      }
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
      const found = document.hidden || !way ? undefined : nextMove(way, filled, Date.now() - touched < 4000, isLed())
      // 可以複選的清單勾好了還開著，會蓋住下一樣；先按「選好了」。
      const finish = found && !found.e.closest('.choices') && all(document, '.choices.multi .finish .primary')[0]
      const next: Next | undefined = finish ? { e: finish } : found, e = next?.e
      // 欄位的名稱在上面，圈真正要按的那一格。
      const control = e?.tagName === 'LABEL' ? controlOf(e) : null
      mark(control && !['checkbox', 'radio', 'file'].includes(control.type) ? control : e)
      setOn(!!marked)
      if (marked) show(marked)
      if (way && next) point(next.i)
      say(next?.i)
    }
    const moved = () => { touched = Date.now() }
    look()
    const timer = setInterval(look, 300)
    addEventListener('click', click, true); addEventListener('wheel', moved, { passive: true }); addEventListener('touchmove', moved, { passive: true })
    return () => { clearInterval(timer); mark(undefined); cue.remove(); removeEventListener('click', click, true); removeEventListener('wheel', moved); removeEventListener('touchmove', moved) }
  // way 每次都是新的陣列，內容一樣就不重來。
  }, [key])
  return on
}
