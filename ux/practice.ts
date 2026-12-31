import { readFileSync } from 'node:fs'
import type { Page } from 'playwright-core'
import type { Move } from '../shared/practice.ts'
import { typeText, type Person } from './person.ts'

/** 畫面上剛好就是這幾個字的；旁邊的步驟也畫了按鈕，不算在內。 */
const say = (p: Page, text: string) => p.getByText(text, { exact: true }).and(p.locator('body *:not(.practice *)')).first().click()
const box = (p: Page) => p.locator('dialog[open]').last()
const draw = async (p: Page, kind: string) => { await p.locator('button[data-guide=views]').click(); await p.locator('.layouts').getByText(kind, { exact: true }).click() }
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
/** 拖甘特圖上的那一條，往後幾格；grip 是只拉一邊。 */
const drag = async (p: Page, name: string, grip: string | null, far: number) => {
  const bar = p.locator(`.time-bar:has(button[aria-label^="${name}"])`), at = grip ? bar.locator(grip) : bar
  await at.scrollIntoViewIfNeeded(); await p.waitForTimeout(300)
  const b = (await at.boundingBox())!, x = b.x + b.width / 2, y = b.y + b.height / 2
  await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + far, y, { steps: 6 }); await p.mouse.up()
}

/** 只照畫面上圈的做：圈到哪裡就按哪裡，要填的照旁邊那一串填。和不讀說明的人一樣。 */
export async function follow(p: Page, way: Move[], done: () => Promise<boolean>) {
  let last = '', same = 0
  for (let n = 0; n < 40; n++) {
    if (await done()) return
    // 綜合挑戰先自己想，想不起來才圈。
    const stuck = p.getByRole('button', { name: '想不起來？' })
    if (await stuck.count()) await stuck.click()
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
    // 欄位沒有名稱時，看旁邊標出來的是哪一樣。
    const told = value || (await p.locator('.practice-way li[data-now] .act').allInnerTexts())[0] || ''
    if (at.tag === 'SELECT') await ring.selectOption(await ring.locator('option').evaluateAll((all, v) => (all as HTMLOptionElement[]).find((o) => o.textContent!.includes(v))?.value ?? `沒有「${v}」：${all.map((o) => o.textContent).join('、')}`, told))
    else if (/^(INPUT|TEXTAREA)$/.test(at.tag) && !await ring.evaluate((e) => (e as HTMLInputElement).type === 'checkbox')) { await ring.fill(told) }
    else if (at.tag === 'TD') {
      const k = await ring.evaluate((td) => { const x = td.getBoundingClientRect().x; return [...document.querySelectorAll('.grid thead [data-field]')].find((h) => Math.abs(h.getBoundingClientRect().x - x) < 3)?.getAttribute('data-field') })
      const c = way.findIndex((m) => 'cell' in m && m.field === k), typed = way[c + 1]
      await ring.click(); await typeText(p, typed && 'act' in typed ? typed.act : told); await p.keyboard.press('Enter')
    } else await ring.click()
    await p.waitForTimeout(350)
  }
  throw new Error(`照著圈的做，沒有做完；最後圈的是 ${last}`)
}

/** 把旁邊的四份練習檔一個一個下載下來。 */
export async function olds(p: Page, press: () => Promise<unknown>) {
  const files: { name: string; mimeType: string; buffer: Buffer }[] = []
  for (let n = 0; n < 4; n++) {
    const file = p.waitForEvent('download')
    await press()
    const got = await file
    files.push({ name: got.suggestedFilename(), mimeType: 'application/octet-stream', buffer: readFileSync(await got.path()) })
    await p.waitForTimeout(400)
  }
  return files
}

/** 圈的地方不夠、要自己想或拖曳的步驟，在畫面上一步一步做完每一關。鍵是「關/步」，和 shared/practice.ts 相同。 */
export const WALK: Record<string, (p: Page, h: Person) => Promise<unknown>> = {
  '10/move': async (p) => {
    await p.getByRole('button', { name: '想不起來？' }).click()
    const files = await olds(p, () => p.locator('.practice-do [data-next]').click())
    await p.locator('.side-menu[data-next], .side-menu [data-next], .bottombar [data-next]').click()
    await say(p, '匯入 Excel 或 CSV')
    await box(p).locator('input[type=file]').setInputFiles(files)
    for (let n = 0; n < 3; n++) { await p.waitForTimeout(900); await p.locator('dialog [data-next]').click() }
  },
  '1/import': async (p) => {
    const file = p.waitForEvent('download')
    await p.getByRole('button', { name: '下載練習檔' }).click()
    const got = await file
    await p.locator('.side-menu[data-next], .side-menu [data-next], .bottombar [data-next]').click()
    await say(p, '匯入 Excel 或 CSV')
    await box(p).locator('input[type=file]').setInputFiles({ name: got.suggestedFilename(), mimeType: 'application/octet-stream', buffer: readFileSync(await got.path()) })
    await say(p, '檢查')
    await say(p, '匯入 20 筆')
  },
  '1/add': async (p) => { await p.locator('[data-guide~=add]').first().click(); await typeText(p, 'SP-032 第 3 次'); await p.keyboard.press('Enter'); await p.waitForTimeout(400); await type(p, 'SP-032 第 3 次', '實測值', '84.6') },
  '2/fill': async (p) => {
    const sheet = p.locator('.form-sheet')
    await sheet.getByLabel(/^測試必填|^測試$/).first().fill('SP-041 第 4 次'); await sheet.getByLabel(/^結果/).click(); await p.locator('.choices').getByText('未達標', { exact: true }).click(); await say(p, '送出')
    await sheet.getByLabel(/^原因/).fill('背景整理太久'); await say(p, '送出')
    await p.getByRole('heading', { name: '已送出' }).waitFor()
  },
  '6/gantt': async (p) => { await draw(p, '時間軸'); await say(p, '建立時間軸'); await drag(p, '過熱降速', '.time-grip[data-side=end]', 60) },
  '6/order': async (p) => { await drag(p, '連續寫入測試', null, 90) },
  '9/ask': async (p) => { await p.locator('[data-guide~=add]').first().click(); await typeText(p, '過熱不降速'); await p.keyboard.press('Enter'); await p.waitForTimeout(400); await type(p, '過熱不降速', '改成什麼', '50°C') },
  '9/plan': async (p) => { await type(p, '過熱降速', '預計完成日', '2027-01-06'); await type(p, '連續寫入測試', '開始日', '2027-01-07'); await type(p, '連續寫入測試', '預計完成日', '2027-01-12') },
}
