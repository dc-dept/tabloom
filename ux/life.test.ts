import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { LIFE } from './life.ts'
import { Person } from './person.ts'
import { launch, newWorld } from './world.ts'

let browser: Browser
beforeAll(async () => { browser = await launch() })
afterAll(() => browser.close())

const PATHS: Record<string, (p: Person) => Promise<string>> = {
  async 不再用的資料庫(p) {
    await p.click(p.page.getByLabel('資料庫選項')); await p.click('關於這個資料庫'); await p.click('停用…')
    await p.fill('原因', '搬到新的專案系統'); await p.click(p.page.locator('dialog').getByRole('button', { name: '停用', exact: true }))
    await p.page.getByText('現在大家只能看').waitFor()
    return '30 天以後，資料還在'
  },
  async 說我還要用(p) {
    await p.click('我還要用')
    await p.fill('你還要用嗎', '每個月報告要查'); await p.page.locator('dialog').getByRole('button', { name: '我還要用' }).click()
    await p.page.getByText('封存之前也一定會先看到').waitFor()
    return '被停用了，由負責人決定'
  },
  async 看整個平台(p) {
    await p.click(p.page.getByRole('button', { name: /你的帳號與設定/ })); await p.click('平台總覽')
    await p.page.getByText('負責人 chen@example.com 的帳號已經停用').waitFor()
    await p.page.getByText('這裡沒有實際還原過備份的紀錄。').waitFor()
    const row = p.page.locator('.registry > li').filter({ hasText: '教育訓練報名' }).first()
    await p.click(row.locator('li').filter({ hasText: '沒有人用了' }).getByRole('button'))
    await p.page.getByText('已經複製，直接貼給 lin@example.com：').waitFor()
    return '設備借用的 chen；教育訓練報名是 lin；沒有還原過'
  },
  async 有人還要用(p) {
    await p.click('恢復使用或封存')
    await p.page.locator('dialog').getByText('我每個月要用').waitFor()
    await p.click('恢復使用'); await p.click(p.page.locator('dialog').getByRole('button', { name: '恢復使用' }))
    await p.page.getByText('已經恢復使用').waitFor()
    return 'wu 還要用'
  },
}

test.each(LIFE)('$id', { timeout: 60_000 }, async (task) => {
  const world = await newWorld()
  try {
    await task.before?.(world.call, world.pool)
    const page = await world.open(browser, task)
    page.setDefaultTimeout(5000)
    const person = new Person(page)
    person.answer = await PATHS[task.id]!(person)
    expect(await task.check(world.pool, person)).toBeNull()
    expect(person.steps).toBeLessThanOrEqual(task.limit)
  } finally { await world.close() }
})

test('封存之後打不開；過了期限、打對名稱才刪除，手機上也做得完', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await world.call('PUT', '/state', { state: 'readonly', note: '' })
    await world.pool.query(`update tabloom.databases set state_at = now() - interval '40 days', keep = 'none'`)
    const page = await world.open(browser, { phone: true })
    page.setDefaultTimeout(5000)
    const dialog = page.locator('dialog')
    await page.locator('.sidebar li').first().getByRole('button').tap()
    await page.getByRole('button', { name: '恢復使用或封存' }).tap()
    await dialog.getByRole('button', { name: '封存…' }).tap()
    await dialog.getByRole('button', { name: '封存', exact: true }).tap()
    await dialog.getByText('已經封存。').waitFor()
    // 還沒滿期限時不能刪除，也說得出什麼時候可以。
    expect(await dialog.getByRole('button', { name: '刪除全部資料…' }).isDisabled()).toBe(true)
    await dialog.getByText('封存滿 90 天才能刪除').waitFor()
    await world.pool.query(`update tabloom.databases set state_at = now() - interval '100 days', kept_at = now() - interval '100 days'`)
    await page.reload()
    await page.getByRole('heading', { name: '「示範資料庫」已經封存' }).waitFor()
    await page.getByRole('button', { name: '取回，或決定要不要刪除' }).tap()
    await dialog.getByRole('button', { name: '刪除全部資料…' }).tap()
    await dialog.getByText('會刪掉這 3 張表').waitFor()
    const go = dialog.getByRole('button', { name: '刪除全部資料' })
    await dialog.getByLabel('確定要刪除的話').fill('示範')
    expect(await go.isDisabled()).toBe(true)
    await dialog.getByLabel('確定要刪除的話').fill('示範資料庫')
    await go.tap()
    await dialog.getByText('已經從資料庫刪除').waitFor()
    expect((await world.pool.query(`select from pg_tables where schemaname = 'public'`)).rowCount).toBe(0)
    await dialog.getByRole('button', { name: '關閉' }).tap()
    await page.getByRole('heading', { name: '加入第一個資料庫' }).waitFor()
  } finally { await world.close() }
})

test('平台總覽在電腦與手機上都不會超出畫面', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await LIFE.find((t) => t.id === '看整個平台')!.before!(world.call, world.pool)
    for (const phone of [false, true]) {
      const page = await world.open(browser, { phone })
      page.setDefaultTimeout(5000)
      await page.goto(`${world.origin}/#platform`); await page.reload()
      await page.locator('.registry > li').nth(3).waitFor()
      const over = await page.locator('.platform').evaluate((el) => { const right = el.getBoundingClientRect().right; return [...el.querySelectorAll('*')].filter((x) => !x.closest('.scroll') && x.getBoundingClientRect().right > right + 1).map((x) => x.className || x.tagName) })
      expect(over).toEqual([])
      // 看總覽不算有人打開過資料庫。
      if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-platform-${phone}.png`, fullPage: true })
    }
  } finally { await world.close() }
})
