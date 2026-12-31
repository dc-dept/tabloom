import type { Page } from 'playwright-core'

/** 畫面上說明的字：成句的文字，不算使用者自己的資料、按鈕與欄位名稱。回傳總字數與最長的那一段。 */
/** 使用者自己的資料、操作的按鈕，以及圖上的標示。 */
export const words = (page: Page) => page.evaluate(() => {
  const root = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body
  const DATA = '.grid td, .tile table, .tile li, .card, .find-row, .cross-box, .time-box, .calendar, dd, h1, h2, h3, .tallies, textarea, input, select, option, button, a, summary'
  const found: string[] = []
  const blocks = new Map<Element, string>()
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let t = texts.nextNode(); t; t = texts.nextNode()) {
    const e = t.parentElement!
    if (!t.textContent!.trim() || e.closest(DATA) || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
    const r = e.getBoundingClientRect()
    if (r.width <= 1 || r.height <= 1) continue
    let block: Element = e
    while (block !== root && /inline/.test(getComputedStyle(block).display) && block.parentElement) block = block.parentElement
    blocks.set(block, (blocks.get(block) ?? '') + t.textContent)
  }
  for (const text of blocks.values()) {
    const plain = text.replace(/\s+/g, ' ').trim()
    // 有標點的句子才算說明；標題、標籤與數字不算。
    if (/[，。；]/.test(plain) && plain.length > 8) found.push(plain)
  }
  return { total: found.reduce((n, t) => n + t.length, 0), longest: found.sort((a, b) => b.length - a.length).slice(0, 4) }
})

/** 把說明遮成灰條，按鈕、欄位名稱、數字與錯誤訊息留著：不讀說明的人看到的就是這樣。 */
export const skim = (page: Page) => page.evaluate(() => {
  if (!document.querySelector('#skim')) {
    const css = document.createElement('style')
    css.id = 'skim'
    css.textContent = `/* 說明只看得出「這裡有一句話」；粗體、按鈕、輸入格照樣看得到。用模糊而不用刪除線，線會畫到粗體上。 */
      [data-skim] { color: transparent !important; text-decoration: line-through .55em #b9c2c1; }
      [data-skim]:has(button, a, strong, input, select) { text-decoration: none; text-shadow: 0 0 7px #5c6b69; }
      [data-skim] :is(button, a, strong, input, select) { text-shadow: none; }
      [data-skim] :is(strong, input, select) { color: var(--text) !important; }
      [data-skim] :is(button:not(.primary, .danger), a) { color: var(--accent) !important; }`
    document.head.append(css)
  }
  // 懶得讀的人只掃標題和按鈕：表單、選單旁邊超過 14 個字的句子也跳過；標題、錯誤、使用者的資料照樣看得到。
  for (const e of document.querySelectorAll('p, small, span, label, legend, div')) {
    if (e.hasAttribute('data-skim') || e.closest('[role=alert], [role=status], .error, .grid, .cards, .calendar, .find-row, .todo-card, .time-box, .record, h1, h2, h3, a, button:not(:has(small)), [data-skim]')) continue
    const own = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim()
    if (own.length > 14 && /[，。；？]/.test(own)) e.setAttribute('data-skim', '')
  }
  // 剛做完跳出來的訊息，粗體的第一句會看一眼，後面的才跳過。
  for (const e of document.querySelectorAll('.hint, .tip, .notice, .banner, .help li, .empty p, .advice p, .toast .rest')) {
    if (e.closest('[role=alert], .error, .grid td, .calendar') || e.hasAttribute('data-skim')) continue
    if (/[，。；？]/.test(e.textContent ?? '') && e.textContent!.trim().length > 8) e.setAttribute('data-skim', '')
  }
})
