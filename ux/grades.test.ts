import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Browser } from 'playwright-core'
import { launch, newWorld } from './world.ts'

// 變成正式之前，系統覺得敏感的欄位先問負責人；照建議收起來之後，透過群組進來的人看不到。資料都是編造的。
let browser: Browser
beforeAll(async () => { browser = await launch() })
afterAll(() => browser.close())

test.each([['電腦', false], ['手機', true]] as const)('%s：草稿變成正式時先決定敏感的欄位，之後在「誰看得到」還能改', { timeout: 120_000 }, async (_device, phone) => {
  const world = await newWorld()
  try {
    const { pool } = world
    await world.call('POST', '/tables', { name: '客戶名單', draft: true, fields: [{ name: '客戶名稱', kind: 'text' }, { name: '電話', kind: 'text' }, { name: '金額', kind: 'number' }, { name: '身分證字號', kind: 'text' }] })
    for (const [客戶名稱, 電話, 金額, 身分證字號] of [['大山商行', '0912-000-111', '1200', 'A123456789'], ['小河企業', '02-2345-0000', '800', 'B223456789']]) await world.call('POST', '/tables/客戶名單/rows', { values: { 客戶名稱, 電話, 金額, 身分證字號 } })
    const { rows: [g] } = await pool.query<{ id: string }>(`insert into tabloom.groups (name) values ('業務部') returning id::text`)
    await world.call('POST', '/groups', { group: g!.id, access: 'view', hidden: [] })
    /** 群組看這張表時收起來的欄位。 */
    const limit = async () => (await world.call('GET', '/members')).groups.flatMap((x: { limits: { table: string; columns?: object }[] }) => x.limits.filter((l) => l.table === '客戶名單').map((l) => l.columns))

    const page = await world.open(browser, { phone }); page.setDefaultTimeout(6000)
    const shot = async (name: string) => { if (process.env.UX_SHOT) await page.screenshot({ path: `${process.env.UX_SHOT}-${name}${phone ? '-phone' : ''}.png` }) }
    if (phone) await page.getByRole('button', { name: /表格清單|選單/ }).first().click().catch(() => {})
    await page.locator('.side-tables').getByText('客戶名單').click()
    await page.locator('.table-head').getByRole('button', { name: /這張表現在是草稿/ }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText('這 3 欄可能是敏感資料，由你決定').waitFor()
    // 預設照建議；電話這張表不需要收，改成都看得到。
    const ways = (field: string) => dialog.getByRole('group', { name: `別人看不看得到「${field}」` })
    expect(await ways('客戶名稱').getByRole('button', { name: '遮一部分' }).getAttribute('aria-pressed')).toBe('true')
    expect(await ways('身分證字號').getByRole('button', { name: '看不到' }).getAttribute('aria-pressed')).toBe('true')
    await ways('電話').getByRole('button', { name: '都看得到' }).click()
    await shot('stage')
    expect(await limit()).toEqual([])
    await dialog.getByRole('button', { name: '變成正式' }).click()
    await dialog.waitFor({ state: 'detached' })
    expect(await limit()).toEqual([{ 客戶名稱: 'mask', 身分證字號: 'hide' }])

    // 之後在「誰看得到」還看得到當時的決定，也能改。
    await page.getByRole('button', { name: '表格選項' }).click()
    await page.getByText('誰看得到', { exact: true }).click()
    await dialog.getByText('可能是敏感資料的欄位').waitFor()
    expect(await ways('電話').getByRole('button', { name: '都看得到' }).getAttribute('aria-pressed')).toBe('true')
    await ways('電話').getByRole('button', { name: '遮一部分' }).click()
    await dialog.getByRole('button', { name: '儲存' }).click()
    await dialog.getByText('已經生效，1 個群組看到的變了').waitFor()
    await shot('who')
    expect(await limit()).toEqual([{ 客戶名稱: 'mask', 身分證字號: 'hide', 電話: 'mask' }])

    // 有人說看不到：同一個地方打 email 就說出原因和該怎麼做。
    await dialog.getByLabel(/有人說看不到/).fill('nobody@example.com')
    await dialog.getByRole('button', { name: '查原因' }).click()
    await dialog.getByText('nobody@example.com：看不到').waitFor()
    await dialog.getByText(/找不到 nobody@example.com 這個帳號/).waitFor()
    await dialog.getByText(/邀請他，或分享給他在的群組/).waitFor()
    await shot('why')
  } finally { await world.close() }
})

test.each([['電腦', false], ['手機', true]] as const)('%s：系統管理員設定全公司的原則，勾類別、加關鍵字', { timeout: 90_000 }, async (_device, phone) => {
  const world = await newWorld()
  try {
    const page = await world.open(browser, { phone }); page.setDefaultTimeout(6000)
    await page.getByRole('button', { name: /你的帳號與設定/ }).click()
    await page.getByText('敏感資料的原則', { exact: true }).click()
    const dialog = page.getByRole('dialog')
    expect(await dialog.getByRole('checkbox', { name: /客戶是誰/ }).isChecked()).toBe(true)
    expect(await dialog.getByRole('checkbox', { name: /廠商是誰/ }).isChecked()).toBe(false)
    await dialog.getByRole('checkbox', { name: /廠商是誰/ }).check()
    await dialog.getByLabel('關鍵字').fill('專案代號')
    await dialog.getByRole('button', { name: '加入' }).click()
    await dialog.getByText('專案代號').waitFor()
    if (process.env.UX_SHOT) await page.screenshot({ path: `${process.env.UX_SHOT}-policy${phone ? '-phone' : ''}.png` })
    await dialog.getByRole('button', { name: '儲存' }).click()
    await dialog.waitFor({ state: 'detached' })
    const { rows: [saved] } = await world.pool.query('select policy from tabloom.grade_policy')
    expect(saved.policy.topics).toContain('vendor')
    expect(saved.policy.words).toEqual([{ word: '專案代號', level: 'mask' }])
  } finally { await world.close() }
})

test.each([['電腦', false], ['手機', true]] as const)('%s：擋一個群組時，當場說誰還看得到，按一下一起擋住', { timeout: 90_000 }, async (_device, phone) => {
  const world = await newWorld()
  try {
    const { pool } = world
    await world.call('POST', '/tables', { name: '客戶名單', fields: [{ name: '客戶名稱', kind: 'text' }, { name: '電話', kind: 'text' }] })
    // hugo 是個別邀請的，同時也在業務部。
    const hugo = await world.open(browser, { as: 'view', email: 'hugo@example.com' })
    const { rows: [g] } = await pool.query<{ id: string }>(`insert into tabloom.groups (name) values ('業務部') returning id::text`)
    await pool.query(`insert into tabloom.group_members select $1, id from tabloom.users where email = 'hugo@example.com'`, [g!.id])
    await world.call('POST', '/groups', { group: g!.id, access: 'view', hidden: [] })
    const page = await world.open(browser, { phone }); page.setDefaultTimeout(6000)
    if (phone) await page.getByRole('button', { name: /表格清單|選單/ }).first().click().catch(() => {})
    await page.locator('.side-tables').getByText('客戶名單').click()
    await page.getByRole('button', { name: '表格選項' }).click()
    await page.getByText('誰看得到', { exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: '整張表' }).click()
    await dialog.getByRole('group', { name: /群組「業務部」 看不看得到/ }).getByRole('button', { name: '看不到' }).click()
    await dialog.getByRole('button', { name: '儲存' }).click()
    await dialog.getByText('1 位還看得到').waitFor()
    await dialog.getByText(/hugo@example.com。他們照個別邀請，不照這一組/).waitFor()
    if (process.env.UX_SHOT) await page.screenshot({ path: `${process.env.UX_SHOT}-leak${phone ? '-phone' : ''}.png` })
    await dialog.getByRole('button', { name: '把那邊也選成看不到' }).click()
    await dialog.getByRole('button', { name: '儲存' }).click()
    await dialog.getByText('已經生效').waitFor()
    expect(await dialog.getByText('還看得到').count()).toBe(0)
    await hugo.reload()
    await hugo.locator('.home, .grid, .roster, .cards, .welcome, .empty').first().waitFor()
    expect(await hugo.locator('.side-tables').getByText('客戶名單').count()).toBe(0)
  } finally { await world.close() }
})

test.each([['電腦', false], ['手機', true]] as const)('%s：正式的表後來加「手機」欄位，當場說先收起來了，一般的欄位不會說', { timeout: 90_000 }, async (_device, phone) => {
  const world = await newWorld()
  try {
    const { pool } = world
    await world.call('POST', '/tables', { name: '客戶名單', fields: [{ name: '客戶名稱', kind: 'text' }] })
    await world.call('POST', '/tables/客戶名單/rows', { values: { 客戶名稱: '大山商行' } })
    const { rows: [g] } = await pool.query<{ id: string }>(`insert into tabloom.groups (name) values ('業務部') returning id::text`)
    await world.call('POST', '/groups', { group: g!.id, access: 'view', hidden: [] })
    const limit = async () => (await world.call('GET', '/members')).groups.flatMap((x: { limits: { table: string; columns?: object }[] }) => x.limits.filter((l) => l.table === '客戶名單').map((l) => l.columns))
    const page = await world.open(browser, { phone }); page.setDefaultTimeout(6000)
    const shot = async (name: string) => { if (process.env.UX_SHOT) await page.screenshot({ path: `${process.env.UX_SHOT}-${name}${phone ? '-phone' : ''}.png` }) }
    if (phone) await page.getByRole('button', { name: /表格清單|選單/ }).first().click().catch(() => {})
    await page.locator('.side-tables').getByText('客戶名單').click()
    const add = async (name: string) => {
      // 手機上「＋ 新增欄位」在一筆資料的最下面。
      const button = phone ? page.locator('.panel .add-field') : page.getByText('＋ 新增欄位').first()
      if (phone && !await button.isVisible()) await page.getByText('大山商行').first().click()
      await button.click()
      const dialog = page.locator('dialog[open]').filter({ has: page.getByLabel('名稱') }).last()
      await dialog.getByLabel('名稱').fill(name)
      await dialog.locator('.actions .primary').click()
      await dialog.waitFor({ state: 'detached' })
    }
    await add('備註')
    await page.waitForTimeout(1200)
    expect(await page.getByText(/看起來是敏感資料/).count()).toBe(0)
    await add('聯絡手機')
    await page.getByText('「聯絡手機」看起來是敏感資料，部門與全公司先只看得到一部分。').waitFor()
    await shot('later')
    // 客戶名稱是分享的那一下就先收起來的。
    expect(await limit()).toEqual([{ 客戶名稱: 'mask', 聯絡手機: 'mask' }])
  } finally { await world.close() }
})
