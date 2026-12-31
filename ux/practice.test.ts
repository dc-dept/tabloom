import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { LEVELS, stepsOf } from '../shared/learn/practice.ts'
import { follow, WALK } from './practice.ts'
import { tapRings } from './practicePhone.ts'
import { Person } from './person.ts'
import { launch, newWorld } from './world.ts'

let browser: Browser
beforeAll(async () => { browser = await launch() })
afterAll(() => browser.close())

const ALL = LEVELS.map((l) => ({ level: l.no, name: l.name }))

/** 照著圈做，同一種畫面不會存兩張。 */
async function onceEach(world: Awaited<ReturnType<typeof newWorld>>) {
  const made = (await world.pool.query<{ name: string }>("select name from tabloom.views where kind <> 'base'")).rows.map((v) => v.name.replace(/ ?\d+$/, ''))
  expect(made).toEqual([...new Set(made)])
}

/** 大部分的步驟只按畫面上圈的地方，和不讀說明的人一樣；圈不出來的才照 WALK。 */
test.each(ALL)('動手練習「$name」：照畫面上圈的做，每一步都會打勾', { timeout: 120_000 }, async ({ level }) => {
  const world = await newWorld({ demo: false })
  try {
    await world.call('POST', '/practice', { level, clock: { today: '2026-12-28', timeZone: 'Asia/Taipei' } })
    const page = await world.open(browser, { home: true, ...(level === 1 && { first: true }) })
    page.setDefaultTimeout(8000)
    const steps = stepsOf(level, true), ticks = page.locator('.practice-dots [data-done=true]')
    await page.locator('.practice').waitFor()
    for (const [i, s] of steps.entries()) {
      // 一步做到兩件事時，後面的那一步已經打勾了。
      if (await ticks.count() > i) continue
      const open = page.locator('.practice-do').getByRole('button', { name: /^打開/ })
      // 換到那張表之後按鈕才會不見；還沒換好就往下做，會按到上一張表。
      if (await open.count()) { await open.click(); await open.waitFor({ state: 'detached' }) }
      const walk = WALK[`${level}/${s.id}`]
      if (walk) await walk(page, new Person(page))
      else await follow(page, s.way, async () => await ticks.count() > i)
      await ticks.nth(i).waitFor({ state: 'attached' })
    }
    await page.locator('.practice-won [data-mood=cheer]').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-practice-${level}.png` })
    expect(await page.locator('[data-next]').count()).toBe(0)
    await onceEach(world)
  } finally { await world.close() }
})

// 手機上只按圈起來的，不走捷徑：圈的要看得到、按得到，也不會做完了還叫人再做一次。
test.each(ALL)('手機動手練習「$name」：從頭到尾只按圈的', { timeout: 150_000 }, async ({ level }) => {
  const world = await newWorld({ demo: false })
  try {
    await world.call('POST', '/practice', { level, clock: { today: '2026-12-28', timeZone: 'Asia/Taipei' } })
    const page = await world.open(browser, { home: true, phone: true, ...(level === 1 && { first: true }) })
    page.setDefaultTimeout(8000)
    await page.locator('.practice').waitFor()
    for (const [i, s] of stepsOf(level, true).entries()) await tapRings(page, `${level}/${s.id}`, i)
    await page.locator('.practice-won').waitFor()
    expect(await page.locator('[data-next]').count()).toBe(0)
    await onceEach(world)
  } finally { await world.close() }
})

test.each([false, true])('第一關改錯以後離開再回來：退回上一步再改錯一次，不會圈著灰的「復原」（手機：%s）', { timeout: 90_000 }, async (phone) => {
  const world = await newWorld({ demo: false })
  try {
    await world.call('POST', '/practice', { level: 1, clock: { today: '2026-12-28', timeZone: 'Asia/Taipei' } })
    const page = await world.open(browser, { home: true, first: true, phone }), steps = stepsOf(1, true), ticks = page.locator('.practice-dots [data-done=true]')
    page.setDefaultTimeout(8000)
    await page.locator('.practice').waitFor()
    const go = async (i: number) => {
      if (phone) return tapRings(page, `1/${steps[i]!.id}`, i)
      const walk = WALK[`1/${steps[i]!.id}`]
      if (walk) await walk(page, new Person(page)); else await follow(page, steps[i]!.way, async () => await ticks.count() > i)
      await ticks.nth(i).waitFor({ state: 'attached' })
    }
    await go(0); await go(1)
    await page.reload()
    await expect.poll(() => ticks.count(), { timeout: 10_000 }).toBe(1)
    // 內容也放回去了，才能再改錯一次。
    const open = page.locator('.practice-do').getByRole('button', { name: /^打開/ })
    if (await open.count()) { await open.click(); await open.waitFor({ state: 'detached' }) }
    await go(1); await go(2)
    expect(await page.locator('.practice').getByRole('button', { name: '這一關重來' }).isVisible()).toBe(true)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-practice-back${phone ? '-phone' : ''}.png` })
  } finally { await world.close() }
})

test.each([false, true])('第八關：少選一項會說出來；「退回」只圈練習的那一件，不圈別張表的（手機：%s）', { timeout: 120_000 }, async (phone) => {
  const world = await newWorld({ demo: false })
  try {
    // 別張表先有一件等同意的，排在練習的前面。
    await world.call('POST', '/import', { name: '別人的預算', fields: ['項目', '金額'], kinds: ['text', 'number'], rows: [['參展', '400000']], file: '預算.xlsx', check: false, timeZone: 'Asia/Taipei' })
    await world.call('PUT', '/tables/別人的預算/gate', { fields: ['金額'], add: false, del: false, only: null, people: [] })
    const mate = await world.colleague('mate@example.com'), ask = { match: 'all', filters: [], sorts: [], search: '', limit: 10, offset: 0 }
    const { rows: [row] } = await mate('POST', '/tables/別人的預算/query', ask) as { rows: { id: string }[] }
    await mate('POST', '/tables/別人的預算/changes', { update: [{ id: row!.id, values: { 金額: 450000 } }] })
    const waiting = async () => (await world.pool.query<{ table_name: string }>("select table_name from tabloom.proposals where state = 'waiting'")).rows.map((r) => r.table_name)
    expect(await waiting()).toEqual(['別人的預算'])

    await world.call('POST', '/practice', { level: 8, clock: { today: '2026-12-28', timeZone: 'Asia/Taipei' } })
    const page = await world.open(browser, { home: true, phone }), steps = stepsOf(8, true), ticks = page.locator('.practice-dots [data-done=true]')
    page.setDefaultTimeout(8000)
    await page.locator('.practice').waitFor()
    const open = page.locator('.practice-do').getByRole('button', { name: /^打開/ })
    if (!phone) { await open.click(); await open.waitFor({ state: 'detached' }) }
    for (const [i, s] of steps.entries()) {
      if (s.id === 'reply') {
        // 只篩了客戶就存起來。
        const config = { filters: [{ field: '客戶', op: 'is', value: '海豚雲端' }], sorts: [], hidden: [], match: 'all' }
        await world.call('POST', '/tables/練習-對外說法/views', { kind: 'grid', name: '先存了', config })
        await page.reload()
        await expect.poll(() => page.locator('.practice-short').innerText()).toBe('存好的畫面還少：狀態是「可以對外」')
      }
      if (phone) await tapRings(page, `8/${s.id}`, i)
      else await follow(page, s.way, async () => await ticks.count() > i)
      await ticks.nth(i).waitFor({ state: 'attached' })
    }
    await page.locator('.practice-won').waitFor()
    expect(await waiting()).toEqual(['別人的預算'])
  } finally { await world.close() }
})
