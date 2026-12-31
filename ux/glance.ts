import type { Page } from 'playwright-core'

/**
 * 「懶得讀」的量法：不看字的意思，只量一眼掃過去會不會累。
 * 門檻寫在 LIMITS，理由在 docs/design.md 的「看了不累」，要改先改那裡。
 */
export const LIMITS = { /** 說明的字數：電腦、手機。 */ words: [45, 40], /** 一句話最長幾個字。 */ sentence: 36, /** 一條線至少看得到多長，才看得出從哪裡連到哪裡。 */ line: 40, /** 同一種句型出現幾次算重複。 */ repeat: 3, /** 內容旁邊的空白最多佔幾成。 */ blank: 0.34, /** 差幾 px 以內看起來像沒對齊。 */ off: [2, 12] }

export type Glance = { /** 哪一條沒過，後面是例子。 */ [rule: string]: string[] }

export const glance = (page: Page): Promise<Glance> => page.evaluate((LIMITS) => {
  const out: Record<string, string[]> = {}
  const add = (rule: string, what: string) => { const l = out[rule] ??= []; if (!l.includes(what)) l.push(what) }
  const open = [...document.querySelectorAll('dialog[open]')].at(-1), root = open ?? document.body
  const wide = innerWidth, high = innerHeight, phone = wide < 600
  // 有些東西設成按不到，問「最上面是誰」時會被跳過；量的時候先全部打開。
  const css = document.createElement('style'); css.textContent = '*{pointer-events:auto!important}.edge-hit{pointer-events:none!important}'; document.head.append(css)

  type Box = { left: number; top: number; right: number; bottom: number }
  type Text = Box & { e: Element; text: string }
  const clip = (e: Element, r: Box): Box => {
    let b = { left: Math.max(0, r.left), top: Math.max(0, r.top), right: Math.min(wide, r.right), bottom: Math.min(high, r.bottom) }
    for (let p: Element | null = e; p; p = p.parentElement) {
      const s = getComputedStyle(p)
      if (s.overflowX === 'visible' && s.overflowY === 'visible') continue
      const q = p.getBoundingClientRect()
      b = { left: Math.max(b.left, q.left), top: Math.max(b.top, q.top), right: Math.min(b.right, q.right), bottom: Math.min(b.bottom, q.bottom) }
    }
    return b
  }
  const texts: Text[] = []
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let t = walk.nextNode(); t; t = walk.nextNode()) {
    const e = t.parentElement!
    if (!t.textContent!.trim() || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || e.closest('script, style, option, defs')) continue
    const range = document.createRange(); range.selectNodeContents(t)
    for (const r of range.getClientRects()) {
      const b = clip(e, r)
      if (b.right - b.left > 3 && b.bottom - b.top > 5) texts.push({ ...b, e, text: t.textContent!.trim().slice(0, 20) })
    }
  }
  const solid = (e: Element) => { const s = getComputedStyle(e); return !/^rgba\(.*, 0(\.\d+)?\)$|^transparent$/.test(s.backgroundColor) || s.backgroundImage !== 'none' }

  // 一、字被別的東西蓋住：沿著字取點，有的看得到、有的看不到。
  const shows = (t: Text, x: number, y: number) => {
    for (const top of document.elementsFromPoint(x, y)) {
      if (top === t.e || t.e.contains(top) || top.contains(t.e)) return true
      if (solid(top)) return false
    }
    return true
  }
  for (const t of texts) {
    const y = (t.top + t.bottom) / 2, seen = [0.04, 0.2, 0.4, 0.6, 0.8, 0.96].map((k) => shows(t, t.left + (t.right - t.left) * k, y))
    // 表格往旁邊捲時，固定的那一欄本來就會蓋住後面的，不算。
    if (seen.includes(true) && seen.includes(false) && !t.e.closest('.grid, .cross-box, .time-box, .roster')) add('字被蓋住', `「${t.text}」`)
  }
  // 二、兩段字疊在一起。
  for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) {
    const a = texts[i]!, b = texts[j]!
    if (a.e === b.e) continue
    const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
    if (w < 3 || h < 6) continue
    const x = Math.max(a.left, b.left) + w / 2, y = Math.max(a.top, b.top) + h / 2
    if (shows(a, x, y) && shows(b, x, y)) add('字疊在一起', `「${a.text}」和「${b.text}」`)
  }
  // 三、線穿過字，或是被字切斷到只剩一點點。
  for (const p of root.querySelectorAll<SVGGeometryElement>('svg path, svg line, svg polyline')) {
    const m = p.getScreenCTM(), s = getComputedStyle(p)
    if (!m || p.closest('defs, button') || s.stroke === 'none' || !parseFloat(s.strokeWidth) || !parseFloat(s.opacity) || p.matches('.edge-hit') || !p.checkVisibility()) continue
    const long = p.getTotalLength()
    if (long < 30) continue
    let hidden = 0, all = 0; const through = new Set<string>()
    for (let d = 0; d <= long; d += 3) {
      const q = p.getPointAtLength(d), x = q.x * m.a + q.y * m.c + m.e, y = q.x * m.b + q.y * m.d + m.f
      if (x < 0 || y < 0 || x > wide || y > high) continue
      // 捲到手機下面那排按鈕後面的，往下捲就看得到，不算切斷。
      if (document.elementFromPoint(x, y)?.closest('.bottombar')) continue
      all++
      const t = texts.find((t) => x > t.left + 1 && x < t.right - 1 && y > t.top + 2 && y < t.bottom - 2)
      const on = document.elementsFromPoint(x, y), at = on.findIndex((e) => e === p || e.contains(p) || (e as Element).closest('svg') === p.ownerSVGElement)
      const covered = on.slice(0, at < 0 ? undefined : at).some((e) => solid(e) && !e.contains(p))
      if (covered || t) hidden++
      // 字有同底色的描邊時，線從後面過，看起來沒有穿過去。
      if (t && !covered && !(getComputedStyle(t.e).paintOrder.startsWith('stroke') && getComputedStyle(t.e).stroke !== 'none')) through.add(t.text)
    }
    for (const t of through) add('線穿過字', `「${t}」`)
    const scale = Math.hypot(m.a, m.b)
    if (all * 3 * scale > LIMITS.line && hidden && (all - hidden) * 3 * scale < LIMITS.line) add('線被切斷', `有一條線只看得到 ${Math.round((all - hidden) * 3 * scale)}px`)
  }
  // 四、差一點點沒對齊：同一種方塊，左緣或上緣差幾 px。
  const near = (a: number, b: number) => Math.abs(a - b) >= LIMITS.off[0]! && Math.abs(a - b) <= LIMITS.off[1]!
  const groups = new Map<string, Element[]>()
  for (const e of root.querySelectorAll('button, .card, .tile, .table-box, .node, li, section')) {
    if (!e.checkVisibility() || e.closest('svg, .grid, .calendar, .time-box, .cross-box')) continue
    const k = `${e.tagName}.${e.className}`, all = [...groups.keys()].find((g) => g === k && groups.get(g)![0]!.parentElement === e.parentElement)
    if (all) groups.get(all)!.push(e); else if (!groups.has(k)) groups.set(k, [e])
  }
  for (const list of groups.values()) {
    const boxes = list.map((e) => ({ e, r: e.getBoundingClientRect() })).filter(({ r }) => r.width > 24 && r.height > 12 && r.bottom > 0 && r.top < high)
    for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) {
      const name = () => `「${(a.e as HTMLElement).innerText.trim().split('\n')[0]!.slice(0, 12)}」和「${(b.e as HTMLElement).innerText.trim().split('\n')[0]!.slice(0, 12)}」`
      const beside = a.r.right <= b.r.left + 1 || b.r.right <= a.r.left + 1, free = getComputedStyle(a.e).position === 'absolute'
      // 會自動換行的一排，第二行從哪裡開始不固定；只看自己排位置的方塊。
      // 置中的字左緣本來就不同，中線對齊也算。
      if (!beside && free && near(a.r.left, b.r.left) && Math.abs(a.r.left + a.r.right - b.r.left - b.r.right) > 2 * LIMITS.off[0]!) add('差一點沒對齊', `${name()}左邊差 ${Math.round(Math.abs(a.r.left - b.r.left))}px`)
      if (beside && near(a.r.top, b.r.top) && near(a.r.bottom, b.r.bottom)) add('差一點沒對齊', `${name()}高低差 ${Math.round(Math.abs(a.r.top - b.r.top))}px`)
    }
  }
  // 五、內容旁邊一大片空白：只看內容最上面到最下面之間，下面還沒用到的不算。
  const main = open ?? document.querySelector('main')
  if (main && !phone && !main.querySelector('.grid, .kanban, .calendar, .time-box, .cross-box, .roster')) {
    const m = clip(main, main.getBoundingClientRect()), S = 20
    const filled = [...texts.filter((t) => main.contains(t.e)), ...[...main.querySelectorAll('input, textarea, select, img, button, svg.chart, svg rect, .table-box, td, th, li, section > div, header')].filter((e) => e.checkVisibility() && (!e.matches('li, div, header') || e.getBoundingClientRect().height < 90 && [getComputedStyle(e).borderBottomWidth, getComputedStyle(e).borderTopWidth].some((w) => parseFloat(w)))).map((e) => clip(e, e.getBoundingClientRect()))].filter((b) => b.right - b.left > 2 && b.bottom - b.top > 2)
    const last = Math.max(...filled.map((b) => b.bottom)), cols = Math.floor((m.right - m.left) / S), rows = Math.floor((Math.min(last, m.bottom) - m.top) / S)
    const used = Array.from({ length: rows }, () => new Uint8Array(cols))
    // 內容四周留一格是正常的間距。
    for (const b of filled) for (let y = Math.max(0, Math.floor((b.top - m.top) / S) - 1); y <= Math.min(rows - 1, Math.floor((b.bottom - m.top) / S) + 1); y++) for (let x = Math.max(0, Math.floor((b.left - m.left) / S) - 1); x <= Math.min(cols - 1, Math.floor((b.right - m.left) / S) + 1); x++) used[y]![x] = 1
    let best = 0; const high_ = new Uint16Array(cols)
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      high_[x] = used[y]![x] ? 0 : high_[x]! + 1
      for (let k = x, least = Infinity; k >= 0 && high_[k]; k--) { least = Math.min(least, high_[k]!); best = Math.max(best, least * (x - k + 1)) }
    }
    const share = best / (cols * rows || 1)
    if (share > LIMITS.blank) add('一大片空白', `最大的一塊佔 ${Math.round(share * 100)}%`)
  }
  // 六、字太多、句子太長、同一種句型一直重複。按鈕與清單裡的句子也算；使用者自己的資料不算。
  const DATA = '.grid td, .tile table, .card, .todo-card, .find-row, .cross-box, .time-box, .calendar, textarea, select, option, [contenteditable]'
  const blocks = new Map<Element, string>()
  const again = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let t = again.nextNode(); t; t = again.nextNode()) {
    const e = t.parentElement!
    if (!t.textContent!.trim() || e.closest(DATA) || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
    const r = e.getBoundingClientRect()
    if (r.width <= 1 || r.height <= 1 || r.bottom < 0 || r.top > high || r.right < 0 || r.left > wide) continue
    let b: Element = e
    while (b !== root && /inline|contents/.test(getComputedStyle(b).display) && b.parentElement) b = b.parentElement
    blocks.set(b, (blocks.get(b) ?? '') + t.textContent)
  }
  const said = [...blocks.values()].map((t) => t.replace(/\s+/g, ' ').trim()).filter((t) => /[，。；？]/.test(t) && t.length > 8)
  const total = said.reduce((n, t) => n + t.length, 0)
  if (total > LIMITS.words[phone ? 1 : 0]!) add('字太多', `不捲動就有 ${total} 個字的說明`)
  for (const t of said) for (const s of t.split(/[。；？！]/)) if (s.trim().length > LIMITS.sentence) add('句子太長', `${s.trim().length} 個字：${s.trim().slice(0, 30)}`)
  const forms = new Map<string, number>()
  for (const t of said) { const f = t.replace(/（[^）]*）/g, '').replace(/「[^」]*」/g, '「」').replace(/\d+/g, '0'); forms.set(f, (forms.get(f) ?? 0) + 1) }
  for (const [f, n] of forms) if (n >= LIMITS.repeat) add('句型一直重複', `${n} 次：${f.slice(0, 30)}`)
  for (const t of said) { const names = t.match(/「[^」]+」/g) ?? []; for (const n of new Set(names)) if (names.filter((x) => x === n).length >= LIMITS.repeat) add('同一個名稱一直重複', `${n}在一句裡 ${names.filter((x) => x === n).length} 次`) }
  // 七、不知道先按哪裡：最醒目的按鈕超過一個。
  const main_ = [...root.querySelectorAll('button.primary, a.primary')].filter((e) => { const r = e.getBoundingClientRect(); return e.checkVisibility() && r.bottom > 0 && r.top < high })
  if (main_.length > 1) add('最醒目的按鈕不只一個', main_.map((e) => `「${(e as HTMLElement).innerText.trim().slice(0, 12)}」`).join('、'))
  css.remove()
  return out
}, LIMITS)
