import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

test('文件的連結只顯示名稱，點名稱打開原本的系統；貼上網址後可以取名稱', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const page = await world.open(browser, { home: true })
  try {
    page.setDefaultTimeout(8000)
    await page.context().route('https://example.com/**', (r) => r.fulfill({ contentType: 'text/html', body: '<title>文件</title>' }))
    const front = page.getByRole('region', { name: '範例' })
    await front.getByRole('button', { name: /看全部/ }).click()
    await page.getByRole('button', { name: '依功能找' }).click()
    await page.locator('.template-names').getByRole('button', { name: '連到別的系統的文件' }).click()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-picker.png` })
    await page.getByRole('button', { name: '建立範本來試' }).click()
    const link = page.locator('.grid').getByRole('link', { name: '操作說明書' }).first()
    await link.waitFor()
    expect(await page.locator('.grid').innerText()).not.toContain('example.com')
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-grid.png` })
    const [doc] = await Promise.all([page.waitForEvent('popup'), link.click()])
    expect(doc.url()).toBe('https://example.com/docs/eq-001')
    await doc.close()

    // 還沒有文件的那一台：貼上網址，再取名稱。
    const id = (await world.pool.query(`select id from public."範本-設備清單" where "財產編號" = 'EQ-006'`)).rows[0].id
    await page.goto(`${world.origin}/#1/${encodeURIComponent('範本-設備清單')}?row=${id}`); await page.reload()
    const box = page.locator('.record-field[data-field="說明書"]')
    await box.locator('input').first().fill('https://example.com/docs/eq-006')
    await box.getByLabel('顯示的名稱').pressSequentially('保養 步驟')
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-panel.png` })
    await page.getByRole('button', { name: '儲存', exact: true }).click()
    await expect.poll(async () => (await world.pool.query(`select "說明書" v from public."範本-設備清單" where id = $1`, [id])).rows[0].v).toBe('保養 步驟 https://example.com/docs/eq-006')
    await page.locator('.grid').getByRole('link', { name: '保養 步驟' }).waitFor()
    // 再貼上自己帶著名稱的：整個換掉，不接在舊的名稱後面。
    await page.goto('about:blank'); await page.goto(`${world.origin}/#1/${encodeURIComponent('範本-設備清單')}?row=${id}`)
    await box.locator('input').first().fill('保固卡 https://example.com/docs/card')
    expect(await box.getByLabel('顯示的名稱').inputValue()).toBe('保固卡')
    await page.getByRole('button', { name: '儲存', exact: true }).click()
    await expect.poll(async () => (await world.pool.query(`select "說明書" v from public."範本-設備清單" where id = $1`, [id])).rows[0].v).toBe('保固卡 https://example.com/docs/card')
  } finally {
    await page.context().close()
    await world.close()
  }
})

test('手機上每一筆直接看得到文件的名稱，點了就打開', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  await world.pool.query(`update public."客戶" set "聯絡人" = '操作說明書 https://example.com/docs/1' where id = 1`)
  const page = await world.open(browser, { phone: true })
  try {
    page.setDefaultTimeout(8000)
    await page.goto(`${world.origin}/#1/${encodeURIComponent('客戶')}`); await page.reload()
    if (process.env.SHOT) { await page.waitForTimeout(1500); await page.screenshot({ path: `${process.env.SHOT}-phone.png` }) }
    await page.locator('.card').getByRole('link', { name: '操作說明書' }).waitFor()
    expect(await page.locator('.card').first().innerText()).not.toContain('example.com')
  } finally {
    await page.context().close()
    await world.close()
  }
})
