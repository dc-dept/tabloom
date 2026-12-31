import { appendFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest'
import type { Browser, Page } from 'playwright-core'
import { CHAPTERS } from '../shared/learn/tour.ts'
import { fill } from './looks.ts'
import { launch, newWorld } from './world.ts'

// 第一次進來時的導覽，和分章節走過每個功能的導讀。
let browser: Browser, world: Awaited<ReturnType<typeof newWorld>>
beforeAll(async () => { browser = await launch() })
afterAll(() => browser.close())
beforeEach(async () => { world = await newWorld() })
afterEach(() => world.close())

const SHOTS = process.env.TOUR_SHOTS
const NAMES = Object.values(CHAPTERS)
/** 手機的視窗幾乎佔滿畫面，說明難免疊到一點；圈的東西上面還是要露出這麼多。 */
const PEEK = 80
/** 從現在這一步一路走到最後一章，記下每一章的每一步；圈起來的要在畫面裡，說明不能蓋住它。 */
async function walk(page: Page, name: string, only = false) {
  const tour = page.getByRole('dialog', { name: '系統導讀' }), seen: Record<string, string[]> = {}, wrong: string[] = [], spots: string[] = [], quizzes: string[] = []
  page.on('console', (m) => { if (m.text().startsWith('TOUR SKIP')) wrong.push(m.text()) })
  for (let i = 1; ; i++) {
    await page.locator('.tour[aria-busy=false]').waitFor()
    // 等圈和說明移到定位。
    await page.waitForTimeout(300)
    const chapter = await tour.locator('.tour-chapter > span').first().innerText(), title = await tour.getByRole('heading').innerText()
    const asking = await page.locator('.tour-ring[data-asking]').count() > 0
    if (!asking) (seen[chapter] ??= []).push(title)
    else quizzes.push(chapter)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${String(i).padStart(2, '0')}.png` })
    const [ring, card, size] = [(await page.locator('.tour-ring').boundingBox())!, (await page.locator('.tour-card').boundingBox())!, page.viewportSize()!]
    spots.push(`${Math.round(card.x + card.width)},${Math.round(card.y + card.height)}`)
    if (ring.width <= 20 || ring.height <= 20) wrong.push(`「${title}」沒有圈到東西`)
    if (card.x < 0 || card.y < 0 || card.x + card.width > size.width || card.y + card.height > size.height) wrong.push(`「${title}」的說明超出畫面`)
    const apart = card.x >= ring.x + ring.width || ring.x >= card.x + card.width || card.y >= ring.y + ring.height || ring.y >= card.y + card.height
    if (!apart && Math.max(card.y - ring.y, ring.y + ring.height - card.y - card.height) < PEEK) wrong.push(`「${title}」的說明蓋住圈起來的地方`)
    // 每一步都看得到從哪裡進去；要他自己找的那一步不能先說。
    const path = await tour.locator('.tour-path li').allInnerTexts()
    if (asking ? path.length : path.length < 2 || path.includes('')) wrong.push(`「${title}」的路徑不對：${path.join(' › ')}`)
    if (process.env.TOUR_SAY) appendFileSync(process.env.TOUR_SAY, `${name}\t${chapter}\t${title}\t${path.join(' › ')}\t${(await page.locator('.tour-card').innerText()).replace(/\s+/g, ' ')}\n`)
    const said = asking ? title : await tour.locator('[aria-live] > p').last().innerText()
    if (said.length > 32 || said.slice(0, -1).includes('。')) wrong.push(`「${title}」說得太長：${said}`)
    if (asking) { await tour.getByRole('button', { name: '看答案' }).click(); await tour.getByRole('heading', { name: '在這裡' }).waitFor() }
    const done = tour.getByRole('button', { name: '走完了' }), ended = await done.count() || only && await tour.getByRole('button', { name: '下一章' }).count()
    // 走完一章會直接接下一章，只看一章的人按「今天先練到這裡」。
    if (ended) { await (await done.count() ? done : tour.getByRole('button', { name: '今天先練到這裡' })).click(); await tour.waitFor({ state: 'detached' }); break }
    const before = await tour.getByRole('heading').innerText()
    await tour.getByRole('button', { name: /^下一(步|章)/ }).click()
    await expect.poll(async () => await page.locator('.tour[aria-busy=false]').count() ? tour.getByRole('heading').innerText() : before, { timeout: 20_000, message: `「${title}」之後沒有下一步` }).not.toBe(before)
  }
  // 人的注意力有限：第一章最多 6 步，其他最多 7 步，每步只說一句話。
  for (const [chapter, steps] of Object.entries(seen)) if (steps.length > (chapter === CHAPTERS.look ? 6 : 7)) wrong.push(`「${chapter}」有 ${steps.length} 步，太長了`)
  expect(wrong).toEqual([])
  if (process.env.TOUR_SPOTS) appendFileSync(process.env.TOUR_SPOTS, `${name} ${spots.join(' ')}\n`)
  // 電腦上「下一步」平常不動，連續按不用追；會蓋住圈起來的才換地方。
  const moved = spots.filter((s, i) => i > 0 && s.split(',').some((v, k) => Math.abs(+v - +spots[i - 1]!.split(',')[k]!) > 10)).length
  if (page.viewportSize()!.width > 860) expect(moved, `「下一步」換了 ${moved} 次位置：${spots.join(' ')}`).toBeLessThanOrEqual(name === 'first' ? 0 : Math.ceil(spots.length / 4))
  // 走完什麼都不留。
  expect(await page.locator('dialog[open], .popover, .panel, .selected-rows').count()).toBe(0)
  return seen
}
const toured = async (email: string) => (await world.pool.query(`select display->'toured' as t from tabloom.users where email = $1`, [email])).rows[0].t as string[] | null
/** 導讀只打開來看，資料、畫面、同事與金鑰都不能變，也不算看過哪一筆。「上次使用」的時間不算。 */
/** 走完一章會得到陽光（sunshine），每張表最近有沒有人用（table_use）由 tabloom 自己檢查，每週用的人數（weekly）是累計，都是應該的。 */
const everything = async () => {
  const { rows } = await world.pool.query<{ t: string }>(`select format('%I.%I', schemaname, tablename) as t from pg_tables where schemaname in ('public', 'tabloom') and tablename !~ 'usage|users|sizes|session|lock|health|checks|sunshine|table_use|weekly' order by 1`)
  return Object.fromEntries(await Promise.all(rows.map(async ({ t }) => [t, (await world.pool.query(`select coalesce(json_agg(x order by x::text), '[]')::text as all from ${t} x`)).rows[0].all.replace(/"(used_at|changed_at|used_on)":("[^"]*"|null)/g, '')])))
}

test('第一次進來自動帶著走，停下來回到首頁、不再出現；從「怎麼用」接著看或挑一章', { timeout: 90_000 }, async () => {
  const page = await world.open(browser, { home: true, tour: true })
  page.setDefaultTimeout(5000)
  expect(await walk(page, 'first', true)).toEqual({ 認識畫面: ['所有的表格都在這裡', '找資料', '一列就是一筆', '點格子，直接改', '改錯了，按「復原」', '忘了就按「怎麼用」'] })
  await page.locator('.home').waitFor()
  await expect.poll(() => toured('me@example.com')).toEqual(['look'])
  await page.reload(); await page.locator('.home').waitFor(); await page.waitForTimeout(600)
  expect(await page.locator('.tour').count()).toBe(0)
  await page.locator('.help-button:visible').click()
  await page.getByRole('button', { name: /^接著看：找資料.*從第 1 步開始/ }).waitFor()
  await page.getByText(`分章節看每個功能（看完 1 / ${NAMES.length}）`).click()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/help.png` })
  expect(await page.locator('.help-chapters li').allInnerTexts()).toHaveLength(NAMES.length)
  await page.getByRole('button', { name: /^1\. 認識畫面.*看過 1 次/ }).click()
  const on = (count: string) => page.locator('.tour[aria-busy=false]').getByText(count).waitFor()
  // 鍵盤也能前後走；Esc 就離開，回到原本的地方。
  await on('1 / 7')
  await page.keyboard.press('ArrowRight'); await on('2 / 7')
  await page.keyboard.press('ArrowLeft'); await on('1 / 7')
  // 按到說明的空白處，焦點不在按鈕上，左右鍵還是有用。
  expect(await page.locator('.tour-foot kbd').allInnerTexts()).toEqual(['→'])
  await page.locator('.tour-card h2').click()
  await page.evaluate(() => (document.activeElement as HTMLElement).blur())
  await page.keyboard.press('ArrowRight'); await on('2 / 7')
  await page.keyboard.press('ArrowLeft'); await on('1 / 7')
  // 右鍵一路按，走完一章就接下一章；左鍵也能退回上一章，不會多算一次。
  for (const n of [2, 3, 4, 5, 6, 7]) { await page.keyboard.press('ArrowRight'); await page.locator('.tour[aria-busy=false]').getByText(`${n} / 7`).waitFor() }
  // 最後一步要自己找：按錯先再給一次機會，再錯就指給他看；右鍵也能直接看答案。
  await page.getByText('換你按按看').waitFor()
  await page.mouse.click(5, 5); await page.getByText('不是這裡，再找一次').waitFor()
  await page.mouse.click(5, 5); await page.getByRole('heading', { name: '在這裡' }).waitFor()
  const chapter = (name: string) => page.locator('.tour[aria-busy=false] .tour-chapter').getByText(name).waitFor()
  await page.keyboard.press('ArrowRight'); await chapter('找資料')
  await page.keyboard.press('ArrowLeft'); await chapter('認識畫面')
  // 找過的就不再問一次。
  await page.keyboard.press('ArrowRight'); await chapter('找資料')
  await page.keyboard.press('ArrowRight'); await page.locator('.tour[aria-busy=false]').getByText('2 / 6').waitFor()
  await page.locator('.tour').getByRole('button', { name: '今天先練到這裡' }).click()
  await page.locator('.home').waitFor()
  // 重新打開也記得停在哪裡、每章看過幾次。
  await page.reload(); await page.locator('.home').waitFor()
  await page.locator('.help-button:visible').click()
  await page.getByText('分章節看每個功能').click()
  await page.getByRole('button', { name: /^1\. 認識畫面.*看過 2 次/ }).waitFor()
  await page.getByRole('button', { name: /^2\. 找資料.*6 步/ }).waitFor()
  await page.getByRole('button', { name: /^接著看：找資料.*從第 2 步開始/ }).click()
  await page.locator('.tour[aria-busy=false]').getByText('2 / 6').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.home').waitFor()
})

test('看過幾次寫在章節旁邊，對應的練習都過了才寫會做了', { timeout: 60_000 }, async () => {
  await world.pool.query(`update tabloom.users set display = display || '{"toured":["look","find","edit"],"tour":{"times":{"look":1,"find":3}},"lessons":{"done":[3]}}'`)
  const page = await world.open(browser, { home: true })
  page.setDefaultTimeout(5000)
  await page.locator('.help-button:visible').click()
  await page.getByText('分章節看每個功能').click()
  const rows = page.locator('.help-chapters li')
  await expect.poll(async () => (await rows.allInnerTexts()).slice(0, 4).map((t) => t.replace(/\s+/g, ' '))).toEqual(['1. 認識畫面 看過 1 次', '2. 找資料 看過 3 次 ✓ 會做了', '3. 填資料、改資料 看過 1 次 練習看看', expect.stringMatching(/^4\. 建立表格與欄位 \d 步$/)])
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/times.png` })
  await rows.nth(2).getByRole('button', { name: '練習看看' }).click()
  await page.getByRole('dialog').getByText('填一張表').waitFor()
})

for (const phone of [false, true]) test(`${phone ? '手機' : '電腦'}上每一章都走完：真的打開每個功能，資料都沒有變`, { timeout: 420_000 }, async () => {
  const page = await world.open(browser, { home: true, tour: true, phone })
  page.setDefaultTimeout(15_000)
  await page.locator('.tour').waitFor()
  const before = await everything()
  const seen = await walk(page, phone ? 'phone' : 'desk')
  expect(Object.keys(seen)).toEqual(NAMES)
  await page.locator('.home').waitFor()
  await expect.poll(async () => (await toured('me@example.com'))?.toSorted()).toEqual(Object.keys(CHAPTERS).sort())
  expect(await everything()).toEqual(before)
})

for (const as of ['view', 'edit'] as const) test(`${as === 'view' ? '只能看' : '可以改'}的同事：只走做得到的`, { timeout: 300_000 }, async () => {
  const page = await world.open(browser, { as, home: true, tour: true })
  page.setDefaultTimeout(15_000)
  await page.locator('.tour').waitFor()
  const before = await everything()
  const seen = await walk(page, as)
  expect(Object.keys(seen)).toEqual(NAMES.filter((n) => n !== CHAPTERS.admin && (as === 'edit' || ![CHAPTERS.edit, CHAPTERS.build, CHAPTERS.views].includes(n as never))))
  expect(await everything()).toEqual(before)
})

test('正在看的表沒有關聯時，「表格之間的關聯」換一張有的來說，走完回到原本那張', { timeout: 90_000 }, async () => {
  const page = await world.open(browser, { home: true })
  page.setDefaultTimeout(15_000)
  await page.locator('.side-list').getByText('客戶', { exact: true }).click()
  await page.locator('.grid').waitFor()
  await page.locator('.help-button:visible').click()
  await page.getByText('分章節看每個功能').click()
  await page.getByRole('button', { name: /^5\. 表格之間的關聯/ }).click()
  expect((await walk(page, 'links', true))[CHAPTERS.links]).toContain('「客戶」是用挑的')
  await page.locator('h1').getByText('客戶', { exact: true }).waitFor()
})

test('已經有看板、日曆、報告這些畫面時，直接打開來看', { timeout: 120_000 }, async () => {
  await fill(world)
  for (const phone of [false, true]) {
    const page = await world.open(browser, { home: true, phone })
    page.setDefaultTimeout(15_000)
    await page.locator('.help-button:visible').click()
    await page.getByText('分章節看每個功能').click()
    await page.getByRole('button', { name: /^6\. 換個樣子看/ }).click()
    expect((await walk(page, `views-${phone ? 'phone' : 'desk'}`, true))[CHAPTERS.views]).toHaveLength(7)
    await page.locator('.home').waitFor()
  }
})

test('馬上停也算看過；從連結打開某一筆的人先不打擾，回到首頁才帶，中途按上一頁就停', { timeout: 60_000 }, async () => {
  const page = await world.open(browser, { home: true, tour: true })
  page.setDefaultTimeout(5000)
  await page.locator('.tour').getByRole('button', { name: '今天先練到這裡' }).click()
  await page.locator('.home').waitFor()
  await expect.poll(() => toured('me@example.com')).toEqual([])
  await world.pool.query(`update tabloom.users set display = '{}'`)
  await page.goto('about:blank')
  await page.goto(`${world.origin}/#1/${encodeURIComponent('專案')}?row=1`)
  await page.locator('.panel').waitFor(); await page.waitForTimeout(600)
  expect(await page.locator('.tour').count()).toBe(0)
  await page.locator('.sidebar').getByText('首頁', { exact: true }).click()
  await page.locator('.tour').waitFor()
  await page.goBack()
  await page.locator('.tour').waitFor({ state: 'detached' })
  await page.locator('.home').waitFor()
})

for (const phone of [false, true]) test(`${phone ? '手機' : '電腦'}上第一次用到某個功能才提示那一章：一天一次，看過的不提`, { timeout: 60_000 }, async () => {
  const page = await world.open(browser, { home: true, tour: true, phone })
  page.setDefaultTimeout(5000)
  await page.locator('.tour').getByRole('button', { name: '今天先練到這裡' }).click()
  await page.locator('.home').waitFor()
  expect(await page.locator('.nudge').count()).toBe(0)
  await page.goto(`${world.origin}/#1/${encodeURIComponent('專案')}`)
  await page.locator('.grid, .cards').first().waitFor()
  if (phone) await page.getByRole('button', { name: '其他工具' }).click()
  await page.locator('[data-guide=group]').click()
  await page.waitForTimeout(900)
  // 還在用的時候不打擾，關掉才提。
  expect(await page.locator('.nudge').count()).toBe(0)
  await page.keyboard.press('Escape')
  await page.locator('.nudge').waitFor()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/nudge-${phone ? 'phone' : 'desk'}.png` })
  const box = (await page.locator('.nudge').boundingBox())!
  expect(box.x >= 0 && box.x + box.width <= page.viewportSize()!.width).toBe(true)
  await page.locator('.nudge').getByText('帶我看「找資料」（6 步）').click()
  await page.locator('.tour[aria-busy=false]').getByText('一次找遍每張表').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.tour').waitFor({ state: 'detached' })
  // 同一天不再提別章。
  await page.locator('[data-guide=group]').first().waitFor({ state: 'attached' })
  await page.evaluate(() => dispatchEvent(new CustomEvent('tabloom:used', { detail: 'open.remind' })))
  await page.waitForTimeout(900)
  expect(await page.locator('.nudge').count()).toBe(0)
})

test('放在公司的平台裡：說明讓開右下角的浮動按鈕，還是不蓋住圈起來的', { timeout: 180_000 }, async () => {
  const page = await world.open(browser, { home: true, tour: true })
  const on = (count: string) => page.locator('.tour[aria-busy=false]').getByText(count).waitFor()
  page.setDefaultTimeout(15_000)
  // 示範從哪裡進去的時候，按「下一步」只是跳過示範，所以等第一步停下來。
  await on('1 / 7')
  await page.addStyleTag({ content: ':root { --corner: 140px }' })
  await page.keyboard.press('ArrowRight'); await on('2 / 7'); await page.keyboard.press('ArrowLeft'); await on('1 / 7'); await page.waitForTimeout(300)
  await page.evaluate(() => {
    const w = window as unknown as { low: string[] }
    w.low = []
    setInterval(() => {
      const next = document.querySelector('.tour[aria-busy=false] .tour-foot .primary')?.getBoundingClientRect(), title = document.querySelector('.tour h2')?.textContent
      if (next && next.right > innerWidth - 140 && next.bottom > innerHeight - 140) w.low.push(title!)
    }, 250)
  })
  await walk(page, 'hosted')
  // 剛換地方時還在移動的不算，同一步看到兩次才算。
  const low = await page.evaluate(() => (window as unknown as { low: string[] }).low)
  expect(low.filter((t, i) => low[i - 1] === t)).toEqual([])
})
