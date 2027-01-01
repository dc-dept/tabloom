import type { Browser, Page } from 'playwright-core'
import { purchasing } from './books.ts'
import type { newWorld } from './world.ts'

/** 在電腦與手機寬度檢查的畫面。內容刻意放滿：很多個檢視、比較長的金額，因為擠壓只在功能合在一起時才出現。 */
type World = Awaited<ReturnType<typeof newWorld>>

/** 可以直接打開的檢視；名稱同時是截圖的檔名。 */
const VIEWS = ['看板', '日曆', '時間軸', '圖庫', '每月預算', '交叉表', '月報', '登記表單', '跨表總表', '寬表', '排班格'] as const

export async function fill({ call }: World) {
  const at = '/tables/專案'
  await call('POST', `${at}/fields`, { name: '開始日', kind: 'date' })
  await call('POST', `${at}/fields`, { name: '照片', kind: 'text' })
  await call('PUT', `${at}/fields/預算/look`, { prefix: 'NT$' })
  // 一件跨月、一件跨年，還有一張照片打不開、一筆沒有照片。
  for (const [i, 開始日] of ['2026-12-01', '2027-01-05', '2026-12-15'].entries()) {
    await call('POST', `${at}/rows`, { values: { 名稱: `展場佈置 ${i + 1}`, 狀態: '進行中', 預算: 1_200_000 + i, 開始日, 截止日: ['2026-12-20', '2027-03-04', '2027-01-08'][i], ...(i < 2 && { 照片: ['https://photos.tabloom.example/1.jpg', 'https://missing.tabloom.example/2.jpg'][i] }) } })
  }
  const view = (kind: string, name: string, config: object): Promise<{ id: string }> => call('POST', `${at}/views`, { kind, name, config: { match: 'all', filters: [], sorts: [], hidden: [], ...config } })
  // 首頁和「要處理的」要有事情，才是平常看到的樣子。
  await view('grid', '快到期', { filters: [{ field: '截止日', op: 'within', value: '30' }], remind: true })
  await view('kanban', '看板', { by: '狀態' })
  await view('calendar', '日曆', { by: '開始日', timeline: { end: '截止日', color: '狀態' } })
  await view('timeline', '時間軸', { by: '開始日', timeline: { end: '截止日', color: '狀態' } })
  await view('gallery', '圖庫', { by: '照片' })
  const chart = await view('chart', '每月預算', { by: '截止日', chart: { shape: 'column', every: 'month', total: { op: 'sum', field: '預算' } } })
  await view('chart', '交叉表', { by: '狀態', chart: { shape: 'table', split: '客戶' } })
  await view('overview', '月報', { tiles: [{ table: '專案', total: { op: 'sum', field: '預算' } }, { table: '專案', total: { op: 'max', field: '預算' } }, { table: '專案', view: chart.id }, { table: '專案', list: true }] })
  const [work, client] = [{ table: '工作', link: '專案', back: true }, { table: '客戶', link: '客戶' }]
  await view('across', '跨表總表', { across: { rows: [work], match: 'all', filters: [], sorts: [], totals: { b: 'sum', e: 'sum' }, columns: [{ id: 'a', path: [], field: '名稱' }, { id: 'b', path: [], field: '預算' }, { id: 'c', path: [client], field: '名稱' }, { id: 'd', path: [work], field: '名稱' }, { id: 'e', path: [work], field: '工時' }] } })
  await view('wide', '寬表', { wide: { rows: ['狀態'], column: '截止日', cells: ['預算'], every: 'month', sums: true } })
  await view('wide', '排班格', { wide: { rows: ['狀態'], column: '截止日', cells: ['名稱'], every: 'day', span: 'week', blocks: true } })
  // 數字的算法：一個相除的、一個名稱特別長而且有分組可以看的。
  const all = { table: '專案', match: 'all', filters: [], date: '開始日' }, done = { filters: [{ field: '狀態', op: 'is', value: '進行中' }] }
  await call('POST', '/measures', { name: '進行中的比例', unit: '', note: '不含還沒排日期的', also: ['還在跑的比例', '進行率'], recipe: { first: { ...all, ...done, total: 'count' }, then: { op: 'over', piece: { ...all, total: 'count' } }, percent: true } })
  await call('POST', '/measures', { name: '每一件從開始到截止平均要花的天數', unit: '天', note: '', also: [], recipe: { first: { ...all, total: 'avg', field: '截止日', with: { op: 'since', field: '開始日' } } } })
  // 成員清單有人時，權限的選單與「移除」才會出現。
  await call('POST', '/members', { email: 'reader@example.com', access: 'view' })
  const members: { userId: string; email: string }[] = (await call('GET', '/members')).members
  const limits = `/members/${members.find((m) => m.email === 'reader@example.com')!.userId}/limits`
  await call('PUT', `${limits}/工作`, { match: 'all', filters: [], hidden: true })
  await call('PUT', `${limits}/專案`, { match: 'all', filters: [{ field: '狀態', op: 'is', value: '進行中' }] })
  await view('form', '登記表單', { form: { intro: '', fields: ['名稱', '開始日', '狀態'], required: ['名稱'] } })
}

/** 找出使用者看得到的版面問題；每一行說明是哪個東西怎麼了。 */
export const problems = (page: Page) => page.evaluate(() => {
  const found = new Set<string>(), wide = document.documentElement.clientWidth, high = window.innerHeight
  const open = [...document.querySelectorAll('dialog[open]')].at(-1), root = open ?? document.body
  const name = (e: Element) => `「${(e.getAttribute('aria-label') || (e instanceof HTMLSelectElement ? e.selectedOptions[0]?.text : (e as HTMLElement).innerText) || e.getAttribute('placeholder') || e.className || e.tagName).trim().split('\n')[0]!.slice(0, 24)}」`
  const seen = (e: Element) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 1
  /** 本來就設計成左右滑動的地方；其他地方要滑才看得到，就是被切掉了。新增這種地方時加在這裡。 */
  const slides = (e: Element) => !e.closest('.month > header') && !!e.closest('.grid, .roster, .kanban, .calendar, .time-box, .cross-box, .gains, .views, .pills')

  if (document.documentElement.scrollWidth > wide + 1) found.add('整頁可以往右滑動')
  const controls = [...root.querySelectorAll('button, select, input, textarea, a[href]')].filter(seen)
  for (const e of controls) {
    const r = e.getBoundingClientRect()
    if ((r.right > wide + 1 || r.left < -1) && !slides(e)) found.add(`${name(e)}超出畫面`)
    if (e.matches('input:not([type=checkbox], [type=radio], [type=color]), textarea') && r.width < 80) found.add(`${name(e)}的輸入格太窄`)
  }
  // 位置不夠時，一段字被擠成一欄，每行只剩一兩個字，旁邊也跟著空一大片。
  for (const e of root.querySelectorAll('p, span, h2, h3, label, .hint')) {
    const size = parseFloat(getComputedStyle(e).fontSize), r = e.getBoundingClientRect()
    if (seen(e) && (e as HTMLElement).innerText.trim().length > 4 && r.width < size * 2.5 && r.height > size * 4) found.add(`${name(e)}被擠成直的一排`)
  }
  // 方塊裡的字超出方塊的邊界。
  for (const box of root.querySelectorAll('*')) {
    if (!seen(box)) continue
    const s = getComputedStyle(box)
    if (s.borderRightWidth === '0px' || /auto|scroll|hidden|clip/.test(s.overflowX)) continue
    const edge = box.getBoundingClientRect().right
    const texts = document.createTreeWalker(box, NodeFilter.SHOW_TEXT)
    for (let t = texts.nextNode(); t; t = texts.nextNode()) {
      if (!t.textContent!.trim() || !seen(t.parentElement!) || slides(t.parentElement!)) continue
      const range = document.createRange(); range.selectNodeContents(t)
      // 被省略號截短的字，範圍仍是全文，要以截短它的那一層為準。
      let right = range.getBoundingClientRect().right
      for (let p: Element | null = t.parentElement; p && p !== box; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') right = Math.min(right, p.getBoundingClientRect().right)
      if (right > edge + 1) found.add(`「${t.textContent!.trim().slice(0, 24)}」超出方塊`)
    }
  }
  for (const m of root.querySelectorAll('.menu, [role=menu]')) {
    if (seen(m) && m.scrollHeight > m.clientHeight + 4 && m.getBoundingClientRect().bottom < high - 60) found.add('選單還有空間卻沒有全部列出來')
  }
  // 對話框的主要按鈕不用捲動就看得到。
  const main = open && [...open.querySelectorAll('button.primary')].filter(seen).at(-1)
  if (main && main.getBoundingClientRect().bottom > high + 1) found.add(`${name(main)}要捲動才看得到`)
  return [...found]
})

/** 寬螢幕上內容擠在左邊、右邊空一大片。只看內容，不看上面那排工具；空白左右差不多時是置中，不算。 */
export const lopsided = (page: Page) => page.evaluate(() => {
  const main = document.querySelector('main')
  if (!main || document.querySelector('dialog[open]')) return []
  const box = main.getBoundingClientRect()
  let left = box.right, right = box.left
  for (const e of main.querySelectorAll('td, th, li, ul, section, button, input, img, svg, p, h2, .card')) {
    if (e.closest('.table-head, .toolbar, .chart-tools, .status, .toast, .popover') || !e.checkVisibility()) continue
    // 區塊本身會撐滿，裡面卻可能是空的；沒有底色也沒有框線的不算。
    const s = getComputedStyle(e)
    if (e.matches('li, ul, section, p, h2') && s.backgroundColor === 'rgba(0, 0, 0, 0)' && !parseFloat(s.borderBottomWidth) && !parseFloat(s.borderRightWidth)) continue
    const r = e.getBoundingClientRect()
    if (r.width < 2) continue
    left = Math.min(left, Math.max(r.left, box.left)); right = Math.max(right, Math.min(r.right, box.right))
  }
  const before = left - box.left, after = box.right - right
  return after - before > box.width * 0.12 ? [`內容偏左：左邊空 ${Math.round(before)}，右邊空 ${Math.round(after)}`] : []
})

/** 印在紙上時不該出現的選單與輸入格。圖上的長條與日曆上的事情也是按鈕，所以不看按鈕。 */
async function onPaper(page: Page) {
  await page.keyboard.press('Control+p')
  await page.locator('html[data-print]').waitFor({ state: 'attached' })
  await page.emulateMedia({ media: 'print' })
  const found = await page.evaluate(() => [...document.querySelectorAll('select, input:not([type=checkbox])')]
    .filter((e) => e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().width > 1)
    .map((e) => `印出了${e instanceof HTMLSelectElement ? `選單「${e.selectedOptions[0]?.text}」` : '輸入格'}`))
  await page.emulateMedia({ media: 'screen' })
  await page.evaluate(() => { delete document.documentElement.dataset.print; dispatchEvent(new Event('afterprint')) })
  return found
}

/** 走過每個畫面。each 收到畫面名稱與找到的問題，這時畫面還停在那裡，可以截圖。 */
export async function walk(world: World, browser: Browser, device: boolean | 'wide', each: (name: string, found: string[], page: Page) => Promise<void>) {
  const phone = device === true
  // 上次停在哪個畫面跟著帳號；兩種寬度都從頭走，不接著前一次的。
  await world.pool.query('delete from tabloom.prefs')
  // 例如 LOOKS_DISPLAY='{"size":130,"density":"roomy"}'，看別的顯示方式會不會擠壞。
  if (process.env.LOOKS_DISPLAY) await world.pool.query('update tabloom.users set display = $1', [process.env.LOOKS_DISPLAY])
  const page = await world.open(browser, { phone })
  page.setDefaultTimeout(5000)
  // 一般筆電的高度；太高的對話框在這裡才看得出來。
  if (!phone) await page.setViewportSize(device === 'wide' ? { width: 2560, height: 1300 } : { width: 1366, height: 768 })
  const look = async (name: string) => {
    // 滑鼠停在剛才按的地方，底下的東西會跟著變色或跳出提示，看起來像是選了兩個。
    await page.mouse.move(1, 1)
    await page.evaluate(() => document.fonts.ready)
    // 等到連續兩次看起來一樣，例如時間軸捲到今天、選單打開的動畫結束。
    for (let last = '', i = 0; i < 20; i++) {
      await page.waitForTimeout(120)
      const now = await page.evaluate(() => [...document.querySelectorAll('*')].map((e) => { const r = e.getBoundingClientRect(); return `${r.x | 0},${r.y | 0},${r.width | 0},${r.height | 0}` }).join())
      if (now === last) break
      last = now
    }
    await each(name, [...await problems(page), ...(device === 'wide' ? await lopsided(page) : [])], page)
  }
  const side = async (text: string) => {
    if (phone && !await page.locator('.sidebar[data-open=true]').count()) await page.getByRole('button', { name: '所有表格', exact: true }).click()
    await page.locator('.sidebar').getByText(text, { exact: true }).first().click()
  }
  const close = async () => { await page.keyboard.press('Escape'); await page.locator('dialog[open]').waitFor({ state: 'detached' }).catch(() => {}) }

  if (phone) await page.getByRole('button', { name: '關閉清單' }).click()
  await page.goto(`${world.origin}/#`)
  await page.locator('.home').waitFor()
  await look('首頁')
  await side('專案')
  await page.locator('main').getByText('展場佈置 1').first().waitFor()
  await look('表格')
  await page.locator('main').getByText('更多 ⋯', { exact: true }).click()
  await look('更多選單')
  await page.keyboard.press('Escape')
  for (const view of VIEWS) {
    if (phone) await page.getByRole('button', { name: /換個畫面/ }).click()
    await page.locator('main .tabs').getByText(view, { exact: true }).first().click()
    await page.waitForLoadState('networkidle')
    await look(view)
    if (view === '月報') {
      if (phone) await page.getByRole('button', { name: '其他工具' }).click()
      await page.getByRole('button', { name: '定時送到 Teams 或 email' }).click()
      await page.getByLabel('會送出的內容').waitFor()
      await look('定時送出')
      await close()
    }
    if (!device && !['看板', '登記表單', '跨表總表', '寬表'].includes(view)) await each(`${view}（列印）`, await onPaper(page), page)
  }
  // 更新前的比對、所有表格的搜尋與要處理的。
  await side('專案')
  await page.locator('main').getByText('更多 ⋯', { exact: true }).click()
  await page.getByText('匯入、核對名單', { exact: true }).click()
  await page.locator('.paste input[type=file]').setInputFiles({ name: '新版.csv', mimeType: 'text/csv', buffer: Buffer.from('十二月新版,,\n名稱,狀態,預算\n' + [1, 2, 3].map((i) => `展場佈置 ${i},已完成,${i === 1 ? 12 : 1_300_000}`).join('\n') + '\n新的展場佈置而且名稱特別長的一筆,規劃中,5') })
  await page.getByRole('button', { name: '檢查', exact: true }).click()
  await page.getByRole('region', { name: '會更新的' }).waitFor()
  await look('匯入比對')
  await close()
  // 一次搬好幾份：兩份不一樣還沒選，和選好之後點開一張。
  if (phone) await page.getByRole('button', { name: '所有表格', exact: true }).click()
  await page.getByRole('button', { name: '＋ 新增表格' }).last().click()
  await page.getByText('匯入 Excel 或 CSV', { exact: true }).last().click()
  await page.locator('dialog input[type=file]').setInputFiles(Object.entries(purchasing()).map(([name, buffer]) => ({ name, mimeType: 'application/octet-stream', buffer })))
  await page.getByText('以哪一份為準？').first().waitFor()
  await look('一次搬好幾份')
  await page.getByRole('button', { name: '用「廠商通訊錄」' }).click()
  await page.locator('.book-box', { hasText: '採購明細' }).click()
  await look('一次搬好幾份，點開一張')
  await close()
  const open = async (name: string) => {
    if (phone && !await page.locator('.sidebar[data-open=true]').count()) await page.getByRole('button', { name: '所有表格', exact: true }).click()
    await page.locator('.sidebar').getByRole('button', { name }).click()
  }
  await open('找所有表格')
  await page.getByLabel('在所有表格裡找').fill('展場')
  await page.locator('.find-row').first().waitFor()
  await look('找所有表格')
  await open('數字的算法')
  if (phone) await look('數字的算法')
  await page.getByText('每一件從開始到截止平均要花的天數').first().click()
  await page.waitForLoadState('networkidle')
  await look('數字的算法，看一個')
  await page.getByRole('button', { name: '新增算法' }).click()
  await look('新增算法')
  await close()
  await open('要處理的')
  await page.getByText(/^看過/).waitFor()
  await look('要處理的')
  for (const text of ['從空白開始', '匯入 Excel 或 CSV', '邀請同事、設定權限', '怎麼用']) {
    if (text === '怎麼用') {
      if (phone) await page.getByRole('button', { name: '關閉清單' }).click()
      await page.getByRole('button', { name: text, exact: true }).filter({ visible: true }).first().click()
    } else if (text !== '邀請同事、設定權限') { await side('＋ 新增表格'); await page.locator('.sidebar').getByText(text, { exact: true }).click() } else await side(text)
    await look(text === '從空白開始' ? '新增表格' : text)
    await close()
  }
}
