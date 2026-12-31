import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { launch, newWorld } from './world.ts'

// 寫程式的人自己開金鑰，複製下來的就能寫；表是誰的程式建的看得到，少了什麼在「要處理的」提醒。

let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(async () => { await browser?.close() })

test.each([['電腦', false], ['手機', true]] as const)('%s：開一把金鑰、程式建表寫入、補上說明，都不必找人', { timeout: 90_000 }, async (device, phone) => {
  const world = await newWorld()
  await world.call('POST', '/tables', { name: '測試計畫', fields: [{ name: '計畫編號', kind: 'text' }, { name: '負責', kind: 'text' }, { name: '進度', kind: 'number' }] })
  const page = await world.open(browser, { phone })
  page.setDefaultTimeout(8000)
  const shot = async (n: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${device}-${n}.png` }) }
  try {
    if (phone && !await page.locator('.sidebar').isVisible()) await page.getByRole('button', { name: '所有表格', exact: true }).click()
    await page.getByRole('button', { name: '資料庫選項' }).click()
    await page.locator('.menu').getByText('讓程式寫入').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('給哪支程式').fill('每晚速度測試')
    await dialog.getByLabel('測試計畫', { exact: true }).check()
    expect(await dialog.getByLabel('靠哪一欄認出同一筆').inputValue()).toBe('["計畫編號"]')
    await dialog.getByRole('group', { name: '「測試計畫」能寫的欄位' }).getByLabel('負責').uncheck()
    await shot('1-開金鑰')
    await dialog.getByRole('button', { name: '建立金鑰' }).click()
    const text = await dialog.getByRole('textbox', { name: '金鑰' }).inputValue(), token = /Bearer (\S+?)"/.exec(text)![1]!
    expect(text).toContain('/測試計畫/rows')
    expect(text).not.toContain('負責')
    await shot('2-複製')
    // 主機名稱只有瀏覽器認得，所以從頁面裡送；不帶登入，和真的程式一樣只有金鑰。
    const call = (method: string, path: string, body: object) => page.evaluate(async ([method, path, body, token]) => {
      const r = await fetch(`/api/v1/tables${path}`, { method, credentials: 'omit', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body })
      return { status: r.status, ...await r.json() as object }
    }, [method, path, JSON.stringify(body), token] as const)
    expect(await call('PUT', '/測試計畫/rows', { rows: [{ 計畫編號: 'P-1', 進度: 10 }] })).toMatchObject({ status: 200, added: 1 })
    expect(await call('PUT', '/測試計畫/rows', { rows: [{ 計畫編號: 'P-1', 負責: '阿哲' }] })).toMatchObject({ status: 400 })
    expect(await call('POST', '', { name: '速度測試結果', key: ['結果編號'], fields: [{ name: '結果編號', kind: 'text' }, { name: '實測值', kind: 'number' }] })).toMatchObject({ created: true })
    expect(await call('PUT', '/速度測試結果/stage', { draft: false })).toMatchObject({ status: 200 })
    await dialog.getByRole('button', { name: '關閉' }).last().click()
    // 少了說明，在「要處理的」看得到，當場補好就不見。
    await page.reload()
    if (phone && !await page.locator('.sidebar').isVisible()) await page.getByRole('button', { name: '所有表格', exact: true }).click()
    await page.locator('.sidebar').getByText('要處理的').click()
    await page.getByText('「速度測試結果」還沒有寫說明').first().waitFor()
    await shot('3-要處理的')
    await page.locator('.todo-line', { hasText: '還沒有寫說明' }).getByRole('button', { name: '去看看' }).click()
    await dialog.getByText('用「每晚速度測試」建的').waitFor()
    await shot('4-建了哪些表')
    await dialog.getByLabel('「速度測試結果」的說明').fill('每晚速度測試的結果')
    await dialog.getByRole('button', { name: '存說明' }).click()
    await dialog.getByLabel('「速度測試結果」的說明').waitFor({ state: 'detached' })
    await dialog.getByRole('button', { name: '停用「每晚速度測試」' }).click()
    await dialog.getByRole('button', { name: /停用「每晚速度測試」：/ }).click()
    await dialog.getByText('停用中').waitFor()
    expect(await call('PUT', '/測試計畫/rows', { rows: [{ 計畫編號: 'P-1', 進度: 20 }] })).toMatchObject({ status: 401 })
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    expect(wide).toBeLessThanOrEqual(0)
  } catch (e) { await shot('失敗'); throw e } finally { await page.context().close(); await world.close() }
})
