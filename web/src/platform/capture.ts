import { toBlob } from '../row/pictures.tsx'

/** 畫面上叫得出名字的一塊，圈起來時就知道圈到哪裡。位置是佔整張圖的比例。 */
export interface Part { name: string; x: number; y: number; w: number; h: number }
/** covered 蓋住了資料；open 是原本的樣子，只留在這一頁，本人選了才會送出。 */
export interface Captured { covered: Blob; open: Blob; parts: Part[] }

const SVG = 'http://www.w3.org/2000/svg', HTML = 'http://www.w3.org/1999/xhtml'
/** 這些地方是表格的樣子，不是內容：表名、欄名與畫面的名稱。 */
const SHAPE = 'h1, th[data-field], .side-tables, .views, .linked-row, .record-field > label'
/** 這些地方一定是內容。 */
const CONTENT = 'td, .card, .record-field, .chip'
const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/

/** 介面的字都寫在程式檔裡；在那裡找不到的就當成資料。讀不到程式檔時全部都蓋住。 */
let words: Promise<string> | undefined
const ownWords = () => (words ??= Promise.all([...document.querySelectorAll<HTMLScriptElement>('script[type=module][src]')].map((s) => fetch(s.src, { cache: 'force-cache' }).then((r) => (r.ok ? r.text() : ''), () => ''))).then((all) => all.join('\n')))
/** 引號裡的多半是名稱或內容，數字是資料，都不算介面的字。 */
const isOurs = (text: string, own: string) => !/[「\d]/.test(text) && text.split(/\s{2,}|\n/).every((piece) => !piece.trim() || own.includes(piece.trim()))

const visible = (r: DOMRect) => r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight

/** 位置要在截的當下就記，名字是不是介面的字之後再查。 */
function partsNow() {
  const found: { part: Part; sure: boolean; said: string }[] = []
  const add = (said: string, what: string, sure: boolean, r: { left: number; top: number; right: number; bottom: number }) => {
    const x = Math.max(0, r.left), y = Math.max(0, r.top), w = Math.min(innerWidth, r.right) - x, h = Math.min(innerHeight, r.bottom) - y
    if (w > 0 && h > 0) found.push({ said, sure, part: { name: `「${said}」${what}`, x: x / innerWidth, y: y / innerHeight, w: w / innerWidth, h: h / innerHeight } })
  }
  // 視窗打開時，後面的按不到，也不會是要說的。
  const top = [...document.querySelectorAll('dialog[open]:not([data-feedback])')].at(-1) ?? document.body
  for (const e of top.querySelectorAll<HTMLElement>('button, a, summary, select, input, textarea, th[data-field], h1, h2, h3')) {
    const r = e.getBoundingClientRect()
    if (e.closest('[data-feedback]') || !visible(r) || !e.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue
    // 圈了一整欄時，說的是那一欄，不是欄名那一格。
    if (e.matches('th')) { add(e.dataset.field!, '欄', true, { left: r.left, right: r.right, top: r.top, bottom: e.closest('table')!.getBoundingClientRect().bottom }); continue }
    if (e.closest(CONTENT)) continue
    const field = e.matches('input, select, textarea')
    const said = ((field && (e as HTMLInputElement).labels?.[0]?.innerText) || e.getAttribute('aria-label') || e.getAttribute('placeholder') || (field ? '' : e.innerText)).replace(/[▾⋯＋↶]/g, '').replace(/\s+/g, ' ').trim()
    if (said && said.length <= 24) add(said, field ? '輸入格' : e.matches('h1, h2, h3') ? '標題' : '按鈕', !!e.closest(SHAPE), r)
  }
  return found
}

/** 圈到的是哪一個：重疊得最剛好的那一個；都不像就不猜。 */
export function partAt(parts: Part[], m: Omit<Part, 'name'>): string | null {
  let best: { name: string; fit: number } | null = null
  for (const p of parts) {
    const both = Math.max(0, Math.min(p.x + p.w, m.x + m.w) - Math.max(p.x, m.x)) * Math.max(0, Math.min(p.y + p.h, m.y + m.h) - Math.max(p.y, m.y))
    const fit = both / (p.w * p.h + m.w * m.h - both)
    if (both && (!best || fit > best.fit)) best = { name: p.name, fit }
  }
  return best && best.fit > .08 ? best.name : null
}

/** 捲過的地方，在圖裡要移到一樣的位置；黏在邊上的欄名與第一欄另外算移了多少。 */
function stuckBy(): Map<Element, [number, number]> {
  const stuck = [...document.body.querySelectorAll<HTMLElement>('*')].filter((e) => getComputedStyle(e).position === 'sticky')
  const now = stuck.map((e) => e.getBoundingClientRect())
  const rule = document.createElement('style')
  rule.textContent = '[data-unstuck] { position: relative !important; inset: auto !important; }'
  document.head.append(rule)
  for (const e of stuck) e.dataset.unstuck = ''
  const then = stuck.map((e) => e.getBoundingClientRect())
  for (const e of stuck) delete e.dataset.unstuck
  rule.remove()
  const moved = new Map<Element, [number, number]>(stuck.map((e, i) => [e, [now[i]!.left - then[i]!.left, now[i]!.top - then[i]!.top]]))
  // 外層也黏著時，外層已經帶著它移過了。
  const outer = (e: Element): [number, number] => { for (let up = e.parentElement; up; up = up.parentElement) { const m = moved.get(up); if (m) return m } return [0, 0] }
  return new Map(stuck.map((e) => { const [x, y] = moved.get(e)!, [ox, oy] = outer(e); return [e, [x - ox, y - oy]] }))
}

/** 圖裡的螢幕寬度、能不能滑過去都和這裡不同，所以現在符合的條件先挑好。 */
const rulesIn = (list: CSSRuleList): string => [...list].map((r) => (r instanceof CSSMediaRule ? (matchMedia(r.conditionText).matches ? rulesIn(r.cssRules) : '') : r.cssText)).join('\n')
const css = () => [...document.styleSheets].map((s) => { try { return rulesIn(s.cssRules) } catch { return '' } }).join('\n')
  // 圖裡最外層是 SVG，不是網頁，所以 :root 換成同樣優先的寫法。
  .replaceAll(':root', '[data-shot-root]')

/** 照抄現在的畫面。同步做完，選單還沒收起來就先記下來。 */
export function copyScreen() {
  const stuck = stuckBy(), parts = partsNow()
  const texts: { node: Text; from: Element }[] = [], boxes: { at: HTMLElement; kind: 'field' | 'picture' }[] = []
  const copy = (e: Element): Node | null => {
    if (e.matches('script, style, link, meta, title, noscript, template, [data-feedback]')) return null
    if (!e.closest('head') && !(e instanceof HTMLHtmlElement) && !(e instanceof HTMLBodyElement) && !(e instanceof SVGElement) && !(e instanceof HTMLOptionElement) && getComputedStyle(e).display === 'none') return null
    if (e instanceof HTMLIFrameElement || e instanceof HTMLVideoElement || e instanceof HTMLCanvasElement || e instanceof HTMLImageElement) {
      const r = e.getBoundingClientRect(), box = document.createElement('img')
      for (const a of e.attributes) if (!/^(src|srcset|srcdoc|on|loading)/.test(a.name)) box.setAttribute(a.name, a.value)
      Object.assign(box.style, { width: `${e.clientWidth || r.width}px`, height: `${e.clientHeight || r.height}px` })
      try {
        if (e instanceof HTMLCanvasElement) box.src = e.toDataURL()
        else if (e instanceof HTMLImageElement && e.complete && e.naturalWidth) {
          const c = document.createElement('canvas'), k = Math.min(1, 800 / e.naturalWidth)
          c.width = Math.max(1, e.naturalWidth * k); c.height = Math.max(1, e.naturalHeight * k)
          c.getContext('2d')!.drawImage(e, 0, 0, c.width, c.height)
          box.src = c.toDataURL('image/webp', .8)
        }
      } catch { /* 別的網站的圖讀不到，留空白。 */ }
      boxes.push({ at: box, kind: 'picture' })
      return box
    }
    const to = e.cloneNode(false) as HTMLElement
    for (const a of [...to.attributes]) if (/^on/i.test(a.name) || a.name === 'autofocus') to.removeAttribute(a.name)
    if (e instanceof HTMLInputElement) {
      to.setAttribute('value', e.value); to.toggleAttribute('checked', e.checked)
      if (!/^(checkbox|radio|button|submit|range|color)$/.test(e.type) && e.value) boxes.push({ at: to, kind: 'field' })
    } else if (e instanceof HTMLTextAreaElement) { to.textContent = e.value; if (e.value) boxes.push({ at: to, kind: 'field' }); return to }
    else if (e instanceof HTMLOptionElement) to.toggleAttribute('selected', e.selected)
    for (const c of e.childNodes) {
      if (c instanceof Text) { const t = document.createTextNode(c.data); to.append(t); if (c.data.trim()) texts.push({ node: t, from: e }) }
      else if (c instanceof Element) { const n = copy(c); if (n) to.append(n) }
    }
    const by = stuck.get(e)
    if (by) { to.style.setProperty('position', 'relative', 'important'); to.style.setProperty('inset', 'auto', 'important'); if (by[0] || by[1]) to.style.transform = `translate(${by[0]}px, ${by[1]}px)` }
    if ((e.scrollLeft || e.scrollTop) && !(e instanceof HTMLHtmlElement)) for (const c of to.children) if (c instanceof HTMLElement) c.style.transform = `translate(${-e.scrollLeft}px, ${-e.scrollTop}px) ${c.style.transform}`
    if (e instanceof HTMLDialogElement && e.open) {
      const r = e.getBoundingClientRect(), over = document.createElement('div'), both = document.createDocumentFragment()
      over.setAttribute('style', `position:fixed;inset:0;z-index:9000;background:${getComputedStyle(e, '::backdrop').backgroundColor}`)
      to.setAttribute('style', `${to.getAttribute('style') ?? ''};position:fixed!important;margin:0!important;left:${r.left}px;top:${r.top}px;width:${r.width}px!important;height:${r.height}px!important;max-width:none;max-height:none;z-index:9001`)
      both.append(over, to)
      return both
    }
    return to
  }
  const root = copy(document.documentElement) as HTMLElement
  root.setAttribute('data-shot-root', '')
  root.style.colorScheme = getComputedStyle(document.documentElement).colorScheme === 'dark' || (/light dark|normal/.test(getComputedStyle(document.documentElement).colorScheme) && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light'
  const width = innerWidth, height = innerHeight, rules = css(), background = getComputedStyle(document.body).backgroundColor

  const draw = async () => {
    const style = document.createElement('style')
    style.textContent = `${rules}
      *, ::before, ::after { animation: none !important; transition: none !important; caret-color: transparent !important; }
      [data-shot-root], [data-shot-root] > body { width: ${width}px; height: ${height}px; margin: 0; overflow: hidden; display: block; } * { scrollbar-width: none !important; }
      x-bar { color: transparent !important; background: #aeb9b6 !important; border-radius: 3px; text-decoration: none !important; } x-bar * { color: transparent !important; }
      [data-bar] { color: transparent !important; -webkit-text-fill-color: transparent !important; } img[data-bar] { content-visibility: hidden; background: #aeb9b6 !important; }`
    root.querySelector('style[data-shot]')?.remove()
    style.dataset.shot = ''
    root.append(style)
    const svg = document.createElementNS(SVG, 'svg'), inside = document.createElementNS(SVG, 'foreignObject')
    for (const [k, v] of Object.entries({ width, height })) { svg.setAttribute(k, String(v)); inside.setAttribute(k, String(v)) }
    svg.append(inside); inside.append(root)
    const text = new XMLSerializer().serializeToString(svg).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    const image = new Image()
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`
    await image.decode()
    const canvas = document.createElement('canvas'), k = Math.max(1, Math.min(2, devicePixelRatio))
    canvas.width = width * k; canvas.height = height * k
    const pen = canvas.getContext('2d')!
    pen.fillStyle = background === 'rgba(0, 0, 0, 0)' ? '#fff' : background
    pen.fillRect(0, 0, canvas.width, canvas.height)
    pen.drawImage(image, 0, 0, canvas.width, canvas.height)
    return toBlob(canvas, .92)
  }

  const cover = (own: string | null) => {
    for (const { node, from } of texts) {
      // 沒有要蓋資料時，帳號還是要蓋：不附 email 的人不能從圖裡被認出來。
      const keep = own === null ? !EMAIL.test(node.data) : !EMAIL.test(node.data) && (from.closest(SHAPE) || (!from.closest(CONTENT) && isOurs(node.data, own)))
      if (keep || node.parentElement?.localName === 'x-bar') continue
      if (from instanceof SVGElement) { node.data = '█'.repeat(Math.min(6, node.data.length)); continue }
      if (from instanceof HTMLOptionElement) { node.data = '███'; continue }
      const bar = document.createElementNS(HTML, 'x-bar')
      node.replaceWith(bar); bar.append(node)
    }
    if (own !== null) for (const { at, kind } of boxes) { at.setAttribute('data-bar', ''); if (kind === 'picture') at.removeAttribute('src') }
  }

  return async (): Promise<Captured> => {
    const own = await ownWords()
    cover(null)
    const open = await draw()
    cover(own)
    return { open, covered: await draw(), parts: parts.filter((p) => p.sure || isOurs(p.said, own)).map((p) => p.part) }
  }
}
