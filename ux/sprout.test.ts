import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Suspect } from '../shared/types.ts'
import { FURNITURE, type Spots } from '../shared/learn/room.ts'
import { createPool } from '../server/db.ts'
import { launch, newWorld } from './world.ts'
import { doubtful } from './doubts.ts'

let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

test('絨絨獸：先試戴再換，首頁跟著變，也能收起來再帶回來', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser)
  const pool = createPool({ connectionString: process.env.UX_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_ux' })
  try {
    page.setDefaultTimeout(5000)
    await pool.query(`insert into tabloom.sunshine select id, '2026-01-01', 'care', 20, '{}' from tabloom.users`)
    await page.reload()
    await page.locator('.sidebar').getByRole('button', { name: '首頁' }).click()
    const card = page.locator('.sprout-card')
    await card.waitFor()
    // 不能蓋到搜尋。
    const [a, b] = [await card.boundingBox(), await page.locator('.home form').boundingBox()]
    expect(a!.y + a!.height).toBeLessThanOrEqual(b!.y)
    const before = await card.locator('svg').innerHTML()
    await card.click()
    await page.getByRole('button', { name: /草帽/ }).click()
    await page.getByRole('button', { name: '用 30 點換「草帽」' }).click()
    await page.getByRole('button', { name: /草帽 ?戴著/ }).waitFor()
    // 不夠的說還差多少，任務才有的說要做什麼。
    await page.getByRole('button', { name: /巫師帽/ }).click()
    await page.getByText(/還差 \d+ 點/).waitFor()
    await page.getByRole('button', { name: /皇冠/ }).click()
    await page.getByText('要完成任務「大家都在用」').waitFor()
    // 圖鑑：還沒推出的只有影子，也不能先換。
    await page.getByRole('button', { name: '圖鑑', exact: true }).click()
    const horse = page.getByRole('button', { name: /馬帽/ })
    expect(await horse.isDisabled()).toBe(true)
    expect(await horse.locator('[data-ahead]').count()).toBe(1)
    // 這個月去哪裡：往後翻得到下個月。
    const trip = page.getByRole('region', { name: '這個月去哪裡' }), title = await trip.locator('h3').innerText()
    await trip.getByRole('button', { name: '下個月' }).click()
    expect(await trip.locator('h3').innerText()).not.toBe(title)
    await trip.getByRole('button', { name: '上個月' }).click()
    expect(await trip.locator('h3').innerText()).toBe(title)
    if (process.env.SHOT) { await page.screenshot({ path: `${process.env.SHOT}-trip.png` }); await page.setViewportSize({ width: 375, height: 760 }); await page.screenshot({ path: `${process.env.SHOT}-trip-phone.png` }); await page.setViewportSize({ width: 1200, height: 760 }) }
    // 看得到每一階，還沒長到的說還差多少。
    await page.getByRole('button', { name: '長大', exact: true }).click()
    expect(await page.locator('.sprout-grow li').count()).toBe(6)
    expect(await page.locator('.sprout-grow li[data-now]').innerText()).toContain('織出第一格')
    expect(await page.locator('.sprout-grow [data-ahead]').count()).toBe(4)
    // 謝謝同事：送出去之後餘額變少，收支也看得到。
    await pool.query(`with u as (insert into tabloom.users (email, password_hash) values ('lin@example.com', '') returning id) insert into tabloom.members (database_id, user_id, access) select d.id, u.id, 'view' from tabloom.databases d, u`)
    await page.getByRole('button', { name: '謝謝', exact: true }).click()
    await page.getByLabel('謝謝誰').selectOption({ label: 'lin@example.com' })
    await page.getByRole('button', { name: '教我怎麼用' }).click()
    await page.getByRole('button', { name: '送 5 點陽光' }).click()
    await page.getByText('這個月還能謝 4 次').waitFor()
    await page.getByRole('button', { name: '陽光', exact: true }).click()
    await page.getByRole('row', { name: /謝謝同事 −5/ }).waitFor()
    await page.getByRole('button', { name: '完成', exact: true }).click()
    expect(await card.locator('svg').innerHTML()).not.toBe(before)
    await card.click()
    await page.getByRole('button', { name: '收起絨絨獸' }).click()
    await page.getByRole('button', { name: '再帶回來' }).waitFor()
    expect(await card.count()).toBe(0)
    await page.getByRole('button', { name: '再帶回來' }).click()
    await page.getByRole('button', { name: '完成', exact: true }).click()
    await card.waitFor()
  } finally { await pool.end(); await world.close() }
})

test('小房間：拖著擺、用方向鍵移、收起來再拿出來，重新打開還在', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const pool = createPool({ connectionString: process.env.UX_DATABASE_URL ?? 'postgres://tabloom:tabloom@localhost:5432/tabloom_ux' })
  try {
    const page = await world.open(browser)
    page.setDefaultTimeout(5000)
    const all = FURNITURE.map((f) => f.id), shot = async (name: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-room-${name}.png` }) }
    await pool.query(`insert into tabloom.sunshine select id, '2026-01-01', 'care', 400, '{}' from tabloom.users`)
    const owns = (owned: string[], room: object) => pool.query('insert into tabloom.sprouts (user_id, owned, room) select id, $1, $2 from tabloom.users on conflict (user_id) do update set owned = excluded.owned, room = excluded.room', [owned, room])
    await owns(['room-plant', 'room-window'], { 'room-plant': [262, 212] })
    const open = async () => { await page.reload(); await page.locator('.sidebar').getByRole('button', { name: '首頁' }).click(); await page.locator('.sprout-card').click(); await page.getByRole('button', { name: '房間', exact: true }).click() }
    await open()
    const saved = async () => (await pool.query<{ room: Spots }>(`select room from tabloom.sprouts where 'room-plant' = any(owned) limit 1`)).rows[0]!.room
    const plant = page.getByRole('button', { name: '盆栽，用方向鍵移動' }), at = (await plant.boundingBox())!
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2); await page.mouse.down(); await page.mouse.move(at.x - 60, at.y + 90, { steps: 4 }); await page.mouse.up()
    await expect.poll(async () => (await saved())['room-plant']![0]).toBeLessThan(230)
    const x = (await saved())['room-plant']![0]
    await plant.focus(); await page.keyboard.press('ArrowRight')
    await expect.poll(async () => (await saved())['room-plant']![0]).toBe(x + 12)
    await page.getByRole('button', { name: '把「盆栽」收起來' }).click()
    await plant.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: /窗戶 ?收著/ }).click()
    await page.getByRole('button', { name: '窗戶，用方向鍵移動' }).waitFor()
    await shot('small')
    await page.getByRole('button', { name: /房間換大一點/ }).click()
    await page.getByRole('button', { name: '用 500 點把房間換大' }).waitFor()
    await owns([...all, 'room-size-1', 'room-size-2', 'room-size-3'], Object.fromEntries(FURNITURE.map((f) => [f.id, f.at])))
    await open()
    await page.getByRole('button', { name: '織布機，用方向鍵移動' }).waitFor()
    await shot('big')
    await page.setViewportSize({ width: 375, height: 760 })
    await shot('phone')
    // 整頁不能跟著橫向捲，只有房間裡可以。
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  } finally { await pool.end(); await world.close() }
})

test('絨絨獸：改好一筆出來一下就離開，不推開下面的；全部處理完會慶祝；收起來就不出現', { timeout: 90_000 }, async () => {
  const world = await newWorld()
  try {
    await doubtful(world.call)
    const page = await world.open(browser)
    page.setDefaultTimeout(8000)
    const shot = async (name: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-joy-${name}.png` }) }
    const open = async () => { await page.locator('.sidebar').getByRole('button', { name: /^要處理的/ }).click(); await page.locator('.todo-card[data-kind]').first().waitFor() }
    const card = page.locator('.todo-card[data-kind=number]'), joy = page.locator('.todo-joy')
    // 收起來的人，畫面和原本一樣。
    const hide = (off: boolean) => page.evaluate((o) => fetch('api/sprout/off', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ off: o }) }).then((r) => { if (!r.ok) throw new Error(String(r.status)) }), off)
    await hide(true)
    await open()
    await card.getByRole('button', { name: /^猜是/ }).first().click()
    await card.getByRole('button', { name: '復原' }).waitFor()
    await page.waitForTimeout(300)
    expect(await joy.count()).toBe(0)
    await card.getByRole('button', { name: '復原' }).click()
    await card.getByRole('button', { name: '復原' }).waitFor({ state: 'detached' })
    await hide(false)
    // 太快接著改的不算陽光（server/learn/sprout.ts 的 QUICK）。
    await page.waitForTimeout(1600)
    await page.reload()
    await open()
    await card.getByRole('button', { name: /^猜是/ }).first().click()
    await joy.locator('[data-mood=happy]').waitFor()
    await joy.getByText(/^陽光 \+\d+$/).waitFor()
    await shot('one')
    // 手機上也不蓋住寫著改成什麼的字。
    await page.setViewportSize({ width: 375, height: 760 })
    const [says, there] = [await card.locator('.todo-over > span').first().evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect().right }), (await joy.boundingBox())!]
    expect(says).toBeLessThanOrEqual(there.x)
    await shot('phone')
    await page.setViewportSize({ width: 1200, height: 760 })
    // 站在旁邊時不擋「復原」，走了之後下面的位置不變。
    const undo = (await card.getByRole('button', { name: '復原' }).boundingBox())!, stands = (await joy.boundingBox())!
    expect(stands.x + stands.width).toBeLessThanOrEqual(undo.x)
    const next = card.locator('li').nth(1), at = (await next.boundingBox())!.y
    await joy.waitFor({ state: 'detached' })
    expect((await next.boundingBox())!.y).toBe(at)
    // 剩下的都說是對的，也算處理好。
    const all = page.locator('.todo-card[data-kind]').getByRole('button', { name: /^(這是對的|沒有重複，都是對的|本來就是兩種)$/ })
    for (let left = await all.count(); left > 0; left--) { await all.first().click(); await expect.poll(() => all.count()).toBe(left - 1) }
    await page.locator('.todo-none [data-mood=cheer]').waitFor()
    await shot('all')
  } finally { await world.close() }
})

test('團隊任務：請同事一起補，首頁看得到全組的進度，補完每個人都拿到造型', { timeout: 90_000 }, async () => {
  const world = await newWorld()
  try {
    await doubtful(world.call)
    const mate = await world.colleague('lin@example.com')
    const page = await world.open(browser)
    page.setDefaultTimeout(8000)
    const shot = async (name: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-team-${name}.png` }) }
    const go = (name: RegExp | string) => page.locator('.sidebar').getByRole('button', { name }).click()
    await go(/^要處理的/)
    await page.getByRole('button', { name: '請同事一起補' }).click()
    await page.getByText(/能修改這張表的 \d+ 位/).waitFor()
    await shot('start')
    await page.getByRole('button', { name: '開始', exact: true }).click()
    const here = page.locator('.mission-here')
    await here.waitFor()
    const left = async () => Number(/剩 (\d+) 項/.exec(await here.innerText())![1]), all = await left()
    // 查不到的不必猜；維護的人仍然看得到，也不說是誰標的。
    await page.locator('.todo-card[data-kind=blank]').getByRole('button', { name: '查不到' }).first().click()
    await page.getByText('標了「查不到」，也算處理好').waitFor()
    await expect.poll(left).toBe(all - 1)
    await shot('todo')
    await go('首頁')
    const row = page.locator('.mission')
    await row.getByText(`還剩 ${all - 1} 項，補完全組都拿到「團隊披風」`).waitFor()
    await shot('home')
    await row.getByRole('button', { name: /^一起把/ }).click()
    const dialog = page.locator('dialog[open]')
    await dialog.getByText(`處理好 1 / ${all} 項`).waitFor()
    await shot('dialog')
    await page.setViewportSize({ width: 375, height: 760 })
    expect(await dialog.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0)
    await shot('phone')
    await page.keyboard.press('Escape')
    await shot('home-phone')
    await page.setViewportSize({ width: 1200, height: 760 })
    // 到了「要處理的」，直接停在這張表。
    await row.getByRole('button', { name: '幫忙補一筆' }).click()
    await page.locator('.todo-card[data-kind]').first().waitFor()
    await expect.poll(() => page.locator('.todo-table[data-table=資產]').evaluate((e) => { const { top } = e.getBoundingClientRect(); return top >= -1 && top < innerHeight - 100 })).toBe(true)
    // 剩下的由同事處理完。
    const suspects: Suspect[] = await mate('POST', '/tables/資產/suspects')
    await mate('POST', '/tables/資產/settle', { keys: suspects.flatMap((s) => s.items.map((i) => i.key)) })
    await go('首頁')
    await row.getByText('「資產」一起補完了').waitFor()
    await row.getByRole('button', { name: '看看' }).click()
    await dialog.getByText('大家都拿到「團隊披風」').waitFor()
    await shot('won')
    const before = await page.locator('.sprout-card svg').innerHTML()
    await dialog.getByRole('button', { name: '戴上' }).click()
    await row.waitFor({ state: 'detached' })
    expect(await page.locator('.sprout-card svg').innerHTML()).not.toBe(before)
  } finally { await world.close() }
})
