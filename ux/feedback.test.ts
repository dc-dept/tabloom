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
