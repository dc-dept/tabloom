import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, test } from 'vitest'
import type { Browser, Page } from 'playwright-core'
import { more, office } from './guides.ts'
import { launch, newWorld } from './world.ts'

// 照著「怎麼用」做時，曾經卡住或做錯的地方。
let browser: Browser, world: Awaited<ReturnType<typeof newWorld>>
beforeAll(async () => { browser = await launch() }, 60_000)
afterAll(() => browser.close())
beforeEach(async () => { world = await newWorld(); await office!(world.call, world.pool) })
afterEach(() => world.close())

const enter = async (who: Parameters<typeof world.open>[1] = {}) => { const page = await world.open(browser, who); page.setDefaultTimeout(5000); return page }
const table = (page: Page, name: string) => page.goto(`${world.origin}/#1/${encodeURIComponent(name)}`)
const option = async (page: Page, name: string) => { await page.getByLabel('表格選項').click(); await page.getByText(name, { exact: true }).click() }

test('不能新增欄位的人核對名單時，要自己選寫在哪一欄，不會先選好工號', { timeout: 30_000 }, async () => {
  const page = await enter({ as: 'edit' })
  await table(page, '名冊')
  await option(page, '拿一份名單來核對')
  await page.locator('.paste textarea').fill('姓名\n王小明\n陳怡君')
  const into = page.getByLabel('寫在哪一欄')
  await into.waitFor()
  expect(await into.inputValue()).toBe('')
  expect(await page.getByRole('button', { name: /^標記/ }).isDisabled()).toBe(true)
  await into.selectOption('分機')
  await page.getByText(/「分機」已經有 \d+ 筆填過/).waitFor()
  expect(await page.getByRole('button', { name: /^標記/ }).isEnabled()).toBe(true)
})

test('值日表：接著往下排的視窗沒有破版；名字是打的，也能對調', { timeout: 30_000 }, async () => {
  const page = await enter()
  await table(page, '值日表')
  await page.getByText('林志豪').first().waitFor()
  await option(page, '照順序接著往下排')
  const names = page.getByRole('group', { name: /照這個順序輪/ })
  const [box, dialog] = [(await names.boundingBox())!, (await page.locator('dialog[open]').boundingBox())!]
  expect(box.x >= dialog.x && box.x + box.width <= dialog.x + dialog.width).toBe(true)
  expect(box.y).toBeGreaterThan((await page.getByLabel('再排幾次').boundingBox())!.y)
  await page.keyboard.press('Escape')
  for (const i of [0, 1]) await page.locator('.grid tbody input[type=checkbox]').nth(i).click()
  await page.getByRole('button', { name: '對調「值日生」' }).click()
  await expect.poll(async () => (await world.pool.query(`select "值日生" from public."值日表" order by "日期" limit 2`)).rows.map((r) => r['值日生'])).toEqual(['陳怡君', '王小明'])
})

test('兩筆只有項目不同以外還差別的，不會問要不要對調', { timeout: 30_000 }, async () => {
  const page = await enter()
  await table(page, '費用')
  await page.getByText('網路線').waitFor()
  for (const i of [0, 3]) await page.locator('.grid tbody input[type=checkbox]').nth(i).click()
  await page.getByText('已選取 2 筆').waitFor()
  expect(await page.getByRole('button', { name: /^對調/ }).count()).toBe(0)
})

test('年底在表單打 1/2 是明年，離開那一格就看得到年份', { timeout: 30_000 }, async () => {
  const page = await enter({ as: 'edit' })
  await table(page, '借用紀錄')
  await page.getByRole('button', { name: '我要借設備' }).click()
  const [out, back] = [page.getByLabel(/^借出日期/), page.getByLabel(/^預計歸還日/)]
  await out.fill('12/30'); await back.fill('1/2'); await page.getByLabel(/^用途/).click()
  expect([await out.inputValue(), await back.inputValue()]).toEqual(['2026/12/30', '2027/01/02'])
})

test('在「找所有表格」按「指給我看」會回到表格再指；說明可以用找的', { timeout: 30_000 }, async () => {
  const page = await enter()
  await page.getByRole('button', { name: '怎麼用' }).click()
  await page.locator('[data-guide=find]').click()
  await page.locator('.find').waitFor()
  await page.getByLabel('找說明').fill('分組')
  const guide = page.locator('.help details', { hasText: '看每一類有幾筆' })
  if (!(await guide.evaluate((d: HTMLDetailsElement) => d.open))) await guide.locator('summary').click()
  await guide.getByRole('button', { name: '在畫面上指給我看' }).click()
  await page.locator('[data-guide=group][data-pointed]').waitFor()
  expect(await page.locator('[data-pointed]').count()).toBe(1)
})

test('手機往下捲後工具列收起來，按「指給我看」一樣看得到', { timeout: 30_000 }, async () => {
  const page = await enter({ phone: true })
  await table(page, '設備')
  await page.getByText('電子天平').waitFor()
  await page.evaluate(() => { document.querySelector('main')!.dataset.tuck = '' })
  await page.locator('.help-button:visible').last().click()
  const guide = page.locator('.help details', { hasText: '印在紙上' })
  await guide.locator('summary').click()
  await guide.getByRole('button', { name: '在畫面上指給我看' }).click()
  // 按鈕要等工具列放回來才圈得到，不是按下去的那一刻。
  await page.locator('[data-guide=print][data-pointed]').waitFor()
  // 改看表格時，左邊一樣沒有清單。
  await page.evaluate(() => localStorage.setItem('tabloom:phone-table', '1')); await page.reload()
  await page.locator('.help-button:visible').last().click()
  expect((await page.locator('.help details').allTextContents()).filter((t) => /按左邊|左邊的「提醒|左下角|Ctrl/.test(t))).toEqual([])
})

test('手機上存了好幾個畫面，指「＋ 圖表、報告」時不會被別的按鈕蓋住；改看表格時指得到新增欄位', { timeout: 40_000 }, async () => {
  const page = await enter({ phone: true })
  for (const name of ['每月費用', '各部門的花費', '最近的支出', '超過三千元的', '總務部的明細']) await world.call('POST', '/tables/費用/views', { name, kind: 'grid', config: { match: 'all', filters: [], sorts: [], hidden: [] } })
  await table(page, '費用'); await page.reload()
  await page.locator('.more-tabs').waitFor()
  const seen = (guide: string) => page.locator(`[data-guide=${guide}][data-pointed]`).evaluate((b) => { const r = b.getBoundingClientRect(); return [0.1, 0.5, 0.9].every((x) => b.contains(document.elementFromPoint(r.left + r.width * x, r.top + r.height / 2))) })
  const show = async (title: string) => {
    if (await page.locator('.help-more').isVisible()) await page.locator('.help-more').click()
    else await page.locator('.help-button:visible').last().click()
    const guide = page.locator('.help details', { hasText: title }).first()
    if (!(await guide.evaluate((d: HTMLDetailsElement) => d.open))) await guide.locator('summary').click()
    await guide.getByRole('button', { name: '在畫面上指給我看' }).click()
  }
  await show('請同事自己填')
  await expect.poll(() => seen('views')).toBe(true)
  await page.evaluate(() => localStorage.setItem('tabloom:phone-table', '1')); await page.reload()
  await page.locator('.grid').waitFor()
  await show('多記一項內容')
  await expect.poll(() => seen('add-field')).toBe(true)
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-add-field.png` })
})

test('說明裡「用一句話問」的例子，在每張表照著問都有答案', { timeout: 60_000 }, async () => {
  const page = await enter()
  await page.getByRole('button', { name: '怎麼用' }).click()
  for (const name of ['設備', '名冊', '借用紀錄', '費用', '值日表', '專案', '客戶', '工作']) {
    await table(page, name)
    await page.locator('h1', { hasText: name }).waitFor()
    const text = (await page.locator('.help details', { hasText: '用一句話問' }).textContent())!
    for (const [, question] of text.matchAll(/「([^「」]+？)」/g)) {
      const said = await world.call('POST', '/ask', { question, clock: { today: '2026-12-28', timeZone: 'Asia/Taipei' } })
      expect(said, `${question} ${JSON.stringify(said).slice(0, 300)}`).toMatchObject({ table: name, unsure: [] })
    }
  }
})

test('只能看的人，說明不會叫他做做不到的事', { timeout: 30_000 }, async () => {
  const page = await enter({ as: 'view' })
  await page.getByRole('button', { name: '怎麼用' }).click()
  const text = (await page.locator('.help').innerText()) + (await page.locator('.help details').allTextContents()).join('\n')
  expect(text).toContain('收到連結，請我確認自己的資料')
  expect(text).not.toMatch(/寫說明|幫忙改|放進資料|我的 AI 做了什麼/)
})

const guideOf = async (page: Page, title: string) => {
  if (await page.locator('.help-more').isVisible()) await page.locator('.help-more').click()
  else if (!await page.locator('.help').count()) await page.locator('.help-button:visible').last().click()
  const guide = page.locator('.help details', { hasText: title }).first()
  if (!(await guide.evaluate((d: HTMLDetailsElement) => d.open))) await guide.locator('summary').click()
  return guide
}

describe('後來加的功能', () => {
  // 外層已經清空並放好一般的資料，這裡重來一次再加上要同意的修改、留言與申請。
  beforeEach(async () => { await world.close(); world = await newWorld(); await more!(world.call, world.pool, world.colleague) })

  test('改了要等同意時，說明找得到，也說得出是哪一欄；等我同意的在首頁看得到', { timeout: 40_000 }, async () => {
    const mate = await enter({ as: 'edit' })
    await table(mate, '設備')
    await guideOf(mate, '改了卻寫著「等同意」')
    await mate.getByLabel('找說明').fill('收回')
    const guide = mate.locator('.help details[open]')
    await expect.poll(() => guide.innerText()).toContain('這張表的「單價」、刪除要負責人同意才會生效')
    await guide.getByRole('button', { name: '看我送出的' }).click()
    await mate.getByRole('button', { name: '收回', exact: true }).or(mate.getByRole('heading', { name: '要處理的' })).first().waitFor()
    // 打開了別的畫面，正在看的那一則還在。
    expect(await guide.innerText()).toContain('在那裡按「收回」')
    const page = await enter({ home: true })
    await page.getByRole('region', { name: '要你做的' }).getByRole('button', { name: /件修改等你同意/ }).click()
    await page.getByRole('button', { name: '退回' }).first().waitFor()
  })

  test('已經打開報告時，指的是報告上的按鈕，不會離開', { timeout: 40_000 }, async () => {
    for (const phone of [false, true]) {
      const { id } = await world.call('POST', '/tables/費用/views', { name: phone ? '月報二' : '月報', kind: 'overview', config: { match: 'all', filters: [], sorts: [], hidden: [], tiles: [{ table: '費用', total: { op: 'sum', field: '金額' } }] } })
      const page = await enter({ phone })
      await page.goto(`${world.origin}/#1/${encodeURIComponent('費用')}/${id}`); await page.reload()
      await page.locator('[data-guide~=deliver]').waitFor()
      await (await guideOf(page, '固定把報告送給同事')).getByRole('button', { name: '在畫面上指給我看' }).click()
      await page.locator('[data-guide~=deliver][data-pointed]').waitFor()
      expect(page.url()).toContain(`/${id}`)
    }
  })

  test('在平台總覽也能打開「問問看」；拿掉唯一的條件就看全部；從找資料回得了首頁', { timeout: 40_000 }, async () => {
    const page = await enter()
    await page.getByRole('button', { name: /你的帳號與設定/ }).click()
    await page.getByRole('button', { name: '平台總覽' }).click()
    await page.getByRole('heading', { name: '平台總覽' }).waitFor()
    await page.getByRole('button', { name: '問問看', exact: true }).click()
    await page.getByLabel('想問什麼').fill('設備狀態是維修中而且很貴的'); await page.keyboard.press('Enter')
    await page.getByText(/找到 1 筆|符合其他條件的有 1 筆/).waitFor()
    // 停在平台總覽上面時，再按一次「平台總覽」也要回得去。
    await page.getByRole('button', { name: /你的帳號與設定/ }).click()
    await page.getByRole('button', { name: /^平台總覽/ }).click()
    await page.getByRole('heading', { name: '平台總覽' }).waitFor()
    await page.getByRole('button', { name: '問問看', exact: true }).click()
    await page.getByTitle('拿掉這個條件').click()
    await page.getByText(/(找到|符合其他條件的有) 8 筆/).waitFor()
    await page.getByRole('button', { name: /找所有表格/ }).click()
    await page.locator('.find:not(.home) input').fill('相機')
    await expect.poll(() => decodeURIComponent(page.url())).toContain('find=相機')
    await page.getByRole('button', { name: '問問看', exact: true }).click()
    await page.getByRole('button', { name: /首頁/ }).first().click()
    await page.locator('.home').waitFor()
    await page.waitForTimeout(300)
    expect(await page.locator('.home').count()).toBe(1)
  })

  test('系統管理員從帳號選單直接打開「群組」並建立；電腦與手機都看得到，同事看不到', { timeout: 60_000 }, async () => {
    for (const phone of [false, true]) {
      const page = await enter({ phone }), name = phone ? '總務部' : '業務部'
      await page.getByRole('button', { name: /你的帳號與設定/ }).click()
      const item = page.getByRole('button', { name: /^群組/ })
      await item.scrollIntoViewIfNeeded()
      if (process.env.UX_SHOT) await page.screenshot({ path: `${process.env.UX_SHOT}-menu${phone ? '-phone' : ''}.png` })
      await item.click()
      const dialog = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: '群組' }) })
      await dialog.getByLabel('新群組的名稱').fill(name)
      await dialog.getByRole('button', { name: '建立' }).click()
      await dialog.getByRole('button', { name: `「${name}」有誰` }).waitFor()
      await dialog.getByLabel(/加入同事的 email/).fill('amy@example.com')
      await dialog.getByRole('button', { name: '加入', exact: true }).click()
      await dialog.getByText(`「${name}」加入了 1 位。`).waitFor()
      if (process.env.UX_SHOT) await page.screenshot({ path: `${process.env.UX_SHOT}-groups${phone ? '-phone' : ''}.png` })
      // 改到一半按 Esc 只取消改名，視窗還在；改好以後成員不變。
      await dialog.getByRole('button', { name: `把「${name}」改名` }).click()
      await page.keyboard.press('Escape')
      await dialog.getByRole('button', { name: `把「${name}」改名` }).click()
      await dialog.getByLabel(`「${name}」的新名稱`).fill(`${name}一組`)
      if (process.env.UX_SHOT) await page.screenshot({ path: `${process.env.UX_SHOT}-rename${phone ? '-phone' : ''}.png` })
      await page.keyboard.press('Enter')
      await dialog.getByText(`「${name}」改名為「${name}一組」了，成員和分享都沒有變。`).waitFor()
      await dialog.getByRole('button', { name: `「${name}一組」有誰` }).getByText(/^1 人/).waitFor()
      if (!phone) continue
      await dialog.getByRole('button', { name: `刪除「${name}一組」` }).click()
      await dialog.getByRole('button', { name: `刪除「${name}一組」：確定刪除` }).click()
      await dialog.getByText(`刪除「${name}一組」了`).waitFor()
      expect(await dialog.getByRole('button', { name: /有誰$/ }).count()).toBe(1)
    }
    const colleague = await enter({ as: 'edit' })
    await colleague.getByRole('button', { name: /你的帳號與設定/ }).click()
    await colleague.getByRole('button', { name: /^顯示方式/ }).waitFor()
    expect(await colleague.getByRole('button', { name: /^群組/ }).count()).toBe(0)
  })

  test('把既有的帳號設成系統管理員，也能取消；自己那一列沒有按鈕', { timeout: 60_000 }, async () => {
    await world.addMember('view', 'amy@example.com')
    for (const phone of [false, true]) {
      const page = await enter({ phone })
      await page.getByRole('button', { name: /你的帳號與設定/ }).click()
      await page.getByRole('button', { name: '使用者', exact: true }).click()
      const amy = page.locator('.people li').filter({ hasText: 'amy@example.com' })
      await amy.getByRole('button', { name: /^設為系統管理員/ }).click()
      await amy.getByRole('button', { name: /確定$/ }).click()
      await amy.getByText('系統管理員', { exact: true }).waitFor()
      if (process.env.UX_SHOT) await page.screenshot({ path: `${process.env.UX_SHOT}-users${phone ? '-phone' : ''}.png` })
      expect(await page.locator('.people li').filter({ hasText: 'me@example.com' }).getByRole('button').count()).toBe(0)
      await amy.getByRole('button', { name: /^取消系統管理員/ }).click()
      await amy.getByRole('button', { name: /確定取消$/ }).click()
      await amy.getByRole('button', { name: /^設為系統管理員/ }).waitFor()
    }
  })

  test('負責資料庫、但不是系統管理員的人，分享給群組時看得到要找誰', { timeout: 60_000 }, async () => {
    await world.pool.query("update tabloom.users set admin = false; insert into tabloom.users (email, admin, password_hash) values ('it@example.com', true, '')")
    for (const made of [false, true]) {
      if (made) await world.pool.query("insert into tabloom.groups (name) values ('業務部')")
      for (const phone of [false, true]) {
        const page = await enter({ phone })
        await page.getByRole('button', { name: '邀請同事、設定權限' }).click()
        await page.getByRole('button', { name: '整個部門或群組' }).click()
        await page.getByText('只有系統管理員能建立群組、加人或移除人：it@example.com').waitFor()
        expect(await page.getByLabel('哪一個群組').count()).toBe(made ? 1 : 0)
        expect(await page.getByRole('button', { name: '管理群組' }).count()).toBe(0)
        if (process.env.UX_SHOT) await page.screenshot({ path: `${process.env.UX_SHOT}-ask${made ? '-made' : ''}${phone ? '-phone' : ''}.png` })
      }
    }
  })

  test('新的圖庫先選已經放了照片的欄位', { timeout: 30_000 }, async () => {
    const page = await enter()
    await table(page, '設備')
    await page.locator('.views [data-guide=views], [data-guide=views]').first().click()
    await page.locator('.layouts').getByText('圖庫', { exact: true }).click()
    await expect.poll(() => page.getByLabel('照片放在哪一欄').inputValue()).toBe('照片')
  })

  test('顯示方式的主題色不會疊在一起', { timeout: 30_000 }, async () => {
    const page = await enter()
    await (await guideOf(page, '字太小、畫面太亮')).getByRole('button', { name: '打開「顯示方式」' }).click()
    const boxes = await page.locator('.themes button').evaluateAll((all) => all.map((b) => ({ over: b.scrollWidth > b.clientWidth + 1, dot: b.querySelector('i')!.getBoundingClientRect().width })))
    expect(boxes.length).toBeGreaterThan(3)
    expect(boxes.every((b) => !b.over && b.dot > 10)).toBe(true)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-themes.png` })
  })

  test('手機：開著說明時工具列收著，指到才打開；一筆資料下面的按鈕不會被切掉', { timeout: 40_000 }, async () => {
    const page = await enter({ phone: true })
    await table(page, '設備')
    await page.getByText('電子天平').waitFor()
    const print = page.locator('[data-guide=print]')
    await (await guideOf(page, '重要的內容要先問過才能改')).getByRole('button', { name: '在畫面上指給我看' }).click()
    await page.locator('[aria-label=表格選項][data-pointed]').waitFor()
    expect(await print.isVisible()).toBe(false)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-help-phone.png` })
    // 打開選單不會把整個畫面往上推。
    await page.getByLabel('表格選項').click()
    await page.locator('.popover.menu').waitFor()
    expect((await page.getByRole('button', { name: '所有表格', exact: true }).boundingBox())!.y).toBeGreaterThanOrEqual(0)
    await page.keyboard.press('Escape')
    // 說明縮在下面時，從清單按「怎麼用」是打開全部，不是關掉。
    await page.getByRole('button', { name: '所有表格', exact: true }).click()
    await page.locator('.sidebar .help-button').click()
    await page.locator('.help[data-small=false]').waitFor()
    await (await guideOf(page, '印在紙上')).getByRole('button', { name: '在畫面上指給我看' }).click()
    await page.locator('[data-guide=print][data-pointed]').waitFor()
    expect(await print.isVisible()).toBe(true)
    await page.getByRole('button', { name: '關閉說明' }).click()
    await page.locator('.cards').getByText('相機').first().click()
    const remove = page.getByRole('button', { name: /^刪除這筆/ })
    await remove.waitFor()
    expect((await remove.boundingBox())!.x).toBeGreaterThanOrEqual(0)
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-footer.png` })
  })
})
