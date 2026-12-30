import { readFileSync } from 'node:fs'
import type { Page } from 'playwright-core'
import type { Move } from '../shared/practice.ts'
import { typeText, type Person } from './person.ts'

/** 畫面上剛好就是這幾個字的；旁邊的步驟也畫了按鈕，不算在內。 */
const say = (p: Page, text: string) => p.getByText(text, { exact: true }).and(p.locator('body *:not(.practice *)')).first().click()
const box = (p: Page) => p.locator('dialog[open]').last()
const main = (p: Page) => box(p).locator('.primary').click()
const head = (p: Page, field: string) => p.locator(`.grid thead [data-field="${field}"] button`).first().click()
const draw = async (p: Page, kind: string) => { await p.locator('button[data-guide=views]').click(); await p.locator('.layouts').getByText(kind, { exact: true }).click() }
const more = async (p: Page, item: RegExp) => { await p.getByLabel('表格選項').click(); await p.getByRole('button', { name: item }).click() }
/** 第一欄是 name 的那一列、field 那一欄的格子。 */
export async function cell(p: Page, name: string, field: string) {
  const row = p.locator('.grid tbody tr').filter({ has: p.locator('td').getByText(name, { exact: true }) }).first()
  await row.waitFor()
  // 欄位多時畫面外的不畫出來，所以照左右的位置找，不數第幾格。
  const th = p.locator(`.grid thead [data-field="${field}"]`)
  await th.scrollIntoViewIfNeeded(); await p.waitForTimeout(150)
  const left = (await th.boundingBox())!.x
  const at = await row.locator('td').evaluateAll((all, x) => all.findIndex((td) => Math.abs(td.getBoundingClientRect().x - x) < 3), left)
  return row.locator('td').nth(at)
}
const type = async (p: Page, name: string, field: string, text: string) => { await (await cell(p, name, field)).click(); await typeText(p, text); await p.keyboard.press('Enter') }
const tick = async (p: Page, name: string, field: string) => { await (await cell(p, name, field)).click() }
const choice = (p: Page, field: string) => p.locator('.field-choices').getByText(field).first().click()
/** 拖甘特圖上那一條的右邊，往後幾天。 */
const longer = async (p: Page, name: string) => {
  const grip = p.locator('.time-bar', { hasText: name }).locator('.time-grip[data-side=end]')
  await grip.scrollIntoViewIfNeeded(); await p.waitForTimeout(200)
  const at = (await grip.boundingBox())!, x = at.x + at.width / 2, y = at.y + at.height / 2
  await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + 40, y, { steps: 6 }); await p.mouse.up()
}
/** 圖表依哪一欄分。 */
const by = (p: Page, field: string) => p.locator('select').filter({ hasText: `依「${field}」` }).selectOption(field)
const everything = async (p: Page) => { await p.getByRole('button', { name: '全部資料', exact: true }).first().click() }

/** 只照畫面上圈的做：圈到哪裡就按哪裡，要填的照旁邊那一串填。和不讀說明的人一樣。 */
export async function follow(p: Page, way: Move[], done: () => Promise<boolean>) {
  let last = '', same = 0
  for (let n = 0; n < 40; n++) {
    if (await done()) return
    const ring = p.locator('[data-next]').first()
    // 人會等畫面停下來才按。
    await p.waitForTimeout(500)
    if (!await ring.count()) continue
    const at = await ring.evaluate((e) => ({ tag: e.tagName, label: (e as HTMLInputElement).labels?.[0]?.textContent ?? e.getAttribute('aria-label') ?? '', text: e.textContent ?? '', html: e.outerHTML.slice(0, 300) })).catch(() => null)
    if (!at) continue
    // 等的時候可能剛好打勾了，圈的就是下一步的，不能替它按。
    if (await done()) return
    // 按了還沒反應就再等一下，不連按。
    if (at.html === last && same++ < 6) { await p.waitForTimeout(150); continue }
    last = at.html; same = 0
    const i = way.findIndex((m) => ('press' in m && !!m.fill && (m.press.length > 1 && at.label.startsWith(m.press) || !!m.at && at.label && m.at.includes(at.label))) || ('press' in m && !!m.at?.includes(at.label) && at.tag === 'SELECT')), next = way[i + 1], value = next && 'act' in next ? next.act : ''
    if (at.tag === 'SELECT') await ring.selectOption(await ring.locator('option').evaluateAll((all, v) => (all as HTMLOptionElement[]).find((o) => o.textContent!.includes(v))?.value ?? `沒有「${v}」：${all.map((o) => o.textContent).join('、')}`, value))
    else if (at.tag === 'INPUT') { await ring.fill(value) }
    else if (at.tag === 'TD') {
      const k = await ring.evaluate((td) => { const x = td.getBoundingClientRect().x; return [...document.querySelectorAll('.grid thead [data-field]')].find((h) => Math.abs(h.getBoundingClientRect().x - x) < 3)?.getAttribute('data-field') })
      const c = way.findIndex((m) => 'cell' in m && m.field === k), typed = way[c + 1]
      await ring.click(); await typeText(p, typed && 'act' in typed ? typed.act : ''); await p.keyboard.press('Enter')
    } else await ring.click()
    await p.waitForTimeout(350)
  }
  throw new Error(`照著圈的做，沒有做完；最後圈的是 ${last}`)
}

/** 圈的地方不夠、要自己想或拖曳的步驟，在畫面上一步一步做完每一關。鍵是「關/步」，和 shared/practice.ts 相同。 */
export const WALK: Record<string, (p: Page, h: Person) => Promise<unknown>> = {
  '1/import': async (p) => {
    const file = p.waitForEvent('download')
    await p.getByRole('button', { name: '下載練習檔' }).click()
    const got = await file
    await p.locator('.side-menu[data-next], .side-menu [data-next], .bottombar [data-next]').click()
    await say(p, '匯入 Excel 或 CSV')
    await box(p).locator('input[type=file]').setInputFiles({ name: got.suggestedFilename(), mimeType: 'application/octet-stream', buffer: readFileSync(await got.path()) })
    await say(p, '檢查')
    await say(p, '匯入 12 筆')
  },
  '1/add': async (p) => { await p.locator('[data-guide~=add]').first().click(); await typeText(p, '準備麥克風'); await p.keyboard.press('Enter') },

  '2/options': async (p) => { await p.getByRole('button', { name: '＋ 新增欄位' }).click(); await p.keyboard.type('優先'); await box(p).getByLabel('類型').selectOption('select'); for (const [i, o] of ['高', '中', '低'].entries()) { if (i) await say(p, '＋ 新增選項'); await box(p).getByPlaceholder(/^選項/).last().fill(o) } await main(p) },
  '2/form': async (p) => { await draw(p, '表單'); await box(p).getByLabel('負責人', { exact: true }).check(); await p.getByLabel('「負責人」必填').check(); await say(p, '建立表單') },
  '2/fill': async (p) => {
    const sheet = p.locator('.form-sheet')
    await sheet.getByLabel(/^工作/).fill('買膠帶'); await say(p, '送出')
    await sheet.getByLabel(/^負責人/).fill('王小明'); await say(p, '送出')
    await p.getByRole('heading', { name: '已送出' }).waitFor()
  },
  '2/photo': async (p) => {
    const file = p.waitForEvent('download')
    await p.getByRole('button', { name: '下載練習照片' }).click()
    const path = await (await file).path()
    await p.getByRole('button', { name: '＋ 新增欄位' }).click(); await p.keyboard.type('照片'); await main(p)
    const at = await cell(p, '大禮堂', '照片')
    await at.click(); await at.locator('.arrow').click()
    await p.locator('input[type=file]').setInputFiles({ name: '練習照片.webp', mimeType: 'image/webp', buffer: readFileSync(path) })
    await at.locator('img').waitFor()
  },

  '3/search': async (p) => {
    await p.locator('.search input, input.search').first().fill('林小華')
    for (const t of ['寄邀請信', '佈置場地', '寫活動紀錄']) await tick(p, t, '要追')
  },
  '3/filter': async (p) => {
    await p.locator('.search input, input.search').first().fill('')
    await say(p, '篩選'); await choice(p, '到期日')
    await p.getByRole('combobox', { name: '條件' }).last().selectOption('within')
    await say(p, '＋ 再加一個條件'); await choice(p, '狀態'); await p.getByRole('combobox', { name: '條件' }).last().selectOption('isNot'); await p.locator('.choices').getByText('完成', { exact: true }).click(); await say(p, '把這個畫面存起來'); await box(p).getByLabel('名稱').fill('這週要到期'); await main(p)
  },
  '3/soon': async (p) => { for (const t of ['設計海報', '寄邀請信', '訂便當', '印議程', '借投影機']) await tick(p, t, '這週做') },
  '3/sort': async (p) => { await everything(p); await say(p, '排序'); await choice(p, '到期日'); await p.getByRole('combobox', { name: '順序' }).or(p.locator('select').filter({ hasText: '從晚到早' })).first().selectOption({ label: '從晚到早' }); await type(p, '寫活動紀錄', '備註', '可以延後') },

  '5/detail': async (p) => {
    await p.locator('.sidebar').getByText('練習-活動預算明細', { exact: true }).click()
    await p.locator('.grid td').getByText('80,000', { exact: true }).click(); await p.keyboard.type('8000'); await p.keyboard.press('Enter')
  },

  '6/kanban': async (p) => { await draw(p, '看板'); await say(p, '建立看板'); await p.locator('.kanban').getByText('訂便當', { exact: true }).dragTo(p.locator('.kanban').getByText('確認講者', { exact: true })) },
  '6/gantt': async (p) => { await draw(p, '時間軸'); await say(p, '建立時間軸'); await longer(p, '佈置場地') },
  '6/bar': async (p) => {
    await draw(p, '圖表'); await say(p, '用這張表的其他欄位'); await box(p).getByLabel('依哪個欄位分類').selectOption('項目'); await box(p).getByLabel('算什麼').selectOption('sum:上限'); await main(p)
    await p.getByRole('button', { name: '改資料', exact: true }).click(); await p.waitForTimeout(300)
    const at = (await p.locator('.chart svg g', { hasText: '餐費' }).locator('path[data-series]').boundingBox())!, y = at.y + at.height / 2
    await p.mouse.move(at.x + at.width - 2, y); await p.mouse.down(); await p.mouse.move(at.x + at.width * 2, y, { steps: 6 }); await p.mouse.up()
  },
  '6/slice': async (p) => {
    await p.locator('.chart').getByRole('button', { name: /^場地/ }).click(); await p.locator('.pick').getByText('2026/02/01').click()
    await p.locator('.panel').getByLabel('金額').fill('20000'); await p.locator('.panel').getByRole('button', { name: '儲存' }).click()
  },
  '8/talk': async (p) => { await p.getByLabel('打開「佈置場地」').click(); await say(p, '留言'); await p.getByPlaceholder(/^寫下留言/).fill('記得帶膠帶'); await p.getByRole('button', { name: /^送出|^留言$/ }).last().click() },
  '8/share': async (p) => { await p.locator('.panel').getByLabel(/關閉|關掉/).first().click(); await say(p, '分組'); await choice(p, '負責人'); await say(p, '把這個畫面存起來'); await box(p).getByLabel('名稱').fill('依負責人'); await main(p) },
  '7/lend': async (p) => {
    const borrow = async () => {
      await p.locator('[data-guide~=add]').first().click(); await typeText(p, '李大同'); await p.keyboard.press('Tab')
      await typeText(p, '投影機'); await p.waitForTimeout(400); await p.keyboard.press('Enter')
      await p.locator('.panel').getByRole('button', { name: '今天' }).first().click(); await p.locator('.panel').getByRole('button', { name: '新增', exact: true }).click()
    }
    await borrow(); await p.getByText('先把它填好，才能再登記').waitFor()
    await p.locator('.panel').getByLabel(/關閉|關掉/).first().click()
    await (await cell(p, '王小明', '歸還日')).hover(); await p.getByRole('button', { name: '今天歸還' }).first().click()
    // 剛才填到一半的還在，直接再按一次新增。
    await p.locator('[data-guide~=add]').first().click(); await p.locator('.panel').getByRole('button', { name: '新增', exact: true }).click()
  },
  'lending/pick': async (p) => { await head(p, '設備'); await say(p, '改成從另一張表挑選'); await p.waitForTimeout(300); await main(p) },
  'lending/back': async (p) => {
    await type(p, '王小明', '歸還日', '2026-12-28'); await p.waitForTimeout(300)
    await more(p, /^避免重複或撞期/); await box(p).getByLabel(/^重疊的時段/).check(); await box(p).getByLabel('結束').selectOption('歸還日'); await say(p, '開始擋下')
  },
  'lending/due': async (p) => { await p.locator('[data-guide~=remind]').first().click(); await p.locator('[data-use=remind]').click(); await p.waitForTimeout(300); await p.screenshot({ path: '/tmp/art/fail-ld.png' }); await say(p, '開始提醒') },
  'lending/often': async (p) => { await p.getByRole('button', { name: '＋ 新增欄位' }).click(); await p.keyboard.type('借過幾次'); await box(p).getByLabel('類型').selectOption({ label: '統計「練習-借用登記」（有幾筆、合計多少、最晚哪一天）' }); await main(p) },
  'lending/when': async (p) => { await draw(p, '日曆'); await p.waitForTimeout(300); await p.screenshot({ path: '/tmp/art/fail-lw.png' }); await main(p) },
  'project/state': async (p) => { await head(p, '狀態'); await say(p, '改名稱、類型或選項'); await box(p).getByLabel('類型').selectOption('select'); await main(p); await p.waitForTimeout(500); await head(p, '狀態'); await say(p, '改名稱、類型或選項')
    for (const [from, to] of [['已完成', '完成'], ['還在做', '進行中'], ['還沒開始', '未開始']]) await box(p).locator(`input[value="${from}"]`).fill(to!)
    await p.waitForTimeout(300); await p.screenshot({ path: '/tmp/art/fail-ps.png' }); await main(p) },
  'project/who': async (p) => { await head(p, '負責人'); await say(p, '改成從另一張表挑選'); await main(p); await p.waitForTimeout(400); await head(p, '負責人'); await say(p, '帶出「負責人」的其他內容'); await box(p).getByRole('checkbox', { name: '分機' }).click(); await main(p) },
  'project/cost': async (p) => { await p.getByRole('button', { name: '＋ 新增欄位' }).click(); await p.keyboard.type('總費用'); await p.waitForTimeout(500); await p.screenshot({ path: '/tmp/art/fail-pc.png' }); const kinds = box(p).getByLabel('類型'); console.log(await kinds.locator('option').allTextContents()); await kinds.selectOption({ label: (await kinds.locator('option').allTextContents()).find((t) => /計算/.test(t))! }); await p.waitForTimeout(400); await p.screenshot({ path: '/tmp/art/fail-pd.png' }); await main(p) },
  'project/plan': async (p) => { await draw(p, '時間軸'); await say(p, '建立時間軸'); await longer(p, '印海報') },
  'project/mine': async (p) => { await everything(p); await say(p, '篩選'); await choice(p, '狀態'); await p.getByRole('combobox', { name: '條件' }).last().selectOption('isNot'); await p.locator('.choices').getByText('完成', { exact: true }).click(); await say(p, '把這個畫面存起來'); await box(p).getByLabel('名稱').fill('還沒完成'); await main(p) },
  'budget/long': async (p) => { await head(p, '1月'); await say(p, '和別的欄位一起，改成一格存一筆'); for (const m of ['2月', '3月', '4月', '5月', '6月']) await box(p).getByLabel(m, { exact: true }).check(); await box(p).getByText('另外自動存成').waitFor(); await main(p) },
  'budget/typo': (p) => type(p, '印刷', '3月', '3000'),
  'budget/most': async (p) => { await p.locator('.sidebar').getByText('練習-講座預算明細', { exact: true }).click(); await draw(p, '圖表'); await main(p); await p.locator('.chart').waitFor(); await by(p, '項目'); await say(p, '另外存成新的'); await box(p).getByLabel('名稱').fill('各項目金額'); await main(p) },
  'budget/month': async (p) => { await say(p, '每月金額') },
  'budget/left': async (p) => { await p.getByRole('button', { name: '＋ 新增欄位' }).click(); await p.keyboard.type('還剩'); await p.waitForTimeout(300); await main(p) },
}
