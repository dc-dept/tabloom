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
    await p.click(p.page.getByLabel('資料庫選項')); await p.click('關於、停用這個資料庫'); await p.click('停用…')
    await p.fill('原因', '搬到新的專案系統'); await p.click(p.page.locator('dialog').getByRole('button', { name: '停用', exact: true }))
    await p.page.getByText('現在大家只能看').waitFor()
    return '30 天以後，資料還在'
  },
  async 說我還要用(p) {
    await p.click('我還要用')
    await p.fill('你還要用嗎', '每個月報告要查'); await p.page.locator('dialog').getByRole('button', { name: '我還要用' }).click()
    await p.page.getByText('由他決定要不要恢復').waitFor()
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
    await page.locator('.sidebar li').first().getByRole('button').first().tap()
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

test('負責人的帳號停用後，代理人一打開就被問，也在手機上接得了手', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    const page = await world.open(browser, { as: 'edit', phone: true })
    page.setDefaultTimeout(5000)
    const { rows: [me] } = await world.pool.query<{ id: string }>(`select id::text from tabloom.users where email = 'me@example.com'`)
    await world.pool.query(`update tabloom.databases set deputy_id = (select id from tabloom.users where email = 'reader@example.com')`)
    // 負責人還在時不會問。
    await Promise.all([page.waitForResponse('**/api/questions'), page.reload()])
    expect(await page.getByText('你是代理人，可以接手').count()).toBe(0)
    await world.pool.query('update tabloom.users set active = false where id = $1', [me!.id])
    await page.reload()
    await page.getByText('（me@example.com）帳號已經停用。你是代理人，可以接手。').waitFor()
    const dialog = page.locator('dialog')
    await page.getByRole('button', { name: '看要怎麼接手' }).tap()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-take.png` })
    await dialog.getByRole('button', { name: '由我接手' }).tap()
    await dialog.getByText('現在由你負責了').waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-taken.png` })
    expect(await dialog.getByRole('button', { name: '由我接手' }).count()).toBe(0)
    await dialog.getByLabel('代理人').waitFor()
    await dialog.getByRole('button', { name: '關閉' }).tap()
    expect(await page.getByText('你是代理人，可以接手').count()).toBe(0)
    expect((await world.pool.query(`select u.email from tabloom.databases d join tabloom.users u on u.id = d.owner_id`)).rows).toEqual([{ email: 'reader@example.com' }])
  } finally { await world.close() }
})

test('負責人的帳號停用後，系統管理員能複製訊息給代理人', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await LIFE.find((t) => t.id === '看整個平台')!.before!(world.call, world.pool)
    // 設備借用的負責人 chen 已經停用，指定 lin 當代理人。
    await world.pool.query(`with d as (update tabloom.databases set deputy_id = (select id from tabloom.users where email = 'lin@example.com') where name = '設備借用' returning id, deputy_id) insert into tabloom.members (database_id, user_id) select id, deputy_id from d`)
    const page = await world.open(browser)
    page.setDefaultTimeout(5000)
    await page.goto(`${world.origin}/#platform`); await page.reload()
    const row = page.locator('.registry > li').filter({ hasText: '設備借用' }).first()
    await row.getByText('代理人 lin@example.com 可以接手').waitFor()
    await row.getByRole('button', { name: '複製訊息：請代理人接手' }).click()
    await row.getByText('已經複製，直接貼給 lin@example.com').waitFor()
    if (process.env.SHOT) await row.screenshot({ path: `${process.env.SHOT}-gone.png` })
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('負責人（chen@example.com）帳號已經停用')
  } finally { await world.close() }
})

test('平台總覽的三張圖：有人管、有人用、問題有解決', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    await LIFE.find((t) => t.id === '看整個平台')!.before!(world.call, world.pool)
    const open = async (phone: boolean) => {
      const page = await world.open(browser, { phone })
      page.setDefaultTimeout(5000)
      await page.goto(`${world.origin}/#platform`); await page.reload()
      await page.getByRole('heading', { name: '有沒有發揮作用' }).waitFor()
      return page
    }
    // 剛開始什麼都還沒有時，說清楚還沒有，不畫空的圖。
    await world.pool.query('delete from tabloom.weekly')
    const empty = await open(false), says = empty.locator('.success')
    await says.getByText('最近 30 天沒有改好的「這筆有錯」。').waitFor()
    if (process.env.SHOT) await says.screenshot({ path: `${process.env.SHOT}-success-empty.png` })

    await world.pool.query(`update tabloom.sizes set facts = facts || '{"care": {"all": 12, "sure": 7, "alone": 1}}'`)
    await world.pool.query(`insert into tabloom.weekly select date_trunc('week', current_date)::date - 7 * i, n from unnest(array[21, 34, 31, 26, 18, 3, 9]) with ordinality x(n, o), lateral (select o::int - 1 as i) y on conflict (week) do update set people = excluded.people`)
    await world.pool.query(`insert into tabloom.reports (database_id, table_name, row_id, user_id, note, at, done_at, how)
      select d.id, 'x', '1', d.owner_id, '', now() - a * interval '1 day', now() - b * interval '1 day', case when b is not null then 'done' end from (select * from tabloom.databases order by id limit 1) d, (values (3, 2.8), (4, 3.5), (6, 4), (9, 7), (12, 9.5), (15, 10), (28, 14), (5, null), (2, null)) x(a, b)`)
    for (const phone of [false, true]) {
      const page = await open(phone), box = page.locator('.success')
      if (process.env.SHOT) { await box.screenshot({ path: `${process.env.SHOT}-success-${phone}.png` }); await page.emulateMedia({ colorScheme: 'dark' }); await box.screenshot({ path: `${process.env.SHOT}-success-${phone}-dark.png` }) }
      const said = (name: string) => page.getByRole('article', { name }).innerText()
      expect(await said('有人管')).toMatch(/58%[\s\S]*最近確認過\s*21 張[\s\S]*沒有負責人\s*3 張/)
      expect(await said('有人用')).toMatch(/34\s*人上週回來用[\s\S]*<5/)
      expect(await said('問題有解決')).toMatch(/2 天內\s*改好一半以上[\s\S]*還有 2 件沒處理，最久的等了 5 天/)
      expect(await box.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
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

test('很久沒人用的表先問負責的人；收進封存區後只能看，隨時拿得回來；手機也做得到', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  const quiet = (names: string[]) => world.pool.query(`insert into tabloom.table_use (database_id, table_name, table_oid, used_at, asked_at, due_at)
    select d.id, n, to_regclass(quote_ident(n))::oid::bigint, now() - interval '200 days', now(), now() + interval '30 days' from tabloom.databases d, unnest($1::text[]) n
    on conflict (database_id, table_name) do update set used_at = excluded.used_at, asked_at = now(), due_at = excluded.due_at`, [names])
  try {
    await quiet(['客戶', '工作'])
    const page = await world.open(browser), side = page.locator('.sidebar')
    page.setDefaultTimeout(5000)
    const banner = page.locator('.banner').filter({ hasText: '沒有人用了' })
    await banner.getByText('還有 1 張也要你決定').waitFor()
    if (process.env.UX_SHOT) await page.screenshot({ path: `${process.env.UX_SHOT}/idle-ask.png` })
    const first = (await banner.textContent())!.includes('「客戶」') ? '客戶' : '工作'
    await banner.getByRole('button', { name: '還要用' }).click()
    await page.getByText('還有 1 張也要你決定').waitFor({ state: 'detached' })
    await banner.getByText(`「${first === '客戶' ? '工作' : '客戶'}」`).waitFor()
    await banner.getByRole('button', { name: '一直留著' }).click()
    await banner.waitFor({ state: 'detached' })

    // 自己收起來：從清單消失，封存區裡找得到；連到它的表照常。
    await side.getByText('客戶', { exact: true }).hover()
    await side.getByRole('button', { name: '「客戶」的選項' }).click()
    if (process.env.UX_SHOT) await page.screenshot({ path: `${process.env.UX_SHOT}/idle-menu.png` })
    await page.getByRole('button', { name: '收進封存區' }).click()
    const shelf = side.getByRole('region', { name: '封存區' })
    await shelf.getByRole('button', { name: '封存區' }).click()
    await shelf.getByText('客戶', { exact: true }).click()
    await page.getByRole('heading', { name: '客戶' }).waitFor()
    await page.getByText('只能看，不能改').waitFor()
    if (process.env.UX_SHOT) await page.screenshot({ path: `${process.env.UX_SHOT}/idle-archived.png` })
    await page.getByRole('button', { name: '拿回來用' }).click()
    await shelf.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: '表格選項' }).click()
    await page.getByRole('button', { name: '收進封存區' }).click()
    await page.getByText('只能看，不能改').waitFor()

    const phone = await world.open(browser, { phone: true })
    phone.setDefaultTimeout(5000)
    // 手機的首頁看不到左邊的清單，封存的表要在首頁就找得到。
    await phone.getByRole('button', { name: '首頁' }).last().tap()
    await phone.locator('.home').getByText('封存區（1 張）').tap()
    await phone.locator('.home-shelf').getByRole('button', { name: /客戶/ }).tap()
    await phone.getByText('只能看，不能改').waitFor()
    await phone.goBack()
    if (process.env.UX_SHOT) await phone.locator('.home-shelf').screenshot({ path: `${process.env.UX_SHOT}/idle-phone-home.png` })
    await phone.getByRole('button', { name: '所有表格' }).tap()
    await phone.locator('.sidebar').getByRole('button', { name: '封存區' }).tap()
    if (process.env.UX_SHOT) await phone.screenshot({ path: `${process.env.UX_SHOT}/idle-phone-list.png` })
    await phone.locator('.sidebar').getByText('客戶', { exact: true }).tap()
    await phone.getByRole('button', { name: '拿回來用' }).waitFor()
    if (process.env.UX_SHOT) await phone.screenshot({ path: `${process.env.UX_SHOT}/idle-phone.png` })
    await phone.getByRole('button', { name: '拿回來用' }).tap()
    await phone.getByText('只能看，不能改').waitFor({ state: 'detached' })
  } finally { await world.close() }
})

test('使用狀況：做完不比打開多，貼告示、從範本開始與找所有表格都算得到', { timeout: 60_000 }, async () => {
  const world = await newWorld()
  try {
    const page = await world.open(browser), dialog = page.locator('dialog')
    page.setDefaultTimeout(8000)
    // 同一次打開問三個問題，算做完一次。
    await page.getByRole('button', { name: '問問看', exact: true }).click()
    for (const text of ['設備有幾台', '借出中的設備', '設備有哪些']) {
      const done = page.waitForResponse((r) => r.url().endsWith('/ask'))
      await page.locator('.ask input').first().fill(text); await page.keyboard.press('Enter'); await done
    }
    await page.getByRole('button', { name: '找所有表格' }).first().click()
    const found = page.waitForResponse((r) => r.url().endsWith('/find'))
    await page.getByLabel('在所有表格裡找').fill('王'); await found
    await page.getByRole('button', { name: '＋ 新增表格' }).click(); await page.getByRole('button', { name: '從範本開始' }).click()
    await dialog.getByRole('button', { name: /專案聯絡人/ }).first().click()
    await dialog.locator('button.primary').click()
    await dialog.waitFor({ state: 'detached' })
    await page.locator('.sidebar').getByText('客戶', { exact: true }).click()
    await page.getByText('更多 ⋯').first().click(); await page.getByRole('button', { name: /^在表上貼告示/ }).click()
    await dialog.getByLabel('要讓大家知道什麼').fill('盤點中'); await dialog.getByRole('button', { name: '貼上告示' }).click()
    await dialog.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: /你的帳號與設定/ }).click(); await page.getByRole('button', { name: '使用狀況' }).click()
    const line = async (name: string) => (await dialog.getByRole('row', { name: new RegExp(`^${name}`) }).first().innerText()).split(/\s+/).slice(-3)
    await dialog.getByRole('heading', { name: '打開後有沒有做完' }).waitFor()
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-usage.png` })
    for (const name of ['問問看', '從範本開始', '在表上貼告示']) expect(await line(name), name).toEqual(['1', '1', '0'])
    expect((await dialog.getByRole('row', { name: /^搜尋/ }).innerText()).split(/\s+/)).toEqual(['搜尋', '1', '0'])
  } finally { await world.close() }
})
