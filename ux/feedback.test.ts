import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

let browser: Browser, world: Awaited<ReturnType<typeof newWorld>>
beforeAll(async () => { browser = await launch(); world = await newWorld() }, 60_000)
afterAll(async () => { await browser?.close(); await world?.close() }, 60_000)

test('從連結打開、放截圖、圈出問題、塗掉資料；管理員貼上回覆，提的人看得到', { timeout: 60_000 }, async () => {
  const amy = await world.open(browser, { as: 'view' }); amy.setDefaultTimeout(6000)
  const picture = await amy.screenshot()
  await amy.goto('about:blank'); await amy.goto(`${world.origin}/#feedback`)
  // 打開就截好了；換成自己的圖。
  await amy.getByRole('button', { name: '不附這張圖' }).click()
  await amy.getByRole('textbox', { name: /哪裡不好用/ }).fill('標題看不到後面')
  await amy.getByLabel('截圖', { exact: true }).setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: picture })
  const shot = amy.locator('.shot'); await shot.locator('img').waitFor(); await shot.scrollIntoViewIfNeeded()
  const box = (await shot.boundingBox())!, drag = async (x: number, y: number, x2: number, y2: number) => {
    await amy.mouse.move(box.x + box.width * x, box.y + box.height * y); await amy.mouse.down()
    await amy.mouse.move(box.x + box.width * x2, box.y + box.height * y2, { steps: 3 }); await amy.mouse.up()
  }
  await drag(.1, .1, .4, .3)
  await amy.getByRole('button', { name: '塗掉資料' }).click()
  await drag(.5, .1, .9, .4)
  await amy.getByRole('button', { name: '送出', exact: true }).click(); await amy.getByText('收到了，謝謝').waitFor()
  await amy.getByRole('button', { name: '關閉', exact: true }).click()

  // 送到伺服器的圖，塗掉的地方已經是黑的。
  const { rows: [saved] } = await world.pool.query<{ id: string; data: Buffer }>('select feedback_id::text as id, data from tabloom.feedback_shots')
  const dark = await amy.evaluate(async (data) => {
    const image = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${data}`)).blob()), canvas = document.createElement('canvas')
    canvas.width = image.width; canvas.height = image.height
    const pen = canvas.getContext('2d')!; pen.drawImage(image, 0, 0)
    return [.55, .7, .85].every((x) => pen.getImageData(image.width * x, image.height * .25, 1, 1).data.slice(0, 3).every((c) => c < 40))
  }, saved!.data.toString('base64'))
  expect(dark).toBe(true)

  const me = await world.open(browser, { home: true }); me.setDefaultTimeout(6000)
  await me.getByText('有 1 則意見還沒回覆').click(); await me.locator('.sent-shots img').waitFor()
  await me.getByRole('button', { name: '貼上開發的回覆' }).click()
  await me.getByLabel('開發的回覆').fill(`#${saved!.id} 會改：標題會自動換行`)
  await me.getByRole('button', { name: '回覆這 1 則' }).click(); await me.getByText('已回覆 1 則').waitFor()

  await amy.reload(); await amy.getByText('你的意見有回覆了').click(); await amy.getByText('標題會自動換行').waitFor()
})

for (const phone of [false, true]) {
  test(`${phone ? '手機' : '電腦'}：打開就截好、內容蓋住、圈出按鈕、去別頁再加一個一起送；改好後前後對照並確認`, { timeout: 90_000 }, async () => {
    const size = phone ? '手機' : '電腦', page = await world.open(browser, { phone }); page.setDefaultTimeout(8000)
    const look = (name: string) => process.env.SHOT && page.screenshot({ path: `${process.env.SHOT}/${size}-${name}.png` })
    const newest = async () => (await world.pool.query<{ id: string; text: string; shots: number }>('select f.id::text, f.text, (select count(*)::int from tabloom.feedback_shots s where s.feedback_id = f.id) as shots from tabloom.feedback f order by f.id desc limit 2')).rows
    const start = async () => { await page.evaluate(() => { location.hash = '#feedback' }); await page.locator('.shot img').waitFor() }
    await start(); await look('1-截好')
    // 許願的是還沒有的東西：不附圖，寫的也不會因為換到另一頁就不見。
    await page.getByRole('button', { name: '許願新功能' }).click()
    await page.getByLabel('想完成什麼事？').fill('自動寄清單')
    await page.getByRole('button', { name: '畫面有問題' }).click(); await page.getByRole('button', { name: '許願新功能' }).click()
    await page.getByLabel(/現在怎麼做/).fill('用 Excel 篩'); await look('0-許願')
    await page.getByRole('button', { name: '送出願望' }).click(); await page.getByText('收到了，謝謝').waitFor()
    expect((await newest())[0]).toMatchObject({ shots: 0, text: expect.stringMatching(/^許願新功能：自動寄清單\n現在怎麼做：用 Excel 篩\n\n（/) })
    await page.getByRole('button', { name: '關閉', exact: true }).click(); await start()
    const shot = page.locator('.shot'); await shot.scrollIntoViewIfNeeded()
    const box = (await shot.boundingBox())!
    await page.mouse.move(box.x + box.width * .3, box.y + box.height * .05); await page.mouse.down()
    await page.mouse.move(box.x + box.width * .7, box.y + box.height * .16, { steps: 3 }); await page.mouse.up()
    await page.getByPlaceholder('這裡怎麼了？').fill('找不到這個'); await look('2-圈好')
    await page.getByRole('button', { name: '去別頁再加一個畫面' }).click()
    await page.getByText('已加 1 個畫面').waitFor(); await look('3-去別頁')
    if (!phone) { await page.locator('.sidebar').getByText('專案', { exact: true }).click(); await page.locator('.grid').waitFor() }
    await page.getByRole('button', { name: '截這個畫面' }).click(); await page.getByText('已加 2 個畫面').waitFor()
    await page.getByRole('button', { name: '看過再送出' }).click()
    // 第二個還沒寫，送不出去，會說是哪一個。
    await page.getByRole('button', { name: '畫面 1', exact: true }).click()
    await page.getByRole('button', { name: '送出 2 個畫面' }).click(); await page.getByText('畫面 2 還沒寫哪裡有問題').waitFor()
    await page.getByRole('textbox', { name: /哪裡不好用/ }).fill('字太小'); await look('4-兩個')
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false)
    await page.getByRole('button', { name: '送出 2 個畫面' }).click(); await page.getByText('2 個畫面各算一則').waitFor()
    const [second, first] = await newest()
    expect(first).toMatchObject({ shots: 1, text: expect.stringMatching(/^① .*找不到這個\n\n（在「/) })
    expect(second).toMatchObject({ shots: 1, text: expect.stringMatching(/^字太小\n\n（在「.*tabloom \d{4}-/) })
    await page.getByRole('button', { name: '關閉', exact: true }).click()

    const me = await world.open(browser, { home: true }); me.setDefaultTimeout(8000)
    await me.getByText(/則意見還沒回覆/).click(); await me.getByLabel(/選這一則：字太小/).first().check()
    await me.getByRole('button', { name: '細節打磨' }).click(); await me.locator('.feedback-list .feedback-state', { hasText: '細節打磨' }).waitFor()
    await me.getByLabel('改好的畫面').setInputFiles({ name: 'b.png', mimeType: 'image/png', buffer: await page.screenshot() })
    await me.getByText('會一起給他看').waitFor(); if (process.env.SHOT && !phone) await me.screenshot({ path: `${process.env.SHOT}/5-管理員.png` })
    await me.getByRole('button', { name: '回覆「改好了」' }).click(); await me.getByText('已回覆 1 則').waitFor()
    await me.context().close()

    await page.reload(); await page.evaluate(() => { location.hash = '#feedback' })
    await page.getByText('改後').first().waitFor(); await page.locator('.sent-shots img').nth(1).waitFor(); await look('6-對照')
    await page.getByRole('button', { name: '還沒解決' }).first().click(); await page.getByLabel('還差什麼？').fill('還是小')
    await page.getByRole('button', { name: '送回去再看' }).click(); await page.getByLabel('還差什麼？').waitFor({ state: 'detached' })
    expect((await world.pool.query('select state, solved from tabloom.feedback where id = $1', [second!.id])).rows).toEqual([{ state: 'new', solved: false }])
    await page.context().close()
  })
}
