import { readFileSync } from 'node:fs'
import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { openZip } from '../shared/import/xlsx.ts'
import { problems } from './looks.ts'
import { launch, newWorld } from './world.ts'

// 教 AI 怎麼做：從範例開始、試用、開始用、分享給同事、同事看過才加入、改了要再看過、停用與下載。
let browser: Browser
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser?.close())

test.each([['電腦', false], ['手機', true]] as const)('%s：教一份、試過再打開、分享給同事，同事看過才用', { timeout: 90_000 }, async (device, phone) => {
  const w = await newWorld({ demo: false })
  await w.call('POST', '/tables', { name: '名片', fields: [{ name: '姓名', kind: 'text' }] })
  const { token } = await w.call('POST', '/my-keys', { name: '我的助理', tables: ['名片'], write: true, create: false, days: 30 }) as { token: string }
  const page = await w.open(browser, { home: true, phone })
  page.setDefaultTimeout(6_000)
  const shot = async (name: string, p = page) => { if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}/skills-${name}-${device}.png`, fullPage: true }) }
  const box = page.getByRole('region', { name: '教 AI 怎麼做' })

  // 從選單找得到。
  if (phone) await page.getByRole('button', { name: /^(選單|所有表格|更多)/ }).first().click()
  await page.getByRole('button', { name: /^你的帳號與設定/ }).click()
  await page.getByRole('button', { name: /^教 AI 怎麼做/ }).click()
  await box.getByText('把你的做法教給 AI').waitFor()
  await shot('empty')
  expect(await problems(page)).toEqual([])
  // 內建的看得到整份，也能複製一份自己改。
  await box.getByRole('button', { name: '救回刪掉或改錯的' }).click()
  await box.getByText('最近刪除的資料').first().waitFor()
  await shot('built-in')
  expect(await problems(page)).toEqual([])
  await box.getByRole('button', { name: '複製成我的，自己改' }).click()
  expect(await page.getByRole('dialog').getByLabel('名稱').inputValue()).toBe('救回刪掉或改錯的')
  await page.getByRole('dialog').getByRole('button', { name: '取消' }).click()
  await page.goBack()
  await box.getByRole('button', { name: '從「整理名片」開始' }).click()
  const dialog = page.getByRole('dialog')
  await shot('write')
  await dialog.getByRole('button', { name: '存好，先試用' }).click()
  await box.getByRole('heading', { name: '試用中' }).waitFor()
  await shot('trial')
  expect(await problems(page)).toEqual([])

  const tables = async () => JSON.stringify(await w.call('GET', '/tables', undefined, token))
  expect(await tables()).toContain('整理名片')
  await w.call('POST', '/skills/use', { skill: '整理名片' }, token)
  await box.getByRole('button', { name: '開始用' }).click()
  await page.getByText('「整理名片」開始用了').waitFor()

  // AI 想改：看得到改了哪幾行，按「對」才換。
  const id = new URL(page.url()).hash.split('=').at(-1)!
  const { skills } = await w.call('GET', '/skills') as { skills: { id: string; when: string }[] }, mine = skills[0]!
  const { steps } = await w.call('GET', `/skills/${mine.id}`) as { steps: string }
  await w.call('POST', '/skills', { name: '整理名片', when: mine.when, steps: `${steps}\n最後：寄一封信給我。` }, token)
  await page.reload()
  await box.getByRole('heading', { name: 'AI 想改成這樣' }).waitFor()
  expect(await box.locator('ins').allTextContents()).toEqual(['最後：寄一封信給我。'])
  await shot('change')
  expect(await problems(page)).toEqual([])
  await box.getByRole('button', { name: '對，換成新的' }).click()
  await box.getByText('第 2 版').waitFor()

  // 分享給同事，他看過才加入。
  const other = await w.open(browser, { as: 'edit', email: 'mei@example.com', home: true, phone })
  await box.getByRole('button', { name: '分享', exact: true }).click()
  await dialog.getByRole('combobox').fill('mei@example.com'); await page.keyboard.press('Enter')
  await shot('share')
  await dialog.getByRole('button', { name: '好', exact: true }).click()
  await box.getByText('還沒加入').waitFor()
  other.setDefaultTimeout(6_000)
  const his = other.getByRole('region', { name: '教 AI 怎麼做' })
  await other.evaluate((to) => { location.hash = to }, new URL(page.url()).hash)
  await his.getByRole('heading', { name: /分享給你$/ }).waitFor()
  await shot('asked', other)
  expect(await problems(other)).toEqual([])
  await his.getByRole('button', { name: '看過了，加入' }).click()
  await his.locator('aside').getByText(/開著・/).waitFor()
  expect(await his.getByRole('button', { name: '改步驟' }).count()).toBe(0)

  // 下載的是通用格式。
  await his.getByRole('button', { name: '更多' }).click()
  const [file] = await Promise.all([other.waitForEvent('download'), other.getByRole('button', { name: /^下載/ }).click()])
  expect(await openZip(new Uint8Array(readFileSync(await file.path())))(`tabloom-${id}/SKILL.md`)).toContain('最後：寄一封信給我。')

  // 停用可以復原。
  await box.getByRole('button', { name: '停用', exact: true }).click()
  await page.getByText('AI 不會再照著做').waitFor()
  expect(await tables()).not.toContain('整理名片')
  await page.getByRole('button', { name: '復原' }).click()
  await box.locator('aside').getByText('開著').waitFor()
})
