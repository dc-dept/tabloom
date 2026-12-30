import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { emptyConfig } from '../shared/types.ts'
import { fingerDrag } from './person.ts'
import { launch, newWorld, view } from './world.ts'

// 看板再依負責人分成幾排：拖一次，狀態和負責人一起改。
let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

type World = Awaited<ReturnType<typeof newWorld>>
type Page = Awaited<ReturnType<World['open']>>
const shot = async (page: Page, name: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${name}.png` }) }
const cell = (page: Page, who: string, status: string) => page.getByRole('group', { name: `${who}，${status}`, exact: true })

async function repairs(lane = true) {
  const world = await newWorld()
  await world.call('POST', '/import', { check: false, timeZone: 'Asia/Taipei', name: '報修', fields: ['事情', '狀態', '負責人', '到期日'], kinds: ['text', 'select', 'select', 'date'], rows: [
    ['換燈管', '待處理', '林小姐', '2026-12-30'], ['修印表機', '待處理', '林小姐', '2026-12-31'], ['修門鎖', '進行中', '林小姐', '2027-01-04'],
    ['盤點', '待處理', '陳先生', '2027-01-05'], ['換地毯', '已完成', '陳先生', '2026-12-20'], ['領鑰匙', '已完成', '吳先生', '2026-12-18'], ['貼標籤', '待處理', '', '']] })
  await world.call('POST', '/tables/報修/views', { kind: 'kanban', name: '每個人的進度', config: { ...emptyConfig(), by: '狀態', ...(lane && { timeline: { lane: '負責人' } }) } })
  const now = async (what: string) => (await world.pool.query(`select "狀態" as s, "負責人" as w from public."報修" where "事情" = $1`, [what])).rows[0]
  return { world, now }
}
const go = async (page: Page) => { page.setDefaultTimeout(8000); await page.locator('.sidebar').getByText('報修', { exact: true }).click(); await view(page, '每個人的進度') }

test('拖一次就改狀態和負責人，復原也是一次；沒有事的人也拖得進去', { timeout: 60_000 }, async () => {
  const { world, now } = await repairs()
  const page = await world.open(browser)
  try {
    await go(page)
    const card = page.locator('.lane li', { hasText: '修印表機' })
    await card.waitFor()
    await shot(page, 'lanes')
    await card.dragTo(cell(page, '陳先生', '進行中'))
    await expect.poll(() => now('修印表機')).toEqual({ s: '進行中', w: '陳先生' })
    await page.getByText('已把「修印表機」移到「進行中」、負責人改成「陳先生」').waitFor()
    await cell(page, '陳先生', '進行中').getByText('修印表機').waitFor()
    await page.getByRole('button', { name: '復原', exact: true }).click()
    await expect.poll(() => now('修印表機')).toEqual({ s: '待處理', w: '林小姐' })
    // 只換人，狀態不動。
    await cell(page, '林小姐', '待處理').getByText('修印表機').waitFor()
    await card.dragTo(cell(page, '吳先生', '待處理'))
    await expect.poll(() => now('修印表機')).toEqual({ s: '待處理', w: '吳先生' })
    // 搜尋後沒有資料的人還在，照樣可以交給他。
    await page.getByRole('searchbox').first().fill('盤點')
    await expect.poll(() => page.locator('.lane li').count()).toBe(1)
    await page.locator('.lane li').dragTo(cell(page, '吳先生', '進行中'))
    await expect.poll(() => now('盤點')).toEqual({ s: '進行中', w: '吳先生' })
    await page.getByRole('searchbox').first().fill('')
    // 沒有填負責人的自己一排，拖給別人就填好。
    await cell(page, '沒有填「負責人」', '待處理').locator('li').dragTo(cell(page, '林小姐', '待處理'))
    await expect.poll(() => now('貼標籤')).toEqual({ s: '待處理', w: '林小姐' })
    // 在某一格新增，兩個都先填好。
    await cell(page, '陳先生', '待處理').hover()
    await page.getByRole('button', { name: '在「陳先生」的「待處理」新增' }).click()
    await page.locator('.panel input[type=text], .panel textarea, .panel input:not([type])').first().fill('洗水塔')
    await page.getByRole('button', { name: '新增', exact: true }).click()
    await expect.poll(() => now('洗水塔')).toEqual({ s: '待處理', w: '陳先生' })
  } finally { await page.context().close(); await world.close() }
})

test('原本的看板選「分成幾排」就分開，選回「不分」就和原來一樣；新增看板時也能先選好', { timeout: 60_000 }, async () => {
  const { world } = await repairs(false)
  const page = await world.open(browser)
  try {
    await go(page)
    await page.locator('.kanban li').first().waitFor()
    const pick = page.locator('label', { hasText: /^分成幾排/ }).locator('select')
    expect(await pick.locator('option').allTextContents()).toEqual(['不分', '依「負責人」'])
    await pick.selectOption('負責人')
    await page.locator('.lane').first().waitFor()
    expect(await page.locator('.lane h3 .ellipsis').allTextContents()).toEqual(expect.arrayContaining(['林小姐', '陳先生', '吳先生', '沒有填「負責人」']))
    await pick.selectOption('')
    await page.locator('.kanban section').first().waitFor()
    await page.getByRole('button', { name: /圖表、日曆/ }).click()
    await page.locator('.layouts button', { hasText: '看板' }).click()
    await page.getByLabel('分成幾排').last().selectOption('負責人')
    await page.getByRole('button', { name: '建立看板' }).click()
    await page.locator('.lane').first().waitFor()
    const last = async () => (await world.pool.query(`select name, config->>'by' as by, config->'timeline' as t from tabloom.views where kind = 'kanban' order by id desc limit 1`)).rows[0]
    expect((await last()).t).toEqual({ lane: '負責人' })
    // 選單直接列出「每個人手上的事」，不用知道要分成幾排。
    await page.locator('[data-guide=views]').click()
    await page.locator('.layouts button', { hasText: '每個人手上的事' }).click()
    await page.getByRole('button', { name: '建立看板' }).click()
    await expect.poll(async () => (await last()).name).toBe('每個人手上的事')
    expect(await last()).toMatchObject({ by: '狀態', t: { lane: '負責人' } })
  } finally { await page.context().close(); await world.close() }
})

test('只能看的同事看得到每一排，但拖不動也不能新增', { timeout: 60_000 }, async () => {
  const { world } = await repairs()
  const guest = await world.open(browser, { as: 'view' })
  try {
    await go(guest)
    await guest.locator('.lane li').first().waitFor()
    expect(await guest.locator('.lane li[draggable=true], .lane-add, .lane .move-to').count()).toBe(0)
  } finally { await guest.context().close(); await world.close() }
})

test('手機上按住卡片拖到別人那一排，或用「移到」選', { timeout: 60_000 }, async () => {
  const { world, now } = await repairs()
  const page = await world.open(browser, { phone: true })
  page.setDefaultTimeout(8000)
  try {
    await page.getByText('報修', { exact: true }).first().click()
    await view(page, '每個人的進度')
    const card = page.locator('.lane li', { hasText: '修印表機' })
    await card.waitFor()
    await shot(page, 'lanes-phone')
    const names = await page.locator('.lane h3 .ellipsis').allTextContents(), next = names[names.indexOf('林小姐') + 1] ?? names[names.indexOf('林小姐') - 1]!
    // 每種狀態由上往下排，不用左右捲；讓兩個人都在畫面裡再拖。
    expect(await page.locator('.lanes').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
    await cell(page, next, '待處理').evaluate((e) => e.scrollIntoView({ block: 'end' }))
    const a = (await card.boundingBox())!, b = (await cell(page, next, '待處理').boundingBox())!
    await fingerDrag(page, [a.x + 50, a.y + 20], [b.x + 60, b.y + 14])
    await expect.poll(async () => (await now('修印表機')).w).toBe(next)
    expect((await now('修印表機')).s).toBe('待處理')
    expect(await page.locator('[role=dialog], .panel').count()).toBe(0)
    await card.locator('select.move-to').selectOption({ label: '進行中' })
    await expect.poll(async () => (await now('修印表機')).s).toBe('進行中')
    await card.locator('select.move-to').selectOption({ label: '林小姐' })
    await expect.poll(() => now('修印表機')).toEqual({ s: '進行中', w: '林小姐' })
  } finally { await page.context().close(); await world.close() }
})

test('卡片的字很長時，每一排的欄仍然對齊上面的標題，不會拖到標題下面卻存成別的狀態', { timeout: 60_000 }, async () => {
  const { world, now } = await repairs()
  await world.pool.query(`update public."報修" set "事情" = '換地毯，要先把會議室的桌椅搬到走廊再請廠商量尺寸，量完請款，搬回來之前先吸塵' where "事情" = '換地毯'`)
  const page = await world.open(browser)
  try {
    await go(page)
    await page.locator('.lane li', { hasText: '領鑰匙' }).waitFor()
    await shot(page, 'aligned')
    const heads = await page.locator('.lanes-head h2').evaluateAll((all) => all.map((h) => Math.round(h.getBoundingClientRect().left)))
    for (const lane of await page.locator('.lane').all()) expect(await lane.locator('.lane-cell').evaluateAll((all) => all.map((c) => Math.round(c.getBoundingClientRect().left)))).toEqual(heads)
    const title = (await page.locator('.lanes-head h2', { hasText: '已完成' }).boundingBox())!, row = (await cell(page, '林小姐', '待處理').boundingBox())!
    await page.locator('.lane li', { hasText: '修印表機' }).hover(); await page.mouse.down()
    await page.mouse.move(title.x + 40, row.y + 30, { steps: 6 }); await page.mouse.move(title.x + 42, row.y + 32); await page.mouse.up()
    await expect.poll(async () => (await now('修印表機')).s).toBe('已完成')
  } finally { await world.close() }
})
