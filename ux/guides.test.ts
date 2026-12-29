import { afterAll, beforeAll, beforeEach, afterEach, expect, test } from 'vitest'
import type { Browser, Page } from 'playwright-core'
import { office } from './guides.ts'
import { launch, newWorld } from './world.ts'

// 照著「怎麼用」做時，曾經卡住或做錯的地方。
let browser: Browser, world: Awaited<ReturnType<typeof newWorld>>
beforeAll(async () => { browser = await launch() })
afterAll(() => browser.close())
beforeEach(async () => { world = await newWorld(); await office!(world.call, world.pool) })
afterEach(() => world.close())

const enter = async (who: Parameters<typeof world.open>[1] = {}) => { const page = await world.open(browser, who); page.setDefaultTimeout(5000); return page }
const table = (page: Page, name: string) => page.goto(`${world.origin}/#1/${encodeURIComponent(name)}`)
const option = async (page: Page, name: string) => { await page.getByLabel('表格選項').click(); await page.getByText(name, { exact: true }).click() }

test('不能新增欄位的人核對名單時，要自己選寫在哪一欄，不會先選好工號', { timeout: 30_000 }, async () => {
  const page = await enter({ as: 'edit' })
  await table(page, '名冊')
  await option(page, '拿一份名單來核對')
  await page.locator('.paste textarea').fill('姓名\n王小明\n陳怡君')
  const into = page.getByLabel('寫在哪一欄')
  await into.waitFor()
  expect(await into.inputValue()).toBe('')
  expect(await page.getByRole('button', { name: /^標記/ }).isDisabled()).toBe(true)
  await into.selectOption('分機')
  await page.getByText(/「分機」已經有 \d+ 筆填過/).waitFor()
  expect(await page.getByRole('button', { name: /^標記/ }).isEnabled()).toBe(true)
})

test('值日表：接著往下排的視窗沒有破版；名字是打的，也能對調', { timeout: 30_000 }, async () => {
  const page = await enter()
  await table(page, '值日表')
  await page.getByText('林志豪').first().waitFor()
  await option(page, '照順序接著往下排')
  const names = page.getByRole('group', { name: /照這個順序輪/ })
  const [box, dialog] = [(await names.boundingBox())!, (await page.locator('dialog[open]').boundingBox())!]
  expect(box.x >= dialog.x && box.x + box.width <= dialog.x + dialog.width).toBe(true)
  expect(box.y).toBeGreaterThan((await page.getByLabel('再排幾次').boundingBox())!.y)
  await page.keyboard.press('Escape')
  for (const i of [0, 1]) await page.locator('.grid tbody input[type=checkbox]').nth(i).click()
  await page.getByRole('button', { name: '對調「值日生」' }).click()
  await expect.poll(async () => (await world.pool.query(`select "值日生" from public."值日表" order by "日期" limit 2`)).rows.map((r) => r['值日生'])).toEqual(['陳怡君', '王小明'])
})

test('兩筆只有項目不同以外還差別的，不會問要不要對調', { timeout: 30_000 }, async () => {
  const page = await enter()
  await table(page, '費用')
  await page.getByText('網路線').waitFor()
  for (const i of [0, 3]) await page.locator('.grid tbody input[type=checkbox]').nth(i).click()
  await page.getByText('已選取 2 筆').waitFor()
  expect(await page.getByRole('button', { name: /^對調/ }).count()).toBe(0)
})

test('年底在表單打 1/2 是明年，離開那一格就看得到年份', { timeout: 30_000 }, async () => {
  const page = await enter({ as: 'edit' })
  await table(page, '借用紀錄')
  await page.getByRole('button', { name: '我要借設備' }).click()
  const [out, back] = [page.getByLabel(/^借出日期/), page.getByLabel(/^預計歸還日/)]
  await out.fill('12/30'); await back.fill('1/2'); await page.getByLabel(/^用途/).click()
  expect([await out.inputValue(), await back.inputValue()]).toEqual(['2026/12/30', '2027/01/02'])
})

test('在「找所有表格」按「指給我看」會回到表格再指；說明可以用找的', { timeout: 30_000 }, async () => {
  const page = await enter()
  await page.getByRole('button', { name: '怎麼用' }).click()
  await page.locator('[data-guide=find]').click()
  await page.locator('.find').waitFor()
  await page.getByLabel('找說明').fill('分組')
  const guide = page.locator('.help details', { hasText: '看每一類有幾筆' })
  if (!(await guide.evaluate((d: HTMLDetailsElement) => d.open))) await guide.locator('summary').click()
  await guide.getByRole('button', { name: '在畫面上指給我看' }).click()
  await page.locator('[data-guide=group][data-pointed]').waitFor()
  expect(await page.locator('[data-pointed]').count()).toBe(1)
})

test('手機往下捲後工具列收起來，按「指給我看」一樣看得到', { timeout: 30_000 }, async () => {
  const page = await enter({ phone: true })
  await table(page, '設備')
  await page.getByText('電子天平').waitFor()
  await page.evaluate(() => { document.querySelector('main')!.dataset.tuck = '' })
  await page.locator('.help-button:visible').last().click()
  const guide = page.locator('.help details', { hasText: '印在紙上' })
  await guide.locator('summary').click()
  await guide.getByRole('button', { name: '在畫面上指給我看' }).click()
  // 按鈕要等工具列放回來才圈得到，不是按下去的那一刻。
  await page.locator('[data-guide=print][data-pointed]').waitFor()
  // 改看表格時，左邊一樣沒有清單。
  await page.evaluate(() => localStorage.setItem('tabloom:phone-table', '1')); await page.reload()
  await page.locator('.help-button:visible').last().click()
  expect((await page.locator('.help details').allTextContents()).filter((t) => /按左邊|左邊的「提醒|左下角|Ctrl/.test(t))).toEqual([])
})

test('手機上存了好幾個畫面，指「＋ 圖表、報告」時不會被別的按鈕蓋住；改看表格時指得到新增欄位', { timeout: 40_000 }, async () => {
  const page = await enter({ phone: true })
  for (const name of ['每月費用', '各部門的花費', '最近的支出', '超過三千元的', '總務部的明細']) await world.call('POST', '/tables/費用/views', { name, kind: 'grid', config: { match: 'all', filters: [], sorts: [], hidden: [] } })
  await table(page, '費用'); await page.reload()
  await page.locator('.more-tabs').waitFor()
  const seen = (guide: string) => page.locator(`[data-guide=${guide}][data-pointed]`).evaluate((b) => { const r = b.getBoundingClientRect(); return [0.1, 0.5, 0.9].every((x) => b.contains(document.elementFromPoint(r.left + r.width * x, r.top + r.height / 2))) })
  const show = async (title: string) => {
    if (await page.locator('.help-more').isVisible()) await page.locator('.help-more').click()
    else await page.locator('.help-button:visible').last().click()
    const guide = page.locator('.help details', { hasText: title }).first()
    if (!(await guide.evaluate((d: HTMLDetailsElement) => d.open))) await guide.locator('summary').click()
    await guide.getByRole('button', { name: '在畫面上指給我看' }).click()
  }
  await show('請同事自己填')
  await expect.poll(() => seen('views')).toBe(true)
  await page.evaluate(() => localStorage.setItem('tabloom:phone-table', '1')); await page.reload()
  await page.locator('.grid').waitFor()
  await show('多記一項內容')
  await expect.poll(() => seen('add-field')).toBe(true)
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-add-field.png` })
})

test('說明裡「用一句話問」的例子，在每張表照著問都有答案', { timeout: 60_000 }, async () => {
  const page = await enter()
  await page.getByRole('button', { name: '怎麼用' }).click()
  for (const name of ['設備', '名冊', '借用紀錄', '費用', '值日表', '專案', '客戶', '工作']) {
    await table(page, name)
    await page.locator('h1', { hasText: name }).waitFor()
    const text = (await page.locator('.help details', { hasText: '用一句話問' }).textContent())!
    for (const [, question] of text.matchAll(/「([^「」]+？)」/g)) {
      const said = await world.call('POST', '/ask', { question, clock: { today: '2026-12-28', timeZone: 'Asia/Taipei' } })
      expect(said, `${question} ${JSON.stringify(said).slice(0, 300)}`).toMatchObject({ table: name, unsure: [] })
    }
  }
})

test('只能看的人，說明不會叫他做做不到的事', { timeout: 30_000 }, async () => {
  const page = await enter({ as: 'view' })
  await page.getByRole('button', { name: '怎麼用' }).click()
  const text = (await page.locator('.help').innerText()) + (await page.locator('.help details').allTextContents()).join('\n')
  expect(text).toContain('收到連結，請我確認自己的資料')
  expect(text).not.toMatch(/寫說明|幫忙改|放進資料|我的 AI 做了什麼/)
})
