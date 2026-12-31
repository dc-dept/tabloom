import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { LEVELS, SCENES, stepsOf } from '../shared/practice.ts'
import { follow, WALK } from './practice.ts'
import { tapRings } from './practicePhone.ts'
import { Person } from './person.ts'
import { launch, newWorld } from './world.ts'

let browser: Browser
beforeAll(async () => { browser = await launch() })
afterAll(() => browser.close())

const ALL = [...LEVELS.filter((l) => l.steps.length).map((l) => ({ level: l.no, scene: undefined as string | undefined, name: l.name })), ...SCENES.map((s) => ({ level: LEVELS.length, scene: s.id, name: s.name }))]

/** 照著圈做，同一種畫面不會存兩張。 */
async function onceEach(world: Awaited<ReturnType<typeof newWorld>>) {
  const made = (await world.pool.query<{ name: string }>("select name from tabloom.views where kind <> 'base'")).rows.map((v) => v.name.replace(/ ?\d+$/, ''))
  expect(made).toEqual([...new Set(made)])
}

/** 大部分的步驟只按畫面上圈的地方，和不讀說明的人一樣；圈不出來的才照 WALK。 */
test.each(ALL)('動手練習「$name」：照畫面上圈的做，每一步都會打勾', { timeout: 90_000 }, async ({ level, scene }) => {
  const world = await newWorld({ demo: false })
  try {
    await world.call('POST', '/practice', { level, scene, clock: { today: '2026-12-28', timeZone: 'Asia/Taipei' } })
    const page = await world.open(browser, { home: true, ...(level === 1 && { first: true }) })
    page.setDefaultTimeout(8000)
    const steps = stepsOf(level, scene, true), ticks = page.locator('.practice-dots [data-done=true]')
    await page.locator('.practice').waitFor()
    for (const [i, s] of steps.entries()) {
      // 一步做到兩件事時，後面的那一步已經打勾了。
      if (await ticks.count() > i) continue
      const open = page.locator('.practice-do').getByRole('button', { name: /^打開/ })
      // 換到那張表之後按鈕才會不見；還沒換好就往下做，會按到上一張表。
      if (await open.count()) { await open.click(); await open.waitFor({ state: 'detached' }) }
      const walk = WALK[`${scene ?? level}/${s.id}`]
      if (walk) await walk(page, new Person(page))
      else await follow(page, s.way, async () => await ticks.count() > i)
      await ticks.nth(i).waitFor({ state: 'attached' })
    }
    await page.locator('.practice-won').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-practice-${scene ?? level}.png` })
    expect(await page.locator('[data-next]').count()).toBe(0)
    await onceEach(world)
  } finally { await world.close() }
})

// 手機上只按圈起來的，不走捷徑：圈的要看得到、按得到，也不會做完了還叫人再做一次。
test.each(ALL)('手機動手練習「$name」：從頭到尾只按圈的', { timeout: 150_000 }, async ({ level, scene }) => {
  const world = await newWorld({ demo: false })
  try {
    await world.call('POST', '/practice', { level, scene, clock: { today: '2026-12-28', timeZone: 'Asia/Taipei' } })
    const page = await world.open(browser, { home: true, phone: true, ...(level === 1 && { first: true }) })
    page.setDefaultTimeout(8000)
    await page.locator('.practice').waitFor()
    for (const [i, s] of stepsOf(level, scene, true).entries()) await tapRings(page, `${scene ?? level}/${s.id}`, i)
    await page.locator('.practice-won').waitFor()
    expect(await page.locator('[data-next]').count()).toBe(0)
    await onceEach(world)
  } finally { await world.close() }
})
