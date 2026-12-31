import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { ToFill } from '../shared/table/project.ts'
import { launch, newWorld } from './world.ts'

let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(async () => { await browser?.close() })

const SAID = ['印表機卡紙，今天要用', '網路斷線很急', '投影機有異音', '門禁卡刷不過', '電話沒有聲音', '椅子壞了，不急', '冷氣不冷，會議室很熱很急']

test.each([['電腦', false], ['手機', true]] as const)('%s：AI 還看不到這張表時先說要開放；送回來的每一筆都看得到結果，填得上', { timeout: 60_000 }, async (device, phone) => {
  const world = await newWorld()
  await world.call('POST', '/tables', { name: '報修', fields: [{ name: '單號', kind: 'text' }, { name: '狀況', kind: 'longtext' }] })
  for (const [i, 狀況] of SAID.entries()) await world.call('POST', '/tables/報修/rows', { values: { 單號: `R-${i + 1}`, 狀況 } })
  const { id } = await world.call('POST', '/tables/報修/projections', { field: '狀況', instruction: '', fields: [{ name: '急迫程度', options: ['高', '中', '低'] }] })

  const page = await world.open(browser, { phone })
  page.setDefaultTimeout(5000)
  const shot = async (n: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${device}-${n}.png` }) }
  try {
    if (phone && !await page.locator('.sidebar').isVisible()) await page.getByRole('button', { name: '所有表格', exact: true }).click()
    await page.locator('.sidebar').getByText('報修', { exact: true }).click()
    const copy = page.getByRole('button', { name: '複製給 AI 的話' })
    await copy.click()
    await page.getByText('你的 AI 還看不到這張表').waitFor()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('填「報修」的「急迫程度」')
    await shot('1-還沒開放')
    await page.getByRole('button', { name: '先開放給我的 AI' }).click()
    await page.getByRole('heading', { name: '讓我的 AI 幫忙' }).waitFor()
    await page.keyboard.press('Escape')

    // 開放別張表不算。
    await world.call('POST', '/my-keys', { name: '別的', tables: ['客戶'], write: false, create: false, days: 30 })
    await copy.click()
    await page.getByText('你的 AI 還看不到這張表').waitFor()
    const { token } = await world.call('POST', '/my-keys', { name: '我的助理', tables: ['報修'], write: false, create: false, days: 30 })
    await copy.click()
    await page.getByText('已複製。貼到你平常用的 AI').waitFor()

    const { rows } = await world.call('POST', '/tables/報修/query', { toFill: id }, token) as ToFill & { rows: { id: string; text: string }[] }
    await world.call('POST', '/tell', { about: 'filled', table: '報修', set: id, filled: rows.map((r) => ({ id: r.id, values: [r.text.includes('很急') ? { field: '急迫程度', value: '高', quote: '很急' } : { field: '急迫程度', value: '' }] })) }, token)
    await page.evaluate(() => { dispatchEvent(new Event('focus')) })
    await page.getByRole('button', { name: '看結果' }).click()
    const dialog = page.getByRole('dialog'), all = dialog.getByRole('list', { name: '送回來的內容' }).getByRole('listitem')
    await expect.poll(() => all.count()).toBe(SAID.length)
    await shot('2-剛打開')
    // 清單不能自己再捲一層，不然最後一筆會停在一半。
    expect(await dialog.getByRole('list', { name: '送回來的內容' }).evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(1)
    // 用手指或滾輪捲到底，最後一筆的結果要整個看得到，沒有被按鈕蓋住。
    const box = (await dialog.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    if (phone) await dialog.evaluate((e) => { e.scrollTop = e.scrollHeight }); else await page.mouse.wheel(0, 5000)
    await expect.poll(() => all.last().locator('dd').evaluate((dd) => {
      const r = dd.getBoundingClientRect()
      return [[r.left + 1, r.top + 1], [r.right - 1, r.bottom - 1]].every(([x, y]) => { const hit = document.elementFromPoint(x!, y!); return !!hit && dd.contains(hit) })
    })).toBe(true)
    expect(await all.last().locator('dd').textContent()).toBe('高')
    await shot('3-捲到最後')
    await dialog.getByRole('button', { name: `填上這 ${SAID.length} 筆` }).click()
    await page.getByText(`填好 ${SAID.length} 筆`).waitFor()
    const { rows: now } = await world.pool.query<{ v: string | null }>('select "急迫程度" as v from public."報修" order by id')
    expect(now.map((r) => r.v)).toEqual([null, '高', null, null, null, null, '高'])
  } catch (e) { await shot('沒過'); throw e } finally { await page.context().close(); await world.close() }
})
