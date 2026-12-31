import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(async () => { await browser?.close() })

test.each([['電腦', false], ['手機', true]] as const)('%s：同事說這筆有錯並填好對的，維護的人按一下就改好、能復原，也能不改並說明', { timeout: 60_000 }, async (device, phone) => {
  const world = await newWorld()
  await world.call('POST', '/tables', { name: '公司設備', fields: [{ name: '設備編號', kind: 'text' }, { name: '保管人', kind: 'text' }, { name: '位置', kind: 'select', options: ['5 樓', '6 樓', '7 樓', '8 樓', '9 樓', '10 樓', '倉庫'] }, { name: '啟用日', kind: 'date' }] })
  for (const [設備編號, 保管人, 位置] of [['EQ-101', '王小明', '5 樓'], ['EQ-102', '李小華', '6 樓']]) await world.call('POST', '/tables/公司設備/rows', { values: { 設備編號, 保管人, 位置 } })
  const now = async () => (await world.pool.query<{ who: string; place: string }>('select "保管人" as who, "位置" as place from public."公司設備" order by id')).rows.map((r) => `${r.who} ${r.place}`)
  const seer = await world.open(browser, { as: 'view', phone }), page = await world.open(browser, { phone })
  const shot = async (p: typeof page, n: string) => { if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}-${device}-${n}.png` }) }
  seer.setDefaultTimeout(5000); page.setDefaultTimeout(5000)
  const openRow = async (p: typeof page, code: string) => {
    if (phone && !await p.locator('.sidebar').isVisible()) await p.getByRole('button', { name: '所有表格', exact: true }).click()
    await p.locator('.sidebar').getByText('公司設備', { exact: true }).click()
    await p.getByText(code, { exact: true }).first().click()
    if (!await p.locator('.panel').isVisible().catch(() => false)) await p.keyboard.press('Space')
    await p.locator('.panel').waitFor()
  }
  try {
    await openRow(seer, 'EQ-101')
    await shot(seer, '0-打開')
    await seer.getByRole('button', { name: '這筆有錯' }).click()
    await shot(seer, '1-挑欄位')
    await seer.getByRole('group', { name: '哪一欄不對？' }).getByRole('button', { name: '保管人' }).click()
    await seer.getByLabel(/^「保管人」應該是/).fill('林美華')
    // 在這裡按 Enter 不會送出，也不會關掉。
    await seer.keyboard.press('Enter')
    await seer.getByRole('group', { name: '哪一欄不對？' }).getByRole('button', { name: '位置' }).click()
    await seer.getByLabel(/還有要說的嗎/).fill('上週已經交接')
    await shot(seer, '2-填好')
    await seer.getByRole('button', { name: '告訴維護的人' }).click()
    await seer.getByText(/已經告訴維護的人（.+@.+），等他處理：保管人改成「林美華」；上週已經交接/).waitFor()
    await shot(seer, '3-送出')
    expect(await now()).toEqual(['王小明 5 樓', '李小華 6 樓'])

    await page.reload()
    if (phone) await page.getByRole('button', { name: '所有表格', exact: true }).click()
    await page.getByRole('button', { name: /^要處理的/ }).click()
    const card = page.locator('.asked')
    await card.getByText('林美華').waitFor()
    await shot(page, '4-要處理的')
    await card.getByRole('button', { name: '照這樣改' }).click()
    await page.getByText('已照 reader 寫的改好「保管人」').waitFor()
    expect(await now()).toEqual(['林美華 5 樓', '李小華 6 樓'])
    await shot(page, '5-改好')
    // 復原之後，這一件也回來。先等它不見，不然慢的時候看到的是還沒收掉的那一張。
    await card.getByText('林美華').waitFor({ state: 'detached' })
    await page.getByRole('button', { name: '復原' }).click()
    await card.getByText('林美華').waitFor()
    expect((await now())[0]).toBe('王小明 5 樓')
    // 打開那一筆也能按。
    await card.getByRole('button', { name: '打開來改' }).click()
    await page.locator('.panel').getByRole('button', { name: '照這樣改' }).waitFor()
    await shot(page, '6-打開那一筆')
    await page.locator('.panel').getByRole('button', { name: '不改' }).click()
    await page.getByLabel('為什麼不改？').fill('下個月才換人')
    await shot(page, '7-不改')
    await page.getByRole('button', { name: '告訴 reader' }).click()
    await page.getByText('沒有改，已經把原因告訴 reader').waitFor()
    expect((await now())[0]).toBe('王小明 5 樓')

    // 不必記得去看：提醒裡就有，按了打開那一筆。
    await seer.reload()
    if (phone && !await seer.locator('.sidebar').isVisible()) await seer.getByRole('button', { name: '所有表格', exact: true }).click()
    await seer.locator('[data-guide=todo]').click()
    await seer.locator('.todo-line').filter({ hasText: '你說「EQ-101」有錯，維護的人看過，沒有改' }).getByRole('button').click()
    await seer.getByText('維護的人看過，沒有改：下個月才換人').waitFor()
    await shot(seer, '8-說的人看到')
    await expect.poll(async () => (await world.pool.query('select from tabloom.reports where seen')).rowCount).toBe(1)
    await expect.poll(() => seer.locator('[data-guide=todo] .count').count()).toBe(0)
  } finally { await seer.context().close(); await page.context().close(); await world.close() }
})
