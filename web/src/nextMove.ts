import { useEffect } from 'react'
import type { Move } from '../../shared/practice.ts'

/** 只比字，不管空白、「＋」「▾」「⋯」和千分位。 */
const plain = (text: string | null | undefined) => (text ?? '').replace(/[\s＋+▾⋯…,]/g, '')
const seen = (e: Element) => e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().width > 0
const all = (root: ParentNode, selector: string) => [...root.querySelectorAll<HTMLElement>(selector)].filter((e) => seen(e) && !e.closest('.practice'))

/** 表格裡的一格。欄位多時畫面外的不畫出來，所以照左右的位置找，不數第幾格。 */
function cellOf(row: string, field: string) {
  const head = document.querySelector(`.grid thead [data-field="${CSS.escape(field)}"]`)
  if (!head) return undefined
  const left = head.getBoundingClientRect().left
  const line = all(document, '.grid tbody tr').find((tr) => [...tr.querySelectorAll('td')].some((td) => plain(td.textContent) === plain(row)))
  return [...line?.querySelectorAll<HTMLElement>('td') ?? []].find((td) => Math.abs(td.getBoundingClientRect().left - left) < 3)
}

function find(move: Move, root: ParentNode): HTMLElement | undefined {
  if ('cell' in move) return root === document ? cellOf(move.cell, move.field) : undefined
  if (move.at) return all(root, move.at)[0]
  if ('act' in move) return undefined
  const want = plain(move.press), within = all(root, 'button, label, summary, a')
  return within.find((e) => plain(e.textContent) === want) ?? within.find((e) => plain(e.textContent).startsWith(want))
}

/** 名稱旁邊真正要填的那一格。 */
const controlOf = (e: HTMLElement) => (e instanceof HTMLSelectElement || e instanceof HTMLInputElement ? e : (e as HTMLLabelElement).control ?? e.querySelector('input, select, textarea')) as HTMLInputElement | HTMLSelectElement | null

/** 這一樣已經選好、填好或打勾了，就換下一樣。next 是接著要打的字。 */
function settled(e: HTMLElement, move: Move, next: Move | undefined) {
  if (e.getAttribute('aria-pressed') === 'true' || e.hasAttribute('aria-current')) return true
  const want = next && 'act' in next ? plain(next.act) : ''
  if (e.tagName === 'TD') return !!want && (plain(e.textContent) === want || (want.startsWith('今天') && /\d/.test(e.textContent!)))
  const control = controlOf(e)
  if (!control) return false
  if (control instanceof HTMLInputElement && ['checkbox', 'radio'].includes(control.type)) return control.checked
  // 取什麼名稱都可以。
  if ('press' in move && move.press === '名稱') return !!control.value.trim()
  return !!want && plain(control instanceof HTMLSelectElement ? control.selectedOptions[0]?.textContent : control.value).includes(want)
}

/** 現在該按畫面上的哪裡：先看打開的選單，再看視窗、旁邊的內容，最後才是整個畫面。 */
export function nextMove(way: Move[]): HTMLElement | undefined {
  const open = (root: ParentNode) => way.map((move) => find(move, root)).flatMap((e, i, found) => { const move = way[i]!; return e && found.indexOf(e) === i && !settled(e, move, way[i + 1]) ? [{ first: i > 0 || ('press' in move && !!move.first), e }] : [] })
  const dialog = [...document.querySelectorAll<HTMLElement>('dialog[open]')].at(-1)
  // 正在挑關卡，不是在做這一步。
  if (dialog?.querySelector('.practice-stage, .practice-scenes')) return undefined
  for (const layer of all(dialog ?? document, '.popover').toReversed()) { const [first] = open(layer); if (first) return first.e }
  if (dialog) return open(dialog)[0]?.e ?? all(dialog, '.primary:not(:disabled)')[0]
  for (const panel of all(document, '.panel')) {
    const [first] = open(panel)
    if (first) return first.e
    if (way.some((m, i) => i > 0 && find(m, panel))) return all(panel, '.primary:not(:disabled)')[0]
  }
  // 第一樣通常是打開選單，一直都在；後面的看得到，就表示已經打開過了。
  const here = open(document)
  return (here.find((o) => o.first) ?? here[0])?.e ?? (way[0] && !('act' in way[0]) ? all(document, '.views > button:not([aria-current]), main button').find((e) => ['全部資料', '改看表格'].includes(plain(e.textContent)) && !e.hasAttribute('aria-current'))
    // 手機上「改看表格」收在這裡面。
    ?? all(document, 'main .toolbar button[aria-expanded=false]').find((e) => plain(e.textContent) === '其他工具') : undefined)
}

/** 把下一個要按的地方圈起來，跟著他做的事換；沒有要指的時候給 null。 */
export function useNextMove(way: Move[] | null) {
  const key = JSON.stringify(way)
  useEffect(() => {
    let marked: HTMLElement | undefined
    const mark = (e: HTMLElement | undefined) => {
      if (e === marked && (!e || e.hasAttribute('data-next'))) return
      marked?.removeAttribute('data-next'); marked = e
      if (!e) return
      e.setAttribute('data-next', '')
      e.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    const look = () => {
      const e = document.hidden || !way ? undefined : nextMove(way)
      // 欄位的名稱在上面，圈真正要按的那一格。
      const control = e?.tagName === 'LABEL' ? controlOf(e) : null
      mark(control && !['checkbox', 'radio'].includes(control.type) ? control : e)
    }
    look()
    const timer = setInterval(look, 300)
    return () => { clearInterval(timer); mark(undefined) }
  // way 每次都是新的陣列，內容一樣就不重來。
  }, [key])
}
